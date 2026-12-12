/**
 * Цены с пересадками для «Стриж Авиабилеты».
 *
 * Логика: если прямого рейса (или его цены) нет, ищем маршрут через хаб:
 *   origin → HUB (сегмент 1) + HUB → destination (сегмент 2).
 * Цены берём из Авиакассы (ключ не нужен) тем же эндпоинтом календаря.
 *
 * Кеш: KV-ключ `seg:<A>:<B>` — цены одного сегмента (пара аэропортов),
 * TTL ~12 часов (expirationTtl). Один ключ на пару аэропортов, как и
 * `route:<ORIGIN>:<DEST>` в основном коде — дневной лимит записи KV не расходуется зря.
 *
 * Пересадка считается в пределах 1–3 дней: вылет из origin день D1,
 * вылет из хаба день D2 (D2 = D1+1 … D1+3).
 */

import { aviakassaCalendar, akAirport } from './providers.js';

/** Хабы: Азия/Таиланд, ЮВА, Ближний Восток, Турция, Россия. */
export const HUBS = [
  'HKT', 'BKK', 'DMK', 'USM', 'CNX', 'KBV',   // Таиланд
  'KUL', 'DPS', 'SIN', 'CGK', 'HAN', 'SGN',   // ЮВА
  'IST', 'DXB', 'AUH',                       // Турция, ОАЭ
  'SVO',                                     // Москва (транзит по России)
];

/** Человеческие названия хабов. */
export const HUB_NAMES = {
  HKT: 'Пхукет', BKK: 'Бангкок (Сукхумпарана)', DMK: 'Бангкок (Дон Муанг)',
  USM: 'Самуи', CNX: 'Чиангмай', KBV: 'Краби',
  KUL: 'Куала-Лумпур', DPS: 'Денпасар (Бали)', SIN: 'Сингапур',
  CGK: 'Джакарта', HAN: 'Ханой', SGN: 'Хошимин',
  IST: 'Стамбул', DXB: 'Дубай', AUH: 'Абу-Даби', SVO: 'Москва',
};

const SEG_TTL = 12 * 3600;   // 12 часов
const LAYOVER_MIN = 1;
const LAYOVER_MAX = 3;
const MAX_HUBS = 12;         // сколько хабов успеваем проверить за раз
const MAX_OPTIONS = 30;      // сколько вариантов отдаём наружу

function segKey(a, b) {
  return `seg:${a}:${b}`;
}

/** Читает из KV цены сегмента; null если нет или устарело. */
async function readSeg(env, a, b) {
  if (!env.PRICES) return null;
  const raw = await env.PRICES.get(segKey(a, b), 'json');
  if (!raw || !raw.prices || typeof raw.prices !== 'object') return null;
  const age = Date.now() - Date.parse(raw.fetched_at || 0);
  if (!Number.isFinite(age) || age > SEG_TTL * 1000) return null;
  return raw.prices;
}

/** Пишет цены сегмента в KV с TTL 12 ч. */
async function writeSeg(env, a, b, prices) {
  if (!env.PRICES) return;
  const doc = JSON.stringify({ prices, fetched_at: new Date().toISOString() });
  try {
    await env.PRICES.put(segKey(a, b), doc, { expirationTtl: SEG_TTL });
  } catch {
    try { await env.PRICES.put(segKey(a, b), doc); } catch { /* лимит KV — не критично */ }
  }
}

/** Цены сегмента a→b за период, с кешем в KV. */
async function segmentPrices(env, a, b, from, to) {
  const cached = await readSeg(env, a, b);
  if (cached && Object.keys(cached).length) return cached;
  const map = await aviakassaCalendar({ origin: a, destination: b, from, to });
  const prices = {};
  for (const [date, price] of map) prices[date] = price;
  if (Object.keys(prices).length) await writeSeg(env, a, b, prices);
  return prices;
}

function daysBetween(a, b) {
  const d1 = Date.parse(`${a}T00:00:00Z`);
  const d2 = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(d1) || !Number.isFinite(d2)) return 99;
  return Math.round((d2 - d1) / 864e5);
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Собирает варианты с пересадками.
 * @returns {{ok:boolean, source:string, options:Array, errors:string[], checked_at:string}}
 */
export async function collectConnections({ origin, destination, from, to, env }) {
  const errors = [];
  const checkedAt = new Date().toISOString();
  const o = akAirport(origin);
  const d = akAirport(destination);
  if (!o || !d || o === d) {
    return { ok: false, source: 'none', options: [], errors: ['некорректный маршрут'], checked_at: checkedAt };
  }

  // Кандидаты-хабы: исключаем начало/конец, ограничиваем число.
  const hubs = HUBS.filter((h) => h !== o && h !== d).slice(0, MAX_HUBS);

  // Этап 1: есть ли вообще UTP→хаб (данные есть не у всех).
  const firstSegs = new Map();
  await Promise.all(hubs.map(async (hub) => {
    try {
      const prices = await segmentPrices(env, o, hub, from, to);
      if (prices && Object.keys(prices).length) firstSegs.set(hub, prices);
    } catch (err) {
      errors.push(`${o}→${hub}: ${err && err.message ? err.message : String(err)}`);
    }
  }));

  if (!firstSegs.size) {
    errors.push(`нет сегментов ${o}→хаб с ценами`);
    return { ok: false, source: 'none', options: [], errors, checked_at: checkedAt };
  }

  // Этап 2: хаб→destination. Даты нужны до +3 дня (пересадка до 3 дней).
  const seg2To = addDays(to, LAYOVER_MAX);
  const secondSegs = new Map();
  await Promise.all([...firstSegs.keys()].map(async (hub) => {
    try {
      const prices = await segmentPrices(env, hub, d, from, seg2To);
      if (prices && Object.keys(prices).length) secondSegs.set(hub, prices);
    } catch (err) {
      errors.push(`${hub}→${d}: ${err && err.message ? err.message : String(err)}`);
    }
  }));

  // Этап 3: комбинируем.
  const options = [];
  for (const [hub, p1] of firstSegs) {
    const p2 = secondSegs.get(hub);
    if (!p2) continue;
    for (const [date1, price1] of Object.entries(p1)) {
      if (date1 < from || date1 > to) continue;
      for (const [date2, price2] of Object.entries(p2)) {
        const lay = daysBetween(date1, date2);
        if (lay < LAYOVER_MIN || lay > LAYOVER_MAX) continue;
        options.push({
          date: date1,          // дата вылета из origin
          departure_date: date1,
          transfer_date: date2, // дата вылета из хаба
          arrival_date: date2,  // прибытие в destination (вылет из хаба в тот же день)
          layover_days: lay,
          hub,
          hub_name: HUB_NAMES[hub] || hub,
          price: price1 + price2,
          source: 'aviakassa',
          segments: [
            { origin: o, destination: hub, date: date1, price: price1 },
            { origin: hub, destination: d, date: date2, price: price2 },
          ],
        });
      }
    }
  }

  options.sort((a, b) => (a.price - b.price) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // Оставляем лучший вариант на каждую дату вылета.
  const seen = new Set();
  const byDate = [];
  for (const o2 of options) {
    if (seen.has(o2.date)) continue;
    seen.add(o2.date);
    byDate.push(o2);
  }

  return {
    ok: options.length > 0,
    source: options.length ? 'aviakassa' : 'none',
    options: byDate.slice(0, MAX_OPTIONS),
    errors,
    checked_at: checkedAt,
  };
}
