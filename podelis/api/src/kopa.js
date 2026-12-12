/**
 * KOPA — внутренняя игровая валюта (разделы 6, 7 ТЗ).
 *
 * Правила, зафиксированные в коде:
 *  - KOPA виртуальна: не покупается за рубли, не выводится, не обменивается,
 *    не используется для покупки шансов в мероприятиях;
 *  - курс 1 KOPA = 1 ₽ НЕ вводится (нет юридического согласования);
 *  - начисляется только за бесплатные действия: регистрация, ежедневная
 *    активность, задания, мероприятия, достижения, развитие сообщества;
 *  - всё считает сервер, клиент не присылает сумму начисления;
 *  - KOPA не даёт преимуществ при определении получателей помощи или призов;
 *  - защита от накрутки: лимиты, антифлуд, идемпотентность, журнал операций.
 */

import { key, KOPA_BADGES, KOPA_LEVELS, kopaLevel } from './schema.js';
import { kvGet, kvPut, claimIdempotency, audit, updateWithVersion } from './store.js';

export const KOPA = { code: 'KOPA', name: 'KOPA', symbol: 'КОПА', minorUnits: 1, monetary: false };

/**
 * Правила начисления. Значения — только за бесплатные действия.
 * Ключ правила используется как ключ идемпотентности начисления.
 */
export const KOPA_RULES = {
  registration: { id: 'registration', amount: 50, title: 'Регистрация', daily: false, limit: 1 },
  daily_activity: { id: 'daily_activity', amount: 10, title: 'Ежедневная активность', daily: true, limit: 1 },
  task_complete: { id: 'task_complete', amount: 15, title: 'Выполнено задание', daily: true, limit: 10 },
  campaign_join: { id: 'campaign_join', amount: 20, title: 'Участие в бесплатном мероприятии', daily: false, limit: 20 },
  achievement: { id: 'achievement', amount: 25, title: 'Достижение', daily: false, limit: 50 },
  community_help: { id: 'community_help', amount: 40, title: 'Помощь сообществу', daily: true, limit: 5 },
  comment: { id: 'comment', amount: 5, title: 'Отзыв о копилке', daily: true, limit: 10 },
  daily_bonus_streak: { id: 'daily_bonus_streak', amount: 5, title: 'Бонус за серию дней', daily: true, limit: 1 },
};

/** Правила, по которым KOPA НЕ начисляется никогда. */
export const FORBIDDEN_SOURCES = [
  'payment', 'donation', 'money', 'purchase', 'stake', 'bet', 'ticket_purchase', 'share_purchase',
];

/** Максимум KOPA за сутки — антифлуд. */
export const DAILY_CAP = 200;

