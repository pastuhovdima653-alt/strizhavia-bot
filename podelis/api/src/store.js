/**
 * Слой хранения: KV-обёртка с журналом аудита, идемпотентностью
 * и защитой от конкурентных записей (разделы 20, 29 ТЗ).
 *
 * KV в Cloudflare — консистентное хранилище без транзакций, поэтому
 * конкурентные записи защищаются:
 *   1) идемпотентностью по ключу операции (повторный запрос не дублирует);
 *   2) оптимистичной блокировкой по версии записи (retry с перечитыванием);
 *   3) монотонными номерами (sequence), выдаваемыми через счётчик.
 *
 * При миграции на PostgreSQL этот модуль заменяется на репозиторий
 * с теми же методами — прикладной код не меняется.
 */

import { key, NS, AUDIT_ACTIONS, ROLES } from './schema.js';

const KV = 'PODELIS';
// Второе пространство — резерв под v2, если нет Durable Object.
const KV_V2 = 'PODELIS2';
// Durable Object — основное хранилище v2: у free-плана Cloudflare KV дневной
// лимит записей (1000/сутки на пространство) демо-пространством PODELIS
// уже исчерпан. У Durable Object лимит считается по запросам, а не по
// записям, поэтому рабочие данные v2 живут в нём.
const DO = 'MASTER_DO';

function doStub(env) {
  if (!env || !env[DO]) return null;
  try {
    return env[DO].get(env[DO].idFromName('master-v2'));
  } catch (err) {
    console.warn('master do binding failed:', err && err.message ? err.message : err);
    return null;
  }
}

function bucket(env, v2) {
  if (!env) return null;
  if (v2 && env[KV_V2]) return env[KV_V2];
  return env[KV] || null;
}

/* ---------- низкоуровневый доступ ---------- */

export async function kvGet(env, k, type = 'json') {
  const stub = doStub(env);
  if (stub) {
    try {
      const res = await stub.fetch(`https://do/kv?key=${encodeURIComponent(k)}`);
      const text = await res.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { j = null; }
      if (j && j.ok) return j.value === undefined ? null : j.value;
      console.warn('master do get rejected', k, 'status', res.status, text.slice(0, 200));
    } catch (err) {
      console.warn('master do get failed', k, err && err.message ? err.message : err);
    }
  }
  const ns = bucket(env, true);
  if (!ns) return null;
  try {
    return await ns.get(k, type);
  } catch (err) {
    console.warn('kv get failed', k, err && err.message);
    return null;
  }
}

