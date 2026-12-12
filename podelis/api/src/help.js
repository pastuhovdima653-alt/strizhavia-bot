/**
 * Заявки на помощь (раздел 12 ТЗ) и «День добрых дел» (раздел 14 ТЗ).
 *
 * Заявка: категория, описание ситуации, сумма, документы, уникальный номер,
 * проверка, решение комиссии, история.
 *
 * КРИТИЧНО: решение принимается по объективным критериям и НЕ зависит от
 * размера пожертвования, баланса KOPA или случайного выбора.
 * Это проверяется на сервере: в модели заявки нет полей «донат» и «kopa».
 */

import { key } from './schema.js';
import { kvGet, kvPut, kvList, claimIdempotency, audit, nextSequence } from './store.js';

/* ------------------------------------------------------------------ */
/* Категории и критерии                                                  */
/* ------------------------------------------------------------------ */

export const HELP_CATEGORIES = [
  { id: 'medical', title: 'Медицинская помощь', weight: 40, docs: ['справка', 'направление'] },
  { id: 'children', title: 'Помощь детям', weight: 35, docs: ['свидетельство о рождении'] },
  { id: 'elderly', title: 'Помощь пожилым', weight: 30, docs: ['паспорт'] },
  { id: 'housing', title: 'Жильё и быт', weight: 28, docs: ['документы на жильё'] },
  { id: 'employment', title: 'Трудоустройство', weight: 25, docs: ['резюме'] },
  { id: 'emergency', title: 'Экстренная ситуация', weight: 45, docs: ['подтверждение'] },
  { id: 'education', title: 'Образование', weight: 22, docs: ['справка об обучении'] },
  { id: 'community', title: 'Развитие сообщества', weight: 20, docs: ['описание проекта'] },
];

/**
 * Объективные критерии оценки. Каждый — 0..1, веса заданы заранее.
 * Ни один критерий не зависит от пожертвований, KOPA или случайности.
 */
export const HELP_CRITERIA = [
  { id: 'need', title: 'Обоснованность нужды', weight: 0.35 },
  { id: 'urgency', title: 'Срочность', weight: 0.25 },
  { id: 'documents', title: 'Подтверждение документами', weight: 0.20 },
  { id: 'impact', title: 'Ожидаемый эффект помощи', weight: 0.20 },
];

export const DECISION_FIELDS = ['need', 'urgency', 'documents', 'impact'];

/* ------------------------------------------------------------------ */
/* Заявки                                                               */
/* ------------------------------------------------------------------ */

/**
 * Подача заявки. Возвращает уникальный номер вида HELP-2026-000123.
 */
export async function applyHelp(env, input, actor) {
  const category = HELP_CATEGORIES.find((c) => c.id === input.category);
  if (!category) throw new Error('bad_category');
  const amount = Math.trunc(Number(input.amount_minor));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('bad_amount');
  if (!input.description || String(input.description).trim().length < 20) throw new Error('description_too_short');

  const dedupKey = input.idempotency_key || `${actor.id}:${input.category}:${amount}`;
  if (await claimIdempotency(env, 'help_apply', dedupKey)) {
    return { ok: false, error: 'duplicate' };
  }

  const n = await nextSequence(env, 'help');
  const id = `help-${String(n).padStart(8, '0')}`;
  const request = {
    id,
    number: `HELP-${new Date().getFullYear()}-${String(n).padStart(6, '0')}`,
    applicant_id: actor.id,
    city: input.city || null,
    category: category.id,
    category_title: category.title,
    description: String(input.description).trim(),
    amount_minor: amount,
    currency: 'RUB',
    documents: Array.isArray(input.documents) ? input.documents : [],
    status: 'submitted',
    created_at: new Date().toISOString(),
    history: [{ at: new Date().toISOString(), action: 'submitted', actor: actor.id, note: 'Заявка зарегистрирована.' }],
    // В модели намеренно нет полей пожертвования и KOPA.
  };
  await kvPut(env, key.help(id), request);
  await audit(env, 'help_applied', actor, { id, number: request.number, category: category.id });
  return { ok: true, request };
}

export async function getHelp(env, id) {
  return kvGet(env, key.help(id), 'json');
}

