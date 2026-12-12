/**
 * Тест логики пересадок: node scripts/test-connections.mjs
 * Работает с живым Авиакассой (ключ не нужен) и mock-KV.
 */
import { collectConnections } from '../src/connections.js';

function kvMock() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      if (!store.has(key)) return null;
      const v = store.get(key);
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
    async list({ prefix = '' } = {}) {
      return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
}

const env = { PRICES: kvMock() };
let fail = 0;
const check = (cond, msg) => { if (!cond) { fail++; console.log('FAIL ' + msg); } else console.log('OK   ' + msg); };

const res = await collectConnections({
  origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', env,
});
console.log(JSON.stringify(res.options.slice(0, 5), null, 2));
console.log('ошибки:', res.errors);

check(res.ok === true, 'найдены варианты с пересадками UTP→UUS');
check(res.options.length > 0, 'вариантов: ' + res.options.length);
const first = res.options[0];
check(!!first && first.segments.length === 2, 'два сегмента');
check(!!first && first.price === first.segments[0].price + first.segments[1].price, 'цена = сумма сегментов');
check(!!first && first.layover_days >= 1 && first.layover_days <= 3, 'пересадка 1–3 дня: ' + (first && first.layover_days));
check(env.PRICES.store.size > 0, 'цены сегментов записаны в KV: ' + env.PRICES.store.size + ' ключей');

// Глубина пересадок: до 2 пересадок — три сегмента.
const deep = await collectConnections({
  origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', env,
  maxTransfers: 2, maxLayover: 3,
});
check(deep.options.length > 0, 'глубина 2 пересадок: найдено вариантов ' + deep.options.length);
check(deep.options.every((o) => o.transfers <= 2), 'глубина 2: пересадок не больше 2');
check(deep.options.every((o) => o.segments.length === o.transfers + 1), 'глубина 2: число сегментов = пересадки + 1');
check(deep.stats.depth === 2, 'в статистике указана глубина 2');

// Ограничение длительности пересадки: максимум 1 день.
const short = await collectConnections({
  origin: 'UTP', destination: 'UUS', from: '2027-01-01', to: '2027-01-15', env,
  maxTransfers: 1, maxLayover: 1,
});
check(short.options.every((o) => o.layover_days >= 1 && o.layover_days <= 1), 'пересадка не длиннее 1 дня: ' + short.options.map((o) => o.layover_days).join(','));
check(short.options.length <= res.options.length, 'пересадка ≤1 дн. не даёт больше вариантов, чем ≤3 дн. (' + short.options.length + ' ≤ ' + res.options.length + ')');

// Даты вылета — реальные даты периода, а не одна и та же.
const dates = new Set(res.options.map((o) => o.date));
check(dates.size === res.options.length, 'у каждого варианта своя дата вылета: ' + dates.size);
check(res.options.every((o) => o.date >= '2027-01-01' && o.date <= '2027-01-15'), 'даты вылета внутри периода');
check(res.options.every((o) => o.hubs && o.hubs.length === o.transfers), 'список хабов соответствует числу пересадок');

console.log(fail ? '\nПРОВАЛЕНО: ' + fail : '\nВсе проверки пройдены');
process.exit(fail ? 1 : 0);
