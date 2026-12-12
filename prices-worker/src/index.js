/**
 * «Стриж Авиабилеты» — сборщик цен + Mini App с календарём цен.
 *
 * Cloudflare Worker (strizh-prices):
 *   GET  /                     — Mini App: календарь цен в стиле Ozon Travel
 *   GET  /api/prices?origin=&destination=&from=&to=  — данные календаря (JSON)
 *   GET  /api/routes           — отслеживаемые маршруты
 *   GET  /api/health           — статус и состояние источников
 *   GET  /chart.png?...        — график (PNG), /chart.svg — запасной вариант
 *   POST /webhook              — Telegram-интерфейс ТОЛЬКО для СВОЕГО бота (секрет PRICE_BOT_TOKEN)
 *   cron 0 * * * *             — раз в час опрос цен и запись в KV (namespace PRICES)
 *
 * Важно: этот Worker не трогает живой бот @SakhalinTenderDesk2026Bot —
 * вебхук ставится только на токен из секрета PRICE_BOT_TOKEN.
 */

import { collectPrices, providerStatus, sourcesView } from './providers.js';
import { buildSummary } from './summary.js';
import { airlinesFor } from './airlines.js';
import { verifyInitData, describeUser } from './telegram.js';
import { miniAppHtml } from './miniapp.js';
import { buildLayout, layoutToSvg, layoutToPng } from './chart.js';
import { handlePlacesRoutes } from './places.js';
import { collectConnections } from './connections.js';
import { newKvState, safeKV, probeKV } from './kvguard.js';

const API = 'https://api.telegram.org';
const MONITOR_API_BASE = 'https://strizh-monitor.strizhavia.workers.dev';

const DEFAULT_ROUTES = [
  { origin: 'UFO', destination: 'SVO' },
  { origin: 'SVO', destination: 'UFO' },
  { origin: 'KHV', destination: 'SVO' },
  { origin: 'SVO', destination: 'KHV' },
  { origin: 'IKT', destination: 'SVO' },
  { origin: 'SVO', destination: 'IKT' },
  { origin: 'VVO', destination: 'SVO' },
  { origin: 'SVO', destination: 'VVO' },
  // Ближнее зарубежье и популярные зарубежные направления (страны СНГ, Турция, ОАЭ,
  // Таиланд, Малайзия, Индонезия). Коды IATA; для Таиланда HKT — Пхукет (Патонг).
  { origin: 'UFO', destination: 'ALA' }, { origin: 'ALA', destination: 'UFO' },
  { origin: 'UFO', destination: 'TBS' }, { origin: 'TBS', destination: 'UFO' },
  { origin: 'UFO', destination: 'EVN' }, { origin: 'EVN', destination: 'UFO' },
  { origin: 'UFO', destination: 'IST' }, { origin: 'IST', destination: 'UFO' },
  { origin: 'UFO', destination: 'DXB' }, { origin: 'DXB', destination: 'UFO' },
  { origin: 'UFO', destination: 'BKK' }, { origin: 'BKK', destination: 'UFO' },
  { origin: 'UFO', destination: 'HKT' }, { origin: 'HKT', destination: 'UFO' },
  { origin: 'UFO', destination: 'UTP' }, { origin: 'UTP', destination: 'UFO' },
  { origin: 'UFO', destination: 'KUL' }, { origin: 'KUL', destination: 'UFO' },
  { origin: 'UFO', destination: 'DPS' }, { origin: 'DPS', destination: 'UFO' },
];

