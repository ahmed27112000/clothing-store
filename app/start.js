// نقطة التشغيل — START.bat بينادي على الملف ده.
// أي مشكلة بتتكتب بالعربي في data\last-start.log بدل ما النافذة تقفل بلا كلام.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const datadir = require('./lib/datadir');
// نفس مكان البيانات الثابت اللي السيرفر بيستخدمه — عشان اللوج ميتكتبش في فولدر قديم
const DATA = datadir.fixedDir();
const LOG = path.join(DATA, 'last-start.log');
const VERSION = (() => { try { return require('./package.json').version; } catch (e) { return '?'; } })();

function write(line) {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.appendFileSync(LOG, line + '\r\n', 'utf8');
  } catch (e) {}
}

write('');
write('------- تشغيل جديد ' + new Date().toLocaleString('ar-EG') + ' -------');
write('بدء التشغيل — إصدار ' + VERSION + ' — node ' + process.version + ' — ' + process.platform);

function explain(e) {
  const code = String((e && e.code) || '');
  const msg = String((e && e.message) || e || '');
  if (code === 'MODULE_NOT_FOUND' || /Cannot find module/i.test(msg)) {
    const m = msg.match(/Cannot find module '([^']+)'/i);
    return 'ملف أو مكتبة ناقصة: ' + (m ? m[1] : '؟') +
      ' — فك ضغط ملف البرنامج تاني كامل فوق الفولدر.';
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return 'الويندوز مانع البرنامج يقرا أو يكتب في: ' + (e && e.path ? e.path : 'فولدر البرنامج') +
      ' — انقل البرنامج لفولدر عادي على C: (مش Program Files) وشوف برنامج الحماية.';
  }
  if (code === 'EADDRINUSE') {
    return 'البرنامج شغال بالفعل في نافذة تانية. اقفلها وجرّب تاني.';
  }
  return 'البرنامج مش عارف يبدأ: ' + msg;
}

try {
  require('./server');
} catch (e) {
  const ar = explain(e);
  write('فشل التشغيل: ' + ar);
  write('تفاصيل تقنية: ' + ((e && e.stack) || e));
  console.error('');
  console.error('  ' + ar);
  console.error('');
  process.exit(4);
}
