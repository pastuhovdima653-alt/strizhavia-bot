/**
 * Массовый прогон связок «город → город» для аудита «Стриж Авиабилеты».
 * Проверяет большой набор пар аэропортов за несколько периодов,
 * классифицирует результат: (а) реальные цены, (б) только связки, (в) источник молчит.
 *
 * Запуск: node scripts/audit_sweep.mjs [base] [out]
 */
import fs from 'node:fs';

const BASE = process.argv[2] || 'https://strizh-prices.strizhavia.workers.dev';
const OUT = process.argv[3] || '/workspace/files/strizh-audit2';
fs.mkdirSync(OUT, { recursive: true });

const DOM = ['SVO', 'VKO', 'DME', 'LED', 'KGD', 'AER', 'SXR', 'VVO', 'KHV', 'IKT', 'OVB', 'YKS', 'SVX', 'TYA', 'ROV', 'MRV', 'UFA', 'KZN', 'CEK', 'VOG', 'AYT', 'KRS', 'GOQ', 'NNK', 'RNN'];
const ASIA = ['BKK', 'DMK', 'HKT', 'UTP', 'CNX', 'USM', 'KUL', 'CGK', 'DPS', 'SIN', 'ICN', 'NRT', 'HND', 'KIX', 'CTS', 'PVG', 'PEK', 'SZX', 'DEL', 'MNL', 'CJU', 'OKA', 'GMP'];
const EUR_MEA = ['DXB', 'TLV', 'IST', 'ATH', 'VIE', 'FRA', 'MUC', 'CDG', 'PRG', 'WAW', 'RIX', 'VAR', 'ZRH', 'AYT', 'ESB', 'BGW', 'TBS', 'EVN', 'TAS', 'ALA', 'GYD', 'FRU', 'BAK', 'KBL', 'RUH', 'JED', 'DOH', 'AUH', 'CAI', 'GVA'];
const ORIGINS = ['UUS', 'UFO'];

const pairs = [];
const seen = new Set();
const add = (o, d) => {
  const k = `${o}>${d}`;
  if (o === d || seen.has(k)) return;
  seen.add(k); pairs.push([o, d]);
};
for (const o of ORIGINS) for (const d of [...DOM, ...ASIA, ...EUR_MEA]) add(o, d);
for (const d of ['SVO', 'VVO', 'KHV', 'ALA', 'BKK', 'HKT', 'UTP', 'IKT', 'AER', 'LED']) for (const o of ['SVO', 'VVO', 'KHV', 'ALA', 'BKK', 'HKT', 'UTP', 'IKT', 'AER', 'LED']) add(o, d);
// заведомо несуществующие — контроль честности «нет данных»
for (const o of ['UUS']) for (const d of ['ZZZ', 'QQQ', 'XXX']) add(o, d);

const PERIODS = [
  ['2027-01-01', '2027-01-15'],
  ['2026-12-13', '2026-12-20'],
  ['2026-12-01', '2026-12-31'],
];

const results = [];

async function probe(o, d, from, to) {
  const t0 = Date.now();
  let body = null, status = 0, err = null;
  try {
    const r = await fetch(`${BASE}/api/prices?origin=${o}&destination=${d}&from=${from}&to=${to}&transfers=1&max_transfers=1&max_layover=3`);
    status = r.status;
    body = await r.json();
  } catch (e) { err = String(e); }
  const ms = Date.now() - t0;
  const s = (body && body.summary) || {};
  const direct = s.direct_dates ?? 0;
  const conn = s.connection_dates ?? 0;
  const dates = s.dates_found ?? 0;
  let cls = 'no_data';
  if (dates > 0 && direct > 0) cls = 'prices';
  else if (dates > 0 && conn > 0) cls = 'connections_only';
  const reasons = (s.reasons || []).map((x) => ({ code: x.code, text: x.text }));
  return {
    route: `${o}→${d}`, from, to, status, ms, err,
    dates, direct, connections: conn, total_options: s.total_options ?? 0,
    min_price: s.min_price ?? null, median: s.median_price ?? null,
    source: (body && body.source) || null, stale: body ? body.stale : null,
    updated_at: (body && body.generated_at) || null,
    class: cls, reasons,
    source_rows: (body && body.sources || []).map((x) => `${x.id}:${x.status}:${x.offers ?? 0}`),
  };
}

const CONC = Number(process.env.SWEEP_CONC || 6);
let idx = 0;

async function worker() {
  while (idx < pairs.length * PERIODS.length) {
    const i = idx++;
    const pi = Math.floor(i / pairs.length);
    const [o, d] = pairs[i % pairs.length];
    const [from, to] = PERIODS[pi];
    const r = await probe(o, d, from, to);
    results.push(r);
    if (results.length % 25 === 0) {
      console.log(`...${results.length}/${pairs.length * PERIODS.length}`);
      fs.writeFileSync(`${OUT}/sweep-raw.json`, JSON.stringify(results, null, 2));
    }
  }
}

const t0 = Date.now();
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(`${OUT}/sweep-raw.json`, JSON.stringify(results, null, 2));

/* ── Сводка ── */
const summary = {
  base: BASE,
  at: new Date().toISOString(),
  pairs_tested: pairs.length,
  periods: PERIODS,
  requests: results.length,
  elapsed_s: Math.round((Date.now() - t0) / 1000),
  by_period: {},
  totals: { prices: 0, connections_only: 0, no_data: 0 },
  worst: [],
  errors: [],
  reasons_hist: {},
};

for (const [from, to] of PERIODS) {
  const rs = results.filter((r) => r.from === from);
  const c = { prices: 0, connections_only: 0, no_data: 0 };
  for (const r of rs) c[r.class]++;
  summary.by_period[`${from}..${to}`] = {
    tested: rs.length, ...c,
    pct_prices: Math.round((c.prices / rs.length) * 100),
    pct_connections_only: Math.round((c.connections_only / rs.length) * 100),
    pct_no_data: Math.round((c.no_data / rs.length) * 100),
    median_ms: rs.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rs.length / 2)],
    max_ms: Math.max(...rs.map((r) => r.ms)),
  };
}
for (const r of results) {
  summary.totals[r.class]++;
  for (const x of r.reasons) summary.reasons_hist[x.code] = (summary.reasons_hist[x.code] || 0) + 1;
  if (r.err || r.status !== 200) summary.errors.push({ route: r.route, status: r.status, err: r.err });
}
summary.worst = results
  .filter((r) => r.class === 'no_data')
  .map((r) => ({ route: r.route, period: `${r.from}..${r.to}`, source: r.source, reasons: r.reasons.map((x) => x.code), source_rows: r.source_rows }))
  .slice(0, 60);

fs.writeFileSync(`${OUT}/sweep-summary.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary.totals), summary.pairs_tested, 'пар,', summary.requests, 'запросов,', summary.elapsed_s, 'с');
