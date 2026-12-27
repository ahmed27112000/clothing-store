// سيرفر محل الملابس — Node خالص من غير أي مكتبة برّه (http + node:sqlite).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const dbmod = require('./lib/db');
const print = require('./lib/print');
const code128 = require('./lib/code128');
const update = require('./lib/update');
const inst = require('./lib/instance');
const datadir = require('./lib/datadir');
const guardMod = require('./lib/guard');

const VERSION = (() => { try { return require('./package.json').version; } catch (e) { return '1.0.0'; } })();
const PORT = Number(process.env.PORT || 3220);
const ROOT = path.join(__dirname, '..');
// البيانات في مكان ثابت على الجهاز (مش جوّه فولدر البرنامج) — عشان أي نسخة جديدة تلاقي بيانات المحل
const DATA = datadir.fixedDir();
// الترحيل بيشتغل في التشغيل العادي بس — لو STORE_DATA متظبط (تست/تشغيل يدوي) بنحترمه زي ما هو
const MIGRATION = process.env.STORE_DATA
  ? { migrated: false, from: '', to: DATA, backup: '', message: '' }
  : datadir.migrate({ root: ROOT, dataDir: DATA });
if (MIGRATION.migrated) {
  console.log('');
  console.log('  ' + MIGRATION.message);
  if (MIGRATION.backup) console.log('  نسخة احتياطية من البيانات القديمة: ' + MIGRATION.backup);
  console.log('');
}
const PUB = path.join(__dirname, 'public');

// ---------- قفل نسخة واحدة: مفيش نسختين على نفس البيانات في نفس الوقت ----------
const LOCK = path.join(DATA, 'instance.lock');
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function readLock() { try { return JSON.parse(fs.readFileSync(LOCK, 'utf8')); } catch (e) { return null; } }
function acquireLock() {
  try { fs.mkdirSync(DATA, { recursive: true }); } catch (e) {}
  const cur = readLock();
  // القفل بيبقى قديم لو العملية اللي كتبته ماتت (قفل ويندوز أو إغلاق مفاجئ)
  if (cur && Number(cur.pid) && Number(cur.pid) !== process.pid && pidAlive(Number(cur.pid))) {
    return { ok: false, other: cur };
  }
  try {
    fs.writeFileSync(LOCK, JSON.stringify({
      pid: process.pid, port: PORT, version: VERSION, ts: new Date().toISOString()
    }), 'utf8');
  } catch (e) {}
  return { ok: true };
}
function releaseLock() {
  const cur = readLock();
  if (cur && Number(cur.pid) === process.pid) { try { fs.unlinkSync(LOCK); } catch (e) {} }
}
function sayBusy(rec, why) {
  console.log('');
  console.log('  البرنامج شغال بالفعل — مينفعش تفتح نسختين في نفس الوقت.');
  if (why) console.log('  ' + why);
  if (rec) {
    console.log('  النسخة الشغالة: عملية رقم ' + rec.pid + ' على المنفذ ' + rec.port +
      ' (إصدار ' + (rec.version || '—') + ').');
    console.log('  بياناتها في: ' + (rec.dataDir || '—'));
    console.log('  افتح النافذة الموجودة على: http://127.0.0.1:' + rec.port);
  }
  console.log('  اقفل البرنامج الأول (من نافذته: خروج) وبعدين شغّله من جديد.');
  console.log('');
}

// وقت الانتظار للنسخة القديمة اللي بتقفل (تحديث/استرجاع): بنحاول ١٢ ثانية قبل ما نقول «شغال بالفعل»
const LOCK_WAIT_MS = Number(process.env.STORE_LOCK_WAIT_MS || 12000);
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch (e) { const t = Date.now(); while (Date.now() - t < ms) {} }
}
let lockState = acquireLock();
if (!lockState.ok) {
  // ممكن تكون النسخة القديمة بتقفل دلوقتي (وقت التحديث) — بنستنى ونحاول تاني
  const t0 = Date.now();
  while (!lockState.ok && Date.now() - t0 < LOCK_WAIT_MS) {
    sleepSync(250);
    lockState = acquireLock();
  }
}
if (!lockState.ok) {
  sayBusy(lockState.other, 'فيه نسخة بتقرا من نفس فولدر البيانات ده.');
  process.exit(12);
}

// قفل عالمي: أي نسخة تانية على الجهاز (حتى من فولدر تاني) لازم تقف.
// 1.5.33: الحكم النهائي بقى لمنفذ الحجز (mutex) — لأنه بيتفك لوحده لما العملية تموت.
// قبل كده كان ملف القفل لوحده كفاية: لو رقم العملية القديمة اتكرر في عملية تانية
// (أو فضلت عملية ميتة معلّقة)، البرنامج كان يرفض يفتح ويقول «فيه نسخة شغالة» وهو غلط.
const prevGlobal = inst.readGlobal();
if (prevGlobal && Number(prevGlobal.pid) !== process.pid && inst.pidAlive(Number(prevGlobal.pid))) {
  console.log('  فيه أثر لنسخة سابقة (عملية ' + prevGlobal.pid + ') — بتأكد إنها شغالة فعلًا…');
}

let guard = null;
// منفذ الحجز: بنحاول كذا مرة (النسخة القديمة بتفك المنفذ بعد ما تقفل)
async function grabGuardRetry(totalMs) {
  const t0 = Date.now();
  for (;;) {
    const g = await inst.grabGuard();
    if (g.ok || Date.now() - t0 >= totalMs) return g;
    await new Promise(r => setTimeout(r, 300));
  }
}
grabGuardRetry(LOCK_WAIT_MS).then(g => {
  if (!g.ok) {
    inst.clearGlobal(process.pid);
    releaseLock();
    const rec = inst.readGlobal() || prevGlobal;
    sayBusy(rec, 'منفذ الحجز (' + inst.GUARD_PORT + ') مشغول — يعني فيه نسخة شغالة.');
    process.exit(12);
  }
  guard = g.server;
  // 1.5.33: القفل العالمي بيتكتب بعد ما نمسك منفذ الحجز — مش قبله.
  // كده النسخة التانية مش بتمسح قفل النسخة الشغالة وهي داخلة تقف.
  inst.writeGlobal({
    pid: process.pid, port: PORT, version: VERSION, dataDir: DATA, ts: new Date().toISOString()
  });
});
process.on('exit', () => { inst.clearGlobal(process.pid); try { if (guard) guard.close(); } catch (e) {} });
process.on('exit', releaseLock);
// لو النافذة اتقفلت (أو المستخدم قفل البرنامج) العملية بتقفل معاها — مفيش سيرفر شغال في الخلفية لوحده
const WINPID = path.join(DATA, 'window.pid');
let watchedWindow = 0;
setInterval(() => {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(WINPID, 'utf8')); } catch (e) { return; }
  const pid = Number(rec && rec.pid) || 0;
  if (!pid) return;
  // 1.5.29: لو النافذة القديمة كانت مقفولة أصلًا (زي بعد استرجاع نسخة)، منقفلش السيرفر —
  // بنشيل الرقم القديم والمشغّل بيفتح نافذة جديدة
  if (!watchedWindow) {
    if (!pidAlive(pid)) { try { fs.unlinkSync(WINPID); } catch (e) {} return; }
    watchedWindow = pid;
    return;
  }
  if (watchedWindow === pid && !pidAlive(pid)) {
    try { fs.unlinkSync(WINPID); } catch (e) {}
    releaseLock();
    process.exit(0);
  }
}, 4000).unref();
['SIGINT', 'SIGTERM'].forEach(sig => process.on(sig, () => { releaseLock(); process.exit(0); }));

// استيراد بيانات نسخة تانية: بيتنفذ قبل فتح قاعدة البيانات (الملف مش مفتوح = نسخ آمن)
const IMPORT_MARK = path.join(DATA, 'pending-import.json');
(function applyPendingImport() {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(IMPORT_MARK, 'utf8')); } catch (e) { return; }
  try {
    const src = String(rec && rec.dir || '');
    const srcDb = path.join(src, 'store.db');
    if (!src || !datadir.hasDb(src)) { fs.unlinkSync(IMPORT_MARK); return; }
    // 1.5.35: النسخة اللي بنحتفظ بيها هي بياناتك الحالية (كان بينسخ فولدر المصدر نفسه)
    const keepDir = path.join(path.dirname(DATA), 'before-import-' + datadir.stamp());
    try { if (datadir.hasDb(DATA)) datadir.copyTree(DATA, keepDir); } catch (e) { console.error('نسخة قبل الاستيراد:', e.message); }
    for (const f of ['store.db', 'store.db-wal', 'store.db-shm']) {
      try { fs.unlinkSync(path.join(DATA, f)); } catch (e) {}
    }
    datadir.copyTree(src, DATA);
    for (const f of ['instance.lock', 'pending-import.json']) {
      try { fs.unlinkSync(path.join(DATA, f)); } catch (e) {}
    }
    console.log('  تم استيراد البيانات من: ' + src);
  } catch (e) {
    console.error('استيراد البيانات فشل:', e.message);
  }
  try { fs.unlinkSync(IMPORT_MARK); } catch (e) {}
})();

