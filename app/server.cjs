'use strict';

const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

function form(action, label, fields = '') {
  return `<form method="post" action="/${action}">
    ${fields}<button data-testid="${action}">${label}</button>
  </form>`;
}

function cartText(session) {
  return `<p>珈琲豆 <span data-testid="quantity">${session.quantity}</span> 袋</p>`;
}

function orderCount(session) {
  return `<p>注文 <span data-testid="count">${session.orders.length}</span> 件</p>`;
}

function checkout(session) {
  return `<section data-testid="checkout">
    <h2>購入手続き</h2>
    <p>会員 <span data-testid="member">${session.member}</span> ・
    配送先 <span data-testid="destination">${session.address}</span></p>
    ${cartText(session)}${orderCount(session)}
    ${form('order', '注文確定', `
      <label>数量 <select name="qty" data-testid="qty"><option>1</option><option>2</option></select></label>
      <label>割引コード <input name="code" data-testid="code"></label>
      <label>支払い <select name="payment" data-testid="payment">
        <option value="card">カード</option><option value="cod">代引</option>
        <option value="decline">拒否カード</option>
      </select></label>`)}
  </section>`;
}

function purchase(session, fields, bug) {
  const quantity = Number(fields.get('qty'));
  const payment = fields.get('payment');
  if (![1, 2].includes(quantity) || !['card', 'cod', 'decline'].includes(payment)) return null;

  const shipping = quantity === 1 || bug === 'shipping' ? 300 : 0;
  const discount = fields.get('code') === 'SAVE200' && bug !== 'coupon' ? 200 : 0;
  const total = quantity * 1000 + shipping + (payment === 'cod' ? 100 : 0) - discount;
  const accepted = payment !== 'decline' || bug === 'decline';
  session.stage = 'result';
  session.quantity = quantity;
  if (accepted) {
    session.orders.push({ total });
    if (bug === 'duplicate') session.orders.push({ total });
  }
  return `<h2 data-testid="status">${accepted ? '完了' : '失敗'}</h2>
    <p>${accepted ? '注文額' : '見積額'} <span data-testid="total">${total}</span> 円</p>
    ${orderCount(session)}`;
}

function createServer({ bug = process.env.BUG ?? 'none', latencyMs = Number(process.env.LATENCY_MS ?? 120) } = {}) {
  if (!['none', 'coupon', 'shipping', 'decline', 'duplicate', 'cart'].includes(bug)) throw Error('Invalid BUG');
  if (!Number.isSafeInteger(latencyMs) || latencyMs < 0 || latencyMs > 2147483647) throw Error('Invalid LATENCY_MS');

  const sessions = new Map();
  const snapshots = new Map();

  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    function json(status, value) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    }
    function html(body) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ja"><meta charset="utf-8"><title>珈琲豆のお店</title>
        <style>body{max-width:38rem;margin:4rem auto;font:18px system-ui;color:#28392f}
        label{display:block;margin:1rem 0}button,input,select{font:inherit;padding:.45rem}
        button{background:#275642;color:white;border:0;border-radius:.35rem}</style>
        <main><h1>珈琲豆のお店</h1>${body}</main></html>`);
    }
    function startSession(state) {
      const id = randomUUID();
      sessions.set(id, state);
      res.setHeader('Set-Cookie', `sid=${id}; HttpOnly; SameSite=Strict; Path=/`);
    }

    const { host, origin } = req.headers;
    if (host !== `127.0.0.1:${req.socket.localPort}` || (origin && origin !== `http://${host}`)) {
      return json(403, 'Local demo only');
    }
    const sid = req.headers.cookie?.match(/(?:^|;\s*)sid=([^;]+)/)?.[1];
    const session = sessions.get(sid);
    const route = `${req.method} ${req.url}`;
    if (route === 'GET /') return html(form('login', 'demo でログイン'));
    if (route === 'GET /state' && session) return json(200, session);
    if (route === 'GET /checkout' && session?.stage === 'checkout') return html(checkout(session));

    if (route === 'POST /snapshot') {
      if (session?.stage !== 'checkout') return json(409, 'Checkout required');
      const key = randomUUID();
      snapshots.set(key, structuredClone(session));
      return json(200, { key });
    }

    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4096) return json(413, 'Request too large');
      }
    } catch {
      return res.destroy();
    }

    if (route === 'POST /restore') {
      if (session) return json(409, 'Fresh context required');
      let key;
      try {
        key = JSON.parse(body)?.key;
      } catch {
        return json(400, 'Invalid JSON');
      }
      const source = snapshots.get(key);
      if (!source) return json(404, 'Unknown snapshot');
      startSession(structuredClone(source));
      return json(200, { ok: true });
    }

    if (!['POST /login', 'POST /cart', 'POST /address', 'POST /order'].includes(route)) {
      return json(404, 'Not found');
    }
    if (latencyMs) await delay(latencyMs);
    if (route === 'POST /login') {
      startSession({ stage: 'product', member: 'demo', quantity: 0, address: null, orders: [] });
      return html(`<p>珈琲豆 1袋 1,000円</p>${form('cart', 'カートに入れる')}`);
    }
    if (route === 'POST /cart' && session?.stage === 'product') {
      session.stage = 'cart';
      session.quantity = bug === 'cart' ? 2 : 1;
      return html(cartText(session) + form('address', '配送先を我孫子に確定'));
    }
    if (route === 'POST /address' && session?.stage === 'cart') {
      session.address = '我孫子';
      session.stage = 'checkout';
      res.writeHead(303, { Location: '/checkout' });
      return res.end();
    }
    if (route === 'POST /order' && session?.stage === 'checkout') {
      const result = purchase(session, new URLSearchParams(body), bug);
      return result ? html(result) : json(400, 'Invalid order');
    }
    json(409, 'Invalid checkout stage');
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
    console.log(`ready http://127.0.0.1:${server.address().port}`);
  });
}

module.exports = { createServer };
