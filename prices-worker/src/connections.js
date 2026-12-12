/**
 * Цены с пересадками для «Стриж Авиабилеты».
 *
 * Логика: ищем маршрут через хабы:
 *   origin → HUB1 (→ HUB2 …) → destination.
 * Глубина пересадок задаётся параметром maxTransfers (1 = одна пересадка,
 * 2 = две, 3 = три). Максимальная длительность пересадки — maxLayover (в днях).
 * Цены берём из UniTicket/Авиакассы (ключ не нужен) тем же эндпоинтом календаря.
 *
 * Кеш: KV-ключ `seg:<A>:<B>` — цены одного сегмента (пара аэропортов),
 * TTL ~12 часов (expirationTtl). Один ключ на пару аэропортов, как и
 * `route:<ORIGIN>:<DEST>` в основном коде — дневной лимит записи KV не расходуется зря.
 */

import { aviakassaCalendar, akAirport } from './providers.js';

/** Хабы: Азия/Таиланд, ЮВА, Ближний Восток, Турция, Россия. */
export const HUBS = [
  'HKT', 'BKK', 'DMK', 'USM', 'CNX', 'KBV',   // Таиланд
  'KUL', 'DPS', 'SIN', 'CGK', 'HAN', 'SGN',   // ЮВА
  'IST', 'DXB', 'AUH',                       // Турция, ОАЭ
  'SVO',                                     // Москва (транзит по России)
];

/** Хабы, через которые имеет смысл делать вторую пересадку. */
export const DEEP_HUBS = ['SVO', 'HKT', 'BKK', 'KUL', 'IST', 'DXB'];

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
const MAX_HUBS_LEVEL1 = 10;  // сколько хабов проверяем на первом шаге
const MAX_HUBS_DEEP = 4;     // сколько продолжений держим на глубоких шагах
const MAX_FETCH = 40;        // предохранитель на число сегмент-запросов за вызов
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
async function segmentPrices(env, a, b, from, to, budget) {
  const cached = await readSeg(env, a, b);
  if (cached && Object.keys(cached).length) return cached;
  if (budget && budget.left <= 0) return {};
  if (budget) budget.left -= 1;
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
 * @param {number} maxTransfers сколько пересадок допустимо (1..3)
 * @param {number} maxLayover   максимум дней пересадки (1..3)
 * @returns {{ok:boolean, source:string, options:Array, errors:string[], checked_at:string,
 *            stats:{hubs_used:string[], hubs_tested:number, segments_fetched:number, truncated:boolean}}}
 */
export async function collectConnections({
  origin, destination, from, to, env,
  maxTransfers = 1, maxLayover = 3,
}) {
  const errors = [];
  const checkedAt = new Date().toISOString();
  const o = akAirport(origin);
  const d = akAirport(destination);
  const depth = Math.min(3, Math.max(1, Number(maxTransfers) || 1));
  const layoverMax = Math.min(3, Math.max(1, Number(maxLayover) || 3));
  const budget = { left: MAX_FETCH };
  const hubsTested = new Set();

  if (!o || !d || o === d) {
    return {
      ok: false, source: 'none', options: [], errors: ['некорректный маршрут'],
      checked_at: checkedAt,
      stats: { hubs_used: [], hubs_tested: 0, segments_fetched: 0, truncated: false },
    };
  }

  const allHubs = HUBS.filter((h) => h !== o && h !== d);
  // paths: [{ path: [код, …], entries: Map(дата_вылета → {price, arrival, segs:[…]}) }]
  let paths = [{ path: [o], entries: new Map() }];

  // Шагов столько же, сколько пересадок + 1 (последний шаг — в destination).
  for (let step = 1; step <= depth + 1; step++) {
    const isLast = step === depth + 1;
    // Конечные точки шага: на последнем шаге — destination, иначе — хабы.
    const targetsFor = (path) => {
      if (isLast) return [d];
      const base = step === 1 ? allHubs : DEEP_HUBS;
      return base.filter((h) => !path.path.includes(h)).slice(0, step === 1 ? MAX_HUBS_LEVEL1 : MAX_HUBS_DEEP);
    };

    const next = [];
    for (const p of paths) {
      const targets = targetsFor(p);
      if (!targets.length) continue;
      const seg2To = addDays(to, layoverMax * depth);
      const segs = await Promise.all(targets.map(async (target) => {
        try {
          if (!isLast) hubsTested.add(target);
          const prices = await segmentPrices(env, p.path[p.path.length - 1], target, from, seg2To, budget);
          return { target, prices };
        } catch (err) {
          errors.push(`${p.path[p.path.length - 1]}→${target}: ${err && err.message ? err.message : String(err)}`);
          return { target, prices: {} };
        }
      }));

      for (const { target, prices } of segs) {
        const entries = new Map();
        const prevEntries = p.entries.size
          ? p.entries
          : new Map([[from, { price: 0, arrival: null, segs: [], base: true }]]);
        for (const [date1, e1] of prevEntries) {
          for (const [date2, price2] of Object.entries(prices || {})) {
            if (date2 < from || date2 > to) continue;
            if (e1.base) {
              // Первый сегмент: дата вылета — любая в периоде, без пересадки.
            } else {
              const lay = daysBetween(e1.arrival, date2);
              if (lay < LAYOVER_MIN || lay > layoverMax) continue;
            }
            const total = e1.price + price2;
            // Ключ варианта — дата вылета первого сегмента.
            const key = e1.base ? date2 : date1;
            const prev = entries.get(key);
            if (!prev || total < prev.price) {
              entries.set(key, {
                price: total,
                arrival: date2,
                segs: [...e1.segs, { origin: p.path[p.path.length - 1], destination: target, date: date2, price: price2 }],
              });
            }
          }
        }
        if (entries.size) next.push({ path: [...p.path, target], entries });
      }
    }
    paths = next;
    if (!paths.length) break;
  }

  // Собираем итоговые варианты.
  const options = [];
  for (const p of paths) {
    for (const [date, e] of p.entries) {
      if (date < from || date > to) continue;
      const hubs = p.path.slice(1, -1);
      const layoverDays = e.segs.length ? daysBetween(e.segs[0].date, e.segs[e.segs.length - 1].date) : 0;
      options.push({
        date,
        departure_date: date,
        transfer_date: e.segs.length ? e.segs[e.segs.length - 1].date : date,
        arrival_date: e.arrival,
        layover_days: layoverDays,
        transfers: Math.max(0, e.segs.length - 1),
        hub: hubs[0] || '',
        hub_name: hubs.map((h) => HUB_NAMES[h] || h).join(' + '),
        hubs,
        price: e.price,
        source: 'uniticket',
        segments: e.segs,
        segment_list: e.segs,
      });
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

  const hubsUsed = [...new Set(byDate.flatMap((x) => x.hubs || []))];

  return {
    ok: byDate.length > 0,
    source: byDate.length ? 'uniticket' : 'none',
    options: byDate.slice(0, MAX_OPTIONS),
    errors,
    checked_at: checkedAt,
    stats: {
      hubs_used: hubsUsed,
      hubs_tested: hubsTested.size,
      segments_fetched: MAX_FETCH - budget.left,
      truncated: budget.left <= 0,
      depth,
      max_layover: layoverMax,
    },
  };
}
