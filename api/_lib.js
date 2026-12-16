/*
 * Shared ticketing logic for Vercel serverless functions AND the local dev server.
 *
 * Storage: Upstash Redis (REST, no SDK) when KV_REST_API_URL + KV_REST_API_TOKEN are set
 * (auto-injected by Vercel's Upstash/KV Marketplace integration). Atomic seat allocation
 * runs as a Lua script server-side. Without KV credentials the store falls back to
 * per-instance memory (fine for a smoke test, resets on cold start — provision KV for prod).
 *
 * Gateway: Stack Hero (stackhero.co.ke) M-Pesa STK push. Credentials come from env:
 *   STACKHERO_ACCOUNT_ID, STACKHERO_SECRET_KEY, STACKHERO_WEBHOOK_SECRET, PUBLIC_BASE_URL.
 * Without them the server runs in DEMO mode: prompts are simulated and auto-confirm after ~8s.
 */
'use strict';

const crypto = require('crypto');
const QRCode = require('qrcode');

const STACKHERO_BASE = 'https://stackhero.co.ke';
const HOLD_COOKIE = 'tsc_hold';

const EVENT = {
  title: 'Bayern Munich vs Ajax',
  when: 'Tue 5 Jan 2027 · 11:00',
  where: 'Raila Odinga International Stadium, Nairobi',
  feePercent: 3,
  holdSeconds: 600,
  maxQty: 8,
};
const CATALOG = {
  vvip: { name: 'VVIP · Main Stand', price: 25000, gate: 'A', entrance: 'A1' },
  vip: { name: 'VIP · East Stand', price: 10000, gate: 'E', entrance: 'E2' },
  cat1: { name: 'Category 1 · Corners', price: 3500, gate: 'W', entrance: 'W1' },
  regular: { name: 'Regular · North & South', price: 2500, gate: 'N', entrance: 'N3' },
};
const SECTION_CAPACITY_DEFAULT = 224;

