/**
 * Финансовая модель платформы «Поделись рублём» (разделы 9, 11, 20, 23 ТЗ).
 *
 * Ключевые правила:
 *  - две финансово независимые копилки: «добра» (good) и «подарков» (gifts);
 *    средства не смешиваются, в UI не сводятся в один баланс;
 *  - все суммы — целые числа в копейках (мин. единицах), без float;
 *  - каждая операция: id, дата, сумма, валюта, источник, получатель,
 *    назначение, статус, организация, территория, документ-основание;
 *  - демо-суммы всегда помечены is_demo и не смешиваются с реальными;
 *  - защита от дублей (идемпотентность) и от конкурентных запросов.
 *
 * РЕАЛЬНЫХ ДЕНЕГ НЕТ. Приём пожертвований не выполняется, эквайринг не подключён.
 */

import { key, OPERATION_TYPES, OPERATION_STATUSES, POT_KINDS } from './schema.js';
import { kvGet, kvPut, kvList, claimIdempotency, nextSequence, audit, updateWithVersion } from './store.js';

const NS = 'op';

/* ------------------------------------------------------------------ */
/* Копилки                                                              */
/* ------------------------------------------------------------------ */

/**
 * Создаёт или обновляет копилку. Две копилки жёстко разделены по kind:
 * good и gifts никогда не смешивают остатки.
 */
export async function upsertPot(env, pot) {
  const record = {
    id: pot.id,
    kind: pot.kind,
    title: pot.title,
    description: pot.description || '',
    city: pot.city || null,
    city_name: pot.city_name || null,
    region_code: pot.region_code || null,
    program_id: pot.program_id || null,
    goal_minor: pot.goal_minor || 0,
    collected_minor: pot.collected_minor || 0,
    contributors: pot.contributors || 0,
    status: pot.status || 'active',
    currency: 'RUB',
    deadline: pot.deadline || null,
    is_demo: pot.is_demo !== false,
    created_at: pot.created_at || new Date().toISOString(),
    ...pot,
  };
  await kvPut(env, key.pot(pot.id), record);
  return record;
}

export async function getPot(env, id) {
  return kvGet(env, key.pot(id), 'json');
}

export async function listPots(env, { kind, city } = {}) {
  const names = await kvList(env, 'p:pot:');
  const out = [];
  for (const n of names) {
    const p = await kvGet(env, n, 'json');
    if (!p) continue;
    if (kind && p.kind !== kind) continue;
    if (city && p.city !== city) continue;
    out.push(p);
  }
  return out;
}

/**
 * Баланс копилки — всегда по одной конкретной копилке.
 * kind: 'good' | 'gifts' | 'all' (all — только сводка для админки).
 */
export async function potBalances(env, kind = 'all') {
  const pots = await listPots(env);
  const byKind = {};
  for (const k of Object.values(POT_KINDS)) {
    byKind[k.id] = { kind: k.id, label: k.label, purpose: k.purpose, collected_minor: 0, goal_minor: 0, contributors: 0, pots: 0 };
  }
  for (const p of pots) {
    const b = byKind[p.kind];
    if (!b) continue;
    b.collected_minor += p.collected_minor || 0;
    b.goal_minor += p.goal_minor || 0;
    b.contributors += p.contributors || 0;
    b.pots += 1;
  }
  if (kind !== 'all' && byKind[kind]) return byKind[kind];
  return byKind;
}

/* ------------------------------------------------------------------ */
/* Операции                                                             */
/* ------------------------------------------------------------------ */

/**
 * Создаёт финансовую операцию.
 * Обязательные поля (раздел 20): id, дата, сумма, валюта, источник, получатель,
 * назначение, статус, организация, территория, документ-основание.
 */
export async function createOperation(env, input, actor) {
  const type = OPERATION_TYPES[input.type];
  if (!type) throw new Error('bad_operation_type');
  const amount = Math.trunc(Number(input.amount_minor));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('bad_amount');
  if (!OPERATION_STATUSES.includes(input.status || 'confirmed')) throw new Error('bad_status');

  const id = input.id || `op-${(await nextSequence(env, 'operation')).toString().padStart(8, '0')}`;
  const duplicate = await claimIdempotency(env, 'operation', input.idempotency_key || id);
  if (duplicate) {
    const existing = await getOperation(env, id);
    return { operation: existing, duplicate: true };
  }

  const op = {
    id,
    at: new Date().toISOString(),
    date: input.date || new Date().toISOString().slice(0, 10),
    type: input.type,
    contour: type.contour,
    amount_minor: amount,
    currency: input.currency || 'RUB',
    source: input.source || 'demo',
    recipient: input.recipient || 'platform',
    purpose: input.purpose || '',
    status: input.status || 'confirmed',
    organization: input.organization || 'ООО «Поделись рублём» (демо)',
    territory: input.territory || 'Россия',
    document: input.document || null,
    pot_id: input.pot_id || null,
    city: input.city || null,
    is_demo: input.is_demo !== false,
    note: input.note || '',
    created_by: actor && actor.id ? actor.id : 'system',
    created_at: new Date().toISOString(),
  };
  await kvPut(env, key.operation(id), op);

  if (op.pot_id) await applyToPot(env, op);
  await audit(env, 'operation_created', actor, { id: op.id, type: op.type, amount_minor: op.amount_minor, pot_id: op.pot_id });
  return { operation: op, duplicate: false };
}

export async function getOperation(env, id) {
  return kvGet(env, key.operation(id), 'json');
}

