// مكان البيانات الثابت على الجهاز — مش جوّه فولدر البرنامج.
// السبب: أي نسخة جديدة بتتفك في فولدر تاني، فلو البيانات جوّه الفولدر كل نسخة تبقى فاضية
// وبيانات المحل الحقيقية تفضل في الفولدر القديم (خطر ضياع بيانات).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function localBase() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ClothingStore');
  }
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'clothing-store');
}

// المكان الثابت: STORE_DATA (تست/تشغيل يدوي) ← STORE_DATA_FIXED ← %LOCALAPPDATA%\ClothingStore\data
function fixedDir() {
  if (process.env.STORE_DATA) return path.resolve(process.env.STORE_DATA);
  if (process.env.STORE_DATA_FIXED) return path.resolve(process.env.STORE_DATA_FIXED);
  return path.join(localBase(), 'data');
}

function hasDb(dir) {
  try { return fs.statSync(path.join(dir, 'store.db')).isFile(); } catch (e) { return false; }
}

// عدد الفواتير في ملف بيانات — من غير ما نلمس البرنامج الشغال
function countInvoices(dbPath) {
  let db = null;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    const r = db.prepare('SELECT COUNT(*) AS n FROM sales').get();
    return Number(r && r.n) || 0;
  } catch (e) {
    return -1;
  } finally {
    try { if (db) db.close(); } catch (e) {}
  }
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const s = path.join(from, name), d = path.join(to, name);
    let st;
    try { st = fs.statSync(s); } catch (e) { continue; }
    if (st.isDirectory()) copyTree(s, d);
    else { try { fs.copyFileSync(s, d); } catch (e) {} }
  }
}

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

// أول تشغيل: لو مفيش بيانات في المكان الثابت وفيه بيانات قديمة جوّه فولدر البرنامج → ننقلها
function migrate(opts) {
  opts = opts || {};
  const root = opts.root;
  const dataDir = opts.dataDir;
  const legacy = path.join(root, 'data');
  const res = { migrated: false, from: '', to: dataDir, backup: '', message: '' };
  if (hasDb(dataDir)) return res;                       // عندنا بيانات بالفعل — مفيش نقل
  if (!hasDb(legacy)) return res;                       // مفيش بيانات قديمة
  // نسخة احتياطية من القديم قبل أي حاجة (جوّه مجلد البرنامج، مش جوّه البيانات)
  const backup = path.join(root, 'data-backup-' + stamp());
  try { copyTree(legacy, backup); res.backup = backup; } catch (e) { res.backup = ''; }
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    copyTree(legacy, dataDir);
    // ملفات القفل بتاعت النسخة القديمة مش بتنقل — بتتلغي لوحدها
    try { fs.unlinkSync(path.join(dataDir, 'instance.lock')); } catch (e) {}
    res.migrated = true;
    res.from = legacy;
    res.message = 'تم نقل بياناتك لمكان آمن: ' + dataDir + ' — النسخ القديمة مش هتأثر.';
  } catch (e) {
    res.error = e.message;
  }
  return res;
}

// بحث محدود عن نسخ بيانات تانية على الجهاز (فولدر البرنامج الحالي + الفولدرات اللي جنبه)
function findOther(opts) {
  opts = opts || {};
  const root = opts.root;
  const dataDir = opts.dataDir;
  const limit = opts.limit || 40;
  const cur = hasDb(dataDir) ? countInvoices(path.join(dataDir, 'store.db')) : 0;
  const cands = [];
  const seen = new Set([path.resolve(dataDir)]);
  const add = (dir) => {
    const abs = path.resolve(dir);
    if (seen.has(abs)) return;
    seen.add(abs);
    if (!hasDb(abs)) return;
    const n = countInvoices(path.join(abs, 'store.db'));
    if (n < 0) return;
    cands.push({ dir: abs, invoices: n });
  };
  add(path.join(root, 'data'));
  let parent = path.dirname(path.resolve(root));
  let names = [];
  try { names = fs.readdirSync(parent); } catch (e) { names = []; }
  let checked = 0;
  for (const name of names) {
    if (checked >= limit) break;
    const full = path.join(parent, name);
    try { if (!fs.statSync(full).isDirectory()) continue; } catch (e) { continue; }
    checked++;
    add(path.join(full, 'data'));
  }
  // اللي فيه فواتير أكتر من الحالي بس — هو اللي يستاهل نسأل عليه
  return cands.filter(c => c.invoices > cur).sort((a, b) => b.invoices - a.invoices);
}

module.exports = { localBase, fixedDir, hasDb, countInvoices, copyTree, migrate, findOther, stamp };
