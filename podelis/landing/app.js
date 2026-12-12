/**
 * Лендинг «Поделись рублём».
 * Демо-данные подтягиваются с Worker podelis-api, при ошибке — локальный запасной набор.
 */

const API_BASE = (() => {
  const params = new URLSearchParams(location.search);
  return params.get('api') || 'https://podelis-api.strizhavia.workers.dev';
})();

const $ = (s) => document.querySelector(s);
const fmt = (n) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const FALLBACK = {
  meta: { updated_at: '2026-01-15' },
  pots: [
    { id: 'a', title: 'Школьные наборы к 1 сентября', city_name: 'Южно-Сахалинск', goal: 480000, collected: 331200, contributors: 412, days_left: 26, status: 'active', description: 'Наборы для первоклассников и детей из малоимущих семей.', updates: [{ date: '2026-01-12', text: 'Закуплено 300 наборов' }] },
    { id: 'b', title: 'Оборудование для детской поликлиники', city_name: 'Хомутово', goal: 950000, collected: 742300, contributors: 189, days_left: 12, status: 'active', description: 'Диагностика для детей.', updates: [] },
    { id: 'c', title: 'Тёплая одежда к зиме', city_name: 'Южно-Сахалинск', goal: 620000, collected: 214600, contributors: 268, days_left: 41, status: 'active', description: 'Куртки и обувь для детей.', updates: [] },
  ],
  tasks: [],
  giveaways: [],
  report: { incoming: [], outgoing: [], note: '' },
};

async function load() {
  try {
    const res = await fetch(`${API_BASE}/api/state`, { headers: { accept: 'application/json' } });
    const json = await res.json();
    if (!json.ok) throw new Error('bad response');
    return json;
  } catch (e) {
    return FALLBACK;
  }
}

function renderPots(pots) {
  const grid = $('#potsGrid');
  if (!pots.length) { grid.innerHTML = '<div class="card muted">Пока нет открытых копилок.</div>'; return; }
  grid.innerHTML = pots.map((p) => {
    const pct = p.goal ? Math.min(100, Math.round((p.collected / p.goal) * 100)) : 0;
    return `
      <article class="card pot">
        <div class="pot-top">
          <div>
            <h3>${esc(p.title)}</h3>
            <div class="pot-city">${esc(p.city_name)} · ${p.status === 'closed' ? 'сбор завершён' : `осталось ${p.days_left} дн.`}</div>
          </div>
          <span class="badge ${p.status === 'closed' ? 'muted' : 'demo'}">${p.status === 'closed' ? 'закрыта' : 'открыта'}</span>
        </div>
        <div class="pot-amount num">${fmt(p.collected)}</div>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <div class="pot-stats"><span>Цель ${fmt(p.goal)}</span><span>${pct}%</span><span>${p.contributors} участников</span></div>
        <p class="muted" style="margin:0;font-size:0.9rem">${esc(p.description)}</p>
        ${(p.updates || []).length ? `<ul class="pot-updates">${p.updates.map((u) => `<li><b>${esc(u.date)}</b>${esc(u.text)}</li>`).join('')}</ul>` : ''}
      </article>`;
  }).join('');
}

function renderTasks(tasks) {
  const grid = $('#tasksGrid');
  if (!tasks.length) { grid.innerHTML = '<div class="card muted">Задания недели появятся совсем скоро.</div>'; return; }
  grid.innerHTML = tasks.map((t) => `
    <article class="card task">
      <div class="task-points num">+${t.points}</div>
      <div>
        <h3>${esc(t.title)}</h3>
        <p class="muted">${esc(t.description)}</p>
      </div>
    </article>`).join('');
}

function renderGiveaways(giveaways) {
  const grid = $('#gwGrid');
  if (!giveaways.length) { grid.innerHTML = '<div class="card muted">Розыгрыши появятся совсем скоро.</div>'; return; }
  grid.innerHTML = giveaways.map((g) => `
    <article class="card gw">
      <div class="gw-head">
        <div>
          <h3>${esc(g.title)}</h3>
          <div class="pot-city">${esc(g.prize)} · ${esc(g.draw_date)}</div>
        </div>
        <span class="badge ${g.status === 'open' ? 'demo' : 'muted'}">${g.status === 'open' ? 'идёт' : 'завершён'}</span>
      </div>
      <p class="muted" style="margin:0;font-size:0.9rem">${esc(g.description)}</p>
      <div class="gw-meta"><span>Участников: <b class="num">${g.participants}</b></span><span>Билетов: <b class="num">${g.total_tickets}</b></span><span>Участие: <b>бесплатно</b></span></div>
      <ul class="gw-rules">${g.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    </article>`).join('');
}

function renderReport(report) {
  const body = $('#reportTable tbody');
  body.innerHTML = (report.incoming || []).slice(0, 6).map((i) => `
    <tr><td>${esc(i.date)}</td><td>${esc(i.item)}<br><span class="dim" style="font-size:0.72rem">${esc(i.category)}</span></td><td class="num">${fmt(i.amount)}</td></tr>`).join('');
}

function initForm() {
  const form = $('#contactForm');
  const status = $('#formStatus');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form).entries());
    localStorage.setItem('podelis_last_request', JSON.stringify({ ...data, at: new Date().toISOString() }));
    form.reset();
    status.classList.remove('err');
    status.textContent = 'Спасибо! Заявка сохранена в демо-режиме. Отправка будет доступна после запуска платформы.';
  });
}

function initNav() {
  const burger = $('#burger');
  const nav = document.querySelector('.nav');
  burger.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    burger.setAttribute('aria-expanded', String(open));
  });
  nav.querySelectorAll('.nav-links a').forEach((a) => a.addEventListener('click', () => nav.classList.remove('open')));
}

async function boot() {
  $('#year').textContent = String(new Date().getFullYear());
  initNav();
  initForm();
  const data = await load();
  const sahalin = data.pots.filter((p) => p.city_name && /Сахал|Хомутово|Корсаков|Оха|Куриль/.test(p.city_name));
  renderPots(sahalin.length ? sahalin : data.pots);
  renderTasks(data.tasks);
  renderGiveaways(data.giveaways);
  renderReport(data.report);
  if (data.meta && data.meta.updated_at) {
    $('#heroUpdated').textContent = 'обновлено ' + String(data.meta.updated_at).slice(0, 10);
  }
  const heroPot = data.pots.find((p) => p.title === 'Тёплая одежда к зиме');
  if (heroPot) {
    const pct = Math.min(100, Math.round((heroPot.collected / heroPot.goal) * 100));
    $('#heroCollected').textContent = fmt(heroPot.collected);
    $('#heroMetaCollected').textContent = fmt(heroPot.collected);
    $('#heroMetaGoal').textContent = fmt(heroPot.goal);
    $('#heroMetaPeople').textContent = heroPot.contributors;
    $('#heroBar').style.width = pct + '%';
  }
}

boot();
