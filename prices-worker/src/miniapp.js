/**
 * Mini App «Календарь цен» — HTML/CSS/JS в стиле Ozon Travel.
 * Работает как обычная страница и как Telegram Mini App (window.Telegram.WebApp).
 */

const ROUTES = [
  { o: 'UFO', d: 'SVO', from: 'Южно-Сахалинск', to: 'Москва' },
  { o: 'SVO', d: 'UFO', from: 'Москва', to: 'Южно-Сахалинск' },
  { o: 'KHV', d: 'SVO', from: 'Хабаровск', to: 'Москва' },
  { o: 'SVO', d: 'KHV', from: 'Москва', to: 'Хабаровск' },
  { o: 'IKT', d: 'SVO', from: 'Иркутск', to: 'Москва' },
  { o: 'SVO', d: 'IKT', from: 'Москва', to: 'Иркутск' },
  { o: 'VVO', d: 'SVO', from: 'Владивосток', to: 'Москва' },
  { o: 'SVO', d: 'VVO', from: 'Москва', to: 'Владивосток' },
];

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function miniAppHtml(env) {
  const staleHours = Number((env && env.STALE_HOURS) || 6);
  const routes = JSON.stringify(ROUTES);
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Стриж Авиабилеты — календарь цен</title>
<style>
  :root{
    --bg:#f4f5f7; --card:#fff; --ink:#12141a; --muted:#6b7280; --line:#e5e7eb;
    --green:#1a9d5c; --yellow:#f0a92e; --red:#e0453a; --accent:#1a5cf0;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  .wrap{max-width:960px;margin:0 auto;padding:16px 14px 48px}
  header{display:flex;align-items:center;gap:10px;margin-bottom:14px}
  .logo{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#1a5cf0,#38bdf8);display:grid;place-items:center;color:#fff;font-weight:700}
  h1{font-size:19px;margin:0}
  .sub{color:var(--muted);font-size:13px}
  .panel{background:var(--card);border-radius:14px;padding:14px;box-shadow:0 1px 3px rgba(16,24,40,.06);margin-bottom:14px}
  .row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}
  label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
  select,input,button{font:inherit;padding:9px 10px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--ink)}
  select{min-width:150px}
  button.primary{background:var(--accent);border-color:var(--accent);color:#fff;cursor:pointer}
  button.primary:hover{filter:brightness(1.06)}
  .quick{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .quick button{padding:6px 10px;border-radius:999px;font-size:13px;background:#eef2ff;border-color:#dbe4ff;color:#1a3fa8}
  .badge{display:inline-block;font-size:12px;padding:3px 9px;border-radius:999px;background:#eef2ff;color:#1a3fa8}
  .badge.warn{background:#fff4e5;color:#9a5b00}
  .badge.ok{background:#e7f7ef;color:#126b42}
  .months{display:flex;flex-direction:column;gap:14px}
  .month{background:var(--card);border-radius:14px;padding:12px;box-shadow:0 1px 3px rgba(16,24,40,.06)}
  .month h2{margin:0 0 10px;font-size:16px}
  .grid{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}
  .wd{text-align:center;color:var(--muted);font-size:12px;padding-bottom:2px}
  .cell{position:relative;border-radius:10px;padding:6px 4px;min-height:62px;border:2px solid transparent;text-align:center;cursor:pointer}
  .cell .d{font-size:12px;color:#333}
  .cell .p{font-weight:700;font-size:13px;margin-top:2px}
  .cell .u{font-size:10px;color:var(--muted)}
  .cell .delta{position:absolute;top:4px;right:5px;font-size:10px;font-weight:700}
  .cell.down{color:#126b42}.cell.up{color:#b42318}
  .cell.best{border-color:var(--green);box-shadow:0 0 0 3px rgba(26,157,92,.15)}
  .cell.empty{background:#fafafa;color:#c9cdd4;cursor:default}
  .legend{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);margin-top:10px}
  .grad{height:10px;width:140px;border-radius:999px;background:linear-gradient(90deg,#2bb673,#f0a92e,#e0453a)}
  .details{position:sticky;bottom:0;margin-top:14px}
  .details .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:8px}
  .kv{background:#f8fafc;border-radius:10px;padding:8px 10px}
  .kv b{display:block;font-size:15px}
  .kv span{font-size:12px;color:var(--muted)}
  .foot{color:var(--muted);font-size:12px;margin-top:16px}
  .err{color:#b42318;font-size:13px}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="logo">С</div>
    <div>
      <h1>Календарь цен — Стриж Авиабилеты</h1>
      <div class="sub">Минимальная цена по датам, как в Ozon Travel</div>
    </div>
  </header>

  <div class="panel">
    <div class="row">
      <div><label>Откуда</label><select id="origin"></select></div>
      <div><label>Куда</label><select id="destination"></select></div>
      <div><label>С</label><input type="date" id="from"></div>
      <div><label>По</label><input type="date" id="to"></div>
      <button class="primary" id="refresh">Обновить</button>
    </div>
    <div class="quick" id="quick"></div>
    <div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <span class="badge" id="status">загрузка…</span>
      <span class="badge" id="src"></span>
      <span class="badge warn" id="stale" style="display:none">данные устарели</span>
    </div>
  </div>

  <div class="months" id="months"></div>

  <div class="panel details">
    <div style="font-weight:600" id="dTitle">Выберите дату</div>
    <div class="grid2" id="dBody"></div>
  </div>

  <div class="foot">
    Источник цен: Travelpayouts / Aviasales (нужен ключ TRAVELPAYOUTS_TOKEN) — либо демо-режим.
    График в PNG: <a id="png" href="#">скачать</a>.
  </div>
</div>

<script>
const ROUTES = ${routes};
const STALE_HOURS = ${staleHours};
const $ = (s) => document.querySelector(s);
const fmt = (n) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';

function fillSelects() {
  const o = $('#origin'), d = $('#destination');
  const codes = [...new Set(ROUTES.flatMap(r => [r.o, r.d]))];
  for (const c of codes) {
    const label = (ROUTES.find(r => r.o === c) || ROUTES.find(r => r.d === c));
    const name = label ? (label.o === c ? label.from : label.to) : c;
    o.insertAdjacentHTML('beforeend', '<option value="' + c + '">' + name + ' (' + c + ')</option>');
    d.insertAdjacentHTML('beforeend', '<option value="' + c + '">' + name + ' (' + c + ')</option>');
  }
  o.value = 'UFO'; d.value = 'SVO';
  const today = new Date();
  const from = new Date(today.getTime() + 3 * 864e5);
  const to = new Date(today.getTime() + 45 * 864e5);
  $('#from').value = from.toISOString().slice(0, 10);
  $('#to').value = to.toISOString().slice(0, 10);
}

function quickRoutes() {
  $('#quick').innerHTML = ROUTES.map((r, i) =>
    '<button data-i="' + i + '">' + r.from + ' → ' + r.to + '</button>').join('');
  $('#quick').onclick = (e) => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const r = ROUTES[+b.dataset.i];
    $('#origin').value = r.o; $('#destination').value = r.d; load();
  };
}

function monthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  const names = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  return names[m - 1] + ' ' + y;
}

function colorFor(p, min, max) {
  if (p == null) return '';
  if (max === min) return 'background:#e7f7ef;color:#126b42';
  const t = (p - min) / (max - min);
  // зелёный → жёлтый → красный
  let r, g, b;
  if (t < .5) { const k = t / .5; r = 43 + (240 - 43) * k; g = 182 + (169 - 182) * k; b = 115 + (46 - 115) * k; }
  else { const k = (t - .5) / .5; r = 240 + (224 - 240) * k; g = 169 + (69 - 169) * k; b = 46 + (58 - 46) * k; }
  return 'background:rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ');color:#10141a';
}

let DATA = { prices: [], source: '', generated_at: '', stale: false };

async function load() {
  const origin = $('#origin').value, destination = $('#destination').value;
  const from = $('#from').value, to = $('#to').value;
  if (!origin || !destination || !from || !to) return;
  $('#status').textContent = 'загрузка…';
  $('#stale').style.display = 'none';
  const url = '/api/prices?origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(destination) +
    '&from=' + from + '&to=' + to;
  $('#png').href = '/chart.png?origin=' + origin + '&destination=' + destination + '&from=' + from + '&to=' + to + '&mode=both';
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    const data = await resp.json();
    DATA = data;
    $('#src').textContent = 'источник: ' + (data.source || '—');
    $('#status').textContent = 'цен: ' + (data.prices ? data.prices.length : 0) +
      ' · обновлено: ' + (data.generated_at || '—');
    $('#stale').style.display = data.stale ? 'inline-block' : 'none';
    render();
  } catch (e) {
    $('#status').textContent = 'ошибка загрузки';
    $('#status').className = 'badge err';
  }
}

function render() {
  const wrap = $('#months');
  const byDate = new Map((DATA.prices || []).map(p => [p.date, p]));
  const values = (DATA.prices || []).map(p => p.price).filter(v => v != null);
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  const best = (DATA.prices || []).reduce((a, p) => (a == null || p.price < a.price ? p : a), null);
  const from = $('#from').value, to = $('#to').value;
  const months = [];
  const d = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  while (d <= end) {
    const key = d.toISOString().slice(0, 7);
    if (!months.includes(key)) months.push(key);
    d.setUTCMonth(d.getUTCMonth() + 1, 1);
  }
  wrap.innerHTML = months.map(ym => {
    const [y, m] = ym.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = (first.getUTCDay() + 6) % 7;
    const monthPrices = (DATA.prices || []).filter(p => p.date.slice(0, 7) === ym);
    const bestOfMonth = monthPrices.reduce((a, p) => (a == null || p.price < a.price ? p : a), null);
    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<div class="cell empty"></div>';
    for (let day = 1; day <= days; day++) {
      const date = ym + '-' + String(day).padStart(2, '0');
      const p = byDate.get(date);
      if (!p) { cells += '<div class="cell empty"><div class="d">' + day + '</div><div class="u">—</div></div>'; continue; }
      const delta = p.delta;
      const cls = bestOfMonth && p.date === bestOfMonth.date ? ' best' : '';
      cells += '<div class="cell' + cls + '" style="' + colorFor(p.price, min, max) + '" data-date="' + date + '">' +
        (delta ? '<span class="delta ' + (delta < 0 ? 'down' : 'up') + '">' + (delta < 0 ? '▼' : '▲') + ' ' + fmt(Math.abs(delta)).replace(' ₽','') + '</span>' : '') +
        '<div class="d">' + day + '</div><div class="p">' + fmt(p.price).replace(' ₽','') + '</div><div class="u">₽</div></div>';
    }
    return '<div class="month"><h2>' + monthTitle(ym) + '</h2><div class="grid">' +
      ['пн','вт','ср','чт','пт','сб','вс'].map(x => '<div class="wd">' + x + '</div>').join('') + cells + '</div>' +
      '<div class="legend"><span>дешевле</span><span class="grad"></span><span>дороже</span>' +
      (bestOfMonth ? '<span style="margin-left:auto">лучшая дата месяца: ' + bestOfMonth.date + ' — ' + fmt(bestOfMonth.price) + '</span>' : '') +
      '</div></div>';
  }).join('');
  wrap.onclick = (e) => {
    const c = e.target.closest('.cell[data-date]'); if (!c) return;
    showDetails(byDate.get(c.dataset.date));
  };
  if (best) showDetails(best);
}

function showDetails(p) {
  if (!p) { $('#dTitle').textContent = 'Выберите дату'; $('#dBody').innerHTML = ''; return; }
  $('#dTitle').textContent = p.date + ' — ' + fmt(p.price);
  const rows = [
    ['Цена', fmt(p.price)],
    ['Источник', p.source || '—'],
    ['Обновлено', p.checked_at ? new Date(p.checked_at).toLocaleString('ru-RU') : '—'],
    ['Изменение', p.prev_price ? ('было ' + fmt(p.prev_price) + ' → стало ' + fmt(p.price)) : 'первый замер'],
    ['Замеров в истории', p.history ? p.history.length : 1],
  ];
  $('#dBody').innerHTML = rows.map(([k, v]) => '<div class="kv"><span>' + k + '</span><b>' + v + '</b></div>').join('');
}

fillSelects();
quickRoutes();
$('#refresh').onclick = load;
load();
if (window.Telegram && window.Telegram.WebApp) {
  const tg = window.Telegram.WebApp;
  tg.ready(); tg.expand();
  if (tg.MainButton) { tg.MainButton.setText('Обновить цены'); tg.MainButton.onClick(load); }
}
</script>
</body>
</html>`;
}
