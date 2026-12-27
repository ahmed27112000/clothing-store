// تحديث البرنامج: يفحص نسخة جديدة، ينزّلها، يتأكد من البصمة، وبعدين يستبدل الملفات ويعيد التشغيل.
// مفيش أي اتصال بالنت غير لما المستخدم يضغط «تحديث» بنفسه.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');

// رابط ملف النسخة — يتغيّر من الإعدادات أو من متغير البيئة STORE_UPDATE_URL
// ملف النسخة (Google Sheet متاح لأي حد باللينك) — القراءة CSV أو JSON
const DEFAULT_URL = 'https://raw.githubusercontent.com/ahmed27112000/clothing-store/main/version.json';

function currentVersion() {
  try { return require('../package.json').version; } catch (e) { return '0.0.0'; }
}

function cmpVersion(a, b) {
  const pa = String(a || '0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function getText(target, redirects) {
  redirects = redirects || 0;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(target); } catch (e) { return reject(new Error('رابط التحديث مش صحيح')); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new Error('الرابط لازم يبدأ بـ http أو https'));
    // كاش-باستر: جيت هاب بيرد نسخة قديمة لو الطلب اتكرر بسرعة — بنكسر الكاش كل مرة
    u.searchParams.set('t', String(Date.now()));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { timeout: 15000, headers: {
      'User-Agent': 'clothing-store-updater',
      'Cache-Control': 'no-cache, no-store, max-age=0',
      'Pragma': 'no-cache',
      'Accept': 'application/json, text/plain, */*'
    } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume();
        return resolve(getText(new URL(res.headers.location, u).toString(), redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('السيرفر رد بكود ' + res.statusCode)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; if (body.length > 200000) req.destroy(); });
      res.on('end', () => resolve(body));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('الاتصال بطيء — جرّب تاني')); });
    req.on('error', e => reject(new Error('مش قادر يوصل للسيرفر: ' + (e.code || e.message))));
  });
}

function assertSafeUrl(target) {
  let u;
  try { u = new URL(target); } catch (e) { throw new Error('رابط التحميل مش صحيح'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('الرابط لازم يبدأ بـ http أو https');
  if (u.protocol === 'http:' && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) {
    throw new Error('رابط التحديث لازم يكون https — التحديث على http مش آمن');
  }
  return u;
}

// تحميل ملف مع استكمال: لو فيه جزء نازل بنكمّل من عنده (Range)، ولو السيرفر مادعموش بنبدأ من الأول
function downloadFile(target, dest, redirects, resumeFrom) {
  redirects = redirects || 0;
  const from = Math.max(0, Number(resumeFrom) || 0);
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(target); } catch (e) { return reject(new Error('رابط الملف مش صحيح')); }
    const mod = u.protocol === 'https:' ? https : http;
    const headers = { 'User-Agent': 'clothing-store-updater' };
    if (from > 0) headers.Range = 'bytes=' + from + '-';
    const req = mod.get(u, { timeout: 120000, headers }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume();
        return resolve(downloadFile(new URL(res.headers.location, u).toString(), dest, redirects + 1, from));
      }
      if (res.statusCode === 416) { res.resume(); return resolve({ size: from, sha256: '', resumed: true, done: true }); }
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        res.resume();
        return reject(new Error('تحميل الملف فشل — كود ' + res.statusCode));
      }
      // السيرفر مادعمش الاستكمال: بنبدأ من الأول
      const append = res.statusCode === 206 && from > 0;
      const hash = crypto.createHash('sha256');
      let size = 0;
      if (append) {
        try {
          const old = fs.readFileSync(dest);
          hash.update(old);
          size = old.length;
        } catch (e) { /* مفيش جزء قديم */ }
      }
      const out = fs.createWriteStream(dest, { flags: append ? 'a' : 'w' });
      let finished = false;
      const fail = (e) => {
        if (finished) return;
        finished = true;
        try { out.destroy(); } catch (x) {}
        reject(e);
      };
      res.on('data', c => { hash.update(c); size += c.length; });
      res.on('aborted', () => fail(new Error('الاتصال اتقطع أثناء التحميل')));
      res.on('error', e => fail(new Error('الاتصال اتقطع أثناء التحميل: ' + (e.code || e.message))));
      res.pipe(out);
      out.on('finish', () => {
        if (finished) return;
        finished = true;
        resolve({ size, sha256: hash.digest('hex'), resumed: append });
      });
      out.on('error', e => fail(e));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('التحميل واخد وقت كبير')); });
    req.on('error', e => reject(new Error('التحميل وقف: ' + (e.code || e.message))));
  });
}

