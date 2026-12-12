/**
 * Единая схема данных платформы «Поделись рублём».
 *
 * Схема вынесена в один модуль (раздел 28/32 ТЗ), чтобы её можно было
 * перенести на PostgreSQL + SQLAlchemy/Alembic без правки прикладного кода:
 * сущности описаны декларативно, ключи хранения вынесены в префиксы,
 * денежные величины — целые числа в мин. единицах (копейках), без float.
 *
 * Режимы работы (раздел 30 ТЗ):
 *   LOCAL_DEMO      — всё локально, без сети
 *   TELEGRAM_TEST   — тестовый контур Telegram
 *   REGIONAL_PILOT  — пилот региона
 *   RUSSIA_PUBLIC   — публичный режим (ВЫКЛЮЧЕН по умолчанию)
 *   INTERNATIONAL   — международный (ВЫКЛЮЧЕН по умолчанию)
 *
 * Публичные и финансовые режимы включаются только на сервере.
 */

export const SCHEMA_VERSION = '2.0.0';

export const MODES = {
  LOCAL_DEMO: { id: 'LOCAL_DEMO', label: 'Локальная демо', public: false, financial: false },
  TELEGRAM_TEST: { id: 'TELEGRAM_TEST', label: 'Тест Telegram', public: false, financial: false },
  REGIONAL_PILOT: { id: 'REGIONAL_PILOT', label: 'Пилот региона', public: true, financial: false },
  RUSSIA_PUBLIC: { id: 'RUSSIA_PUBLIC', label: 'Публичный (РФ)', public: true, financial: true },
  INTERNATIONAL: { id: 'INTERNATIONAL', label: 'Международный', public: true, financial: true },
};

/** Текущий режим. Публичный и финансовый — выключены (раздел 30/33 ТЗ). */
export const DEFAULT_MODE = 'TELEGRAM_TEST';

/** Режим призовых мероприятий: до юридической приёмки — без реальных призов. */
export const PRIZE_MODE = 'demo-no-prize-v1';

/* ------------------------------------------------------------------ */
/* Ключи хранения (KV)                                                  */
/* ------------------------------------------------------------------ */

export const NS = {
  USERS: 'u',            // u:<userId>                — профиль пользователя
  ROLES: 'r',            // r:<userId>                — роли и права
  GEO: 'g',              // g:city:<cityId>           — активация города
  POTS: 'p',             // p:pot:<potId>             — копилка
  OPERATIONS: 'op',      // op:<operationId>          — финансовая операция
  AUDIT: 'audit',        // audit:<ts>:<id>           — журнал аудита
  KOPA: 'k',             // k:ledger:<userId>         — журнал KOPA
  KOPA_BAL: 'kb',        // kb:<userId>               — баланс KOPA
  CAMPAIGNS: 'c:campaign',  // c:campaign:<campaignId>   — мероприятие
  TICKETS: 't',          // t:<campaignId>:<userId>   — заявка/номер участника
  HELP: 'h',             // h:<requestId>             — заявка на помощь
  IDEM: 'idem',          // idem:<scope>:<key>        — идемпотентность
  LOCK: 'lock',          // lock:<name>               — оптимистичная блокировка
  DEEDS: 'deed',         // deed:<cityId>             — расписание «Дня добрых дел»
  TAX: 'tax',            // tax:<version>             — ставки налогов
  AD: 'ad',              // ad:<campaignId>           — рекламная кампания
  ARCHIVE: 'archive',    // archive:<collection>      — архив операций
};

export const key = {
  user: (id) => `${NS.USERS}:${id}`,
  roles: (id) => `${NS.ROLES}:${id}`,
  city: (id) => `${NS.GEO}:city:${id}`,
  pot: (id) => `${NS.POTS}:pot:${id}`,
  operation: (id) => `${NS.OPERATIONS}:${id}`,
  audit: (ts, id) => `${NS.AUDIT}:${ts}:${id}`,
  kopaLedger: (id) => `${NS.KOPA}:${id}`,
  kopaBalance: (id) => `${NS.KOPA_BAL}:${id}`,
  campaign: (id) => `${NS.CAMPAIGNS}:${id}`,
  ticket: (campaignId, userId) => `${NS.TICKETS}:${campaignId}:${userId}`,
  help: (id) => `${NS.HELP}:${id}`,
  idem: (scope, k) => `${NS.IDEM}:${scope}:${k}`,
  lock: (name) => `${NS.LOCK}:${name}`,
  deeds: (cityId) => `${NS.DEEDS}:${cityId}`,
  tax: (version) => `${NS.TAX}:${version}`,
  ad: (id) => `${NS.AD}:${id}`,
};

/* ------------------------------------------------------------------ */
/* Денежные величины                                                    */
/* ------------------------------------------------------------------ */

/**
 * Все денежные суммы хранятся целыми числами в мин. единицах (копейках).
 * float в денежных расчётах запрещён (раздел 20 ТЗ).
 */