function readConfig(env) {
  return {
    account_id: env.STACKHERO_ACCOUNT_ID || '',
    secret_key: env.STACKHERO_SECRET_KEY || '',
    webhook_secret: env.STACKHERO_WEBHOOK_SECRET || '',
    public_base_url: (env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
    crypto_address: env.CRYPTO_ADDRESS || '',
    crypto_network: env.CRYPTO_NETWORK || 'TRC20',
  };
}
const liveMode = (cfg) => Boolean(cfg.account_id && cfg.secret_key);

// ---------------------------------------------------------------------------
// tiny helpers
// ---------------------------------------------------------------------------
const money = (n) => 'KES ' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const feeOf = (subtotal) => Math.floor((subtotal * EVENT.feePercent + 50) / 100);
const now = () => Math.floor(Date.now() / 1000);
const newRef = () => 'TSC-' + crypto.randomBytes(4).toString('hex').toUpperCase();
const phoneMask = (nat9) => '+254 ' + nat9.slice(0, 3) + ' ••• ' + nat9.slice(-3);

function normPhone(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.startsWith('254')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^[0-9]{9}$/.test(d) ? d : null;
}
function kenyanMobile(d9) {
  if (/^(\d)\1{8}$/.test(d9)) return false;
  if (/12345678|01234567|87654321|98765432/.test(d9)) return false;
  const two = d9.slice(0, 2);
  if (['70', '71', '72', '79', '11'].includes(two)) return true;
  const three = d9.slice(0, 3);
  if (/^(740|741|742|743|745|746|748|757|758|759|768|769)$/.test(three)) return true;
  return three >= '140' && three <= '146';
}
const validEmail = (email) => /^[a-z0-9._%+\-]+@[a-z0-9][a-z0-9.\-]*\.[a-z]{2,24}$/.test(email) && !email.includes('..');

function sectionMeta(sectionId) {
  const n = parseInt(sectionId, 10);
  let stand = 'West stand', gate = 'W', entrance = 'W1', level = 1;
  if (String(sectionId).startsWith('gold')) { stand = 'Gold block'; gate = 'G'; entrance = 'G1'; }
  else if (String(sectionId).startsWith('platinum')) { stand = 'Platinum'; gate = 'P'; entrance = 'P1'; }
  else if (n >= 401) { stand = 'North stand'; level = 3; gate = 'N'; entrance = 'N3'; }
  else if (n >= 301) { stand = 'South stand'; level = 3; gate = 'S'; entrance = 'S2'; }
  else if (n >= 201) { stand = 'East stand'; level = 2; gate = 'E'; entrance = 'E2'; }
  return { name: 'Section ' + sectionId + ' · ' + stand, stand, gate, entrance, level };
}
function seatPrice(sectionId) {
  if (String(sectionId).startsWith('gold')) return 15000;
  if (String(sectionId).startsWith('platinum')) return 20000;
  const n = parseInt(sectionId, 10);
  if (n >= 301) return 2500;
  if (n >= 201) return 3000;
  return 3500;
}
function phaseMatches(phase, sectionId) {
  if (!phase) return true;
  const n = parseInt(sectionId, 10);
  switch (phase) {
    case 'p1-goal': return n >= 301;
    case 'p1-corner': return n >= 101 && n < 301;
    case 'p1-side': return n >= 201 && n < 301;
    case 'p2-gold': return String(sectionId).startsWith('gold');
    default: return true;
  }
}

// ---------------------------------------------------------------------------
// Upstash Redis REST client (no SDK)
// ---------------------------------------------------------------------------
function redisClient(url, token) {
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  // single command: POST <url> with ["PING"]
  // pipeline:       POST <url>/pipeline with [["GET","a"],["SET","b",1]]
  async function pipeline(cmds) {
    const r = await fetch(url + '/pipeline', {
      method: 'POST',
      headers,
      body: JSON.stringify(cmds),
    });
    if (!r.ok) throw new Error('KV error ' + r.status);
    return (await r.json()).map((x) => x.result);
  }
  async function cmd(...args) {
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error('KV error ' + r.status);
    return (await r.json()).result;
  }
  return { pipeline, cmd };
}

// Atomic seat allocation: pick the requested seats (or the lowest free ones),
// refuse seats that are sold or actively held. Returns chosen seat numbers.
const HOLD_LUA = `
local sold = redis.call('SMEMBERS', KEYS[1])
local soldSet = {}
for _, s in ipairs(sold) do soldSet[s] = true end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', tonumber(ARGV[1]))
local held = redis.call('ZRANGE', KEYS[2], 0, -1)
local heldSet = {}
for _, s in ipairs(held) do heldSet[s] = true end
local capacity = tonumber(ARGV[2])
local expiry = tonumber(ARGV[3])
local requested = cjson.decode(ARGV[4])
local target = tonumber(ARGV[5]) or #requested
local picked = {}
local function free(n)
  return n >= 1 and n <= capacity and not soldSet[tostring(n)] and not heldSet[tostring(n)]
end
for _, want in ipairs(requested) do
  if #picked >= target then break end
  local n = tonumber(want)
  if n and free(n) then table.insert(picked, n) end
end
if #picked < target then
  for n = 1, capacity do
    if #picked >= target then break end
    if free(n) then table.insert(picked, n) end
  end
end
for _, n in ipairs(picked) do
  redis.call('ZADD', KEYS[2], expiry, tostring(n))
end
return cjson.encode(picked)
`;

// ---------------------------------------------------------------------------
// storage backends
// ---------------------------------------------------------------------------
function memoryStore() {
  const orders = new Map();     // ref -> order
  const holds = new Map();      // holdId -> hold
  const sold = new Map();       // section -> Set(seat)
  const held = new Map();       // section -> Map(seat -> expiry)
  const sweep = (id) => {
    const h = held.get(id);
    if (!h) return;
    for (const [seat, exp] of h) if (exp <= now()) h.delete(seat);
  };
  const soldSet = (id) => { let s = sold.get(id); if (!s) { s = new Set(); sold.set(id, s); } return s; };
  const heldMap = (id) => { let h = held.get(id); if (!h) { h = new Map(); held.set(id, h); } return h; };
  return {
    kind: 'memory',
    async getOrder(ref) { return orders.get(ref) || null; },
    async saveOrder(o) { orders.set(o.reference, o); },
    async saveHold(h) { holds.set(h.id, h); },
    async getHold(id) { const h = holds.get(id); return h && h.expires > now() ? h : null; },
    async deleteHold(id) { holds.delete(id); },
    async holdSeats(requested) {  // [{section, seat?}]
      sweepAll();
      const out = [];
      for (const req of requested) {
        const id = String(req.section != null ? req.section : req).trim();
        const s = soldSet(id), h = heldMap(id);
        let seat = Number(req.seat);
        const free = (n) => n >= 1 && n <= SECTION_CAPACITY_DEFAULT && !s.has(n) && !h.has(n);
        if (!Number.isInteger(seat) || !free(seat)) {
          seat = null;
          for (let n = 1; n <= SECTION_CAPACITY_DEFAULT; n++) if (free(n)) { seat = n; break; }
          if (seat === null) return { error: 'Section ' + id + ' is sold out.' };
        }
        h.set(seat, now() + EVENT.holdSeconds);
        const meta = sectionMeta(id);
        out.push({ section: id, seat, row: 'A', price: seatPrice(id), name: meta.name, stand: meta.stand, gate: meta.gate, entrance: meta.entrance });
      }
      return { seats: out };
    },
    async confirmOrder(order) {
      for (const s of order.seats) { soldSet(s.section).add(s.seat); heldMap(s.section).delete(s.seat); }
    },
    async sectionState(ids) {     // -> [{id, left, total}]
      return ids.map((id) => {
        sweep(id);
        const used = soldSet(id).size + heldMap(id).size;
        return { id, left: Math.max(0, SECTION_CAPACITY_DEFAULT - used), total: SECTION_CAPACITY_DEFAULT };
      });
    },
  };
  function sweepAll() { for (const id of held.keys()) sweep(id); }
}

function redisStore(client) {
  const soldKey = (id) => 'tsc:sold:' + id;
  const heldKey = (id) => 'tsc:held:' + id;
  async function holdOne(id, requested, target) {
    const raw = await client.cmd('EVAL', HOLD_LUA, '2', soldKey(id), heldKey(id),
      now(), SECTION_CAPACITY_DEFAULT, now() + EVENT.holdSeconds, JSON.stringify(requested || []), target != null ? target : (requested || []).length);
    return JSON.parse(raw);
  }
  return {
    kind: 'redis',
    async getOrder(ref) {
      const raw = await client.cmd('GET', 'tsc:order:' + ref);
      return raw ? JSON.parse(raw) : null;
    },
    async saveOrder(o) { await client.cmd('SET', 'tsc:order:' + o.reference, JSON.stringify(o)); },
    async saveHold(h) { await client.cmd('SET', 'tsc:hold:' + h.id, JSON.stringify(h), 'EX', EVENT.holdSeconds + 30); },
    async getHold(id) {
      const raw = await client.cmd('GET', 'tsc:hold:' + id);
      return raw ? JSON.parse(raw) : null;
    },
    async deleteHold(id) { await client.cmd('DEL', 'tsc:hold:' + id); },
    async holdSeats(requested) {
      const bySection = new Map();
      for (const req of requested) {
        const id = String(req.section != null ? req.section : req).trim();
        if (!bySection.has(id)) bySection.set(id, { wants: [], need: 0 });
        const entry = bySection.get(id);
        entry.need++;
        if (req.seat != null) entry.wants.push(Number(req.seat));
      }
      const out = [];
      for (const [id, entry] of bySection) {
        const picked = await holdOne(id, entry.wants, entry.need);
        if (!picked.length) return { error: 'Section ' + id + ' is sold out.' };
        const meta = sectionMeta(id);
        for (const seat of picked) {
          out.push({ section: id, seat, row: 'A', price: seatPrice(id), name: meta.name, stand: meta.stand, gate: meta.gate, entrance: meta.entrance });
        }
      }
      return { seats: out };
    },
    async confirmOrder(order) {
      const cmds = [];
      for (const s of order.seats) {
        cmds.push(['SADD', soldKey(s.section), String(s.seat)]);
        cmds.push(['ZREM', heldKey(s.section), String(s.seat)]);
      }
      await client.pipeline(cmds);
    },
    async sectionState(ids) {
      const cmds = [['ZREMRANGEBYSCORE', heldKey(ids[0] || 'x'), '-inf', now()]];
      for (const id of ids) cmds.push(['ZCARD', heldKey(id)]);
      const res = await client.pipeline(cmds);
      return ids.map((id, i) => {
        const heldCount = Number(res[i + 1]) || 0;
        return { id, left: Math.max(0, SECTION_CAPACITY_DEFAULT - heldCount), total: SECTION_CAPACITY_DEFAULT };
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Stack Hero client
// ---------------------------------------------------------------------------
async function stackHeroSTK(cfg, { nat9, amount, reference, description }) {
  if (!liveMode(cfg)) return { demo: true };
  const body = {
    account_id: cfg.account_id,
    secret_key: cfg.secret_key,
    phone: '254' + nat9,
    amount,                       // whole shillings
    reference: reference.slice(0, 12),
    description: (description || EVENT.title).slice(0, 13),
  };
  if (cfg.public_base_url) body.callback_url = cfg.public_base_url + '/api/stackhero/webhook';
  const res = await fetch(STACKHERO_BASE + '/v1/stkpush', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const err = new Error((data.error && data.error.message) || 'Stack Hero rejected the push');
    err.code = data.error && data.error.code;
    throw err;
  }
  return { demo: false, transaction_request_id: data.data.transaction_request_id };
}

// ---------------------------------------------------------------------------
// orders
// ---------------------------------------------------------------------------
async function createOrder(store, cfg, { kind, phoneNat9, email, name, lines }) {
  const subtotal = lines.reduce((sum, l) => sum + l.price, 0);
  const fee = feeOf(subtotal);
  const reference = newRef();
  const order = {
    reference, kind,
    phone: '254' + phoneNat9, email: email || '', name: name || '',
    status: 'pending',
    subtotal, fee, total: subtotal + fee,
    seats: lines.map((l) => ({ section: l.section, seat: l.seat, row: 'A', name: l.name, stand: l.stand, gate: l.gate, entrance: l.entrance })),
    created: now(), expires: now() + 120,
    transaction_request_id: null, mpesa_receipt: null, transaction_date: null,
    demo: !liveMode(cfg),
  };
  try {
    const push = await stackHeroSTK(cfg, { nat9: phoneNat9, amount: order.total, reference, description: 'Talanta ' + kind });
    if (push.demo) {
      console.log('[DEMO] STK push simulated for ' + reference + ' (' + money(order.total) + ') to +' + phoneNat9);
    } else {
      order.transaction_request_id = push.transaction_request_id;
      console.log('[StackHero] STK push sent for ' + reference + ' — trx ' + push.transaction_request_id);
    }
  } catch (err) {
    order.status = 'failed';
    order.error = err.message;
    await store.saveOrder(order);
    return { ok: false, error: 'The M-Pesa prompt was not sent: ' + err.message };
  }
  await store.saveOrder(order);
  return { ok: true, reference, total: order.total, phone_mask: phoneMask(phoneNat9), expires: order.expires };
}

async function resendOrder(store, cfg, reference, newPhone) {
  const order = await store.getOrder(reference);
  if (!order || order.status !== 'pending') return { ok: false, error: 'That payment can no longer be retried.' };
  const nat9 = newPhone || String(order.phone).slice(3);
  if (!kenyanMobile(nat9)) return { ok: false, error: 'Invalid phone number.' };
  order.phone = '254' + nat9;
  order.created = now();
  order.expires = now() + 120;
  order.demo = !liveMode(cfg);
  try {
    const push = await stackHeroSTK(cfg, { nat9, amount: order.total, reference, description: 'Talanta retry' });
    if (!push.demo) order.transaction_request_id = push.transaction_request_id;
  } catch (err) {
    await store.saveOrder(order);
    return { ok: false, error: 'The prompt was not sent again: ' + err.message };
  }
  await store.saveOrder(order);
  return { ok: true, reference, total: order.total, phone_mask: phoneMask(nat9), expires: order.expires };
}

async function pollOrder(store, cfg, order) {
  if (order.demo) {
    if (order.status === 'pending' && now() >= order.created + 8) {
      order.status = 'success';
      order.mpesa_receipt = 'DEMO' + crypto.randomBytes(3).toString('hex').toUpperCase();
      order.transaction_date = new Date().toISOString();
      await store.confirmOrder(order);
      await store.saveOrder(order);
      console.log('[DEMO] auto-confirmed order ' + order.reference);
    }
    return order.status;
  }
  if (order.status !== 'pending' || !order.transaction_request_id) return order.status;
  const res = await fetch(STACKHERO_BASE + '/v1/tstatus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_id: cfg.account_id, secret_key: cfg.secret_key, transaction_request_id: order.transaction_request_id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) return now() < order.created + 600 ? 'pending' : 'failed';
  if (data.data.status !== order.status) {
    order.status = data.data.status;
    if (order.status === 'success') {
      order.mpesa_receipt = data.data.mpesa_receipt;
      order.transaction_date = data.data.transaction_date;
      await store.confirmOrder(order);
    }
    await store.saveOrder(order);
  }
  return order.status;
}

async function orderPayload(order) {
  const rc = crypto.createHmac('sha256', 'tsc-' + order.reference).update(order.reference).digest('hex').slice(0, 16);
  const qrData = 'https://talantasportscenter.com/ticket/' + order.reference + '?rc=' + rc;
  const qr = await QRCode.toDataURL(qrData, { width: 320, margin: 1 });
  return {
    id: order.reference,
    seats: order.seats,
    gate: order.seats[0].gate,
    entrance: order.seats[0].entrance,
    qr: '<img src="' + qr + '" width="176" height="176" alt="Ticket QR">',
    money: { subtotal: order.subtotal, fee: order.fee, total: order.total },
    receipt: order.mpesa_receipt,
    event: EVENT,
  };
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------
function send(res, code, body, headers) {
  const h = Object.assign({ 'Cache-Control': 'no-store' }, headers || {});
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    if (!h['Content-Type']) h['Content-Type'] = 'text/html; charset=utf-8';
    res.writeHead(code, h); res.end(body); return;
  }
  res.writeHead(code, Object.assign(h, { 'Content-Type': 'application/json' }));
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { resolve({}); } });
    req.on('error', reject);
  });
}
function getCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
}

// ---------------------------------------------------------------------------
// route handler — shared by Vercel functions and the local dev server
// ---------------------------------------------------------------------------
async function handleApi(req, res, url, env) {
  const cfg = readConfig(env || process.env);
  const store = getStore(env || process.env);
  const pathn = url.pathname;
  const json = (body) => send(res, 200, body);

  // ---- Stack Hero webhook --------------------------------------------------
  if (pathn === '/api/stackhero/webhook' && req.method === 'POST') {
    const raw = await new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
    if (cfg.webhook_secret) {
      const ts = req.headers['x-stackhero-timestamp'] || '';
      const sig = req.headers['x-stackhero-signature'] || '';
      const expected = 'sha256=' + crypto.createHmac('sha256', cfg.webhook_secret).update(ts + '.' + raw).digest('hex');
      if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
        console.log('[webhook] bad signature');
        return send(res, 401, { ok: false });
      }
    } else {
      console.log('[webhook] WARNING: STACKHERO_WEBHOOK_SECRET not set — signature not verified');
    }
    let evt = {}; try { evt = JSON.parse(raw); } catch (e) {}
    const d = evt.data || {};
    const order = await store.getOrder(d.reference);
    if (order) {
      order.status = d.status === 'success' ? 'success' : d.status;
      if (order.status === 'success' && !order.paid_at) {
        order.mpesa_receipt = d.mpesa_receipt;
        order.transaction_date = d.transaction_date;
        order.paid_at = now();
        await store.confirmOrder(order);
      }
      await store.saveOrder(order);
      console.log('[webhook] ' + evt.event + ' → order ' + d.reference + ' now ' + order.status);
    }
    return send(res, 200, { ok: true });
  }

  // ---- stand ticket flow -----------------------------------------------------
  if (pathn === '/api/stand/pay' && req.method === 'POST') {
    const b = await readBody(req);
    if (!CATALOG[b.stand]) return json({ ok: false, error: 'Choose a stand.' });
    const qty = Math.max(1, Math.min(6, parseInt(b.qty, 10) || 1));
    const nat9 = normPhone(b.phone);
    if (!nat9 || !kenyanMobile(nat9)) return json({ ok: false, error: 'Invalid phone number.' });
    if (!validEmail(String(b.email || '').trim().toLowerCase())) return json({ ok: false, error: 'Enter a real email address. The tickets are sent there.' });
    if (b.method && b.method !== 'mpesa') return json({ ok: false, error: 'That payment method is currently unavailable. Please pay with M-Pesa.' });
    const cat = CATALOG[b.stand];
    const lines = Array.from({ length: qty }, (_, i) => ({ section: b.stand, seat: i + 1, price: cat.price, name: cat.name, stand: cat.name, gate: cat.gate, entrance: cat.entrance }));
    return json(await createOrder(store, cfg, { kind: 'stand', phoneNat9: nat9, email: b.email, lines }));
  }

  if (pathn === '/api/stand/resend' && req.method === 'POST') {
    const b = await readBody(req);
    return json(await resendOrder(store, cfg, String(b.reference || ''), b.phone ? normPhone(b.phone) : ''));
  }

  // ---- payment status polling --------------------------------------------------
  if (pathn === '/payments/status.php' || pathn === '/api/payments-status') {
    const reference = url.searchParams.get('reference') || '';
    const order = await store.getOrder(reference);
    if (!order) return json({ ok: false, error: 'Unknown reference.' });
    const status = await pollOrder(store, cfg, order);
    if (status === 'success') return json({ ok: true, status: 'completed', order: await orderPayload(order) });
    if (status === 'pending') return json({ ok: true, status: 'pending' });
    const msg = { cancelled: 'You cancelled the M-Pesa prompt.', timeout: 'The M-Pesa prompt timed out.', failed: 'The payment failed. Check your M-Pesa balance and try again.' }[status] || 'The payment did not go through.';
    return json({ ok: true, status: 'failed', error: msg });
  }

  // ---- seat map flow -------------------------------------------------------------
  if (pathn === '/seatmap/api.php' || pathn === '/api/seatmap') {
    if (req.method === 'GET' && url.searchParams.get('action') === 'state') {
      const cookieId = getCookie(req, HOLD_COOKIE);
      const hold = cookieId ? await store.getHold(cookieId) : null;
      const out = { ok: true, now: now(), human: true, user: { email: '' }, orders: [], hold: hold || null };
      const state = await store.sectionState(SECTION_IDS);
      out.sections = state.map((s) => ({
        id: s.id, status: s.left > 0 ? 'available' : 'soldout', left: s.left, total: s.total, mine: false, price: seatPrice(s.id),
      }));
      return json(out);
    }
    const b = await readBody(req);
    switch (b.action) {
      case 'verify': return json({ ok: true, human: true });
      case 'qty': return json({ ok: true });
      case 'release': {
        const id = getCookie(req, HOLD_COOKIE);
        if (id) await store.deleteHold(id);
        return send(res, 200, { ok: true }, { 'Set-Cookie': HOLD_COOKIE + '=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly' });
      }
      case 'find': {
        const qty2 = Math.max(1, Math.min(EVENT.maxQty, parseInt(b.qty, 10) || 2));
        const state = await store.sectionState(SECTION_IDS);
        const candidates = SECTION_IDS.filter((id) => phaseMatches(b.phase || '', id) && state.find((s) => s.id === id).left >= 1)
          .sort((a, b2) => seatPrice(a) - seatPrice(b2));
        const seats = [];
        for (const id of candidates) {
          const need = qty2 - seats.length;
          if (need <= 0) break;
          const r = await store.holdSeats(Array.from({ length: need }, () => ({ section: id })));
          if (r.error) continue;
          seats.push(...r.seats);
        }
        if (seats.length < qty2) return json({ ok: false, error: 'No seats together for that many tickets. Try fewer seats.' });
        const subtotal = seats.reduce((s, l) => s + l.price, 0);
        const fee = feeOf(subtotal);
        // the seats are now held; record the hold against the caller's cookie so the
        // subsequent Continue → hold action is idempotent and checkout can find it
        const hold = { id: 'HLD-' + crypto.randomBytes(4).toString('hex').toUpperCase(), expires: now() + EVENT.holdSeconds, seats, money: { count: seats.length, subtotal, fee, total: subtotal + fee } };
        await store.saveHold(hold);
        return send(res, 200, Object.assign({ ok: true }, { seats, money: hold.money }), { 'Set-Cookie': HOLD_COOKIE + '=' + hold.id + '; Path=/; Max-Age=' + EVENT.holdSeconds + '; SameSite=Lax; HttpOnly' });
      }
      case 'hold': {
        const seatsReq = Array.isArray(b.seats) ? b.seats : [];
        if (!seatsReq.length) return json({ ok: false, error: 'Pick at least one seat.' });
        const existing = await store.getHold(getCookie(req, HOLD_COOKIE));
        const keyOf = (s) => s.section + ':' + s.seat;
        const requestedKeys = seatsReq.map((s) => (s.section != null ? s.section + ':' + s.seat : String(s)));
        if (existing && requestedKeys.every((k) => existing.seats.some((s) => keyOf(s) === k))) {
          // user accepted the proposal we already hold — refresh and return it unchanged
          existing.expires = now() + EVENT.holdSeconds;
          await store.saveHold(existing);
          return send(res, 200, { ok: true, hold: existing }, { 'Set-Cookie': HOLD_COOKIE + '=' + existing.id + '; Path=/; Max-Age=' + EVENT.holdSeconds + '; SameSite=Lax; HttpOnly' });
        }
        if (existing) await store.deleteHold(existing.id); // free its seats before re-picking
        const r = await store.holdSeats(seatsReq);
        if (r.error) return json({ ok: false, error: r.error });
        const subtotal = r.seats.reduce((s, l) => s + l.price, 0);
        const fee = feeOf(subtotal);
        const hold = { id: 'HLD-' + crypto.randomBytes(4).toString('hex').toUpperCase(), expires: now() + EVENT.holdSeconds, seats: r.seats, money: { count: r.seats.length, subtotal, fee, total: subtotal + fee } };
        await store.saveHold(hold);
        return send(res, 200, { ok: true, hold }, { 'Set-Cookie': HOLD_COOKIE + '=' + hold.id + '; Path=/; Max-Age=' + EVENT.holdSeconds + '; SameSite=Lax; HttpOnly' });
      }
      case 'checkout': {
        const hold = await store.getHold(getCookie(req, HOLD_COOKIE));
        if (!hold) return json({ ok: false, error: 'Your held seats expired. Pick them again.' });
        const nat9 = normPhone(b.phone);
        if (!nat9 || !kenyanMobile(nat9)) return json({ ok: false, error: 'Invalid phone number.' });
        if (!validEmail(String(b.email || '').trim().toLowerCase())) return json({ ok: false, error: 'Enter a real email address. The tickets are sent there.' });
        if (b.method === 'crypto') {
          if (!cfg.crypto_address) return json({ ok: false, error: 'Crypto payments are currently unavailable. Please pay with M-Pesa.' });
          const usdt = Math.ceil(hold.money.total / 130);
          return json({ ok: true, crypto: true, amount: usdt, coin: 'USDT', network: cfg.crypto_network, address: cfg.crypto_address, memo: hold.id, reference: hold.id });
        }
        const resp = await createOrder(store, cfg, { kind: 'seat', phoneNat9: nat9, email: b.email, name: b.name, lines: hold.seats });
        if (resp.ok) await store.deleteHold(hold.id);
        return send(res, 200, resp, resp.ok ? { 'Set-Cookie': HOLD_COOKIE + '=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly' } : undefined);
      }
      default: return json({ ok: false, error: 'Unknown action.' });
    }
  }

  // ---- /pay/return -----------------------------------------------------------------
  if (pathn === '/pay/return' || pathn === '/api/pay-return') {
    const reference = url.searchParams.get('reference') || '';
    return send(res, 200,
      '<!doctype html><meta charset="utf-8"><title>Payment · ' + reference + '</title>' +
      '<body style="font-family:system-ui;background:#14121A;color:#F6F4F0;display:grid;place-items:center;height:100vh;margin:0">' +
      '<div style="text-align:center"><h1>' + (reference ? 'Order ' + reference : 'No reference') + '</h1>' +
      '<p id="st">Checking payment…</p><script>setInterval(async()=>{try{const r=await fetch("/payments/status.php?reference=' + reference + '");const d=await r.json();' +
      'document.getElementById("st").textContent=d.status==="completed"?"Paid — "+(d.order.receipt||"")+" — "+d.order.money.total+" KES":d.status==="failed"?d.error:"Still waiting for your M-Pesa PIN…";}catch(e){}},3000)<\/script>' +
      '</div></body>');
  }

  return null; // not an API route
}

// section ids from the seat map (parsed from seats.html at cold start, with a committed fallback)
const SECTION_IDS = (() => {
  try {
    const fs = require('fs');
    const path = require('path');
    const fallback = require('./_sectionids.js');
    const candidates = [
      path.join(process.cwd(), 'talantasportscenter.com', 'events', 'fc-bayern-munchen-vs-afc-ajax', 'seats.html'),
      path.join(__dirname, '..', 'talantasportscenter.com', 'events', 'fc-bayern-munchen-vs-afc-ajax', 'seats.html'),
    ];
    for (const p of candidates) {
      try {
        const html = fs.readFileSync(p, 'utf8');
        const ids = [...html.matchAll(/\{"id":"([A-Za-z0-9-]+)","label":/g)].map((m) => m[1]);
        if (ids.length) return ids;
      } catch (e) { /* try next */ }
    }
    console.warn('[warn] using committed section id list');
    return fallback;
  } catch (e) {
    console.warn('[warn] no section id list available');
    return [];
  }
})();

let _store = null;
// Wrap a redis-backed store so any Redis failure logs the cause and falls back
// to in-memory storage instead of crashing the serverless function with a 500.
function resilientRedisStore(redis, memory) {
  const out = { kind: 'redis' };
  for (const key of Object.keys(redis)) {
    if (typeof redis[key] !== 'function') { out[key] = redis[key]; continue; }
    out[key] = async (...args) => {
      try {
        return await redis[key](...args);
      } catch (err) {
        console.error('[store] Redis error (' + key + '), falling back to memory:', err && (err.message || err), err && err.cause ? '| cause: ' + (err.cause.code || err.cause.message || err.cause) : '');
        _store = memory;
        return memory[key](...args);
      }
    };
  }
  return out;
}
function getStore(env) {
  if (_store) return _store;
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    _store = resilientRedisStore(redisStore(redisClient(url, token)), memoryStore());
    console.log('[store] Upstash Redis (' + url.replace(/^https?:\/\/[^/]+/, '$&') + ') — falls back to memory if unreachable');
  } else {
    _store = memoryStore();
    console.log('[store] WARNING: in-memory fallback — orders and seat holds reset on cold start. Add Upstash Redis (Vercel Marketplace → Storage) for production.');
  }
  return _store;
}

module.exports = { handleApi, pingRedis };

// One-shot Redis connectivity probe for /api/health diagnostics.
async function pingRedis(env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return { ok: true, redis: 'not-configured', mode: 'memory' };
  const started = Date.now();
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(['PING']),
      signal: AbortSignal.timeout(10000),
    });
    const text = await r.text();
    const body = (() => { try { return JSON.parse(text); } catch (e) { return null; } })();
    const result = body && body[0] ? body[0].result : null;
    return { ok: result === 'PONG', redis: r.ok ? 'up' : 'error', status: r.status, ms: Date.now() - started, host: new URL(url).host, sample: text.slice(0, 140) };
  } catch (err) {
    return { ok: false, redis: 'down', ms: Date.now() - started, detail: err && (err.cause ? (err.cause.code || err.cause.message) : err.message) };
  }
}
