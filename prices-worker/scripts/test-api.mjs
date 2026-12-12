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

// ── Итоговая сводка ────────────────────────────────────────────────────────
const sum = await j('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1&max_transfers=1&max_layover=3');
const s = sum.body.summary;
check(!!s, 'итоговая сводка присутствует');
check(s && 'min_price' in s && 'median_price' in s, 'сводка: минимум и медиана');
check(s && typeof s.dates_found === 'number' && typeof s.direct_dates === 'number', 'сводка: числа дат (прямых/связок)');
check(s && Array.isArray(s.reasons), 'сводка: массив объяснений');
check(s && s.stale === false, 'сводка: данные свежие (stale=false)');
check(s && s.stale_hours === 6, 'сводка: порог устаревания 6 ч');

// ── Фильтры ────────────────────────────────────────────────────────────────
const f1 = await j('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1&max_transfers=1&max_layover=3');
const f2 = await j('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1&max_transfers=2&max_layover=2');
check(f1.body.max_transfers === 1 && f1.body.max_layover === 3, 'фильтры приняты: глубина 1 / пересадка 3 дн.');
check(f2.body.max_transfers === 2 && f2.body.max_layover === 2, 'фильтры приняты: глубина 2 / пересадка 2 дн.');
const only = await j('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=0');
check(only.body.transfers === false, 'transfers=0 — только прямые');

// ── Туда-обратно ───────────────────────────────────────────────────────────
const rt = await j('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1&max_transfers=1&max_layover=3&round_trip=1');
check(rt.body.round_trip === true, 'round_trip=1 распознан');
check(!!rt.body.summary.round_trip, 'сводка туда-обратно собрана: ' + JSON.stringify(rt.body.summary.round_trip));
check(!!rt.body.summary.best_return_date, 'лучшая дата возврата: ' + rt.body.summary.best_return_date);

// ── Источники: мёртвые отключены, живые видны ─────────────────────────────
const src = await j('/api/sources');
const byId = Object.fromEntries((src.body.sources || []).map((s2) => [s2.id, s2]));
check(!!byId.uniticket && byId.uniticket.enabled === true, 'UniTicket (живой источник) включён');
check(!!byId.biletop && byId.biletop.enabled === false, 'Билетоп отключён (0 предложений в 7 прогонах)');
check(!!byId.airports_ru && byId.airports_ru.enabled === false, 'Airports.ru отключён (1 из 10)');
check(!!byId.aviasales && byId.aviasales.enabled === false, 'Авиасейлс отключён по умолчанию');
check(!!byId.travelpayouts && byId.travelpayouts.enabled === false, 'Travelpayouts без токена выключен');
check(Array.isArray(sum.body.sources) && sum.body.sources.length > 0, 'в ответе есть список ответивших площадок');

// ── Перевозчики по маршруту ────────────────────────────────────────────────
const air = await j('/api/airlines?origin=UUS&destination=SVO');
check(Array.isArray(air.body.airlines) && air.body.airlines.length > 0, 'по маршруту есть перевозчики: ' + (air.body.airlines || []).map((a) => a.name).join(', '));
check((air.body.airlines || []).every((a) => /^https?:\/\//.test(a.url)), 'ссылки на перевозчиков — http(s)');

// ── Telegram initData ──────────────────────────────────────────────────────
const tg = await j('/api/telegram/verify');
check(tg.body.ok === false && tg.body.reason === 'no_init_data', 'без initData честная ошибка, а не «ок»');
const tgBad = await j('/api/telegram/verify?initData=hash=abc');
check(tgBad.body.ok === false, 'поддельный initData отклонён');

console.log(fail ? '\nПРОВАЛЕНО: ' + fail : '\nВсе проверки пройдены');
process.exit(fail ? 1 : 0);