// ٣ محاولات بفاصل متزايد (٢/٥/١٠ ثانية) — ولو الاتصال اتقطع بنكمّل من نفس المكان
async function downloadWithRetry(url, dest, opt) {
  opt = opt || {};
  const attempts = Number(opt.attempts || process.env.STORE_UPDATE_ATTEMPTS || 3);
  const delays = opt.delays || (process.env.STORE_UPDATE_DELAYS_MS
    ? String(process.env.STORE_UPDATE_DELAYS_MS).split(',').map(Number)
    : [2000, 5000, 10000]);
  const log = opt.log || (() => {});
  const part = dest + '.part';
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    let from = 0;
    try { from = fs.statSync(part).size; } catch (e) { from = 0; }
    if (i > 0) {
      const wait = delays[Math.min(i - 1, delays.length - 1)] || 2000;
      log('محاولة ' + (i + 1) + ' من ' + attempts + ' بعد ' + Math.round(wait / 1000) + ' ثانية' +
        (from ? ' (بكمّل من ' + Math.round(from / 1024) + ' كيلو)' : ''));
      await new Promise(r => setTimeout(r, wait));
    }
    try {
      const r = await downloadFile(url, part, 0, from);
      if (r.done) throw new Error('الملف مكتمل بالفعل');
      try { fs.renameSync(part, dest); } catch (e) {}
      return r;
    } catch (e) {
      lastErr = e;
      log('المحاولة ' + (i + 1) + ' فشلت: ' + e.message);
    }
  }
  throw lastErr || new Error('التحميل فشل');
}

function run(cmd, args, opts) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(cmd, args, Object.assign({ windowsHide: true }, opts || {})); }
    catch (e) { return resolve({ ok: false, out: String(e.message) }); }
    let out = '';
    if (child.stdout) child.stdout.on('data', d => { out += d; });
    if (child.stderr) child.stderr.on('data', d => { out += d; });
    child.on('error', e => resolve({ ok: false, out: String(e.message) }));
    child.on('exit', code => resolve({ ok: code === 0, code, out }));
  });
}

async function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const attempts = process.platform === 'win32'
    ? [['tar', ['-xf', zip, '-C', dest]],
       ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
         'Expand-Archive -LiteralPath "' + zip + '" -DestinationPath "' + dest + '" -Force']]]
    : [['unzip', ['-o', '-q', zip, '-d', dest]],
       ['tar', ['-xf', zip, '-C', dest]]];
  for (const [cmd, args] of attempts) {
    const r = await run(cmd, args);
    if (r.ok && fs.existsSync(path.join(dest, 'app', 'server.js'))) return { ok: true, how: cmd };
  }
  return { ok: false };
}

