/**
 * Тесты ядра платформы: схема/деньги, KOPA, две копилки, прозрачность,
 * заявки на помощь, налоговый калькулятор, география.
 * Запуск: node --test api/test/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { testEnv } from './kv.mjs';
import { toMinor, fromMinor, formatMinor, kopaLevel, KOPA_LEVELS } from '../src/schema.js';
import { canonicalize, sha256Hex, pickWinner, buildProtocol, verifyProtocol } from '../src/transparency.js';
import * as Kopa from '../src/kopa.js';
import * as Fin from '../src/finance.js';
import * as Help from '../src/help.js';
import * as Tax from '../src/tax.js';
import { geoTree, cityById, tzForRegion, REGIONS } from '../src/geo.js';
import { hasRight, rightsOf } from '../src/store.js';

const subtle = globalThis.crypto.subtle;

/* ---------------- деньги ---------------- */

test('деньги хранятся целыми мин. единицах без float', () => {
  assert.equal(toMinor(10), 1000);
  // ВАЖНО: на входе — целые рубли. Копейки ниже рубля отбрасываются,
  // чтобы во всём коде не было float-денег.
  assert.equal(toMinor(3.5), 300);
  assert.equal(toMinor(0.1 * 3), 0);
  assert.equal(fromMinor(123456), 123456);
  assert.equal(formatMinor(123456), '1 234,56 ₽');
  assert.equal(formatMinor(5), '0,05 ₽');
  assert.equal(formatMinor(-250), '−2,50 ₽');
  assert.equal(formatMinor(1000000, false), '10 000,00');
});

test('уровни KOPA считаются по накопленному балансу', () => {
  assert.equal(kopaLevel(0).level, 1);
  assert.equal(kopaLevel(100).level, 2);
  assert.equal(kopaLevel(999).level, 4);
  assert.equal(kopaLevel(KOPA_LEVELS[KOPA_LEVELS.length - 1]).level, KOPA_LEVELS.length);
  assert.equal(kopaLevel(100).next, 300);
});

/* ---------------- KOPA ---------------- */

test('KOPA начисляется только за бесплатные действия', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  const res = await Kopa.credit(env, 'u1', 'registration', actor, { dedup: 'registration' });
  assert.equal(res.ok, true);
  assert.equal(res.amount, 50);
  assert.equal(res.balance, 50);
});

test('повторное начисление за то же действие не происходит', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  await Kopa.credit(env, 'u1', 'registration', actor, { dedup: 'registration' });
  const again = await Kopa.credit(env, 'u1', 'registration', actor, { dedup: 'registration' });
  assert.equal(again.ok, false);
  assert.equal(again.error, 'already_credited');
  const bal = await Kopa.getBalance(env, 'u1');
  assert.equal(bal.balance, 50);
});

test('KOPA не начисляется за платёж или покупку шанса', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  const res = await Kopa.credit(env, 'u1', 'registration', actor, { source: 'payment' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'forbidden_source');
  const bal = await Kopa.getBalance(env, 'u1');
  assert.equal(bal.balance, 0);
});

test('дневной лимит KOPA не превышается', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  let granted = 0;
  for (let i = 0; i < 40; i += 1) {
    const res = await Kopa.credit(env, 'u1', 'task_complete', actor, { dedup: `t${i}` });
    if (res.ok) granted += res.amount;
  }
  const bal = await Kopa.getBalance(env, 'u1');
  assert.ok(bal.balance <= Kopa.DAILY_CAP, `баланс ${bal.balance} выше кэпа`);
});

test('KOPA не обменивается и не является денежной стоимостью', async () => {
  const view = Kopa.kopaView(100, {});
  assert.equal(view.monetary, false);
  assert.equal(view.convertible, false);
  assert.equal(view.purchasable, false);
  assert.equal(view.withdrawable, false);
});

/* ---------------- две копилки ---------------- */

test('две копилки финансово независимы', async () => {
  const env = testEnv();
  await Fin.upsertPot(env, { id: 'g1', kind: 'good', title: 'Добра', goal_minor: 10000 });
  await Fin.upsertPot(env, { id: 'p1', kind: 'gifts', title: 'Подарки', goal_minor: 10000 });
  await Fin.createOperation(env, {
    type: 'demo_donation', amount_minor: 5000, pot_id: 'g1', source: 'demo', recipient: 'Добра', purpose: 'тест',
  }, { id: 'admin' });
  const bal = await Fin.potBalances(env);
  assert.equal(bal.good.collected_minor, 5000);
  assert.equal(bal.gifts.collected_minor, 0);
  const giftsPot = await Fin.getPot(env, 'p1');
  assert.equal(giftsPot.collected_minor, 0);
});

