'use strict';
const code128 = require('./code128');

// صفحات الطباعة: فاتورة ٨٠مم حرارية، فاتورة A4، وورق باركودات.
// 1.5.29: عرض الورق من الإعدادات — 80مم (عرض طباعة 72مم) أو 58مم (عرض طباعة 48مم)
// 1.5.35: الدالة كانت قبل 'use strict' — مكانها هنا
function paper(st) {
  const w = String((st || {}).paperWidth || '80').trim();
  if (w === '58') return { mm: 58, print: 48, fs: 10.5, amt: 19 };
  return { mm: 80, print: 72, fs: 11.5, amt: 26 };
}

function taxRate(sale) {
  const base = (sale.subtotal || 0) - (sale.discount || 0);
  if (!base || !sale.tax) return 0;
  return Math.round((sale.tax / base) * 1000) / 10;
}

function money(p) {
  const n = (Number(p) || 0) / 100;
  const out = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // عزل ثنائي الاتجاه: من غير كده السالب بيطلع «940.00-» في واجهة عربية
  return '\u2066' + out + '\u2069';
}
function dt(ts) {
  const d = String(ts || '');
  const raw = d.slice(0, 10), time = d.slice(11, 16);
  const p = raw.split('-');
  const date = p.length === 3 && p[0].length === 4 ? p[2] + '/' + p[1] + '/' + p[0] : raw;
  return { date, time };
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function cur(s) { return esc(s.currency || 'ج.م'); }
// اللوجو لو اتحفظ في الإعدادات
function logoTag(st, cls) {
  const f = String(st.storeLogo || '').trim();
  if (!f) return '';
  return '<img class="' + (cls || 'logo') + '" src="/img/' + encodeURIComponent(f) + '" alt="">';
}
// 1.5.29: فاتورة استبدال — توضّح القطع الراجعة والفرق المدفوع
function exchTag(sale, st, a4) {
  const r = sale && sale.ret;
  if (!r) return '';
  const diff = Number(sale.total) || 0;
  // 1.5.36: «الفرق المدفوع» هو اللي اتدفع وقت الاستبدال بس. التحصيل اللي بعد كده بيتسجل في
  // paid_later، وكان بيتحسب هنا «فرق مدفوع» لو أعدت طباعة فاتورة استبدال بعد ما العميل دفع جزء من الآجل
  const paid = Math.max(0, ((Number(sale.paid_cash) || 0) + (Number(sale.paid_card) || 0)) - (Number(sale.paid_later) || 0));
  const back = Number(r.refund) || 0;
  const items = (r.items || []).map(it => '<div class="exi">' +
    esc(it.name) + (it.size ? ' · ' + esc(it.size) : '') + ' <b dir="ltr">× ' + it.qty + '</b></div>').join('');
  const rows = [
    ['قيمة القطع الراجعة', money(r.total) + ' ' + cur(st)],
    ['قيمة القطع الجديدة', money(diff) + ' ' + cur(st)],
    paid > 0 ? ['الفرق المدفوع', money(paid) + ' ' + cur(st)] : null,
    back > 0 ? ['رجّعنا للعميل', money(back) + ' ' + cur(st)] : null
  ].filter(Boolean).map(x => '<div class="exr"><span>' + x[0] + '</span><b dir="ltr">' + x[1] + '</b></div>').join('');
  return '<div class="ex' + (a4 ? ' exa4' : '') + '">' +
    '<div class="exh">فاتورة استبدال — بدل فاتورة رقم ' + esc(r.sale_no) + '</div>' +
    (items ? '<div class="exl">القطع الراجعة:</div>' + items : '') +
    rows + '</div>';
}

// المدفوع والباقي
function payRows(sale, st, mode) {
  const total = Number(sale.total) || 0;
  const cash = Number(sale.paid_cash) || 0;
  const card = Number(sale.paid_card) || 0;
  const paid = cash + card;
  const due = Number(sale.due) || 0;
  const change = Number(sale.change) || Math.max(0, paid - total);
  // كل سطر دفع في صف لوحده بمسافة واضحة، والأرقام LTR عشان متتقلبش في الطباعة
  // 1.5.29: في A4 الصفوف جوه جدول فلازم <tr><td>، وفي الإيصال الحراري سطرين div
  const tr = mode === 'tr';
  const line = (label, val, cls) => tr
    ? '<tr class="payline' + (cls ? ' ' + cls : '') + '"><td class="pl">' + label + '</td>' +
      '<td class="l amt" dir="ltr">' + val + '</td></tr>'
    : '<div class="payline' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span>' +
      '<span class="amt" dir="ltr">' + val + '</span></div>';
  if (!paid && !due) return '';
  if (paid === total && !due) {
    return (card && cash ? line('مدفوع نقدي', money(cash)) + line('مدفوع فيزا', money(card)) : '');
  }
  return (cash ? line('مدفوع نقدي', money(cash)) : '') +
    (card ? line('مدفوع فيزا', money(card)) : '') +
    (due > 0 ? line('المتبقي على العميل (آجل)', money(due) + ' ' + cur(st), 'due') : '') +
    (change > 0 ? line('الفكة', money(change) + ' ' + cur(st), 'chg') : '');
}

const BASE = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Cairo,"Segoe UI",Tahoma,sans-serif;color:#000;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
table{width:100%;border-collapse:collapse}
`;

// ---------- ٨٠ مم ----------
function receipt80(sale, st) {
  const P = paper(st);
  const t = dt(sale.ts);
  const editedTag = Number(sale.edited) ? '<div class="ed">فاتورة معدّلة</div>' : '';
  const rows = sale.items.map(it => `
    <tr>
      <td class="nm">
        <div class="t">${esc(it.name)}</div>
        <div class="s">${esc([it.size, it.color].filter(Boolean).join(' · '))}</div>
        <div class="s"><span dir="ltr">${it.qty} × ${money(it.price)}</span></div>
        ${it.disc ? '<div class="s">خصم ' + money(it.disc) + '</div>' : ''}
      </td>
      <td class="amt">${money(it.price * it.qty - (it.disc || 0))}</td>
    </tr>`).join('');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>فاتورة ${sale.no}</title><style>${BASE}
@page{size:${P.mm}mm auto;margin:0}
body{width:${P.print}mm;margin:0 auto;padding:4mm 0 6mm;font-size:${P.fs}px;line-height:1.5;
  overflow-wrap:anywhere;word-break:break-word}
table{table-layout:fixed;width:100%}
.h{text-align:center;padding-bottom:3mm;border-bottom:1px dashed #000;margin-bottom:3mm}
.h .lg{height:14mm;max-width:60%;object-fit:contain;margin-bottom:1.5mm;filter:grayscale(1)}
.h b{display:block;font-size:16px;letter-spacing:.2px}
.h span{font-size:10px;display:block;margin-top:1mm}
.meta{display:flex;justify-content:space-between;font-size:10.5px;margin-bottom:2mm}
.ed{text-align:center;font-weight:800;font-size:10.5px;border:1px dashed #000;border-radius:2mm;padding:1mm 0;margin-bottom:2mm}
table td{vertical-align:top;padding:1.6mm 0;border-bottom:1px dotted #bbb}
.nm .t{font-weight:700}
.nm .s{font-size:10px;color:#333}
td.amt{text-align:left;font-weight:700;white-space:nowrap;direction:ltr;width:${P.amt}mm}
.tot{margin-top:3mm;padding-top:2mm;border-top:1px dashed #000}
.tot div{display:flex;justify-content:space-between;gap:4mm;padding:.8mm 0;font-size:11.5px}
.tot .payline .amt{white-space:nowrap;font-variant-numeric:tabular-nums}
.tot .payline span:first-child{overflow-wrap:anywhere}
.tot .g{font-size:15px;font-weight:800;padding-top:1.5mm;border-top:1px solid #000;margin-top:1mm}
.f{margin-top:4mm;text-align:center;font-size:10px;line-height:1.7;border-top:1px dashed #000;padding-top:3mm}
.ex{margin:2mm 0 3mm;border:1px dashed #000;border-radius:2mm;padding:2mm}
.ex .exh{font-weight:800;font-size:10.5px;margin-bottom:1mm}
.ex .exl{font-size:10px;color:#333}
.ex .exi{font-size:10.5px;padding:.4mm 0}
.ex .exr{display:flex;justify-content:space-between;font-size:10.5px;padding:.5mm 0}
.ex .exr b{font-variant-numeric:tabular-nums;white-space:nowrap}
.exa4{margin:4mm 0;padding:4mm;font-size:12px;border:1px solid #cdd6e2;border-radius:3mm;background:#fbfcfe}
.exa4 .exh{font-size:13.5px;margin-bottom:2mm}
.exa4 .exi{font-size:12.5px;padding:1mm 0}
.exa4 .exr{font-size:12.5px;padding:1mm 0;border-top:1px dotted #cdd6e2}
</style></head><body>
<div class="h">${logoTag(st, 'lg')}<b>${esc(st.storeName)}</b>
${st.storePhone ? '<span>' + esc(st.storePhone) + '</span>' : ''}
${st.storeAddr ? '<span>' + esc(st.storeAddr) + '</span>' : ''}
</div>
<div class="meta"><span>فاتورة رقم <b>${sale.no}</b></span><span>${t.date} · ${t.time}</span></div>
${editedTag}
${st.userName ? '<div class="meta"><span>الكاشير: ' + esc(st.userName) + '</span><span></span></div>' : ''}
${sale.customer ? '<div class="meta"><span>العميل: ' + esc(sale.customer) + '</span><span>' + esc(sale.payment) + '</span></div>' : '<div class="meta"><span>الدفع: ' + esc(sale.payment) + '</span><span></span></div>'}
${exchTag(sale, st)}
<table>${rows}</table>
<div class="tot">
  <div><span>الإجمالي الفرعي</span><span>${money(sale.subtotal)}</span></div>
  ${sale.discount ? '<div><span>خصم</span><span dir="ltr">−' + money(sale.discount) + '</span></div>' : ''}
  ${sale.tax ? '<div><span>ضريبة (' + taxRate(sale) + '%)</span><span>' + money(sale.tax) + '</span></div>' : ''}
  <div class="g"><span>الإجمالي</span><span>${money(sale.total)} ${cur(st)}</span></div>
  ${payRows(sale, st)}
</div>
<div class="f">شكرًا لزيارتكم<br>${esc(st.storeName)}${st.storePhone ? ' · ' + esc(st.storePhone) : ''}
${st.returnPolicy ? '<br>' + esc(st.returnPolicy) : ''}
${st.taxNumber ? '<br>رقم تسجيل ضريبي: ' + esc(st.taxNumber) : ''}</div>
</body></html>`;
}

