// واجهة محل الملابس — كل حاجة بتتكلم مع الـ API المحلي.
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const S = {
  settings: {}, stats: null, products: [], cart: [],
  cat: '', q: '', view: 'sale', reportMode: 'day',
  countRows: [], lastSaleId: null, lastSaleNo: null, busy: false,
  pin: '', manager: true
};

/* ---------- البحث والفلترة (سيرفر) ---------- */
// كل شاشة ليها كلمة بحث لوحدها، وبتفضل زي ما هي لما تتنقل بين الشاشات
const QS = { sales: '', purchases: '', expenses: '', products: '', suppliers: '', counts: '', customers: '' };
let QKEY = null;          // الشاشة اللي اتكتب فيها بحث — عشان نرجّع التركيز بعد الرسم
function qBox(key, ph, style) {
  return '<input class="inp qinp" id="q-' + key + '" placeholder="' + ph + '" ' +
    'value="' + esc(QS[key] || '') + '" style="' + (style || 'max-width:300px') + '">';
}
function wireQ(key, run) {
  const el = document.getElementById('q-' + key);
  if (!el) return;
  let t = null;
  const go = () => {
    QS[key] = el.value.trim();
    QKEY = key;
    clearTimeout(t);
    t = setTimeout(() => run(), 180);
  };
  el.oninput = go;
  el.onchange = go;
  el.onkeydown = (e) => {
    if (e.key === 'Enter') { QS[key] = el.value.trim(); clearTimeout(t); QKEY = key; run(); }
  };
}
// بعد إعادة رسم الشاشة: رجّع المؤشر لخانة البحث عشان الكتابة تكمل عادي
function backToQ(key) {
  if (QKEY !== key) return;
  const el = document.getElementById('q-' + key);
  QKEY = null;
  if (!el) return;
  el.focus();
  try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {}
}
function qUrl(base, key, from, to) {
  const q = QS[key] || '';
  let u = base;
  if (from) u += (u.indexOf('?') < 0 ? '?' : '&') + 'from=' + encodeURIComponent(from);
  if (to) u += '&to=' + encodeURIComponent(to);
  if (q) u += '&q=' + encodeURIComponent(q) + '&all=1';   // البحث بيدوّر في كل التواريخ
  return u;
}

/* ---------- أدوات ---------- */
function money(p) {
  const n = (Number(p) || 0) / 100;
  const out = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // عزل ثنائي الاتجاه: من غير كده السالب بيطلع «940.00-» في واجهة عربية
  return '\u2066' + out + '\u2069';
}
// 1.5.35: الأرقام العربية-الهندية والفارسية بتتحول قبل الحساب (٥٠ = 50)
function latinDigits(v) {
  return String(v == null ? '' : v)
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
}
window.latinDigits = latinDigits;
function egpToP(v) {
  const n = Number(latinDigits(v).replace(/[^\d.-]/g, ''));
  return Math.round((isFinite(n) ? n : 0) * 100);
}
function pToEgp(p) { return ((Number(p) || 0) / 100).toFixed(2); }
// 1.5.18: صورة من مكتبة الصور (lib:نوع) — للأصناف التجريبية بس
function imgUrl(im) {
  const v = String(im || '');
  if (!v) return '';
  if (v.indexOf('lp:') === 0) return '/assets/lib/' + encodeURIComponent(v.slice(3)) + '.jpg';   // مكتبة 1.5.24
  if (v.indexOf('lib:') === 0) return '/assets/p/' + encodeURIComponent(v.slice(4)) + '.jpg';
  return '/img/' + encodeURIComponent(v);
}
// بحث عربي بسيط: بيتجاهل التشكيل والهمزات والتاء المربوطة
function arNorm(t) {
  return String(t || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/\s+/g, ' ')
    .trim().toLowerCase();
}
window.imgUrl = imgUrl;
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function cur() { return S.settings.currency || 'ج.م'; }
// جمع عربي بسيط: قطعة واحدة / قطعتين / ٣ قطع
function piecesWord(n) {
  n = Number(n) || 0;
  if (n === 1) return 'قطعة واحدة';
  if (n === 2) return 'قطعتين';
  if (n >= 3 && n <= 10) return n + ' قطع';
  return n + ' قطعة';
}

// وقت المحل المحلي — بيتحسب من ساعة الجهاز نفسه مش UTC
// تصغير الصورة قبل الرفع (بحد أقصى N بكسل في البُعد الأطول)
function readImageScaled(file, maxSide) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('مش قادر أقرا الصورة'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الملف ده مش صورة'));
      img.onload = () => {
        const side = Math.max(img.width, img.height);
        if (side <= maxSide) return resolve(fr.result);
        const k = maxSide / side;
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.86));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

function localNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
function localToday() { return localNow().slice(0, 10); }
function localYm() { return localNow().slice(0, 7); }

const OFFLINE_MSG = 'مش قادر أوصل لسيرفر البرنامج — اقفل البرنامج وشغّله تاني';
// 1.5.33: مفتاح فريد لكل عملية — لو الطلب اتبعت مرتين (دوسة زرار، أو نت قطع) السيرفر
// بيعرف إنه نفس العملية ومبيسجلهاش تاني
function newKey() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
async function api(method, path, body) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  headers['X-Local-Now'] = localNow();          // السيرفر بيحسب التواريخ بتوقيت المحل
  // 1.5.33: بصمة الواجهة — السيرفر بيرفض أي عملية جاية من غيرها (موقع تاني في نفس المتصفح)
  headers['X-CS-Client'] = '1';
  if (S.pin) headers['X-Manager-Pin'] = S.pin;  // وضع الكاشير: الأفعال الحساسة محتاجة رقم المدير
  let r;
  try {
    r = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    // الشبكة/السيرفر قافل: رسالة عربي مفهومة بدل «Failed to fetch»
    S.offline = true;
    if (typeof showOffline === 'function') showOffline();
    throw new Error(OFFLINE_MSG);
  }
  const txt = await r.text();
  let data = {};
  try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = { error: 'رد غير متوقع' }; }
  if (!r.ok) {
    if (r.status === 403) throw new Error(data.error || 'الحاجة دي للمدير بس — اضغط «دخول مدير» واكتب الرقم');
    throw new Error(data.error || ('حصل خطأ (' + r.status + ')'));
  }
  return data;
}

let toastTimer = null;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast on' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast' + (isErr ? ' err' : ''); }, isErr ? 4200 : 2600);
}

const ICON = (id) => '<svg><use href="#i-' + id + '"/></svg>';

function catIcon(cat) {
  const c = String(cat || '');
  if (/بنطل|جينز|شورت|سروال/.test(c)) return 'pants';
  if (/فستان|فساتين|سواريه|تونيك|جيبة|جيبات/.test(c)) return 'dress';
  if (/جاكيت|جواكت|بليزر|معطف|بالطو/.test(c)) return 'jacket';
  if (/بلوزة|بلوزات/.test(c)) return 'blouse';
  if (/كارديجان|تريكو|بلوفر|سويت|هودي/.test(c)) return 'cardigan';
  return 'shirt';
}

/* ---------- التشغيل ---------- */
// النافذة لازم تتكلم مع السيرفر بتاعها: بنتأكد بـ ping الأول، ولو مش قادرة نقول السبب بوضوح
function showBootFail(why) {
  let box = document.getElementById('bootFail');
  if (!box) {
    box = document.createElement('div');
    box.id = 'bootFail';
    document.body.appendChild(box);
  }
  box.innerHTML = '<div class="bf-card">' +
    '<h2>النافذة دي مش متوصلة بسيرفر البرنامج</h2>' +
    '<p>' + (why || 'مفيش رد من سيرفر البرنامج على الجهاز.') + '</p>' +
    '<p class="bf-hint">اقفل البرنامج من زرار «خروج» وشغّله تاني من START.bat. لو النافذة دي اتفتحت لوحدها، اقفلها.</p>' +
    '<div class="row" style="gap:8px"><button class="btn primary" id="bfRetry">حاول تاني</button>' +
    '<button class="btn ghost" id="bfClose">اقفل النافذة</button></div></div>';
  box.style.display = 'flex';
  document.getElementById('bfRetry').onclick = () => location.reload();
  document.getElementById('bfClose').onclick = () => { try { window.close(); } catch (e) {} };
}

async function checkServer() {
  try {
    const r = await fetch('/api/ping', { headers: { 'X-Local-Now': localNow() } });
    if (!r.ok) return 'السيرفر رد بخطأ (' + r.status + ') — يعني فيه نسخة تانية ماسكة المنفذ.';
    const j = await r.json();
    if (!j || j.app !== 'clothing-store') return 'الرد جه من حاجة تانية مش البرنامج.';
    // لو النافذة اتفتحت على نسخة تانية (بعد تحديث) بنقارن رقم العملية
    const first = sessionStorage.getItem('cs-server-pid');
    if (first && String(first) !== String(j.pid)) {
      return 'النافذة دي كانت متوصلة بنسخة قفلت — النسخة الجديدة شغالة في نافذة تانية. اقفل دي.';
    }
    sessionStorage.setItem('cs-server-pid', String(j.pid));
    return '';
  } catch (e) {
    return 'مفيش رد من سيرفر البرنامج — يمكن البرنامج بيتقفل أو النسخة القديمة لسه بتقفل.';
  }
}

async function boot() {
  const bad = await checkServer();
  if (bad) { showBootFail(bad); return; }
  try {
    const st = await api('GET', '/api/state');
    S.settings = st.settings; syncManagerFlag();
    S.stats = st.stats;
    S.version = st.version;
    if (typeof applyClockWarn === 'function') applyClockWarn(st.clock);
    if (st.updateFailed) showUpdateFailed(st.updateFailed);
    try { renderDataWarn(st.dataWarn); } catch (e) {}
    if (typeof applyExtWarn === 'function') {
      try {
        const eb = await api('GET', '/api/drives');
        applyExtWarn(eb && eb.state);
      } catch (e) {}
    }
    applySettingsToHeader(st.today);
    await loadCatsFull();      // أسماء + صور التصنيفات (الأيقونات) قبل رسم شاشة البيع
    await loadProducts();
    renderToday();
    try { await homeImportBox(); } catch (e) {}
    const h = String(location.hash || '').replace('#', '');
    switchView(RENDER[h] ? h : 'sale');
  } catch (e) {
    toast('البرنامج مش قادر يوصل للبيانات: ' + e.message, true);
  }
}

// مدير ولا كاشير؟ بيتحدد من الإعدادات اللي جاية من السيرفر (مش من الشاشة)
async function bootCats() { try { await loadCats(); } catch (e) {} }
window.bootCats = bootCats;

function syncManagerFlag() {
  if (S.pin) { S.manager = true; }
  else S.manager = String((S.settings || {}).lockMode || '0') !== '1';
  // الاسم والدور في الهيدر + الشاشات المسموحة للكاشير
  const role = document.getElementById('userRole');
  if (role) role.textContent = S.manager ? 'مدير' : 'كاشير';
  const nm = document.getElementById('userName');
  if (nm) nm.textContent = S.manager ? ((S.settings || {}).userName || 'مدير النظام') : 'كاشير المحل';
  if (typeof window.applyCashierUI === 'function') window.applyCashierUI();
}
window.syncManagerFlag = syncManagerFlag;

function applySettingsToHeader(today) {
  $('#storeName').textContent = S.settings.storeName || 'محل الملابس';
  const bl = $('#brandLogo');
  if (bl) {
    bl.innerHTML = S.settings.storeLogo
      ? '<img src="/img/' + encodeURIComponent(S.settings.storeLogo) + '" alt="">'
      : '<svg><use href="#i-hanger"/></svg>';
  }
  const d = today ? new Date(today + 'T12:00:00') : new Date();
  let label = '';
  try {
    label = d.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - 0x0660));
  } catch (e) {
    label = d.toLocaleDateString('en-GB');
  }
  $('#todayLabel').textContent = label;
  $('#todaySub').textContent = 'فاتورة جديدة';
  $('#countDate').textContent = label;
}

async function loadProducts() {
  const r = await api('GET', '/api/products' + (S.q ? '?q=' + encodeURIComponent(S.q) : ''));
  S.products = r.products;
  // 1.5.35: قايمة كاملة منفصلة — عشان البحث ميقصّش قايمة البديل في الاستبدال
  if (!S.q) S.productsAll = r.products;
  renderCats();
  renderGrid();
}

