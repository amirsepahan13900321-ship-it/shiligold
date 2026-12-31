import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// کلید publishable برای مرورگر است؛ امنیت داده‌ها با قوانین دیتابیس (schema.sql) تأمین می‌شود.
const db = createClient(
  'https://oghyjwycbxqbektgfxmg.supabase.co',
  'sb_publishable_nf3IGplvaMzWNBKKKWnQwQ_TFuR-Dpj'
);

const $ = (id) => document.getElementById(id);
let user = null;
let admin = false;
let mode = 'login';
let cats = [];

const STATUS = { pending: 'در انتظار', contacted: 'تماس گرفته شد', processing: 'در حال آماده‌سازی', completed: 'تکمیل شد', cancelled: 'لغو شد' };
// ترتیب مهم است: «دستبند» خودش حرف‌های «ست» را دارد
const group = (text) => {
  const k = ['پابند', 'ساعت', 'دستبند', 'انگشتر', 'گردنبند', 'گوشواره', 'ست'].find((w) => text.includes(w));
  return k === 'ساعت' ? 'ساعت طلا' : k === 'ست' ? 'ست طلا' : k ?? 'سایر';
};

/* ---------- قیمت آنلاین ---------- */
const GOLD_URL = 'https://raw.githubusercontent.com/iran-market/iran-market.github.io/main/data/popular.json';
let gold = null; // تومان برای هر گرم ۱۸ عیار؛ اگر مطمئن نباشیم null می‌ماند
let pricing = null;
let rows = new Map();

async function loadGold() {
  try {
    const res = await fetch(GOLD_URL, { cache: 'no-store' });
    const g = (await res.json()).data.find((x) => x.symbol === 'GOLD_18K_IRR');
    const age = (t) => (Date.now() - Date.parse(t)) / 3600000;
    const ok = g.currency === 'IRT' && g.unit === 'gram' && g.price > 0 && !g.stale
      && age(g.checked_at) < 24 && age(g.timestamp) < 96;
    gold = ok ? g.price : null;
  } catch (e) {
    console.warn('gold:', e.message);
    gold = null;
  }
}

function priceOf(r) {
  const weight = Number(r.weight);
  if (!gold || !pricing || !(weight > 0) || r.wage_percent == null) return null;
  const base = weight * gold;
  const wage = base * Number(r.wage_percent) / 100;
  const profit = (base + wage) * Number(pricing.profit) / 100;
  const tax = (wage + profit) * Number(pricing.tax) / 100;
  return Math.round((base + wage + profit + tax) / 1000) * 1000;
}

async function loadProducts() {
  const [p, c] = await Promise.all([
    db.from('products').select('*').eq('is_active', true).order('id'),
    db.from('categories').select('id,name'),
    db.from('pricing').select('profit,tax').maybeSingle(),
    loadGold(),
  ]).then(([p, c, s]) => { pricing = s.data; return [p, c]; });
  if (p.error) return console.warn('products:', p.error.message);
  cats = c.data || [];
  rows = new Map(p.data.map((r) => [r.id, r]));
  const names = new Map(cats.map((x) => [x.id, x.name]));
  window.setProducts(p.data.map((r) => {
    const cat = group(names.get(r.category_id) ?? '');
    return [
      r.name,
      r.weight ? `${Number(r.weight).toLocaleString('fa-IR')} گرم` : '—',
      r.image_url ?? '', r.description ?? '',
      cat === 'سایر' ? group(r.name) : cat,
      r.id,
      priceOf(r),
    ];
  }));
  if (admin) renderAdminProducts();
}

window.saveFavorite = async (id, on) => {
  if (!user) return; // مهمان: فقط در مرورگر ذخیره می‌شود
  const { error } = on
    ? await db.from('favorites').insert({ product_id: id })
    : await db.from('favorites').delete().eq('product_id', id);
  if (error) console.warn('favorite:', error.message);
};

window.submitOrder = async () => {
  const items = window.cartForOrder();
  if (!items.length) return window.toast('سبد خالی است');
  if (!user) { window.go('account'); return window.toast('برای ثبت سفارش ابتدا وارد شوید'); }
  const phone = $('orderPhone').value.trim().replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  if (!/^09\d{9}$/.test(phone)) return window.toast('شماره موبایل را درست وارد کنید');
  $('orderBtn').disabled = true;
  const { data, error } = await db.rpc('create_order', { p_phone: phone, p_items: items });
  $('orderBtn').disabled = false;
  if (error) {
    console.warn('order:', error.message);
    return window.toast(error.message.includes('too_many') ? 'تعداد درخواست‌ها زیاد است؛ بعداً تلاش کنید' : 'ثبت درخواست ناموفق بود');
  }
  window.clearCart();
  window.toast(`درخواست شماره ${data.toLocaleString('fa-IR')} ثبت شد`);
};