// استرجاع من نسخة خارجية: بيتنفذ قبل فتح قاعدة البيانات (الملف مش مفتوح = نسخ آمن)
const RESTORE_MARK = path.join(DATA, 'pending-restore.json');
(function applyPendingRestore() {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(RESTORE_MARK, 'utf8')); } catch (e) { return; }
  try {
    const src = String(rec && rec.file || '');
    if (src && fs.existsSync(src)) {
      const keep = path.join(DATA, 'before-restore-' + datadir.stamp() + '.db');
      try { if (fs.existsSync(path.join(DATA, 'store.db'))) fs.copyFileSync(path.join(DATA, 'store.db'), keep); } catch (e) {}
      for (const f of ['store.db', 'store.db-wal', 'store.db-shm']) {
        try { fs.unlinkSync(path.join(DATA, f)); } catch (e) {}
      }
      fs.copyFileSync(src, path.join(DATA, 'store.db'));
      console.log('  تم الاسترجاع من: ' + src);
    }
  } catch (e) { console.error('الاسترجاع فشل:', e.message); }
  try { fs.unlinkSync(RESTORE_MARK); } catch (e) {}
})();

const store = dbmod.open(DATA);
// ترحيل التصنيفات القديمة (كتابة حرة) لقايمة محفوظة — مرة واحدة عند أول تشغيل
try { store.migrateCategories(); } catch (e) { console.error('ترحيل التصنيفات:', e.message); }
try { store.repairDemoImages(); } catch (e) { console.error('صور الأصناف التجريبية:', e.message); }
// وقت البرنامج: بنحسبه من أول لحظة عشان لو ساعة الجهاز متأخرة ننبّه ونسجل
try { store.clockCheck(); } catch (e) {}

// ---------- وضع الكاشير: أفعال حساسة لازم رقم المدير ----------
function pinHash(pin, salt) {
  return require('crypto').createHash('sha256').update(String(salt) + ':' + String(pin)).digest('hex');
}
// صيغة 1.4.0 القديمة (من غير ملح) — بنقبلها مرة واحدة ونرقّيها للصيغة الجديدة
function pinHashLegacy(pin) {
  return require('crypto').createHash('sha256').update('cs:' + String(pin)).digest('hex');
}
function pinVerify(pin) { return store.verifyPin(pin); }
// 1.5.17: أي مستخدم (مدير/كاشير) بيتحقق من جدول المستخدمين، وصاحب المحل من الإعدادات
function userByPin(pin) { try { return store.userVerify(pin); } catch (e) { return null; } }
function managerByPin(pin) {
  const u = userByPin(pin);
  if (u && u.role === 'manager') return u;
  if (pinVerify(pin)) return { id: 0, name: 'المدير', role: 'manager', owner: true };
  return null;
}
// ملح عشوائي لكل تثبيت — من غيره رقم قصير بيتكسر بالتخمين
function pinSalt() {
  const st = store.allSettings();
  if (st.managerSalt) return st.managerSalt;
  const s = require('crypto').randomBytes(16).toString('hex');
  store.setSetting('managerSalt', s);
  return s;
}
function managerOk(req) {
  const st = store.allSettings();
  if (String(st.lockMode) !== '1') return true;
  // القفل بيتحسب على السيرفر — أي محاولة من أي باب بتتعد
  if (Number(st.pinLockUntil || 0) > Date.now()) return false;
  const pin = String(req.headers['x-manager-pin'] || '');
  if (!pin) return false;
  if (managerByPin(pin)) {
    if (Number(st.pinFails || 0) || Number(st.pinLockUntil || 0)) {
      store.setSetting('pinFails', '0');
      store.setSetting('pinLockUntil', '0');
    }
    return true;
  }
  const fails = Number(st.pinFails || 0) + 1;
  if (fails >= 5) {
    store.setSetting('pinFails', '0');
    store.setSetting('pinLockUntil', String(Date.now() + 5 * 60000));
    store.log('قفل رقم المدير', '٥ محاولات غلط', '');
  } else {
    store.setSetting('pinFails', String(fails));
  }
  return false;
}
// الإعدادات اللي بتتبعت للواجهة — من غير بصمة الرقم ولا الملح
function publicSettings(st, manager) {
  const o = Object.assign({}, st);
  if (!manager) { delete o.rent; delete o.rentNote; }
  delete o.managerPinHash;
  delete o.managerSalt;
  delete o.pinFails;
  delete o.pinLockUntil;
  o.hasPin = !!st.managerPinHash;
  return o;
}
// الأرقام الحساسة (التكلفة والأرباح) متتبعتش للكاشير
const HIDDEN = new Set(['cost', 'cogs', 'gross', 'profit', 'profitToday', 'expenses', 'rent', 'rentFull', 'stockPurchases',
  'expectedCash', 'expectedCard', 'expectedTotal', 'closed', 'opening', 'purchases', 'credit', 'collected', 'customerPaid', 'supplierPaid', 'cashIn', 'cardIn']);
function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) { if (HIDDEN.has(k)) continue; o[k] = scrub(v[k]); }
    return o;
  }
  return v;
}
function out(req, res, payload) { json(res, 200, managerOk(req) ? payload : scrub(payload)); }
function needManager(req, res) {
  if (managerOk(req)) return true;
  json(res, 403, { error: 'ده محتاج رقم المدير — اكتبه من «دخول المدير»' });
  return false;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'
};

function send(res, code, body, type) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(code, { 'Content-Type': type || 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(buf);
}
function json(res, code, obj) {
  send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');
}
// رسالة الخطأ اللي بتوصل للمستخدم لازم تكون عربي مفهوم — مش اسم خطأ جافاسكريبت
function fail(res, e) {
  const raw = (e && e.message) ? String(e.message) : String(e);
  const arabic = /[\u0600-\u06FF]/.test(raw);
  if (!arabic) {
    console.error('خطأ داخلي:', raw, (e && e.stack) || '');
    return json(res, 400, { error: 'حصل خطأ غير متوقع في البرنامج — جرّب تاني، ولو اتكرر ابلغ الدعم الفني.' });
  }
  json(res, 400, { error: raw });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      // ٨ ميجا: صورة ٤ ميجا بتبقى ٥.٣ ميجا بعد base64، فلازم الطلب يسمح بيها
      if (size > 8 * 1024 * 1024) { reject(new Error('الطلب كبير أوي')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('بيانات غير صالحة')); }
    });
    req.on('error', reject);
  });
}

// 1.5.35: عنوان مشوّه (%zz) كان بيرمي استثناء جوه decodeURIComponent ويعلّق الطلب
function safeDecode(s) {
  try { return decodeURIComponent(String(s == null ? '' : s)); } catch (e) { return ''; }
}
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  rel = safeDecode(rel.split('?')[0]);
  if (!rel) return send(res, 400, 'العنوان مش صحيح');
  const file = path.join(PUB, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUB)) return send(res, 403, 'ممنوع');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'الصفحة مش موجودة');
    send(res, 200, buf, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });
}

const routes = [];
function route(method, pattern, handler) {
  const parts = pattern.split('/').filter(Boolean);
  routes.push({ method, parts, handler });
}
function match(method, pathname) {
  const segs = pathname.split('/').filter(Boolean);
  for (const r of routes) {
    if (r.method !== method) continue;
    if (r.parts.length !== segs.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < r.parts.length; i++) {
      const p = r.parts[i];
      if (p[0] === ':') params[p.slice(1)] = safeDecode(segs[i]);
      else if (p !== segs[i]) { ok = false; break; }
    }
    if (ok) return { handler: r.handler, params };
  }
  return null;
}

// 1.5.35: بعد النقل/الاسترجاع لازم البرنامج يقوم تاني لوحده.
// قبل كده كان بيقفل بـprocess.exit من غير ما يشغّل restart.js، فالمستخدم يلاقي البرنامج مقفول.
function relaunchAfterExit(extra) {
  try {
    const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'lib', 'restart.js')],
      { detached: true, stdio: 'ignore', cwd: ROOT, env: Object.assign({}, process.env, extra || {}) });
    child.unref();
  } catch (e) { /* هيعيد التشغيل يدوي */ }
  setTimeout(() => { releaseLock(); try { process.exit(0); } catch (e) {} }, 400);
}

// ================= API =================
route('GET', '/api/ping', (req, res) => json(res, 200, {
  app: 'clothing-store', version: VERSION, pid: process.pid, dataDir: DATA
}));

