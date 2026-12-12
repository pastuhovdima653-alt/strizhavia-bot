/**
 * Mini App «Поделись рублём» v2 — клиент для API /api/v2.
 *
 * Режим: TELEGRAM_TEST / demo-no-prize-v1.
 * Реальных платежей, призов, ставок, билетов и вывода нет.
 * KOPA — виртуальная единица, начисляется сервером за бесплатные действия.
 */

const API_BASE = (() => {
  const params = new URLSearchParams(location.search);
  return params.get('api') || localStorage.getItem('podelis_api') || 'https://podelis-api.strizhavia.workers.dev';
})();

const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) { try { tg.ready(); tg.expand(); } catch (e) { /* не критично */ } }

const INIT_DATA = tg && tg.initData ? tg.initData : '';

function guestId() {
  let id = localStorage.getItem('podelis_guest');
  if (!id) {
    id = 'g' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    localStorage.setItem('podelis_guest', id);
  }
  return id;
}

const state = {
  home: null,
  geo: null,
  profile: null,
  view: 'view-home',
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function toast(text, isError) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast show' + (isError ? ' err' : '');
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = 'toast'; }, 4200);
}

async function api(path, body, method) {
  const opts = {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify({ ...body, initData: INIT_DATA, guestId: guestId() });
  const res = await fetch(`${API_BASE}${path}`, opts);
  let data = {};
  try { data = await res.json(); } catch (e) { data = { ok: false, error: 'bad_response' }; }
  if (!res.ok && data.ok !== true) {
    const msg = data.error === 'forbidden' ? 'Недостаточно прав' : (data.error || `Ошибка ${res.status}`);
    throw new Error(msg);
  }
  return data;
}

/* ---------------- форматирование ---------------- */

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function money(minor) {
  const v = Math.trunc(Number(minor) || 0);
  const major = Math.floor(Math.abs(v) / 100);
  const kop = Math.abs(v) % 100;
  const s = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${v < 0 ? '−' : ''}${s},${String(kop).padStart(2, '0')} ₽`;
}

function dateTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch (e) { return '—'; }
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ---------------- экраны ---------------- */

function show(view) {
  state.view = view;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'view-funds') loadFunds();
  if (view === 'view-profile') loadProfile();
  if (view === 'view-admin') loadAdmin();
  if (view === 'view-help') loadHelp();
  if (view === 'view-events') loadEvents();
}

$$('.tab').forEach((t) => t.addEventListener('click', () => show(t.dataset.view)));
$('#btnProfileTop').addEventListener('click', () => show('view-profile'));

/* ---------------- главный экран ---------------- */

function ringHtml(progress, label) {
  const p = Math.max(0, Math.min(100, progress || 0));
  const r = 26;
  const c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 66 66">
    <circle class="track" cx="33" cy="33" r="${r}"/>
    <circle class="bar" cx="33" cy="33" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}"/>
    <text x="33" y="38" text-anchor="middle">${Math.round(p)}%</text>
  </svg>`;
}

function potCard(p) {
  const cls = p.kind === 'gifts' ? 'gifts' : 'good';
  return `<div class="card pot-card ${cls}" style="margin-bottom:10px">
    <div class="pot-head">
      ${ringHtml(p.progress, p.title)}
      <div class="row-main">
        <div class="pot-title">${esc(p.title)}</div>
        <div class="pot-amt">${esc(p.collected_text)} <small>из ${esc(p.goal_text)}</small></div>
        <div class="pot-meta">${esc(p.city_name || '')} · ${p.contributors} ${plural(p.contributors, 'участник', 'участника', 'участников')}</div>
      </div>
    </div>
    <p class="pot-desc">${esc(p.description || '')}</p>
    <div class="sep"></div>
    <div class="amounts">
      ${[1, 5, 10, 50, 100].map((a) => `<button class="amount-btn" data-pot="${esc(p.id)}" data-amt="${a}">${a} ₽</button>`).join('')}
    </div>
    <button class="btn sm" data-contrib="${esc(p.id)}">Помочь этой копилке</button>
  </div>`;
}

function renderHome() {
  const h = state.home;
  if (!h) return;
  const p = h.profile || {};
  $('#headSub').textContent = `${p.city_name || '—'} · демо-режим`;
  $('#homeCity').textContent = `${p.city_name || 'Мой город'}`;
  $('#demoStrip').innerHTML = `Демо-режим (${h.prize_mode}): реальных платежей и призов нет, все суммы демонстрационные.`;

  // KOPA
  const k = h.kopa || {};
  $('#kopaBalance').innerHTML = `${k.balance || 0} <small>KOPA</small>`;
  $('#kopaBar').style.width = `${k.level?.progress || 0}%`;
  $('#kopaLevel').textContent = `Уровень ${k.level?.level || 1}${k.level?.next ? ` · до следующего ${k.level.toNext} KOPA` : ' · максимальный уровень'}`;

  // День добрых дел
  const deed = h.deed;
  if (deed) {
    $('#deedTitle').textContent = deed.title || 'День добрых дел';
    const cd = deed.countdown || {};
    $('#countdown').innerHTML = `
      <div class="cd-cell"><div class="cd-num">${cd.days ?? '—'}</div><div class="cd-lbl">дней</div></div>
      <div class="cd-cell"><div class="cd-num">${cd.hours ?? '—'}</div><div class="cd-lbl">часов</div></div>
      <div class="cd-cell"><div class="cd-num">${cd.minutes ?? '—'}</div><div class="cd-lbl">минут</div></div>
      <div class="cd-cell"><div class="cd-num">${cd.seconds ?? '—'}</div><div class="cd-lbl">секунд</div></div>`;
    $('#deedTz').textContent = `Часовой пояс: ${deed.tz || p.timezone || '—'}`;
  } else {
    $('#deedTitle').textContent = 'Расписание пока не задано';
    $('#countdown').innerHTML = '';
  }

  // Копилки
  $('#potGood').innerHTML = (h.pots?.good?.items || []).map(potCard).join('') || '<div class="dim tiny">Пока нет копилок.</div>';
  $('#potGifts').innerHTML = (h.pots?.gifts?.items || []).map(potCard).join('') || '<div class="dim tiny">Пока нет копилок.</div>';

  // Мероприятия
  $('#homeCampaigns').innerHTML = (h.campaigns || []).map(campaignRow).join('') || '<div class="dim tiny">Открытых мероприятий нет.</div>';

  // Заявки
  $('#homeHelp').innerHTML = (h.my_help || []).map(helpRow).join('') || '<div class="dim tiny">Заявок пока нет.</div>';

  // Средства
  const f = h.funds;
  if (f) {
    $('#homeFunds').innerHTML = `
      <div class="stat-grid">
        <div class="stat"><b>${money(f.totals?.demo_in_minor || 0)}</b><span>Тестовые поступления</span></div>
        <div class="stat"><b>${money(h.pots?.good?.collected_minor || 0)}</b><span>Копилка добра</span></div>
        <div class="stat"><b>${money(h.pots?.gifts?.collected_minor || 0)}</b><span>Копилка подарков</span></div>
        <div class="stat"><b>${f.operations?.length || 0}</b><span>Записей в журнале</span></div>
      </div>
      <div class="tiny faint" style="margin-top:10px">${esc(f.disclaimer || '')}</div>`;
  }
}

function campaignRow(c) {
  return `<div class="row">
    <div class="row-main">
      <div class="row-title">${esc(c.title)}</div>
      <div class="row-sub">${esc(c.city_name || '')} · участников: ${c.participants_count || 0}</div>
      <div class="row-sub">Розыгрыш: ${dateTime(c.draw_at)} · бесплатно</div>
      ${c.my_ticket_number ? `<div class="row-sub">Ваш номер: <b class="mono">${c.my_ticket_number}</b></div>` : ''}
    </div>
    <div class="row-right">
      <button class="btn sm" data-join="${esc(c.id)}">${c.my_ticket_number ? 'Участвуете' : 'Участвовать'}</button>
    </div>
  </div>`;
}

function helpRow(r) {
  return `<div class="row">
    <div class="row-main">
      <div class="row-title">${esc(r.category_title || r.category)}</div>
      <div class="row-sub mono">${esc(r.number)}</div>
      <div class="row-sub">${dateTime(r.created_at)}</div>
    </div>
    <div class="row-right">
      <div class="amount">${esc(r.amount_text)}</div>
      <div><span class="tag ${r.status === 'approved' ? '' : 'grey'}">${esc(r.status)}</span></div>
    </div>
  </div>`;
}

/* ---------------- действия ---------------- */

document.addEventListener('click', async (ev) => {
  const joinBtn = ev.target.closest('[data-join]');
  if (joinBtn) {
    joinBtn.disabled = true;
    try {
      const r = await api('/api/v2/campaigns/' + encodeURIComponent(joinBtn.dataset.join) + '/join', {});
      toast(r.already ? 'Вы уже участвуете' : 'Вы участвуете. Номер участника получен.');
      await refreshHome();
    } catch (e) { toast(e.message, true); }
    joinBtn.disabled = false;
    return;
  }
  const contrib = ev.target.closest('[data-contrib]');
  if (contrib) {
    const potId = contrib.dataset.contrib;
    const card = contrib.closest('.pot-card');
    const active = card && card.querySelector('.amount-btn.active');
    const amount = active ? active.dataset.amt : '10';
    contrib.disabled = true;
    try {
      const r = await api('/api/v2/pots/contribute', { potId, amount: Number(amount) });
      toast(`Демо-вклад ${money(r.operation.amount_minor)} учтён${r.kopa_credited ? `, начислено ${r.kopa_credited} KOPA` : ''}. Реальных средств не списано.`);
      await refreshHome();
    } catch (e) { toast(e.message, true); }
    contrib.disabled = false;
    return;
  }
  const amt = ev.target.closest('.amount-btn');
  if (amt) {
    const group = amt.closest('.amounts');
    group.querySelectorAll('.amount-btn').forEach((b) => b.classList.remove('active'));
    amt.classList.add('active');
  }
});

async function helpNow() {
  try {
    const r = await api('/api/v2/kopa/action', { action: 'community_help', dedup: `helpnow:${Date.now()}` });
    toast(r.ok ? `Начислено ${r.amount} KOPA за помощь сообществу` : 'Начисление не выполнено', !r.ok);
    await refreshHome();
  } catch (e) { toast(e.message, true); }
}

$('#btnHelpNow').addEventListener('click', helpNow);
$('#btnHelpNow2').addEventListener('click', helpNow);

/* ---------------- KOPA-действия ---------------- */

const KOPA_ACTIONS = [
  { id: 'task_complete', title: 'Выполнить задание' },
  { id: 'comment', title: 'Оставить отзыв' },
  { id: 'achievement', title: 'Получить достижение' },
  { id: 'community_help', title: 'Помочь сообществу' },
];

function renderKopaActions() {
  $('#kopaActions').innerHTML = KOPA_ACTIONS.map((a) => `<button class="btn sm ghost" data-kopa="${a.id}">${a.title}</button>`).join('');
}

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-kopa]');
  if (!b) return;
  b.disabled = true;
  try {
    const r = await api('/api/v2/kopa/action', { action: b.dataset.kopa, dedup: `${b.dataset.kopa}:${Date.now()}` });
    if (r.ok) toast(`Начислено ${r.amount} KOPA`);
    else toast(r.error === 'already_credited' ? 'Это действие уже засчитано сегодня' : 'Начисление не выполнено', true);
    await refreshHome();
  } catch (e) { toast(e.message, true); }
  b.disabled = false;
});

