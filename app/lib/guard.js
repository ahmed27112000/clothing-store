// حارس الباب المحلي (1.5.33)
// البرنامج سيرفر على 127.0.0.1 — يعني أي صفحة مفتوحة في نفس المتصفح تقدر تبعت له طلبات.
// قبل كده مفيش أي فحص: موقع غريب كان يقدر يبعت POST ويحذف/يعدّل بيانات المحل،
// أو (بـ DNS rebinding) يقراها. الحارس بيرفض أي طلب مش جاي من نافذة البرنامج نفسها.
'use strict';

function hosts(port) {
  return new Set(['127.0.0.1:' + port, 'localhost:' + port, '[::1]:' + port]);
}
function origins(port) {
  return new Set(['http://127.0.0.1:' + port, 'http://localhost:' + port, 'http://[::1]:' + port]);
}
const MUTATING = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);
const MSG = 'الطلب ده مش جاي من نافذة البرنامج — اترفض.';

// بيرجع null لو الطلب سليم، أو { code, error, why } لو لازم يترفض
function check(req, port) {
  const method = String(req.method || 'GET').toUpperCase();
  // أي طلب تحضيري (CORS preflight) مرفوض: البرنامج مش بيسمح لأي موقع تاني يكلمه
  if (method === 'OPTIONS') return { code: 403, error: MSG, why: 'preflight' };

  // ١) اسم الجهاز لازم يكون الجهاز نفسه — بيمنع DNS rebinding
  const host = String(req.headers.host || '').toLowerCase();
  if (!hosts(port).has(host)) return { code: 403, error: MSG, why: 'host=' + host };

  // ٢) لو المتصفح بعت Origin (بيعته مع أي POST)، لازم يكون نافذة البرنامج
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin && !origins(port).has(origin)) return { code: 403, error: MSG, why: 'origin=' + origin };

  // ٣) Sec-Fetch-Site: cross-site معناه الطلب جاي من موقع تاني
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') {
    return { code: 403, error: MSG, why: 'site=' + site };
  }

  // ٤) أي عملية بتغيّر بيانات لازم تكون معاها بصمة الواجهة. الهيدر المخصص ده
  //    بيخلي المتصفح يعمل preflight لأي موقع تاني — والـ preflight مرفوض فوق.
  if (MUTATING.has(method)) {
    if (String(req.headers['x-cs-client'] || '') !== '1') return { code: 403, error: MSG, why: 'no-client-header' };
  }
  return null;
}

module.exports = { check, hosts, origins, MSG };
