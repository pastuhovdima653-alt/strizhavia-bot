// Клиент источника цен: Worker strizh-prices. Мягкая нагрузка: кеш и один запрос на маршрут+период.
import { fallbackDirect, fallbackConnections } from './fallback.js';

// Адрес источника цен — переменная окружения: переключение на свой сервер одной правкой.
const BASE = (globalThis.process && globalThis.process.env && globalThis.process.env.STRIZH_BASE_URL)
  || (globalThis.process && globalThis.process.env && globalThis.process.env.PRICES_API_BASE)
  || 'https://strizh-prices.strizhavia.workers.dev';
// Короткий кеш: только защита от повторного запроса того же маршрута в том же
// периоде в течение нескольких минут. Ключ включает маршрут И период, поэтому
// смена выбора (город/даты/режим) всегда идёт в источник заново.
const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map();
let requestCount = 0;

export function stats() {
  return { requests: requestCount, cached: cache.size };
}

export function resetCache() {
  cache.clear();
}

async function getJson(path, params) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  requestCount += 1;
  const res = await fetch(url.toString(), { headers: { accept: 'application/json' } });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Источник цен вернул не-JSON (HTTP ${res.status})`);
  }
  if (!res.ok || data.ok === false) {
    const msg = `Источник цен недоступен: HTTP ${res.status} ${data.error || ''}`.trim();
    // Инфраструктурная проблема на стороне strizh-prices (например, исчерпан
    // дневной лимит его KV) — это не «цены исчезли», и монитор должен взять
    // живые данные напрямую, а не молчать.
    const infra = /limit exceeded|KV |too many|rate limit/i.test(String(data.error || ''));
    const err = new Error(msg);
    err.infra = infra;
    throw err;
  }
  return data;
}

/**
 * Цены по маршруту. mode: 'direct' | 'connections' | 'both'.
 * Возвращает { ok, map, summary, reason, source, checked_at }.
 * map: дата (YYYY-MM-DD) -> { price, kind: 'direct'|'connection', segments, hub, transfer_count }
 */
export async function fetchPrices({ origin, destination, from, to, mode = 'both', maxTransfers = 1 }) {
  const key = `${origin}>${destination}|${from}|${to}|${mode}|${maxTransfers}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.value, cached: true };

  const wantConnections = mode !== 'direct';
  let data;
  try {
    data = await getJson('/api/prices', {
      origin,
      destination,
      from,
      to,
      transfers: wantConnections ? 1 : 0,
      max_transfers: wantConnections ? maxTransfers : 0,
    });
  } catch (err) {
    // Агрегирующий Worker не отвечает из-за своей инфраструктуры —
    // идём в живой источник напрямую (тот же Авиакасса).
    if (!err || !err.infra) throw err;
    return fetchPricesDirect({ origin, destination, from, to, mode, maxTransfers });
  }

  const map = new Map();
  const direct = Array.isArray(data.prices) ? data.prices : [];
  const conns = data.connections && Array.isArray(data.connections.options) ? data.connections.options : [];
  const combined = Array.isArray(data.combined) ? data.combined : [];

  const put = (date, price, kind, extra) => {
    if (!date || typeof price !== 'number') return;
    const prev = map.get(date);
    if (prev && prev.price <= price) return;
    map.set(date, { date, price, kind, ...extra });
  };

  const addConn = (o) => put(o.date, o.price, 'connection', {
    source: o.source,
    hub: o.hub,
    hub_name: o.hub_name,
    transfer_count: o.transfer_count || (o.transfers || 1),
    segments: o.segments || [],
    arrival_date: o.arrival_date,
    layover_days: o.layover_days,
  });

  if (mode === 'direct') {
    for (const p of direct) put(p.date, p.price, 'direct', { source: p.source });
  } else if (mode === 'connections') {
    for (const o of conns) addConn(o);
    // combined содержит лучший вариант на дату, в т.ч. связки — берём оттуда связочные.
    for (const o of combined) if (o.transfers) addConn(o);
  } else {
    for (const p of direct) put(p.date, p.price, 'direct', { source: p.source });
    for (const o of combined) {
      if (o.transfers) addConn(o);
      else put(o.date, o.price, 'direct', { source: o.source, segments: o.segments || [] });
    }
    for (const o of conns) addConn(o);
  }

  const sorted = [...map.values()].sort((a, b) => a.price - b.price);
  const summary = summarize(sorted, origin, destination, from, to);
  let reason = null;
  if (!sorted.length) {
    if (mode === 'direct') reason = 'прямых рейсов по этому маршруту сейчас нет';
    else if (mode === 'connections') reason = 'площадка не отдаёт связки по этому маршруту';
    else reason = 'площадка не отдаёт вариантов по этому маршруту';
    if (data.stale) reason += `; данные устарели (${data.stale_hours} ч)`;
  }

  const value = {
    ok: true,
    map,
    summary,
    reason,
    source: data.source || (conns.length ? 'uniticket' : 'kv'),
    checked_at: data.generated_at || new Date().toISOString(),
  };
  cache.set(key, { at: Date.now(), value });
  return { ...value, cached: false };
}

