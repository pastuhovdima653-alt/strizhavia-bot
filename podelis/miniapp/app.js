/**
 * Telegram Mini App «Поделись рублём» — клиентская логика.
 * Работает и в Telegram, и в обычном браузере.
 *
 * Данные — демонстрационные, берутся из Worker podelis-api (Cloudflare KV).
 * Игровой слой: очки, уровень, серия дней, бейджи, демо-вклады в копилки,
 * бесплатное участие в розыгрышах, топ города, публичный результат розыгрыша.
 *
 * Платёжных интеграций нет: любые «вклады» — демонстрационные.
 */

const API_BASE = (() => {
  const params = new URLSearchParams(location.search);
  return params.get('api') || localStorage.getItem('podelis_api') || 'https://podelis-api.strizhavia.workers.dev';
})();

const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
if (tg) {
  try { tg.ready(); tg.expand(); } catch (e) { /* не критично для браузера */ }
}

/* ---------- Локальная сессия ---------- */

function guestId() {
  let id = localStorage.getItem('podelis_guest');
  if (!id) {
    id = 'g' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    localStorage.setItem('podelis_guest', id);
  }
  return id;
}

const INIT_DATA = tg && tg.initData ? tg.initData : '';

const state = {
  data: null,
  city: localStorage.getItem('podelis_city') || 'yuzhno-sakhalinsk',
  doneTasks: new Set(JSON.parse(localStorage.getItem('podelis_done') || '[]')),
  joined: new Set(JSON.parse(localStorage.getItem('podelis_joined') || '[]')),
  profile: null,
  leaderboard: null,
  online: false, // работа с игровым API доступна
  toastTimer: null,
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

/** Запрос к игровому API: initData Telegram (если есть) или гостевой id. */
async function game(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(body || {}), initData: INIT_DATA, guestId: guestId() }),
  });
  const json = await res.json().catch(() => ({ ok: false, error: 'bad_json' }));
  if (!json.ok) throw new Error(json.error || 'api_error');
  return json;
}

/* ---------- Уведомления ---------- */
function toast(text, kind = '') {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.className = 'toast show ' + kind;
  el.textContent = text;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { el.className = 'toast ' + kind; }, 3200);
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
      renderTop();
    });
  });
}

function renderPots() {
  const pots = state.data.pots.filter((p) => p.city === state.city);
  const box = $('#potsList');
  if (!pots.length) {
    box.innerHTML = '<div class="card-soft dim">В этом городе пока нет открытых копилок. Выберите другой город или предложите своё — раздел «День добрых дел».</div>';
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
        ${closed ? '' : `
        <div class="pot-actions">
          <button class="btn btn-primary" data-contrib="${esc(pot.id)}">💚 Помочь (демо)</button>
          <button class="btn btn-ghost" data-comment="${esc(pot.id)}">💬 Комментарий</button>
        </div>
        <div class="pot-demo-note">Демо-вклад: реальных платежей нет, очки начисляются за участие.</div>
        <div class="pot-comment-box" id="comment-${esc(pot.id)}" hidden>
          <textarea class="comment-input" data-comment-input="${esc(pot.id)}" maxlength="500" placeholder="Ваш комментарий к сбору (до 500 символов)"></textarea>
          <button class="btn btn-primary" data-comment-send="${esc(pot.id)}">Отправить (+15 очков)</button>
        </div>`}
      </article>`;
  }).join('');

  box.querySelectorAll('[data-contrib]').forEach((btn) => {
    btn.addEventListener('click', () => openContribute(btn.dataset.contrib));
  });
  box.querySelectorAll('[data-comment]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box2 = $(`#comment-${btn.dataset.comment}`);
      if (box2) box2.hidden = !box2.hidden;
    });
  });
  box.querySelectorAll('[data-comment-send]').forEach((btn) => {
    btn.addEventListener('click', () => sendComment(btn.dataset.commentSend));
  });
}

async function openContribute(potId) {
  const pot = state.data.pots.find((p) => p.id === potId);
  if (!pot) return;
  const choice = window.prompt(
    `Демо-вклад в копилку «${pot.title}».\nРеальных платежей нет — это демонстрация.\n\nСколько «рублей» в демо-режиме?`,
    '500',
  );
  if (choice == null) return;
  const amount = Number(choice);
  if (![100, 500, 1000].includes(amount)) {
    toast('Демо-вклады: 100, 500 или 1000 ₽', 'warn');
    return;
  }
  try {
    const res = await game('/api/game/pot/contribute', { potId, amount });
    state.profile = res.profile;
    state.data.pots = state.data.pots.map((p) => (p.id === potId ? res.pot : p));
    renderPots();
    renderProfile();
    toast(`+${res.points} очков · вклад ${fmt(amount)} (демо)`, 'good');
    if (res.badges && res.badges.length) toast(`Новый бейдж: ${res.badges.map((b) => b.id).join(', ')}`, 'gold');
  } catch (err) {
    toast(`Не получилось: ${err.message}`, 'warn');
  }
}

