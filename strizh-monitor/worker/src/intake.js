// Приём апдейтов: только getUpdates (long polling). setWebhook/deleteWebhook для этого токена НЕ используются.
import { handleUpdate } from './bot.js';
import { kvGet, kvPut } from './kv.js';

const OFFSET_KEY = 'telegram_offset';

/** Один проход long polling: забрать апдейты и обработать. */
export async function pollOnce(env, { timeout = 0 } = {}) {
  const token = env.BOT_TOKEN;
  if (!token) return { skipped: 'no_token' };
  const offset = (await kvGet(env, OFFSET_KEY)) || 0;
  const url = new URL(`https://api.telegram.org/bot${token}/getUpdates`);
  url.searchParams.set('timeout', String(timeout));
  url.searchParams.set('limit', '20');
  if (offset) url.searchParams.set('offset', String(offset));

  const res = await fetch(url.toString());
  const data = await res.json().catch(() => null);
  if (!data || !data.ok) return { error: `getUpdates: ${JSON.stringify(data)}` };
  const updates = data.result || [];
  if (!updates.length) return { updates: 0 };

  let handled = 0;
  let maxId = offset;
  for (const upd of updates) {
    if (upd.update_id >= maxId) maxId = upd.update_id + 1;
    try {
      await handleUpdate(upd, env);
      handled += 1;
    } catch (err) {
      console.error('update failed', upd.update_id, String((err && err.message) || err));
    }
  }
  // Сдвиг offset сохраняем только когда реально пришли апдейты — экономим записи KV.
  await kvPut(env, OFFSET_KEY, maxId);
  return { updates: updates.length, handled, offset: maxId };
}
