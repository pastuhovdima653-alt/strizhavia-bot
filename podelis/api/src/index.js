/**
 * «Поделись рублём» — API для Telegram Mini App.
 *
 * Cloudflare Worker (podelis-api) + KV (PODELIS).
 *   GET /api/health      — статус сервиса
 *   GET /api/state       — все демо-данные одним запросом
 *   GET /api/pots?city=  — копилки
 *   GET /api/tasks?city=  — задания недели («День добрых дел»)
 *   GET /api/giveaways?city= — розыгрыши
 *   GET /api/report      — отчётность (тестовый режим)
 *   GET /api/cities      — города и регионы
 *
 * Игровой слой (демо-режим):
 *   POST /api/game/session        — вход (initData Telegram или гостевой id)
 *   GET  /api/game/profile        — профиль: очки, уровень, серия, бейджи
 *   POST /api/game/task/done      — отметка задания (раз в сутки)
 *   POST /api/game/pot/contribute — демо-вклад в копилку
 *   POST /api/game/giveaway/join  — бесплатное участие в розыгрыше
 *   GET  /api/game/leaderboard    — топ города / общий топ
 *   POST /api/game/giveaway/draw  — розыгрыш по публичному seed
 *   GET  /api/game/giveaway/result— публичный результат и проверка
 *
 * Платёжных интеграций нет, приём платежей не выполняется.
 */

import { buildData } from './data.js';
import {
  GameStore,
  KEYS,
  POINTS,
  CONTRIBUTION_AMOUNTS,
  publicProfile,
  newProfile,
  computeStreak,
  badgeIdsFor,
  levelFor,
  levelInfo,
  todayKey,
  giveawaySeed,
  pickWinner,
  verifyDraw,
} from './game.js';
import { resolveUser, sha256Hex } from './auth.js';
import { GameDO } from './do.js';
import { MasterDO } from './master-do.js';
import { handleV2, ensureSeed } from './v2.js';

const KV_KEY = 'demo:state:v1';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-podelis-session',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

async function loadState(env) {
  const store = new GameStore(env);
  const raw = await store.get(KV_KEY, null);
  if (raw) return raw;
  const fresh = buildData();
  await store.put(KV_KEY, fresh);
  return fresh;
}

function byCity(list, city) {
  if (!city) return list;
  return list.filter((item) => item.city === city);
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch (err) {
    return {};
  }
}

/** Демо-вклады в копилки: хранятся отдельно от демо-цифр каталога. */
async function applyPotOverlays(env, state) {
  const store = new GameStore(env);
  for (const pot of state.pots) {
    const extra = await store.pot(pot.id);
    if (!extra || (!extra.demo_collected && !extra.contributors)) continue;
    pot.collected = (pot.collected || 0) + (extra.demo_collected || 0);
    pot.contributors = (pot.contributors || 0) + (extra.contributors || 0);
    pot.demo_contributed = extra.demo_collected || 0;
  }
  return state;
}

function sessionFrom(request, body, url) {
  const header = request.headers.get('x-podelis-session');
  const initData = body.initData || url.searchParams.get('initData') || '';
  const guestId = body.guestId || url.searchParams.get('guestId') || '';
  if (header) {
    try {
      const parsed = JSON.parse(header);
      return { initData: parsed.initData || '', guestId: parsed.guestId || '' };
    } catch (err) {
      return { initData: '', guestId: '' };
    }
  }
  return { initData, guestId };
}

export { GameDO };
export { MasterDO };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    try {
      if (path === '/' || path === '/api') {
        return json({ ok: true, service: 'podelis-api', docs: '/api/health' });
      }
      if (path === '/api/health') {
        return json({
          ok: true,
          service: 'podelis-api',
          demo: true,
          game: true,
          api_version: '2.0.0',
          master_tz: true,
          kv: !!env.PODELIS,
          bot_token_set: !!env.BOT_TOKEN,
          now: new Date().toISOString(),
        });
      }

      if (path.startsWith('/api/v2/')) {
        await ensureSeed(env);
        const body0 = request.method === 'POST' ? await readBody(request) : {};
        const session0 = sessionFrom(request, body0, url);
        const identity0 = await resolveUser(session0.initData, session0.guestId, env.BOT_TOKEN, crypto.subtle);
        return await handleV2(request, env, path, url, identity0, body0);
      }

      const state = await loadState(env);
      const city = url.searchParams.get('city') || '';

      if (path === '/api/state') {
        return json({ ok: true, ...(await applyPotOverlays(env, state)) });
      }
      if (path === '/api/pots') {
        return json({ ok: true, pots: byCity((await applyPotOverlays(env, state)).pots, city) });
      }
      if (path === '/api/tasks') {
        return json({ ok: true, tasks: byCity(state.tasks, city) });
      }
      if (path === '/api/giveaways') {
        return json({ ok: true, giveaways: byCity(state.giveaways, city) });
      }
      if (path === '/api/report') {
        return json({ ok: true, report: state.report });
      }
      if (path === '/api/cities') {
        return json({ ok: true, cities: state.cities });
      }

      if (path.startsWith('/api/game/')) {
        return await handleGame(request, env, path, url, state);
      }

      return json({ ok: false, error: 'not_found', path }, 404);
    } catch (err) {
      return json({ ok: false, error: 'internal', message: String(err && err.message ? err.message : err) }, 500);
    }
  },
};