async function sendComment(potId) {
  const input = $(`[data-comment-input="${potId}"]`);
  const text = input ? input.value.trim() : '';
  if (text.length < 3) { toast('Комментарий слишком короткий', 'warn'); return; }
  try {
    const res = await game('/api/game/pot/comment', { potId, text });
    state.profile = res.profile;
    input.value = '';
    toast(`Комментарий опубликован · +${res.points} очков`, 'good');
    renderProfile();
  } catch (err) {
    toast(`Не получилось: ${err.message}`, 'warn');
  }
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
      <article class="card task" data-task-card="${t.id}">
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
    btn.addEventListener('click', () => markTask(btn.dataset.task));
  });
}

async function markTask(taskId) {
  if (state.doneTasks.has(taskId)) {
    toast('Задание уже отмечено сегодня. Повторно очки не начисляются.', 'warn');
    return;
  }
  const card = $(`[data-task-card="${taskId}"]`);
  try {
    const res = await game('/api/game/task/done', { taskId });
    if (res.already) {
      toast('Сегодня это задание уже отмечено', 'warn');
      return;
    }
    state.doneTasks.add(taskId);
    localStorage.setItem('podelis_done', JSON.stringify([...state.doneTasks]));
    state.profile = res.profile;
    animatePoints(card, res.points);
    toast(`+${res.points} очков · серия ${res.streak} дн.`, 'good');
    if (res.badges && res.badges.length) {
      setTimeout(() => toast(`Новый бейдж: ${res.badges.map((b) => b.id).join(', ')}`, 'gold'), 900);
    }
    renderProfile();
  } catch (err) {
    toast(`Не получилось: ${err.message}`, 'warn');
  }
}

/** Анимация начисления очков. */
function animatePoints(card, points) {
  if (!card) return;
  const fly = document.createElement('div');
  fly.className = 'points-fly';
  fly.textContent = `+${points}`;
  card.appendChild(fly);
  card.classList.add('task-flash');
  setTimeout(() => { fly.remove(); card.classList.remove('task-flash'); }, 1400);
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
    const res = g.result;
    return `
      <article class="card gw" id="gw-${esc(g.id)}">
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
        ${res ? `
        <div class="gw-result">
          <div class="gw-result-title">🏆 Победитель: <b>${esc(res.winner_name)}</b></div>
          <div class="gw-result-line">Публичный seed: <code>${esc(res.seed)}</code></div>
          <div class="gw-result-line">Дата розыгрыша: ${esc(res.draw_date)} · участников в списке: ${res.participants}</div>
          ${g.verification ? `<div class="gw-result-line ${g.verification.ok ? 'ok' : 'bad'}">Проверка: ${g.verification.ok ? 'результат сходится с пересчётом по seed ✓' : 'не сходится ✗'}</div>` : ''}
        </div>` : ''}
        <button class="btn ${open ? 'btn-primary' : 'btn-ghost'} gw-btn" data-gw="${esc(g.id)}" ${open ? '' : 'disabled'}>
          ${open ? (joined ? 'Билет получен ✓' : 'Участвовать (бесплатно)') : 'Розыгрыш завершён'}
        </button>
      </article>`;
  }).join('');
  box.querySelectorAll('[data-gw]').forEach((btn) => {
    btn.addEventListener('click', () => joinGiveaway(btn.dataset.gw));
  });
}

async function joinGiveaway(gwId) {
  if (state.joined.has(gwId)) { toast('Билет уже получен', 'warn'); return; }
  try {
    const res = await game('/api/game/giveaway/join', { giveawayId: gwId });
    if (res.already) { toast('Билет уже получен', 'warn'); return; }
    state.joined.add(gwId);
    localStorage.setItem('podelis_joined', JSON.stringify([...state.joined]));
    state.profile = res.profile;
    mergeGiveaway(res.giveaway);
    toast(`Билет получен · +${res.points} очков`, 'good');
    renderGiveaways();
    renderProfile();
  } catch (err) {
    toast(`Не получилось: ${err.message}`, 'warn');
  }
}

function mergeGiveaway(gw) {
  if (!gw) return;
  const i = state.data.giveaways.findIndex((g) => g.id === gw.id);
  if (i >= 0) state.data.giveaways[i] = { ...state.data.giveaways[i], ...gw };
}