/* ---------- البيع ---------- */
function renderCats() {
  const cats = Array.from(new Set(S.products.map(p => (p.cat || '').trim()).filter(Boolean)));
  const box = $('#catChips');
  box.innerHTML = '<button class="chip ' + (S.cat === '' ? 'on' : '') + '" data-cat="">الكل</button>' +
    cats.map(c => '<button class="chip ' + (S.cat === c ? 'on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('');
  $$('#catChips .chip').forEach(b => b.onclick = () => {
    S.cat = b.dataset.cat;
    renderCats(); renderGrid();
  });
}

function renderGrid() {
  const list = S.products.filter(p => !S.cat || (p.cat || '') === S.cat);
  $('#pCount').textContent = list.length + ' صنف';
  if (!list.length) {
    $('#productGrid').innerHTML = '<div class="empty" style="grid-column:1/-1">مفيش أصناف لسه.<br>' +
      'روح لتبويب «الأصناف» واضغط «صنف جديد».</div>';
    return;
  }
  const lowN = Number(S.settings.lowStock) || 3;
  $('#productGrid').innerHTML = list.map(p => {
    const cls = p.qty <= 0 ? ' out' : '';
    const qcls = p.qty <= 0 ? ' zero' : (p.qty <= lowN ? ' low' : '');
    const sizes = p.variants.map(v =>
      '<i data-v="' + v.id + '" data-p="' + p.id + '" title="' + esc(v.color || '') + '">' +
      esc(v.size || '—') + '</i>').join('');
    return '<div class="card' + cls + '" data-p="' + p.id + '">' +
      '<div class="thumb' + (cardImg(p) ? '' : ' noimg') + '"><span class="qty' + qcls + '">' + p.qty + ' متاح</span>' +
      (cardImg(p) ? '<img src="' + cardImg(p) + '" alt="">' : '') + '</div>' +
      '<div class="nm">' + esc(p.name) + '</div>' +
      '<div class="meta"><div class="sizes">' + sizes + '</div>' +
      '<span class="price">' + money(p.price) + ' <small>' + cur() + '</small></span></div>' +
      '</div>';
  }).join('');

  $$('#productGrid .card').forEach(card => {
    card.onclick = (ev) => {
      const p = S.products.find(x => x.id === Number(card.dataset.p));
      if (!p) return;
      const chip = ev.target.closest('.sizes i');
      if (chip) {
        const v = p.variants.find(x => x.id === Number(chip.dataset.v));
        if (v) addToCart(p, v);
        return;
      }
      const avail = p.variants.find(v => v.qty > 0);
      if (!avail) return toast('«' + p.name + '» خلص من المخزون', true);
      addToCart(p, avail);
    };
  });
}

function addToCart(p, v) {
  if (v.qty <= 0) return toast('مقاس ' + (v.size || '') + ' خلص', true);
  const found = S.cart.find(l => l.variant_id === v.id);
  if (found) {
    if (found.qty + 1 > v.qty) return toast('المتاح من المقاس ده ' + v.qty + ' بس', true);
    found.qty += 1;
  } else {
    S.cart.push({
      variant_id: v.id, product_id: p.id, name: p.name, size: v.size, color: v.color,
      price: Number(v.price) || p.price, qty: 1, max: v.qty   // سعر المقاس لو موجود
    });
  }
  renderCart();
}

function renderCart() {
  const box = $('#cartLines');
  if (!S.cart.length) {
    box.innerHTML = '<div class="empty">الفاتورة فاضية<br>اضغط على صنف أو امسح الباركود</div>';
  } else {
    box.innerHTML = S.cart.map((l, i) =>
      '<div class="line">' +
        '<div class="t"><span>' + esc(l.name) + '</span><b>' + money(l.price * l.qty) + '</b></div>' +
        '<div class="s"><em>' + esc([l.size, l.color].filter(Boolean).join(' · ')) + ' × ' + money(l.price) + '</em>' +
        '<span class="step"><i data-i="' + i + '" data-d="-1">−</i><u>' + l.qty + '</u>' +
        '<i data-i="' + i + '" data-d="1">+</i><i data-i="' + i + '" data-d="del" title="حذف">×</i></span></div>' +
      '</div>').join('');
    $$('#cartLines .step i').forEach(b => b.onclick = () => {
      const i = Number(b.dataset.i), d = b.dataset.d;
      if (d === 'del') S.cart.splice(i, 1);
      else {
        const l = S.cart[i];
        const nq = l.qty + Number(d);
        if (nq <= 0) S.cart.splice(i, 1);
        else if (nq > l.max) return toast('المتاح ' + l.max + ' بس', true);
        else l.qty = nq;
      }
      renderCart();
    });
  }
  const sub = S.cart.reduce((s, l) => s + l.price * l.qty, 0);
  const disc = Math.min(sub, egpToP($('#discount').value));
  const pieces = S.cart.reduce((s, l) => s + l.qty, 0);
  $('#subtotal').textContent = money(sub);
  $('#total').textContent = money(sub - disc) + ' ' + cur();
  $('#cartMeta').textContent = pieces ? pieces + ' قطع' : '—';
  $('#btnSave').disabled = !S.cart.length;
  $('#btnSave').style.opacity = S.cart.length ? 1 : .45;
}

async function saveSale(print, payment) {
  if (!S.cart.length) return;
  const sub = S.cart.reduce((s, l) => s + l.price * l.qty, 0);
  const disc = Math.min(sub, egpToP($('#discount').value));
  try {
    const r = await api('POST', '/api/sales', {
      items: S.cart.map(l => ({ variant_id: l.variant_id, qty: l.qty, price: l.price })),
      discount: disc,
      customer: $('#customer').value.trim(),
      note: $('#saleNote').value.trim(),
      payment: payment || 'نقدي'
    });
    const sale = r.sale;
    S.cart = [];
    $('#discount').value = '0';
    $('#customer').value = '';
    $('#saleNote').value = '';
    renderCart();
    await loadProducts();
    await refreshStats();
    toast('تم حفظ الفاتورة رقم ' + sale.no);
    if (print) printNow('sale', sale.id, '80');
  } catch (e) {
    toast(e.message, true);
  }
}

// 1.5.30: لو فيه طابعة مختارة بنبعت الطباعة للسيرفر يبعتها مباشرة، وإلا (أو لو فشلت) نافذة الطباعة
async function printNow(kind, id, fmt) {
  const printer = String((S.settings || {}).printerName || '');
  if (printer) {
    try {
      const r = await api('POST', '/api/print', { kind, id, fmt, printer });
      if (r && r.ok && r.verified) { toast('الورقة وصلت للطابعة: ' + printer); return; }
      if (r && r.ok) { toast(r.note || ('اتبعتت للطابعة ' + printer + ' — لو مطلعتش اضغط إعادة طباعة')); return; }
      // 1.5.33: الطابعة مفصولة أو الورق خلص — بنقول السبب بدل «تم»
      toast((r && r.error) || 'الطباعة المباشرة فشلت — بنطبع من نافذة الطباعة', true);
    } catch (e) { toast('بنطبع من نافذة الطباعة'); }
  }
  const url = kind === 'sale' ? '/print/sale/' + id + '?fmt=' + (fmt || '80')
    : kind === 'close' ? '/print/close/' + id + '?fmt=' + (fmt || '80')
    : '/print/test?fmt=' + (fmt || '80');
  printDoc(url);
}
window.printNow = printNow;

// 1.5.31: استيكر باركود لصنف واحد — نفس مسار الطباعة (مباشرة لو فيه طابعة مختارة، وإلا نافذة ويندوز)
async function printSticker(vid, copies) {
  const printer = String((S.settings || {}).printerName || '');
  const n = Math.max(1, Math.min(200, Math.round(Number(copies) || 1)));
  if (printer) {
    try {
      const r = await api('POST', '/api/print', { kind: 'sticker', id: vid, copies: n, printer });
      if (r && r.ok && r.verified) { toast('الورقة وصلت للطابعة: ' + printer); return true; }
      if (r && r.ok) { toast(r.note || ('اتبعتت للطابعة ' + printer)); return true; }
      toast((r && r.error) || 'الطباعة المباشرة فشلت — بنطبع من نافذة الطباعة', true);
    } catch (e) { toast('بنطبع من نافذة الطباعة'); }
  }
  printDoc('/print/sticker/' + vid + '?copies=' + n);
  return true;
}
window.printSticker = printSticker;

// نافذة معاينة الاستيكر: المقاس/اللون + عدد النسخ + معاينة قبل الطباعة
async function openSticker(p) {
  if (!p) p = (S.products || [])[0];
  if (!p) { toast('مفيش أصناف', true); return; }
  const vs = (p.variants || []).filter(v => v && v.code);
  if (!vs.length) { toast('الصنف ده مفيهوش باركود', true); return; }
  const firstIn = Math.max(0, vs.findIndex(v => Number(v.qty) > 0));
  const num = (v, d) => Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || d;
  const stW = num((S.settings || {}).stickerW, 40);
  const stH = num((S.settings || {}).stickerH, 30);
  const px = (mm) => Math.round(mm * 3.7795);
  const k = Math.min(2.2, 250 / px(stW), 170 / px(stH));   // 1.5.31: المعاينة تبان كاملة جوّه النافذة
  const boxW = Math.round(px(stW) * k), boxH = Math.round(px(stH) * k);
  const sheet = $('#modalSheet');
  sheet.innerHTML = '<h3><span>' + ICON('barcode') + 'استيكر باركود — ' + esc(p.name) + '</span>' +
      '<button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
    '<div class="row" style="gap:10px;align-items:flex-end;flex-wrap:wrap">' +
      (vs.length > 1
        ? '<label class="datebox">المقاس / اللون <select class="inp" id="stkVar" style="min-width:200px">' +
            vs.map((v, i) => '<option value="' + v.id + '"' + (i === firstIn ? ' selected' : '') + '>' +
              esc([v.size, v.color].filter(Boolean).join(' / ') || '—') + ' · متاح ' + (Number(v.qty) || 0) + '</option>').join('') +
          '</select></label>'
        : '<div class="hint">' + esc([vs[0].size, vs[0].color].filter(Boolean).join(' / ') || '—') +
          ' · متاح ' + (Number(vs[0].qty) || 0) + '</div>') +
      '<label class="datebox">عدد النسخ <input class="inp" id="stkCopies" type="number" min="1" max="200" step="1" style="max-width:110px" value="' + Math.max(1, Number(vs[firstIn].qty) || 1) + '"></label>' +
      '<button class="btn primary" id="stkPrint">' + ICON('print') + 'طباعة</button>' +
    '</div>' +
    '<div class="hint" style="margin:10px 0 6px">معاينة مكبّرة — المقاس الحقيقي ' + stW + '×' + stH + ' مم</div>' +
    '<div style="width:' + boxW + 'px;height:' + boxH + 'px;overflow:hidden;border:1px solid #cdd6d1;border-radius:6px;background:#fff;margin:0 auto">' +
      '<iframe id="stkPrev" style="width:' + px(stW) + 'px;height:' + px(stH) + 'px;border:0;zoom:' + k.toFixed(3) + ';display:block" src="/print/sticker/' + vs[firstIn].id + '?copies=1"></iframe>' +
    '</div>' +
    '<div id="stkWarn" class="hint" style="display:none;margin-top:8px;color:#a33"></div>';
  openModal();
  ($('#mClose')||{}).onclick = closeModal;
  const sel = $('#stkVar'), cop = $('#stkCopies'), prev = $('#stkPrev');
  const sync = () => {
    const vid = sel ? Number(sel.value) : Number(vs[0].id);
    const v = vs.find(x => Number(x.id) === vid) || vs[0];
    if (prev) prev.src = '/print/sticker/' + v.id + '?copies=1';
    if (cop && sel) cop.value = String(Math.max(1, Number(v.qty) || 1));
  };
  // 1.5.31: لو المقاس صغير على باركود الصنف، بنقول للمستخدم قبل ما يطبع
  const checkFit = async () => {
    const warn = $('#stkWarn');
    if (!warn) return;
    const vid = sel ? Number(sel.value) : Number(vs[0].id);
    try {
      const r = await api('GET', '/api/sticker-info/' + vid + '?w=' + stW + '&h=' + stH);
      if (r && r.ok === false && r.reason === 'small') {
        warn.style.display = 'block';
        warn.textContent = 'المقاس ' + stW + '×' + stH + ' مم صغير على باركود الصنف ده — أقل عرض مضمون ' +
          r.minW + ' مم. كبّر «مقاس استيكر الباركود» في الإعدادات قبل الطباعة.';
      } else { warn.style.display = 'none'; warn.textContent = ''; }
    } catch (e) { warn.style.display = 'none'; }
  };
  if (sel) sel.onchange = sync;
  if (sel) sel.addEventListener('change', checkFit);
  checkFit();
  ($('#stkPrint')||{}).onclick = () => {
    const vid = sel ? Number(sel.value) : Number(vs[0].id);
    printSticker(vid, cop ? cop.value : 1);
  };
}
window.openSticker = openSticker;

function printDoc(url) {
  const f = $('#printFrame');
  // 1.5.33: لو الصفحة نفسها مجتش (خطأ في السيرفر)، مش بنفتح طباعة فاضية ونسكت
  let done = false;
  f.onload = () => {
    if (done) return;
    done = true;
    try {
      const d = f.contentDocument;
      if (!d || !d.body || !String(d.body.textContent || '').trim()) {
        toast('الفاتورة مش اتحمّلت للطباعة — جرّب تاني', true);
        return;
      }
      f.contentWindow.focus();
      f.contentWindow.print();
    } catch (e) { toast('مش قادر أفتح الطباعة', true); }
  };
  f.onerror = () => { done = true; toast('مش قادر أجهّز الطباعة — جرّب تاني', true); };
  f.src = url;
}

async function refreshStats() {
  const st = await api('GET', '/api/state');
  S.stats = st.stats;
  S.settings = st.settings; syncManagerFlag();
  applyClockWarn(st.clock);
  try { renderDataWarn(st.dataWarn); } catch (e) {}
  renderToday();
}

// الرئيسية: لو المكان الثابت فاضي وفيه بيانات محل على الجهاز — صندوق واضح في كارت الفاتورة
async function homeImportBox() {
  const box = document.getElementById('homeImport');
  if (!box) return;
  let info;
  try { info = await api('GET', '/api/data/info'); } catch (e) { box.innerHTML = ''; return; }
  const others = info.others || [];
  const empty = !(Number(info.invoices) > 0);
  if (!others.length || !empty) { box.innerHTML = ''; return; }
  const top = others[0];
  box.innerHTML = '<div class="home-import">' +
    '<b>لقيت بيانات محل على الجهاز فيها ' + top.invoices +
      (top.invoices === 1 ? ' فاتورة' : (top.invoices <= 10 ? ' فواتير' : ' فاتورة')) + '</b>' +
    '<div class="p">في <b dir="ltr" style="unicode-bidi:plaintext">' + esc(top.dir) + '</b> — المكان اللي البرنامج بيقرا منه دلوقتي فاضي.' +
    (others.length > 1 ? ' وفيه كمان ' + (others.length - 1) + ' نسخة تانية.' : '') +
    ' نسخة احتياطية بتتعمل الأول، وبعدين البيانات تتنقل ويقفل البرنامج، تفتحه تاني وتلاقيها.</div>' +
    '<button class="btn primary" id="homeImportGo">استوردها دلوقتي</button></div>';
  const go = document.getElementById('homeImportGo');
  if (go) go.onclick = async () => {
    if (!confirm('استيراد البيانات من:\n' + top.dir + '\n\nهعمل نسخة احتياطية من بياناتك الحالية الأول. نكمل؟')) return;
    try {
      await api('POST', '/api/data/import', { dir: top.dir });
      toast('تمام — البرنامج هيقفل عشان ينقل البيانات. افتحه تاني بعد ثانيتين.');
    } catch (e) { toast(e.message, true); }
  };
}
window.homeImportBox = homeImportBox;

// 1.5.33: تحذير البيانات — لو ملف البيانات كان تالف، أو البرنامج فاتح على قاعدة فاضية
// والنسخ فيها فواتير. بيظهر في شاشة البيع وبيفضل لحد ما المستخدم يقفله بنفسه.
function renderDataWarn(w) {
  const box = document.getElementById('dataWarn');
  if (!box) return;
  S.dataWarn = w || null;
  const rec = w && w.recovery;
  if (!rec && !(w && w.emptyDb)) { box.innerHTML = ''; return; }
  let head = '', body = '';
  if (rec) {
    head = 'ملف بيانات المحل كان تالف';
    body = 'الملف القديم اتحفظ زي ما هو في:<div dir="ltr" style="unicode-bidi:plaintext;margin:4px 0"><b>' + esc(rec.corrupt) + '</b></div>' +
      (rec.restored
        ? 'والبرنامج رجع أحدث نسخة سليمة: <b>' + esc(rec.restored) + '</b> — راجع آخر فواتير وتأكد إنها موجودة.'
        : '<b>ومفيش نسخة سليمة يرجع لها</b> — البرنامج فاتح على قاعدة جديدة. لو عندك نسخة على فلاشة، رجّعها من الإعدادات.');
  } else {
    head = 'البيانات اللي البرنامج شايفها فاضية';
    body = 'آخر نسخة احتياطية كان فيها <b>' + (w.backupInvoices || 0) + '</b> فاتورة، ودلوقتي مفيش ولا فاتورة ولا صنف. ' +
      'يمكن ملف البيانات اتمسح أو اتغيّر. راجع «مكان البيانات» في الإعدادات قبل ما تسجّل أي بيعة.';
  }
  box.innerHTML = '<div class="datawarn">' +
    '<b>' + head + '</b><div style="margin-top:4px;font-size:12.5px;line-height:1.9">' + body + '</div>' +
    '<div style="margin-top:8px"><button class="btn" id="dwOk">فهمت، اقفل التنبيه</button></div></div>';
  const ok = document.getElementById('dwOk');
  if (ok) ok.onclick = async () => {
    try { await api('POST', '/api/data/warn/dismiss'); } catch (e) {}
    box.innerHTML = '';
  };
}
window.renderDataWarn = renderDataWarn;

// رسالة واضحة لو التحديث فشل ورجعنا للنسخة القديمة
function showUpdateFailed(txt) {
  // مفيش شرايط فوق الشاشات — الرسالة بتظهر توست، وبتتسجل في «حول البرنامج»
  S.updateFailed = String(txt || '');
  try { toast(txt, true); } catch (e) {}
}
window.showUpdateFailed = showUpdateFailed;

// تنبيه النسخة الخارجية: سطر هادي جوه الإعدادات بس — مفيش شرايط فوق الشاشات
function extStaleText(st) {
  if (!st || !st.stale) return '';
  const days = (st.last && st.daysSince != null) ? st.daysSince : null;
  return days == null
    ? 'مفيش نسخة احتياطية خارجية لسه — وصّل الفلاشة واضغط «نسخة الآن»'
    : 'مفيش نسخة خارجية من ' + days + ' يوم — وصّل الفلاشة واضغط «نسخة الآن»';
}
function applyExtWarn(st) {
  S.extState = st || null;
  const el = document.getElementById('extStaleLine');
  if (!el) return;
  const sp = el.querySelector('span');
  const txt = extStaleText(st);
  if (sp && txt) sp.textContent = txt;   // لو مفيش تنبيه بيفضل سطر آخر نسخة زي ما هو
}
window.applyExtWarn = applyExtWarn;

// ساعة الجهاز: سطر هادي في الإعدادات بس (وفي تقرير اليوم لما يخصه)
function clockWarnText(c) {
  if (!c || !c.skewed) return '';
  const mins = Math.round((Number(c.skew) || 0) / 60);
  const human = mins >= 90 ? Math.round(mins / 60) + ' ساعة' : mins + ' دقيقة';
  return 'ساعة الكمبيوتر متأخرة عن آخر عملية — الفواتير بتتسجل بوقت البرنامج: ' + (c.floor || '') +
    ' (الساعة رجعت ' + human + ' لورا)';
}
function applyClockWarn(c) {
  S.clock = c || null;
  const el = document.getElementById('clockLine');
  if (!el) return;
  const txt = clockWarnText(c);
  el.style.display = txt ? '' : 'none';
  el.textContent = txt;
}
window.applyClockWarn = applyClockWarn;

function renderToday() {
  const s = S.stats;
  if (!s) return;
  const t = s.today;
  $('#todayBox').innerHTML =
    '<div><span>مبيعات النهاردة</span><b>' + money(s.salesToday) + '</b></div>' +
    '<div><span>عدد الفواتير</span><b>' + s.invoicesToday + '</b></div>' +
    '<div><span>القطع المباعة</span><b>' + s.piecesToday + '</b></div>' +
    // 1.5.29: الربح للمدير بس — الكاشير ميشوفش ربح ولا تكلفة في الرئيسية
    (!S.manager || s.profitToday === undefined || s.profitToday === null ? '' :
      '<div><span>صافي الربح</span><b>' + money(s.profitToday) + '</b></div>');
}

/* ---------- الأصناف ---------- */
async function renderProductsPane() {
  const full = (await api('GET', '/api/products')).products;
  S.products = full;                                  // الشاشة بتعتمد على القائمة الكاملة (البيع/المشتريات)
  const q = QS.products || '', st = S.prodState || '';
  const all = (q || st)
    ? (await api('GET', '/api/products?q=' + encodeURIComponent(q) + '&state=' + encodeURIComponent(st) +
        '&lowN=' + (Number(S.settings.lowStock) || 3))).products
    : full;
  const lowN0 = Number(S.settings.lowStock) || 3;
  const rows = all.map(p => {
    const lowN = Number(S.settings.lowStock) || 3;
    const pill = p.qty <= 0 ? '<span class="pill zero">خلص</span>'
      : (p.qty <= lowN ? '<span class="pill low">قليل</span>' : '<span class="pill">متاح</span>');
    return '<tr>' +
      '<td><b>' + esc(p.name) + '</b>' + (p.cat ? ' <span class="pill gray">' + esc(p.cat) + '</span>' : '') + '</td>' +
      '<td>' + p.variants.map(v => esc(v.size || '—') + (v.color ? ' / ' + esc(v.color) : '')).join('، ') + '</td>' +
      '<td class="c">' + p.qty + '</td>' +
      '<td class="c">' + pill + '</td>' +
      (S.manager ? '<td class="num">' + money(p.cost) + '</td>' : '') +
      '<td class="num">' + money(p.price) + '</td>' +
      (S.manager ? '<td class="c">' +
        '<button class="iconbtn" data-lbl="' + p.id + '" title="طباعة استيكر باركود">' + ICON('barcode') + '</button> ' +
        '<button class="iconbtn" data-edit="' + p.id + '" title="تعديل">' + ICON('edit') + '</button> ' +
        '<button class="iconbtn danger" data-del="' + p.id + '" title="حذف">' + ICON('trash') + '</button>' +
      '</td>' : '') + '</tr>';
  }).join('');

  const stOpts = [['', 'الكل'], ['in', 'متاح'], ['low', 'قليل'], ['out', 'خلص']]
    .map(([v, t]) => '<option value="' + v + '"' + (st === v ? ' selected' : '') + '>' + t + '</option>').join('');
  const pane = $('#productsPane');
  const pscroll = pane.scrollTop;
  // الشريط (بحث + فلتر) ثابت — البحث بيعيد رسم الجدول بس
  let pbody = pane.querySelector('#pb-products');
  if (!pbody) {
    pane.innerHTML =
      '<div class="bar2 stickybar">' +
        qBox('products', 'دوّر باسم الصنف أو الباركود') +
        '<label class="datebox">الحالة <select class="inp" id="prodState" style="min-width:120px">' + stOpts + '</select></label>' +
        '<div class="spacer"></div>' +
        (S.manager ? '<button class="btn ghost" id="btnRestoreProduct">' + ICON('refresh') + 'استرجاع صنف محذوف</button>' : '') + '</div>' +
      '<div id="pb-products"></div>';
    wireQ('products', renderProductsPane);
    const psel0 = $('#prodState');
    if (psel0) psel0.onchange = () => { S.prodState = psel0.value; QKEY = 'products'; renderProductsPane(); };
    pbody = pane.querySelector('#pb-products');
  }
  const cnt = $('#prodCount');
  pbody.innerHTML =
    '<div class="sumline" style="margin-bottom:10px">' + all.length + ' صنف' +
      ((q || st) ? ' · <b>نتيجة الفلترة</b> من ' + full.length : '') + '</div>' +
    '<div class="panel">' +
      '<table class="tbl"><thead><tr>' +
      '<th>الصنف</th><th>المقاسات / الألوان</th><th class="c">الكمية</th><th class="c">الحالة</th>' +
      (S.manager ? '<th class="c">سعر الشراء</th>' : '') + '<th class="c">سعر البيع</th>' +
      (S.manager ? '<th class="c">أدوات</th>' : '') +
    '</tr></thead><tbody>' + (rows || '<tr><td colspan="7" class="c" style="padding:26px;color:#6d7d74">' +
      ((q || st) ? 'مفيش أصناف بالفلتر ده' : 'مفيش أصناف لسه') + '</td></tr>') +
    '</tbody></table></div>';
  pane.scrollTop = pscroll;
  const psel = $('#prodState');
  if (psel && !psel.onchange) psel.onchange = () => { S.prodState = psel.value; QKEY = 'products'; renderProductsPane(); };

  const restoreBtn = $('#btnRestoreProduct');
  if (restoreBtn) restoreBtn.onclick = async () => {
    const list = (await api('GET', '/api/products/deleted')).products || [];
    if (!list.length) return toast('مفيش أصناف محذوفة');
    $('#modalSheet').innerHTML = '<h3><span>أصناف محذوفة</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<table class="tbl"><thead><tr><th>الصنف</th><th>التصنيف</th><th class="c">استرجاع</th></tr></thead><tbody>' +
      list.map(x => '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.cat || '—') + '</td>' +
        '<td class="c"><button class="btn" data-rest="' + x.id + '">' + ICON('refresh') + 'استرجاع</button></td></tr>').join('') +
      '</tbody></table>';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    $$('#modalSheet [data-rest]').forEach(b => b.onclick = async () => {
      await api('POST', '/api/products/' + b.dataset.rest + '/restore');
      toast('الصنف رجع بكود باركود جديد');
      closeModal();
      renderProductsPane();
      loadProducts();
    });
  };

  $$('#productsPane [data-lbl]').forEach(b => b.onclick = () => openSticker(all.find(p => p.id === Number(b.dataset.lbl))));
  $$('#productsPane [data-edit]').forEach(b => b.onclick = () => openProductForm(all.find(p => p.id === Number(b.dataset.edit))));
  $$('#productsPane [data-del]').forEach(b => b.onclick = async () => {
    const p = all.find(x => x.id === Number(b.dataset.del));
    if (!confirm('تحذف «' + p.name + '»؟ (البيانات القديمة في الفواتير هتفضل زي ما هي)')) return;
    try {
      await api('DELETE', '/api/products/' + p.id);
      toast('اتحذف');
    } catch (e) {
      // 1.5.33: الصنف فيه مخزون — الكميات مش هتختفي من غير ما المستخدم يقرر
      if (/فيه \d+ قطعة في المخزون/.test(String(e.message || ''))) {
        if (!confirm(e.message + '\n\nتحذفه بالكميات اللي فيه؟')) return;
        try {
          const r = await api('DELETE', '/api/products/' + p.id + '?force=1');
          toast('اتحذف' + (r && r.removedQty ? ' — ' + r.removedQty + ' قطعة اتشالت من المخزون' : ''));
        } catch (e2) { toast(e2.message, true); return; }
      } else { toast(e.message, true); return; }
    }
    renderProductsPane();
    loadProducts();
  });
}

async function openProductForm(p) {
  const isNew = p ? !(p.id) : true;      // جاي من الفورم نفسه من غير id = صنف جديد
  // 1.5.17: لو فيه مسودة من آخر مرة، بنرجّعها زي ما هي (إلا لو القيم جاية من الفورم نفسه)
  let draft = null;
  if (isNew) {
    draft = readDraft();
    if (draft && !(p && p.__fromForm)) p = draft;
  }
  const draftShown = !!(draft && !(p && p.__fromForm));
  p = p || { name: '', cat: '', cost: 0, price: 0, variants: [{ size: '', color: '', qty: 0 }] };
  // نقرا التصنيفات من السيرفر كل مرة — الكاش ممكن يكون فاضي وقت الإقلاع
  try { await loadCats(); } catch (e) {}
  const cats = S.cats || [];
  const sheet = $('#modalSheet');
  sheet.innerHTML =
    '<h3><span>' + (isNew ? 'صنف جديد' : 'تعديل صنف') + '</span>' +
      '<button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
    (draftShown
      ? '<div class="draftbar" id="fDraftBar">فيه مسودة محفوظة من آخر مرة — اللي كتبته رجع زي ما هو.' +
        '<button type="button" class="draftclr" id="fDraftClear">امسح المسودة وابدأ جديد</button></div>'
      : '') +
    '<div class="form">' +
      '<div class="full"><label class="lbl">اسم الصنف</label>' +
        '<input class="inp" id="fName" value="' + esc(p.name) + '" placeholder="مثال: قميص كلاسيك قطن"></div>' +
      '<div class="full"><label class="lbl">التصنيف</label>' +
        '<div class="row" style="gap:8px">' +
          ((S.cats || []).length
            ? '<select class="inp catsel" id="fCat">' +
                '<option value="">— من غير تصنيف —</option>' +
                (S.cats || []).map(c => '<option value="' + esc(c) + '"' + (c === p.cat ? ' selected' : '') + '>' +
                  esc(c) + '</option>').join('') +
              '</select>'
            : '<div class="catsel-empty" id="fCatEmpty">مفيش تصنيفات — اضغط «+ تصنيف جديد»</div>') +
          '<button class="btn ghost" id="fCatNew" type="button">+ تصنيف جديد</button>' +
        '</div></div>' +
      '<div><label class="lbl">سعر الشراء (' + cur() + ')</label>' +
        '<input class="inp" id="fCost" inputmode="decimal" placeholder="0.00" autocomplete="off" value="' + (Number(p.cost) ? pToEgp(p.cost) : '') + '"></div>' +
      '<div><label class="lbl">سعر البيع (' + cur() + ')</label>' +
        '<input class="inp" id="fPrice" inputmode="decimal" placeholder="0.00" autocomplete="off" value="' + (Number(p.price) ? pToEgp(p.price) : '') + '"></div>' +
      '<div class="full"><label class="lbl">صورة الصنف</label>' +
        '<div class="imgrow">' +
          '<div class="imgprev" id="fImgPrev">' + (p.image ? '<img src="' + imgUrl(p.image) + '" alt="">' : ICON('hanger')) + '</div>' +
          '<button class="btn" id="fImgPick">' + ICON('plus') + 'صورة من الجهاز</button>' +
          '<button class="btn ghost" id="fImgLib">' + ICON('tag') + 'من المكتبة</button>' +
          '<button class="btn ghost" id="fImgClear"' + (p.image ? '' : ' style="display:none"') + '>مسح الصورة</button>' +
          '<input type="file" id="fImgFile" accept="image/*" hidden>' +
        '</div>' +
        '<div class="hint">لو مفيش صورة، البرنامج بيحط صورة التصنيف تلقائي. صورة مربعة بخلفية بيضا بتطلع أحلى.</div></div>' +
    '</div>' +
    '<div style="margin-top:16px"><div class="row" style="margin-bottom:8px">' +
      '<label class="lbl" style="margin:0">المقاسات والكميات</label>' +
      '<div class="spacer"></div>' +
      '<button class="btn" id="fAddVar">' + ICON('plus') + 'مقاس</button></div>' +
      '<div class="varrow" style="font-size:10px;color:#6d7d74;font-weight:700">' +
        '<span>المقاس</span><span>اللون</span><span>الكمية</span>' +
        '<span>سعر المقاس (اختياري)</span><span>الباركود (يتولّد لو فاضي)</span><span></span></div>' +
      '<div id="varRows"></div>' +
      '<div class="hint">كل مقاس/لون ليه كود باركود خاص بيه — امسحه في شاشة البيع وهو يتحط في الفاتورة على طول.</div>' +
    '</div>' +
    '<div class="foot"><button class="btn primary" id="fSave">' + ICON('check') + 'حفظ الصنف</button>' +
      '<button class="btn ghost" id="fCancel">إلغاء</button></div>';

  function varRow(v) {
    const d = document.createElement('div');
    d.className = 'varrow';
    d.innerHTML = '<input class="inp" data-k="size" placeholder="M / 32" value="' + esc(v.size || '') + '">' +
      '<input class="inp" data-k="color" placeholder="أبيض" value="' + esc(v.color || '') + '">' +
      '<input class="inp" data-k="qty" inputmode="numeric" value="' + (v.qty || 0) + '">' +
      '<input class="inp" data-k="price" inputmode="decimal" placeholder="سعر الصنف" title="اتركه فاضي = سعر الصنف" value="' +
        (v.price ? (Number(v.price) / 100).toFixed(2) : '') + '">' +
      '<input class="inp" data-k="code" placeholder="—" value="' + esc(v.code || '') + '" ' + (v.id ? '' : '') + '>' +
      '<button class="iconbtn danger" data-rm>' + ICON('x') + '</button>';
    d.dataset.vid = v.id || '';
    d.querySelector('[data-rm]').onclick = () => d.remove();
    return d;
  }
  const rows = $('#varRows');
  (p.variants && p.variants.length ? p.variants : [{ size: '', color: '', qty: 0 }]).forEach(v => rows.appendChild(varRow(v)));

  // إضافة تصنيف من جوه الفورم: بناخد صورة الفورم الأول، نضيف التصنيف، ونرجّع الفورم زي ما هو
  ($('#fCatNew')||{}).onclick = (e) => {
    if (e && e.currentTarget) e.currentTarget.blur();
    const keep = readProductForm();
    openNewCategory('product', async (name) => {
      await loadCats();
      if (keep.cat) keep.cat = name; else keep.cat = name;
      openProductForm(Object.assign({}, keep, { __fromForm: true, cat: name }));
      toast('التصنيف اتضاف واتختار — كمّل بيانات الصنف');
    });
  };
  ($('#fAddVar')||{}).onclick = (e) => { if (e && e.currentTarget) e.currentTarget.blur(); rows.appendChild(varRow({ size: '', color: '', qty: 0 })); };
  ($('#mClose')||{}).onclick = closeModal;
  ($('#fCancel')||{}).onclick = closeModal;

  // صورة الصنف: رفعها بيستخدم نفس endpoint اللوجو
  let curImg = p.image || '';
  const setPrev = () => {
    $('#fImgPrev').innerHTML = curImg
      ? '<img src="' + esc(imgUrl(curImg)) + '" alt="">'   // 1.5.35: imgUrl بيفرّق بين صورة مرفوعة وصورة مكتبة
      : ICON('hanger');
    $('#fImgClear').style.display = curImg ? '' : 'none';
  };
  ($('#fImgPick')||{}).onclick = () => $('#fImgFile').click();
  // 1.5.23: اختيار صورة الصنف من مكتبة الصور الجاهزة
  const libBtn = $('#fImgLib');
  if (libBtn) libBtn.onclick = () => {
    const cur = readProductForm();
    const LIB = (window.LIB_PHOTOS || []);
    const libCard = (it) =>
      '<button type="button" class="libopt' + (curImg === 'lp:' + it.f ? ' on' : '') + '" data-lib="' + esc(it.f) + '" title="' + esc(it.n) + '">' +
        '<img src="/assets/lib/' + encodeURIComponent(it.f) + '.jpg" alt="' + esc(it.n) + '" loading="lazy">' +
        '<span>' + esc(it.n) + '</span></button>';
    $('#modalSheet').innerHTML =
      '<h3><span>مكتبة صور الأصناف <small class="sub">' + LIB.length + ' صورة</small></span>' +
        '<button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody">' +
        '<div class="libsearch"><input class="inp" id="libQ" placeholder="دوّر: جاكيت، تيشيرت، فستان…" autocomplete="off">' +
          '<span class="hint" id="libCount"></span></div>' +
        '<div class="libgrid" id="libGrid">' + LIB.map(libCard).join('') + '</div>' +
        '<div class="hint" id="libEmpty" style="display:none;padding:14px 0">مفيش صورة بالاسم ده — جرّب كلمة تانية.</div>' +
      '</div>' +
      '<div class="foot"><button class="btn ghost" id="libBack">رجوع</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    const paint = (q) => {
      const nq = arNorm(q);
      const list = !nq ? LIB : LIB.filter(it => arNorm(it.n).indexOf(nq) >= 0);
      const g = $('#libGrid');
      if (g) g.innerHTML = list.map(libCard).join('');
      const em = $('#libEmpty');
      if (em) em.style.display = list.length ? 'none' : '';
      const c = $('#libCount');
      if (c) c.textContent = list.length + ' صورة';
      bind();
    };
    const bind = () => {
      $$('#libGrid [data-lib]').forEach(b => b.onclick = () => {
        const keep = Object.assign({}, cur);     // قيم الفورم اللي كانت قبل ما نفتح المكتبة
        keep.image = 'lp:' + b.dataset.lib;
        closeModal();
        openProductForm(Object.assign({}, keep, { __fromForm: true }));
        toast('الصورة اتاختارت — دوس «حفظ الصنف»');
      });
    };
    bind();
    const qEl = $('#libQ');
    if (qEl) {
      qEl.oninput = () => paint(qEl.value);
      setTimeout(() => { try { qEl.focus(); } catch (e) {} }, 60);
    }
    paint('');
    ($('#mClose')||{}).onclick = () => { closeModal(); };
    ($('#libBack')||{}).onclick = () => { const keep = cur; closeModal(); openProductForm(Object.assign({}, keep, { __fromForm: true })); };
  };
  ($('#fImgFile')||{}).onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) return toast('الصورة أكبر من ٤ ميجا — اختار صورة أصغر', true);
    try {
      const dataUrl = await readImageScaled(file, 900);
      const up = await api('POST', '/api/upload', { dataUrl });
      curImg = up.image;
      setPrev();
      toast('الصورة اتظبطت — دوس «حفظ الصنف»');
    } catch (err) { toast(err.message, true); }
  };
  ($('#fImgClear')||{}).onclick = () => { curImg = ''; setPrev(); toast('الصورة اتشالت — دوس «حفظ الصنف»'); };
  // بنقرا اللي المستخدم كتبه في الفورم (عشان يفضل زي ما هو لو أضاف تصنيف في النص)
  window.readProductForm = function () {
    const vs = Array.from(rows.children).map(d => ({
      id: d.dataset.vid ? Number(d.dataset.vid) : undefined,
      size: d.querySelector('[data-k=size]').value.trim(),
      color: d.querySelector('[data-k=color]').value.trim(),
      qty: Number(latinDigits(d.querySelector('[data-k=qty]').value)) || 0,
      price: d.querySelector('[data-k=price]').value.trim() === '' ? '' : egpToP(d.querySelector('[data-k=price]').value),
      code: d.querySelector('[data-k=code]').value.trim()
    }));
    return {
      id: p.id, name: $('#fName') ? $('#fName').value : '',
      cat: $('#fCat') ? $('#fCat').value : '',
      cost: egpToP($('#fCost') ? $('#fCost').value : ''),
      price: egpToP($('#fPrice') ? $('#fPrice').value : ''),
      image: curImg,
      variants: vs.length ? vs : [{ size: '', color: '', qty: 0 }]
    };
  };

  ($('#fSave')||{}).onclick = async () => {
    const variants = Array.from(rows.children).map(d => ({
      id: d.dataset.vid ? Number(d.dataset.vid) : undefined,
      size: d.querySelector('[data-k=size]').value.trim(),
      color: d.querySelector('[data-k=color]').value.trim(),
      qty: Number(latinDigits(d.querySelector('[data-k=qty]').value)) || 0,
      price: d.querySelector('[data-k=price]').value.trim() === '' ? '' : egpToP(d.querySelector('[data-k=price]').value),
      code: d.querySelector('[data-k=code]').value.trim()
    })).filter(v => v.size || v.color || v.qty || v.code);
    if (!variants.length) variants.push({ size: '', color: '', qty: 0 });
    if (S.prodBusy) return;
    S.prodBusy = true;
    const payload = {
      id: p.id, name: $('#fName').value, cat: $('#fCat').value,
      cost: egpToP($('#fCost').value), price: egpToP($('#fPrice').value), variants,
      image: curImg,
      client_id: p.id ? undefined : (S.prodKey || (S.prodKey = newKey()))
    };
    try {
      try {
        await api('POST', '/api/products', payload);
      } catch (e1) {
        // 1.5.33: مقاس فيه مخزون اتشال من الفورم — بنسأل قبل ما الكمية تضيع
        if (/مش هينفع يتشال من الصنف/.test(String(e1.message || '')) &&
            confirm(e1.message + '\n\nتحفظ برضه وتسجّل الكميات دي كعجز؟')) {
          await api('POST', '/api/products', Object.assign({}, payload, { allowRemoveStock: true }));
        } else { throw e1; }
      }
      S.prodKey = '';
      clearDraft();                      // 1.5.17: بعد الحفظ الناجح المسودة بتتمسح
      window.__draftTick = null;
      closeModal();
      toast('اتحفظ');
      renderProductsPane();
      loadProducts();
      // 1.5.25: صور الأصناف والتصنيفات تتحدّث على طول (من غير ريلود)
      try { await loadCatsFull(); } catch (e) {}
      try { renderCats(); renderGrid(); } catch (e) {}
      refreshStats();
    } catch (e) { toast(e.message, true); }
    finally { S.prodBusy = false; }
  };

  // 1.5.17: مسودة تلقائية — أي كتابة في الفورم بتتحفظ، وبترجع لو الفورم اتقفل أو الصفحة اتعملها refresh
  let draftT = null;
  window.__draftTick = () => {
    clearTimeout(draftT);
    draftT = setTimeout(() => {
      try {
        const d = readProductForm();
        const empty = !String(d.name || '').trim() && !String(d.cat || '').trim() &&
          !d.cost && !d.price && !d.image &&
          !(d.variants || []).some(v => v.size || v.color || v.qty || v.code);
        if (empty) clearDraft(); else saveDraft(d);
      } catch (e) {}
    }, 300);
  };
  if ($('#fDraftClear')) ($('#fDraftClear')||{}).onclick = () => {
    clearDraft();
    window.__draftTick = null;
    if ($('#fDraftBar')) $('#fDraftBar').remove();
    openProductForm(null);
    toast('المسودة اتمسحت');
  };
  openModal();
}

function openModal() {
  const sh = $('#modalSheet');
  if (sh) sh.scrollTop = 0;              // 1.5.17: النافذة تفتح من أولها، مش متزحلقة من آخر مرة
  const md = $('#modal');
  if (md) md.scrollTop = 0;
  md.classList.remove('hidden');
}
let modalPending = null;                 // لو نافذة تأكيد مفتوحة، بنرجّع «لأ» لما تتقفل بأي طريقة
function closeModal() {
  window.__draftTick = null;               // 1.5.17: مفيش تتبع مسودة والفورم مقفول
  $('#modal').classList.add('hidden');
  $('#modalSheet').className = 'sheet';
  $('#modalSheet').innerHTML = '';
  const f = modalPending;
  modalPending = null;
  if (f) { try { f(false); } catch (e) {} }
}

/* ---------- المصاريف ---------- */
async function renderExpenses() {
  try { await loadCats(); } catch (e) {}
  const today = S.expDate || localToday();
  S.expDate = today;
  const ym = today.slice(0, 7);
  const exPane = $('#expensesPane');
  const exScroll = exPane ? exPane.scrollTop : 0;
  const [dayList, monthRep] = await Promise.all([
    api('GET', qUrl('/api/expenses', 'expenses', today, today)),
    api('GET', '/api/reports/month?ym=' + ym)
  ]);
  const rent = Number(S.settings.rent) || 0;
  const todayTotal = dayList.expenses.reduce((s, e) => s + e.amount, 0);
  const rows = dayList.expenses.map(e =>
    '<tr><td>' + esc(e.cat || 'عام') + '</td><td>' + esc(e.note || '—') + '</td>' +
    '<td class="num">' + money(e.amount) + '</td>' +
    '<td class="c"><button class="iconbtn danger" data-del="' + e.id + '">' + ICON('trash') + '</button></td></tr>').join('');

  const exBar =
    '<div class="bar2 stickybar"><label class="datebox">مصاريف يوم <input type="date" id="expDate" value="' + today + '"></label>' +
      '<button class="btn ghost" id="expToday">النهاردة</button>' +
      qBox('expenses', 'دوّر بالبند أو الملاحظة') +
      '</div>';
  const exBody =
    '<div class="kpis">' +
      '<div class="kpi gold"><span>مصاريف اليوم</span><b>' + money(todayTotal) + '</b><small>الشهر كله: ' + money(monthRep.expenses) + '</small></div>' +
      '<div class="kpi"><span>الإيجار الشهري</span><b>' + money(rent) + '</b><small>بيتوزع على أيام الشهر</small></div>' +
      '<div class="kpi"><span>نصيب اليوم من الإيجار</span><b>' + money(rent ? Math.round(rent / new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate()) : 0) + '</b></div>' +
    '</div>' +
    '<div class="panel"><h4>سجّل مصروف</h4>' +
      '<div class="form">' +
        '<div><label class="lbl">البند</label>' +
          '<div class="row" style="gap:8px">' +
            ((S.catsExp || []).length
              ? '<select class="inp catsel" id="exCat">' +
                  (S.catsExp || []).map(c => '<option value="' + esc(c) + '"' +
                    ((S.expCatSel || '') === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('') +
                '</select>'
              : '<div class="catsel-empty" id="exCatEmpty">مفيش بنود — اضغط «+ بند جديد»</div>') +
            '<button class="btn ghost" id="exCatNew" type="button">+ بند جديد</button>' +
          '</div></div>' +
        '<div><label class="lbl">المبلغ (' + cur() + ')</label><input class="inp" id="exAmt" inputmode="decimal" placeholder="0.00"></div>' +
        '<div class="full"><label class="lbl">ملاحظة (اختياري)</label><input class="inp" id="exNote" placeholder="فاتورة كهربا شهر ديسمبر"></div>' +
      '</div>' +
      '<div style="margin-top:12px"><button class="btn primary" id="exSave">' + ICON('plus') + 'تسجيل المصروف</button></div>' +
    '</div>' +
    '<div class="panel"><h4>' + (QS.expenses ? 'نتيجة البحث <small>' + dayList.expenses.length + ' مصروف</small>' : 'مصاريف اليوم <small>' + today + '</small>') + '</h4>' +
      '<table class="tbl"><thead><tr><th>البند</th><th>ملاحظة</th><th class="c">المبلغ</th><th class="c"></th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="4" class="c" style="padding:22px;color:#6d7d74">' +
        (QS.expenses ? 'مفيش مصاريف بالبحث ده' : 'مفيش مصاريف النهاردة') + '</td></tr>') +
      '</tbody></table></div>';
  // شريط البحث والـKPI ثابتين — البحث بيعيد رسم القايمة بس
  exPane.innerHTML = exBar + '<div id="pb-expenses">' + exBody + '</div>';
  exPane.scrollTop = exScroll;

  // 1.5.28: اختيار البند بيفضل محفوظ بعد أي إعادة رسم (كان بيرجع لأول بند)
  const exCatEl = $('#exCat');
  if (exCatEl) {
    if (!S.expCatSel || (S.catsExp || []).indexOf(S.expCatSel) < 0) S.expCatSel = exCatEl.value || (S.catsExp || [])[0] || '';
    exCatEl.value = S.expCatSel;
    exCatEl.onchange = () => { S.expCatSel = exCatEl.value; };
  }
  ($('#expDate')||{}).onchange = (e) => { S.expDate = e.target.value || localToday(); renderExpenses(); };
  ($('#expToday')||{}).onclick = () => { S.expDate = localToday(); renderExpenses(); };
  wireQ('expenses', renderExpenses);
  const exNew = $('#exCatNew');
  if (exNew) exNew.onclick = () => {
    // بنحفظ اللي المستخدم كتبه قبل ما نضيف البند
    const keepAmt = $('#exAmt') ? $('#exAmt').value : '';
    const keepNote = $('#exNote') ? $('#exNote').value : '';
    openNewCategory('expense', async (name) => {
      closeModal();                       // نافذة البند تقفل بعد الحفظ
      await loadCats();
      // 1.5.28: البند الجديد لازم يتحدد فعلًا — قبل كده الرسم التالي كان بيرجّع أول بند
      S.expCatSel = name;
      await renderExpenses();
      const a = $('#exAmt'), n = $('#exNote'), c = $('#exCat');
      if (a) a.value = keepAmt;
      if (n) n.value = keepNote;
      if (c) { c.value = name; S.expCatSel = c.value || name; }
      toast('البند اتضاف واتختار: ' + name);
    });
  };
  ($('#exSave')||{}).onclick = async () => {
    if (S.expBusy) return;
    S.expBusy = true;
    const key = S.expKey || (S.expKey = newKey());
    try {
      // 1.5.33: لو مفيش بنود مصاريف لسه، الخانة دي مش موجودة — كان الزرار بيقع
      // برسالة خطأ إنجليزي ومبيسجلش حاجة. دلوقتي بيرجع لبند «عام».
      await api('POST', '/api/expenses', {
        cat: ($('#exCat') ? $('#exCat').value.trim() : '') || 'عام',
        amount: egpToP($('#exAmt').value),
        note: $('#exNote').value.trim(),
        ts: (S.expDate || localToday()) + ' ' + localNow().slice(11),   // المصروف بيتسجل على اليوم اللي مختاره
        client_id: key
      });
      S.expKey = '';
      toast('اتسجل');
      renderExpenses();
      refreshStats();
    } catch (e) { toast(e.message, true); }
    finally { S.expBusy = false; }
  };
  $$('#expensesPane [data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('تحذف المصروف ده؟')) return;
    await api('DELETE', '/api/expenses/' + b.dataset.del);
    renderExpenses();
    refreshStats();
  });
}

