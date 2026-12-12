/**
 * Источники цен для сборщика «Стриж Авиабилеты».
 *
 * Проверено curl-ом (2026-12):
 *  1) Travelpayouts (Aviasales Data API) — РАБОТАЕТ, но ТОЛЬКО с токеном:
 *       GET https://api.travelpayouts.com/v1/prices/calendar?depart_date=2026-12&origin=UFO&destination=SVO&calendar_type=departure_date&currency=RUB&one_way=true&token=...
 *         без токена → HTTP 401 {"error":"Unauthorized"}
 *       GET https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=UFO&destination=SVO&departure_at=2026-12-20&one_way=true&currency=RUB&token=...
 *         без токена → HTTP 401
 *  2) Aviasales explore-api (ключ НЕ нужен) — эндпоинт живой, отвечает JSON:
 *       GET https://explore-api.aviasales.com/api/v7/calendar.json?origin_iata=UFO&origin_type=airport&destination_iata=SVO&destination_type=airport&brand=AS&locale=ru_RU&currency=rub&one_way=true&depart_date_from=2026-12-01&depart_date_to=2026-12-31
 *         → HTTP 200 {"prices":[...]}; с нашими запросами массив приходит пустым.
 *  3) Авиакасса (ключ НЕ нужен) — РАБОТАЕТ, реальные цены по датам:
 *       GET https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories
 *           ?calendar_date_start=2027-01-01&calendar_date_end=2027-01-31
 *           &departure_airport_iata_code=UUS&arrival_airport_iata_code=SVO
 *       → 200 {"success":true,"data":{"19947..30806":[{"date":"2027-01-02","price":19947}]}}
 *       Южно-Сахалинск у них = UUS (по UFO пусто).
 *  4) demo — детерминированные значения, метка источника "demo" (видно в Mini App).
 *
 * Порядок: Авиакасса → Travelpayouts (если есть токен) → Aviasales explore-api → demo.
 */

/**
 * КАЛЕНДАРЬ ЦЕН AVIАКАССЫ — работает БЕЗ ключа и без регистрации (проверено 2026-12):
 *   GET https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories
 *       ?calendar_date_start=2027-01-01&calendar_date_end=2027-01-31
 *       &departure_airport_iata_code=UUS&arrival_airport_iata_code=SVO
 *   → 200 {"success":true,"data":{"19947..30806":[{"date":"2027-01-02","price":19947}, ...]}}
 * Южно-Сахалинск у Авиакассы обозначен UUS (UFO в их базе пусто).
 */
const AK_CALENDAR = 'https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories';

const TP_CALENDAR = 'https://api.travelpayouts.com/v1/prices/calendar';
const TP_DATES = 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';
const AS_CALENDAR = 'https://explore-api.aviasales.com/api/v7/calendar.json';

/** Синонимы кодов аэропортов (Авиакасса знает Южно-Сахалинск как UUS). */
const AIRPORT_ALIASES = {
  UFO: 'UUS',
  YXE: 'UUS',
  UUS: 'UUS',
};

export function akAirport(code) {
  const c = String(code || '').toUpperCase();
  return AIRPORT_ALIASES[c] || c;
}

const DATE_FIELDS = ['departure_date', 'depart_date', 'departure_at', 'date', 'day'];
const PRICE_FIELDS = ['value', 'price', 'price_rub', 'min_price', 'amount'];

function pick(obj, fields) {
  for (const f of fields) {
    if (obj && obj[f] !== undefined && obj[f] !== null && obj[f] !== '') return obj[f];
  }
  return undefined;
}

/** Приводит ответ к карте «дата → цена». */
export function normalizePrices(items) {
  const out = new Map();
  for (const it of items || []) {
    if (!it || typeof it !== 'object') continue;
    const rawDate = pick(it, DATE_FIELDS);
    const rawPrice = pick(it, PRICE_FIELDS);
    if (rawDate === undefined || rawPrice === undefined) continue;
    const date = String(rawDate).slice(0, 10);
    const price = Math.round(Number(rawPrice));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(price) || price <= 0) continue;
    const prev = out.get(date);
    if (prev === undefined || price < prev) out.set(date, price);
  }
  return out;
}

function ym(dateStr) {
  return dateStr.slice(0, 7);
}

function isoDays(from, to) {
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Travelpayouts Data API: календарь цен за месяц. */
async function travelpayoutsCalendar({ origin, destination, from, to, token }) {
  const months = [...new Set([ym(from), ym(to)])];
  const map = new Map();
  for (const m of months) {
    const params = new URLSearchParams({
      depart_date: m,
      origin,
      destination,
      calendar_type: 'departure_date',
      currency: 'RUB',
      one_way: 'true',
      limit: '90',
      sorting: 'price',
      show_to_affiliates: 'true',
      token,
    });
    const resp = await fetch(`${TP_CALENDAR}?${params.toString()}`);
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`travelpayouts/calendar ${resp.status}: ${body.slice(0, 120)}`);
    }
    const data = await resp.json();
    if (data && data.success === false) throw new Error(`travelpayouts/calendar error: ${JSON.stringify(data.error).slice(0, 120)}`);
    const items = (data && (data.data || data.prices)) || [];
    for (const [date, price] of normalizePrices(items)) map.set(date, price);
  }
  return map;
}

/** Travelpayouts: цены по конкретным датам (запасной вариант). */
async function travelpayoutsDates({ origin, destination, from, to, token }) {
  const map = new Map();
  for (const date of isoDays(from, to)) {
    const params = new URLSearchParams({
      origin,
      destination,
      departure_at: date,
      one_way: 'true',
      currency: 'RUB',
      limit: '30',
      sort: 'price',
      token,
    });
    const resp = await fetch(`${TP_DATES}?${params.toString()}`);
    if (!resp.ok) throw new Error(`travelpayouts/dates ${resp.status}`);
    const data = await resp.json();
    const items = (data && data.data) || [];
    const norm = normalizePrices(items);
    if (norm.size) {
      const min = Math.min(...norm.values());
      map.set(date, min);
    }
  }
  return map;
}