export async function listHelp(env, { applicantId, status, limit = 100 } = {}) {
  const names = await kvList(env, 'h:');
  const out = [];
  for (const n of names) {
    const r = await kvGet(env, n, 'json');
    if (!r || !r.id) continue;
    if (applicantId && r.applicant_id !== applicantId) continue;
    if (status && r.status !== status) continue;
    out.push(r);
  }
  out.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return out.slice(0, limit);
}

/**
 * Решение комиссии. Оценки выставляет комиссия по объективным критериям.
 * Решение доступно только ролям с правом help.decide (проверяется в index.js).
 */
export async function decideHelp(env, id, decision, actor) {
  const rec = await getHelp(env, id);
  if (!rec) throw new Error('not_found');
  if (rec.status !== 'submitted' && rec.status !== 'review') throw new Error('already_decided');

  const scores = {};
  for (const field of DECISION_FIELDS) {
    const v = Number(decision.scores && decision.scores[field]);
    if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error(`bad_score_${field}`);
    scores[field] = v;
  }
  const total = HELP_CRITERIA.reduce((s, c) => s + c.weight * scores[c.id], 0);
  const approved = decision.decision === 'approved';
  const approvedAmount = approved ? Math.min(rec.amount_minor, Math.round(rec.amount_minor * (0.5 + 0.5 * total))) : 0;

  const updated = {
    ...rec,
    status: approved ? 'approved' : 'declined',
    decided_at: new Date().toISOString(),
    decided_by: actor.id,
    scores,
    total_score: Math.round(total * 1000) / 1000,
    approved_amount_minor: approvedAmount,
    decision_note: decision.note || '',
    criteria: HELP_CRITERIA.map((c) => ({ ...c, score: scores[c.id] })),
    history: [
      ...(rec.history || []),
      {
        at: new Date().toISOString(),
        action: approved ? 'approved' : 'declined',
        actor: actor.id,
        note: `Итоговая оценка ${(total * 100).toFixed(1)}%. ${decision.note || ''}`.trim(),
      },
    ],
  };
  await kvPut(env, key.help(id), updated);
  await audit(env, 'help_decided', actor, { id, decision: updated.status, total_score: updated.total_score });
  return updated;
}

/** История заявки для пользователя и для админки. */
export function helpHistory(request) {
  return (request && request.history) || [];
}

/* ------------------------------------------------------------------ */
/* «День добрых дел» (раздел 14 ТЗ)                                       */
/* ------------------------------------------------------------------ */

/**
 * Расписание «Дня добрых дел» для города. Своё расписание у города,
 * часовые пояса учитываются при отображении обратного отсчёта.
 */
export async function setDeedSchedule(env, cityId, schedule, actor) {
  const rec = {
    city_id: cityId,
    timezone: schedule.timezone || 'Asia/Sakhalin',
    title: schedule.title || 'День добрых дел',
    starts_at: schedule.starts_at,
    ends_at: schedule.ends_at,
    programs: schedule.programs || [],
    updated_at: new Date().toISOString(),
    updated_by: actor && actor.id ? actor.id : 'system',
  };
  await kvPut(env, key.deeds(cityId), rec);
  await audit(env, 'city_activated', actor, { city_id: cityId, deed: true });
  return rec;
}

export async function getDeedSchedule(env, cityId) {
  return kvGet(env, key.deeds(cityId), 'json');
}

/** Обратный отсчёт до ближайшего события. */
export function countdown(schedule) {
  if (!schedule || !schedule.starts_at) return null;
  const start = new Date(schedule.starts_at).getTime();
  const end = schedule.ends_at ? new Date(schedule.ends_at).getTime() : null;
  const now = Date.now();
  const target = now < start ? start : end && now < end ? end : null;
  if (target === null) return { active: false, days: 0, hours: 0, minutes: 0, seconds: 0, started: false };
  let diff = Math.max(0, target - now);
  const days = Math.floor(diff / 86400000); diff -= days * 86400000;
  const hours = Math.floor(diff / 3600000); diff -= hours * 3600000;
  const minutes = Math.floor(diff / 60000); diff -= minutes * 60000;
  const seconds = Math.floor(diff / 1000);
  return {
    active: now >= start && (!end || now < end),
    started: now >= start,
    days, hours, minutes, seconds,
    starts_at: schedule.starts_at,
    ends_at: schedule.ends_at || null,
    timezone: schedule.timezone,
  };
}
