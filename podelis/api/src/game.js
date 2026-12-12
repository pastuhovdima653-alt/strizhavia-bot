/**
 * Игровой слой платформы «Поделись рублём» (демо-режим).
 *
 * Механики: очки, уровни, серия дней, бейджи, вклад в копилку (демо),
 * участие в розыгрыше, топ города и общий топ, генератор победителя
 * розыгрыша на публичном seed.
 *
 * Платёжных интеграций нет: все вклады — демонстрационные.
 * Данные профилей и результатов лежат в Cloudflare KV.
 */

/* ---------- Уровни и бейджи ---------- */

// Пороги уровней: level N достигается при points >= LEVELS[N-1].
export const LEVELS = [0, 50, 120, 250, 450, 750, 1200, 2000, 3200, 5000];

export const LEVEL_TITLES = [
  'Новичок',
  'Помощник',
  'Добрый сосед',
  'Деловой человек',
  'Опора района',
  'Лидер города',
  'Звезда Сахалина',
  'Чемпион добрых дел',
  'Легенда платформы',
  'Абсолютный добряк',
];

export const BADGES = [
  { id: 'first_task', title: 'Первое доброе дело', desc: 'Выполнили первое задание', emoji: '✨' },
  { id: 'streak_3', title: '3 дня подряд', desc: 'Три дня подряд с заданием', emoji: '🔥' },
  { id: 'streak_7', title: '7 дней подряд', desc: 'Неделя добрых дел подряд', emoji: '🏅' },
  { id: 'helper_10', title: 'Помог 10 людям', desc: 'Выполнили 10 заданий', emoji: '🤝' },
  { id: 'first_pot', title: 'Первая копилка', desc: 'Сделали вклад в копилку', emoji: '🐷' },
  { id: 'supporter_5', title: 'Поддержал 5 сборов', desc: '5 вкладов в разные копилки', emoji: '💚' },
  { id: 'comment', title: 'Комментарий', desc: 'Оставили комментарий к копилке', emoji: '💬' },
  { id: 'giveaway', title: 'Участник розыгрыша', desc: 'Взяли бесплатный билет', emoji: '🎟️' },
  { id: 'city_top3', title: 'Топ-3 в городе', desc: 'В тройке лидеров своего города', emoji: '🏆' },
  { id: 'level_5', title: 'Уровень 5', desc: 'Достигли пятого уровня', emoji: '⭐' },
];

export function levelFor(points) {
  let level = 1;
  for (let i = 0; i < LEVELS.length; i += 1) {
    if (points >= LEVELS[i]) level = i + 1;
  }
  return Math.min(level, LEVELS.length);
}

export function levelInfo(points) {
  const level = levelFor(points);
  const current = LEVELS[level - 1];
  const next = level < LEVELS.length ? LEVELS[level] : null;
  const span = next ? next - current : 0;
  const progress = next ? Math.min(100, Math.round(((points - current) / span) * 100)) : 100;
  return {
    level,
    title: LEVEL_TITLES[level - 1] || 'Добрый человек',
    current,
    next,
    progress,
    toNext: next ? Math.max(0, next - points) : 0,
  };
}

/* ---------- Начисление очков ---------- */

export const POINTS = {
  task: (task) => Number(task && task.points) || 0,
  // Демо-вклад в копилку: базовые 20 очков + 1 очко за каждые 100 ₽ демо-вклада.
  contribution: (amount) => 20 + Math.floor(Math.max(0, Number(amount) || 0) / 100),
  comment: () => 15,
  giveawayJoin: () => 30,
};

export const CONTRIBUTION_AMOUNTS = [100, 500, 1000];

/* ---------- Серия дней ---------- */

export function todayKey(date) {
  const d = date || new Date();
  return new Date(d.getTime()).toISOString().slice(0, 10);
}

export function dayDiff(a, b) {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}