/* ---------------- мероприятия ---------------- */

async function loadEvents() {
  try {
    const r = await api('/api/v2/campaigns');
    $('#eventsList').innerHTML = (r.campaigns || []).map((c) => {
      const mine = c.my_ticket_number;
      return `<div class="card">
        <div class="row" style="padding:0;border:0;background:none">
          <div class="row-main">
            <div class="row-title">${esc(c.title)}</div>
            <div class="row-sub">${esc(c.description || '')}</div>
            <div class="row-sub">Участников: ${c.participants_count || 0} · розыгрыш ${dateTime(c.draw_at)}</div>
            <div class="row-sub">Режим: ${esc(c.prize_mode)} · правила ${esc(c.rules_version)}</div>
            ${c.protocol_published ? `<div class="row-sub">Протокол опубликован: <span class="mono">${esc(c.protocol_checksum)}</span></div>` : ''}
          </div>
        </div>
        <div class="sep"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          <button class="btn sm" data-join="${esc(c.id)}">${mine ? 'Вы участвуете' : 'Участвовать бесплатно'}</button>
          <button class="btn sm ghost" data-check="${esc(c.id)}">Проверить протокол</button>
        </div>
      </div>`;
    }).join('') || '<div class="dim tiny">Мероприятий нет.</div>';
  } catch (e) { $('#eventsList').innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`; }
}

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-check]');
  if (!b) return;
  const id = b.dataset.check;
  $('#verifyCampaignId').value = id;
  await runVerify();
});

async function runVerify() {
  const id = $('#verifyCampaignId').value.trim();
  const box = $('#verifyResult');
  if (!id) { box.innerHTML = '<div class="dim tiny">Введите ID мероприятия.</div>'; return; }
  box.innerHTML = '<div class="loader">Проверяем…</div>';
  try {
    const r = await api(`/api/v2/campaigns/${encodeURIComponent(id)}/verify`);
    const p = await api(`/api/v2/campaigns/${encodeURIComponent(id)}/protocol`);
    box.innerHTML = `
      <div class="row" style="align-items:center">
        <div class="row-main">
          <div class="row-title">${r.checksum_ok ? '✔ Чек-сумма совпала' : '✖ Чек-сумма не совпала'}</div>
          <div class="row-sub">Победитель: ${r.winner_ok === null ? '—' : (r.winner_ok ? 'проверен' : 'не совпал')}</div>
          <div class="row-sub">Участников: ${r.participants_count || 0} · источник случайности: ${esc(r.randomness_source || '—')}</div>
          <div class="row-sub">Версия правил: ${esc(r.rules_version || '—')}</div>
        </div>
      </div>
      <div class="sep"></div>
      <div class="tiny dim">SHA-256 протокола</div>
      <div class="mono">${esc(r.protocol_checksum || '—')}</div>
      <div class="tiny dim" style="margin-top:8px">Ожидаемая чек-сумма при пересчёте</div>
      <div class="mono">${esc(r.expected_checksum || '—')}</div>
      ${p && p.protocol ? `<div class="tiny dim" style="margin-top:8px">Канонический JSON протокола (можно скачать и проверить самостоятельно)</div>
      <div class="mono">${esc(p.protocol.canonical || '')}</div>` : ''}`;
  } catch (e) {
    box.innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`;
  }
}