test('операция защищена от дублей (идемпотентность)', async () => {
  const env = testEnv();
  await Fin.upsertPot(env, { id: 'g1', kind: 'good', title: 'Добра', goal_minor: 10000 });
  const input = {
    type: 'demo_donation', amount_minor: 1000, pot_id: 'g1', source: 'demo',
    recipient: 'Добра', purpose: 'тест', idempotency_key: 'op-key-1',
  };
  const a = await Fin.createOperation(env, input, { id: 'u' });
  const b = await Fin.createOperation(env, input, { id: 'u' });
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  const bal = await Fin.potBalances(env);
  assert.equal(bal.good.collected_minor, 1000);
});

test('отчёт «Куда идут средства» помечает демо-суммы', async () => {
  const env = testEnv();
  await Fin.upsertPot(env, { id: 'g1', kind: 'good', title: 'Добра', goal_minor: 10000 });
  await Fin.createOperation(env, {
    type: 'demo_donation', amount_minor: 2500, pot_id: 'g1', source: 'demo', recipient: 'Добра', purpose: 'тест',
  }, { id: 'u' });
  const report = await Fin.fundsReport(env);
  assert.equal(report.is_demo, true);
  assert.ok(report.disclaimer.includes('демонстрационные'));
  assert.equal(report.totals.demo_in_minor, 2500);
  assert.equal(report.pots.good.collected_minor, 2500);
  assert.equal(report.pots.gifts.collected_minor, 0);
});

/* ---------------- прозрачность ---------------- */

test('канонический JSON детерминирован независимо от порядка ключей', () => {
  const a = canonicalize({ b: 1, a: { d: 2, c: 3 } });
  const b = canonicalize({ a: { c: 3, d: 2 }, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"c":3,"d":2},"b":1}');
});

test('победитель всегда из списка участников и определяется детерминированно', async () => {
  const participants = [
    { ticket_number: 3, user_id: 'c' },
    { ticket_number: 1, user_id: 'a' },
    { ticket_number: 2, user_id: 'b' },
  ];
  const w1 = await pickWinner('abcdef', participants, subtle);
  const w2 = await pickWinner('abcdef', participants, subtle);
  assert.deepEqual(w1, w2);
  assert.ok(participants.some((p) => p.ticket_number === w1.ticket_number));
});

test('протокол проверяется независимым verifier: чек-сумма и победитель', async () => {
  const env = testEnv();
  const tickets = [
    { ticket_number: 1, user_id: 'a' },
    { ticket_number: 2, user_id: 'b' },
    { ticket_number: 3, user_id: 'c' },
  ];
  const randomness = 'a1b2c3d4';
  const winner = await pickWinner(randomness, tickets, subtle);
  const built = await buildProtocol({
    campaignId: 'camp-1', campaignTitle: 'Тест', rulesVersion: 'rules-test',
    tickets, randomness, randomnessSource: 'drand', winner, drawnAt: '2026-12-12T00:00:00Z',
    prizeMode: 'demo-no-prize-v1',
  });
  const checksum = await sha256Hex(built.canonical, subtle);
  const rec = {
    id: 'camp-1',
    protocol: { ...built.protocol, checksum },
  };
  env.PODELIS.put('c:campaign:camp-1', JSON.stringify(rec));
  const check = await verifyProtocol(env, 'camp-1', subtle);
  assert.equal(check.checksum_ok, true);
  assert.equal(check.winner_ok, true);
  assert.equal(check.ok, true);
});

test('изменённый протокол не проходит проверку', async () => {
  const env = testEnv();
  const tickets = [{ ticket_number: 1, user_id: 'a' }];
  const built = await buildProtocol({
    campaignId: 'camp-2', rulesVersion: 'rules-test', tickets,
    randomness: 'zz', randomnessSource: 'drand', winner: { ticket_number: 1, user_id: 'a' },
    drawnAt: '2026-12-12T00:00:00Z', prizeMode: 'demo-no-prize-v1',
  });
  const checksum = await sha256Hex(built.canonical, subtle);
  env.PODELIS.put('c:campaign:camp-2', JSON.stringify({
    id: 'camp-2', protocol: { ...built.protocol, checksum, participants: [{ ticket_number: 2, user_id: 'b' }] },
  }));
  const check = await verifyProtocol(env, 'camp-2', subtle);
  assert.equal(check.checksum_ok, false);
  assert.equal(check.ok, false);
});

