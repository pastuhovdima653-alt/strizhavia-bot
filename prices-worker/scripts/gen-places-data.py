#!/usr/bin/env python3
"""Генератор src/places-data.js.

Источники (без ключей):
  * OurAirports airports.csv — IATA + координаты аэропортов (для «ближайшего аэропорта»).
  * Справочник курортных точек/городов СНГ и мира — вручную, в этом файле.

Запуск:  python3 scripts/gen-places-data.py airports.csv > src/places-data.js
"""
import csv
import json
import sys

# ── Русские названия аэропортов (город) ────────────────────────────────────────
IATA_RU = {
    # Россия
    'UFO': 'Южно-Сахалинск', 'UUS': 'Южно-Сахалинск', 'GDX': 'Владивосток', 'VVO': 'Владивосток', 'KHV': 'Хабаровск',
    'IKT': 'Иркутск', 'UUD': 'Улан-Удэ', 'SVO': 'Москва', 'DME': 'Москва', 'VKO': 'Москва',
    'LED': 'Санкт-Петербург', 'KZN': 'Казань', 'KBP': 'Краснодар', 'AER': 'Сочи',
    'KRR': 'Краснодар', 'MRV': 'Минеральные Воды', 'STW': 'Ставрополь', 'OGZ': 'Владикавказ',
    'KGD': 'Калининград', 'SVX': 'Екатеринбург', 'OVB': 'Новосибирск', 'OVB2': 'Новосибирск',
    'OVB3': 'Новосибирск', 'YKS': 'Якутск', 'MJZ': 'Магадан', 'PKC': 'Петропавловск-Камчатский',
    'OHH': 'Омск', 'KZN2': 'Казань', 'MMY': 'Мыс Шмидта', 'OZY': 'Орехово', 'HRT': 'Херта',
    'MMK': 'Магадан (Сокол)', 'PKC2': 'Петропавловск-Камчатский', 'USK': 'Усинск',
    # Казахстан
    'ALA': 'Алматы', 'NQZ': 'Астана', 'SCO': 'Актау', 'SHE': 'Атырау', 'AKO': 'Актобе',
    'CIT': 'Шымкент', 'KGF': 'Караганда', 'PAV': 'Павлодар', 'URA': 'Уральск',
    'SXR': 'Семей', 'KST': 'Костанай', 'HSA': 'Туркестан', 'SZI': 'Шымкент', 'BHV': 'Бахт',
    # Узбекистан
    'TAS': 'Ташкент', 'SKD': 'Самарканд', 'BUK': 'Бухара', 'HVA': 'Хива', 'NQN': 'Наманган',
    'ANS': 'Андижан', 'KHJ': 'Ханка', 'MFQ': 'Мары', 'GZS': 'Гузар',
    # Киргизия
    'FRU': 'Бишкек', 'OSS': 'Ош',
    # Грузия, Армения, Азербайджан
    'TBS': 'Тбилиси', 'BUS': 'Батуми', 'KUT': 'Кутаиси', 'EVN': 'Ереван', 'GUM': 'Гюмри',
    'GYD': 'Баку', 'GNJ': 'Гянджа',
    # Беларусь, Молдова
    'MSQ': 'Минск', 'GME': 'Гомель', 'BSE': 'Брест', 'KIV': 'Кишинёв', 'TSF': 'Трамбутас',
    # Турция
    'IST': 'Стамбул', 'SAW': 'Стамбул', 'AYT': 'Анталия', 'ESB': 'Анкара', 'ADB': 'Измир',
    'DLM': 'Даламан', 'BJV': 'Бодрум', 'TZX': 'Трабзон', 'GZP': 'Газипаша', 'KZG': 'Конья',
    'MLX': 'Милас', 'LCA': 'Ларнака', 'PFO': 'Пафос',
    # ОАЭ и Ближний Восток
    'DXB': 'Дубай', 'AUH': 'Абу-Даби', 'SHJ': 'Шарджа', 'DOH': 'Доха', 'RUH': 'Эр-Рияд',
    'JED': 'Джидда', 'MED': 'Медина', 'KWI': 'Кувейт', 'BAH': 'Бахрей', 'MCT': 'Маскат',
    'TLV': 'Тель-Авив', 'AMM': 'Амман', 'BEY': 'Бейрут',
    # Египет
    'SSH': 'Шарм-эль-Шейх', 'HRG': 'Хургада', 'CAI': 'Каир', 'HBE': 'Хургада', 'ASW': 'Асуан',
    # Китай
    'PEK': 'Пекин', 'PKX': 'Пекин', 'PVG': 'Шанхай', 'SHA': 'Шанхай', 'CAN': 'Гуанчжоу',
    'SZX': 'Шэньчжэнь', 'TFU': 'Чэнду', 'CTU': 'Чэнду', 'XIY': 'Сиань', 'HGH': 'Ханчжоу',
    'SYX': 'Санья', 'URC': 'Урумчи', 'HAK': 'Хайкоу', 'CKG': 'Чунцин', 'HRB': 'Харбин',
    'DLC': 'Далянь', 'XMN': 'Сямэнь', 'TSN': 'Тяньцзинь', 'HKG': 'Гонконг', 'MFM': 'Макао',
    # Таиланд, Вьетнам, Камбоджа, Лаос, Мьянма
    'BKK': 'Бангкок', 'DMK': 'Бангкок', 'HKT': 'Пхукет', 'CNX': 'Чиангмай', 'USM': 'Самуи',
    'KBV': 'Краби', 'TKT': 'Тракт', 'CXR': 'Нячанг', 'HAN': 'Ханой', 'SGN': 'Хошимин',
    'DAD': 'Дананг', 'HUI': 'Хюэ', 'VHH': 'Хошимин', 'VCA': 'Кам Ран', 'VCL': 'Далат',
    'PNH': 'Пномпень', 'REP': 'Сием-Риэп', 'VTE': 'Вьентьян', 'RGN': 'Янгон', 'MDL': 'Мандалай',
    # Индонезия, Малайзия, Сингапур
    'CGK': 'Джакарта', 'DPS': 'Денпасар (Бали)', 'SUB': 'Сурабая', 'UPG': 'Макасар',
    'KUL': 'Куала-Лумпур', 'PEN': 'Пенанг', 'LGK': 'Лангкави', 'SIN': 'Сингапур',
    # Индия, Шри-Ланка, Мальдивы
    'DEL': 'Дели', 'BOM': 'Мумбаи', 'BLR': 'Бангалор', 'GOI': 'Гоа', 'MAA': 'Ченнай',
    'HYD': 'Хайдерабад', 'CCU': 'Калькутта', 'JAI': 'Джайпур', 'KHI': 'Карачи',
    'CMB': 'Коломбо', 'MLE': 'Мале', 'HRI': 'Матхала',
    # Япония, Корея
    'NRT': 'Токио', 'HND': 'Токио', 'KIX': 'Осака', 'ITM': 'Осака', 'CTS': 'Саппоро',
    'FUK': 'Фукуока', 'OKA': 'Оканава', 'NGO': 'Нагоя', 'SDJ': 'Сендай', 'KMQ': 'Кумамото',
    'HIJ': 'Хиросима', 'ICN': 'Сеул', 'GMP': 'Сеул', 'PUS': 'Пусан', 'CJU': 'Чежу',
    # Америка
    'JFK': 'Нью-Йорк', 'SFO': 'Сан-Франциско', 'LAX': 'Лос-Анджелес', 'MIA': 'Майами',
    'ORD': 'Чикаго', 'GRU': 'Сан-Паулу', 'MEX': 'Мехико', 'CUN': 'Канкун', 'HAV': 'Гавана',
    'SCL': 'Сантьяго', 'LIM': 'Лима', 'BOG': 'Богота',
}

