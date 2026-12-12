/** Готовит демо-HTML Mini App с мок-данными для скриншотов: node scripts/make-demo-html.mjs */
import fs from 'fs';
import { miniAppHtml } from '../src/miniapp.js';
import { searchPlaces } from '../src/places.js';

let html = miniAppHtml({ STALE_HOURS: 6 });
const prices = [];
const start = new Date(Date.now() + 3 * 864e5);
for (let i = 0; i < 40; i++) {
  const d = new Date(start.getTime() + i * 864e5);
  prices.push({ date: d.toISOString().slice(0, 10), price: 9000 + ((i * 733) % 12000), source: 'demo', checked_at: new Date().toISOString(), delta: i % 3 === 0 ? -350 : 0, history: [1] });
}
const patong = await searchPlaces('Патонг', 'ru', null);
const astana = await searchPlaces('Астана', 'ru', null);

const stub = `<script>
const MOCK_PRICES = ${JSON.stringify(prices)};
const MOCK_P = ${JSON.stringify(patong.results)};
const MOCK_A = ${JSON.stringify(astana.results)};
const _f = window.fetch;
window.fetch = async (u) => {
  const s = String(u);
  const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
  if (s.includes('/api/prices')) return json({ ok: true, prices: MOCK_PRICES, source: 'demo', generated_at: new Date().toISOString(), stale: false });
  if (s.includes('/api/places')) return json({ ok: true, results: MOCK_P, count: MOCK_P.length });
  if (s.includes('/api/place')) return json({ ok: true, result: (s.includes('Астана') ? MOCK_A : MOCK_P)[0] });
  return _f(u);
};
</script>`;

html = html.replace('<body>', '<body>' + stub);
const out = '/workspace/files/places/miniapp-demo.html';
fs.writeFileSync(out, html);
console.log('written', out);
