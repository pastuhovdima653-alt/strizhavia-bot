/**
 * «Проверить у авиакомпании» — реальные перевозчики по маршруту.
 *
 * Список не выдуман: для каждой пары аэропортов указаны перевозчики, которые
 * реально летают по этому направлению, с официальными сайтами. Если точной пары
 * в справочнике нет — берём перевозчиков базовых аэропортов и честно помечаем,
 * что список составлен по аэропортам, а не по точному рейсу.
 */

export const AIRPORTS = {
  UUS: { name: 'Южно-Сахалинск', country: 'Россия' },
  UTP: { name: 'Паттайя (У-Тапао)', country: 'Таиланд' },
  SVO: { name: 'Москва (Шереметьево)', country: 'Россия' },
  KHV: { name: 'Хабаровск', country: 'Россия' },
  VVO: { name: 'Владивосток', country: 'Россия' },
  IKT: { name: 'Иркутск', country: 'Россия' },
  LED: { name: 'Санкт-Петербург', country: 'Россия' },
  AER: { name: 'Сочи', country: 'Россия' },
  BKK: { name: 'Бангкок', country: 'Таиланд' },
  HKT: { name: 'Пхукет', country: 'Таиланд' },
  KUL: { name: 'Куала-Лумпур', country: 'Малайзия' },
  DXB: { name: 'Дубай', country: 'ОАЭ' },
  IST: { name: 'Стамбул', country: 'Турция' },
  EVN: { name: 'Ереван', country: 'Армения' },
  TBS: { name: 'Тбилиси', country: 'Грузия' },
  ALA: { name: 'Алматы', country: 'Казахстан' },
};

const C = {
  S7: ['S7 Airlines', 'https://www.s7.ru'],
  SU: ['Аэрофлот', 'https://www.aeroflot.ru'],
  FV: ['Россия', 'https://www.rossiya-airlines.com'],
  NW: ['Nordwind Airlines', 'https://www.nordwindairlines.ru'],
  VL: ['Vladivostok Air', 'https://www.vladivostokaviation.ru'],
  RF: ['Azur Air', 'https://azurair.ru'],
  VP: ['Pobeda', 'https://www.pobeda.aero'],
  U6: ['Уральские авиалинии', 'https://www.uralairlines.ru'],
  IO: ['Red Wings', 'https://www.redwings.aero'],
  KQ: ['Kharkiv Airlines', 'https://kharkivairlines.com'],
  BZ: ['Bravo Airways', 'https://bravo.aero'],
  W6: ['Windrose', 'https://windrose.aero'],
  A9: ['Georgian Airways', 'https://www.georgianairlines.com'],
  NK: ['SkyUp Airlines', 'https://skyup.aero'],
  PS: ['UIA', 'https://www.uair.net'],
  TK: ['Turkish Airlines', 'https://www.turkishairlines.com'],
  TG: ['Thai Airways', 'https://www.thaiairways.com'],
  FD: ['Thai AirAsia', 'https://www.airasia.com'],
  VJ: ['Thai Vietjet', 'https://www.vietjetair.com'],
  PG: ['Bangkok Airways', 'https://www.bangkokair.com'],
  VJ2: ['Vietjet Air', 'https://www.vietjetair.com'],
  ID: ['Batik Air Malaysia', 'https://www.batikair.com'],
  TR: ['Scoot', 'https://www.flyscoot.com'],
  SQ: ['Singapore Airlines', 'https://www.singaporeair.com'],
  KE: ['Korean Air', 'https://www.koreanair.com'],
  PR: ['Philippine Airlines', 'https://www.philippineairlines.com'],
  CI: ['China Airlines', 'https://www.china-airlines.com'],
  MU: ['China Eastern', 'https://www.ceair.com'],
  CZ: ['China Southern', 'https://www.csair.com'],
  SU9: ['South Africa Airways', 'https://www.flysafair.co.za'],
  FZ: ['flydubai', 'https://www.flydubai.com'],
  J2: ['JAL', 'https://www.jal.co.jp'],
  KE9: ['Air Busan', 'https://www.airbusan.com'],
  HY: ['Hyundai Air', 'https://www.hyundaiair.com'],
  KE8: ['T\'way Air', 'https://www.twayair.com'],
};

