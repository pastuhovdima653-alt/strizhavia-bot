import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleUpdate } from '../worker/src/bot.js';
import { createSubscription } from '../worker/src/subs.js';
import { listSubs, subsOfUser, getFs, setFs, kvGet } from '../worker/src/kv.js';
import { resetCache } from '../worker/src/prices.js';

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

// Перехватываем Telegram-вызовы через глобальный fetch.
function captureTelegram() {
  const sent = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      sent.push({ method: String(url).split('/').pop(), body });
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return orig(url, opts);
  };
  return { sent, restore: () => { globalThis.fetch = orig; } };
}

const CHAT = '5021506113';

function sub(over = {}) {
  return {
    id: 's1', chat_id: CHAT, origin: 'UTP', destination: 'UUS',
    from: '2027-01-01', to: '2027-01-15', mode: 'connections', threshold: 90000,
    max_transfers: 1, interval_min: 30, enabled: true, created_at: '2026-12-12T05:00:00.000Z',
    last_checked: '2026-12-12T05:00:00.000Z', last_changed: null,
    last_sent: { '2027-01-04': { price: 79955, kind: 'connection' } },
    next_check_at: 0, ...over,
  };
}

test('у одного пользователя две подписки: обе в «Мои подписки» со своими кнопками', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sA' }));
  await createSubscription(env, sub({
    id: 'sB', origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20',
    mode: 'both', threshold: null,
  }));
  // makeSubscription создаёт подписку с пустым состоянием — задаём накопленное состояние вручную
  await env.MONITOR.put('sub:sA', JSON.stringify(sub({ id: 'sA' })));
  await env.MONITOR.put('sub:sB', JSON.stringify(sub({
    id: 'sB', origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20',
    mode: 'both', threshold: null,
    last_sent: { '2026-12-15': { price: 19947, kind: 'direct' } },
  })));

  const mine = await subsOfUser(env, CHAT);
  assert.equal(mine.length, 2);
  assert.deepEqual(mine.map((s) => s.id).sort(), ['sA', 'sB']);

  const cap = captureTelegram();
  try {
    await handleUpdate({ message: { chat: { id: CHAT }, text: '/my' } }, env);
  } finally {
    cap.restore();
  }
  const texts = cap.sent.filter((m) => m.method === 'sendMessage').map((m) => m.body.text);
  assert.ok(texts.some((t) => /Мои подписки \(2\)/.test(t)), 'заголовок со счётчиком');
  assert.ok(texts.some((t) => /UTP → UUS/.test(t) && /79 955/.test(t)), 'первая подписка со своим минимумом');
  assert.ok(texts.some((t) => /UUS → SVO/.test(t) && /19 947/.test(t)), 'вторая подписка со своим минимумом');
  // кнопки «Добавить» и у каждой подписки свой набор действий
  const addBtn = cap.sent.some((m) => JSON.stringify(m.body.reply_markup || {}).includes('my:add'));
  assert.ok(addBtn, 'кнопка «Добавить»');
  assert.ok(cap.sent.some((m) => JSON.stringify(m.body.reply_markup || {}).includes('sub:check:sA')));
  assert.ok(cap.sent.some((m) => JSON.stringify(m.body.reply_markup || {}).includes('sub:check:sB')));
});

test('/check <номер> выбирает нужную подписку из нескольких', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sA' }));
  await createSubscription(env, sub({ id: 'sB', origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20' }));

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({
      ok: true, prices: [], combined: [], connections: { options: [] },
      generated_at: '2026-12-12T05:00:00.000Z',
    }), { status: 200 });
  };
  const cap = captureTelegram();
  try {
    await handleUpdate({ message: { chat: { id: CHAT }, text: '/check 2' } }, env);
  } finally {
    cap.restore();
    globalThis.fetch = origFetch;
  }
  const texts = cap.sent.filter((m) => m.method === 'sendMessage').map((m) => m.body.text);
  assert.ok(texts.some((t) => /Проверяю UUS → SVO/.test(t)), 'проверяется вторая подписка');
  assert.ok(!texts.some((t) => /Проверяю UTP → UUS/.test(t)), 'первая не проверяется');
});

