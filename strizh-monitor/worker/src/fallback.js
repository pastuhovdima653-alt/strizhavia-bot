// Резервный живой источник цен: Авиакасса (тот же, что использует strizh-prices).
//
// Нужен потому, что у Worker strizh-prices своё хранилище KV может исчерпать
// дневной лимит (list/put), и /api/prices начинает отдавать ошибку. Монитор
// тогда не должен молчать: он сам идёт в живой источник за ценами по нужному
// маршруту и периоду. Ничего не выдумывается — берём реальные ответы.
//
// Мягкая нагрузка: календарь цен кешируется на несколько минут, хабы
// перебираются ограниченным списком, между запросами — небольшая пауза.

const AK_CALENDAR = 'https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories';

const AIRPORT_ALIASES = { UFO: 'UUS', YXE: 'UUS' };
const akAirport = (code) => AIRPORT_ALIASES[String(code || '').toUpperCase()] || String(code || '').toUpperCase();

// Хабы для одной пересадки — те же, что у основного Worker.
const HUBS = ['HKT', 'BKK', 'SIN', 'KUL', 'SVO', 'IST', 'DXB', 'DPS'];
const HUB_NAMES = {
  HKT: 'Пхукет', BKK: 'Бангкок (Сукхумпарана)', SIN: 'Сингапур', KUL: 'Куала-Лумпур',
  SVO: 'Москва', IST: 'Стамбул', DXB: 'Дубай', DPS: 'Денпасар (Бали)',
};
const LAYOVER_MIN = 1;
const LAYOVER_MAX = 3;
const MAX_FETCH = 24;

const cache = new Map();
const TTL_MS = 5 * 60 * 1000;

export function resetFallbackCache() {
  cache.clear();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}

/** Календарь цен Авиакассы: Map<дата, цена>. */
async function calendar(origin, destination, from, to) {
  const key = `${akAirport(origin)}>${akAirport(destination)}|${from}|${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.map;
  const url = new URL(AK_CALENDAR);
  url.searchParams.set('calendar_date_start', from);
  url.searchParams.set('calendar_date_end', to);
  url.searchParams.set('departure_airport_iata_code', akAirport(origin));
  url.searchParams.set('arrival_airport_iata_code', akAirport(destination));
  const res = await fetch(url.toString(), { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Авиакасса ${res.status}`);
  const data = await res.json().catch(() => null);
  const map = new Map();
  const groups = (data && data.data) || {};
  for (const bucket of Object.values(groups)) {
    for (const it of bucket || []) {
      const date = String(it && it.date ? it.date : '').slice(0, 10);
      const price = Math.round(Number(it && it.price));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(price) || price <= 0) continue;
      const prev = map.get(date);
      if (prev === undefined || price < prev) map.set(date, price);
    }
  }
  cache.set(key, { at: Date.now(), map });
  return map;
}

/** Прямые рейсы: [{ date, price }] */
export async function fallbackDirect({ origin, destination, from, to }) {
  const map = await calendar(origin, destination, from, to);
  return [...map.entries()].map(([date, price]) => ({ date, price }));
}

/** Связки с одной пересадкой через хабы. */
export async function fallbackConnections({ origin, destination, from, to }) {
  const o = akAirport(origin);
  const d = akAirport(destination);
  const budget = { left: MAX_FETCH };
  const seg2to = (() => {
    const dt = new Date(`${to}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + LAYOVER_MAX);
    return dt.toISOString().slice(0, 10);
  })();
  const byDate = new Map();

  for (const hub of HUBS) {
    if (hub === o || hub === d) continue;
    if (budget.left <= 0) break;
    try {
      // eslint-disable-next-line no-await-in-loop
      const [seg1, seg2] = await Promise.all([
        (async () => { budget.left -= 1; return calendar(o, hub, from, seg2to); })(),
        (async () => { budget.left -= 1; return calendar(hub, d, from, to); })(),
      ]);
      // eslint-disable-next-line no-await-in-loop
      await sleep(150);
      for (const [d1, p1] of seg1) {
        for (const [d2, p2] of seg2) {
          const lay = daysBetween(d1, d2);
          if (lay < LAYOVER_MIN || lay > LAYOVER_MAX) continue;
          const total = p1 + p2;
          const prev = byDate.get(d1);
          if (!prev || total < prev.price) {
            byDate.set(d1, {
              date: d1,
              price: total,
              transfers: 1,
              hub,
              hub_name: HUB_NAMES[hub] || hub,
              segments: [
                { origin: o, destination: hub, date: d1, price: p1 },
                { origin: hub, destination: d, date: d2, price: p2 },
              ],
              arrival_date: d2,
              layover_days: lay,
              source: 'uniticket',
            });
          }
        }
      }
    } catch {
      // хаб не ответил — пропускаем
    }
  }
  return [...byDate.values()].sort((a, b) => (a.price - b.price) || (a.date < b.date ? -1 : 1));
}
