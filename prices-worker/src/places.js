/**
 * Слой поиска по МЕСТАМ (не только по коду аэропорта).
 *
 * - собственный справочник курортных точек / районов / городов (PLACES);
 * - открытый датасет аэропортов OurAirports (AIRPORTS) — расчёт ближайшего аэропорта;
 * - Nominatim (OpenStreetMap) как фолбэк для неизвестных мест, с кешем в KV
 *   и ограничением 1 запрос в секунду.
 *
 * Роуты:
 *   GET /api/places?q=<текст>&lang=ru|en  → { ok, query, results: [...] }
 *   GET /api/place?q=<текст>&lang=ru|en   → { ok, result: {...} }
 */

import { AIRPORTS, IATA_RU, CC_RU, CC_EN, PLACES } from './places-data.js';

const UA = 'StrizhAviaBot/1.0 (prices mini app; contact: telegram @SakhalinTenderDesk2026Bot)';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const CACHE_PREFIX = 'place:v1:';
const CACHE_TTL = 60 * 60 * 24 * 30; // 30 дней
const MIN_NOMINATIM_GAP_MS = 1100;

/** Транслитерация кириллицы в латиницу (простая, для фолбэка Nominatim). */
const TR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y',
  ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function translit(s) {
  return s.toLowerCase().split('').map((ch) => (TR[ch] !== undefined ? TR[ch] : ch)).join('');
}


/** Частые варианты написания названий (опечатки, разговорные формы). */
const ALIASES = {
  'тайланд': 'таиланд', 'тайланд ': 'таиланд',
  'таиланд': 'таиланд', 'паттайя': 'паттайя', 'паттая': 'паттайя', 'патонг': 'патонг',
  'паттани': 'паттайя', 'пхукет': 'пхукет', 'фиджи': 'фиджи',
  'кипр': 'кипр', 'кипр ': 'кипр', 'македония': 'северная македония',
  'чехия': 'чехия', 'черногория': 'черногория',
  'китай': 'китай', 'китайская народная республика': 'китай',
  'корея': 'южная корея', 'корея ': 'южная корея', 'республика корея': 'южная корея',
  'вьетнам': 'вьетнам', 'таиланд,': 'таиланд',
  'оаэ': 'оаэ', 'эмираты': 'оаэ', 'объединенные арабские эмираты': 'оаэ',
  'сша': 'сша', 'америка': 'сша', 'соединенные штаты': 'сша',
  'англия': 'великобритания', 'великобритания': 'великобритания',
};

