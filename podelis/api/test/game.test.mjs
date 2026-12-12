/**
 * Тесты игрового слоя «Поделись рублём».
 * Запуск: node --test api/test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  POINTS,
  CONTRIBUTION_AMOUNTS,
  LEVELS,
  levelFor,
  levelInfo,
  computeStreak,
  badgeIdsFor,
  newProfile,
  publicProfile,
  giveawaySeed,
  pickWinner,
  verifyDraw,
  GameStore,
  KEYS,
} from '../src/game.js';

import { verifyInitData, resolveUser, hmac, sha256Hex } from '../src/auth.js';

const subtle = globalThis.crypto.subtle;
const hex = (m, s) => sha256Hex(m, s || subtle);

/* ---------- Очки и уровни ---------- */
test('уровень считается по порогам', () => {
  assert.equal(levelFor(0), 1);
  assert.equal(levelFor(49), 1);
  assert.equal(levelFor(50), 2);
  assert.equal(levelFor(LEVELS[9]), LEVELS.length);
  const info = levelInfo(120);
  assert.equal(info.level, 3);
  assert.equal(info.next, LEVELS[3]);
  assert.ok(info.progress >= 0 && info.progress <= 100);
  assert.equal(info.toNext, LEVELS[3] - 120);
});

test('очки за вклад считаются по формуле', () => {
  assert.equal(POINTS.contribution(100), 21);
  assert.equal(POINTS.contribution(500), 25);
  assert.equal(POINTS.contribution(1000), 30);
  assert.equal(POINTS.comment(), 15);
  assert.equal(POINTS.giveawayJoin(), 30);
  assert.deepEqual(CONTRIBUTION_AMOUNTS, [100, 500, 1000]);
});

/* ---------- Серия дней ---------- */
test('серия дней считается по дням с заданиями', () => {
  const days = {
    '2026-12-09': ['t1'],
    '2026-12-10': ['t2'],
    '2026-12-11': ['t3'],
  };
  assert.equal(computeStreak(days, new Date('2026-12-11T10:00:00Z')), 3);
  // разрыв: последний день не сегодня и не вчера
  assert.equal(computeStreak(days, new Date('2026-12-14T10:00:00Z')), 0);
  // серия продолжается, если пропущен один день? нет — только подряд
  const gap = { '2026-12-10': ['a'], '2026-12-12': ['b'] };
  assert.equal(computeStreak(gap, new Date('2026-12-12T10:00:00Z')), 1);
});

/* ---------- Бейджи ---------- */
test('бейджи выдаются по условиям', () => {
  const p = newProfile('tg:1', { tg_id: 1, name: 'Тест' });
  p.tasks_done = 1;
  p.contributions = 1;
  p.comments = 1;
  p.giveaways = 1;
  p.points = 500;
  const ids = badgeIdsFor(p, { streak: 7, rank: 2 });
  for (const id of ['first_task', 'streak_3', 'streak_7', 'first_pot', 'comment', 'giveaway', 'city_top3', 'level_5']) {
    assert.ok(ids.includes(id), `нет бейджа ${id}`);
  }
  const low = newProfile('tg:2');
  assert.deepEqual(badgeIdsFor(low, { streak: 0, rank: 50 }), []);
});

test('публичный профиль содержит уровень и бейджи', () => {
  const p = newProfile('tg:3', { tg_id: 3, name: 'Иван' });
  p.points = 120;
  const view = publicProfile(p, { streak: 0, badges: [] });
  assert.equal(view.points, 120);
  assert.equal(view.level.level, 3);
  assert.equal(view.name, 'Иван');
});

/* ---------- Генератор победителя ---------- */
test('победитель детерминирован по seed и всегда из участников', async () => {
  const participants = ['tg:1', 'tg:2', 'tg:3', 'tg:4', 'tg:5'];
  const seed = await giveawaySeed('gw-1', '2026-12-20', hex);
  const w1 = await pickWinner(seed, participants, hex);
  const w2 = await pickWinner(seed, [...participants].reverse(), hex);
  assert.equal(w1, w2, 'порядок участников не должен влиять');
  assert.ok(participants.includes(w1));

  const other = await giveawaySeed('gw-2', '2026-12-27', hex);
  const w3 = await pickWinner(other, participants, hex);
  assert.notEqual(seed, other);
  assert.ok(participants.includes(w3));
});

