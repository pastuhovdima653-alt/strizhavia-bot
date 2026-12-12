// Проверка подписок и уведомления.
//
// Дедупликация: у каждого типа уведомления свой ключ состояния, и отпечаток
// (fingerprint) последнего отправленного содержимого. Сообщение отправляется,
// только если его содержимое отличается от уже отправленного по этому типу.
// Состояние сохраняется ДО отправки — иначе при сбое записи повторно уходят
// одинаковые сообщения (именно так появились дубли «Нашлось дат: N»).
import { fetchPrices } from './prices.js';
import { listSubs, saveSub, getSub, kvGet, kvPut } from './kv.js';
import { diffState, buildNotifications } from './core.js';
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

const emptyNotified = () => ({ summary: null, added: {}, changed: {}, removed: {}, threshold: {} });

// Общий на чат «след отправленного»: защита от одинаковых сообщений даже если
// одинаковые подписки появятся у одного человека разными путями.
// Ключ на тип уведомления, внутри — последние отпечатки этого типа.
const CHAT_SENT_KEY = (sub) => `sent:${sub.chat_id}:${sub.origin}-${sub.destination}:${sub.from}-${sub.to}`;

async function chatLedger(env, sub) {
  const raw = (await kvGet(env, CHAT_SENT_KEY(sub))) || {};
  return {
    summary: Array.isArray(raw.summary) ? raw.summary : [],
    added: Array.isArray(raw.added) ? raw.added : [],
    changed: Array.isArray(raw.changed) ? raw.changed : [],
    removed: Array.isArray(raw.removed) ? raw.removed : [],
    threshold: Array.isArray(raw.threshold) ? raw.threshold : [],
  };
}

async function saveChatLedger(env, sub, ledger) {
  const trim = (arr) => arr.slice(-1);
  await kvPut(env, CHAT_SENT_KEY(sub), {
    summary: trim(ledger.summary),
    added: trim(ledger.added),
    changed: trim(ledger.changed),
    removed: trim(ledger.removed),
    threshold: trim(ledger.threshold),
  });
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
        // увидит устаревшее состояние и пришлёт дубли.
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

/**
 * Одна проверка подписки: источник → дифф → сообщения.
 *
 * send = false — режим «ручная проверка без уведомлений»: считаем цены, но НЕ
 * трогаем базовое состояние (иначе ручная проверка «съела» бы изменение и
 * уведомление об этом больше не пришло бы).
 */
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

  const prevNotified = sub.notified || emptyNotified();
  const ledger = await chatLedger(env, sub);
  const diff = diffState(sub.last_sent || {}, data.map, { threshold: sub.threshold, sourceOk });
  const notif = buildNotifications(sub, diff, data.summary);

  // Что отправляем: по типам, сверяя отпечаток и с состоянием подписки,
  // и с общим «следом» по чату (чтобы два одинаковых сообщения подряд не ушли).
  const nextNotified = {
    summary: prevNotified.summary || null,
    added: { ...(prevNotified.added || {}) },
    changed: { ...(prevNotified.changed || {}) },
    removed: { ...(prevNotified.removed || {}) },
    threshold: { ...(prevNotified.threshold || {}) },
  };
  const messages = [];

  // Сводка «Нашлось дат» — один раз за жизнь подписки: даже если базовое
  // состояние потерялось, повторно то же самое не отправляем.
  if (notif.summary && !prevNotified.summary && !ledger.summary.includes(notif.summary.fp)) {
    messages.push({ type: 'summary', text: notif.summary.text, fps: [notif.summary.fp] });
    nextNotified.summary = notif.summary.fp;
  }
  for (const type of ['added', 'changed', 'removed', 'threshold']) {
    // При первом снимке сводка уже перечисляет найденные даты — отдельное
    // сообщение «новые даты» было бы повтором того же самого.
    if (type === 'added' && diff.first) continue;
    const items = notif[type].filter((it) => (
      (prevNotified[type] || {})[it.date] !== it.fp && !ledger[type].includes(it.fp)
    ));
    if (!items.length) continue;
    const head = type === 'threshold' ? `🔥 Новая цена ниже порога — ${sub.origin} → ${sub.destination}` : notif.head;
    const lines = items.map((it) => it.text);
    const text = type === 'threshold'
      ? `${head}\n${lines.join('\n')}${sub.threshold != null ? `\nПорог: ${sub.threshold} ₽` : ''}`
      : `${head}\n${lines.join('\n')}`;
    messages.push({ type, text, fps: items.map((it) => it.fp), dates: items.map((it) => it.date) });
    for (const it of items) nextNotified[type][it.date] = it.fp;
  }
  // Дата исчезла — чистим её следы в других типах, чтобы при возвращении
  // «новая дата» снова прозвучала.
  for (const r of diff.removed) {
    delete nextNotified.added[r.date];
    delete nextNotified.changed[r.date];
    delete nextNotified.threshold[r.date];
  }

  // Состояние обновляем только при успешном ответе источника:
  // «недоступен» ≠ «цены исчезли».
  const nextSent = {};
  if (sourceOk) {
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
  if (send) {
    sub.notified = nextNotified;
    sub.next_check_at = now() + (sub.interval_min || 15) * 60 * 1000;
    // Сначала сохраняем состояние, потом отправляем: при сбое записи
    // одинаковые сообщения не приходят повторно.
    await saveSub(env, sub);
  }

  if (send && messages.length && env.BOT_TOKEN) {
    for (const msg of messages) {
      try {
        await sendMessage(env.BOT_TOKEN, sub.chat_id, msg.text);
        ledger[msg.type] = [...(ledger[msg.type] || []), ...msg.fps].slice(-5);
      } catch (err) {
        // Отправка не удалась — откатываем отпечаток этого типа, чтобы
        // уведомление можно было повторить при следующей проверке.
        if (msg.type === 'summary') nextNotified.summary = prevNotified.summary || null;
        else {
          for (const date of msg.dates) delete nextNotified[msg.type][date];
        }
        sub.notified = nextNotified;
        await saveSub(env, sub).catch(() => {});
        throw err;
      }
    }
    await saveChatLedger(env, sub, ledger);
  }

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
    message_types: messages.map((m) => m.type),
    ms: now() - started,
  };
}
