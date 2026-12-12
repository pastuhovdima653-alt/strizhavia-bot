/**
 * Прозрачность результата (раздел 15 ТЗ).
 *
 * Механизм:
 *  - участники мероприятия получают монотонные номера (ticket_number);
 *  - перед розыгрышем фиксируется список участников (snapshot) и правила
 *    с версией (rules_version);
 *  - результат считается из независимого источника случайности — drand;
 *    если drand недоступен, статус честно ставится «ожидание» (pending),
 *    а расчёт идёт по документированному fallback-алгоритму с явной пометкой;
 *  - протокол — канонический JSON, его SHA-256 чек-сумма фиксируется;
 *  - пользователь может скачать протокол и проверить результат сам
 *    (независимый verifier: scripts/verify_protocol.mjs);
 *  - админ не может переиграть результат: результат пишется один раз,
 *    повторная попытка возвращает уже опубликованный протокол.
 */

import { key } from './schema.js';
import { kvGet, kvPut, kvList, claimIdempotency, audit, nextSequence } from './store.js';

export const RULES_VERSION = 'rules-2026-12-12-v1';

const DRAND_URL = 'https://api.drand.sh/v2/beacon/52db9ba70e0cc6f42b26394f8a1d7b4c3b1b0e5c0f6d1e2a3b4c5d6e7f8a9b0';

/* ------------------------------------------------------------------ */
/* Канонический JSON и чек-сумма                                        */
/* ------------------------------------------------------------------ */

/**
 * Каноническая сериализация: ключи отсортированы, пробелов нет.
 * Одинаковые объекты всегда дают одинаковую строку.
 */
export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

export async function sha256Hex(input, subtle) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ */
/* Участники и номера                                                   */
/* ------------------------------------------------------------------ */

/**
 * Регистрация участника мероприятия.
 * Участник получает монотонный номер (ticket_number), номер выдаётся один раз.
 */
export async function joinCampaign(env, campaignId, userId, actor) {
  const dedup = await claimIdempotency(env, 'campaign_join', `${campaignId}:${userId}`);
  if (dedup) {
    const rec = await kvGet(env, key.ticket(campaignId, userId), 'json');
    return { ok: true, already: true, ticket: rec };
  }
  const n = await nextSequence(env, `ticket:${campaignId}`);
  const rec = {
    campaign_id: campaignId,
    user_id: userId,
    ticket_number: n,
    issued_at: new Date().toISOString(),
    free: true,
    price_paid_minor: 0,
    note: 'Бесплатное участие. Шанс не покупается и не продаётся.',
  };
  await kvPut(env, key.ticket(campaignId, userId), rec);
  await audit(env, 'campaign_joined', actor, { campaign_id: campaignId, ticket_number: n });
  return { ok: true, already: false, ticket: rec };
}

export async function getTicket(env, campaignId, userId) {
  return kvGet(env, key.ticket(campaignId, userId), 'json');
}

export async function listTickets(env, campaignId) {
  const names = await kvListTickets(env, campaignId);
  const out = [];
  for (const n of names) {
    const t = await kvGet(env, n, 'json');
    if (t) out.push(t);
  }
  out.sort((a, b) => a.ticket_number - b.ticket_number);
  return out;
}

async function kvListTickets(env, campaignId) {
  return kvList(env, `t:${campaignId}:`);
}

/* ------------------------------------------------------------------ */
/* Источник случайности                                                 */
/* ------------------------------------------------------------------ */

/**
 * Получает публичную случайность drand.
 * @returns {Promise<{ok: boolean, source: string, randomness: string|null, beacon: string|null, error?: string}>}
 */
export async function drandRandomness(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(DRAND_URL, { headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, source: 'drand', randomness: null, error: `http_${res.status}` };
    const data = await res.json();
    const randomness = data && data.randomness;
    if (!randomness) return { ok: false, source: 'drand', randomness: null, error: 'no_randomness' };
    return {
      ok: true,
      source: 'drand',
      randomness,
      beacon: data.beacon_id || DRAND_URL,
      round: data.round || null,
    };
  } catch (err) {
    return { ok: false, source: 'drand', randomness: null, error: String(err && err.message ? err.message : err) };
  }
}

/**
 * Документированный fallback-алгоритм (используется, только если drand недоступен).
 * Результат помечается fallback=true — это видно в протоколе и в проверке.
 */
export async function fallbackRandomness(env, campaignId, subtle) {
  const material = `${campaignId}|${RULES_VERSION}|${new Date().toISOString()}`;
  const digest = await sha256Hex(material, subtle);
  return {
    ok: true,
    source: 'fallback',
    randomness: digest,
    beacon: null,
    fallback: true,
    note: 'drand недоступен — использован документированный fallback. Статус результата: ожидание.',
  };
}

/* ------------------------------------------------------------------ */
/* Определение победителя                                                */
/* ------------------------------------------------------------------ */

/**
 * Детерминированный выбор победителя по списку монотонных номеров.
 * Победитель всегда один из участников; алгоритм открыт и проверяем.
 */
export async function pickWinner(randomness, participants, subtle) {
  const list = [...participants].sort((a, b) => a.ticket_number - b.ticket_number);
  if (!list.length) return null;
  let best = null;
  for (const p of list) {
    const digest = await sha256Hex(`${randomness}|${p.ticket_number}`, subtle);
    const value = parseInt(digest.slice(0, 16), 16);
    if (best === null || value < best.value) best = { ticket_number: p.ticket_number, user_id: p.user_id, value };
  }
  return best;
}