// قفل البرنامج بالكامل (السيرفر + النافذة)
route('POST', '/api/quit', (req, res) => {
  if (!needManager(req, res)) return;
  json(res, 200, { ok: true });
  setTimeout(() => { try { process.exit(0); } catch (e) {} }, 300);
});

// رسالة فشل التحديث: السكربت بيكتبها لو النسخة الجديدة مقلعتش ورجع للقديمة
const UPDATE_FAILED = path.join(DATA, 'update-failed.txt');
route('GET', '/api/state', (req, res) => {
  const st = publicSettings(store.allSettings(), managerOk(req));
  let updFail = '';
  try {
    if (fs.existsSync(UPDATE_FAILED)) {
      updFail = String(fs.readFileSync(UPDATE_FAILED, 'utf8')).trim() || 'التحديث فشل — رجعت للنسخة القديمة، بياناتك سليمة.';
      fs.unlinkSync(UPDATE_FAILED);
    }
  } catch (e) {}
  out(req, res, {
    updateFailed: updFail,
    version: VERSION, settings: st, stats: store.quickStats(),
    today: store.todayStr(), dataDir: DATA, clock: store.clockState(),
    dataWarn: store.dataWarn()
  });
});

// المستخدم شاف تحذير تلف البيانات — بنشيله من الشاشة (بيفضل في السجل)
route('POST', '/api/data/warn/dismiss', (req, res) => {
  if (!needManager(req, res)) return;
  store.clearRecovery();
  json(res, 200, { ok: true });
});

// مدى البحث: البحث بكلمة بيدوّر في كل التواريخ، والفاضي بيقفل على اليوم/المدى المطلوب
function searchRange(qs) {
  const all = qs.get('all') === '1';
  return {
    from: all ? '1970-01-01' : (qs.get('from') || ''),
    to: all ? '2999-12-31' : (qs.get('to') || ''),
    q: String(qs.get('q') || '').trim()
  };
}

route('GET', '/api/products', (req, res, p, qs) =>
  out(req, res, {
    products: store.productList({
      q: qs.get('q') || '', cat: qs.get('cat') || '',
      state: qs.get('state') || '', lowN: Number(qs.get('lowN')) || 0
    })
  }));

route('POST', '/api/products', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const p = store.productSave(body);
  store.log(body && body.id ? 'تعديل صنف' : 'إضافة صنف', p.name, 'سعر البيع ' + (p.price / 100).toFixed(2));
  json(res, 200, { product: p });
});

// استرجاع صنف محذوف
route('POST', '/api/products/:id/restore', (req, res, p) => {
  if (!needManager(req, res)) return;
  const pr = store.productRestore(Number(p.id));
  store.log('استرجاع صنف', pr.name, '');
  json(res, 200, { product: pr });
});

// الأصناف المحذوفة (عشان زرار الاسترجاع)
route('GET', '/api/products/deleted', (req, res) => {
  if (!needManager(req, res)) return;
  json(res, 200, { products: store.productsDeleted() });
});

// تنظيف الصور اليتيمة
route('POST', '/api/images/cleanup', (req, res) => {
  if (!needManager(req, res)) return;
  const n = store.orphanImages();
  store.log('تنظيف صور', String(n) + ' صورة', '');
  json(res, 200, { removed: n });
});

route('DELETE', '/api/products/:id', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  const pr = store.productGet(Number(p.id));
  const r = store.productRemove(Number(p.id), { force: qs.get('force') === '1' });
  store.log('حذف صنف', pr ? pr.name : p.id, r && r.removedQty ? r.removedQty + ' قطعة اتشالت مع الحذف' : '');
  json(res, 200, r);
});

route('GET', '/api/stock', (req, res) => out(req, res, { items: store.stockList(), value: store.stockValue() }));

route('GET', '/api/lookup', (req, res, p, qs) => {
  const hit = store.lookup(qs.get('code') || '');
  if (!hit) return json(res, 404, { error: 'مفيش صنف بالكود ده' });
  out(req, res, hit);   // الكاشير ميشوفش التكلفة
});

route('GET', '/api/sales', (req, res, p, qs) => {
  const r = searchRange(qs);
  out(req, res, { sales: store.salesList(r.from, r.to, r.q) });
});

route('POST', '/api/sales', async (req, res) => {
  const body = await readBody(req);
  const sale = store.saleCreate(body);
  store.log('بيع', 'فاتورة ' + sale.no, (sale.total / 100).toFixed(2) + ' · ' + sale.payment);
  out(req, res, { sale });   // التكلفة والربح متشالين لوضع الكاشير
});

route('GET', '/api/sales/:id', (req, res, p) => {
  const s = store.saleGet(Number(p.id));
  if (!s) return json(res, 404, { error: 'الفاتورة مش موجودة' });
  out(req, res, { sale: s });
});

route('PUT', '/api/sales/:id', async (req, res, p) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  body.id = Number(p.id);
  const r = store.saleEdit(body);
  store.log('تعديل فاتورة', 'فاتورة ' + r.sale.no, r.diff);
  out(req, res, r);
});

route('DELETE', '/api/sales/:id', (req, res, p) => {
  if (!needManager(req, res)) return;
  const r = store.saleRemove(Number(p.id));
  store.log('حذف فاتورة', 'فاتورة ' + r.no, '');
  json(res, 200, r);
});

route('POST', '/api/returns', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const ret = store.saleReturn(body);
  store.log('مرتجع', 'مرتجع ' + ret.no + ' على فاتورة ' + ret.sale_no, (ret.total / 100).toFixed(2));
  json(res, 200, { ret });
});

route('POST', '/api/exchange', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const r = store.saleExchange(body);
  store.log('استبدال', 'فاتورة ' + r.sale.no, 'الفرق ' + (r.diff / 100).toFixed(2));
  json(res, 200, r);
});

// 1.5.28: وضع الكاشير مش بيشوف التكلفة — نفس معاملة /api/sales بالظبط
route('GET', '/api/returns', (req, res, p, qs) => {
  const r = searchRange(qs);
  out(req, res, { returns: store.returnsList(r.from, r.to, r.q) });
});

route('GET', '/api/returns/:id', (req, res, p) => {
  const r = store.returnGet(Number(p.id));
  if (!r) return json(res, 404, { error: 'المرتجع مش موجود' });
  out(req, res, { ret: r });
});

route('GET', '/api/purchases', (req, res, p, qs) => {
  if (!needManager(req, res)) return;    // المشتريات للمدير بس
  const r = searchRange(qs);
  out(req, res, { purchases: store.purchaseList(r.from, r.to, r.q) });
});

route('GET', '/api/purchases/:id', (req, res, p) => {
  if (!needManager(req, res)) return;   // 1.5.35: كانت مفتوحة للكاشير وبتسرّب اسم المورد والإجمالي
  const x = store.purchaseGet(Number(p.id));
  if (!x) return json(res, 404, { error: 'فاتورة المشتريات مش موجودة' });
  out(req, res, { purchase: x });
});

route('POST', '/api/purchases', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const x = store.purchaseCreate(body);
  store.log('فاتورة مشتريات', (x.supplier || 'مورد غير مسمى') + ' — فاتورة ' + x.no, (x.total / 100).toFixed(2));
  out(req, res, { purchase: x });
});

route('DELETE', '/api/purchases/:id', (req, res, p) => {
  if (!needManager(req, res)) return;
  const r = store.purchaseRemove(Number(p.id));
  store.log('حذف فاتورة مشتريات', 'فاتورة ' + r.no, '');
  json(res, 200, r);
});

route('GET', '/api/suppliers', (req, res, p, qs) => {
  if (!needManager(req, res)) return;   // الموردين والباقي عليهم للمدير بس
  out(req, res, { suppliers: store.suppliersList(qs.get('q')) });
});

route('POST', '/api/suppliers', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const sup = store.supplierAdd(body);
  store.log('إضافة مورد', sup.name, sup.phone || '');
  json(res, 200, { supplier: sup, suppliers: store.suppliersList() });
});

route('POST', '/api/suppliers/pay', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const pay = store.supplierPay(body);
  store.log('دفعة لمورد', pay.supplier, (pay.amount / 100).toFixed(2));
  json(res, 200, { payment: pay, suppliers: store.suppliersList() });
});

// ---------- التصنيفات ----------
route('GET', '/api/categories', (req, res, p, qs) =>
  json(res, 200, { categories: store.categoriesList(qs.get('kind') || 'product') }));

// صورة أي تصنيف موجود (من مكتبة الأيقونات المدمجة)
route('POST', '/api/categories/image', async (req, res) => {
  if (!needManager(req, res)) return;
  const b = await readBody(req);
  const r = store.categorySetImage(b.kind || 'product', b.name, b.image);
  store.log('صورة تصنيف', r.name, r.image);
  json(res, 200, { ok: true, category: r, icons: store.CAT_ICONS });
});
route('GET', '/api/categories/icons', (req, res) => json(res, 200, { icons: store.CAT_ICONS }));