// سكربت التحديث: بيستنى النسخة القديمة تقفل فعلًا (العملية + المنفذ) قبل ما يستبدل الملفات
// ويشغّل الجديدة. لو لسه شغالة بعد المهلة بيقتلها. مستحيل يشغّل نسختين على بعض.
function updaterScript(root, staging, opts) {
  opts = opts || {};
  const plat = opts.platform || process.platform;   // للتست: نقدر نولّد سكربت ويندوز على لينكس
  const q = s => '"' + String(s).replace(/"/g, '') + '"';
  const pid = Number(opts.pid) || 0;
  const port = Number(opts.port) || 0;
  const waitS = Number(opts.waitS) || 30;
  if (plat === 'win32') {
    // قواعد السكربت (اتعلمناها من باچ النافذة السوداء والنافذتين):
    // ١) مفيش أي pipe ولا أمر بيقرا من stdin — كل أمر على ملف، وكل حاجة < nul.
    // ٢) مفيش pause ولا set /p. الانتظار بـ ping -n 2 (ثانية حقيقية) — timeout بيفشل
    //    لما الـstdin بيبقى NUL (سكربت مخفي)، فكان بيرجع على طول ويعمل لفة مشغولة.
    // ٣) السكربت كله بيتشغّل مخفي عن طريق VBScript، فمفيش أي نافذة cmd قدام المستخدم.
    // ٤) بنستنى العملية القديمة تموت **والمنفذ يتفك فعلًا** (tasklist + netstat) قبل ما نشغّل الجديدة.
    // ٥) النسخة الاحتياطية ملفات البرنامج بس — البيانات والنسخ وبروفايل المتصفح مستثنيين.
    const ver = String(opts.version || '').replace(/[^0-9A-Za-z._-]/g, '') || 'new';
    const dataDir = String(opts.dataDir || '');
    const updDir = String(opts.updDir || path.join(dataDir, 'updates'));
    const vbs = path.join(updDir, 'start-hidden.vbs');
    const lines = [
      '@echo off',
      'chcp 65001 >nul 2>nul',
      'setlocal EnableExtensions',
      'set "APP=' + root + '"',
      'set "NEW=' + staging + '"',
      'set "PID=' + (pid || '') + '"',
      'set "PORT=' + (port || '') + '"',
      'set "BAK=%APP%\\backup-before-update-' + ver + '"',
      'set "LOG=' + path.join(dataDir, 'update.log') + '"',
      'set "VBS=' + vbs + '"',
      'set "TMPL=%TEMP%\\cs-upd-%RANDOM%.txt"',
      'set "TMPL2=%TEMP%\\cs-upd2-%RANDOM%.txt"',
      'set /a N=0',
      'call :log "بدء التحديث — نسخة جديدة في %NEW%"',
      '',
      'rem ---------- ١) نسخة احتياطية من ملفات البرنامج بس (بدون بيانات ولا نسخ ولا بروفايل) ----------',
      'call :log "نسخة احتياطية من ملفات البرنامج إلى %BAK%"',
      'if exist "%BAK%" rd /s /q "%BAK%" >nul 2>nul',
      'robocopy "%APP%" "%BAK%" /E /NFL /NDL /NJH /NJS /R:2 /W:1 /XD "%APP%\\data" "%APP%\\browser-profile" ' +
        '"%APP%\\node_modules" "%APP%\\backup-before-update-*" "%APP%\\data-backup-*" /XF "*.db" "*.db-wal" "*.db-shm" >nul 2>nul',
      'if errorlevel 8 call :log "تحذير: النسخة الاحتياطية ناقصة"',
      '',
      'rem ---------- ٢) استنى العملية القديمة تموت فعلًا ----------'
    ];
    if (pid) {
      lines.push(
        'set /a N=0',
        ':waitpid',
        'set /a N+=1',
        'if %N% GTR ' + waitS + ' goto killpid',
        'tasklist /FI "PID eq %PID%" /NH /FO CSV > "%TMPL%" 2>nul < nul',
        // 1.5.35: find /i على الرقم كان بيطابق أي جزء من أي رقم (PID 123 كان يطابق 1234)
        'findstr /r /c:"^\\\"%PID%\\\"" "%TMPL%" >nul 2>nul < nul',
        'if errorlevel 1 goto waitport',
        'call :nap',
        'goto waitpid',
        ':killpid',
        'call :log "النسخة القديمة لسه شغالة بعد ' + waitS + ' ثانية — بنقفلها"',
        'taskkill /PID %PID% /T /F >nul 2>nul < nul'
      );
    }
    // ٣) استنى المنفذ يتفك فعلًا (مش مجرد sleep) — netstat بيقول لو لسه حد سامع عليه
    if (port) {
      lines.push(
        ':waitport',
        'set /a N=0',
        ':portloop',
        'set /a N+=1',
        'if %N% GTR ' + waitS + ' goto portgiveup',
        'netstat -ano > "%TMPL%" 2>nul < nul',
        'findstr /i /c:":%PORT% " "%TMPL%" > "%TMPL2%" 2>nul < nul',
        'findstr /i /c:"LISTENING" "%TMPL2%" >nul 2>nul < nul',
        'if errorlevel 1 goto files',
        'call :nap',
        'goto portloop',
        ':portgiveup',
        'call :log "المنفذ %PORT% لسه مشغول — بنكمل وهنحاول نقفل اللي ماسكه"',
        'taskkill /PID %PID% /T /F >nul 2>nul < nul'
      );
    }
    lines.push(
      ':files',
      'rem 1.5.33: مفيش استبدال إلا لو الفولدر ده فعلاً فولدر البرنامج (فيه app\\server.js)',
      'if not exist "%APP%\\app\\server.js" goto notapp',
      'if not exist "%NEW%\\app\\server.js" goto notapp',
      'call :log "استبدال ملفات البرنامج"',
      'robocopy "' + staging + '\\app" "%APP%\\app" /MIR /NFL /NDL /NJH /NJS /R:10 /W:2 >nul 2>nul',
      'if errorlevel 8 goto rollback',
      'if exist "' + staging + '\\icon" robocopy "' + staging + '\\icon" "%APP%\\icon" /MIR /NFL /NDL /NJH /NJS /R:10 /W:2 >nul 2>nul',
      'if exist "' + staging + '\\START.bat" copy /y "' + staging + '\\START.bat" "%APP%\\START.bat" >nul 2>nul',
      'if exist "' + staging + '\\SHORTCUT.bat" copy /y "' + staging + '\\SHORTCUT.bat" "%APP%\\SHORTCUT.bat" >nul 2>nul',
      'if exist "' + staging + '\\README-AR.txt" copy /y "' + staging + '\\README-AR.txt" "%APP%\\README-AR.txt" >nul 2>nul',
      'call :log "تشغيل النسخة الجديدة (مخفي)"',
      'call :runapp'
    );
    if (port) {
      lines.push(
        'set /a N=0',
        ':health',
        'set /a N+=1',
        'if %N% GTR 40 goto rollback',
        'curl -s -m 2 "http://127.0.0.1:%PORT%/api/ping" > "%TMPL%" 2>nul < nul',
        'find /i "clothing-store" "%TMPL%" >nul 2>nul < nul',
        'if not errorlevel 1 goto ok',
        'call :nap',
        'goto health'
      );
    }
    lines.push(
      ':notapp',
      'call :log "فولدر البرنامج مش موجود أو ناقص — التحديث ملغي"',
      'echo التحديث ملغي: فولدر البرنامج مش سليم (app\\server.js مش موجود). بياناتك زي ما هي. > "' + path.join(dataDir, 'update-failed.txt') + '"',
      'if exist "%TMPL%" del /q "%TMPL%" >nul 2>nul',
      'if exist "%TMPL2%" del /q "%TMPL2%" >nul 2>nul',
      'endlocal',
      '(goto) 2>nul & del "%~f0"',
      'exit /b 1',
      ':ok',
      'call :log "التحديث تم — النسخة الجديدة شغالة"',
      'if exist "%TMPL%" del /q "%TMPL%" >nul 2>nul',
      'if exist "%TMPL2%" del /q "%TMPL2%" >nul 2>nul',
      'endlocal',
      '(goto) 2>nul & del "%~f0"',
      'exit /b 0',
      ':rollback',
      'call :log "النسخة الجديدة مقلعتش — رجوع للنسخة القديمة"',
      'rem 1.5.33: بنقفل النسخة الجديدة اللي ماسكة المنفذ بتاعنا بس —',
      'rem قبل كده كنا بنقفل كل node.exe على الجهاز، يعني أي برنامج Node تاني بيقفل مع البرنامج',
      'if not "%PORT%"=="" call :killport',
      'set /a N=0',
      ':rwait',
      'set /a N+=1',
      'if %N% GTR 20 goto rcopy',
      'call :nap',
      'goto rwait',
      ':rcopy',
      'if exist "%BAK%" robocopy "%BAK%" "%APP%" /E /NFL /NDL /NJH /NJS /R:10 /W:2 >nul 2>nul',
      'if exist "' + path.join(dataDir, 'update-failed.txt') + '" del /q "' + path.join(dataDir, 'update-failed.txt') + '" >nul 2>nul',
      'echo التحديث فشل — رجعت للنسخة القديمة، بياناتك سليمة. > "' + path.join(dataDir, 'update-failed.txt') + '"',
      'call :log "رجعت للنسخة القديمة"',
      'call :runapp',
      'if exist "%TMPL%" del /q "%TMPL%" >nul 2>nul',
      'if exist "%TMPL2%" del /q "%TMPL2%" >nul 2>nul',
      'endlocal',
      '(goto) 2>nul & del "%~f0"',
      'exit /b 1',
      '',
      'rem ---------- تشغيل البرنامج مخفي تمامًا (من غير أي نافذة cmd) ----------',
      ':runapp',
      'if exist "%VBS%" wscript.exe "%VBS%" "%APP%" >nul 2>nul < nul',
      'if not exist "%VBS%" start "" /min "%APP%\\START.bat"',
      'goto :eof',
      '',
      'rem ---------- قفل النسخة اللي ماسكة المنفذ بتاعنا بس (مش كل node على الجهاز) ----------',
      ':killport',
      'powershell -NoProfile -NonInteractive -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }" >nul 2>nul < nul',
      'if not "%PID%"=="" taskkill /PID %PID% /T /F >nul 2>nul < nul',
      'call :nap',
      'goto :eof',
      '',
      'rem ---------- انتظار حقيقي: timeout الأول، ولو مش متاح حلقة عدّ ----------',
      ':nap',
      // 1.5.35: timeout بيفشل لما السكربت بيتشغّل مخفي من VBScript (مفيش كونسول)،
      // وكان بيقع على حلقة عدّ بتاكل المعالج ثانية كاملة. ping -n 2 = ثانية نوم حقيقية.
      'ping -n 2 127.0.0.1 >nul 2>nul < nul',
      'if errorlevel 1 timeout /t 1 /nobreak >nul 2>nul',
      'goto :eof',
      '',
      ':log',
      'if not exist "%LOG%" echo. > "%LOG%" 2>nul',
      'echo [%DATE% %TIME%] %~1>> "%LOG%"',
      'goto :eof'
    );
    return lines.join('\r\n');
  }
  return [
    '#!/bin/bash',
    'LOG=' + q(path.join(String(opts.dataDir || ''), 'update.log')),
    'log() { echo "[$(date "+%Y-%m-%d %H:%M:%S")] $*" >> "$LOG" 2>/dev/null; }',
    'APP=' + q(root),
    'NEW=' + q(staging),
    'PID=' + (pid || 0),
    'PORT=' + (port || 0),
    'BAK=' + q(path.join(root, 'backup-before-update-' + (String(opts.version || 'new').replace(/[^0-9A-Za-z._-]/g, '') || 'new'))),
    'NODE=' + q(process.execPath),
    'N=0',
    'if [ "$PID" -gt 0 ]; then',
    '  while kill -0 "$PID" 2>/dev/null; do',
    '    N=$((N+1))',
    '    if [ "$N" -ge ' + waitS + ' ]; then kill -9 "$PID" 2>/dev/null; sleep 2; break; fi',
    '    sleep 1',
    '  done',
    'fi',
    '# استنى المنفذ يتفك فعلًا',
    'if [ "$PORT" -gt 0 ]; then',
    '  N=0',
    '  while curl -s -m 1 "http://127.0.0.1:$PORT/api/ping" >/dev/null 2>&1; do',
    '    N=$((N+1)); [ "$N" -ge ' + waitS + ' ] && break; sleep 1',
    '  done',
    'fi',
    'log "نسخة احتياطية من ملفات البرنامج"',
    'rm -rf "$BAK"',
    'mkdir -p "$BAK"',
    'rsync -a --exclude data --exclude "data-backup-*" --exclude "backup-before-update-*" --exclude browser-profile --exclude node_modules --exclude "*.db" --exclude "*.db-wal" --exclude "*.db-shm" "$APP/" "$BAK/" 2>/dev/null || true',
    'log "استبدال ملفات البرنامج"',
    'rm -rf "$APP/app.new"',
    'cp -R "$NEW/app" "$APP/app.new" || { log "نسخ الملفات الجديدة فشل — النسخة القديمة زي ما هي"; exit 1; }',
    'rm -rf "$APP/app.old"',
    'mv "$APP/app" "$APP/app.old" && mv "$APP/app.new" "$APP/app" || { rm -rf "$APP/app"; mv "$APP/app.old" "$APP/app"; log "رجعت للنسخة القديمة"; exit 1; }',
    'rm -rf "$APP/app.old"',
    'if [ -d "$NEW/icon" ]; then rm -rf "$APP/icon" && cp -R "$NEW/icon" "$APP/icon"; fi',
    'for f in START.bat SHORTCUT.bat README-AR.txt; do [ -f "$NEW/$f" ] && cp -f "$NEW/$f" "$APP/$f"; done',
    '# تشغيل النسخة الجديدة',
    'log "تشغيل النسخة الجديدة"',
    '( cd "$APP" && nohup "$NODE" app/launch.js >> "$LOG" 2>&1 & )',
    'if [ "$PORT" -gt 0 ]; then',
    '  N=0',
    '  while [ "$N" -lt 40 ]; do',
    '    N=$((N+1))',
    '    curl -s -m 2 "http://127.0.0.1:$PORT/api/ping" 2>/dev/null | grep -q clothing-store && break',
    '    sleep 1',
    '  done',
    'fi',
    'log "التحديث تم"',
    'rm -f "$0"'
  ].join('\n');
}

function csvLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim());
}

