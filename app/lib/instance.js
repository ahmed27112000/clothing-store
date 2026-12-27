// قفل النسخة الواحدة — على مستوى المستخدم مش الفولدر.
// البرنامج ممكن يتفك في فولدرين مختلفين، فلازم القفل يبقى واحد للجهاز/المستخدم كله:
//  ١) ملف قفل عالمي (LOCALAPPDATA على ويندوز) فيه رقم العملية والمنفذ وفولدر البيانات
//  ٢) منفذ حجز ثابت (mutex) — لو مشغول يبقى فيه نسخة شغالة، والمنفذ بيتفك لوحده لو العملية ماتت
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');

const GUARD_PORT = Number(process.env.STORE_GUARD_PORT || 47913);

function globalDir() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'ClothingStore');
  }
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'clothing-store');
}
const GLOBAL_LOCK = path.join(globalDir(), 'instance.lock');

function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readGlobal() {
  try { return JSON.parse(fs.readFileSync(GLOBAL_LOCK, 'utf8')); } catch (e) { return null; }
}

function writeGlobal(rec) {
  try {
    fs.mkdirSync(globalDir(), { recursive: true });
    fs.writeFileSync(GLOBAL_LOCK, JSON.stringify(rec), 'utf8');
  } catch (e) {}
}

function clearGlobal(pid) {
  const cur = readGlobal();
  if (cur && Number(cur.pid) === Number(pid)) { try { fs.unlinkSync(GLOBAL_LOCK); } catch (e) {} }
}

// حجز المنفذ الثابت: لو مشغول يبقى فيه نسخة شغالة على الجهاز
function grabGuard() {
  return new Promise(resolve => {
    const srv = net.createServer(socket => { try { socket.destroy(); } catch (e) {} });
    srv.once('error', err => resolve({ ok: false, error: err }));
    srv.once('listening', () => resolve({ ok: true, server: srv }));
    try { srv.listen(GUARD_PORT, '127.0.0.1'); } catch (e) { resolve({ ok: false, error: e }); }
  });
}

module.exports = { GUARD_PORT, GLOBAL_LOCK, globalDir, pidAlive, readGlobal, writeGlobal, clearGlobal, grabGuard };