async function handleGame(request, env, path, url, state) {
  const store = new GameStore(env);
  const body = request.method === 'POST' ? await readBody(request) : {};
  const { initData, guestId } = sessionFrom(request, body, url);

  const identity = await resolveUser(initData, guestId, env.BOT_TOKEN, crypto.subtle);
  const isPost = request.method === 'POST';

  // Вход: возвращает профиль (создаёт при первом обращении).
  if (path === '/api/game/session' && isPost) {
    if (!identity.id) {
      return json({ ok: false, error: 'no_identity', reason: identity.reason || 'anonymous' }, 400);
    }
    let profile = await store.profile(identity.id);
    if (!profile) {
      profile = newProfile(identity.id, {
        tg_id: identity.tg_id,
        name: identity.name,
        city: body.city || (state.cities[0] && state.cities[0].id),
      });
      await store.saveProfile(profile);
    } else if (identity.tg_id && profile.tg_id !== identity.tg_id) {
      profile.tg_id = identity.tg_id;
      profile.name = identity.name || profile.name;
      await store.saveProfile(profile);
    }
    return json({ ok: true, guest: identity.guest, profile: await profileView(store, profile) });
  }

  if (!identity.id) {
    // Публичный маршрут: отдаём нужное и выходим.
    if (path === '/api/game/giveaway/result') {
      const gwId = url.searchParams.get('id') || '';
      const gw = state.giveaways.find((g) => g.id === gwId);
      if (!gw) return json({ ok: false, error: 'unknown_giveaway' }, 404);
      return json({ ok: true, giveaway: await giveawayView(store, state, gwId) });
    }
    if (path === '/api/game/leaderboard') {
      const scopeCity = url.searchParams.get('city') || '';
      const board = await store.leaderboard(scopeCity);
      const rows = [];
      for (const row of board.slice(0, 20)) {
        const p = await store.profile(row.id);
        rows.push({
          id: row.id,
          name: p ? p.name : 'Участник',
          points: row.points,
          level: levelFor(row.points),
          city: p ? p.city : null,
          streak: p ? computeStreak(p.days) : 0,
        });
      }
      const cityTotals = [];
      for (const c of state.cities) {
        const map = await store.cityScores(c.id);
        const total = Object.values(map).reduce((s, v) => s + v, 0);
        cityTotals.push({ id: c.id, name: c.name, points: total, players: Object.keys(map).length });
      }
      cityTotals.sort((a, b) => b.points - a.points);
      return json({ ok: true, scope: scopeCity || 'global', rows, cities: cityTotals });
    }
    if (path === '/api/game/profile/by-tg') {
      const tgId = Number(url.searchParams.get('tg_id') || 0);
      if (!tgId) return json({ ok: false, error: 'no_tg_id' }, 400);
      const found = await store.profile(`tg:${tgId}`);
      if (!found) return json({ ok: true, profile: null });
      return json({ ok: true, profile: await profileView(store, found) });
    }
    return json({ ok: false, error: 'no_identity', reason: identity.reason || 'anonymous' }, 400);
  }

  let profile = await store.profile(identity.id);
  if (!profile) {
    profile = newProfile(identity.id, {
      tg_id: identity.tg_id,
      name: identity.name,
      city: body.city || (state.cities[0] && state.cities[0].id),
    });
    await store.saveProfile(profile);
  }

  if (path === '/api/game/profile') {
    return json({ ok: true, profile: await profileView(store, profile) });
  }

  if (path === '/api/game/task/done' && isPost) {
    const taskId = String(body.taskId || '');
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return json({ ok: false, error: 'unknown_task' }, 404);
    const day = todayKey();
    profile.days = profile.days || {};
    const doneToday = profile.days[day] || [];
    if (doneToday.includes(taskId)) {
      return json({
        ok: true,
        already: true,
        message: 'Сегодня это задание уже отмечено',
        profile: await profileView(store, profile),
      });
    }
    profile.days[day] = [...doneToday, taskId];
    profile.tasks_done = (profile.tasks_done || 0) + 1;
    const points = POINTS.task(task);
    profile.points = (profile.points || 0) + points;
    await store.saveProfile(profile);
    await store.addScore(profile.city, profile.id, points);
    const streak = computeStreak(profile.days);
    profile.best_streak = Math.max(profile.best_streak || 0, streak);
    await store.saveProfile(profile);
    const gained = await newlyAwarded(store, profile, streak);
    return json({
      ok: true,
      points,
      streak,
      badges: gained,
      profile: await profileView(store, profile),
    });
  }

  if (path === '/api/game/pot/contribute' && isPost) {
    const potId = String(body.potId || '');
    const pot = state.pots.find((p) => p.id === potId);
    if (!pot) return json({ ok: false, error: 'unknown_pot' }, 404);
    if (pot.status !== 'active') return json({ ok: false, error: 'pot_closed' }, 400);
    const amount = Number(body.amount) || 0;
    if (!CONTRIBUTION_AMOUNTS.includes(amount)) {
      return json({ ok: false, error: 'bad_amount', allowed: CONTRIBUTION_AMOUNTS }, 400);
    }
    const points = POINTS.contribution(amount);
    const extra = await store.pot(potId);
    extra.demo_collected = (extra.demo_collected || 0) + amount;
    extra.contributors = (extra.contributors || 0) + 1;
    await store.savePot(extra);
    profile.contributions = (profile.contributions || 0) + 1;
    profile.points = (profile.points || 0) + points;
    await store.saveProfile(profile);
    await store.addScore(profile.city, profile.id, points);
    const gained = await newlyAwarded(store, profile);
    const updated = await applyPotOverlays(env, state);
    const freshPot = updated.pots.find((p) => p.id === potId);
    return json({
      ok: true,
      demo: true,
      amount,
      points,
      badges: gained,
      pot: freshPot,
      profile: await profileView(store, profile),
    });
  }

  if (path === '/api/game/pot/comment' && isPost) {
    const potId = String(body.potId || '');
    const pot = state.pots.find((p) => p.id === potId);
    if (!pot) return json({ ok: false, error: 'unknown_pot' }, 404);
    const text = String(body.text || '').trim().slice(0, 500);
    if (text.length < 3) return json({ ok: false, error: 'too_short' }, 400);
    const extra = await store.pot(potId);
    extra.comments = extra.comments || [];
    extra.comments.push({ id: profile.id, name: profile.name, text, at: new Date().toISOString() });
    await store.savePot(extra);
    const points = POINTS.comment();
    profile.comments = (profile.comments || 0) + 1;
    profile.points = (profile.points || 0) + points;
    await store.saveProfile(profile);
    await store.addScore(profile.city, profile.id, points);
    const gained = await newlyAwarded(store, profile);
    return json({ ok: true, points, badges: gained, profile: await profileView(store, profile) });
  }

  if (path === '/api/game/giveaway/join' && isPost) {
    const gwId = String(body.giveawayId || '');
    const gw = state.giveaways.find((g) => g.id === gwId);
    if (!gw) return json({ ok: false, error: 'unknown_giveaway' }, 404);
    if (gw.status !== 'open') return json({ ok: false, error: 'giveaway_closed' }, 400);
    const store2 = store;
    const entry = await store2.giveaway(gwId);
    entry.participants = entry.participants || [];
    if (entry.participants.includes(profile.id)) {
      return json({
        ok: true,
        already: true,
        message: 'Билет уже получен',
        giveaway: await giveawayView(store, state, gwId),
        profile: await profileView(store, profile),
      });
    }
    entry.participants.push(profile.id);
    await store2.saveGiveaway(entry);
    const points = POINTS.giveawayJoin();
    profile.giveaways = (profile.giveaways || 0) + 1;
    profile.points = (profile.points || 0) + points;
    await store.saveProfile(profile);
    await store.addScore(profile.city, profile.id, points);
    const gained = await newlyAwarded(store, profile);
    return json({
      ok: true,
      points,
      badges: gained,
      giveaway: await giveawayView(store, state, gwId),
      profile: await profileView(store, profile),
    });
  }

  if (path === '/api/game/giveaway/draw' && isPost) {
    const gwId = String(body.giveawayId || '');
    const gw = state.giveaways.find((g) => g.id === gwId);
    if (!gw) return json({ ok: false, error: 'unknown_giveaway' }, 404);
    const entry = await store.giveaway(gwId);
    const demoNames = Object.fromEntries((gw.demo_participants || []).map((p) => [p.id, p.name]));
    let participants = entry.participants || [];
    if (!participants.length && gw.demo_participants && gw.demo_participants.length) {
      participants = gw.demo_participants.map((p) => p.id);
    }
    if (!participants.length) {
      return json({ ok: false, error: 'no_participants' }, 400);
    }
    if (entry.result) {
      // В демо-режиме результат можно пересчитать (например, чтобы обновить имена),
      // но seed остаётся тем же — победитель детерминирован.
      if (body.refresh === true && env.DEMO_MODE === '1') {
        const winnerProfile2 = await store.profile(entry.result.winner);
        const nameOf2 = async (id) => {
          if (winnerProfile2 && id === entry.result.winner) return winnerProfile2.name;
          if (demoNames[id]) return demoNames[id];
          const p = await store.profile(id);
          return p ? p.name : 'Участник';
        };
        entry.result.winner_name = await nameOf2(entry.result.winner);
        entry.result.participants_names = Object.fromEntries(
          await Promise.all((entry.result.participants || []).map(async (id) => [id, await nameOf2(id)])),
        );
        await store.saveGiveaway(entry);
      }
      return json({ ok: true, already: true, giveaway: await giveawayView(store, state, gwId) });
    }
    const today = todayKey();
    const due = gw.status === 'finished' || gw.draw_date <= today;
    const force = body.force === true && env.DEMO_MODE === '1';
    if (!due && !force) {
      return json({ ok: false, error: 'too_early', draw_date: gw.draw_date }, 400);
    }
    const seed = await giveawaySeed(gwId, gw.draw_date, (m, s) => sha256Hex(m, s));
    const winner = await pickWinner(seed, participants, (m, s) => sha256Hex(m, s));
    const winnerProfile = await store.profile(winner);
    const nameOf = async (id) => {
      if (winnerProfile && id === winner) return winnerProfile.name;
      if (demoNames[id]) return demoNames[id];
      const p = await store.profile(id);
      return p ? p.name : 'Участник';
    };
    entry.result = {
      seed,
      winner,
      winner_name: await nameOf(winner),
      participants: [...participants].sort(),
      participants_names: Object.fromEntries(
        await Promise.all([...participants].sort().map(async (id) => [id, await nameOf(id)])),
      ),
      participants_demo: !!(entry.participants || []).length,
      drawn_at: new Date().toISOString(),
      draw_date: gw.draw_date,
      forced: !due,
    };
    await store.saveGiveaway(entry);
    return json({ ok: true, giveaway: await giveawayView(store, state, gwId) });
  }

  if (path === '/api/game/giveaway/result') {
    const gwId = url.searchParams.get('id') || '';
    const gw = state.giveaways.find((g) => g.id === gwId);
    if (!gw) return json({ ok: false, error: 'unknown_giveaway' }, 404);
    return json({ ok: true, giveaway: await giveawayView(store, state, gwId) });
  }

  return json({ ok: false, error: 'not_found', path }, 404);
}

