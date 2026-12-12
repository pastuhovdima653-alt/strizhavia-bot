import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetFallbackCache } from '../worker/src/fallback.js';
import { fetchPrices, summarize, searchPlaces, resolvePlace, chartUrl, resetCache } from '../worker/src/prices.js';

const FIXED_BASE = 'https://strizh-prices.strizhavia.workers.dev';

function mockFetch(handler) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => handler(String(url));
  return () => { globalThis.fetch = orig; };
}

test('fetchPrices собирает карту дата→цена и сводку', async () => {
  resetCache();
  const restore = mockFetch(async (url) => {
    assert.match(url, /\/api\/prices\?/);
    assert.match(url, /origin=UTP/);
    assert.match(url, /destination=UUS/);
    assert.match(url, /transfers=1/);
    return new Response(JSON.stringify({
      ok: true,
      prices: [],
      combined: [
        { date: '2027-01-04', price: 79955, transfers: 1, hub: 'HKT', hub_name: 'Пхукет', segments: [{ origin: 'UTP', destination: 'HKT', date: '2027-01-04' }, { origin: 'HKT', destination: 'UUS', date: '2027-01-05' }] },
        { date: '2027-01-03', price: 92248, transfers: 1, hub: 'HKT', hub_name: 'Пхукет', segments: [] },
      ],
      connections: { options: [] },
      summary: {},
      generated_at: '2026-12-12T04:36:13.011Z',
      stale: false,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  try {
    const res = await fetchPrices({ origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'connections' });
    assert.equal(res.map.size, 2);
    assert.equal(res.map.get('2027-01-04').price, 79955);
    assert.equal(res.map.get('2027-01-04').kind, 'connection');
    assert.equal(res.summary.min_price, 79955);
    assert.equal(res.summary.median_price, 86102);
    assert.equal(res.summary.dates_found, 2);
    assert.equal(res.summary.connection_dates, 2);
    assert.equal(res.summary.best.date, '2027-01-04');
  } finally {
    restore();
  }
});

test('режим direct не просит связки (transfers=0)', async () => {
  resetCache();
  const restore = mockFetch(async (url) => {
    assert.match(url, /transfers=0/);
    assert.match(url, /max_transfers=0/);
    return new Response(JSON.stringify({ ok: true, prices: [{ date: '2027-01-02', price: 50000, source: 'aviakassa' }], combined: [], connections: { options: [] } }), { status: 200 });
  });
  try {
    const res = await fetchPrices({ origin: 'UUS', destination: 'SVO', from: '2026-12-13', to: '2026-12-20', mode: 'direct' });
    assert.equal(res.map.get('2027-01-02').kind, 'direct');
    assert.equal(res.summary.direct_dates, 1);
  } finally {
    restore();
  }
});

test('пустая выдача даёт причину', async () => {
  resetCache();
  const restore = mockFetch(async () => new Response(JSON.stringify({ ok: true, prices: [], combined: [], connections: { options: [] } }), { status: 200 }));
  try {
    const res = await fetchPrices({ origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'direct' });
    assert.equal(res.summary.dates_found, 0);
    assert.match(res.reason, /прямых/);
  } finally {
    restore();
  }
});

test('источник недоступен — исключение, а не пустые цены', async () => {
  resetCache();
  const restore = mockFetch(async () => new Response('boom', { status: 500 }));
  try {
    await assert.rejects(() => fetchPrices({ origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'both' }));
  } finally {
    restore();
  }
});

test('один и тот же маршрут кешируется (нагрузка на источник)', async () => {
  resetCache();
  let calls = 0;
  const restore = mockFetch(async () => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true, prices: [], combined: [], connections: { options: [] } }), { status: 200 });
  });
  try {
    const args = { origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'both' };
    await fetchPrices(args);
    await fetchPrices(args);
    assert.equal(calls, 1, 'второй запрос должен взять кеш');
  } finally {
    restore();
  }
});

test('смена периода идёт в источник, а не в кеш прошлого периода', async () => {
  resetCache();
  const seen = [];
  const restore = mockFetch(async (url) => {
    seen.push(url);
    const period = url.includes('2027-02-01') ? '2027-02' : '2027-01';
    return new Response(JSON.stringify({
      ok: true,
      prices: [],
      combined: [{ date: period === '2027-01' ? '2027-01-03' : '2027-02-04', price: period === '2027-01' ? 92248 : 87215, transfers: 1 }],
      connections: { options: [] },
    }), { status: 200 });
  });
  try {
    const jan = await fetchPrices({ origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'connections' });
    const feb = await fetchPrices({ origin: 'UTP', destination: 'UUS', from: '2027-02-01', to: '2027-02-10', mode: 'connections' });
    assert.equal(seen.length, 2, 'каждый период — отдельный запрос к источнику');
    assert.equal(jan.summary.min_price, 92248);
    assert.equal(feb.summary.min_price, 87215);
    assert.notEqual(jan.summary.min_price, feb.summary.min_price);
  } finally {
    restore();
  }
});

test('поиск места по-русски возвращает аэропорт', async () => {
  const restore = mockFetch(async (url) => {
    if (url.includes('/api/places')) {
      return new Response(JSON.stringify({ ok: true, results: [{ name: 'Паттайя', airport: { iata: 'UTP', name: 'U-Tapao' }, nearby_airports: [{ iata: 'BKK' }] }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: { name: 'Таиланд', airport: { iata: 'BKK' }, nearby_airports: [{ iata: 'UTP' }] } }), { status: 200 });
  });
  try {
    const places = await searchPlaces('Паттайя');
    assert.equal(places[0].airport.iata, 'UTP');
    const place = await resolvePlace('Таиланд');
    assert.equal(place.airport.iata, 'BKK');
  } finally {
    restore();
  }
});

test('сводка по пустому набору', () => {
  const s = summarize([], 'UTP', 'UUS', '2027-01-01', '2027-01-15');
  assert.equal(s.dates_found, 0);
  assert.equal(s.min_price, null);
});

test('ссылка на график', () => {
  const u = chartUrl('UTP', 'UUS', '2027-01-01', '2027-01-15');
  assert.match(u, /chart\.png/);
  assert.match(u, /origin=UTP/);
  assert.match(u, /destination=UUS/);
});

test('при инфраструктурной ошибке Worker идём в живой источник напрямую', async () => {
  resetCache();
  resetFallbackCache();
  const orig = globalThis.fetch;
  let akCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('aviakassa.com')) {
      akCalls += 1;
      const u = String(url);
      const dest = u.match(/arrival_airport_iata_code=(\S+)/)[1];
      if (dest === 'SVO') {
        return new Response(JSON.stringify({ success: true, data: { '19947..20871': [{ date: '2027-01-04', price: 19947 }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false, error: 'KV list() limit exceeded for the day.' }), { status: 500 });
  };
  try {
    const res = await fetchPrices({ origin: 'UUS', destination: 'SVO', from: '2027-01-01', to: '2027-01-15', mode: 'direct' });
    assert.equal(res.fallback, true, 'использован резервный живой источник');
    assert.equal(res.summary.dates_found, 1);
    assert.equal(res.summary.min_price, 19947);
    assert.ok(akCalls > 0, 'к живому источнику обратились');
  } finally {
    globalThis.fetch = orig;
  }
});
