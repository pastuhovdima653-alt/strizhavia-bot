import { memo } from './livecache.js';

/**
 * Источники цен для сборщика «Стриж Авиабилеты».
 *
 * Живой источник — UniTicket: цены отдаёт Авиакасса (ключ не нужен):
 *   GET https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories
 *       ?calendar_date_start=2027-01-01&calendar_date_end=2027-01-31
 *       &departure_airport_iata_code=UUS&arrival_airport_iata_code=SVO
 *   → 200 {"success":true,"data":{"19947..30806":[{"date":"2027-01-02","price":19947}]}}
 * Южно-Сахалинск у Авиакассы = UUS (по UFO пусто).
 *
 * Остальные площадки из чужого приложения (Билетоп, Airports.ru, Авиасейлс) в нашем
 * воркере не используются: аудит показал 0 / 1-из-10 / выборочные ответы.
 * Они помечены в реестре источников как отключённые, чтобы интерфейс честно
 * показывал, кто реально отвечает.
 *
 * Порядок: UniTicket/Авиакасса → Travelpayouts (если есть токен) → Aviasales explore-api → demo.
 */

/** Реестр площадок: что отвечает, что отключено и почему. */
export const SOURCES = [
  {
    id: 'uniticket',
    label: 'UniTicket (через Авиакассу)',
    vendor: 'UniTicket',
    weight: 3,
    enabled: true,
    status: 'живой',
    note: 'Реальные цены по датам, 13–15 предложений на маршрут, ключ не нужен.',
  },
  {
    id: 'travelpayouts',
    label: 'Travelpayouts (Data API)',
    vendor: 'Travelpayouts',
    weight: 2,
    enabled: 'token',
    status: 'нужен токен',
    note: 'Без TRAVELPAYOUTS_TOKEN отвечает 401 Unauthorized.',
  },
  {
    id: 'aviasales',
    label: 'Авиасейлс (explore-api)',
    vendor: 'Авиасейлс',
    weight: 0,
    enabled: false,
    status: 'не отвечает',
    note: 'Ответ приходит, но prices: [] — выборочно и почти всегда пусто.',
  },
  {
    id: 'biletop',
    label: 'Билетоп',
    vendor: 'Билетоп',
    weight: 0,
    enabled: false,
    status: 'не отвечает',
    note: '0 предложений в 7 прогонах аудита чужого приложения — отключён.',
  },
  {
    id: 'airports_ru',
    label: 'Airports.ru',
    vendor: 'Airports.ru',
    weight: 0,
    enabled: false,
    status: 'почти мёртв',
    note: '1 ответ из 10 прогонов аудита — отключён.',
  },
  {
    id: 'demo',
    label: 'Демо-цены',
    vendor: 'внутренний',
    weight: 0,
    enabled: false,
    status: 'заглушка',
    note: 'Детерминированные значения, никогда не показываются как реальные цены.',
  },
];

export function sourceById(id) {
  return SOURCES.find((s) => s.id === id) || null;
}

/** Какие источники реально включаем в текущем заходе. */
export function activeSources(env) {
  const token = (env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN)) || '';
  const weak = String((env && env.ENABLE_WEAK_SOURCES) || '') === '1';
  return SOURCES.filter((s) => {
    if (s.id === 'travelpayouts') return !!token;
    if (s.id === 'aviasales') return weak;
    if (s.id === 'demo') return false;
    return s.enabled === true;
  });
}

/** Авиакасса — календарь цен по датам, без ключа. */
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

/**
 * Авиакасса: календарь цен по датам, без ключа.
 *
 * Ответ кешируется в памяти инстанса на 5 минут: когда KV недоступен,
 * API ходит к источнику напрямую, и нельзя дёргать его на каждый запрос.
 */
export async function aviakassaCalendar({ origin, destination, from, to }) {
  const cacheKey = `${akAirport(origin)}>${akAirport(destination)}|${from}|${to}`;
  return memo(cacheKey, async () => aviakassaCalendarUncached({ origin, destination, from, to }));
}