/* ---------- Топ ---------- */
function renderTop() {
  const box = $('#topList');
  if (!state.leaderboard) {
    box.innerHTML = '<div class="loader">Загружаем топ…</div>';
    return;
  }
  const lb = state.leaderboard;
  const rows = lb.rows.length
    ? lb.rows.map((r, i) => `
      <div class="top-row${r.id === (state.profile && state.profile.id) ? ' me' : ''}">
        <span class="top-rank num">${i + 1}</span>
        <span class="top-name">${esc(r.name)}</span>
        <span class="top-city">${esc(cityName(r.city))}</span>
        <span class="top-points num">${r.points}</span>
      </div>`).join('')
    : '<div class="card-soft dim">Пока никто не набрал очки. Отметьте задание — и вы в топе.</div>';

  const cities = lb.cities.map((c, i) => `
    <div class="top-row city">
      <span class="top-rank num">${i + 1}</span>
      <span class="top-name">${esc(c.name)}</span>
      <span class="top-city">${c.players} чел.</span>
      <span class="top-points num">${c.points}</span>
    </div>`).join('');

  box.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h3 style="margin-bottom:8px">Топ моего города</h3>
      ${rows}
    </div>
    <div class="card" style="margin-bottom:14px">
      <h3 style="margin-bottom:8px">Топ городов Сахалина</h3>
      ${cities || '<div class="card-soft dim">Пока нет данных.</div>'}
    </div>`;
}

function cityName(id) {
  const c = state.data && state.data.cities.find((x) => x.id === id);
  return c ? c.name : '';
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
  const p = state.profile;
  const name = p && p.name ? p.name : (tg && tg.initDataUnsafe && tg.initDataUnsafe.user
    ? [tg.initDataUnsafe.user.first_name, tg.initDataUnsafe.user.last_name].filter(Boolean).join(' ')
    : 'Демо-участник');
  $('#profileName').textContent = name;
  $('#profileCity').textContent = `${city.name}, ${city.region}`;
  $('#avatar').textContent = (name || 'Д').trim().charAt(0).toUpperCase();

  if (p) {
    $('#levelBadge').textContent = `Уровень ${p.level.level} · ${p.level.title}`;
    $('#levelProgress').style.width = p.level.progress + '%';
    $('#levelNext').textContent = p.level.next
      ? `До уровня ${p.level.level + 1}: ${p.level.toNext} очков`
      : 'Максимальный уровень';
    $('#profileStats').innerHTML = `
      <div class="card stat"><b class="num">${p.points}</b><span>очков</span></div>
      <div class="card stat"><b class="num">${p.streak}</b><span>дней подряд</span></div>
      <div class="card stat"><b class="num">${p.tasks_done}</b><span>заданий</span></div>
      <div class="card stat"><b class="num">${p.contributions}</b><span>вкладов (демо)</span></div>
      <div class="card stat"><b class="num">${p.giveaways}</b><span>розыгрышей</span></div>
      <div class="card stat"><b class="num">${p.badges.length}</b><span>бейджей</span></div>`;
    $('#badgeList').innerHTML = p.badges.length
      ? p.badges.map((b) => `
        <div class="badge-card">
          <div class="badge-emoji">${esc(b.emoji)}</div>
          <div>
            <div class="badge-title">${esc(b.title)}</div>
            <div class="badge-desc">${esc(b.desc)}</div>
          </div>
        </div>`).join('')
      : '<div class="card-soft dim">Бейджей пока нет — отметьте первое задание.</div>';
    $('#sessionNote').textContent = p.tg_id
      ? `Профиль связан с Telegram ID ${p.tg_id}.`
      : 'Гостевой режим: профиль без привязки к Telegram (локальный идентификатор).';
  } else {
    $('#levelBadge').textContent = 'Игровой профиль недоступен';
    $('#profileStats').innerHTML = '';
    $('#badgeList').innerHTML = '<div class="card-soft dim">Нет связи с игровым API — показываем демо-режим без накопления очков.</div>';
    $('#sessionNote').textContent = 'Нет связи с игровым API.';
  }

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
    return;
  }

  // Игровой слой: профиль, топ, публичные результаты розыгрышей.
  try {
    const session = await game('/api/game/session', { city: state.city });
    state.profile = session.profile;
    state.online = true;
    if (session.profile && session.profile.today_tasks) {
      session.profile.today_tasks.forEach((t) => state.doneTasks.add(t));
      localStorage.setItem('podelis_done', JSON.stringify([...state.doneTasks]));
    }
    renderTasks();
    renderProfile();
  } catch (err) {
    state.online = false;
    renderProfile();
    $('#sessionNote').textContent = `Игровой API недоступен: ${err.message}`;
  }

  try {
    const lb = await api('/api/game/leaderboard?city=' + encodeURIComponent(state.city));
    state.leaderboard = lb;
    renderTop();
  } catch (err) {
    $('#topList').innerHTML = `<div class="error-box">Топ недоступен: ${esc(err.message)}</div>`;
  }

  // Публичные результаты розыгрышей (уже завершённых).
  try {
    const all = await api('/api/giveaways');
    for (const g of all.giveaways || []) {
      if (g.status !== 'open') {
        const r = await api('/api/game/giveaway/result?id=' + encodeURIComponent(g.id));
        mergeGiveaway(r.giveaway);
      }
    }
    renderGiveaways();
  } catch (err) { /* не критично */ }
}

boot();
