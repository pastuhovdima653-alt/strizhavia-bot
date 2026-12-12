/**
 * Полный функциональный аудит «Стриж Авиабилеты» (Worker strizh-prices).
 * Части 1–4: функции, маршруты, появляемость цен, реактивность графика.
 * Запуск: node scripts/audit_full.mjs [base] [outdir]
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = process.argv[2] || 'https://strizh-prices.strizhavia.workers.dev';
const OUT = process.argv[3] || '/workspace/files/strizh-audit2';
fs.mkdirSync(OUT, { recursive: true });

const report = {
  base: BASE,
  at: new Date().toISOString(),
  functions: [],
  routes: [],
  russian_search: [],
  appearance: [],
  chart_reactivity: [],
  notes: [],
};

async function hit(path) {
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + path);
    const ct = r.headers.get('content-type') || '';
    const buf = await r.arrayBuffer();
    const bytes = buf.byteLength;
    let body = null;
    if (ct.includes('json')) body = JSON.parse(new TextDecoder().decode(buf));
    return { path, status: r.status, ms: Date.now() - t0, ct, bytes, body, raw: buf };
  } catch (e) {
    return { path, status: 0, ms: Date.now() - t0, error: String(e) };
  }
}

const md5 = (buf) => crypto.createHash('md5').update(Buffer.from(buf)).digest('hex');
const sample = (v, n = 220) => JSON.stringify(v).slice(0, n);

/* ───────── Часть 1: все пользовательские функции ───────── */
async function part1() {
  const F = report.functions;
  const add = (name, path, expect, res, extra) => {
    F.push({
      name, path, expect,
      status: res.status, ms: res.ms, ct: res.ct, bytes: res.bytes,
      ok: expect(res),
      example: res.body ? sample(res.body) : (res.error || `binary ${res.bytes} B`),
      extra: extra || null,
    });
  };

  add('Главная (Mini App HTML)', '/', (r) => r.status === 200 && r.ct.includes('text/html'), await hit('/'));
  add('Health', '/api/health', (r) => r.status === 200 && r.body?.ok === true, await hit('/api/health'));
  add('Routes', '/api/routes', (r) => r.status === 200 && Array.isArray(r.body?.routes) && r.body.routes.length > 0, await hit('/api/routes'));
  add('Places (русский запрос)', '/api/places?q=Владивосток', (r) => r.status === 200 && (r.body?.results || []).length > 0, await hit('/api/places?q=' + encodeURIComponent('Владивосток')));
  add('Place (один результат)', '/api/place?q=Сочи', (r) => r.status === 200 && !!r.body?.result?.airport, await hit('/api/place?q=' + encodeURIComponent('Сочи')));
  add('Prices — прямые (transfers=0)', '/api/prices?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=0', (r) => r.status === 200 && Array.isArray(r.body?.prices), await hit('/api/prices?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=0'));
  add('Prices — любой вариант (transfers=1)', '/api/prices?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1', (r) => r.status === 200 && Array.isArray(r.body?.combined), await hit('/api/prices?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1'));
  add('Prices — оба режима в одном ответе', '/api/prices?origin=UUS&destination=SVO', (r) => r.status === 200 && 'prices' in r.body && 'combined' in r.body, await hit('/api/prices?origin=UUS&destination=SVO'));
  add('Summary', '/api/summary?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15', (r) => r.status === 200 && !!r.body?.summary, await hit('/api/summary?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15'));
  add('Sources', '/api/sources', (r) => r.status === 200 && Array.isArray(r.body?.sources), await hit('/api/sources'));
  add('Airlines', '/api/airlines?origin=UUS&destination=SVO', (r) => r.status === 200 && !!r.body, await hit('/api/airlines?origin=UUS&destination=SVO'));
  add('Telegram verify (без initData)', '/api/telegram/verify', (r) => r.status === 200 && !!r.body?.reason, await hit('/api/telegram/verify'));
  {
    const res = await fetch(BASE + '/api/telegram/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: 'user=%7B%22id%22%3A1%7D&hash=deadbeef' }),
    });
    const body = await res.json();
    F.push({ name: 'Telegram verify (подделка)', path: 'POST /api/telegram/verify', expect: 'ok=false', status: res.status, ms: 0, ok: body.ok === false, example: sample(body) });
  }
  {
    const r = await hit('/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15');
    add('Chart PNG', '/chart.png', (x) => x.status === 200 && x.bytes > 1000 && x.ct.includes('png'), r);
  }
  {
    const r = await hit('/chart.svg?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15');
    add('Chart SVG', '/chart.svg', (x) => x.status === 200 && x.bytes > 500 && x.ct.includes('svg'), r);
  }
  {
    const r = await hit('/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1');
    add('Chart PNG transfers=1 (со связками)', '/chart.png?transfers=1', (x) => x.status === 200 && x.bytes > 1000 && x.ct.includes('png'), r);
  }
  for (const q of ['Владивосток', 'Бангкок', 'Пхукет', 'Сочи', 'Токио', 'Таиланд', 'Патонг', 'Южно-Сахалинск']) {
    const r = await hit('/api/places?q=' + encodeURIComponent(q));
    const res = r.body?.results || [];
    F.push({
      name: `Поиск места (рус.) «${q}»`, path: '/api/places', status: r.status, ms: r.ms, ok: r.status === 200 && res.length > 0,
      example: res.slice(0, 3).map((x) => `${x.name}→${x.airport?.iata || '?'}`).join(', ') || sample(r.body),
    });
  }
  {
    const r = await hit('/api/places?q=');
    add('Пустой запрос отклонён', '/api/places?q=', (x) => x.status === 400, r);
  }
  {
    const r = await hit('/api/places?q=' + encodeURIComponent('!!!zzz###'));
    add('Мусорный запрос не 500', '/api/places?q=мусор', (x) => x.status !== 500, r);
  }
  {
    const r = await hit('/api/prices?origin=ZZZ&destination=QQQ&from=2027-01-01&to=2027-01-15');
    add('Неизвестный маршрут не 500', '/api/prices?origin=ZZZ', (x) => x.status === 200 && x.body?.summary?.reasons?.length > 0, r,
      'reasons: ' + sample(r.body?.summary?.reasons));
  }
  {
    const r = await hit('/api/prices?origin=UUS&destination=SVO&from=2030-01-01&to=2030-01-10');
    add('Период без цен — честное объяснение', '/api/prices (пустой период)', (x) => x.status === 200 && (x.body?.summary?.reasons || []).some((y) => y.code === 'no_data'), r);
  }
  {
    const r = await hit('/api/nope');
    add('Неизвестный путь — 404, не 500', '/api/nope', (x) => x.status === 404, r);
  }
  {
    const r = await hit('/api/prices');
    add('Prices без маршрута — список маршрутов', '/api/prices (без origin)', (x) => x.status === 200 && Array.isArray(x.body?.routes), r);
  }
}

