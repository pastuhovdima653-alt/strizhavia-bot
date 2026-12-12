/**
 * Мини-реализация KV для тестов (in-memory).
 * Повторяет нужную часть интерфейса Cloudflare KV: get/put/delete/list.
 */

export function memoryKV(initial = {}) {
  const map = new Map(Object.entries(initial));

  return {
    async get(key, type = 'text') {
      if (!map.has(key)) return null;
      const raw = map.get(key);
      if (type === 'json') {
        try { return JSON.parse(raw); } catch (err) { return null; }
      }
      return raw;
    },
    async put(key, value) {
      map.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix = '', cursor, limit = 1000 } = {}) {
      const names = [...map.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? names.findIndex((n) => n > cursor) : 0;
      const slice = names.slice(start, start + limit);
      const last = slice[slice.length - 1];
      const complete = start + limit >= names.length;
      return {
        keys: slice.map((name) => ({ name })),
        list_complete: complete,
        cursor: complete ? undefined : last,
      };
    },
    _map: map,
  };
}

export function testEnv(extra = {}) {
  return {
    PODELIS: memoryKV(),
    DEMO_MODE: '1',
    BOT_TOKEN: '',
    ...extra,
  };
}
