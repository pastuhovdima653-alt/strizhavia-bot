/**
 * Локальный тест слоя мест: node scripts/test-places.mjs
 * Проверяет, что русский/английский запрос даёт нужный аэропорт.
 */
import { searchPlaces, nearestAirport } from '../src/places.js';

const CASES = [
  ['Паттайя', 'UTP'],
  ['Patong', 'HKT'],
  ['Патонг', 'HKT'],
  ['Сочи', 'AER'],
  ['Дубай', 'DXB'],
  ['Южно-Сахалинск', 'UFO'],
  ['Алматы', 'ALA'],
  ['Астана', 'NQZ'],
  ['Ташкент', 'TAS'],
  ['Бишкек', 'FRU'],
  ['Тбилиси', 'TBS'],
  ['Ереван', 'EVN'],
  ['Баку', 'GYD'],
  ['Минск', 'MSQ'],
  ['Кишинёв', 'KIV'],
  ['Стамбул', 'IST'],
  ['Анталия', 'AYT'],
  ['Газипаша', 'GZP'],
  ['Абу-Даби', 'AUH'],
  ['Пекин', 'PEK'],
  ['Шанхай', 'PVG'],
  ['Бангкок', 'BKK'],
  ['Чиангмай', 'CNX'],
  ['Самуи', 'USM'],
  ['Краби', 'KBV'],
  ['Ханой', 'HAN'],
  ['Дананг', 'DAD'],
  ['Джакарта', 'CGK'],
  ['Бали', 'DPS'],
  ['Куала-Лумпур', 'KUL'],
  ['Дели', 'DEL'],
  ['Гоа', 'GOI'],
  ['Тель-Авив', 'TLV'],
  ['Шарм-эль-Шейх', 'SSH'],
  ['Хургада', 'HRG'],
  ['Токио', 'HND'],
  ['Сеул', 'ICN'],
  ['Гонконг', 'HKG'],
  ['Сингапур', 'SIN'],
  ['Коломбо', 'CMB'],
  ['Мале', 'MLE'],
  ['Пномпень', 'PNH'],
  ['Вьентьян', 'VTE'],
];

let fail = 0;
for (const [q, expected] of CASES) {
  const { results } = await searchPlaces(q, 'ru', null);
  const top = results[0];
  const got = top && top.airport ? top.airport.iata : '—';
  const ok = got === expected;
  if (!ok) fail++;
  console.log((ok ? 'OK  ' : 'FAIL') + ' ' + q.padEnd(18) + ' → ' + String(got).padEnd(4) +
    ' (ожидался ' + expected + ')  ' + (top ? top.name + ' / ' + (top.airport ? top.airport.distance_km + ' км' : '') : 'нет результата'));
}

// Английский и транслит
for (const q of ['Patong', 'Pattaya', 'Phuket', 'Bali', 'Samui', 'Sochi', 'Almaty']) {
  const { results } = await searchPlaces(q, 'en', null);
  console.log('EN  ' + q.padEnd(18) + ' → ' + (results[0] ? results[0].name_en + ' / ' + results[0].airport.iata : 'нет результата'));
}

// Пустой результат — не ошибка
const empty = await searchPlaces('ыыыыыыы', 'ru', null);
console.log('пустой запрос незнакомого места: ok=' + empty.ok + ' count=' + empty.results.length);

// Районы и курорты с уточнением: «Сочи, Адлер» → ближайший аэропорт
const district = await searchPlaces('Сочи, Адлер', 'ru', null);
const districtOk = district.results[0] && district.results[0].airport && district.results[0].airport.iata === 'AER';
if (!districtOk) fail++;
console.log((districtOk ? 'OK  ' : 'FAIL') + ' Сочи, Адлер → ' + (district.results[0] && district.results[0].airport ? district.results[0].airport.iata : '—'));

// У каждого результата есть тип и ближайший аэропорт с расстоянием
const typed = await searchPlaces('Пхукет', 'ru', null);
const typedOk = typed.results.length > 0 && typed.results.every((r) => r.type && r.airport && r.airport.iata);
if (!typedOk) fail++;
console.log((typedOk ? 'OK  ' : 'FAIL') + ' у результатов есть type и ближайший аэропорт');

// Страна ищется по названию страны
const country = await searchPlaces('Таиланд', 'ru', null);
const countryOk = country.results.length > 0 && country.results.every((r) => /Таиланд|Phuket|Bangkok/i.test(r.country + r.name));
if (!countryOk) fail++;
console.log((countryOk ? 'OK  ' : 'FAIL') + ' поиск по стране «Таиланд»: ' + country.results.map((r) => r.name + '/' + r.airport.iata).join(', '));

// Обратный поиск: ближайший аэропорт к точке (Ко Самуи)
const near = await nearestAirport(9.5120, 100.0136);
const nearOk = near && near.iata === 'USM';
if (!nearOk) fail++;
console.log((nearOk ? 'OK  ' : 'FAIL') + ' ближайший аэропорт к Ко Самуи: ' + (near && near.iata));

console.log(fail ? ('\nПРОВАЛЕНО: ' + fail) : '\nВсе проверки пройдены');
process.exit(fail ? 1 : 0);