/* ───────── Часть 2: маршруты «из города в город» ───────── */
const ROUTE_PAIRS = [
  ['UUS', 'SVO'], ['UUS', 'VVO'], ['UUS', 'KHV'], ['UUS', 'ALA'], ['UUS', 'KGD'],
  ['UUS', 'IKT'], ['UUS', 'BKK'], ['UUS', 'HKT'], ['UUS', 'UTP'], ['UUS', 'ICN'],
  ['UUS', 'NRT'], ['UUS', 'KIX'], ['UUS', 'TLV'], ['UUS', 'IST'], ['UUS', 'DXB'],
  ['UUS', 'AER'], ['UUS', 'SXR'], ['SVO', 'UUS'], ['KHV', 'UUS'], ['VVO', 'UUS'],
  ['ALA', 'UUS'], ['BKK', 'UUS'], ['HKT', 'UUS'], ['UTP', 'UUS'], ['IKT', 'UUS'],
];

async function part2() {
  const from = '2027-01-01', to = '2027-01-15';
  for (const [o, d] of ROUTE_PAIRS) {
    const p = await hit(`/api/prices?origin=${o}&destination=${d}&from=${from}&to=${to}&transfers=1&max_transfers=1&max_layover=3`);
    const s = p.body?.summary || {};
    const sres = await hit(`/api/summary?origin=${o}&destination=${d}&from=${from}&to=${to}&transfers=1&max_transfers=1&max_layover=3`);
    const body = p.body || {};
    report.routes.push({
      route: `${o}→${d}`,
      prices_status: p.status, prices_ms: p.ms,
      summary_status: sres.status, summary_ms: sres.ms,
      dates: s.dates_found ?? null,
      min_price: s.min_price ?? null,
      min_price_date: s.min_price_date ?? null,
      median_price: s.median_price ?? null,
      direct_dates: s.direct_dates ?? null,
      connection_dates: s.connection_dates ?? null,
      total_options: s.total_options ?? null,
      source: body.source ?? null,
      stale: body.stale ?? null,
      updated_at: body.generated_at ?? null,
      reasons: (s.reasons || []).map((x) => x.code),
      summary_ok: !!sres.body?.summary,
    });
  }
}

async function part2b() {
  const cases = [
    ['Владивосток', 'KHV'], ['Бангкок', 'BKK'], ['Пхукет', 'HKT'],
    ['Сочи', 'AER'], ['Токио', 'NRT'], ['Южно-Сахалинск', 'SVO'],
  ];
  for (const [q, code] of cases) {
    const pl = await hit('/api/place?q=' + encodeURIComponent(q));
    const res = pl.body?.result || null;
    const iata = res?.airport?.iata || null;
    const p = await hit(`/api/prices?origin=UUS&destination=${iata || code}&from=2027-01-01&to=2027-01-15&transfers=1`);
    const s = p.body?.summary || {};
    report.russian_search.push({
      query: q, expected_code: code, place_iata: iata, place_name: res?.name || null,
      place_type: res?.type || null, place_country: res?.country || null,
      prices_status: p.status, prices_ms: p.ms,
      dates: s.dates_found ?? null, min_price: s.min_price ?? null,
      direct_dates: s.direct_dates ?? null, connection_dates: s.connection_dates ?? null,
      source: p.body?.source ?? null,
      linked_ok: (s.dates_found ?? 0) > 0,
    });
  }
}

