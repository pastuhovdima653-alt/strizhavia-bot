// Durable Object: держит состояние подписок и выполняет всю логику.
// Worker — тонкий маршрутизатор: /webhook, /admin/*, cron → сюда.
import { initDb, makeKvAdapter } from './state.js';
import { pollOnce } from './intake.js';
import { runChecks } from './checker.js';
import { createSubscription } from './subs.js';
import { listSubs, getSub, saveSub, deleteSub, kvGet, kvPut } from './kv.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

// Замок на весь Durable Object: cron, ручная проверка и long polling не должны
// работать одновременно (иначе возможны дубли и гонки по состоянию).
let queue = Promise.resolve();

function exclusive(fn) {
  const prev = queue;
  let release;
  const next = new Promise((r) => { release = r; });
  queue = prev.then(() => next);
  return prev.then(async () => {
    try {
      return await fn();
    } finally {
      release();
    }
  });
}

export class Monitor {
  constructor(state, env) {
    this.state = state;
    this.env = { ...env, MONITOR: makeKvAdapter(state) };
    this.ready = initDb(state);
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/health') {
      return json({ ok: true, service: 'strizh-monitor', time: new Date().toISOString() });
    }

    if (p === '/tick' && request.method === 'POST') {
      return exclusive(async () => {
        const poll = await pollOnce(this.env, { timeout: 0 });
        const checks = await runChecks(this.env, { force: false });
        return json({ ok: true, poll, checks });
      });
    }

    if (p === '/admin/poll' && request.method === 'POST') {
      return exclusive(async () => json({ ok: true, result: await pollOnce(this.env, { timeout: 0 }) }));
    }

    if (p === '/admin/check' && request.method === 'POST') {
      return exclusive(async () => json({ ok: true, result: await runChecks(this.env, { force: true }) }));
    }

    if (p === '/admin/subs' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      try {
        return json({ ok: true, sub: await createSubscription(this.env, body) });
      } catch (err) {
        return json({ ok: false, error: String((err && err.message) || err) }, 400);
      }
    }

    const m = p.match(/^\/admin\/subs\/([\w-]+)$/);
    if (m && request.method === 'PATCH') {
      const body = await request.json().catch(() => ({}));
      const cur = await getSub(this.env, m[1]);
      if (!cur) return json({ ok: false, error: 'not found' }, 404);
      const next = { ...cur };
      for (const k of ['enabled', 'interval_min', 'threshold', 'from', 'to', 'mode', 'max_transfers']) {
        if (k in body) next[k] = body[k];
      }
      await saveSub(this.env, next);
      return json({ ok: true, sub: next });
    }

    if (m && request.method === 'DELETE') {
      await deleteSub(this.env, m[1]);
      return json({ ok: true });
    }

    if (p === '/admin/subs' && request.method === 'GET') {
      return json({ ok: true, subs: await listSubs(this.env) });
    }

    if (p === '/admin/feedback' && request.method === 'GET') {
      const queue = (await kvGet(this.env, 'feedback:queue')) || [];
      return json({ ok: true, count: queue.length, feedback: queue });
    }

    if (p === '/admin/feedback' && request.method === 'DELETE') {
      await kvPut(this.env, 'feedback:queue', []);
      return json({ ok: true, cleared: true });
    }

    return json({ ok: false, error: 'not found' }, 404);
  }
}