route('POST', '/api/categories', async (req, res) => {
  if (!needManager(req, res)) return;
  const b = await readBody(req);
  const c = store.categoryAdd(b.kind || 'product', b.name, b.image);
  store.log('تصنيف جديد', c.name, b.kind || 'product');
  json(res, 200, { category: c });
});

route('POST', '/api/categories/rename', async (req, res) => {
  if (!needManager(req, res)) return;
  const b = await readBody(req);
  const r = store.categoryRename(b.kind || 'product', b.from, b.to);
  store.log('إعادة تسمية تصنيف', String(b.from) + ' → ' + String(b.to), String(r.changed));
  json(res, 200, r);
});

route('POST', '/api/categories/remove', async (req, res) => {
  if (!needManager(req, res)) return;
  const b = await readBody(req);
  const r = store.categoryRemove(b.kind || 'product', b.name, b.replaceWith);
  store.log('حذف تصنيف', String(b.name), 'اتنقل ' + r.moved);
  json(res, 200, r);
});

// ---------- العملاء والآجل ----------
// شاشة العملاء والآجل للمدير بس (الكاشير مش مسموح له يشوفها ولا ينده API بتاعها)
route('GET', '/api/customers', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  out(req, res, { customers: store.customersList(qs.get('q'), qs.get('state') || '') });
});

route('POST', '/api/customers/pay', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const r = store.customerPay(Object.assign({ cashier: body.cashier || '' }, body));
  store.log('تحصيل من عميل', r.customer, (r.amount / 100).toFixed(2) + ' — الباقي ' + (r.due / 100).toFixed(2));
  json(res, 200, r);
});

route('GET', '/api/customers/payments', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  const rg = searchRange(qs);
  json(res, 200, { payments: store.customerPaymentsList(rg.from, rg.to, rg.q) });
});

route('GET', '/api/customers/:name', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  const c = store.customerDetail(decodeURIComponent(p.name));
  out(req, res, { customer: c });
});

// ---------- مكان البيانات ----------
route('GET', '/api/data/info', (req, res) => {
  if (!needManager(req, res)) return;
  const others = datadir.findOther({ root: ROOT, dataDir: DATA });
  let invoices = 0;
  try { invoices = datadir.countInvoices(path.join(DATA, 'store.db')); } catch (e) { invoices = 0; }
  json(res, 200, {
    dataDir: DATA,
    invoices: Math.max(0, invoices || 0),
    migrated: MIGRATION.migrated,
    migrationMessage: MIGRATION.message || '',
    backup: MIGRATION.backup || '',
    others
  });
});

// استيراد بيانات من نسخة تانية: نسخة احتياطية الأول، وبعدين البرنامج يقفل وينقل عند التشغيل الجاي
route('POST', '/api/data/import', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req).catch(() => ({}));
  const dir = String(body && body.dir || '').trim();
  const allowed = datadir.findOther({ root: ROOT, dataDir: DATA }).some(x => x.dir === path.resolve(dir));
  if (!dir || !allowed) return json(res, 400, { error: 'البيانات دي مش من ضمن اللي لقيتها — جرّب تاني' });
  // 1.5.33: مفيش نقل بيانات من غير نسخة احتياطية حقيقية — لو النسخة فشلت، النقل كله بيلغي
  const bkImport = store.backup('pre-import');
  if (!bkImport || !bkImport.ok) {
    return json(res, 500, { error: 'مش قادر أعمل نسخة احتياطية قبل النقل — النقل ملغي وبياناتك زي ما هي' });
  }
  try {
    fs.writeFileSync(IMPORT_MARK, JSON.stringify({ dir: path.resolve(dir), ts: new Date().toISOString() }), 'utf8');
  } catch (e) {
    return json(res, 400, { error: 'مش قادر أجهّز النقل — اتأكد إن فولدر البيانات متاح' });
  }
  store.log('استيراد بيانات', dir, 'هيتنقل بعد إعادة التشغيل');
  json(res, 200, { ok: true, willImport: path.resolve(dir) });
  setTimeout(() => relaunchAfterExit(), 900);
});

// ---------- النسخة الخارجية ----------
route('GET', '/api/drives', (req, res) => {
  if (!needManager(req, res)) return;
  const list = [];
  if (process.platform === 'win32') {
    for (let i = 67; i <= 90; i++) {
      const letter = String.fromCharCode(i) + ':\\';
      try { fs.accessSync(letter); list.push({ path: letter, label: letter }); } catch (e) {}
    }
    try {
      const home = require('os').homedir();
      const gd = path.join(home, 'Google Drive');
      if (fs.existsSync(gd)) list.push({ path: gd, label: 'Google Drive (الجهاز)' });
      const gd2 = path.join(home, 'My Drive');
      if (fs.existsSync(gd2)) list.push({ path: gd2, label: 'My Drive' });
    } catch (e) {}
  }
  json(res, 200, { drives: list, state: store.extBackupState() });
});

route('POST', '/api/backup/external', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const r = store.extBackup(body && body.dir);
  json(res, 200, r);
});

route('GET', '/api/backup/external/list', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  json(res, 200, Object.assign(store.extBackupList(qs.get('dir')), { state: store.extBackupState() }));
});

route('POST', '/api/backup/external/restore', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const file = String(body && body.file || '').trim();
  if (!file || !fs.existsSync(file)) return json(res, 400, { error: 'ملف النسخة مش موجود' });
  if (!/\.db$/i.test(file)) return json(res, 400, { error: 'الملف ده مش نسخة بيانات' });
  // 1.5.33: ملف الاسترجاع لازم يكون قاعدة بيانات سليمة فعلًا — مش أي ملف اسمه .db
  const okFile = (() => {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const t = new DatabaseSync(path.resolve(file), { readOnly: true });
      const row = t.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get();
      const chk = t.prepare('PRAGMA quick_check').get();
      t.close();
      return !!row && String(Object.values(chk || {})[0] || '').toLowerCase() === 'ok';
    } catch (e) { return false; }
  })();
  if (!okFile) return json(res, 400, { error: 'الملف ده تالف أو مش نسخة بيانات من البرنامج — الاسترجاع ملغي' });
  const preBk = store.backup('pre-ext-restore');
  if (!preBk || !preBk.ok) {
    return json(res, 500, { error: 'مش قادر أعمل نسخة أمان قبل الاسترجاع — الاسترجاع ملغي وبياناتك زي ما هي' });
  }
  try {
    fs.writeFileSync(path.join(DATA, 'pending-restore.json'), JSON.stringify({ file: path.resolve(file) }), 'utf8');
  } catch (e) { return json(res, 400, { error: 'مش قادر أجهّز الاسترجاع' }); }
  store.log('استرجاع من نسخة خارجية', file, 'هيتم بعد إعادة التشغيل');
  json(res, 200, { ok: true, willRestore: path.resolve(file) });
  setTimeout(() => relaunchAfterExit(), 900);
});

// ---------- إقفال اليوم ----------
route('GET', '/api/dayclose', (req, res, p, qs) => {
  if (!needManager(req, res)) return;      // إقفال اليوم للمدير بس
  json(res, 200, store.dayClosePreview(qs.get('date')));
});

route('POST', '/api/dayclose', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const c = store.dayCloseSave({
    day: body.day, actualCash: body.actualCash, actualCard: body.actualCard,
    cashier: body.cashier || String(store.allSettings().userName || ''),
    note: body.note, reopen: !!body.reopen
  });
  json(res, 200, { ok: true, close: c });
});

// 1.5.38: ضبط الرصيد الافتتاحي للدرج لليوم (كان دايمًا صفر ومفيش طريقة لتغييره)
route('POST', '/api/dayclose/opening', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const day = String(body.day || store.todayStr()).slice(0, 10);
  const opening = Math.round(Number(toLatinDigits(body.opening)) || 0);
  if (opening < 0) return json(res, 400, { error: 'الرصيد الافتتاحي مينفعش يكون بالسالب' });
  store.setSetting('dayOpening_' + day, String(opening));
  store.log('رصيد افتتاحي ' + day, (opening / 100).toFixed(2), '');
  json(res, 200, { ok: true, day, opening, preview: store.dayClosePreview(day) });
});

route('GET', '/api/daycloses', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  json(res, 200, store.dayClosesList(qs.get('ym')));
});

route('GET', '/api/daycloses/:id', (req, res, p) => {
  if (!needManager(req, res)) return;
  const c = store.dayCloseGet(Number(p.id));
  if (!c) return json(res, 404, { error: 'الإقفال مش موجود' });
  json(res, 200, { close: c });
});

route('GET', '/api/expenses', (req, res, p, qs) => {
  if (!needManager(req, res)) return;    // المصاريف للمدير بس
  const r = searchRange(qs);
  json(res, 200, { expenses: store.expenseList(r.from, r.to, r.q) });
});

