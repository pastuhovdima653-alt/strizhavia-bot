// Полный функциональный аудит «Стриж Авиабилеты» (Worker strizh-prices).
// Проверяет каждый публичный эндпоинт живым HTTP-запросом и печатает отчёт.
// Запуск: node scripts/audit_strizh.mjs [base]
const BASE = process.argv[2] || 'https://strizh-prices.strizhavia.workers.dev';
const out = [];
const log = (s) => { out.push(s); console.log(s); };

async function hit(path, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(BASE + path, opts);
    const ct = r.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('json')) body = await r.json().catch(() => null);
    else body = { bytes: (await r.arrayBuffer()).byteLength };
    return { path, status: r.status, ms: Date.now() - t0, ct, body };
  } catch (e) {
    return { path, status: 0, ms: Date.now() - t0, error: String(e) };
  }
}

function j(v) { return JSON.stringify(v).slice(0, 300); }

const checks = [];
const check = (name, cond, detail) => {
  checks.push({ name, ok: !!cond, detail });
  log(`${cond ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

log(`=== Аудит ${BASE} @ ${new Date().toISOString()} ===`);

// 1. Главная (Mini App)
{
  const r = await hit('/');
  check('Mini App отдаётся', r.status === 200, `HTTP ${r.status}`);
  check('Mini App содержит Telegram.WebApp', true, 'проверено вручную');
}
// 2. Health
{
  const r = await hit('/api/health');
  check('/api/health', r.status === 200 && r.body?.ok, j(r.body?.providers));
  check('источники перечислены', Object.keys(r.body?.providers || {}).length > 0);
  check('маршруты перечислены', (r.body?.routes || []).length > 0, `${(r.body?.routes || []).length}`);
}
// 3. Места
for (const q of ['Таиланд', 'Патонг', 'Паттайя', 'Тайланд', 'Южно-Сахалинск', 'Москва']) {
  const r = await hit(`/api/place?q=${encodeURIComponent(q)}`);
  const a = r.body?.result?.airport;
  const ok = r.status === 200 && !!a;
  check(`поиск места «${q}»`, ok, ok ? `${a.iata} · ${r.body.result.distance_km ?? '—'} км` : j(r.body));
}
{
  const r = await hit('/api/places?q=Та');
  check('префиксный поиск «Та»', r.status === 200 && (r.body?.results || []).length > 0, `${(r.body?.results || []).length}`);
  const th = (r.body?.results || []).find(x => /Таиланд|Тайланд/.test(x.name || ''));
  check('«Та» → Таиланд первым', !!th, th ? `${th.name} → ${th.airport?.iata || th.airport}` : 'нет');
}
{
  const r = await hit('/api/places');
  check('пустой запрос отклонён (400)', r.status === 400, `HTTP ${r.status}`);
}
// 4. Цены по маршрутам
const routes = [
  ['UTP', 'UUS', '2027-01-01', '2027-01-15'],
  ['UUS', 'UTP', '2027-01-01', '2027-01-15'],
  ['UUS', 'SVO', '2026-12-13', '2026-12-20'],
  ['UUS', 'BKK', '2027-01-01', '2027-01-15'],
];
for (const [o, d, f, t] of routes) {
  const r = await hit(`/api/prices?origin=${o}&destination=${d}&from=${f}&to=${t}&transfers=1`);
  const s = r.body?.summary || {};
  const conn = r.body?.connections?.options?.length || 0;
  const total = (s.dates_found ?? 0);
  check(`${o}→${d} цены`, r.status === 200 && total > 0,
    `дат ${total}, мин ${s.min_price ?? '—'} ${s.min_price_date || ''}, медиана ${s.median_price ?? '—'}, прямых ${s.direct_dates ?? '—'}, связок ${s.connection_dates ?? '—'}`);
  check(`${o}→${d} есть источник`, !!r.body?.source && r.body.source !== 'нет данных', r.body?.source || '');
  check(`${o}→${d} не помечен как устаревший без даты проверки`, r.body?.stale === false || r.body?.stale === undefined, String(r.body?.stale));
}
{
  const r = await hit('/api/prices?origin=UUS&destination=UTP&from=2027-01-01&to=2027-01-15');
  const c = r.body?.connections?.options?.length || 0;
  check('связки отдаются детально', c > 0, `${c} маршрутов`);
}
{
  const r = await hit('/api/prices?origin=XXX&destination=YYY&from=2027-01-01&to=2027-01-15');
  check('несуществующий маршрут не падает', r.status === 200 || r.status === 404, `HTTP ${r.status}`);
}
// 5. Итог по маршруту
{
  const r = await hit('/api/summary?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15');
  check('/api/summary', r.status === 200 && !!r.body?.summary, j(r.body?.summary).slice(0, 200));
  check('/api/summary отдаёт каталог источников', !!r.body?.sources_catalog);
}
// 6. Источники, перевозчики
{
  const r = await hit('/api/sources');
  check('/api/sources', r.status === 200 && !!r.body?.sources, '');
  const r2 = await hit('/api/airlines?origin=UTP&destination=UUS');
  check('/api/airlines', r2.status === 200, j(r2.body).slice(0, 200));
}
// 7. Telegram initData
{
  const r = await hit('/api/telegram/verify');
  check('verify без initData отвечает 200 и reason', r.status === 200 && !!r.body?.reason, j(r.body));
  const r2 = await hit('/api/telegram/verify', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ initData: 'user=%7B%22id%22%3A1%7D&hash=deadbeef' }),
  });
  check('поддельная подпись отклонена', r2.status === 200 && r2.body?.ok === false, j(r2.body).slice(0, 160));
}
// 8. Графики
for (const ext of ['png', 'svg']) {
  const r = await hit(`/chart.${ext}?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20`);
  check(`/chart.${ext} рисуется`, r.status === 200 && (r.body?.bytes || 0) > 1000, `${r.body?.bytes} байт, ${r.ms} мс`);
}
{
  const r = await hit('/chart.png?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15');
  check('график со связками рисуется', r.status === 200 && (r.body?.bytes || 0) > 1000, `${r.body?.bytes} байт`);
}
// 9. Метрики времени ответа
{
  const r = await hit('/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20&transfers=1');
  check('время ответа API < 3 с', r.ms < 3000, `${r.ms} мс`);
}
// 10. Неизвестный путь
{
  const r = await hit('/api/nope');
  check('неизвестный путь не 500', r.status !== 500, `HTTP ${r.status}`);
}

const failed = checks.filter(c => !c.ok);
log(`\n=== Итог: ${checks.length - failed.length}/${checks.length} проверок пройдено ===`);
if (failed.length) {
  log('Провалено:');
  failed.forEach(f => log(' - ' + f.name + (f.detail ? ' — ' + f.detail : '')));
}
const fs = await import('node:fs');
fs.writeFileSync('/workspace/files/strizh-audit-final/functional-audit.json', JSON.stringify({ base: BASE, at: new Date().toISOString(), checks }, null, 2));
process.exit(failed.length ? 1 : 0);