test('протокол нельзя переиграть: повторная публикация возвращает прежний', async () => {
  const env = testEnv();
  const { publishProtocol } = await import('../src/transparency.js');
  const tickets = [{ ticket_number: 1, user_id: 'a' }];
  const winner = await pickWinner('rand', tickets, subtle);
  const payload = {
    campaignId: 'camp-3', rulesVersion: 'rules-test', tickets, randomness: 'rand',
    randomnessSource: 'drand', winner, drawnAt: '2026-12-12T00:00:00Z',
    prizeMode: 'demo-no-prize-v1', subtle,
  };
  const first = await publishProtocol(env, 'camp-3', payload, { id: 'admin' });
  const second = await publishProtocol(env, 'camp-3', { ...payload, randomness: 'other' }, { id: 'admin' });
  assert.equal(first.already, false);
  assert.equal(second.already, true);
  assert.equal(second.protocol.checksum, first.protocol.checksum);
  assert.equal(second.protocol.randomness, 'rand');
});

/* ---------------- заявки на помощь ---------------- */

test('заявка на помощь получает уникальный номер и историю', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  const res = await Help.applyHelp(env, {
    category: 'medical', description: 'Нужна помощь с операцией, описание ситуации подробное.',
    amount_minor: 500000, documents: ['справка'],
  }, actor);
  assert.equal(res.ok, true);
  assert.match(res.request.number, /^HELP-\d{4}-\d{6}$/);
  assert.equal(res.request.status, 'submitted');
  assert.equal(res.request.history.length, 1);
  // В модели заявки нет полей пожертвования и KOPA.
  assert.equal(res.request.amount_minor_donation, undefined);
  assert.equal(res.request.kopa, undefined);
});

test('решение комиссии считается по объективным критериям', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  const res = await Help.applyHelp(env, {
    category: 'medical', description: 'Подробное описание ситуации для проверки решения комиссии.',
    amount_minor: 100000,
  }, actor);
  const decided = await Help.decideHelp(env, res.request.id, {
    decision: 'approved',
    scores: { need: 1, urgency: 0.8, documents: 0.6, impact: 0.5 },
    note: 'Прошли',
  }, { id: 'commission', roles: ['commission_member'] });
  assert.equal(decided.status, 'approved');
  assert.ok(decided.total_score > 0 && decided.total_score <= 1);
  assert.equal(decided.history.length, 2);
  assert.equal(decided.decided_by, 'commission');
});

test('повторная подача той же заявки отклоняется', async () => {
  const env = testEnv();
  const actor = { id: 'u1', roles: ['user'] };
  const payload = { category: 'children', description: 'Описание ситуации для проверки защиты от дублей.', amount_minor: 10000 };
  await Help.applyHelp(env, payload, actor);
  const second = await Help.applyHelp(env, payload, actor);
  assert.equal(second.ok, false);
  assert.equal(second.error, 'duplicate');
});

/* ---------------- налоговый калькулятор ---------------- */

test('налоговый калькулятор версионирован и помечен как не проверенный юридически', async () => {
  const env = testEnv();
  const calc = await Tax.calculate(env, { income_minor: 1000000, expenses_minor: 400000, months: 12, usn_rate: 15 }, { id: 'u1' });
  assert.equal(calc.juridical_check, 'pending');
  assert.ok(calc.version);
  assert.ok(calc.totals.usn_minor > 0);
  assert.ok(calc.disclaimer.includes('Демо-расчёт'));
  // суммы целые
  assert.equal(Number.isInteger(calc.totals.usn_minor), true);
});

/* ---------------- география ---------------- */

test('иерархия географии РФ: округ → регион → город', () => {
  const tree = geoTree();
  assert.ok(tree.length >= 8);
  const sak = tree.flatMap((o) => o.regions).find((r) => r.code === 'ru-sak');
  assert.ok(sak, 'нет Сахалинской области');
  assert.ok(sak.cities.some((c) => c.id === 'yuzhno-sakhalinsk'));
  const city = cityById('yuzhno-sakhalinsk');
  assert.equal(city.region_code, 'ru-sak');
});

test('часовые пояса регионов заданы', () => {
  assert.equal(tzForRegion('ru-sak'), 'Asia/Vladivostok');
  assert.equal(tzForRegion('ru-mow'), 'Europe/Moscow');
  assert.ok(REGIONS.length > 80);
});

/* ---------------- роли ---------------- */

test('права ролей разграничиваются на сервере', () => {
  assert.equal(hasRight(['owner'], 'anything'), true);
  assert.equal(hasRight(['commission_member'], 'help.decide'), true);
  assert.equal(hasRight(['commission_member'], 'finance.record'), false);
  assert.equal(hasRight(['user'], 'help.decide'), false);
  assert.deepEqual(rightsOf(['user']).includes('help.apply'), true);
});
