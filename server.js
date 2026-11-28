require('dotenv').config();
const express = require('express'), Database = require('better-sqlite3'), crypto = require('crypto'), path = require('path');
const { MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, ADMIN_PASSWORD, SESSION_SECRET, BASE_URL = 'http://localhost:3000', PORT = 3000 } = process.env;
if (!ADMIN_PASSWORD || !SESSION_SECRET) { console.error('Defina ADMIN_PASSWORD e SESSION_SECRET no .env'); process.exit(1); }

const db = new Database(process.env.DB_PATH || 'loja.db');
db.exec(`CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, name TEXT, phone TEXT, email TEXT, address TEXT,
  product TEXT, size TEXT, qty INTEGER, unit REAL, total REAL, method TEXT, status TEXT DEFAULT 'pendente',
  link TEXT, pref_id TEXT, payment_id TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);`);

const DEFAULTS = {
  name: 'Árvore de Natal Retrátil Decorada com Luzes LED USB', price: 244.99, whatsapp: '',
  delivery: 'O prazo e o valor do frete são informados antes da finalização do pedido, pelo atendimento no WhatsApp.',
  sizes: [{ label: '1,5 m', stock: null, active: true }, { label: '1,8 m', stock: null, active: true }, { label: '2,1 m', stock: null, active: true }]
};
const getCfg = () => { const r = db.prepare('SELECT v FROM settings WHERE k=?').get('cfg'); return r ? { ...DEFAULTS, ...JSON.parse(r.v) } : DEFAULTS; };
const setCfg = c => db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run('cfg', JSON.stringify(c));
const money = n => Math.round(n * 100) / 100;

// ---------- Mercado Pago (chamadas só no servidor) ----------
async function mp(p, opt = {}) {
  if (!MP_ACCESS_TOKEN) throw new Error('MP_ACCESS_TOKEN não configurado');
  const r = await fetch('https://api.mercadopago.com' + p, { ...opt, headers: { Authorization: 'Bearer ' + MP_ACCESS_TOKEN, 'Content-Type': 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || 'Erro no Mercado Pago (' + r.status + ')');
  return j;
}
const MAP = { approved: 'pago', authorized: 'pago', rejected: 'recusado', cancelled: 'cancelado', refunded: 'cancelado', charged_back: 'cancelado' };

async function refreshOrder(o) {
  const res = await mp('/v1/payments/search?sort=date_created&criteria=desc&external_reference=' + o.code);
  const list = res.results || [];
  const p = list.find(x => x.status === 'approved' && money(x.transaction_amount) === money(o.total)) || list[0];
  if (!p) return o;
  let st = MAP[p.status] || 'pendente';
  if (p.status === 'approved' && money(p.transaction_amount) !== money(o.total)) st = 'pendente'; // valor divergente: não libera
  if (o.status === 'pago' && st !== 'cancelado') st = 'pago';
  const method = p.payment_type_id === 'bank_transfer' ? 'Pix' : p.payment_type_id === 'credit_card' ? 'Cartão de crédito' : p.payment_type_id;
  if (st !== o.status) {
    db.prepare('UPDATE orders SET status=?, payment_id=?, method=? WHERE id=?').run(st, String(p.id), method, o.id);
    if (st === 'pago') {
      const cfg = getCfg(), s = cfg.sizes.find(x => x.label === o.size);
      if (s && s.stock != null) { s.stock = Math.max(0, s.stock - o.qty); setCfg(cfg); }
    }
  }
  return db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
}

async function createOrder(b) {
  const cfg = getCfg(), bad = m => Object.assign(new Error(m), { status: 400 });
  const name = String(b.name || '').trim().slice(0, 120), phone = String(b.phone || '').replace(/\D/g, '');
  const email = String(b.email || '').trim().slice(0, 120), address = String(b.address || '').trim().slice(0, 300);
  const qty = parseInt(b.qty, 10), size = cfg.sizes.find(s => s.label === b.size && s.active);
  if (name.length < 3) throw bad('Informe seu nome completo.');
  if (phone.length < 10 || phone.length > 13) throw bad('Informe um telefone com DDD.');
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw bad('E-mail inválido.');
  if (!size) throw bad('Escolha um tamanho disponível.');
  if (!(qty >= 1 && qty <= 20)) throw bad('Quantidade inválida.');
  if (size.stock != null && size.stock < qty) throw bad('Quantidade indisponível para este tamanho.');
  const total = money(cfg.price * qty), code = crypto.randomBytes(5).toString('hex').toUpperCase();
  const id = db.prepare('INSERT INTO orders(code,name,phone,email,address,product,size,qty,unit,total) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(code, name, phone, email, address, cfg.name, size.label, qty, cfg.price, total).lastInsertRowid;
  const https = BASE_URL.startsWith('https');
  const back = BASE_URL + '/pedido.html?c=' + code;
  const pref = await mp('/checkout/preferences', {
    method: 'POST', body: JSON.stringify({
      items: [{ title: `${cfg.name} - ${size.label}`, quantity: qty, unit_price: cfg.price, currency_id: 'BRL' }],
      payer: { name, ...(email ? { email } : {}) }, external_reference: code,
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }], installments: 12 },
      notification_url: BASE_URL + '/webhook',
      ...(https ? { back_urls: { success: back, pending: back, failure: back }, auto_return: 'approved' } : {})
    })
  });
  db.prepare('UPDATE orders SET link=?, pref_id=? WHERE id=?').run(pref.init_point, pref.id, id);
  return { id, code, link: pref.init_point, total };
}