test('/watch не ломает существующие подписки и создаёт новую рядом', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sA' }));

  const cap = captureTelegram();
  try {
    // старт нового поиска
    await handleUpdate({ message: { chat: { id: CHAT }, text: '/watch' } }, env);
    // выбор места «откуда»
    await handleUpdate({
      callback_query: {
        id: 'cb1', data: 'place:origin:UTP:Паттайя',
        message: { chat: { id: CHAT }, text: '' },
      },
    }, env);
    // выбор места «куда»
    await handleUpdate({
      callback_query: {
        id: 'cb2', data: 'place:destination:UUS:Южно-Сахалинск',
        message: { chat: { id: CHAT }, text: '' },
      },
    }, env);
    // период
    await handleUpdate({
      callback_query: { id: 'cb3', data: 'dates:custom', message: { chat: { id: CHAT }, text: '' } },
    }, env);
    // свои даты
    await handleUpdate({ message: { chat: { id: CHAT }, text: '01.02.2027 10.02.2027' } }, env);
    // режим
    await handleUpdate({
      callback_query: { id: 'cb4', data: 'mode:both', message: { chat: { id: CHAT }, text: '' } },
    }, env);
    // порог
    await handleUpdate({ message: { chat: { id: CHAT }, text: '75000' } }, env);
    // подтверждение
    await handleUpdate({
      callback_query: { id: 'cb5', data: 'confirm:yes', message: { chat: { id: CHAT }, text: '' } },
    }, env);
  } finally {
    cap.restore();
  }

  const all = await listSubs(env);
  assert.equal(all.length, 2, 'старая подписка на месте + новая');
  const fresh = all.find((s) => s.id !== 'sA');
  assert.equal(fresh.origin, 'UTP');
  assert.equal(fresh.destination, 'UUS');
  assert.equal(fresh.from, '2027-02-01');
  assert.equal(fresh.to, '2027-02-10');
  assert.equal(fresh.threshold, 75000);
  assert.equal(fresh.origin_name, 'Паттайя');
  assert.equal(fresh.destination_name, 'Южно-Сахалинск');
  const texts = cap.sent.filter((m) => m.method === 'sendMessage').map((m) => m.body.text);
  assert.ok(texts.some((t) => /Всего подписок: 2/.test(t)));
});

test('уведомления по двум подпискам не смешиваются: в каждом своё сообщение', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sA', last_sent: {} }));
  await createSubscription(env, sub({
    id: 'sB', origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20',
    mode: 'both', threshold: null, last_sent: {},
  }));

  const origFetch = globalThis.fetch;
  const cap = captureTelegram();
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      const body = opts && opts.body ? JSON.parse(opts.body) : {};
      cap.sent.push({ method: String(url).split('/').pop(), body });
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    const u = String(url);
    if (u.includes('origin=UTP')) {
      return new Response(JSON.stringify({
        ok: true, prices: [], generated_at: '2026-12-12T05:00:00.000Z',
        combined: [{ date: '2027-01-04', price: 79955, transfers: 1, hub: 'HKT', hub_name: 'Пхукет', segments: [] }],
        connections: { options: [] },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      ok: true, prices: [], generated_at: '2026-12-12T05:00:00.000Z',
      combined: [{ date: '2026-12-15', price: 19947, transfers: 0, segments: [] }],
      connections: { options: [] },
    }), { status: 200 });
  };
  try {
    const { runChecks } = await import('../worker/src/checker.js');
    const rep = await runChecks(env, { force: true });
    assert.equal(rep.length, 2);
    assert.equal(rep.every((r) => r.source_ok), true);
  } finally {
    cap.restore();
    globalThis.fetch = origFetch;
  }
  const texts = cap.sent.filter((m) => m.method === 'sendMessage').map((m) => m.body.text);
  const utp = texts.filter((t) => /UTP → UUS/.test(t));
  const uus = texts.filter((t) => /UUS → SVO/.test(t));
  // по первой подписке два сообщения: изменение + «🔥 ниже порога» (79 955 ≤ 90 000)
  assert.equal(utp.length, 2, 'сообщение об изменении + отдельное о цене ниже порога');
  assert.equal(uus.length, 1, 'одно сообщение по второй подписке (без порога)');
  assert.match(utp[0], /79 955/);
  assert.match(utp[1], /🔥/);
  assert.match(uus[0], /19 947/);
  assert.ok(!uus[0].includes('UTP'), 'в сообщении второй подписки нет чужого маршрута');
});

