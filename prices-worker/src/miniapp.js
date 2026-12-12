/**
 * Mini App «Календарь цен» — HTML/CSS/JS в стиле Ozon Travel.
 * Работает как обычная страница и как Telegram Mini App (window.Telegram.WebApp).
 */

const CITIES = [
  ['UFO', 'Южно-Сахалинск'], ['KHV', 'Хабаровск'], ['IKT', 'Иркутск'], ['VVO', 'Владивосток'],
  ['SVO', 'Москва'], ['AER', 'Сочи'], ['KGD', 'Калининград'], ['LED', 'Санкт-Петербург'],
  ['ALA', 'Алматы'], ['NQZ', 'Астана'], ['SCO', 'Актау'], ['CIT', 'Шымкент'],
  ['TAS', 'Ташкент'], ['SKD', 'Самарканд'], ['FRU', 'Бишкек'], ['TBS', 'Тбилиси'],
  ['BUS', 'Батуми'], ['EVN', 'Ереван'], ['GYD', 'Баку'], ['MSQ', 'Минск'], ['KIV', 'Кишинёв'],
  ['IST', 'Стамбул'], ['AYT', 'Анталия'], ['DLM', 'Даламан'], ['GZP', 'Газипаша'],
  ['DXB', 'Дубай'], ['AUH', 'Абу-Даби'], ['SHJ', 'Шарджа'],
  ['PEK', 'Пекин'], ['PVG', 'Шанхай'], ['CAN', 'Гуанчжоу'], ['SZX', 'Шэньчжэнь'],
  ['HKT', 'Пхукет'], ['BKK', 'Бангкок'], ['CNX', 'Чиангмай'], ['USM', 'Самуи'], ['KBV', 'Краби'],
  ['HAN', 'Ханой'], ['SGN', 'Хошимин'], ['DAD', 'Дананг'], ['CGK', 'Джакарта'], ['DPS', 'Бали'],
  ['KUL', 'Куала-Лумпур'], ['DEL', 'Дели'], ['BOM', 'Мумбаи'], ['GOI', 'Гоа'],
  ['TLV', 'Тель-Авив'], ['SSH', 'Шарм-эль-Шейх'], ['HRG', 'Хургада'],
  ['HND', 'Токио'], ['ICN', 'Сеул'], ['HKG', 'Гонконг'], ['SIN', 'Сингапур'],
  ['CMB', 'Коломбо'], ['MLE', 'Мале'], ['PNH', 'Пномпень'], ['VTE', 'Вьентьян'],
];


// Страны и их главные аэропорты (для поиска и списков направлений).
const COUNTRIES = [
  ['RU', 'Россия', 'SVO'], ['KZ', 'Казахстан', 'ALA'], ['UZ', 'Узбекистан', 'TAS'],
  ['KG', 'Киргизия', 'FRU'], ['GE', 'Грузия', 'TBS'], ['AM', 'Армения', 'EVN'],
  ['AZ', 'Азербайджан', 'GYD'], ['BY', 'Беларусь', 'MSQ'], ['MD', 'Молдова', 'KIV'],
  ['TR', 'Турция', 'IST'], ['AE', 'ОАЭ', 'DXB'], ['CN', 'Китай', 'PEK'],
  ['TH', 'Таиланд', 'BKK'], ['VN', 'Вьетнам', 'HAN'], ['KH', 'Камбоджа', 'PNH'],
  ['LA', 'Лаос', 'VTE'], ['MM', 'Мьянма', 'RGN'], ['ID', 'Индонезия', 'DPS'],
  ['MY', 'Малайзия', 'KUL'], ['SG', 'Сингапур', 'SIN'], ['IN', 'Индия', 'DEL'],
  ['IL', 'Израиль', 'TLV'], ['EG', 'Египет', 'HRG'], ['JP', 'Япония', 'HND'],
  ['KR', 'Южная Корея', 'ICN'], ['HK', 'Гонконг', 'HKG'], ['MO', 'Макао', 'MFM'],
  ['LK', 'Шри-Ланка', 'CMB'], ['MV', 'Мальдивы', 'MLE'], ['US', 'США', 'JFK'],
  ['AE2', 'ОАЭ', 'DXB'], ['CZ', 'Чехия', 'PRG'], ['PL', 'Польша', 'WAW'],
  ['ES', 'Испания', 'MAD'], ['PT', 'Португалия', 'LIS'], ['FR', 'Франция', 'CDG'],
  ['DE', 'Германия', 'FRA'], ['IT', 'Италия', 'FCO'], ['GB', 'Великобритания', 'LHR'],
  ['NL', 'Нидерланды', 'AMS'], ['GR', 'Греция', 'ATH'], ['SA', 'Саудовская Аравия', 'JED'],
  ['QA', 'Катар', 'DOH'], ['JO', 'Иордания', 'AMM'], ['IR', 'Иран', 'IKA'],
  ['PK', 'Пакистан', 'KHI'], ['NP', 'Непал', 'KTM'], ['MA', 'Марокко', 'CMN'],
  ['TN', 'Тунис', 'TUN'], ['DZ', 'Алжир', 'ALG'], ['HR', 'Хорватия', 'SPU'],
  ['RS', 'Сербия', 'BEG'], ['SI', 'Словения', 'LJU'], ['UA', 'Украина', 'IEV'],
  ['CH', 'Швейцария', 'ZRH'], ['AT', 'Австрия', 'VIE'], ['BE', 'Бельгия', 'BRU'],
  ['CA', 'Канада', 'YYZ'], ['AU', 'Австралия', 'SYD'], ['NZ', 'Новая Зеландия', 'AKL'],
  ['FJ', 'Фиджи', 'NAN'], ['ZA', 'ЮАР', 'JNB'], ['KE', 'Кения', 'NBO'],
  ['TZ', 'Танзания', 'DAR'], ['KZ2', 'Казахстан', 'NQZ'],
];

