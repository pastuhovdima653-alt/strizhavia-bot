// Проверка подписок и уведомления.
import { fetchPrices, chartUrl } from './prices.js';
import { listSubs, saveSub, getSub } from './kv.js';
import { diffState, changesMessage, thresholdMessage } from './core.js';
import { sendMessage } from './telegram.js';

const now = () => Date.now();

// Замок на подписку: две одновременные проверки одной подписки не должны
// прислать дубли (cron и ручная проверка могут совпасть).
const locks = new Map();

async function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  locks.set(id, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(id) === next) locks.delete(id);
  }
}

/**
 * Обойти подписки, которые пора проверять.
 * force = true — проверить все (ручная проверка).
 */
export async function runChecks(env, { force = false } = {}) {
  const subs = await listSubs(env);
  const report = [];
  for (const sub of subs) {
    if (!sub.enabled) {
      report.push({ id: sub.id, skipped: 'disabled' });
      continue;
    }
    const due = force || !sub.next_check_at || sub.next_check_at <= now();
    if (!due) {
      report.push({ id: sub.id, skipped: 'not_due' });
      continue;
    }
    try {
      const res = await withLock(sub.id, async () => {
        // Перечитываем подписку под замком: иначе параллельная проверка
        // увидит устаревшее last_sent и пришлёт дубли.
        const fresh = (await getSub(env, sub.id)) || sub;
        return checkOne(env, fresh);
      });
      report.push(res);
    } catch (err) {
      report.push({ id: sub.id, error: String((err && err.message) || err) });
    }
  }
  return report;
}

/** Одна проверка подписки: источник → дифф → сообщения. */
export async function checkOne(env, sub, { send = true } = {}) {
  const started = now();
  let data;
  let sourceOk = true;
  let note = null;
  try {
    data = await fetchPrices({
      origin: sub.origin,
      destination: sub.destination,
      from: sub.from,
      to: sub.to,
      mode: sub.mode,
      maxTransfers: sub.max_transfers || 1,
    });
  } catch (err) {
    sourceOk = false;
    note = String((err && err.message) || err);
    data = { map: new Map(), summary: { dates_found: 0, reason: 'источник цен недоступен' } };
  }

  const diff = diffState(sub.last_sent || {}, data.map, { threshold: sub.threshold, sourceOk });

  const messages = [];
  if (sourceOk && diff.hasChanges) {
    messages.push(changesMessage(sub, diff, { ...data.summary, reason: data.reason }));
    if (diff.below_threshold.length) messages.push(thresholdMessage(sub, diff.below_threshold));
  }

  if (send && messages.length && env.BOT_TOKEN) {
    for (const text of messages) {
      await sendMessage(env.BOT_TOKEN, sub.chat_id, text);
    }
  }

  // Состояние обновляем только при успешном ответе источника: иначе «недоступен» ≠ «цены исчезли».
  if (sourceOk) {
    const nextSent = {};
    for (const [date, row] of data.map) nextSent[date] = { price: row.price, kind: row.kind };
    sub.last_sent = nextSent;
    sub.source_ok = true;
    sub.source_note = null;
    sub.last_checked = new Date().toISOString();
    if (diff.hasChanges) sub.last_changed = new Date().toISOString();
  } else {
    sub.source_ok = false;
    sub.source_note = note;
    sub.last_checked = new Date().toISOString();
  }
  sub.next_check_at = now() + (sub.interval_min || 30) * 60 * 1000;
  await saveSub(env, sub);

  return {
    id: sub.id,
    route: `${sub.origin}→${sub.destination}`,
    source_ok: sourceOk,
    note,
    dates_found: data.summary.dates_found,
    min_price: data.summary.min_price,
    changes: diff.hasChanges,
    added: diff.added.length,
    changed: diff.changed.length,
    removed: diff.removed.length,
    below_threshold: diff.below_threshold.length,
    messages: messages.length,
    ms: now() - started,
  };
}