route('POST', '/api/expenses', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const ex = store.expenseAdd(body);
  store.log('مصروف', String(ex.cat || ''), (Number(ex.amount || 0) / 100).toFixed(2));
  json(res, 200, { expense: ex });
});

route('DELETE', '/api/expenses/:id', (req, res, p) => {
  if (!needManager(req, res)) return;
  const r = store.expenseRemove(Number(p.id));
  store.log('حذف مصروف', '#' + p.id, '');
  json(res, 200, r);
});

route('GET', '/api/counts', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  const rg = searchRange(qs);
  json(res, 200, { counts: store.countsList(rg.from, rg.to, rg.q) });
});

route('POST', '/api/counts', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const c = store.countSave(body);
  store.log('جرد', 'عدد ' + (c.pieces || 0) + ' قطعة', 'عجز ' + ((c.loss || 0) / 100).toFixed(2));
  json(res, 200, { count: c });
});

route('GET', '/api/counts/:id', (req, res, p) => {
  if (!needManager(req, res)) return;   // 1.5.35: الجرد فيه العجز (خسارة) — للمدير بس
  const c = store.countGet(Number(p.id));
  if (!c) return json(res, 404, { error: 'الجرد مش موجود' });
  json(res, 200, { count: c });
});

route('GET', '/api/reports/day', (req, res, p, qs) => {
  if (!needManager(req, res)) return;    // التقارير للمدير بس
  out(req, res, store.dayReport(qs.get('date')));
});
route('GET', '/api/reports/range', (req, res, p, qs) => {
  // 1.5.35: تقرير الفترة فيه التكلفة والأرباح — كان مفتوح للكاشير (بـjson من غير أي تنقية)
  if (!needManager(req, res)) return;
  out(req, res, store.rangeReport(qs.get('from'), qs.get('to')));
});
route('GET', '/api/reports/month', (req, res, p, qs) => {
  if (!needManager(req, res)) return;    // تقرير الشهر للمدير بس
  out(req, res, store.monthReport(qs.get('ym')));
});

route('GET', '/api/settings', (req, res) => json(res, 200, { settings: publicSettings(store.allSettings(), managerOk(req)) }));

// ---------- المدير والكاشير ----------
route('POST', '/api/manager/pin', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const pin = toLatinDigits(String(body.pin || '').trim());
  if (pin && !/^\d{6,8}$/.test(pin)) return json(res, 400, { error: 'رقم المدير لازم ٦ أرقام على الأقل' });
  store.setSetting('managerPinHash', pin ? pinHash(pin, pinSalt()) : '');
  if (!pin) store.setSetting('lockMode', '0');
  store.log(pin ? 'تغيير رقم المدير' : 'مسح رقم المدير', '', '');
  json(res, 200, { ok: true, hasPin: !!pin });
});

route('POST', '/api/manager/lock', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const st = store.allSettings();
  if (!st.managerPinHash) return json(res, 400, { error: 'مفيش رقم مدير متسجل — سجّله الأول' });
  store.setSetting('lockMode', body && body.on ? '1' : '0');
  store.log(body && body.on ? 'قفل البرنامج (وضع كاشير)' : 'فتح البرنامج (مدير)', '', '');
  json(res, 200, { ok: true, lockMode: store.allSettings().lockMode });
});

// فتح القفل برقم المدير
route('POST', '/api/manager/unlock', async (req, res) => {
  const body = await readBody(req);
  const st = store.allSettings();
  if (String(st.lockMode) !== '1') return json(res, 200, { ok: true, lockMode: '0' });
  const now = Date.now();
  const until = Number(st.pinLockUntil || 0);
  if (until > now) {
    const mins = Math.ceil((until - now) / 60000);
    return json(res, 403, { error: 'محاولات كتير غلط — استنى ' + mins + ' دقيقة وجرّب تاني' });
  }
  // 1.5.35: الأرقام العربية-الهندية مقبولة في رقم المدير
  const pinInput = toLatinDigits(String((body && body.pin) || '').trim());
  const who = managerByPin(pinInput);
  if (!who && userByPin(pinInput)) {
    return json(res, 403, { error: 'الرقم ده لمستخدم كاشير — مفيش صلاحية مدير' });
  }
  if (!who) {
    const fails = Number(store.allSettings().pinFails || 0) + 1;
    store.log('محاولة دخول مدير غلط', 'محاولة ' + fails, '');
    if (fails >= 5) {
      store.setSetting('pinFails', '0');
      store.setSetting('pinLockUntil', String(now + 5 * 60000));
      return json(res, 403, { error: '٥ محاولات غلط — البرنامج مقفول ٥ دقايق' });
    }
    store.setSetting('pinFails', String(fails));
    return json(res, 403, { error: 'الرقم غلط — فاضل ' + (5 - fails) + ' محاولة' });
  }
  store.setSetting('pinFails', '0');
  store.setSetting('pinLockUntil', '0');
  json(res, 200, { ok: true, pin: pinInput, user: { name: who.name, role: who.role } });
});

route('POST', '/api/manager/pin/clear', (req, res) => {
  if (!needManager(req, res)) return;
  store.setSetting('managerPinHash', '');
  store.setSetting('managerSalt', '');
  store.setSetting('lockMode', '0');
  store.log('حذف رقم المدير', 'وضع الكاشير اتقفل خالص', '');
  json(res, 200, { ok: true, hasPin: false });
});

// ---------- المستخدمين (مدير/كاشير) — للمدير بس ----------
// 1.5.35: الدوال كانت موجودة في db.js من غير أي مسار، فأي محاولة تطلع 404
route('GET', '/api/users', (req, res) => {
  if (!needManager(req, res)) return;
  json(res, 200, { users: store.usersList() });
});

route('POST', '/api/users', async (req, res) => {
  if (!needManager(req, res)) return;
  const b = await readBody(req);
  const u = store.userAdd(b.name, b.role, toLatinDigits(String(b.pin || '')));
  store.log('مستخدم جديد', u.name + ' (' + (u.role === 'manager' ? 'مدير' : 'كاشير') + ')', '');
  json(res, 200, { user: u, users: store.usersList() });
});

route('DELETE', '/api/users/:id', (req, res, p) => {
  if (!needManager(req, res)) return;
  const u = store.userRemove(Number(p.id));
  store.log('حذف مستخدم', u.name || ('#' + u.id), '');
  json(res, 200, { ok: true, user: u, users: store.usersList() });
});

route('GET', '/api/audit', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  json(res, 200, { audit: store.auditList(qs.get('limit')) });
});

// الأرقام العربي/الهندية بتتحول لاتيني قبل الحفظ
function toLatinDigits(v) {
  return String(v == null ? '' : v).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

// أسماء الإعدادات بالعربي — السجل بيوري للمستخدم كلام مفهوم مش مفاتيح إنجليزي
const SETTING_LABELS = {
  storeName: 'اسم المحل', storeTag: 'وصف المحل', storePhone: 'رقم الهاتف', storeAddr: 'العنوان',
  rent: 'الإيجار الشهري', rentNote: 'ملاحظة الإيجار', lowStock: 'حد تنبيه المخزون',
  currency: 'العملة', taxRate: 'نسبة الضريبة', taxOn: 'حساب الضريبة', userName: 'اسم الكاشير',
  storeLogo: 'اللوجو', returnPolicy: 'سياسة الاستبدال', taxNumber: 'الرقم الضريبي',
  printNote: 'ملاحظة الطباعة'
};

route('PUT', '/api/settings', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const allowed = ['storeName', 'storeTag', 'storePhone', 'storeAddr', 'rent', 'lowStock', 'currency',
    'rentNote', 'taxRate', 'taxOn', 'userName', 'storeLogo', 'returnPolicy', 'taxNumber', 'printNote',
    'paperWidth', 'printerName', 'stickerW', 'stickerH'];
    // 1.5.29: عرض الورق 58/80 · 1.5.30: الطابعة المختارة · 1.5.31: مقاس استيكر الباركود
  const NUMERIC = ['rent', 'lowStock', 'taxRate', 'stickerW', 'stickerH'];
  for (const k of NUMERIC) if (body[k] !== undefined) body[k] = toLatinDigits(body[k]);
  // 1.5.35: بنخزّن القيمة اللي اتظبطت (مش الخام) — «-40» كان بيتحفظ بالسالب بعد ما الفحص شال السالب
  for (const k of allowed) if (body[k] !== undefined) {
    const clean = store.assertSetting(k, body[k]);
    if (clean !== undefined && clean !== null) body[k] = clean;
  }
  for (const k of allowed) if (body[k] !== undefined) store.setSetting(k, body[k]);
  const changed = Object.keys(body || {}).filter(k => SETTING_LABELS[k] || k in store.allSettings());
  store.log('تعديل الإعدادات', changed.map(k => SETTING_LABELS[k] || k).join('، '), '');
  json(res, 200, { settings: publicSettings(store.allSettings(), managerOk(req)) });
});

