/**
 * Интеграционные тесты API v2 (маршруты /api/v2/*).
 * Запуск: node --test "api/test/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { testEnv } from './kv.mjs';
import { handleV2, ensureSeed } from '../src/v2.js';

const subtle = globalThis.crypto.subtle;

function makeEnv() {
  return testEnv({ BOT_TOKEN: 'test-bot-token' });
}

async function call(env, path, { method = 'GET', body = null, identity = null } = {}) {
  const url = new URL(`https://api.test${path}`);
  const request = new Request(url, method === 'POST'
    ? { method: 'POST', body: JSON.stringify(body || {}) }
    : { method: 'GET' });
  const res = await handleV2(request, env, path, url, identity || { id: 'guest:u1', name: 'Тест', tg_id: null }, method === 'POST' ? (body || {}) : {});
  const data = await res.json();
  return { status: res.status, data };
}

const guest = () => ({ id: 'guest:u1', name: 'Тестовый участник', tg_id: null });

test('GET /api/v2/health отдаёт демо-режим и режим призов', async () => {
  const env = makeEnv();
  const { data } = await call(env, '/api/v2/health');
  assert.equal(data.ok, true);
  assert.equal(data.demo, true);
  assert.equal(data.prize_mode, 'demo-no-prize-v1');
});

test('seed создаёт две копилки и мероприятия', async () => {
  const env = makeEnv();
  await ensureSeed(env);
  const pots = await call(env, '/api/v2/pots');
  assert.equal(pots.data.pots.filter((p) => p.kind === 'good').length >= 2, true);
  assert.equal(pots.data.pots.filter((p) => p.kind === 'gifts').length >= 2, true);
  const camps = await call(env, '/api/v2/campaigns');
  assert.equal(camps.data.campaigns.length >= 2, true);
});

test('география отдаёт иерархию округ→регион→город', async () => {
  const env = makeEnv();
  const { data } = await call(env, '/api/v2/geo');
  assert.equal(data.okrugs.length >= 8, true);
  assert.equal(data.cities.length > 300, true);
  assert.ok(data.active_cities.includes('yuzhno-sakhalinsk'));
});

test('сессия создаёт профиль и начисляет KOPA за регистрацию', async () => {
  const env = makeEnv();
  const r = await call(env, '/api/v2/session', { method: 'POST', body: { region_code: 'ru-sak', city: 'kholmsk' } });
  assert.equal(r.data.ok, true);
  assert.equal(r.data.profile.city, 'kholmsk');
  assert.equal(r.data.profile.kopa.balance >= 50, true);
});

test('главный экран отдаёт обе копилки, обратный отсчёт и мероприятия', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const { data } = await call(env, '/api/v2/home');
  assert.equal(data.ok, true);
  assert.ok(data.pots.good);
  assert.ok(data.pots.gifts);
  assert.notEqual(data.pots.good.collected_minor, data.pots.gifts.collected_minor);
  assert.ok(data.deed && data.deed.countdown);
  assert.ok(Array.isArray(data.campaigns));
  assert.ok(data.funds.totals);
});

test('демо-вклад в копилку не смешивает копилки и начисляет KOPA', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const before = await call(env, '/api/v2/pots/balances');
  const r = await call(env, '/api/v2/pots/contribute', { method: 'POST', body: { potId: 'pot-sakhalin-help', amount: 100 } });
  assert.equal(r.data.ok, true);
  assert.equal(r.data.demo, true);
  assert.equal(r.data.kopa_credited > 0, true);
  const after = await call(env, '/api/v2/pots/balances');
  assert.equal(after.data.balances.good.collected_minor - before.data.balances.good.collected_minor, 10000);
  assert.equal(after.data.balances.gifts.collected_minor, before.data.balances.gifts.collected_minor);
});

test('сумма вне белого списка отклоняется', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const r = await call(env, '/api/v2/pots/contribute', { method: 'POST', body: { potId: 'pot-sakhalin-help', amount: 777 } });
  assert.equal(r.data.ok, false);
  assert.equal(r.data.error, 'bad_amount');
});

test('участие в мероприятии бесплатное и даёт монотонный номер', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const r = await call(env, '/api/v2/campaigns/camp-2026-12-sakhalin/join', { method: 'POST', body: {} });
  assert.equal(r.data.ok, true);
  assert.ok(r.data.ticket.ticket_number >= 1);
  const again = await call(env, '/api/v2/campaigns/camp-2026-12-sakhalin/join', { method: 'POST', body: {} });
  assert.equal(again.data.already, true);
  assert.equal(again.data.ticket.ticket_number, r.data.ticket.ticket_number);
});

test('заявка на помощь получает номер и попадает в историю', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const r = await call(env, '/api/v2/help/apply', {
    method: 'POST',
    body: { category: 'medical', description: 'Нужна помощь с лечением, описание ситуации подробное.', amount_minor: 250000 },
  });
  assert.equal(r.data.ok, true);
  assert.match(r.data.request.number, /^HELP-\d{4}-\d{6}$/);
  const mine = await call(env, '/api/v2/help/mine');
  assert.equal(mine.data.requests.length, 1);
});

test('админ-разделы закрыты для обычного пользователя', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const r = await call(env, '/api/v2/admin/overview');
  assert.equal(r.data.ok, false);
  assert.equal(r.data.error, 'forbidden');
});

test('«Куда идут средства» и налоговый калькулятор доступны без входа', async () => {
  const env = makeEnv();
  const f = await call(env, '/api/v2/funds');
  assert.equal(f.data.ok, true);
  assert.equal(f.data.report.is_demo, true);
  const t = await call(env, '/api/v2/tax/calc', { method: 'POST', body: { income_minor: 500000, expenses_minor: 100000, months: 12, usn_rate: 15 } });
  assert.equal(t.data.ok, true);
  assert.equal(t.data.calculation.juridical_check, 'pending');
});

test('KOPA не начисляется за покупку шанса/платёж', async () => {
  const env = makeEnv();
  await call(env, '/api/v2/session', { method: 'POST', body: {} });
  const before = await call(env, '/api/v2/profile');
  const r = await call(env, '/api/v2/kopa/action', { method: 'POST', body: { action: 'task_complete', source: 'payment' } });
  assert.equal(r.data.ok, false);
  const after = await call(env, '/api/v2/profile');
  assert.equal(after.data.profile.kopa.balance, before.data.profile.kopa.balance);
});