/* ---------- حساب کاربری ---------- */
function showAccount() {
  const signup = mode === 'signup';
  $('authForm').hidden = !!user;
  $('userBox').hidden = !user;
  $('userName').textContent = user ? user.user_metadata?.full_name || user.email : '';
  $('nameField').hidden = !signup;
  $('fullName').required = signup;
  $('authSubmit').textContent = signup ? 'ثبت‌نام' : 'ورود';
  $('authSwitch').textContent = signup ? 'حساب دارید؟ وارد شوید' : 'حساب ندارید؟ ثبت‌نام کنید';
  $('adminLink').hidden = !admin;
}

$('authSwitch').onclick = () => { mode = mode === 'login' ? 'signup' : 'login'; showAccount(); };
$('logout').onclick = () => db.auth.signOut();

$('authForm').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;
  $('authSubmit').disabled = true;
  const { data, error } = mode === 'signup'
    ? await db.auth.signUp({ email, password, options: { data: { full_name: $('fullName').value.trim() } } })
    : await db.auth.signInWithPassword({ email, password });
  $('authSubmit').disabled = false;
  if (error) {
    console.warn('auth:', error.message);
    return window.toast(mode === 'login' ? 'ایمیل یا رمز اشتباه است' : 'ثبت‌نام انجام نشد');
  }
  e.target.reset();
  window.toast(data.session ? 'خوش آمدید' : 'لینک تأیید به ایمیل شما ارسال شد');
};

/* ---------- پنل مدیر ---------- */
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

async function renderOrders() {
  const box = $('adminOrders');
  const { data, error } = await db.from('orders').select('*').order('id', { ascending: false }).limit(100);
  if (error) return box.replaceChildren(el('p', 'دریافت سفارش‌ها ناموفق بود'));
  const ids = data.map((o) => o.id);
  const [items, people] = await Promise.all([
    db.from('order_items').select('*').in('order_id', ids),
    db.from('profiles').select('id,full_name').in('id', data.map((o) => o.user_id)),
  ]);
  const name = new Map((people.data || []).map((x) => [x.id, x.full_name]));
  box.replaceChildren(...data.map((o) => {
    const row = el('div', null, 'listItem');
    const info = el('div', null, 'grow');
    const lines = (items.data || []).filter((i) => i.order_id === o.id).map((i) => `${i.product_name} × ${i.quantity}`);
    info.append(
      el('h4', `سفارش ${o.id} · ${name.get(o.user_id) || 'بدون نام'} · ${o.phone ?? ''}`),
      el('small', `${lines.join('، ')} · ${new Date(o.created_at).toLocaleString('fa-IR')}`),
    );
    const select = el('select', null, 'control');
    for (const [value, label] of Object.entries(STATUS)) select.add(new Option(label, value));
    if (!STATUS[o.status]) select.add(new Option(o.status ?? '—', o.status ?? ''));
    select.value = o.status ?? '';
    select.onchange = async () => {
      const r = await db.from('orders').update({ status: select.value }).eq('id', o.id);
      window.toast(r.error ? 'وضعیت ذخیره نشد' : 'وضعیت ذخیره شد');
    };
    row.append(info, select);
    return row;
  }));
  if (!data.length) box.append(el('p', 'هنوز سفارشی ثبت نشده است'));
}

function renderAdminProducts() {
  $('adminProducts').replaceChildren(...window.productList().map((p) => {
    const row = el('div', null, 'listItem');
    const info = el('div', null, 'grow');
    info.append(el('h4', p[0]), el('small', `${p[4]} · ${p[1]}`));
    const remove = el('button', 'حذف از ویترین', 'btn soft');
    remove.onclick = async () => {
      if (!confirm(`«${p[0]}» از ویترین برداشته شود؟`)) return;
      const r = await db.from('products').update({ is_active: false }).eq('id', p[5]);
      if (r.error) return window.toast('انجام نشد');
      loadProducts();
    };
    const wage = el('input', null, 'control');
    Object.assign(wage, { type: 'number', min: 0, max: 100, step: 0.1, placeholder: 'اجرت ٪' });
    wage.style.width = '90px';
    wage.value = rows.get(p[5])?.wage_percent ?? '';
    const save = el('button', 'ذخیره اجرت', 'btn soft');
    save.onclick = async () => {
      const value = wage.value === '' ? null : Number(wage.value);
      if (value !== null && !(value >= 0 && value <= 100)) return window.toast('اجرت باید بین ۰ تا ۱۰۰ باشد');
      const r = await db.from('products').update({ wage_percent: value }).eq('id', p[5]).select('id');
      if (r.error || !r.data.length) return window.toast('انجام نشد');
      window.toast('اجرت ذخیره شد');
      loadProducts();
    };
    row.append(info, wage, save, remove);
    return row;
  }));
}