// بيقبل JSON أو CSV (الشيت بيتقرا CSV: صف عناوين + صفوف بيانات).
// بيختار أعلى إصدار بين الصفوف، فلو حد زوّد صف أو سطر مش مؤثر.
function parseInfo(raw) {
  const txt = String(raw || '').trim();
  if (!txt) throw new Error('ملف النسخة فاضي');
  const looksVersion = v => /^\d+(\.\d+){0,2}$/.test(String(v || '').trim());

  if (txt[0] === '{') {
    let j;
    try { j = JSON.parse(txt); } catch (e) { throw new Error('ملف النسخة مش مقروء'); }
    if (!j || !looksVersion(j.version)) throw new Error('ملف النسخة مافيهوش رقم إصدار صحيح');
    return j;
  }

  const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error('ملف النسخة فاضي');

  const head = csvLine(lines[0]).map(h => h.toLowerCase());
  const hasHeader = head.indexOf('version') >= 0;
  const cols = hasHeader ? head : ['version', 'url', 'sha256', 'size', 'notes', 'date'];
  const rows = (hasHeader ? lines.slice(1) : lines).map(csvLine);

  const candidates = [];
  for (const row of rows) {
    const info = {};
    cols.forEach((h, i) => { if (h) info[h] = row[i] === undefined ? '' : String(row[i]).trim(); });
    if (looksVersion(info.version)) candidates.push(info);
  }
  if (!candidates.length) throw new Error('ملف النسخة مش مقروء — اتأكد إن الشيت متاح «أي حد باللينك»');
  candidates.sort((a, b) => cmpVersion(b.version, a.version));
  return candidates[0];
}