const STALE_HOURS = 6;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    // KV — только ускоритель. Ошибки KV (дневные лимиты list/put) не должны
    // превращать ответ в 500: оборачиваем привязку в безопасный слой,
    // а данные в таком случае берём напрямую у живого источника.
    const kvState = newKvState();
    env = { ...env, PRICES: safeKV(env.PRICES, kvState), __kvState: kvState };

    try {
      if (p === '/' || p === '/index.html') {
        return new Response(miniAppHtml(env), {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
      if (p === '/api/health' || p === '/health') {
        await probeKV(kvState);
        const updatedAt = env.PRICES ? await env.PRICES.get('meta:updated') : null;
        return json({
          ok: true,
          service: 'strizh-prices',
          png: await pngSupport(),
          now: new Date().toISOString(),
          providers: providerStatus(env),
          routes: await getRoutes(env),
          updated_at: updatedAt,
          kv: kvState.kv,
          fallback: 'active',
          fallback_used: kvState.degraded,
          kv_errors: kvState.errors,
        });
      }
      if (p === '/api/refresh') {
        const origin = (url.searchParams.get('origin') || '').toUpperCase();
        const destination = (url.searchParams.get('destination') || '').toUpperCase();
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const [dFrom, dTo] = defaultPeriod();
        const routes = await getRoutes(env);
        const list = origin && destination
          ? [{ origin, destination }]
          : routes.slice(hourIndex(routes.length), hourIndex(routes.length) + 1);
        const results = [];
        for (const route of list) {
          results.push(await refreshRoute(env, route, from || dFrom, to || dTo));
        }
        if (env.PRICES) await env.PRICES.put('meta:updated', new Date().toISOString());
        return json({ ok: true, results });
      }
      if (p === '/api/places' || p === '/api/place') {
        return handlePlacesRoutes(request, url, env);
      }
      if (p === '/api/routes') {
        return json({ routes: await getRoutes(env) });
      }
      if (p === '/api/prices') {
        return json(await routeData(url, env));
      }
      if (p === '/api/summary') {
        const data = await routeData(url, env);
        return json({
          ok: true,
          summary: data.summary,
          sources: data.sources,
          sources_catalog: data.sources_catalog,
          generated_at: data.generated_at,
        });
      }
      if (p === '/api/sources') {
        return json({ ok: true, sources: sourcesView(env) });
      }
      if (p === '/api/watch' && request.method === 'POST') {
        return watch(request, env);
      }
      if (p === '/api/watch' && request.method === 'GET') {
        return json({ ok: true, hint: 'POST initData, origin, destination, from, to' });
      }
      if (p === '/api/telegram/verify') {
        let initData = url.searchParams.get('initData') || '';
        if (!initData && request.method === 'POST') {
          try { initData = (await request.json()).initData || ''; } catch { initData = ''; }
        }
        if (!initData) return json({ ok: false, reason: 'no_init_data', telegram: false });
        const res = await verifyInitData(initData, env.PRICE_BOT_TOKEN || '');
        const user = describeUser(res.user);
        return json({
          ok: !!res.ok,
          reason: res.reason || null,
          telegram: !!res.ok,
          user,
          auth_date: res.auth_date || null,
          start_param: res.start_param || null,
          token_set: !!env.PRICE_BOT_TOKEN,
        });
      }
      if (p === '/api/airlines') {
        const origin = (url.searchParams.get('origin') || '').toUpperCase();
        const destination = (url.searchParams.get('destination') || '').toUpperCase();
        return json({ ok: true, ...airlinesFor(origin, destination) });
      }
      if (p === '/chart.png' || p === '/chart.svg') {
        return chartResponse(url, env, p === '/chart.svg' ? 'svg' : 'png');
      }
      if (p === '/webhook' && request.method === 'POST') {
        return webhook(request, env);
      }
      return json({ ok: false, error: 'not found' }, 404);
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) }, 500);
    }
  },

  /** Раз в час: обновляем цены по отслеживаемым маршрутам. */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refreshAll(env));
  },
};

