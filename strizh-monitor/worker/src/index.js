// Worker strizh-monitor: маршрутизатор. Всё состояние и логика — в Durable Object «monitor».
// Приём апдейтов — только long polling getUpdates (webhook для этого токена не используется).
import { Monitor } from './durable.js';
import { verifyInitData } from './telegram.js';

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

    // Подписка из Mini App: initData подписан ключом бота — это и есть проверка.
    if (p === '/api/watch' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body) return json({ ok: false, error: 'bad json' }, 400);
      const v = await verifyInitData(String(body.initData || ''), env.BOT_TOKEN || '');
      if (!v.ok || !v.user || !v.user.id) {
        return json({ ok: false, error: 'not authorized' }, 403);
      }
      const payload = {
        chat_id: String(v.user.id),
        origin: body.origin,
        destination: body.destination,
        origin_name: body.origin_name || null,
        destination_name: body.destination_name || null,
        from: body.from,
        to: body.to,
        mode: body.mode || 'both',
        threshold: body.threshold === undefined ? null : body.threshold,
        max_transfers: body.max_transfers || 1,
      };
      const res = await stub(env).fetch(new Request('https://do/admin/subs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }));
      const data = await res.json().catch(() => ({ ok: false, error: 'bad response' }));
      return json(data, res.ok ? 200 : 400);
    }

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