async function profileView(store, profile) {
  const board = await store.leaderboard(profile.city);
  const rank = board.findIndex((r) => r.id === profile.id) + 1;
  const streak = computeStreak(profile.days);
  const badges = badgeIdsFor(profile, { streak, rank });
  if (String(profile.badges || []) !== String(badges)) {
    profile.badges = badges;
    await store.saveProfile(profile);
  }
  return publicProfile(profile, { streak, badges, rank });
}

async function newlyAwarded(store, profile, streak) {
  const before = new Set(profile.badges || []);
  const board = await store.leaderboard(profile.city);
  const rank = board.findIndex((r) => r.id === profile.id) + 1;
  const ids = badgeIdsFor(profile, { streak, rank });
  const fresh = ids.filter((id) => !before.has(id));
  if (fresh.length) {
    profile.badges = ids;
    await store.saveProfile(profile);
  }
  return fresh.map((id) => ({
    id,
    title: id,
  }));
}

async function giveawayView(store, state, gwId) {
  const gw = state.giveaways.find((g) => g.id === gwId);
  if (!gw) return null;
  const entry = await store.giveaway(gwId);
  const seed = await giveawaySeed(gwId, gw.draw_date, (m, s) => sha256Hex(m, s));
  const result = entry.result || null;
  const demoNames = Object.fromEntries((gw.demo_participants || []).map((p) => [p.id, p.name]));
  let verification = null;
  if (result) {
    verification = await verifyDraw(result, (m, s) => sha256Hex(m, s));
  }
  return {
    ...gw,
    seed,
    participants_count: (entry.participants || []).length,
    participant_names: await Promise.all(
      ((entry.participants || []).length ? entry.participants : (gw.demo_participants || []).map((p) => p.id))
        .slice(0, 50)
        .map(async (pid) => {
          const p = await store.profile(pid);
          return { id: pid, name: p ? p.name : (demoNames[pid] || 'Участник') };
        }),
    ),
    result: result
      ? {
          winner: result.winner,
          winner_name: result.winner_name,
          seed: result.seed,
          drawn_at: result.drawn_at,
          draw_date: result.draw_date,
          participants: result.participants.length,
        }
      : null,
    verification,
  };
}