/* ---------- الجرد ---------- */
async function renderCount() {
  const r = await api('GET', '/api/stock');
  S.countRows = r.items;
  if (!S.manager) {
    $('#countPane').innerHTML = '<div class="empty">الجرد للمدير بس — دوس «دخول مدير» فوق واكتب رقم المدير.</div>';
    return;
  }
  const cScroll = $('#countPane') ? $('#countPane').scrollTop : 0;
  const hist = (await api('GET', '/api/counts' + (QS.counts ? '?q=' + encodeURIComponent(QS.counts) : ''))).counts;
  const rows = r.items.map(v =>
    '<tr data-v="' + v.id + '">' +
      '<td><b title="' + esc(v.name) + '">' + esc(v.name) + '</b></td>' +
      '<td>' + esc(v.size || '—') + '</td><td>' + esc(v.color || '—') + '</td>' +
      '<td class="c exp">' + v.qty + '</td>' +
      '<td class="c"><input class="inp act" style="height:32px;width:74px;text-align:center" inputmode="numeric" value="" placeholder="' + v.qty + '"></td>' +
      '<td class="c diff">—</td>' +
    '</tr>').join('');

  $('#countPane').innerHTML =
    '<div class="panel"><h4>عدّ الكميات الفعلية <small>غيّر الرقم لو مختلف عن المتوقع — والسطر اللي مفيش فرق مش هيتسجل</small></h4>' +
      '<div class="row" style="margin-bottom:10px"><input class="inp" id="countSearch" placeholder="دوّر على صنف أو مقاس…" style="max-width:320px">' +
        '<span class="hint" id="countFilterInfo"></span></div>' +
      '<table class="tbl"><thead><tr><th>الصنف</th><th>المقاس</th><th>اللون</th>' +
        '<th class="c">المفروض</th><th class="c">الفعلي</th><th class="c">الفرق</th></tr></thead>' +
      '<tbody>' + (rows || '<tr><td colspan="6" class="c" style="padding:24px;color:#6d7d74">مفيش أصناف</td></tr>') + '</tbody></table>' +
      '<div class="row" style="margin-top:14px">' +
        '<input class="inp" id="countNote" placeholder="ملاحظة على الجرد (اختياري)" style="max-width:320px">' +
        '<div class="spacer"></div>' +
        '<div id="countSummary" class="hint"></div>' +
        '<button class="btn primary" id="countSave">' + ICON('check') + 'حفظ الجرد</button>' +
      '</div>' +
    '</div>' +
    '<div class="panel"><h4>جرد اتعمل قبل كده</h4>' +
      '<div class="row stickybar" style="margin-bottom:8px">' + qBox('counts', 'دوّر في سجل الجرد بالتاريخ أو الملاحظة') + '</div>' +
      '<div id="pb-counts">' +
      '<table class="tbl"><thead><tr><th>التاريخ</th><th>ملاحظة</th><th class="c">القطع المعدودة</th>' +
        '<th class="c">ناقص</th><th class="c">زيادة</th><th class="c">قيمة العجز</th></tr></thead><tbody>' +
      (hist.length ? hist.map(c => '<tr><td>' + esc(c.ts.slice(0, 16)) + '</td>' +
        '<td class="ell" title="' + esc(c.note || '—') + '">' + esc(c.note || '—') + '</td>' +
        '<td class="c">' + c.pieces + '</td>' +
        '<td class="c" style="color:#b23a3a">' + (c.short_qty || 0) + '</td>' +
        '<td class="c" style="color:#1c8a5a">' + (c.over_qty || 0) + '</td>' +
        '<td class="num">' + money(c.loss) + '</td></tr>').join('')
        : '<tr><td colspan="6" class="c" style="padding:22px;color:#6d7d74">' +
          (QS.counts ? 'مفيش جرد بالبحث ده' : 'مفيش جرد لسه') + '</td></tr>') +
      '</tbody></table></div></div>';
  if ($('#countPane')) $('#countPane').scrollTop = cScroll;

  function recalc() {
    let over = 0, short = 0, loss = 0, counted = 0, rowsDone = 0, rowsAll = 0;
    $$('#countPane tr[data-v]').forEach(tr => {
      const exp = Number(tr.querySelector('.exp').textContent);
      const raw = String(tr.querySelector('.act').value || '').trim();
      rowsAll++;
      if (raw === '') {                        // لسه ما اعدّهوش
        tr.querySelector('.diff').textContent = '—';
        tr.querySelector('.diff').style.color = '';
        return;
      }
      rowsDone++;
      const act = Math.max(0, Number(raw) || 0);
      const d = act - exp;
      const v = S.countRows.find(x => x.id === Number(tr.dataset.v));
      const cell = tr.querySelector('.diff');
      cell.textContent = d === 0 ? '—' : (d > 0 ? '+' + d : String(d));
      cell.style.color = d === 0 ? '' : (d < 0 ? '#ff9a9a' : '#6fcf97');
      counted += act;
      if (d > 0) over += d;
      else if (d < 0) { short += -d; loss += -d * (v ? v.cost : 0); }
    });
    const bits = [];
    if (short) bits.push('ناقص <b>' + short + '</b> ' + (short === 1 ? 'قطعة' : 'قطع') +
      ' بقيمة <b>' + money(loss) + ' ' + cur() + '</b>');
    if (over) bits.push('زيادة <b>' + over + '</b> ' + (over === 1 ? 'قطعة' : 'قطع'));
    if (!short && !over && rowsDone) bits.push('<b>مفيش فروق</b>');
    bits.push('اتعدّ <b>' + rowsDone + '</b> من <b>' + rowsAll + '</b> سطر · <b>' + counted + '</b> قطعة');
    $('#countSummary').innerHTML = bits.join(' · ');
  }
  $$('#countPane .act').forEach(i => i.oninput = recalc);
  recalc();

  wireQ('counts', renderCount);
  // بحث في سطور الجرد
  const cs = $('#countSearch');
  if (cs) cs.oninput = () => {
    const q = cs.value.trim();
    let shown = 0;
    $$('#countPane tr[data-v]').forEach(tr => {
      const hit = !q || tr.textContent.indexOf(q) >= 0;
      tr.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    const info = $('#countFilterInfo');
    if (info) info.textContent = q ? shown + ' من ' + S.countRows.length : '';
  };

  ($('#countSave')||{}).onclick = async () => {
    if (S.countBusy) return;
    const items = $$('#countPane tr[data-v]').map(tr => {
      const raw = String(tr.querySelector('.act').value || '').trim();
      const exp = Number(tr.querySelector('.exp').textContent);
      return {
        variant_id: Number(tr.dataset.v),
        // 1.5.33: بنبعت المتوقع اللي المستخدم شافه — السيرفر بيقارنه بالحالي
        // ولو حصل بيع في النص بيرفض بدل ما يمسح الأرقام في صمت
        expected: exp,
        actual: raw === '' ? exp : Math.max(0, Number(raw) || 0)
      };
    });
    // تحذير قبل تصفير أي صنف
    const zeroed = $$('#countPane tr[data-v]').filter(tr => {
      const exp = Number(tr.querySelector('.exp').textContent);
      const val = String(tr.querySelector('.act').value || '').trim();
      return exp > 0 && val !== '' && Number(val) === 0;
    });
    if (zeroed.length && !confirm('فيه ' + zeroed.length + ' مقاس هيتصفّر مخزونهم (الفعلي = ٠).\nمتأكد إنك عدّيتهم فعلاً ومش ناسي تسجلهم؟')) return;
    if (!confirm('تحفظ الجرد؟ الكميات في البرنامج هتتظبط على اللي عدّيته.')) return;
    S.countBusy = true;
    try {
      const res = await api('POST', '/api/counts', {
        note: $('#countNote').value.trim(), items, client_id: S.countKey || (S.countKey = newKey())
      });
      S.countKey = '';
      toast(res.count.items.length ? 'الجرد اتحفظ — ' + res.count.items.length + ' فرق' : 'الجرد اتحفظ — مفيش فروق');
      renderCount();
      refreshStats();
      loadProducts();
    } catch (e) {
      S.countKey = '';
      toast(e.message, true);
      // الكميات اتغيرت: الجرد لازم يتفتح من جديد بأرقام صح
      if (/اتغيرت بعد ما فتحت الجرد/.test(String(e.message || ''))) renderCount();
    } finally { S.countBusy = false; }
  };
}

/* ---------- التقارير ---------- */
function lastDayOfMonth(ym) {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return new Date(y, m, 0).getDate();
}

async function renderReports(mode) {
  S.reportMode = mode || S.reportMode;
  if (!S.reportDate) S.reportDate = localToday();
  if (!S.reportMonth) S.reportMonth = localYm();
  $$('#v-reports .chip').forEach(c => c.classList.toggle('on', c.dataset.rep === S.reportMode));
  const pane = $('#reportsPane');
  pane.innerHTML = '<div class="empty">جاري التحميل…</div>';

  // 1.5.23: تقرير فترة (من/إلى) — مبيعات وأرباح ومصاريف ومرتجعات
  if (S.reportMode === 'range') {
    const shift = (d, n) => {
      const dt = new Date(d + 'T00:00:00');
      dt.setDate(dt.getDate() + n);
      const p2 = x => String(x).padStart(2, '0');
      return dt.getFullYear() + '-' + p2(dt.getMonth() + 1) + '-' + p2(dt.getDate());
    };
    if (!S.repFrom) S.repFrom = shift(localToday(), -29);
    if (!S.repTo) S.repTo = localToday();
    const from = S.repFrom, to = S.repTo;
    let r;
    try { r = await api('GET', '/api/reports/range?from=' + from + '&to=' + to); }
    catch (e) { pane.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; return; }
    const dayRows = (r.perDay || []).map(d =>
      '<tr><td>' + esc(d.date) + '</td><td class="c">' + d.invoices + '</td>' +
      '<td class="num">' + money(d.revenue) + '</td>' +
      '<td class="num"' + (d.expenses ? ' style="color:#b23a3a"' : '') + '>' + (d.expenses ? money(d.expenses) : '—') + '</td></tr>').join('');
    pane.innerHTML =
      '<div class="bar2"><label class="datebox">من <input type="date" id="repFrom" value="' + from + '"></label>' +
        '<label class="datebox">إلى <input type="date" id="repTo" value="' + to + '"></label>' +
        '<button class="btn ghost" id="rep7">آخر ٧ أيام</button>' +
        '<button class="btn ghost" id="rep30">آخر ٣٠ يوم</button>' +
        '<button class="btn ghost" id="repThisMonth">الشهر ده</button></div>' +
      '<div class="kpis">' +
        '<div class="kpi"><span>مبيعات الفترة</span><b>' + money(r.revenue) + '</b><small>' + r.invoices + ' فاتورة · ' + r.pieces + ' قطعة · ' + r.days + ' يوم</small></div>' +
        '<div class="kpi"><span>ربح إجمالي</span><b>' + money(r.gross) + '</b><small>بعد تكلفة البضاعة</small></div>' +
        '<div class="kpi"><span>مصاريف</span><b>' + money(r.expenses) + '</b><small>' + (r.expenseCount || 0) + ' بند</small></div>' +
        '<div class="kpi"><span>إيجار الفترة</span><b>' + money(r.rent) + '</b><small>نصيب الأيام اللي في الفترة</small></div>' +
        '<div class="kpi gold"><span>صافي الربح</span><b>' + money(r.profit) + '</b><small>بعد المصاريف والإيجار</small></div>' +
        '<div class="kpi"><span>مرتجعات</span><b>' + money(r.returned) + '</b><small>' + (r.returns || 0) + ' مرتجع · ' + (r.returnedPieces || 0) + ' قطعة</small></div>' +
      '</div>' +
      '<div class="panel" style="margin-top:12px"><h4>يوم بيوم <small>المبيعات والمصاريف في كل يوم من الفترة</small></h4>' +
        '<table class="tbl"><thead><tr><th>التاريخ</th><th class="c">فواتير</th><th class="num">مبيعات</th><th class="num">مصاريف</th></tr></thead><tbody>' +
        (dayRows || '<tr><td colspan="4" class="c" style="padding:16px;color:#6d7d74">مفيش حركة في الفترة دي</td></tr>') +
        '</tbody></table></div>';
    ($('#repFrom')||{}).onchange = (e) => { S.repFrom = e.target.value || S.repFrom; renderReports('range'); };
    ($('#repTo')||{}).onchange = (e) => { S.repTo = e.target.value || S.repTo; renderReports('range'); };
    ($('#rep7')||{}).onclick = () => { S.repFrom = shift(localToday(), -6); S.repTo = localToday(); renderReports('range'); };
    ($('#rep30')||{}).onclick = () => { S.repFrom = shift(localToday(), -29); S.repTo = localToday(); renderReports('range'); };
    ($('#repThisMonth')||{}).onclick = () => { S.repFrom = localToday().slice(0, 8) + '01'; S.repTo = localToday(); renderReports('range'); };
    return;
  }

  if (S.reportMode === 'day') {
    const d = S.reportDate;
    const [day, salesRes] = await Promise.all([
      api('GET', '/api/reports/day?date=' + d),
      api('GET', '/api/sales?from=' + d + '&to=' + d)
    ]);
    const sales = salesRes.sales || [];
    const rows = sales.map(s =>
      '<tr><td class="num">' + s.no + '</td><td>' + esc(String(s.ts).slice(11, 16)) + '</td>' +
      '<td class="c">' + (s.pieces || 0) + '</td>' +
      '<td>' + esc(s.customer || 'عميل نقدي') + '</td><td class="c">' + esc(s.payment) + '</td>' +
      '<td class="num">' + money(s.total) + '</td>' +
      '<td class="num"' + (s.due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (s.due ? money(s.due) : '—') + '</td>' +
      '<td class="act"><button class="iconbtn" data-p="' + s.id + '" title="طباعة ٨٠ مم">' + ICON('print') + '</button>' +
      '<button class="btn" data-a4="' + s.id + '" title="فاتورة A4">A4</button>' +
      (S.manager ? '<button class="btn danger" data-ret="' + s.id + '" title="مرتجع">مرتجع</button>' : '') + '</td></tr>').join('');
    pane.innerHTML =
      '<div class="bar2"><label class="datebox">تقرير يوم <input type="date" id="repDate" value="' + d + '"></label>' +
        '<button class="btn ghost" id="repToday">النهاردة</button></div>' +
      // 1.5.35: التحذير كان جوه شبكة الكروت (.kpis) فبيكسر تخطيطها — برّه الشبكة
      ((day.futureInvoices > 0 || (day.clockSkew || 0) > 300)
        ? '<div class="warnbox" style="margin:0 0 10px">' +
          (day.futureInvoices > 0 ? 'فيه <b>' + day.futureInvoices + '</b> فاتورة بتاريخ بعد النهاردة (تاريخ مستقبلي) — راجع ساعة الجهاز. ' : '') +
          ((day.clockSkew || 0) > 300 ? 'ساعة الكمبيوتر متأخرة عن آخر عملية — الفواتير بتتسجل بوقت البرنامج: <b>' + esc(day.clockFloor || '') + '</b>' : '') +
          '</div>' : '') +
      '<div class="kpis">' +
        '<div class="kpi gold"><span>المبيعات</span><b>' + money(day.revenue) + '</b><small>' + day.invoices + ' فاتورة</small></div>' +
        '<div class="kpi"><span>عدد القطع</span><b>' + day.pieces + '</b><small>قطعة اتباعت</small></div>' +
        (S.manager ? '<div class="kpi"><span>تكلفة البضاعة</span><b>' + money(day.cogs) + '</b><small>سعر الشراء</small></div>' +
        '<div class="kpi good"><span>الربح الإجمالي</span><b>' + money(day.gross) + '</b><small>مبيعات − تكلفة</small></div>' : '') +
        '<div class="kpi"><span>الخصم</span><b>' + money(day.discount) + '</b><small>خصم على الفواتير</small></div>' +
        '<div class="kpi"><span>الضريبة المحصلة</span><b>' + money(day.tax) + '</b><small>مش من ضمن المبيعات</small></div>' +
        '<div class="kpi' + (day.returned ? ' bad' : '') + '"><span>المرتجعات</span><b>' + money(day.returned) + '</b><small>' + (day.returns || 0) + ' مرتجع</small></div>' +
        '<div class="kpi' + (day.credit ? ' bad' : '') + '"><span>آجل على العملاء</span><b>' + money(day.credit || 0) + '</b><small>باقي فواتير اليوم</small></div>' +
        '<div class="kpi good"><span>تحصيلات من عملاء</span><b>' + money(day.collected || 0) + '</b><small>دفعات اتحصلت النهاردة</small></div>' +
        '<div class="kpi"><span>المصاريف</span><b>' + money(day.expenses) + '</b><small>' + day.expenseCount + ' بند</small></div>' +
        (S.manager ? '<div class="kpi"><span>الإيجار (نصيب اليوم)</span><b>' + money(day.rent) + '</b></div>' +
        '<div class="kpi ' + (day.profit >= 0 ? 'good' : 'bad') + '"><span>صافي الربح</span><b>' + money(day.profit) + '</b><small>بعد المصاريف والإيجار</small></div>' : '') +
      '</div>' +
      '<div class="panel" style="margin-bottom:12px"><h4>الدرج والفيزا <small>للمطابقة في آخر اليوم</small></h4>' +
        '<div class="kpis kpis-3" style="margin:0">' +
          '<div class="kpi gold"><span>نقدي متوقع في الدرج</span><b>' + money(day.expectedCash) + ' ' + cur() + '</b>' +
            '<small>افتتاحي ' + money(day.opening || 0) + ' + نقدي دخل الدرج (بعد الفكة) + تحصيلات عملاء − مرتجعات − مصاريف − موردين</small></div>' +
          '<div class="kpi"><span>فيزا متوقعة</span><b>' + money(day.expectedCard) + ' ' + cur() + '</b><small>مبيعات إلكتروني</small></div>' +
          '<div class="kpi good"><span>المجموع المتوقع</span><b>' + money(day.expectedTotal) + ' ' + cur() + '</b><small>درج + فيزا</small></div>' +
        '</div>' +
        (day.closed ? '<div class="hint" style="margin-top:8px">اليوم ده مقفول — ' + esc(day.closed.cashier || '') + ' · ' + esc(String(day.closed.ts).slice(0, 16)) + '</div>' : '') +
      '</div>' +
      '<div class="panel"><h4>فواتير اليوم <small>' + d + '</small></h4>' +
        '<table class="tbl"><thead><tr><th>رقم</th><th>الوقت</th><th class="c">قطع</th><th>العميل</th><th class="c">الدفع</th>' +
        '<th class="c">الإجمالي</th><th class="c">المتبقي على العميل</th><th class="c"></th></tr></thead>' +
        '<tbody>' + (rows || '<tr><td colspan="8" class="c" style="padding:24px;color:#6d7d74">مفيش فواتير في اليوم ده</td></tr>') + '</tbody></table></div>';

    ($('#repDate')||{}).onchange = (e) => { S.reportDate = e.target.value || localToday(); renderReports('day'); };
    ($('#repToday')||{}).onclick = () => { S.reportDate = localToday(); renderReports('day'); };
    $$('#reportsPane [data-p]').forEach(b => b.onclick = () => printNow('sale', b.dataset.p, '80'));
    $$('#reportsPane [data-a4]').forEach(b => b.onclick = () => printNow('sale', b.dataset.a4, 'a4'));
    $$('#reportsPane [data-ret]').forEach(b => b.onclick = async () => {
      const full = await api('GET', '/api/sales/' + b.dataset.ret);
      openReturnModal(full.sale);
    });
    return;
  }

  const ym = S.reportMonth;
  const from = ym + '-01', to = ym + '-' + String(lastDayOfMonth(ym)).padStart(2, '0');
  const [m, salesRes] = await Promise.all([
    api('GET', '/api/reports/month?ym=' + ym),
    api('GET', '/api/sales?from=' + from + '&to=' + to)
  ]);
  const sales = salesRes.sales || [];
  const dayRows = m.byDay.map(x =>
    '<tr><td>' + esc(x.d) + '</td><td class="c">' + x.n + '</td><td class="num">' + money(x.rev) + '</td>' +
    '<td class="num">' + money(x.rev - x.cogs) + '</td></tr>').join('');
  // 1.5.35: صف «الإجمالي» كان بيجمع قطع الشهر كله مع صافي أول ١٠ أصناف — بقى مجموع الصفوف المعروضة
  const topSum = m.top.reduce((a, t) => a + (t.net != null ? t.net : t.rev), 0);
  const topPieces = m.top.reduce((a, t) => a + t.pieces, 0);
  const topRows = m.top.map(t =>
    '<tr><td>' + esc(t.name) + '</td><td class="c">' + t.pieces + '</td>' +
    '<td class="num">' + money(t.net != null ? t.net : t.rev) + '</td></tr>').join('') +
    (m.top.length ? '<tr><td><b>إجمالي أول ' + m.top.length + ' صنف</b></td><td class="c"><b>' + topPieces + '</b></td>' +
      '<td class="num"><b>' + money(topSum) + '</b></td></tr>' : '');
  const expRows = m.expByCat.map(e =>
    '<tr><td>' + esc(e.cat || 'عام') + '</td><td class="num">' + money(e.amount) + '</td></tr>').join('');
  const invRows = sales.map(s =>
    '<tr><td>' + esc(String(s.ts).slice(0, 10)) + '</td><td class="num">' + s.no + '</td>' +
    '<td class="c">' + (s.pieces || 0) + '</td><td>' + esc(s.customer || '—') + '</td>' +
    '<td class="c">' + esc(s.payment) + '</td><td class="num">' + money(s.total) + '</td>' +
    '<td class="num"' + (s.due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (s.due ? money(s.due) : '—') + '</td>' +
    '<td class="act"><button class="iconbtn" data-p="' + s.id + '">' + ICON('print') + '</button>' +
    '<button class="btn" data-a4="' + s.id + '">A4</button>' +
    (S.manager ? '<button class="btn danger" data-ret="' + s.id + '">مرتجع</button>' : '') + '</td></tr>').join('');

  pane.innerHTML =
    '<div class="bar2"><label class="datebox">تقرير شهر <input type="month" id="repMonth" value="' + ym + '"></label></div>' +
    '<div class="kpis">' +
      '<div class="kpi gold"><span>مبيعات الشهر</span><b>' + money(m.revenue) + '</b><small>' + m.invoices + ' فاتورة</small></div>' +
      '<div class="kpi"><span>عدد القطع</span><b>' + m.pieces + '</b></div>' +
      (S.manager ? '<div class="kpi"><span>تكلفة البضاعة</span><b>' + money(m.cogs) + '</b></div>' +
      '<div class="kpi good"><span>الربح الإجمالي</span><b>' + money(m.gross) + '</b></div>' : '') +
      '<div class="kpi"><span>الخصم</span><b>' + money(m.discount) + '</b></div>' +
      '<div class="kpi"><span>الضريبة المحصلة</span><b>' + money(m.tax) + '</b></div>' +
      '<div class="kpi' + (m.returned ? ' bad' : '') + '"><span>المرتجعات</span><b>' + money(m.returned) + '</b><small>' + (m.returns || 0) + ' مرتجع</small></div>' +
      '<div class="kpi"><span>المصاريف</span><b>' + money(m.expenses) + '</b></div>' +
      (S.manager ? '<div class="kpi"><span>الإيجار</span><b>' + money(m.rent) + '</b><small>' +
        (m.rentDays && m.rentDays < m.rentDaysTotal
          ? 'نصيب ' + m.rentDays + ' يوم من ' + m.rentDaysTotal + ' · الشهر كامل ' + money(m.rentFull)
          : 'الشهر كامل') + '</small></div>' +
      '<div class="kpi ' + (m.profit >= 0 ? 'good' : 'bad') + '"><span>صافي الربح</span><b>' + money(m.profit) + '</b><small>شهر ' + m.month + '</small></div>' : '') +
    '</div>' +
    '<div class="panel"><h4>فواتير الشهر <small>' + sales.length + ' فاتورة</small></h4>' +
      '<table class="tbl"><thead><tr><th>التاريخ</th><th>رقم</th><th class="c">قطع</th><th>العميل</th>' +
      '<th class="c">الدفع</th><th class="c">الإجمالي</th><th class="c">المتبقي على العميل</th><th class="c"></th></tr></thead>' +
      '<tbody>' + (invRows || '<tr><td colspan="8" class="c" style="padding:22px;color:#6d7d74">مفيش فواتير الشهر ده</td></tr>') + '</tbody></table></div>' +
    '<div class="panel"><h4>يوم بيوم</h4><table class="tbl"><thead><tr><th>اليوم</th><th class="c">فواتير</th>' +
      '<th class="c">المبيعات</th><th class="c">الربح الإجمالي</th></tr></thead><tbody>' +
      (dayRows || '<tr><td colspan="4" class="c" style="padding:22px;color:#6d7d74">مفيش مبيعات الشهر ده</td></tr>') +
      '</tbody></table></div>' +
    '<div class="panel"><h4>أكتر الأصناف مبيعًا <small>بالصافي بعد الخصم</small></h4><table class="tbl"><thead><tr><th>الصنف</th>' +
      '<th class="c">قطع</th><th class="c">صافي المبيعات</th></tr></thead><tbody>' +
      (topRows || '<tr><td colspan="3" class="c" style="padding:22px;color:#6d7d74">—</td></tr>') + '</tbody></table></div>' +
    '<div class="panel"><h4>المصاريف حسب البند</h4><table class="tbl"><thead><tr><th>البند</th><th class="c">المبلغ</th></tr></thead><tbody>' +
      (expRows || '<tr><td colspan="2" class="c" style="padding:22px;color:#6d7d74">—</td></tr>') + '</tbody></table></div>';

  ($('#repMonth')||{}).onchange = (e) => { S.reportMonth = e.target.value || localYm(); renderReports('month'); };
  $$('#reportsPane [data-p]').forEach(b => b.onclick = () => printNow('sale', b.dataset.p, '80'));
  $$('#reportsPane [data-a4]').forEach(b => b.onclick = () => printNow('sale', b.dataset.a4, 'a4'));
  $$('#reportsPane [data-ret]').forEach(b => b.onclick = async () => {
    const full = await api('GET', '/api/sales/' + b.dataset.ret);
    openReturnModal(full.sale);
  });
}

/* ---------- الإعدادات ---------- */
// شاشة القفل: البرنامج في وضع الكاشير
function renderLockedSettings() {
  $('#settingsPane').innerHTML =
    '<div class="panel" style="max-width:520px;margin:40px auto;text-align:center">' +
      '<h4 style="justify-content:center">البرنامج في وضع الكاشير</h4>' +
      '<p class="hint" style="margin:10px 0 16px">الإعدادات والتقارير المالية وتعديل الأصناف والمرتجعات محتاجة رقم المدير.</p>' +
      '<div class="row" style="justify-content:center">' +
        '<input class="inp" id="pinIn" type="password" inputmode="numeric" placeholder="رقم المدير" style="max-width:180px;text-align:center">' +
        '<button class="btn primary" id="pinGo">دخول المدير</button></div>' +
      '<p class="hint" style="margin-top:14px">الكاشير يقدر يبيع ويطبع ويشوف فواتير اليوم بس.</p>' +
    '</div>';
  const go = async () => {
    const pin = $('#pinIn').value.trim();
    if (!pin) return toast('اكتب رقم المدير', true);
    try {
      await api('POST', '/api/manager/unlock', { pin });
      S.pin = pin; S.manager = true;
      toast('أهلاً بيك');
      try { await refreshStats(); } catch (e) {}
      renderSettings();
      applySettingsToHeader();
      renderGrid();
    } catch (e) { toast(e.message, true); }
  };
  ($('#pinGo')||{}).onclick = go;
  ($('#pinIn')||{}).onkeydown = (e) => { if (e.key === 'Enter') go(); };
}

// لوحة إدارة التصنيفات/بنود المصاريف (إضافة، إعادة تسمية، حذف بنقل)
function catsPanel(kind, title) {
  const list = (kind === 'expense' ? (S.catsExpAll || []) : (S.catsAll || []));
  const rows = list.length ? list.map(c =>
    '<tr><td style="width:46px">' + (kind === 'product'
      // 1.5.30: صور المكتبة الجديدة (lp:...) كانت بتتحسب مسار قديم فبتطلع 404 في الكونسول
      ? '<img class="catico" src="' + esc(String(c.image || '').indexOf('lp:') === 0
          ? '/assets/lib/' + encodeURIComponent(String(c.image).slice(3)) + '.jpg'
          : '/assets/c/' + (c.image || 'other') + '.jpg') + '" alt="">' : '') + '</td>' +
    '<td><b>' + esc(c.name) + '</b>' + (c.used ? ' <small style="color:#6d7d74">(' + c.used + ')</small>' : '') + '</td>' +
    '<td class="act">' + (kind === 'product' ? '<button class="btn ghost" data-catimg="' + esc(c.name) + '">الصورة</button>' : '') +
    '<button class="btn ghost" data-catren="' + esc(c.name) + '">تعديل الاسم</button>' +
    '<button class="btn danger" data-catdel="' + esc(c.name) + '">حذف</button></td></tr>').join('')
    : '<tr><td colspan="3" class="c" style="padding:16px;color:#6d7d74">مفيش حاجة لسه</td></tr>';
  return '<div class="panel" data-catkind="' + kind + '"><h4>' + title +
    ' <small>قايمة محفوظة — الأصناف بتختار منها</small></h4>' +
    '<table class="tbl"><thead><tr><th></th><th>الاسم</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
    '<div class="row" style="margin-top:10px"><button class="btn" data-catadd="' + kind + '">' + ICON('plus') +
    (kind === 'expense' ? 'بند جديد' : 'تصنيف جديد') + '</button></div></div>';
}
window.catsPanel = catsPanel;

// مكتبة صور التصنيفات المدمجة (SVG) — الاختيار من الاسم العربي أو يدوي
const CAT_ICON_LIST = ['shirt', 'tshirt', 'blouse', 'dress', 'pants', 'jacket', 'kids', 'baby', 'shoes',
  'socks', 'underwear', 'accessories', 'belt', 'bag', 'hijab', 'sport', 'other'];
const CAT_ICON_AR = {
  shirt: 'قميص', tshirt: 'تيشيرت', blouse: 'بلوزة', dress: 'فستان', pants: 'بنطلون', jacket: 'جاكيت',
  kids: 'أطفال', baby: 'بيبي سوت', shoes: 'حذاء', socks: 'شرابات', underwear: 'ملابس داخلية',
  accessories: 'إكسسوارات', belt: 'حزام', bag: 'شنطة', hijab: 'طرح/حجاب', sport: 'رياضة', other: 'أخرى'
};
function catIconFromName(name) {
  const n = String(name || '').trim();
  const has = (...w) => w.some(x => n.indexOf(x) >= 0);
  if (has('شراب', 'جوارب')) return 'socks';
  if (has('حجاب', 'طرح', 'ايشارب', 'إيشارب', 'شال')) return 'hijab';
  if (has('حزام', 'أحزمة', 'احزمة', 'ساعة', 'ساعات', 'كاب', 'كابات', 'قبعة', 'نظارة', 'نظارات',
    'خاتم', 'اسورة', 'أسورة', 'سلسلة', 'حلق', 'اكسسوار', 'إكسسوار')) return 'accessories';
  if (has('شنط', 'شنطة', 'حقيبة', 'حقائب')) return 'bag';
  if (has('حذاء', 'أحذية', 'احذية', 'جزمة', 'جزم', 'صنادل', 'كوتشي', 'شوز')) return 'shoes';
  if (has('جاكيت', 'جواكت', 'بالطو', 'معطف', 'كارديجان')) return 'jacket';
  if (has('بنطلون', 'بناطيل', 'جينز', 'شورت')) return 'pants';
  if (has('فستان', 'فساتين')) return 'dress';
  if (has('بلوزة', 'بلوزات')) return 'blouse';
  if (has('تيشيرت', 'تيشرت', 'تي شيرت', 'بولو')) return 'tshirt';
  if (has('قميص', 'قمصان', 'طقم', 'أطقم')) return 'shirt';
  if (has('بيبي', 'سوت', 'رضع', 'مولود', 'بادي', 'بودي')) return 'baby';
  if (has('أطفال', 'اطفال', 'طفل')) return 'kids';
  if (has('داخلي', 'اندر', 'فانلة', 'فانله', 'بيجامة', 'بيجاما')) return 'underwear';
  if (has('رياض', 'ترنج', 'سويت')) return 'sport';
  return 'other';
}
window.catIconFromName = catIconFromName;

// 1.5.27: خريطة أسماء عربية → صور المكتبة (كل صورة ومرادفاتها).
// الترتيب مهم: الأخص الأول (قميص كتان قبل قميص، فستان أسود قبل فستان…)
const LIB_RULES = [
  ['socks_grey', ['شراب', 'جوارب', 'جرابات', 'شرابات', 'شربات', 'كلسات', 'جورب']],
  ['cap', ['كاب', 'كابات', 'قبعة', 'قبعات']],
  ['sneakers_white', ['كوتشي', 'سنيكرز', 'سنيكرس', 'شوز', 'اسبورت شوز']],
  ['shoes_black', ['حذاء', 'أحذية', 'احذية', 'جزمة', 'جزم', 'صنادل', 'موكاسين', 'لوفر']],
  ['shirt_linen', ['كتان']],
  ['shirt_navy', ['قميص كحلي', 'قميص ازرق', 'قميص أزرق']],
  ['shirt_white', ['قميص أبيض', 'قميص ابيض']],
  ['shirt_classic', ['قميص', 'قمصان']],
  ['tshirt_black', ['تيشيرت أسود', 'تيشرت أسود', 'تي شيرت أسود']],
  ['tshirt_beige', ['تيشيرت بيج', 'تيشرت بيج']],
  ['tshirt', ['تيشيرت', 'تيشرت', 'تي شيرت', 'تيشيرتات', 'بولو']],
  ['blouse_lace', ['دانتيل']],
  ['blouse_white', ['بلوزة بيضاء', 'بلوزة ابيض']],
  ['blouse_lace', ['بلوزة', 'بلوزات']],
  ['tunic', ['تونيك', 'تونيكا', 'تونيكات']],
  ['gown', ['سواريه', 'زفاف', 'سهرة']],
  ['dress_black', ['فستان أسود']],
  ['dress_white', ['فستان أبيض', 'فستان ابيض']],
  ['dress_white', ['فستان', 'فساتين', 'جامبسوت']],
  ['hoodie_grey', ['هودي', 'هودى', 'هوديز', 'هوديات', 'سويت شيرت', 'سويتشيرت', 'ترنج', 'تريننج', 'رياض', 'سويت']],
  ['knit', ['كارديجان', 'كاردجان', 'تريكو']],
  ['blazer_beige', ['بليزر', 'بليزر بيج']],
  ['coat_camel', ['بالطو', 'معطف', 'بالطو كامل', 'كوت']],
  ['jacket_black', ['جاكيت', 'جواكت', 'جاكيتات', 'جاكيت أسود']],
  ['set_casual', ['طقم', 'أطقم', 'اطقم', 'كاجوال']],
  ['cargo_khaki', ['كارجو']],
  ['shorts_denim', ['شورت', 'شورتات']],
  ['jeans', ['جينز', 'جينزات']],
  ['trousers_beige', ['بنطلون بيج']],
  ['trousers', ['بنطلون', 'بناطيل', 'كابري', 'قماش']],
  ['kids_set', ['أطفال', 'اطفال', 'طفل', 'ولادي', 'بناتي']],
  // 1.5.35: كان بيشاور على صورة «baby» مش موجودة في المكتبة (404) — أقرب صورة موجودة
  ['kids_set', ['بيبي', 'رضع', 'مولود', 'بادي', 'بودي', 'سوت']],
];
function libSlugFromName(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  const has = w => n.indexOf(w) >= 0;
  for (const [slug, words] of LIB_RULES) if (words.some(has)) return slug;
  return '';
}
window.libSlugFromName = libSlugFromName;
// 1.5.24: نفس مكتبة صور الأصناف الكبيرة (٢٨ صورة) بالبحث — لاختيار صورة التصنيف
function iconPickerHtml(selected) {
  const LIB = (window.LIB_PHOTOS || []);
  const card = it =>
    '<button type="button" class="libopt' + (('lp:' + it.f) === selected ? ' on' : '') + '" data-catlib="' + esc(it.f) + '" title="' + esc(it.n) + '">' +
      '<img src="/assets/lib/' + encodeURIComponent(it.f) + '.jpg" alt="' + esc(it.n) + '" loading="lazy"><span>' + esc(it.n) + '</span></button>';
  return '<div class="libsearch"><input class="inp" id="catLibQ" placeholder="دوّر: جاكيت، تيشيرت، فستان…" autocomplete="off">' +
    '<span class="hint" id="catLibCount">' + LIB.length + ' صورة</span></div>' +
    '<div class="libgrid" id="catLibGrid">' + LIB.map(card).join('') + '</div>';
}
window.iconPickerHtml = iconPickerHtml;
// يربط البحث والاختيار لأي نافذة فيها المكتبة
function bindCatLib(root, getPicked, setPicked) {
  const paint = (q) => {
    const LIB = (window.LIB_PHOTOS || []);
    const nq = arNorm(q);
    const list = !nq ? LIB : LIB.filter(it => arNorm(it.n).indexOf(nq) >= 0);
    const g = root.querySelector('#catLibGrid');
    if (g) g.innerHTML = list.map(it =>
      '<button type="button" class="libopt' + (('lp:' + it.f) === getPicked() ? ' on' : '') + '" data-catlib="' + esc(it.f) + '" title="' + esc(it.n) + '">' +
        '<img src="/assets/lib/' + encodeURIComponent(it.f) + '.jpg" alt="' + esc(it.n) + '" loading="lazy"><span>' + esc(it.n) + '</span></button>').join('');
    const c = root.querySelector('#catLibCount');
    if (c) c.textContent = list.length + ' صورة';
    bind();
  };
  const bind = () => {
    root.querySelectorAll('[data-catlib]').forEach(b => b.onclick = () => {
      setPicked('lp:' + b.dataset.catlib);
      root.querySelectorAll('[data-catlib]').forEach(x => x.classList.toggle('on', x.dataset.catlib === b.dataset.catlib));
    });
  };
  const q = root.querySelector('#catLibQ');
  if (q) q.oninput = () => paint(q.value);
  bind();
  return { paint };
}
window.bindCatLib = bindCatLib;

// نافذة اختيار صورة تصنيف موجود
function openCatImage(kind, name) {
  const cur = (S.catsAll || []).find(c => c.name === name);
  let picked = (cur && cur.image) || catIconFromName(name);
  $('#modalSheet').innerHTML =
    '<h3><span>صورة «' + esc(name) + '»</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
    '<div class="rbody"><div class="hint" style="margin-bottom:8px">اختار صورة من المكتبة — دي اللي بتظهر في شاشة البيع.</div>' +
      iconPickerHtml(picked) + '</div>' +
    '<div class="foot"><button class="btn ghost" id="ciCancel">إلغاء</button>' +
      '<button class="btn primary" id="ciSave">حفظ</button></div>';
  $('#modalSheet').className = 'sheet';
  openModal();
  ($('#mClose')||{}).onclick = closeModal;
  ($('#ciCancel')||{}).onclick = closeModal;
  bindCatLib($('#modalSheet'), () => picked, (v) => { picked = v; });
  ($('#ciSave')||{}).onclick = async () => {
    try {
      await api('POST', '/api/categories/image', { kind, name, image: picked });
      closeModal();
      await loadCatsFull();
      toast('صورة التصنيف اتغيرت');
      renderSettings();
      renderCats();
      renderGrid();
      if (window.loadProducts) loadProducts();
    } catch (e) { toast(e.message, true); }
  };
}
window.openCatImage = openCatImage;

async function loadCatsFull() {
  try {
    const [a, b] = await Promise.all([
      api('GET', '/api/categories?kind=product'),
      api('GET', '/api/categories?kind=expense')
    ]);
    S.catsAll = a.categories || [];
    S.catsExpAll = b.categories || [];
    S.cats = S.catsAll.map(x => x.name);
    S.catsExp = S.catsExpAll.map(x => x.name);
  } catch (e) { S.catsAll = S.catsAll || []; S.catsExpAll = S.catsExpAll || []; }
}
window.loadCatsFull = loadCatsFull;

// 1.5.22: سطر آخر نسخة بشكل مرتب + نافذة «كل النسخ»
function bkSize(b) {
  const kb = Math.max(1, Math.round(b / 1024));
  return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB';
}
function bkWhen(mtime) {
  const s = String(mtime || '');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? (m[3] + '-' + m[2] + ' ' + m[4] + ':' + m[5]) : (s.slice(5, 16) || '—');
}
function bkTagAr(t) {
  return t === 'pre-update' ? 'قبل تحديث' : t === 'pre-restore' ? 'قبل استرجاع'
    : t === 'daily' ? 'يومية' : t === 'manual' ? 'يدوية' : 'نسخة';
}
function bkLastText(list) {
  const b = (list || [])[0];
  if (!b) return 'لسه مفيش نسخة';
  return bkWhen(b.mtime) + ' · ' + bkSize(b.size);
}
// 1.5.29: شاشة إعادة التشغيل — بتفضل على الشاشة لحد ما السيرفر الجديد يرد
function restartOverlay(msg) {
  let el = document.getElementById('restartOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'restartOverlay';
    el.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(13,31,60,.82);color:#fff;' +
      'display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;text-align:center;padding:24px';
    el.innerHTML = '<div style="width:46px;height:46px;border-radius:50%;border:4px solid rgba(255,255,255,.25);' +
      'border-top-color:#f0c15c;animation:rspin 1s linear infinite"></div>' +
      '<div id="restartOverlayMsg" style="font-size:17px;font-weight:800;max-width:520px;line-height:1.9"></div>' +
      '<style>@keyframes rspin{to{transform:rotate(360deg)}}</style>';
    document.body.appendChild(el);
  }
  const m = document.getElementById('restartOverlayMsg');
  if (m) m.textContent = msg || 'بيعيد التشغيل…';
}
window.restartOverlay = restartOverlay;

function openAllBackups() {
  $('#modalSheet').innerHTML =
    '<h3><span>كل النسخ الاحتياطية</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
    '<div class="rbody"><div class="hint" style="margin-bottom:10px">النسخ القديمة بتتضغط لوحدها، وآخر ٧ نسخ يدوية بتفضل محفوظة.</div>' +
      '<div id="bkList"><div class="hint">بيحمّل…</div></div></div>' +
    '<div class="foot"><button class="btn ghost" id="bkClose">إغلاق</button></div>';
  $('#modalSheet').className = 'sheet';
  openModal();
  ($('#mClose')||{}).onclick = closeModal;
  ($('#bkClose')||{}).onclick = closeModal;
  api('GET', '/api/backups').then(r => {
    // 1.5.28: الترتيب بوقت الإنشاء الحقيقي — الأحدث فوق، وأول صف هو اللي أي استرجاع افتراضي بياخده
    // 1.5.29: السليمة الأول (الأحدث للأقدم) والتالفة آخر القايمة — التالفة مبتاخدش «الأحدث»
    const list = ((r && r.backups) || []).slice().sort((a, b) =>
      (Number(b.ok !== false) - Number(a.ok !== false)) ||
      String(b.mtime || '').localeCompare(String(a.mtime || '')));
    const box = $('#bkList');
    if (!box) return;
    box.innerHTML = list.length
      ? '<table class="tbl bk-tbl"><thead><tr><th>الوقت</th><th>النوع</th><th class="c">الحجم</th><th class="c"></th></tr></thead><tbody>' +
        list.map((b, i) => {
          const bad = b.ok === false;
          return '<tr' + (bad ? ' style="background:#fdf1f1"' : '') + '><td>' + esc(bkWhen(b.mtime)) +
            (bad ? ' <small style="color:#d64545;font-weight:800">· تالفة</small>'
              : (i === 0 ? ' <small style="color:#1f9d5b;font-weight:700">· الأحدث</small>' : '')) + '</td>' +
          '<td>' + esc(bkTagAr(b.tag)) + (b.gz ? ' <small style="color:#7a8699">· مضغوطة</small>' : '') +
            (bad && b.why ? ' <small style="color:#b23a3a">(' + esc(b.why) + ')</small>' : '') + '</td>' +
          '<td class="c">' + esc(bkSize(b.size)) + '</td>' +
          '<td class="c">' + (bad
            ? '<button class="btn ghost" disabled title="النسخة دي تالفة — مينفعش ترجعها" style="opacity:.5;cursor:not-allowed">استرجاع</button>'
            : '<button class="btn ghost" data-bkrestore="' + esc(b.name) + '" data-bkwhen="' + esc(bkWhen(b.mtime)) + '">استرجاع</button>') +
          '</td></tr>';
        }).join('') +
        '</tbody></table>'
      : '<div class="hint" style="padding:14px 0">مفيش نسخ لسه — اضغط «اعمل نسخة دلوقتي».</div>';
    $$('#bkList [data-bkrestore]').forEach(btn => btn.onclick = async () => {
      if (!confirm('ترجع البيانات لنسخة ' + (btn.dataset.bkwhen || bkWhen(btn.dataset.bkrestore)) + '؟\nكل اللي اتعمل بعد النسخة دي هيضيع، والبرنامج هيعيد التشغيل لوحده.')) return;
      // السيرفر بيقفل نفسه عشان يعيد التشغيل، فممكن الطلب ميوصلش رد — ده طبيعي
      try { await api('POST', '/api/backups/restore', { name: btn.dataset.bkrestore }); } catch (e) {}
      restartOverlay('بسترجع النسخة… البرنامج بيعيد التشغيل لوحده');
      // 1.5.29: بنستنى السيرفر الجديد يرد وبعدها نرجع للرئيسية من غير أي دوسة
      const t0 = Date.now();
      const tick = async () => {
        try {
          const p = await api('GET', '/api/ping');
          if (p && p.pid) { location.replace(location.origin + '/#sale'); return; }
        } catch (e) { /* لسه بيقوم */ }
        if (Date.now() - t0 > 90000) {
          restartOverlay('خد وقت أطول من المتوقع — اقفل النافذة وافتح البرنامج تاني، البيانات رجعت');
          return;
        }
        setTimeout(tick, 800);
      };
      setTimeout(tick, 1200);
    });
  }).catch(() => { const box = $('#bkList'); if (box) box.innerHTML = '<div class="hint">مش قادر أجيب القايمة</div>'; });
}
window.openAllBackups = openAllBackups;

/* ---------- 1.5.26: حالة التحديث والبادج جانب الزرار ---------- */
const UPD = { available: false, latest: '', current: '', busy: false, checked: false, lastTry: 0 };
function applyUpdBadge() {
  const b = $('#updBadge');
  if (!b) return;
  const txt = $('#updBadgeTxt'), ver = $('#updBadgeV');
  if (UPD.busy) {
    b.hidden = false; b.classList.add('busy'); b.removeAttribute('title');
    if (txt) txt.textContent = 'بيحمّل التحديث…';
    if (ver) ver.textContent = '';
    return;
  }
  b.classList.remove('busy');
  b.hidden = !UPD.available;
  if (!UPD.available) return;
  b.title = 'فيه إصدار أحدث متاح — اضغط هنا لتحديث البرنامج';
  if (txt) txt.textContent = 'يوجد تحديث جديد';
  if (ver) ver.textContent = UPD.latest || '';
  b.onclick = () => { const btn = $('#btnUpdate'); if (btn && !btn.disabled) btn.click(); };
}
function updBusy(v) { UPD.busy = !!v; applyUpdBadge(); }
// فحص صامت عند فتح البرنامج (ومن وقت لوقت) — مفيش أي نافذة، مجرد بادج
async function updAutoCheck(force) {
  if (UPD.busy) return;
  if (!force && UPD.checked) return;
  if (!force && Date.now() - UPD.lastTry < 600000) return;
  if (navigator.onLine === false) return;
  UPD.lastTry = Date.now();
  try {
    const chk = await api('POST', '/api/update/check', { silent: true });
    if (chk && chk.silentError) return;      // النت قطع — نسيب الحالة زي ما هي من غير إزعاج
    UPD.checked = true;
    UPD.available = !!(chk && chk.available);
    UPD.latest = (chk && chk.latest) || '';
    UPD.current = (chk && chk.current) || '';
    applyUpdBadge();
  } catch (e) { UPD.checked = false; }   // النت قطع — من غير أي إزعاج، نجرب تاني بعدين
}
window.UPD = UPD; window.updAutoCheck = updAutoCheck; window.applyUpdBadge = applyUpdBadge;

async function renderSettings() {
  // 1.5.29: عرض ورق الطابعة (58/80) من الإعدادات
  const paperW = String((S.settings || {}).paperWidth || '80') === '58' ? '58' : '80';
  // 1.5.31: مقاس استيكر الباركود
  const numMm = (v, d) => Number(String(v == null ? '' : v).replace(/[^0-9.]/g, '')) || d;
  const stkW = numMm((S.settings || {}).stickerW, 40);
  const stkH = numMm((S.settings || {}).stickerH, 30);
  if (!S.manager) return renderLockedSettings();
  const st = await api('GET', '/api/state');
  S.settings = st.settings; syncManagerFlag();
  // 1.5.21: جدول «آخر العمليات» اتشال من الإعدادات — السجل بيفضل في ملف جوه مجلد البيانات للدعم
  const [bk, demo] = await Promise.all([
    api('GET', '/api/backups'), api('GET', '/api/demo')
  ]);
  await loadCatsFull();
  const logo = S.settings.storeLogo || '';
  $('#settingsPane').innerHTML =
    '<div class="panel"><h4>بيانات المحل</h4><div class="setform">' +
      '<div class="f"><label for="sName">اسم المحل</label><div class="in">' +
        '<input id="sName" value="' + esc(S.settings.storeName) + '"><small>بيظهر في أول الشاشة وعلى الفاتورة</small></div></div>' +
      '<div class="f"><label>لوجو المحل</label><div class="in"><div class="logorow">' +
        '<div class="lgprev" id="logoPrev">' + (logo
          ? '<img src="/img/' + encodeURIComponent(logo) + '" alt="">'
          : ICON('hanger')) + '</div>' +
        '<button class="btn" id="logoPick">' + ICON('plus') + 'اختيار صورة</button>' +
        (logo ? '<button class="btn" id="logoClear">مسح</button>' : '') +
        '<input type="file" id="logoFile" accept="image/*" hidden></div>' +
        '<small>مربع أفضل — بيظهر مكان الشماعة فوق</small></div></div>' +
      '<div class="f"><label for="sPhone">التليفون</label><div class="in"><input id="sPhone" value="' + esc(S.settings.storePhone) + '"></div></div>' +
      '<div class="f"><label for="sAddr">العنوان</label><div class="in"><input id="sAddr" value="' + esc(S.settings.storeAddr) + '"></div></div>' +
      '<div class="f"><label for="sUser">اسم الكاشير</label><div class="in">' +
        '<input id="sUser" value="' + esc(S.settings.userName || '') + '"><small>بيظهر فوق جنب التاريخ</small></div></div>' +
      '<div class="f"><label for="sRent">الإيجار الشهري (' + cur() + ')</label><div class="in">' +
        '<input id="sRent" inputmode="decimal" value="' + pToEgp(S.settings.rent) + '"><small>بيتوزّع على أيام الشهر في التقارير</small></div></div>' +
      '<div class="f"><label for="sLow">حد تنبيه المخزون</label><div class="in">' +
        '<input id="sLow" inputmode="numeric" value="' + esc(S.settings.lowStock) + '"><small>لما الكمية توصل الرقم ده أو أقل، الكارت يبقى أحمر</small></div></div>' +
      '<div class="f"><label for="sTax">نسبة الضريبة (%)</label><div class="in">' +
        '<input id="sTax" inputmode="decimal" value="' + esc(S.settings.taxRate || '14') + '"></div></div>' +
      '<div class="f"><label for="sPolicy">سياسة الاستبدال والاسترجاع</label><div class="in">' +
        '<input id="sPolicy" value="' + esc(S.settings.returnPolicy || '') + '"><small>بتنطبع في آخر الفاتورة (مثال: الاستبدال خلال ١٤ يوم بشرط الفاتورة)</small></div></div>' +
      '<div class="f"><label for="sTaxNo">رقم التسجيل الضريبي</label><div class="in">' +
        '<input id="sTaxNo" value="' + esc(S.settings.taxNumber || '') + '"><small>اختياري — بيظهر في الفاتورة</small></div></div>' +
      '<div class="f"><label for="sTaxOn">الضريبة على الفاتورة</label><div class="in">' +
        '<label class="chk"><input type="checkbox" id="sTaxOn"' + (String(S.settings.taxOn) === '1' ? ' checked' : '') + '> تحسب الضريبة على كل فاتورة</label></div></div>' +
    '</div><div class="setbar"><button class="btn primary" id="sSave">' + ICON('check') + 'حفظ الإعدادات</button>' +
      '<span class="hint">الحفظ بيطبّق التغييرات فورًا</span></div></div>' +
    '<div class="panel"><h4>تحديث البرنامج <small>بيشتغل بالنت وقت الضغط بس — الشغل العادي أوفلاين</small></h4><div class="setform">' +
      '<div class="f"><label>الإصدار الحالي</label><div class="in"><b id="verNow">' + esc(st.version || '') + '</b>' +
        '<small>ده الإصدار اللي شغال دلوقتي على الجهاز</small></div></div>' +
      '<div class="f"><label>التحديث</label><div class="in"><div class="logorow">' +
        '<button class="btn primary" id="btnUpdate">' + ICON('refresh') + 'تحديث</button>' +
        '<span class="updbadge" id="updBadge" hidden title="فيه إصدار أحدث متاح — اضغط لتحديث البرنامج">' +
          '<i class="dot"></i><span id="updBadgeTxt">يوجد تحديث جديد</span><span class="v" id="updBadgeV"></span></span>' +
        '<span class="hint" id="updMsg">اضغط «تحديث» يفحص لو فيه إصدار أحدث، ينزّله ويتأكد منه، وبعدين يعيد التشغيل</span></div>' +
      '<div class="hint" id="updVer" style="margin-top:6px">إصدارك الحالي: <b>—</b></div>' +
        '<small>بيستبدل ملفات البرنامج بس — بيانات المحل والنسخ الاحتياطي وصور المنتجات مش بتتلمس</small></div></div>' +
    '</div></div>' +
    '<div id="clockLine" class="calm-line" style="display:none"></div>' +
    '<div class="panel"><h4>النسخ الاحتياطي <small>نسخة أوتوماتيك كل يوم أول ما البرنامج يفتح</small></h4>' +
      '<div class="bkrow"><span class="bkinfo">آخر نسخة: <b>' + esc(bkLastText(bk.backups)) + '</b></span>' +
        '<button class="btn" id="bkNow">' + ICON('save') + 'اعمل نسخة دلوقتي</button>' +
        '<button class="btn ghost" id="bkAll">كل النسخ' + (bk.backups.length ? ' (' + bk.backups.length + ')' : '') + '</button>' +
      '</div>' +
      '<div class="hint" style="margin-top:10px">مجلد البيانات: <b dir="ltr" style="unicode-bidi:plaintext">' + esc(st.dataDir) + '</b>' +
        '<br>المكان ده ثابت على الجهاز — أي نسخة جديدة من البرنامج هتلاقي نفس البيانات، وفولدر البرنامج مبيتلمسش.</div>' +
      '<div id="dataOtherBox" style="margin-top:8px"></div></div>' +
      '<div class="panel" id="extPanel"></div>' +
      '<div class="panel" id="dataPanel"></div>' +
    '<div class="panel"><h4>صلاحيات الكاشير <small>وضع الكاشير بيخفي التكلفة والربح ويمنع الحذف والمرتجع</small></h4>' +
      '<div class="row"><input class="inp" id="pinSet" type="password" inputmode="numeric" placeholder="رقم المدير (٦ أرقام على الأقل)" style="max-width:240px">' +
        '<button class="btn" id="pinSave">حفظ الرقم</button>' +
        (S.settings.hasPin ? '<button class="btn danger" id="pinClear">حذف الرقم</button>' : '') +
        (S.settings.hasPin
          ? '<button class="btn danger" id="lockNow">قفل البرنامج (وضع كاشير)</button>'
          : '<span class="hint">مفيش رقم محفوظ — البرنامج بيفتح على طول. سجّل رقم لو عايز تقفله على وضع الكاشير</span>') +
      '</div></div>' +
    catsPanel('product', 'تصنيفات الأصناف') +
    catsPanel('expense', 'بنود المصاريف') +
    '<div class="panel"><h4>الطباعة <small>جرّب الطابعة قبل أول بيعة حقيقية</small></h4>' +
      '<div class="setform"><div class="f"><label for="sPaper">عرض ورق الطابعة</label><div class="in">' +
        '<select class="inp" id="sPaper">' +
          '<option value="80"' + (paperW === '80' ? ' selected' : '') + '>80 مم — عرض الطباعة 72 مم (XPrinter SX-82V وأمثالها)</option>' +
          '<option value="58"' + (paperW === '58' ? ' selected' : '') + '>58 مم — عرض الطباعة 48 مم</option>' +
        '</select>' +
        '<small>اختار نفس مقاس الورق اللي في الطابعة، وبعدين احفظ. لو المقاس غلط السطور بتتقص من الجنب — ' +
        'بعد الحفظ جرّب «طباعة تجريبية» وشوف الورقة.</small></div></div></div>' +
      '<div class="setform" style="margin-top:10px"><div class="f"><label for="sPrinter">الطابعة</label><div class="in">' +
        '<div class="row" style="gap:8px">' +
          '<select class="inp" id="sPrinter"><option value="">— الطباعة من نافذة ويندوز —</option></select>' +
          '<button class="btn ghost" id="prnReload" type="button">تحديث القايمة</button></div>' +
        '<small>بتظهر طابعات ويندوز المثبتة بأسمائها (مش أسماء البورتات). لو اخترت طابعة، البرنامج يبعت لها ' +
        'الطباعة مباشرة من غير نافذة ويندوز — ولو مش قادر، بيطبع من النافذة زي الأول.</small></div></div></div>' +
      '<div class="setform" style="margin-top:10px"><div class="f"><label for="sStW">مقاس استيكر الباركود</label><div class="in">' +
        '<div class="row" style="gap:8px;align-items:center">' +
          '<input class="inp" id="sStW" type="text" inputmode="decimal" value="' + stkW + '" style="max-width:90px">' +
          '<span>مم عرض</span>' +
          '<input class="inp" id="sStH" type="text" inputmode="decimal" value="' + stkH + '" style="max-width:90px">' +
          '<span>مم ارتفاع</span>' +
          '<button class="btn ghost" id="stkPreview" type="button">' + ICON('barcode') + 'معاينة استيكر</button></div>' +
        '<small>ده مقاس ورق الاستيكر في طابعة الباركود (الشائع 40×30 مم). كل صنف ليه زرار باركود في شاشة الأصناف ' +
        'بيطبع استيكره لوحده بعدد النسخ اللي تحدده، وبمعاينة قبل الطباعة.</small></div></div></div>' +
      '<div class="row" style="margin-top:10px"><button class="btn" id="test80">' + ICON('print') + 'طباعة تجريبية على ورق ' + paperW + 'مم</button>' +
      '<button class="btn" id="testA4">' + ICON('print') + 'طباعة تجريبية A4</button>' +
      '<span class="hint">بتطبع فاتورة وهمية للتأكد إن الطابعة مضبوطة والورق مظبوط</span></div></div>' +
    '<div class="panel"><h4>تصدير لإكسل</h4><div class="row">' +
      '<button class="btn" id="expSales">' + ICON('save') + 'تصدير المبيعات (CSV)</button>' +
      '<button class="btn" id="expExp">' + ICON('save') + 'تصدير المصاريف (CSV)</button>' +
      '<span class="hint">ملف يفتح في إكسل بترميز عربي صح</span></div></div>' +
    '<div class="panel"><h4>بيانات تجريبية <small>للتدريب والشرح</small></h4>' +
      '<p class="hint" style="margin-bottom:10px">' +
        (demo.products || demo.sales
          ? 'محمّلة دلوقتي: ' + demo.products + ' صنف و' + demo.sales + ' فاتورة و' + demo.expenses + ' مصروف و' + demo.counts + ' جرد تجريبي.'
          : 'مش محمّلة. تحميلها بيضيف ' + (demo.demoTotal || 0) + ' صنف و٣ فواتير ومصروفين وجرد للتجربة.') +
        (demo.realSales || demo.realProducts
          ? '<br>عندك كمان ' + demo.realProducts + ' صنف و' + demo.realSales + ' فاتورة حقيقية — مش هيتلمسوا.'
          : '') + '</p>' +
      '<div class="row"><button class="btn primary" id="demoLoad">حمّل بيانات تجريبية</button>' +
      '<button class="btn danger" id="demoClear">امسح البيانات التجريبية</button></div></div>';

  ($('#sSave')||{}).onclick = async () => {
    try {
      const saved = await api('PUT', '/api/settings', {
        storeName: $('#sName').value.trim() || 'محل الملابس',
        storePhone: $('#sPhone').value.trim(),
        storeAddr: $('#sAddr').value.trim(),
        rent: egpToP($('#sRent').value),
        lowStock: Number($('#sLow').value) || 3,
        userName: $('#sUser').value.trim() || 'مدير النظام',
        storeLogo: S.pendingLogo !== undefined ? S.pendingLogo : (S.settings.storeLogo || ''),
        returnPolicy: $('#sPolicy') ? $('#sPolicy').value.trim() : (S.settings.returnPolicy || ''),
        taxNumber: $('#sTaxNo') ? $('#sTaxNo').value.trim() : (S.settings.taxNumber || ''),
        taxRate: String(Math.max(0, Math.min(100, Number($('#sTax').value) || 0))),
        taxOn: $('#sTaxOn').checked ? '1' : '0',
        paperWidth: ($('#sPaper') ? $('#sPaper').value : ((S.settings || {}).paperWidth || '80')),
        printerName: ($('#sPrinter') ? $('#sPrinter').value : ((S.settings || {}).printerName || '')),
        stickerW: ($('#sStW') ? $('#sStW').value : ((S.settings || {}).stickerW || '40')),
        stickerH: ($('#sStH') ? $('#sStH').value : ((S.settings || {}).stickerH || '30'))
      });
      if (saved && saved.settings) { S.settings = saved.settings; syncManagerFlag(); }
      toast('اتحفظ');
      S.pendingLogo = undefined;
      applySettingsToHeader();
      // 1.5.29: نسبة الضريبة الجديدة تظهر في السلة على طول من غير ما تضيف صنف
      try { renderCart(); } catch (e) {}
      refreshStats();
      renderSettings();
    } catch (e) { toast(e.message, true); }
  };
  // اللوجو بيتحفظ مع زرار «حفظ الإعدادات» زي باقي الخانات — مش لوحده
  const pickLogo = async (file) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) return toast('الصورة أكبر من ٤ ميجا — اختار صورة أصغر', true);
    try {
      const dataUrl = await readImageScaled(file, 600);
      const up = await api('POST', '/api/upload', { dataUrl });
      S.pendingLogo = up.image;
      const prev = $('#logoPrev');
      if (prev) prev.innerHTML = '<img src="/img/' + encodeURIComponent(up.image) + '" alt="">';
      toast('اللوجو اتظبط — دوس «حفظ الإعدادات»');
    } catch (e) { toast(e.message, true); }
  };
  ($('#logoPick')||{}).onclick = () => $('#logoFile').click();
  ($('#logoFile')||{}).onchange = (e) => pickLogo(e.target.files[0]);
  const clr = $('#logoClear');
  if (clr) clr.onclick = () => {
    S.pendingLogo = '';
    const prev = $('#logoPrev');
    if (prev) prev.innerHTML = ICON('hanger');
    toast('اللوجو هيتشال لما تدوس «حفظ الإعدادات»');
  };

  // 1.5.30: قايمة طابعات ويندوز — بأسمائها الحقيقية، وبتتحفظ في الإعدادات
  const fillPrinters = async () => {
    const sel = $('#sPrinter');
    if (!sel) return;
    const cur = String((S.settings || {}).printerName || '');
    try {
      const r = await api('GET', '/api/printers');
      const sel2 = $('#sPrinter');
      if (!sel2) return;
      sel2.innerHTML = '<option value="">— الطباعة من نافذة ويندوز —</option>';
      (r.printers || []).forEach(p => {
        const o = document.createElement('option');
        o.value = p.name;
        o.textContent = p.name + (p.isDefault ? ' (الافتراضية)' : '');
        sel2.appendChild(o);
      });
      if (cur && !(r.printers || []).some(p => p.name === cur)) {
        const o = document.createElement('option');
        o.value = cur; o.textContent = cur + ' (مش ظاهرة دلوقتي)';
        sel2.appendChild(o);
      }
      sel2.value = cur;
      if (!(r.printers || []).length && r.note) {
        const o = document.createElement('option');
        o.value = ''; o.textContent = r.note;
        sel2.appendChild(o);
        sel2.value = '';
      }
    } catch (e) { /* القايمة مش متاحة — بنطبع من النافذة */ }
  };
  fillPrinters();
  ($('#prnReload')||{}).onclick = () => { fillPrinters(); toast('بيحدّث قايمة الطابعات…'); };
  // 1.5.31: معاينة استيكر من الإعدادات (أول صنف عنده باركود)
  ($('#stkPreview')||{}).onclick = async () => {
    try {
      const list = (await api('GET', '/api/products')).products || [];
      const p = list.find(x => (x.variants || []).some(v => v.code));
      if (!p) return toast('مفيش صنف ليه باركود لسه', true);
      openSticker(p);
    } catch (e) { toast(e.message, true); }
  };

  ($('#bkNow')||{}).onclick = async () => {
    // 1.5.33: لو النسخة فشلت بنقول السبب — مفيش «اتعملت» من غير ملف سليم
    try {
      const r = await api('POST', '/api/backup');
      toast(r.ok ? 'نسخة اتعملت: ' + r.name : ('النسخة فشلت — ' + (r.error || 'جرّب تاني')), !r.ok);
    } catch (e) { toast('النسخة فشلت — ' + e.message, true); }
    renderSettings();
  };
  const bkAll = $('#bkAll');
  if (bkAll) bkAll.onclick = openAllBackups;
  ($('#test80')||{}).onclick = () => printNow('test', null, '80');

  // نسخة احتياطية خارجية على فلاشة أو فولدر
  (async function extPanel() {
    const box = $('#extPanel');
    if (!box) return;
    let info = { drives: [], state: {} };
    try { info = await api('GET', '/api/drives'); } catch (e) {}
    const st = info.state || {};
    const drives = info.drives || [];
    // سطر واحد هادي: لو ناقصة بيقول كام يوم، ولو موجودة بيقول آخر نسخة — والزرار جنبه
    const staleTxt = extStaleText(st) ||
      (st.last
        ? 'آخر نسخة خارجية: ' + st.last + (st.file ? ' — ' + st.file : '') + (st.size ? ' (' + (st.size / 1024).toFixed(0) + ' KB)' : '')
        : 'لسه مفيش نسخة خارجية');
    box.innerHTML = '<h4>نسخة احتياطية خارجية <small>على فلاشة أو فولدر على الجهاز</small></h4>' +
      '<div id="extStaleLine" class="calm-line">' +
        '<span>' + esc(staleTxt) + '</span><button class="btn" id="extNow">' + ICON('check') + 'نسخة الآن</button></div>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap">' +
        (drives.length ? '<label class="fld"><span>القرص</span><select class="inp" id="extDrive" style="min-width:150px">' +
          drives.map(d => '<option value="' + esc(d.path) + '">' + esc(d.label) + '</option>').join('') + '</select></label>' : '') +
        '<label class="fld" style="flex:1;min-width:240px"><span>الفولدر (مثال: E:\\backup أو فولدر جوجل درايف)</span>' +
          '<input class="inp" id="extDir" dir="ltr" value="' + esc(st.dir || '') + '" placeholder="E:\\backup"></label>' +
      '</div>' +
      '<div id="extList" style="margin-top:10px"></div>';
    if (drives.length && st.dir) {
      const sel = $('#extDrive');
      const hit = drives.find(d => String(st.dir).toUpperCase().startsWith(String(d.path).toUpperCase()));
      if (hit) sel.value = hit.path;
    }
    const refreshList = async (dir) => {
      const el = $('#extList');
      if (!el) return;
      if (!dir) { el.innerHTML = ''; return; }
      try {
        const l = await api('GET', '/api/backup/external/list?dir=' + encodeURIComponent(dir));
        const files = (l.files || []).slice(0, 10);
        el.innerHTML = files.length
          ? '<div class="sumline" style="margin-bottom:6px">' + (l.files || []).length + ' نسخة في الفولدر ده</div>' +
            '<table class="tbl"><thead><tr><th>الملف</th><th class="c">الحجم</th><th></th></tr></thead><tbody>' +
            files.map(f => '<tr><td dir="ltr">' + esc(f.name) + '</td><td class="c">' + (f.size / 1024).toFixed(0) + ' KB</td>' +
              '<td class="act"><button class="btn ghost" data-extrest="' + esc(f.path) + '">استرجاع</button></td></tr>').join('') +
            '</tbody></table>'
          : '<div class="hint">مفيش نسخ في الفولدر ده لسه</div>';
        $$('#extList [data-extrest]').forEach(b => b.onclick = async () => {
          if (!confirm('ترجع البيانات من النسخة:\n' + b.dataset.extrest + '\n\nهعمل نسخة أمان من بياناتك الحالية الأول. نكمل؟')) return;
          try {
            await api('POST', '/api/backup/external/restore', { file: b.dataset.extrest });
            toast('تمام — البرنامج هيقفل ويعيد التشغيل بالنسخة دي');
          } catch (e) { toast(e.message, true); }
        });
      } catch (e) { el.innerHTML = '<div class="hint">' + esc(e.message) + '</div>'; }
    };
    refreshList(st.dir || '');
    const drv = $('#extDrive');
    if (drv) drv.onchange = () => { const d = $('#extDir'); if (d && !d.value.trim()) d.value = drv.value; };
    const doExtNow = async () => {
      let dir = String($('#extDir').value || '').trim();
      if (!dir && drv) { dir = drv.value; $('#extDir').value = dir; }
      if (!dir) return toast('اختار القرص أو اكتب مسار الفولدر', true);
      try {
        const r = await api('POST', '/api/backup/external', { dir });
        toast('اتعملت نسخة خارجية: ' + r.name + ' (' + (r.size / 1024).toFixed(0) + ' KB)');
        applyExtWarn({ stale: false });
        renderSettings();
      } catch (e) { toast(e.message, true); }
    };
    ($('#extNow')||{}).onclick = doExtNow;
  })();

  // الرئيسية: لو المكان الثابت فاضي وفيه بيانات محل على الجهاز — صندوق واضح في كارت الفاتورة
  // مكان البيانات + تنبيه لو فيه نسخة تانية على الجهاز فيها فواتير أكتر
  (async function dataPanel() {
    const box = $('#dataPanel');
    if (!box) return;
    let info;
    try { info = await api('GET', '/api/data/info'); }
    catch (e) { box.innerHTML = '<h4>مكان البيانات</h4><div class="hint">' + esc(e.message) + '</div>'; return; }
    const others = info.others || [];
    box.innerHTML = '<h4>مكان البيانات <small>ثابت على الجهاز — مش جوّه فولدر البرنامج</small></h4>' +
      '<div class="hint" style="margin-bottom:6px"><b dir="ltr" style="unicode-bidi:plaintext">' + esc(info.dataDir) + '</b></div>' +
      (info.migrated
        ? '<div class="okbox" style="padding:10px 12px;border-radius:10px;background:#eef8f2;color:#1c7c54;font-weight:700;font-size:12.5px">' +
          esc(info.migrationMessage) + (info.backup ? ' (نسخة احتياطية: ' + esc(info.backup) + ')' : '') + '</div>'
        : '') +
      (others.length
        ? '<div class="warnbox" style="margin-top:10px;padding:12px;border-radius:12px;background:#fff6e5;border:1.5px solid #f0d9a8">' +
          '<b style="color:#8a5a00">لقيت بيانات تانية على الجهاز</b>' +
          others.map(o => '<div style="margin-top:8px;font-size:12.5px">في <b dir="ltr" style="unicode-bidi:plaintext">' + esc(o.dir) + '</b> ' +
            'فيها <b>' + o.invoices + '</b> فاتورة — أكتر من اللي عندك دلوقتي.' +
            '<div style="margin-top:6px"><button class="btn primary" data-import="' + esc(o.dir) + '">استوردها</button></div></div>').join('') +
          '<div class="hint" style="margin-top:8px">مش هعمل أي حاجة لوحدي — دوس «استوردها» وأنا هعمل نسخة احتياطية وأنقل البيانات وأقفل البرنامج، تفتحه تاني وتلاقيها.</div>' +
          '</div>'
        : '');
    $$('#dataPanel [data-import]').forEach(b => b.onclick = async () => {
      const dir = b.dataset.import;
      if (!confirm('استيراد البيانات من:\n' + dir + '\n\nهعمل نسخة احتياطية من بياناتك الحالية الأول. نكمل؟')) return;
      try {
        await api('POST', '/api/data/import', { dir });
        toast('تمام — البرنامج هيقفل عشان ينقل البيانات. افتحه تاني بعد ثانيتين.');
      } catch (e) { toast(e.message, true); }
    });
  })();
  ($('#testA4')||{}).onclick = () => printNow('test', null, 'a4');
  // التصدير للمدى المختار كله (من أول الشهر لآخر يوم فيه) مش يوم واحد
  const expRange = () => {
    const today = localToday();
    const m = S.reportMonth;
    if (!m) return '&from=' + today + '&to=' + today;
    const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
    const lastDay = new Date(y, mo, 0).getDate();
    let to = m + '-' + String(lastDay).padStart(2, '0');
    if (to > today) to = today;                 // الشهر الحالي: لحد النهاردة
    return '&from=' + m + '-01&to=' + to;
  };
  // 1.5.33: التصدير بيتنزّل كملف بعد ما نتأكد إنه اتعمل فعلًا — مش صفحة خطأ مكان الملف
  const doExport = async (type) => {
    const url = '/api/export?type=' + type + expRange();
    try {
      const r = await fetch(url, { headers: { 'X-CS-Client': '1', 'X-Local-Now': localNow(),
        ...(S.pin ? { 'X-Manager-Pin': String(S.pin) } : {}) } });
      if (!r.ok) {
        let msg = 'التصدير فشل (' + r.status + ')';
        try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (e) {}
        return toast(msg, true);
      }
      const blob = await r.blob();
      if (!blob || !blob.size) return toast('الملف طلع فاضي — مفيش بيانات في المدى ده', true);
      const cd = String(r.headers.get('Content-Disposition') || '');
      const m = /filename="([^"]+)"/.exec(cd);
      const name = m ? m[1] : (type + '.csv');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      const rows = Number(r.headers.get('X-Export-Rows') || 0);
      toast('اتنزّل ملف الإكسل — ' + (rows ? rows + ' سطر · ' : '') + Math.max(1, Math.round(blob.size / 1024)) + ' كيلو');
    } catch (e) { toast('التصدير فشل: ' + (e.message || ''), true); }
  };
  ($('#expSales')||{}).onclick = () => doExport('sales');
  ($('#expExp')||{}).onclick = () => doExport('expenses');
  $$('#settingsPane [data-catadd]').forEach(b => b.onclick = () =>
    openNewCategory(b.dataset.catadd, async () => { await loadCatsFull(); renderSettings(); }));
  $$('#settingsPane [data-catimg]').forEach(b => b.onclick = () => {
    const kind = b.closest('[data-catkind]').dataset.catkind;
    openCatImage(kind, b.dataset.catimg);
  });
  $$('#settingsPane [data-catren]').forEach(b => b.onclick = async () => {
    const kind = b.closest('[data-catkind]').dataset.catkind;
    const from = b.dataset.catren;
    $('#modalSheet').innerHTML =
      '<h3><span>تعديل اسم التصنيف</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody"><label class="fld"><span>الاسم الجديد</span>' +
        '<input class="inp" id="crName" value="' + esc(from) + '"></label>' +
        '<div class="hint">الاسم هيتغير على كل الأصناف اللي في التصنيف ده.</div></div>' +
      '<div class="foot"><button class="btn ghost" id="crCancel">إلغاء</button>' +
        '<button class="btn primary" id="crSave">حفظ</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#crCancel')||{}).onclick = closeModal;
    ($('#crSave')||{}).onclick = async () => {
      const to = String($('#crName').value || '').trim();
      if (!to) return toast('اكتب الاسم الجديد', true);
      try {
        const r = await api('POST', '/api/categories/rename', { kind, from, to });
        closeModal();
        toast('اتغير على ' + r.changed + ' سجل');
        await loadCatsFull();
        renderSettings();
      } catch (e) { toast(e.message, true); }
    };
  });
  $$('#settingsPane [data-catdel]').forEach(b => b.onclick = async () => {
    const kind = b.closest('[data-catkind]').dataset.catkind;
    const name = b.dataset.catdel;
    const list = (kind === 'expense' ? (S.catsExpAll || []) : (S.catsAll || [])).filter(x => x.name !== name);
    const cur = (kind === 'expense' ? (S.catsExpAll || []) : (S.catsAll || [])).find(x => x.name === name);
    if (!cur) return;
    if (!cur.used) {
      if (!confirm('تحذف «' + name + '»؟')) return;
      try { await api('POST', '/api/categories/remove', { kind, name }); toast('اتحذف'); await loadCatsFull(); renderSettings(); }
      catch (e) { toast(e.message, true); }
      return;
    }
    $('#modalSheet').innerHTML =
      '<h3><span>حذف «' + esc(name) + '»</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody"><p class="hint">فيه ' + cur.used + ' ' + (kind === 'expense' ? 'مصروف' : 'صنف') +
        ' في التصنيف ده. اختار تصنيف بديل يتنقلوا عليه:</p>' +
        '<label class="fld"><span>التصنيف البديل</span><select class="inp" id="cdTo">' +
          list.map(x => '<option value="' + esc(x.name) + '">' + esc(x.name) + '</option>').join('') +
        '</select></label></div>' +
      '<div class="foot"><button class="btn ghost" id="cdCancel">إلغاء</button>' +
        '<button class="btn danger" id="cdGo">حذف ونقل</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#cdCancel')||{}).onclick = closeModal;
    ($('#cdGo')||{}).onclick = async () => {
      try {
        const r = await api('POST', '/api/categories/remove', { kind, name, replaceWith: $('#cdTo').value });
        closeModal();
        toast('اتحذف واتنقل ' + r.moved + ' سجل');
        await loadCatsFull();
        renderSettings();
      } catch (e) { toast(e.message, true); }
    };
  });
  ($('#pinSave')||{}).onclick = async () => {
    const pin = $('#pinSet').value.trim();
    if (!/^\d{6,8}$/.test(pin)) return toast('رقم المدير ٦ أرقام على الأقل', true);
    try {
      await api('POST', '/api/manager/pin', { pin });
      S.pin = pin;
      S.settings.hasPin = true;              // عشان زرار القفل يظهر على طول
      toast('رقم المدير اتحفظ — تقدر تقفل البرنامج على وضع الكاشير');
      renderSettings();
    } catch (e) { toast(e.message, true); }
  };
  // 1.5.17: حذف رقم المدير نهائيًا — مفيش وضع كاشير خالص
  const pinClear = $('#pinClear');
  if (pinClear) pinClear.onclick = async () => {
    if (!confirm('تحذف رقم المدير؟ البرنامج هيفتح على طول من غير رقم، ووضع الكاشير هيتقفل خالص.')) return;
    try {
      await api('POST', '/api/manager/pin/clear', {});
      S.settings.hasPin = false;
      S.settings.lockMode = '0';
      S.pin = '';
      S.manager = true;
      toast('الرقم اتحذف — البرنامج بيفتح من غير رقم');
      renderSettings();
      renderGrid();
      if (window.applyCashierUI) applyCashierUI();
    } catch (e) { toast(e.message, true); }
  };
  const lockBtn = $('#lockNow');
  if (lockBtn) lockBtn.onclick = async () => {
    if (!confirm('تقفل البرنامج على وضع الكاشير؟')) return;
    try {
      await api('POST', '/api/manager/lock', { on: true });
      S.pin = ''; S.manager = false;
      toast('البرنامج اتقفل — وضع كاشير');
      showView('sale');
      // 1.5.29: نجيب الأرقام من جديد بعد القفل عشان أرقام المدير (الربح/التكلفة) تختفي فورًا
      try { await refreshStats(); } catch (e) {}
      renderSettings();
      renderGrid();
    } catch (e) { toast(e.message, true); }
  };
  ($('#demoLoad')||{}).onclick = async () => {
    try {
      const r = await api('POST', '/api/demo/load');
      toast('البيانات التجريبية اتحمّلت: ' + r.demo.products + ' صنف و' + r.demo.sales + ' فاتورة');
      await loadProducts(); await refreshStats(); renderSettings();
    } catch (e) { toast(e.message, true); }
  };
  ($('#demoClear')||{}).onclick = async () => {
    const d = await api('GET', '/api/demo');
    const n = d.products + d.sales + d.expenses + d.counts;
    if (!n) return toast('مفيش بيانات تجريبية تتحذف', true);
    let msg = 'هيتشال ' + n + ' سجل تجريبي (' + d.products + ' صنف، ' + d.sales + ' فاتورة، ' +
      d.expenses + ' مصروف، ' + d.counts + ' جرد).';
    if (d.realProducts || d.realSales) {
      msg += '\n\nعندك ' + d.realProducts + ' صنف و' + d.realSales + ' فاتورة حقيقية — مش هيتلمسوا خالص.';
    }
    if (!confirm(msg + '\n\nنكمل؟')) return;
    try {
      const r = await api('POST', '/api/demo/clear');
      toast('اتشال ' + r.result.removed.products + ' صنف تجريبي و' + r.result.removed.sales + ' فاتورة تجريبية');
      await loadProducts(); await refreshStats(); renderSettings();
    } catch (e) { toast(e.message, true); }
  };

  // نافذة تأكيد التحديث (بدل نافذة المتصفح) — بتعرض الملاحظات وبتطمن المستخدم
  function updConfirm(chk) {
    return new Promise(resolve => {
      $('#modalSheet').innerHTML =
        '<h3>' + ICON('refresh') + 'إصدار جديد: ' + esc(chk.latest) + '</h3>' +
        '<p class="hint">اللي عندك دلوقتي: ' + esc(chk.current) + '</p>' +
        (chk.notes ? '<div class="updnotes">' + esc(chk.notes) + '</div>' : '') +
        '<ul class="updsteps">' +
          '<li>نسخة احتياطية تلقائية لقاعدة البيانات قبل أي حاجة</li>' +
          '<li>تنزيل التحديث والتأكد من بصمة الملف (SHA-256)</li>' +
          '<li>استبدال ملفات البرنامج وإعادة التشغيل لوحده</li>' +
        '</ul>' +
        '<div class="row"><button class="btn primary" id="updYes">تحديث الآن</button>' +
        '<button class="btn" id="updNo">مش دلوقتي</button></div>';
      openModal();
      modalPending = resolve;
      ($('#updYes')||{}).onclick = () => { modalPending = null; closeModal(); resolve(true); };
      ($('#updNo')||{}).onclick = () => { modalPending = null; closeModal(); resolve(false); };
    });
  }

  // أي رسالة خطأ لازم تطلع عربي مفهوم — لو جت إنجليزي (خطأ برمجي) بنستبدلها
  function arErr(e, prefix) {
    const m = String((e && e.message) || '');
    return /[\u0600-\u06FF]/.test(m) ? prefix + m : prefix + 'حصل خطأ غير متوقع — جرّب تاني، ولو اتكرر ابلغ الدعم الفني.';
  }
  window.arErr = arErr;

  // 1.5.18: نعرض إصدارك الحالي جنب الزرار عشان يبان هو على أنهي نسخة
  const updVer = $('#updVer');
  if (updVer) {
    api('GET', '/api/ping').then(p => {
      updVer.innerHTML = 'إصدارك الحالي: <b>' + esc(p.version) + '</b>';
    }).catch(() => {});
  }
  applyUpdBadge();          // البادج يظهر على طول لو فيه تحديث متاح من الفحص الصامت
  if (!UPD.busy) setTimeout(() => { updAutoCheck(false); }, 400);
  const updBtn = $('#btnUpdate');
  if (updBtn) updBtn.onclick = async () => {
    const msg = $('#updMsg');
    updBtn.disabled = true;
    msg.textContent = 'بيفحص آخر إصدار…';
    let chk;
    try { chk = await api('POST', '/api/update/check', {}); }
    catch (e) { msg.textContent = arErr(e, 'الفحص فشل: '); updBtn.disabled = false; return; }
    if (!chk.available) {
      UPD.available = false; UPD.latest = (chk && chk.latest) || ''; applyUpdBadge();
      msg.textContent = 'البرنامج محدّث — إصدارك ' + chk.current + ' وهو الأحدث على السيرفر' +
        (chk.latest && chk.latest !== chk.current ? ' (آخر إصدار منشور: ' + chk.latest + ')' : '') +
        (chk.source ? ' · المصدر: ' + (String(chk.source).indexOf('jsdelivr') >= 0 ? 'jsDelivr'
          : String(chk.source).indexOf('api.github') >= 0 ? 'GitHub API' : 'raw.githubusercontent') : '');
      updBtn.disabled = false;
      return;
    }
    UPD.available = true; UPD.latest = chk.latest || ''; UPD.current = chk.current || ''; applyUpdBadge();
    const okGo = await updConfirm(chk);
    if (!okGo) { msg.textContent = 'التحديث اتلغى — البرنامج زي ما هو'; updBtn.disabled = false; return; }
    msg.textContent = 'بيعمل نسخة احتياطية قبل التحديث…';
    try { await api('POST', '/api/backup'); } catch (e) {}
    msg.textContent = 'بينزّل ويتأكد من البصمة… لو النت قطع هيجرب لوحده تاني';
    // رسالة مطمّنة لو التحميل بقى بطيء (التحديث بيعيد المحاولة لوحده)
    const slow = setTimeout(() => {
      msg.textContent = 'النت قطع — بحاول من مصدر تاني…';
    }, 12000);
    let ap;
    updBusy(true);            // البادج يقول «بيحمّل التحديث…» طول ما التنزيل شغال
    try { ap = await api('POST', '/api/update/apply', {}); }
    catch (e) {
      clearTimeout(slow);
      updBusy(false);
      const m = String(e.message || '');
      msg.textContent = /جيت هاب|ETIMEDOUT|ENOTFOUND|الاتصال/.test(m)
        ? 'مش قادر أنزّل التحديث من الشبكة دي — حمّل الملف من اللينك اللي اتبعتلك وحدّثه يدوي. البرنامج زي ما هو.'
        : arErr(e, 'التحديث فشل: ') + ' — البرنامج زي ما هو';
      updBtn.disabled = false;
      return;
    }
    clearTimeout(slow);
    if (!ap.ok) { updBusy(false); msg.textContent = ap.error || 'التحديث فشل'; updBtn.disabled = false; return; }
    msg.textContent = 'اتنزّل واتأكد (بصمة مطابقة) — البرنامج بيعيد التشغيل…';
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      try {
        const p = await api('GET', '/api/ping');
        if (p && p.version && p.version !== chk.current) { clearInterval(t); location.reload(); return; }
      } catch (e) { /* السيرفر قافل وقت الاستبدال */ }
      if (tries > 45) {
        clearInterval(t);
        updBusy(false);
        updBtn.disabled = false;
        // 1.5.33: مفيش «التحديث اتحفظ» من غير تأكيد — بنقول الحقيقة ونسيب له يعيد المحاولة
        let now = '';
        try { const p = await api('GET', '/api/state'); now = p.version || ''; if (p.updateFailed) showUpdateFailed(p.updateFailed); } catch (e) {}
        msg.textContent = (now && now !== chk.current)
          ? ('النسخة الجديدة شغالة (' + now + ') — اقفل النافذة دي وافتح البرنامج تاني')
          : ('مش قادر أتأكد إن النسخة الجديدة قامت — البرنامج لسه على ' + (now || chk.current) +
             '. استنى شوية واضغط «تحديث» تاني، ولو فضلت كده اقفل البرنامج وافتحه من START.bat');
      }
    }, 2000);
  };
}

