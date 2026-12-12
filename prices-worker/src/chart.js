/**
 * График цен для Telegram/Mini App.
 * Общий «layout» → два бэкенда: PNG (OffscreenCanvas) и SVG (запасной вариант).
 * Стиль — как в календаре Ozon Travel: месяц → дни, зелёный → жёлтый → красный.
 */

import { Raster, encodePng } from './png.js';

const CELL_W = 116;
const CELL_H = 62;
const COLS = 7;
const HEAD_H = 34;
const GAP = 6;
const MONTH_PAD = 16;
const WIDTH = COLS * CELL_W + 2 * MONTH_PAD;
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

function monthKey(dateStr) {
  return dateStr.slice(0, 7);
}

function monthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  const names = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return names[m - 1] + ' ' + y;
}

function colorFor(p, min, max) {
  if (p == null || max === min) return { bg: '#2bb673', fg: '#0d3a22' };
  const t = Math.max(0, Math.min(1, (p - min) / (max - min)));
  let r, g, b;
  if (t < 0.5) { const k = t / 0.5; r = 43 + (240 - 43) * k; g = 182 + (169 - 182) * k; b = 115 + (46 - 115) * k; }
  else { const k = (t - 0.5) / 0.5; r = 240 + (224 - 240) * k; g = 169 + (69 - 169) * k; b = 46 + (58 - 46) * k; }
  return { bg: `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`, fg: '#10141a' };
}

function money(n) {
  return new Intl.NumberFormat('ru-RU').format(n);
}

/**
 * Собирает список примитивов (прямоугольники и тексты) для календаря и/или столбиков.
 * @returns {{width:number, height:number, items:Array}}
 */
