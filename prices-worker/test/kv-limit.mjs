/**
 * Тест деградации: KV падает (дневной лимит list/put).
 * Проверяем, что API и графики отвечают живыми данными, а не 500.
 */
import worker from '../src/index.js';

function brokenKV() {
  const boom = (what) => async () => { throw new Error(`KV ${what}() limit exceeded for the day.`); };
  return {
    get: boom('get'),
    put: boom('put'),
    list: boom('list'),
    delete: boom('delete'),
  };
}

const env = {
  PRICES: brokenKV(),
  PRICE_BOT_TOKEN: '',
  WEBHOOK_SECRET: 'x',
  PUBLIC_URL: 'https://example.test',
  DEMO_PRICES: '0',
  ENABLE_WEAK_SOURCES: '0',
  TRAVELPAYOUTS_TOKEN: '',
};

const base = 'https://worker.test';
const calls = [
  '/api/health',
  '/api/prices?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20',
  '/api/prices?origin=UTP&destination=UUS&from=2027-01-01&to=2027-01-15&transfers=1',
  '/api/summary?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20',
  '/api/places?q=Паттайя',
  '/api/routes',
  '/api/airlines?origin=UUS&destination=SVO',
  '/chart.png?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20',
  '/chart.svg?origin=UUS&destination=SVO&from=2026-12-13&to=2026-12-20',
  '/',
];

for (const path of calls) {
  const res = await worker.fetch(new Request(base + path), env);
  const ct = res.headers.get('content-type') || '';
  let extra = '';
  if (ct.includes('json')) {
    const j = await res.json();
    extra = ` kv=${j.kv} fallback=${j.fallback} src=${j.data_source || '-'} prices=${(j.prices || []).length} min=${Math.min(...(j.prices || []).map((p) => p.price || Infinity))}`;
  } else {
    const buf = await res.arrayBuffer();
    extra = `bytes=${buf.byteLength}`;
    const crypto = await import('node:crypto');
    extra += ` md5=${crypto.createHash('md5').update(Buffer.from(buf)).digest('hex')}`;
  }
  console.log(res.status, path.slice(0, 62), extra);
}