export async function listOperations(env, { contour, potId, limit = 200 } = {}) {
  const names = await kvList(env, `${NS}:`);
  const out = [];
  for (const n of names) {
    if (!n.startsWith(`${NS}:`)) continue;
    const op = await kvGet(env, n, 'json');
    if (!op || !op.id) continue;
    if (contour && op.contour !== contour) continue;
    if (potId && op.pot_id !== potId) continue;
    out.push(op);
  }
  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  return out.slice(0, limit);
}

/** Подтверждение операции (после приёмки в демо-режиме). */
export async function confirmOperation(env, id, actor) {
  const updated = await updateWithVersion(env, key.operation(id), (rec) => {
    if (!rec) return null;
    if (rec.status === 'confirmed') return rec;
    rec.status = 'confirmed';
    rec.confirmed_at = new Date().toISOString();
    return rec;
  });
  if (updated) await audit(env, 'operation_confirmed', actor, { id });
  return updated;
}

/** Возврат операции — обратная проводка, остаток копилки уменьшается. */
export async function refundOperation(env, id, actor, reason = '') {
  const op = await getOperation(env, id);
  if (!op) return null;
  const updated = await updateWithVersion(env, key.operation(id), (rec) => {
    if (!rec) return null;
    if (rec.status === 'refunded') return rec;
    rec.status = 'refunded';
    rec.refunded_at = new Date().toISOString();
    rec.refund_reason = reason;
    return rec;
  });
  if (updated) {
    if (op.pot_id) await applyToPot(env, { ...updated, amount_minor: -op.amount_minor, type: 'refund' });
    await audit(env, 'operation_refunded', actor, { id, reason });
  }
  return updated;
}

/** Начисление/списание остатка копилки с проверкой версии (защита от гонок). */
async function applyToPot(env, op) {
  const sign = OPERATION_TYPES[op.type] ? OPERATION_TYPES[op.type].sign : 1;
  const delta = sign * Math.abs(op.amount_minor);
  await updateWithVersion(env, key.pot(op.pot_id), (rec) => {
    if (!rec) return null;
    rec.collected_minor = Math.max(0, (rec.collected_minor || 0) + delta);
    if (delta > 0) rec.contributors = (rec.contributors || 0) + 1;
    return rec;
  });
}

/* ------------------------------------------------------------------ */
/* Сводный отчёт «Куда идут средства» (раздел 23 ТЗ)                    */
/* ------------------------------------------------------------------ */

/**
 * Свод по раздельному учёту. Демо-суммы помечены явно и никогда
 * не выдаются за реально поступившие средства.
 */
export async function fundsReport(env) {
  const ops = await listOperations(env, { limit: 1000 });
  const pots = await listPots(env);

  const buckets = {
    charity_in: 0,
    commercial_in: 0,
    charity_out: 0,
    gifts_out: 0,
    commercial_out: 0,
    demo_in: 0,
  };
  let demoCollected = 0;
  for (const op of ops) {
    const sign = OPERATION_TYPES[op.type] ? OPERATION_TYPES[op.type].sign : 0;
    const amt = Math.abs(op.amount_minor) * sign;
    if (op.is_demo) demoCollected += Math.abs(op.amount_minor);
    if (sign > 0) {
      if (op.contour === 'charity') buckets.charity_in += amt;
      else if (op.contour === 'commercial') buckets.commercial_in += amt;
      else if (op.contour === 'demo') buckets.demo_in += amt;
    } else {
      if (op.contour === 'charity') buckets.charity_out += Math.abs(amt);
      else if (op.contour === 'gifts') buckets.gifts_out += Math.abs(amt);
      else if (op.contour === 'commercial') buckets.commercial_out += Math.abs(amt);
    }
  }

  const byCity = {};
  for (const p of pots) {
    const c = p.city || 'unknown';
    byCity[c] = byCity[c] || { city: c, city_name: p.city_name || c, collected_minor: 0, goal_minor: 0, pots: 0 };
    byCity[c].collected_minor += p.collected_minor || 0;
    byCity[c].goal_minor += p.goal_minor || 0;
    byCity[c].pots += 1;
  }

  const byProgram = {};
  for (const p of pots) {
    const pid = p.program_id || 'unassigned';
    byProgram[pid] = byProgram[pid] || { program_id: pid, collected_minor: 0, pots: 0 };
    byProgram[pid].collected_minor += p.collected_minor || 0;
    byProgram[pid].pots += 1;
  }

  return {
    is_demo: true,
    disclaimer: 'Все суммы демонстрационные. Реальных поступлений и расходов не зафиксировано.',
    totals: {
      incoming_minor: buckets.charity_in + buckets.commercial_in + buckets.demo_in,
      outgoing_minor: buckets.charity_out + buckets.gifts_out + buckets.commercial_out,
      charity_in_minor: buckets.charity_in,
      commercial_in_minor: buckets.commercial_in,
      demo_in_minor: buckets.demo_in,
      charity_out_minor: buckets.charity_out,
      gifts_out_minor: buckets.gifts_out,
      commercial_out_minor: buckets.commercial_out,
      demo_volume_minor: demoCollected,
    },
    pots: {
      good: { label: POT_KINDS.good.label, purpose: POT_KINDS.good.purpose, collected_minor: pots.filter((p) => p.kind === 'good').reduce((s, p) => s + (p.collected_minor || 0), 0) },
      gifts: { label: POT_KINDS.gifts.label, purpose: POT_KINDS.gifts.purpose, collected_minor: pots.filter((p) => p.kind === 'gifts').reduce((s, p) => s + (p.collected_minor || 0), 0) },
    },
    by_city: Object.values(byCity),
    by_program: Object.values(byProgram),
    operations: ops.slice(0, 100),
    documents: [],
    generated_at: new Date().toISOString(),
  };
}