$('#btnVerify').addEventListener('click', runVerify);

async function runMyNumber() {
  const id = $('#myNumberCampaign').value.trim();
  const box = $('#myNumberResult');
  if (!id) { box.innerHTML = '<div class="dim tiny">Введите ID мероприятия.</div>'; return; }
  box.innerHTML = '<div class="loader">Проверяем…</div>';
  try {
    const r = await api(`/api/v2/campaigns/${encodeURIComponent(id)}/my-number`);
    box.innerHTML = `<div class="row">
      <div class="row-main">
        <div class="row-title">Ваш номер: <span class="mono">${esc(r.ticket_number)}</span></div>
        <div class="row-sub">${esc(r.message || '')}</div>
        ${r.checksum ? `<div class="row-sub">Чек-сумма протокола: <span class="mono">${esc(r.checksum)}</span></div>` : ''}
      </div>
      <div class="row-right"><span class="tag ${r.won ? 'warn' : 'grey'}">${r.won ? 'Победитель' : (r.status || 'ожидание')}</span></div>
    </div>`;
  } catch (e) {
    box.innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`;
  }
}

$('#btnMyNumber').addEventListener('click', runMyNumber);

/* ---------------- заявки на помощь ---------------- */

async function loadHelpCategories() {
  try {
    const r = await api('/api/v2/help/criteria');
    $('#helpCategory').innerHTML = r.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
  } catch (e) { /* не критично */ }
}

async function loadHelp() {
  try {
    const r = await api('/api/v2/help/mine');
    $('#helpList').innerHTML = (r.requests || []).map((x) => `
      <div class="row">
        <div class="row-main">
          <div class="row-title">${esc(x.category_title || x.category)}</div>
          <div class="row-sub mono">${esc(x.number)}</div>
          <div class="row-sub">${dateTime(x.created_at)}</div>
          <div class="row-sub">${esc((x.history || []).map((h) => h.at ? `${h.action} (${dateTime(h.at)})` : h.action).join(' → '))}</div>
        </div>
        <div class="row-right">
          <div class="amount">${esc(x.amount_text)}</div>
          <span class="tag ${x.status === 'approved' ? '' : 'grey'}">${esc(x.status)}</span>
        </div>
      </div>`).join('') || '<div class="dim tiny">Заявок пока нет.</div>';
  } catch (e) {
    $('#helpList').innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`;
  }
}