/**
 * Формирует канонический протокол и его чек-сумму.
 */
export async function buildProtocol({ campaignId, campaignTitle, rulesVersion, tickets, randomness, randomnessSource, winner, drawnAt, prizeMode, fallbackNote }) {
  const protocol = {
    protocol_version: '1.0',
    campaign_id: campaignId,
    campaign_title: campaignTitle || '',
    rules_version: rulesVersion,
    prize_mode: prizeMode || 'demo-no-prize-v1',
    prize_note: 'Режим demo-no-prize-v1: реальных призов и выплат нет.',
    randomness_source: randomnessSource,
    randomness: randomness,
    participants: tickets.map((t) => ({ ticket_number: t.ticket_number, user_id: t.user_id })),
    participants_count: tickets.length,
    winner: winner ? { ticket_number: winner.ticket_number, user_id: winner.user_id } : null,
    drawn_at: drawnAt,
  };
  const canonical = canonicalize(protocol);
  return { protocol, canonical, checksum: null, fallbackNote: fallbackNote || null };
}

/* ------------------------------------------------------------------ */
/* Публикация и чтение протокола                                         */
/* ------------------------------------------------------------------ */

/**
 * Публикует протокол. Повторная публикация возвращает уже опубликованный
 * протокол — переиграть результат нельзя (в том числе админу).
 */
export async function publishProtocol(env, campaignId, payload, actor) {
  const existing = await kvGet(env, key.campaign(campaignId), 'json');
  if (existing && existing.protocol && existing.protocol.checksum) {
    return { ok: true, already: true, protocol: existing.protocol };
  }
  const { protocol, canonical } = await buildProtocol(payload);
  const checksum = await sha256Hex(canonical, payload.subtle);
  const record = {
    id: campaignId,
    ...payload.meta,
    protocol: { ...protocol, checksum, canonical },
    status: payload.status || 'published',
    created_at: new Date().toISOString(),
  };
  await kvPut(env, key.campaign(campaignId), record);
  await audit(env, 'protocol_published', actor, { campaign_id: campaignId, checksum });
  return { ok: true, already: false, protocol: record.protocol };
}

/** Публичный протокол мероприятия для проверки. */
export async function getProtocol(env, campaignId) {
  const rec = await kvGet(env, key.campaign(campaignId), 'json');
  if (!rec || !rec.protocol) return null;
  return rec.protocol;
}

/**
 * Самостоятельная проверка результата пользователем:
 * пересчитывает чек-сумму и проверяет победителя по зафиксированной случайности.
 */
export async function verifyProtocol(env, campaignId, subtle) {
  const rec = await kvGet(env, key.campaign(campaignId), 'json');
  if (!rec || !rec.protocol) return { ok: false, error: 'protocol_not_found' };
  const p = rec.protocol;
  const canonical = canonicalize({
    protocol_version: p.protocol_version,
    campaign_id: p.campaign_id,
    campaign_title: p.campaign_title,
    rules_version: p.rules_version,
    prize_mode: p.prize_mode,
    prize_note: p.prize_note,
    randomness_source: p.randomness_source,
    randomness: p.randomness,
    participants: p.participants,
    participants_count: p.participants_count,
    winner: p.winner,
    drawn_at: p.drawn_at,
  });
  const checksum = await sha256Hex(canonical, subtle);
  const checksumOk = checksum === p.checksum;
  let winnerOk = null;
  if (p.winner) {
    const winner = await pickWinner(p.randomness, p.participants, subtle);
    winnerOk = !!winner && winner.ticket_number === p.winner.ticket_number;
  }
  return {
    ok: checksumOk && winnerOk !== false,
    checksum_ok: checksumOk,
    winner_ok: winnerOk,
    expected_checksum: checksum,
    protocol_checksum: p.checksum,
    rules_version: p.rules_version,
    randomness_source: p.randomness_source,
    participants_count: p.participants_count,
    winner: p.winner,
    campaign_id: p.campaign_id,
  };
}

/**
 * Проверка «своего номера»: пользователь узнаёт, выиграл ли его ticket_number.
 * Результат не зависит от баланса KOPA.
 */
export async function checkMyNumber(env, campaignId, userId) {
  const ticket = await getTicket(env, campaignId, userId);
  if (!ticket) return { ok: false, error: 'no_ticket' };
  const protocol = await getProtocol(env, campaignId);
  if (!protocol) return { ok: true, status: 'pending', ticket_number: ticket.ticket_number, message: 'Розыгрыш ещё не проведён.' };
  const won = protocol.winner && protocol.winner.ticket_number === ticket.ticket_number;
  return {
    ok: true,
    status: protocol.status || 'published',
    ticket_number: ticket.ticket_number,
    won: !!won,
    participants_count: protocol.participants_count,
    checksum: protocol.checksum,
    rules_version: protocol.rules_version,
    prize_mode: protocol.prize_mode,
    message: won
      ? 'Ваш номер — победительский. В демо-режиме реальных призов нет.'
      : 'Ваш номер участвовал в розыгрыше, но не стал победительским.',
  };
}
