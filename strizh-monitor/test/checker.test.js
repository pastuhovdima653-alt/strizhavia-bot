import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOne, runChecks } from '../worker/src/checker.js';
import { resetCache } from '../worker/src/prices.js';
import { createSubscription } from '../worker/src/subs.js';

function fakeKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
    async list({ prefix = '' } = {}) {
      return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
}

function pricesResponse(entries) {
  return new Response(JSON.stringify({
    ok: true,
    prices: [],
    combined: entries.map((e) => ({ date: e.date, price: e.price, transfers: 1, hub: 'HKT', hub_name: 'Пхукет', segments: [] })),
    connections: { options: [] },
    generated_at: '2026-12-12T05:00:00.000Z',
  }), { status: 200 });
}

const sub = (over = {}) => ({
  id: 's1', chat_id: '5021506113', origin: 'UTP', destination: 'UUS',
  from: '2027-01-01', to: '2027-01-15', mode: 'connections', threshold: 90000,
  max_transfers: 1, interval_min: 30, enabled: true, created_at: '2026-12-12T05:00:00.000Z',
  last_checked: null, last_changed: null, last_sent: {}, next_check_at: 0, ...over,
});

test('первая проверка сохраняет состояние и считает даты', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const prices = {
    UUS: [{ date: '2027-01-04', price: 79955 }],
    SVO: [{ date: '2026-12-15', price: 19947 }],
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return pricesResponse([{ date: '2027-01-04', price: 79955 }]);
  };
  try {
    const s = sub();
    const res = await checkOne(env, s);
    assert.equal(res.source_ok, true);
    assert.equal(res.dates_found, 1);
    assert.equal(res.added, 1);
    assert.equal(sent.length, 2, 'изменение + отдельное сообщение о цене ниже порога');
    assert.match(sent[0].text, /79 955/);
    assert.match(sent[1].text, /🔥/);
    const saved = await env.MONITOR.get('sub:s1', 'json');
    assert.equal(saved.last_sent['2027-01-04'].price, 79955);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('повторная проверка без изменений не шлёт сообщение', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) { sent.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }); }
    return pricesResponse([{ date: '2027-01-04', price: 79955 }]);
  };
  try {
    const s = sub({ last_sent: { '2027-01-04': { price: 79955, kind: 'connection' } } });
    const res = await checkOne(env, s);
    assert.equal(res.changes, false);
    assert.equal(sent.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('изменение цены даёт одно сообщение с дельтой', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) { sent.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }); }
    return pricesResponse([{ date: '2027-01-04', price: 74955 }]);
  };
  try {
    const s = sub({ last_sent: { '2027-01-04': { price: 79955, kind: 'connection' } } });
    await checkOne(env, s);
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /74 955/);
    assert.match(sent[0].text, /-5 000/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('недоступный источник не считается удалением цен и не шлёт сообщение', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) { sent.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }); }
    return new Response('oops', { status: 500 });
  };
  try {
    const s = sub({ last_sent: { '2027-01-04': { price: 79955, kind: 'connection' } } });
    const res = await checkOne(env, s);
    assert.equal(res.source_ok, false);
    assert.equal(res.removed, 0);
    assert.equal(sent.length, 0);
    assert.equal(s.last_sent['2027-01-04'].price, 79955, 'прошлые цены не затираются');
    assert.equal(s.source_ok, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('runChecks уважает интервал: не проверяет раньше срока', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  let calls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('api.telegram.org')) return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    calls += 1;
    return pricesResponse([{ date: '2027-01-04', price: 79955 }]);
  };
  try {
    const s = sub();
    await createSubscription(env, s);
    const stored = await env.MONITOR.get('sub:s1', 'json');
    stored.next_check_at = Date.now() + 3600 * 1000;
    await env.MONITOR.put('sub:s1', JSON.stringify(stored));
    const rep = await runChecks(env, { force: false });
    assert.equal(calls, 0);
    assert.equal(rep[0].skipped, 'not_due');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('runChecks с force=true проверяет всё', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  let calls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('api.telegram.org')) return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    calls += 1;
    return pricesResponse([{ date: '2027-01-04', price: 79955 }]);
  };
  try {
    await createSubscription(env, sub({ next_check_at: Date.now() + 3600 * 1000 }));
    await runChecks(env, { force: true });
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('две подписки одного пользователя: интервалы и дедупликация не смешиваются', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const prices = {
    UUS: [{ date: '2027-01-04', price: 79955 }],
    SVO: [{ date: '2026-12-15', price: 19947 }],
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    const u = String(url);
    if (u.includes('destination=UUS')) return pricesResponse(prices.UUS);
    return pricesResponse(prices.SVO);
  };
  try {
    await createSubscription(env, sub({ id: 'sA', interval_min: 15 }));
    const aStored = await env.MONITOR.get('sub:sA', 'json');
    aStored.next_check_at = Date.now() + 3600 * 1000; // ещё не пора
    await env.MONITOR.put('sub:sA', JSON.stringify(aStored));
    await createSubscription(env, sub({
      id: 'sB', origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20',
      mode: 'both', threshold: null, interval_min: 15,
    }));

    // Подписка A не пора — подписка B пора: A не трогаем, B проверяем.
    const rep = await runChecks(env, { force: false });
    const a = rep.find((r) => r.id === 'sA');
    const b = rep.find((r) => r.id === 'sB');
    assert.equal(a.skipped, 'not_due');
    assert.equal(b.dates_found, 1);
    assert.equal(b.min_price, 19947);

    // Ручная проверка (force) обходит интервал, но каждая подписка шлёт своё.
    // Меняем цены у обоих маршрутов — обе подписки должны сообщить своё.
    sent.length = 0;
    prices.UUS = [{ date: '2027-01-04', price: 70000 }];
    resetCache();
    prices.SVO = [{ date: '2026-12-15', price: 15000 }];
    await runChecks(env, { force: true });
    const routes = sent.map((m) => (m.text.includes('UUS → SVO') ? 'B' : 'A'));
    assert.ok(routes.includes('A') && routes.includes('B'), 'обе подписки прислали своё');
    for (const m of sent) {
      if (m.text.includes('UTP → UUS')) assert.ok(!m.text.includes('UUS → SVO'), 'сообщения не смешаны');
      if (m.text.includes('UUS → SVO')) assert.ok(!m.text.includes('UTP → UUS'), 'сообщения не смешаны');
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('параллельные проверки одной подписки не присылают дубли', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  const prices = {
    UUS: [{ date: '2027-01-04', price: 79955 }],
    SVO: [{ date: '2026-12-15', price: 19947 }],
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return pricesResponse([{ date: '2027-01-04', price: 79955 }]);
  };
  try {
    await createSubscription(env, sub());
    await Promise.all([runChecks(env, { force: true }), runChecks(env, { force: true })]);
    const changes = sent.filter((m) => m.text.startsWith('🔔'));
    assert.equal(changes.length, 1, 'уведомление об изменении должно быть одно');
  } finally {
    globalThis.fetch = origFetch;
  }
});