$('#btnSubmitHelp').addEventListener('click', async () => {
  const btn = $('#btnSubmitHelp');
  btn.disabled = true;
  try {
    const r = await api('/api/v2/help/apply', {
      category: $('#helpCategory').value,
      description: $('#helpDesc').value,
      amount_minor: Math.trunc(Number($('#helpAmount').value) * 100),
      documents: $('#helpDocs').value ? $('#helpDocs').value.split(',').map((s) => s.trim()).filter(Boolean) : [],
    });
    toast(`Заявка ${r.request.number} принята`);
    $('#helpDesc').value = '';
    await loadHelp();
  } catch (e) { toast(e.message, true); }
  btn.disabled = false;
});

/* ---------------- средства ---------------- */

async function loadFunds() {
  const box = $('#fundsCard');
  box.innerHTML = '<div class="loader">Загружаем отчёт…</div>';
  try {
    const r = await api('/api/v2/funds');
    const f = r.report || {};
    const t = f.totals || {};
    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat"><b>${money(t.demo_in_minor || 0)}</b><span>Тестовые поступления</span></div>
        <div class="stat"><b>${money(t.demo_volume_minor || 0)}</b><span>Тестовый оборот</span></div>
        <div class="stat"><b>${money(f.pots?.good?.collected_minor || 0)}</b><span>Копилка добра</span></div>
        <div class="stat"><b>${money(f.pots?.gifts?.collected_minor || 0)}</b><span>Копилка подарков</span></div>
      </div>
      <div class="sep"></div>
      <h3>По городам</h3>
      <div class="list">${(f.by_city || []).map((c) => `<div class="row"><div class="row-main"><div class="row-title">${esc(c.city_name)}</div></div><div class="row-right"><div class="amount">${money(c.collected_minor)}</div></div></div>`).join('') || '<div class="dim tiny">Пока пусто.</div>'}</div>
      <div class="sep"></div>
      <h3>Последние операции</h3>
      <div class="list">${(f.operations || []).slice(0, 12).map((o) => `<div class="row">
        <div class="row-main"><div class="row-title">${esc(o.purpose || o.type)}</div>
        <div class="row-sub">${dateTime(o.at)} · ${esc(o.status)} · ${o.is_demo ? 'тестовая' : ''}</div></div>
        <div class="row-right"><div class="amount">${money(o.amount_minor)}</div></div></div>`).join('') || '<div class="dim tiny">Операций нет.</div>'}</div>
      <div class="tiny faint" style="margin-top:10px">${esc(f.disclaimer || '')}</div>`;
  } catch (e) {
    box.innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`;
  }
}