/** Резервный путь: живой источник напрямую, минуя агрегирующий Worker. */
async function fetchPricesDirect({ origin, destination, from, to, mode, maxTransfers }) {
  const key = `${origin}>${destination}|${from}|${to}|${mode}|${maxTransfers}`;
  const map = new Map();
  const put = (date, price, kind, extra) => {
    if (!date || typeof price !== 'number') return;
    const prev = map.get(date);
    if (prev && prev.price <= price) return;
    map.set(date, { date, price, kind, ...extra });
  };

  if (mode === 'direct' || mode === 'both') {
    const direct = await fallbackDirect({ origin, destination, from, to });
    for (const d of direct) put(d.date, d.price, 'direct', { source: 'uniticket' });
  }
  if (mode === 'connections' || mode === 'both') {
    const conns = await fallbackConnections({ origin, destination, from, to });
    for (const o of conns) {
      put(o.date, o.price, 'connection', {
        source: o.source,
        hub: o.hub,
        hub_name: o.hub_name,
        transfer_count: 1,
        segments: o.segments || [],
        arrival_date: o.arrival_date,
        layover_days: o.layover_days,
      });
    }
  }

  const sorted = [...map.values()].sort((a, b) => a.price - b.price);
  const summary = summarize(sorted, origin, destination, from, to);
  let reason = null;
  if (!sorted.length) {
    if (mode === 'direct') reason = 'прямых рейсов по этому маршруту сейчас нет';
    else if (mode === 'connections') reason = 'площадка не отдаёт связки по этому маршруту';
    else reason = 'площадка не отдаёт вариантов по этому маршруту';
  }
  const value = {
    ok: true,
    map,
    summary,
    reason,
    source: 'uniticket (резерв)',
    checked_at: new Date().toISOString(),
    fallback: true,
  };
  cache.set(key, { at: Date.now(), value });
  return { ...value, cached: false };
}

export function summarize(rows, origin, destination, from, to) {
  if (!rows.length) {
    return {
      origin,
      destination,
      from,
      to,
      min_price: null,
      median_price: null,
      dates_found: 0,
      direct_dates: 0,
      connection_dates: 0,
      best: null,
    };
  }
  const prices = rows.map((r) => r.price).sort((a, b) => a - b);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[mid] : Math.round((prices[mid - 1] + prices[mid]) / 2);
  const best = rows[0];
  return {
    origin,
    destination,
    from,
    to,
    min_price: prices[0],
    max_price: prices[prices.length - 1],
    median_price: median,
    dates_found: rows.length,
    direct_dates: rows.filter((r) => r.kind === 'direct').length,
    connection_dates: rows.filter((r) => r.kind === 'connection').length,
    best,
  };
}

/** Поиск места по-русски: /api/places и /api/place. */
export async function searchPlaces(q) {
  const data = await getJson('/api/places', { q });
  return data.results || [];
}

export async function resolvePlace(q) {
  const data = await getJson('/api/place', { q });
  return data.result || null;
}

export function chartUrl(origin, destination, from, to) {
  const u = new URL('/chart.png', BASE);
  u.searchParams.set('origin', origin);
  u.searchParams.set('destination', destination);
  u.searchParams.set('from', from);
  u.searchParams.set('to', to);
  u.searchParams.set('transfers', '1');
  return u.toString();
}
