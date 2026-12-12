/**
 * Мини-рендерер PNG для Cloudflare Worker: Canvas API в Workers недоступен,
 * поэтому рисуем примитивы вручную (прямоугольники, текст по битовым глифам)
 * и кодируем PNG (zlib через CompressionStream).
 */
import { FONT } from './fontdata.js';

/* ───────────────────────── шрифт ───────────────────────── */

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function buildAtlas(b64) {
  const bytes = b64ToBytes(b64);
  const map = new Map();
  let p = 0;
  for (const ch of FONT.chars) {
    const adv = bytes[p++];
    const top = bytes[p++] - 128;
    const w = bytes[p++];
    const h = bytes[p++];
    const data = bytes.subarray(p, p + w * h);
    p += w * h;
    map.set(ch, { w, h, adv, top, data });
  }
  return map;
}

export const FONTS = {
  regular: buildAtlas(FONT.regular),
  bold: buildAtlas(FONT.bold),
};

/* ───────────────────────── холст ───────────────────────── */

export class Raster {
  constructor(width, height) {
    this.w = width;
    this.h = height;
    this.data = new Uint8Array(width * height * 3);
  }

  px(x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
  }

  fill(color) {
    const [r, g, b] = parseColor(color);
    for (let i = 0; i < this.data.length; i += 3) {
      this.data[i] = r;
      this.data[i + 1] = g;
      this.data[i + 2] = b;
    }
  }

  rect(x, y, w, h, color, radius = 0, stroke = null, strokeWidth = 0) {
    const [r, g, b] = parseColor(color);
    const x0 = Math.round(x), y0 = Math.round(y);
    const x1 = Math.round(x + w), y1 = Math.round(y + h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        if (radius > 0 && !insideRounded(px, py, x0, y0, x1, y1, radius)) continue;
        this.px(px, py, r, g, b);
      }
    }
    if (stroke) {
      const [sr, sg, sb] = parseColor(stroke);
      const t = Math.max(1, Math.round(strokeWidth));
      for (let i = 0; i < t; i++) {
        for (let px = x0 + i; px < x1 - i; px++) {
          this.px(px, y0 + i, sr, sg, sb);
          this.px(px, y1 - 1 - i, sr, sg, sb);
        }
        for (let py = y0 + i; py < y1 - i; py++) {
          this.px(x0 + i, py, sr, sg, sb);
          this.px(x1 - 1 - i, py, sr, sg, sb);
        }
      }
    }
  }

  gradientRect(x, y, w, h, stops) {
    const x0 = Math.round(x), x1 = Math.round(x + w);
    for (let px = x0; px < x1; px++) {
      const t = (px - x0) / Math.max(1, x1 - x0 - 1);
      const c = lerpStops(stops, t);
      for (let py = Math.round(y); py < Math.round(y + h); py++) this.px(px, py, c[0], c[1], c[2]);
    }
  }

  /** Текст: (x, y) — базовая линия, align: left | center | right. */
  text(str, x, y, size, weight, color, align = 'left') {
    const atlas = weight === '700' ? FONTS.bold : FONTS.regular;
    const s = String(str);
    const widths = [...s].map((ch) => {
      const gl = atlas.get(ch);
      return gl ? (gl.adv || gl.w + 1) : 4;
    });
    const total = widths.reduce((a, b) => a + b, 0);
    let cx = x;
    if (align === 'center') cx = x - total / 2;
    else if (align === 'right') cx = x - total;
    const [r, g, b] = parseColor(color);
    let i = 0;
    for (const ch of s) {
      const gl = atlas.get(ch);
      if (gl && gl.w && gl.h) {
        const top = Math.round(y + (gl.top || 0));
        for (let gy = 0; gy < gl.h; gy++) {
          for (let gx = 0; gx < gl.w; gx++) {
            const a = gl.data[gy * gl.w + gx];
            if (!a) continue;
            const tx = Math.round(cx) + gx;
            const ty = top + gy;
            if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue;
            const idx = (ty * this.w + tx) * 3;
            const al = a / 255;
            this.data[idx] = Math.round(this.data[idx] * (1 - al) + r * al);
            this.data[idx + 1] = Math.round(this.data[idx + 1] * (1 - al) + g * al);
            this.data[idx + 2] = Math.round(this.data[idx + 2] * (1 - al) + b * al);
          }
        }
      }
      cx += widths[i++];
    }
  }
}

function insideRounded(px, py, x0, y0, x1, y1, r) {
  const cx = px + 0.5, cy = py + 0.5;
  let ox = 0, oy = 0;
  if (cx < x0 + r) ox = x0 + r - cx;
  else if (cx > x1 - r) ox = cx - (x1 - r);
  if (cy < y0 + r) oy = y0 + r - cy;
  else if (cy > y1 - r) oy = cy - (y1 - r);
  if (ox === 0 || oy === 0) return true;
  return ox * ox + oy * oy <= r * r;
}

export function parseColor(c) {
  if (typeof c !== 'string') return [0, 0, 0];
  if (c.startsWith('#')) {
    const h = c.slice(1);
    const n = h.length === 3
      ? [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
      : [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    return n.map((v) => (Number.isFinite(v) ? v : 0));
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(',').map((v) => parseFloat(v.trim()));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  }
  return [0, 0, 0];
}

function lerpStops(stops, t) {
  if (t <= stops[0].t) return stops[0].c;
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].t) {
      const a = stops[i - 1], b = stops[i];
      const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return [0, 1, 2].map((j) => Math.round(a.c[j] + (b.c[j] - a.c[j]) * k));
    }
  }
  return stops[stops.length - 1].c;
}

/* ───────────────────────── PNG ───────────────────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = data.length;
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, len);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  dv.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

async function deflate(bytes) {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/** Кодирует RGB-растр в PNG. */
export async function encodePng(raster) {
  const { w, h, data } = raster;
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const o = y * (1 + w * 3);
    raw[o] = 0;
    raw.set(data.subarray(y * w * 3, (y + 1) * w * 3), o + 1);
  }
  const z = await deflate(raw);

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