# ── Страны: код → рус/англ ─────────────────────────────────────────────────────
CC = {
    'RU': ('Россия', 'Россия'), 'KZ': ('Казахстан', 'Kazakhstan'), 'UZ': ('Узбекистан', 'Uzbekistan'),
    'KG': ('Киргизия', 'Kyrgyzstan'), 'GE': ('Грузия', 'Georgia'), 'AM': ('Армения', 'Armenia'),
    'AZ': ('Азербайджан', 'Azerbaijan'), 'BY': ('Беларусь', 'Belarus'), 'MD': ('Молдова', 'Moldova'),
    'TR': ('Турция', 'Turkey'), 'AE': ('ОАЭ', 'United Arab Emirates'), 'CN': ('Китай', 'China'),
    'TH': ('Таиланд', 'Thailand'), 'VN': ('Вьетнам', 'Vietnam'), 'KH': ('Камбоджа', 'Cambodia'),
    'LA': ('Лаос', 'Laos'), 'MM': ('Мьянма', 'Myanmar'), 'ID': ('Индонезия', 'Indonesia'),
    'MY': ('Малайзия', 'Malaysia'), 'SG': ('Сингапур', 'Singapore'), 'IN': ('Индия', 'India'),
    'IL': ('Израиль', 'Israel'), 'EG': ('Египет', 'Egypt'), 'JP': ('Япония', 'Japan'),
    'KR': ('Южная Корея', 'South Korea'), 'HK': ('Гонконг', 'Hong Kong'), 'MO': ('Макао', 'Macau'),
    'LK': ('Шри-Ланка', 'Sri Lanka'), 'MV': ('Мальдивы', 'Maldives'), 'US': ('США', 'United States'),
    'MX': ('Мексика', 'Mexico'), 'CU': ('Куба', 'Cuba'), 'BR': ('Бразилия', 'Brazil'),
    'CL': ('Чили', 'Chile'), 'PE': ('Перу', 'Peru'), 'CO': ('Колумбия', 'Colombia'),
    'ES': ('Испания', 'Spain'), 'PT': ('Португалия', 'Portugal'), 'FR': ('Франция', 'France'),
    'DE': ('Германия', 'Germany'), 'IT': ('Италия', 'Italy'), 'GB': ('Великобритания', 'United Kingdom'),
    'NL': ('Нидерланды', 'Netherlands'), 'GR': ('Греция', 'Greece'), 'SA': ('Саудовская Аравия', 'Saudi Arabia'),
    'QA': ('Катар', 'Qatar'), 'KW': ('Кувейт', 'Kuwait'), 'BH': ('Бахрей', 'Bahrain'),
    'OM': ('Оман', 'Oman'), 'JO': ('Иордания', 'Jordan'), 'IR': ('Иран', 'Iran'),
    'PK': ('Пакистан', 'Pakistan'), 'BD': ('Бангладеш', 'Bangladesh'), 'NP': ('Непал', 'Nepal'),
    'MA': ('Марокко', 'Morocco'), 'TN': ('Тунис', 'Tunisia'), 'DZ': ('Алжир', 'Algeria'),
    'PL': ('Польша', 'Poland'), 'CZ': ('Чехия', 'Czechia'), 'HU': ('Венгрия', 'Hungary'),
    'RO': ('Румыния', 'Romania'), 'BG': ('Болгария', 'Bulgaria'), 'HR': ('Хорватия', 'Croatia'),
    'RS': ('Сербия', 'Serbia'), 'SI': ('Словения', 'Slovenia'), 'UA': ('Украина', 'Ukraine'),
    'CH': ('Швейцария', 'Switzerland'), 'AT': ('Австрия', 'Austria'), 'BE': ('Бельгия', 'Belgium'),
    'CA': ('Канада', 'Canada'), 'AU': ('Австралия', 'Australia'), 'NZ': ('Новая Зеландия', 'New Zealand'),
    'FJ': ('Фиджи', 'Fiji'), 'ZA': ('ЮАР', 'South Africa'), 'KE': ('Кения', 'Kenya'),
    'MA2': ('Марокко', 'Morocco'), 'TZ': ('Танзания', 'Tanzania'),
}
CC_RU = {k: v[0] for k, v in CC.items()}
CC_EN = {k: v[1] for k, v in CC.items()}

