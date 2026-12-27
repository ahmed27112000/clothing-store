// مولّد باركود Code128-B كـ SVG — من غير أي مكتبة برّه.
'use strict';

const PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112'
];
const START_B = 104, STOP = 106;

function values(text) {
  const out = [];
  for (const ch of String(text)) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error('الباركود بيقبل حروف وأرقام إنجليزي بس');
    out.push(c - 32);
  }
  return out;
}

function bits(text) {
  const vals = values(text);
  let sum = START_B;
  vals.forEach((v, i) => { sum += v * (i + 1); });
  const check = sum % 103;
  const seq = [START_B].concat(vals, [check, STOP]);
  const bars = [];
  let x = 0;
  for (const v of seq) {
    const p = PATTERNS[v];
    if (!p) throw new Error('باركود غير صالح');
    for (let i = 0; i < p.length; i++) {
      const w = Number(p[i]);
      const isBar = i % 2 === 0;
      if (isBar) bars.push([x, w]);
      x += w;
    }
  }
  return { bars, total: x };
}

// SVG جاهز للطباعة: width بالمليمتر، height اختياري
function svg(text, opts) {
  opts = opts || {};
  const { bars, total } = bits(text);
  const h = opts.height || 46;
  const unit = opts.unit || 0.32;              // عرض الوحدة (مم) — 0.32 مم بيتقرا كويس
  const w = +(total * unit).toFixed(2);
  // 1.5.31: الهامش الأبيض (quiet zone) قابل للتظبيط — استيكر 40 مم مش بيتحمل 3 مم من كل جنب
  const quiet = opts.quiet === undefined || opts.quiet === null ? 3 : Math.max(0.4, Number(opts.quiet) || 0.4);
  let rects = '';
  for (const [x, bw] of bars) {
    rects += '<rect x="' + (quiet + x * unit).toFixed(2) + '" y="0" width="' + (bw * unit).toFixed(2) +
      '" height="' + h + '" fill="#000"/>';
  }
  // 1.5.33: الكود بيتكتب في SVG كنص — لازم يتعمله escape، وإلا كود فيه < أو & يخرّب الصفحة
  // (وكود فيه <script> كان بيتنفّذ لما حد يفتح /api/barcode.svg?code=... في المتصفح)
  const safe = String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = opts.text === false ? '' :
    '<text x="' + (quiet + w / 2).toFixed(2) + '" y="' + (h + 7) + '" text-anchor="middle" ' +
    'font-family="monospace" font-size="7" letter-spacing="1.6" fill="#000">' + safe + '</text>';
  const totalH = opts.text === false ? h : h + 10;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + (w + quiet * 2) + 'mm" height="' + totalH +
    'mm" viewBox="0 0 ' + (w + quiet * 2) + ' ' + totalH + '">' +
    '<rect width="100%" height="100%" fill="#fff"/>' + rects + label + '</svg>';
}

module.exports = { svg, bits };