async function aviakassaCalendarUncached({ origin, destination, from, to }) {
  const map = new Map();
  const chunks = monthChunks(from, to);
  for (const [cFrom, cTo] of chunks) {
    const params = new URLSearchParams({
      calendar_date_start: cFrom,
      calendar_date_end: cTo,
      departure_airport_iata_code: akAirport(origin),
      arrival_airport_iata_code: akAirport(origin === destination ? '' : destination),
      lang: 'ru',
      partner: 'AKV4',
    });
    // Авиакасса иногда отвечает 5xx (например, 522 от их edge) — делаем одну-две
    // повторные попытки, чтобы живой источник не мигал «нет данных».
    let resp = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      resp = await fetch(`${AK_CALENDAR}?${params.toString()}`, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
      });
      if (resp.ok) break;
      if (resp.status < 500 && resp.status !== 429) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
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
 * @returns {{ok:boolean, source:string, prices:Map<string,number>, note?:string,
 *            errors:string[], attempts:Array<{id:string,label:string,status:string,offers:number,detail?:string}>}}
 */
export async function collectPrices({ origin, destination, from, to, env }) {
  const errors = [];
  const attempts = [];
  const token = (env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN)) || '';

  const push = (id, status, offers, detail) => {
    const src = sourceById(id);
    attempts.push({
      id,
      label: (src && src.label) || id,
      vendor: (src && src.vendor) || id,
      status,
      offers: offers || 0,
      detail: detail || undefined,
    });
  };

  // 1) UniTicket / Авиакасса — работает без ключа, отдаёт реальные цены по датам.
  try {
    const map = await aviakassaCalendar({ origin, destination, from, to });
    if (map.size) {
      push('uniticket', 'ok', map.size);
      return { ok: true, source: 'uniticket', prices: map, errors, attempts };
    }
    push('uniticket', 'empty', 0, 'прямых рейсов по этому направлению нет');
    errors.push('uniticket/aviakassa: пустой ответ');
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    push('uniticket', 'error', 0, msg);
    errors.push(`uniticket/aviakassa: ${msg}`);
  }

  if (token) {
    for (const [id, name, fn] of [
      ['travelpayouts', 'travelpayouts/calendar', travelpayoutsCalendar],
      ['travelpayouts', 'travelpayouts/dates', travelpayoutsDates],
    ]) {
      try {
        const map = await fn({ origin, destination, from, to, token });
        if (map.size) {
          push('travelpayouts', 'ok', map.size, name);
          return { ok: true, source: 'travelpayouts', prices: map, errors, attempts };
        }
        push('travelpayouts', 'empty', 0, name);
        errors.push(`${name}: пустой ответ`);
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        push('travelpayouts', 'error', 0, `${name}: ${msg}`);
        errors.push(`${name}: ${msg}`);
      }
    }
  } else {
    push('travelpayouts', 'disabled', 0, 'нет TRAVELPAYOUTS_TOKEN');
    errors.push('нет TRAVELPAYOUTS_TOKEN — источник Travelpayouts пропущен');
  }

  if (String((env && env.ENABLE_WEAK_SOURCES) || '') === '1') {
    try {
      const map = await aviasalesExplore({ origin, destination, from, to });
      if (map.size) {
        push('aviasales', 'ok', map.size);
        return { ok: true, source: 'aviasales', prices: map, errors, attempts };
      }
      push('aviasales', 'empty', 0, 'prices: []');
      errors.push('aviasales/explore: пустой ответ (prices: [])');
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      push('aviasales', 'error', 0, msg);
      errors.push(`aviasales/explore: ${msg}`);
    }
  } else {
    push('aviasales', 'disabled', 0, 'отключён после аудита: отвечает пустым списком');
  }

  push('demo', 'fallback', 0, 'подставлены детерминированные демо-цены');
  return {
    ok: false,
    source: 'demo',
    prices: demoPrices({ origin, destination, from, to }),
    note: 'Демо-цены: реальные источники (UniTicket, Travelpayouts, Aviasales) не вернули данных по этому маршруту.',
    errors,
    attempts,
  };
}

/** Статус источников для /api/health и /api/sources. */
export function providerStatus(env) {
  const token = (env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN)) || '';
  return {
    uniticket: 'живой — реальные цены по датам, ключ не нужен (Южно-Сахалинск = UUS)',
    travelpayouts: token ? 'token установлен' : 'нужен TRAVELPAYOUTS_TOKEN',
    aviasales: 'отключён: отвечает, но prices: [] (аудит — выборочно)',
    biletop: 'отключён: 0 предложений в 7 прогонах аудита',
    airports_ru: 'отключён: 1 ответ из 10 прогонов аудита',
    demo: 'всегда доступен, цены помечены как demo',
  };
}

/** Полный список площадок со статусом — для интерфейса и /api/sources. */
export function sourcesView(env) {
  return SOURCES.map((s) => ({
    id: s.id,
    label: s.label,
    vendor: s.vendor,
    weight: s.weight,
    status: s.status,
    note: s.note,
    enabled: s.id === 'travelpayouts'
      ? !!(env && (env.TRAVELPAYOUTS_TOKEN || env.AVIASALES_TOKEN))
      : s.enabled === true,
  }));
}
