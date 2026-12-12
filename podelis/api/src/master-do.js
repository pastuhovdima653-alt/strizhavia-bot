/**
 * Durable Object хранилище подсистемы v2 (MASTER-ТЗ «Поделись рублём»).
 *
 * Зачем: у бесплатного тарифа Cloudflare KV дневной лимит записей — 1000/сутки
 * на пространство, и демо-пространство PODELIS его уже исчерпало.
 * Durable Object считает запросы, а не записи, поэтому рабочие данные v2
 * (профили, копилки, операции, KOPA, заявки, протоколы, аудит) живут здесь.
 *
 * Интерфейс совпадает с KV-частью store.js:
 *   GET    /kv?key=...        → { ok, value }
 *   PUT    /kv?key=...        body: { value } → { ok: true }
 *   DELETE /kv?key=...        → { ok: true }
 *   GET    /list?prefix=...    → { ok: true, keys: [...] }
 */

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at TEXT NOT NULL)',
];

export class MasterDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.ready = null;
  }

  async init() {
    if (!this.ready) {
      this.ready = (async () => {
        for (const stmt of SCHEMA) await this.state.storage.sql.exec(stmt);
      })();
    }
    return this.ready;
  }

  async getRow(key) {
    await this.init();
    const rows = await this.state.storage.sql.exec(
      'SELECT v FROM kv WHERE k = ?', [key]
    );
    if (!rows || !rows.rows || !rows.rows.length) return null;
    try {
      return JSON.parse(rows.rows[0].v);
    } catch (e) {
      return rows.rows[0].v;
    }
  }

  async putRow(key, value) {
    await this.init();
    const raw = JSON.stringify(value === undefined ? null : value);
    await this.state.storage.sql.exec(
      'INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at',
      [key, raw, new Date().toISOString()]
    );
  }

  async deleteRow(key) {
    await this.init();
    await this.state.storage.sql.exec('DELETE FROM kv WHERE k = ?', [key]);
  }

  async listKeys(prefix) {
    await this.init();
    const p = prefix || '';
    const rows = await this.state.storage.sql.exec(
      'SELECT k FROM kv WHERE k LIKE ? ORDER BY k', [`${p}%`]
    );
    return (rows && rows.rows ? rows.rows : []).map((r) => r.k);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
      status,
      headers: { 'content-type': 'application/json' },
    });

    try {
      if (url.pathname.endsWith('/list')) {
        const keys = await this.listKeys(url.searchParams.get('prefix') || '');
        return json({ ok: true, keys });
      }
      const key = url.searchParams.get('key');
      if (!key) return json({ ok: false, error: 'no_key' }, 400);
      if (request.method === 'GET') {
        const v = await this.getRow(key);
        return json({ ok: true, value: v === undefined ? null : v });
      }
      if (request.method === 'PUT' || request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        await this.putRow(key, body.value === undefined ? null : body.value);
        return json({ ok: true });
      }
      if (request.method === 'DELETE') {
        await this.deleteRow(key);
        return json({ ok: true });
      }
      return json({ ok: false, error: 'method' }, 405);
    } catch (err) {
      return json({
        ok: false,
        error: 'do_error',
        message: String(err && err.message ? err.message : err),
      }, 500);
    }
  }
}