/** Считает текущую серию дней подряд (дни с хотя бы одним заданием). */
export function computeStreak(days, now) {
  const map = days || {};
  const keys = Object.keys(map).filter((k) => (map[k] || []).length > 0).sort();
  if (!keys.length) return 0;
  const today = todayKey(now);
  const last = keys[keys.length - 1];
  let cursor = last;
  if (dayDiff(today, cursor) > 1) return 0; // последняя активность не сегодня и не вчера
  let streak = 0;
  while (cursor && (map[cursor] || []).length > 0) {
    streak += 1;
    const prev = new Date(Date.parse(`${cursor}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    cursor = prev;
  }
  return streak;
}

/* ---------- Профиль ---------- */

export function newProfile(id, opts = {}) {
  return {
    id,
    tg_id: opts.tg_id || null,
    name: opts.name || 'Демо-участник',
    city: opts.city || 'yuzhno-sakhalinsk',
    points: 0,
    tasks_done: 0,
    comments: 0,
    contributions: 0,
    giveaways: 0,
    days: {}, // { 'YYYY-MM-DD': [taskId, ...] }
    badges: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function badgeIdsFor(profile, extra = {}) {
  const p = profile;
  const ids = new Set(p.badges || []);
  const streak = extra.streak != null ? extra.streak : computeStreak(p.days);
  if ((p.tasks_done || 0) >= 1) ids.add('first_task');
  if (streak >= 3) ids.add('streak_3');
  if (streak >= 7) ids.add('streak_7');
  if ((p.tasks_done || 0) >= 10) ids.add('helper_10');
  if ((p.contributions || 0) >= 1) ids.add('first_pot');
  if ((p.contributions || 0) >= 5) ids.add('supporter_5');
  if ((p.comments || 0) >= 1) ids.add('comment');
  if ((p.giveaways || 0) >= 1) ids.add('giveaway');
  if (extra.rank != null && extra.rank > 0 && extra.rank <= 3) ids.add('city_top3');
  if (levelFor(p.points || 0) >= 5) ids.add('level_5');
  return [...ids];
}

export function publicProfile(profile, extra = {}) {
  const streak = extra.streak != null ? extra.streak : computeStreak(profile.days);
  const badges = extra.badges || badgeIdsFor(profile, { streak, rank: extra.rank });
  return {
    id: profile.id,
    tg_id: profile.tg_id || null,
    name: profile.name,
    city: profile.city,
    points: profile.points || 0,
    level: levelInfo(profile.points || 0),
    streak,
    best_streak: Math.max(profile.best_streak || 0, streak),
    tasks_done: profile.tasks_done || 0,
    contributions: profile.contributions || 0,
    comments: profile.comments || 0,
    giveaways: profile.giveaways || 0,
    badges: badges.map((id) => BADGES.find((b) => b.id === id)).filter(Boolean),
    today_tasks: (profile.days || {})[todayKey()] || [],
    created_at: profile.created_at,
    updated_at: profile.updated_at,
  };
}

/* ---------- Генератор победителя розыгрыша ---------- */

/**
 * Публичный seed розыгрыша: известен заранее, до розыгрыша.
 * seed = sha256(id + '|' + draw_date) → победитель выбирается по этому seed.
 */
export async function giveawaySeed(id, drawDate, hashHex) {
  const bytes = new TextEncoder().encode(`${id}|${drawDate}`);
  const digest = await hashHex(bytes, globalThis.crypto.subtle);
  return digest.slice(0, 32);
}

/**
 * Детерминированный выбор победителя: idx = int(sha256(seed + participantId)) % N
 * по отсортированному списку участников. Победитель всегда в списке участников.
 */
export async function pickWinner(seed, participants, hashHex) {
  const list = [...participants].sort();
  if (!list.length) return null;
  let best = null;
  for (const pid of list) {
    const digest = await hashHex(new TextEncoder().encode(`${seed}|${pid}`), globalThis.crypto.subtle);
    const value = parseInt(digest.slice(0, 16), 16);
    if (best === null || value < best.value) best = { id: pid, value };
  }
  return best.id;
}

/** Проверка результата: пересчитывает победителя по seed и списку участников. */
export async function verifyDraw(result, hashHex) {
  const recalculated = await pickWinner(result.seed, result.participants, hashHex);
  return {
    ok: recalculated === result.winner,
    recalculated,
    winner: result.winner,
    participants_count: result.participants.length,
    seed: result.seed,
    drawn_at: result.drawn_at,
  };
}

/* ---------- Хранилище KV ---------- */

export const KEYS = {
  profile: (id) => `game:profile:${id}`,
  cityScores: (city) => `game:scores:city:${city}`,
  globalScores: () => 'game:scores:global',
  giveaway: (id) => `game:gw:${id}`,
  pot: (id) => `game:pot:${id}`,
};

export class GameStore {
  constructor(env) {
    this.kv = env.PODELIS;
    this.do = env.GAME_DO || null;
    this.doStub = null;
  }

  /**
   * Durable Object (основное хранилище) → KV (запасное).
   * KV может исчерпать дневной лимит записей на бесплатном тарифе,
   * поэтому рабочее состояние держим в DO, а KV используем как подстраховку.
   */
  async stub() {
    if (!this.doStub && this.do) {
      try {
        this.doStub = this.do.get(this.do.idFromName('game'));
      } catch (err) {
        console.warn('DO binding failed:', err && err.message ? err.message : err);
      }
    }
    return this.doStub;
  }

  async get(key, fallback = null) {
    const stub = await this.stub();
    if (stub) {
      try {
        const res = await stub.fetch(`https://do/store?key=${encodeURIComponent(key)}`);
        const json = await res.json();
        if (json && json.ok && json.value != null) return json.value;
      } catch (err) {
        console.warn('DO get failed:', err && err.message ? err.message : err);
      }
    }
    if (!this.kv) return fallback;
    try {
      const raw = await this.kv.get(key, 'json');
      return raw == null ? fallback : raw;
    } catch (err) {
      return fallback;
    }
  }

  async put(key, value) {
    const stub = await this.stub();
    if (stub) {
      try {
        await stub.fetch(`https://do/store?key=${encodeURIComponent(key)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value }),
        });
        return;
      } catch (err) {
        console.warn('DO put failed, fallback to KV:', err && err.message ? err.message : err);
      }
    }
    if (!this.kv) return;
    try {
      await this.kv.put(key, JSON.stringify(value));
    } catch (err) {
      console.warn('KV put failed:', err && err.message ? err.message : err);
    }
  }

  async profile(id) {
    return this.get(KEYS.profile(id), null);
  }

  async saveProfile(profile) {
    profile.updated_at = new Date().toISOString();
    await this.put(KEYS.profile(profile.id), profile);
    return profile;
  }

  async cityScores(city) {
    return this.get(KEYS.cityScores(city), {});
  }

  async globalScores() {
    return this.get(KEYS.globalScores(), {});
  }

  async addScore(city, id, points) {
    const cityMap = await this.cityScores(city);
    cityMap[id] = (cityMap[id] || 0) + points;
    await this.put(KEYS.cityScores(city), cityMap);
    const globalMap = await this.globalScores();
    globalMap[id] = (globalMap[id] || 0) + points;
    await this.put(KEYS.globalScores(), globalMap);
    return cityMap;
  }

  /** Топ: массив {id, points} по убыванию. */
  async leaderboard(city) {
    const map = city ? await this.cityScores(city) : await this.globalScores();
    return Object.entries(map)
      .map(([id, points]) => ({ id, points }))
      .sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
  }

  async giveaway(id) {
    return this.get(KEYS.giveaway(id), { id, participants: [], result: null, comments: [] });
  }

  async saveGiveaway(gw) {
    await this.put(KEYS.giveaway(gw.id), gw);
    return gw;
  }

  async pot(id) {
    return this.get(KEYS.pot(id), { id, demo_collected: 0, contributors: 0, comments: [] });
  }

  async savePot(pot) {
    await this.put(KEYS.pot(id_of(pot)), pot);
    return pot;
  }
}

function id_of(pot) {
  return pot.id;
}