// نوع الصورة الحقيقي من أول بايتات الملف (مش من اسمه)
function sniffImage(buf) {
  if (buf.length > 32 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
      buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A &&
      buf.slice(12, 16).toString('ascii') === 'IHDR') return 'png';
  if (buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buf.length > 6 && buf.slice(0, 3).toString('ascii') === 'GIF') return 'gif';
  return '';
}

route('POST', '/api/upload', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  const dataUrl = String(body.dataUrl || '');
  const m = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!m) return json(res, 400, { error: 'الصورة مش مقروءة — استخدم JPG أو PNG' });
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 4 * 1024 * 1024) return json(res, 400, { error: 'الصورة أكبر من ٤ ميجا' });
  const ext = sniffImage(buf);
  if (!ext) return json(res, 400, { error: 'الملف ده مش صورة حقيقية (JPG أو PNG أو WEBP)' });
  if (ext === 'gif') return json(res, 400, { error: 'صور GIF مش مدعومة — حوّلها JPG أو PNG' });
  const dir = path.join(DATA, 'images');
  fs.mkdirSync(dir, { recursive: true });
  const name = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  json(res, 200, { image: name });
});

route('POST', '/api/backup', (req, res) => {
  if (!needManager(req, res)) return;
  const r = store.backup('manual');
  store.log('نسخة احتياطية', r.name || '', '');
  json(res, 200, r);
});
route('GET', '/api/backups', (req, res) => {
  if (!needManager(req, res)) return;
  json(res, 200, { backups: store.backupsList() });
});

// استرجاع نسخة: بيستبدل قاعدة البيانات وبعدها يعيد تشغيل البرنامج لوحده
route('POST', '/api/backups/restore', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req);
  // نسخة أمان من الوضع الحالي قبل الاسترجاع نفسه
  let pre = null;
  // 1.5.29: نسخة الأمان لازم تاخد اسم فريد، ومتلمسش النسخة اللي بنسترجع منها
  pre = store.backup('pre-restore', { unique: true, protect: body && body.name });
  // 1.5.33: مفيش استرجاع من غير نسخة أمان حقيقية
  if (!pre || !pre.ok) {
    return json(res, 500, { error: 'مش قادر أعمل نسخة أمان قبل الاسترجاع — الاسترجاع ملغي وبياناتك زي ما هي' });
  }
  const r = store.restoreBackup(body && body.name);
  store.log('استرجاع نسخة', String((body && body.name) || ''), pre ? 'نسخة أمان: ' + pre.name : '');
  json(res, 200, { ok: true, restored: r.restored, preBackup: pre && pre.name, restarting: true });
  setTimeout(() => {
    try {
      // restart.js بيستنى البورت يفضى (السيرفر القديم يقفل) وبعدها يفتح البرنامج
      const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'lib', 'restart.js')],
        { detached: true, stdio: 'ignore', cwd: ROOT });
      child.unref();
    } catch (e) { /* هيعيد التشغيل يدوي */ }
    setTimeout(() => { try { process.exit(0); } catch (e) {} }, 400);
  }, 300);
});

// تصدير CSV (يفتح في إكسل)
route('GET', '/api/export', (req, res, p, qs) => {
  if (!needManager(req, res)) return;
  const type = qs.get('type') === 'expenses' ? 'expenses' : 'sales';
  let csv = '';
  try {
    csv = store.exportCsv(type, qs.get('from'), qs.get('to'), { manager: managerOk(req) });
  } catch (e) {
    // 1.5.33: الملف اللي مش بيتعمل بيقول السبب — مش صفحة خطأ ولا ملف فاضي
    return fail(res, e);
  }
  if (!csv || csv.length < 20) return json(res, 500, { error: 'التصدير طلع فاضي — مفيش بيانات في المدى ده' });
  const rows = Math.max(0, csv.split('\r\n').filter(Boolean).length - 1);   // ناقص سطر العناوين
  store.log('تصدير إكسل', type + ' ' + (qs.get('from') || '') + ' → ' + (qs.get('to') || ''), rows + ' سطر');
  const name = (type === 'expenses' ? 'expenses-' : 'sales-') + (qs.get('from') || store.todayStr()) + '.csv';
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="' + name + '"',
    'Cache-Control': 'no-store',
    'X-Export-Rows': String(rows)
  });
  res.end(Buffer.from(csv, 'utf8'));
});

// ===== بيانات تجريبية =====
route('GET', '/api/demo', (req, res) => json(res, 200, store.demoStatus()));
route('POST', '/api/demo/load', (req, res) => {
  if (!needManager(req, res)) return;
  const d = store.demoLoad();
  store.log('تحميل بيانات تجريبية',
    d.products + ' صنف، ' + d.sales + ' فواتير، ' + d.expenses + ' مصروف، ' + d.counts + ' جرد', '');
  json(res, 200, { ok: true, demo: d });
});
route('POST', '/api/demo/clear', (req, res) => {
  if (!needManager(req, res)) return;
  const r = store.demoClear();
  store.log('مسح بيانات تجريبية',
    r.removed.products + ' صنف، ' + r.removed.sales + ' فواتير، ' + r.removed.expenses + ' مصروف، ' + r.removed.counts + ' جرد', '');
  json(res, 200, { ok: true, result: r });
});

// ===== التحديث: مفيش أي اتصال بالنت غير لما المستخدم يضغط «تحديث» =====
route('GET', '/api/update/info', (req, res) =>
  json(res, 200, { version: VERSION, updateUrl: update.defaultUrl() }));

route('POST', '/api/update/check', async (req, res) => {
  const body = await readBody(req).catch(() => ({}));
  // 1.5.26: فحص صامت من الواجهة عشان البادج — بيشتغل في وضع الكاشير كمان ومبيسجّلش في السجل
  const silent = !!(body && body.silent);
  if (!silent && !needManager(req, res)) return;
  try {
    const info = await update.check(body && body.url ? String(body.url) : '');
    if (!silent) {
      store.log('فحص تحديث', 'عندك ' + info.current + ' · آخر إصدار ' + info.latest +
        (info.available ? ' (فيه تحديث)' : ' (مفيش أحدث)'), String(info.source || ''));
    }
    json(res, 200, info);
  } catch (e) {
    if (!silent) store.log('فحص تحديث فشل', String(e.message || e), '');
    // الفحص الصامت مبيرجعش 500 عشان ميبانش خطأ في الكونسول — البادج بيسكت وخلاص
    if (silent) return json(res, 200, { available: false, silentError: String(e.message || e) });
    json(res, 500, { error: e.message });
  }
});