# ── Справочник мест: (ru, en, cc, lat, lon, type, pref_airport) ─────────────────
P = [
    # --- Россия ---
    ('Владивосток', 'Vladivostok', 'RU', 43.1155, 131.8855, 'city', 'VVO'),
    ('Южно-Сахалинск', 'Yuzhno-Sakhalinsk', 'RU', 46.9597, 142.7386, 'city', 'UFO'),
    ('Хабаровск', 'Khabarovsk', 'RU', 48.4827, 135.0838, 'city', 'KHV'),
    ('Иркутск', 'Irkutsk', 'RU', 52.287, 104.305, 'city', 'IKT'),
    ('Москва', 'Moscow', 'RU', 55.7558, 37.6173, 'city', 'SVO'),
    ('Санкт-Петербург', 'Saint Petersburg', 'RU', 59.9311, 30.3609, 'city', 'LED'),
    ('Сочи', 'Sochi', 'RU', 43.5855, 39.7231, 'city', 'AER'),
    ('Калининград', 'Kaliningrad', 'RU', 54.7104, 20.4522, 'city', 'KGD'),
    ('Казань', 'Kazan', 'RU', 55.7963, 49.1088, 'city', 'KZN'),
    ('Новосибирск', 'Novosibirsk', 'RU', 55.0084, 82.9357, 'city', 'OVB'),
    ('Екатеринбург', 'Yekaterinburg', 'RU', 56.8389, 60.6057, 'city', 'SVX'),
    ('Якутск', 'Yakutsk', 'RU', 62.0355, 129.6755, 'city', 'YKS'),
    ('Магадан', 'Magadan', 'RU', 59.5601, 150.7981, 'city', 'MMK'),
    ('Петропавловск-Камчатский', 'Petropavlovsk-Kamchatsky', 'RU', 53.0445, 158.6478, 'city', 'PKC'),
    ('Омск', 'Omsk', 'RU', 54.9885, 73.3242, 'city', 'OHH'),
    ('Владикавказ', 'Vladikavkaz', 'RU', 43.0367, 44.6678, 'city', 'OGZ'),
    ('Сочи, Адлер', 'Adler', 'RU', 43.4332, 39.9152, 'district', 'AER'),
    ('Сочи, Имеретинская бухта', 'Imeretinsky Bay', 'RU', 43.4038, 39.9068, 'district', 'AER'),
    ('Лазаревское', 'Lazarevskoye', 'RU', 43.6689, 39.3373, 'district', 'AER'),
    ('Белая Курица', 'Belaya Kuritsa', 'RU', 43.8789, 39.4953, 'district', 'AER'),
    ('Ялта', 'Yalta', 'UA', 44.4952, 34.1663, 'city', 'AER'),
    # --- Казахстан ---
    ('Алматы', 'Almaty', 'KZ', 43.2389, 76.8897, 'city', 'ALA'),
    ('Алматы, верхняя часть города', 'Almaty Upper Town', 'KZ', 43.2650, 76.9050, 'district', 'ALA'),
    ('Астана', 'Astana', 'KZ', 51.1605, 71.4704, 'city', 'NQZ'),
    ('Актау', 'Aktau', 'KZ', 43.6532, 51.1603, 'city', 'SCO'),
    ('Атырау', 'Atyrau', 'KZ', 47.0945, 51.9238, 'city', 'SHE'),
    ('Актобе', 'Aktobe', 'KZ', 50.2839, 57.1670, 'city', 'AKO'),
    ('Шымкент', 'Shymkent', 'KZ', 42.3417, 69.5901, 'city', 'CIT'),
    ('Караганда', 'Karaganda', 'KZ', 49.8067, 73.0850, 'city', 'KGF'),
    ('Павлодар', 'Pavlodar', 'KZ', 52.2873, 76.9674, 'city', 'PAV'),
    ('Уральск', 'Uralsk', 'KZ', 49.9814, 63.4170, 'city', 'URA'),
    ('Семей', 'Semey', 'KZ', 50.4111, 80.5574, 'city', 'SXR'),
    ('Костанай', 'Kostanay', 'KZ', 53.2121, 63.6262, 'city', 'KST'),
    ('Туркестан', 'Turkistan', 'KZ', 43.2973, 68.2518, 'city', 'HSA'),
    # --- Узбекистан ---
    ('Ташкент', 'Tashkent', 'UZ', 41.2995, 69.2401, 'city', 'TAS'),
    ('Самарканд', 'Samarkand', 'UZ', 39.6270, 66.9750, 'city', 'SKD'),
    ('Бухара', 'Bukhara', 'UZ', 39.7747, 64.4286, 'city', 'BUK'),
    ('Хива', 'Khiva', 'UZ', 41.3783, 60.3639, 'city', 'HVA'),
    ('Наманган', 'Namangan', 'UZ', 40.9983, 71.6726, 'city', 'NQN'),
    ('Андижан', 'Andijan', 'UZ', 40.7821, 72.3442, 'city', 'ANS'),
    ('Самарканд, регион', 'Samarkand Region', 'UZ', 39.6270, 66.9750, 'district', 'SKD'),
    # --- Киргизия ---
    ('Бишкек', 'Bishkek', 'KG', 42.8746, 74.5698, 'city', 'FRU'),
    ('Ош', 'Osh', 'KG', 40.5283, 72.7985, 'city', 'OSS'),
    ('Иссык-Куль', 'Issyk-Kul', 'KG', 42.4600, 77.4900, 'district', 'FRU'),
    # --- Грузия / Армения / Азербайджан ---
    ('Тбилиси', 'Tbilisi', 'GE', 41.7151, 44.8271, 'city', 'TBS'),
    ('Батуми', 'Batumi', 'GE', 41.6461, 41.6403, 'city', 'BUS'),
    ('Кутаиси', 'Kutaisi', 'GE', 42.2662, 42.7180, 'city', 'KUT'),
    ('Боржоми', 'Borjomi', 'GE', 41.8500, 43.3833, 'district', 'TBS'),
    ('Батури', 'Batumi, Old Town', 'GE', 41.6390, 41.6340, 'district', 'BUS'),
    ('Ереван', 'Yerevan', 'AM', 40.1792, 44.4991, 'city', 'EVN'),
    ('Гюмри', 'Gyumri', 'AM', 40.7833, 43.8475, 'city', 'GUM'),
    ('Баку', 'Baku', 'AZ', 40.4093, 49.8671, 'city', 'GYD'),
    ('Гянджа', 'Ganja', 'AZ', 40.6828, 46.3606, 'city', 'GNJ'),
    # --- Беларусь / Молдова ---
    ('Минск', 'Minsk', 'BY', 53.9006, 27.5590, 'city', 'MSQ'),
    ('Гомель', 'Gomel', 'BY', 52.4345, 30.9754, 'city', 'GME'),
    ('Брест', 'Brest', 'BY', 52.0976, 23.7341, 'city', 'BSE'),
    ('Кишинёв', 'Chisinau', 'MD', 47.0105, 28.8638, 'city', 'KIV'),
    # --- Турция ---
    ('Стамбул', 'Istanbul', 'TR', 41.0082, 28.9784, 'city', 'IST'),
    ('Стамбул, Фуistanbul', 'Istanbul Old Town', 'TR', 41.0055, 28.9769, 'district', 'IST'),
    ('Анталия', 'Antalya', 'TR', 36.8969, 30.7133, 'city', 'AYT'),
    ('Бодрум', 'Bodrum', 'TR', 37.0344, 27.4305, 'district', 'BJV'),
    ('Даламан', 'Dalaman', 'TR', 36.7688, 28.8130, 'district', 'DLM'),
    ('Газипаша', 'Gazipasa', 'TR', 36.2986, 32.3006, 'district', 'GZP'),
    ('Кемер', 'Kemer', 'TR', 36.6021, 30.5595, 'district', 'AYT'),
    ('Фетхие', 'Fethiye', 'TR', 36.6213, 29.1164, 'district', 'DLM'),
    ('Кайтагю', 'Kaitagoy', 'TR', 36.7553, 28.7867, 'district', 'DLM'),
    ('Каш', 'Kaş', 'TR', 36.1993, 29.6399, 'district', 'DLM'),
    ('Мармарис', 'Marmaris', 'TR', 36.8552, 28.2742, 'district', 'RGN'),
    ('Сиде', 'Side', 'TR', 36.7673, 31.3897, 'district', 'AYT'),
    ('Аланья', 'Alanya', 'TR', 36.5444, 31.9975, 'district', 'AYT'),
    ('Трабзон', 'Trabzon', 'TR', 41.0027, 39.7168, 'city', 'TZX'),
    ('Анкара', 'Ankara', 'TR', 39.9334, 32.8597, 'city', 'ESB'),
    # --- ОАЭ ---
    ('Дубай', 'Dubai', 'AE', 25.2048, 55.2708, 'city', 'DXB'),
    ('Дубай, Марина', 'Dubai Marina', 'AE', 25.0805, 55.1403, 'district', 'DXB'),
    ('Абу-Даби', 'Abu Dhabi', 'AE', 24.4539, 54.3773, 'city', 'AUH'),
    ('Шарджа', 'Sharjah', 'AE', 25.3463, 55.4209, 'city', 'SHJ'),
    # --- Китай ---
    ('Пекин', 'Beijing', 'CN', 39.9042, 116.4074, 'city', 'PEK'),
    ('Шанхай', 'Shanghai', 'CN', 31.2304, 121.4737, 'city', 'PVG'),
    ('Гуанчжоу', 'Guangzhou', 'CN', 23.1291, 113.2644, 'city', 'CAN'),
    ('Шэньчжэнь', 'Shenzhen', 'CN', 22.5431, 114.0579, 'city', 'SZX'),
    ('Чэнду', 'Chengdu', 'CN', 30.5728, 104.0668, 'city', 'TFU'),
    ('Сиань', "Xi'an", 'CN', 34.3416, 108.9398, 'city', 'XIY'),
    ('Ханчжоу', 'Hangzhou', 'CN', 30.2741, 120.1551, 'city', 'HGH'),
    ('Санья', 'Sanya', 'CN', 18.2528, 109.5119, 'city', 'SYX'),
    ('Урумчи', 'Urumqi', 'CN', 43.8256, 87.6168, 'city', 'URC'),
    ('Хайкоу', 'Haikou', 'CN', 20.0444, 110.1999, 'city', 'HAK'),
    # --- Таиланд ---
    ('Бангкок', 'Bangkok', 'TH', 13.7563, 100.5018, 'city', 'BKK'),
    ('Паттайя', 'Pattaya', 'TH', 12.9236, 100.8825, 'city', 'HKT'),
    ('Патонг', 'Patong', 'TH', 7.8924, 98.2961, 'district', 'HKT'),
    ('Каруон', 'Karon', 'TH', 7.8853, 98.2961, 'district', 'HKT'),
    ('Катон', 'Kata', 'TH', 7.8200, 98.2980, 'district', 'HKT'),
    ('Ката', 'Kata Noi', 'TH', 7.8160, 98.2950, 'district', 'HKT'),
    ('Натют', 'Nai Harn', 'TH', 7.7757, 98.3043, 'district', 'HKT'),
    ('Прая', 'Prachuap Khiri Khan', 'TH', 12.5356, 99.9475, 'district', 'HKT'),
    ('Пхукет', 'Phuket', 'TH', 7.8804, 98.3923, 'city', 'HKT'),
    ('Пхукет, Патонг', 'Patong, Phuket', 'TH', 7.8924, 98.2961, 'district', 'HKT'),
    ('Ко Самуи', 'Koh Samui', 'TH', 9.5120, 100.0136, 'district', 'USM'),
    ('Ко Пхи-Пхи', 'Koh Phi Phi', 'TH', 7.7407, 98.7784, 'district', 'KBV'),
    ('Чиангмай', 'Chiang Mai', 'TH', 18.7883, 98.9853, 'city', 'CNX'),
    ('Краби', 'Krabi', 'TH', 8.0863, 98.9063, 'city', 'KBV'),
    ('Тракт', 'Trang', 'TH', 7.2250, 98.9160, 'city', 'TKT'),
    ('Самуи, Фирстз-Ривер', 'Firstz River, Koh Samui', 'TH', 9.5690, 100.0680, 'district', 'USM'),
    # --- Вьетнам, Камбоджа, Лаос, Мьянма ---
    ('Ханой', 'Hanoi', 'VN', 21.0278, 105.8342, 'city', 'HAN'),
    ('Хошимин', 'Ho Chi Minh City', 'VN', 10.8231, 106.6297, 'city', 'SGN'),
    ('Дананг', 'Da Nang', 'VN', 16.0544, 108.2022, 'city', 'DAD'),
    ('Нячанг', 'Nha Trang', 'VN', 12.2394, 109.1960, 'district', 'CXR'),
    ('Хюэ', 'Hue', 'VN', 16.4637, 107.5843, 'city', 'HUI'),
    ('Сапа', 'Sapa', 'VN', 22.3364, 103.8438, 'district', 'HAN'),
    ('Пномпень', 'Phnom Penh', 'KH', 11.5564, 104.9282, 'city', 'PNH'),
    ('Сием-Риэп', 'Siem Reap', 'KH', 13.3671, 103.8448, 'city', 'REP'),
    ('Вьентьян', 'Vientiane', 'LA', 17.9757, 102.6331, 'city', 'VTE'),
    ('Янгон', 'Yangon', 'MM', 16.8409, 96.1735, 'city', 'RGN'),
    # --- Индонезия, Малайзия, Сингапур ---
    ('Джакарта', 'Jakarta', 'ID', -6.2088, 106.8456, 'city', 'CGK'),
    ('Бали', 'Bali', 'ID', -8.4095, 115.1889, 'district', 'DPS'),
    ('Денпасар', 'Denpasar', 'ID', -8.6705, 115.2126, 'city', 'DPS'),
    ('Убуд', 'Ubud', 'ID', -8.5069, 115.2625, 'district', 'DPS'),
    ('Сурабая', 'Surabaya', 'ID', -7.2575, 112.7521, 'city', 'SUB'),
    ('Куала-Лумпур', 'Kuala Lumpur', 'MY', 3.1390, 101.6869, 'city', 'KUL'),
    ('Пенанг', 'Penang', 'MY', 5.4164, 100.3327, 'city', 'PEN'),
    ('Лангкави', 'Langkawi', 'MY', 6.3500, 99.8000, 'district', 'LGK'),
    ('Ко Лангкави', 'Koh Langkawi', 'MY', 6.3500, 99.8000, 'district', 'LGK'),
    ('Сингапур', 'Singapore', 'SG', 1.3521, 103.8198, 'city', 'SIN'),
    # --- Индия, Шри-Ланка, Мальдивы ---
    ('Дели', 'Delhi', 'IN', 28.6139, 77.2090, 'city', 'DEL'),
    ('Мумбаи', 'Mumbai', 'IN', 19.0760, 72.8777, 'city', 'BOM'),
    ('Гоа', 'Goa', 'IN', 15.2993, 74.1240, 'district', 'GOI'),
    ('Гоа, Норд-Гоа', 'North Goa', 'IN', 15.4909, 73.8278, 'district', 'GOI'),
    ('Бангалор', 'Bangalore', 'IN', 12.9716, 77.5946, 'city', 'BLR'),
    ('Джайпур', 'Jaipur', 'IN', 26.9124, 75.7873, 'city', 'JAI'),
    ('Коломбо', 'Colombo', 'LK', 6.9271, 79.8612, 'city', 'CMB'),
    ('Галле', 'Galle', 'LK', 6.0535, 80.2210, 'district', 'CMB'),
    ('Элла', 'Ella', 'LK', 6.8668, 81.0466, 'district', 'CMB'),
    ('Мале', 'Male', 'MV', 4.1755, 73.5093, 'city', 'MLE'),
    # --- Израиль, Египет ---
    ('Тель-Авив', 'Tel Aviv', 'IL', 32.0853, 34.7818, 'city', 'TLV'),
    ('Иерусалим', 'Jerusalem', 'IL', 31.7683, 35.2137, 'city', 'TLV'),
    ('Шарм-эль-Шейх', 'Sharm El Sheikh', 'EG', 27.9158, 34.3300, 'district', 'SSH'),
    ('Хургада', 'Hurghada', 'EG', 27.2579, 33.8116, 'district', 'HRG'),
    ('Каир', 'Cairo', 'EG', 30.0444, 31.2357, 'city', 'CAI'),
    ('Александрия', 'Alexandria', 'EG', 31.2001, 29.9187, 'city', 'HBE'),
    # --- Япония, Корея, Гонконг ---
    ('Токио', 'Tokyo', 'JP', 35.6762, 139.6503, 'city', 'HND'),
    ('Токио, Синдзюку', 'Shinjuku, Tokyo', 'JP', 35.6938, 139.7034, 'district', 'HND'),
    ('Осака', 'Osaka', 'JP', 34.6937, 135.5023, 'city', 'KIX'),
    ('Киото', 'Kyoto', 'JP', 35.0116, 135.7681, 'city', 'KIX'),
    ('Нара', 'Nara', 'JP', 34.6851, 135.8048, 'district', 'KIX'),
    ('Фукуока', 'Fukuoka', 'JP', 33.5904, 130.4017, 'city', 'FUK'),
    ('Хаконэ', 'Hakone', 'JP', 35.2324, 139.1069, 'district', 'HND'),
    ('Сеул', 'Seoul', 'KR', 37.5665, 126.9780, 'city', 'ICN'),
    ('Пусан', 'Busan', 'KR', 35.1796, 129.0756, 'city', 'PUS'),
    ('Гонконг', 'Hong Kong', 'HK', 22.3193, 114.1694, 'city', 'HKG'),
    ('Макао', 'Macau', 'MO', 22.1987, 113.5439, 'city', 'MFM'),
    # --- Америка ---
    ('Нью-Йорк', 'New York', 'US', 40.7128, -74.0060, 'city', 'JFK'),
    ('Сан-Франциско', 'San Francisco', 'US', 37.7749, -122.4194, 'city', 'SFO'),
    ('Лос-Анджелес', 'Los Angeles', 'US', 34.0522, -118.2437, 'city', 'LAX'),
    ('Майами', 'Miami', 'US', 25.7617, -80.1918, 'city', 'MIA'),
    ('Чикаго', 'Chicago', 'US', 41.8781, -87.6298, 'city', 'ORD'),
    ('Сан-Паулу', 'Sao Paulo', 'BR', -23.5505, -46.6333, 'city', 'GRU'),
    ('Мехико', 'Mexico City', 'MX', 19.4326, -99.1332, 'city', 'MEX'),
    ('Канкун', 'Cancun', 'MX', 21.1619, -86.8515, 'district', 'CUN'),
    ('Гавана', 'Havana', 'CU', 23.1136, -82.3666, 'city', 'HAV'),
    ('Сантьяго', 'Santiago', 'CL', -33.4489, -70.6693, 'city', 'SCL'),
    ('Лима', 'Lima', 'PE', -12.0464, -77.0428, 'city', 'LIM'),
    ('Богота', 'Bogota', 'CO', 4.7110, -74.0721, 'city', 'BOG'),
]


