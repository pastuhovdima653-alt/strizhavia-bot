// Worker strizh-monitor: маршрутизатор. Всё состояние и логика — в Durable Object «monitor».
// Приём апдейтов — только long polling getUpdates (webhook для этого токена не используется).
import { Monitor } from './durable.js';

export { Monitor };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

function stub(env) {
  return env.MONITOR_DO.get(env.MONITOR_DO.idFromName('monitor'));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/health') {
      return json({ ok: true, service: 'strizh-monitor', time: new Date().toISOString() });
    }

    if (!env.MONITOR_DO) return json({ ok: false, error: 'no durable object binding' }, 500);

    const secret = url.searchParams.get('secret');
    if (secret && secret === env.ADMIN_SECRET) {
      return stub(env).fetch(request);
    }
    if (p.startsWith('/admin/')) return json({ ok: false, error: 'forbidden' }, 403);

    return stub(env).fetch(request);
  },

  async scheduled(event, env, ctx) {
    if (!env.MONITOR_DO) return;
    const id = env.MONITOR_DO.idFromName('monitor');
    ctx.waitUntil(env.MONITOR_DO.get(id).fetch('https://do/tick', { method: 'POST' }));
  },
};
