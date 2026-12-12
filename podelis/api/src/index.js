/**
 * «Поделись рублём» — API для Telegram Mini App.
 *
 * Cloudflare Worker (podelis-api) + KV (PODELIS).
 *   GET /api/health      — статус сервиса
 *   GET /api/state       — все демо-данные одним запросом
 *   GET /api/pots?city=  — копилки
 *   GET /api/tasks?city=  — задания недели («День добрых дел»)
 *   GET /api/giveaways?city= — розыгрыши
 *   GET /api/report      — отчётность (тестовый режим)
 *   GET /api/cities      — города и регионы
 *
 * Платёжных интеграций нет, приём платежей не выполняется.
 */

import { buildData } from './data.js';

const KV_KEY = 'demo:state:v1';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

async function loadState(env) {
  if (!env.PODELIS) return buildData();
  const raw = await env.PODELIS.get(KV_KEY, 'json');
  if (raw) return raw;
  const fresh = buildData();
  try {
    await env.PODELIS.put(KV_KEY, JSON.stringify(fresh));
  } catch (err) {
    // Дневной лимит записей KV может быть исчерпан: отдаём демо-данные без записи.
    console.warn('KV put failed:', err && err.message ? err.message : err);
  }
  return fresh;
}

function byCity(list, city) {
  if (!city) return list;
  return list.filter((item) => item.city === city);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== 'GET') {
      return json({ ok: false, error: 'method_not_allowed' }, 405);
    }

    try {
      if (path === '/' || path === '/api') {
        return json({ ok: true, service: 'podelis-api', docs: '/api/health' });
      }
      if (path === '/api/health') {
        return json({
          ok: true,
          service: 'podelis-api',
          demo: true,
          kv: !!env.PODELIS,
          now: new Date().toISOString(),
        });
      }

      const state = await loadState(env);
      const city = url.searchParams.get('city') || '';

      if (path === '/api/state') {
        return json({ ok: true, ...state });
      }
      if (path === '/api/pots') {
        return json({ ok: true, pots: byCity(state.pots, city) });
      }
      if (path === '/api/tasks') {
        return json({ ok: true, tasks: byCity(state.tasks, city) });
      }
      if (path === '/api/giveaways') {
        return json({ ok: true, giveaways: byCity(state.giveaways, city) });
      }
      if (path === '/api/report') {
        return json({ ok: true, report: state.report });
      }
      if (path === '/api/cities') {
        return json({ ok: true, cities: state.cities });
      }
      return json({ ok: false, error: 'not_found', path }, 404);
    } catch (err) {
      return json({ ok: false, error: 'internal', message: String(err && err.message ? err.message : err) }, 500);
    }
  },
};