route('POST', '/api/update/apply', async (req, res) => {
  if (!needManager(req, res)) return;
  const body = await readBody(req).catch(() => ({}));
  const info = await update.check(body && body.url ? String(body.url) : '');
  if (!info.available) return json(res, 409, { ok: false, error: 'مفيش إصدار أحدث — البرنامج محدّث' });
  // 1.5.33: التحديث بيستبدل ملفات البرنامج — مفيش تحديث من غير نسخة احتياطية ناجحة
  const preUpd = store.backup('pre-update');
  if (!preUpd || !preUpd.ok) {
    return json(res, 500, { ok: false, error: 'مش قادر أعمل نسخة احتياطية قبل التحديث (' +
      ((preUpd && preUpd.error) || 'خطأ غير معروف') + ') — التحديث ملغي وبياناتك زي ما هي' });
  }
  const staged = await update.stage(info, DATA);
  const script = update.startUpdater(ROOT, staged.staging, DATA, { pid: process.pid, port: PORT });
  json(res, 200, { ok: true, version: info.latest, bytes: staged.size, script: path.basename(script) });
  // نقفل النافذة القديمة، ونرفع القفل، وبعدها العملية تقفل — عشان النسخة الجديدة تبدأ لوحدها مرة واحدة
  setTimeout(() => {
    try {
      const rec = JSON.parse(fs.readFileSync(WINPID, 'utf8'));
      const wpid = Number(rec && rec.pid) || 0;
      if (wpid && pidAlive(wpid)) {
        // النافذة نافذة كروم --app ومعه عمليات فرعية — لازم نقفل الشجرة كلها
        // عشان ميفضلش فيه نافذة قديمة مفتوحة جنب الجديدة بعد التحديث
        if (process.platform === 'win32') {
          try { require('child_process').spawn('taskkill', ['/PID', String(wpid), '/T', '/F'],
            { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch (e) {}
        } else { try { process.kill(wpid); } catch (e) {} }
      }
      try { fs.unlinkSync(WINPID); } catch (e) {}
    } catch (e) {}
    releaseLock();
    try { process.exit(0); } catch (e) {}
  }, 1200);
});

route('GET', '/api/barcode.svg', (req, res, p, qs) => {
  try {
    // 1.5.35: من غير كود كان بيرجّع 200 وSVG فاضي (باركود من غير بيانات)
    const code = String(qs.get('code') || '').trim();
    if (!code) return json(res, 400, { error: 'اكتب الكود الأول — مفيش باركود من غير كود' });
    const svg = code128.svg(code, { height: Number(qs.get('h')) || 46 });
    send(res, 200, svg, 'image/svg+xml');
  } catch (e) { fail(res, e); }
});

// ================= الطباعة =================
// 1.5.30: قايمة طابعات ويندوز المثبتة (بالأسماء الحقيقية مش أسماء البورتات)
function listPrinters() {
  const { execFileSync } = require('child_process');
  if (process.platform !== 'win32') return { ok: false, printers: [], note: 'قايمة الطابعات بتظهر على ويندوز بس' };
  const ps = 'Get-Printer | Select-Object Name,Default | ConvertTo-Json -Compress';
  let out = '';
  try {
    out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { encoding: 'utf8', timeout: 8000, windowsHide: true });
  } catch (e) {
    return { ok: false, printers: [], note: 'مش قادر أقرا طابعات ويندوز' };
  }
  let raw = [];
  try { raw = JSON.parse(out || '[]'); } catch (e) { raw = []; }
  if (!Array.isArray(raw)) raw = [raw];
  const printers = raw.filter(x => x && x.Name).map(x => ({
    name: String(x.Name), isDefault: !!(x.Default === true || x.Default === 'True')
  }));
  return { ok: true, printers };
}
route('GET', '/api/printers', (req, res) => {
  const r = listPrinters();
  out(req, res, Object.assign({ printers: r.printers, printersOk: r.ok }, r.note ? { note: r.note } : {}));
});

// طباعة مباشرة على الطابعة المختارة (ويندوز).
// 1.5.33: «اتبعتت للطابعة» كانت بتتقال بمجرد إن أمر ويندوز ما رفضش — حتى لو الطابعة مفصولة
// أو الورق خلص. دلوقتي بنتأكد من الطابعة نفسها ومن إن المهمة وصلت للسبولر قبل ما نقول تم.
const PRINTER_STATUS_AR = {
  Offline: 'الطابعة مفصولة (Offline) — وصّلها وشغّلها',
  PaperOut: 'الورق خلص في الطابعة',
  PaperJam: 'فيه ورق متزنق في الطابعة',
  Error: 'الطابعة فيها خطأ',
  NotAvailable: 'الطابعة مش متاحة للويندوز',
  NoToner: 'الحبر/التونر خلص',
  DoorOpen: 'باب الطابعة مفتوح',
  UserIntervention: 'الطابعة محتاجة تدخل من حد',
  Paused: 'الطابعة موقوفة (Paused)'
};
function psQuote(s) { return String(s).replace(/'/g, "''"); }

// 1.5.35: الطباعة المباشرة على طابعة معيّنة.
// المشكلة القديمة: Start-Process -Verb PrintTo على ملف .html مبيمشيش على كروم/إيدج
// (مفيش معالج HTML مسجل ليهم للطباعة المباشرة)، فالطباعة كانت تفشل أو تفتح نافذة.
// الحل: بنحوّل الصفحة PDF بكروم/إيدج المخفي، وبعدين نطبع الـPDF على الطابعة المختارة.
function findPrintBrowser() {
  const cands = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  for (const c of cands) { try { if (c && fs.existsSync(c)) return c; } catch (e) {} }
  return '';
}
function printToPrinter(printer, html) {
  const { execFileSync } = require('child_process');
  if (process.platform !== 'win32') return { ok: false, error: 'الطباعة المباشرة على ويندوز بس — بنطبع من نافذة الطباعة' };
  const name = String(printer || '').replace(/[\r\n]/g, ' ').trim();
  if (!name) return { ok: false, error: 'مفيش طابعة مختارة — بنطبع من نافذة الطباعة' };
  const dir = path.join(DATA, 'print');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  // تنظيف ملفات الطباعة القديمة (أكتر من يومين)
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(dir)) {
      if (!/^print-\d+\.(html|pdf)$/.test(f)) continue;
      const full = path.join(dir, f);
      try { if (now - fs.statSync(full).mtimeMs > 2 * 86400000) fs.rmSync(full, { force: true }); } catch (e) {}
    }
  } catch (e) {}
  const file = path.join(dir, 'print-' + Date.now() + '.html');
  try { fs.writeFileSync(file, html, 'utf8'); } catch (e) { return { ok: false, error: 'مش قادر أكتب ملف الطباعة' }; }
  const nm = psQuote(name), fl = psQuote(file);
  const pdf = psQuote(file.replace(/\.html$/, '.pdf'));
  const profile = psQuote(path.join(dir, 'browser-profile'));
  const uri = psQuote('file:///' + file.replace(/\\/g, '/'));
  const q1 = x => "'" + x + "'";   // اقتباس PowerShell لمعلَم فيه مسافات
  const browser = findPrintBrowser();
  const ps = [
    "$ErrorActionPreference='Stop'",
    '$o = @{ ok=$false; job=$false; status=\'\'; why=\'\'; how=\'\' }',
    'try {',
    "  $p = Get-Printer -Name '" + nm + "' -ErrorAction Stop",
    '  $o.status = [string]$p.PrinterStatus',
    "  $good = @('Normal','Idle','Printing','Processing','WarmingUp')",
    '  if ($good -notcontains $o.status) { $o.why = \'status:\' + $o.status }',
    '  else {',
    browser ? "    $exe = '" + psQuote(browser) + "'" : '    $exe = \'\'',
    '    if ($exe -and (Test-Path $exe)) {',
    "      & $exe --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir=" + q1(profile) + " --no-pdf-header-footer --print-to-pdf=" + q1(pdf) + ' ' + q1(uri) + ' 2>$null | Out-Null',
    '      for ($i=0; $i -lt 60 -and -not (Test-Path ' + q1(pdf) + '); $i++) { Start-Sleep -Milliseconds 250 }',
    '    }',
    '    if (Test-Path ' + q1(pdf) + ') {',
    '      Start-Process -FilePath ' + q1(pdf) + " -Verb PrintTo -ArgumentList '" + nm + "' -ErrorAction Stop",
    "      $o.how = 'pdf'",
    '    } else {',
    "      Start-Process -FilePath '" + fl + "' -Verb PrintTo -ArgumentList '" + nm + "' -ErrorAction Stop",
    "      $o.how = 'html'",
    '    }',
    '    $o.ok = $true',
    '    # مراقبة الطابور اختيارية: لو الويندوز مفيهوش الأمر ده، مبنفشلش الطباعة',
    '    try {',
    '      for ($i=0; $i -lt 16; $i++) {',
    "        $j = @(Get-PrintJob -PrinterName '" + nm + "' -ErrorAction SilentlyContinue)",
    '        if ($j.Count -gt 0) { $o.job = $true; break }',
    '        Start-Sleep -Milliseconds 250',
    '      }',
    '    } catch { }',
    '  }',
    "} catch { $o.why = 'err:' + $_.Exception.Message }",
    '$o | ConvertTo-Json -Compress'
  ].join('\n');
  let out = '';
  try {
    out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { encoding: 'utf8', timeout: 25000, windowsHide: true });
  } catch (e) {
    return { ok: false, error: 'الطباعة المباشرة فشلت — بنطبع من نافذة الطباعة', file, printer: name };
  }
  let r = null;
  try { r = JSON.parse(String(out || '').trim() || '{}'); } catch (e) { r = null; }
  if (!r) return { ok: false, error: 'مش قادر أتأكد من الطباعة — بنطبع من نافذة الطباعة', file, printer: name };
  const why = String(r.why || '');
  if (why.indexOf('status:') === 0) {
    const st = why.slice(7);
    const ar = PRINTER_STATUS_AR[st] || ('الطابعة حالتها: ' + st);
    return { ok: false, error: ar + ' — الورقة مطلعتش. بنطبع من نافذة الطباعة كمان', file, printer: name, status: st };
  }
  if (why) {
    return { ok: false, error: 'الطباعة المباشرة فشلت (' + why + ') — بنطبع من نافذة الطباعة', file, printer: name };
  }
  if (r.job) return { ok: true, verified: true, file, printer: name, status: String(r.status || '') };
  // الطابعة سليمة والمهمة اتبعتت، بس مشفناهاش في الطابور (طابعات كتير بتخلص فورًا)
  return { ok: true, verified: false, file, printer: name, status: String(r.status || ''),
    note: 'اتبعتت للطابعة — لو الورقة مطلعتش، اضغط إعادة طباعة' };
}
// بيبني نفس صفحة الطباعة على السيرفر وبعدها يبعتها للطابعة المختارة
route('POST', '/api/print', async (req, res) => {
  // 1.5.35: الطباعة مش فعل مدير — الكاشير لازم يطبع فاتورته (كان مقفول بـneedManager)
  const body = await readBody(req).catch(() => ({}));
  const kind = String((body && body.kind) || 'test');
  const st = store.allSettings();
  let html = '';
  try {
    if (kind === 'sale') {
      const s = store.saleGet(Number(body.id));
      if (!s) return json(res, 404, { ok: false, error: 'الفاتورة مش موجودة' });
      try { s.ret = store.returnByNewSale(s.id); } catch (e) {}
      html = body.fmt === 'a4' ? print.invoiceA4(s, st) : print.receipt80(s, st);
    } else if (kind === 'sticker') {
      // 1.5.31: استيكر صنف واحد — بعدد نسخ
      const v = store.stockList().find(x => Number(x.id) === Number(body.id));
      if (!v) return json(res, 404, { ok: false, error: 'الصنف مش موجود' });
      html = print.sticker(v, st, { copies: Number(body.copies) || 1, w: body.w, h: body.h });
    } else if (kind === 'close') {
      // 1.5.37: تقرير الإقفال فيه الدرج والعجز — الطباعة المباشرة كانت بتعدي للكاشير
      // (المستند نفسه 403، لكن طلب الطباعة بنوع «إقفال» مكانش بيفحص صلاحية)
      if (!needManager(req, res)) return;
      const c = store.dayCloseGet(Number(body.id));
      if (!c) return json(res, 404, { ok: false, error: 'الإقفال مش موجود' });
      html = print.closeReport(c, st, body.fmt === 'a4' ? 'a4' : '80');
    } else {
      const sample = {
        no: 9999, ts: store.nowTs(), subtotal: 45000, discount: 0, tax: 0, total: 45000, cogs: 0,
        payment: 'نقدي', customer: 'عميل تجريبي', note: 'فاتورة تجريبية للطابعة',
        paid_cash: 45000, paid_card: 0, due: 0,
        items: [{ name: 'صنف تجريبي للطباعة', size: 'M', color: 'أبيض', qty: 1, price: 45000 }]
      };
      html = print.receipt80(sample, st);
    }
  } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
  const printer = String((body && body.printer) || st.printerName || '').trim();
  const r = printToPrinter(printer, html);
  json(res, 200, r);
});

route('GET', '/print/sale/:id', (req, res, p, qs) => {
  const s = store.saleGet(Number(p.id));
  if (!s) return send(res, 404, 'الفاتورة مش موجودة');
  const st = store.allSettings();
  // 1.5.29: فاتورة الاستبدال لازم توضّح القطع الراجعة والفرق
  try { s.ret = store.returnByNewSale(s.id); } catch (e) {}
  send(res, 200, qs.get('fmt') === 'a4' ? print.invoiceA4(s, st) : print.receipt80(s, st));
});

route('GET', '/print/close/:id', (req, res, p, qs) => {
  if (!needManager(req, res)) return;   // 1.5.35: تقرير الإقفال كامل — للمدير بس
  const c = store.dayCloseGet(Number(p.id));
  if (!c) return send(res, 404, 'الإقفال مش موجود');
  send(res, 200, print.closeReport(c, store.allSettings(), qs.get('fmt') === 'a4' ? 'a4' : '80'));
});

// طباعة تجريبية: فاتورة وهمية عشان تعاير الطابعة قبل أول بيعة حقيقية
route('GET', '/print/test', (req, res, p, qs) => {
  const st = store.allSettings();
  const sample = {
    no: 9999, ts: store.nowTs(), subtotal: 45000, discount: 0, tax: 0, total: 45000, cogs: 0,
    payment: 'نقدي', customer: 'عميل تجريبي', note: 'فاتورة تجريبية للطابعة',
    paid_cash: 45000, paid_card: 0, due: 0,
    items: [{ name: 'صنف تجريبي للطباعة', size: 'M', color: 'أبيض', qty: 1, price: 45000 }]
  };
  send(res, 200, qs.get('fmt') === 'a4' ? print.invoiceA4(sample, st) : print.receipt80(sample, st));
});

// 1.5.31: استيكر باركود لصنف واحد — بيستخدم في المعاينة وفي الطباعة من نافذة ويندوز
route('GET', '/print/sticker/:id', (req, res, p, qs) => {
  const v = store.stockList().find(x => Number(x.id) === Number(p.id));
  if (!v) return send(res, 404, 'الصنف مش موجود');
  const copies = Number(qs.get('copies')) || 1;
  send(res, 200, print.sticker(v, store.allSettings(), { copies, w: qs.get('w'), h: qs.get('h') }));
});

// 1.5.31: هل مقاس الاستيكر المختار يكفي باركود الصنف؟ (المعاينة بتنبّه لو صغير)
route('GET', '/api/sticker-info/:id', (req, res, p, qs) => {
  const v = store.stockList().find(x => Number(x.id) === Number(p.id));
  if (!v) return json(res, 404, { ok: false, error: 'الصنف مش موجود' });
  json(res, 200, print.stickerFit(v, store.allSettings(), { w: qs.get('w'), h: qs.get('h') }));
});

route('GET', '/print/labels', (req, res, p, qs) => {
  const ids = String(qs.get('ids') || '').split(',').map(Number).filter(Boolean);
  const all = store.stockList();
  const list = ids.length ? all.filter(v => ids.includes(v.id)) : all;
  const st = store.allSettings();
  send(res, 200, print.labels(list, st, { cols: Number(qs.get('cols')) || 3, per: qs.get('per') === '1' }));
});

// ================= التشغيل =================
const server = http.createServer((req, res) => {
  const u = url.parse(req.url, true);
  const pathname = u.pathname || '/';
  const qs = new URLSearchParams(u.query || {});

  // 1.5.33: حارس الباب — أي طلب مش جاي من نافذة البرنامج بيترفض قبل أي قراءة أو كتابة
  const bad = guardMod.check(req, PORT);
  if (bad) {
    res.writeHead(bad.code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Vary': 'Origin'
    });
    return res.end(JSON.stringify({ error: bad.error }));
  }

  if (pathname.startsWith('/img/')) {
    const f = path.join(DATA, 'images', path.basename(safeDecode(pathname.slice(5))));
    if (!fs.existsSync(f)) return send(res, 404, '');
    const ext = path.extname(f).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'max-age=604800', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(f));
  }
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/print/')) {
    return serveStatic(req, res, pathname);
  }
  const hit = match(req.method, pathname);
  if (!hit) return json(res, 404, { error: 'مسار غير معروف' });

  // وقت المحل المحلي جاي من المتصفح مع كل طلب (التاريخ والوقت بتوقيت صاحب المحل).
  // 1.5.33: الوقت بيتقفل على الطلب ده لوحده — طلب تاني في نفس اللحظة مبيغيّرش وقته
  const localNow = req.headers['x-local-now'] || '';

  store.withNow(localNow, () => Promise.resolve()
    .then(() => hit.handler(req, res, hit.params, qs))
    .catch(e => {
      if (!res.headersSent) fail(res, e);
      else try { res.end(); } catch (_) {}
    }));
});