function defaultUrl() { return process.env.STORE_UPDATE_URL || DEFAULT_URL; }

// مصادر ملف النسخة: raw الأول، ولو الشبكة مانعاه نجرب jsDelivr
function versionSources(url) {
  if (url) return [url];
  // 1.5.18: raw الأول، وبعده jsDelivr، وبعده GitHub API (ده مش بيتكاش خالص)
  return [DEFAULT_URL,
    'https://cdn.jsdelivr.net/gh/ahmed27112000/clothing-store@main/version.json',
    'https://api.github.com/repos/ahmed27112000/clothing-store/contents/version.json'];
}

async function check(url) {
  // من غير رابط: نحترم STORE_UPDATE_URL (بيتظبط في التست أو لو صاحب المحل غيّر المصدر)
  // 1.5.35: defaultUrl() بيرجّع رابط string، فكان بيمنع المصادر الاحتياطية (jsDelivr/GitHub API).
  // الرابط المحدد (STORE_UPDATE_URL أو من الإعدادات) ليه الأولوية، ومن غيره بنجرّب التلاتة.
  const list = versionSources(url || process.env.STORE_UPDATE_URL || '');
  let raw = null, lastErr = null, usedSource = '';
  // كل مصدر بنحاوله مرتين — النت البطيء مش معناه إن التحديث فشل
  for (const target of list) {
    for (let attempt = 0; attempt < 2 && raw == null; attempt++) {
      try { raw = await getText(target); usedSource = target; break; }
      catch (e) {
        lastErr = e;
        if (attempt === 0) await new Promise(r => setTimeout(r, 1500));
      }
    }
    if (raw != null) break;
  }
  if (raw == null) {
    const why = (lastErr && lastErr.message) || '';
    throw new Error('مش قادر أوصل لملف النسخة' + (why ? ' (' + why + ')' : '') +
      ' — اتأكد من النت واضغط «تحديث» تاني');
  }
  // 1.5.35: رد GitHub API بييجي {"content":"<base64>"} — بنفكّه قبل التحليل،
  // وإلا parseInfo كان بيرفضه ونرجع «ملف النسخة مافيهوش رقم إصدار» والمصدر ده مبيتستخدمش خالص
  let info = null;
  const body = (() => {
    const t = String(raw || '').trim();
    if (t[0] !== '{') return t;
    try {
      const j = JSON.parse(t);
      if (j && typeof j.content === 'string' && j.content) {
        const dec = Buffer.from(String(j.content).replace(/\s/g, ''), 'base64').toString('utf8');
        if (dec && dec.trim()) return dec;
      }
    } catch (e) { /* مش JSON أو مش base64 — بنكمّل زي ما هو */ }
    return t;
  })();
  try { info = parseInfo(body); } catch (e) { info = null; }
  if (!info || !info.version) throw new Error('ملف النسخة مافيهوش رقم إصدار');
  const current = currentVersion();
  return {
    current,
    latest: String(info.version),
    available: cmpVersion(info.version, current) > 0,
    url: info.url || '',
    cdnUrl: String(info.cdn_url || info.cdnUrl || '').trim(),
    sha256: info.sha256 || '',
    size: Number(info.size) || 0,
    notes: info.notes || '',
    date: info.date || '',
    source: usedSource
  };
}

