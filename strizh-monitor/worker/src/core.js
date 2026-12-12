// Ядро мониторинга: диффы, сводки, форматирование. Без побочных эффектов — чтобы тестировать.

export const rub = (n) => `${Math.round(n).toLocaleString('ru-RU').replace(/[\u00A0\u202F]/g, ' ')} ₽`;
export const fmtDate = (d) => {
  const [, m, day] = d.split('-');
  return `${day}.${m}`;
};

/**
 * Дифф между прошлым состоянием (last_sent) и новой картой цен.
 * last_sent: { 'YYYY-MM-DD': { price, kind } }
 * current: Map<'YYYY-MM-DD', { price, kind, ... }>
 * Возвращает { first, added, changed, removed, below_threshold, hasChanges }.
 * Если источник недоступен (sourceOk === false) — удаления НЕ считаются.
 */
export function diffState(lastSent, current, { threshold = null, sourceOk = true } = {}) {
  const prev = lastSent || {};
  const added = [];
  const changed = [];
  const below = [];
  const first = Object.keys(prev).length === 0;

  for (const [date, row] of current) {
    const old = prev[date];
    if (!old) {
      added.push({ date, price: row.price, kind: row.kind, info: row });
      if (threshold != null && row.price <= threshold) below.push({ date, price: row.price, kind: row.kind, info: row });
      continue;
    }
    if (old.price !== row.price || old.kind !== row.kind) {
      changed.push({
        date,
        from: old.price,
        to: row.price,
        delta: row.price - old.price,
        kind: row.kind,
        info: row,
      });
      if (threshold != null && row.price <= threshold && old.price > threshold) {
        below.push({ date, price: row.price, kind: row.kind, info: row });
      }
    }
  }

  let removed = [];
  if (sourceOk) {
    for (const date of Object.keys(prev)) {
      if (!current.has(date)) removed.push({ date, price: prev[date].price, kind: prev[date].kind });
    }
  }

  const hasChanges = Boolean(first || added.length || changed.length || removed.length);
  return { first, added, changed, removed, below_threshold: below, hasChanges };
}

/** Текст агрегированного уведомления об изменениях. */
export function changesMessage(sub, diff, summary) {
  const lines = [];
  const route = `${sub.origin} → ${sub.destination}`;
  const period = `${fmtDate(sub.from)}–${fmtDate(sub.to)}`;
  lines.push(`🔔 ${route}, ${period}`);

  if (diff.first) {
    const n = summary.dates_found;
    if (!n) {
      lines.push(`Пока нет вариантов: ${summary.reason || 'источник не отдаёт цены'}.`);
    } else {
      lines.push(`Нашлось дат: ${n}. Минимум ${rub(summary.min_price)} (${fmtDate(summary.best.date)}).`);
    }
    return lines.join('\n');
  }

  for (const a of diff.added) {
    lines.push(`➕ Новая дата ${fmtDate(a.date)} — ${rub(a.price)}${kindSuffix(a.kind, a.info)}`);
  }
  for (const c of diff.changed) {
    const sign = c.delta > 0 ? '+' : '';
    lines.push(
      `🔄 ${fmtDate(c.date)}: ${rub(c.from)} → ${rub(c.to)} (${sign}${rub(c.delta).replace(' ₽', '')} ₽)${kindSuffix(c.kind, c.info)}`,
    );
  }
  for (const r of diff.removed) {
    lines.push(`❌ ${fmtDate(r.date)} — ${rub(r.price)} исчез из выдачи`);
  }
  return lines.join('\n');
}

/** Отдельное «горячее» сообщение о цене ниже порога. */
export function thresholdMessage(sub, items) {
  const lines = [`🔥 Новая цена ниже порога — ${sub.origin} → ${sub.destination}`];
  for (const it of items) {
    lines.push(`${fmtDate(it.date)} — ${rub(it.price)}${kindSuffix(it.kind, it.info)}`);
  }
  if (sub.threshold != null) lines.push(`Порог: ${rub(sub.threshold)}`);
  return lines.join('\n');
}

function kindSuffix(kind, info) {
  if (kind === 'connection') {
    const hub = info && info.hub_name ? ` (связка через ${info.hub_name})` : ' (связка)';
    return hub;
  }
  return ' (прямой)';
}