export function norm(s) {
  const raw = String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  return ALIASES[raw] || raw;
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

const AIRPORT_BY_IATA = new Map(AIRPORTS.map((a) => [a[0], a]));

/**
 * Ближайший аэропорт к точке.
 * Приоритет: региональный аэропорт места (pref), затем ближайший в стране, затем ближайший вообще.
 */
export function nearestAirport(lat, lon, cc, pref) {
  if (pref && AIRPORT_BY_IATA.has(pref)) {
    const a = AIRPORT_BY_IATA.get(pref);
    return { iata: a[0], name: a[1], city: IATA_RU[a[0]] || a[2], country: a[3], distance_km: distanceKm(lat, lon, a[4], a[5]) };
  }
  let bestSame = null, bestAny = null;
  for (const a of AIRPORTS) {
    const d = distanceKm(lat, lon, a[4], a[5]);
    const cand = { iata: a[0], name: a[1], city: IATA_RU[a[0]] || a[2], country: a[3], distance_km: d };
    if (!bestAny || d < bestAny.distance_km) bestAny = cand;
    if (a[3] === cc && (!bestSame || d < bestSame.distance_km)) bestSame = cand;
  }
  return bestSame || bestAny;
}

/** Ищем лучший аэропорт рядом с точкой, но не «свой» региональный (для вариантов «рядом»). */
export function nearbyAirports(lat, lon, cc, limit = 3, exclude = null) {
  const list = [];
  for (const a of AIRPORTS) {
    if (exclude && a[0] === exclude) continue;
    if (cc && a[3] !== cc) continue;
    list.push({ iata: a[0], name: a[1], city: IATA_RU[a[0]] || a[2], country: a[3], distance_km: distanceKm(lat, lon, a[4], a[5]) });
  }
  list.sort((x, y) => x.distance_km - y.distance_km);
  return list.slice(0, limit);
}

function placeRecord({ name, name_en, cc, lat, lon, type, pref, source }) {
  const country_ru = CC_RU[cc] || cc;
  const country_en = CC_EN[cc] || cc;
  const airport = nearestAirport(lat, lon, cc, pref);
  const near = nearbyAirports(lat, lon, cc, 3, airport ? airport.iata : null);
  return {
    name, name_en: name_en || name,
    country: country_ru, country_en,
    lat, lon,
    type: type || 'city',
    airport,
    nearby_airports: near,
    source: source || 'directory',
  };
}


/**
 * Главные аэропорты стран: если пользователь ищет страну («Таиланд», «Грузия»),
 * отдаём её крупный международный узел, а не случайный ближайший аэропорт.
 */
const COUNTRY_HUB = {
  TH: 'BKK', VN: 'SGN', ID: 'CGK', MY: 'KUL', SG: 'SIN', IN: 'DEL', PH: 'MNL',
  CN: 'PEK', JP: 'HND', KR: 'ICN', TW: 'TPE', HK: 'HKG', MO: 'MFM', LK: 'CMB',
  MV: 'MLE', TH2: 'HKT', IL: 'TLV', JO: 'AMM', LB: 'BEY', EG: 'CAI', MA: 'CMN',
  AE: 'DXB', QA: 'DOH', SA: 'JED', TR: 'IST', GE: 'TBS', AM: 'EVN', AZ: 'GYD',
  KZ: 'ALA', UZ: 'TAS', KG: 'FRU', TJ: 'DYU', BY: 'MSQ', MD: 'KIV', UA: 'IEV',
  MN: 'UBN', RS: 'BEG', AL: 'TIA', BA: 'SJJ, LC', ME: 'TGD', MK: 'SKP',
  BG: 'SOF', RO: 'OTP', HU: 'BUD', RS2: 'BEG', AM2: 'EVN', MD2: 'KIV',
  US: 'JFK', MX: 'MEX', CU: 'HAV', BR: 'GRU', CL: 'SCL', PE: 'LIM', CO: 'BOG',
  ES: 'MAD', PT: 'LIS', FR: 'CDG', DE: 'FRA', IT: 'FCO', GB: 'LHR', NL: 'AMS',
  GR: 'ATH', SA: 'JED', QA: 'DOH', KW: 'KWI', BH: 'BAH', OM: 'MCT', JO: 'AMM',
  IR: 'IKA', PK: 'KHI', BD: 'DAC', NP: 'KTM', MA: 'CMN', TN: 'TUN', DZ: 'ALG',
  PL: 'WAW', CZ: 'PRG', HR: 'SPU', SI: 'LJU', CH: 'ZRH', AT: 'VIE', BE: 'BRU',
  CA: 'YYZ', AU: 'SYD', NZ: 'AKL', FJ: 'NAN', ZA: 'JNB', KE: 'NBO', TZ: 'DAR',
};

function countryHub(cc) {
  const hub = COUNTRY_HUB[String(cc || '').toUpperCase()];
  if (!hub) return null;
  const a = AIRPORT_BY_IATA.get(hub);
  if (!a) return null;
  return { iata: a[0], name: a[1], city: IATA_RU[a[0]] || a[2], country: a[3], lat: a[4], lon: a[5], distance_km: 0 };
}

/** Поиск по встроенному справочнику. */
export function searchDirectory(query, lang = 'ru') {
  const q = norm(query);
  if (!q) return [];
  const qLat = translit(q);
  const out = [];

  // Страна как запрос → главный аэропорт страны.
  for (const [cc, ruName] of Object.entries(CC_RU)) {
    const enName = CC_EN[cc] || cc;
    const nr = norm(ruName), ne = norm(enName);
    const hit = nr === q || ne === q
      || (q.length >= 2 && (nr.startsWith(q) || ne.startsWith(q) || norm(translit(q)) === ne));
    if (hit) {
      const hub = countryHub(cc);
      if (hub) {
        out.push({
          name: ruName, name_en: enName, country: ruName, country_en: enName,
          lat: hub.lat, lon: hub.lon, type: 'country',
          airport: hub, nearby_airports: nearbyAirports(hub.lat ?? 0, hub.lon ?? 0, cc, 3, hub.iata),
          source: 'directory', score: 120,
        });
      }
    }
  }
  for (const [ru, en, cc, lat, lon, type, pref] of PLACES) {
    const nr = norm(ru), ne = norm(en);
    let score = 0;
    if (nr === q || ne === q) score = 100;
    else if (nr.startsWith(q) || ne.startsWith(q)) score = 80;
    else if (ne.startsWith(qLat) || nr.startsWith(qLat)) score = 70;
    else if (nr.includes(q) || ne.includes(q)) score = 50;
    else if (qLat && (ne.includes(qLat) || nr.includes(qLat))) score = 40;
    else if (q.length >= 4 && (ne.replace(/\s+/g, '').includes(q.replace(/\s+/g, '')))) score = 30;
    if (!score) continue;
    const rec = placeRecord({ name: ru, name_en: en, cc, lat, lon, type, pref });
    rec.score = score;
    out.push(rec);
  }
  out.sort((a, b) => b.score - a.score || a.airport.distance_km - b.airport.distance_km);
  return out;
}

/** Аэропорты как «места» — чтобы искать по коду/названию аэропорта тоже. */
function searchAirports(query, lang = 'ru', limit = 6) {
  const q = norm(query);
  if (!q) return [];
  const out = [];
  for (const a of AIRPORTS) {
    const city = IATA_RU[a[0]] || a[2];
    const nr = norm(city), na = norm(a[1]), ni = norm(a[0]);
    let score = 0;
    if (ni === q) score = 95;
    else if (nr === q) score = 90;
    else if (na.startsWith(q)) score = 60;
    else if (nr.startsWith(q)) score = 55;
    else if (na.includes(q) || nr.includes(q)) score = 35;
    if (!score) continue;
    out.push({
      name: lang === 'en' ? (a[1]) : (city || a[1]),
      name_en: a[1],
      country: CC_RU[a[3]] || a[3], country_en: CC_EN[a[3]] || a[3],
      lat: a[4], lon: a[5], type: 'airport',
      airport: { iata: a[0], name: a[1], city, country: a[3], distance_km: 0 },
      nearby_airports: [], score, source: 'airports',
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, limit);
}

/** Разрешение языка ответа. */
function pickName(rec, lang) {
  if (lang === 'en') {
    const en = rec.name_en || rec.name;
    const country = rec.country_en || rec.country;
    return { name: en, country };
  }
  return { name: rec.name, country: rec.country };
}

// ── Nominatim: кеш в KV + лимит 1 req/сек ────────────────────────────────────
let lastNominatimAt = 0;

async function nominatimFetch(query, lang) {
  const url = `${NOMINATIM}?q=${encodeURIComponent(query)}&format=json&limit=5&addressdetails=1&accept-language=${lang === 'en' ? 'en' : 'ru'},en`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': `${lang},en` }, signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function nominatimSearch(query, lang, kv) {
  const variants = [];
  const q = String(query || '').trim();
  if (!q) return [];
  variants.push(q);
  const t = translit(q);
  if (t && t !== q.toLowerCase()) variants.push(t);
  variants.push(`${q} ${lang === 'en' ? 'Thailand' : ''}`.trim());
  variants.push(`${t} district`.trim());

  for (const v of variants) {
    const key = CACHE_PREFIX + btoa(unescape(encodeURIComponent(v.toLowerCase() + '|' + lang))).replace(/=+$/, '');
    let cached = null;
    if (kv) {
      try { cached = await kv.get(key, 'json'); } catch { cached = null; }
    }
    if (cached && Array.isArray(cached) && cached.length) return cached;

    const gap = Date.now() - lastNominatimAt;
    if (gap < MIN_NOMINATIM_GAP_MS) await new Promise((r) => setTimeout(r, MIN_NOMINATIM_GAP_MS - gap));
    lastNominatimAt = Date.now();
    const raw = await nominatimFetch(v, lang);
    if (raw.length) {
      const cc = raw[0].address && raw[0].address.country_code ? raw[0].address.country_code.toUpperCase() : '';
      const parsed = raw.map((r) => ({
        name: r.name || r.display_name.split(',')[0],
        name_en: r.name || r.display_name.split(',')[0],
        cc,
        lat: parseFloat(r.lat), lon: parseFloat(r.lon),
        type: /airport|aéroport|аэропорт/i.test(r.category || r.type || '') ? 'airport' : (r.addresstype === 'neighbourhood' || r.addresstype === 'suburb' ? 'district' : 'city'),
      }));
      if (kv) { try { await kv.put(key, JSON.stringify(parsed), { expirationTtl: CACHE_TTL }); } catch { /* ignore */ } }
      return parsed;
    }
  }
  return [];
}

/** Основной поиск: справочник + аэропорты + Nominatim. */
export async function searchPlaces(query, lang = 'ru', kv = null) {
  const q = String(query || '').trim();
  if (!q) return { results: [], source: 'empty' };
  let results = searchDirectory(q, lang);
  let source = 'directory';
  const air = searchAirports(q, lang);
  if (air.length && (!results.length || air[0].score > results[0].score)) {
    results = air.concat(results);
    source = 'directory+airports';
  } else {
    results = results.concat(air);
  }
  if (!results.length) {
    const raw = await nominatimSearch(q, lang, kv);
    if (raw.length) {
      results = raw.map((r) => {
        const rec = placeRecord({ name: r.name, name_en: r.name_en, cc: r.cc, lat: r.lat, lon: r.lon, type: r.type, source: 'nominatim' });
        return rec;
      });
      source = 'nominatim';
    }
  }
  const seen = new Set();
  const uniq = [];
  for (const r of results) {
    const k = `${r.name}|${r.lat}|${r.lon}`;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(r);
  }
  return { results: uniq.slice(0, 12), source };
}

export function localize(rec, lang) {
  const p = pickName(rec, lang);
  return {
    name: p.name,
    name_en: rec.name_en || rec.name,
    country: p.country,
    country_en: rec.country_en || rec.country,
    lat: rec.lat, lon: rec.lon,
    type: rec.type,
    airport: rec.airport,
    nearby_airports: rec.nearby_airports || [],
    source: rec.source,
  };
}

/**
 * Роуты. Возвращает true, если запрос обработан.
 */
export async function handlePlacesRoutes(req, url, env, ctx) {
  if (req.method !== 'GET') return false;
  const path = url.pathname;
  if (path !== '/api/places' && path !== '/api/place') return false;

  const q = (url.searchParams.get('q') || '').trim();
  const lang = (url.searchParams.get('lang') || 'ru').toLowerCase() === 'en' ? 'en' : 'ru';
  if (!q) {
    return json({ ok: false, error: 'Пустой запрос: укажите ?q=<название места>' }, 400);
  }
  try {
    const { results, source } = await searchPlaces(q, lang, env && env.PRICES);
    if (!results.length) {
      return json({ ok: true, query: q, lang, count: 0, source, results: [], message: 'Ничего не найдено. Попробуйте другое название или аэропорт.' });
    }
    if (path === '/api/place') {
      const best = results[0];
      return json({ ok: true, query: q, lang, source, result: localize(best, lang) });
    }
    return json({ ok: true, query: q, lang, count: results.length, source, results: results.map((r) => localize(r, lang)) });
  } catch (e) {
    return json({ ok: false, error: 'Ошибка поиска места', detail: String(e && e.message || e) }, 500);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
