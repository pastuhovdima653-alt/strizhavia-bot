/**
 * Итоговая сводка по маршруту — то, ради чего приложение и делается:
 * минимальная цена, медиана, лучшие даты, разбивка лучшего варианта по сегментам,
 * использованные хабы, ответившие площадки, время последнего обновления
 * и честное объяснение, если вариантов мало.
 */

function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function hoursSince(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return Math.round(((Date.now() - t) / 3600e3) * 10) / 10;
}

/**
 * @param {object} p
 * @param {Array} p.prices      прямые рейсы [{date, price, source, checked_at}]
 * @param {object} p.connections результат collectConnections
 * @param {object} p.reverse    сводка по обратному направлению (для «туда-обратно»)
 * @param {Array}  p.sources    площадки [{label, status, offers}]
 */
export function buildSummary({
  origin, destination, from, to,
  prices = [], connections = null, reverse = null, sources = [],
  updatedAt = null, stale = false, staleHours = 6,
}) {
  const direct = (prices || []).filter((p) => p && typeof p.price === 'number');
  const connOptions = (connections && connections.options) || [];
  const all = [
    ...direct.map((p) => ({ ...p, kind: 'direct' })),
    ...connOptions.map((o) => ({ ...o, kind: 'connection' })),
  ];

  const values = all.map((x) => x.price).filter((v) => typeof v === 'number');
  const best = all.reduce((a, b) => (a == null || b.price < a.price ? b : a), null);

  const directDates = new Set(direct.map((p) => p.date));
  const connDates = new Set(connOptions.map((o) => o.date));
  const allDates = new Set([...directDates, ...connDates]);

  const hubsUsed = [...new Set(connOptions.flatMap((o) => o.hubs || (o.hub ? [o.hub] : [])))];

  const bestBreakdown = best
    ? {
        date: best.date,
        price: best.price,
        kind: best.kind,
        transfers: best.kind === 'connection' ? (best.transfers || 1) : 0,
        hub: best.hub_name || best.hub || null,
        hubs: best.hubs || (best.hub ? [best.hub] : []),
        layover_days: best.layover_days || 0,
        arrival_date: best.arrival_date || best.date,
        segments: (best.segments || []).map((s) => ({
          origin: s.origin,
          destination: s.destination,
          date: s.date,
          price: s.price,
        })),
        source: best.source || null,
      }
    : null;

  // «Туда-обратно»: складываем лучший прямой/связочный вариант туда и обратно.
  let roundTrip = null;
  if (reverse) {
    const pair = (reverse.pairs || [])[0] || null;
    const out = best;
    if (pair && out) {
      roundTrip = {
        enabled: true,
        outbound_date: pair.outbound_date || out.date,
        outbound_price: pair.outbound_price != null ? pair.outbound_price : out.price,
        outbound_kind: out.kind,
        return_date: pair.return_date || (reverse.best && reverse.best.date),
        return_price: pair.return_price != null ? pair.return_price : (reverse.best && reverse.best.price),
        total: pair.total != null ? pair.total : out.price + (reverse.best ? reverse.best.price : 0),
      };
    } else if (reverse.best && out) {
      roundTrip = {
        enabled: true,
        outbound_date: out.date,
        outbound_price: out.price,
        outbound_kind: out.kind,
        return_date: reverse.best.date,
        return_price: reverse.best.price,
        total: out.price + reverse.best.price,
      };
    }
  }

  const ageHours = hoursSince(updatedAt);
  const isStale = stale || (ageHours != null && ageHours > staleHours) || (!updatedAt && !direct.length && !connOptions.length);

  const reasons = [];
  if (!direct.length && !connOptions.length) {
    reasons.push({
      code: 'no_data',
      text: 'Ни одна площадка не отдала предложений по этому направлению за выбранный период.',
    });
  } else {
    if (!direct.length) {
      reasons.push({
        code: 'no_direct',
        text: 'Прямых рейсов по направлению нет — показаны только варианты с пересадкой.',
      });
    }
    if (connections && connections.ok === false && !connOptions.length) {
      reasons.push({
        code: 'no_connections',
        text: 'Площадка не отдаёт связки: у хабов нет цен на второй сегмент в этом периоде.',
      });
    }
    if (direct.length && !connOptions.length && (connections && connections.errors || []).length) {
      reasons.push({
        code: 'no_connections',
        text: 'Связки не собраны: площадка не отдаёт варианты с пересадкой по этому маршруту.',
      });
    }
  }
  if (isStale) {
    reasons.push({
      code: 'stale',
        text: `Данные устарели (последнее обновление ${updatedAt ? new Date(updatedAt).toLocaleString('ru-RU') : 'неизвестно'}).`,
    });
  }
  const alive = (sources || []).filter((s) => s.status === 'ok');
  if (!alive.length && (sources || []).length) {
    reasons.push({
      code: 'sources_dead',
      text: 'Ни одна площадка не ответила в этом заходе — показываем то, что есть в кеше.',
    });
  }

  return {
    origin,
    destination,
    from,
    to,
    min_price: best ? best.price : null,
    min_price_date: best ? best.date : null,
    median_price: median(values),
    avg_price: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null,
    price_range: values.length ? { min: Math.min(...values), max: Math.max(...values) } : null,
    best_departure_date: best ? best.date : null,
    best_return_date: reverse ? ((reverse.pairs || [])[0] ? reverse.pairs[0].return_date : (reverse.best ? reverse.best.date : null)) : null,
    dates_found: allDates.size,
    direct_dates: directDates.size,
    connection_dates: connDates.size,
    total_options: all.length,
    hubs_used: hubsUsed,
    best: bestBreakdown,
    round_trip: roundTrip,
    sources: sources || [],
    updated_at: updatedAt,
    age_hours: ageHours,
    stale: isStale,
    stale_hours: staleHours,
    reasons,
  };
}