/** Aviasales explore-api — без ключа. */
async function aviasalesExplore({ origin, destination, from, to }) {
  const params = new URLSearchParams({
    origin_iata: origin,
    origin_type: 'airport',
    destination_iata: destination,
    destination_type: 'airport',
    brand: 'AS',
    locale: 'ru_RU',
    currency: 'rub',
    one_way: 'true',
    depart_date_from: from,
    depart_date_to: to,
  });
  const resp = await fetch(`${AS_CALENDAR}?${params.toString()}`);
  if (!resp.ok) throw new Error(`aviasales/explore ${resp.status}`);
  const data = await resp.json();
  const items = (data && (data.prices || data.data)) || [];
  return normalizePrices(items);
}

/** Авиакасса: календарь цен по датам, без ключа. */
export async function aviakassaCalendar({ origin, destination, from, to }) {
  const map = new Map();
  const chunks = monthChunks(from, to);
  for (const [cFrom, cTo] of chunks) {
    const params = new URLSearchParams({
      calendar_date_start: cFrom,
      calendar_date_end: cTo,
      departure_airport_iata_code: akAirport(origin),
      arrival_airport_iata_code: akAirport(destination),
      lang: 'ru',
      partner: 'AKV4',
    });
    const resp = await fetch(`${AK_CALENDAR}?${params.toString()}`, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'ru-RU,ru;q=0.9',
      },
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new Error(`aviakassa/calendar ${resp.status}: ${body.slice(0, 120)}`);
    }
    const data = await resp.json();
    const rows = [];
    const payload = data && data.data;
    if (Array.isArray(payload)) {
      rows.push(...payload);
    } else if (payload && typeof payload === 'object') {
      // Ответ разложен по ценовым категориям: {"19947..30806":[{date,price}, ...]}
      for (const group of Object.values(payload)) {
        if (Array.isArray(group)) rows.push(...group);
      }
    }
    for (const [date, price] of normalizePrices(rows)) map.set(date, price);
  }
  return map;
}

/** Разбивает период на куски по календарным месяцам. */
function monthChunks(from, to) {
  const out = [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [[from, to]];
  let cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (cur <= end) {
    const monthStart = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0));
    const s = monthStart < start ? start : monthStart;
    const e = monthEnd > end ? end : monthEnd;
    out.push([s.toISOString().slice(0, 10), e.toISOString().slice(0, 10)]);
    cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
  }
  return out;
}

/** Демо-цены: детерминированные, явно помечены источником "demo". */
function demoPrices({ origin, destination, from, to }) {
  const map = new Map();
  let seed = 0;
  for (const ch of `${origin}${destination}`) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  for (const date of isoDays(from, to)) {
    const d = new Date(`${date}T00:00:00Z`);
    const dow = d.getUTCDay();
    const wave = 9000 + (seed % 9000) + ((dow === 5 || dow === 6) ? 3500 : 0) + (d.getUTCDate() % 7) * 260;
    map.set(date, wave);
  }
  return map;
}

/**
 * Собирает цены по маршруту за период.
 * @returns {{ok:boolean, source:string, prices:Map<string,number>, note?:string, errors:string[]}}
 */
export async function collectPrices({ origin, destination, from, to, env }) {
  const errors = [];
  const token = (env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN)) || '';

  // 1) Авиакасса — работает без ключа, отдаёт реальные цены по датам.
  try {
    const map = await aviakassaCalendar({ origin, destination, from, to });
    if (map.size) {
      return { ok: true, source: 'aviakassa', prices: map, errors };
    }
    errors.push('aviakassa/calendar: пустой ответ');
  } catch (err) {
    errors.push(`aviakassa/calendar: ${err && err.message ? err.message : String(err)}`);
  }

  if (token) {
    for (const [name, fn] of [
      ['travelpayouts/calendar', travelpayoutsCalendar],
      ['travelpayouts/dates', travelpayoutsDates],
    ]) {
      try {
        const map = await fn({ origin, destination, from, to, token });
        if (map.size) {
          return { ok: true, source: 'travelpayouts', prices: map, errors };
        }
        errors.push(`${name}: пустой ответ`);
      } catch (err) {
        errors.push(`${name}: ${err && err.message ? err.message : String(err)}`);
      }
    }
  } else {
    errors.push('нет TRAVELPAYOUTS_TOKEN — источник Travelpayouts пропущен');
  }

  try {
    const map = await aviasalesExplore({ origin, destination, from, to });
    if (map.size) {
      return { ok: true, source: 'aviasales_explore', prices: map, errors };
    }
    errors.push('aviasales/explore: пустой ответ (prices: [])');
  } catch (err) {
    errors.push(`aviasales/explore: ${err && err.message ? err.message : String(err)}`);
  }

  return {
    ok: false,
    source: 'demo',
    prices: demoPrices({ origin, destination, from, to }),
    note: 'Демо-цены: реальные источники (Авиакасса, Travelpayouts, Aviasales) не вернули данных по этому маршруту.',
    errors,
  };
}

/** Статус источников для /api/health. */
export function providerStatus(env) {
  const token = (env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN)) || '';
  return {
    aviakassa: 'доступен без ключа (реальные цены по датам, Южно-Сахалинск = UUS)',
    travelpayouts: token ? 'token установлен' : 'нужен TRAVELPAYOUTS_TOKEN',
    aviasales_explore: 'доступен без ключа (может вернуть пустой prices)',
    demo: 'всегда доступен, цены помечены как demo',
  };
}
