import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffState, changesMessage, thresholdMessage, summaryMessage, clampInterval, validateSub } from '../worker/src/core.js';

const row = (price, kind = 'connection', extra = {}) => ({ price, kind, ...extra });

test('первая проверка: всё новое, уведомление есть', () => {
  const map = new Map([['2027-01-04', row(79955)]]);
  const d = diffState({}, map, {});
  assert.equal(d.first, true);
  assert.equal(d.added.length, 1);
  assert.equal(d.hasChanges, true);
});

test('повторная проверка без изменений — уведомления нет', () => {
  const map = new Map([['2027-01-04', row(79955)]]);
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const d = diffState(prev, map, {});
  assert.equal(d.hasChanges, false);
  assert.equal(d.added.length, 0);
  assert.equal(d.changed.length, 0);
});

test('изменение цены фиксируется с дельтой', () => {
  const map = new Map([['2027-01-04', row(74955)]]);
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const d = diffState(prev, map, {});
  assert.equal(d.changed.length, 1);
  assert.equal(d.changed[0].delta, -5000);
  assert.equal(d.hasChanges, true);
});

test('исчезновение даты считается удалением только при живом источнике', () => {
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const ok = diffState(prev, new Map(), { sourceOk: true });
  assert.equal(ok.removed.length, 1);
  const down = diffState(prev, new Map(), { sourceOk: false });
  assert.equal(down.removed.length, 0, 'недоступный источник ≠ удаление цен');
  assert.equal(down.hasChanges, false);
});

test('порог: новая цена ниже порога попадает в отдельный список', () => {
  const map = new Map([['2027-01-04', row(79955)]]);
  const d = diffState({}, map, { threshold: 90000 });
  assert.equal(d.below_threshold.length, 1);
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const d2 = diffState(prev, map, { threshold: 90000 });
  assert.equal(d2.below_threshold.length, 0, 'не дублируем одну и ту же цену');
});

test('цена перешла ниже порога — сигнал один раз', () => {
  const prev = { '2027-01-04': { price: 95000, kind: 'connection' } };
  const map = new Map([['2027-01-04', row(79955)]]);
  const d = diffState(prev, map, { threshold: 90000 });
  assert.equal(d.below_threshold.length, 1);
  const d2 = diffState({ '2027-01-04': { price: 79955, kind: 'connection' } }, map, { threshold: 90000 });
  assert.equal(d2.below_threshold.length, 0);
});

test('смена типа варианта (прямой ↔ связка) считается изменением', () => {
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const map = new Map([['2027-01-04', row(79955, 'direct')]]);
  const d = diffState(prev, map, {});
  assert.equal(d.changed.length, 1);
});

test('текст уведомления содержит дату, цену и дельту', () => {
  const sub = { origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', threshold: 90000 };
  const prev = { '2027-01-04': { price: 79955, kind: 'connection' } };
  const map = new Map([['2027-01-04', row(74955)]]);
  const d = diffState(prev, map, { threshold: 90000 });
  const text = changesMessage(sub, d, { dates_found: 1 });
  assert.match(text, /04\.01/);
  assert.match(text, /74 955/);
  assert.match(text, /-5 000/);
  // порог срабатывает, когда цена переходит через порог
  const prev2 = { '2027-01-04': { price: 95000, kind: 'connection' } };
  const d2 = diffState(prev2, map, { threshold: 90000 });
  const hot = thresholdMessage(sub, d2.below_threshold);
  assert.match(hot, /🔥/);
  assert.match(hot, /74 955/);
});

test('сводка: минимум, медиана, даты, прямые и связки', () => {
  const sub = { origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15' };
  const summary = {
    min_price: 79955,
    median_price: 107338,
    dates_found: 9,
    direct_dates: 0,
    connection_dates: 9,
    best: { date: '2027-01-04', price: 79955, kind: 'connection', hub_name: 'Пхукет', segments: [{ origin: 'UTP', destination: 'HKT', date: '2027-01-04' }, { origin: 'HKT', destination: 'UUS', date: '2027-01-05' }] },
  };
  const text = summaryMessage(sub, summary, { lastChecked: '12.12.2026, 15:00' });
  assert.match(text, /79 955/);
  assert.match(text, /107 338/);
  assert.match(text, /дат: 9/);
  assert.match(text, /связок: 9/);
  assert.match(text, /UTP→HKT/);
});

test('пустая выдача объясняет причину', () => {
  const sub = { origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15' };
  const text = summaryMessage(sub, { dates_found: 0, reason: 'прямых рейсов по этому маршруту сейчас нет' }, {});
  assert.match(text, /Вариантов нет/);
  assert.match(text, /прямых рейсов/);
});

test('интервал зажат в 15..240 минут', () => {
  assert.equal(clampInterval(5), 15);
  assert.equal(clampInterval(30), 30);
  assert.equal(clampInterval(1000), 240);
  assert.equal(clampInterval('abc'), 15);
});

test('валидация подписки ловит ошибки', () => {
  assert.ok(validateSub({ origin: 'ut', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'both' }).length);
  assert.ok(validateSub({ origin: 'UTP', destination: 'UTP', from: '2027-01-01', to: '2027-01-15', mode: 'both' }).length);
  assert.ok(validateSub({ origin: 'UTP', destination: 'UUS', from: '2027-01-15', to: '2027-01-01', mode: 'both' }).length);
  assert.equal(validateSub({ origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', mode: 'both' }).length, 0);
});