/** Итоговая сводка по подписке. */
export function summaryMessage(sub, summary, extra = {}) {
  const lines = [];
  lines.push(`📊 ${sub.origin} → ${sub.destination}, ${fmtDate(sub.from)}–${fmtDate(sub.to)}`);
  if (!summary.dates_found) {
    lines.push(`Вариантов нет: ${summary.reason || 'источник не отдаёт цены'}.`);
    if (extra.lastChecked) lines.push(`Проверено: ${extra.lastChecked}`);
    return lines.join('\n');
  }
  lines.push(`Минимум: ${rub(summary.min_price)} (${fmtDate(summary.best.date)})`);
  lines.push(`Медиана: ${rub(summary.median_price)} · дат: ${summary.dates_found}`);
  lines.push(`Прямых: ${summary.direct_dates} · связок: ${summary.connection_dates}`);
  const b = summary.best;
  const segs = b.segments && b.segments.length
    ? b.segments.map((s) => `${s.origin}→${s.destination}${s.date ? ` (${fmtDate(s.date)})` : ''}`).join(' + ')
    : null;
  lines.push(`Лучший вариант: ${fmtDate(b.date)} — ${rub(b.price)}${b.kind === 'connection' ? `, связка${b.hub_name ? ` через ${b.hub_name}` : ''}` : ', прямой'}${segs ? `, ${segs}` : ''}`);
  if (extra.chartUrl) lines.push(`График: ${extra.chartUrl}`);
  if (extra.lastChecked) lines.push(`Проверено: ${extra.lastChecked}`);
  return lines.join('\n');
}

/** Кламп интервала проверки, минуты. */
export function clampInterval(minutes) {
  const n = Number(minutes);
  if (!Number.isFinite(n)) return 15;
  return Math.min(240, Math.max(15, Math.round(n)));
}

/** Проверка, что подписка согласована. */
export function validateSub(sub) {
  const errors = [];
  if (!/^[A-Z]{3}$/.test(sub.origin || '')) errors.push('не указан аэропорт отправления');
  if (!/^[A-Z]{3}$/.test(sub.destination || '')) errors.push('не указан аэропорт назначения');
  if (sub.origin === sub.destination) errors.push('аэропорты совпадают');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sub.from || '')) errors.push('некорректная дата начала');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sub.to || '')) errors.push('некорректная дата конца');
  if (sub.from && sub.to && sub.from > sub.to) errors.push('период перевёрнут');
  if (!['direct', 'connections', 'both'].includes(sub.mode)) errors.push('неизвестный режим');
  if (sub.threshold != null && (!Number.isFinite(sub.threshold) || sub.threshold <= 0)) {
    errors.push('порог цены должен быть положительным числом');
  }
  return errors;
}

/**
 * Отпечаток текста — короткий стабильный хеш, чтобы сравнивать «то же самое сообщение».
 */
export function fingerprint(text) {
  let h = 5381;
  const s = String(text == null ? '' : text);
  for (let i = 0; i < s.length; i += 1) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return `${h.toString(36)}:${s.length}`;
}

/**
 * Уведомления по типам. У каждого типа свой ключ состояния, поэтому изменения
 * разных типов не подавляют друг друга.
 *
 * Возвращает:
 *  { summary: {text, fp} | null,
 *    added: [{date, text, fp}], changed: [...], removed: [...], threshold: [...],
 *    head }
 * Элементы added/changed/removed/threshold привязаны к дате: ключ состояния —
 * дата, значение — отпечаток строки. Повтор той же строки не присылается дважды.
 */
export function buildNotifications(sub, diff, summary) {
  const route = `${sub.origin} → ${sub.destination}`;
  const period = `${fmtDate(sub.from)}–${fmtDate(sub.to)}`;
  const head = `🔔 ${route}, ${period}`;

  let summaryItem = null;
  if (diff.first) {
    const n = summary.dates_found;
    const body = n
      ? `Нашлось дат: ${n}. Минимум ${rub(summary.min_price)} (${fmtDate(summary.best.date)}).`
      : `Пока нет вариантов: ${summary.reason || 'источник не отдаёт цены'}.`;
    const text = `${head}\n${body}`;
    summaryItem = { text, fp: fingerprint(text) };
  }

  const added = diff.added.map((a) => {
    const text = `➕ Новая дата ${fmtDate(a.date)} — ${rub(a.price)}${kindSuffix(a.kind, a.info)}`;
    return { date: a.date, text, fp: fingerprint(text) };
  });

  const changed = diff.changed.map((c) => {
    const sign = c.delta > 0 ? '+' : '';
    const text = `🔄 ${fmtDate(c.date)}: ${rub(c.from)} → ${rub(c.to)} (${sign}${rub(c.delta).replace(' ₽', '')} ₽)${kindSuffix(c.kind, c.info)}`;
    return { date: c.date, text, fp: fingerprint(text) };
  });

  const removed = diff.removed.map((r) => {
    const text = `❌ ${fmtDate(r.date)} — ${rub(r.price)} исчез из выдачи`;
    return { date: r.date, text, fp: fingerprint(text) };
  });

  const threshold = diff.below_threshold.map((b) => {
    const text = `${fmtDate(b.date)} — ${rub(b.price)}${kindSuffix(b.kind, b.info)}`;
    return { date: b.date, text, fp: fingerprint(text) };
  });

  return { summary: summaryItem, added, changed, removed, threshold, head };
}
