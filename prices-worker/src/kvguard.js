/**
 * Защита от отказа Cloudflare KV.
 *
 * На бесплатном тарифе у KV есть дневные лимиты на list() и put().
 * Когда они исчерпаны, необработанное исключение превращало ответ в 500 —
 * и ломалось всё: /api/prices, /chart.png, /chart.svg, Mini App.
 *
 * Здесь привязка KV оборачивается в безопасный слой:
 *   — любая ошибка KV не вылетает наружу, а запоминается;
 *   — get() → null, list() → пустой список, put() → «не записалось»;
 *   — вызывающий код видит пустые данные и уходит в ЖИВОЙ источник
 *     (Авиакасса/UniTicket напрямую), как это уже умеет prices-worker.
 *
 * KV после этого — только ускоритель: работает — ускоряет, не работает —
 * API всё равно отвечает живыми данными.
 */

/** Состояние хранилища в рамках одного запроса. */
export function newKvState() {
  return { kv: 'ok', errors: [], degraded: false, raw: null, liveUsed: false };
}

/** Запомнить ошибку KV. */
export function noteKvError(state, err) {
  state.kv = 'unavailable';
  state.degraded = true;
  const msg = String((err && err.message) || err || 'KV error').slice(0, 200);
  if (!state.errors.includes(msg)) state.errors.push(msg);
}

/**
 * Оборачивает env.PRICES в безопасный слой.
 * @param {object|null} raw исходная привязка KV
 * @param {object} state состояние (newKvState())
 */
export function safeKV(raw, state) {
  state.raw = raw || null;
  if (!raw) {
    state.kv = 'unavailable';
    state.degraded = true;
    return {
      get: async () => null,
      put: async () => null,
      list: async () => ({ keys: [], list_complete: true }),
      delete: async () => null,
      unavailable: true,
    };
  }
  return {
    get: async (key, type) => {
      try {
        return await raw.get(key, type);
      } catch (err) {
        noteKvError(state, err);
        return null;
      }
    },
    put: async (key, value, options) => {
      try {
        return await raw.put(key, value, options);
      } catch (err) {
        noteKvError(state, err);
        return null;
      }
    },
    list: async (options) => {
      try {
        const res = await raw.list(options);
        return res && Array.isArray(res.keys) ? res : { keys: [], list_complete: true };
      } catch (err) {
        noteKvError(state, err);
        return { keys: [], list_complete: true };
      }
    },
    delete: async (key) => {
      try {
        return await raw.delete(key);
      } catch (err) {
        noteKvError(state, err);
        return null;
      }
    },
    unavailable: false,
  };
}

/**
 * Проба KV для /api/health.
 *
 * Проверяем через get(), а не list(): на бесплатном тарифе у KV есть
 * отдельный дневной лимит на list(), и каждый вызов list() его съедает.
 * Проба кешируется на 10 минут, чтобы частые health-запросы не жгли лимиты.
 */
let probeCache = { at: 0, ok: false, error: null };
const PROBE_TTL_MS = 10 * 60 * 1000;

export async function probeKV(state) {
  const raw = state.raw;
  if (!raw) {
    state.kv = 'unavailable';
    state.degraded = true;
    return;
  }
  if (Date.now() - probeCache.at < PROBE_TTL_MS) {
    state.kv = probeCache.ok ? 'ok' : 'unavailable';
    state.degraded = !probeCache.ok;
    if (!probeCache.ok && probeCache.error) {
      state.errors.push(probeCache.error);
    }
    return;
  }
  try {
    await raw.get('meta:updated');
    probeCache = { at: Date.now(), ok: true, error: null };
    state.kv = 'ok';
  } catch (err) {
    const msg = String((err && err.message) || err || 'KV error').slice(0, 200);
    probeCache = { at: Date.now(), ok: false, error: msg };
    noteKvError(state, err);
  }
}
