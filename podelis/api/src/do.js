/**
 * Durable Object хранилище игрового слоя «Поделись рублём».
 *
 * Нужно потому, что у бесплатного тарифа Cloudflare дневной лимит записей KV
 * (1000/сутки) может исчерпаться — игровой слой не должен зависеть от этого.
 * DO хранит те же пары ключ→значение, что и KV, поэтому логика не меняется.
 *
 * Интерфейс совпадает с KV-частью GameStore:
 *   GET  /store?key=...   → { ok, value }
 *   PUT  /store?key=...   (body: { value }) → { ok: true }
 */

export class GameDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const key = url.searchParams.get('key');
    if (!key) {
      return new Response(JSON.stringify({ ok: false, error: 'no_key' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    }
    try {
      if (request.method === 'GET') {
        const value = await this.state.storage.get(key);
        return new Response(
          JSON.stringify({ ok: true, value: value === undefined ? null : value }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (request.method === 'PUT' || request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        await this.state.storage.put(key, body.value);
        return new Response(JSON.stringify({ ok: true }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: 'method' }), {
        status: 405,
        headers: { 'content-type': 'application/json' },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: 'do_error', message: String(err && err.message ? err.message : err) }),
        { status: 500, headers: { 'content-type': 'application/json' } },
      );
    }
  }
}