export async function kvPut(env, k, value) {
  const stub = doStub(env);
  if (stub) {
    try {
      const res = await stub.fetch(`https://do/kv?key=${encodeURIComponent(k)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      const text = await res.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { j = null; }
      if (j && j.ok) return true;
      console.warn('master do put rejected', k, 'status', res.status, text.slice(0, 200));
    } catch (err) {
      console.warn('master do put failed', k, err && err.message ? err.message : err);
    }
  }
  const ns = bucket(env, true);
  if (!ns) return false;
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    await ns.put(k, raw);
    return true;
  } catch (err) {
    console.warn('kv put failed', k, err && err.message);
    return false;
  }
}

export async function kvDelete(env, k) {
  const stub = doStub(env);
  if (stub) {
    try {
      await stub.fetch(`https://do/kv?key=${encodeURIComponent(k)}`, { method: 'DELETE' });
      return true;
    } catch (err) {
      console.warn('master do delete failed', k, err && err.message ? err.message : err);
    }
  }
  const ns = bucket(env, true);
  if (!ns) return false;
  try {
    await ns.delete(k);
    return true;
  } catch (err) {
    return false;
  }
}

export async function kvList(env, prefix) {
  const stub = doStub(env);
  if (stub) {
    try {
      const res = await stub.fetch(`https://do/list?prefix=${encodeURIComponent(prefix)}`);
      const j = await res.json();
      if (j && j.ok && Array.isArray(j.keys)) return j.keys;
    } catch (err) {
      console.warn('master do list failed', prefix, err && err.message ? err.message : err);
    }
  }
  const ns = bucket(env, true);
  if (!ns) return [];
  try {
    const out = [];
    let cursor;
    do {
      const page = await ns.list({ prefix, cursor, limit: 1000 });
      out.push(...page.keys.map((x) => x.name));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return out;
  } catch (err) {
    console.warn('kv list failed', prefix, err && err.message);
    return [];
  }
}

/* ---------- идемпотентность ---------- */

/**
 * Проверка и установка маркера идемпотентности.
 * @returns {Promise<boolean>} true — операция уже выполнялась (повтор).
 */
export async function claimIdempotency(env, scope, k, ttlSeconds = 86400) {
  if (!env || (!env[DO] && !env[KV])) return false;
  const kk = key.idem(scope, k);
  const existing = await kvGet(env, kk, 'json');
  if (existing) return true;
  await kvPut(env, kk, { at: new Date().toISOString(), ttl: ttlSeconds });
  return false;
}

/* ---------- оптимистичная блокировка ---------- */

/**
 * Обновление записи с проверкой версии. Повторяет попытку при конфликте.
 * @param {object} env
 * @param {string} k — ключ записи
 * @param {Function} mutator — (record|null) => record | null (null — не писать)
 * @param {number} attempts
 */
export async function updateWithVersion(env, k, mutator, attempts = 5) {
  for (let i = 0; i < attempts; i += 1) {
    const current = await kvGet(env, k, 'json');
    const version = (current && current.__v) || 0;
    const next = mutator(current ? { ...current } : null);
    if (next === null || next === undefined) return null;
    next.__v = version + 1;
    next.__updated_at = new Date().toISOString();
    const ok = await kvPut(env, k, next);
    if (ok) {
      // Повторная проверка: если версия уже была увеличена параллельно —
      // перечитываем и пробуем снова (оптимистичная блокировка).
      const check = await kvGet(env, k, 'json');
      if (check && check.__v === next.__v) return next;
      continue;
    }
  }
  return null;
}

/* ---------- монотонные номера ---------- */

/**
 * Выдаёт следующий монотонный номер в последовательности.
 * Номера не переиспользуются и растут, их можно сравнивать.
 */
export async function nextSequence(env, name) {
  const kk = `${NS.LOCK}:seq:${name}`;
  for (let i = 0; i < 5; i += 1) {
    const cur = (await kvGet(env, kk, 'json')) || { n: 0 };
    const n = (cur.n || 0) + 1;
    const ok = await kvPut(env, kk, { n });
    if (ok) {
      const check = await kvGet(env, kk, 'json');
      if (check && check.n === n) return n;
    }
  }
  return Date.now();
}

/* ---------- журнал аудита ---------- */

/**
 * Журнал аудита пишется одним ключом на день: `audit:day:YYYY-MM-DD`.
 * Так расход записей KV в 1000/сутки (лимит free-плана) расходуется
 * в 1 запись на событие вместо 1 записи + отдельных ключей.
 */
export async function audit(env, action, actor, details = {}) {
  const entry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    action,
    action_label: AUDIT_ACTIONS[action] || action,
    actor_id: actor && actor.id ? actor.id : 'system',
    actor_roles: actor && actor.roles ? actor.roles : [],
    details,
  };
  const day = entry.at.slice(0, 10);
  const kk = `${NS.AUDIT}:day:${day}`;
  const rec = (await kvGet(env, kk, 'json')) || { day, entries: [] };
  rec.entries = (rec.entries || []).concat([entry]);
  if (rec.entries.length > 500) rec.entries = rec.entries.slice(-500);
  rec.updated_at = entry.at;
  await kvPut(env, kk, rec);
  return entry;
}

export async function readAudit(env, limit = 100) {
  const names = await kvList(env, `${NS.AUDIT}:day:`);
  const entries = [];
  for (const n of names) {
    const rec = await kvGet(env, n, 'json');
    if (rec && Array.isArray(rec.entries)) entries.push(...rec.entries);
  }
  entries.sort((a, b) => (a.at < b.at ? 1 : -1));
  return entries.slice(-limit);
}

/* ---------- роли ---------- */

export async function rolesOf(env, userId) {
  const rec = await kvGet(env, key.roles(userId), 'json');
  return rec && Array.isArray(rec.roles) ? rec.roles : ['user'];
}

export async function grantRole(env, userId, role) {
  const rec = (await kvGet(env, key.roles(userId), 'json')) || { user_id: userId, roles: ['user'] };
  if (!rec.roles.includes(role)) rec.roles.push(role);
  rec.updated_at = new Date().toISOString();
  await kvPut(env, key.roles(userId), rec);
  return rec.roles;
}

export async function revokeRole(env, userId, role) {
  const rec = (await kvGet(env, key.roles(userId), 'json')) || { user_id: userId, roles: ['user'] };
  rec.roles = rec.roles.filter((r) => r !== role);
  if (!rec.roles.length) rec.roles = ['user'];
  rec.updated_at = new Date().toISOString();
  await kvPut(env, key.roles(userId), rec);
  return rec.roles;
}

export function hasRight(roles, right) {
  for (const r of roles || []) {
    const def = ROLES[r];
    if (!def) continue;
    if (def.rights.includes('*') || def.rights.includes(right)) return true;
  }
  return false;
}

/** Права всех ролей пользователя (плоский список). */
export function rightsOf(roles) {
  const out = new Set();
  for (const r of roles || []) {
    const def = ROLES[r];
    if (!def) continue;
    for (const right of def.rights) {
      if (right === '*') return ['*'];
      out.add(right);
    }
  }
  return [...out];
}

export { NS };
