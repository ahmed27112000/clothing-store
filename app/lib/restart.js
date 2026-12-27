// بعد الاسترجاع: بنستنى السيرفر القديم يقفل فعلًا (البورت يفضى)، وبعدها بنفتح البرنامج تاني.
// من غير ده، المشغّل الجديد بيلاقي السيرفر القديم عايش فيخرج والبرنامج يفضل مقفول.
'use strict';
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 3220);
const APP = __dirname.replace(/[\\/]lib$/, '');
const ROOT = path.join(APP, '..');
// 1.5.35: مكان البيانات الثابت (نفس اللي السيرفر بيستخدمه) — مش ROOT/data
function dataDir() {
  if (process.env.STORE_DATA) return path.resolve(process.env.STORE_DATA);
  try { return require('./datadir').fixedDir(); } catch (e) { return path.join(ROOT, 'data'); }
}

function ping(cb) {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/ping', timeout: 1200 }, res => {
    res.resume();
    cb(true);
  });
  req.on('error', () => cb(false));
  req.on('timeout', () => { req.destroy(); cb(false); });
}

function log(line) {
  try {
    const fs = require('fs');
    const dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'restart.log'), new Date().toISOString() + ' ' + line + '\n', 'utf8');
  } catch (e) {}
}

// 1.5.29: بعد ما السيرفر الجديد يقوم — لو النافذة اتقفلت بنفتحها تاني لوحدنا
function openWindowIfGone() {
  try {
    const fs = require('fs');
    const DATA = dataDir();
    const f = path.join(DATA, 'window.pid');
    let pid = 0;
    try { pid = Number(JSON.parse(fs.readFileSync(f, 'utf8')).pid) || 0; } catch (e) { pid = 0; }
    if (pid) {
      try { process.kill(pid, 0); log('window alive pid ' + pid + ' — مش محتاج أفتح نافذة'); return; } catch (e) {}
      try { fs.unlinkSync(f); } catch (e) {}
    }
    const child = spawn(process.execPath, [path.join(APP, 'launch.js')],
      { detached: true, stdio: 'ignore', cwd: ROOT, env: process.env });
    child.unref();
    log('opened window via launch.js pid ' + child.pid);
  } catch (e) { log('open window failed: ' + (e && e.message)); }
}

let tries = 0;
let spawned = false;
(function loop() {
  ping(up => {
    if (!up) {
      // بنشغّل السيرفر نفسه مباشرة — النافذة المفتوحة عند المستخدم بتوصّل نفسها لوحدها
      if (!spawned) {
        const child = spawn(process.execPath, [path.join(APP, 'server.js')],
          { detached: true, stdio: 'ignore', cwd: ROOT, env: process.env });
        child.unref();
        spawned = true;
        log('spawned server pid ' + child.pid + ' on port ' + PORT);
      }
      setTimeout(loop, 400);
      return;
    }
    if (spawned) {
      // السيرفر الجديد رد — نتأكد إن فيه نافذة مفتوحة، ولو لأ نفتحها
      setTimeout(openWindowIfGone, 800);
      log('new server is up on port ' + PORT);
      return;
    }
    tries++;
    if (tries > 60) { log('gave up: port ' + PORT + ' still busy'); return; }
    setTimeout(loop, 500);
  });
})();