// ينزّل ويتحقق ويفك الضغط — من غير ما يلمس الملفات الشغالة
async function stage(info, dataDir) {
  if (!info.url) throw new Error('ملف النسخة مافيهوش رابط تحميل');
  const dir = path.join(dataDir, 'updates');
  fs.mkdirSync(dir, { recursive: true });
  if (!String(info.sha256 || '').trim()) {
    throw new Error('ملف النسخة مفيهوش بصمة (sha256) — التحديث مش هيتنفذ من غيرها');
  }
  if (info.url) assertSafeUrl(info.url);   // الرابط الأساسي لازم يكون آمن (رسالة واضحة لو مش https)
  const sources = downloadSources(info).filter(u => { try { assertSafeUrl(u); return true; } catch (e) { return false; } });
  if (!sources.length) throw new Error('ملف النسخة مافيهوش رابط تحميل صالح');
  const zip = path.join(dir, 'package-' + info.latest + '.zip');
  const log = info.log || (() => {});
  const want = String(info.sha256).toLowerCase();
  let got = null, lastErr = null;
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const host = (() => { try { return new URL(src).host; } catch (e) { return src; } })();
    try {
      got = await downloadWithRetry(src, zip, { log });
    } catch (e) {
      lastErr = e;
      try { fs.unlinkSync(zip + '.part'); } catch (x) {}
      if (i < sources.length - 1) log('المصدر ' + host + ' فشل — بحاول من مصدر تاني');
      continue;
    }
    if (String(got.sha256).toLowerCase() !== want) {
      lastErr = new Error('الملف اللي اتنزّل من ' + host + ' تالف (البصمة مش مطابقة)');
      try { fs.unlinkSync(zip); } catch (e) {}
      try { fs.unlinkSync(zip + '.part'); } catch (e) {}
      if (i < sources.length - 1) log('البصمة مش مطابقة من ' + host + ' — بحاول من مصدر تاني');
      got = null;
      continue;
    }
    break;
  }
  if (!got) {
    try { fs.unlinkSync(zip); } catch (e) {}
    try { fs.unlinkSync(zip + '.part'); } catch (e) {}
    throw new Error('مش قادر أنزّل التحديث من الشبكة دي — حمّل الملف من اللينك اللي اتبعتلك وحدّثه يدوي.' +
      (lastErr ? ' (' + lastErr.message + ')' : ''));
  }
  const staging = path.join(dir, 'staging-' + info.latest);
  try { fs.rmSync(staging, { recursive: true, force: true }); } catch (e) {}
  const ex = await extractZip(zip, staging);
  if (!ex.ok) throw new Error('فك ضغط التحديث فشل — البرنامج زي ما هو');
  return { staging, zip, size: got.size, sha256: got.sha256 };
}

