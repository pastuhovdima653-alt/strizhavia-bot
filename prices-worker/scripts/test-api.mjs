/**
 * Локальный тест роутов воркера: node scripts/test-api.mjs
 * Поднимает worker.fetch с mock-KV и проверяет /api/places, /api/place и пустой /api/prices.
 */
import worker from '../src/index.js';

function kvMock() {
  const store = new Map();
  return {
    async get(key, type) {
      if (!store.has(key)) return null;
      const v = store.get(key);
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
    async list({ prefix = '' } = {}) {
      return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
}

const env = {
  PRICES: kvMock(),
  STALE_HOURS: 6,
  TRAVELPAYOUTS_TOKEN: '',
  DEMO_PRICES: '1',
};

async function j(url) {
  const res = await worker.fetch(new Request('https://test.local' + url), env);
  return { status: res.status, body: await res.json() };
}

let fail = 0;
const check = (cond, msg) => { if (!cond) { fail++; console.log('FAIL ' + msg); } else console.log('OK   ' + msg); };

const p = await j('/api/places?q=' + encodeURIComponent('Патонг') + '&lang=ru');
check(p.status === 200 && p.body.ok, '/api/places отвечает 200 ok');
check(p.body.results && p.body.results[0].airport.iata === 'HKT', 'Патонг → HKT (' + (p.body.results && p.body.results[0].airport.iata) + ')');
check(/Патонг|Паттайя|Таиланд/.test(p.body.results[0].country + p.body.results[0].name), 'указан регион: ' + p.body.results[0].country);

const one = await j('/api/place?q=' + encodeURIComponent('Астана'));
check(one.body.result && one.body.result.airport.iata === 'NQZ', 'Астана → NQZ');

const en = await j('/api/places?q=Patong&lang=en');
check(en.body.results[0].name_en.toLowerCase().includes('patong'), 'EN имя: ' + en.body.results[0].name_en);

const empty = await j('/api/places?q=');
check(empty.status === 400 && empty.body.ok === false, 'пустой q → понятная ошибка 400');

const nowhere = await j('/api/places?q=' + encodeURIComponent('зззззкыыу'));
check(nowhere.status === 200 && nowhere.body.ok === true && nowhere.body.results.length === 0, 'нет совпадений → ok:true, пустой список, не ошибка');

const prices = await j('/api/prices?origin=HKT&destination=UFO&from=2026-01-01&to=2026-01-10');
check(prices.status === 200 && prices.body.ok === true, 'пустое направление → ok, без ошибки (цен: ' + (prices.body.prices || []).length + ')');

const tr = await j('/api/prices?origin=HKT&destination=UFO&from=2026-01-01&to=2026-01-10&transfers=1');
check(tr.body.transfers === true, 'transfers=1 распознан');
check(Array.isArray(tr.body.combined), 'combined — массив (прямые + связки)');
check(tr.body.connections !== null, 'connections присутствует при transfers=1');

console.log(fail ? '\nПРОВАЛЕНО: ' + fail : '\nВсе проверки пройдены');
process.exit(fail ? 1 : 0);