// البورت ممكن يكون لسه ماسكه نسخة قديمة (تحديث لسه بيقفل). بنستنى ونجرّب تاني
// بدل ما نفتح نافذة من غير سيرفر بيانات.
let portTries = 0;
const PORT_WAIT_S = Number(process.env.STORE_PORT_WAIT_S || 15);
function listenNow() {
  server.listen(PORT, '127.0.0.1', () => {
    const bk = store.backupIfNeeded();
    console.log('  محل الملابس — إصدار ' + VERSION);
    console.log('  شغال على http://127.0.0.1:' + PORT);
    console.log('  البيانات في: ' + DATA);
    if (bk && bk.ok && !bk.skipped) console.log('  نسخة احتياطية يومية: ' + bk.name);
  });
}
server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    portTries++;
    if (portTries <= PORT_WAIT_S) {
      if (portTries === 1) {
        console.log('  المنفذ ' + PORT + ' لسه مشغول — بستنى النسخة القديمة تقفل (' + PORT_WAIT_S + ' ثانية)…');
      }
      setTimeout(listenNow, 1000);
      return;
    }
    console.log('');
    console.log('  في نسخة قديمة لسه شغالة وماسكة المنفذ ' + PORT + '.');
    console.log('  اقفلها الأول (من نافذتها: خروج) وبعدين شغّل البرنامج تاني.');
    console.log('');
    process.exit(13);
  }
  console.error('خطأ في السيرفر:', e && e.message || e);
  process.exit(1);
});
listenNow();

process.on('uncaughtException', (e) => { console.error('خطأ غير متوقع:', e && e.stack || e); });