test('кнопки выбора места не превышают лимит callback_data Telegram (64 байта)', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/place')) {
      return new Response(JSON.stringify({
        ok: true,
        result: {
          name: 'Южно-Сахалинск',
          airport: { iata: 'UFO', city: 'Южно-Сахалинск' },
          nearby_airports: [{ iata: 'UUS', city: 'Южно-Сахалинск' }],
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, results: [] }), { status: 200 });
  };
  const cap = captureTelegram();
  try {
    await handleUpdate({ message: { chat: { id: CHAT }, text: '/watch' } }, env);
    await handleUpdate({ message: { chat: { id: CHAT }, text: 'Южно-Сахалинск' } }, env);
  } finally {
    cap.restore();
    globalThis.fetch = origFetch;
  }
  const kbs = cap.sent.filter((m) => m.method === 'sendMessage' && m.body.reply_markup).map((m) => m.body.reply_markup.inline_keyboard);
  const datas = kbs.flat().flat().map((b) => b.callback_data || '');
  assert.ok(datas.length > 0, 'кнопки выбора места отправлены');
  for (const d of datas) {
    assert.ok(Buffer.byteLength(d, 'utf8') <= 64, `callback_data слишком длинный: ${d}`);
  }
});

test('/stop отменяет подписку и удаляет её (обещано в политике данных)', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sStop' }));
  assert.equal((await subsOfUser(env, CHAT)).length, 1);

  const cap = captureTelegram();
  try {
    const r = await handleUpdate({ message: { chat: { id: CHAT }, text: '/stop' } }, env);
    assert.equal(r, 'stopped');
  } finally {
    cap.restore();
  }
  assert.equal((await subsOfUser(env, CHAT)).length, 0, 'подписка удалена');
  const texts = cap.sent.filter((m) => m.method === 'sendMessage').map((m) => m.body.text);
  assert.ok(texts.some((t) => /отменено подписок/i.test(t)), 'бот подтвердил отмену');
});

test('/delete_my_data удаляет все данные пользователя', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  await createSubscription(env, sub({ id: 'sDel' }));
  await setFs(env, CHAT, { step: 'origin' });

  const cap = captureTelegram();
  try {
    const r = await handleUpdate({ message: { chat: { id: CHAT }, text: '/delete_my_data' } }, env);
    assert.equal(r, 'deleted');
  } finally {
    cap.restore();
  }
  assert.equal((await subsOfUser(env, CHAT)).length, 0, 'подписки удалены');
  assert.equal(await getFs(env, CHAT), null, 'состояние диалога удалено');
});

test('/feedback складывает обращение в очередь оператора', async () => {
  resetCache();
  const MONITOR = fakeKV();
  const env = { MONITOR, BOT_TOKEN: 'test' };
  const cap = captureTelegram();
  try {
    const r = await handleUpdate({ message: { chat: { id: CHAT }, text: '/feedback хочу отменить поездку' } }, env);
    assert.equal(r, 'feedback');
  } finally {
    cap.restore();
  }
  const queue = await kvGet(env, 'feedback:queue');
  assert.ok(Array.isArray(queue) && queue.length === 1, 'обращение в очереди');
  assert.equal(queue[0].text, 'хочу отменить поездку');
});
