// Слой KV: подписки и состояние. Экономно: одна запись на подписку.
const SUB = 'sub:';
const USER = 'user:';
const FS = 'fs:';
const INDEX = 'idx:subs';

export async function kvGet(env, key, type = 'json') {
  if (!env.MONITOR) return null;
  return env.MONITOR.get(key, type);
}

export async function kvPut(env, key, value) {
  if (!env.MONITOR) return;
  await env.MONITOR.put(key, JSON.stringify(value));
}

export async function listSubs(env) {
  if (!env.MONITOR) return [];
  const { keys } = await env.MONITOR.list({ prefix: SUB });
  const out = [];
  for (const k of keys) {
    const v = await env.MONITOR.get(k.name, 'json');
    if (v) out.push(v);
  }
  return out;
}

export async function getSub(env, id) {
  return kvGet(env, SUB + id);
}

export async function saveSub(env, sub) {
  await kvPut(env, SUB + sub.id, sub);
  const ids = (await kvGet(env, INDEX)) || [];
  if (!ids.includes(sub.id)) {
    ids.push(sub.id);
    await kvPut(env, INDEX, ids);
  }
}

export async function deleteSub(env, id) {
  if (!env.MONITOR) return false;
  await env.MONITOR.delete(SUB + id);
  const ids = (await kvGet(env, INDEX)) || [];
  const next = ids.filter((x) => x !== id);
  if (next.length !== ids.length) await kvPut(env, INDEX, next);
  return true;
}

export async function subsOfUser(env, chatId) {
  const all = await listSubs(env);
  return all.filter((s) => String(s.chat_id) === String(chatId));
}

export async function getFs(env, chatId) {
  return kvGet(env, FS + chatId);
}

export async function setFs(env, chatId, state) {
  await kvPut(env, FS + chatId, state);
}

export async function clearFs(env, chatId) {
  if (env.MONITOR) await env.MONITOR.delete(FS + chatId);
}

export function newId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