export const MINOR_UNITS_PER_MAJOR = 100;

export function toMinor(major) {
  const n = Math.trunc(Number(major));
  if (!Number.isFinite(n)) throw new Error('bad_amount');
  return n * MINOR_UNITS_PER_MAJOR;
}

export function fromMinor(minor) {
  return Math.trunc(Number(minor) || 0);
}

/** Формат major из minor без float: 123456 → "1 234,56 ₽" */
export function formatMinor(minor, withSymbol = true) {
  const v = Math.trunc(Number(minor) || 0);
  const neg = v < 0;
  const abs = Math.abs(v);
  const major = Math.floor(abs / MINOR_UNITS_PER_MAJOR);
  const kop = abs % MINOR_UNITS_PER_MAJOR;
  const majorStr = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const text = `${neg ? '−' : ''}${majorStr},${String(kop).padStart(2, '0')}`;
  return withSymbol ? `${text} ₽` : text;
}

/** Валюты платформы. KOPA — виртуальная, без денежной стоимости. */
export const CURRENCIES = {
  RUB: { id: 'RUB', kind: 'fiat', symbol: '₽', minorUnits: 100 },
  KOPA: { id: 'KOPA', kind: 'virtual', symbol: 'КОПА', minorUnits: 1 },
};

/* ------------------------------------------------------------------ */
/* Справочники финансового учёта (раздел 20 ТЗ)                        */
/* ------------------------------------------------------------------ */

/**
 * Типы операций. Значения — машинные, отображаются в UI отдельно.
 * Реальные рубли и демо-суммы разделены полем is_demo.
 */
export const OPERATION_TYPES = {
  donation: { id: 'donation', label: 'Пожертвование', contour: 'charity', sign: 1 },
  demo_donation: { id: 'demo_donation', label: 'Демо-пожертвование', contour: 'demo', sign: 1 },
  ad_income: { id: 'ad_income', label: 'Рекламный доход', contour: 'commercial', sign: 1 },
  sponsor_income: { id: 'sponsor_income', label: 'Спонсорский доход', contour: 'commercial', sign: 1 },
  program_expense: { id: 'program_expense', label: 'Целевой расход', contour: 'charity', sign: -1 },
  gift_expense: { id: 'gift_expense', label: 'Расход на подарки', contour: 'gifts', sign: -1 },
  admin_expense: { id: 'admin_expense', label: 'Административный расход', contour: 'commercial', sign: -1 },
  salary: { id: 'salary', label: 'Зарплата', contour: 'commercial', sign: -1 },
  tax: { id: 'tax', label: 'Налог', contour: 'commercial', sign: -1 },
  contribution_fee: { id: 'contribution_fee', label: 'Страховые взносы', contour: 'commercial', sign: -1 },
  commission: { id: 'commission', label: 'Комиссия эквайринга', contour: 'commercial', sign: -1 },
  refund: { id: 'refund', label: 'Возврат', contour: 'charity', sign: -1 },
  reserve: { id: 'reserve', label: 'Резерв', contour: 'charity', sign: 0 },
  kopa_credit: { id: 'kopa_credit', label: 'Начисление KOPA', contour: 'virtual', sign: 1 },
};

export const OPERATION_STATUSES = ['draft', 'pending', 'confirmed', 'paid', 'cancelled', 'refunded'];

export const POT_KINDS = {
  good: {
    id: 'good',
    label: 'Копилка добра',
    purpose: 'Целевая помощь: программы, заявки на помощь, подтверждённые нужды.',
    separate: true,
  },
  gifts: {
    id: 'gifts',
    label: 'Копилка подарков',
    purpose: 'Финансирование подарков и бесплатных призовых мероприятий.',
    separate: true,
  },
};

/* ------------------------------------------------------------------ */
/* Роли (раздел 24 ТЗ)                                                  */
/* ------------------------------------------------------------------ */

/**
 * Роли и серверные права. Права проверяются на сервере, клиент их не меняет.
 */
export const ROLES = {
  owner: {
    id: 'owner',
    label: 'Владелец',
    rights: ['*'],
    description: 'Полный доступ, включение режимов, назначение ролей.',
  },
  regional_admin: {
    id: 'regional_admin',
    label: 'Главный региональный администратор',
    rights: ['geo.manage', 'program.manage', 'help.decide', 'campaign.manage', 'report.view', 'audit.view'],
    description: 'Управление городами и программами своего региона, решение заявок.',
  },
  city_moderator: {
    id: 'city_moderator',
    label: 'Городской модератор',
    rights: ['campaign.manage', 'help.prepare', 'report.view'],
    description: 'Модерация мероприятий и подготовка заявок города.',
  },
  accountant: {
    id: 'accountant',
    label: 'Бухгалтер',
    rights: ['finance.view', 'finance.record', 'report.view', 'audit.view'],
    description: 'Учёт операций, сверка, отчётность.',
  },
  nko_representative: {
    id: 'nko_representative',
    label: 'Представитель НКО',
    rights: ['program.propose', 'report.view', 'help.prepare'],
    description: 'Заявка на программу, участие в подготовке заявок на помощь.',
  },
  commission_member: {
    id: 'commission_member',
    label: 'Член комиссии',
    rights: ['help.decide', 'help.prepare'],
    description: 'Рассмотрение заявок на помощь по объективным критериям.',
  },
  advertiser: {
    id: 'advertiser',
    label: 'Рекламодатель',
    rights: ['ad.view'],
    description: 'Доступ к своим рекламным кампаниям в демо-режиме.',
  },
  auditor: {
    id: 'auditor',
    label: 'Аудитор',
    rights: ['report.view', 'audit.view', 'finance.view', 'protocol.verify'],
    description: 'Независимая проверка отчётности, протоколов и журналов.',
  },
  user: {
    id: 'user',
    label: 'Пользователь',
    rights: ['profile.edit', 'help.apply', 'campaign.join', 'kopa.view'],
    description: 'Базовый доступ участника.',
  },
};