/* ---------- التنقل ---------- */
const RENDER = {
  sale: async () => { await loadProducts(); renderCart(); },
  sales: () => renderSalesPane(),
  products: renderProductsPane,
  expenses: renderExpenses,
  count: renderCount,
  reports: () => renderReports(S.reportMode),
  settings: renderSettings,
  // 1.5.35: الشاشات دي كانت ناقصة، فالريلود على #purchases كان يرجّع لشاشة البيع
  purchases: () => (window.renderPurchasesPane ? window.renderPurchasesPane() : null),
  customers: () => (window.renderCustomersPane ? window.renderCustomersPane() : null),
  suppliers: () => (window.renderSuppliersPane ? window.renderSuppliersPane() : null),
  close: () => (window.renderClosePane ? window.renderClosePane() : null),
  about: () => (window.renderAboutPane ? window.renderAboutPane() : null)
};

async function switchView(name) {
  S.view = name;
  if (location.hash !== '#' + name) { try { history.replaceState(null, '', '#' + name); } catch (e) {} }
  $$('.rail button').forEach(b => b.classList.toggle('on', b.dataset.view === name));
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'v-' + name));
  $('#cart').classList.toggle('hidden', name !== 'sale');
  $('#searchWrap').classList.toggle('hidden', name !== 'sale');
  $('#scanBtn').classList.toggle('hidden', name !== 'sale');
  try { await RENDER[name](); } catch (e) { toast(e.message, true); }
}