$('#btnTax').addEventListener('click', async () => {
  const box = $('#taxResult');
  box.innerHTML = '<div class="loader">Считаем…</div>';
  try {
    const r = await api('/api/v2/tax/calc', {
      income_minor: Math.trunc(Number($('#taxIncome').value) * 100),
      expenses_minor: Math.trunc(Number($('#taxExpenses').value) * 100),
      months: 12,
      usn_rate: Number($('#taxRate').value),
    });
    const c = r.calculation;
    box.innerHTML = `<div class="stat-grid">
      ${Object.entries(c.totals).map(([k, v]) => `<div class="stat"><b>${money(v)}</b><span>${esc(k)}</span></div>`).join('')}
    </div>
    <div class="tiny faint" style="margin-top:10px">Версия ставок: ${esc(c.version)}, действуют ${esc(c.valid_from)}—${esc(c.valid_to)}. Юридическая проверка: ${esc(c.juridical_check)}.</div>
    <div class="tiny dim">${esc(c.disclaimer)}</div>`;
  } catch (e) {
    box.innerHTML = `<div class="dim tiny">${esc(e.message)}</div>`;
  }
});

/* ---------------- профиль и география ---------------- */

async function loadProfile() {
  try {
    const p = await api('/api/v2/profile');
    state.profile = p.profile;
    const pr = p.profile;
    $('#pName').textContent = pr.name || 'Участник';
    $('#pWhere').textContent = `${pr.city_name || '—'}, ${pr.region_name || '—'} · ${pr.timezone || ''}`;
    $('#pRoles').textContent = (pr.roles || []).join(', ') || 'user';
    const k = pr.kopa || {};
    $('#pKopa').innerHTML = `${k.balance || 0} <small>KOPA</small>`;
    $('#pKopaBar').style.width = `${k.level?.progress || 0}%`;
    $('#pKopaLevel').textContent = `Уровень ${k.level?.level || 1}`;
    const led = await api('/api/v2/kopa');
    $('#pLedger').innerHTML = (led.ledger || []).map((e) => `<div class="row">
      <div class="row-main"><div class="row-title">${esc(e.title || e.rule)}</div>
      <div class="row-sub">${dateTime(e.at)}</div></div>
      <div class="row-right"><div class="amount">+${e.amount}</div></div></div>`).join('') || '<div class="dim tiny">Начислений нет.</div>';
  } catch (e) {
    toast(e.message, true);
  }
}

