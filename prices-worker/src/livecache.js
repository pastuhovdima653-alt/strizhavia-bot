/**
 * Малый кеш живых ответов источника в памяти инстанса Worker.
 *
 * Нужен, когда Cloudflare KV недоступен (дневной лимит list/put):
 * API и графики всё равно должны отвечать, а источник нельзя дёргать
 * на каждый запрос. TTL — 5 минут, как в резервном пути strizh-monitor.
 */

const TTL_MS = 5 * 60 * 1000;
const cache = new Map();

/**
 * @param {string} key ключ запроса
 * @param {() => Promise<any>} fn функция, которая делает запрос
 */
export async function memo(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function resetLiveCache() {
  cache.clear();
}