/* ---------- الأحداث ---------- */
$$('.rail button').forEach(b => b.onclick = () => switchView(b.dataset.view));

let qTimer = null;
$('#q').addEventListener('input', () => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { S.q = $('#q').value.trim(); loadProducts(); }, 160);
});
$('#q').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const val = $('#q').value.trim();
  if (!val) return;
  try {
    const hit = await api('GET', '/api/lookup?code=' + encodeURIComponent(val));
    const p = S.products.find(x => x.id === hit.product.id) || { id: hit.product.id, name: hit.product.name, price: hit.product.price, variants: [hit.variant] };
    const v = hit.variant || (p.variants || [])[0];
    if (!v) return toast('الصنف ده ملوش مقاسات مسجلة', true);
    addToCart(p, v);
    $('#q').value = '';
    S.q = '';
    loadProducts();
  } catch (err) {
    // مش موجود كباركود: لو شكله كود (أرقام) نقوله، وإلا يبقى بحث عادي
    if (/^\d{3,}$/.test(String(val || '').trim())) {
      toast('مفيش صنف بالكود ده: ' + val, true);
      $('#q').value = '';
      S.q = '';
      loadProducts();
      return;
    }
    S.q = val;
    loadProducts();
  }
});
($('#scanBtn')||{}).onclick = () => { $('#q').value = ''; $('#q').focus(); toast('امسح الباركود دلوقتي'); };
($('#discount')||{}).oninput = renderCart;
($('#btnSave')||{}).onclick = () => saveSale(true);
($('#btnPrint80')||{}).onclick = () => {
  if (!S.cart.length) return toast('الفاتورة فاضية', true);
  toast('اطبع الفاتورة الأول بعد الحفظ — اضغط «حفظ وطباعة»', true);
};
($('#btnPrintA4')||{}).onclick = () => {
  if (!S.cart.length) return toast('الفاتورة فاضية', true);
  toast('فاتورة A4 بتتطبع بعد الحفظ — اضغط «حفظ وطباعة»', true);
};
($('#btnNewProduct')||{}).onclick = () => openProductForm(null);
($('#btnLabels')||{}).onclick = () => {
  if (!S.products.length) return toast('مفيش أصناف', true);
  const per = confirm('ملصق لكل قطعة؟\n\nموافق = ملصق لكل قطعة في المخزون\nإلغاء = ملصق واحد لكل مقاس');
  const f = $('#printFrame');
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) {} };
  f.src = '/print/labels' + (per ? '?per=1' : '');
};
$$('#v-reports .chip').forEach(c => c.onclick = () => renderReports(c.dataset.rep));
// 1.5.17: مفيش قفل بدوسة برّه النافذة — القفل بس من × أو «إلغاء»
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') { e.stopPropagation(); e.preventDefault(); } });
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') { e.preventDefault(); } });
$('#modalSheet').addEventListener('input', () => { if (window.__draftTick) window.__draftTick(); });
$('#modalSheet').addEventListener('change', () => { if (window.__draftTick) window.__draftTick(); });
document.addEventListener('keydown', (e) => {
  // قارئ الباركود بيكتب زي الكيبورد: لو مفيش خانة مفتوحة، التركيز بيروح لخانة البحث
  const tag = (e.target && e.target.tagName) || '';
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
  if (!typing && !e.ctrlKey && !e.altKey && !e.metaKey && e.key && e.key.length === 1 && S.view === 'sale') {
    const q = $('#q');
    if (q && !q.closest('.hidden')) { q.focus(); }
  }
  if (e.key === 'Escape') closeModal();
  if (e.key === 'F2') { e.preventDefault(); $('#q').focus(); }
});

// ================= 1.5.17: Enter مش بيحفظ، ومسودة تلقائية لفورم الصنف =================
const DRAFT_KEY = 'cs.draft.product.v1';
function saveDraft(obj) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, at: Date.now(), d: obj })); } catch (e) {}
}
function readDraft() {
  try {
    const r = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!r || !r.d || r.v !== 1) return null;
    return r.d;
  } catch (e) { return null; }
}
function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) {} }
window.__draft = { read: readDraft, clear: clearDraft };

// Enter في أي خانة جوه نافذة/فورم = مفيش حفظ ومفيش فتح نافذة. الحفظ بالزرار بس.
// (في التكست أريا Enter بيفضل سطر جديد عادي)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== 'NumpadEnter') return;
  const t = e.target;
  if (!t || !t.closest) return;
  if (t.tagName === 'TEXTAREA') return;
  if (!t.closest('#modalSheet')) return;
  // 1.5.35: خانة رقم المدير Enter فيها لازم تدخّل — قبل كده الحارس ده كان بيمنع
  // الحدث قبل ما يوصل للخانة، فزرار Enter مكانش بيعمل حاجة خالص
  if (t.id === 'mgrPin' || t.id === 'pinIn' || t.dataset.enterSubmit === '1') return;
  e.preventDefault();
  e.stopPropagation();
  if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  // بدل ما يحصل حفظ، التركيز بيروح للخانة اللي بعدها
  const box = t.closest('#modalSheet');
  const fields = Array.from(box.querySelectorAll('input:not([type=file]):not([type=checkbox]):not([hidden]), select'))
    .filter(el => el.offsetParent !== null && !el.disabled && !el.readOnly);
  const i = fields.indexOf(t);
  if (i >= 0 && fields[i + 1]) { try { fields[i + 1].focus(); } catch (err) {} }
}, true);

boot();

