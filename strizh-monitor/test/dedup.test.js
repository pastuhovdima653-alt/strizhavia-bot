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
    combined: entries.map((e) => ({
      date: e.date, price: e.price, transfers: 1, hub: 'HKT', hub_name: 'Пхукет', segments: [],
    })),
    connections: { options: [] },
    generated_at: '2026-12-12T05:00:00.000Z',
  }), { status: 200 });
}

const sub = (over = {}) => ({
  id: 's1', chat_id: '5021506113', origin: 'UTP', destination: 'UUS',
  from: '2027-01-01', to: '2027-01-15', mode: 'connections', threshold: null,
  max_transfers: 1, interval_min: 15, enabled: true, created_at: '2026-12-12T05:00:00.000Z',
  last_checked: null, last_changed: null, last_sent: {}, next_check_at: 0, ...over,
});

function setup({ entries } = {}) {
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const sent = [];
  let current = entries || [{ date: '2027-01-04', price: 79955 }];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      sent.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return pricesResponse(current);
  };
  return {
    env,
    sent,
    setPrices: (next) => { current = next; resetCache(); },
    restore: () => { globalThis.fetch = origFetch; },
  };
}

test('10 проверок подряд без изменений: после первой — тишина', async () => {
  resetCache();
  const h = setup();
  try {
    await createSubscription(h.env, sub());
    let first = 0;
    for (let i = 0; i < 10; i += 1) {
      resetCache();
      const st = await h.env.MONITOR.get('sub:s1', 'json');
      st.next_check_at = 0; // имитируем наступивший срок
      await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
      // eslint-disable-next-line no-await-in-loop
      await runChecks(h.env, { force: false });
      if (i === 0) first = h.sent.length;
    }
    assert.equal(first, 1, 'первая проверка прислала ровно одно сообщение');
    assert.equal(h.sent.length, 1, `после 10 проверок сообщений: ${h.sent.length}, ожидалось 1`);
  } finally {
    h.restore();
  }
});

test('изменение цены — ровно одно уведомление, повтор — ноль', async () => {
  resetCache();
  const h = setup();
  try {
    await createSubscription(h.env, sub());
    resetCache();
    let st = await h.env.MONITOR.get('sub:s1', 'json');
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    assert.equal(h.sent.length, 1, 'первая проверка — одно сообщение');

    // Цена изменилась: ровно одно сообщение с дельтой.
    h.setPrices([{ date: '2027-01-04', price: 70000 }]);
    st = await h.env.MONITOR.get('sub:s1', 'json');
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    assert.equal(h.sent.length, 2, `после изменения сообщений: ${h.sent.length}, ожидалось 2`);
    assert.match(h.sent[1].text, /70 000 ₽/);
    assert.match(h.sent[1].text, /-9 955 ₽/);

    // Повтор без изменений — тишина.
    st = await h.env.MONITOR.get('sub:s1', 'json');
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    assert.equal(h.sent.length, 2, `после повтора сообщений: ${h.sent.length}, ожидалось 2`);

    // И ещё девять проверок — по-прежнему тишина.
    for (let i = 0; i < 9; i += 1) {
      resetCache();
      // eslint-disable-next-line no-await-in-loop
      const s2 = await h.env.MONITOR.get('sub:s1', 'json');
      s2.next_check_at = 0;
      // eslint-disable-next-line no-await-in-loop
      await h.env.MONITOR.put('sub:s1', JSON.stringify(s2));
      // eslint-disable-next-line no-await-in-loop
      await runChecks(h.env, { force: false });
    }
    assert.equal(h.sent.length, 2, `после 10 проверок без изменений сообщений: ${h.sent.length}, ожидалось 2`);
  } finally {
    h.restore();
  }
});

test('одинаковая сводка не повторяется даже если базовое состояние потеряно', async () => {
  resetCache();
  const h = setup();
  try {
    await createSubscription(h.env, sub());
    resetCache();
    let st = await h.env.MONITOR.get('sub:s1', 'json');
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    assert.equal(h.sent.length, 1);

    // Имитируем потерю last_sent (как было при 1101/лимите KV).
    st = await h.env.MONITOR.get('sub:s1', 'json');
    st.last_sent = {};
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    assert.equal(h.sent.length, 1, `повтор той же сводки: ${h.sent.length}, ожидалось 1`);
  } finally {
    h.restore();
  }
});

test('у каждого типа уведомления свой ключ состояния', async () => {
  resetCache();
  const h = setup();
  try {
    await createSubscription(h.env, sub({ threshold: 90000 }));
    resetCache();
    let st = await h.env.MONITOR.get('sub:s1', 'json');
    st.next_check_at = 0;
    await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
    await runChecks(h.env, { force: false });
    const types = new Set(h.sent.map((m) => m.text));
    assert.ok(h.sent.length >= 1);

    st = await h.env.MONITOR.get('sub:s1', 'json');
    assert.ok(st.notified && typeof st.notified === 'object', 'у подписки есть состояние notified');
    for (const key of ['summary', 'added', 'changed', 'removed', 'threshold']) {
      assert.ok(key in st.notified, `есть ключ состояния ${key}`);
    }
    assert.ok(st.notified.summary, 'отпечаток сводки сохранён');
  } finally {
    h.restore();
  }
});

test('🔥 ниже порога не дублируется при повторных проверках', async () => {
  resetCache();
  const h = setup({ entries: [{ date: '2027-01-04', price: 88000 }] });
  try {
    await createSubscription(h.env, sub({ threshold: 90000 }));
    resetCache();
    for (let i = 0; i < 5; i += 1) {
      resetCache();
      // eslint-disable-next-line no-await-in-loop
      const st = await h.env.MONITOR.get('sub:s1', 'json');
      st.next_check_at = 0;
      // eslint-disable-next-line no-await-in-loop
      await h.env.MONITOR.put('sub:s1', JSON.stringify(st));
      // eslint-disable-next-line no-await-in-loop
      await runChecks(h.env, { force: false });
    }
    const fire = h.sent.filter((m) => m.text.includes('🔥'));
    assert.equal(fire.length, 1, `сообщений ниже порога: ${fire.length}, ожидалось 1`);
  } finally {
    h.restore();
  }
});

test('две одинаковые подписки не создаются дважды', async () => {
  resetCache();
  const h = setup();
  try {
    const a = await createSubscription(h.env, sub());
    const b = await createSubscription(h.env, sub({ id: 's2' }));
    assert.equal(a.id, b.id, 'второй такой же подписки не создано');
    const all = (await h.env.MONITOR.list({ prefix: 'sub:' })).keys;
    assert.equal(all.length, 1, `подписок в хранилище: ${all.length}, ожидалось 1`);
  } finally {
    h.restore();
  }
});