const ROUTES = (() => {
  const out = [];
  for (const [code, name] of CITIES) {
    if (code === 'SVO') continue;
    out.push({ o: code, d: 'SVO', from: name, to: 'Москва' });
    out.push({ o: 'SVO', d: code, from: 'Москва', to: name });
  }
  out.push({ o: 'UFO', d: 'SVO', from: 'Южно-Сахалинск', to: 'Москва' });
  out.push({ o: 'SVO', d: 'UFO', from: 'Москва', to: 'Южно-Сахалинск' });
  out.push({ o: 'HKT', d: 'UFO', from: 'Пхукет', to: 'Южно-Сахалинск' });
  out.push({ o: 'UFO', d: 'HKT', from: 'Южно-Сахалинск', to: 'Пхукет' });
  return out;
})();

const POPULAR_PLACES = ['Паттайя', 'Патонг', 'Таиланд', 'Сочи', 'Калининград', 'Алматы', 'Казахстан', 'Стамбул', 'Турция', 'Дубай', 'ОАЭ', 'Пхукет', 'Бангкок', 'Китай', 'Токио', 'Япония', 'Сочи, Адлер', 'Ко Самуи', 'Вьетнам', 'Индонезия'];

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
  .searchgrid{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:end}
  .searchbox{position:relative}
  .searchbox input{width:100%}
  .sugg{position:absolute;z-index:20;left:0;right:0;top:calc(100% + 4px);background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:0 6px 20px rgba(16,24,40,.14);max-height:280px;overflow:auto;display:none}
  .sugg.open{display:block}
  .sugg button{display:block;width:100%;text-align:left;border:0;border-radius:0;padding:9px 11px;background:#fff;cursor:pointer;border-bottom:1px solid var(--line)}
  .sugg button:hover{background:#f2f6ff}
  .sugg .n{font-weight:600}
  .sugg .m{font-size:12px;color:var(--muted)}
  .swap{border-radius:12px;padding:10px 12px;font-size:18px;line-height:1;cursor:pointer;background:#eef2ff;border-color:#dbe4ff;color:#1a3fa8}
  .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .chips button{padding:6px 10px;border-radius:999px;font-size:13px;background:#f1f5f9;border-color:#e2e8f0;color:#334155}
  .placeinfo{font-size:12px;color:var(--muted);margin-top:6px;min-height:16px}
  .note{margin-top:10px;font-size:13px;color:#9a5b00;background:#fff4e5;border-radius:10px;padding:8px 10px;display:none}
  .note.on{display:block}
  .conn{margin-bottom:14px}
  .conn h2{margin:0 0 4px;font-size:16px}
  .conn .csub{color:var(--muted);font-size:12px;margin-bottom:10px}
  .copt{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px;border-radius:12px;border:1px solid var(--line);margin-bottom:8px;background:#fff}
  .copt .cd{font-weight:600;font-size:14px}
  .copt .cr{font-size:12px;color:var(--muted);flex:1;min-width:180px}
  .copt .cp{font-weight:700;font-size:15px;color:#126b42;white-space:nowrap}
  .hub{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#1a3fa8;margin-right:6px}
  @media (max-width:640px){.searchgrid{grid-template-columns:1fr;}.swap{justify-self:center}}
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
    <div class="label" style="font-weight:600;margin-bottom:8px">Поиск по месту</div>
    <div class="searchgrid">
      <div class="searchbox">
        <label>Откуда (город, курорт, район)</label>
        <input type="text" id="qOrigin" placeholder="например: Патонг или Астана" autocomplete="off">
        <div class="sugg" id="sOrigin"></div>
        <div class="placeinfo" id="iOrigin"></div>
      </div>
      <button class="swap" id="swap" title="Поменять местами">⇄</button>
      <div class="searchbox">
        <label>Куда (город, курорт, район)</label>
        <input type="text" id="qDest" placeholder="например: Сочи" autocomplete="off">
        <div class="sugg" id="sDest"></div>
        <div class="placeinfo" id="iDest"></div>
      </div>
    </div>
    <div class="chips" id="chips"></div>
    <div class="note" id="noData"></div>
  </div>

  <div class="panel">
    <div class="row">
      <div><label>Откуда</label><select id="origin"></select></div>
      <div><label>Куда</label><select id="destination"></select></div>
      <div><label>С</label><input type="date" id="from"></div>
      <div><label>По</label><input type="date" id="to"></div>
      <div><label>Пересадки</label><select id="transfers">
        <option value="0">Прямой рейс</option>
        <option value="1" selected>Любой вариант (с пересадками)</option>
      </select></div>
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

  <div class="panel conn" id="conn" style="display:none">
    <h2>С пересадками</h2>
    <div class="csub">Варианты через хабы: два сегмента, пересадка 1–3 дня, цена — сумма сегментов.</div>
    <div id="connList"></div>
  </div>

  <div class="panel details">
    <div style="font-weight:600" id="dTitle">Выберите дату</div>
    <div class="grid2" id="dBody"></div>
  </div>

  <div class="foot">
    Источник цен: Авиакасса (ключ не нужен) — прямые рейсы и варианты с пересадкой через хабы.
    График в PNG: <a id="png" href="#">скачать</a>.
  </div>
</div>

<script>
const ROUTES = ${routes};
const POPULAR = ${JSON.stringify(POPULAR_PLACES)};
const COUNTRIES = ${JSON.stringify(COUNTRIES.map(c=>[c[1],c[2]]))};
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
  const cg = '<optgroup label="Страны">';
  const seen = new Set(codes);
  const copt = COUNTRIES.map(([nm, code]) => seen.has(code) ? '' :
    '<option value="' + code + '">' + nm + ' (' + code + ')</option>').join('');
  if (copt) {
    o.insertAdjacentHTML('beforeend', cg + copt + '</optgroup>');
    d.insertAdjacentHTML('beforeend', cg + copt + '</optgroup>');
  }
  o.value = 'UFO'; d.value = 'SVO';
  const today = new Date();
  const from = new Date(today.getTime() + 3 * 864e5);
  const to = new Date(today.getTime() + 45 * 864e5);
  $('#from').value = from.toISOString().slice(0, 10);
  $('#to').value = to.toISOString().slice(0, 10);
}

// ── Поиск по местам ────────────────────────────────────────────────────────
const PLACE_STATE = { origin: null, dest: null };

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function airportLabel(p) {
  const a = p.airport || {};
  return 'аэропорт ' + (a.iata || '—') + (a.distance_km != null ? ', ' + a.distance_km + ' км' : '');
}

function ensureOption(select, code, label) {
  let opt = select.querySelector('option[value="' + code + '"]');
  if (!opt) {
    opt = document.createElement('option');
    opt.value = code;
    select.appendChild(opt);
  }
  opt.textContent = label;
}

function setPlace(which, p) {
  if (!p) return;
  const code = (p.airport && p.airport.iata) || '';
  if (!code) return;
  const select = which === 'origin' ? $('#origin') : $('#destination');
  const label = p.name + (p.country ? ' (' + p.country + ')' : '') + ' — ' + code;
  ensureOption(select, code, label);
  select.value = code;
  PLACE_STATE[which] = { name: p.name, country: p.country, code, dist: p.airport && p.airport.distance_km };
  const info = which === 'origin' ? $('#iOrigin') : $('#iDest');
  info.textContent = p.name + (p.country ? ' (' + p.country + ')' : '') + ' → ' + airportLabel(p);
  const inp = which === 'origin' ? $('#qOrigin') : $('#qDest');
  inp.value = p.name;
  closeSuggestions(which);
  load();
}

function closeSuggestions(which) {
  const el = which === 'origin' ? $('#sOrigin') : $('#sDest');
  el.classList.remove('open'); el.innerHTML = '';
}

function renderSuggestions(which, items) {
  const el = which === 'origin' ? $('#sOrigin') : $('#sDest');
  if (!items.length) { el.classList.remove('open'); el.innerHTML = ''; return; }
  el.innerHTML = items.map((p, i) =>
    '<button data-i="' + i + '"><div class="n">' + escHtml(p.name) + '</div>' +
    '<div class="m">' + escHtml(p.country || '') + ' · ' + escHtml(airportLabel(p)) +
    ' · ' + escHtml(p.type === 'district' ? 'район' : p.type === 'airport' ? 'аэропорт' : 'город') + '</div></button>'
  ).join('');
  el.classList.add('open');
  el.onclick = (e) => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    setPlace(which, items[+b.dataset.i]);
  };
}

function makeSearch(which) {
  const inp = which === 'origin' ? $('#qOrigin') : $('#qDest');
  let timer = null, seq = 0;
  const doSearch = () => {
    const q = inp.value.trim();
    if (q.length < 2) { closeSuggestions(which); return; }
    const my = ++seq;
    fetch('/api/places?q=' + encodeURIComponent(q) + '&lang=ru', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (my === seq) renderSuggestions(which, (d.results || []).slice(0, 8)); })
      .catch(() => {});
  };
  inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(doSearch, 300); });
  inp.addEventListener('focus', () => { if (inp.value.trim().length >= 2) doSearch(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = which === 'origin' ? $('#sOrigin').querySelector('button') : $('#sDest').querySelector('button');
      if (first) first.click();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.searchbox')) closeSuggestions(which);
  });
}

function renderChips() {
  $('#chips').innerHTML = POPULAR.map((p) => '<button data-p="' + escHtml(p) + '">' + escHtml(p) + '</button>').join('');
  $('#chips').onclick = (e) => {
    const b = e.target.closest('button[data-p]'); if (!b) return;
    const q = b.dataset.p;
    const inp = $('#qOrigin');
    inp.value = q;
    fetch('/api/place?q=' + encodeURIComponent(q) + '&lang=ru', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (d.result) setPlace('origin', d.result); })
      .catch(() => {});
  };
}

function swapDirection() {
  const o = $('#origin'), d = $('#destination');
  const ov = o.value, dv = d.value;
  const oText = $('#qOrigin').value, dText = $('#qDest').value;
  o.value = dv; d.value = ov;
  $('#qOrigin').value = dText; $('#qDest').value = oText;
  const os = PLACE_STATE.origin, ds = PLACE_STATE.dest;
  PLACE_STATE.origin = ds; PLACE_STATE.dest = os;
  $('#iOrigin').textContent = ds ? ds.name + ' → аэропорт ' + ds.code : '';
  $('#iDest').textContent = os ? os.name + ' → аэропорт ' + os.code : '';
  load();
}

const QUICK = ['UFO', 'SVO', 'KHV', 'IKT', 'VVO', 'AER', 'KGD', 'ALA', 'TAS', 'TBS', 'IST', 'AYT', 'DXB', 'HKT', 'BKK', 'DPS'];

function quickRoutes() {
  const list = QUICK.map((c) => ROUTES.find((r) => r.o === c && r.d === 'SVO') || ROUTES.find((r) => r.d === c && r.o === 'SVO')).filter(Boolean);
  $('#quick').innerHTML = list.map((r, i) =>
    '<button data-i="' + i + '">' + r.from + ' → ' + r.to + '</button>').join('');
  $('#quick').onclick = (e) => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const r = list[+b.dataset.i];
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
  const transfers = $('#transfers').value;
  const url = '/api/prices?origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(destination) +
    '&from=' + from + '&to=' + to + '&transfers=' + transfers;
  $('#png').href = '/chart.png?origin=' + origin + '&destination=' + destination + '&from=' + from + '&to=' + to + '&mode=both&transfers=' + transfers;
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    const data = await resp.json();
    DATA = data;
    $('#src').textContent = 'источник: ' + (data.source || '—');
    const connN = (data.connections && data.connections.options) ? data.connections.options.length : 0;
    $('#status').textContent = 'цен: ' + (data.prices ? data.prices.length : 0) +
      (connN ? ' · связок: ' + connN : '') +
      ' · обновлено: ' + (data.generated_at || '—');
    $('#stale').style.display = data.stale ? 'inline-block' : 'none';
    const n = (data.prices || []).length;
    const note = $('#noData');
    const conn = data.connections || null;
    if (!n && connN) {
      note.classList.add('on');
      note.textContent = 'Прямых рейсов по направлению ' + origin + ' → ' + destination + ' нет — показаны варианты с пересадкой.';
    } else if (!n) {
      note.classList.add('on');
      note.textContent = 'По направлению ' + origin + ' → ' + destination + ' данных пока нет (цены собираются автоматически). '
        + 'Можно выбрать другое место или вернуться позже.';
    } else if (transfers === '1' && connN) {
      note.classList.add('on');
      note.textContent = 'Режим «Любой вариант»: прямых рейсов ' + n + ' шт., вариантов с пересадкой — ' + connN + '. '
        + 'В календаре — лучшая цена на дату (прямой или с пересадкой).';
    } else note.classList.remove('on');
    renderConnections(conn);
    render();
  } catch (e) {
    $('#status').textContent = 'ошибка загрузки';
    $('#status').className = 'badge err';
  }
}

function renderConnections(conn) {
  const box = $('#conn'), list = $('#connList');
  const opts = (conn && conn.options) || [];
  if (!opts.length) { box.style.display = 'none'; list.innerHTML = ''; return; }
  box.style.display = 'block';
  list.innerHTML = opts.map((o) => {
    const seg = (o.segments || []).map((s) => s.origin + '→' + s.destination + ' ' + s.date + ' — ' + fmt(s.price)).join('<br>');
    return '<div class="copt"><div class="cd">' + o.date + ' → ' + o.arrival_date + '</div>' +
      '<div class="cr"><span class="hub">' + escHtml(o.hub) + '</span>' + escHtml(o.hub_name || '') +
      (o.layover_days ? ' · пересадка ' + o.layover_days + ' дн.' : '') + '<br>' + seg + '</div>' +
      '<div class="cp">' + fmt(o.price) + '</div></div>';
  }).join('');
}

function render() {
  const wrap = $('#months');
  const useCombined = $('#transfers').value === '1' && (DATA.combined || []).length;
  const list = useCombined ? DATA.combined : (DATA.prices || []);
  const byDate = new Map(list.map(p => [p.date, p]));
  const values = list.map(p => p.price).filter(v => v != null);
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  const best = list.reduce((a, p) => (a == null || p.price < a.price ? p : a), null);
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
    const monthPrices = list.filter(p => p.date.slice(0, 7) === ym);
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
    ['Тип', p.transfers ? ('с пересадкой через ' + (p.hub_name || p.hub)) : 'прямой рейс'],
    ['Сегменты', (p.segments || []).map(s => s.origin + '→' + s.destination + ' ' + s.date + ' — ' + fmt(s.price)).join('; ') || '—'],
    ['Источник', p.source || '—'],
    ['Обновлено', p.checked_at ? new Date(p.checked_at).toLocaleString('ru-RU') : '—'],
    ['Изменение', p.prev_price ? ('было ' + fmt(p.prev_price) + ' → стало ' + fmt(p.price)) : 'первый замер'],
    ['Замеров в истории', p.history ? p.history.length : 1],
  ];
  $('#dBody').innerHTML = rows.map(([k, v]) => '<div class="kv"><span>' + k + '</span><b>' + v + '</b></div>').join('');
}

fillSelects();
// Параметры ссылки: ?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15&transfers=1
(function applyQuery() {
  const q = new URLSearchParams(location.search);
  const setSel = (sel, val) => {
    if (!val) return;
    const el = $(sel);
    if (!el) return;
    if (!el.querySelector('option[value="' + val + '"]')) {
      const o = document.createElement('option'); o.value = val; o.textContent = val; el.appendChild(o);
    }
    el.value = val;
  };
  setSel('#origin', (q.get('origin') || '').toUpperCase());
  setSel('#destination', (q.get('destination') || '').toUpperCase());
  if (q.get('from')) $('#from').value = q.get('from');
  if (q.get('to')) $('#to').value = q.get('to');
  if (q.get('transfers')) $('#transfers').value = q.get('transfers');
})();
quickRoutes();
renderChips();
makeSearch('origin');
makeSearch('dest');
$('#swap').onclick = swapDirection;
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