/** Проверка возможности отрисовать PNG прямо в Worker. */
async function pngSupport() {
  const out = { offscreen_canvas: typeof OffscreenCanvas };
  try {
    const layout = buildLayout([{ date: '2026-12-14', price: 12345 }], 'bars');
    const blob = await layoutToPng(layout);
    out.ok = !!blob;
    if (blob) out.bytes = blob.size;
    else out.error = 'layoutToPng вернул null';
  } catch (err) {
    out.ok = false;
    out.error = String((err && err.message) || err);
  }
  return out;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/* ───────────────────────────── KV ───────────────────────────── */

async function getRoutes(env) {
  if (!env.PRICES) return DEFAULT_ROUTES;
  const raw = await env.PRICES.get('routes');
  if (!raw) return DEFAULT_ROUTES;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return DEFAULT_ROUTES;
    // Объединяем с дефолтными: в KV мог остаться старый короткий список.
    const seen = new Set();
    const merged = [];
    for (const r of [...DEFAULT_ROUTES, ...parsed]) {
      const key = `${r.origin}-${r.destination}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    return merged;
  } catch {
    return DEFAULT_ROUTES;
  }
}

async function setRoutes(env, routes) {
  if (!env.PRICES) return;
  await env.PRICES.put('routes', JSON.stringify(routes));
}

/**
 * Данные храним ОДНИМ ключом на маршрут: `route:ORIGIN:DEST`.
 * Раньше был ключ на каждую дату (плюс отдельный на историю) — при 8 маршрутах
 * и 45 датах это ~700 записей за один обход, и дневной лимит KV (1000 put/сутки)
 * исчерпывался за несколько часов. Теперь один обход = 1 запись на маршрут.
 */
function routeKey(origin, destination) {
  return `route:${origin}:${destination}`;
}
function legacyPriceKey(origin, destination, date) {
  return `price:${origin}:${destination}:${date}`;
}
function legacyHistKey(origin, destination, date) {
  return `hist:${origin}:${destination}:${date}`;
}

/** Читает документ маршрута из KV (или null). */
/**
 * Старый формат (ключ на дату) проверяем ОДИН раз на аккаунт и запоминаем
 * результат в KV: на бесплатном тарифе у KV дневной лимит операций list(),
 * и без этого маркер лимит исчерпывается за часы, а цены падают в «демо».
 */
const LEGACY_SCAN_KEY = 'meta:legacy_scanned';

async function readRouteDoc(env, origin, destination) {
  if (!env.PRICES) return null;
  const raw = await env.PRICES.get(routeKey(origin, destination), 'json');
  if (raw && raw.prices && typeof raw.prices === 'object') return raw;
  return null;
}

/** Текущее значение + предыдущее + история последних замеров, всё в одном документе. */
async function savePrice(env, origin, destination, date, price, source, checkedAt) {
  if (!env.PRICES) return null;
  const doc = (await readRouteDoc(env, origin, destination)) || {
    origin,
    destination,
    prices: {},
  };
  const prev = doc.prices[date];
  const prevPrice = prev && typeof prev.price === 'number' ? prev.price : null;
  const history = Array.isArray(prev && prev.history) ? prev.history.slice() : [];
  history.push({ price, checked_at: checkedAt });
  while (history.length > 12) history.shift();
  doc.prices[date] = {
    origin,
    destination,
    date,
    price,
    prev_price: prevPrice,
    delta: prevPrice == null ? null : price - prevPrice,
    source,
    checked_at: checkedAt,
    history,
  };
  doc.updated_at = checkedAt;
  return doc.prices[date];
}

/** Сохраняет документ маршрута целиком: ОДИН put на маршрут. */
async function saveRouteDoc(env, origin, destination, doc) {
  if (!env.PRICES) return;
  await env.PRICES.put(routeKey(origin, destination), JSON.stringify(doc));
}

async function readPrices(env, origin, destination, from, to) {
  const out = [];
  if (!env.PRICES) return out;
  const doc = await readRouteDoc(env, origin, destination);
  if (doc) {
    for (const rec of Object.values(doc.prices || {})) {
      if (from && rec.date < from) continue;
      if (to && rec.date > to) continue;
      out.push(rec);
    }
  } else {
    // Старый формат (ключ на дату) — поддерживаем чтение, чтобы не терять данные.
    const scanned = await env.PRICES.get(LEGACY_SCAN_KEY);
    if (scanned) return out;
    await env.PRICES.put(LEGACY_SCAN_KEY, new Date().toISOString());
    const { keys } = await env.PRICES.list({ limit: 200 });
    for (const k of keys) {
      const rec = await env.PRICES.get(k.name, 'json');
      if (!rec) continue;
      if (from && rec.date < from) continue;
      if (to && rec.date > to) continue;
      const histRaw = await env.PRICES.get(legacyHistKey(origin, destination, rec.date), 'json');
      out.push({ ...rec, history: Array.isArray(histRaw) ? histRaw : [] });
    }
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  return out;
}

/* ───────────────────────── сбор и API ───────────────────────── */

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function defaultPeriod() {
  const now = new Date();
  const from = new Date(now.getTime() + 864e5);
  const to = new Date(now.getTime() + 45 * 864e5);
  return [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)];
}

async function refreshRoute(env, route, from, to) {
  const checkedAt = new Date().toISOString();
  const res = await collectPrices({
    origin: route.origin,
    destination: route.destination,
    from,
    to,
    env,
  });
  if (res.source === 'demo' && env.DEMO_PRICES !== '1') {
    return {
      route: `${route.origin}→${route.destination}`,
      source: res.source,
      saved: 0,
      ok: false,
      note: 'Демо-цены пропущены (реальные значения не перезаписаны).',
    };
  }
  const doc = (await readRouteDoc(env, route.origin, route.destination)) || {
    origin: route.origin,
    destination: route.destination,
    prices: {},
  };
  let saved = 0;
  for (const [date, price] of res.prices) {
    if (date < from || date > to) continue;
    const prev = doc.prices[date];
    const prevPrice = prev && typeof prev.price === 'number' ? prev.price : null;
    const history = Array.isArray(prev && prev.history) ? prev.history.slice() : [];
    history.push({ price, checked_at: checkedAt });
    while (history.length > 12) history.shift();
    doc.prices[date] = {
      origin: route.origin,
      destination: route.destination,
      date,
      price,
      prev_price: prevPrice,
      delta: prevPrice == null ? null : price - prevPrice,
      source: res.source,
      checked_at: checkedAt,
      history,
    };
    saved += 1;
  }
  doc.updated_at = checkedAt;
  await saveRouteDoc(env, route.origin, route.destination, doc);
  return {
    route: `${route.origin}→${route.destination}`,
    source: res.source,
    saved,
    ok: res.ok,
    note: res.note || undefined,
    errors: res.errors && res.errors.length ? res.errors : undefined,
  };
}

/** Смещение по маршрутам: чтобы уложиться в лимит подзапросов, за час обновляем часть маршрутов. */
function hourIndex(len) {
  if (!len) return 0;
  return new Date().getUTCHours() % len;
}

async function refreshAll(env) {
  const routes = await getRoutes(env);
  const [from, to] = defaultPeriod();
  const results = [];
  // За одну инвокацию берём 3 маршрута (лимит подзапросов Workers), остальные — на следующих часах.
  const batch = routes.slice(hourIndex(routes.length), hourIndex(routes.length) + 3);
  for (const route of batch) {
    try {
      results.push(await refreshRoute(env, route, from, to));
    } catch (err) {
      results.push({ route: `${route.origin}→${route.destination}`, error: String((err && err.message) || err) });
    }
  }
  if (env.PRICES) await env.PRICES.put('meta:updated', new Date().toISOString());
  return results;
}

/**
 * Объединяет прямые цены и варианты с пересадками: по каждой дате вылета
 * оставляем самый дешёвый вариант. Прямой рейс помечается segments.length === 1.
 */
function buildCombined(prices, connections) {
  const byDate = new Map();
  for (const p of prices || []) {
    const prev = byDate.get(p.date);
    if (!prev || p.price < prev.price) {
      byDate.set(p.date, {
        date: p.date,
        price: p.price,
        source: p.source,
        checked_at: p.checked_at,
        transfers: false,
        segments: [{ origin: p.origin, destination: p.destination, date: p.date, price: p.price }],
      });
    }
  }
  for (const o of (connections && connections.options) || []) {
    const prev = byDate.get(o.date);
    if (!prev || o.price < prev.price) {
      byDate.set(o.date, {
        date: o.date,
        price: o.price,
        source: o.source,
        checked_at: connections.checked_at,
        transfers: true,
        transfer_count: o.transfers || 1,
        hub: o.hub,
        hub_name: o.hub_name,
        hubs: o.hubs || (o.hub ? [o.hub] : []),
        layover_days: o.layover_days,
        transfer_date: o.transfer_date,
        arrival_date: o.arrival_date,
        segments: o.segments,
      });
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Полные данные по маршруту: цены, связки, объединённый календарь, итоговая сводка.
 * Параметры:
 *   origin, destination, from, to
 *   transfers=1      — «любой вариант» (прямые + пересадки)
 *   max_transfers=N  — глубина пересадок (1..3)
 *   max_layover=N    — максимум дней пересадки (1..3)
 *   round_trip=1     — добавить сводку «туда-обратно»
 */
async function routeData(url, env) {
  const origin = (url.searchParams.get('origin') || '').toUpperCase();
  const destination = (url.searchParams.get('destination') || '').toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  // transfers=0 — только прямые рейсы; transfers=1 — «любой вариант» (прямые + пересадки).
  const transfersParam = url.searchParams.get('transfers');
  const transfers = transfersParam === '1' || transfersParam === 'true';
  const maxTransfers = Math.min(3, Math.max(0, Number(url.searchParams.get('max_transfers') || 0) || 0));
  const maxLayover = Math.min(3, Math.max(1, Number(url.searchParams.get('max_layover') || 3) || 3));
  const roundTrip = url.searchParams.get('round_trip') === '1' || url.searchParams.get('round_trip') === 'true';
  const [defFrom, defTo] = defaultPeriod();

  if (!origin || !destination) {
    const routes = await getRoutes(env);
    const all = [];
    for (const r of routes) {
      const prices = await readPrices(env, r.origin, r.destination, from || defFrom, to || defTo);
      all.push({ route: `${r.origin}→${r.destination}`, origin: r.origin, destination: r.destination, prices });
    }
    return { ok: true, generated_at: new Date().toISOString(), source: 'kv', routes: all };
  }

  const periodFrom = from || defFrom;
  const periodTo = to || defTo;

  let prices = await readPrices(env, origin, destination, periodFrom, periodTo);
  // Если в KV нет свежих данных — берём цены напрямую у источника (без записи в KV),
  // чтобы поиск по любому месту работал сразу, а не после очередного часового обхода.
  const newestBefore = prices.reduce((a, p) => (a == null || p.checked_at > a.checked_at ? p.checked_at : a), null);
  const isStale = !newestBefore || Date.now() - Date.parse(newestBefore) > STALE_HOURS * 3600e3;
  let attempts = [];
  let usedLive = false;
  if (isStale) {
    try {
      const live = await collectPrices({ origin, destination, from: periodFrom, to: periodTo, env });
      attempts = (live && live.attempts) || [];
      if (live && live.source !== 'demo' && live.prices && live.prices.size) {
        const checkedAt = new Date().toISOString();
        const merged = [];
        const byDate = new Map(prices.map((p) => [p.date, p]));
        for (const [date, price] of live.prices) {
          if (date < periodFrom || date > periodTo) continue;
          const prev = byDate.get(date);
          const prevPrice = prev && typeof prev.price === 'number' ? prev.price : null;
          const history = Array.isArray(prev && prev.history) ? prev.history.slice() : [];
          history.push({ price, checked_at: checkedAt });
          while (history.length > 12) history.shift();
          merged.push({
            origin, destination, date, price,
            prev_price: prevPrice,
            delta: prevPrice == null ? null : price - prevPrice,
            source: live.source, checked_at: checkedAt, history,
          });
          byDate.set(date, merged[merged.length - 1]);
        }
        if (merged.length) {
          prices = merged;
          usedLive = true;
        }
      }
    } catch {
      /* не смогли получить живые данные — отдаём то, что есть в KV */
    }
  }
  const newest = prices.reduce((a, p) => (a == null || p.checked_at > a.checked_at ? p.checked_at : a), null);
  const stale = newest ? Date.now() - Date.parse(newest) > STALE_HOURS * 3600e3 : true;
  const sources = [...new Set(prices.map((p) => p.source))];
  if (sources.length === 1 && sources[0] === 'demo') {
    // Демо-значения никогда не показываем как реальные цены.
    prices = [];
    sources.length = 0;
  }

  // Связки ищем всегда, когда их явно попросили (transfers=1) либо когда прямых цен нет.
  const depth = transfers ? Math.max(1, maxTransfers) : 0;
  let connections = null;
  if (!prices.length || transfers) {
    try {
      const conn = await collectConnections({
        origin, destination,
        from: periodFrom, to: periodTo,
        env,
        maxTransfers: depth || 1,
        maxLayover,
      });
      connections = {
        ok: conn.ok,
        source: conn.source,
        options: conn.options || [],
        checked_at: conn.checked_at,
        errors: conn.errors || [],
        stats: conn.stats || null,
      };
    } catch (err) {
      connections = { ok: false, source: 'none', options: [], errors: [String((err && err.message) || err)], stats: null };
    }
  }

  // Объединённый список: по каждой дате — самый дешёвый вариант (прямой или с пересадкой).
  const combined = buildCombined(prices, connections);

  // Обратное направление — для сводки «туда-обратно».
  let reverse = null;
  if (roundTrip) {
    try {
      const revPrices = await pricesWithLiveFallback(env, destination, origin, periodFrom, periodTo);
      const revBest = revPrices.reduce((a, p) => (a == null || p.price < a.price ? p : a), null);
      const revMap = revPrices.map((p) => ({ date: p.date, price: p.price }));
      let revConn = null;
      if (!revBest) {
        const conn = await collectConnections({
          origin: destination, destination: origin,
          from: periodFrom, to: periodTo, env,
          maxTransfers: depth || 1, maxLayover,
        });
        revConn = conn.options || [];
      }
      const pairs = [];
      for (const p of combined) {
        for (const r of revMap) {
          if (r.date < p.date) continue;
          pairs.push({ outbound_date: p.date, outbound_price: p.price, return_date: r.date, return_price: r.price, total: p.price + r.price });
        }
      }
      if (revConn) {
        for (const o of revConn) {
          pairs.push({ outbound_date: o.date, outbound_price: o.price, return_date: o.arrival_date || o.date, return_price: o.price, total: o.price * 2 });
        }
      }
      pairs.sort((a, b) => a.total - b.total);
      reverse = {
        best: revBest ? { date: revBest.date, price: revBest.price } : (revConn.length ? { date: revConn[0].date, price: revConn[0].price } : null),
        prices: revMap,
        pairs: pairs.slice(0, 5),
      };
    } catch (err) {
      reverse = { best: null, prices: [], pairs: [], error: String((err && err.message) || err) };
    }
  }

  // Итоговая сводка — главный ответ приложения.
  const sourceRows = [];
  for (const a of attempts) {
    const detail = a.id === 'demo'
      ? 'демо-цены скрыты — интерфейс показывает только реальные предложения'
      : (a.detail || null);
    sourceRows.push({ id: a.id, label: a.label, status: a.status, offers: a.offers, detail });
  }
  if (connections && connections.options && connections.options.length) {
    sourceRows.push({ id: 'connections', label: 'Связки через хабы', status: 'ok', offers: connections.options.length, detail: null });
  }
  if (!sourceRows.length) {
    sourceRows.push({
      id: 'kv', label: 'Кеш воркера (KV)',
      status: prices.length ? 'ok' : 'empty',
      offers: prices.length,
      detail: prices.length ? 'данные из последнего обхода сборщика' : 'в кеше пока пусто',
    });
  }

  const updatedAt = newest || (connections && connections.checked_at) || null;
  const staleNow = updatedAt ? (Date.now() - Date.parse(updatedAt) > STALE_HOURS * 3600e3) : true;

  const summary = buildSummary({
    origin, destination, from: periodFrom, to: periodTo,
    prices, connections, reverse, sources: sourceRows,
    updatedAt, stale: staleNow, staleHours: STALE_HOURS,
  });

  return {
    transfers,
    max_transfers: depth,
    max_layover: maxLayover,
    round_trip: roundTrip,
    connections,
    combined,
    summary,
    sources: sourceRows,
    sources_catalog: sourcesView(env),
    ok: true,
    origin,
    destination,
    from: periodFrom,
    to: periodTo,
    source: sources.join(',') || (connections && connections.options && connections.options.length
      ? `связки (${connections.options.length})`
      : 'нет данных'),
    // Честно показываем, откуда цифры: из кеша KV или напрямую у живого источника.
    data_source: (usedLive || (!prices.length && connections && (connections.options || []).length))
      ? 'live'
      : 'kv',
    generated_at: updatedAt,
    stale: staleNow,
    stale_hours: STALE_HOURS,
    prices,
  };
}


/**
 * Цены с запасным путём: сначала KV, если там пусто или устарело — берём напрямую
 * у источника (без записи в KV), чтобы график и календарь работали сразу.
 */
async function pricesWithLiveFallback(env, origin, destination, from, to) {
  let prices = await readPrices(env, origin, destination, from, to);
  const newest = prices.reduce((a, p) => (a == null || p.checked_at > a.checked_at ? p.checked_at : a), null);
  const stale = !newest || Date.now() - Date.parse(newest) > STALE_HOURS * 3600e3;
  if (!stale) return prices;
  try {
    const live = await collectPrices({ origin, destination, from, to, env });
    if (!live || live.source === 'demo' || !live.prices || !live.prices.size) return prices;
    const checkedAt = new Date().toISOString();
    const byDate = new Map(prices.map((p) => [p.date, p]));
    const merged = [];
    for (const [date, price] of live.prices) {
      if (date < from || date > to) continue;
      const prev = byDate.get(date);
      const prevPrice = prev && typeof prev.price === 'number' ? prev.price : null;
      const history = Array.isArray(prev && prev.history) ? prev.history.slice() : [];
      history.push({ price, checked_at: checkedAt });
      while (history.length > 12) history.shift();
      merged.push({
        origin, destination, date, price,
        prev_price: prevPrice,
        delta: prevPrice == null ? null : price - prevPrice,
        source: live.source, checked_at: checkedAt, history,
      });
      byDate.set(date, merged[merged.length - 1]);
    }
    if (merged.length) prices = merged;
  } catch {
    /* источник недоступен — отдаём то, что есть в KV */
  }
  return prices;
}

/* ───────────────────────────── график ───────────────────────── */

async function chartResponse(url, env, kind) {
  const origin = (url.searchParams.get('origin') || 'UFO').toUpperCase();
  const destination = (url.searchParams.get('destination') || 'SVO').toUpperCase();
  const [defFrom, defTo] = defaultPeriod();
  const from = url.searchParams.get('from') || defFrom;
  const to = url.searchParams.get('to') || defTo;
  const mode = url.searchParams.get('mode') || 'both';

  const transfers = url.searchParams.get('transfers') === '1' || url.searchParams.get('transfers') === 'true';
  let prices = await pricesWithLiveFallback(env, origin, destination, from, to);
  if (transfers || !prices.length) {
    try {
      const conn = await collectConnections({ origin, destination, from, to, env });
      const combined = buildCombined(prices, conn);
      if (combined.length) prices = combined;
    } catch {
      /* связки недоступны — показываем прямые */
    }
  }
  if (!prices.length) {
    return new Response(kind === 'svg'
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="80"><rect width="100%" height="100%" fill="#f4f5f7"/><text x="16" y="46" font-size="14" fill="#6b7280">Нет данных. Запустите обновление цен.</text></svg>'
      : 'Нет данных. Запустите обновление цен.',
      { status: 200, headers: { 'content-type': kind === 'svg' ? 'image/svg+xml' : 'text/plain; charset=utf-8' } });
  }

  const layout = buildLayout(prices, mode);
  if (kind === 'svg') {
    return new Response(layoutToSvg(layout), {
      headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  try {
    const blob = await layoutToPng(layout);
    if (blob) {
      return new Response(blob, {
        headers: { 'content-type': 'image/png', 'cache-control': 'no-store' },
      });
    }
  } catch {
    /* fallthrough к SVG */
  }
  return new Response(layoutToSvg(layout), {
    headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
  });
}

/* ───────────────────────────── Telegram ───────────────────────── */

/**
 * Telegram-интерфейс. Работает ТОЛЬКО с секретом PRICE_BOT_TOKEN —
 * это наш собственный бот, созданный через @BotFather.
 * Токен живого бота (@SakhalinTenderDesk2026Bot) сюда не попадает.
 */
/**
 * Подписка из Mini App: проверяем подпись initData и передаём заявку монитору,
 * который владеет подписками ( Durable Object ).
 */
async function watch(request, env) {
  const body = await request.json().catch(() => null);
  if (!body || !body.initData) {
    return json({ ok: false, error: 'no_init_data' }, 400);
  }
  const payload = JSON.stringify({
    initData: body.initData,
    origin: body.origin,
    destination: body.destination,
    origin_name: body.origin_name || null,
    destination_name: body.destination_name || null,
    from: body.from,
    to: body.to,
    mode: body.mode || 'both',
    max_transfers: body.max_transfers || 1,
    threshold: body.threshold === undefined ? null : body.threshold,
  });
  // Внутри одного аккаунта Cloudflare обычный fetch на workers.dev запрещён (1042),
  // поэтому обращаемся к монитору через service binding.
  const req = () => new Request('https://strizh-monitor/api/watch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload,
  });
  const res = env.MONITOR
    ? await env.MONITOR.fetch(req())
    : await fetch(`${MONITOR_API_BASE}/api/watch`, req());
  const raw = await res.text().catch(() => '');
  let data;
  try { data = JSON.parse(raw); } catch { data = { ok: false, error: 'bad response', status: res.status, body: raw.slice(0, 200) }; }
  return json(data, res.ok ? 200 : (res.status || 400));
}

async function webhook(request, env) {
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  if (!env.PRICE_BOT_TOKEN) {
    return json({ ok: false, error: 'PRICE_BOT_TOKEN не задан — Telegram-интерфейс выключен' }, 200);
  }
  const update = await request.json().catch(() => null);
  if (!update) return json({ ok: false, error: 'bad json' }, 400);
  const message = update.message;
  if (!message || !message.chat) return json({ ok: true, handled: 'ignored' });

  const text = (message.text || '').trim();
  const chatId = message.chat.id;

  if (text.startsWith('/start')) {
    await sendMessage(env, chatId,
      'Стриж Авиабилеты — календарь цен.\n' +
      '/chart 2026-12-20 2026-12-31 UFO SVO — график по маршруту\n' +
      '/prices UFO SVO — текущие цены текстом\n' +
      'Mini App: ' + (env.PUBLIC_URL || request.headers.get('host') || '') );
    return json({ ok: true, handled: 'start' });
  }

  if (text.startsWith('/chart')) {
    const args = text.split(/\s+/).slice(1);
    const { from, to, origin, destination } = parseChartArgs(args);
    const prices = await readPrices(env, origin, destination, from, to);
    if (!prices.length) {
      await sendMessage(env, chatId, 'Пока нет замеров по этому маршруту. Подождите обновления сборщика.');
      return json({ ok: true, handled: 'chart-empty' });
    }
    const layout = buildLayout(prices, 'both');
    const blob = await layoutToPng(layout).catch(() => null);
    const caption = buildCaption(prices, origin, destination);
    if (blob) {
      await sendPhoto(env, chatId, blob, caption);
    } else {
      await sendDocument(env, chatId, new Blob([layoutToSvg(layout)], { type: 'image/svg+xml' }), 'chart.svg', caption);
    }
    return json({ ok: true, handled: 'chart' });
  }

  if (text.startsWith('/prices')) {
    const args = text.split(/\s+/).slice(1);
    const origin = (args[0] || 'UFO').toUpperCase();
    const destination = (args[1] || 'SVO').toUpperCase();
    const prices = await readPrices(env, origin, destination, ...defaultPeriod());
    const lines = prices.slice(0, 20).map((p) => `${p.date} — ${p.price} ₽${p.delta ? ` (${p.delta > 0 ? '+' : ''}${p.delta})` : ''}`);
    await sendMessage(env, chatId, `${origin} → ${destination}\n${lines.join('\n') || 'нет данных'}`);
    return json({ ok: true, handled: 'prices' });
  }

  return json({ ok: true, handled: 'acknowledged' });
}

function parseChartArgs(args) {
  const [defFrom, defTo] = defaultPeriod();
  const codes = args.filter((a) => /^[A-Z]{3}$/i.test(a)).map((a) => a.toUpperCase());
  const dates = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const origin = codes[0] || 'UFO';
  const destination = codes[1] || 'SVO';
  const from = dates[0] || defFrom;
  const to = dates[1] || dates[0] || defTo;
  return { from, to, origin, destination };
}

function buildCaption(prices, origin, destination) {
  const best = prices.reduce((a, p) => (a == null || p.price < a.price ? p : a), null);
  const newest = prices.reduce((a, p) => (a == null || p.checked_at > a.checked_at ? p.checked_at : a), null);
  const when = newest ? new Date(newest).toLocaleString('ru-RU') : '—';
  return `${origin} → ${destination}\nЛучшая дата: ${best.date} — ${best.price} ₽\nОбновлено: ${when}\nИсточник: ${best.source}`;
}

async function sendMessage(env, chatId, text) {
  if (!env.PRICE_BOT_TOKEN) return false;
  const resp = await fetch(`${API}/bot${env.PRICE_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  return resp.ok;
}

async function sendPhoto(env, chatId, blob, caption) {
  if (!env.PRICE_BOT_TOKEN) return false;
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption || '');
  form.append('photo', blob, 'chart.png');
  const resp = await fetch(`${API}/bot${env.PRICE_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form });
  return resp.ok;
}

async function sendDocument(env, chatId, blob, filename, caption) {
  if (!env.PRICE_BOT_TOKEN) return false;
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption || '');
  form.append('document', blob, filename);
  const resp = await fetch(`${API}/bot${env.PRICE_BOT_TOKEN}/sendDocument`, { method: 'POST', body: form });
  return resp.ok;
}
