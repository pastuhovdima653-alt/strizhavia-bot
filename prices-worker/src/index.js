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

import { collectPrices, providerStatus } from './providers.js';
import { miniAppHtml } from './miniapp.js';
import { buildLayout, layoutToSvg, layoutToPng } from './chart.js';
import { handlePlacesRoutes } from './places.js';

const API = 'https://api.telegram.org';

const DEFAULT_ROUTES = [
  { origin: 'UFO', destination: 'SVO' },
  { origin: 'SVO', destination: 'UFO' },
  { origin: 'KHV', destination: 'SVO' },
  { origin: 'SVO', destination: 'KHV' },
  { origin: 'IKT', destination: 'SVO' },
  { origin: 'SVO', destination: 'IKT' },
  { origin: 'VVO', destination: 'SVO' },
  { origin: 'SVO', destination: 'VVO' },
];

const STALE_HOURS = 6;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    try {
      if (p === '/' || p === '/index.html') {
        return new Response(miniAppHtml(env), {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
      if (p === '/api/health') {
        return json({
          ok: true,
          service: 'strizh-prices',
          png: await pngSupport(),
          now: new Date().toISOString(),
          providers: providerStatus(env),
          routes: await getRoutes(env),
          updated_at: env.PRICES ? await env.PRICES.get('meta:updated') : null,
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
      if (p === '/api/routes') {
        return json({ routes: await getRoutes(env) });
      }
      if (p === '/api/prices') {
        return json(await apiPrices(url, env));
      }
      if (p === '/api/places' || p === '/api/place') {
        const resp = await handlePlacesRoutes(request, url, env);
        if (resp) return resp;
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
    return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_ROUTES;
  } catch {
    return DEFAULT_ROUTES;
  }
}

async function setRoutes(env, routes) {
  if (!env.PRICES) return;
  await env.PRICES.put('routes', JSON.stringify(routes));
}

function priceKey(origin, destination, date) {
  return `price:${origin}:${destination}:${date}`;
}
function histKey(origin, destination, date) {
  return `hist:${origin}:${destination}:${date}`;
}

/** Текущее значение + предыдущее + история последних замеров. */
async function savePrice(env, origin, destination, date, price, source, checkedAt) {
  if (!env.PRICES) return null;
  const prevRaw = await env.PRICES.get(priceKey(origin, destination, date), 'json');
  const prevPrice = prevRaw && typeof prevRaw.price === 'number' ? prevRaw.price : null;
  const record = {
    origin,
    destination,
    date,
    price,
    prev_price: prevPrice,
    delta: prevPrice == null ? null : price - prevPrice,
    source,
    checked_at: checkedAt,
  };
  await env.PRICES.put(priceKey(origin, destination, date), JSON.stringify(record));

  const histRaw = await env.PRICES.get(histKey(origin, destination, date), 'json');
  const hist = Array.isArray(histRaw) ? histRaw : [];
  hist.push({ price, checked_at: checkedAt });
  while (hist.length > 12) hist.shift();
  await env.PRICES.put(histKey(origin, destination, date), JSON.stringify(hist));
  return record;
}

async function readPrices(env, origin, destination, from, to) {
  const out = [];
  if (!env.PRICES) return out;
  const { keys } = await env.PRICES.list({ prefix: `price:${origin}:${destination}:` });
  for (const k of keys) {
    const rec = await env.PRICES.get(k.name, 'json');
    if (!rec) continue;
    if (from && rec.date < from) continue;
    if (to && rec.date > to) continue;
    const histRaw = await env.PRICES.get(histKey(origin, destination, rec.date), 'json');
    out.push({ ...rec, history: Array.isArray(histRaw) ? histRaw : [] });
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
  let saved = 0;
  // Демо-цены не затирают реальные данные: пишем их только если явно разрешено (DEMO_PRICES=1).
  if (res.source === 'demo' && env.DEMO_PRICES !== '1') {
    return {
      route: `${route.origin}→${route.destination}`,
      source: res.source,
      saved: 0,
      ok: false,
      note: 'Демо-цены пропущены (реальные значения не перезаписаны). Задайте TRAVELPAYOUTS_TOKEN, чтобы собирать настоящие цены; DEMO_PRICES=1 — разрешить демо.',
    };
  }
  for (const [date, price] of res.prices) {
    if (date < from || date > to) continue;
    await savePrice(env, route.origin, route.destination, date, price, res.source, checkedAt);
    saved += 1;
  }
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

async function apiPrices(url, env) {
  const origin = (url.searchParams.get('origin') || '').toUpperCase();
  const destination = (url.searchParams.get('destination') || '').toUpperCase();
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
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

  const prices = await readPrices(env, origin, destination, from || defFrom, to || defTo);
  const newest = prices.reduce((a, p) => (a == null || p.checked_at > a.checked_at ? p.checked_at : a), null);
  const stale = newest ? Date.now() - Date.parse(newest) > STALE_HOURS * 3600e3 : true;
  const sources = [...new Set(prices.map((p) => p.source))];
  return {
    ok: true,
    origin,
    destination,
    from: from || defFrom,
    to: to || defTo,
    source: sources.join(',') || 'нет данных',
    generated_at: newest,
    stale,
    stale_hours: STALE_HOURS,
    prices,
  };
}

/* ───────────────────────────── график ───────────────────────── */

async function chartResponse(url, env, kind) {
  const origin = (url.searchParams.get('origin') || 'UFO').toUpperCase();
  const destination = (url.searchParams.get('destination') || 'SVO').toUpperCase();
  const [defFrom, defTo] = defaultPeriod();
  const from = url.searchParams.get('from') || defFrom;
  const to = url.searchParams.get('to') || defTo;
  const mode = url.searchParams.get('mode') || 'both';

  const prices = await readPrices(env, origin, destination, from, to);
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