// ---------- A4 ----------
function invoiceA4(sale, st) {
  const t = dt(sale.ts);
  const editedTag = Number(sale.edited) ? '<div class="ed">فاتورة معدّلة</div>' : '';
  const rows = sale.items.map((it, i) => `
    <tr>
      <td class="c">${i + 1}</td>
      <td>${esc(it.name)}${it.disc ? '<div style="font-size:11px;color:#555">خصم على الصنف ' + money(it.disc) + '</div>' : ''}</td>
      <td class="c">${esc([it.size, it.color].filter(Boolean).join(' / ') || '—')}</td>
      <td class="c">${it.qty}</td>
      <td class="l">${money(it.price)}</td>
      <td class="l b">${money(it.price * it.qty - (it.disc || 0))}</td>
    </tr>`).join('');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>فاتورة ${sale.no}</title><style>${BASE}
@page{size:A4;margin:16mm}
@media screen{html{background:#e9edf4}body{width:210mm;min-height:297mm;margin:0 auto;padding:16mm;background:#fff;box-shadow:0 2px 14px rgba(20,30,50,.16)}}
body{font-size:13px}
.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #16233a;padding-bottom:6mm}
.brand .lg{height:18mm;max-width:55mm;object-fit:contain;margin-bottom:2mm}
.brand b{font-size:24px;display:block;letter-spacing:.3px}
.brand span{display:block;color:#555;font-size:11.5px;margin-top:2mm;line-height:1.7}
.inv{text-align:left}
.inv b{font-size:19px;display:block}
.inv span{display:block;font-size:11.5px;color:#555;margin-top:1.5mm}
.inv .ed{display:inline-block;margin-top:2mm;font-weight:800;font-size:11.5px;color:#8a1f1f;border:1px dashed #8a1f1f;border-radius:2mm;padding:1mm 3mm}
.boxes{display:flex;gap:6mm;margin:7mm 0}
.box{flex:1;border:1px solid #d5dbe6;border-radius:3mm;padding:4mm}
.box em{display:block;font-style:normal;font-size:10px;color:#7a8699;letter-spacing:.6px;margin-bottom:1.5mm}
.box b{font-size:13px}
table th{background:#f1f4f9;font-size:11px;padding:3mm 2.5mm;text-align:right;border-bottom:1px solid #d5dbe6}
table td{padding:3mm 2.5mm;border-bottom:1px solid #e8ecf3}
td.c{text-align:center}td.l{text-align:left;direction:ltr}td.b{font-weight:700}
.payline td{padding:1.8mm 0;border:0;border-top:1px dashed #cdd6e2}
.payline .pl{padding-inline-end:6mm}
.payline .amt{font-variant-numeric:tabular-nums;white-space:nowrap;text-align:left}
.payline.due td{color:#8a5a12;font-weight:700}
.payline.chg td{color:#1c8a5a;font-weight:700}
.sum{display:flex;justify-content:flex-start;margin-top:6mm}
.sum table{width:92mm;table-layout:fixed}
.sum td{padding:2mm 0;border:0}
.sum td:first-child{padding-inline-end:6mm}
.sum tr.t td{border-top:2px solid #16233a;font-size:17px;font-weight:800;padding-top:3mm}
.foot{margin-top:14mm;border-top:1px solid #d5dbe6;padding-top:5mm;font-size:10.5px;color:#66707f;display:flex;justify-content:space-between}
</style></head><body>
<div class="top">
  <div class="brand">${logoTag(st, 'lg')}<b>${esc(st.storeName)}</b>
    <span>${esc(st.storeAddr || '')}${st.storePhone ? '<br>' + esc(st.storePhone) : ''}</span></div>
  <div class="inv"><b>فاتورة</b><span>رقم ${sale.no}</span><span>${t.date} · ${t.time}</span>${editedTag}</div>
</div>
<div class="boxes">
  <div class="box"><em>العميل</em><b>${esc(sale.customer || 'عميل نقدي')}</b></div>
  <div class="box"><em>طريقة الدفع</em><b>${esc(sale.payment)}</b></div>
  <div class="box"><em>عدد القطع</em><b>${sale.items.reduce((s, i) => s + i.qty, 0)}</b></div>
  <div class="box"><em>الكاشير</em><b>${esc(st.userName || '—')}</b></div>
</div>
<table>
  <thead><tr><th style="width:10mm;text-align:center">#</th><th>الصنف</th><th style="width:26mm;text-align:center">المقاس / اللون</th>
  <th style="width:16mm;text-align:center">الكمية</th><th style="width:26mm;text-align:left">السعر</th><th style="width:28mm;text-align:left">الإجمالي</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
${exchTag(sale, st, true)}
<div class="sum"><table>
  <tr><td>الإجمالي الفرعي</td><td class="l">${money(sale.subtotal)}</td></tr>
  ${sale.discount ? '<tr><td>خصم</td><td class="l">−' + money(sale.discount) + '</td></tr>' : ''}
  ${sale.tax ? '<tr><td>ضريبة (' + taxRate(sale) + '%)</td><td class="l">' + money(sale.tax) + '</td></tr>' : ''}
  <tr class="t"><td>الإجمالي</td><td class="l">${money(sale.total)} ${cur(st)}</td></tr>
  ${payRows(sale, st, 'tr')}
</table></div>
${sale.note ? '<div style="margin-top:8mm;font-size:12px;color:#444">ملاحظة: ' + esc(sale.note) + '</div>' : ''}
<div class="foot"><span>${esc(st.storeName)}${st.taxNumber ? ' · رقم ضريبي ' + esc(st.taxNumber) : ''}</span>
<span>${esc(st.returnPolicy || 'شكرًا لتعاملكم معنا')}</span></div>
</body></html>`;
}

// ---------- ورق باركودات (A4) ----------
function labels(list, st, opt) {
  opt = opt || {};
  const perRow = Number(opt.cols) || 3;
  // per = ملصق لكل قطعة
  if (opt.per) {
    // ملصق لكل قطعة: كود فريد لكل قطعة (كود المقاس + رقم القطعة)،
    // والمقاس اللي كميته صفر ميطبعش له ملصق أصلاً.
    const many = [];
    for (const v of list) {
      const n = Math.max(0, Number(v.qty) || 0);
      if (!n) continue;
      for (let i = 1; i <= n; i++) many.push(Object.assign({}, v, { code: v.code ? v.code + '-' + i : v.code, piece: i }));
    }
    list = many;
  }
  const cells = list.map(v => {
    const price = money(v.price);
    let svg = '';
    try { svg = code128.svg(v.code, { height: 34, unit: 0.30 }); } catch (e) { svg = ''; }
    return `<div class="lb">
      <div class="nm">${esc(v.name)}</div>
      <div class="mt">${esc([v.size, v.color].filter(Boolean).join(' · ') || '—')}</div>
      <div class="bc">${svg}</div>
      <div class="cd">${esc(v.code || '')}</div>
      <div class="pr">${price} ${cur(st)}</div>
    </div>`;
  }).join('');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>باركودات</title><style>${BASE}
@page{size:A4;margin:8mm}
body{font-size:11px}
.sheet{display:grid;grid-template-columns:repeat(${perRow},1fr);gap:3mm}
.lb{break-inside:avoid;page-break-inside:avoid;overflow:hidden}
@media print{.sheet{page-break-inside:auto}.lb{break-inside:avoid;page-break-inside:avoid}}
.lb{border:1px dashed #b9c2d0;border-radius:2mm;padding:2.5mm;text-align:center;height:38mm;
  display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden}
.lb .nm{font-weight:700;font-size:10.5px;line-height:1.3;max-height:7mm;overflow:hidden}
.lb .mt{font-size:9px;color:#555}
.lb .bc{width:100%;display:flex;justify-content:center}
.lb .bc svg{max-width:100%;height:16mm}
.lb .pr{font-weight:800;font-size:11px;direction:ltr}
.lb .cd{font-size:8.5px;color:#333;letter-spacing:.3px;direction:ltr;font-family:"Courier New",monospace}
</style></head><body><div class="sheet">${cells}</div></body></html>`;
}

// ---------- تقرير إقفال اليوم ----------
function closeReport(c, st, fmt) {
  const t = dt(c.ts);
  const a4 = fmt === 'a4';
  const P = paper(st);   // 1.5.35: تقرير الإقفال كان مثبّت على 80مم ومش بيحترم 58مم
  const diff = Number(c.diff) || 0;
  const row = (k, v, cls) => `<div class="cl ${cls || ''}"><span>${esc(k)}</span><b dir="ltr">${money(v)} ${cur(st)}</b></div>`;
  // 1.5.29: العدد بيتطبع رقم عادي مش مبلغ بفلوس
  const countRow = (k, n) => `<div class="cl"><span>${esc(k)}</span><b dir="ltr">${Number(n) || 0}</b></div>`;
  const body = `
  <div class="h">
    ${logoTag(st, 'lg')}
    <b>${esc(st.storeName || 'محل الملابس')}</b>
    <span>تقرير إقفال اليوم</span>
  </div>
  <div class="meta"><span>يوم <bdi dir="ltr">${esc(c.day)}</bdi></span><span>إقفال <bdi dir="ltr">${t.date} ${t.time}</bdi></span></div>
  ${row('رصيد افتتاحي', c.opening)}
  ${row('نقدي متوقع في الدرج', c.expected_cash, 'big')}
  ${row('نقدي عدّه المدير', c.actual_cash, 'big')}
  <div class="cl res ${diff === 0 ? 'ok' : (diff > 0 ? 'over' : 'short')}">
    <span>${diff === 0 ? 'مطابق — مفيش فرق' : (diff > 0 ? 'زيادة' : 'عجز')}</span>
    <b dir="ltr">${money(Math.abs(diff))} ${cur(st)}</b>
  </div>
  ${row('فيزا متوقعة', c.expected_card)}
  ${countRow('عدد الفواتير', c.invoices)}
  <div class="f">${esc(c.cashier || '')}${c.note ? ' — ' + esc(c.note) : ''}<br>${esc(st.storePhone || '')}</div>`;
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>إقفال ${esc(c.day)}</title><style>${BASE}
@page{size:${a4 ? 'A4' : P.mm + 'mm auto'};margin:${a4 ? '12mm' : '0'}}
body{width:${a4 ? 'auto' : P.print + 'mm'};margin:${a4 ? '0' : '0 auto'};padding:${a4 ? '0' : '4mm 0 6mm'};font-size:${a4 ? '13px' : P.fs + 'px'};line-height:1.6}
.h{text-align:center;padding-bottom:3mm;border-bottom:1px dashed #000;margin-bottom:3mm}
.h .lg{height:14mm;max-width:60%;object-fit:contain;margin-bottom:1.5mm;filter:grayscale(1)}
.h b{display:block;font-size:${a4 ? '20px' : '16px'}}
.h span{font-size:10px;display:block;margin-top:1mm}
${a4 ? '.wrap{max-width:170mm;margin:0 auto;padding-top:4mm}' : ''}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:4mm;font-size:10.5px;margin-bottom:3mm}
.meta span:last-child{text-align:left}
.cl{display:grid;grid-template-columns:1fr auto;gap:6mm;align-items:baseline;padding:1.6mm 0;border-bottom:1px dotted #bbb}
.cl b{white-space:nowrap;font-variant-numeric:tabular-nums}
.cl{grid-template-columns:1fr auto}
.cl.big{font-weight:800;font-size:${a4 ? '15px' : '12.5px'}}
.cl.res{margin-top:2mm;padding:2mm;border:1px dashed #000;border-radius:2mm;font-weight:800;font-size:${a4 ? '16px' : '13px'}}
.cl.res.ok{border-style:solid}
.f{margin-top:4mm;text-align:center;font-size:10px;border-top:1px dashed #000;padding-top:3mm}
</style></head><body><div class="wrap">${body}</div></body></html>`;
}

// ---------- استيكر صنف واحد (مقاسه من الإعدادات: افتراضي 40×30 مم) ----------
// الأولويات لو المساحة ضيقة: الاسم (سطر واحد مع …) + السعر + الباركود،
// والمقاس/اللون في سطر تحت لو فيه مساحة.
function stickerDims(st, opt) {
  opt = opt || {};
  const num = (v, d) => {
    const n = Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''));
    return isFinite(n) && n > 0 ? n : d;
  };
  const w = Math.max(20, Math.min(120, num(opt.w || (st || {}).stickerW, 40)));
  const h = Math.max(15, Math.min(120, num(opt.h || (st || {}).stickerH, 30)));
  return { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 };
}

// هل المقاس ده كفاية للباركود؟ عرض الوحدة أقل من 0.19 مم (1.5 نقطة على 203dpi) = الباركود مش مضمون
function stickerFit(v, st, opt) {
  const d = stickerDims(st, opt);
  const pad = d.w < 30 ? 0.8 : 1.2;
  const inner = d.w - pad * 2;
  let modules = 0;
  try { modules = code128.bits(v && v.code).total; } catch (e) { modules = 0; }
  if (!modules) return { ok: false, w: d.w, h: d.h, unit: 0, minW: d.w, modules: 0, reason: 'nobarcode' };
  const unit = inner / (modules + 20);
  const MIN_UNIT = 0.19;
  const minW = Math.round(((modules + 20) * MIN_UNIT + 2 * pad) * 10) / 10;
  return {
    ok: unit >= MIN_UNIT, w: d.w, h: d.h, unit: Math.round(unit * 1000) / 1000,
    minW: minW, modules: modules, reason: unit >= MIN_UNIT ? '' : 'small'
  };
}

function sticker(v, st, opt) {
  opt = opt || {};
  st = st || {};
  const d = stickerDims(st, opt);
  const W = d.w, H = d.h;
  const copies = Math.max(1, Math.min(200, Math.round(Number(opt.copies) || 1)));
  const pad = W < 35 ? 0.8 : 1.2;   // 1.5.32: حشو أقل على المقاسات الضيقة عشان الرقم يلاقي مكان
  const inner = W - pad * 2;

  // 1.5.32: رقم الكود تحت الباركود في كل المقاسات — الكاشير بيكتبه بإيده لو السكانر عطل.
  // الأولويات لو المساحة ضيقة: الاسم + السعر + الباركود + الرقم، والمقاس/اللون أول حاجة تتشال.
  const meta = [v.size, v.color].filter(Boolean).join(' · ');
  let showMeta = !!meta;
  let showCode = true;

  // الخطوط بتصغر لو الارتفاع قليل كمان (مش العرض بس) — عشان 50×25 يلاقي مكان للرقم
  const nameFs = Math.max(2.3, Math.min(4.2, Math.min(W / 11, H / 8)));
  const priceFs = Math.max(2.9, Math.min(5.2, Math.min(W / 9, H / 5.2)));
  const metaFs = Math.max(2.1, nameFs * 0.82);
  const codeFs = Math.max(2.0, Math.min(2.4, H / 13));   // ٢–٢.٤ مم ≈ ٥.٧–٦.٨ نقطة
  const gap = 0.45;
  const BC_OK = 9.5;    // ارتفاع باركود مريح
  const BC_MIN = 7;     // أقل ارتفاع لسه بيتقرا على 203dpi

  // الارتفاع المتاح للباركود = ارتفاع الاستيكر − الحشو − سطور النص والفواصل
  const budget = () => {
    const lines = ['name', 'price'].concat(showMeta ? ['meta'] : []).concat(['bc']).concat(showCode ? ['code'] : []);
    const h = { name: nameFs * 1.2, price: priceFs * 1.15, meta: metaFs * 1.2, code: codeFs * 1.3 };
    let used = (lines.length - 1) * gap;
    lines.forEach(k => { if (k !== 'bc') used += h[k]; });
    return H - pad * 2 - used;
  };

  let bcH = budget();
  if (bcH < BC_OK && showMeta) { showMeta = false; bcH = budget(); }   // المقاس/اللون أول حاجة تتشال
  // مفيش مكان خالص (زي 20×15): نسيب التحذير بتاع المقاس الصغير شغال زي ما هو
  if (bcH < BC_MIN && showCode) { showCode = false; bcH = budget(); }
  bcH = Math.max(6, Math.min(22, bcH));

  // الباركود بيتظبط على عرض الاستيكر بالظبط: الوحدة = المساحة ÷ (عدد الوحدات + هامش ١٠ وحدات من كل جنب)
  let svg = '';
  let note = '';
  try {
    if (!String(v.code == null ? '' : v.code).trim()) throw new Error('مفيش كود');
    const bits = code128.bits(v.code);
    const unit = Math.max(0.12, Math.min(0.55, inner / (bits.total + 20)));
    svg = code128.svg(v.code, { height: bcH, unit: unit, quiet: unit * 10, text: false });
  } catch (e) {
    note = '<div class="nb">مفيش باركود لهذا الصنف</div>';
  }

  const price = money(v.price);
  const one = `
  <div class="st">
    <div class="nm">${esc(v.name || '')}</div>
    <div class="pr">${price} ${cur(st)}</div>
    ${showMeta ? '<div class="mt">' + esc(meta) + '</div>' : ''}
    ${svg ? '<div class="bc">' + svg + '</div>' : note}
    ${showCode ? '<div class="cd' + (String(v.code || '').length > 14 ? ' long' : '') + '">' + esc(v.code || '') + '</div>' : ''}
  </div>`;
  const body = Array.from({ length: copies }, (_, i) =>
    one.replace('<div class="st">', '<div class="st"' + (i < copies - 1 ? ' style="page-break-after:always;break-after:page"' : '') + '>')
  ).join('');

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>استيكر ${esc(v.name || '')}</title><style>
@page{size:${W}mm ${H}mm;margin:0}
html,body{margin:0;padding:0;background:#fff}
.st{width:${W}mm;height:${H}mm;box-sizing:border-box;padding:${pad}mm;display:flex;flex-direction:column;
  align-items:center;justify-content:space-between;overflow:hidden;background:#fff;color:#000;
  font-family:"Segoe UI",Tahoma,Arial,sans-serif;text-align:center}
.nm{font-size:${nameFs}mm;font-weight:700;line-height:1.15;max-width:100%;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;direction:rtl}
.pr{font-size:${priceFs}mm;font-weight:800;line-height:1.1;direction:ltr;white-space:nowrap}
.mt{font-size:${metaFs}mm;line-height:1.15;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bc{width:100%;display:flex;justify-content:center;overflow:hidden}
.bc svg{display:block;max-width:100%}
.cd{font-size:${codeFs}mm;line-height:1.1;font-family:"Courier New",monospace;direction:ltr;letter-spacing:.2mm;
  max-width:100%;overflow:hidden;white-space:nowrap}
.cd.long{letter-spacing:0}
.nb{font-size:${metaFs}mm}
@media print{html,body{width:${W}mm}}
</style></head><body>${body}</body></html>`;
}

module.exports = { receipt80, invoiceA4, labels, sticker, stickerDims, stickerFit, money, closeReport };
