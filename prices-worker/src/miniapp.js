/**
 * Mini App «Стриж Авиабилеты» — формат старого меню (legacy-ui/foreign.html),
 * под наше API.
 *
 * Взят старый интерфейс как есть: та же структура, порядок блоков, форма,
 * расположение полей, вид результатов (карточка поиска → сводка маршрута →
 * найденные рейсы). Заменён ровно один блок — график цен: вместо столбчатого
 * мини-графика стоит календарь с цветовой шкалой цен (Ozon Travel-стиль) и
 * блок статистики.
 *
 * API не меняется: /api/prices, /api/summary, /api/places, /api/place,
 * /api/airlines, /api/routes, /chart.png, /chart.svg, /api/telegram/verify.
 */

import { COUNTRIES, COUNTRY_AIRPORT, CITIES } from './catalog.js';

const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

// Пресеты периода поиска — как в старом меню (короткие кнопки под датами).
const PERIODS = [
  ['week', 'Неделя'],
  ['2w', '2 недели'],
  ['month', 'Месяц'],
  ['3m', '3 месяца'],
];

export function miniAppHtml(env) {
  const staleHours = Number((env && env.STALE_HOURS) || 6);

  // Справочник для подсказок: страны (код страны + крупный аэропорт) и города.
  const countryList = Object.entries(COUNTRIES)
    .filter(([cc]) => COUNTRY_AIRPORT[cc])
    .map(([cc, name]) => ({ name, code: COUNTRY_AIRPORT[cc], cc, group: 'country' }));
  const cityList = CITIES.map(([name, code, cc]) => ({ name, code, cc, group: 'city' }));
  const localList = JSON.stringify([...countryList, ...cityList]);
  const ccNames = JSON.stringify(COUNTRIES);
  const periodList = JSON.stringify(PERIODS);

  return `<!doctype html>
<html lang="ru" data-tone="01">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#091522">
<title>Стриж — авиабилеты</title>
<style>
:root {
    color-scheme: dark;
    font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif;
    --page: #091522; --panel: #112337; --field: #0b192a; --line: #344d64;
    --ink: #f5f7fa; --muted: #bed0df; --accent: #69baff;
    --cheap: #35b06a; --mid: #e0b13c; --high: #e0604b;
    background: var(--page); color: var(--ink);
}
* {box-sizing:border-box}
[hidden] {display:none!important}
body {margin:0}
button, input, select, textarea {font:inherit}
button, a, input, select {touch-action:manipulation}
button {cursor:pointer}
a {color:var(--accent);text-underline-offset:3px}
:focus-visible {outline:3px solid var(--accent);outline-offset:3px}
html,body {max-width:100%;overflow-x:hidden}

header {background:#081320;border-bottom:1px solid var(--line)}
.top,main {max-width:1232px;margin:auto}
.top {min-height:56px;display:flex;align-items:center;justify-content:space-between;padding:8px 26px;gap:12px}
.brand {display:flex;align-items:center;gap:10px;font-size:24px;font-weight:760;letter-spacing:-1px}
.brandMark {display:inline-flex;flex:none;width:34px;height:34px;border-radius:50%;background:var(--accent);
    align-items:center;justify-content:center;color:#082239;font-weight:800;font-size:17px}
.topActions {display:flex;align-items:center;gap:6px;flex-wrap:wrap}
main {padding:16px 14px max(44px,env(safe-area-inset-bottom))}
.hero {display:flex;align-items:center;min-height:110px;padding:20px 24px;
    background:linear-gradient(90deg,#07172eeb,#071c3890 42%,transparent 78%),#0d2138 64% 52%/cover;
    border:1px solid #35516b;border-radius:12px;margin-bottom:12px}
.hero h1 {margin:0;color:white;font-size:clamp(28px,5vw,52px);letter-spacing:-.055em;line-height:1;font-weight:760}
.hero p {margin:8px 0 0;color:#e3f2ff;font-size:clamp(15px,2vw,19px)}

#form {background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
.tripBlock {border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:12px;background:#0f2136}
.tripHead {display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.tripHead h2 {margin:0;font-size:17px;letter-spacing:-.02em}
.tripHead button {border:1px solid var(--line);background:var(--field);color:var(--muted);border-radius:8px;
    min-height:34px;padding:3px 10px;font-size:14px}
.places,.dateFields,.actions {display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
.dateFields>* {min-width:0}
.place {position:relative;min-width:0}
label {display:block;font-size:14px;font-weight:600;color:var(--muted)}
input:not([type=checkbox]),select,textarea {display:block;width:100%;min-width:0;height:46px;color:var(--ink);
    background:var(--field);border:1px solid var(--line);border-radius:7px;margin-top:5px;padding:9px 10px;font-size:16px}
input::placeholder {color:#aab7c6;opacity:1}
.choices {position:absolute;z-index:20;left:0;right:0;max-height:240px;overflow:auto;background:#152b41;
    border:1px solid #647082;box-shadow:0 12px 30px #0008}
.option {display:block;width:100%;border:0;border-bottom:1px solid var(--line);color:var(--ink);
    background:transparent;text-align:left;padding:10px 11px;font-size:15px}
.option:hover,.option[aria-selected=true] {background:#264863}
.option small {color:var(--muted);font-size:12px}
#countryCityRow {display:block;margin:10px 0}

/* Блок выбора периода — явный и видимый. */
.period {margin-top:10px;padding:10px;border:1px dashed #3d5872;border-radius:9px;background:#0c1c2e}
.periodLabel {display:block;font-size:14px;font-weight:700;color:var(--ink);margin-bottom:7px}
.period .presets {display:flex;flex-wrap:wrap;gap:6px}
.presets button {border:1px solid var(--line);background:var(--field);color:var(--ink);border-radius:8px;
    min-height:36px;padding:4px 11px;font-size:14px}
.presets button[aria-pressed=true] {background:var(--accent);color:#082239;border-color:var(--accent);font-weight:700}
#dateNotice {color:var(--muted);font-size:14px}
.actions {margin:14px 0 4px}
.primary,.secondary {display:inline-flex;align-items:center;justify-content:center;text-align:center;border-radius:7px;
    min-height:46px;padding:10px 15px;font-weight:680;line-height:1.25;text-decoration:none;border:1px solid transparent}
.primary {background:var(--accent);color:#0b1521;border-color:var(--accent);width:100%}
.secondary {background:#192f45;color:var(--ink);border-color:var(--line)}
.err {color:#ff9a8f;font-size:14px;margin:8px 0 0}
.status {color:var(--muted);font-size:14px;margin:6px 0 0}

/* ── результат ─────────────────────────────────────────────── */
.sectionHead {display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 8px}
.sectionHead h2 {margin:0;font-size:20px;letter-spacing:-.03em}
.sectionHead span {color:var(--muted);font-size:14px}
.resBlock {margin-top:14px;padding:14px;background:var(--panel);border:1px solid var(--line);border-radius:12px}

/* Новый блок вместо графика: календарь цен с цветовой шкалой. */
#calendar {border:1px solid var(--line);border-radius:10px;padding:12px;background:#0f2136}
#chartRoute {margin:0 0 8px;color:var(--muted);font-size:14px}
.calLegend {display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:9px;font-size:13px;color:var(--muted)}
.calLegend i {display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.lgCheap {background:var(--cheap)} .lgMid {background:var(--mid)} .lgHigh {background:var(--high)}
.calLegend .lgFrame {width:13px;height:13px;border:2px solid var(--accent);background:transparent;border-radius:4px}
.calGrid {display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:6px}
.calDay {display:flex;flex-direction:column;align-items:center;gap:1px;min-height:78px;padding:6px 3px 5px;
    border:1px solid var(--line);border-radius:9px;color:var(--ink);font-size:12px;background:var(--field)}
.calDay .wd {font-size:11px;color:var(--muted);text-transform:lowercase}
.calDay .dm {font-size:17px;font-weight:700;line-height:1.05}
.calDay .mo {font-size:11px;color:var(--muted)}
.calDay .pr {font-size:12px;font-weight:700;margin-top:3px;white-space:nowrap}
.calDay.lv1 {background:rgba(53,176,106,.20);border-color:rgba(53,176,106,.45)}
.calDay.lv2 {background:rgba(224,177,60,.18);border-color:rgba(224,177,60,.42)}
.calDay.lv3 {background:rgba(224,96,75,.18);border-color:rgba(224,96,75,.42)}
.calDay.best {outline:2px solid var(--accent);outline-offset:-1px}
.calDay .tag {font-size:10px;color:var(--accent);font-weight:700}
.calNote {margin:8px 0 0;color:var(--muted);font-size:13px}

/* Сводка-статистика. */
.insights {margin-top:12px;padding:14px;background:#102437;border:1px solid var(--line);
    border-top:3px solid var(--accent);border-radius:10px}
.insights h3 {margin:0 0 10px;font-size:16px;letter-spacing:-.02em}
.summaryMetrics {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 10px}
.summaryMetrics span {display:block;color:var(--muted);font-size:13px}
.summaryMetrics strong {display:block;margin-top:3px;font-size:clamp(20px,3vw,30px);line-height:1.15;
    font-variant-numeric:tabular-nums;letter-spacing:-.04em}
#bestPrice {color:var(--accent)}
.statGrid {display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:7px;margin-top:10px}
.statGrid div {background:#0b1c2c;border:1px solid var(--line);border-radius:9px;padding:7px 8px;min-width:0}
.statGrid span {display:block;color:var(--muted);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.statGrid b {display:block;margin-top:2px;font-size:14px}
#bestDate {color:var(--muted);font-size:14px;margin:0 0 6px}
#bestRoute {margin:0;font-weight:650}

#fares {display:grid;gap:8px;margin-top:12px}
.ticket {background:var(--field);border:1px solid var(--line);border-radius:9px;padding:12px;
    display:flex;justify-content:space-between;gap:10px;align-items:center;text-align:left;width:100%;color:var(--ink)}
.ticket h3 {margin:0;font-size:16px;letter-spacing:-.02em}
.meta {margin:4px 0 0;font-size:13px;color:var(--muted);line-height:1.35}
.price {color:var(--accent);font-size:19px;font-weight:750;white-space:nowrap}
.empty {padding:10px 2px;color:var(--muted);font-size:14px}
.rowbtns {display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.support {margin-top:22px;color:var(--muted);font-size:15px}
.support summary {cursor:pointer;font-weight:600;padding:12px 0}
.support textarea {height:auto}
.support button {margin-top:10px}

@media(min-width:850px){
    #searchPanel {display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:16px;align-items:start}
    .hero {grid-column:1/-1}
    #form {grid-column:1}
    #results {grid-column:2}
}
@media(max-width:600px){
    main {padding:10px 10px max(36px,env(safe-area-inset-bottom))}
    .top {padding:7px 12px;min-height:50px}.brand{font-size:21px}.brandMark{width:29px;height:29px;font-size:15px}
    .hero {min-height:92px;padding:14px}.hero h1{font-size:30px}.hero p{font-size:15px}
    #form {padding:12px}
    .places,.dateFields {grid-template-columns:1fr}
    .tripBlock {padding:10px}
    .sectionHead h2 {font-size:18px}
    .statGrid {grid-template-columns:repeat(2,minmax(0,1fr))}
    .calGrid {grid-template-columns:repeat(auto-fill,minmax(68px,1fr))}
    .calDay {min-height:72px}
}
@media(max-width:370px){
    .calGrid {grid-template-columns:repeat(auto-fill,minmax(62px,1fr))}
    .calDay .pr {font-size:11px}
}
</style>
</head>
<body>
<header><div class="top">
  <div class="brand"><span class="brandMark">С</span>Стриж</div>
  <div class="topActions">
    <button type="button" class="secondary" id="clearForm">Очистить форму</button>
  </div>
</div></header>

<main>
<section id="searchPanel">
  <div class="hero"><div><h1>Авиабилеты</h1><p>По России и за рубеж</p></div></div>

  <form id="form" autocomplete="off">
    <p id="entryStatus" role="status" hidden></p>

    <div class="tripBlock" id="outBlock">
      <div class="tripHead"><h2>Туда</h2></div>
      <div class="places">
        <div class="place"><label for="origin">Откуда</label>
          <input id="origin" data-code="UUS" value="Южно-Сахалинск" maxlength="80" required
                 role="combobox" aria-controls="originList" aria-expanded="false" aria-autocomplete="list" placeholder="Город или код">
          <div id="originList" class="choices" role="listbox" hidden></div></div>
        <div class="place"><label for="destination">Куда</label>
          <input id="destination" data-code="" maxlength="80" required
                 role="combobox" aria-controls="destinationList" aria-expanded="false" aria-autocomplete="list" placeholder="Город или страна">
          <div id="destinationList" class="choices" role="listbox" hidden></div></div>
      </div>
      <label id="countryCityRow" hidden>Город назначения<select id="countryCity"></select></label>
      <div class="dateFields">
        <div><label for="exact">Туда · с</label><input type="date" id="exact"></div>
        <div><label for="exactTo">Туда · по</label><input type="date" id="exactTo"></div>
      </div>
      <div class="period" id="periodOut">
        <span class="periodLabel">Период поиска</span>
        <div class="presets" id="presets_out"></div>
      </div>
    </div>

    <div class="tripBlock" id="backBlock">
      <div class="tripHead"><h2>Обратно</h2>
        <button type="button" id="backToggle">Добавить обратный рейс</button></div>
      <div id="backBody" hidden>
        <div class="places">
          <div class="place"><label for="backOrigin">Откуда</label>
            <input id="backOrigin" maxlength="80" role="combobox" aria-controls="backOriginList" aria-expanded="false" placeholder="Город или код">
            <div id="backOriginList" class="choices" role="listbox" hidden></div></div>
          <div class="place"><label for="backDestination">Куда</label>
            <input id="backDestination" maxlength="80" role="combobox" aria-controls="backDestinationList" aria-expanded="false" placeholder="Город или страна">
            <div id="backDestinationList" class="choices" role="listbox" hidden></div></div>
        </div>
        <div class="dateFields">
          <div><label for="returnDate">Обратно · с</label><input type="date" id="returnDate"></div>
          <div><label for="returnTo">Обратно · по</label><input type="date" id="returnTo"></div>
        </div>
        <div class="period" id="periodBack">
          <span class="periodLabel">Период поиска</span>
          <div class="presets" id="presets_back"></div>
        </div>
      </div>
    </div>

    <label>Пересадки
      <select id="legs">
        <option value="any" selected>Все варианты</option>
        <option value="direct">Только прямые рейсы</option>
        <option value="changes">С пересадкой</option>
      </select></label>

    <p id="dateNotice" role="status" hidden></p>
    <div class="actions"><button class="primary" id="find">Найти билеты</button></div>
    <p class="err" id="err" hidden></p>
    <p class="status" id="status"></p>
  </form>

  <div id="results"></div>
</section>

<details class="support">
  <summary>Обратная связь</summary>
  <p>Вопросы и предложения — <a href="https://t.me/SakhalinTenderDesk2026Bot?start=feedback" target="_blank" rel="noopener">написать в чат поддержки</a>.</p>
</details>
</main>

<script>
var LOCAL = ${localList};
var CC_NAMES = ${ccNames};
var PERIODS = ${periodList};
var STALE_HOURS = ${staleHours};
var SEED = window.__SEED__ || null;
var PRE = window.__PRE__ || null;

var MONTHS = ${JSON.stringify(MONTHS_SHORT)};
var WD = ${JSON.stringify(WEEKDAYS)};

function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n) { return n == null ? '—' : new Intl.NumberFormat('ru-RU').format(n) + ' ₽'; }
function fmtShort(n) { return n == null ? '—' : new Intl.NumberFormat('ru-RU').format(n); }
function dParts(iso) {
  var p = String(iso || '').split('-');
  if (p.length < 3) return { wd: '', d: '', mo: '' };
  var dt = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return { wd: WD[dt.getDay()], d: p[2], mo: MONTHS[Number(p[1]) - 1] };
}
function dLabel(iso) {
  var p = dParts(iso);
  return p.d ? Number(p.d) + ' ' + p.mo : (iso || '');
}
function isoPlus(days) {
  return new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
}

/* ── состояние ───────────────────────────────────────────────────────── */
var S = {
  out:  { origin: { name: 'Южно-Сахалинск', code: 'UUS' }, dest: null, from: '', to: '' },
  back: { origin: null, dest: null, from: '', to: '' },
  legs: 'any',
  backOn: false
};

/* ── справочник ──────────────────────────────────────────────────────── */
function localMatch(q) {
  var s = q.trim().toLowerCase();
  if (!s) return LOCAL.filter(function (p) { return p.group === 'city'; }).slice(0, 40);
  var out = [];
  for (var i = 0; i < LOCAL.length; i++) {
    var p = LOCAL[i];
    if (p.name.toLowerCase().indexOf(s) >= 0) out.push(p);
  }
  return out.slice(0, 40);
}
function ccName(cc) { return CC_NAMES[cc] || ''; }

/* ── подсказки ───────────────────────────────────────────────────────── */
var FLD = {
  origin:           { dir: 'out',  side: 'origin' },
  destination:      { dir: 'out',  side: 'dest' },
  backOrigin:       { dir: 'back', side: 'origin' },
  backDestination:  { dir: 'back', side: 'dest' }
};

function closeSugg(id) {
  var el = $(id + 'List');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  var inp = $(id);
  if (inp) inp.setAttribute('aria-expanded', 'false');
}

function renderSugg(id, items) {
  var el = $(id + 'List');
  var inp = $(id);
  if (!el) return;
  if (!items.length) { closeSugg(id); return; }
  var html = '';
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var sub = it.sub || '';
    if (!sub && it.cc) sub = ccName(it.cc);
    if (sub === it.name) sub = it.group === 'country' ? 'страна' : '';
    html += '<button type="button" class="option" role="option" data-i="' + i + '">' + esc(it.name) +
      (sub ? ' <small>' + esc(sub) + '</small>' : '') + '</button>';
  }
  el.innerHTML = html;
  el.hidden = false;
  inp.setAttribute('aria-expanded', 'true');
  el.onclick = function (e) {
    var b = e.target.closest('button[data-i]');
    if (!b) return;
    pick(id, items[Number(b.dataset.i)]);
  };
}

function pick(id, it) {
  var f = FLD[id];
  S[f.dir][f.side] = { name: it.name, code: it.code || '', cc: it.cc || '', group: it.group || '' };
  $(id).value = it.name;
  $(id).dataset.code = it.code || '';
  closeSugg(id);
  if (f.side === 'dest') renderCountryCities(f.dir);
}

function suggest(id) {
  var inp = $(id);
  var q = inp.value.trim();
  var items = localMatch(q).map(function (p) {
    return { name: p.name, code: p.code, cc: p.cc, group: p.group };
  });
  if (q.length >= 2) {
    fetch('/api/places?q=' + encodeURIComponent(q) + '&lang=ru', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var res = d.results || [];
        for (var i = 0; i < res.length && i < 8; i++) {
          var p = res[i];
          var code = p.airport && p.airport.iata;
          if (!code) continue;
          var sub = p.country || '';
          if (p.airport.distance_km != null) sub += (sub ? ' · ' : '') + p.airport.distance_km + ' км';
          if (!items.some(function (x) { return x.code === code; })) {
            items.push({ name: p.name, code: code, sub: sub, group: 'place' });
          }
        }
        renderSugg(id, items);
      })
      .catch(function () { renderSugg(id, items); });
    return;
  }
  renderSugg(id, items);
}

/* Страна назначения — список городов страны (как в старом меню). */
function renderCountryCities(dir) {
  var row = $('countryCityRow');
  var sel = $('countryCity');
  var d = S[dir].dest;
  if (!d || d.group !== 'country') { row.hidden = true; sel.innerHTML = ''; return; }
  var cities = LOCAL.filter(function (p) { return p.group === 'city' && p.cc === d.cc && p.code; }).slice(0, 80);
  if (!cities.length) { row.hidden = true; sel.innerHTML = ''; return; }
  var html = '';
  for (var i = 0; i < cities.length; i++) {
    html += '<option value="' + esc(cities[i].code) + '">' + esc(cities[i].name) + '</option>';
  }
  sel.innerHTML = html;
  sel.onchange = function () {
    var c = cities.filter(function (p) { return p.code === sel.value; })[0];
    if (c) { S[dir].dest = { name: c.name, code: c.code, cc: c.cc, group: 'city' }; }
  };
  row.hidden = false;
}

/* ── пресеты периода ────────────────────────────────────────────────── */
function presetRange(kind, base) {
  var today = new Date(base.getTime());
  var day = 864e5;
  if (kind === 'week') return [isoPlus(1), isoPlus(7)];
  if (kind === '2w') return [isoPlus(1), isoPlus(14)];
  if (kind === 'month') return [isoPlus(1), isoPlus(30)];
  if (kind === '3m') return [isoPlus(1), isoPlus(90)];
  return [isoPlus(1), isoPlus(14)];
}
function renderPresets(dir) {
  var el = $('presets_' + dir);
  if (!el) return;
  var html = '';
  for (var i = 0; i < PERIODS.length; i++) {
    html += '<button type="button" data-k="' + PERIODS[i][0] + '" aria-pressed="false">' + esc(PERIODS[i][1]) + '</button>';
  }
  el.innerHTML = html;
  el.onclick = function (e) {
    var b = e.target.closest('button[data-k]');
    if (!b) return;
    var r = presetRange(b.dataset.k, new Date());
    if (dir === 'out') { $('exact').value = r[0]; $('exactTo').value = r[1]; }
    else { $('returnDate').value = r[0]; $('returnTo').value = r[1]; }
    var all = el.querySelectorAll('button');
    for (var i = 0; i < all.length; i++) all[i].setAttribute('aria-pressed', String(all[i] === b));
  };
}

/* ── поиск ───────────────────────────────────────────────────────────── */
function resolve(id) {
  var inp = $(id);
  var val = inp.value.trim();
  var f = FLD[id];
  var cur = S[f.dir][f.side];
  if (cur && cur.name === val && cur.code) return cur;
  if (!val) return Promise.resolve(null);
  return fetch('/api/place?q=' + encodeURIComponent(val) + '&lang=ru', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d.result && d.result.airport && d.result.airport.iata) {
        return { name: d.result.name, code: d.result.airport.iata, group: 'place' };
      }
      return null;
    })
    .catch(function () { return null; })
    .then(function (r) {
      if (r) return r;
      var loc = LOCAL.filter(function (p) { return p.name.toLowerCase() === val.toLowerCase(); })[0];
      return loc ? { name: loc.name, code: loc.code, cc: loc.cc, group: loc.group } : null;
    });
}

function queryFor(dir) {
  var d = S[dir];
  return 'origin=' + encodeURIComponent(d.origin.code) +
    '&destination=' + encodeURIComponent(d.dest.code) +
    '&from=' + d.from + '&to=' + d.to +
    '&legs=' + encodeURIComponent(S.legs) +
    '&transfers=' + (S.legs === 'direct' ? '0' : '1') +
    '&max_transfers=1&max_layover=3&round_trip=0';
}

function showErr(msg) {
  var e = $('err');
  e.hidden = false;
  e.textContent = msg;
}

function search(e) {
  if (e) e.preventDefault();
  $('err').hidden = true;
  $('err').textContent = '';
  var o = S.out.origin, d = S.out.dest;
  var bo = S.back.origin, bd = S.back.dest;
  var needResolve = false;
  if (!o || o.name !== $('origin').value.trim()) needResolve = true;
  if (!d || d.name !== $('destination').value.trim()) needResolve = true;
  if (S.backOn) {
    if (!bo || bo.name !== $('backOrigin').value.trim()) needResolve = true;
    if (!bd || bd.name !== $('backDestination').value.trim()) needResolve = true;
  }
  var self = null;
  function run() {
    if (!o || !d) { showErr('Выберите города из подсказок.'); return; }
    if (!o.code || !d.code) { showErr('Не удалось определить аэропорт — выберите город из списка подсказок.'); return; }
    if (o.code === d.code) { showErr('Откуда и Куда совпадают.'); return; }
    S.out.origin = o; S.out.dest = d;
    S.out.from = $('exact').value;
    S.out.to = $('exactTo').value;
    if (!S.out.from || !S.out.to) { showErr('Укажите период поиска: даты «С» и «По».'); return; }
    if (S.out.to < S.out.from) { showErr('Дата «По» раньше даты «С».'); return; }

    var back = null;
    if (S.backOn) {
      if (!bo || !bd) { showErr('Выберите города обратного рейса.'); return; }
      if (!bo.code || !bd.code) { showErr('Не удалось определить аэропорт обратного рейса.'); return; }
      if (bo.code === bd.code) { showErr('В обратном рейсе Откуда и Куда совпадают.'); return; }
      S.back.origin = bo; S.back.dest = bd;
      S.back.from = $('returnDate').value;
      S.back.to = $('returnTo').value;
      if (!S.back.from || !S.back.to) { showErr('Укажите период обратного рейса: даты «С» и «По».'); return; }
      if (S.back.to < S.back.from) { showErr('Дата «По» раньше даты «С».'); return; }
      back = { dir: 'back', title: 'Обратно' };
    }
    fetchAll(back);
  }
  if (!needResolve) { run(); return; }
  var jobs = [resolve('origin'), resolve('destination')];
  if (S.backOn) jobs.push(resolve('backOrigin'), resolve('backDestination'));
  Promise.all(jobs).then(function (res) {
    o = res[0] || o; d = res[1] || d;
    if (S.backOn) { bo = res[2] || bo; bd = res[3] || bd; }
    run();
  });
}

function fetchAll(back) {

  $('find').disabled = true;
  $('status').textContent = 'Ищу…';
  var tasks = [{ dir: 'out', title: 'Туда' }];
  if (back) tasks.push(back);


  Promise.all(tasks.map(function (t) {
    if (SEED && SEED[t.dir]) return Promise.resolve({ dir: t.dir, title: t.title, data: SEED[t.dir] });
    return fetch('/api/prices?' + queryFor(t.dir), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { return { dir: t.dir, title: t.title, data: d }; });
  })).then(function (res) {
    renderResults(res);
    $('status').textContent = '';
  }).catch(function () {
    $('status').textContent = '';
    showErr('Не получилось загрузить цены. Попробуйте ещё раз.');
  }).then(function () {
    $('find').disabled = false;
  });
}

/* ── результат ───────────────────────────────────────────────────────── */
function priceRows(data) {
  var list = (data.combined && data.combined.length) ? data.combined.slice() : (data.prices || []).slice();
  list.sort(function (a, b) { return (a.price || 1e9) - (b.price || 1e9); });
  return list;
}

function level(price, min, max) {
  if (max <= min) return 1;
  var r = (price - min) / (max - min);
  if (r <= 0.34) return 1;
  if (r <= 0.67) return 2;
  return 3;
}

/* Календарь цен: цветовая шкала + рамка на самой дешёвой дате + легенда. */
function calendarBlock(dir, rowsIn, s) {
  var rows = rowsIn.slice().sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; });
  if (!rows.length) {
    return '<section id="calendar" data-axis="depart"><div class="sectionHead"><h2 id="miniChartTitle">Календарь цен</h2></div>' +
      '<p class="calNote">На выбранные даты цен нет.</p></section>';
  }
  var min = Math.min.apply(null, rows.map(function (r) { return r.price; }));
  var max = Math.max.apply(null, rows.map(function (r) { return r.price; }));
  var bestDate = s.min_price_date || (rows[0] && rows[0].date);
  var cells = '';
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var p = dParts(r.date);
    var best = r.date === bestDate || r.price === min;
    cells += '<div class="calDay lv' + level(r.price, min, max) + (best ? ' best' : '') + '">' +
      '<span class="wd">' + esc(p.wd) + '</span>' +
      '<span class="dm">' + esc(p.d) + '</span>' +
      '<span class="mo">' + esc(p.mo) + '</span>' +
      '<span class="pr">' + fmtShort(r.price) + ' ₽</span>' +
      (best ? '<span class="tag">мин</span>' : '') +
      '</div>';
  }
  var legend = '<div class="calLegend">' +
    '<span><i class="lgCheap"></i>дешевле</span>' +
    '<span><i class="lgMid"></i>средне</span>' +
    '<span><i class="lgHigh"></i>дороже</span>' +
    '<span><i class="lgFrame"></i>минимальная цена</span>' +
    '</div>';
  var d = S[dir];
  return '<section id="calendar" data-axis="depart">' +
    '<div class="sectionHead"><h2 id="miniChartTitle">Календарь цен</h2></div>' +
    '<p id="chartRoute">' + esc(d.origin.name) + ' → ' + esc(d.dest.name) + ' · ' + esc(dLabel(d.from)) + ' — ' + esc(dLabel(d.to)) + '</p>' +
    legend +
    '<div class="calGrid" id="calendarStrip">' + cells + '</div>' +
    '<p class="calNote" id="chartNote">Цена показана на дату вылета. Всего дат: ' + rows.length + '.</p>' +
    '</section>';
}

/* Сводка-статистика. */
function statsBlock(dir, s, rows) {
  var min = s.min_price != null ? s.min_price : (rows.length ? rows[0].price : null);
  var med = s.median_price;
  var bestDate = s.min_price_date || (rows.length ? rows[0].date : null);
  var cells = [
    ['Лучшая дата', bestDate ? dLabel(bestDate) : '—'],
    ['Дат найдено', String(s.dates_found != null ? s.dates_found : rows.length)],
    ['Прямые рейсы', String(s.direct_dates != null ? s.direct_dates : '—')],
    ['Связки', String(s.connection_dates != null ? s.connection_dates : '—')]
  ];
  var html = '<aside class="insights"><h3>Сводка по маршруту</h3>' +
    '<div class="summaryMetrics">' +
      '<div><span>Минимальная цена</span><strong id="bestPrice">' + esc(fmt(min)) + '</strong></div>' +
      '<div><span>Медианная цена</span><strong>' + esc(fmt(med)) + '</strong></div>' +
    '</div>' +
    '<p id="bestDate">Лучшая дата: ' + esc(bestDate ? dLabel(bestDate) : '—') + '</p>' +
    '<p id="bestRoute">' + esc(S[dir].origin.name) + ' → ' + esc(S[dir].dest.name) + '</p>' +
    '<div class="statGrid" id="queryStats">';
  for (var i = 0; i < cells.length; i++) {
    html += '<div><span>' + esc(cells[i][0]) + '</span><b>' + esc(cells[i][1]) + '</b></div>';
  }
  html += '</div></aside>';
  return html;
}

function renderResults(tasks) {
  var box = $('results');
  var html = '';
  for (var t = 0; t < tasks.length; t++) {
    var task = tasks[t];
    var data = task.data || {};
    var rows = priceRows(data);
    var s = data.summary || {};
    var dir = task.dir;
    html += '<section class="resBlock" id="flightList' + (dir === 'out' ? '' : 'Back') + '">';
    html += '<div class="sectionHead"><h2 id="resultsTitle">' + esc(task.title) + '</h2>' +
      '<span id="count">' + (rows.length ? rows.length + ' дат' : '') + '</span></div>';
    if (!rows.length) {
      html += '<div class="empty">На эти даты цен нет. Попробуйте другой период.</div>';
      html += '</section>';
      continue;
    }
    html += calendarBlock(dir, rows, s);
    html += statsBlock(dir, s, rows);
    html += '<div id="fares">';
    var top = rows.slice(0, 8);
    for (var i = 0; i < top.length; i++) {
      var p = top[i];
      var meta = p.transfers ? ('с пересадкой' + (p.hub_name ? ' · ' + p.hub_name : '')) : 'прямой рейс';
      html += '<div class="ticket"><div><h3>' + esc(dLabel(p.date)) + '</h3><p class="meta">' + esc(meta) + '</p></div>' +
        '<div class="price">' + esc(fmt(p.price)) + '</div></div>';
    }
    html += '</div>';
    html += '<div class="rowbtns"><button type="button" class="secondary" data-all="' + dir + '">Все даты</button>' +
      '<button type="button" class="secondary" data-sub="' + dir + '">Подписаться</button></div>';
    html += '<p class="status" id="note_' + dir + '"></p>';
    html += '<div id="all_' + dir + '" hidden></div>';
    html += '</section>';
  }
  box.innerHTML = html;

  box.onclick = function (ev) {
    var more = ev.target.closest('[data-all]');
    if (more) {
      var dir = more.dataset.all;
      var el = $('all_' + dir);
      var task = tasks.filter(function (x) { return x.dir === dir; })[0];
      if (!task) return;
      if (!el.hidden) { el.hidden = true; more.textContent = 'Все даты'; return; }
      var rows = priceRows(task.data);
      var h = '';
      for (var i = 0; i < rows.length; i++) {
        h += '<div class="ticket"><div><h3>' + esc(dLabel(rows[i].date)) + '</h3><p class="meta">' +
          (rows[i].transfers ? 'с пересадкой' : 'прямой рейс') + '</p></div>' +
          '<div class="price">' + esc(fmt(rows[i].price)) + '</div></div>';
      }
      el.innerHTML = h;
      el.hidden = false;
      more.textContent = 'Свернуть даты';
      return;
    }
    var sub = ev.target.closest('[data-sub]');
    if (sub) subscribe(sub.dataset.sub);
  };
}

/* ── подписка ────────────────────────────────────────────────────────── */
function subscribe(dir) {
  var note = $('note_' + dir);
  var tg = window.Telegram && window.Telegram.WebApp;
  if (!tg || !tg.initData) { note.textContent = 'Подписка доступна в Telegram.'; return; }
  note.textContent = 'Сохраняю…';
  var d = S[dir];
  fetch('/api/watch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      initData: tg.initData,
      origin: d.origin.code,
      destination: d.dest.code,
      origin_name: d.origin.name,
      destination_name: d.dest.name,
      from: d.from,
      to: d.to,
      mode: 'both',
      max_transfers: 1
    })
  }).then(function (r) { return r.json().catch(function () { return {}; }); })
    .then(function (res) {
      note.textContent = res.ok ? 'Подписка сохранена — пришлю изменения цен.' : 'Не удалось сохранить подписку.';
    })
    .catch(function () { note.textContent = 'Не удалось сохранить подписку.'; });
}

/* ── события ─────────────────────────────────────────────────────────── */
renderPresets('out');
renderPresets('back');
$('exact').value = isoPlus(1);
$('exactTo').value = isoPlus(14);
$('returnDate').value = isoPlus(1);
$('returnTo').value = isoPlus(14);

Object.keys(FLD).forEach(function (id) {
  var inp = $(id);
  var t = null;
  inp.addEventListener('input', function () {
    clearTimeout(t);
    t = setTimeout(function () { suggest(id); }, 220);
  });
  inp.addEventListener('focus', function () { if (inp.value.trim()) suggest(id); });
  inp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      var first = $(id + 'List').querySelector('button');
      if (first) first.click();
    }
  });
});
document.addEventListener('click', function (e) {
  if (!e.target.closest('.place')) Object.keys(FLD).forEach(closeSugg);
});

$('backToggle').onclick = function () {
  S.backOn = !S.backOn;
  $('backBody').hidden = !S.backOn;
  $('backToggle').textContent = S.backOn ? 'Убрать обратный рейс' : 'Добавить обратный рейс';
  if (S.backOn && !$('backOrigin').value && S.out.dest) {
    S.back.origin = { name: S.out.dest.name, code: S.out.dest.code, cc: S.out.dest.cc, group: S.out.dest.group };
    S.back.dest = { name: S.out.origin.name, code: S.out.origin.code, group: 'city' };
    $('backOrigin').value = S.back.origin.name;
    $('backDestination').value = S.back.dest.name;
  }
};

$('clearForm').onclick = function () {
  $('origin').value = '';
  $('destination').value = '';
  $('backOrigin').value = '';
  $('backDestination').value = '';
  $('exact').value = '';
  $('exactTo').value = '';
  $('returnDate').value = '';
  $('returnTo').value = '';
  $('results').innerHTML = '';
  S.out.origin = null; S.out.dest = null;
  S.back.origin = null; S.back.dest = null;
  $('origin').focus();
};

$('legs').onchange = function () { S.legs = this.value; };
$('form').addEventListener('submit', search);

/* параметры ссылки */
(function applyQuery() {
  var q = new URLSearchParams(location.search);
  function find(code) {
    if (!code) return null;
    var up = code.toUpperCase();
    var loc = LOCAL.filter(function (p) { return p.code === up; })[0];
    return loc ? { name: loc.name, code: up, cc: loc.cc, group: loc.group } : null;
  }
  var o = find(q.get('origin')), d = find(q.get('destination'));
  if (o) { S.out.origin = o; $('origin').value = o.name; }
  if (d) { S.out.dest = d; $('destination').value = d.name; renderCountryCities('out'); }
  if (q.get('from')) $('exact').value = q.get('from');
  if (q.get('to')) $('exactTo').value = q.get('to');
  if (q.get('b_origin') || q.get('b_destination')) {
    var bo = find(q.get('b_origin')), bd = find(q.get('b_destination'));
    if (bo) { S.back.origin = bo; $('backOrigin').value = bo.name; }
    if (bd) { S.back.dest = bd; $('backDestination').value = bd.name; }
    if (q.get('b_from')) $('returnDate').value = q.get('b_from');
    if (q.get('b_to')) $('returnTo').value = q.get('b_to');
    S.backOn = true;
    $('backBody').hidden = false;
    $('backToggle').textContent = 'Убрать обратный рейс';
  }
  var legs = q.get('legs');
  if (legs && ['any', 'direct', 'changes'].indexOf(legs) >= 0) {
    S.legs = legs;
    $('legs').value = legs;
  }
  if (o && d && $('exact').value && $('exactTo').value) setTimeout(search, 120);

  if (PRE) {
    var po = find(PRE.origin), pd = find(PRE.destination);
    if (po) { S.out.origin = po; $('origin').value = po.name; }
    if (pd) { S.out.dest = pd; $('destination').value = pd.name; renderCountryCities('out'); }
    $('exact').value = PRE.from; $('exactTo').value = PRE.to;
    if (PRE.back) {
      var pbo = find(PRE.back.origin), pbd = find(PRE.back.destination);
      if (pbo) { S.back.origin = pbo; $('backOrigin').value = pbo.name; }
      if (pbd) { S.back.dest = pbd; $('backDestination').value = pbd.name; }
      $('returnDate').value = PRE.back.from; $('returnTo').value = PRE.back.to;
      S.backOn = true;
      $('backBody').hidden = false;
      $('backToggle').textContent = 'Убрать обратный рейс';
    }
    setTimeout(search, 120);
  }
})();

/* Telegram-режим */
(function telegramMode() {
  var tg = window.Telegram && window.Telegram.WebApp;
  if (!tg) return;
  try { tg.ready(); tg.expand(); } catch (e) {}
  if (tg.MainButton) {
    tg.MainButton.setText('Найти');
    tg.MainButton.onClick(function () { search(); });
  }
  if (tg.initData) {
    fetch('/api/telegram/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData }), cache: 'no-store'
    }).catch(function () {});
  }
})();
</script>
</body>
</html>`;
}
