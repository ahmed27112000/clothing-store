// طبقة البيانات — SQLite محلي (node:sqlite الجوّاني في Node 22، مفيش أي مكتبة برّه)
// كل الفلوس بتتخزن بالقروش (عدد صحيح) عشان مفيش كسور عشرية بتتراكم.
'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS products (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT NOT NULL,
  cat     TEXT DEFAULT '',
  cost    INTEGER NOT NULL DEFAULT 0,
  price   INTEGER NOT NULL DEFAULT 0,
  image   TEXT DEFAULT '',
  active  INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS variants (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  size       TEXT DEFAULT '',
  color      TEXT DEFAULT '',
  code       TEXT UNIQUE,
  qty        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_variants_product ON variants(product_id);

CREATE TABLE IF NOT EXISTS sales (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  no       INTEGER NOT NULL,
  ts       TEXT NOT NULL,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  tax      INTEGER NOT NULL DEFAULT 0,
  total    INTEGER NOT NULL DEFAULT 0,
  cogs     INTEGER NOT NULL DEFAULT 0,
  payment  TEXT DEFAULT 'نقدي',
  customer TEXT DEFAULT '',
  note     TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_sales_ts ON sales(ts);

CREATE TABLE IF NOT EXISTS sale_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  variant_id INTEGER,
  name       TEXT NOT NULL,
  size       TEXT DEFAULT '',
  color      TEXT DEFAULT '',
  qty        INTEGER NOT NULL,
  price      INTEGER NOT NULL,
  cost       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_items_sale ON sale_items(sale_id);

CREATE TABLE IF NOT EXISTS returns (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  no         INTEGER NOT NULL,
  ts         TEXT NOT NULL,
  sale_id    INTEGER,
  sale_no    INTEGER,
  total      INTEGER NOT NULL DEFAULT 0,
  cogs       INTEGER NOT NULL DEFAULT 0,
  new_sale_id INTEGER,
  cashier    TEXT DEFAULT '',
  note       TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_returns_ts ON returns(ts);

-- العملاء (اسم + رقم) والموردين المسجلين
CREATE TABLE IF NOT EXISTS customers (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  name  TEXT UNIQUE,
  phone TEXT DEFAULT ''
);
-- التصنيفات (أصناف) وبنود المصاريف: قوايم محفوظة بدل الكتابة الحرة
CREATE TABLE IF NOT EXISTS categories (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  kind  TEXT NOT NULL DEFAULT 'product',
  name  TEXT NOT NULL,
  sort  INTEGER NOT NULL DEFAULT 0,
  image TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cat_kind_name ON categories(kind, name);

-- 1.5.17: المستخدمين (مدير/كاشير) — كل واحد برقمه السري
CREATE TABLE IF NOT EXISTS users (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  role      TEXT NOT NULL DEFAULT 'cashier',
  pinHash   TEXT NOT NULL,
  salt      TEXT NOT NULL,
  createdAt TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_name ON users(name);

-- دفعات العملاء (تحصيل آجل) — كل دفعة بتتوزع على أقدم الفواتير الأول
CREATE TABLE IF NOT EXISTS customer_payments (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  customer TEXT NOT NULL,
  amount   INTEGER NOT NULL DEFAULT 0,
  ts       TEXT NOT NULL,
  cashier  TEXT DEFAULT '',
  note     TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_cpay_ts ON customer_payments(ts);
CREATE INDEX IF NOT EXISTS ix_cpay_name ON customer_payments(customer);

CREATE TABLE IF NOT EXISTS suppliers (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT UNIQUE,
  phone   TEXT DEFAULT '',
  note    TEXT DEFAULT '',
  created TEXT
);

-- فواتير المشتريات (بضاعة داخلة من المورد)
CREATE TABLE IF NOT EXISTS purchases (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  no       INTEGER NOT NULL,
  ts       TEXT NOT NULL,
  supplier TEXT DEFAULT '',
  total    INTEGER NOT NULL DEFAULT 0,
  paid     INTEGER NOT NULL DEFAULT 0,
  due      INTEGER NOT NULL DEFAULT 0,
  note     TEXT DEFAULT '',
  deleted  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_purchases_ts ON purchases(ts);

CREATE TABLE IF NOT EXISTS purchase_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL,
  variant_id  INTEGER,
  name        TEXT,
  size        TEXT,
  color       TEXT,
  qty         INTEGER NOT NULL DEFAULT 0,
  cost        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_pitems_pid ON purchase_items(purchase_id);

-- دفعات للموردين (بتقلل الباقي)
CREATE TABLE IF NOT EXISTS supplier_payments (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       TEXT NOT NULL,
  supplier TEXT DEFAULT '',
  amount   INTEGER NOT NULL DEFAULT 0,
  note     TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_suppay_ts ON supplier_payments(ts);

CREATE TABLE IF NOT EXISTS return_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id    INTEGER NOT NULL,
  sale_item_id INTEGER,
  variant_id   INTEGER,
  name         TEXT,
  size         TEXT DEFAULT '',
  color        TEXT DEFAULT '',
  qty          INTEGER NOT NULL,
  price        INTEGER NOT NULL DEFAULT 0,
  cost         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_ritems ON return_items(return_id);

CREATE TABLE IF NOT EXISTS requests (
  key  TEXT PRIMARY KEY,
  ts   TEXT NOT NULL,
  kind TEXT DEFAULT '',
  ref  INTEGER
);

CREATE TABLE IF NOT EXISTS audit (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     TEXT NOT NULL,
  actor  TEXT DEFAULT '',
  action TEXT NOT NULL,
  ref    TEXT DEFAULT '',
  detail TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_audit_ts ON audit(ts);

CREATE TABLE IF NOT EXISTS day_closes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  day           TEXT NOT NULL,
  ts            TEXT NOT NULL,
  expected_cash INTEGER NOT NULL DEFAULT 0,
  actual_cash   INTEGER NOT NULL DEFAULT 0,
  diff          INTEGER NOT NULL DEFAULT 0,
  expected_card INTEGER NOT NULL DEFAULT 0,
  actual_card   INTEGER NOT NULL DEFAULT 0,
  invoices      INTEGER NOT NULL DEFAULT 0,
  opening       INTEGER NOT NULL DEFAULT 0,
  cashier       TEXT DEFAULT '',
  note          TEXT DEFAULT '',
  reopen_of     INTEGER,
  locked        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_close_day ON day_closes(day);

CREATE TABLE IF NOT EXISTS expenses (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     TEXT NOT NULL,
  cat    TEXT DEFAULT '',
  amount INTEGER NOT NULL,
  note   TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_exp_ts ON expenses(ts);

CREATE TABLE IF NOT EXISTS counts (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     TEXT NOT NULL,
  note   TEXT DEFAULT '',
  pieces INTEGER NOT NULL DEFAULT 0,
  diff   INTEGER NOT NULL DEFAULT 0,
  loss   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS count_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  count_id   INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
  variant_id INTEGER,
  name       TEXT NOT NULL,
  size       TEXT DEFAULT '',
  color      TEXT DEFAULT '',
  expected   INTEGER NOT NULL,
  actual     INTEGER NOT NULL,
  cost       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_citems ON count_items(count_id);
`;

function p2(n) { return String(n).padStart(2, '0'); }

// «دلوقتي» بتوقيت المحل: المتصفح بيبعت وقته المحلي مع كل طلب، فالسيرفر بيستخدمه
// بدل توقيت الجهاز (اللي ممكن يكون UTC على سيرفر أو جهاز مضبوط غلط).
let NOW_OVERRIDE = '';
const NOW_SKEW_MS = Number(process.env.STORE_NOW_SKEW || 10 * 60 * 1000);   // ±١٠ دقايق مسموحة
// 1.5.33: وقت كل طلب في سياقه هو — طلبين في نفس اللحظة (فاتورة + جرد مثلًا) مبيتلبّسوش وقت بعض.
// قبل كده كان متغيّر واحد مشترك: طلب تاني كان بيغيّره وهو الأول لسه بيقرا جسم الطلب.
const NOW_CTX = new (require('node:async_hooks').AsyncLocalStorage)();
function cleanNow(ts) {
  const t = String(ts || '');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t)) return '';
  if (NOW_SKEW_MS > 0) {
    const client = new Date(t.replace(' ', 'T')).getTime();
    // وقت المتصفح بعيد أوي عن وقت الجهاز = ساعة متزوّرة أو مظبوطة غلط → نستخدم وقت الجهاز
    if (!isFinite(client) || Math.abs(Date.now() - client) > NOW_SKEW_MS) return '';
  }
  return t;
}
function setNow(ts) { NOW_OVERRIDE = cleanNow(ts); }
// السيرفر بيلفّ كل طلب في withNow — الوقت بيفضل بتاع الطلب ده لحد ما يخلص
function withNow(ts, fn) { return NOW_CTX.run(cleanNow(ts), fn); }
function currentNow() {
  const ctx = NOW_CTX.getStore();
  return typeof ctx === 'string' ? ctx : NOW_OVERRIDE;
}
// ---------- حماية من ساعة الجهاز ----------
// الوقت بييجي من ساعة الكمبيوتر. لو اتغيّر لورا، بنمنع تسجيل تاريخ قديم:
// بنستخدم «آخر وقت معروف» المسجل في قاعدة البيانات، وبنطلع تحذير للمستخدم.
let CLOCK_FLOOR = '';      // آخر وقت معروف (وقت البرنامج)
let CLOCK_SKEW = 0;        // الساعة رجعت كام ثانية لورا
let CLOCK_LOGGED = false;  // كتبنا التحذير في السجل؟
const BOOT_MS = Date.now();  // بداية التشغيل — بنحسب منها الوقت اللي عدّى
function clockFloorSet(ts) {
  const t = String(ts || '');
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t)) CLOCK_FLOOR = t;
}
function clockState() {
  return { floor: CLOCK_FLOOR, skew: CLOCK_SKEW, skewed: CLOCK_SKEW > 300 };
}
function fmtTs(d) {
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
    p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
}
// وقت البرنامج: مستقل عن ساعة الكمبيوتر.
// - لو ساعة الجهاز طبيعية (مش راجعة لورا) → بناخد وقتها.
// - لو رجعت لورا → وقت البرنامج = آخر وقت معروف + الوقت اللي عدّى من آخر تشغيل،
//   فالساعة بتكمل تقدّم ومبتسجلش تاريخ قديم أبدًا.
function nowTs(d) {
  if (!d) { const ov = currentNow(); if (ov) return ov; }
  const explicit = !!d;
  d = d || new Date();
  let ts = fmtTs(d);
  if (!explicit) {
    if (CLOCK_FLOOR && ts < CLOCK_FLOOR) {
      const floorMs = new Date(CLOCK_FLOOR.replace(' ', 'T')).getTime();
      const progMs = floorMs + Math.max(0, Date.now() - BOOT_MS);
      ts = fmtTs(new Date(progMs));
      CLOCK_SKEW = Math.max(0, Math.round((progMs - d.getTime()) / 1000));
    } else {
      CLOCK_SKEW = 0;
    }
    if (!CLOCK_FLOOR || ts > CLOCK_FLOOR) CLOCK_FLOOR = ts;   // وقت البرنامج مبيترجعش لورا أبدًا
  }
  return ts;
}
function todayStr(d) { return nowTs(d).slice(0, 10); }
function ymOf(dateStr) { return String(dateStr).slice(0, 7); }
function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return todayStr(dt);
}
function addMonths(ym, n) {
  let [y, m] = ym.split('-').map(Number);
  m += n;
  while (m > 12) { m -= 12; y += 1; }
  while (m < 1) { m += 12; y -= 1; }
  return y + '-' + p2(m);
}

// ---------- فحص سلامة ملف البيانات قبل فتحه ----------
// 1.5.33: الملف التالف كان بيفتح قاعدة فاضية والبرنامج بيكتب فوقها من غير ما حد يعرف.
// الفحص بيتم على نسخة (مش على الأصل) عشان ملفات WAL متتحركش، والأصل مبيتلمسش خالص.
function dbFileCheck(p) {
  let db = null;
  const tmpFiles = [];
  try {
    const st = fs.statSync(p);
    if (!st.size) return { ok: false, why: 'حجم الملف صفر' };
    if (st.size < 1024) return { ok: false, why: 'الملف أصغر من إنه يكون قاعدة بيانات' };
    const head = Buffer.alloc(16);
    const fd = fs.openSync(p, 'r');
    try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    if (head.toString('latin1') !== 'SQLite format 3\u0000') return { ok: false, why: 'الملف مش قاعدة بيانات سليمة' };
    const copy = p + '.check-' + process.pid;
    fs.copyFileSync(p, copy); tmpFiles.push(copy);
    for (const sfx of ['-wal', '-shm']) {
      if (fs.existsSync(p + sfx)) { fs.copyFileSync(p + sfx, copy + sfx); tmpFiles.push(copy + sfx); }
    }
    db = new DatabaseSync(copy);
    const row = db.prepare('PRAGMA quick_check').get();
    const val = row ? String(Object.values(row)[0] || '') : '';
    if (val.toLowerCase() !== 'ok') return { ok: false, why: 'الفحص الداخلي طلع: ' + val };
    return { ok: true };
  } catch (e) {
    return { ok: false, why: String((e && e.message) || e) };
  } finally {
    try { if (db) db.close(); } catch (e) {}
    for (const f of tmpFiles) { try { fs.rmSync(f, { force: true }); } catch (e) {} }
  }
}

// أحدث نسخة احتياطية سليمة فعلًا (ملف مقروء + قاعدة بيانات + فيها جدول المبيعات)
function newestGoodBackup(backupsDir) {
  let names = [];
  try { names = fs.readdirSync(backupsDir).filter(f => /^store-.*\.db(\.gz)?$/.test(f)).sort().reverse(); } catch (e) { return null; }
  for (const f of names) {
    const full = path.join(backupsDir, f);
    let tmp = null;
    try {
      if (/\.gz$/.test(f)) {
        tmp = path.join(backupsDir, '.check-' + process.pid + '.db');
        fs.writeFileSync(tmp, require('zlib').gunzipSync(fs.readFileSync(full)));
      }
      const target = tmp || full;
      const chk = dbFileCheck(target);
      if (chk.ok) return { name: f, path: target, gz: !!tmp };
    } catch (e) { /* النسخة دي مش مقروءة — نشوف اللي بعدها */ }
  }
  return null;
}

function open(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'store.db');
  const backupsDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  // 1.5.33: لو ملف البيانات تلف، بنحطه على جنب (مش بنمسحه) ونرجّع أحدث نسخة سليمة،
  // وبنطلع تحذير واضح للمستخدم بدل ما البرنامج يفتح فاضي ويكتب فوق بيانات المحل.
  let RECOVERY = null;
  if (fs.existsSync(dbPath)) {
    const chk = dbFileCheck(dbPath);
    if (!chk.ok) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const aside = path.join(dataDir, 'store.db.corrupt-' + stamp);
      const moved = [];
      for (const sfx of ['', '-wal', '-shm']) {
        try { if (fs.existsSync(dbPath + sfx)) { fs.renameSync(dbPath + sfx, aside + sfx); moved.push(aside + sfx); } } catch (e) {}
      }
      const good = newestGoodBackup(backupsDir);
      let restored = '';
      if (good) {
        try {
          const src = good.gz ? good.path : good.path;
          fs.copyFileSync(src, dbPath);
          restored = good.name;
        } catch (e) { restored = ''; }
      }
      RECOVERY = {
        corrupt: aside, why: chk.why, moved, restored,
        empty: !restored,
        ts: new Date().toISOString()
      };
      try { if (good && good.gz) fs.rmSync(good.path, { force: true }); } catch (e) {}
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 4000');
  db.exec(SCHEMA);
  // آخر وقت معروف من التشغيل اللي فات (حماية من ساعة الجهاز لو رجعت لورا)
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'lastSeenTime'").get();
    if (row && row.value) clockFloorSet(row.value);
  } catch (e) {}
  for (const mig of ["ALTER TABLE products ADD COLUMN image TEXT DEFAULT ''",
                     "ALTER TABLE sales ADD COLUMN tax INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE counts ADD COLUMN over_qty INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE counts ADD COLUMN short_qty INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN paid_later INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN paid_cash INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN paid_card INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN due INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE products ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE expenses ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE counts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN change INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sale_items ADD COLUMN disc INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE sales ADD COLUMN edited INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE variants ADD COLUMN price INTEGER",
                     "ALTER TABLE sales ADD COLUMN customer_phone TEXT DEFAULT ''",
                     "ALTER TABLE sales ADD COLUMN refund INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE returns ADD COLUMN refund INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE returns ADD COLUMN refund_cash INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE returns ADD COLUMN refund_card INTEGER NOT NULL DEFAULT 0",
                     "ALTER TABLE categories ADD COLUMN image TEXT NOT NULL DEFAULT ''"]) {
    try { db.exec(mig); } catch (e) { /* العمود موجود خلاص */ }
  }

  const q = {
    all: (sql, ...a) => db.prepare(sql).all(...a),
    get: (sql, ...a) => db.prepare(sql).get(...a),
    run: (sql, ...a) => db.prepare(sql).run(...a),
    tx: (fn) => {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; }
      catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
    }
  };

  // ---------- 1.5.33: منع تسجيل نفس العملية مرتين ----------
  // دوسة زرار مرتين، أو نت قطع والواجهة بعتت الطلب تاني: نفس المفتاح = نفس العملية.
  // بدل ما تتسجل فاتورتين، بنرجع اللي اتسجلت فعلًا.
  function cleanKey(k) {
    const s = String(k || '').trim();
    if (!s || !/^[A-Za-z0-9_-]{8,64}$/.test(s)) return '';
    return s;
  }
  function seenKey(key) {
    const k = cleanKey(key);
    if (!k) return null;
    const hit = q.get('SELECT ref FROM requests WHERE key = ?', k);
    return hit ? { key: k, ref: Number(hit.ref) || 0 } : null;
  }
  function markKey(key, kind, ref) {
    const k = cleanKey(key);
    if (!k) return;
    try {
      q.run('INSERT OR IGNORE INTO requests(key,ts,kind,ref) VALUES(?,?,?,?)',
        k, nowTs(), String(kind || ''), Number(ref) || 0);
      const n = Number(q.get('SELECT COUNT(*) AS n FROM requests').n) || 0;
      if (n > 6000) q.run('DELETE FROM requests WHERE key IN (SELECT key FROM requests ORDER BY ts ASC LIMIT 2000)');
    } catch (e) { /* لو المفتاح اتسجل خلاص مش مشكلة */ }
  }

  // ---------- الإعدادات ----------
  const DEFAULTS = {
    storeName: 'محل الملابس',
    storeTag: 'نظام إدارة المحل',
    userName: 'مدير النظام',
    taxRate: '14',
    taxOn: '1',
    storePhone: '',
    storeAddr: '',
    currency: 'ج.م',
    rent: '0',              // الإيجار الشهري بالقروش
    rentNote: '',
    lowStock: '3',
    stickerW: '40',         // 1.5.31: مقاس استيكر الباركود (مم)
    stickerH: '30',
    nextCode: '2000001',    // أول كود باركود يتم توليده
    lastBackup: '',
    managerPinHash: '',     // بصمة رقم المدير (sha256) — فاضي يعني مفيش قفل
    lockMode: '0'           // ١ = البرنامج في وضع الكاشير
  };
  const settingsCache = {};
  function setting(key) {
    if (key in settingsCache) return settingsCache[key];
    const row = q.get('SELECT value FROM settings WHERE key = ?', key);
    settingsCache[key] = row ? row.value : (DEFAULTS[key] !== undefined ? DEFAULTS[key] : '');
    return settingsCache[key];
  }
  // قيم الإعدادات اللي مش مسموحة
  function assertSetting(key, value) {
    const v = String(value);
    if (key === 'rent') {
      const raw = v.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
      if (raw !== '' && !isFinite(Number(raw))) throw new Error('الإيجار لازم يكون رقم — اكتب مبلغ بالجنيه من غير حروف');
      if (Number(raw) < 0) throw new Error('الإيجار مينفعش يكون بالسالب');
    }
    if (key === 'lowStock' && (Number(v) < 1 || !isFinite(Number(v)))) throw new Error('حد تنبيه المخزون لازم ١ على الأقل');
    if (key === 'taxRate' && (Number(v) < 0 || Number(v) > 100)) throw new Error('نسبة الضريبة من ٠ لـ ١٠٠');
    if (key === 'storeName' && !v.trim()) throw new Error('اسم المحل مطلوب');
    // 1.5.29: عرض الورق 58 أو 80 مم بس
    if (key === 'paperWidth' && ['58', '80'].indexOf(String(v).trim()) < 0) {
      throw new Error('عرض الورق لازم يكون 58 مم أو 80 مم');
    }
    // 1.5.31: مقاس الاستيكر بالمليمتر (عرض 20-120، ارتفاع 15-120)
    // 1.5.35: الفحص على الرقم اللي هيتخزن فعلًا — «-40» كان بيتشال منه السالب ويتخزن بالسالب
    if (key === 'stickerW' || key === 'stickerH') {
      const raw = normDigits(v).trim();
      const lo = key === 'stickerW' ? 20 : 15;
      if (!/^\d+(\.\d+)?$/.test(raw)) {
        throw new Error('مقاس الاستيكر لازم رقم بالمليمتر من ' + lo + ' لـ 120 — من غير سالب ولا حروف');
      }
      const n = Number(raw);
      if (!isFinite(n) || n < lo || n > 120) {
        throw new Error('مقاس الاستيكر لازم يكون من ' + lo + ' لـ 120 مم');
      }
      return String(n);
    }
    return String(v);
  }
  function setSetting(key, value) {
    q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      String(key), String(value));
    settingsCache[key] = String(value);
  }
  // التحقق من رقم المدير: بيقبل صيغة 1.4.0 القديمة (من غير ملح) ويرقّيها فورًا
  function verifyPin(pin) {
    const pinS = String(pin || '');
    if (!pinS) return false;
    const stored = String(setting('managerPinHash') || '');
    if (!stored) return false;
    const crypto = require('crypto');
    const salt = String(setting('managerSalt') || '');
    const withSalt = s2 => crypto.createHash('sha256').update(String(s2) + ':' + pinS).digest('hex');
    const legacy = crypto.createHash('sha256').update('cs:' + pinS).digest('hex');
    if (salt && withSalt(salt) === stored) return true;
    if (legacy === stored) {
      const newSalt = salt || crypto.randomBytes(16).toString('hex');
      setSetting('managerSalt', newSalt);
      setSetting('managerPinHash', withSalt(newSalt));
      return true;
    }
    return false;
  }

  // ---------- 1.5.17: المستخدمين ----------
  function usersList() {
    return q.all('SELECT id,name,role FROM users ORDER BY id').map(u => ({ id: Number(u.id), name: u.name, role: u.role }));
  }
  function userAdd(name, role, pin) {
    const nm = String(name || '').trim();
    const p = String(pin || '').trim();
    const r = (String(role) === 'manager') ? 'manager' : 'cashier';
    if (!nm) throw new Error('اكتب اسم المستخدم');
    if (nm.length > 30) throw new Error('الاسم طويل أوي');
    if (!/^\d{6,}$/.test(p)) throw new Error('الرقم السري ٦ أرقام على الأقل');
    if (q.get('SELECT id FROM users WHERE name = ?', nm)) throw new Error('فيه مستخدم بنفس الاسم');
    const crypto = require('crypto');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.createHash('sha256').update(salt + ':' + p).digest('hex');
    const rr = q.run('INSERT INTO users(name,role,pinHash,salt,createdAt) VALUES(?,?,?,?,?)',
      nm, r, hash, salt, new Date().toISOString());
    return { id: Number(rr.lastInsertRowid), name: nm, role: r };
  }
  function userRemove(id) {
    // 1.5.35: كان بيقرا id بس، فاسم المستخدم بيرجع undefined
    const u = q.get('SELECT id, name FROM users WHERE id = ?', Number(id));
    if (!u) throw new Error('المستخدم مش موجود');
    q.run('DELETE FROM users WHERE id = ?', Number(id));
    return { id: Number(id), name: u.name };
  }
  function userVerify(pin) {
    const p = String(pin || '').trim();
    if (!p) return null;
    const crypto = require('crypto');
    for (const u of q.all('SELECT id,name,role,pinHash,salt FROM users')) {
      const h = crypto.createHash('sha256').update(String(u.salt) + ':' + p).digest('hex');
      if (h === String(u.pinHash)) return { id: Number(u.id), name: u.name, role: u.role };
    }
    return null;
  }

  function allSettings() {
    const out = Object.assign({}, DEFAULTS);
    for (const r of q.all('SELECT key,value FROM settings')) out[r.key] = r.value;
    return out;
  }
  function nextCode() {
    let n = Number(setting('nextCode')) || 2000001;
    // نتأكد إنه مش مستخدم
    for (let i = 0; i < 100000; i++) {
      const code = String(n);
      const hit = q.get('SELECT id FROM variants WHERE code = ?', code);
      if (!hit) { setSetting('nextCode', String(n + 1)); return code; }
      n++;
    }
    throw new Error('مش قادر أولّد كود باركود جديد');
  }

  // ---------- الأصناف ----------
  function productList(opt) {
    opt = opt || {};
    const where = ['p.active = 1'];
    const args = [];
    if (opt.cat) { where.push('p.cat = ?'); args.push(opt.cat); }
    if (opt.q) {
      const tq = normDigits(String(opt.q).trim());
      where.push('(p.name LIKE ? OR EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.code LIKE ?))');
      args.push('%' + tq + '%', '%' + tq + '%');
    }
    if (opt.state === 'out') where.push('(SELECT COALESCE(SUM(v.qty),0) FROM variants v WHERE v.product_id = p.id) <= 0');
    if (opt.state === 'in') where.push('(SELECT COALESCE(SUM(v.qty),0) FROM variants v WHERE v.product_id = p.id) > 0');
    if (opt.state === 'low') {
      where.push('(SELECT COALESCE(SUM(v.qty),0) FROM variants v WHERE v.product_id = p.id) > 0 AND ' +
        '(SELECT COALESCE(SUM(v.qty),0) FROM variants v WHERE v.product_id = p.id) <= ?');
      args.push(Number(opt.lowN) || 3);
    }
    const rows = q.all('SELECT p.* FROM products p WHERE ' + where.join(' AND ') + ' ORDER BY p.id DESC', ...args);
    const ids = rows.map(r => r.id);
    let vars = [];
    if (ids.length) {
      vars = q.all('SELECT * FROM variants WHERE product_id IN (' + ids.map(() => '?').join(',') + ') ORDER BY id', ...ids);
    }
    const byProduct = new Map();
    for (const v of vars) {
      if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
      byProduct.get(v.product_id).push(v);
    }
    return rows.map(r => ({
      id: r.id, name: r.name, cat: r.cat, cost: r.cost, price: r.price, image: r.image || '',
      variants: byProduct.get(r.id) || [],
      qty: (byProduct.get(r.id) || []).reduce((s, v) => s + v.qty, 0)
    }));
  }

  function productGet(id) {
    const p = q.get('SELECT * FROM products WHERE id = ?', id);
    if (!p) return null;
    p.variants = q.all('SELECT * FROM variants WHERE product_id = ? ORDER BY id', id);
    p.qty = p.variants.reduce((s, v) => s + v.qty, 0);
    return p;
  }

  // حفظ صنف: {id?, name, cat, cost, price, variants:[{id?, size, color, qty, code?}]}
  function productSave(data) {
    const name = String(data.name || '').trim();
    if (!name) throw new Error('اسم الصنف مطلوب');
    const cost = Math.max(0, Math.round(numAr(data.cost) || 0));
    const price = Math.max(0, Math.round(numAr(data.price) || 0));
    const cat = String(data.cat || '').trim();
    const image = String(data.image || '').trim();
    const list = Array.isArray(data.variants) && data.variants.length
      ? data.variants : [{ size: '', color: '', qty: 0 }];

    return q.tx(() => {
      let id = Number(data.id) || 0;
      if (!id) {
        // 1.5.33: دوسة زرار مرتين متعملش صنفين
        const dup = seenKey(data.client_id);
        if (dup) { const oldP = q.get('SELECT id FROM products WHERE id = ?', dup.ref); if (oldP) return productGet(oldP.id); }
      }
      if (id) {
        const exists = q.get('SELECT id FROM products WHERE id = ?', id);
        if (!exists) throw new Error('الصنف مش موجود');
        q.run('UPDATE products SET name=?, cat=?, cost=?, price=?, image=? WHERE id=?', name, cat, cost, price, image, id);
      } else {
        const r = q.run('INSERT INTO products(name,cat,cost,price,image,created) VALUES(?,?,?,?,?,?)',
          name, cat, cost, price, image, nowTs());
        id = Number(r.lastInsertRowid);
      }
      const keep = [];
      for (const v of list) {
        const size = String(v.size || '').trim();
        const color = String(v.color || '').trim();
        const qtyNum = numAr(v.qty);
        if (isFinite(qtyNum) && qtyNum < 0) throw new Error('كمية المقاس مش ممكن تكون بالسالب');
        if (isFinite(qtyNum) && qtyNum !== Math.round(qtyNum)) throw new Error('كمية المقاس لازم تكون رقم صحيح — من غير كسور');
        const qty = Math.max(0, Math.round(qtyNum || 0));
        // سعر المقاس اختياري — فاضي = سعر الصنف
        const vprice = (v.price === '' || v.price == null) ? null : Math.max(0, Math.round(numAr(v.price) || 0));
        let code = String(v.code || '').trim();
        if (code) assertCode(code);
        if (v.id) {
          const ex = q.get('SELECT id FROM variants WHERE id = ? AND product_id = ?', Number(v.id), id);
          if (!ex) throw new Error('المقاس مش موجود على الصنف');
          if (!code) code = q.get('SELECT code FROM variants WHERE id = ?', Number(v.id)).code;
          const dup = code ? q.get('SELECT id FROM variants WHERE code = ? AND id <> ?', code, Number(v.id)) : null;
          if (dup) throw new Error('الباركود ' + code + ' مستخدم بالفعل في صنف تاني — اختار كود غيره');
          q.run('UPDATE variants SET size=?, color=?, qty=?, code=?, price=? WHERE id=?', size, color, qty, code, vprice, Number(v.id));
          keep.push(Number(v.id));
        } else {
          if (!code) code = nextCode();
          const dup = q.get('SELECT id FROM variants WHERE code = ?', code);
          if (dup) throw new Error('الباركود ' + code + ' مستخدم بالفعل في صنف تاني — اختار كود غيره');
          const r = q.run('INSERT INTO variants(product_id,size,color,code,qty,price) VALUES(?,?,?,?,?,?)',
            id, size, color, code, qty, vprice);
          keep.push(Number(r.lastInsertRowid));
        }
      }
      // المقاسات اللي اتشالت من الفورم
      // 1.5.33: مقاس فيه مخزون كان بيتصفّر أو بيتشال في صمت والكمية تضيع
      const olds = q.all('SELECT id, size, color, qty FROM variants WHERE product_id = ?', id);
      for (const o of olds) {
        if (!keep.includes(o.id)) {
          if (Number(o.qty) > 0 && !data.allowRemoveStock) {
            throw new Error('المقاس ' + ([o.size, o.color].filter(Boolean).join(' / ') || '—') + ' فيه ' + o.qty +
              ' قطعة — مش هينفع يتشال من الصنف وهو فيه مخزون. صفّره الأول أو سجّل الجرد.');
          }
          const used = q.get('SELECT 1 AS x FROM sale_items WHERE variant_id = ? LIMIT 1', o.id);
          if (used) {
            q.run('UPDATE variants SET qty = 0 WHERE id = ?', o.id); // بنخليه للتاريخ
          } else {
            q.run('DELETE FROM variants WHERE id = ?', o.id);
          }
        }
      }
      if (data.client_id) markKey(data.client_id, 'product', id);
      return productGet(id);
    });
  }
  // الباركود لازم حروف/أرقام إنجليزي (Code128-B) — العربي بيطبع ملصق فاضي
  function assertCode(code) {
    const c = String(code || '');
    if (!c) return;
    for (const ch of c) {
      const n = ch.charCodeAt(0);
      if (n < 32 || n > 126) {
        throw new Error('الباركود «' + c + '» فيه حروف عربي أو رموز مش مدعومة — استخدم أرقام أو حروف إنجليزي');
      }
    }
    if (c.length > 48) throw new Error('الباركود طويل أوي (أقصى ٤٨ حرف)');
  }

  // استرجاع صنف اتحذف (بياناته وفواتيره القديمة بتفضل زي ما هي)
  function productRestore(id) {
    const p = q.get('SELECT * FROM products WHERE id = ?', id);
    if (!p) throw new Error('الصنف مش موجود');
    q.run('UPDATE products SET active = 1 WHERE id = ?', id);
    // المقاسات اللي كودها اتفك وقت الحذف بترجع بكود جديد
    for (const v of q.all('SELECT id FROM variants WHERE product_id = ? AND (code IS NULL OR code = ?)', id, '')) {
      q.run('UPDATE variants SET code = ? WHERE id = ?', nextCode(), v.id);
    }
    return productGet(id);
  }

  // الأصناف المحذوفة (عشان زرار الاسترجاع)
  function productsDeleted() {
    return q.all('SELECT id, name, cat, price FROM products WHERE active = 0 ORDER BY name');
  }

  // صور مش مستخدمة: بتتشال من الفولدر عشان ميتعباش
  function orphanImages() {
    const dir = path.join(dataDir, 'images');
    let removed = 0;
    try {
      const used = new Set(q.all("SELECT image FROM products WHERE image IS NOT NULL AND image <> ''").map(r => r.image));
      // اللوجو مش صورة صنف — ميتحذفش أبدًا
      const logo = String(setting('storeLogo') || '').trim();
      if (logo) used.add(path.basename(logo));
      for (const f of fs.readdirSync(dir)) {
        if (used.has(f)) continue;
        // بنمسح بس الملفات اللي البرنامج رفعها بنفسه (p + حروف/أرقام + امتداد صورة)
        if (!/^p[a-z0-9]+\.(jpg|jpeg|png|webp)$/i.test(f)) continue;
        try { fs.unlinkSync(path.join(dir, f)); removed++; } catch (e) {}
      }
    } catch (e) { /* الفولدر مش موجود */ }
    return removed;
  }

  // 1.5.33: حذف صنف فيه مخزون كان بيسيب كميات «معلقة» (مختفية من التقارير ومن الجرد).
  // دلوقتي بيرفض ويقول الكمية، إلا لو المستخدم أكد إنه عايز يحذفها معاه.
  function productRemove(id, opts) {
    const force = !!(opts && opts.force);
    return q.tx(() => {
      const p = q.get('SELECT id, name, active FROM products WHERE id = ?', id);
      if (!p) throw new Error('الصنف مش موجود');
      if (!Number(p.active)) throw new Error('الصنف ده محذوف بالفعل');
      const left = Number(q.get('SELECT COALESCE(SUM(qty),0) AS n FROM variants WHERE product_id = ?', id).n) || 0;
      if (left > 0 && !force) {
        throw new Error('الصنف «' + p.name + '» فيه ' + left + ' قطعة في المخزون — لو حذفته الكميات دي هتختفي من الجرد والتقارير. صفّر الكمية أو اعمل جرد الأول، أو أكّد الحذف مع الكميات.');
      }
      q.run('UPDATE products SET active = 0 WHERE id = ?', id);
      // بنفكّ أكواد المقاسات اللي عمرها ما اتباعت، عشان تقدر تستخدمها تاني
      for (const v of q.all('SELECT id, code FROM variants WHERE product_id = ?', id)) {
        const used = q.get('SELECT 1 AS x FROM sale_items WHERE variant_id = ? LIMIT 1', v.id);
        if (!used) q.run('UPDATE variants SET code = NULL WHERE id = ?', v.id);
      }
      if (left > 0) log('حذف صنف بكمية', p.name, left + ' قطعة اتشالت من المخزون مع الحذف');
      return { ok: true, removedQty: left };
    });
  }

  function lookup(code) {
    // 1.5.37: الكود بالأرقام العربية-الهندية (لو الكاشير كتبه بإيده من تحت الباركود) بيتحوّل قبل البحث
    const c = normDigits(String(code || '')).trim();
    if (!c) return null;
    // ملصق القطعة بيبقى «كود المقاس-رقم القطعة». الكود الكامل ليه الأولوية،
    // واللاحقة بتتقبل بس لو رقمها رقم قطعة حقيقي للمقاس ده (مش أي رقم).
    const SEL = 'SELECT v.*, p.name, p.price AS product_price, p.cost FROM variants v JOIN products p ON p.id = v.product_id ' +
      'WHERE v.code = ? AND p.active = 1';
    let v = q.get(SEL, c);
    if (!v && c.includes('-')) {
      const i = c.lastIndexOf('-');
      const base = c.slice(0, i), piece = c.slice(i + 1);
      if (/^[1-9]\d{0,3}$/.test(piece)) {
        const cand = q.get(SEL, base);
        if (cand) {
          // عدد القطع اللي اتعملت للمقاس = اللي في المخزون + اللي اتباع
          const sold = Number(q.get('SELECT COALESCE(SUM(i.qty),0) AS n FROM sale_items i JOIN sales s ON s.id = i.sale_id ' +
            'WHERE i.variant_id = ? AND s.deleted = 0', cand.id).n) || 0;
          if (Number(piece) <= Number(cand.qty || 0) + sold) v = cand;
        }
      }
    }
    if (v) {
      const eff = Number(v.price) || Number(v.product_price) || 0;   // سعر المقاس وإلا سعر الصنف
      return { variant: v, product: { id: v.product_id, name: v.name, price: eff, cost: v.cost } };
    }
    // بحث بالاسم كمان (لو الكاشير كتب اسم)
    const p = q.get('SELECT * FROM products WHERE name = ? AND active = 1', c);
    if (p) return { product: p, variant: null };
    return null;
  }

  function stockList(opt) {
    opt = opt || {};
    const rows = q.all('SELECT v.*, p.name, p.cost, p.price, p.cat FROM variants v ' +
      'JOIN products p ON p.id = v.product_id WHERE p.active = 1 ORDER BY p.name, v.size');
    return rows;
  }

  // ---------- البيع ----------
  // رقم الفاتورة من عدّاد في الإعدادات: ميتعادش استخدامه حتى لو اتحذفت فاتورة
  function nextSaleNo() {
    // أرقام الفواتير الحقيقية بس — الفواتير التجريبية ليها سلسلة لوحدها
    const maxRow = q.get('SELECT MAX(no) AS m FROM sales WHERE is_demo = 0').m || 0;
    let n = Math.max(Number(setting('lastSaleNo')) || 0, maxRow) + 1;
    setSetting('lastSaleNo', String(n));
    return n;
  }
  function fmtMoney(p) {
    return ((Number(p) || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ج.م';
  }

  // اجمع الكميات: نفس المقاس في سطرين = كمية واحدة
  function prepItems(items) {
    const want = new Map();
    const clientPrice = new Map();
    const lineDisc = new Map();   // خصم على مستوى الصنف (بالبايسترات) لكل مقاس
    for (const it of items) {
      const vid = Number(it.variant_id);
      if (!vid) throw new Error('سطر في الفاتورة مفيهوش صنف');
      const qtyRaw = numAr(it.qty);
      if (!isFinite(qtyRaw) || qtyRaw <= 0) throw new Error('الكمية لازم تكون أكبر من صفر');
      if (qtyRaw !== Math.round(qtyRaw)) throw new Error('الكمية لازم تكون رقم صحيح — من غير كسور');
      const qty = Math.round(qtyRaw);
      if (qty < 1) throw new Error('الكمية لازم تكون رقم صحيح أكبر من صفر');
      want.set(vid, (want.get(vid) || 0) + qty);
      if (it.price != null && !clientPrice.has(vid)) clientPrice.set(vid, Math.round(numAr(it.price)));
      if (it.disc != null) lineDisc.set(vid, (lineDisc.get(vid) || 0) + Math.max(0, Math.round(numAr(it.disc) || 0)));
    }
    return { want, clientPrice, lineDisc };
  }

  // بيعة واحدة: الكميات بتتجمع لكل مقاس الأول، والسعر والضريبة والخصم بيتحسبوا هنا مش في الواجهة.
  // رقم العميل: أرقام بس، من ٧ لـ١٥ رقم، وفاضي مسموح (اختياري)
  function cleanPhone(v) {
    // 1.5.35: الأرقام العربية-الهندية والفارسية مقبولة (٠١٠١٢٣٤٥٦٧٨ = 01012345678)
    const s = normDigits(v).replace(/[\s\-()]/g, '');
    if (!s) return '';
    if (!/^[0-9]+$/.test(s)) throw new Error('رقم العميل لازم يكون أرقام بس (من غير حروف)');
    if (s.length < 7 || s.length > 15) throw new Error('رقم العميل لازم يكون من ٧ لـ١٥ رقم');
    return s;
  }

  function saleCreate(data) {
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new Error('الفاتورة فاضية');
    // 1.5.38: بيع بعد إقفال اليوم لازم تأكيد صريح — الإقفال المحفوظ مش هيتحدث لوحده
    if (!data.confirmClosedDay && q.get('SELECT id FROM day_closes WHERE day = ? LIMIT 1', todayStr())) {
      throw new Error('اليوم اتقفل خلاص — البيع دلوقتي هيغيّر أرقام الدرج والإقفال المحفوظ هيفضل قديم. أكّد البيع أو أعد فتح الإقفال من شاشة الإقفال.');
    }
    const payment = String(data.payment || 'نقدي');
    const customer = String(data.customer || '').trim();
    const customerPhone = cleanPhone(data.customerPhone);
    const note = String(data.note || '').trim();
    const { want, clientPrice, lineDisc } = prepItems(items);

    const taxOn = String(setting('taxOn')) !== '0';
    const taxRate = taxOn ? Math.max(0, Math.min(100, Number(setting('taxRate')) || 0)) : 0;

    return q.tx(() => {
      const prev = seenKey(data.client_id);
      if (prev) {
        const old = saleGet(prev.ref);
        if (old) { old.duplicate = true; return old; }
      }
      const made = createSaleInner({ items, payment, customer, customerPhone, note, discount: data.discount,
        payCash: data.payCash, payCard: data.payCard, want, clientPrice, lineDisc, taxRate });
      markKey(data.client_id, 'sale', made.id);
      return made;
    });
  }

  // الجزء الداخلي من البيع — بيتنادى كمان من الاستبدال جوه نفس المعاملة
  function createSaleInner(o) {
    {
      const want = o.want, clientPrice = o.clientPrice, taxRate = o.taxRate;
      let subtotal = 0, cogs = 0, lineDiscTotal = 0;
      const lines = [];
      for (const [vid, qty] of want) {
        const v = q.get('SELECT v.*, p.name, p.cost, p.price AS product_price, p.active FROM variants v ' +
          'JOIN products p ON p.id = v.product_id WHERE v.id = ?', vid);
        if (!v) throw new Error('صنف مش موجود في المخزون');
        if (!v.active) throw new Error('الصنف «' + v.name + '» متوقف');
        v.price = Number(v.price) || Number(v.product_price) || 0;   // سعر المقاس وإلا سعر الصنف
        const label = v.name + (v.size || v.color ? ' — ' + [v.size, v.color].filter(Boolean).join(' / ') : '');
        if (v.qty < qty) {
          throw new Error('الكمية المتاحة من «' + label + '» هي ' + v.qty + ' بس' +
            (v.qty === 0 ? ' — المقاس ده خلص' : ''));
        }
        // السعر من السيرفر. لو الواجهة شايفة سعر تاني يبقى السعر اتغيّر وهي مفتوحة.
        if (clientPrice.has(vid) && clientPrice.get(vid) !== v.price) {
          throw new Error('سعر «' + label + '» اتغيّر من ' + fmtMoney(clientPrice.get(vid)) +
            ' لـ ' + fmtMoney(v.price) + ' — امسح السطر من الفاتورة وضيفه تاني');
        }
        const gross = v.price * qty;
        // خصم على الصنف نفسه: ميتعداش قيمة السطر
        const ldRaw = o.lineDisc && o.lineDisc.get(vid) ? o.lineDisc.get(vid) : 0;
        if (ldRaw > gross) throw new Error('خصم صنف «' + label + '» أكبر من قيمته — راجع مبلغ الخصم');
        const ld = ldRaw;
        subtotal += gross;
        lineDiscTotal += ld;
        cogs += v.cost * qty;
        lines.push({ v, qty, price: v.price, disc: ld });
      }

      // خصم الفاتورة بيتحسب على المتبقي بعد خصومات الأصناف
      const invDiscRaw = Math.max(0, Math.round(numAr(o.discount) || 0));
      if (invDiscRaw > Math.max(0, subtotal - lineDiscTotal)) throw new Error('خصم الفاتورة أكبر من إجماليها — راجع مبلغ الخصم');
      const invDisc = invDiscRaw;
      const discount = lineDiscTotal + invDisc;
      const afterDisc = Math.max(0, subtotal - discount);
      const tax = taxRate > 0 ? Math.round(afterDisc * taxRate / 100) : 0;
      const total = afterDisc + tax;

      // المدفوع: نقدي + فيزا. لو الواجهة مبعتتش مبالغ، الفاتورة بتتحسب مدفوعة بالكامل،
      // إلا لو طريقة الدفع «بدون» (إتمام البيع) — دي بتتسجل آجل مش نقدي.
      // «بدون» و«آجل» الاتنين معناهم مفيش تحصيل — الفاتورة بتتسجل على الحساب
      const payWanted = String(o.payment || '');
      const noPay = payWanted === 'بدون' || payWanted === 'آجل' || payWanted === '';
      let cash = o.payCash != null ? Math.max(0, Math.round(numAr(o.payCash) || 0)) : null;
      let card = o.payCard != null ? Math.max(0, Math.round(numAr(o.payCard) || 0)) : null;
      if (cash === null && card === null) {
        if (noPay) { cash = 0; card = 0; }
        else if (o.payment === 'فيزا') { cash = 0; card = total; }
        else { cash = total; card = 0; }
      }
      cash = cash || 0; card = card || 0;
      const paid = cash + card;
      // الفكة: العميل بيدفع أكتر، الزيادة بترجع له فكة — مش خطأ
      const change = Math.max(0, paid - total);
      const due = Math.max(0, total - paid);
      const payLabel = (cash && card) ? 'مقسوم' : (card ? 'فيزا' : (cash ? 'نقدي' : 'آجل'));
      // آجل من غير اسم عميل = فلوس مش معروف مين عليها (إلا لو الفاتورة صفر بعد الخصم)
      if (!o.skipCustomerCheck && due > 0 && !String(o.customer || '').trim()) {
        throw new Error('الفاتورة فيها آجل — اكتب اسم العميل الأول عشان تعرف مين عليه');
      }
      const no = nextSaleNo();
      const ts = nowTs();
      const r = q.run('INSERT INTO sales(no,ts,subtotal,discount,tax,total,cogs,payment,customer,customer_phone,note,paid_cash,paid_card,due,change) ' +
        'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', no, ts, subtotal, discount, tax, total, cogs, payLabel,
        String(o.customer || ''), String(o.customerPhone || ''), String(o.note || ''), cash, card, due, change);
      // العميل بيتسجل باسمه ورقمه، ولو موجود بيتحدّث رقمه
      if (o.customerPhone && String(o.customer || '').trim()) {
        const nm = String(o.customer).trim();
        const ex = q.get('SELECT id FROM customers WHERE name = ?', nm);
        if (ex) q.run('UPDATE customers SET phone = ? WHERE id = ?', o.customerPhone, ex.id);
        else q.run('INSERT INTO customers(name,phone) VALUES(?,?)', nm, o.customerPhone);
      }
      const saleId = Number(r.lastInsertRowid);
      for (const ln of lines) {
        q.run('INSERT INTO sale_items(sale_id,variant_id,name,size,color,qty,price,cost,disc) VALUES(?,?,?,?,?,?,?,?,?)',
          saleId, ln.v.id, ln.v.name, ln.v.size, ln.v.color, ln.qty, ln.price, ln.v.cost, ln.disc || 0);
        // الخصم بشرط إن المتاح لسه يكفي — لو حد سبقنا في نفس اللحظة، العملية كلها بترجع
        const up = q.run('UPDATE variants SET qty = qty - ? WHERE id = ? AND qty >= ?', ln.qty, ln.v.id, ln.qty);
        if (!up.changes) throw new Error('المخزون اتغيّر أثناء البيع — راجع الفاتورة وجرّب تاني');
      }
      return saleGet(saleId);
    }
  }

  // ---------- المرتجع والاستبدال ----------
  function nextReturnNo() {
    const maxRow = q.get('SELECT MAX(no) AS m FROM returns').m || 0;
    const n = Math.max(Number(setting('lastReturnNo')) || 0, maxRow) + 1;
    setSetting('lastReturnNo', String(n));
    return n;
  }
  function returnedQtyOf(saleItemId) {
    return q.get('SELECT COALESCE(SUM(qty),0) AS n FROM return_items WHERE sale_item_id = ?', Number(saleItemId)).n;
  }
  // 1.5.29: مرتجع الاستبدال اللي عمل الفاتورة دي (عشان نطبعه على الفاتورة)
  function returnByNewSale(saleId) {
    const r = q.get('SELECT * FROM returns WHERE new_sale_id = ? ORDER BY id DESC LIMIT 1', Number(saleId));
    if (!r) return null;
    r.items = q.all('SELECT * FROM return_items WHERE return_id = ? ORDER BY id', r.id);
    return r;
  }
  function returnGet(id) {
    const r = q.get('SELECT * FROM returns WHERE id = ?', id);
    if (!r) return null;
    r.items = q.all('SELECT * FROM return_items WHERE return_id = ? ORDER BY id', id);
    return r;
  }
  function returnsList(from, to, term) {
    const a = from || todayStr();
    const b = to || a;
    const t = normDigits(String(term || '').trim());
    const extra = t ? ' AND (CAST(r.no AS TEXT) LIKE ? OR CAST(r.sale_no AS TEXT) LIKE ? OR r.note LIKE ? OR r.cashier LIKE ?)' : '';
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (t) args.push('%' + t + '%', '%' + t + '%', '%' + t + '%', '%' + t + '%');
    return q.all('SELECT r.* FROM returns r LEFT JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND (s.id IS NULL OR s.deleted = 0)' +
      extra + ' ORDER BY r.id DESC', ...args);
  }

  // بيسجل المرتجع ويرجّع الكميات للمخزون. لازم يتنادى جوه معاملة.
  function doReturn(sale, items, note, newSaleId, opts) {
    opts = opts || {};
    // ١) نجمع كميات نفس السطر الأول — نفس السطر ممكن ييجي في أكتر من مرة،
    //    والفحص لازم يبقى على المجموع مش على كل سطر لوحده.
    const wantByItem = new Map();
    for (const it of items) {
      const id = Number(it.sale_item_id);
      const qtyRawR = numAr(it.qty);
      if (isFinite(qtyRawR) && qtyRawR !== Math.round(qtyRawR)) throw new Error('كمية المرتجع لازم تكون رقم صحيح — من غير كسور');
      const qty = Math.max(0, Math.round(qtyRawR || 0));
      if (!id || !qty) continue;
      wantByItem.set(id, (wantByItem.get(id) || 0) + qty);
    }
    if (!wantByItem.size) throw new Error('مفيش كميات مرتجعة');
    // نصيب المرتجع من الخصم والضريبة = نسبة الفاتورة الأصلية (الإجمالي ÷ المجموع الفرعي)
    // 1.5.35: أساس النسبة هو المجموع بعد خصم كل سطر (مش المجموع الخام).
    // قبل كده خصم الصنف كان بيتوزّع على كل الأصناف، فالمرتجع كان بيرجّع أكتر من اللي اتدفع فعلًا.
    const baseSub = sale.items.reduce((a, it) => a + it.price * it.qty - (Number(it.disc) || 0), 0);
    const ratio = baseSub > 0 ? (Number(sale.total) || 0) / baseSub : 1;
    const rows = [];
    let total = 0, cogs = 0;
    for (const [itemId, qty] of wantByItem) {
      const si = sale.items.find(x => x.id === itemId);
      if (!si) throw new Error('سطر مش موجود في الفاتورة');
      const left = si.qty - returnedQtyOf(si.id);
      if (qty > left) {
        throw new Error('المرتجع من «' + si.name + (si.size ? ' — ' + si.size : '') + '» أكتر من الباقي (' + left + ')');
      }
      const netLine = si.price * si.qty - (Number(si.disc) || 0);   // قيمة السطر بعد خصمه هو
      const already = returnedQtyOf(si.id);
      const before = Math.round(netLine * ratio * already / si.qty);
      const after = Math.round(netLine * ratio * (already + qty) / si.qty);
      total += after - before;
      cogs += si.cost * qty;
      rows.push({ si, qty });
    }
    const no = nextReturnNo();
    const ts = nowTs();
    const r = q.run('INSERT INTO returns(no,ts,sale_id,sale_no,total,cogs,new_sale_id,note) VALUES(?,?,?,?,?,?,?,?)',
      no, ts, sale.id, sale.no, total, cogs, newSaleId || null, String(note || ''));
    const rid = Number(r.lastInsertRowid);
    for (const row of rows) {
      q.run('INSERT INTO return_items(return_id,sale_item_id,variant_id,name,size,color,qty,price,cost) ' +
        'VALUES(?,?,?,?,?,?,?,?,?)', rid, row.si.id, row.si.variant_id, row.si.name, row.si.size,
        row.si.color, row.qty, row.si.price, row.si.cost);
      if (row.si.variant_id) q.run('UPDATE variants SET qty = qty + ? WHERE id = ?', row.qty, row.si.variant_id);
    }
    // ٣) المرتجع بينقّص الآجل الأول: مش معقول نرجّع كاش لعميل مدفعش
    const dueBefore = Math.max(0, Number(sale.due) || 0);
    const againstDue = Math.min(total, dueBefore);
    const cashRefund = Math.max(0, total - dueBefore);
    // 1.5.29: الفلوس ترجع على نفس وسيلة الدفع — فيزا ترجع فيزا، وكاش يرجع كاش
    const paidCash = Number(sale.paid_cash) || 0, paidCard = Number(sale.paid_card) || 0;
    const cardShare = (paidCash + paidCard) > 0
      ? Math.round(cashRefund * paidCard / (paidCash + paidCard)) : 0;
    const cardRefund = Math.min(cashRefund, Math.max(0, cardShare));
    const cashRefundOnly = cashRefund - cardRefund;
    try { q.run('UPDATE returns SET refund = ?, refund_cash = ?, refund_card = ? WHERE id = ?',
      cashRefund, cashRefundOnly, cardRefund, rid); } catch (e) {}
    if (againstDue > 0) {
      q.run('UPDATE sales SET due = MAX(0, due - ?), payment = CASE WHEN due - ? <= 0 THEN ' +
        "CASE WHEN paid_cash > 0 OR paid_card > 0 THEN payment ELSE 'آجل — متسدد' END ELSE payment END WHERE id = ?",
        againstDue, againstDue, sale.id);
    }
    // في الاستبدال الحساب بيتكتب بعد ما نعرف الفرق كله، فبنستنى بره
    if (!opts.silentNote) {
      q.run('UPDATE returns SET note = ? WHERE id = ?',
        String(note || '') + (cashRefund ? ' · رد كاش ' + (cashRefund / 100).toFixed(2) : (againstDue ? ' · اتخصم من الآجل' : '')), rid);
    }
    const ret = returnGet(rid);
    ret.refund = cashRefund;      // اللي يترد للعميل كاش
    ret.against_due = againstDue; // اللي اتخصم من الآجل
    return ret;
  }

  // مرتجع جزئي: الفاتورة الأصلية بتفضل زي ما هي، وبيتسجل مرتجع برقمه
  function saleReturn(data) {
    const sale = saleGet(Number(data.sale_id));
    if (!sale) throw new Error('الفاتورة مش موجودة');
    if (Number(sale.deleted)) throw new Error('الفاتورة محذوفة — مينفعش يتعمل عليها مرتجع');
    const items = Array.isArray(data.items) ? data.items : [];
    const dup = seenKey(data.client_id);
    if (dup) { const old = returnGet(dup.ref); if (old) { old.duplicate = true; return old; } }
    return q.tx(() => {
      const ret = doReturn(sale, items, data.note, null);
      markKey(data.client_id, 'return', ret.id);
      return ret;
    });
  }

  // استبدال: ترجيع قطع + بيعة جديدة في نفس المعاملة.
  // القاعدة: الآجل القديم بيفضل آجل. المرتجع بيسدّ الآجل الأول، والفرق بس
  // هو اللي بيتدفع كاش (لو الفاتورة الأصلية كانت مدفوعة) أو بيتضاف على الآجل
  // (لو العميل أصلاً عليه آجل). مفيش كاش بيتطلب من عميل مدفعش.
  function saleExchange(data) {
    const sale = saleGet(Number(data.sale_id));
    if (!sale) throw new Error('الفاتورة مش موجودة');
    if (Number(sale.deleted)) throw new Error('الفاتورة محذوفة — مينفعش يتعمل عليها استبدال');
    const newItems = Array.isArray(data.newItems) ? data.newItems : [];
    if (!newItems.length) throw new Error('مفيش صنف بديل');
    const dupEx = seenKey(data.client_id);
    if (dupEx) {
      const oldRet = returnGet(dupEx.ref);
      if (oldRet && oldRet.new_sale_id) {
        return { ret: oldRet, sale: saleGet(Number(oldRet.new_sale_id)), diff: 0, due: 0, refund: 0,
          duplicate: true, settledByReturn: 0 };
      }
    }
    return q.tx(() => {
      const dueBefore = Math.max(0, Number(sale.due) || 0);
      // ١) نرجّع الأول عشان المخزون يبقى متاح للبديل
      const ret = doReturn(sale, Array.isArray(data.items) ? data.items : [], data.note, null, { silentNote: true });
      // ٢) البيعة الجديدة
      const { want, clientPrice } = prepItems(newItems);
      const taxOn = String(setting('taxOn')) !== '0';
      const taxRate = taxOn ? Math.max(0, Math.min(100, Number(setting('taxRate')) || 0)) : 0;
      const created = createSaleInner({
        want, clientPrice, taxRate, discount: 0, payment: 'استبدال',
        payCash: 0, payCard: 0, customer: sale.customer || '', note: 'استبدال فاتورة رقم ' + sale.no,
        skipCustomerCheck: true   // الاستبدال متسدد من المرتجع، ومفيش آجل فيه
      });
      // ٣) الحساب النهائي — نفس الأرقام اللي النافذة بتوريها
      const saleAfter = saleGet(sale.id);
      const dueLeft = Math.max(0, Number(saleAfter.due) || 0);   // الباقي على العميل من الأصل
      const net = dueLeft + created.total - ret.refund;          // اللي لسه على العميل بعد البديل
      const method = String(data.payMethod || 'نقدي') === 'فيزا' ? 'فيزا' : 'نقدي';
      const dueNew = dueBefore > 0 ? Math.max(0, net) : 0;       // عميل آجل: الفرق يتضاف على حسابه
      const cashNeed = dueBefore > 0 ? 0 : Math.max(0, net);     // عميل دفع: الفرق كاش
      const refund = dueBefore > 0 ? Math.max(0, -net) : Math.max(0, -net);
      const cash = cashNeed > 0 && method === 'نقدي' ? cashNeed : 0;
      const card = cashNeed > 0 && method === 'فيزا' ? cashNeed : 0;
      // 1.5.35: فاتورة استبدال بإجمالي صفر مش «آجل» — مفيش عليها حاجة أصلاً
      const label = (created.total > 0 && dueNew >= created.total) ? 'آجل (استبدال)'
        : dueNew > 0 ? 'استبدال — جزء آجل'
        : cashNeed > 0 ? method : 'استبدال — متسدد من المرتجع';
      // 1.5.35: الباقي اللي فضل على الفاتورة الأصلية (dueLeft) داخل في net،
      // فلو سبناه كمان على الأصل يبقى الدين اتحسب مرتين (200 بقى 300).
      // بننقله بالكامل للفاتورة الجديدة: الأصل due = 0.
      if (dueBefore > 0 && dueLeft > 0) {
        q.run("UPDATE sales SET due = 0, payment = CASE WHEN paid_cash > 0 OR paid_card > 0 THEN payment ELSE 'آجل — اتنقل لفاتورة استبدال' END WHERE id = ?", sale.id);
      }
      // 1.5.29: الكاش اللي رجع للعميل بيتسجل في المرتجع بس — قبل كده كان بيتسجل في
      // المرتجع وفي البيعة الجديدة، فالدرج كان بيخصم نفس المبلغ مرتين.
      q.run('UPDATE sales SET payment=?, paid_cash=?, paid_card=?, due=?, change=0, refund=0 WHERE id=?',
        label, cash, card, dueNew, created.id);
      try {
        const pc = Number(saleAfter.paid_cash) || 0, pk = Number(saleAfter.paid_card) || 0;
        const cardPart = (pc + pk) > 0 ? Math.min(refund, Math.round(refund * pk / (pc + pk))) : 0;
        q.run('UPDATE returns SET refund = ?, refund_cash = ?, refund_card = ? WHERE id = ?',
          refund, refund - cardPart, cardPart, ret.id);
      } catch (e) {}
      q.run('UPDATE returns SET new_sale_id = ? WHERE id = ?', created.id, ret.id);
      const noteBits = [];
      if (ret.against_due) noteBits.push('اتخصم من الآجل ' + (ret.against_due / 100).toFixed(2));
      if (dueNew > 0) noteBits.push('آجل ' + (dueNew / 100).toFixed(2));
      if (cashNeed > 0) noteBits.push('دفع ' + method + ' ' + (cashNeed / 100).toFixed(2));
      if (refund > 0) noteBits.push('رد كاش ' + (refund / 100).toFixed(2));
      q.run('UPDATE returns SET note = ? WHERE id = ?',
        [String(data.note || '').trim(), 'استبدال بفاتورة ' + created.no].concat(noteBits).filter(Boolean).join(' · '), ret.id);
      const fresh = saleGet(created.id);
      const retFresh = returnGet(ret.id);
      retFresh.refund = refund;
      retFresh.against_due = ret.against_due;
      markKey(data.client_id, 'exchange', ret.id);
      return { ret: retFresh, sale: fresh, diff: cashNeed, due: dueNew, refund,
        settledByReturn: Math.min(created.total, ret.total) };
    });
  }

  // ---------- تعديل فاتورة ----------
  // الشروط: نفس اليوم، مدير، مفيش مرتجع، مش محذوفة، ورقم الفاتورة ما يتغيرش.
  function editDiff(before, after) {
    const f = p => (Number(p || 0) / 100).toFixed(2);
    const parts = [];
    const o = before.items, n = after.items;
    for (let i = 0; i < Math.max(o.length, n.length); i++) {
      const a = o[i], b = n[i];
      if (!a) { parts.push('سطر جديد ' + (b.size || '—') + ' ×' + b.qty); continue; }
      if (!b) { parts.push('سطر اتشال ' + (a.size || '—') + ' ×' + a.qty); continue; }
      const bits = [];
      if (a.size !== b.size || a.color !== b.color) bits.push('المقاس ' + (a.size || '—') + ' ← ' + (b.size || '—'));
      if (a.qty !== b.qty) bits.push('الكمية ' + a.qty + ' ← ' + b.qty);
      if ((a.disc || 0) !== (b.disc || 0)) bits.push('خصم الصنف ' + f(a.disc) + ' ← ' + f(b.disc));
      if (a.price !== b.price) bits.push('السعر ' + f(a.price) + ' ← ' + f(b.price));
      if (bits.length) parts.push(bits.join('، '));
    }
    if (before.discount !== after.discount) parts.push('خصم الفاتورة ' + f(before.discount) + ' ← ' + f(after.discount));
    if (before.payment !== after.payment) parts.push('الدفع ' + before.payment + ' ← ' + after.payment);
    parts.push('الإجمالي ' + f(before.total) + ' ← ' + f(after.total));
    return parts.join('، ');
  }

  function saleEdit(data) {
    const id = Number(data.id || data.sale_id);
    const sale = saleGet(id);
    if (!sale) throw new Error('الفاتورة مش موجودة');
    if (Number(sale.deleted)) throw new Error('الفاتورة محذوفة — مينفعش تتعدل');
    if (q.get('SELECT COUNT(*) AS n FROM returns WHERE sale_id = ?', id).n) {
      throw new Error('الفاتورة عليها مرتجع — مينفعش تتعدل');
    }
    if (String(sale.ts).slice(0, 10) !== todayStr()) {
      throw new Error('تعديل الفواتير مسموح في نفس اليوم بس');
    }
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new Error('الفاتورة فاضية');
    // 1.5.33: لو فاتح الفاتورة في نافذتين، التعديل التاني ميكتبش فوق الأول في صمت
    if (data.base_total !== undefined && data.base_total !== null && String(data.base_total).trim() !== '' &&
        Number(data.base_total) !== Number(sale.total)) {
      throw new Error('الفاتورة دي اتعدلت من مكان تاني بعد ما فتحتها (الإجمالي بقى ' +
        (Number(sale.total) / 100).toFixed(2) + ') — اقفل التعديل وافتحه من جديد.');
    }
    const { want, clientPrice, lineDisc } = prepItems(items);
    const taxOn = String(setting('taxOn')) !== '0';
    const taxRate = taxOn ? Math.max(0, Math.min(100, Number(setting('taxRate')) || 0)) : 0;
    const before = {
      items: sale.items.map(it => ({ name: it.name, size: it.size, color: it.color, qty: it.qty, price: it.price, disc: it.disc || 0 })),
      total: sale.total, discount: sale.discount, tax: sale.tax, payment: sale.payment
    };

    return q.tx(() => {
      // ١) مخزون الفاتورة القديمة يرجع الأول — عشان نفس المقاس يقدر يتحسب من جديد
      for (const it of sale.items) if (it.variant_id) q.run('UPDATE variants SET qty = qty + ? WHERE id = ?', it.qty, it.variant_id);
      // ٢) سطورها القديمة تتشال (مفيش مرتجعات عليها، فمفيش سجل بيشاور عليها)
      q.run('DELETE FROM sale_items WHERE sale_id = ?', id);
      // ٣) السطور الجديدة بنفس قواعد البيع
      let subtotal = 0, cogs = 0, lineDiscTotal = 0;
      const lines = [];
      for (const [vid, qty] of want) {
        const v = q.get('SELECT v.*, p.name, p.cost, p.price AS product_price, p.active FROM variants v ' +
          'JOIN products p ON p.id = v.product_id WHERE v.id = ?', vid);
        if (!v) throw new Error('صنف مش موجود في المخزون');
        if (!v.active) throw new Error('الصنف «' + v.name + '» متوقف');
        v.price = Number(v.price) || Number(v.product_price) || 0;   // سعر المقاس وإلا سعر الصنف
        const label = v.name + (v.size || v.color ? ' — ' + [v.size, v.color].filter(Boolean).join(' / ') : '');
        if (v.qty < qty) throw new Error('الكمية المتاحة من «' + label + '» هي ' + v.qty + ' بس');
        if (clientPrice.has(vid) && clientPrice.get(vid) !== v.price) {
          throw new Error('سعر «' + label + '» اتغيّر — امسح السطر وضيفه تاني');
        }
        const gross = v.price * qty;
        const ld = Math.min(lineDisc.get(vid) || 0, gross);
        subtotal += gross; lineDiscTotal += ld; cogs += v.cost * qty;
        lines.push({ v, qty, price: v.price, disc: ld });
      }
      const invDiscRaw = Math.max(0, Math.round(numAr(data.discount) || 0));
      if (invDiscRaw > Math.max(0, subtotal - lineDiscTotal)) throw new Error('خصم الفاتورة أكبر من إجماليها — راجع مبلغ الخصم');
      const invDisc = invDiscRaw;
      const discount = lineDiscTotal + invDisc;
      const afterDisc = Math.max(0, subtotal - discount);
      const tax = taxRate > 0 ? Math.round(afterDisc * taxRate / 100) : 0;
      const total = afterDisc + tax;
      // المدفوع: لو الواجهة مبعتتش مبالغ، بنحافظ على نفس تقسيم الفاتورة (كاش/فيزا) —
      // مش بنحوّل المقسوم لكاش كامل (كان 40+60 يبقى 100+0)
      const payWanted = String(data.payment || before.payment || 'نقدي');
      const noPay = payWanted === 'بدون' || payWanted === 'آجل' || payWanted === '';
      let cash = data.payCash != null ? Math.max(0, Math.round(numAr(data.payCash) || 0)) : null;
      let card = data.payCard != null ? Math.max(0, Math.round(numAr(data.payCard) || 0)) : null;
      if (cash === null && card === null) {
        const oldCash = Math.max(0, Number(sale.paid_cash) || 0);
        const oldCard = Math.max(0, Number(sale.paid_card) || 0);
        if (noPay) { cash = 0; card = 0; }
        else if (oldCash || oldCard) { cash = oldCash; card = oldCard; }   // نفس التقسيم القديم
        else if (payWanted === 'فيزا') { cash = 0; card = total; }
        else { cash = total; card = 0; }
      }
      cash = cash || 0; card = card || 0;
      const paid = cash + card;
      const change = Math.max(0, paid - total);
      const due = Math.max(0, total - paid);
      const payLabel = (cash && card) ? 'مقسوم' : (card ? 'فيزا' : (cash ? 'نقدي' : 'آجل'));
      const phone = data.customerPhone != null ? cleanPhone(data.customerPhone) : String(sale.customer_phone || '');
      const custName = String(data.customer != null ? data.customer : sale.customer || '').trim();
      // 1.5.35: نفس قاعدة البيع — آجل من غير اسم عميل ممنوع
      if (due > 0 && !custName) {
        throw new Error('الفاتورة فيها آجل — اكتب اسم العميل الأول عشان تعرف مين عليه');
      }
      q.run('UPDATE sales SET subtotal=?,discount=?,tax=?,total=?,cogs=?,payment=?,customer=?,customer_phone=?,note=?,' +
        'paid_cash=?,paid_card=?,due=?,change=?,edited=1 WHERE id=?',
        subtotal, discount, tax, total, cogs, payLabel, custName,
        phone, String(data.note != null ? data.note : sale.note || ''), cash, card, due, change, id);
      for (const ln of lines) {
        q.run('INSERT INTO sale_items(sale_id,variant_id,name,size,color,qty,price,cost,disc) VALUES(?,?,?,?,?,?,?,?,?)',
          id, ln.v.id, ln.v.name, ln.v.size, ln.v.color, ln.qty, ln.price, ln.v.cost, ln.disc || 0);
        const up = q.run('UPDATE variants SET qty = qty - ? WHERE id = ? AND qty >= ?', ln.qty, ln.v.id, ln.qty);
        if (!up.changes) throw new Error('المخزون اتغيّر أثناء التعديل — جرّب تاني');
      }
      const after = saleGet(id);
      return { sale: after, before, diff: editDiff(before, after) };
    });
  }

  function saleGet(id) {
    const s = q.get('SELECT * FROM sales WHERE id = ?', id);
    if (!s) return null;
    s.items = q.all('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', id);
    for (const it of s.items) it.returned = returnedQtyOf(it.id);
    s.returned = q.get('SELECT COALESCE(SUM(total),0) AS t FROM returns WHERE sale_id = ?', id).t;
    return s;
  }

  // الأرقام العربية والفارسية بتتحول لإنجليزي عشان البحث بالأرقام يشتغل زي ما المستخدم كتبها
  function normDigits(v) {
    return String(v == null ? '' : v)
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  }

  // رقم جاي من الواجهة/API ممكن يكون بأرقام عربية — نحوّله قبل أي حساب
  function numAr(v) { return Number(normDigits(String(v == null ? '' : v).trim())); }

  function salesList(from, to, term) {
    const a = from || todayStr();
    const b = to || a;
    const qq = normDigits(String(term || '').trim());
    // مطابقة أي جزء: «90» بتلاقي الفاتورة 903، و«5» بتلاقي أي رقم فيه 5
    const where = 'WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0' +
      (qq ? ' AND (s.customer LIKE ? OR s.customer_phone LIKE ? OR CAST(s.no AS TEXT) LIKE ? OR EXISTS (SELECT 1 FROM sale_items i LEFT JOIN variants v ON v.id = i.variant_id WHERE i.sale_id = s.id AND (i.name LIKE ? OR v.code LIKE ?)))' : '');
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (qq) args.push('%' + qq + '%', '%' + qq + '%', '%' + qq + '%', '%' + qq + '%', '%' + qq + '%');
    return q.all('SELECT s.*, COALESCE((SELECT SUM(i.qty) FROM sale_items i WHERE i.sale_id = s.id),0) AS pieces, ' +
      "COALESCE((SELECT COUNT(*) FROM sale_items i WHERE i.sale_id = s.id),0) AS lines, " +
      "COALESCE((SELECT SUM(r.total) FROM returns r WHERE r.sale_id = s.id),0) AS returned, " +
      "COALESCE((SELECT SUM(ri.qty) FROM return_items ri JOIN returns r ON r.id = ri.return_id WHERE r.sale_id = s.id),0) AS returned_pieces " +
      'FROM sales s ' + where + ' ORDER BY s.id DESC', ...args);
  }

  // حذف ناعم: الفاتورة بتتشال من الحساب والمخزون بيرجع، لكن سجلاتها والمرتجعات بتفضل للتاريخ
  function saleRemove(id) {
    return q.tx(() => {
      const s = saleGet(id);
      if (!s) throw new Error('الفاتورة مش موجودة');
      if (Number(s.deleted)) throw new Error('الفاتورة محذوفة بالفعل');
      const back = s.items.map(it => ({ it, qty: it.qty - returnedQtyOf(it.id) }));
      for (const b of back) {
        if (b.it.variant_id && b.qty > 0) q.run('UPDATE variants SET qty = qty + ? WHERE id = ?', b.qty, b.it.variant_id);
      }
      q.run('UPDATE sales SET deleted = 1 WHERE id = ?', id);
      return { ok: true, no: s.no, returns_kept: q.get('SELECT COUNT(*) AS n FROM returns WHERE sale_id = ?', id).n };
    });
  }

  // ---------- التصنيفات (أصناف / بنود مصاريف) ----------
  const CAT_KINDS = { product: 'product', expense: 'expense' };
  function catKind(k) { return CAT_KINDS[String(k || 'product')] || 'product'; }

  // صور التصنيفات: مكتبة أيقونات مدمجة، والاختيار من الاسم العربي
  const CAT_ICONS = ['shirt', 'tshirt', 'blouse', 'dress', 'pants', 'jacket', 'kids', 'baby', 'shoes',
    'socks', 'underwear', 'accessories', 'belt', 'bag', 'hijab', 'sport', 'other'];
  function catIconFromName(name) {
    const n = String(name || '').trim();
    const has = (...w) => w.some(x => n.indexOf(x) >= 0);
    if (has('شراب', 'جوارب', 'شرابات')) return 'socks';
    if (has('حجاب', 'طرح', 'ايشارب', 'إيشارب', 'شال', 'طرحة')) return 'hijab';
    // الإكسسوارات بند واحد: حزام/ساعة/كاب/نظارة/خاتم... كلهم تحت «إكسسوارات»
    if (has('حزام', 'أحزمة', 'احزمة', 'ساعة', 'ساعات', 'كاب', 'كابات', 'قبعة', 'نظارة', 'نظارات',
            'خاتم', 'اسورة', 'أسورة', 'سلسلة', 'حلق', 'اكسسوار', 'إكسسوار')) return 'accessories';
    if (has('شنط', 'شنطة', 'حقيبة', 'حقائب')) return 'bag';
    if (has('حذاء', 'أحذية', 'احذية', 'جزمة', 'جزم', 'صنادل', 'كوتشي', 'شوز')) return 'shoes';
    if (has('جاكيت', 'جواكت', 'بالطو', 'معطف', 'كارديجان')) return 'jacket';
    if (has('بنطلون', 'بناطيل', 'جينز', 'شورت', 'كابري')) return 'pants';
    if (has('فستان', 'فساتين', 'جامبسوت')) return 'dress';
    if (has('بلوزة', 'بلوزات')) return 'blouse';
    if (has('تيشيرت', 'تيشرت', 'تي شيرت', 'تيشيرتات', 'بولو')) return 'tshirt';
    if (has('قميص', 'قمصان')) return 'shirt';
    if (has('بيبي', 'سوت', 'رضع', 'مولود', 'بادي', 'بودي')) return 'baby';
    if (has('أطفال', 'اطفال', 'طفل')) return 'kids';
    if (has('داخلي', 'اندر', 'فانلة', 'فانله', 'بيجامة', 'بيجاما')) return 'underwear';
    if (has('رياض', 'ترنج', 'سويت')) return 'sport';
    if (has('طقم', 'أطقم', 'اطقم')) return 'shirt';
    return 'other';
  }

  // ترحيل التصنيفات القديمة (كتابة حرة) لقايمة موحدة — من غير ما يضيع أي صنف
  // وكل تصنيف بياخد صورة تلقائيًا من اسمه
  function migrateCategories() {
    // 1.5.20: عمود يميّز صورة المستخدم عن الصورة التلقائية
    try { q.run('ALTER TABLE categories ADD COLUMN imageUser INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
    // أي صورة مش من مكتبة الأيقونات (ملف مرفوع) = صورة مستخدم
    try {
      for (const r of q.all("SELECT id, name, image FROM categories WHERE TRIM(COALESCE(image,'')) <> ''")) {
        const img = String(r.image || '');
        const auto = catIconFromName(r.name);
        const isLib = CAT_ICONS.includes(img);
        if (!isLib || (img !== auto && img !== '')) {
          // صورة مش مطابقة للتلقائي = المستخدم اختارها بنفسه
          q.run('UPDATE categories SET imageUser = 1 WHERE id = ?', r.id);
        }
      }
    } catch (e) {}
    const jobs = [
      ['product', "SELECT DISTINCT TRIM(cat) AS c FROM products WHERE TRIM(COALESCE(cat,'')) <> ''"],
      ['expense', "SELECT DISTINCT TRIM(cat) AS c FROM expenses WHERE TRIM(COALESCE(cat,'')) <> ''"]
    ];
    for (const [kind, sql] of jobs) {
      for (const r of q.all(sql)) {
        try { q.run('INSERT OR IGNORE INTO categories(kind,name,image) VALUES(?,?,?)', kind, r.c, catIconFromName(r.c)); } catch (e) {}
      }
      // أي تصنيف موجود من غير صورة (بيانات قديمة/ترحيل قديم) نعبّيله صورة
      // 1.5.20: بنعبّي الصورة التلقائية للتصنيفات الفاضية بس — وماب نلمسش صورة المستخدم أبدًا
      for (const row of q.all("SELECT id, name FROM categories WHERE kind = ? AND TRIM(COALESCE(image,'')) = '' AND COALESCE(imageUser,0) = 0", kind)) {
        try { q.run('UPDATE categories SET image = ? WHERE id = ?', catIconFromName(row.name), row.id); } catch (e) {}
      }
    }
    // 1.5.35: صورة مكتبة مش موجودة على القرص (زي lp:baby القديمة) بترجع لأيقونة التصنيف —
    // كانت بتفضل 404 في شاشة البيع
    try {
      const libDir = path.join(__dirname, '..', 'public', 'assets', 'lib');
      for (const r of q.all("SELECT id, name, image FROM categories WHERE image LIKE 'lp:%'")) {
        const f = String(r.image).slice(3);
        if (!fs.existsSync(path.join(libDir, f + '.jpg'))) {
          q.run('UPDATE categories SET image = ?, imageUser = 0 WHERE id = ?', catIconFromName(r.name), r.id);
        }
      }
    } catch (e) {}
  }

  function categoriesList(kind) {
    const k = catKind(kind);
    const used = k === 'product'
      ? q.all("SELECT TRIM(cat) AS name, COUNT(*) AS n FROM products WHERE TRIM(COALESCE(cat,'')) <> '' GROUP BY TRIM(cat)")
      : q.all("SELECT TRIM(cat) AS name, COUNT(*) AS n FROM expenses WHERE TRIM(COALESCE(cat,'')) <> '' GROUP BY TRIM(cat)");
    const map = new Map(used.map(x => [x.name, Number(x.n) || 0]));
    const rows = q.all('SELECT * FROM categories WHERE kind = ? ORDER BY sort, name', k);
    const out = rows.map(r => ({ id: r.id, name: r.name, image: r.image || catIconFromName(r.name),
      imageUser: Number(r.imageUser || 0) === 1, used: map.get(r.name) || 0 }));
    // أي تصنيف مستخدم في البيانات ولسه مش في القايمة (بيانات قديمة) يظهر برضه
    for (const [nm, n] of map) {
      if (!out.some(x => x.name === nm)) out.push({ id: 0, name: nm, image: catIconFromName(nm), imageUser: false, used: n });
    }
    return out.sort((a, b) => (b.used - a.used) || a.name.localeCompare(b.name));
  }

  function categoryAdd(kind, name, image) {
    const k = catKind(kind);
    const nm = String(name || '').trim();
    if (!nm) throw new Error('اكتب اسم التصنيف');
    if (nm.length > 40) throw new Error('اسم التصنيف طويل أوي');
    const ex = q.get('SELECT id, image FROM categories WHERE kind = ? AND name = ?', k, nm);
    if (ex) return { id: ex.id, name: nm, image: ex.image || catIconFromName(nm), existed: true };
    const img = String(image || '').trim() || catIconFromName(nm);
    const r = q.run('INSERT INTO categories(kind,name,image) VALUES(?,?,?)', k, nm, img);
    return { id: Number(r.lastInsertRowid), name: nm, image: img, existed: false };
  }

  // إعادة تسمية: بتتغير على كل الأصناف/المصاريف اللي فيه
  function categorySetImage(kind, name, image) {
    const k = catKind(kind);
    const nm = String(name || '').trim();
    const img = String(image || '').trim();
    const isLib = CAT_ICONS.includes(img);
    const isNewLib = /^lp:[a-z0-9_]+$/.test(img) &&
      fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'lib', img.slice(3) + '.jpg'));
    if (!isLib && !isNewLib) throw new Error('الصورة دي مش موجودة في المكتبة');
    const ex = q.get('SELECT id FROM categories WHERE kind = ? AND name = ?', k, nm);
    if (ex) q.run('UPDATE categories SET image = ?, imageUser = 1 WHERE id = ?', img, ex.id);
    else q.run('INSERT INTO categories(kind,name,image,imageUser) VALUES(?,?,?,1)', k, nm, img);
    return { name: nm, image: img, imageUser: 1 };
  }

  function categoryRename(kind, from, to) {
    const k = catKind(kind);
    const a = String(from || '').trim(), b = String(to || '').trim();
    if (!a || !b) throw new Error('اكتب الاسم الجديد');
    if (a === b) return { ok: true, changed: 0 };
    // 1.5.35: الاسم الجديد موجود خلاص؟ رسالة عربي واضحة بدل خطأ قاعدة البيانات
    const exists = q.get('SELECT id FROM categories WHERE kind = ? AND name = ?', k, b);
    if (exists) throw new Error('فيه تصنيف اسمه «' + b + '» بالفعل — اختار اسم تاني أو احذف التاني الأول');
    return q.tx(() => {
      let changed = 0;
      if (k === 'product') changed = q.run('UPDATE products SET cat = ? WHERE TRIM(cat) = ?', b, a).changes;
      else changed = q.run('UPDATE expenses SET cat = ? WHERE TRIM(cat) = ?', b, a).changes;
      q.run('UPDATE categories SET name = ? WHERE kind = ? AND name = ?', b, k, a);
      if (!q.get('SELECT id FROM categories WHERE kind = ? AND name = ?', k, b)) {
        q.run('INSERT INTO categories(kind,name) VALUES(?,?)', k, b);
      }
      return { ok: true, changed };
    });
  }

  // حذف: لو فيه أصناف جوّه لازم تصنيف بديل، وإلا بيترفض ويقول العدد
  function categoryRemove(kind, name, replaceWith) {
    const k = catKind(kind);
    const nm = String(name || '').trim();
    if (!nm) throw new Error('اختار التصنيف');
    const used = k === 'product'
      ? q.get('SELECT COUNT(*) AS n FROM products WHERE TRIM(cat) = ?', nm).n
      : q.get('SELECT COUNT(*) AS n FROM expenses WHERE TRIM(cat) = ?', nm).n;
    const to = String(replaceWith || '').trim();
    if (used && !to) throw new Error('فيه ' + used + ' ' + (k === 'product' ? 'صنف' : 'مصروف') + ' في التصنيف ده — اختار تصنيف بديل الأول');
    if (used && to === nm) throw new Error('التصنيف البديل لازم يكون مختلف');
    return q.tx(() => {
      if (used && to) {
        if (k === 'product') q.run('UPDATE products SET cat = ? WHERE TRIM(cat) = ?', to, nm);
        else q.run('UPDATE expenses SET cat = ? WHERE TRIM(cat) = ?', to, nm);
        if (!q.get('SELECT id FROM categories WHERE kind = ? AND name = ?', k, to)) {
          q.run('INSERT INTO categories(kind,name) VALUES(?,?)', k, to);
        }
      }
      q.run('DELETE FROM categories WHERE kind = ? AND name = ?', k, nm);
      return { ok: true, moved: used };
    });
  }

  // ---------- العملاء والآجل ----------
  // كل عميل: اسم + تليفون + إجمالي اللي عليه + عدد الفواتير الآجلة + آخر تاريخ
  function customersList(term, state) {
    const t = normDigits(String(term || '').trim()).toLowerCase();
    const rows = q.all("SELECT customer AS name, " +
      "COALESCE(SUM(due),0) AS due, " +
      "COALESCE(SUM(CASE WHEN due > 0 THEN 1 ELSE 0 END),0) AS open_invoices, " +
      "COALESCE(SUM(total),0) AS sales_total, MAX(ts) AS last_ts, COUNT(*) AS invoices " +
      "FROM sales WHERE deleted = 0 AND customer <> '' GROUP BY customer");
    const pays = q.all('SELECT customer AS name, COALESCE(SUM(amount),0) AS paid FROM customer_payments GROUP BY customer');
    const payMap = new Map(pays.map(x => [x.name, Number(x.paid) || 0]));
    const phones = q.all("SELECT customer AS name, customer_phone AS phone, MAX(id) AS last FROM sales " +
      "WHERE deleted = 0 AND customer <> '' AND customer_phone <> '' GROUP BY customer");
    const phoneMap = new Map(phones.map(x => [x.name, x.phone]));
    let out = rows.map(r => ({
      name: r.name, phone: phoneMap.get(r.name) || '',
      due: Number(r.due) || 0, open_invoices: Number(r.open_invoices) || 0,
      sales_total: Number(r.sales_total) || 0, invoices: Number(r.invoices) || 0,
      collected: payMap.get(r.name) || 0, last_ts: r.last_ts || ''
    }));
    if (state === 'due') out = out.filter(x => x.due > 0);
    if (state === 'clear') out = out.filter(x => x.due <= 0);
    if (t) {
      out = out.filter(x =>
        String(x.name).toLowerCase().includes(t) || String(x.phone).includes(t));
    }
    return out.sort((a, b) => (b.due - a.due) || String(b.last_ts).localeCompare(String(a.last_ts)));
  }

  // تفاصيل عميل: فواتيره (الآجلة الأول) + دفعاته + الإجماليات
  function customerDetail(name) {
    const nm = String(name || '').trim();
    if (!nm) throw new Error('اسم العميل مطلوب');
    const sales = q.all('SELECT id, no, ts, total, due, paid_cash, paid_card, payment, customer_phone ' +
      'FROM sales WHERE deleted = 0 AND customer = ? ORDER BY (due > 0) DESC, id DESC', nm);
    const payments = q.all('SELECT * FROM customer_payments WHERE customer = ? ORDER BY id DESC', nm);
    const due = sales.reduce((a, x) => a + (Number(x.due) || 0), 0);
    const paid = payments.reduce((a, x) => a + (Number(x.amount) || 0), 0);
    return {
      name: nm,
      phone: (sales.find(x => x.customer_phone) || {}).customer_phone || '',
      due, collected: paid,
      sales_total: sales.reduce((a, x) => a + (Number(x.total) || 0), 0),
      invoices: sales.length,
      open_invoices: sales.filter(x => Number(x.due) > 0).length,
      sales, payments
    };
  }

  // دفعة من عميل: بتتوزع على أقدم الفواتير اللي عليها باقي (FIFO)
  function customerPay(data) {
    const name = String(data.customer || '').trim();
    const amount = Math.round(numAr(data.amount) || 0);
    if (!name) throw new Error('اختار العميل');
    if (amount <= 0) throw new Error('اكتب مبلغ الدفعة');
    return q.tx(() => {
      // 1.5.33: دوسة مزدوجة أو إعادة إرسال نفس الطلب = تحصيل واحد بس
      const dup = seenKey(data.client_id);
      if (dup) {
        const prev = q.get('SELECT * FROM customer_payments WHERE id = ?', dup.ref);
        if (prev) {
          const dueNow = Number(q.get('SELECT COALESCE(SUM(due),0) AS d FROM sales WHERE deleted = 0 AND customer = ?', name).d) || 0;
          return { ok: true, customer: name, amount: Number(prev.amount) || 0, applied: [], due: dueNow, duplicate: true };
        }
      }
      const open = q.all('SELECT id, no, due, payment FROM sales WHERE deleted = 0 AND customer = ? AND due > 0 ' +
        'ORDER BY id ASC', name);
      const total = open.reduce((a, x) => a + Number(x.due), 0);
      if (!total) throw new Error('مفيش باقي على العميل ده');
      if (amount > total) {
        throw new Error('المبلغ أكبر من الباقي عليه (' + (total / 100).toFixed(2) + ')');
      }
      let left = amount;
      const applied = [];
      for (const s of open) {
        if (left <= 0) break;
        const take = Math.min(left, Number(s.due));
        const rest = Number(s.due) - take;
        // الباقي بيقل، والمدفوع النقدي بيزيد — ولو الفاتورة اتسددت بالكامل بتتسجل مدفوعة
        // 1.5.35: paid_later بيسجل الجزء اللي اتحصل بعد يوم الفاتورة، عشان درج يوم الفاتورة
        // ميتغيّرش بأثر رجعي والتحصيل يتحسب في يومه هو (customer_payments)
        q.run("UPDATE sales SET due = ?, paid_cash = paid_cash + ?, paid_later = paid_later + ?, payment = CASE WHEN ? = 0 THEN 'آجل — متسدد' ELSE payment END " +
          'WHERE id = ?', rest, take, take, rest, s.id);
        applied.push({ sale_id: s.id, no: s.no, amount: take, rest });
        left -= take;
      }
      const rr = q.run('INSERT INTO customer_payments(customer, amount, ts, cashier, note) VALUES(?,?,?,?,?)',
        name, amount, nowTs(), String(data.cashier || ''), String(data.note || ''));
      markKey(data.client_id, 'customer-pay', Number(rr.lastInsertRowid));
      return { ok: true, customer: name, amount, applied, due: total - amount };
    });
  }
  function customerPaymentsList(from, to, term) {
    const a = from || todayStr(), b = to || a;
    const t = normDigits(String(term || '').trim());
    const extra = t ? ' AND customer LIKE ?' : '';
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (t) args.push('%' + t + '%');
    return q.all('SELECT * FROM customer_payments WHERE ts >= ? AND ts < ?' + extra + ' ORDER BY id DESC', ...args);
  }

  // ---------- المشتريات والموردين ----------
  function nextPurchaseNo() {
    const m = q.get('SELECT MAX(no) AS m FROM purchases').m || 0;
    const n = Math.max(Number(setting('lastPurchaseNo')) || 0, m) + 1;
    setSetting('lastPurchaseNo', String(n));
    return n;
  }
  function purchaseGet(id) {
    const p = q.get('SELECT * FROM purchases WHERE id = ?', Number(id));
    if (!p) return null;
    p.items = q.all('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY id', id);
    return p;
  }
  function purchaseList(from, to, term) {
    const a = from || todayStr(), b = to || a;
    const t = normDigits(String(term || '').trim());
    const extra = t ? ' AND (p.supplier LIKE ? OR CAST(p.no AS TEXT) LIKE ? OR p.note LIKE ? OR ' +
      'EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.purchase_id = p.id AND pi.name LIKE ?))' : '';
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (t) args.push('%' + t + '%', '%' + t + '%', '%' + t + '%', '%' + t + '%');
    return q.all('SELECT p.* FROM purchases p WHERE p.ts >= ? AND p.ts < ? AND p.deleted = 0' + extra +
      ' ORDER BY p.id DESC', ...args);
  }
  // فاتورة مشتريات: بتزوّد المخزون وبتحدّث سعر الشراء كمتوسط مرجّح
  function purchaseCreate(data) {
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new Error('فاتورة المشتريات فاضية');
    const supplier = String(data.supplier || '').trim();
    const ts = data.ts ? String(data.ts) : nowTs();
    return q.tx(() => {
      const dupP = seenKey(data.client_id);
      if (dupP) { const oldP = purchaseGet(dupP.ref); if (oldP) { oldP.duplicate = true; return oldP; } }
      // أي مورد بيتكتب في فاتورة بيتسجل في قائمة الموردين لوحده
      if (supplier && !q.get('SELECT id FROM suppliers WHERE name = ?', supplier)) {
        q.run('INSERT INTO suppliers(name,phone,note,created) VALUES(?,?,?,?)', supplier, '', '', nowTs());
      }
      const no = nextPurchaseNo();
      let total = 0;
      const lines = [];
      // صنف جديد من جوه فاتورة المشتريات: بنعمله مرة واحدة لكل اسم، وبنجمّع مقاساته
      const newByProduct = new Map();
      for (const it of items) {
        const qtyRaw = numAr(it.qty);
        if (!isFinite(qtyRaw) || qtyRaw <= 0) throw new Error('كمية المشتريات لازم تكون أكبر من صفر');
        if (qtyRaw !== Math.round(qtyRaw)) throw new Error('كمية المشتريات لازم تكون رقم صحيح — من غير كسور');
        const qty = Math.round(qtyRaw);
        if (qty < 1) throw new Error('كمية المشتريات لازم تكون رقم صحيح أكبر من صفر');
        const cost = Math.max(0, Math.round(numAr(it.cost) || 0));
        let v = null, vid = Number(it.variant_id) || 0;
        const newName = String(it.newName || '').trim();
        if (vid) {
          v = q.get('SELECT v.*, p.name, p.cost, p.active FROM variants v ' +
            'JOIN products p ON p.id = v.product_id WHERE v.id = ?', vid);
          if (!v) throw new Error('الصنف مش موجود');
        } else if (newName) {
          // صنف جديد: لازم سعر بيع
          const sell = Math.max(0, Math.round(numAr(it.price) || 0));
          if (!sell) throw new Error('اكتب سعر البيع للصنف الجديد «' + newName + '»');
          const key = newName + '|' + String(it.cat || '').trim();
          let pid = newByProduct.get(key);
          if (!pid) {
            const ex = q.get('SELECT id FROM products WHERE name = ? AND active = 1', newName);
            if (ex) pid = ex.id;
            else {
              const rr = q.run('INSERT INTO products(name,cat,cost,price,image,created) VALUES(?,?,?,?,?,?)',
                newName, String(it.cat || '').trim(), cost, sell, '', nowTs());
              pid = Number(rr.lastInsertRowid);
            }
            newByProduct.set(key, pid);
          }
          // مقاس/لون جديد أو موجود
          const size = String(it.size || '').trim(), color = String(it.color || '').trim();
          let vv = q.get('SELECT * FROM variants WHERE product_id = ? AND size = ? AND color = ?', pid, size, color);
          if (!vv) {
            let code = nextCode();
            const rv = q.run('INSERT INTO variants(product_id,size,color,code,qty,price) VALUES(?,?,?,?,0,NULL)',
              pid, size, color, code);
            vv = q.get('SELECT * FROM variants WHERE id = ?', Number(rv.lastInsertRowid));
          }
          v = q.get('SELECT v.*, p.name, p.cost, p.active FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?', vv.id);
        } else {
          throw new Error('سطر في المشتريات مفيهوش صنف');
        }
        if (!cost) throw new Error('اكتب سعر الشراء لـ «' + v.name + '»');
        total += cost * qty;
        lines.push({ v, qty, cost });
      }
      const paid = Math.min(Math.max(0, Math.round(numAr(data.paid) || 0)), total);
      const due = Math.max(0, total - paid);
      const r = q.run('INSERT INTO purchases(no,ts,supplier,total,paid,due,note) VALUES(?,?,?,?,?,?,?)',
        no, ts, supplier, total, paid, due, String(data.note || '').trim());
      const pid = Number(r.lastInsertRowid);
      for (const ln of lines) {
        q.run('INSERT INTO purchase_items(purchase_id,variant_id,name,size,color,qty,cost) VALUES(?,?,?,?,?,?,?)',
          pid, ln.v.id, ln.v.name, ln.v.size, ln.v.color, ln.qty, ln.cost);
        // متوسط مرجّح: (الكمية الحالية × التكلفة القديمة + الجديدة) ÷ الإجمالي
        const pr = q.get('SELECT p.id AS pid, p.cost FROM products p JOIN variants v ON v.product_id = p.id WHERE v.id = ?', ln.v.id);
        const inStock = Number(q.get('SELECT COALESCE(SUM(qty),0) AS n FROM variants WHERE product_id = ?', pr.pid).n) || 0;
        const newCost = Math.round(((inStock * Number(pr.cost || 0)) + (ln.qty * ln.cost)) / Math.max(1, inStock + ln.qty));
        q.run('UPDATE products SET cost = ? WHERE id = ?', newCost, pr.pid);
        q.run('UPDATE variants SET qty = qty + ? WHERE id = ?', ln.qty, ln.v.id);
      }
      markKey(data.client_id, 'purchase', pid);
      return purchaseGet(pid);
    });
  }

  // 1.5.35: متوسط تكلفة الصنف من المشتريات اللي لسه موجودة (مرجّح بالكمية)
  function recomputeCost(productId) {
    const rows = q.all('SELECT pi.qty, pi.cost FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id ' +
      'WHERE p.deleted = 0 AND pi.variant_id IN (SELECT id FROM variants WHERE product_id = ?)', Number(productId));
    if (!rows.length) return;
    let qty = 0, sum = 0;
    for (const r of rows) { qty += Number(r.qty) || 0; sum += (Number(r.qty) || 0) * (Number(r.cost) || 0); }
    if (qty <= 0) return;
    q.run('UPDATE products SET cost = ? WHERE id = ?', Math.round(sum / qty), Number(productId));
  }

  // حذف ناعم: المخزون يرجع، والفاتورة تطلع من حساب المورد
  function purchaseRemove(id) {
    return q.tx(() => {
      const p = purchaseGet(id);
      if (!p) throw new Error('فاتورة المشتريات مش موجودة');
      if (Number(p.deleted)) throw new Error('فاتورة المشتريات محذوفة بالفعل');
      // 1.5.35: لو البضاعة اللي في الفاتورة اتباعت، الحذف بيخلط المخزون — بنرفض ونقول الكمية
      const sold = [];
      for (const it of p.items) {
        if (!it.variant_id) continue;
        const v = q.get('SELECT id, qty FROM variants WHERE id = ?', it.variant_id);
        const inStock = Number(v && v.qty) || 0;
        if (inStock < Number(it.qty)) sold.push({ it, inStock, soldQty: Number(it.qty) - inStock });
      }
      if (sold.length) {
        const f = sold[0];
        throw new Error('مينفعش تتحذف: من «' + f.it.name + (f.it.size ? ' — ' + f.it.size : '') +
          '» اتباع ' + f.soldQty + ' قطعة من أصل ' + f.it.qty + ' (المتاح في المخزون ' + f.inStock + ')' +
          (sold.length > 1 ? '، وفيه ' + (sold.length - 1) + ' سطر تاني بضاعته اتباعت' : '') +
          ' — ارجع البضاعة الأول أو سجّل مرتجع مشتريات');
      }
      for (const it of p.items) {
        if (!it.variant_id) continue;
        const up = q.run('UPDATE variants SET qty = qty - ? WHERE id = ? AND qty >= ?', it.qty, it.variant_id, it.qty);
        if (!up.changes) throw new Error('المخزون اتغيّر أثناء الحذف — جرّب تاني');
      }
      q.run('UPDATE purchases SET deleted = 1 WHERE id = ?', id);
      // التكلفة بترجع لمتوسط المشتريات الباقية — مش بتفضل على سعر الفاتورة اللي اتشالت
      const pids = new Set();
      for (const it of p.items) {
        if (!it.variant_id) continue;
        const row = q.get('SELECT product_id FROM variants WHERE id = ?', it.variant_id);
        if (row) pids.add(Number(row.product_id));
      }
      for (const pid of pids) recomputeCost(pid);
      return { ok: true, no: p.no };
    });
  }
  // الموردين: إجمالي اشتريت / دفعت / الباقي
  function supplierAdd(data) {
    const name = String(data.name || '').trim();
    if (!name) throw new Error('اكتب اسم المورد');
    const phone = cleanPhone(data.phone);
    const note = String(data.note || '').trim();
    const ex = q.get('SELECT * FROM suppliers WHERE name = ?', name);
    if (ex) {
      q.run('UPDATE suppliers SET phone = ?, note = ? WHERE id = ?', phone || ex.phone, note || ex.note, ex.id);
      return q.get('SELECT * FROM suppliers WHERE id = ?', ex.id);
    }
    const r = q.run('INSERT INTO suppliers(name,phone,note,created) VALUES(?,?,?,?)', name, phone, note, nowTs());
    return q.get('SELECT * FROM suppliers WHERE id = ?', Number(r.lastInsertRowid));
  }

  function suppliersList(term) {
    const reg = q.all('SELECT name, phone, note FROM suppliers');
    const rows = q.all("SELECT supplier, COALESCE(SUM(total),0) AS bought, COALESCE(SUM(paid),0) AS paidUp " +
      "FROM purchases WHERE deleted = 0 AND supplier <> '' GROUP BY supplier");
    const pays = q.all('SELECT supplier, COALESCE(SUM(amount),0) AS amt FROM supplier_payments GROUP BY supplier');
    const payMap = new Map(pays.map(x => [x.supplier, Number(x.amt) || 0]));
    const out = rows.map(r => {
      const paid = Number(r.paidUp) + (payMap.get(r.supplier) || 0);
      return { supplier: r.supplier, bought: Number(r.bought), paid, due: Math.max(0, Number(r.bought) - paid) };
    });
    // التليفون والملاحظة من سجل الموردين — بنلزقهم في كل صف حتى لو عنده فواتير
    const regMap = new Map(reg.map(g => [g.name, g]));
    for (const x of out) {
      const g = regMap.get(x.supplier);
      if (g) { x.phone = g.phone || ''; x.note = g.note || ''; }
    }
    for (const g of reg) {
      if (!out.some(x => x.supplier === g.name)) out.push({ supplier: g.name, bought: 0, paid: 0, due: 0, phone: g.phone || '', note: g.note || '' });
    }
    // رصيد دائن: دفعات أكبر من إجمالي المشتريات
    for (const x of out) {
      x.credit = Math.max(0, Number(x.paid) - Number(x.bought));
      x.due = Math.max(0, Number(x.bought) - Number(x.paid));
    }
    const t = normDigits(String(term || '').trim()).toLowerCase();
    const filtered = t ? out.filter(x =>
      String(x.supplier || '').toLowerCase().includes(t) ||
      String(x.phone || '').includes(t) ||
      String(x.note || '').toLowerCase().includes(t)) : out;
    return filtered.sort((a, b) => b.due - a.due);
  }
  // دفعة لمورد. لو المبلغ أكبر من اللي عليه، الزيادة بتتحفظ كرصيد له (مش بتضيع).
  function supplierPay(data) {
    const supplier = String(data.supplier || '').trim();
    const amount = Math.round(numAr(data.amount) || 0);
    if (!supplier) throw new Error('اختار المورد');
    if (!suppliersList().some(x => x.supplier === supplier)) throw new Error('المورد «' + supplier + '» مش مسجل — سجّله الأول من شاشة الموردين');
    if (!amount || amount <= 0) throw new Error('اكتب مبلغ الدفعة');
    // 1.5.33: نفس الحماية — دفعة المورد مبتتسجلش مرتين
    const dup = seenKey(data.client_id);
    if (dup) {
      const prev = q.get('SELECT * FROM supplier_payments WHERE id = ?', dup.ref);
      if (prev) {
        const dueNow = (suppliersList().find(x => x.supplier === supplier) || {}).due || 0;
        prev.duplicate = true;
        prev.due_before = dueNow;
        prev.credit = 0;
        return prev;
      }
    }
    const due = (suppliersList().find(x => x.supplier === supplier) || {}).due || 0;
    const extra = Math.max(0, amount - due);
    const r = q.run('INSERT INTO supplier_payments(ts,supplier,amount,note) VALUES(?,?,?,?)',
      data.ts ? String(data.ts) : nowTs(), supplier, amount,
      String(data.note || '').trim() || (extra ? 'زيادة ' + (extra / 100).toFixed(2) + ' رصيد للمورد' : ''));
    const pay = q.get('SELECT * FROM supplier_payments WHERE id = ?', Number(r.lastInsertRowid));
    markKey(data.client_id, 'supplier-pay', Number(r.lastInsertRowid));
    pay.due_before = due;
    pay.credit = extra;
    return pay;
  }
  function supplierPaymentsList(supplier) {
    if (!supplier) return q.all('SELECT * FROM supplier_payments ORDER BY id DESC LIMIT 200');
    return q.all('SELECT * FROM supplier_payments WHERE supplier = ? ORDER BY id DESC', String(supplier));
  }

  // ---------- المصاريف ----------
  function expenseAdd(data) {
    const amount = Math.round(numAr(data.amount) || 0);
    if (!amount || amount <= 0) throw new Error('اكتب مبلغ المصروف');
    const dup = seenKey(data.client_id);
    if (dup) { const old = q.get('SELECT * FROM expenses WHERE id = ?', dup.ref); if (old) { old.duplicate = true; return old; } }
    const ts = data.ts ? String(data.ts) : nowTs();
    const r = q.run('INSERT INTO expenses(ts,cat,amount,note) VALUES(?,?,?,?)',
      ts, String(data.cat || '').trim(), amount, String(data.note || '').trim());
    const id = Number(r.lastInsertRowid);
    markKey(data.client_id, 'expense', id);
    return q.get('SELECT * FROM expenses WHERE id = ?', id);
  }
  function expenseList(from, to, term) {
    const a = from || todayStr();
    const b = to || a;
    const t = normDigits(String(term || '').trim());
    const extra = t ? ' AND (cat LIKE ? OR note LIKE ?)' : '';
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (t) args.push('%' + t + '%', '%' + t + '%');
    return q.all('SELECT * FROM expenses WHERE ts >= ? AND ts < ?' + extra + ' ORDER BY id DESC', ...args);
  }
  function expenseRemove(id) {
    const r = q.run('DELETE FROM expenses WHERE id = ?', id);
    // 1.5.33: «تم الحذف» بس لو فيه حاجة اتحذفت فعلًا
    if (!r || !r.changes) throw new Error('المصروف ده مش موجود — يمكن اتحذف قبل كده');
    return { ok: true };
  }

  // ---------- الجرد ----------
  function countSave(data) {
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) throw new Error('مفيش أصناف في الجرد');
    return q.tx(() => {
      const dup = seenKey(data.client_id);
      if (dup) { const oldC = countGet(dup.ref); if (oldC) { oldC.duplicate = true; return oldC; } }
      const ts = nowTs();
      // 1.5.33: الجرد بيتحفظ على الأرقام اللي المستخدم شافها. لو الكمية اتغيرت في الوقت ده
      // (بيعة أو مشتريات)، التصفير كان بيمسحها في صمت — دلوقتي بنرفض ونقول له يفتح الجرد تاني.
      const stale = [];
      for (const it of items) {
        const v = q.get('SELECT v.*, p.name FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?',
          Number(it.variant_id));
        if (!v) throw new Error('فيه سطر في الجرد لصنف مش موجود — افتح الجرد من جديد');
        if (it.expected !== undefined && it.expected !== null && String(it.expected).trim() !== '' &&
            Number(it.expected) !== Number(v.qty)) {
          stale.push('«' + v.name + (v.size ? ' — ' + v.size : '') + '» كان ' + Number(it.expected) + ' وبقى ' + Number(v.qty));
        }
      }
      if (stale.length) {
        throw new Error('الكميات اتغيرت بعد ما فتحت الجرد (بيعة أو مشتريات حصلت): ' +
          stale.slice(0, 3).join('، ') + (stale.length > 3 ? ' وكمان ' + (stale.length - 3) + ' سطر' : '') +
          ' — افتح الجرد من جديد وعدّي تاني، عشان الأرقام متضيعش.');
      }
      const r = q.run('INSERT INTO counts(ts,note,pieces,diff,loss) VALUES(?,?,0,0,0)',
        ts, String(data.note || '').trim());
      const countId = Number(r.lastInsertRowid);
      let pieces = 0, diff = 0, loss = 0, overQty = 0, shortQty = 0;
      for (const it of items) {
        const v = q.get('SELECT v.*, p.name, p.cost FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?',
          Number(it.variant_id));
        if (!v) continue;
        const expected = v.qty;
        // خانة فاضية = «زي المتوقع» مش صفر
        const rawAct = it.actual;
        const blank = rawAct === null || rawAct === undefined || String(rawAct).trim() === '';
        if (!blank && isFinite(numAr(rawAct)) && numAr(rawAct) !== Math.round(numAr(rawAct))) throw new Error('كمية الجرد لازم تكون رقم صحيح — من غير كسور');
        const actual = blank ? expected : Math.max(0, Math.round(numAr(rawAct) || 0));
        pieces += actual;                                // إجمالي اللي اتعدّ
        if (actual === expected) continue;               // مفيش فرق — مش بنسجله
        const d = actual - expected;
        const cost = d < 0 ? Math.abs(d) * v.cost : 0;
        q.run('INSERT INTO count_items(count_id,variant_id,name,size,color,expected,actual,cost) VALUES(?,?,?,?,?,?,?,?)',
          countId, v.id, v.name, v.size, v.color, expected, actual, v.cost);
        q.run('UPDATE variants SET qty = ? WHERE id = ?', actual, v.id);
        diff += d;
        loss += cost;
        if (d > 0) overQty += d; else shortQty += Math.abs(d);
      }
      q.run('UPDATE counts SET pieces=?, diff=?, loss=?, over_qty=?, short_qty=? WHERE id=?',
        pieces, diff, loss, overQty, shortQty, countId);
      markKey(data.client_id, 'count', countId);
      return countGet(countId);
    });
  }
  function countGet(id) {
    const c = q.get('SELECT * FROM counts WHERE id = ?', id);
    if (!c) return null;
    c.items = q.all('SELECT * FROM count_items WHERE count_id = ? ORDER BY id', id);
    return c;
  }
  function countsList(from, to, term) {
    const a = from || todayStr();
    const b = to || a;
    const t = normDigits(String(term || '').trim());
    const extra = t ? ' AND (note LIKE ? OR ts LIKE ?)' : '';
    const args = [a + ' 00:00:00', addDays(b, 1) + ' 00:00:00'];
    if (t) args.push('%' + t + '%', '%' + t + '%');
    return q.all('SELECT * FROM counts WHERE ts >= ? AND ts < ?' + extra + ' ORDER BY id DESC', ...args);
  }

  // ---------- التقارير ----------
  function rentShare(dateStr) {
    const rent = Number(setting('rent')) || 0;
    if (!rent) return 0;
    return Math.round(rent / daysInMonth(ymOf(dateStr)));
  }

  // ---------- إقفال اليوم ----------
  // كل الأرقام من السجلات نفسها — مفيش إدخال يدوي غير النقدي اللي عدّه المدير
  function dayClosePreview(day) {
    const d = day || todayStr();
    const a = d + ' 00:00:00', b = addDays(d, 1) + ' 00:00:00';
    // 1.5.29: النقدي اللي دخل الدرج = المدفوع ناقص الفكة اللي رجعت للعميل.
    // قبل كده الفكة كانت بتتحسب دخل، فالمتوقع في الدرج كان بيطلع أكبر من الحقيقة.
    // 1.5.35: النقدي اللي دخل الدرج = المدفوع وقت الفاتورة بس (paid_cash − paid_later).
    // تحصيلات العملاء بتتضاف في يوم التحصيل من customer_payments — مش بأثر رجعي على يوم الفاتورة.
    const cashTendered = Number(q.get('SELECT COALESCE(SUM(paid_cash - paid_later),0) AS v FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    const changeOut = Number(q.get('SELECT COALESCE(SUM(change),0) AS v FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    const cashIn = cashTendered - changeOut;
    const cardIn = Number(q.get('SELECT COALESCE(SUM(paid_card),0) AS v FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    // 1.5.29: الرد بالكاش بس اللي بينقص من الدرج، والفيزا بتنقص من الفيزا
    // 1.5.35: المرتجع بتاع فاتورة محذوفة مبيتحسبش في الدرج (كان بيسيب خصم وهمي)
    const retAll = q.get('SELECT COALESCE(SUM(r.refund),0) AS total, COALESCE(SUM(r.refund_cash),0) AS cash, ' +
      'COALESCE(SUM(r.refund_card),0) AS card FROM returns r LEFT JOIN sales s ON s.id = r.sale_id ' +
      'WHERE r.ts >= ? AND r.ts < ? AND (s.id IS NULL OR s.deleted = 0)', a, b);
    const legacyCash = Math.max(0, (Number(retAll.total) || 0) - (Number(retAll.cash) || 0) - (Number(retAll.card) || 0));
    const cashRefund = (Number(retAll.cash) || 0) + legacyCash;
    const cardRefund = Number(retAll.card) || 0;
    const exchRefund = Number(q.get('SELECT COALESCE(SUM(refund),0) AS v FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    const expCash = Number(q.get('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE ts >= ? AND ts < ?', a, b).v) || 0;
    const custPaid = Number(q.get('SELECT COALESCE(SUM(amount),0) AS v FROM customer_payments WHERE ts >= ? AND ts < ?', a, b).v) || 0;
    // 1.5.29: مشتريات مدفوعة وقت الشراء لازم تنقص من الدرج كمان
    const supPayments = Number(q.get('SELECT COALESCE(SUM(amount),0) AS v FROM supplier_payments WHERE ts >= ? AND ts < ?', a, b).v) || 0;
    const purchasePaid = Number(q.get('SELECT COALESCE(SUM(paid),0) AS v FROM purchases WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    const supPaid = supPayments + purchasePaid;
    const invoices = Number(q.get('SELECT COUNT(*) AS n FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).n) || 0;
    const creditToday = Number(q.get('SELECT COALESCE(SUM(due),0) AS v FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b).v) || 0;
    const creditAll = Number(q.get('SELECT COALESCE(SUM(due),0) AS v FROM sales WHERE deleted = 0 AND due > 0').v) || 0;
    const opening = Number(setting('dayOpening_' + d)) || 0;
    // 1.5.35: التحصيلات بتتضاف هنا (يوم التحصيل) — والجزء اللي اتحصل بعد يوم الفاتورة اتشال فوق
    const expectedCash = opening + cashIn + custPaid - cashRefund - exchRefund - expCash - supPaid;
    const expectedCard = cardIn - cardRefund;
    const closed = q.get('SELECT * FROM day_closes WHERE day = ? ORDER BY id DESC LIMIT 1', d);
    return {
      day: d, opening,
      cashIn, cardIn, cashTendered, change: changeOut, cardRefund,
      cashRefund: cashRefund + exchRefund, expenses: expCash,
      customerPaid: custPaid, supplierPaid: supPaid,
      expectedCash, expectedCard, invoices, creditToday, creditAll,
      closed: closed || null,
      closeCount: Number(q.get('SELECT COUNT(*) AS n FROM day_closes WHERE day = ?', d).n) || 0
    };
  }

  function dayCloseSave(data) {
    const day = String(data.day || todayStr()).slice(0, 10);
    const prev = dayClosePreview(day);
    // 1.5.36: النقدي اللي عدّه المدير مينفعش يبقى بالسالب. قبل كده كان بيتحوّل صفر في صمت،
    // فالفرق اللي بيتحفظ يختلف عن الفرق اللي الشاشة عرضته قبل الحفظ
    const actualRaw = Math.round(numAr(data.actualCash) || 0);
    const cardRaw = Math.round(numAr(data.actualCard) || 0);
    if (actualRaw < 0 || cardRaw < 0) {
      throw new Error('النقدي والفيزا اللي عدّيتهم مينفعش يكونوا بالسالب — اكتب صفر أو المبلغ الفعلي');
    }
    const actual = actualRaw;
    const actualCard = cardRaw;
    if (!data.reopen && prev.closed) throw new Error('اليوم ده اتقفل قبل كده — مينفعش يتعدل');
    const diff = actual - prev.expectedCash;
    const r = q.run('INSERT INTO day_closes(day,ts,expected_cash,actual_cash,diff,expected_card,actual_card,invoices,opening,cashier,note,reopen_of) ' +
      'VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      day, nowTs(), prev.expectedCash, actual, diff, prev.expectedCard, actualCard, prev.invoices,
      prev.opening, String(data.cashier || ''), String(data.note || ''),
      data.reopen && prev.closed ? prev.closed.id : null);
    log('إقفال يوم ' + day, 'فرق ' + (diff / 100).toFixed(2), 'نقدي متوقع ' + (prev.expectedCash / 100).toFixed(2) + ' — فعلي ' + (actual / 100).toFixed(2));
    return q.get('SELECT * FROM day_closes WHERE id = ?', Number(r.lastInsertRowid));
  }

  function dayCloseGet(id) { return q.get('SELECT * FROM day_closes WHERE id = ?', Number(id)); }

  function dayClosesList(ym) {
    const m = ym || ymOf(todayStr());
    const rows = q.all('SELECT * FROM day_closes WHERE day LIKE ? ORDER BY day DESC, id DESC', m + '-%');
    const sum = rows.reduce((acc, x) => {
      acc.days++; acc.diff += x.diff || 0; acc.actual += x.actual_cash || 0; acc.expected += x.expected_cash || 0;
      acc.card += x.actual_card || 0; acc.invoices += x.invoices || 0;
      return acc;
    }, { days: 0, diff: 0, actual: 0, expected: 0, card: 0, invoices: 0 });
    return { month: m, rows, sum };
  }

  function dayReport(dateStr) {
    const d = dateStr || todayStr();
    const s = q.get('SELECT COUNT(*) AS invoices, COALESCE(SUM(total - tax),0) AS revenue, ' +
      'COALESCE(SUM(cogs),0) AS cogs, COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(tax),0) AS tax ' +
      'FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', d + ' 00:00:00', addDays(d, 1) + ' 00:00:00');
    const pieces = q.get("SELECT COALESCE(SUM(i.qty),0) AS p FROM sale_items i JOIN sales s ON s.id = i.sale_id " +
      "WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0", d + ' 00:00:00', addDays(d, 1) + ' 00:00:00').p;
    // «بضاعة» مش مصروف تشغيلي — دي فلوس بضاعة بتتخصم أصلاً في تكلفة البيع، فمبتتخصمش مرتين
    const exp = q.get("SELECT COALESCE(SUM(CASE WHEN cat <> 'بضاعة' THEN amount ELSE 0 END),0) AS e, " +
      "COALESCE(SUM(CASE WHEN cat = 'بضاعة' THEN amount ELSE 0 END),0) AS stock, COUNT(*) AS n " +
      'FROM expenses WHERE ts >= ? AND ts < ?', d + ' 00:00:00', addDays(d, 1) + ' 00:00:00');
    // ضريبة المرتجع بتتحسب بنسبة ضريبة الفاتورة الأصلية، عشان نطرح الصافي من غير ضريبة
    const ret = q.get('SELECT COUNT(*) AS n, COALESCE(SUM(r.total),0) AS total, COALESCE(SUM(r.cogs),0) AS cogs, ' +
      'COALESCE(SUM(CASE WHEN s.total > 0 THEN ROUND(r.total * 1.0 * s.tax / s.total) ELSE 0 END),0) AS tax ' +
      'FROM returns r JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0',
      d + ' 00:00:00', addDays(d, 1) + ' 00:00:00');
    const retPieces = q.get('SELECT COALESCE(SUM(ri.qty),0) AS p FROM return_items ri JOIN returns r ON r.id = ri.return_id ' +
      'JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0',
      d + ' 00:00:00', addDays(d, 1) + ' 00:00:00').p;
    const rent = rentShare(d);
    const pur = q.get('SELECT COALESCE(SUM(total),0) AS t FROM purchases WHERE ts >= ? AND ts < ? AND deleted = 0',
      d + ' 00:00:00', addDays(d, 1) + ' 00:00:00');
    // آجل العملاء: إجمالي الباقي على العملاء من فواتير اليوم + تحصيلات اتعملت النهاردة
    const credit = q.get('SELECT COALESCE(SUM(due),0) AS d FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0',
      d + ' 00:00:00', addDays(d, 1) + ' 00:00:00').d;
    const collected = q.get("SELECT COALESCE(SUM(amount),0) AS a FROM customer_payments WHERE ts >= ? AND ts < ?",
      d + ' 00:00:00', addDays(d, 1) + ' 00:00:00').a;
    const revenue = s.revenue - (ret.total - ret.tax);   // من غير ضريبة زي المبيعات
    const cogs = s.cogs - ret.cogs;
    const gross = revenue - cogs;
    return {
      date: d,
      invoices: s.invoices, pieces: pieces - retPieces, revenue, cogs, discount: s.discount, tax: s.tax - ret.tax,
      returns: ret.n, returned: ret.total - ret.tax, returnedTotal: ret.total, returnedTax: ret.tax, returnedPieces: retPieces,
      gross, expenses: exp.e, stockPurchases: (exp.stock || 0) + Number(pur.t || 0), expenseCount: exp.n,
      purchases: Number(pur.t || 0),
      credit: Number(credit) || 0, collected: Number(collected) || 0,
      // فواتير بتاريخ بعد وقت البرنامج دلوقتي (ساعة اتقدمت أو تاريخ مستقبلي) — للتحذير في التقارير
      futureInvoices: Number(q.get('SELECT COUNT(*) AS n FROM sales WHERE ts > ? AND deleted = 0', nowTs()).n) || 0,
      clockSkew: clockState().skew, clockFloor: clockState().floor,
      rent, rentFull: Number(setting('rent')) || 0,
      profit: gross - exp.e - rent,
      // نفس حساب شاشة الإقفال بالظبط — عشان المطابقة في تقرير اليوم متختلفش عن الإقفال
      ...(() => { const dc = dayClosePreview(d); return {
        expectedCash: dc.expectedCash, expectedCard: dc.expectedCard,
        expectedTotal: dc.expectedCash + dc.expectedCard, opening: dc.opening, closed: dc.closed }; })()
    };
  }

  // 1.5.23: تقرير فترة (من تاريخ لتاريخ) — نفس حساب اليوم بس على مدى أطول + تفصيل يوم بيوم
  function rangeReport(fromStr, toStr) {
    const from = String(fromStr || todayStr()).slice(0, 10);
    let to = String(toStr || from).slice(0, 10);
    if (to < from) to = from;
    const a = from + ' 00:00:00', b = addDays(to, 1) + ' 00:00:00';
    const s = q.get('SELECT COUNT(*) AS invoices, COALESCE(SUM(total - tax),0) AS revenue, ' +
      'COALESCE(SUM(cogs),0) AS cogs, COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(tax),0) AS tax ' +
      'FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b);
    const pieces = q.get("SELECT COALESCE(SUM(i.qty),0) AS p FROM sale_items i JOIN sales s ON s.id = i.sale_id " +
      "WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0", a, b).p;
    const exp = q.get("SELECT COALESCE(SUM(CASE WHEN cat <> 'بضاعة' THEN amount ELSE 0 END),0) AS e, " +
      "COALESCE(SUM(CASE WHEN cat = 'بضاعة' THEN amount ELSE 0 END),0) AS stock, COUNT(*) AS n " +
      'FROM expenses WHERE ts >= ? AND ts < ?', a, b);
    const ret = q.get('SELECT COUNT(*) AS n, COALESCE(SUM(r.total),0) AS total, COALESCE(SUM(r.cogs),0) AS cogs, ' +
      'COALESCE(SUM(CASE WHEN s.total > 0 THEN ROUND(r.total * 1.0 * s.tax / s.total) ELSE 0 END),0) AS tax ' +
      'FROM returns r JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0', a, b);
    const retPieces = q.get('SELECT COALESCE(SUM(ri.qty),0) AS p FROM return_items ri JOIN returns r ON r.id = ri.return_id ' +
      'JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0', a, b).p;
    const pur = q.get('SELECT COALESCE(SUM(total),0) AS t FROM purchases WHERE ts >= ? AND ts < ? AND deleted = 0', a, b);
    // 1.5.23: الآجل والتحصيلات — عشان تقفيل الفترة يبقى بنفس شكل تقفيل اليوم
    const credit = q.get('SELECT COALESCE(SUM(due),0) AS d FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', a, b);
    const collected = q.get("SELECT COALESCE(SUM(amount),0) AS a FROM customer_payments WHERE ts >= ? AND ts < ?", a, b);
    // الإيجار: بنجمع نصيب كل يوم في الفترة (نفس حساب تقرير اليوم)
    let rent = 0;
    let dcur = from;
    let guard = 0;
    while (dcur <= to && guard < 400) { rent += rentShare(dcur); dcur = addDays(dcur, 1); guard++; }
    const revenue = s.revenue - (ret.total - ret.tax);
    const cogs = s.cogs - ret.cogs;
    const gross = revenue - cogs;
    // تفصيل يوم بيوم (المبيعات والربح والمصاريف)
    // 1.5.35: المرتجعات بتتنقص من يومها هي (مش من يوم الفاتورة) — وكانت مش بتنقص خالص،
    // فمجموع «يوم بيوم» كان بيطلع أكبر من صافي الفترة، والأيام اللي فيها مصاريف بس مكانت بتظهر
    const perDayMap = new Map();
    const dayRow = (d) => {
      if (!perDayMap.has(d)) perDayMap.set(d, { date: d, invoices: 0, revenue: 0, cogs: 0, expenses: 0, returns: 0 });
      return perDayMap.get(d);
    };
    for (const r of q.all('SELECT substr(ts,1,10) AS d, COUNT(*) AS n, COALESCE(SUM(total - tax),0) AS revenue, ' +
      'COALESCE(SUM(cogs),0) AS cogs FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0 GROUP BY d', a, b)) {
      const x = dayRow(r.d);
      x.invoices = Number(r.n) || 0; x.revenue = Number(r.revenue) || 0; x.cogs = Number(r.cogs) || 0;
    }
    for (const r of q.all('SELECT substr(r.ts,1,10) AS d, COALESCE(SUM(r.total - ' +
      'CASE WHEN s.total > 0 THEN ROUND(r.total * 1.0 * s.tax / s.total) ELSE 0 END),0) AS revenue, ' +
      'COALESCE(SUM(r.cogs),0) AS cogs, COUNT(*) AS n FROM returns r JOIN sales s ON s.id = r.sale_id ' +
      'WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0 GROUP BY d', a, b)) {
      const x = dayRow(r.d);
      x.revenue -= Number(r.revenue) || 0; x.cogs -= Number(r.cogs) || 0; x.returns = Number(r.n) || 0;
    }
    for (const r of q.all("SELECT substr(ts,1,10) AS d, COALESCE(SUM(CASE WHEN cat <> 'بضاعة' THEN amount ELSE 0 END),0) AS e " +
      'FROM expenses WHERE ts >= ? AND ts < ? GROUP BY d', a, b)) {
      dayRow(r.d).expenses = Number(r.e) || 0;
    }
    const perDay = Array.from(perDayMap.values()).sort((x, y) => (x.date < y.date ? 1 : -1));
    return {
      from, to,
      days: Math.max(1, Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000) + 1),
      invoices: s.invoices, pieces: pieces - retPieces, revenue, cogs, gross,
      discount: s.discount, tax: s.tax - ret.tax,
      returns: ret.n, returned: ret.total - ret.tax, returnedPieces: retPieces,
      expenses: exp.e, expenseCount: exp.n, stockPurchases: (exp.stock || 0) + Number(pur.t || 0),
      purchases: Number(pur.t || 0), credit: Number(credit.d || 0), collected: Number(collected.a || 0),
      rent, profit: gross - exp.e - rent,
      perDay
    };
  }

  // نصيب الشهر من الإيجار: الشهر اللي فات بيتخصم كامل، والشهر الحالي بيتخصم
  // بنسبة الأيام اللي عدّت بس، والشهر اللي جاي صفر.
  function rentForMonth(ym) {
    const rentFull = Number(setting('rent')) || 0;
    if (!rentFull) return { rent: 0, rentFull: 0, days: 0, daysTotal: daysInMonth(ym) };
    const today = todayStr();
    const cur = ymOf(today);
    const daysTotal = daysInMonth(ym);
    if (ym > cur) return { rent: 0, rentFull, days: 0, daysTotal };
    if (ym < cur) return { rent: rentFull, rentFull, days: daysTotal, daysTotal };
    const day = Number(today.slice(8, 10)) || 1;
    return { rent: Math.round(rentFull * day / daysTotal), rentFull, days: day, daysTotal };
  }

  function monthReport(ym) {
    const m = ym || ymOf(todayStr());
    const start = m + '-01 00:00:00';
    const end = addMonths(m, 1) + '-01 00:00:00';
    const s = q.get('SELECT COUNT(*) AS invoices, COALESCE(SUM(total - tax),0) AS revenue, ' +
      'COALESCE(SUM(cogs),0) AS cogs, COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(tax),0) AS tax ' +
      'FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0', start, end);
    const pieces = q.get("SELECT COALESCE(SUM(i.qty),0) AS p FROM sale_items i JOIN sales s ON s.id = i.sale_id " +
      "WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0", start, end).p;
    const exp = q.get("SELECT COALESCE(SUM(CASE WHEN cat <> 'بضاعة' THEN amount ELSE 0 END),0) AS e, " +
      "COALESCE(SUM(CASE WHEN cat = 'بضاعة' THEN amount ELSE 0 END),0) AS stock, COUNT(*) AS n " +
      'FROM expenses WHERE ts >= ? AND ts < ?', start, end);
    const ret = q.get('SELECT COUNT(*) AS n, COALESCE(SUM(r.total),0) AS total, COALESCE(SUM(r.cogs),0) AS cogs, ' +
      'COALESCE(SUM(CASE WHEN s.total > 0 THEN ROUND(r.total * 1.0 * s.tax / s.total) ELSE 0 END),0) AS tax ' +
      'FROM returns r JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0', start, end);
    const retPieces = q.get('SELECT COALESCE(SUM(ri.qty),0) AS p FROM return_items ri JOIN returns r ON r.id = ri.return_id ' +
      'JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0', start, end).p;
    const rr = rentForMonth(m);
    const pur = q.get('SELECT COALESCE(SUM(total),0) AS t FROM purchases WHERE ts >= ? AND ts < ? AND deleted = 0', start, end);
    const revenue = s.revenue - (ret.total - ret.tax);
    const cogs = s.cogs - ret.cogs;
    const gross = revenue - cogs;
    const byDayRaw = q.all('SELECT substr(ts,1,10) AS d, COUNT(*) AS n, COALESCE(SUM(total - tax),0) AS rev, ' +
      'COALESCE(SUM(cogs),0) AS cogs FROM sales WHERE ts >= ? AND ts < ? AND deleted = 0 GROUP BY d ORDER BY d', start, end);
    // المرتجعات بتنقص من يومها هي كمان، عشان مجموع «يوم بيوم» يطابق صافي الشهر
    const retByDay = q.all('SELECT substr(r.ts,1,10) AS d, COALESCE(SUM(r.total - ' +
      'CASE WHEN s.total > 0 THEN ROUND(r.total * 1.0 * s.tax / s.total) ELSE 0 END),0) AS rev, ' +
      'COALESCE(SUM(r.cogs),0) AS cogs FROM returns r JOIN sales s ON s.id = r.sale_id ' +
      'WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0 GROUP BY d', start, end);
    const retDayMap = new Map(retByDay.map(x => [x.d, x]));
    const dayMap = new Map(byDayRaw.map(x => [x.d, { d: x.d, n: x.n, rev: x.rev, cogs: x.cogs }]));
    for (const r2 of retByDay) {
      const cur2 = dayMap.get(r2.d) || { d: r2.d, n: 0, rev: 0, cogs: 0 };
      cur2.rev -= r2.rev; cur2.cogs -= r2.cogs;
      dayMap.set(r2.d, cur2);
    }
    const byDay = Array.from(dayMap.values()).sort((a, b) => (a.d < b.d ? -1 : 1));
    const byCat = q.all('SELECT p.cat AS cat, COALESCE(SUM(i.qty),0) AS pieces, ' +
      'COALESCE(SUM(i.qty*i.price),0) AS rev FROM sale_items i JOIN sales s ON s.id = i.sale_id ' +
      'LEFT JOIN products p ON p.id = (SELECT product_id FROM variants WHERE id = i.variant_id) ' +
      'WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0 GROUP BY p.cat ORDER BY rev DESC', start, end);
    // «الأكثر مبيعًا» بالصافي بعد نصيبه من الخصم، عشان مجموعها يطابق مبيعات الشهر
    // 1.5.35: مفيش LIMIT قبل خصم المرتجعات — كان بيقصّ القايمة قبل الحساب،
    // فصنف مرتجع بالكامل كان يفضل في القايمة وصنف سليم يطلع براها
    const rawTop = q.all('SELECT i.name AS name, COALESCE(SUM(i.qty),0) AS pieces, COALESCE(SUM(i.qty*i.price),0) AS rev ' +
      'FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0 ' +
      'GROUP BY i.name', start, end);
    // المرتجعات بتنقص من الأصناف كمان
    const retItems = q.all('SELECT ri.name AS name, COALESCE(SUM(ri.qty),0) AS pieces, COALESCE(SUM(ri.qty*ri.price),0) AS rev ' +
      'FROM return_items ri JOIN returns r ON r.id = ri.return_id JOIN sales s ON s.id = r.sale_id ' +
      'WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0 GROUP BY ri.name', start, end);
    const retRawSum = retItems.reduce((a, x) => a + x.rev, 0) || 1;
    // نسبة المرتجع من غير ضريبة، لأن سعر الصنف في السطر من غير ضريبة
    const retFactor = (ret.total - ret.tax) / retRawSum;
    const retMap = new Map(retItems.map(x => [x.name, { pieces: x.pieces, rev: Math.round(x.rev * retFactor) }]));
    const topBase = rawTop.map(x => {
      const r2 = retMap.get(x.name) || { pieces: 0, rev: 0 };
      return { name: x.name, pieces: x.pieces - r2.pieces, rev: x.rev - r2.rev };
    });
    const revAll = topBase.reduce((a, x) => a + x.rev, 0) || 1;
    const topAll = topBase.map(x => ({
      name: x.name, pieces: x.pieces, rev: x.rev,
      net: x.rev - Math.round(s.discount * x.rev / revAll)
    })).filter(x => x.pieces > 0);
    // فرق تقريب الخصم/المرتجع بيتحط على أكبر صنف عشان مجموع القايمة يطابق صافي الشهر بالقرش
    const topDiff = revenue - topAll.reduce((a, x) => a + x.net, 0);
    if (topDiff && topAll.length) {
      const bigTop = topAll.slice().sort((a, b) => b.rev - a.rev)[0];
      if (bigTop) bigTop.net += topDiff;
    }
    const top = topAll
      .sort((x, y) => (y.pieces - x.pieces) || (y.rev - x.rev))
      .slice(0, 10);
    // التصنيفات كمان بتتخصم منها المرتجعات، عشان الجدول يطابق صافي الشهر
    const retCats = q.all('SELECT p.cat AS cat, COALESCE(SUM(ri.qty),0) AS pieces, COALESCE(SUM(ri.qty*ri.price),0) AS rev ' +
      'FROM return_items ri JOIN returns r ON r.id = ri.return_id ' +
      'LEFT JOIN products p ON p.id = (SELECT product_id FROM variants WHERE id = ri.variant_id) ' +
      'JOIN sales s ON s.id = r.sale_id WHERE r.ts >= ? AND r.ts < ? AND s.deleted = 0 GROUP BY p.cat', start, end);
    const retCatMap = new Map(retCats.map(x => [x.cat || '', { pieces: x.pieces, rev: Math.round(x.rev * retFactor) }]));
    const byCatNet = byCat.map(x => {
      const r2 = retCatMap.get(x.cat || '') || { pieces: 0, rev: 0 };
      return { cat: x.cat, pieces: x.pieces - r2.pieces, rev: x.rev - r2.rev, net: 0 };
    });
    // نصيب كل تصنيف من الخصم، عشان مجموع «صافي» التصنيفات يطابق مبيعات الشهر
    const catRevAll = byCatNet.reduce((a, x) => a + x.rev, 0) || 1;
    for (const x of byCatNet) x.net = x.rev - Math.round(s.discount * x.rev / catRevAll);
    // فرق التقريب بيتحط على أكبر تصنيف، عشان مجموع التصنيفات يساوي صافي المبيعات بالقرش
    const catDiff = (s.revenue - (ret.total - ret.tax)) - byCatNet.reduce((a, x) => a + x.net, 0);
    if (catDiff) {
      const big = byCatNet.slice().sort((a, b) => b.rev - a.rev)[0];
      if (big) big.net += catDiff;
    }
    const expByCat = q.all('SELECT cat, COALESCE(SUM(amount),0) AS amount FROM expenses WHERE ts >= ? AND ts < ? ' +
      'GROUP BY cat ORDER BY amount DESC', start, end);
    return {
      month: m, invoices: s.invoices, pieces: pieces - retPieces, revenue, cogs,
      returns: ret.n, returned: ret.total - ret.tax, returnedTotal: ret.total, returnedTax: ret.tax, returnedPieces: retPieces,
      discount: s.discount, tax: s.tax - ret.tax,
      gross, expenses: exp.e, stockPurchases: (exp.stock || 0) + Number(pur.t || 0), expenseCount: exp.n,
      purchases: Number(pur.t || 0),
      rent: rr.rent, rentFull: rr.rentFull, rentDays: rr.days, rentDaysTotal: rr.daysTotal,
      profit: gross - exp.e - rr.rent,
      byDay, byCat: byCatNet, top, expByCat
    };
  }

  function stockValue() {
    const r = q.get('SELECT COALESCE(SUM(v.qty * p.cost),0) AS cost, COALESCE(SUM(v.qty * p.price),0) AS retail, ' +
      'COALESCE(SUM(v.qty),0) AS pieces FROM variants v JOIN products p ON p.id = v.product_id WHERE p.active = 1');
    return r;
  }

  // 1.5.29: استخراج وقت النسخة من اسم الملف (store-YYYY-MM-DD-HH-MM-SS-tag.db[.gz])
  function bkTimeFromName(f) {
    const m = /^store-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/.exec(String(f || ''));
    if (!m) return '';
    return m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] + ':' + m[6];
  }
  // 1.5.29: فحص سلامة النسخة — أي ملف فاضي/صغير/مش قاعدة بيانات بيتعلّم «تالفة»
  const BK_MIN_BYTES = 4096;
  function bkCheck(full) {
    try {
      const st = fs.statSync(full);
      if (!st.size) return { ok: false, why: 'حجمها صفر' };
      if (st.size < BK_MIN_BYTES) return { ok: false, why: 'حجمها أصغر من اللازم' };
      let buf;
      if (/\.gz$/.test(full)) {
        buf = require('zlib').gunzipSync(fs.readFileSync(full));
        if (!buf || buf.length < BK_MIN_BYTES) return { ok: false, why: 'المضغوط فاضي' };
      } else {
        buf = fs.readFileSync(full);
      }
      const head = Buffer.from(buf.slice(0, 16)).toString('latin1');
      if (head !== 'SQLite format 3\u0000') return { ok: false, why: 'الملف مش قاعدة بيانات' };
      return { ok: true };
    } catch (e) {
      return { ok: false, why: 'الملف تالف — مش مقروء' };
    }
  }

  // ---------- النسخ الاحتياطي ----------
  // عدد الفواتير دلوقتي — بيتسجل مع كل نسخة عشان نعرف بعدين لو البيانات «نزلت لفاضية»
  function invoiceCount() {
    try { return Number(q.get('SELECT COUNT(*) AS n FROM sales WHERE deleted = 0').n) || 0; } catch (e) { return 0; }
  }
  function backup(tag, opts) {
    const o = opts || {};
    const stamp = nowTs().replace(/[: ]/g, '-');
    // 1.5.22: مفيش نسختين في نفس الدقيقة (يدوي + قبل التحديث = نسخة واحدة)
    // 1.5.29: إلا لو مطلوب اسم فريد (نسخة الأمان قبل الاسترجاع) — وإلا كانت بتمسح
    // النسخة اللي المستخدم عايز يرجع لها لو اتعملت في نفس الدقيقة
    const minute = stamp.slice(0, 16);
    try {
      const same = o.unique ? [] : fs.readdirSync(backupsDir)
        // 1.5.29: نسخة اليوم نفسه بنعيد كتابتها كـ.db — لازم نتجاهل المضغوطة (.gz)
        // وإلا كنا بنكتب قاعدة بيانات خام فوق ملف مضغوط وبيبقى تالف
        .filter(f => /\.db$/.test(f) && f.indexOf('store-' + minute) === 0 && bkTag(f) === (tag || 'other'));
      if (same.length) {
        // نسخة واحدة في الدقيقة — بس بنعملها من جديد عشان تبقى أحدث نسخة مش نسخة قديمة
        const f0 = same[0];
        const full0 = path.join(backupsDir, f0);
        try {
          db.exec("VACUUM INTO '" + full0.replace(/'/g, "''") + ".tmp'");
          try { fs.rmSync(full0, { force: true }); } catch (e) {}
          try { fs.rmSync(full0 + '.gz', { force: true }); } catch (e) {}
          fs.renameSync(full0 + '.tmp', full0);
          // 1.5.33: النسخة مبتتحسب ناجحة إلا لو اتأكدنا إنها ملف سليم فعلًا
          const chk0 = bkCheck(full0);
          if (!chk0.ok) { try { fs.rmSync(full0, { force: true }); } catch (e) {} return { ok: false, error: 'النسخة طلعت تالفة (' + chk0.why + ')' }; }
          setSetting('lastBackup', nowTs());
          setSetting('lastBackupInvoices', String(invoiceCount()));
          pruneBackups(o.protect); compressOldBackups(o.protect);
          return { ok: true, file: full0, name: f0, refreshed: true };
        } catch (e) {
          pruneBackups(o.protect); compressOldBackups(o.protect);
          return { ok: false, error: String(e.message || e) };
        }
      }
    } catch (e) {}
    let name = 'store-' + stamp + (tag ? '-' + tag : '') + '.db';
    let n = 1;
    while (fs.existsSync(path.join(backupsDir, name))) {           // نسختين في نفس الثانية
      name = 'store-' + stamp + (tag ? '-' + tag : '') + '-' + (++n) + '.db';
    }
    const target = path.join(backupsDir, name);
    try {
      db.exec("VACUUM INTO '" + target.replace(/'/g, "''") + "'");
      // 1.5.33: «تم» بعد التأكد — النسخة اللي مش قاعدة بيانات سليمة مبتتحسبش نسخة
      const chk = bkCheck(target);
      if (!chk.ok) {
        try { fs.rmSync(target, { force: true }); } catch (e) {}
        return { ok: false, error: 'النسخة طلعت تالفة (' + chk.why + ') — البيانات زي ما هي' };
      }
      setSetting('lastBackup', nowTs());
      setSetting('lastBackupInvoices', String(invoiceCount()));
      pruneBackups(o.protect);
      compressOldBackups(o.protect);
      // 1.5.29: لو النسخة اتضغطت على طول، الاسم اللي بنرجعه لازم يكون الاسم الموجود فعلًا
      const finalName = fs.existsSync(target) ? name : (fs.existsSync(target + '.gz') ? name + '.gz' : name);
      return { ok: true, file: path.join(backupsDir, finalName), name: finalName };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  }
  // 1.5.22: تقليم — آخر ٧ يدوية + آخر ٢ قبل التحديث + آخر ٣٠ يومية + آخر ٢ قبل الاسترجاع
  // 1.5.35: اليومية بقت ٣٠ زي ما الـREADME بيقول (كانت ٢، فالبرنامج كان بيمسح نسخ اليوم اللي فات)
  function bkTag(f) {
    if (/-pre-update/.test(f)) return 'pre-update';
    if (/-pre-restore/.test(f)) return 'pre-restore';
    if (/-manual/.test(f)) return 'manual';
    if (/-daily/.test(f)) return 'daily';
    return 'other';
  }
  function pruneBackups(protect) {
    const KEEP = { manual: 7, 'pre-update': 2, 'pre-restore': 2, daily: 30, other: 2 };
    let files = [];
    try { files = fs.readdirSync(backupsDir).filter(f => /^store-.*\.db(\.gz)?$/.test(f)).sort(); } catch (e) { return; }
    if (protect) files = files.filter(f => f !== String(protect));   // 1.5.29: مبنمسحش النسخة اللي بنسترجع منها
    const groups = {};
    for (const f of files) { const t = bkTag(f); (groups[t] = groups[t] || []).push(f); }
    for (const t of Object.keys(groups)) {
      const list = groups[t];                       // مرتب من الأقدم للأحدث
      const keep = KEEP[t] === undefined ? 2 : KEEP[t];
      while (list.length > keep) {
        const f = list.shift();
        try { fs.unlinkSync(path.join(backupsDir, f)); } catch (e) {}
      }
    }
  }
  // 1.5.22: ضغط النسخ القديمة (gzip) — آخر نسختين بيفضلوا غير مضغوطين للسرعة
  function compressOldBackups(protect) {
    try {
      const zlib = require('zlib');
      // 1.5.29: مبنضغطش النسخة اللي بنسترجع منها دلوقتي
      const files = fs.readdirSync(backupsDir).filter(f => /^store-.*\.db$/.test(f))
        .filter(f => !protect || f !== String(protect)).sort();
      const plain = files.slice(0, Math.max(0, files.length - 2));   // كل حاجة ما عدا آخر ٢
      for (const f of plain) {
        const full = path.join(backupsDir, f);
        try {
          const gz = zlib.gzipSync(fs.readFileSync(full));
          fs.writeFileSync(full + '.gz', gz);
          fs.unlinkSync(full);
        } catch (e) {}
      }
    } catch (e) {}
  }
  // ---------- نسخة احتياطية خارجية (فلاشة / فولدر درايف) ----------
  function sha256File(f) {
    const crypto = require('crypto');
    const h = crypto.createHash('sha256');
    h.update(fs.readFileSync(f));
    return h.digest('hex');
  }
  function extBackup(dir) {
    const target = String(dir || setting('extBackupDir') || '').trim();
    if (!target) throw new Error('اختار فولدر النسخة الخارجية الأول (فلاشة أو فولدر على الجهاز)');
    try { fs.mkdirSync(target, { recursive: true }); } catch (e) {
      throw new Error('مش قادر أكتب في الفولدر ده: ' + target);
    }
    const stamp = nowTs().replace(/[-: ]/g, '').replace(/^/, '').slice(0, 14);
    const name = 'clothing-store-' + stamp.slice(0, 8) + '-' + stamp.slice(8, 14) + '.db';
    const out = path.join(target, name);
    const tmp = path.join(dataDir, 'ext-tmp.db');
    try { fs.unlinkSync(tmp); } catch (e) {}
    db.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
    fs.copyFileSync(tmp, out);
    const a = fs.statSync(tmp).size, b = fs.statSync(out).size;
    const sha = sha256File(out);
    try { fs.unlinkSync(tmp); } catch (e) {}
    if (a !== b) throw new Error('النسخة الخارجية ناقصة (الحجم مش مطابق) — جرّب تاني');
    setSetting('extBackupDir', target);
    setSetting('lastExtBackup', nowTs());
    setSetting('lastExtBackupFile', out);
    setSetting('lastExtBackupSize', String(b));
    setSetting('lastExtBackupSha', sha);
    // نحتفظ بآخر ٣٠ نسخة خارجية بس
    try {
      const list = fs.readdirSync(target).filter(f => /^clothing-store-\d{8}-\d{6}\.db$/.test(f)).sort();
      while (list.length > 30) { try { fs.unlinkSync(path.join(target, list.shift())); } catch (e) {} }
    } catch (e) {}
    log('نسخة خارجية', out, (b / 1024).toFixed(0) + ' KB');
    return { ok: true, file: out, name, size: b, sha256: sha, dir: target };
  }
  function extBackupList(dir) {
    const target = String(dir || setting('extBackupDir') || '').trim();
    if (!target) return { dir: '', files: [] };
    let names = [];
    try { names = fs.readdirSync(target).filter(f => /\.db$/.test(f)); } catch (e) { names = []; }
    const files = names.map(f => {
      let st = { size: 0, mtime: null };
      try { st = fs.statSync(path.join(target, f)); } catch (e) {}
      return { name: f, path: path.join(target, f), size: st.size, mtime: st.mtime };
    }).sort((a, b) => String(b.name).localeCompare(String(a.name)));
    return { dir: target, files };
  }
  function extBackupState() {
    const last = String(setting('lastExtBackup') || '');
    let days = null;
    if (last) {
      const t = new Date(last.replace(' ', 'T')).getTime();
      if (isFinite(t)) days = Math.floor((Date.now() - t) / 86400000);
    }
    return {
      dir: String(setting('extBackupDir') || ''),
      last, file: String(setting('lastExtBackupFile') || ''),
      size: Number(setting('lastExtBackupSize')) || 0,
      daysSince: days,
      stale: last ? (days !== null && days >= 7) : true
    };
  }

  function backupIfNeeded() {
    const last = String(setting('lastBackup') || '').slice(0, 10);
    if (last !== todayStr()) {
      // 1.5.33: لو القاعدة فاضية (ولا فاتورة ولا صنف) وآخر نسخة كان فيها فواتير،
      // معناه إننا فتحنا على بيانات مش بتاعت المحل — منعملش نسخة فاضية تمسح مكان السليمة.
      const live = invoiceCount();
      const prev = lastBackupInvoices();
      const products = Number(q.get('SELECT COUNT(*) AS n FROM products').n) || 0;
      if (live === 0 && products === 0 && prev > 0) {
        log('نسخة يومية اتلغت', 'البيانات فاضية', 'آخر نسخة كان فيها ' + prev + ' فاتورة — محتاج مراجعة');
        return { ok: false, skipped: true, emptyDb: true, why: 'البيانات فاضية وآخر نسخة فيها ' + prev + ' فاتورة — مفيش نسخة فاضية هتتكتب فوقها' };
      }
      const r = backup('daily');
      if (r && r.ok && prev > 0 && live > 0 && live < Math.floor(prev / 2)) {
        log('عدد الفواتير قل', String(live) + ' بدل ' + prev, 'راجع البيانات لو ده مش متوقع');
      }
      // لو المدير ظبّط فولدر خارجي، بنعمل نسخة خارجية مع اليومية
      try {
        const st = extBackupState();
        if (st.dir && (!r || r.ok)) extBackup(st.dir);
      } catch (e) { log('نسخة خارجية فشلت', '', e.message); }
      return r;
    }
    return { ok: true, skipped: true };
  }
  // ---------- 1.5.33: تحذير البيانات ----------
  // بيحكي للمستخدم بصراحة لو: ملف البيانات كان تالف، أو البيانات فاضية وفي نسخ فيها فواتير.
  function recoveryInfo() {
    let rec = null;
    try { rec = JSON.parse(String(setting('dataRecovery') || 'null')); } catch (e) { rec = null; }
    return rec;
  }
  function clearRecovery() {
    setSetting('dataRecovery', '');
    return { ok: true };
  }
  // عدد الفواتير في أحدث نسخة احتياطية فيها فواتير (بيتسجل وقت إنشاء النسخة)
  function lastBackupInvoices() { return Number(setting('lastBackupInvoices')) || 0; }
  function dataWarn() {
    const rec = recoveryInfo();
    const sales = Number(q.get('SELECT COUNT(*) AS n FROM sales WHERE deleted = 0').n) || 0;
    const prods = Number(q.get('SELECT COUNT(*) AS n FROM products WHERE active = 1').n) || 0;
    const warn = { recovery: rec, emptyDb: false, backupInvoices: lastBackupInvoices(), sales, products: prods };
    // البرنامج فاتح على قاعدة فاضية والنسخ فيها فواتير = علامة خطر (الملف اتغيّر أو اتمسح)
    if (!sales && !prods && lastBackupInvoices() > 0) warn.emptyDb = true;
    return warn;
  }

  function backupsList() {
    try {
      // 1.5.28: الترتيب بوقت الإنشاء الحقيقي (mtime) مش باسم الملف
      // 1.5.29: + فحص كل نسخة: التالفة/الفاضية بتتعلّم ومبتتحطش كأحدث ومينفعش تترجع
      const list = fs.readdirSync(backupsDir).filter(f => /^store-.*\.db(\.gz)?$/.test(f))
        .map(f => {
          const full = path.join(backupsDir, f);
          const st = fs.statSync(full);
          const chk = bkCheck(full);
          // 1.5.29: وقت النسخة الحقيقي من اسمها (اسم الملف فيه وقت الإنشاء) —
          // وقت تعديل الملف بيتغيّر لما بنضغط النسخة القديمة فبتطلع «الأحدث» بالغلط
          const named = bkTimeFromName(f);
          const tsStr = named || nowTs(st.mtime);
          return { name: f, size: st.size, mtime: tsStr, ms: named ? Date.parse(named.replace(' ', 'T')) : (st.mtimeMs || st.mtime.getTime()),
            gz: /\.gz$/.test(f), tag: bkTag(f), ok: chk.ok, why: chk.why || '' };
        });
      // السليمة الأول (الأحدث للأقدم)، وبعدها التالفة
      return list.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (b.ms - a.ms) ||
        String(b.name).localeCompare(String(a.name)));
    } catch (e) { return []; }
  }

  // ---------- بيانات تجريبية ----------
  // 1.5.18: كل صنف تجريبي واخد صورة حقيقية من المكتبة بالاسم بتاعه (lib:<نوع>)
  const DEMO_PRODUCTS = [
    ['قميص كلاسيك قطن', 'قمصان', 20000, 45000, [['M', 'أزرق', 6], ['L', 'أزرق', 5], ['XL', 'أزرق', 4]], 'shirt_classic'],
    ['بنطلون جينز سليم', 'بناطيل', 35000, 65000, [['30', 'كحلي', 4], ['32', 'كحلي', 3], ['34', 'كحلي', 2]], 'jeans'],
    ['بليزر بيج', 'جواكت', 90000, 145000, [['M', 'بيج', 2], ['L', 'بيج', 1]], 'blazer_beige'],
    ['فستان سواريه', 'فساتين', 70000, 120000, [['S', 'بيج', 3], ['M', 'بيج', 2]], 'gown'],
    ['بلوزة دانتيل', 'بلوزات', 22000, 38000, [['S', 'أبيض', 5], ['M', 'أبيض', 4], ['L', 'أبيض', 3]], 'blouse_lace'],
    ['كارديجان تريكو', 'جواكت', 30000, 54000, [['M', 'بيج', 2], ['L', 'بيج', 2]], 'knit'],
    ['تيشيرت قطن أبيض', 'تيشيرتات', 18000, 32000, [['M', 'أبيض', 8], ['L', 'أبيض', 6], ['XL', 'أبيض', 5]], 'tshirt'],
    ['تونيك كتان', 'بلوزات', 25000, 42000, [['M', 'كريمي', 4], ['L', 'كريمي', 3]], 'tunic'],
    ['قميص كتان صيفي', 'قمصان', 24000, 49000, [['M', 'أبيض', 5], ['L', 'أبيض', 4]], 'shirt_linen'],
    ['بنطلون قماش كلاسيك', 'بناطيل', 32000, 58000, [['30', 'أسود', 3], ['32', 'أسود', 2]], 'trousers'],
    ['فستان ساتان كريمي', 'فساتين', 40000, 76000, [['S', 'كريمي', 2], ['M', 'كريمي', 1]], 'dress_white'],
    ['طقم أطفال', 'أطفال', 18000, 32000, [['2 سنة', 'مشجر', 5], ['4 سنة', 'مشجر', 4]], 'kids_set'],
    ['كاب', 'إكسسوارات', 6000, 15000, [['مقاس واحد', 'أسود', 4]], 'cap']
  ];

  // 1.5.20: أي صنف ديمو من غير صورة (اتحمّل قبل 1.5.18) بياخد صورته من اسمه — باج لو فضل فاضي
  function repairDemoImages() {
    try {
      const map = new Map(DEMO_PRODUCTS.map(r => [String(r[0]).trim(), String(r[5] || '')]));
      for (const p of q.all("SELECT id,name,image FROM products WHERE is_demo = 1")) {
        const cur = String(p.image || '').trim();
        if (cur) continue;
        let key = map.get(String(p.name || '').trim()) || '';
        if (!key) {
          const a = catIconFromName(p.name);
          if (a && a !== 'other') key = a;
        }
        if (key) q.run('UPDATE products SET image = ? WHERE id = ?', 'lib:' + key, p.id);
      }
    } catch (e) {}
  }

  // أرقام الفواتير التجريبية في سلسلة منفصلة (٩٠٠١+) عشان متلمسش أرقام فواتير المحل
  function demoNo() {
    const maxDemo = q.get('SELECT MAX(no) AS m FROM sales WHERE is_demo = 1').m || 9000;
    const n = Math.max(9000, Number(maxDemo)) + 1;
    return n;
  }

  function demoStatus() {
    return {
      products: q.get('SELECT COUNT(*) AS n FROM products WHERE is_demo = 1').n,
      sales: q.get('SELECT COUNT(*) AS n FROM sales WHERE is_demo = 1').n,
      expenses: q.get('SELECT COUNT(*) AS n FROM expenses WHERE is_demo = 1').n,
      counts: q.get('SELECT COUNT(*) AS n FROM counts WHERE is_demo = 1').n,
      demoTotal: DEMO_PRODUCTS.length,      // 1.5.29: العدد الحقيقي للأصناف التجريبية
      realProducts: q.get('SELECT COUNT(*) AS n FROM products WHERE is_demo = 0 AND active = 1').n,
      realSales: q.get('SELECT COUNT(*) AS n FROM sales WHERE is_demo = 0 AND deleted = 0').n
    };
  }

  function demoLoad() {
    const cur = demoStatus();
    if (cur.products || cur.sales) throw new Error('البيانات التجريبية محمّلة بالفعل');
    return q.tx(() => {
      const ts = nowTs();
      const made = [];
      for (const [name, cat, cost, price, vars, pic] of DEMO_PRODUCTS) {
        const r = q.run('INSERT INTO products(name,cat,cost,price,image,created,is_demo) VALUES(?,?,?,?,?,?,1)',
          name, cat, cost, price, pic ? 'lib:' + pic : '', ts);
        const pid = Number(r.lastInsertRowid);
        const vs = [];
        for (const [size, color, qty] of vars) {
          const vr = q.run('INSERT INTO variants(product_id,size,color,code,qty) VALUES(?,?,?,?,?)',
            pid, size, color, nextCode(), qty);
          vs.push(Number(vr.lastInsertRowid));
        }
        made.push({ pid, vs });
      }
      // ٣ فواتير
      const s1 = createSaleInner({
        want: new Map([[made[0].vs[0], 2], [made[1].vs[1], 1]]),
        clientPrice: new Map(), taxRate: 0, discount: 0, payment: 'نقدي',
        payCash: null, payCard: null, customer: 'محمد سعيد', note: ''
      });
      q.run('UPDATE sales SET is_demo = 1, no = ? WHERE id = ?', demoNo(), s1.id);
      const s2 = createSaleInner({
        want: new Map([[made[4].vs[0], 1]]), clientPrice: new Map(), taxRate: 0,
        discount: 0, payment: 'فيزا', payCash: null, payCard: null, customer: '', note: ''
      });
      q.run('UPDATE sales SET is_demo = 1, no = ? WHERE id = ?', demoNo(), s2.id);
      const s3 = createSaleInner({
        want: new Map([[made[6].vs[0], 3], [made[9].vs[0], 1]]), clientPrice: new Map(), taxRate: 0,
        discount: 2000, payment: 'نقدي', payCash: null, payCard: null, customer: 'هدى', note: ''
      });
      q.run('UPDATE sales SET is_demo = 1, no = ? WHERE id = ?', demoNo(), s3.id);
      // أرقام الفواتير الحقيقية ترجع زي ما كانت — التجريبي مياكلش أرقام
      const maxReal = q.get('SELECT MAX(no) AS m FROM sales WHERE is_demo = 0').m || 0;
      setSetting('lastSaleNo', String(maxReal));
      // مصروفين
      q.run('INSERT INTO expenses(ts,cat,amount,note,is_demo) VALUES(?,?,?,?,1)', ts, 'كهربا', 18500, 'فاتورة ديسمبر');
      q.run('INSERT INTO expenses(ts,cat,amount,note,is_demo) VALUES(?,?,?,?,1)', ts, 'أكياس وتغليف', 6000, 'أكياس وعلاقات');
      // جرد واحد
      const cr = q.run('INSERT INTO counts(ts,note,pieces,diff,loss,over_qty,short_qty,is_demo) VALUES(?,?,?,?,?,?,?,1)',
        ts, 'جرد تجريبي', 0, 0, 0, 0, 0);
      q.run('UPDATE counts SET pieces = (SELECT COALESCE(SUM(qty),0) FROM variants WHERE product_id IN ' +
        '(SELECT id FROM products WHERE is_demo = 1)) WHERE id = ?', Number(cr.lastInsertRowid));
      return demoStatus();
    });
  }

  function demoClear() {
    const st = demoStatus();
    if (!st.products && !st.sales && !st.expenses && !st.counts) throw new Error('مفيش بيانات تجريبية تتحذف');
    return q.tx(() => {
      // بنشيل المعلَّم بس — أي حاجة حقيقية بتفضل
      q.run('DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE is_demo = 1)');
      q.run('DELETE FROM return_items WHERE return_id IN (SELECT id FROM returns WHERE sale_id IN (SELECT id FROM sales WHERE is_demo = 1))');
      q.run('DELETE FROM returns WHERE sale_id IN (SELECT id FROM sales WHERE is_demo = 1)');
      q.run('DELETE FROM sales WHERE is_demo = 1');
      q.run('DELETE FROM count_items WHERE count_id IN (SELECT id FROM counts WHERE is_demo = 1)');
      q.run('DELETE FROM counts WHERE is_demo = 1');
      q.run('DELETE FROM expenses WHERE is_demo = 1');
      q.run('DELETE FROM variants WHERE product_id IN (SELECT id FROM products WHERE is_demo = 1)');
      q.run('DELETE FROM products WHERE is_demo = 1');
      return { removed: st, left: demoStatus() };
    });
  }

  // ---------- استرجاع نسخة + تصدير ----------
  function backupPath(name) {
    const f = path.basename(String(name || ''));
    if (!/^store-.*\.db(\.gz)?$/.test(f)) throw new Error('اسم النسخة مش صحيح');
    const full = path.join(backupsDir, f);
    if (!fs.existsSync(full)) throw new Error('النسخة مش موجودة');
    return full;
  }
  // ملف .gz بيتفك في ملف مؤقت قبل الاسترجاع
  function plainBackupPath(name) {
    const full = backupPath(name);
    if (!/\.gz$/.test(full)) return full;
    const zlib = require('zlib');
    const out = full.replace(/\.gz$/, '');
    const tmpOut = path.join(backupsDir, '.restore-' + path.basename(out));
    fs.writeFileSync(tmpOut, zlib.gunzipSync(fs.readFileSync(full)));
    return tmpOut;
  }
  // بيسترجع النسخة على الملف الشغال. لازم السيرفر يقفل ويعيد التشغيل بعدها.
  function restoreBackup(name) {
    // 1.5.28: لو محدّدش نسخة، نرجّع الأحدث فعلًا (مش أول اسم في الترتيب)
    let nm = String(name || '').trim();
    if (!nm) {
      const l = backupsList();
      if (!l.length) throw new Error('مفيش نسخ احتياطية');
      nm = l[0].name;
    }
    // 1.5.29: مينفعش نسترجع نسخة تالفة أو فاضية
    const rawFull = backupPath(nm);
    const chk = bkCheck(rawFull);
    if (!chk.ok) throw new Error('النسخة دي تالفة (' + chk.why + ') — مش هينفع ترجعها. اختار نسخة سليمة.');
    const src = plainBackupPath(nm);
    const tmp = dbPath + '.restore';
    fs.copyFileSync(src, tmp);
    // نتأكد إنها قاعدة بيانات سليمة قبل ما نلمس الأصل
    const test = new DatabaseSync(tmp);
    const t = test.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get();
    test.close();
    if (!t) { try { fs.unlinkSync(tmp); } catch (e) {} throw new Error('الملف ده مش نسخة صالحة'); }
    db.close();
    // 1.5.29: لازم نشيل ملفات WAL/SHM القديمة — لو فضلت، السيرفر الجديد بيعيد تشغيلها
    // فوق النسخة المرجّعة فبيطلع قاعدة فاضية/تالفة (ده اللي كان بيحصل مع الاسترجاع)
    for (const f of [dbPath + '-wal', dbPath + '-shm']) {
      try { fs.rmSync(f, { force: true }); } catch (e) {}
    }
    fs.copyFileSync(tmp, dbPath);
    try { fs.unlinkSync(tmp); } catch (e) {}
    return { ok: true, restored: path.basename(src) };
  }

  function csvEscape(v) {
    let s = String(v == null ? '' : v);
    // حماية من معادلات إكسل: أي نص يبدأ بـ = + - @ بيتصدّر كنص
    if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportCsv(type, from, to, opt) {
    const manager = !opt || opt.manager !== false;
    const a = from || todayStr(), b = to || a;
    let head, rows;
    if (type === 'expenses') {
      head = ['التاريخ', 'البند', 'المبلغ', 'ملاحظة'];
      rows = q.all('SELECT * FROM expenses WHERE ts >= ? AND ts < ? ORDER BY ts', a + ' 00:00:00', addDays(b, 1) + ' 00:00:00')
        .map(e => [e.ts.slice(0, 16), e.cat, (e.amount / 100).toFixed(2), e.note]);
    } else {
      head = ['التاريخ', 'رقم الفاتورة', 'العميل', 'الدفع', 'القطع', 'الإجمالي', 'المدفوع', 'الفكة', 'الباقي']
        .concat(manager ? ['التكلفة', 'الربح'] : []);
      rows = q.all('SELECT s.*, COALESCE((SELECT SUM(i.qty) FROM sale_items i WHERE i.sale_id = s.id),0) AS pieces ' +
        'FROM sales s WHERE s.ts >= ? AND s.ts < ? AND s.deleted = 0 ORDER BY s.ts', a + ' 00:00:00', addDays(b, 1) + ' 00:00:00')
        .map(s => [s.ts.slice(0, 16), s.no, s.customer, s.payment, s.pieces,
          (s.total / 100).toFixed(2),
          (((s.paid_cash + s.paid_card) - (s.change || 0)) / 100).toFixed(2),   // المدفوع الصافي بعد الفكة
          ((s.change || 0) / 100).toFixed(2),
          (s.due / 100).toFixed(2)]
          .concat(manager ? [(s.cogs / 100).toFixed(2), ((s.total - s.tax - s.cogs) / 100).toFixed(2)] : []));
    }
    return '\ufeff' + [head].concat(rows).map(r => r.map(csvEscape).join(',')).join('\r\n');
  }

  // ---------- سجل العمليات ----------
  // 1.5.21: السجل بيتكتب كمان في ملف نصي صغير جوه مجلد البيانات (مش ظاهر في الشاشة) — للدعم
  function logFileAppend(line) {
    try {
      const fs = require('fs');
      const path = require('path');
      const dir = String(dataDir || '');
      if (!dir) return;
      const logs = path.join(dir, 'logs');
      try { fs.mkdirSync(logs, { recursive: true }); } catch (e) {}
      const file = path.join(logs, 'audit.log');
      // لو الملف كبر عن ١ ميجا، بنلفّه لملف واحد قديم
      try {
        const stt = fs.statSync(file);
        if (stt.size > 1024 * 1024) {
          try { fs.rmSync(file + '.1', { force: true }); } catch (e) {}
          try { fs.renameSync(file, file + '.1'); } catch (e) {}
        }
      } catch (e) {}
      fs.appendFileSync(file, line + '\n', 'utf8');
    } catch (e) { /* لو الكتابة فشلت مش بنوقف البرنامج */ }
  }
  function log(action, ref, detail) {
    const ts = nowTs();
    try {
      q.run('INSERT INTO audit(ts,actor,action,ref,detail) VALUES(?,?,?,?,?)',
        ts, String(setting('userName') || ''), String(action || ''), String(ref || ''), String(detail || ''));
    } catch (e) { /* السجل مش لازم يوقف أي حاجة */ }
    logFileAppend(ts + '\t' + String(action || '') + '\t' + String(ref || '') + '\t' + String(detail || ''));
    try { saveClock(); } catch (e) {}
  }
  // آخر وقت معروف بيتحفظ عشان لو ساعة الجهاز رجعت لورا منسجلش تاريخ قديم
  // بيتنادى في التشغيل: بيحسب وقت البرنامج، بيثبّت آخر وقت معروف، وبيسجل التحذير لو الساعة متأخرة
  function clockCheck() {
    nowTs();
    saveClock();
    return clockState();
  }
  function saveClock() {
    const st = clockState();
    if (!st.floor) return;
    if (String(setting('lastSeenTime') || '') !== st.floor) setSetting('lastSeenTime', st.floor);
    // تحذير مرة واحدة في السجل لو ساعة الجهاز رجعت لورا أكتر من ٥ دقايق
    if (st.skewed && !CLOCK_LOGGED) {
      CLOCK_LOGGED = true;
      try {
        q.run('INSERT INTO audit(ts,actor,action,ref,detail) VALUES(?,?,?,?,?)',
          st.floor, String(setting('userName') || ''), 'ساعة الجهاز متأخرة',
          (Math.round(st.skew / 60)) + ' دقيقة',
          'الفواتير بتتسجل بوقت البرنامج (' + st.floor + ') مش بساعة الكمبيوتر');
      } catch (e) {}
    }
  }
  function auditList(limit) {
    return q.all('SELECT * FROM audit ORDER BY id DESC LIMIT ?', Math.min(500, Number(limit) || 50));
  }

  // إحصاء سريع للوحة الحالة
  function quickStats() {
    const t = todayStr();
    const d = dayReport(t);
    return {
      closedToday: !!d.closed,
      today: d,
      salesToday: d.revenue,
      invoicesToday: d.invoices,
      piecesToday: d.pieces,
      profitToday: d.profit,
      stock: stockValue(),
      lowStock: q.all('SELECT v.id, v.size, v.color, v.qty, p.name, p.id AS product_id FROM variants v ' +
        'JOIN products p ON p.id = v.product_id WHERE p.active = 1 AND v.qty <= ? ORDER BY v.qty LIMIT 20',
        Number(setting('lowStock')) || 3)
    };
  }

  // 1.5.33: تحذير تلف البيانات بيتسجل مرة واحدة وبيفضل ظاهر للمستخدم لحد ما يتعامل معاه
  if (RECOVERY) {
    try {
      setSetting('dataRecovery', JSON.stringify(RECOVERY));
      log('بيانات تالفة', RECOVERY.corrupt, RECOVERY.restored
        ? 'اترجعت النسخة: ' + RECOVERY.restored
        : 'مفيش نسخة سليمة — البرنامج فتح على قاعدة جديدة والملف القديم محفوظ');
    } catch (e) {}
  }

  return {
    db, q, dbPath, dataDir, backupsDir, recoveryInfo, clearRecovery, dataWarn, lastBackupInvoices,
    setting, setSetting, assertSetting, allSettings, nextCode, assertCode,
    productList, productGet, productSave, productRemove, lookup, stockList,
    saleCreate, saleGet, salesList, saleRemove, saleEdit, saleReturn, saleExchange, returnGet, returnByNewSale, returnsList,
    purchaseCreate, purchaseGet, purchaseList, purchaseRemove, suppliersList, supplierAdd, supplierPay, supplierPaymentsList,
    customersList, customerDetail, customerPay, customerPaymentsList,
    repairDemoImages,
    usersList, userAdd, userRemove, userVerify,
    categoriesList, categoryAdd, categoryRename, categoryRemove, migrateCategories, catIconFromName, CAT_ICONS, categorySetImage,
    productRestore, orphanImages, productsDeleted, verifyPin,
    expenseAdd, expenseList, expenseRemove,
    countSave, countGet, countsList,
    dayReport, monthReport, stockValue, rentShare, rentForMonth, quickStats, setNow, withNow,
    rangeReport,
    backup, backupIfNeeded, backupsList, backupPath, restoreBackup, exportCsv,
    demoLoad, demoClear, demoStatus, log, auditList,
    todayStr, nowTs, ymOf, addDays, addMonths, clockState, saveClock, clockCheck,
    dayClosePreview, dayCloseSave, dayCloseGet, dayClosesList,
    extBackup, extBackupList, extBackupState
  };
}

module.exports = { open, nowTs, todayStr, ymOf, addDays, addMonths, daysInMonth };