$('productForm').onsubmit = async (e) => {
  e.preventDefault();
  const category = $('newCategory').value;
  let found = cats.find((c) => group(c.name) === category);
  if (!found) {
    const r = await db.from('categories').insert({ name: category, slug: `c-${Date.now()}` }).select().single();
    if (r.error) return window.toast('ساخت دسته‌بندی ناموفق بود');
    found = r.data;
  }
  const { error } = await db.from('products').insert({
    name: $('newName').value.trim(),
    weight: Number($('newWeight').value) || null,
    image_url: $('newImage').value.trim(),
    description: $('newBadge').value.trim(),
    category_id: found.id,
    stock: 1,
    is_active: true,
  });
  if (error) { console.warn('product:', error.message); return window.toast('محصول ذخیره نشد'); }
  e.target.reset();
  window.toast('محصول اضافه شد');
  loadProducts();
};

/* ---------- شمارنده‌ی بازدید ---------- */
// هر مرورگر در هر روز (به وقت تهران) فقط یک بار شمرده می‌شود
async function recordVisit() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });
  try { if (localStorage.getItem('visitDay') === today) return; } catch {}
  const { error } = await db.rpc('record_visit');
  if (error) return console.warn('visit:', error.message);
  try { localStorage.setItem('visitDay', today); } catch {}
}

async function renderStats() {
  let box = $('adminStats');
  if (!box) {
    const panel = el('div', null, 'panel');
    panel.style.marginBottom = '16px';
    box = el('div');
    box.id = 'adminStats';
    panel.append(el('h3', 'بازدید سایت'), box);
    $('adminOrders').closest('.panel').before(panel);
  }
  const { data, error } = await db.rpc('visit_stats');
  if (error || !data) return box.replaceChildren(el('p', 'دریافت آمار ناموفق بود'));
  const fa = (n) => Number(n).toLocaleString('fa-IR');
  box.replaceChildren(
    el('p', `امروز: ${fa(data.today)}`),
    el('p', `۷ روز اخیر: ${fa(data.week)}`),
    el('p', `۳۰ روز اخیر: ${fa(data.month)}`),
  );
}

function renderPricing() {
  let box = $('adminPricing');
  if (!box) {
    box = el('div', null, 'panel');
    box.id = 'adminPricing';
    box.style.marginBottom = '16px';
    $('adminOrders').closest('.panel').before(box);
  }
  const field = (label, value) => {
    const wrap = el('div', null, 'field');
    const input = el('input');
    Object.assign(input, { type: 'number', min: 0, max: 100, step: 0.1, value: value ?? '' });
    wrap.append(el('label', label), input);
    return [wrap, input];
  };
  const [w1, profit] = field('سود فروشنده (٪)', pricing?.profit);
  const [w2, tax] = field('مالیات (٪)', pricing?.tax);
  const save = el('button', 'ذخیره درصدها', 'btn gold');
  save.onclick = async () => {
    const v = { profit: Number(profit.value), tax: Number(tax.value) };
    if (profit.value === '' || tax.value === '') return window.toast('هر دو درصد را وارد کنید');
    const r = await db.from('pricing').update(v).eq('id', 1).select();
    if (r.error || !r.data.length) return window.toast('انجام نشد');
    window.toast('ذخیره شد');
    loadProducts();
  };
  const now = gold ? `طلای ۱۸ عیار: هر گرم ${gold.toLocaleString('fa-IR')} تومان` : 'قیمت آنلاین طلا در دسترس نیست';
  box.replaceChildren(el('h3', 'قیمت‌گذاری'), el('p', now), w1, w2, save);
}

window.openAdmin = () => { if (admin) { renderStats(); loadProducts().then(renderPricing); renderOrders(); renderAdminProducts(); } };

async function onSession(session) {
  user = session?.user ?? null;
  admin = false;
  if (user) {
    const [a, f] = await Promise.all([db.rpc('is_admin'), db.from('favorites').select('product_id')]);
    admin = a.data === true;
    if (f.data) window.setFavorites(f.data.map((x) => x.product_id));
  } else {
    $('adminOrders').replaceChildren();
    $('adminStats')?.replaceChildren();
    $('adminPricing')?.replaceChildren();
    $('adminProducts').replaceChildren();
  }
  showAccount();
  if (location.hash === '#admin') window.openAdmin();
}

showAccount();
let last;
db.auth.onAuthStateChange((event, session) => {
  const id = session?.user?.id ?? null;
  if (id === last) return;
  const loggedOut = last && !id;
  last = id;
  if (loggedOut) window.setFavorites([]);
  setTimeout(() => onSession(session), 0); // فراخوانی مستقیم داخل callback قفل می‌شود
});
loadProducts();
recordVisit();
setInterval(() => { if (location.hash !== '#admin') loadProducts(); }, 10 * 60 * 1000);