export function buildLayout(prices, mode = 'both') {
  const items = [];
  const byDate = new Map(prices.map((p) => [p.date, p]));
  const values = prices.map((p) => p.price).filter((v) => v != null);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : min + 1;
  const best = prices.reduce((a, p) => (a == null || p.price < a.price ? p : a), null);

  const months = [];
  for (const p of prices) {
    const k = monthKey(p.date);
    if (!months.includes(k)) months.push(k);
  }
  months.sort();

  let y = MONTH_PAD;
  if (mode === 'calendar' || mode === 'both') {
    for (const ym of months) {
      const [yy, mm] = ym.split('-').map(Number);
      const first = new Date(Date.UTC(yy, mm - 1, 1));
      const days = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
      const lead = (first.getUTCDay() + 6) % 7;
      items.push({ type: 'text', text: monthTitle(ym), x: MONTH_PAD, y: y + 16, size: 16, weight: '700', color: '#12141a' });
      const gridTop = y + HEAD_H;
      for (let i = 0; i < COLS; i++) {
        items.push({ type: 'text', text: WEEKDAYS[i], x: MONTH_PAD + i * CELL_W + CELL_W / 2, y: gridTop - 8, size: 11, color: '#6b7280', align: 'center' });
      }
      for (let i = 0; i < lead; i++) {
        items.push({ type: 'rect', x: MONTH_PAD + i * CELL_W, y: gridTop, w: CELL_W - GAP, h: CELL_H - GAP, fill: '#fafafa', stroke: '#eef0f3' });
      }
      for (let day = 1; day <= days; day++) {
        const date = `${ym}-${String(day).padStart(2, '0')}`;
        const p = byDate.get(date);
        const col = (lead + day - 1) % COLS;
        const row = Math.floor((lead + day - 1) / COLS);
        const x = MONTH_PAD + col * CELL_W;
        const cy = gridTop + row * CELL_H;
        if (!p) {
          items.push({ type: 'rect', x, y: cy, w: CELL_W - GAP, h: CELL_H - GAP, fill: '#fafafa', stroke: '#eef0f3' });
          items.push({ type: 'text', text: String(day), x: x + 8, y: cy + 18, size: 11, color: '#c9cdd4' });
          continue;
        }
        const c = colorFor(p.price, min, max);
        const isBest = best && p.date === best.date;
        items.push({
          type: 'rect', x, y: cy, w: CELL_W - GAP, h: CELL_H - GAP, fill: c.bg,
          stroke: isBest ? '#1a9d5c' : '#00000000', strokeWidth: isBest ? 3 : 0, radius: 9,
        });
        items.push({ type: 'text', text: String(day), x: x + 8, y: cy + 17, size: 11, color: '#333' });
        items.push({ type: 'text', text: money(p.price), x: x + (CELL_W - GAP) / 2, y: cy + 36, size: 14, weight: '700', color: c.fg, align: 'center' });
        items.push({ type: 'text', text: '₽', x: x + (CELL_W - GAP) / 2, y: cy + 49, size: 10, color: '#6b7280', align: 'center' });
        if (p.delta) {
          const down = p.delta < 0;
          items.push({
            type: 'text', text: (down ? '▼ ' : '▲ ') + money(Math.abs(p.delta)),
            x: x + (CELL_W - GAP) - 8, y: cy + 17, size: 10, weight: '700',
            color: down ? '#126b42' : '#b42318', align: 'right',
          });
        }
        if (isBest) {
          items.push({ type: 'text', text: '★', x: x + 8, y: cy + 52, size: 12, color: '#0d6b3a', align: 'left' });
        }
      }
      const rows = Math.ceil((lead + days) / COLS);
      y = gridTop + rows * CELL_H + 26;
    }
  }

  if (mode === 'bars' || mode === 'both') {
    const barH = 130;
    items.push({ type: 'text', text: 'Минимальная цена по датам', x: MONTH_PAD, y: y + 16, size: 16, weight: '700', color: '#12141a' });
    const chartTop = y + 30;
    const maxBarW = WIDTH - 2 * MONTH_PAD;
    const n = prices.length || 1;
    const bw = Math.max(6, Math.min(40, maxBarW / n - 4));
    prices.forEach((p, i) => {
      const t = max === min ? 0.5 : (p.price - min) / (max - min);
      const h = Math.max(4, (0.15 + 0.85 * t) * (barH - 26));
      const x = MONTH_PAD + i * (maxBarW / n) + 2;
      const c = colorFor(p.price, min, max);
      items.push({ type: 'rect', x, y: chartTop + (barH - 26) - h, w: bw, h, fill: c.bg, radius: 4 });
      items.push({ type: 'text', text: p.date.slice(8), x: x + bw / 2, y: chartTop + barH - 12, size: 9, color: '#6b7280', align: 'center' });
    });
    items.push({ type: 'text', text: 'дешевле', x: MONTH_PAD, y: chartTop + barH + 12, size: 11, color: '#6b7280' });
    items.push({ type: 'rect', x: MONTH_PAD + 46, y: chartTop + barH + 2, w: 140, h: 10, fill: 'url(#grad)', radius: 5, gradient: true });
    items.push({ type: 'text', text: 'дороже', x: MONTH_PAD + 194, y: chartTop + barH + 12, size: 11, color: '#6b7280' });
    items.push({ type: 'text', text: '★ — лучшая цена месяца', x: MONTH_PAD + 280, y: chartTop + barH + 12, size: 11, color: '#6b7280' });
    y = chartTop + barH + 30;
  }

  items.push({ type: 'text', text: 'Стриж Авиабилеты — календарь цен', x: MONTH_PAD, y: y + 14, size: 11, color: '#6b7280' });
  return { width: WIDTH, height: y + 24, items };
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/** SVG-рендер (работает везде). */
export function layoutToSvg(layout) {
  const { width, height, items } = layout;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<defs><linearGradient id="grad" x1="0" x2="1"><stop offset="0%" stop-color="#2bb673"/><stop offset="50%" stop-color="#f0a92e"/><stop offset="100%" stop-color="#e0453a"/></linearGradient></defs>',
    `<rect width="${width}" height="${height}" fill="#f4f5f7"/>`,
  ];
  for (const it of items) {
    if (it.type === 'rect') {
      const r = it.radius || 0;
      parts.push(`<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${r}" fill="${it.fill}"${it.stroke && it.stroke !== '#00000000' ? ` stroke="${it.stroke}" stroke-width="${it.strokeWidth || 1}"` : ''}/>`);
    } else {
      const anchor = it.align === 'center' ? 'middle' : it.align === 'right' ? 'end' : 'start';
      const x = it.align === 'center' ? it.x : it.align === 'right' ? it.x : it.x;
      parts.push(`<text x="${x}" y="${it.y}" font-family="DejaVu Sans, sans-serif" font-size="${it.size}" font-weight="${it.weight || 400}" fill="${it.color}" text-anchor="${anchor}">${esc(it.text)}</text>`);
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

/** PNG-рендер: Canvas API в Workers нет — рисуем растеризатором из png.js. */
export async function layoutToPng(layout) {
  const raster = new Raster(layout.width, layout.height);
  raster.fill('#f4f5f7');

  const gradStops = [
    { t: 0, c: [43, 182, 115] },
    { t: 0.5, c: [240, 169, 46] },
    { t: 1, c: [224, 69, 58] },
  ];

  for (const it of layout.items) {
    if (it.type === 'rect') {
      if (it.gradient) {
        raster.gradientRect(it.x, it.y, it.w, it.h, gradStops);
      } else {
        raster.rect(it.x, it.y, it.w, it.h, it.fill, it.radius || 0,
          it.stroke && it.stroke !== '#00000000' ? it.stroke : null, it.strokeWidth);
      }
    } else {
      raster.text(it.text, it.x, it.y, it.size, it.weight, it.color, it.align || 'left');
    }
  }
  const bytes = await encodePng(raster);
  return new Blob([bytes], { type: 'image/png' });
}
