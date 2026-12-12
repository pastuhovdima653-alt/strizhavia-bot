// Операции с подписками.
import { clampInterval, validateSub } from './core.js';
import { getSub, saveSub, deleteSub, subsOfUser, newId, listSubs } from './kv.js';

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
    // Отпечатки уже отправленных уведомлений по типам: summary / added /
    // changed / removed / threshold. У каждого типа свой ключ состояния.
    notified: { summary: null, added: {}, changed: {}, removed: {}, threshold: {} },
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
  // Дубль той же подписки (тот же чат, маршрут, период, режим) запрещён:
  // иначе каждая копия присылала бы свои уведомления — пользователь видел бы
  // одинаковые сообщения дважды.
  const existing = (await listSubs(env)).find((s) => (
    String(s.chat_id) === sub.chat_id
    && s.origin === sub.origin
    && s.destination === sub.destination
    && s.from === sub.from
    && s.to === sub.to
    && s.mode === sub.mode
    && s.enabled
  ));
  if (existing) return existing;
  await saveSub(env, sub);
  return sub;
}

export { getSub, saveSub, deleteSub, subsOfUser, clampInterval };