// مصادر ملف التحديث بالترتيب:
//  أ) cdn_url من ملف النسخة (لينك @commit على jsDelivr — ثابت ومش بيتكاش غلط)
//  ب) jsDelivr على @main (احتياطي أخير؛ لو جاب نسخة قديمة البصمة هتكشفها)
//  ج) أسيت الريليز على جيت هاب
function downloadSources(info) {
  const out = [];
  const cdn = String(info.cdnUrl || '').trim();
  if (cdn) out.push(cdn);
  const url = String(info.url || '');
  const m = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/[^/]+\/(.+)$/);
  if (m) {
    const [, owner, repo, file] = m;
    out.push('https://cdn.jsdelivr.net/gh/' + owner + '/' + repo + '@main/updates/' + file);
  }
  if (url) out.push(url);
  return out;
}

// VBScript صغير: بيشغّل أمر مخفي تمامًا (من غير أي نافذة cmd قدام المستخدم)
function vbsHidden(target, args) {
  // VBScript.Run بياخد أمر واحد كامل — فالوسائط بتتجمّع في سطر واحد
  const cmd = String(target) + (args ? ' ' + String(args) : '');
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  return 'Set sh = CreateObject("WScript.Shell")\r\n' +
    'sh.Run ' + q(cmd) + ', 0, False\r\n';
}

