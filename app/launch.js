// مشغّل البرنامج: بيسأل السيرفر لحد ما يرد فعلاً، وبعدها بيفتح نافذة البرنامج.
// لو البرنامج شغال بالفعل بيفتح النافذة على طول من غير نسخة تانية.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const inst = require('./lib/instance');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT || 3220);
const BASE = 'http://127.0.0.1:' + PORT;
const datadir = require('./lib/datadir');
const DATA = datadir.fixedDir();   // نفس مكان البيانات الثابت (مش فولدر البرنامج)
const LOG = path.join(DATA, 'last-start.log');
const WAIT_MS = Number(process.env.STORE_WAIT_MS || 90000);

function say(t) { console.log('  ' + t); }

function get(pathname, timeout) {
  return new Promise(resolve => {
    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pathname, timeout: timeout || 1200 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { if (body.length < 100000) body += c; });
      res.on('end', () => fin({ status: res.statusCode, body }));
      res.on('error', () => fin({ status: 0, body: '' }));
    });
    req.on('timeout', () => { req.destroy(); fin({ status: 0, body: '' }); });
    req.on('error', () => fin({ status: 0, body: '' }));
  });
}

async function alive() {
  const r = await get('/api/ping', 1200);
  return r.status === 200 && /clothing-store/.test(r.body);
}

// البرنامج شغال على البورت بس من فولدر تاني؟ نبني عليه ونقول للمستخدم
async function aliveElsewhere() {
  const r = await get('/api/ping', 1200);
  if (r.status !== 200 || !/clothing-store/.test(r.body)) return null;
  try {
    const j = JSON.parse(r.body);
    const other = String(j.dataDir || '');
    if (other && path.resolve(other) !== path.resolve(DATA)) return other;
  } catch (e) {}
  return null;
}

function findBrowser() {
  const explicit = process.env.STORE_BROWSER || '';
  if (explicit && fs.existsSync(explicit)) return explicit;
  if (process.platform !== 'win32') return '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const lad = process.env.LOCALAPPDATA || '';
  const list = [
    path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
    lad ? path.join(lad, 'Google\\Chrome\\Application\\chrome.exe') : '',
    path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe')
  ].filter(Boolean);
  for (const p of list) { try { if (fs.existsSync(p)) return p; } catch (e) {} }
  return '';
}

function openWindow(url) {
  const target = url || BASE;
  const exe = findBrowser();
  if (!exe) { say('افتح المتصفح على: ' + target); return null; }
  const profile = path.join(DATA, 'browser-profile');
  try { fs.mkdirSync(profile, { recursive: true }); } catch (e) {}
  const args = [
    '--app=' + target,
    '--user-data-dir=' + profile,
    '--window-size=1366,768',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate'
  ];
  const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
  child.unref();
  // بنسجل رقم عملية النافذة: السيرفر بيقفل نفسه لو النافذة اتقفلت، والتحديث بيقفلها قبل ما يستبدل
  try {
    fs.writeFileSync(path.join(DATA, 'window.pid'), JSON.stringify({ pid: child.pid, ts: new Date().toISOString() }), 'utf8');
  } catch (e) {}
  return child;
}

function tailLog(n) {
  try {
    const all = fs.readFileSync(LOG, 'utf8').split(/\r?\n/);
    let start = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      if (/------- تشغيل جديد/.test(all[i])) { start = i + 1; break; }
    }
    return all.slice(start).filter(l => l.trim() && !/^\s+at /.test(l)).slice(-(n || 6));
  } catch (e) { return []; }
}

// فيه نسخة شغالة على الجهاز (حتى لو مفكوكة في فولدر تاني)؟ بنفتح نافذتها ونقفل
function runningElsewhere() {
  const g = inst.readGlobal();
  if (g && Number(g.pid) && Number(g.pid) !== process.pid && inst.pidAlive(Number(g.pid)) && g.port) return g;
  return null;
}

// بنستنى النسخة اللي بتقفل (وقت التحديث) تموت بدل ما نفتح نافذتها على طول
async function waitForDying(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (!runningElsewhere()) return true;
    await new Promise(r => setTimeout(r, 300));
  }
  return !runningElsewhere();
}

(async function main() {
  let running = runningElsewhere();
  if (running) {
    // لو دي نسخة بتقفل عشان التحديث، بنستنى ١٠ ثواني — ومش بنفتح نافذتها
    const gone = await waitForDying(Number(process.env.STORE_HANDOVER_MS || 10000));
    if (gone) {
      say('النسخة القديمة قفلت — بكمّل تشغيل النسخة الجديدة.');
      running = null;
    }
  }
  if (running) {
    say('');
    say('البرنامج شغال بالفعل — بفتح النافذة الموجودة (نسخة على المنفذ ' + running.port + ').');
    say('لو مش لاقيها، دور عليها في شريط المهام.');
    say('');
    openWindow('http://127.0.0.1:' + running.port);
    await new Promise(r => setTimeout(r, 1200));
    return process.exit(10);
  }
  const otherDir = await aliveElsewhere();
  if (otherDir) {
    say('');
    say('فيه نسخة تانية من البرنامج شغالة بالفعل على نفس الجهاز، وبتقرا بيانات من:');
    say('  ' + otherDir);
    say('');
    say('اقفلها الأول (من نافذتها: خروج) وبعدين شغّل النسخة دي.');
    say('لو فتحتها كده هتشتغل على بيانات النسخة التانية مش بياناتك.');
    process.exit(4);
  }

  if (await alive()) {
    say('البرنامج شغال بالفعل — بفتح النافذة.');
    openWindow();
    await new Promise(r => setTimeout(r, 1200));
    return process.exit(10);
  }

  say('جاري تشغيل البرنامج…');
  const child = spawn(process.execPath, [path.join(__dirname, 'start.js')], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: process.env
  });
  child.stdout.on('data', d => process.stdout.write(d));
  child.stderr.on('data', d => process.stderr.write(d));

  const t0 = Date.now();
  let up = false;
  while (Date.now() - t0 < WAIT_MS) {
    if (await alive()) { up = true; break; }
    if (child.exitCode !== null && child.exitCode !== 0) break;
    await new Promise(r => setTimeout(r, 400));
  }

  if (!up) {
    const code = child.exitCode;
    if (code === 12 || code === 13) {
      // نسخة قديمة/تانية ماسكة المنفذ — رسالة واضحة، ونحاول نفتح نافذة الشغالة
      const g = inst.readGlobal();
      say('');
      say('في نسخة قديمة من البرنامج لسه شغالة' + (g && g.port ? ' على المنفذ ' + g.port : '') + '.');
      say('اقفلها الأول (من نافذتها: خروج، أو من التاسك مانجر) وبعدين شغّل البرنامج تاني.');
      say('');
      if (g && g.port && inst.pidAlive(Number(g.pid))) openWindow('http://127.0.0.1:' + g.port);
      process.exit(code);
    }
    say('');
    say('البرنامج مابدا. آخر رسائل:');
    for (const l of tailLog(8)) say(l);
    say('');
    say('السجل الكامل: ' + LOG);
    process.exit(3);
  }

  say('تم التشغيل — بفتح النافذة.');
  openWindow();

  const stop = () => { try { child.kill(); } catch (e) {} };
  process.on('SIGINT', () => { stop(); process.exit(0); });
  process.on('SIGTERM', () => { stop(); process.exit(0); });
  child.on('exit', code => process.exit(code || 0));
})();