async function loadGeo() {
  if (state.geo) return;
  try {
    const g = await api('/api/v2/geo');
    state.geo = g;
    $('#geoOkrug').innerHTML = g.okrugs.map((o) => `<option value="${esc(o.id)}">${esc(o.title)}</option>`).join('');
    fillRegions();
  } catch (e) { toast(e.message, true); }
}

function fillRegions() {
  const okrugId = $('#geoOkrug').value;
  const g = state.geo;
  const regions = (g.okrugs.find((o) => o.id === okrugId) || { regions: [] }).regions;
  $('#geoRegion').innerHTML = regions.map((r) => `<option value="${esc(r.code)}">${esc(r.name)}</option>`).join('');
  fillCities();
}

function fillCities() {
  const g = state.geo;
  const regionCode = $('#geoRegion').value;
  const region = g.cities.filter((c) => c.region_code === regionCode);
  const active = new Set(g.active_cities || []);
  $('#geoCity').innerHTML = region.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${active.has(c.id) ? '' : ' (не активирован)'}</option>`).join('');
}

$('#geoOkrug').addEventListener('change', fillRegions);
$('#geoRegion').addEventListener('change', fillCities);

$('#btnSaveGeo').addEventListener('click', async () => {
  try {
    await api('/api/v2/profile/update', {
      region_code: $('#geoRegion').value,
      city: $('#geoCity').value,
    });
    toast('Город сохранён');
    await refreshHome();
    await loadProfile();
  } catch (e) { toast(e.message, true); }
});

/* ---------------- админ ---------------- */

async function loadAdmin() {
  const box = $('#adminBox');
  box.innerHTML = '<div class="loader">Проверяем права…</div>';
  try {
    const r = await api('/api/v2/admin/overview');
    const a = r.overview || r;
    box.innerHTML = `
      <div class="card card-flat">
        <h3>Состояние</h3>
        <div class="tiny dim">Режим: ${esc(a.mode?.current || a.mode || '—')} · призовой режим: ${esc(a.prize_mode || '—')}</div>
        <div class="tiny dim">Активных городов: ${(a.active_cities || []).length}</div>
      </div>
      <div class="card card-flat">
        <h3>Журнал аудита (последние 20)</h3>
        <div class="list">${(a.audit || []).slice(0, 20).map((e) => `<div class="row">
          <div class="row-main"><div class="row-title">${esc(e.action)}</div>
          <div class="row-sub">${dateTime(e.at)} · ${esc(e.actor || 'system')}</div></div></div>`).join('') || '<div class="dim tiny">Записей нет.</div>'}</div>
      </div>`;
  } catch (e) {
    box.innerHTML = `<div class="card card-flat"><div class="dim tiny">${esc(e.message)}</div>
      <div class="tiny faint">Демо-доступ выдаётся владельцем платформы через сервер (роль owner).</div></div>`;
  }
}

/* ---------------- старт ---------------- */

async function refreshHome() {
  try {
    const r = await api('/api/v2/home');
    state.home = r;
    renderHome();
  } catch (e) {
    toast(e.message, true);
  }
}

async function boot() {
  renderKopaActions();
  await loadGeo();
  await loadHelpCategories();
  try {
    await api('/api/v2/session', {});
  } catch (e) { /* продолжаем в гостевом режиме */ }
  await refreshHome();
  show('view-home');
}

boot();