// VBScript لتشغيل البرنامج نفسه مخفي: بياخد فولدر البرنامج كوسيط
function vbsStartApp() {
  return 'Set sh = CreateObject("WScript.Shell")\r\n' +
    'If WScript.Arguments.Count = 0 Then WScript.Quit 1\r\n' +
    'app = WScript.Arguments(0)\r\n' +
    'sh.CurrentDirectory = app\r\n' +
    'sh.Run """" & app & "\\START.bat""", 0, False\r\n';
}

function startUpdater(rootDir, staging, dataDir, opts) {
  const dir = path.join(dataDir, 'updates');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  const name = process.platform === 'win32' ? 'apply-update.bat' : 'apply-update.sh';
  const file = path.join(dir, name);
  const o = Object.assign({}, opts || {}, { updDir: dir, dataDir: (opts && opts.dataDir) || dataDir });
  fs.writeFileSync(file, updaterScript(rootDir, staging, o), 'utf8');
  if (process.platform === 'win32') {
    // ١) سكربت يفتح البرنامج نفسه مخفي  ٢) سكربت بيشغّل سكربت التحديث مخفي
    const startVbs = path.join(dir, 'start-hidden.vbs');
    const runVbs = path.join(dir, 'run-update.vbs');
    fs.writeFileSync(startVbs, vbsStartApp(), 'utf8');
    fs.writeFileSync(runVbs, vbsHidden('cmd.exe', '/c "' + file + '"'), 'utf8');
    // wscript هو اللي بيشغّل الـ bat — نافذة صفر، مفيش cmd بيبان للمستخدم
    const child = spawn('wscript.exe', [runVbs], { detached: true, stdio: 'ignore', windowsHide: true, cwd: dir });
    child.unref();
  } else {
    fs.chmodSync(file, 0o755);
    const child = spawn('bash', [file], { detached: true, stdio: 'ignore', cwd: dir });
    child.unref();
  }
  return file;
}

module.exports = { currentVersion, cmpVersion, check, stage, startUpdater, defaultUrl, parseInfo, __updaterScript: updaterScript, __vbsHidden: vbsHidden, __vbsStartApp: vbsStartApp, __downloadWithRetry: downloadWithRetry, __downloadSources: downloadSources, __versionSources: versionSources };
