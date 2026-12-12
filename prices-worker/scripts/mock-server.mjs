/**
 * Локальный сервер для скриншотов Mini App: node scripts/mock-server.mjs 8787
 * Отдаёт статику Mini App + мок /api/prices и /api/places.
 */
import http from 'http';
import { miniAppHtml } from '../src/miniapp.js';
import { searchPlaces } from '../src/places.js';

const PORT = Number(process.argv[2] || 8787);
const html = miniAppHtml({ STALE_HOURS: 6 });

const prices = [];
const start = new Date(Date.now() + 3 * 864e5);
for (let i = 0; i < 40; i++) {
  const d = new Date(start.getTime() + i * 864e5);
  const date = d.toISOString().slice(0, 10);
  prices.push({ date, price: 9000 + ((i * 733) % 12000), source: 'demo', checked_at: new Date().toISOString(), delta: i % 3 === 0 ? -350 : 0, history: [1] });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/prices') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, prices, source: 'demo', generated_at: new Date().toISOString(), stale: false }));
  }
  if (url.pathname === '/api/places' || url.pathname === '/api/place') {
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'ru';
    const { results } = await searchPlaces(url.searchParams.get('q') || '', lang, null);
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(url.pathname === '/api/place'
      ? { ok: true, result: results[0] || null }
      : { ok: true, results, count: results.length }));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(PORT, () => console.log('mock on http://127.0.0.1:' + PORT));