function dayKey(d) {
  return new Date(d || Date.now()).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Баланс и журнал                                                      */
/* ------------------------------------------------------------------ */

export async function getBalance(env, userId) {
  const rec = await kvGet(env, key.kopaBalance(userId), 'json');
  return rec || { user_id: userId, balance: 0, lifetime: 0, days: {}, updated_at: null };
}

export async function getLedger(env, userId, limit = 100) {
  const rec = await kvGet(env, key.kopaLedger(userId), 'json');
  const items = (rec && rec.entries) || [];
  return items.slice(-limit).reverse();
}

/**
 * Начисление KOPA. Сумму определяет сервер по правилу.
 * @param {object} env
 * @param {string} userId
 * @param {string} ruleId — идентификатор правила
 * @param {object} actor — пользователь, которому начисляем
 * @param {object} meta — контекст (taskId, campaignId и т. п.)
 */
export async function credit(env, userId, ruleId, actor, meta = {}) {
  const rule = KOPA_RULES[ruleId];
  if (!rule) return { ok: false, error: 'unknown_rule' };
  if (meta.source && FORBIDDEN_SOURCES.includes(meta.source)) {
    await audit(env, 'kopa_rejected', actor, { rule: ruleId, reason: 'forbidden_source', source: meta.source });
    return { ok: false, error: 'forbidden_source' };
  }

  const today = dayKey();
  // Идемпотентность: одно и то же действие дважды не засчитывается.
  const dedupKey = `${ruleId}:${meta.dedup || today}`;
  if (await claimIdempotency(env, 'kopa', `${userId}:${dedupKey}`)) {
    return { ok: false, error: 'already_credited', rule: ruleId };
  }

  const bal = await getBalance(env, userId);
  const day = bal.days[today] || { count: 0, amount: 0, rules: [] };
  if (rule.daily) {
    if (day.rules.includes(ruleId) && rule.limit <= 1) {
      return { ok: false, error: 'daily_limit', rule: ruleId };
    }
    if (day.amount + rule.amount > DAILY_CAP) {
      await audit(env, 'kopa_rejected', actor, { rule: ruleId, reason: 'daily_cap', cap: DAILY_CAP });
      return { ok: false, error: 'daily_cap', cap: DAILY_CAP };
    }
  }
  if (day.rules.filter((r) => r === ruleId).length >= rule.limit) {
    return { ok: false, error: 'rule_limit', rule: ruleId, limit: rule.limit };
  }

  const entry = {
    id: `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    rule: ruleId,
    rule_title: rule.title,
    amount: rule.amount,
    currency: KOPA.code,
    reason: meta.reason || rule.title,
    ref: meta.ref || null,
  };

  const updated = await updateWithVersion(env, key.kopaBalance(userId), (rec) => {
    const cur = rec || { user_id: userId, balance: 0, lifetime: 0, days: {} };
    cur.days = cur.days || {};
    const d = cur.days[today] || { count: 0, amount: 0, rules: [] };
    d.count += 1;
    d.amount += rule.amount;
    d.rules.push(ruleId);
    cur.days[today] = d;
    cur.balance = (cur.balance || 0) + rule.amount;
    cur.lifetime = (cur.lifetime || 0) + rule.amount;
    cur.updated_at = new Date().toISOString();
    return cur;
  });

  if (!updated) return { ok: false, error: 'conflict' };

  const led = (await kvGet(env, key.kopaLedger(userId), 'json')) || { user_id: userId, entries: [] };
  led.entries.push(entry);
  if (led.entries.length > 500) led.entries = led.entries.slice(-500);
  await kvPut(env, key.kopaLedger(userId), led);

  await audit(env, 'kopa_credited', actor, { user_id: userId, rule: ruleId, amount: rule.amount, ref: meta.ref || null });
  return { ok: true, amount: rule.amount, entry, balance: updated.balance };
}

/**
 * Списание KOPA (например, за «помощь» в демо-режиме).
 * Списание не даёт никаких преимуществ в мероприятиях — только внутренний счёт.
 */
export async function debit(env, userId, amount, reason, actor, ref = null) {
  const amt = Math.trunc(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) return { ok: false, error: 'bad_amount' };
  const updated = await updateWithVersion(env, key.kopaBalance(userId), (rec) => {
    const cur = rec || { user_id: userId, balance: 0, lifetime: 0, days: {} };
    if ((cur.balance || 0) < amt) return null;
    cur.balance -= amt;
    cur.updated_at = new Date().toISOString();
    return cur;
  });
  if (!updated) return { ok: false, error: 'insufficient' };
  const led = (await kvGet(env, key.kopaLedger(userId), 'json')) || { user_id: userId, entries: [] };
  led.entries.push({
    id: `k-${Date.now().toString(36)}`,
    at: new Date().toISOString(),
    rule: 'debit',
    rule_title: reason || 'Списание',
    amount: -amt,
    currency: KOPA.code,
    reason: reason || 'Списание',
    ref,
  });
  await kvPut(env, key.kopaLedger(userId), led);
  await audit(env, 'kopa_credited', actor, { user_id: userId, rule: 'debit', amount: -amt, ref });
  return { ok: true, amount: -amt, balance: updated.balance };
}

/* ------------------------------------------------------------------ */
/* Бейджи и уровни                                                       */
/* ------------------------------------------------------------------ */

/** Бейджи по накопленным KOPA и статистике активности. */
export function badgesFor(balance, stats = {}) {
  const ids = new Set();
  if ((stats.lifetime || 0) > 0) ids.add('kopa_first_day');
  if ((stats.streak || 0) >= 3) ids.add('kopa_streak_3');
  if ((stats.streak || 0) >= 7) ids.add('kopa_streak_7');
  if ((stats.tasks || 0) >= 10) ids.add('kopa_tasks_10');
  if ((stats.help_given || 0) >= 1) ids.add('kopa_help');
  if ((stats.campaigns || 0) >= 1) ids.add('kopa_campaign');
  if ((stats.community_actions || 0) >= 5) ids.add('kopa_community');
  if ((stats.achievements || 0) >= 1) ids.add('kopa_achievement');
  return [...ids].map((id) => KOPA_BADGES.find((b) => b.id === id)).filter(Boolean);
}

/** Публичное представление баланса KOPA — отдельно от рублёвого баланса. */
export function kopaView(balance, stats = {}) {
  return {
    currency: KOPA.code,
    symbol: KOPA.symbol,
    balance,
    lifetime: stats.lifetime || balance,
    monetary: false,
    convertible: false,
    purchasable: false,
    withdrawable: false,
    note: 'Виртуальная валюта. Не покупается за рубли, не выводится, не обменивается и не влияет на шансы в мероприятиях.',
    level: kopaLevel(balance),
    levels: KOPA_LEVELS,
    badges: badgesFor(balance, stats),
    daily_cap: DAILY_CAP,
  };
}
