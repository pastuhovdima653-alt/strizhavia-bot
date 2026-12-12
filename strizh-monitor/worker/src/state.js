// Хранилище состояния в Durable Object (SQLite).
// Причина: KV на бесплатном плане исчерпал лимит записей (1000/сутки) — состояние монитора туда не годится.
// Одна запись на подписку, плюс служебные ключи.
//
// API: ctx.storage.sql.exec(sql, ...bindings) → { results, success, meta }.

const FS = 'fs:';
const INDEX = 'idx:subs';

export async function initDb(state) {
  await state.storage.sql.exec(
    'CREATE TABLE IF NOT EXISTS subs (id TEXT PRIMARY KEY, chat_id TEXT, data TEXT NOT NULL)',
  );
  await state.storage.sql.exec(
    'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
  );
}

export function newId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function rows(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.results)) return res.results;
  // Локальный miniflare отдаёт курсор с toArray()
  if (typeof res.toArray === 'function') {
    try {
      const arr = res.toArray();
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Адаптер с интерфейсом Workers KV (get/put/delete/list) поверх SQL-таблицы kv,
 * чтобы существующий код (kv.js) работал без переписывания.
 */
export function makeKvAdapter(state) {
  const exec = (sql, ...bindings) => state.storage.sql.exec(sql, ...bindings);
  return {
    async get(key, type) {
      const res = await exec('SELECT v FROM kv WHERE k = ?', key);
      const r = rows(res);
      if (!r.length) return null;
      const raw = r[0].v;
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    async put(key, value) {
      const v = typeof value === 'string' ? value : JSON.stringify(value);
      await exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', key, v);
    },
    async delete(key) {
      await exec('DELETE FROM kv WHERE k = ?', key);
    },
    async list({ prefix = '' } = {}) {
      const res = await exec('SELECT k FROM kv WHERE k LIKE ?', `${prefix}%`);
      return { keys: rows(res).map((r) => ({ name: r.k })) };
    },
  };
}

/** Прямой доступ к таблицам подписок (используется в сервисных хуках и тестах). */
export function makeSubStore(state) {
  const exec = (sql, ...bindings) => state.storage.sql.exec(sql, ...bindings);
  return {
    async list() {
      const res = await exec('SELECT data FROM subs');
      return rows(res).map((r) => JSON.parse(r.data));
    },
    async get(id) {
      const res = await exec('SELECT data FROM subs WHERE id = ?', id);
      const r = rows(res);
      return r.length ? JSON.parse(r[0].data) : null;
    },
    async save(sub) {
      await exec(
        'INSERT INTO subs (id, chat_id, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET chat_id = excluded.chat_id, data = excluded.data',
        sub.id, String(sub.chat_id), JSON.stringify(sub),
      );
      const idx = await this.index();
      if (!idx.includes(sub.id)) {
        idx.push(sub.id);
        await this.setIndex(idx);
      }
    },
    async remove(id) {
      const res = await exec('SELECT id FROM subs WHERE id = ?', id);
      if (!rows(res).length) return false;
      await exec('DELETE FROM subs WHERE id = ?', id);
      const idx = await this.index();
      const next = idx.filter((x) => x !== id);
      if (next.length !== idx.length) await this.setIndex(next);
      return true;
    },
    async ofUser(chatId) {
      const res = await exec('SELECT data FROM subs WHERE chat_id = ?', String(chatId));
      return rows(res).map((r) => JSON.parse(r.data));
    },
    async index() {
      const res = await exec('SELECT v FROM kv WHERE k = ?', INDEX);
      const r = rows(res);
      return r.length ? JSON.parse(r[0].v) : [];
    },
    async setIndex(ids) {
      await exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', INDEX, JSON.stringify(ids));
    },
    async getFs(chatId) {
      const res = await exec('SELECT v FROM kv WHERE k = ?', FS + chatId);
      const r = rows(res);
      return r.length ? JSON.parse(r[0].v) : null;
    },
    async setFs(chatId, value) {
      await exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', FS + chatId, JSON.stringify(value));
    },
    async clearFs(chatId) {
      await exec('DELETE FROM kv WHERE k = ?', FS + chatId);
    },
  };
}
