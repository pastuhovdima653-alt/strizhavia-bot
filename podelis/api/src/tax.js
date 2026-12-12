/**
 * Демо-налоговый калькулятор (раздел 22 ТЗ).
 *
 * Это ДЕМОНСТРАЦИОННЫЙ калькулятор, а не налоговый консультант:
 * ставки версионированы, у каждой — дата действия, источник и статус
 * юридической проверки. Ставки по умолчанию имеют статус
 * "juridical_check: pending" — они не являются юридической рекомендацией.
 *
 * Раздел 22 в полном объёме (все виды налогов) отложен по решению Димы
 * от 12.12.2026: здесь базовый набор — УСН, страховые взносы, НДФЛ,
 * налог на прибыль, налог на рекламу, благотворительные расходы.
 */

import { kvGet, kvPut } from './store.js';

/** Версии ставок. Ставки с пометкой pending — требуют юридической проверки. */
export const TAX_VERSIONS = {
  '2026-12-demo-v1': {
    id: '2026-12-demo-v1',
    created_at: '2026-12-12T00:00:00Z',
    label: 'Демо-ставки на декабрь 2026',
    source: 'Демонстрационный набор ставок. Не является юридическим источником.',
    juridical_check: 'pending',
    valid_from: '2026-01-01',
    valid_to: '2026-12-31',
    rates: {
      usn_6: { title: 'УСН «доходы» 6%', percent: 6, region_allowance: false, note: 'Региональная льгота возможна, в демо не применена.' },
      usn_15: { title: 'УСН «доходы минус расходы» 15%', percent: 15, region_allowance: false },
      usn_minimum: { title: 'Минимальный налог при УСН 15%', percent: 0, fixed_minor: 750000, note: '0,75% от доходов, но не менее 7 500 ₽ в год.' },
      contribution_self: { title: 'Взносы ИП «за себя»', fixed_minor_year: 496100, note: 'Фиксированный взнос, база 2026.' },
      contribution_employee: { title: 'Страховые взносы за сотрудника', percent: 30, note: 'Совокупный тариф до предельной базы.' },
      ndfl_13: { title: 'НДФЛ', percent: 13 },
      ndfl_15: { title: 'НДФЛ с повышенной ставкой', percent: 15 },
      profit_tax_20: { title: 'Налог на прибыль', percent: 20, note: 'Демо-ставка, общая для организации.' },
      vat_20: { title: 'НДС', percent: 20, note: 'В демо-режиме НДС не начисляется: реальных платежей нет.' },
      ad_tax_1: { title: 'Налог на рекламу (доля выручки)', percent: 1 },
      charity_limit_10: { title: 'Предел благотворительных расходов (10% выручки)', percent: 10 },
      prize_tax_13: { title: 'Налог на приз', percent: 13, note: 'Применяется к денежным призам; в demo-no-prize-v1 призов нет.' },
    },
  },
};

export const CURRENT_TAX_VERSION = '2026-12-demo-v1';

export async function getTaxVersion(env, version = CURRENT_TAX_VERSION) {
  const stored = await kvGet(env, `tax:${version}`, 'json');
  if (stored) return stored;
  const def = TAX_VERSIONS[version];
  if (!def) return null;
  await kvPut(env, `tax:${version}`, def);
  return def;
}

export async function listTaxVersions(env) {
  return Object.values(TAX_VERSIONS).map((v) => ({
    id: v.id,
    label: v.label,
    valid_from: v.valid_from,
    valid_to: v.valid_to,
    juridical_check: v.juridical_check,
    source: v.source,
  }));
}

/**
 * Расчёт налогов по декларации за период (в копейках).
 * @param {object} input { income_minor, expenses_minor, employees, months, usn_rate }
 */
export async function calculate(env, input, actor) {
  const version = await getTaxVersion(env, input.version || CURRENT_TAX_VERSION);
  if (!version) throw new Error('bad_tax_version');
  const r = version.rates;

  const income = Math.max(0, Math.trunc(Number(input.income_minor) || 0));
  const expenses = Math.max(0, Math.trunc(Number(input.expenses_minor) || 0));
  const months = Math.min(12, Math.max(1, Math.trunc(Number(input.months) || 12)));
  const employees = Math.max(0, Math.trunc(Number(input.employees) || 0));

  const usnRate = input.usn_rate === 15 ? 15 : 6;
  const usnBase = usnRate === 6 ? income : Math.max(0, income - expenses);
  const usn = Math.round((usnBase * r[`usn_${usnRate}`].percent) / 100);

  const minTaxCandidate = Math.round((income * r.usn_minimum.percent) / 100);
  const minTax = Math.max(r.usn_minimum.fixed_minor, minTaxCandidate);
  const usnPayable = usnRate === 15 ? Math.max(usn, minTax) : usn;

  const selfContributions = Math.round((r.contribution_self.fixed_minor_year * months) / 12);
  const employeeContributions = Math.round(((income * r.contribution_employee.percent) / 100) * (employees > 0 ? 1 : 0));
  const totalContributions = selfContributions + employeeContributions;

  const charityExpenses = Math.max(0, Math.trunc(Number(input.charity_expenses_minor) || 0));
  const charityLimit = Math.round((income * r.charity_limit_10.percent) / 100);

  const adIncome = Math.max(0, Math.trunc(Number(input.ad_income_minor) || 0));
  const adTax = Math.round((adIncome * r.ad_tax_1.percent) / 100);

  const ndfl = Math.round((income * r.ndfl_13.percent) / 100);
  const profitTax = Math.round((Math.max(0, income - expenses) * r.profit_tax_20.percent) / 100);

  return {
    version: version.id,
    version_label: version.label,
    juridical_check: version.juridical_check,
    source: version.source,
    valid_from: version.valid_from,
    valid_to: version.valid_to,
    disclaimer: 'Демо-расчёт. Ставки имеют статус юридической проверки «pending» и не являются налоговой рекомендацией.',
    input: { income_minor: income, expenses_minor: expenses, months, employees, usn_rate: usnRate },
    lines: [
      { code: 'usn', title: `УСН ${usnRate}%`, base_minor: usnBase, amount_minor: usnPayable },
      { code: 'contributions', title: 'Страховые взносы', base_minor: income, amount_minor: totalContributions },
      { code: 'ndfl', title: 'НДФЛ (демо)', base_minor: income, amount_minor: ndfl },
      { code: 'profit_tax', title: 'Налог на прибыль (демо)', base_minor: Math.max(0, income - expenses), amount_minor: profitTax },
      { code: 'ad_tax', title: 'Налог на рекламу', base_minor: adIncome, amount_minor: adTax },
      { code: 'charity', title: 'Благотворительные расходы (в пределах 10%)', base_minor: charityLimit, amount_minor: charityExpenses, note: charityExpenses > charityLimit ? 'Превышен лимит 10% выручки.' : 'В пределах лимита.' },
      { code: 'prize_tax', title: 'Налог на приз', base_minor: 0, amount_minor: 0, note: 'В режиме demo-no-prize-v1 денежных призов нет.' },
    ],
    totals: {
      usn_minor: usnPayable,
      contributions_minor: totalContributions,
      ndfl_minor: ndfl,
      profit_tax_minor: profitTax,
      ad_tax_minor: adTax,
      payable_minor: usnPayable + ndfl + profitTax + adTax,
    },
    calculated_at: new Date().toISOString(),
    calculated_by: actor && actor.id ? actor.id : 'system',
  };
}
