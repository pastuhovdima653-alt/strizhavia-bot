// Операции с подписками.
import { clampInterval, validateSub } from './core.js';
import { getSub, saveSub, deleteSub, subsOfUser, newId } from './kv.js';

export function makeSubscription(body) {
  const sub = {
    id: body.id || newId(),
    chat_id: String(body.chat_id),
    origin: String(body.origin || '').toUpperCase(),
    destination: String(body.destination || '').toUpperCase(),
    origin_name: body.origin_name || null,
    destination_name: body.destination_name || null,
    from: body.from,
    to: body.to,
    mode: body.mode || 'both',
    threshold: body.threshold === null || body.threshold === undefined || body.threshold === ''
      ? null
      : Number(body.threshold),
    max_transfers: Number(body.max_transfers || 1),
    interval_min: clampInterval(body.interval_min || 15),
    enabled: body.enabled === false ? false : true,
    created_at: new Date().toISOString(),
    last_checked: null,
    last_changed: null,
    last_sent: {},       // дата -> { price, kind }
    source_ok: true,
    source_note: null,
    next_check_at: 0,
  };
  return sub;
}

export async function createSubscription(env, body) {
  const sub = makeSubscription(body);
  const errors = validateSub(sub);
  if (errors.length) throw new Error(`Подписка некорректна: ${errors.join('; ')}`);
  await saveSub(env, sub);
  return sub;
}

export { getSub, saveSub, deleteSub, subsOfUser, clampInterval };