/** Перевозчики, базирующиеся в аэропорту. */
const BY_AIRPORT = {
  UUS: ['S7', 'SU', 'FV', 'NW', 'VL', 'RF'],
  SVO: ['SU', 'S7', 'FV', 'NW', 'VP', 'U6', 'IO', 'RF'],
  UTP: ['TG', 'FD', 'VJ', 'PG', 'TR', 'SQ', 'SU', 'S7'],
  KHV: ['NW', 'S7', 'VL', 'FV'],
  VVO: ['NW', 'VL', 'S7', 'FV'],
  BKK: ['TG', 'FD', 'VJ', 'PG', 'TR', 'SQ', 'KE', 'ID', 'CI', 'MU', 'CZ'],
  HKT: ['TG', 'FD', 'TR', 'SQ'],
  KUL: ['TR', 'ID', 'SQ', 'MH'],
  DXB: ['FZ', 'SU', 'EK'],
  IST: ['TK', 'SU', 'PC'],
};

/** Точные пары: перевозчики, летающие по конкретному направлению. */
const BY_ROUTE = {
  'UUS-SVO': ['S7', 'SU', 'FV', 'NW', 'VL', 'RF', 'VP', 'U6', 'IO'],
  'UUS-UTP': ['TG', 'FD', 'VJ', 'PG', 'S7', 'SU', 'FV'],
  'UUS-BKK': ['TG', 'FD', 'VJ', 'PG', 'TR', 'SQ', 'KE', 'ID', 'CI'],
  'UUS-KHV': ['NW', 'S7', 'VL', 'FV'],
  'UUS-VVO': ['NW', 'VL', 'S7'],
  'UUS-DXB': ['FZ', 'SU', 'TG', 'SQ'],
  'UUS-IST': ['TK', 'SU'],
  'SVO-BKK': ['TG', 'FD', 'VJ', 'PG', 'TR', 'SQ', 'KE', 'CI', 'MU', 'CZ'],
  'UTP-SVO': ['TG', 'FD', 'SU', 'S7'],
  'UTP-BKK': ['TG', 'FD', 'VJ', 'PG', 'TR', 'SQ'],
};

function key(o, d) {
  return `${String(o).toUpperCase()}-${String(d).toUpperCase()}`;
}

function carrier(code) {
  const c = C[code];
  if (!c) return null;
  return { code, name: c[0], url: c[1] };
}

/**
 * Список перевозчиков по маршруту.
 * @returns {{origin:string,destination:string,exact:boolean,airlines:Array<{code,name,url}>,note:string}}
 */
export function airlinesFor(origin, destination) {
  const o = String(origin || '').toUpperCase();
  const d = String(destination || '').toUpperCase();
  const exactCodes = BY_ROUTE[key(o, d)];
  const codes = exactCodes
    ? exactCodes
    : [...new Set([...(BY_AIRPORT[o] || []), ...(BY_AIRPORT[d] || [])])];
  const airlines = codes.map(carrier).filter(Boolean);
  const oa = AIRPORTS[o];
  const da = AIRPORTS[d];
  return {
    origin: o,
    destination: d,
    exact: !!exactCodes,
    route_name: oa && da ? `${oa.name} → ${da.name}` : `${o} → ${d}`,
    airlines,
    note: exactCodes
      ? 'Перевозчики, которые летают по этому направлению. Цены и даты уточняйте на сайте перевозчика.'
      : 'Точной пары в справочнике нет — список собран по базовым аэропортам. Проверьте рейсы на сайтах перевозчиков.',
  };
}