export const RIGHT_DESCRIPTIONS = {
  'geo.manage': 'Управление городами и регионами',
  'program.manage': 'Управление программами и копилками',
  'program.propose': 'Предложение программы',
  'help.apply': 'Подача заявки на помощь',
  'help.prepare': 'Подготовка заявки на помощь к рассмотрению',
  'help.decide': 'Решение комиссии по заявке',
  'campaign.manage': 'Управление бесплатными мероприятиями',
  'campaign.join': 'Участие в бесплатном мероприятии',
  'finance.view': 'Просмотр финансовой части',
  'finance.record': 'Проведение финансовых операций',
  'report.view': 'Просмотр отчётности',
  'audit.view': 'Просмотр журнала аудита',
  'ad.view': 'Просмотр рекламных кампаний',
  'protocol.verify': 'Независимая проверка протоколов',
  'profile.edit': 'Редактирование профиля',
  'kopa.view': 'Просмотр баланса KOPA',
};

/* ------------------------------------------------------------------ */
/* Бейджи и уровни KOPA                                                 */
/* ------------------------------------------------------------------ */

export const KOPA_BADGES = [
  { id: 'kopa_first_day', title: 'Первый день', desc: 'Первое действие, за которое начислен KOPA', emoji: '🌱' },
  { id: 'kopa_streak_3', title: 'Три дня', desc: 'Три дня активности подряд', emoji: '🔥' },
  { id: 'kopa_streak_7', title: 'Неделя', desc: 'Семь дней активности подряд', emoji: '🏅' },
  { id: 'kopa_tasks_10', title: '10 заданий', desc: 'Десять выполненных заданий', emoji: '🤝' },
  { id: 'kopa_help', title: 'Помощь оказана', desc: 'Демонстрационная помощь соседу', emoji: '💚' },
  { id: 'kopa_campaign', title: 'Участник', desc: 'Участие в бесплатном мероприятии', emoji: '🎟️' },
  { id: 'kopa_community', title: 'Добрый сосед', desc: 'Активность в развитии сообщества', emoji: '🏘️' },
  { id: 'kopa_achievement', title: 'Достижение', desc: 'Достижение в игровом прогрессе', emoji: '⭐' },
];

/** Уровни по накопленному KOPA (не по рублёвому балансу). */
export const KOPA_LEVELS = [0, 100, 300, 700, 1500, 3000, 6000];

export function kopaLevel(balance) {
  let level = 1;
  for (let i = 0; i < KOPA_LEVELS.length; i += 1) {
    if (balance >= KOPA_LEVELS[i]) level = i + 1;
  }
  const current = KOPA_LEVELS[level - 1];
  const next = level < KOPA_LEVELS.length ? KOPA_LEVELS[level] : null;
  const span = next ? next - current : 0;
  const progress = next ? Math.min(100, Math.round(((balance - current) / span) * 100)) : 100;
  return {
    level,
    current,
    next,
    progress,
    toNext: next ? Math.max(0, next - balance) : 0,
  };
}

/** Формы записи в журнал аудита. */
export const AUDIT_ACTIONS = {
  user_registered: 'Регистрация пользователя',
  profile_updated: 'Изменение профиля',
  kopa_credited: 'Начисление KOPA',
  kopa_rejected: 'Отклонение начисления KOPA',
  operation_created: 'Создание финансовой операции',
  operation_confirmed: 'Подтверждение операции',
  operation_refunded: 'Возврат операции',
  pot_contributed: 'Вклад в копилку',
  campaign_created: 'Создание мероприятия',
  campaign_joined: 'Участие в мероприятии',
  campaign_drawn: 'Розыгрыш мероприятия',
  protocol_published: 'Публикация протокола',
  help_applied: 'Подача заявки на помощь',
  help_decided: 'Решение по заявке',
  city_activated: 'Активация города',
  role_granted: 'Назначение роли',
  role_revoked: 'Снятие роли',
  mode_changed: 'Смена режима',
};
