/**
 * Mini App «Календарь цен» — HTML/CSS/JS.
 * Тёмная бирюзовая гамма, крупные числа, итоговый блок по маршруту,
 * календарь и график на одном экране, без горизонтальной прокрутки на 430 px.
 * Работает и как обычная страница, и как Telegram Mini App (window.Telegram.WebApp).
 */

const CITIES = [
  ['UFO', 'Южно-Сахалинск'], ['KHV', 'Хабаровск'], ['IKT', 'Иркутск'], ['VVO', 'Владивосток'],
  ['SVO', 'Москва'], ['AER', 'Сочи'], ['KGD', 'Калининград'], ['LED', 'Санкт-Петербург'],
  ['ALA', 'Алматы'], ['NQZ', 'Астана'], ['SCO', 'Актау'], ['CIT', 'Шымкент'],
  ['TAS', 'Ташкент'], ['SKD', 'Самарканд'], ['FRU', 'Бишкек'], ['TBS', 'Тбилиси'],
  ['BUS', 'Батуми'], ['EVN', 'Ереван'], ['GYD', 'Баку'], ['MSQ', 'Минск'], ['KIV', 'Кишинёв'],
  ['IST', 'Стамбул'], ['AYT', 'Анталия'], ['DLM', 'Даламан'], ['GZP', 'Газипаша'],
  ['DXB', 'Дубай'], ['AUH', 'Абу-Даби'], ['SHJ', 'Шарджа'],
  ['PEK', 'Пекин'], ['PVG', 'Шанхай'], ['CAN', 'Гуанчжэу'], ['SZX', 'Шэньчжэнь'],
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
  out.push({ o: 'UTP', d: 'UFO', from: 'Паттайя', to: 'Южно-Сахалинск' });
  out.push({ o: 'UFO', d: 'UTP', from: 'Южно-Сахалинск', to: 'Паттайя' });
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
<title>Стриж Авиабилеты — итог по маршруту</title>
<style>
  :root{
    --bg:#06211f; --bg2:#081d24; --card:#0d302e; --card2:#11403c; --ink:#eaf7f5; --muted:#8fb3b0;
    --line:#1d514d; --teal:#2fd6b6; --teal2:#19b394; --amber:#f5b942; --red:#f4685b; --violet:#8f7cf0;
  }
  *{box-sizing:border-box}
  html,body{max-width:100%;overflow-x:hidden}
  body{margin:0;background:radial-gradient(1200px 600px at 80% -10%, #0d4a44 0%, var(--bg) 60%) fixed;background-color:var(--bg);
       color:var(--ink);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  .wrap{max-width:960px;margin:0 auto;padding:14px 12px 56px}
  header{display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap}
  .logo{width:36px;height:36px;border-radius:11px;background:linear-gradient(135deg,var(--teal),#1f7fd1);display:grid;place-items:center;color:#04201d;font-weight:800;font-size:18px}
  h1{font-size:19px;margin:0;letter-spacing:.2px}
  .sub{color:var(--muted);font-size:13px}
  .mode{margin-left:auto;font-size:11px;padding:4px 10px;border-radius:999px;background:var(--card2);border:1px solid var(--line);color:var(--muted)}
  .mode.tg{background:rgba(47,214,182,.14);border-color:var(--teal2);color:var(--teal)}
  .panel{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:12px}
  .panel h2{margin:0 0 10px;font-size:16px;display:flex;align-items:center;gap:8px}
  .row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end}
  .row>div{flex:1 1 150px;min-width:0}
  label{display:block;font-size:12px;color:var(--muted);margin-bottom:4px}
  select,input,button{font:inherit;padding:9px 10px;border:1px solid var(--line);border-radius:10px;background:#082724;color:var(--ink);max-width:100%}
  select{width:100%}
  button{color:var(--ink);cursor:pointer}
  button.primary{background:linear-gradient(135deg,var(--teal),var(--teal2));border-color:transparent;color:#04201d;font-weight:700}
  button.primary:hover{filter:brightness(1.08)}
  .quick{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .quick button{padding:6px 11px;border-radius:999px;font-size:13px;background:#0b3330;border-color:var(--line);color:#bfe6df}
  .badge{display:inline-block;font-size:12px;padding:4px 10px;border-radius:999px;background:#0b3330;border:1px solid var(--line);color:var(--muted)}
  .badge.warn{background:rgba(245,185,66,.14);border-color:#8a6a1e;color:var(--amber)}
  .badge.ok{background:rgba(47,214,182,.14);border-color:var(--teal2);color:var(--teal)}
  .badge.bad{background:rgba(244,104,91,.14);border-color:#8c3b33;color:var(--red)}
  .badge.off{opacity:.55}

  /* Итоговый блок */
  .sumhero{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px}
  .sumhero .big{font-size:38px;font-weight:800;line-height:1;color:var(--teal);letter-spacing:-1px}
  .sumhero .big small{font-size:16px;font-weight:600;color:var(--muted)}
  .sumhero .cap{font-size:12px;color:var(--muted);margin-top:4px}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
  .kpi{background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:9px 11px}
  .kpi span{display:block;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.4px}
  .kpi b{font-size:19px;font-weight:800}
  .kpi b i{font-style:normal;font-size:12px;color:var(--muted);font-weight:600}
  .segs{margin-top:10px;display:flex;flex-direction:column;gap:6px}
  .seg{display:flex;gap:10px;align-items:center;background:#0b3330;border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:13px;flex-wrap:wrap}
  .seg .code{font-weight:800;color:var(--teal);min-width:86px}
  .seg .when{color:var(--muted);font-size:12px}
  .seg .money{margin-left:auto;font-weight:800}
  .why{background:rgba(245,185,66,.1);border:1px solid #7a5f1d;border-radius:12px;padding:10px 12px;margin-top:10px}
  .why b{color:var(--amber)}
  .why ul{margin:6px 0 0;padding-left:18px}
  .why li{margin:3px 0;font-size:13px}

  .months{display:flex;flex-direction:column;gap:12px}
  .month{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px}
  .month h3{margin:0 0 8px;font-size:15px;display:flex;align-items:center;gap:8px}
  .grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
  .wd{text-align:center;color:var(--muted);font-size:11px;padding-bottom:2px}
  .cell{position:relative;border-radius:9px;padding:5px 2px;min-height:56px;border:2px solid transparent;text-align:center;cursor:pointer;overflow:hidden}
  .cell .d{font-size:11px;color:#cfe9e6}
  .cell .p{font-weight:800;font-size:12px;margin-top:2px}
  .cell .u{font-size:9px;color:rgba(0,0,0,.55);font-weight:700}
  .cell .delta{position:absolute;top:2px;right:3px;font-size:9px;font-weight:800}
  .cell.down{color:#0c3d2f}.cell.up{color:#7a1c11}
  .cell.best{border-color:var(--teal);box-shadow:0 0 0 3px rgba(47,214,182,.18)}
  .cell.empty{background:#0a2826;color:#3d6b67;cursor:default}
  .bars{display:flex;align-items:flex-end;gap:2px;height:56px;margin:10px 0 4px}
  .bars .b{flex:1;background:linear-gradient(180deg,var(--teal),var(--teal2));border-radius:3px 3px 0 0;min-height:3px;position:relative}
  .bars .b span{position:absolute;top:-16px;left:50%;transform:translateX(-50%);font-size:9px;color:var(--muted)}
  .legend{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--muted);margin-top:8px;flex-wrap:wrap}
  .grad{height:9px;width:120px;border-radius:999px;background:linear-gradient(90deg,#2fd6b6,#f5b942,#f4685b)}

  .conn .copt{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:9px 10px;border-radius:12px;border:1px solid var(--line);margin-bottom:8px;background:#0b3330}
  .conn .cd{font-weight:700;font-size:14px}
  .conn .cr{font-size:12px;color:var(--muted);flex:1;min-width:170px}
  .conn .cp{font-weight:800;font-size:15px;color:var(--teal);white-space:nowrap}
  .hub{display:inline-block;font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(47,214,182,.14);color:var(--teal);margin-right:6px}
  .src{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:12px;margin-bottom:7px;background:#0b3330;flex-wrap:wrap}
  .src .n{font-weight:700;font-size:14px}
  .src .d{font-size:12px;color:var(--muted);flex:1;min-width:180px}
  .air{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 10px;border:1px solid var(--line);border-radius:12px;margin-bottom:7px;background:#0b3330}
  .air a{color:var(--teal);font-weight:700;text-decoration:none;font-size:14px}
  .air .d{font-size:12px;color:var(--muted);flex:1;min-width:150px}
  .air .code{font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(143,124,240,.18);color:#b3a6ff}

  .searchgrid{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:end}
  .searchbox{position:relative;min-width:0}
  .searchbox input{width:100%}
  .sugg{position:absolute;z-index:20;left:0;right:0;top:calc(100% + 4px);background:#0b3330;border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.5);max-height:260px;overflow:auto;display:none}
  .sugg.open{display:block}
  .sugg button{display:block;width:100%;text-align:left;border:0;border-radius:0;padding:8px 10px;background:#0b3330;color:var(--ink);cursor:pointer;border-bottom:1px solid var(--line)}
  .sugg button:hover{background:#12423d}
  .sugg .n{font-weight:600}
  .sugg .m{font-size:11px;color:var(--muted)}
  .swap{border-radius:12px;padding:10px 12px;font-size:18px;line-height:1;cursor:pointer;background:#0b3330;border-color:var(--line);color:var(--teal)}
  .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
  .chips button{padding:6px 11px;border-radius:999px;font-size:13px;background:#0b3330;border-color:var(--line);color:#bfe6df}
  .placeinfo{font-size:12px;color:var(--muted);margin-top:6px;min-height:16px}
  .foot{color:var(--muted);font-size:12px;margin-top:14px;line-height:1.6}
  .foot a{color:var(--teal)}
  .err{color:var(--red);font-size:13px}
  @media (max-width:520px){
    .searchgrid{grid-template-columns:1fr}
    .swap{justify-self:center}
    .sumhero .big{font-size:32px}
    .cell{min-height:50px}
    .kpi b{font-size:17px}
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="logo">С</div>
    <div>
      <h1>Стриж Авиабилеты</h1>
      <div class="sub">Итог по маршруту: цены, даты, варианты</div>
    </div>
    <div class="mode" id="mode">режим: браузер</div>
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
  </div>

  <div class="panel">
    <div class="row">
      <div><label>Откуда</label><select id="origin"></select></div>
      <div><label>Куда</label><select id="destination"></select></div>
      <div><label>С</label><input type="date" id="from"></div>
      <div><label>По</label><input type="date" id="to"></div>
    </div>
    <div class="row" style="margin-top:10px">
      <div><label>Пересадки</label><select id="transfers">
        <option value="0">Только прямой рейс</option>
        <option value="1" selected>Любой вариант</option>
      </select></div>
      <div><label>Глубина пересадок</label><select id="maxTransfers">
        <option value="1">до 1 пересадки</option>
        <option value="2">до 2 пересадок</option>
        <option value="3">до 3 пересадок</option>
      </select></div>
      <div><label>Макс. пересадка</label><select id="maxLayover">
        <option value="1">1 день</option>
        <option value="2">2 дня</option>
        <option value="3" selected>3 дня</option>
      </select></div>
      <div><label>Туда-обратно</label><select id="roundTrip">
        <option value="0">Только туда</option>
        <option value="1">Туда и обратно</option>
      </select></div>
      <div style="flex:0 0 auto"><button class="primary" id="refresh">Обновить</button></div>
    </div>
    <div class="quick" id="quick"></div>
    <div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <span class="badge" id="status">загрузка…</span>
      <span class="badge" id="src"></span>
      <span class="badge warn" id="stale" style="display:none">данные устарели</span>
    </div>
  </div>

  <div class="panel" id="summaryPanel">
    <h2>Итог по маршруту <span class="badge" id="sumRoute"></span></h2>
    <div class="sumhero">
      <div>
        <div class="big" id="sumMin">—</div>
        <div class="cap">минимальная цена за период</div>
      </div>
      <div style="flex:1;min-width:180px">
        <div class="kpis" id="kpis"></div>
      </div>
    </div>
    <div id="sumBest"></div>
    <div id="sumWhy"></div>
    <div id="sumRT"></div>
    <div style="margin-top:10px;font-size:12px;color:var(--muted)" id="sumMeta"></div>
  </div>

  <div class="months" id="months"></div>

  <div class="panel conn" id="conn" style="display:none">
    <h2>С пересадками</h2>
    <div class="csub" style="color:var(--muted);font-size:12px;margin-bottom:10px">Варианты через хабы: сумма цен сегментов, пересадка — в днях.</div>
    <div id="connList"></div>
  </div>

  <div class="panel">
    <h2>Площадки</h2>
    <div id="srcList"></div>
  </div>

  <div class="panel">
    <h2>Проверить у авиакомпании</h2>
    <div id="airList"></div>
  </div>

  <div class="panel">
    <h2 id="dTitle">Выберите дату</h2>
    <div class="kpis" id="dBody"></div>
  </div>

  <div class="foot">
    Цены: UniTicket (через Авиакассу) — реальные предложения по датам, без ключа.
    График в PNG: <a id="png" href="#">скачать</a>.
    Данные обновляются сборщиком раз в час; «данные устарели» означает, что последний замер старше 6 часов.
  </div>
</div>

<script>
const ROUTES = ${routes};
const POPULAR = ${JSON.stringify(POPULAR_PLACES)};
const COUNTRIES = ${JSON.stringify(COUNTRIES.map(c=>[c[1],c[2]]))};
const STALE_HOURS = ${staleHours};
const $ = (s) => document.querySelector(s);
const fmt = (n) => (n==null ? '—' : new Intl.NumberFormat('ru-RU').format(n) + ' ₽');
const dt = (iso) => { try { return new Date(iso).toLocaleString('ru-RU'); } catch (e) { return '—'; } };
let DATA = { prices: [], combined: [], connections: null, summary: null, sources: [], sources_catalog: [] };

function fillSelects() {
  const o = $('#origin'), d = $('#destination');
  const codes = [...new Set(ROUTES.flatMap(r => [r.o, r.d]))];
  for (const c of codes) {
    const label = ROUTES.find(r => r.o === c) || ROUTES.find(r => r.d === c);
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
    '<button data-i="' + i + '">' + escHtml(r.from) + ' → ' + escHtml(r.to) + '</button>').join('');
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
  if (max === min) return 'background:#2fd6b6;color:#04201d';
  const t = (p - min) / (max - min);
  let r, g, b;
  if (t < .5) { const k = t / .5; r = 47 + (245 - 47) * k; g = 214 + (185 - 214) * k; b = 182 + (66 - 182) * k; }
  else { const k = (t - .5) / .5; r = 245 + (244 - 245) * k; g = 185 + (104 - 185) * k; b = 66 + (91 - 66) * k; }
  return 'background:rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ');color:#04201d';
}

// ── Загрузка ──────────────────────────────────────────────────────────────
async function load() {
  const origin = $('#origin').value, destination = $('#destination').value;
  const from = $('#from').value, to = $('#to').value;
  if (!origin || !destination || !from || !to) return;
  $('#status').textContent = 'загрузка…';
  $('#stale').style.display = 'none';
  const transfers = $('#transfers').value;
  const maxTransfers = $('#maxTransfers').value;
  const maxLayover = $('#maxLayover').value;
  const roundTrip = $('#roundTrip').value;
  const qs = 'origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(destination) +
    '&from=' + from + '&to=' + to + '&transfers=' + transfers +
    '&max_transfers=' + maxTransfers + '&max_layover=' + maxLayover + '&round_trip=' + roundTrip;
  $('#png').href = '/chart.png?origin=' + origin + '&destination=' + destination + '&from=' + from + '&to=' + to + '&mode=both&transfers=' + transfers;
  try {
    const resp = await fetch('/api/prices?' + qs, { cache: 'no-store' });
    const data = await resp.json();
    DATA = data;
    $('#src').textContent = 'источник: ' + (data.source || '—');
    const connN = (data.connections && data.connections.options) ? data.connections.options.length : 0;
    $('#status').textContent = 'цен: ' + (data.prices ? data.prices.length : 0) +
      (connN ? ' · связок: ' + connN : '') +
      ' · обновлено: ' + (data.generated_at ? dt(data.generated_at) : '—');
    $('#stale').style.display = data.stale ? 'inline-block' : 'none';
    renderSummary(data.summary || null);
    renderConnections(data.connections);
    renderSources(data);
    loadAirlines(origin, destination);
    render();
  } catch (e) {
    $('#status').textContent = 'ошибка загрузки';
    $('#status').className = 'badge err';
  }
}

// ── Итоговый блок ─────────────────────────────────────────────────────────
function renderSummary(s) {
  const box = $('#summaryPanel');
  if (!s) { $('#sumMin').textContent = '—'; $('#kpis').innerHTML = ''; return; }
  $('#sumRoute').textContent = s.origin + ' → ' + s.destination + ' · ' + s.from + ' — ' + s.to;
  $('#sumMin').innerHTML = s.min_price != null ? fmt(s.min_price) + ' <small>' + (s.min_price_date || '') + '</small>' : 'нет данных';

  const kpis = [
    ['Медиана', s.median_price != null ? fmt(s.median_price) : '—'],
    ['Лучшая дата вылета', s.best_departure_date || '—'],
    ['Лучшая дата возврата', s.best_return_date || '—'],
    ['Дат найдено', s.dates_found],
    ['Прямых / связок', s.direct_dates + ' / ' + s.connection_dates],
    ['Хабы', (s.hubs_used && s.hubs_used.length) ? s.hubs_used.join(', ') : '—'],
  ];
  $('#kpis').innerHTML = kpis.map(([k, v]) => '<div class="kpi"><span>' + k + '</span><b>' + escHtml(String(v)) + '</b></div>').join('');

  // Разбивка лучшего варианта по сегментам.
  const best = s.best;
  let bestHtml = '';
  if (best) {
    bestHtml = '<div style="font-weight:700;font-size:14px;margin-top:12px">Лучший вариант: ' +
      fmt(best.price) + ' · ' + best.date + ' → ' + (best.arrival_date || best.date) +
      (best.transfers ? ' · пересадок: ' + best.transfers + (best.layover_days ? ' (' + best.layover_days + ' дн.)' : '') + (best.hub ? ' · ' + escHtml(best.hub) : '') : ' · прямой рейс') +
      '</div><div class="segs">';
    for (const seg of (best.segments || [])) {
      bestHtml += '<div class="seg"><span class="code">' + escHtml(seg.origin) + ' → ' + escHtml(seg.destination) + '</span>' +
        '<span class="when">' + escHtml(seg.date) + '</span>' +
        '<span class="money">' + fmt(seg.price) + '</span></div>';
    }
    bestHtml += '</div>';
  }
  $('#sumBest').innerHTML = bestHtml;

  // Почему так мало вариантов.
  const reasons = s.reasons || [];
  $('#sumWhy').innerHTML = reasons.length
    ? '<div class="why"><b>Почему так мало вариантов</b><ul>' +
      reasons.map((r) => '<li>' + escHtml(r.text) + '</li>').join('') + '</ul></div>'
    : '';

  // Туда-обратно.
  const rt = s.round_trip;
  $('#sumRT').innerHTML = rt
    ? '<div style="margin-top:12px;border-top:1px solid var(--line);padding-top:10px">' +
      '<div style="font-weight:700;font-size:14px">Туда-обратно: ' + fmt(rt.total) + '</div>' +
      '<div class="kpis" style="margin-top:8px">' +
      '<div class="kpi"><span>Туда</span><b>' + escHtml(rt.outbound_date || '—') + ' <i>' + fmt(rt.outbound_price) + '</i></b></div>' +
      '<div class="kpi"><span>Обратно</span><b>' + escHtml(rt.return_date || '—') + ' <i>' + fmt(rt.return_price) + '</i></b></div>' +
      '</div></div>'
    : '';

  $('#sumMeta').innerHTML = 'Обновлено: ' + (s.updated_at ? dt(s.updated_at) : '—') +
    (s.age_hours != null ? ' (' + s.age_hours + ' ч назад)' : '') +
    (s.stale ? ' · <span style="color:var(--amber)">данные устарели</span>' : ' · данные свежие') +
    ' · вариантов: ' + s.total_options;
}

function renderConnections(conn) {
  const box = $('#conn'), list = $('#connList');
  const opts = (conn && conn.options) || [];
  if (!opts.length) { box.style.display = 'none'; list.innerHTML = ''; return; }
  box.style.display = 'block';
  list.innerHTML = opts.map((o) => {
    const seg = (o.segments || []).map((s) => s.origin + '→' + s.destination + ' ' + s.date + ' — ' + fmt(s.price)).join('<br>');
    return '<div class="copt"><div class="cd">' + o.date + ' → ' + (o.arrival_date || o.date) + '</div>' +
      '<div class="cr"><span class="hub">' + escHtml(o.hub || '') + '</span>' + escHtml(o.hub_name || '') +
      (o.layover_days ? ' · пересадка ' + o.layover_days + ' дн.' : '') + '<br>' + seg + '</div>' +
      '<div class="cp">' + fmt(o.price) + '</div></div>';
  }).join('');
}

function renderSources(data) {
  const box = $('#srcList');
  const active = data.sources || [];
  const catalog = data.sources_catalog || [];
  const rows = [];
  for (const a of active) {
    const cls = a.status === 'ok' ? 'ok' : (a.status === 'disabled' ? 'off' : 'bad');
    const label = a.status === 'ok' ? 'отвечает' : (a.status === 'empty' ? 'пусто' : (a.status === 'disabled' ? 'отключён' : a.status));
    rows.push('<div class="src"><span class="n">' + escHtml(a.label || a.id) + '</span>' +
      '<span class="d">' + escHtml(a.detail || '') + '</span>' +
      '<span class="badge ' + cls + '">' + label + '</span>' +
      (a.offers ? '<span class="badge">' + a.offers + ' предл.</span>' : '') + '</div>');
  }
  for (const c of catalog) {
    if (active.some(a => a.id === c.id)) continue;
    const cls = c.enabled ? 'ok' : 'off';
    const label = c.enabled ? 'включён' : 'отключён';
    rows.push('<div class="src"><span class="n">' + escHtml(c.label) + '</span>' +
      '<span class="d">' + escHtml(c.note) + '</span>' +
      '<span class="badge ' + cls + '">' + label + ' · ' + escHtml(c.status) + '</span></div>');
  }
  box.innerHTML = rows.join('');
}

async function loadAirlines(origin, destination) {
  const box = $('#airList');
  try {
    const r = await fetch('/api/airlines?origin=' + origin + '&destination=' + destination, { cache: 'no-store' });
    const d = await r.json();
    if (!d.airlines || !d.airlines.length) { box.innerHTML = '<div style="color:var(--muted);font-size:13px">Перевозчики по этому направлению не найдены.</div>'; return; }
    box.innerHTML = '<div style="color:var(--muted);font-size:12px;margin-bottom:8px">' + escHtml(d.route_name) + ' · ' + escHtml(d.note) + '</div>' +
      d.airlines.map((a) => '<div class="air"><span class="code">' + escHtml(a.code) + '</span>' +
        '<a href="' + escHtml(a.url) + '" target="_blank" rel="noopener">' + escHtml(a.name) + '</a>' +
        '<span class="d">официальный сайт перевозчика</span></div>').join('');
  } catch (e) {
    box.innerHTML = '<div style="color:var(--muted);font-size:13px">Не удалось загрузить список перевозчиков.</div>';
  }
}

// ── Календарь + график на одном экране ───────────────────────────────────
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
        (delta ? '<span class="delta ' + (delta < 0 ? 'down' : 'up') + '">' + (delta < 0 ? '▼' : '▲') + '</span>' : '') +
        '<div class="d">' + day + '</div><div class="p">' + fmt(p.price).replace(' ₽','') + '</div><div class="u">₽</div></div>';
    }
    // Мини-график по месяцу: столбики по ценам.
    let bars = '';
    const maxH = 46;
    for (const p of monthPrices) {
      const h = max && min !== max ? Math.max(3, Math.round((p.price - min) / (max - min) * maxH)) : maxH / 2;
      bars += '<div class="b" style="height:' + h + 'px"><span>' + dayOf(p.date) + '</span></div>';
    }
    return '<div class="month"><h3>' + monthTitle(ym) +
      (bestOfMonth ? '<span class="badge ok">лучшая: ' + bestOfMonth.date + ' · ' + fmt(bestOfMonth.price) + '</span>' : '') +
      '</h3><div class="grid">' +
      ['пн','вт','ср','чт','пт','сб','вс'].map(x => '<div class="wd">' + x + '</div>').join('') + cells + '</div>' +
      (bars ? '<div class="bars">' + bars + '</div>' : '<div style="color:var(--muted);font-size:12px;margin-top:8px">Нет цен за месяц</div>') +
      '<div class="legend"><span>дешевле</span><span class="grad"></span><span>дороже</span>' +
      '<span style="margin-left:auto">значения: ' + monthPrices.length + '</span></div></div>';
  }).join('');
  wrap.onclick = (e) => {
    const c = e.target.closest('.cell[data-date]'); if (!c) return;
    showDetails(byDate.get(c.dataset.date));
  };
  if (best) showDetails(best);
}

function dayOf(date) { return String(date).slice(8, 10); }

function showDetails(p) {
  if (!p) { $('#dTitle').textContent = 'Выберите дату'; $('#dBody').innerHTML = ''; return; }
  $('#dTitle').textContent = p.date + ' — ' + fmt(p.price);
  const rows = [
    ['Цена', fmt(p.price)],
    ['Тип', p.transfers ? ('с пересадкой' + (p.transfer_count ? ' (пересадок: ' + p.transfer_count + ')' : '') + (p.hub_name ? ' через ' + p.hub_name : '')) : 'прямой рейс'],
    ['Сегменты', (p.segments || []).map(s => s.origin + '→' + s.destination + ' ' + s.date + ' — ' + fmt(s.price)).join('; ') || '—'],
    ['Источник', p.source || '—'],
    ['Обновлено', p.checked_at ? dt(p.checked_at) : '—'],
    ['Изменение', p.prev_price ? ('было ' + fmt(p.prev_price) + ' → стало ' + fmt(p.price)) : 'первый замер'],
  ];
  $('#dBody').innerHTML = rows.map(([k, v]) => '<div class="kpi"><span>' + k + '</span><b style="font-size:14px">' + escHtml(String(v)) + '</b></div>').join('');
}

fillSelects();
// Параметры ссылки: ?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15&transfers=1&max_transfers=1&max_layover=3&round_trip=0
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
  if (q.get('max_transfers')) $('#maxTransfers').value = q.get('max_transfers');
  if (q.get('max_layover')) $('#maxLayover').value = q.get('max_layover');
  if (q.get('round_trip')) $('#roundTrip').value = q.get('round_trip');
})();
quickRoutes();
renderChips();
makeSearch('origin');
makeSearch('dest');
$('#swap').onclick = swapDirection;
$('#refresh').onclick = load;
['#transfers', '#maxTransfers', '#maxLayover', '#roundTrip', '#from', '#to'].forEach((sel) => {
  const el = $(sel);
  if (el) el.addEventListener('change', load);
});
load();

// Telegram-режим: реальный initData, без data-public=1.
(function telegramMode() {
  const tg = window.Telegram && window.Telegram.WebApp;
  const el = $('#mode');
  if (tg && tg.initData) {
    el.className = 'mode tg';
    el.textContent = 'режим: Telegram · проверка initData…';
    try { tg.ready(); tg.expand(); } catch (e) {}
    if (tg.MainButton) {
      tg.MainButton.setText('Обновить цены');
      tg.MainButton.onClick(load);
    }
    fetch('/api/telegram/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData }),
      cache: 'no-store',
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok && d.user) {
          el.textContent = 'режим: Telegram · ' + (d.user.name || 'пользователь') + (d.user.handle ? ' ' + d.user.handle : '') + ' · initData подтверждён';
        } else if (d.reason === 'no_bot_token') {
          el.textContent = 'режим: Telegram · initData получен, серверная проверка отключена (нет токена бота)';
        } else {
          el.textContent = 'режим: Telegram · initData не прошёл проверку';
        }
      })
      .catch(() => { el.textContent = 'режим: Telegram · initData получен, сервер недоступен'; });
  } else {
    el.textContent = 'режим: браузер (Telegram initData не передан)';
  }
})();
</script>
</body>
</html>`;
}
