/**
 * Админ-система (раздел 24 ТЗ): роли, разграничение прав, журнал аудита,
 * активация городов, управление режимами.
 *
 * Все проверки прав выполняются на сервере. Клиент не может объявить себя
 * администратором: права выводятся из роли, хранящейся в KV.
 */

import { ROLES, RIGHT_DESCRIPTIONS, MODES, DEFAULT_MODE, key } from './schema.js';
import { kvGet, kvPut, kvList, audit, grantRole, revokeRole, rolesOf, readAudit, hasRight, rightsOf } from './store.js';

/** Проверка права. */
export function can(actor, right) {
  if (!actor) return false;
  return hasRight(actor.roles, right);
}

/** Список ролей с описанием прав — для админ-панели. */
export function rolesCatalog() {
  return Object.values(ROLES).map((r) => ({
    id: r.id,
    label: r.label,
    description: r.description,
    rights: r.rights,
    rights_label: r.rights.map((x) => (x === '*' ? 'Все права' : RIGHT_DESCRIPTIONS[x] || x)),
  }));
}

/* ------------------------------------------------------------------ */
/* Активация городов                                                     */
/* ------------------------------------------------------------------ */

/**
 * Активация города (раздел 5 ТЗ): город становится доступен в интерфейсе.
 */
export async function activateCity(env, cityId, active, actor, extra = {}) {
  if (!can(actor, 'geo.manage')) throw new Error('forbidden');
  const rec = {
    city_id: cityId,
    active: !!active,
    activated_at: active ? new Date().toISOString() : null,
    activated_by: actor.id,
    ...extra,
  };
  await kvPut(env, key.city(cityId), rec);
  await audit(env, 'city_activated', actor, { city_id: cityId, active: rec.active });
  return rec;
}

export async function isCityActive(env, cityId) {
  const rec = await kvGet(env, key.city(cityId), 'json');
  return rec ? !!rec.active : false;
}

export async function listActiveCities(env) {
  const names = await kvList(env, 'g:city:');
  const out = [];
  for (const n of names) {
    const rec = await kvGet(env, n, 'json');
    if (rec && rec.active) out.push(rec);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Режимы                                                                */
/* ------------------------------------------------------------------ */

/**
 * Текущий режим работы. Публичные и финансовые режимы по умолчанию выключены
 * и включаются только на сервере (разделы 30, 33 ТЗ).
 */
export async function currentMode(env) {
  const rec = await kvGet(env, 'meta:mode', 'json');
  const mode = (rec && rec.mode) || DEFAULT_MODE;
  const def = MODES[mode] || MODES[DEFAULT_MODE];
  return { mode, ...def, financial_enabled: !!def.financial, public_enabled: !!def.public };
}

/**
 * Включение режима. Только владелец. Финансовые режимы требуют
 * отдельного решения владельца и юридического согласования (раздел 33 ТЗ),
 * поэтому по умолчанию запрещены.
 */
export async function setMode(env, mode, actor, confirmFinancial = false) {
  if (!can(actor, '*')) throw new Error('forbidden');
  const def = MODES[mode];
  if (!def) throw new Error('bad_mode');
  if (def.financial && !confirmFinancial) {
    throw new Error('financial_mode_requires_owner_confirmation');
  }
  await kvPut(env, 'meta:mode', { mode, at: new Date().toISOString(), by: actor.id });
  await audit(env, 'mode_changed', actor, { mode, financial: def.financial });
  return { mode, ...def };
}

/* ------------------------------------------------------------------ */
/* Роли                                                                  */
/* ------------------------------------------------------------------ */

export async function setRoles(env, userId, roles, actor) {
  if (!can(actor, '*')) throw new Error('forbidden');
  const valid = roles.filter((r) => ROLES[r]);
  const rec = { user_id: userId, roles: ['user', ...valid.filter((r) => r !== 'user')], updated_at: new Date().toISOString() };
  await kvPut(env, key.roles(userId), rec);
  await audit(env, 'role_granted', actor, { user_id: userId, roles: rec.roles });
  return rec;
}

export { grantRole, revokeRole, rolesOf, rightsOf, readAudit };

/** Свод для админ-панели. */
export async function adminOverview(env) {
  const cities = await listActiveCities(env);
  const mode = await currentMode(env);
  const auditEntries = await readAudit(env, 50);
  return {
    mode,
    active_cities: cities,
    roles_catalog: rolesCatalog(),
    audit: auditEntries,
    rights: rightsOf(['owner']),
    generated_at: new Date().toISOString(),
  };
}