// ---------- App ----------
const app = express();
app.disable('x-powered-by');
app.use((q, r, n) => { r.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' }); n(); });
app.use(express.json({ limit: '20kb' }));
const wrap = f => (q, r) => f(q, r).catch(e => r.status(e.status || 500).json({ error: e.status ? e.message : 'Não foi possível concluir. Tente novamente.', ...(e.status ? {} : (console.error(e), {})) }));

app.get('/api/config', (q, r) => { const c = getCfg(); r.json({ name: c.name, price: c.price, whatsapp: c.whatsapp, delivery: c.delivery, sizes: c.sizes.filter(s => s.active).map(s => ({ label: s.label, soldOut: s.stock != null && s.stock <= 0 })) }); });
app.post('/api/orders', wrap(async (q, r) => r.json(await createOrder(q.body))));
app.get('/api/pedido/:code', wrap(async (q, r) => {
  let o = db.prepare('SELECT * FROM orders WHERE code=?').get(String(q.params.code).slice(0, 20));
  if (!o) return r.status(404).json({ error: 'Pedido não encontrado.' });
  if (o.status === 'pendente' && MP_ACCESS_TOKEN) o = await refreshOrder(o).catch(() => o);
  r.json({ id: o.id, status: o.status, size: o.size, qty: o.qty, total: o.total, link: o.status === 'pago' ? null : o.link });
}));

app.post('/webhook', wrap(async (q, r) => {
  const dataId = String(q.query['data.id'] || (q.body.data && q.body.data.id) || q.query.id || '');
  if (MP_WEBHOOK_SECRET) {
    const sig = Object.fromEntries(String(q.get('x-signature') || '').split(',').map(s => s.trim().split('=')));
    const mac = crypto.createHmac('sha256', MP_WEBHOOK_SECRET).update(`id:${dataId.toLowerCase()};request-id:${q.get('x-request-id')};ts:${sig.ts};`).digest('hex');
    if (!sig.v1 || sig.v1.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(sig.v1), Buffer.from(mac))) return r.sendStatus(401);
  }
  const type = q.query.type || q.query.topic || q.body.type;
  if (type === 'payment' && dataId) {
    const p = await mp('/v1/payments/' + encodeURIComponent(dataId)); // confirma direto no Mercado Pago
    const o = db.prepare('SELECT * FROM orders WHERE code=?').get(p.external_reference);
    if (o) await refreshOrder(o);
  }
  r.sendStatus(200);
}));

// ---------- Admin ----------
const sign = e => e + '.' + crypto.createHmac('sha256', SESSION_SECRET).update(String(e)).digest('hex');
const valid = t => { const [e, h] = String(t || '').split('.'); const ok = h && sign(e) === t; return ok && Number(e) > Date.now(); };
const tries = {};
app.post('/api/admin/login', (q, r) => {
  const ip = q.ip, t = tries[ip] || (tries[ip] = { n: 0, at: Date.now() });
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 8) return r.status(429).json({ error: 'Muitas tentativas. Aguarde 15 minutos.' });
  const a = Buffer.from(crypto.createHash('sha256').update(String(q.body.password || '')).digest()), b = Buffer.from(crypto.createHash('sha256').update(ADMIN_PASSWORD).digest());
  if (!crypto.timingSafeEqual(a, b)) { t.n++; return r.status(401).json({ error: 'Senha incorreta.' }); }
  r.json({ token: sign(Date.now() + 8 * 3600e3) });
});
const auth = (q, r, n) => valid((q.get('authorization') || '').replace('Bearer ', '')) ? n() : r.status(401).json({ error: 'Sessão expirada.' });
app.use('/api/admin', auth);
app.get('/api/admin/orders', (q, r) => r.json(db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 500').all()));
app.post('/api/admin/orders', wrap(async (q, r) => r.json(await createOrder(q.body))));
app.post('/api/admin/orders/:id/refresh', wrap(async (q, r) => { const o = db.prepare('SELECT * FROM orders WHERE id=?').get(q.params.id); if (!o) return r.sendStatus(404); r.json(await refreshOrder(o)); }));
app.post('/api/admin/orders/:id/cancel', (q, r) => { db.prepare("UPDATE orders SET status='cancelado' WHERE id=? AND status!='pago'").run(q.params.id); r.json({ ok: true }); });
app.get('/api/admin/config', (q, r) => r.json(getCfg()));
app.put('/api/admin/config', (q, r) => {
  const b = q.body, price = Number(b.price);
  if (!(price > 0) || !Array.isArray(b.sizes) || !b.sizes.length) return r.status(400).json({ error: 'Preço ou tamanhos inválidos.' });
  setCfg({
    name: String(b.name || DEFAULTS.name).slice(0, 150), price: money(price), whatsapp: String(b.whatsapp || '').replace(/\D/g, ''), delivery: String(b.delivery || '').slice(0, 500),
    sizes: b.sizes.map(s => ({ label: String(s.label).slice(0, 20), active: !!s.active, stock: s.stock === '' || s.stock == null ? null : Math.max(0, parseInt(s.stock, 10) || 0) }))
  });
  r.json({ ok: true });
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.listen(PORT, () => console.log('Loja no ar em ' + BASE_URL));