/* ================= واجهة كحلي/ذهبي — طبقة الربط الجديدة ================= */
(function () {
  function iconFor(cat) {
    // بيرجع أيقونة النوع من اسم التصنيف، ولو مش معروف بيرجع شنطة
    cat = String(cat || '');
    const c = String(cat || '');
    if (/أطفال|اطفال|طفل|بيبي/.test(c)) return 'kids';
    if (/حزام|أحزمة|احزمة/.test(c)) return 'belt';
    if (/حذاء|أحذية|احذية|جزمة|شبشب/.test(c)) return 'shoes';
    if (/كاب|كابات|قبعة|طاقية/.test(c)) return 'cap';
    if (/بدلة|بدل|سوت|بليزر/.test(c)) return 'suit';
    if (/شورت/.test(c)) return 'shorts';
    if (/جيبة|جيبات|جيبه/.test(c)) return 'skirt';
    if (/كارديجان|تريكو|بلوفر|سويت|هودي/.test(c)) return 'knit';
    if (/بلوزة|بلوزات/.test(c)) return 'blouse';
    if (/فستان|فساتين|سواريه|تونيك|عباي/.test(c)) return 'dress';
    if (/جاكيت|جواكت|معطف|بالطو|جاكت/.test(c)) return 'jacket';
    if (/بنطل|بنطالون|جينز|سروال/.test(c)) return 'pants';
    if (/قميص|قمصان|شيرت|بولو/.test(c)) return 'shirt';
    if (/تيشيرت|تي شيرت/.test(c)) return 'tshirt';
    return 'bag';
  }
  window.__iconFor = iconFor;
  const iconOf = (p) => { const i = iconFor(p && p.cat); return i === 'bag' ? iconFor(p && p.name) : i; };

  /* ===== صور منتجات حقيقية (مدمجة جوه البرنامج — شغالة أوفلاين) ===== */
  const NAME_PHOTO = {
    'قميص كلاسيك قطن': 'shirt_classic',
    'قميص كتان صيفي': 'shirt_linen',
    'بلوزة دانتيل': 'blouse_lace',
    'كارديجان تريكو': 'knit',
    'تيشيرت قطن أبيض': 'tshirt',
    'تونيك كتان': 'tunic',
    'فستان سواريه': 'gown',
    'فستان ساتان كريمي': 'dress_white',
    'بنطلون جينز سليم': 'jeans',
    'بنطلون قماش كلاسيك': 'trousers',
    'بليزر بيج': 'blazer_beige',
    'طقم أطفال': 'kids_set'
  };
  function typeFor(txt) {
    const c = String(txt || '');
    if (/أطفال|اطفال|طفل|بيبي|كيدز/.test(c)) return 'kids_set';
    if (/كارديجان|تريكو|بلوفر|سويت|هودي/.test(c)) return 'knit';
    if (/دانتيل|بلوزة|بلوزات/.test(c)) return 'blouse_lace';
    if (/تونيك/.test(c)) return 'tunic';
    if (/سواريه|سهرة/.test(c)) return 'gown';
    if (/فستان|فساتين|عباي/.test(c)) return 'dress_white';
    if (/بليزر|بدلة|بدل|سوت/.test(c)) return 'blazer_beige';
    if (/طقم|أطقم/.test(c)) return 'set_casual';
    if (/جاكيت|جواكت|جاكت|معطف|بالطو|كوت/.test(c)) return 'blazer_beige';
    if (/جينز|دنيم/.test(c)) return 'jeans';
    if (/بنطل|بناط|بنطالون|سروال/.test(c)) return 'trousers';
    if (/قميص|قمصان|كتان/.test(c)) return 'shirt_linen';
    if (/تيشيرت|تي شيرت|تى شيرت|شيرت|بولو/.test(c)) return 'tshirt';
    return '';
  }
  function photoType(p) {
    const byName = NAME_PHOTO[String((p && p.name) || '').trim()];
    return byName || typeFor(p && p.name) || typeFor(p && p.cat) || 'tshirt';
  }
  // 1.5.17: مفيش صورة = مفيش صورة. مابنحطش صورة تانية غلط مكانها.
  const cardImg = (p) => (p && p.image) ? imgUrl(p.image) : '';
  const CAT_PHOTO = {
    '': 'all', 'أطقم': 'set', 'أطفال': 'kids', 'قمصان': 'shirt',
    'تيشيرتات': 'tshirt', 'بناطيل': 'pants', 'جواكت': 'jacket', 'فساتين': 'dress'
  };
  // صورة التصنيف: صورة واقعية من مكتبة الصور (نفس ستايل صور الأصناف)
  // 1.5.20: صورة المستخدم مقدسة — لو هو اختار صورة، بتفضل زي ما هي مهما كان الترحيل
  const catIconOf = (cat) => {
    const key = String(cat || '').trim();
    if (!key) return '/assets/c/all.jpg';          // «كل الأصناف»
    const rec = (S.catsAll || []).find(c => c.name === key);
    const img = (rec && rec.image) ? String(rec.image) : '';
    const userPicked = !!(rec && rec.imageUser);
    if (img && (userPicked || img !== 'other')) {
      if (img.indexOf('lp:') === 0) return '/assets/lib/' + encodeURIComponent(img.slice(3)) + '.jpg';  // مكتبة 1.5.24
      if (CAT_ICON_LIST.indexOf(img) >= 0) return '/assets/c/' + img + '.jpg';   // صورة من المكتبة القديمة
      return '/img/' + encodeURIComponent(img);                                   // ملف رفعه المستخدم
    }
    const auto = catIconFromName(key);
    if (auto && auto !== 'other') return '/assets/c/' + auto + '.jpg';
    return '';   // مفيش حاجة مطابقة → شكل محايد
  };
  const catImg = (cat) => {
    const key = String(cat || '').trim();
    const icon = catIconOf(key);
    if (icon) return icon;
    // 1.5.17: مفيش صورة مطابقة → مفيش صورة (الاسم بس)
    return '';
  };
  window.__photoType = photoType;

  window.renderCats = function () {
    // لو الصور لسه ما وصلتش، نجيبها ونعيد الرسم مرة واحدة
    if (!(S.catsAll || []).length && !S.catsAllTried) {
      S.catsAllTried = true;
      loadCatsFull().then(() => { try { renderCats(); } catch (e) {} });
    }
    const cats = Array.from(new Set(S.products.map(p => (p.cat || '').trim()).filter(Boolean)));
    const firstImg = (cat) => {
      const p = S.products.find(x => (x.cat || '').trim() === cat && x.image);
      return p ? p.image : '';
    };
    const tile = (label, cat, on) => {
      // صورة التصنيف دايمًا الصورة المعبّرة بتاعته (مش صورة صنف اترفعت)
      const src = catImg(cat);
      // 1.5.19: مفيش صورة مطابقة → شكل محايد مرتب (أيقونة تاج) مش صورة منتج غلط
      const ph = src
        ? '<span class="ph"><img src="' + src + '" alt="' + esc(label) + '" loading="lazy"></span>'
        : '<span class="ph neutral">' + ICON('tag') + '</span>';
      return '<button class="cat' + (on ? ' on' : '') + '" data-cat="' + esc(cat) + '">' +
        ph + '<span class="lb">' + esc(label) + '</span></button>';
    };
    $('#catChips').innerHTML = tile('كل الأصناف', '', S.cat === '') +
      cats.map(c => tile(c, c, S.cat === c)).join('');
    $$('#catChips .cat').forEach(b => b.onclick = () => { S.cat = b.dataset.cat; renderCats(); renderGrid(); });
    initCatNav();
  };

  // شريط التصنيفات: أسهم يمين/شمال + سحب بالماوس والإصبع — كل التصنيفات قابلة للوصول
  function initCatNav() {
    const strip = $('#catChips'), prev = $('#catPrev'), next = $('#catNext');
    if (!strip || !prev || !next) return;
    const rtl = () => (getComputedStyle(document.documentElement).direction === 'rtl') || document.dir === 'rtl';
    const maxScroll = () => Math.max(0, strip.scrollWidth - strip.clientWidth);
    const pos = () => Math.abs(strip.scrollLeft);
    const sync = () => {
      const m = maxScroll();
      prev.hidden = pos() <= 2;              // مفيش حاجة قبل كده
      next.hidden = m <= 2 || pos() >= m - 2; // مفيش حاجة بعد كده
      strip.style.cursor = m > 2 ? '' : 'default';
    };
    const go = (dir) => {                    // dir = -1 قبل، +1 بعد
      const step = Math.max(160, Math.round(strip.clientWidth * 0.8));
      const target = Math.max(0, Math.min(maxScroll(), pos() + dir * step));
      strip.scrollTo({ left: rtl() ? -target : target, behavior: 'smooth' });
      setTimeout(sync, 350);
    };
    prev.onclick = () => go(-1);
    next.onclick = () => go(1);
    strip.onscroll = sync;

    // سحب بالماوس/الإصبع (Pointer Events بتغطي الاتنين)
    let down = false, startX = 0, startLeft = 0, moved = 0;
    strip.onpointerdown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = true; moved = 0; startX = e.clientX; startLeft = strip.scrollLeft;
      strip.classList.add('dragging');
    };
    strip.onpointermove = (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      moved = Math.max(moved, Math.abs(dx));
      strip.scrollLeft = startLeft + (rtl() ? dx : -dx);
    };
    const up = () => { down = false; strip.classList.remove('dragging'); sync(); };
    strip.onpointerup = up;
    strip.onpointercancel = up;
    strip.onpointerleave = () => { if (down) up(); };
    // السحب ميعملش «دوسة» على التصنيف
    strip.addEventListener('click', (e) => { if (moved > 8) { e.stopPropagation(); e.preventDefault(); moved = 0; } }, true);
    window.removeEventListener('resize', initCatNav);
    window.addEventListener('resize', sync);
    setTimeout(sync, 60);
    sync();
  }
  window.initCatNav = initCatNav;

  window.renderGrid = function () {
    const list = S.products.filter(p => !S.cat || (p.cat || '') === S.cat);
    if (!list.length) {
      $('#productGrid').innerHTML = '<div class="empty" style="grid-column:1/-1">مفيش أصناف لسه.<br>روح لتبويب «الأصناف» واضغط «صنف جديد».</div>';
      return;
    }
    const lowN = Number(S.settings.lowStock) || 3;
    $('#productGrid').innerHTML = list.map(p => {
      const qcls = p.qty <= 0 ? ' zero' : (p.qty <= lowN ? ' low' : '');
      const manyColors = new Set(p.variants.map(v => (v.color || '').trim())).size > 1;
      const sizes = p.variants.map(v =>
        '<i data-v="' + v.id + '" data-p="' + p.id + '" title="' + esc(v.color || '') + '">' +
        esc(v.size || '—') + (manyColors && v.color ? ' · ' + esc(v.color) : '') + '</i>').join('');
      return '<div class="card' + (p.qty <= 0 ? ' out' : '') + '" data-p="' + p.id + '">' +
        '<span class="qty' + qcls + '">' + p.qty + ' متاح</span>' +
        '<div class="thumb' + (cardImg(p) ? '' : ' noimg') + '">' +
          (cardImg(p) ? '<img src="' + cardImg(p) + '" alt="' + esc(p.name) + '" loading="lazy">' : '') + '</div>' +
        '<div class="nm">' + esc(p.name) + '</div>' +
        '<div class="pz">' + money(p.price) + ' <small>' + cur() + '</small></div>' +
        '<div class="sizes">' + sizes + '</div></div>';
    }).join('');
    $$('#productGrid .card').forEach(card => {
      card.onclick = (ev) => {
        const p = S.products.find(x => x.id === Number(card.dataset.p));
        if (!p) return;
        const chip = ev.target.closest('.sizes i');
        if (chip) {
          const v = p.variants.find(x => x.id === Number(chip.dataset.v));
          if (v) addToCart(p, v);
          return;
        }
        if (!p.variants.some(v => v.qty > 0)) return toast('«' + p.name + '» خلص من المخزون', true);
        // مقاس واحد بس: مفيش أي لبس، ضيفه على طول. أكتر من كده: اسأل عن المقاس واللون
        if (p.variants.length === 1) return addToCart(p, p.variants[0]);
        pickVariant(p);
      };
    });
  };

  function taxInfo() {
    const sub = S.cart.reduce((s, l) => s + l.price * l.qty, 0);
    // خصم الصنف: لكل سطر، وميتعداش قيمة السطر
    const lineDisc = S.cart.reduce((s, l) => s + Math.min(l.disc || 0, l.price * l.qty), 0);
    const invDisc = Math.min(Math.max(0, sub - lineDisc), egpToP($('#discount').value));
    const disc = lineDisc + invDisc;
    const after = Math.max(0, sub - disc);
    const on = String(S.settings.taxOn) !== '0';
    const rate = on ? (Number(S.settings.taxRate) || 0) : 0;
    const tax = Math.round(after * rate / 100);
    return { sub, disc, lineDisc, invDisc, after, tax, rate, on, total: after + tax };
  }

  window.renderCart = function () {
    const box = $('#cartLines');
    if (!S.cart.length) {
      box.innerHTML = '<div class="empty">الفاتورة فاضية<br>اضغط على صنف أو امسح الباركود</div>';
    } else {
      box.innerHTML = S.cart.map((l, i) => {
        const p = S.products.find(x => x.id === l.product_id);
        const img = p && p.image;
        return '<div class="line">' +
          '<div class="th' + (img ? '' : ' noimg') + '">' + (img ? '<img src="' + cardImg(p) + '" alt="">' : '') + '</div>' +
          '<div class="info"><b>' + esc(l.name) + '</b><em>' +
            esc([l.size, l.color].filter(Boolean).join(' · ')) + ' · ' + money(l.price) + ' ' + cur() + '</em>' +
            '<label class="ldbox" title="خصم على الصنف ده"><span>خصم</span>' +
            '<input class="ld" data-i="' + i + '" inputmode="decimal" placeholder="0.00" value="' +
            (l.disc ? (l.disc / 100).toFixed(2) : '') + '"></label></div>' +
          '<span class="step"><i data-i="' + i + '" data-d="-1">−</i><u>' + l.qty + '</u><i data-i="' + i + '" data-d="1">+</i></span>' +
          '<span class="del" data-i="' + i + '" title="حذف"><svg><use href="#i-trash"/></svg></span>' +
          '</div>';
      }).join('');
      $$('#cartLines .step i').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.i), d = Number(b.dataset.d), l = S.cart[i];
        const nq = l.qty + d;
        if (nq <= 0) S.cart.splice(i, 1);
        else if (nq > l.max) return toast('المتاح ' + l.max + ' بس', true);
        else l.qty = nq;
        renderCart();
      });
      $$('#cartLines .del').forEach(b => b.onclick = () => { S.cart.splice(Number(b.dataset.i), 1); renderCart(); });
      $$('#cartLines .ld').forEach(inp => {
        inp.onchange = () => {
          const i = Number(inp.dataset.i), l = S.cart[i];
          if (!l) return;
          const v = Math.max(0, egpToP(inp.value));
          const cap = l.price * l.qty;
          if (v > cap) { toast('الخصم أكبر من قيمة السطر — أقصى خصم ' + money(cap), true); }
          l.disc = Math.min(v, cap);
          renderCart();
        };
      });
    }
    const t = taxInfo();
    $('#subtotal').textContent = money(t.sub);
    $('#taxVal').textContent = money(t.tax);
    $('#taxPct').textContent = t.rate;
    $('#taxRow').style.display = t.on ? '' : 'none';
    $('#total').textContent = money(t.total) + ' ' + cur();
    const pieces = S.cart.reduce((s, l) => s + l.qty, 0);
    $('#cartMeta').textContent = pieces ? pieces + ' قطع' : '—';
    ['#btnSave', '#btnPayCash', '#btnPayCard', '#btnPaySplit'].forEach(sel => {
      const b = $(sel); if (b) b.disabled = !S.cart.length;
    });
    syncPaid(t);
  };

  // المدفوع والباقي: المدفوع بيتظبط لوحده على الإجمالي لحد ما الكاشير يغيّره
  // خانات «مدفوع نقدي» و«مدفوع فيزا» ظاهرة دايمًا تحت الإجمالي.
  // أي رقم في واحدة منهم = دفع مقسوم/جزئي لوحده، وأزرار التحصيل التلاتة بتختفي.
  // سايبهم فاضيين = دفع كامل بالزرار عادي.
  function splitLabel(t) {
    const cash = egpToP($('#paidCash').value), card = egpToP($('#paidCard').value);
    const paid = cash + card, total = (t && t.total) || 0;
    const short = paid < total;
    let lbl, sub;
    if (short) {
      lbl = 'حفظ الفاتورة والباقي آجل';
      sub = 'مدفوع ' + money(paid) + ' · الباقي ' + money(Math.max(0, total - paid)) + ' آجل';
    } else if (cash && card) {
      lbl = 'حفظ الفاتورة (مقسوم)';
      sub = 'نقدي ' + money(cash) + ' · فيزا ' + money(card);
    } else if (card) {
      lbl = 'حفظ الفاتورة (فيزا)';
      sub = 'فيزا ' + money(card);
    } else {
      lbl = 'حفظ الفاتورة (نقدي)';
      sub = 'نقدي ' + money(cash);
    }
    return { lbl, sub };
  }

  function syncPaid(t) {
    const cashRaw = String($('#paidCash').value || '').trim();
    const cardRaw = String($('#paidCard').value || '').trim();
    const split = !!(cashRaw || cardRaw);
    const cb = $('#paySplit');
    if (cb) cb.checked = split;                      // المؤشر بيتعلّم لوحده من غير دوسة
    // وضع المقسوم: زرار واحد واضح وباقي أزرار التحصيل بتختفي
    // عشان الكاشير ميبقاش قدامه ٤ أزرار ومش عارف يدوس إيه
    const splitBtn = $('#btnPaySplit');
    if (splitBtn) {
      splitBtn.style.display = split ? '' : 'none';
      if (split) {
        const L = splitLabel(t);
        splitBtn.innerHTML = '<span class="bl">' + ICON('check') + L.lbl + '</span><small>' + L.sub + '</small>';
      }
    }
    ['#btnPayCash', '#btnPayCard', '#btnSave'].forEach(sel => {
      const b = $(sel); if (b) b.style.display = split ? 'none' : '';
    });
    // خانة «المدفوع» القديمة اتشالت من الشاشة — الحساب على نقدي + فيزا بس
    const paidRow = $('#paidRow');
    if (paidRow) paidRow.style.display = 'none';
    // «المدفوع» مبيتظبطش لوحده على الإجمالي — والخانة فاضية معناها «دفع كامل» مع أزرار الدفع،
    // و«حفظ آجل» مش بيدفع حاجة. بنعرض النتيجة الحقيقية بس عشان مفيش رقمين متضاربين.
    const rawCash = split ? String($('#paidCash').value || '').trim() : String($('#paid').value || '').trim();
    const rawCard = split ? String($('#paidCard').value || '').trim() : '';
    const empty = split ? (!rawCash && !rawCard) : (rawCash === '');
    const paid = split
      ? (egpToP($('#paidCash').value) + egpToP($('#paidCard').value))
      : (empty ? t.total : egpToP($('#paid').value));
    const due = Math.max(0, t.total - paid);
    const change = Math.max(0, paid - t.total);
    if ($('#dueRow')) {
      // الخانات فاضية = دفع كامل بالزرار (السطر اللي تحتهم بيقولها) — مفيش داعي لسطر زيادة
      if (!split && empty) {
        $('#dueRow').style.display = 'none';
      } else if (split) {
        // في المقسوم سطر الملخص تحت بيقول الباقي — مفيش داعي لسطر تاني بنفس الرقم
        $('#dueRow').style.display = 'none';
      } else {
        $('#dueRow').querySelector('span').textContent = 'المتبقي على العميل';
        $('#dueRow').style.display = due > 0 ? '' : 'none';
        $('#dueVal').textContent = money(due) + ' ' + cur();
      }
    }
    if ($('#changeRow')) {
      $('#changeRow').style.display = change > 0 ? '' : 'none';
      $('#changeVal').textContent = money(change) + ' ' + cur();
    }
    // ملخص صريح لوضع المقسوم: العميل دفع كام نقدي وكام فيزا، والباقي إيه
    const box = $('#splitSummary');
    if (box) {
      if (!split) { box.style.display = 'none'; box.textContent = ''; }
      else {
        const cash = egpToP($('#paidCash').value), card = egpToP($('#paidCard').value);
        box.style.display = '';
        if (paid >= t.total && t.total > 0) {
          box.className = 'split-sum okbox';
          box.textContent = 'مدفوع بالكامل — ' +
            (cash ? 'نقدي ' + money(cash) : '') + (cash && card ? ' · ' : '') +
            (card ? 'فيزا ' + money(card) : '') + (change > 0 ? ' · الفكة ' + money(change) + ' ' + cur() : '');
        } else {
          box.className = 'split-sum warnbox';
          box.textContent = 'الباقي هيتسجل آجل: ' + money(due) + ' ' + cur() +
            (cash || card ? ' — (' + (cash ? 'نقدي ' + money(cash) : '') + (cash && card ? ' + ' : '') +
              (card ? 'فيزا ' + money(card) : '') + ')' : '');
        }
      }
    }
  }
  window.syncPaid = syncPaid;

  // المبالغ اللي بتتبعت للسيرفر. «إتمام البيع» بياخد المبالغ المكتوبة زي أي زرار تاني،
  // وبيتسجل آجل بس لو مفيش أي مبلغ متحصل (الخانة زي ما هي زي المتوقع أو فاضية).
  function payAmounts(payment) {
    const split = !!(String($('#paidCash').value || '').trim() || String($('#paidCard').value || '').trim());
    if (split) {
      const cash = egpToP($('#paidCash').value), card = egpToP($('#paidCard').value);
      if (payment === 'بدون' && !cash && !card) return { cash: 0, card: 0 };   // آجل
      return { cash, card };
    }
    // خانة فاضية أو صفر: مع «حفظ آجل» = مفيش تحصيل، ومع «دفع نقدي/إلكتروني» = دفع كامل
    const raw = String($('#paid').value || '').trim();
    const paid = raw === '' ? 0 : egpToP(raw);
    if (payment === 'بدون') return { cash: paid, card: 0 };
    const amount = paid > 0 ? paid : taxInfo().total;
    return payment === 'فيزا' ? { cash: 0, card: amount } : { cash: amount, card: 0 };
  }

  // ---------- تعديل فاتورة ----------
  function startEditSale(s) {
    S.editId = s.id;
    S.editNo = s.no;
    // 1.5.33: بنفتكر إجمالي الفاتورة وقت الفتح — لو اتعدلت من نافذة تانية، الحفظ بيترفض
    S.editBaseTotal = Number(s.total) || 0;
    // 1.5.35: product_id بيتجاب من المقاس عشان صورة الصنف تظهر (كان null → مربع رمادي)
    const pidOf = (vid) => {
      const p = (S.products || []).find(x => (x.variants || []).some(v => Number(v.id) === Number(vid)));
      return p ? p.id : null;
    };
    S.cart = (s.items || []).map(it => ({
      variant_id: it.variant_id, product_id: pidOf(it.variant_id), name: it.name, size: it.size, color: it.color,
      price: it.price, qty: it.qty, max: it.qty + 999, disc: it.disc || 0
    }));
    S.paidTouched = true;
    showView('sale');
    if ($('#discount')) $('#discount').value = (Number(s.discount || 0) / 100).toFixed(2);
    if ($('#customer')) $('#customer').value = s.customer || '';
    if ($('#custPhone')) $('#custPhone').value = s.customer_phone || '';
    if ($('#saleNote')) $('#saleNote').value = s.note || '';
    // 1.5.35: خانات الدفع المقسوم بتتفتح بقيمها (كانت فاضية، فالحفظ كان بيحوّل المقسوم لكاش كامل)
    const pc = Number(s.paid_cash || 0), pk = Number(s.paid_card || 0);
    if ($('#paidCash')) $('#paidCash').value = pc ? (pc / 100).toFixed(2) : '';
    if ($('#paidCard')) $('#paidCard').value = pk ? (pk / 100).toFixed(2) : '';
    if ($('#paid')) $('#paid').value = '';   // المقسوم بيتملى من خانات نقدي/فيزا
    renderCart();
    renderEditBar();
    toast('بتعدّل فاتورة رقم ' + s.no + ' — احفظ بعد ما تخلص');
  }
  window.startEditSale = startEditSale;

  function renderEditBar() {
    let bar = $('#editBar');
    if (!S.editId) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'editBar';
      bar.className = 'editbar';
      const host = $('#cartLines') && $('#cartLines').parentNode;
      if (host) host.insertBefore(bar, $('#cartLines'));
    }
    bar.innerHTML = '<span>بتعدّل فاتورة رقم <b>' + S.editNo + '</b></span>' +
      '<button class="btn ghost" id="editCancel">إلغاء التعديل</button>';
    ($('#editCancel')||{}).onclick = () => cancelEditSale();
  }
  window.renderEditBar = renderEditBar;

  function cancelEditSale() {
    S.editId = 0; S.editNo = 0;
    S.editBaseTotal = 0;              // 1.5.35: كانت فاضلة من التعديل اللي قبله
    S.cart = [];
    if ($('#discount')) $('#discount').value = '0';
    if ($('#customer')) $('#customer').value = '';
    if ($('#custPhone')) $('#custPhone').value = '';    // كان بيفضل رقم الفاتورة القديمة
    if ($('#saleNote')) $('#saleNote').value = '';
    // 1.5.35: المدفوع كان بيفضل في الخانة المخفية، فشريط «الفكة للعميل» كان بيفضل ظاهر
    if ($('#paid')) $('#paid').value = '';
    if ($('#paidCash')) $('#paidCash').value = '';
    if ($('#paidCard')) $('#paidCard').value = '';
    if ($('#paySplit')) $('#paySplit').checked = false;
    S.paidTouched = false;
    renderEditBar(); renderCart();
    try { syncPaid(taxInfo()); } catch (e) {}
  }
  window.cancelEditSale = cancelEditSale;

  window.saveSale = async function (print, payment) {
    if (S.busy) return;                       // ضغطة تانية على الزرار أثناء الحفظ مش بتعمل بيعة تانية
    if (!S.cart.length) return toast('الفاتورة فاضية', true);
    const t = taxInfo();
    S.busy = true;
    ['#btnSave', '#btnPayCash', '#btnPayCard'].forEach(sel => { const b = $(sel); if (b) b.disabled = true; });
    try {
      const pay = payAmounts(payment || 'نقدي');
      const editing = Number(S.editId) || 0;
      let confirmClosedDay = false;
      if (!editing && S.stats && S.stats.closedToday) {
        if (!confirm('اليوم اتقفل خلاص. البيع دلوقتي هيغيّر أرقام الدرج والإقفال المحفوظ هيفضل قديم.\nتكمل البيع؟')) return;
        confirmClosedDay = true;
      }
      const r = await api(editing ? 'PUT' : 'POST', editing ? '/api/sales/' + editing : '/api/sales', {
        items: S.cart.map(l => ({ variant_id: l.variant_id, qty: l.qty, price: l.price, disc: l.disc || 0 })),
        discount: t.invDisc,
        payment: payment || 'نقدي',
        payCash: pay.cash,
        payCard: pay.card,
        customer: $('#customer').value.trim(),
        customerPhone: ($('#custPhone') ? $('#custPhone').value.trim() : ''),
        note: $('#saleNote').value.trim(),
        // 1.5.33: مفتاح العملية — نفس الفاتورة مبتتسجلش مرتين مهما حصل
        client_id: editing ? undefined : (S.saleKey || (S.saleKey = newKey())),
        // وفي التعديل: الإجمالي اللي شفناه وقت الفتح — عشان تعديل تاني ميكتبش فوقه
        base_total: editing ? S.editBaseTotal : undefined,
        confirmClosedDay: confirmClosedDay || undefined
      });
      const sale = r.sale;
      S.saleKey = '';
      S.lastSaleId = sale.id;
      S.lastSaleNo = sale.no;
      S.editId = 0; S.editNo = 0; S.editBaseTotal = 0;
      if (typeof renderEditBar === 'function') renderEditBar();
      S.cart = [];
      $('#discount').value = '0';
      $('#customer').value = '';
      if ($('#custPhone')) $('#custPhone').value = '';
      $('#saleNote').value = '';
      S.paidTouched = false;
      if ($('#paySplit')) $('#paySplit').checked = false;
      if ($('#paid')) $('#paid').value = '';
      if ($('#paidCash')) $('#paidCash').value = '';   // فاضية مش صفر — عشان أزرار الدفع ترجع تبان
      if ($('#paidCard')) $('#paidCard').value = '';
      renderCart();
      await loadProducts();
      await refreshStats();
      toast(sale.duplicate ? ('الفاتورة رقم ' + sale.no + ' كانت اتسجلت خلاص — مش هتتسجل تاني') : ('تم حفظ الفاتورة رقم ' + sale.no));
      if (print) printNow('sale', sale.id, '80');
    } catch (e) { toast(e.message, true); }
    finally { S.busy = false; renderCart(); }
  };

  // اختيار المقاس واللون قبل الإضافة
  function pickVariant(p) {
    const vars = p.variants || [];
    const sheet = $('#modalSheet');
    sheet.innerHTML = '<h3>' + esc(p.name) + ' <span class="sub">اختار المقاس واللون</span></h3>' +
      '<div class="vpick">' + vars.map(v =>
        '<button class="vbtn' + (v.qty > 0 ? '' : ' out') + '" data-v="' + v.id + '"' + (v.qty > 0 ? '' : ' disabled') + '>' +
          '<b>' + esc(v.size || 'مقاس واحد') + '</b>' +
          '<em>' + esc(v.color || 'بدون لون') + '</em>' +
          '<small>' + (v.qty > 0 ? v.qty + ' متاح' : 'خلص') + '</small>' +
        '</button>').join('') + '</div>' +
      '<div class="foot"><button class="btn ghost" id="vClose">إلغاء</button></div>';
    openModal();
    ($('#vClose')||{}).onclick = closeModal;
    $$('#modalSheet .vbtn').forEach(b => b.onclick = () => {
      const v = vars.find(x => x.id === Number(b.dataset.v));
      closeModal();
      if (v) addToCart(p, v);
    });
  }

  // ---------- التصنيفات: قوايم محفوظة ----------
  async function loadCats() {
    try {
      const [a, b] = await Promise.all([
        api('GET', '/api/categories?kind=product'),
        api('GET', '/api/categories?kind=expense')
      ]);
      S.cats = (a.categories || []).map(x => x.name);
      S.catsExp = (b.categories || []).map(x => x.name);
    } catch (e) { S.cats = S.cats || []; S.catsExp = S.catsExp || []; }
  }
  window.loadCats = loadCats;

  function openNewCategory(kind, onDone) {
    $('#modalSheet').innerHTML =
      '<h3><span>' + (kind === 'expense' ? 'بند مصروف جديد' : 'تصنيف جديد') + '</span>' +
        '<button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody"><label class="fld"><span>الاسم</span>' +
        '<input class="inp" id="ncName" placeholder="' + (kind === 'expense' ? 'مثال: صيانة' : 'مثال: أحذية') + '"></label>' +
        (kind === 'expense' ? '' :
          '<div class="fld" style="margin-top:10px"><span>الصورة (بتتختار لوحدها من الاسم — تقدر تغيّرها)</span>' +
          '<div id="ncIcons">' + iconPickerHtml('other') + '</div></div>') +
        '</div>' +
      '<div class="foot"><button class="btn ghost" id="ncCancel">إلغاء</button>' +
        '<button class="btn primary" id="ncSave">حفظ</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#ncCancel')||{}).onclick = closeModal;
    let pickedIcon = '';
    let autoSlug = '';                        // 1.5.27: الصورة التلقائية المختارة من الاسم
    const nameEl = $('#ncName');
    if (nameEl && kind !== 'expense') {
      const lib = bindCatLib($('#ncIcons'), () => pickedIcon, (v) => { pickedIcon = v; });
      // 1.5.25: ربط صورة الاسم التلقائية بصور المكتبة الجديدة
      // 1.5.27: الاختيار التلقائي بقى من الخريطة الكاملة (٢٩ صورة) — هودي/شرابات/تونيك/كارجو…
      const sync = () => {
        if (pickedIcon) return;                 // المستخدم اختار صورة بنفسه — منغيّرهاش
        const slug = libSlugFromName(nameEl.value);
        let hit = null;
        $$('#ncIcons [data-catlib]').forEach(x => {
          const on = !!slug && x.dataset.catlib === slug;
          x.classList.toggle('on', on);
          if (on) hit = x;
        });
        autoSlug = slug;                        // لو محصلش اختيار يدوي، بنحفظ الصورة دي
        // 1.5.27: لو الصورة المختارة تحت في المكتبة، نزحلق لها عشان الكاشير يشوفها
        if (hit && hit.scrollIntoView) { try { hit.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
      };
      autoSlug = libSlugFromName(nameEl.value);
      nameEl.oninput = sync;
    }
    ($('#ncSave')||{}).onclick = async () => {
      const name = String($('#ncName').value || '').trim();
      if (!name) return toast('اكتب الاسم', true);
      // 1.5.27: الصورة التلقائية من المكتبة (لو الاسم ليه صورة)، وإلا الشكل المحايد القديم
      const chosen = pickedIcon || (kind === 'expense' ? ''
        : (autoSlug ? 'lp:' + autoSlug : catIconFromName(name)));
      try {
        const r = await api('POST', '/api/categories', { kind, name, image: chosen });
        await loadCats();
        // 1.5.25: نحدّث مكتبة صور التصنيفات على طول عشان الشريط يعكس الصورة الجديدة من غير ريلود
        try { await loadCatsFull(); } catch (e) {}
        try { renderCats(); renderGrid(); } catch (e) {}
        if (onDone) {
          // جاي من فورم الصنف: منقفلش الفورم — نرجّعه زي ما هو بالبيانات اللي فيه
          toast('اتحفظ: ' + r.category.name);
          onDone(r.category.name);
        } else {
          closeModal();
          toast('اتحفظ: ' + r.category.name);
        }
      } catch (e) { toast(e.message, true); }
    };
  }
  window.openNewCategory = openNewCategory;

  // وضع الكاشير: نخفي/نقفل اللي مش من حقه برسالة مفهومة (مش خطأ خام)
  function applyCashierUI() {
    const mgr = !!S.manager;
    const role = $('#userRole');
    if (role) role.textContent = mgr ? 'مدير' : 'مبيعات ومرتجعات';
    const nmEl = $('#userName');
    if (nmEl) nmEl.textContent = mgr ? ((S.settings || {}).userName || 'مدير النظام') : 'كاشير المحل';
    const btn = $('#mgrBtn');
    if (btn) {
      btn.style.display = mgr ? 'none' : '';
      btn.textContent = 'دخول مدير';
    }
    ['#btnNewProduct', '#btnLabels', '#btnRestoreProduct'].forEach(sel => {
      const el = $(sel);
      if (el) el.style.display = mgr ? '' : 'none';
    });
    // شاشات المدير مش بتظهر للكاشير (مش مجرد زرار ممنوع)
    ['count', 'purchases', 'customers', 'suppliers', 'expenses', 'close', 'reports'].forEach(v => {
      const b = document.querySelector('.rail button[data-view="' + v + '"]');
      if (b) b.style.display = mgr ? '' : 'none';
    });
    // لو الشاشة المفتوحة اتقفلت، نرجّعه للبيع
    if (!mgr && ['count', 'purchases', 'customers', 'suppliers', 'expenses', 'close', 'reports'].includes(S.view)) {
      if (typeof window.showView === 'function') window.showView('sale');
    }
  }
  window.applyCashierUI = applyCashierUI;

  // زرار «دخول مدير» في الهيدر: بيفتح طلب رقم المدير ويعمل أنلوك زي الإعدادات
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#mgrBtn')) { e.preventDefault(); askManagerPin(); }
  });

  function askManagerPin() {
    $('#modalSheet').innerHTML =
      '<h3><span>دخول مدير</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody"><label class="fld"><span>رقم المدير</span>' +
        '<input class="inp" id="mgrPin" type="password" inputmode="numeric" placeholder="٦ أرقام على الأقل"></label>' +
        '<div class="hint">بعد الدخول تقدر تعمل جرد ومرتجع ومشتريات وتشوف الأرباح.</div></div>' +
      '<div class="foot"><button class="btn ghost" id="mpCancel">إلغاء</button>' +
        '<button class="btn primary" id="mpOk">دخول</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#mpCancel')||{}).onclick = closeModal;
    const go = async () => {
      const pin = String($('#mgrPin').value || '').trim();
      if (!pin) return toast('اكتب رقم المدير', true);
      try {
        await api('POST', '/api/manager/unlock', { pin });
        S.manager = true; S.pin = pin;
        closeModal();
        toast('دخلت كمدير');
        applyCashierUI();
        showView(S.view || 'sale');
      } catch (e) { toast(e.message || 'الرقم غلط', true); }   // 1.5.35: بنقول السبب الحقيقي (قفل/رقم غلط)
    };
    ($('#mpOk')||{}).onclick = go;
    ($('#mgrPin')||{}).onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  window.askManagerPin = askManagerPin;

  function showView(name) {
    S.view = name;
    $$('.view').forEach(v => v.classList.add('hidden'));
    const el = $('#v-' + name);
    if (el) el.classList.remove('hidden');
    $('#cart').style.display = name === 'sale' ? '' : 'none';
    $$('.rail button[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === name));
    if (name === 'sales') renderSalesPane();
    if (name === 'purchases') renderPurchasesPane();
    if (name === 'suppliers') renderSuppliersPane();
    if (name === 'close') renderClosePane();
    if (name === 'customers') renderCustomersPane();
    applyCashierUI();
    if (name === 'about') renderAboutPane();
    if (name === 'products' && typeof renderProductsPane === 'function') renderProductsPane();
    if (name === 'expenses' && typeof renderExpenses === 'function') renderExpenses();
    if (name === 'count' && typeof renderCount === 'function') renderCount();
    if (name === 'reports' && typeof renderReports === 'function') renderReports(S.reportMode);
    if (name === 'settings' && typeof renderSettings === 'function') renderSettings();
  }
  window.showView = showView;

  // ---------- العملاء والآجل ----------
  async function renderCustomersPane() {
    const pane = $('#customersPane');
    if (!pane) return;
    // الشاشة بتفتح على المدينين بس — العميل اللي دفع كامل مش عميل آجل
    if (S.custState === undefined) S.custState = 'due';
    const st = S.custState;
    let body = pane.querySelector('#pb-customers');
    if (!body) {
      const stOpts = [['due', 'عليه فلوس'], ['', 'كل العملاء'], ['clear', 'خلص']]
        .map(([v, t]) => '<option value="' + v + '"' + (st === v ? ' selected' : '') + '>' + t + '</option>').join('');
      pane.innerHTML =
        '<div class="bar2 stickybar">' +
          qBox('customers', 'دوّر باسم العميل أو التليفون') +
          '<label class="datebox">الحالة <select class="inp" id="custState" style="min-width:130px">' + stOpts + '</select></label>' +
        '</div><div id="pb-customers"><div class="empty">بجيب العملاء…</div></div>';
      wireQ('customers', renderCustomersPane);
      const sel = $('#custState');
      if (sel) sel.onchange = () => { S.custState = sel.value; QKEY = 'customers'; renderCustomersPane(); };
      body = pane.querySelector('#pb-customers');
    }
    const sc = pane.scrollTop;
    try {
      const r = await api('GET', '/api/customers?q=' + encodeURIComponent(QS.customers || '') + '&state=' + encodeURIComponent(st));
      const rows = r.customers || [];
      const totalDue = rows.reduce((x, c) => x + (Number(c.due) || 0), 0);
      const html = rows.length ? rows.map(c => {
        const due = Number(c.due) || 0;
        return '<tr data-cust="' + esc(c.name) + '" style="cursor:pointer">' +
          '<td><b>' + esc(c.name) + '</b>' + (c.phone ? ' <small style="color:#6d7d74">' + esc(c.phone) + '</small>' : '') + '</td>' +
          '<td class="c">' + (c.open_invoices || 0) + '</td>' +
          '<td class="num"' + (due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (due ? money(due) + ' ' + cur() : '—') + '</td>' +
          '<td class="num">' + money(c.collected || 0) + '</td>' +
          '<td>' + (c.last_ts ? esc(String(c.last_ts).slice(0, 16)) : '—') + '</td>' +
          '<td class="act">' + (due && S.manager ? '<button class="btn ghost" data-pay="' + esc(c.name) + '">تسجيل دفعة</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="c" style="padding:26px;color:#6d7d74">' +
        (QS.customers || st ? 'مفيش عميل بالفلتر ده' : 'مفيش عملاء لسه — أي فاتورة باسم عميل بتسجله هنا') + '</td></tr>';

      body.innerHTML = '<div class="sumline" style="margin-bottom:10px">' + rows.length +
        (st === 'due' ? ' عميل عليهم فلوس' : ' عميل') + ' · إجمالي الآجل عليهم <b>' +
        money(totalDue) + ' ' + cur() + '</b>' + (QS.customers ? ' · <b>نتيجة البحث</b>' : '') + '</div>' +
        '<div class="panel"><table class="tbl"><thead><tr><th>العميل</th><th class="c">فواتير آجلة</th>' +
        '<th class="c">عليه</th><th class="c">اتحصل</th><th>آخر فاتورة</th><th></th></tr></thead><tbody>' + html + '</tbody></table></div>';
      pane.scrollTop = sc;
      $$('#pb-customers tr[data-cust]').forEach(tr => tr.onclick = (e) => {
        if (e.target.closest('[data-pay]')) return;
        openCustomerDetail(tr.dataset.cust);
      });
      $$('#pb-customers [data-pay]').forEach(b => b.onclick = (e) => {
        e.stopPropagation();
        openCustomerPay(b.dataset.pay);
      });
    } catch (e) { if (body) body.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  window.renderCustomersPane = renderCustomersPane;

  // تفاصيل عميل: فواتيره الآجلة + دفعاته
  async function openCustomerDetail(name) {
    let c;
    try { c = (await api('GET', '/api/customers/' + encodeURIComponent(name))).customer; }
    catch (e) { return toast(e.message, true); }
    if (!c) return toast('العميل مش موجود', true);
    const open = (c.sales || []).filter(x => Number(x.due) > 0);
    const saleRows = (c.sales || []).map(x => {
      const due = Number(x.due) || 0;
      return '<tr><td>' + x.no + '</td><td>' + esc(String(x.ts).slice(0, 16)) + '</td>' +
        '<td class="num">' + money(x.total) + '</td>' +
        '<td class="num">' + money((Number(x.paid_cash) || 0) + (Number(x.paid_card) || 0)) + '</td>' +
        '<td class="num"' + (due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (due ? money(due) : '—') + '</td>' +
        '<td class="c">' + esc(x.payment || '') + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="c" style="padding:20px;color:#6d7d74">مفيش فواتير</td></tr>';
    const payRows = (c.payments || []).map(p =>
      '<tr><td>' + esc(String(p.ts).slice(0, 16)) + '</td><td class="num">' + money(p.amount) + '</td>' +
      '<td>' + esc(p.note || '—') + '</td></tr>').join('') ||
      '<tr><td colspan="3" class="c" style="padding:16px;color:#6d7d74">مفيش دفعات</td></tr>';

    $('#modalSheet').innerHTML =
      '<h3><span>العميل: ' + esc(c.name) + (c.phone ? ' · ' + esc(c.phone) : '') + '</span>' +
        '<button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody">' +
        '<div class="kpis" style="margin-bottom:12px">' +
          '<div class="kpi gold"><span>عليه دلوقتي</span><b>' + money(c.due) + '</b><small>' + (c.open_invoices || 0) + ' فاتورة آجلة</small></div>' +
          '<div class="kpi"><span>إجمالي اتحصل</span><b>' + money(c.collected) + '</b></div>' +
          '<div class="kpi"><span>إجمالي المبيعات</span><b>' + money(c.sales_total) + '</b><small>' + (c.invoices || 0) + ' فاتورة</small></div>' +
        '</div>' +
        '<h4 style="margin:10px 0 6px">الفواتير</h4>' +
        '<table class="tbl"><thead><tr><th>رقم</th><th>التاريخ</th><th class="c">الإجمالي</th>' +
        '<th class="c">المدفوع</th><th class="c">الباقي</th><th class="c">الدفع</th></tr></thead><tbody>' + saleRows + '</tbody></table>' +
        '<h4 style="margin:14px 0 6px">الدفعات</h4>' +
        '<table class="tbl"><thead><tr><th>التاريخ</th><th class="c">المبلغ</th><th>ملاحظة</th></tr></thead><tbody>' + payRows + '</tbody></table>' +
      '</div>' +
      '<div class="foot"><button class="btn ghost" id="cClose">إغلاق</button>' +
        (c.due > 0 && S.manager ? '<button class="btn primary" id="cPay">تسجيل دفعة</button>' : '') + '</div>';
    $('#modalSheet').className = 'sheet rmsheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#cClose')||{}).onclick = closeModal;
    const pb = $('#cPay');
    if (pb) pb.onclick = () => openCustomerPay(c.name);
    void open;
  }
  window.openCustomerDetail = openCustomerDetail;

  // تسجيل دفعة من عميل (مدير بس) — بتتوزع على أقدم الفواتير الأول
  function openCustomerPay(name) {
    $('#modalSheet').innerHTML =
      '<h3><span>تسجيل دفعة من ' + esc(name) + '</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<div class="rbody"><label class="fld"><span>المبلغ (' + cur() + ')</span>' +
        '<input class="inp" id="cpAmt" inputmode="decimal" placeholder="0.00"></label>' +
        '<label class="fld" style="margin-top:8px"><span>ملاحظة (اختياري)</span><input class="inp" id="cpNote" placeholder="دفعة نقدي"></label>' +
        '<div class="hint">الدفعة بتتوزع على أقدم الفواتير الأول.</div></div>' +
      '<div class="foot"><button class="btn ghost" id="cCancel">إلغاء</button>' +
        '<button class="btn primary" id="cpSave">تسجيل الدفعة</button></div>';
    $('#modalSheet').className = 'sheet';
    openModal();
    ($('#mClose')||{}).onclick = closeModal;
    ($('#cCancel')||{}).onclick = closeModal;
    ($('#cpSave')||{}).onclick = async () => {
      const amount = egpToP($('#cpAmt').value);
      if (!amount) return toast('اكتب مبلغ الدفعة', true);
      // 1.5.33: دوسة مزدوجة على الزرار متخصمش مرتين
      const btn = $('#cpSave');
      if (S.cpayBusy) return;
      S.cpayBusy = true;
      if (btn) { btn.disabled = true; btn.textContent = 'بيسجل…'; }
      const key = S.cpayKey || (S.cpayKey = newKey());
      try {
        const r = await api('POST', '/api/customers/pay', {
          customer: name, amount, note: $('#cpNote').value.trim(), client_id: key
        });
        S.cpayKey = '';
        closeModal();
        toast(r.duplicate
          ? ('الدفعة دي كانت اتسجلت خلاص — اتحصل ' + money(r.amount) + ' مرة واحدة، والمتبقي ' + money(r.due))
          : ('اتحصل ' + money(r.amount) + ' — المتبقي على العميل ' + money(r.due)));
        renderCustomersPane();
        refreshStats();
      } catch (e) {
        toast(e.message, true);
        if (btn) { btn.disabled = false; btn.textContent = 'تسجيل الدفعة'; }
      } finally { S.cpayBusy = false; }
    };
  }
  window.openCustomerPay = openCustomerPay;

  // ---------- المشتريات ----------
  async function renderPurchasesPane() {
    const pane = $('#purchasesPane');
    if (!pane) return;
    const today = localToday();
    // المشتريات مش النهاردة بس: من أول الشهر لحد النهاردة، والمدير يقدر يغيّر المدة
    if (!S.purFrom) S.purFrom = today.slice(0, 8) + '01';
    if (!S.purTo) S.purTo = today;
    let pbody = pane.querySelector('#pb-purchases');
    if (!pbody) {
      pane.innerHTML = '<div class="bar2 stickybar"><button class="btn primary" id="purNew">+ فاتورة مشتريات</button>' +
        '<label class="datebox">من <input type="date" id="purFrom" value="' + S.purFrom + '"></label>' +
        '<label class="datebox">إلى <input type="date" id="purTo" value="' + S.purTo + '"></label>' +
        '<button class="btn ghost" id="purToday">النهاردة</button>' +
        qBox('purchases', 'دوّر بالمورد أو رقم الفاتورة أو اسم الصنف') +
        '</div><div id="pb-purchases"><div class="empty">بجيب المشتريات…</div></div>';
      ($('#purNew')||{}).onclick = () => openPurchaseModal();
      ($('#purFrom')||{}).onchange = (e) => { S.purFrom = e.target.value || today; renderPurchasesPane(); };
      ($('#purTo')||{}).onchange = (e) => { S.purTo = e.target.value || today; renderPurchasesPane(); };
      ($('#purToday')||{}).onclick = () => {
        S.purFrom = today; S.purTo = today;
        $('#purFrom').value = today; $('#purTo').value = today;
        renderPurchasesPane();
      };
      wireQ('purchases', renderPurchasesPane);
      pbody = pane.querySelector('#pb-purchases');
    }
    const pscroll = pane.scrollTop;
    try {
      const r = await api('GET', qUrl('/api/purchases', 'purchases', S.purFrom, S.purTo));
      const rows = r.purchases || [];
      const sum = rows.reduce((a, x) => a + x.total, 0);
      const due = rows.reduce((a, x) => a + x.due, 0);
      pbody.innerHTML = '<div class="sumline" style="margin-bottom:10px">' + rows.length + ' فاتورة · إجمالي <b>' + money(sum) + ' ' + cur() + '</b>' +
        (due ? ' · آجل <b>' + money(due) + '</b>' : '') +
        (QS.purchases ? ' · <b>نتيجة البحث في كل التواريخ</b>' : '') + '</div>' +
        '<div class="panel"><table class="tbl"><thead><tr><th>رقم</th><th>الوقت</th><th>المورد</th>' +
        '<th class="c">الإجمالي</th><th class="c">المدفوع</th><th class="c">المتبقي للمورد</th><th></th></tr></thead><tbody>' +
        (rows.length ? rows.map(x => '<tr><td>' + x.no + '</td><td dir="ltr">' + String(x.ts).slice(0, 16) + '</td>' +
          '<td>' + esc(x.supplier || '—') + '</td><td class="num">' + money(x.total) + '</td>' +
          '<td class="num">' + money(x.paid) + '</td>' +
          '<td class="num"' + (x.due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (x.due ? money(x.due) : '—') + '</td>' +
          '<td class="act">' + (S.manager ? '<button class="btn danger" data-pdel="' + x.id + '">حذف</button>' : '') + '</td></tr>').join('')
          : '<tr><td colspan="7" class="c" style="padding:26px;color:#6d7d74">' +
            (QS.purchases ? 'مفيش مشتريات بالبحث ده' : 'مفيش مشتريات النهاردة') + '</td></tr>') +
        '</tbody></table></div>';
      pane.scrollTop = pscroll;
      ($('#purNew')||{}).onclick = () => openPurchaseModal();
      $$('#purchasesPane [data-pdel]').forEach(b => b.onclick = async () => {
        if (!confirm('تحذف فاتورة المشتريات دي؟ المخزون هيرجع زي ما كان.')) return;
        // 1.5.35: لو السيرفر رفض (بضاعة اتباعت) لازم السبب يظهر للمستخدم — كان بيتبلع في صمت
        try {
          const rr = await api('DELETE', '/api/purchases/' + b.dataset.pdel);
          toast('فاتورة مشتريات رقم ' + rr.no + ' اتحذفت والمخزون رجع');
          renderPurchasesPane();
        } catch (e) { toast(e.message, true); }
      });
    } catch (e) { if (pbody) pbody.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  window.renderPurchasesPane = renderPurchasesPane;

  // فاتورة مشتريات جديدة
  async function openPurchaseModal() {
    let supList = [];
    try { supList = (await api('GET', '/api/suppliers')).suppliers || []; } catch (e) { supList = []; }
    const supOpts = supList.map(x => '<option value="' + esc(x.supplier) + '"></option>').join('');
    const prodNames = S.products.map(p => '<option value="' + esc(p.name) + '"></option>').join('');
    const catNames = Array.from(new Set(S.products.map(p => p.cat).filter(Boolean))).map(c => '<option value="' + esc(c) + '"></option>').join('');
    const rows = [{ key: 1, name: '' }];
    let supVal = '', paidVal = '';   // المورد والمدفوع بيفضلوا زي ما هما وقت أي إعادة رسم

    const findProduct = (nm) => {
      const t = String(nm || '').trim().toLowerCase();
      if (!t) return null;
      return S.products.find(p => String(p.name).trim().toLowerCase() === t) || null;
    };
    // تنبيه بس: أقرب اسم موجود (مش بيجبره)
    const nearProduct = (nm) => {
      const t = String(nm || '').trim().toLowerCase();
      if (t.length < 3) return null;
      return S.products.find(p => {
        const n = String(p.name).trim().toLowerCase();
        return n !== t && (n.includes(t) || t.includes(n));
      }) || null;
    };

    const draw = () => {
      const body = rows.map((r, i) => {
        const p = findProduct(r.name);
        const isNew = !!String(r.name || '').trim() && !p;
        const near = isNew ? nearProduct(r.name) : null;
        const varCell = p
          ? '<select class="inp vsize">' + p.variants.map(v => '<option value="' + v.id + '">' +
              esc([v.size, v.color].filter(Boolean).join(' / ') || '—') + ' (' + v.qty + ')</option>').join('') + '</select>'
          : '<span class="hint" style="font-size:10.5px">صنف جديد</span>';
        const extra = isNew
          ? '<tr class="newrow" data-r="' + i + '"><td colspan="6">' +
              (near ? '<div class="nearhint">فيه صنف قريب بالاسم ده — <b>' + esc(near.name) + '</b> — تقصده؟ ' +
                '<button class="btn ghost" data-usenear="' + near.id + '">استخدمه</button></div>' : '') +
              '<div class="newgrid">' +
              '<label class="fld"><span>التصنيف</span><input class="inp ncat" list="catList" value="' + esc(r.cat || '') + '" placeholder="مثال: أحذية"></label>' +
              '<label class="fld"><span>المقاس</span><input class="inp nsize" value="' + esc(r.size || '') + '" placeholder="42"></label>' +
              '<label class="fld"><span>اللون</span><input class="inp ncolor" value="' + esc(r.color || '') + '" placeholder="أسود"></label>' +
              '<label class="fld"><span>سعر البيع (' + cur() + ')</span><input class="inp nprice" inputmode="decimal" value="' +
                (r.price ? (r.price / 100).toFixed(2) : '') + '" placeholder="0.00"></label>' +
              '</div></td></tr>'
          : '';
        return '<tr data-r="' + i + '">' +
          '<td><input class="inp pname" list="prodList" value="' + esc(r.name || '') + '" placeholder="اكتب اسم الصنف أو اختار"></td>' +
          '<td>' + varCell + '</td>' +
          '<td><input class="inp qty" inputmode="numeric" placeholder="0" style="max-width:70px" value="' + (r.qty || '') + '"></td>' +
          '<td><input class="inp cost" inputmode="decimal" placeholder="0.00" style="max-width:95px" value="' +
            (r.cost ? (r.cost / 100).toFixed(2) : '') + '"></td>' +
          '<td class="num lineTot">0.00</td>' +
          '<td>' + (rows.length > 1 ? '<button class="iconbtn" data-del="' + i + '">' + ICON('trash') + '</button>' : '') + '</td></tr>' + extra;
      }).join('');

      $('#modalSheet').innerHTML = '<h3><span>فاتورة مشتريات</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
        '<div class="row2"><label class="fld"><span>المورد (اختار مسجل أو اكتب مورد جديد)</span>' +
        '<input class="inp" id="purSup" list="supList" placeholder="اسم المورد" value="' + esc(supVal) + '"><datalist id="supList">' + supOpts + '</datalist></label>' +
        '<label class="fld"><span>مدفوع (' + cur() + ')</span><input class="inp" id="purPaid" inputmode="decimal" placeholder="0.00" value="' + esc(paidVal) + '"></label></div>' +
        '<datalist id="prodList">' + prodNames + '</datalist><datalist id="catList">' + catNames + '</datalist>' +
        '<table class="tbl rtab"><thead><tr><th>الصنف</th><th>المقاس</th><th>الكمية</th><th>سعر الشراء</th><th class="c">الإجمالي</th><th></th></tr></thead>' +
        '<tbody id="purRows">' + body + '</tbody></table>' +
        '<div class="row2" style="margin-top:8px"><button class="btn ghost" id="purAdd">+ سطر</button>' +
        '<div class="sumline">الإجمالي <b id="purTot">0.00</b> ' + cur() + ' · المتبقي للمورد <b id="purDue">0.00</b></div></div>' +
        '<div class="row2" style="margin-top:10px"><button class="btn primary" id="purSave">حفظ الفاتورة</button></div>';
      openModal();

      const recalc = () => {
        let tot = 0;
        $$('#purRows > tr[data-r]:not(.newrow)').forEach(tr => {
          const q = Math.max(0, Number(latinDigits(tr.querySelector('.qty').value)) || 0);
          const c = egpToP(tr.querySelector('.cost').value);
          const lt = q * c;
          tr.querySelector('.lineTot').textContent = money(lt);
          tot += lt;
        });
        const paid = Math.min(egpToP($('#purPaid').value), tot);
        $('#purTot').textContent = money(tot);
        $('#purDue').textContent = money(Math.max(0, tot - paid));
        return tot;
      };

      $$('#purRows > tr[data-r]:not(.newrow)').forEach(tr => {
        const i = Number(tr.dataset.r), r = rows[i];
        const nameInp = tr.querySelector('.pname');
        const sync = (redraw) => {
          r.name = nameInp.value;
          const vsel = tr.querySelector('.vsize');
          if (vsel) r.variant_id = Number(vsel.value) || 0;
          const nq = tr.querySelector('.qty'), nc = tr.querySelector('.cost');
          r.qty = Math.max(0, Number(latinDigits(nq.value)) || 0);
          r.cost = egpToP(nc.value);
          if (redraw) { draw(); return; }
          recalc();
        };
        nameInp.onchange = () => sync(true);
        const vsel = tr.querySelector('.vsize');
        if (vsel) {
          vsel.onchange = () => sync(false);
          const p = findProduct(r.name);
          if (p && r.variant_id) vsel.value = String(r.variant_id);
        }
        tr.querySelector('.qty').oninput = () => sync(false);
        tr.querySelector('.cost').oninput = () => sync(false);
      });

      // خانات الصنف الجديد
      $$('#purRows tr.newrow').forEach(tr => {
        const i = Number(tr.dataset.r), r = rows[i];
        const bind = (sel, key, conv) => {
          const el = tr.querySelector(sel);
          if (!el) return;
          el.oninput = () => { r[key] = conv ? conv(el.value) : el.value.trim(); recalc(); };
          el.onchange = () => { r[key] = conv ? conv(el.value) : el.value.trim(); };
        };
        bind('.ncat', 'cat'); bind('.nsize', 'size'); bind('.ncolor', 'color');
        bind('.nprice', 'price', egpToP);
        const nb = tr.querySelector('[data-usenear]');
        if (nb) nb.onclick = () => {
          const p = S.products.find(x => x.id === Number(nb.dataset.usenear));
          if (p) { r.name = p.name; r.variant_id = p.variants[0] ? p.variants[0].id : 0; draw(); }
        };
      });

      $$('#purRows [data-del]').forEach(b => b.onclick = () => { rows.splice(Number(b.dataset.del), 1); draw(); });
      ($('#purAdd')||{}).onclick = () => { rows.push({ key: Date.now(), name: '' }); draw(); };
      ($('#purSup')||{}).oninput = () => { supVal = $('#purSup').value; };
      ($('#purPaid')||{}).oninput = () => { paidVal = $('#purPaid').value; recalc(); };
      setTimeout(recalc, 60);   // حساب مبدئي بعد ما الصفحة تستقر
      ($('#mClose')||{}).onclick = () => closeModal();
      ($('#purSave')||{}).onclick = async () => {
        const items = [];
        for (const r of rows) {
          const nm = String(r.name || '').trim();
          const q = Math.max(0, Math.round(Number(r.qty) || 0));
          const c = Math.round(Number(r.cost) || 0);
          if (!nm || !q || !c) continue;
          const p = findProduct(nm);
          if (p) {
            const vid = Number(r.variant_id) || (p.variants[0] && p.variants[0].id);
            if (vid) items.push({ variant_id: vid, qty: q, cost: c });
          } else {
            items.push({
              newName: nm, cat: String(r.cat || '').trim(), size: String(r.size || '').trim(),
              color: String(r.color || '').trim(), price: Math.round(Number(r.price) || 0), qty: q, cost: c
            });
          }
        }
        if (!items.length) return toast('ضيف سطر واحد على الأقل بكمية وسعر شراء', true);
        if (S.purBusy) return;
        S.purBusy = true;
        try {
          const res = await api('POST', '/api/purchases', {
            supplier: $('#purSup').value.trim(), items, paid: egpToP($('#purPaid').value),
            client_id: S.purKey || (S.purKey = newKey())
          });
          S.purKey = '';
          closeModal();
          toast('فاتورة مشتريات رقم ' + res.purchase.no + ' اتسجلت والمخزون زاد');
          await loadProducts();
          renderPurchasesPane();
        } catch (e) { toast(e.message, true); }
        finally { S.purBusy = false; }
      };
      recalc();
    };
    draw();
  }
  window.openPurchaseModal = openPurchaseModal;

  // ---------- الموردين ----------
  async function renderSuppliersPane() {
    const pane = $('#suppliersPane');
    if (!pane) return;
    let sbody = pane.querySelector('#pb-suppliers');
    if (!sbody) {
      if (!S.manager) {
      pane.innerHTML = '<div class="empty">الموردين والمشتريات للمدير بس — دوس «دخول مدير» فوق واكتب رقم المدير.</div>';
      return;
    }
    pane.innerHTML = '<div class="bar2 stickybar"><button class="btn primary" id="supNew">+ مورد جديد</button>' +
        qBox('suppliers', 'دوّر باسم المورد أو رقم التليفون') +
        '</div><div id="pb-suppliers"><div class="empty">بجيب الموردين…</div></div>';
      ($('#supNew')||{}).onclick = () => openSupplierAdd();
      wireQ('suppliers', renderSuppliersPane);
      sbody = pane.querySelector('#pb-suppliers');
    }
    const sscroll = pane.scrollTop;
    try {
      const r = await api('GET', '/api/suppliers' + (QS.suppliers ? '?q=' + encodeURIComponent(QS.suppliers) : ''));
      const rows = r.suppliers || [];
      const totDue = rows.reduce((a, x) => a + (x.due || 0), 0);
      const totCredit = rows.reduce((a, x) => a + (x.credit || 0), 0);
      sbody.innerHTML = '<div class="sumline" style="margin-bottom:10px">' + rows.length + ' مورد' +
        (QS.suppliers ? ' · <b>نتيجة البحث</b>' : '') +
        ' · عليك لهم <b>' + money(totDue) + ' ' + cur() + '</b>' +
        (totCredit ? ' · ليك عندهم <b>' + money(totCredit) + ' ' + cur() + '</b>' : '') +
        ' · أي مورد بتكتبه في فاتورة مشتريات بيتسجل هنا لوحده</div>' +
        '<div class="panel"><table class="tbl"><thead><tr><th>المورد</th><th>التليفون</th>' +
        '<th class="c">إجمالي اشتريت</th><th class="c">إجمالي دفعت</th>' +
        '<th class="c">المتبقي للمورد</th><th class="c">رصيد ليك عنده</th><th></th></tr></thead><tbody>' +
        (rows.length ? rows.map(x => '<tr><td>' + esc(x.supplier) + '</td>' +
          '<td class="num" dir="ltr">' + (x.phone ? esc(x.phone) : '<span style="color:#9aa7a0">—</span>') + '</td>' +
          '<td class="num">' + money(x.bought) + '</td><td class="num">' + money(x.paid) + '</td>' +
          '<td class="num"' + (x.due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' +
            (x.due ? money(x.due) : '<span style="color:#2f7d4f;font-weight:700">0.00</span>') + '</td>' +
          '<td class="num"' + (x.credit ? ' style="color:#2f7d4f;font-weight:700"' : '') + '>' +
            (x.credit ? money(x.credit) : '<span style="color:#9aa7a0">—</span>') + '</td>' +
          '<td class="act">' +
            (x.due || x.credit ? '<button class="btn ghost" data-pay="' + esc(x.supplier) + '">دفعة</button>' : '') +
          '</td></tr>').join('')
          : '<tr><td colspan="7" class="c" style="padding:26px;color:#6d7d74">' +
            (QS.suppliers ? 'مفيش مورد بالبحث ده' : 'مفيش موردين لسه — اضغط «+ مورد جديد» أو اكتب اسم مورد في فاتورة مشتريات') +
            '</td></tr>') +
        '</tbody></table>' +
        (totCredit ? '<div class="hint" style="padding:10px 14px">«رصيد ليك عنده» معناه إنك دفعت للمورد أكتر من قيمة مشترياتك — الرصيد ده متسجل باسمك عنده، ومش بيتحسب ضمن اللي عليك.</div>' : '') +
        '</div>';
      pane.scrollTop = sscroll;
      $$('#pb-suppliers [data-pay]').forEach(b => b.onclick = () => openSupplierPay(b.dataset.pay));

    } catch (e) { if (sbody) sbody.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  window.renderSuppliersPane = renderSuppliersPane;

  // ---------- إقفال اليوم ----------
  // 1.5.23: تقفيل فترة (من تاريخ لتاريخ) — نفس أرقام تقفيل اليوم
  async function renderCloseRange(pane) {
    const shift = (d, n) => {
      const dt = new Date(d + 'T00:00:00');
      dt.setDate(dt.getDate() + n);
      const p2 = x => String(x).padStart(2, '0');
      return dt.getFullYear() + '-' + p2(dt.getMonth() + 1) + '-' + p2(dt.getDate());
    };
    if (!S.closeFrom) S.closeFrom = shift(localToday(), -6);
    if (!S.closeTo) S.closeTo = localToday();
    let r;
    try { r = await api('GET', '/api/reports/range?from=' + S.closeFrom + '&to=' + S.closeTo); }
    catch (e) { pane.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; return; }
    const row = (label, val, cls) =>
      '<tr><td>' + label + '</td><td class="num"' + (cls ? ' style="' + cls + '"' : '') + '>' + val + '</td></tr>';
    pane.innerHTML =
      '<div class="bar2 stickybar">' +
        '<div class="chips"><button class="chip" id="clmDay">تقفيل يوم</button>' +
          '<button class="chip on" id="clmRange">تقفيل فترة</button></div>' +
        '<label class="datebox">من <input type="date" id="clFrom" value="' + S.closeFrom + '"></label>' +
        '<label class="datebox">إلى <input type="date" id="clTo" value="' + S.closeTo + '"></label>' +
        '<button class="btn ghost" id="cl7">آخر ٧ أيام</button>' +
        '<button class="btn ghost" id="cl30">آخر ٣٠ يوم</button>' +
      '</div>' +
      '<div class="kpis">' +
        '<div class="kpi"><span>مبيعات الفترة</span><b>' + money(r.revenue) + '</b><small>' + r.invoices + ' فاتورة · ' + r.pieces + ' قطعة</small></div>' +
        '<div class="kpi"><span>تكلفة البضاعة</span><b>' + money(r.cogs) + '</b><small>اللي اتباع فعلًا</small></div>' +
        '<div class="kpi"><span>ربح إجمالي</span><b>' + money(r.gross) + '</b><small>مبيعات − تكلفة</small></div>' +
        '<div class="kpi gold"><span>صافي الربح</span><b>' + money(r.profit) + '</b><small>بعد المصاريف والإيجار</small></div>' +
      '</div>' +
      '<div class="panel"><h4>تفاصيل الفترة <small>من ' + esc(r.from) + ' لـ ' + esc(r.to) + ' · ' + r.days + ' يوم</small></h4>' +
        '<table class="tbl"><tbody>' +
          row('المبيعات (من غير ضريبة)', money(r.revenue)) +
          row('عدد الفواتير', r.invoices) +
          row('عدد القطع', r.pieces) +
          row('تكلفة البضاعة المبيعة', money(r.cogs)) +
          row('الربح الإجمالي', money(r.gross), 'font-weight:800') +
          row('الخصومات', money(r.discount)) +
          row('المرتجعات', money(r.returned) + ' <small>(' + (r.returns || 0) + ' مرتجع · ' + (r.returnedPieces || 0) + ' قطعة)</small>') +
          row('آجل الفترة', money(r.credit)) +
          row('تحصيلات من العملاء', money(r.collected)) +
          row('المصاريف', money(r.expenses) + ' <small>(' + (r.expenseCount || 0) + ' بند)</small>') +
          row('إيجار نصيب الفترة', money(r.rent)) +
          row('صافي الربح', money(r.profit), 'font-weight:900;color:#1c7c54') +
        '</tbody></table>' +
      '</div>';
    const go = (f, t) => { S.closeFrom = f; S.closeTo = t; renderClosePane(); };
    ($('#clmDay')||{}).onclick = () => { S.closeMode = 'day'; renderClosePane(); };
    ($('#clFrom')||{}).onchange = (e) => go(e.target.value || S.closeFrom, S.closeTo);
    ($('#clTo')||{}).onchange = (e) => go(S.closeFrom, e.target.value || S.closeTo);
    ($('#cl7')||{}).onclick = () => go(shift(localToday(), -6), localToday());
    ($('#cl30')||{}).onclick = () => go(shift(localToday(), -29), localToday());
  }

  async function renderClosePane() {
    const pane = $('#closePane');
    if (!pane) return;
    if (!S.manager) { pane.innerHTML = '<div class="empty">إقفال اليوم للمدير بس.</div>'; return; }
    if (!S.closeMode) S.closeMode = 'day';
    // 1.5.23: تقفيل فترة — نفس شكل تقفيل اليوم بس على مدى من/إلى
    if (S.closeMode === 'range') return renderCloseRange(pane);
    if (!S.closeDate) S.closeDate = localToday();
    let d;
    try { d = await api('GET', '/api/dayclose?date=' + S.closeDate); }
    catch (e) { pane.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; return; }
    const closed = d.closed;
    const diff0 = closed ? closed.diff : 0;
    pane.innerHTML =
      '<div class="bar2 stickybar"><label class="datebox">يوم <input type="date" id="closeDate" value="' + d.day + '"></label>' +
        '<button class="btn ghost" id="closeToday">النهاردة</button>' +
        '<button class="btn ghost" id="clmRange2">تقفيل فترة</button>' +
        '<div class="spacer"></div>' +
        (closed ? '<span class="pill" style="background:#eef8f2;color:#1c7c54;font-weight:800">اليوم مقفول — ' + esc(closed.cashier || '') + ' · ' + esc(String(closed.ts).slice(0, 16)) + '</span>' : '') +
      '</div>' +
      '<div class="kpis">' +
        '<div class="kpi gold"><span>نقدي متوقع في الدرج</span><b>' + money(d.expectedCash) + ' ' + cur() + '</b>' +
          '<small>افتتاحي ' + money(d.opening) + ' + نقدي دخل الدرج ' + money(d.cashIn) +
          (d.change ? ' (بعد فكة ' + money(d.change) + ')' : '') +
          ' + تحصيلات عملاء ' + money(d.customerPaid || 0) +
          ' − مرتجع ' + money(d.cashRefund) + ' − مصاريف ' + money(d.expenses) + ' − موردين ' + money(d.supplierPaid) + '</small></div>' +
        '<div class="kpi"><span>فيزا متوقعة</span><b>' + money(d.expectedCard) + ' ' + cur() + '</b><small>مبيعات إلكتروني</small></div>' +
        '<div class="kpi"><span>عدد الفواتير</span><b>' + d.invoices + '</b><small>النهاردة</small></div>' +
        '<div class="kpi"><span>آجل اليوم</span><b>' + money(d.creditToday) + ' ' + cur() + '</b><small>إجمالي الآجل الحالي ' + money(d.creditAll) + '</small></div>' +
      '</div>' +
      '<div class="panel"><h4>عدّ الدرج <small>اكتب النقدي اللي عدّه فعلاً — البرنامج يحسب الفرق</small></h4>' +
        '<div class="row" style="gap:10px;flex-wrap:wrap">' +
          (closed ? '' : '<label class="fld"><span>رصيد افتتاحي للدرج (' + cur() + ')</span>' +
            '<input class="inp" id="clOpening" inputmode="decimal" style="max-width:180px" value="' + (d.opening ? (d.opening / 100).toFixed(2) : '') + '"></label>' +
            '<button class="btn ghost" id="clOpeningSave" style="align-self:flex-end">حفظ الافتتاحي</button>') +
          '<label class="fld"><span>النقدي اللي عدّه (' + cur() + ')</span>' +
            '<input class="inp" id="clCash" inputmode="decimal" style="max-width:180px" value="' +
              (closed ? (closed.actual_cash / 100).toFixed(2) : '') + '"></label>' +
          '<label class="fld"><span>الفيزا اللي عدّها (' + cur() + ')</span>' +
            '<input class="inp" id="clCard" inputmode="decimal" style="max-width:180px" value="' +
              (closed ? (closed.actual_card / 100).toFixed(2) : '') + '"></label>' +
          '<label class="fld" style="flex:1;min-width:200px"><span>ملاحظة (اختياري)</span>' +
            '<input class="inp" id="clNote" value="' + esc(closed ? (closed.note || '') : '') + '"></label>' +
        '</div>' +
        '<div id="clDiff" style="margin-top:12px"></div>' +
        '<div class="row" style="margin-top:10px">' +
          (closed
            ? '<button class="btn ghost" id="clPrint80">طباعة ٨٠مم</button><button class="btn ghost" id="clPrintA4">طباعة A4</button>' +
              '<div class="spacer"></div><button class="btn danger" id="clReopen">إعادة إقفال (مدير)</button>'
            : '<button class="btn primary" id="clSave">' + ICON('check') + 'إقفال اليوم</button>') +
        '</div>' +
      '</div>' +
      '<div class="panel"><h4>سجل الإقفالات <small>ملخص الشهر</small></h4>' +
        '<div id="pb-closes"><div class="empty">بجيب السجل…</div></div></div>';

    ($('#closeDate')||{}).onchange = (e) => { S.closeDate = e.target.value || localToday(); renderClosePane(); };
    ($('#closeToday')||{}).onclick = () => { S.closeDate = localToday(); renderClosePane(); };
    const clm2 = $('#clmRange2');
    if (clm2) clm2.onclick = () => { S.closeMode = 'range'; renderClosePane(); };

    function paintDiff() {
      const cash = egpToP($('#clCash').value);
      const card = egpToP($('#clCard').value);
      const diff = cash - d.expectedCash;
      const diffCard = card - d.expectedCard;
      const box = $('#clDiff');
      const bits = [];
      if ($('#clCash').value.trim() === '') bits.push('<span class="hint">اكتب النقدي اللي عدّه عشان يطلع الفرق</span>');
      else if (diff === 0) bits.push('<div class="okbox">مطابق — مفيش فرق في النقدي</div>');
      else if (diff > 0) bits.push('<div class="okbox" style="background:#eef8f2;color:#1c7c54">زيادة ' + money(diff) + ' ' + cur() + '</div>');
      else bits.push('<div class="warnbox" style="background:#fdeaea;border-color:#f0b4b4;color:#a33">عجز ' + money(-diff) + ' ' + cur() + '</div>');
      if ($('#clCard').value.trim() !== '' && diffCard !== 0) {
        bits.push('<div class="hint" style="margin-top:6px">الفيزا: ' + (diffCard > 0 ? 'زيادة ' : 'عجز ') + money(Math.abs(diffCard)) + ' ' + cur() + '</div>');
      }
      box.innerHTML = bits.join('');
    }
    ['#clCash', '#clCard'].forEach(sl => { const el = $(sl); if (el) el.oninput = paintDiff; });
    paintDiff();

    const doSave = async (reopen) => {
      const actualCash = egpToP($('#clCash').value);
      if (!reopen && $('#clCash').value.trim() === '') return toast('اكتب النقدي اللي عدّه الأول', true);
      if (!reopen && !confirm('تقفل يوم ' + d.day + '؟\nمينفعش يتعدل بعد الحفظ.')) return;
      try {
        const r = await api('POST', '/api/dayclose', {
          day: d.day, actualCash, actualCard: egpToP($('#clCard').value),
          note: $('#clNote').value.trim(), reopen: !!reopen
        });
        toast('اتقفل — ' + (r.close.diff === 0 ? 'مطابق' : (r.close.diff > 0 ? 'زيادة ' : 'عجز ') + money(Math.abs(r.close.diff))));
        renderClosePane();
      } catch (e) { toast(e.message, true); }
    };
    if ($('#clOpeningSave')) ($('#clOpeningSave')||{}).onclick = async () => {
      try {
        await api('POST', '/api/dayclose/opening', { day: d.day, opening: egpToP($('#clOpening').value) });
        toast('اتحفظ الرصيد الافتتاحي'); renderClosePane();
      } catch (e) { toast(e.message, true); }
    };
    if ($('#clSave')) ($('#clSave')||{}).onclick = () => doSave(false);
    if ($('#clReopen')) ($('#clReopen')||{}).onclick = () => doSave(true);
    if ($('#clPrint80') && closed) ($('#clPrint80')||{}).onclick = () => printNow('close', closed.id, '80');
    if ($('#clPrintA4') && closed) ($('#clPrintA4')||{}).onclick = () => printNow('close', closed.id, 'a4');

    try {
      const l = await api('GET', '/api/daycloses?ym=' + d.day.slice(0, 7));
      const rows = l.rows || [];
      const sm = l.sum || {};
      $('#pb-closes').innerHTML =
        '<div class="sumline" style="margin-bottom:10px">' + rows.length + ' إقفال في شهر ' + esc(l.month) +
          ' · إجمالي الفروق <b>' + money(sm.diff || 0) + ' ' + cur() + '</b>' +
          ' · نقدي فعلي <b>' + money(sm.actual || 0) + '</b> · فيزا <b>' + money(sm.card || 0) + '</b></div>' +
        '<div class="panel"><table class="tbl"><thead><tr><th>اليوم</th><th>الوقت</th><th class="c">فواتير</th>' +
        '<th class="num">نقدي متوقع</th><th class="num">نقدي فعلي</th><th class="num">الفرق</th><th>مين</th><th></th></tr></thead><tbody>' +
        (rows.length ? rows.map(c => '<tr><td>' + esc(c.day) + '</td><td>' + esc(String(c.ts).slice(11, 16)) + '</td>' +
          '<td class="c">' + c.invoices + '</td><td class="num">' + money(c.expected_cash) + '</td>' +
          '<td class="num">' + money(c.actual_cash) + '</td>' +
          '<td class="num" style="color:' + (c.diff === 0 ? '#1c7c54' : '#b23a3a') + ';font-weight:800">' +
            (c.diff === 0 ? 'مطابق' : (c.diff > 0 ? '+' : '−') + money(Math.abs(c.diff))) + '</td>' +
          '<td>' + esc(c.cashier || '—') + (c.reopen_of ? ' <small style="color:#b7791f">إقفال تاني</small>' : '') + '</td>' +
          '<td class="act"><button class="iconbtn" data-cp80="' + c.id + '" title="طباعة ٨٠مم">' + ICON('print') + '</button>' +
          '<button class="btn" data-cpa4="' + c.id + '">A4</button></td></tr>').join('')
          : '<tr><td colspan="8" class="c" style="padding:22px;color:#6d7d74">مفيش إقفالات الشهر ده</td></tr>') +
        '</tbody></table></div>';
      $$('#pb-closes [data-cp80]').forEach(b => b.onclick = () => printNow('close', b.dataset.cp80, '80'));
      $$('#pb-closes [data-cpa4]').forEach(b => b.onclick = () => printNow('close', b.dataset.cpa4, 'a4'));
    } catch (e) { $('#pb-closes').innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }
  window.renderClosePane = renderClosePane;

  function openSupplierAdd() {
    $('#modalSheet').innerHTML = '<h3><span>مورد جديد</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<label class="fld"><span>اسم المورد</span><input class="inp" id="supName" placeholder="مثال: مورد القطن"></label>' +
      '<label class="fld"><span>رقم التليفون (اختياري)</span><input class="inp" id="supPhone" inputmode="numeric" placeholder="01xxxxxxxxx"></label>' +
      '<label class="fld"><span>ملاحظة (اختياري)</span><input class="inp" id="supNote" placeholder="بيورد كل أسبوع"></label>' +
      '<div class="row2" style="margin-top:10px"><button class="btn primary" id="supSave">حفظ المورد</button></div>';
    openModal();
    ($('#mClose')||{}).onclick = () => closeModal();
    ($('#supSave')||{}).onclick = async () => {
      try {
        await api('POST', '/api/suppliers', {
          name: $('#supName').value.trim(), phone: $('#supPhone').value.trim(), note: $('#supNote').value.trim()
        });
        closeModal();
        toast('المورد اتسجل');
        renderSuppliersPane();
      } catch (e) { toast(e.message, true); }
    };
  }
  window.openSupplierAdd = openSupplierAdd;

  function openSupplierPay(supplier) {
    $('#modalSheet').innerHTML = '<h3><span>دفعة لمورد</span><button class="iconbtn" id="mClose">' + ICON('x') + '</button></h3>' +
      '<p class="hint">دفعة لمورد <b>' + esc(supplier) + '</b> — بتقلل المتبقي للمورد.</p>' +
      '<label class="fld"><span>المبلغ (' + cur() + ')</span><input class="inp" id="payAmt" inputmode="decimal" placeholder="0.00"></label>' +
      '<div class="row2" style="margin-top:10px"><button class="btn primary" id="paySave">تسجيل الدفعة</button></div>';
    openModal();
    ($('#mClose')||{}).onclick = () => closeModal();
    ($('#paySave')||{}).onclick = async () => {
      const amount = egpToP($('#payAmt').value);
      if (!amount) return toast('اكتب مبلغ الدفعة', true);
      // 1.5.33: نفس الحماية — الدفعة مبتتسجلش مرتين
      const btn = $('#paySave');
      if (S.spayBusy) return;
      S.spayBusy = true;
      if (btn) { btn.disabled = true; btn.textContent = 'بيسجل…'; }
      const key = S.spayKey || (S.spayKey = newKey());
      try {
        const r = await api('POST', '/api/suppliers/pay', { supplier, amount, client_id: key });
        S.spayKey = '';
        closeModal();
        toast(r && r.duplicate ? 'الدفعة دي كانت اتسجلت خلاص — اتسجلت مرة واحدة' : 'الدفعة اتسجلت');
        renderSuppliersPane();
      } catch (e) {
        toast(e.message, true);
        if (btn) { btn.disabled = false; btn.textContent = 'تسجيل الدفعة'; }
      } finally { S.spayBusy = false; }
    };
  }
  window.openSupplierPay = openSupplierPay;

  async function renderSalesPane() {
    const pane = $('#salesPane');
    if (!S.salesDate) S.salesDate = localToday();
    const d = S.salesDate;
    // الهيكل (التاريخ + خانة البحث) بيتبني مرة واحدة وبيفضل ثابت — البحث بيعيد رسم الجدول بس
    let body = pane.querySelector('#pb-sales');
    if (!body) {
      pane.innerHTML =
        '<div class="bar2 stickybar">' +
          '<label class="datebox">التاريخ <input type="date" id="salesDate" value="' + d + '"></label>' +
          '<button class="btn ghost" id="salesToday">النهاردة</button>' +
          qBox('sales', 'دوّر برقم الفاتورة أو اسم/رقم العميل', 'max-width:290px') +
        '</div><div id="pb-sales"><div class="empty">بجيب الفواتير…</div></div>';
      ($('#salesDate')||{}).onchange = (e) => { S.salesDate = e.target.value || localToday(); renderSalesPane(); };
      ($('#salesToday')||{}).onclick = () => { S.salesDate = localToday(); renderSalesPane(); };
      wireQ('sales', renderSalesPane);
      body = pane.querySelector('#pb-sales');
    }
    const scrollTop = pane.scrollTop;
    try {
      const [r, rr] = await Promise.all([
        api('GET', qUrl('/api/sales', 'sales', d, d)),
        api('GET', qUrl('/api/returns', 'sales', d, d))
      ]);
      const rows = (r.sales || []);
      const rets = (rr.returns || []);
      const sum = rows.reduce((a, x) => a + x.total, 0);
      const retSum = rets.reduce((a, x) => a + x.total, 0);
      const rowsHtml = rows.length ? rows.map(s => {
        const due = Number(s.due) || 0;
        const ret = Number(s.returned) || 0;
        return '<tr><td>' + s.no + '</td><td>' + String(s.ts).slice(11, 16) + '</td>' +
          '<td class="c">' + (s.pieces != null ? s.pieces : 0) + '</td>' +
          '<td class="num">' + money(s.total) + ' ' + cur() + '</td>' +
          '<td class="c">' + esc(s.payment || '') + '</td>' +
          '<td class="num"' + (due ? ' style="color:#b23a3a;font-weight:700"' : '') + '>' + (due ? money(due) : '—') + '</td>' +
          '<td>' + esc(s.customer || '—') + (s.customer_phone ? ' <small style="color:#6d7d74">' + esc(s.customer_phone) + '</small>' : '') +
            (ret ? ' <span class="pill low">مرتجع ' + money(ret) + '</span>' : '') + '</td>' +
          '<td class="act"><button class="iconbtn" data-p80="' + s.id + '" title="طباعة ٨٠مم">' + ICON('print') + '</button>' +
          '<button class="btn" data-a4="' + s.id + '">A4</button>' +
          (S.manager ? '<button class="btn ghost" data-edit="' + s.id + '">تعديل</button>' +
            '<button class="btn danger" data-ret="' + s.id + '">مرتجع</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="8" class="c" style="padding:26px;color:#6d7d74">' +
        (QS.sales ? 'مفيش فواتير بالبحث ده' : 'مفيش فواتير في اليوم ده') + '</td></tr>';

      const retRows = rets.length ? rets.map(x => {
        const rf = Number(x.refund) || 0, dg = Math.max(0, (Number(x.total) || 0) - rf);
        return '<tr><td>' + x.no + '</td><td>' + String(x.ts).slice(11, 16) + '</td><td>فاتورة ' + x.sale_no + '</td>' +
          '<td class="num">' + money(x.total) + '</td>' +
          '<td class="num">' + (rf ? money(rf) : '—') + '</td>' +
          '<td class="num">' + (dg ? money(dg) : '—') + '</td>' +
          '<td>' + (x.new_sale_id ? '<span class="pill">استبدال</span>' : '') + '</td></tr>';
      }).join('') : '';

      body.innerHTML =
        '<div class="sumline" style="margin-bottom:10px">' + rows.length + ' فاتورة · إجمالي <b>' + money(sum) + ' ' + cur() + '</b>' +
        (retSum ? ' · مرتجعات <b>' + money(retSum) + '</b>' : '') +
        (QS.sales ? ' · <b>نتيجة البحث في كل التواريخ</b>' : '') + '</div>' +
        '<div class="panel"><table class="tbl"><thead><tr><th>رقم</th><th>الوقت</th><th class="c">القطع</th>' +
        '<th class="c">الإجمالي</th><th class="c">الدفع</th><th class="c">المتبقي على العميل</th><th>العميل</th><th></th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody></table></div>' +
        (retRows ? '<div class="panel"><h4>مرتجعات اليوم</h4><table class="tbl"><thead><tr><th>رقم المرتجع</th>' +
          '<th>الوقت</th><th>الفاتورة</th><th class="c">القيمة</th><th class="c">رد كاش</th>' +
          '<th class="c">اتخصم من الآجل</th><th></th></tr></thead><tbody>' + retRows + '</tbody></table></div>' : '');

      $$('#pb-sales [data-p80]').forEach(b => b.onclick = () => printNow('sale', b.dataset.p80, '80'));
      $$('#pb-sales [data-a4]').forEach(b => b.onclick = () => printNow('sale', b.dataset.a4, 'a4'));
      $$('#pb-sales [data-ret]').forEach(b => b.onclick = async () => {
        const full = await api('GET', '/api/sales/' + b.dataset.ret);
        openReturnModal(full.sale);
      });
      $$('#pb-sales [data-edit]').forEach(b => b.onclick = async () => {
        const full = await api('GET', '/api/sales/' + b.dataset.edit);
        const s = full.sale;
        if (!s) return toast('الفاتورة مش موجودة', true);
        startEditSale(s);
      });
      pane.scrollTop = scrollTop;     // البحث مبيزوّدش الصفحة لفوق
    } catch (e) { body.innerHTML = '<div class="empty">' + esc(e.message) + '</div>'; }
  }

  // ---------- نافذة المرتجع والاستبدال ----------
  function openReturnModal(sale) {
    const items = sale.items || [];
    const EX = [];
    const sheet = $('#modalSheet');
    // 1.5.35: قايمة البديل كانت بتتبني من نتيجة البحث في شاشة البيع (#q)،
    // فلو الكاشير باحث عن صنف، البديل كان بيقتصر على نتيجة البحث
    const allProducts = (S.productsAll && S.productsAll.length) ? S.productsAll : S.products;
    const opts = allProducts.map(p => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('');
    sheet.innerHTML = '<h3>مرتجع / استبدال <span class="sub">فاتورة رقم ' + sale.no + ' · ' + money(sale.total) + ' ' + cur() + '</span></h3>' +
      '<div class="rbody">' +
      '<div class="rbox"><h4>١) القطع الراجعة</h4>' +
        '<table class="tbl rtab"><thead><tr><th>الصنف</th><th class="c">مباع</th>' +
        '<th class="c">مرتجع قبل كده</th><th class="c">متاح</th><th class="c">كمية الإرجاع</th></tr></thead><tbody>' +
        items.map(it => {
          const left = it.qty - (it.returned || 0);
          return '<tr><td>' + esc(it.name) + ' <small>' + esc([it.size, it.color].filter(Boolean).join(' · ')) + '</small></td>' +
            '<td class="c">' + it.qty + '</td><td class="c">' + (it.returned || 0) + '</td>' +
            '<td class="c">' + left + '</td>' +
            '<td class="c"><input class="rq" type="number" min="0" step="1" value="0" data-item="' + it.id + '" max="' + left + '"></td></tr>';
        }).join('') +
      '</tbody></table></div>' +
      '<div class="rbox"><h4>٢) البديل <small>(لو استبدال)</small></h4>' +
        '<div class="exgrid">' +
          '<label class="fld"><span>الصنف</span><select class="inp" id="exProd">' + opts + '</select></label>' +
          '<label class="fld"><span>المقاس / اللون</span><select class="inp" id="exVar"></select></label>' +
          '<label class="fld"><span>الكمية</span><input class="inp" id="exQty" type="number" min="1" step="1" value="1"></label>' +
          '<button class="btn ghost" id="exAdd">أضف البديل</button>' +
        '</div>' +
        '<div id="exList" class="exlist"></div></div>' +
      '<div class="rbox"><h4>٣) الحساب</h4><div id="rSum" class="rsum"></div></div>' +
      '</div>' +
      '<div class="foot"><button class="btn ghost" id="rCancel">إلغاء</button>' +
        '<button class="btn" id="rDoReturn">تنفيذ مرتجع</button>' +
        '<button class="btn primary" id="rDoExchange">تنفيذ استبدال</button></div>';
    $('#modalSheet').className = 'sheet rmsheet';
    openModal();

    const fillVars = () => {
      const p = allProducts.find(x => x.id === Number($('#exProd').value));
      $('#exVar').innerHTML = (p ? p.variants : []).map(v =>
        '<option value="' + v.id + '"' + (v.qty > 0 ? '' : ' disabled') + '>' +
        esc([v.size, v.color].filter(Boolean).join(' · ') || 'مقاس واحد') + ' (' + v.qty + ')</option>').join('');
    };
    fillVars();
    ($('#exProd')||{}).onchange = fillVars;

    // القيمة اللي هتتسجل فعلًا = نصيب القطعة من إجمالي الفاتورة بعد خصم السطر والضريبة
    // 1.5.35: الأساس بقى المجموع بعد خصم كل سطر — قبل كده خصم الصنف كان بيتوزّع على كل الأصناف،
    // فمرتجع الصنف المخفّض كان بيتحسب ٧٥ بدل ٥٠ (السيرفر كان صح والواجهة بتوري رقم غلط)
    const netSub = items.reduce((a, it) => a + it.price * it.qty - (Number(it.disc) || 0), 0);
    const ratio = netSub > 0 ? Number(sale.total) / netSub : 1;
    const lineNet = (it) => it.price * it.qty - (Number(it.disc) || 0);
    const retTotal = () => items.reduce((a, it) => {
      const inp = document.querySelector('.rq[data-item="' + it.id + '"]');
      const n = Math.min(it.qty - (it.returned || 0), Math.max(0, Number(latinDigits(inp && inp.value)) || 0));
      return a + Math.round(lineNet(it) * ratio * n / it.qty);
    }, 0);
    // البديل بيتحسب بنفس طريقة السيرفر: سعر المقاس، وبعده الضريبة
    const taxOn = String((S.settings || {}).taxOn) !== '0';
    const taxRate = taxOn ? (Number((S.settings || {}).taxRate) || 0) : 0;
    const exTotal = () => {
      const sub = EX.reduce((a, x) => a + x.price * x.qty, 0);
      return taxRate > 0 ? Math.round(sub * (1 + taxRate / 100)) : sub;
    };
    const dueLeft = () => Math.max(0, Number(sale.due) || 0);

    function paint() {
      $('#exList').innerHTML = EX.length ? EX.map((x, i) =>
        '<div class="exline">' + esc(x.name) + ' <small>' + esc([x.size, x.color].filter(Boolean).join(' · ')) + '</small>' +
        ' × ' + x.qty + ' <b>' + money(x.price * x.qty) + '</b> <i data-x="' + i + '">حذف</i></div>').join('') : '';
      $$('#exList [data-x]').forEach(b => b.onclick = () => { EX.splice(Number(b.dataset.x), 1); paint(); });
      const rt = retTotal(), et = exTotal(), dl = dueLeft();
      // 1.5.27: نفس حساب السيرفر بالظبط — المرتجع بيسدّ الآجل الأول بالكامل،
      // والباقي اللي فاضل بعد سدّ الآجل هو اللي بيترد كاش (مش صافي الفرق)
      // 1.5.29: الفلوس ترجع على نفس وسيلة الدفع (فيزا ترجع فيزا)
      const pc = Number(sale.paid_cash) || 0, pk = Number(sale.paid_card) || 0;
      const cardOnly = pk > 0 && pc === 0;
      const net = dl + et - rt;                        // اللي هيفضل على العميل بعد العملية
      const dueAfter = dl > 0 ? Math.max(0, net) : 0;  // الآجل بعد العملية
      const creditDown = Math.max(0, dl - dueAfter);   // اللي بيتخصم من الآجل
      const cashBack = Math.max(0, -net);              // اللي يترد كاش
      const cashAsk = dl > 0 ? 0 : Math.max(0, net);   // فرق يدفعه العميل
      let line;
      if (!et && !rt) line = '<span class="rmid">حدد الكميات الراجعة أو البديل</span>';
      else {
        const bits = [];
        if (dl > 0) bits.push('<span class="rpos">الآجل بعد العملية: <b>' + money(dueAfter) + ' ' + cur() + '</b></span>');
        if (creditDown > 0) bits.push('<span class="rmid">يتخصم من الآجل: <b>' + money(creditDown) + ' ' + cur() + '</b></span>');
        if (cashAsk > 0) bits.push('<span class="rpos">العميل يدفع لك: <b>' + money(cashAsk) + ' ' + cur() + '</b></span>');
        if (cashBack > 0) bits.push('<span class="rneg">' +
          (dl > 0 ? 'ويرجع للعميل ' : 'يرجع للعميل ') + (cardOnly ? 'على الفيزا: ' : 'كاش: ') +
          '<b>' + money(cashBack) + ' ' + cur() + '</b></span>');
        line = bits.length ? bits.join('<br>') : '<span class="rmid"><b>مفيش فرق</b></span>';
      }
      $('#rSum').innerHTML =
        (dl > 0 ? '<div class="rline"><span>الباقي على الفاتورة (آجل)</span><b>' + money(dl) + ' ' + cur() + '</b></div>' : '') +
        '<div class="rline"><span>قيمة المرتجع <small style="color:#7a8699">(بعد الخصم والضريبة)</small></span><b>' + money(rt) + ' ' + cur() + '</b></div>' +
        '<div class="rline"><span>قيمة البديل <small style="color:#7a8699">(بعد الضريبة)</small></span><b>' + money(et) + ' ' + cur() + '</b></div>' +
        '<div class="rres">' + line + '</div>' +
        (cashAsk > 0 ? '<div class="rline rpay"><span>طريقة دفع الفرق</span>' +
          '<select class="inp" id="exPay" style="max-width:150px"><option value="نقدي">نقدي</option><option value="فيزا">إلكتروني</option></select></div>' : '');
    }
    $$('#modalSheet .rq').forEach(i => i.oninput = paint);
    ($('#exAdd')||{}).onclick = () => {
      const v = allProducts.flatMap(p => (p.variants || []).map(v => ({ v, p })))
        .find(x => x.v.id === Number($('#exVar').value));
      if (!v) return toast('اختار مقاس', true);
      const qty = Math.max(1, Number(latinDigits($('#exQty').value)) || 1);
      if (qty > v.v.qty) return toast('المتاح من المقاس ده ' + v.v.qty + ' بس', true);
      EX.push({ variant_id: v.v.id, name: v.p.name, size: v.v.size, color: v.v.color,
        price: Number(v.v.price) || Number(v.p.price) || 0, qty });
      paint();
    };
    ($('#rCancel')||{}).onclick = closeModal;
    ($('#rDoReturn')||{}).onclick = async () => {
      const list = items.map(it => ({
        sale_item_id: it.id,
        qty: Number(latinDigits(document.querySelector('.rq[data-item="' + it.id + '"]').value)) || 0
      })).filter(x => x.qty > 0);
      if (!list.length) return toast('حدد كمية الإرجاع', true);
      try {
        const res = await api('POST', '/api/returns', {
          sale_id: sale.id, items: list, client_id: S.retKey || (S.retKey = newKey())
        });
        S.retKey = '';
        closeModal();
        // 1.5.27: لو الاتنين حصلوا (خصم من الآجل + رد كاش) نكتبهم مع بعض
        const backCard = Number(res.ret.refund_card) || 0, backCash = Number(res.ret.refund_cash) || 0;
        toast('مرتجع رقم ' + res.ret.no + ' — ' + money(res.ret.total) + ' ' + cur() +
          (res.ret.against_due > 0 ? ' · اتخصم من الآجل ' + money(res.ret.against_due) : '') +
          (backCash > 0 ? ' · رد كاش ' + money(backCash) : '') +
          (backCard > 0 ? ' · رد على الفيزا ' + money(backCard) : '') +
          (res.ret.refund > 0 && !backCash && !backCard ? ' · رد كاش ' + money(res.ret.refund) : ''));
        await loadProducts(); await refreshStats(); renderSalesPane();
      } catch (e) { toast(e.message, true); }
    };
    ($('#rDoExchange')||{}).onclick = async () => {
      const list = items.map(it => ({
        sale_item_id: it.id,
        qty: Number(latinDigits(document.querySelector('.rq[data-item="' + it.id + '"]').value)) || 0
      })).filter(x => x.qty > 0);
      if (!list.length) return toast('حدد الكمية الراجعة', true);
      if (!EX.length) return toast('أضف الصنف البديل الأول', true);
      try {
        const payEl = $('#exPay');
        const res = await api('POST', '/api/exchange', {
          sale_id: sale.id, items: list,
          payMethod: payEl ? payEl.value : 'نقدي',
          newItems: EX.map(x => ({ variant_id: x.variant_id, qty: x.qty, price: x.price })),
          client_id: S.excKey || (S.excKey = newKey())
        });
        S.excKey = '';
        closeModal();
        toast('استبدال اتعمل — فاتورة جديدة رقم ' + res.sale.no +
          (res.diff > 0 ? ' · العميل دفع ' + money(res.diff)
            : res.due > 0 ? ' · آجل ' + money(res.due)
            : res.refund > 0 ? ' · رجّعت للعميل ' + money(res.refund) : ' · مفيش فرق'));
        await loadProducts(); await refreshStats(); renderSalesPane();
      } catch (e) { toast(e.message, true); }
    };
    paint();
  }
  window.openReturnModal = openReturnModal;

  window.renderAboutPane = function renderAboutPane() {
    $('#aboutPane').innerHTML =
      '<div class="kpis">' +
      '<div class="kpi"><span>البرنامج</span><b>نظام إدارة محل ملابس</b></div>' +
      '<div class="kpi"><span>الإصدار</span><b>' + esc(S.version || '1.3.0') + '</b></div>' +
      '<div class="kpi"><span>البيانات</span><b>محلية على الجهاز</b></div>' +
      '<div class="kpi"><span>الطباعة</span><b>٥٨/٨٠مم و A4</b></div></div>' +
      '<p style="font-size:12.5px;line-height:2;color:#4a5670">البرنامج شغال من غير إنترنت، والبيانات كلها محفوظة على الكمبيوتر نفسه ' +
      'مع نسخة احتياطية يومية تلقائية.<br>الاسم واللوجو مؤقتين — يتغيروا من الإعدادات في أي وقت.</p>';
  };

  window.applySettingsToHeader = function () {
    const st = S.settings || {};
    const lg = $('#brandLogo');
    if (lg) {
      const f = String(st.storeLogo || '').trim();
      if (f) { lg.classList.add('has-img'); lg.innerHTML = '<img src="/img/' + encodeURIComponent(f) + '" alt="">'; }
      else { lg.classList.remove('has-img'); lg.innerHTML = '<svg><use href="#i-hanger"/></svg>'; }
    }
    $('#storeName').textContent = st.storeName || 'محل الملابس';
    $('#storeTag').textContent = st.storeTag || 'نظام إدارة المحل';
    $('#userName').textContent = S.manager ? (st.userName || 'مدير النظام') : 'كاشير المحل';
    const now = new Date();
    let dlabel = '';
    try {
      dlabel = now.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
    } catch (e) { dlabel = now.toLocaleDateString('en-GB'); }
    $('#todayLabel').textContent = dlabel;
    $('#todaySub').textContent = now.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    const cd = $('#countDate');
    if (cd) cd.textContent = dlabel;
  };

  function rebind(sel, fn) {
    const el = $(sel); if (!el) return;
    const c = el.cloneNode(true); el.replaceWith(c); c.onclick = fn;
  }
  rebind('#btnSave', () => { const p = $('#paid'); if (p) p.value = '0'; saveSale(false, 'بدون'); });
  rebind('#btnPaySplit', () => saveSale(true, 'مقسوم'));
  rebind('#btnPayCash', () => saveSale(true, 'نقدي'));
  rebind('#btnPayCard', () => saveSale(true, 'فيزا'));
  rebind('#btnPrint80', () => {
    if (S.cart.length) {
      return toast('السلة فيها ' + piecesWord(S.cart.reduce((s, l) => s + l.qty, 0)) +
        ' — اضغط «دفع نقدي» أو «دفع إلكتروني» عشان تتحفظ وتتطبع', true);
    }
    if (!S.lastSaleId) return toast('مفيش فاتورة محفوظة تعيد طباعتها', true);
    toast('إعادة طباعة الفاتورة رقم ' + (S.lastSaleNo || ''));
    printNow('sale', S.lastSaleId, '80');
  });
  rebind('#btnExit', async () => {
    if (!confirm('تقفل البرنامج؟')) return;
    try { await api('POST', '/api/quit'); } catch (e) {}
    setTimeout(() => { try { window.close(); } catch (e) {} }, 400);
    document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;font:600 16px Cairo,sans-serif;color:#16233a">البرنامج اتقفل — تقدر تقفل النافذة</div>';
  });

  // الساعة في الهيدر بتتحدث كل نص دقيقة
  setInterval(() => { try { applySettingsToHeader(); } catch (e) {} }, 30000);

  $$('.rail button[data-view]').forEach(b => {
    const c = b.cloneNode(true);
    b.replaceWith(c);
    c.onclick = () => showView(c.dataset.view);
  });

  try { applyClockWarn(S.clock); applyExtWarn(S.extState); } catch (e) {}

  $('#discount').addEventListener('input', () => renderCart());
  $('#paid').addEventListener('input', () => { S.paidTouched = true; renderCart(); });
  // أي رقم في خانات نقدي/فيزا بيعلّم «مقسوم» لوحده — مفيش أرقام بتضيع
  const autoSplit = () => {
    const cb = $('#paySplit');
    if (!cb || cb.checked) return;
    const c = String($('#paidCash').value || '').trim(), k = String($('#paidCard').value || '').trim();
    if (c || k) { cb.checked = true; if (c) { $('#paid').value = ''; } }
  };
  $('#paidCash').addEventListener('input', () => { autoSplit(); renderCart(); });
  $('#paidCard').addEventListener('input', () => { autoSplit(); renderCart(); });
  $('#paySplit').addEventListener('change', () => {
    if ($('#paySplit').checked) {
      const t = taxInfo();
      const paid = egpToP($('#paid').value);
      $('#paidCash').value = (paid / 100).toFixed(2);
      $('#paidCard').value = '0';
    }
    renderCart();
  });

  // آخر فاتورة محفوظة النهاردة — عشان «إعادة طباعة» تشتغل بعد قفل البرنامج وفتحه
  // وضع الكاشير عند الفتح
  syncManagerFlag();
  if (!S.manager) setTimeout(() => { renderSettings(); }, 900);

  api('GET', '/api/sales').then(r => {
    const s = (r.sales || [])[0];
    if (s) { S.lastSaleId = s.id; S.lastSaleNo = s.no; }
  }).catch(() => {});

  setTimeout(() => {
    applySettingsToHeader();
    renderCats(); renderGrid(); renderCart();
  }, 500);
})();