test('пустой список участников — победителя нет', async () => {
  const seed = await giveawaySeed('gw-x', '2026-12-20', hex);
  assert.equal(await pickWinner(seed, [], hex), null);
});

test('результат розыгрыша проверяется пересчётом', async () => {
  const participants = ['a', 'b', 'c'];
  const seed = await giveawaySeed('gw-3', '2027-01-05', hex);
  const winner = await pickWinner(seed, participants, hex);
  const result = { seed, winner, participants, drawn_at: '2027-01-05T12:00:00Z' };
  const check = await verifyDraw(result, hex);
  assert.equal(check.ok, true);
  assert.equal(check.recalculated, winner);
  assert.equal(check.participants_count, 3);

  const tampered = { ...result, winner: winner === 'a' ? 'b' : 'a' };
  const check2 = await verifyDraw(tampered, hex);
  assert.equal(check2.ok, false);
});

/* ---------- Подпись initData ---------- */
async function makeInitData(user, botToken) {
  const params = new URLSearchParams();
  params.set('query_id', 'AAH_test');
  params.set('user', JSON.stringify(user));
  params.set('auth_date', '1765000000');
  const dataCheckString = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secretKey = await hmac('WebAppData', botToken, subtle);
  const sig = await hmac(secretKey, dataCheckString, subtle);
  const hash = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  params.set('hash', hash);
  return params.toString();
}

test('валидная подпись initData принимается', async () => {
  const token = '123456:TESTTOKEN';
  const initData = await makeInitData({ id: 42, first_name: 'Дима' }, token);
  const res = await verifyInitData(initData, token, subtle);
  assert.equal(res.ok, true);
  assert.equal(res.user.id, 42);
});

test('поддельная подпись initData отклоняется', async () => {
  const token = '123456:TESTTOKEN';
  const initData = await makeInitData({ id: 42, first_name: 'Дима' }, '999999:OTHERTOKEN');
  const res = await verifyInitData(initData, token, subtle);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'bad_signature');
});

test('испорченный initData и отсутствие токена отклоняются', async () => {
  assert.equal((await verifyInitData('', '123456:TESTTOKEN', subtle)).reason, 'no_init_data');
  assert.equal((await verifyInitData('a=1', '', subtle)).reason, 'no_bot_token');
  assert.equal((await verifyInitData('a=1', '123456:TESTTOKEN', subtle)).reason, 'no_hash');
});

test('без initData работает гостевой режим с локальным id', async () => {
  const res = await resolveUser('', 'abc123', '123456:TESTTOKEN', subtle);
  assert.equal(res.guest, true);
  assert.equal(res.id, 'guest:abc123');
  assert.equal(res.tg_id, null);
});

/* ---------- Хранилище ---------- */
function fakeKV() {
  const map = new Map();
  return {
    map,
    async get(key, type) {
      if (!map.has(key)) return null;
      const raw = map.get(key);
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    async put(key, value) {
      map.set(key, value);
    },
  };
}

test('профили, очки и топ хранятся в KV', async () => {
  const kv = fakeKV();
  const store = new GameStore({ PODELIS: kv });
  const p = newProfile('tg:9', { tg_id: 9, name: 'Аня', city: 'khomutovo' });
  p.points = 100;
  await store.saveProfile(p);
  await store.addScore(p.city, p.id, 100);

  const again = await store.profile('tg:9');
  assert.equal(again.points, 100);
  assert.equal(kv.map.has(KEYS.profile('tg:9')), true);

  await store.addScore('khomutovo', 'tg:10', 50);
  const board = await store.leaderboard('khomutovo');
  assert.equal(board[0].id, 'tg:9');
  assert.equal(board[0].points, 100);
  const global = await store.leaderboard('');
  assert.equal(global.length, 2);
});

test('участники розыгрыша не дублируются', async () => {
  const kv = fakeKV();
  const store = new GameStore({ PODELIS: kv });
  const gw = await store.giveaway('gw-1');
  gw.participants = [...(gw.participants || []), 'tg:1'];
  await store.saveGiveaway(gw);
  const gw2 = await store.giveaway('gw-1');
  assert.equal(gw2.participants.filter((x) => x === 'tg:1').length, 1);
});