/* ───────── Часть 3: появляемость цен ───────── */
async function part3() {
  const routes = [
    ['UUS', 'SVO'], ['UUS', 'UTP'], ['UUS', 'HKT'], ['UUS', 'BKK'], ['UTP', 'UUS'],
  ];
  for (const [o, d] of routes) {
    const seq = [];
    for (let i = 0; i < 5; i++) {
      const r = await hit(`/api/prices?origin=${o}&destination=${d}&from=2027-01-01&to=2027-01-15&transfers=1`);
      const s = r.body?.summary || {};
      seq.push({
        i, ms: r.ms,
        dates: s.dates_found ?? null, min: s.min_price ?? null,
        direct: s.direct_dates ?? null, conn: s.connection_dates ?? null,
        source: r.body?.source ?? null, stale: r.body?.stale ?? null,
        updated_at: r.body?.generated_at ?? null,
        reasons: (s.reasons || []).map((x) => x.code),
      });
      if (i < 4) await new Promise((res) => setTimeout(res, 2500));
    }
    const mins = seq.map((x) => x.min);
    report.appearance.push({
      route: `${o}→${d}`,
      samples: seq,
      dates_changed: new Set(seq.map((x) => x.dates)).size > 1,
      min_changed: new Set(mins.filter((x) => x != null)).size > 1,
      source_stable: new Set(seq.map((x) => x.source)).size === 1,
      stale_always_false: seq.every((x) => x.stale === false),
    });
  }
}

/* ───────── Часть 4: реактивность графика ───────── */
async function part4() {
  const pairs = [
    ['UTP→UUS против UUS→SVO',
      '/chart.png?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15&transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1'],
    ['период 01–15.01 против 13–20.12',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1'],
    ['transfers=0 против transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=0',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1'],
    ['max_layover 1 против 3',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&max_layover=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&max_layover=3'],
    ['max_transfers 1 против 3',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&max_transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&max_transfers=3'],
    ['round_trip 0 против 1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&round_trip=0',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&round_trip=1'],
    ['сдвиг периода на 1 день',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-02&to=2027-01-16&transfers=1'],
    ['UUS→VVO против UUS→KHV',
      '/chart.png?origin=UUS&destination=VVO&from=2027-01-01&to=2027-01-15&transfers=1',
      '/chart.png?origin=UUS&destination=KHV&from=2027-01-01&to=2027-01-15&transfers=1'],
    ['режим отображения both против bars',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&mode=both',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1&mode=bars'],
    ['UFO→SVO против UUS→SVO (тот же маршрут, другой код)',
      '/chart.png?origin=UFO&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1',
      '/chart.png?origin=UUS&destination=SVO&from=2027-01-01&to=2027-01-15&transfers=1'],
  ];
  let i = 0;
  for (const [name, a, b] of pairs) {
    const ra = await hit(a), rb = await hit(b);
    const same = ra.raw && rb.raw ? md5(ra.raw) === md5(rb.raw) : null;
    const tag = `pair${i}`;
    const fa = `${OUT}/chart-${tag}-a.png`, fb = `${OUT}/chart-${tag}-b.png`;
    if (ra.raw) fs.writeFileSync(fa, Buffer.from(ra.raw));
    if (rb.raw) fs.writeFileSync(fb, Buffer.from(rb.raw));
    report.chart_reactivity.push({
      name, a, b,
      a_status: ra.status, b_status: rb.status, a_ms: ra.ms, b_ms: rb.ms,
      a_bytes: ra.bytes, b_bytes: rb.bytes,
      a_md5: ra.raw ? md5(ra.raw) : null, b_md5: rb.raw ? md5(rb.raw) : null,
      identical: same,
      a_ct: ra.ct, b_ct: rb.ct,
      files: [fa, fb],
    });
    i++;
  }
}

const save = () => fs.writeFileSync(`${OUT}/audit-full.json`, JSON.stringify(report, null, 2));

await part1(); save();
await part2(); save();
await part2b(); save();
await part3(); save();
await part4(); save();
console.log('записано', `${OUT}/audit-full.json`);
console.log('функций:', report.functions.length, 'из них FAIL:', report.functions.filter((f) => !f.ok).length);
console.log('маршрутов:', report.routes.length);
console.log('пар графика:', report.chart_reactivity.length);