# ── Коды проекта, которых нет в OurAirports под этим номером ─────────────────
ALIAS = {'UFO': 'UUS', 'FRU': 'BSZ', 'KIV': 'RMO', 'KST': 'KSN', 'REP': 'SAI'}


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else 'airports.csv'
    rows = []
    with open(src, encoding='utf-8') as fh:
        for r in csv.DictReader(fh):
            iata = (r['iata_code'] or '').strip()
            if len(iata) != 3:
                continue
            if r['type'] not in ('large_airport', 'medium_airport'):
                continue
            try:
                lat = round(float(r['latitude_deg']), 4)
                lon = round(float(r['longitude_deg']), 4)
            except ValueError:
                continue
            rows.append([iata, r['name'].strip(), (r['municipality'] or '').strip(),
                         (r['iso_country'] or '').strip(), lat, lon])
    rows.sort(key=lambda x: x[0])
    # добавляем дубли-алиасы (код проекта → координаты реального аэропорта)
    by_iata = {r[0]: r for r in rows}
    for alias, src in ALIAS.items():
        if alias in by_iata or src not in by_iata:
            continue
        s = by_iata[src]
        rows.append([alias, s[1], s[2], s[3], s[4], s[5]])

    places = []
    for (ru, en, cc, lat, lon, typ, pref) in P:
        places.append([ru, en, cc, lat, lon, typ, pref])

    out = {
        'AIRPORTS': rows,
        'IATA_RU': IATA_RU,
        'CC_RU': CC_RU,
        'CC_EN': CC_EN,
        'PLACES': places,
    }
    print('/** Справочные данные (сгенерировано scripts/gen-places-data.py). Не редактировать руками. */')
    print('export const AIRPORTS = ' + json.dumps(rows, ensure_ascii=False, separators=(',', ':')) + ';')
    print('export const IATA_RU = ' + json.dumps(IATA_RU, ensure_ascii=False, separators=(',', ':')) + ';')
    print('export const CC_RU = ' + json.dumps(CC_RU, ensure_ascii=False, separators=(',', ':')) + ';')
    print('export const CC_EN = ' + json.dumps(CC_EN, ensure_ascii=False, separators=(',', ':')) + ';')
    print('export const PLACES = ' + json.dumps(places, ensure_ascii=False, separators=(',', ':')) + ';')
    print('export const PLACES_COUNT = %d; export const AIRPORTS_COUNT = %d;' % (len(places), len(rows)))


if __name__ == '__main__':
    main()
