/**
 * Telegram Mini App «Поделись рублём» — клиентская логика.
 * Работает и в Telegram, и в обычном браузере.
 * Данные — демонстрационные, берутся из Worker podelis-api (Cloudflare KV).
 */

const API_BASE = (() => {
  const params = new URLSearchParams(location.search);
  return params.get('api') || localStorage.getItem('podelis_api') || 'https://podelis-api.strizhavia.workers.dev';
})();

const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) {
  try { tg.ready(); tg.expand(); } catch (e) { /* не критично для браузера */ }
}

const state = {
  data: null,
  city: localStorage.getItem('podelis_city') || 'yuzhno-sakhalinsk',
  doneTasks: new Set(JSON.parse(localStorage.getItem('podelis_done') || '[]')),
  joined: new Set(JSON.parse(localStorage.getItem('podelis_joined') || '[]')),
};

const $ = (sel) => document.querySelector(sel);
const fmt = (n) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';

function esc(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

async function api(path) {
  const res = await fetch(`${API_BASE}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'api_error');
  return json;
}

/* ---------- Вкладки ---------- */
function initTabs() {
  const show = (viewId, push) => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === viewId));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === viewId));
    if (push) history.replaceState(null, '', '#' + viewId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => show(btn.dataset.view, true));
  });
  const hash = location.hash.replace('#', '');
  if (hash && document.getElementById(hash)) show(hash, false);
}

/* ---------- Копилки ---------- */
function renderCityChips() {
  const chips = $('#cityChips');
  chips.innerHTML = state.data.cities
    .filter((c) => c.active)
    .map((c) => `<button class="chip${c.id === state.city ? ' active' : ''}" data-city="${c.id}">${esc(c.name)}</button>`)
    .join('');
  chips.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.city = chip.dataset.city;
      localStorage.setItem('podelis_city', state.city);
      renderCityChips();
      renderPots();
      renderTasks();
      renderGiveaways();
    });
  });
}

function renderPots() {
  const pots = state.data.pots.filter((p) => p.city === state.city);
  const box = $('#potsList');
  if (!pots.length) {
    box.innerHTML = '<div class="card-soft dim">В этом городе пока нет открытых копилок. Выберите другой город или предложите свою — раздел «День добрых дел».</div>';
    return;
  }
  box.innerHTML = pots.map((pot) => {
    const pct = pot.goal ? Math.min(100, Math.round((pot.collected / pot.goal) * 100)) : 0;
    const closed = pot.status === 'closed';
    return `
      <article class="card pot">
        <div class="pot-top">
          <div>
            <h3>${esc(pot.title)}</h3>
            <div class="pot-city">${esc(pot.city_name)} · ${closed ? 'сбор завершён' : `осталось ${pot.days_left} дн.`}</div>
          </div>
          <span class="badge ${closed ? 'muted' : 'demo'}">${closed ? 'закрыта' : 'открыта'}</span>
        </div>
        <div class="pot-amount num">${fmt(pot.collected)}</div>
        <div class="progress ${closed ? 'gold' : ''}"><span style="width:${pct}%"></span></div>
        <div class="pot-stats">
          <span>Цель ${fmt(pot.goal)}</span>
          <span>${pct}%</span>
          <span>${pot.contributors} участн.</span>
        </div>
        <p class="pot-desc muted">${esc(pot.description)}</p>
        ${pot.updates.length ? `<ul class="pot-updates">${pot.updates.map((u) => `<li><b>${esc(u.date)}</b>${esc(u.text)}</li>`).join('')}</ul>` : ''}
      </article>`;
  }).join('');
}

/* ---------- Задания ---------- */
function renderTasks() {
  const tasks = state.data.tasks.filter((t) => t.city === state.city);
  const box = $('#tasksList');
  if (!tasks.length) {
    box.innerHTML = '<div class="card-soft dim">На этой неделе заданий для вашего города нет. Загляните в другой город или предложите своё.</div>';
    return;
  }
  box.innerHTML = tasks.map((t) => {
    const done = state.doneTasks.has(t.id);
    return `
      <article class="card task">
        <div class="task-points num">+${t.points}</div>
        <div style="flex:1">
          <h3>${esc(t.title)}</h3>
          <p class="muted">${esc(t.description)}</p>
          <div class="task-foot">
            <span class="badge muted">${esc(t.type)}</span>
            <button class="task-btn${done ? ' done' : ''}" data-task="${t.id}">${done ? 'Выполнено ✓' : 'Отметить'}</button>
          </div>
        </div>
      </article>`;
  }).join('');
  box.querySelectorAll('[data-task]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.task;
      if (state.doneTasks.has(id)) state.doneTasks.delete(id);
      else state.doneTasks.add(id);
      localStorage.setItem('podelis_done', JSON.stringify([...state.doneTasks]));
      renderTasks();
      renderProfile();
    });
  });
}

/* ---------- Розыгрыши ---------- */
function renderGiveaways() {
  const list = state.data.giveaways.filter((g) => g.city === state.city);
  const box = $('#gwList');
  if (!list.length) {
    box.innerHTML = '<div class="card-soft dim">Для вашего города активных розыгрышей пока нет.</div>';
    return;
  }
  box.innerHTML = list.map((g) => {
    const joined = state.joined.has(g.id);
    const open = g.status === 'open';
    return `
      <article class="card gw">
        <div class="pot-top">
          <div>
            <h3>${esc(g.title)}</h3>
            <div class="pot-city">${esc(g.prize)} · розыгрыш ${esc(g.draw_date)}</div>
          </div>
          <span class="badge ${open ? 'demo' : 'muted'}">${open ? 'идёт' : 'завершён'}</span>
        </div>
        <p class="muted" style="margin:6px 0 0;font-size:0.86rem">${esc(g.description)}</p>
        <div class="gw-meta">
          <span>Участников: <b class="num">${g.participants}</b></span>
          <span>Билетов: <b class="num">${g.total_tickets}</b></span>
          <span>Участие: <b>бесплатно</b></span>
        </div>
        <ul class="gw-rules">${g.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        <button class="btn ${open ? 'btn-primary' : 'btn-ghost'} gw-btn" data-gw="${g.id}" ${open ? '' : 'disabled'}>
          ${open ? (joined ? 'Билет получен ✓' : 'Участвовать бесплатно') : 'Розыгрыш завершён'}
        </button>
      </article>`;
  }).join('');
  box.querySelectorAll('[data-gw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.gw;
      if (state.joined.has(id)) return;
      state.joined.add(id);
      localStorage.setItem('podelis_joined', JSON.stringify([...state.joined]));
      renderGiveaways();
      renderProfile();
    });
  });
}

/* ---------- Отчётность ---------- */
function renderReport() {
  const r = state.data.report;
  const inc = r.incoming.reduce((s, i) => s + i.amount, 0);
  const out = r.outgoing.reduce((s, i) => s + i.amount, 0);
  const charity = r.incoming.filter((i) => i.category.includes('Благотворительные')).reduce((s, i) => s + i.amount, 0);
  const ads = r.incoming.filter((i) => i.category.includes('Рекламный')).reduce((s, i) => s + i.amount, 0);

  $('#reportSummary').innerHTML = `
    <div class="card sum-card"><div class="sum-label">Поступления</div><div class="sum-value num">${fmt(inc)}</div></div>
    <div class="card sum-card"><div class="sum-label">Расходы</div><div class="sum-value num">${fmt(out)}</div></div>
    <div class="card sum-card"><div class="sum-label">Благотворительные</div><div class="sum-value num">${fmt(charity)}</div></div>
    <div class="card sum-card"><div class="sum-label">Рекламный доход</div><div class="sum-value num">${fmt(ads)}</div></div>`;

  const row = (i) => `<tr><td>${esc(i.date)}</td><td>${esc(i.item)}<br><span class="dim" style="font-size:0.72rem">${esc(i.category)}</span></td><td class="num">${fmt(i.amount)}</td></tr>`;
  $('#inTable tbody').innerHTML = r.incoming.map(row).join('');
  $('#outTable tbody').innerHTML = r.outgoing.map(row).join('');
  $('#reportNote').textContent = `${r.note} Период: ${r.period}.`;
}

/* ---------- Профиль ---------- */
function renderProfile() {
  const city = state.data.cities.find((c) => c.id === state.city) || state.data.cities[0];
  const name = tg && tg.initDataUnsafe && tg.initDataUnsafe.user
    ? [tg.initDataUnsafe.user.first_name, tg.initDataUnsafe.user.last_name].filter(Boolean).join(' ')
    : 'Демо-участник';
  $('#profileName').textContent = name;
  $('#profileCity').textContent = `${city.name}, ${city.region}`;
  $('#avatar').textContent = (name || 'Д').trim().charAt(0).toUpperCase();

  const pts = state.data.tasks.filter((t) => state.doneTasks.has(t.id)).reduce((s, t) => s + t.points, 0);
  const activePots = state.data.pots.filter((p) => p.city === state.city && p.status === 'active').length;
  $('#statRow').innerHTML = `
    <div class="card stat"><b class="num">${state.doneTasks.size}</b><span>заданий</span></div>
    <div class="card stat"><b class="num">${pts}</b><span>баллов</span></div>
    <div class="card stat"><b class="num">${state.joined.size}</b><span>розыгрышей</span></div>
    <div class="card stat"><b class="num">${activePots}</b><span>копилок</span></div>
    <div class="card stat"><b class="num">${city.participants}</b><span>в городе</span></div>
    <div class="card stat"><b class="num">${state.data.giveaways.filter((g) => g.city === state.city).length}</b><span>розыгрышей</span></div>`;

  $('#citySelect').innerHTML = state.data.cities.map((c) =>
    `<option value="${c.id}"${c.id === state.city ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  $('#regionSelect').innerHTML = [...new Set(state.data.cities.map((c) => c.region))]
    .map((r) => `<option>${esc(r)}</option>`).join('');

  $('#citySelect').onchange = (e) => {
    state.city = e.target.value;
    localStorage.setItem('podelis_city', state.city);
    renderCityChips(); renderPots(); renderTasks(); renderGiveaways(); renderProfile();
  };
}

/* ---------- Запуск ---------- */
async function boot() {
  initTabs();
  try {
    const data = await api('/api/state');
    state.data = data;
    $('#headSub').textContent = 'Демо-режим · данные обновлены';
    $('#demoStrip').textContent = data.meta.disclaimer;
    renderCityChips();
    renderPots();
    renderTasks();
    renderGiveaways();
    renderReport();
    renderProfile();
  } catch (err) {
    $('#headSub').textContent = 'Нет связи с демо-API';
    $('#potsList').innerHTML = `<div class="error-box">Не удалось загрузить данные: ${esc(err.message)}. Проверьте адрес API: ${esc(API_BASE)}</div>`;
    ['#tasksList', '#gwList'].forEach((s) => { $(s).innerHTML = ''; });
  }
}

boot();
