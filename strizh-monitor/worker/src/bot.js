// Telegram-бот: команды и диалог подписки.
import { sendMessage, answerCallback } from './telegram.js';
import { fetchPrices, searchPlaces, resolvePlace, chartUrl } from './prices.js';
import { diffState, summaryMessage, clampInterval, rub } from './core.js';
import {
  getSub, saveSub, deleteSub, subsOfUser, newId, getFs, setFs, clearFs, kvPut, kvGet,
} from './kv.js';
import { makeSubscription } from './subs.js';

const HELP = `Стриж Монитор Цен — следит за ценами по вашим маршрутам.

/watch — создать новую подписку (маршрут, даты, режим, порог). Можно создать много подписок.
/my — мои подписки и текущие цены
/check [номер] — проверить подписку сейчас (номер из «Мои подписки»)
/prices <из> <в> [с] [по] — разовый поиск цен
/stop — отменить подписку и удалить её
/delete_my_data — удалить все мои данные
/feedback <текст> — написать оператору
/help — эта справка

Подписок может быть сколько угодно — каждая проверяется по своему маршруту и датам.
Частота проверок: раз в 15 минут на подписку. Сообщения приходят только при реальном изменении цены.`;

export async function handleUpdate(update, env) {
  const token = env.BOT_TOKEN;
  if (!token) return 'no_token';

  if (update.callback_query) {
    return handleCallback(update.callback_query, env, token);
  }
  const msg = update.message;
  if (!msg || !msg.chat) return 'ignored';
  const chatId = String(msg.chat.id);
  const text = (msg.text || '').trim();

  // Продолжение диалога /watch
  const fs = await getFs(env, chatId);
  if (fs && fs.step && !text.startsWith('/')) {
    return handleFreeText(chatId, text, fs, env, token);
  }

  if (!text) return 'empty';
  const cmd = text.split(/\s+/)[0].split('@')[0].toLowerCase();

  if (cmd === '/start') {
    await sendMessage(token, chatId, `Привет! Я слежу за ценами на авиабилеты по конкретным маршрутам и датам и пишу сразу, как только что-то изменится.\n\n${HELP}`);
    await sendMessage(token, chatId, 'Что делаем?', {
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Следить за ценами', callback_data: 'watch:start' }],
          [{ text: 'Мои подписки', callback_data: 'my' }],
          [{ text: 'Помощь', callback_data: 'help' }],
        ],
      },
    });
    return 'start';
  }

  if (cmd === '/help') {
    await sendMessage(token, chatId, HELP);
    return 'help';
  }

  if (cmd === '/stop' || cmd === '/unsubscribe') return stopSubs(chatId, env, token);
  if (cmd === '/delete_my_data') return deleteMyData(chatId, env, token);
  if (cmd === '/feedback') return feedback(chatId, text, env, token);
  if (cmd === '/reply') return replyToUser(chatId, text, env, token);
  if (cmd === '/watch') return startWatch(chatId, env, token);
  if (cmd === '/my' || cmd === '/list') return listSubs(chatId, env, token);

  if (cmd === '/check') {
    const arg = text.split(/\s+/)[1];
    const subs = await subsOfUser(env, chatId);
    if (!subs.length) {
      await sendMessage(token, chatId, 'Подписок пока нет. Создать: /watch');
      return 'check_no_subs';
    }
    let sub = null;
    if (arg) {
      sub = await resolveSubArg(env, chatId, arg);
    } else if (subs.length === 1) {
      sub = subs[0];
    }
    if (!sub) {
      await sendMessage(token, chatId, 'Уточните номер подписки (например /check 2). Список: /my');
      await answerCallbackSafe(token, null);
      return 'check_no_id';
    }
    await sendMessage(token, chatId, `Проверяю ${routeLabel(sub)}…`);
    const { checkOne } = await import('./checker.js');
    const res = await checkOne(env, sub, { send: false });
    await sendMessage(token, chatId, await summaryFor(sub, res, env));
    return 'check_done';
  }

  if (cmd === '/prices') {
    const args = text.split(/\s+/).slice(1);
    const origin = (args[0] || '').toUpperCase();
    const dest = (args[1] || '').toUpperCase();
    if (!origin || !dest) {
      await sendMessage(token, chatId, 'Формат: /prices UTP UUS 2027-01-01 2027-01-15');
      return 'prices_bad';
    }
    const from = args[2] || isoPlus(1);
    const to = args[3] || isoPlus(14);
    await sendMessage(token, chatId, `Ищу ${origin} → ${dest}, ${from}…${to}…`);
    try {
      const data = await fetchPrices({ origin, destination: dest, from, to, mode: 'both' });
      const summary = { ...data.summary, reason: data.reason };
      await sendMessage(token, chatId, summaryMessage({ origin, destination: dest, from, to }, summary, {
        chartUrl: chartUrl(origin, dest, from, to),
        lastChecked: new Date().toLocaleString('ru-RU'),
      }));
    } catch (err) {
      await sendMessage(token, chatId, `Источник цен недоступен: ${String((err && err.message) || err)}`);
    }
    return 'prices';
  }

  await sendMessage(token, chatId, 'Не понял команду. Список: /help');
  return 'unknown';
}

/* ── диалог /watch ─────────────────────────────────────────── */

async function startWatch(chatId, env, token) {
  await setFs(env, chatId, { step: 'origin' });
  await sendMessage(token, chatId, 'Откуда летим? Напишите город или страну по-русски (например «Паттайя» или «Таиланд»).');
  return 'watch_origin';
}

async function handleFreeText(chatId, text, fs, env, token) {
  try {
    if (fs.step === 'origin' || fs.step === 'destination') {
      const which = fs.step;
      const q = text.trim();
      const found = await resolvePlace(q);
      const list = found ? [found] : await searchPlaces(q);
      if (!list.length) {
        await sendMessage(token, chatId, `Не нашёл «${q}». Попробуйте другое название города или страны.`);
        return 'place_not_found';
      }
      const options = list.slice(0, 6);
      // Некоторые города в справочнике отдают псевдо-код (например UFO для Южно-Сахалинска),
      // тогда как реальные рейсы летают через UUS — показываем оба варианта.
      const extra = [];
      for (const p of list) {
        const city = p.airport && p.airport.city ? p.airport.city : p.name;
        for (const a of (p.nearby_airports || []).slice(0, 2)) {
          if (a.city === city && a.iata !== (p.airport && p.airport.iata)) {
            extra.push({ name: `${p.name} (ближний аэропорт)`, airport: { iata: a.iata, city: a.city } });
          }
        }
      }
      const all = [...options, ...extra];
      const choices = all.map((p) => ({
        iata: p.airport && p.airport.iata ? p.airport.iata : '',
        name: p.name,
      }));
      // Варианты храним в состоянии диалога: в callback_data кладём только индекс,
      // иначе кириллица вылезает за лимит Telegram (64 байта).
      const kb = all.map((p, i) => {
        const iata = p.airport && p.airport.iata ? p.airport.iata : '';
        const near = p.nearby_airports && p.nearby_airports[0] ? ` / ближайший ${p.nearby_airports[0].iata}` : '';
        return [{ text: `${p.name}${iata ? ` (${iata})` : ''}${near}`, callback_data: `place:${which}:${i}` }];
      });
      kb.push([{ text: 'Отмена', callback_data: 'cancel' }]);
      await setFs(env, chatId, { ...fs, [which + '_choices']: choices });
      await sendMessage(token, chatId, `Нашёл: ${list.map((p) => p.name).join(', ')}. Выберите вариант:`, {
        reply_markup: { inline_keyboard: kb },
      });
      return 'place_choices';
    }
    if (fs.step === 'threshold') {
      const v = parseInt(text.replace(/[^\d]/g, ''), 10);
      const next = { ...fs, threshold: Number.isFinite(v) && v > 0 ? v : null, step: 'confirm' };
      await setFs(env, chatId, next);
      return showConfirm(chatId, next, env, token);
    }
    if (fs.step === 'custom_dates') {
      const m = text.match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/g) || [];
      if (m.length < 2) {
        await sendMessage(token, chatId, 'Нужны две даты в формате ДД.ММ.ГГГГ, например: 01.01.2027 15.01.2027');
        return 'bad_dates';
      }
      const from = toIso(m[0]);
      const to = toIso(m[1]);
      if (!from || !to) {
        await sendMessage(token, chatId, 'Дата не понята. Формат: ДД.ММ.ГГГГ');
        return 'bad_dates';
      }
      const next = { ...fs, from, to, step: 'mode' };
      await setFs(env, chatId, next);
      await sendMessage(token, chatId, 'Режим поиска:', {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Прямые и связки', callback_data: 'mode:both' }],
            [{ text: 'Только прямые', callback_data: 'mode:direct' }],
            [{ text: 'Только связки', callback_data: 'mode:connections' }],
          ],
        },
      });
      return 'mode';
    }
  } catch (err) {
    await sendMessage(token, chatId, `Что-то пошло не так: ${String((err && err.message) || err)}`);
  }
  return 'ignored';
}

/* ── кнопки ─────────────────────────────────────────────────── */

async function handleCallback(cb, env, token) {
  const chatId = String(cb.message && cb.message.chat ? cb.message.chat.id : '');
  const data = cb.data || '';
  const fs = (await getFs(env, chatId)) || {};

  if (data === 'help') {
    await sendMessage(token, chatId, HELP);
    await answerCallback(token, cb.id);
    return 'help';
  }
  if (data === 'my' || data === 'my:list') {
    await listSubs(chatId, env, token);
    await answerCallback(token, cb.id);
    return 'my';
  }
  if (data === 'watch:start' || data === 'my:add') {
    await startWatch(chatId, env, token);
    await answerCallback(token, cb.id);
    return 'watch';
  }
  if (data === 'cancel') {
    await clearFs(env, chatId);
    await sendMessage(token, chatId, 'Отменено.');
    await answerCallback(token, cb.id);
    return 'cancel';
  }
  if (data.startsWith('place:')) {
    const parts = data.split(':');
    const which = parts[1];
    const idx = parseInt(parts[2], 10);
    const choices = (fs[which + '_choices'] || []);
    let picked = Number.isNaN(idx) ? null : choices[idx];
    if (!picked && parts.length >= 4) {
      // старый формат: place:<which>:<iata>:<название>
      picked = { iata: parts[2], name: parts.slice(3).join(':') };
    }
    const iata = picked ? picked.iata : '';
    const name = picked ? picked.name : '';
    if (!iata) {
      await sendMessage(token, chatId, 'У этого места нет ближайшего аэропорта в базе. Уточните город.');
      await answerCallback(token, cb.id);
      return 'place_no_airport';
    }
    const next = { ...fs, step: which === 'origin' ? 'destination' : 'dates', [which]: iata, [which + '_name']: name };
    await setFs(env, chatId, next);
    await sendMessage(token, chatId, which === 'origin'
      ? `Откуда: ${name} (${iata}). Куда летим?`
      : `Куда: ${name} (${iata}). Когда летим?`);
    if (which !== 'origin') await showDates(chatId, next, env, token);
    await answerCallback(token, cb.id);
    return 'place_pick';
  }
  if (data.startsWith('dates:')) {
    const [, kind] = data.split(':');
    let next;
    if (kind === 'custom') {
      next = { ...fs, step: 'custom_dates' };
      await sendMessage(token, chatId, 'Введите две даты: 01.01.2027 15.01.2027');
    } else {
      const [from, to] = presetDates(kind);
      next = { ...fs, from, to, step: 'mode' };
      await sendMessage(token, chatId, 'Режим поиска:', {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Прямые и связки', callback_data: 'mode:both' }],
            [{ text: 'Только прямые', callback_data: 'mode:direct' }],
            [{ text: 'Только связки', callback_data: 'mode:connections' }],
          ],
        },
      });
    }
    await setFs(env, chatId, next);
    await answerCallback(token, cb.id);
    return 'dates';
  }
  if (data.startsWith('mode:')) {
    const mode = data.split(':')[1];
    const next = { ...fs, mode, step: 'threshold' };
    await setFs(env, chatId, next);
    await sendMessage(token, chatId, 'Порог цены в рублях (пришлите число). Если не нужен — напишите «нет».');
    await answerCallback(token, cb.id);
    return 'mode';
  }
  if (data === 'confirm:yes') {
    const sub = makeSubscription({
      chat_id: chatId,
      origin: fs.origin,
      destination: fs.destination,
      origin_name: fs.origin_name || null,
      destination_name: fs.destination_name || null,
      from: fs.from,
      to: fs.to,
      mode: fs.mode,
      threshold: fs.threshold,
      interval_min: fs.interval_min || 15,
    });
    await saveSub(env, sub);
    await clearFs(env, chatId);
    const all = await subsOfUser(env, chatId);
    await sendMessage(token, chatId, `✅ Подписка создана.\n${routeLabel(sub)}, ${sub.from} — ${sub.to}\nРежим: ${modeLabel(sub.mode)}\nПорог: ${sub.threshold ? sub.threshold + ' ₽' : 'не задан'}\nПроверка: раз в ${sub.interval_min} мин.\n\nВсего подписок: ${all.length}`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: '➕ Добавить ещё', callback_data: 'my:add' }],
          [{ text: 'Мои подписки', callback_data: 'my' }],
        ],
      },
    });
    await answerCallback(token, cb.id);
    return 'created';
  }
  if (data === 'confirm:no') {
    await clearFs(env, chatId);
    await sendMessage(token, chatId, 'Не создаю. Можно начать заново: /watch');
    await answerCallback(token, cb.id);
    return 'cancelled';
  }
  if (data.startsWith('sub:')) {
    // sub:<action>:<id>
    const [, action, id] = data.split(':');
    const sub = await getSub(env, id);
    if (!sub || String(sub.chat_id) !== chatId) {
      await answerCallback(token, cb.id, 'Подписка не найдена');
      return 'sub_not_found';
    }
    if (action === 'off' || action === 'on') {
      sub.enabled = action === 'on';
      sub.next_check_at = 0;
      await saveSub(env, sub);
      await sendMessage(token, chatId, action === 'off' ? 'Подписка выключена.' : 'Подписка включена.');
      await listSubs(chatId, env, token);
      await answerCallback(token, cb.id);
      return 'sub_toggle';
    }
    if (action === 'check') {
      await sendMessage(token, chatId, 'Проверяю…');
      const { checkOne } = await import('./checker.js');
      const res = await checkOne(env, sub, { send: false });
      await sendMessage(token, chatId, await summaryFor(sub, res, env));
      await answerCallback(token, cb.id);
      return 'sub_check';
    }
    if (action === 'del') {
      await deleteSub(env, id);
      await sendMessage(token, chatId, 'Подписка удалена.');
      await answerCallback(token, cb.id);
      return 'sub_deleted';
    }
  }
  await answerCallback(token, cb.id).catch(() => {});
  return 'callback_ignored';
}

async function showDates(chatId, fs, env, token) {
  const presets = [
    { k: '7', t: 'Ближайшие 7 дней' },
    { k: '30', t: 'Ближайшие 30 дней' },
    { k: 'custom', t: 'Свой диапазон' },
  ];
  await sendMessage(token, chatId, 'Когда летим?', {
    reply_markup: { inline_keyboard: presets.map((p) => [{ text: p.t, callback_data: `dates:${p.k}` }]) },
  });
}

async function showConfirm(chatId, fs, env, token) {
  const lines = [
    'Проверьте подписку:',
    `${fs.origin} → ${fs.destination}`,
    `${fs.from} — ${fs.to}`,
    `Режим: ${modeLabel(fs.mode)}`,
    `Порог: ${fs.threshold ? fs.threshold + ' ₽' : 'не задан'}`,
  ];
  await sendMessage(token, chatId, lines.join('\n'), {
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Запустить', callback_data: 'confirm:yes' }],
        [{ text: 'Отмена', callback_data: 'confirm:no' }],
      ],
    },
  });
}

/**
 * /stop — отмена подписок (политика обработки персональных данных обещает эту команду).
 * Подписки удаляются, а не просто выключаются: после отписки данные не хранятся.
 */
async function stopSubs(chatId, env, token) {
  const subs = await subsOfUser(env, chatId);
  for (const s of subs) await deleteSub(env, s.id);
  await clearFs(env, chatId);
  if (!subs.length) {
    await sendMessage(token, chatId, 'Активных подписок нет — удалять нечего. Все данные по этому чату уже стёрты.');
    return 'stop_none';
  }
  await sendMessage(token, chatId, `Готово: отменено подписок — ${subs.length}. Данные по ним удалены, уведомления больше не придут.`);
  return 'stopped';
}

/** /delete_my_data — полное удаление данных пользователя. */
async function deleteMyData(chatId, env, token) {
  const subs = await subsOfUser(env, chatId);
  for (const s of subs) await deleteSub(env, s.id);
  await clearFs(env, chatId);
  await kvPut(env, `del:${chatId}`, new Date().toISOString());
  await sendMessage(token, chatId, 'Все мои данные удалены: подписки, история проверок и состояние диалога. Новых уведомлений не будет.');
  return 'deleted';
}

/**
 * /feedback — обращение к оператору. Текст складывается в очередь,
 * оператор читает её через /admin/feedback.
 */
async function feedback(chatId, text, env, token) {
  const body = text.split(/\s+/).slice(1).join(' ').trim();
  if (!body) {
    await sendMessage(token, chatId, 'Напишите текст обращения после команды: /feedback Ваш вопрос');
    return 'feedback_empty';
  }
  const list = (await kvGet(env, 'feedback:queue')) || [];
  list.push({ chat_id: chatId, text: body, at: new Date().toISOString() });
  while (list.length > 200) list.shift();
  await kvPut(env, 'feedback:queue', list);
  await sendMessage(token, chatId, 'Обращение принято. Оператор ответит в этом же чате — обычно в течение трёх рабочих дней.');
  // Оператору уходит уведомление сразу: очередь читается только вручную,
  // а обращение пользователя ждать не должно.
  const operator = String(env.OPERATOR_CHAT_ID || '');
  if (operator && operator !== chatId) {
    await sendMessage(token, operator,
      `Новое обращение с сайта «Стриж Авиабилеты».\n\nID чата: ${chatId}\n${body}\n\nОтветить: /reply ${chatId} текст ответа`);
  }
  return 'feedback';
}

/**
 * /reply <chat_id> <текст> — ответ оператора пользователю.
 * Команда доступна только оператору (OPERATOR_CHAT_ID).
 */
async function replyToUser(chatId, text, env, token) {
  const operator = String(env.OPERATOR_CHAT_ID || '');
  if (!operator || chatId !== operator) {
    await sendMessage(token, chatId, 'Команда доступна только оператору.');
    return 'reply_denied';
  }
  const parts = text.split(/\s+/).slice(1);
  const target = parts.shift();
  const body = parts.join(' ').trim();
  if (!target || !body) {
    await sendMessage(token, chatId, 'Формат: /reply <chat_id> текст ответа');
    return 'reply_bad_format';
  }
  await sendMessage(token, target, body);
  await sendMessage(token, chatId, 'Ответ отправлен.');
  return 'reply';
}

async function listSubs(chatId, env, token) {
  const subs = await subsOfUser(env, chatId);
  if (!subs.length) {
    await sendMessage(token, chatId, 'Подписок пока нет. Создать первую:', {
      reply_markup: { inline_keyboard: [[{ text: '➕ Добавить', callback_data: 'my:add' }]] },
    });
    return 'my_empty';
  }
  await sendMessage(token, chatId, `Мои подписки (${subs.length}). Каждая проверяется отдельно:`, {
    reply_markup: { inline_keyboard: [[{ text: '➕ Добавить', callback_data: 'my:add' }]] },
  });
  for (let i = 0; i < subs.length; i += 1) {
    const sub = subs[i];
    const sent = sub.last_sent || {};
    const prices = Object.entries(sent).map(([d, v]) => ({ date: d, price: v.price, kind: v.kind }));
    const min = prices.length ? prices.reduce((a, b) => (b.price < a.price ? b : a)) : null;
    const num = i + 1;
    const head = `${num}. ${routeLabel(sub)} · ${sub.from}—${sub.to} · ${modeLabel(sub.mode)}${sub.enabled ? '' : ' · выключена'}`;
    const body = min
      ? `минимум ${rub(min.price)} (${min.date}), дат: ${prices.length}\nпорог: ${sub.threshold ? rub(sub.threshold) : 'не задан'}\nпроверено: ${fmtTime(sub.last_checked)}`
      : 'цен пока нет';
    const kb = [[
      { text: sub.enabled ? 'Выключить' : 'Включить', callback_data: `sub:${sub.enabled ? 'off' : 'on'}:${sub.id}` },
      { text: 'Проверить', callback_data: `sub:check:${sub.id}` },
      { text: 'Удалить', callback_data: `sub:del:${sub.id}` },
    ]];
    await sendMessage(token, chatId, `${head}\n${body}`, { reply_markup: { inline_keyboard: kb } });
  }
  return 'my';
}

/** Подпись маршрута: коды + названия городов, если они сохранены. */
export function routeLabel(sub) {
  const o = sub.origin_name ? `${sub.origin} (${sub.origin_name})` : sub.origin;
  const d = sub.destination_name ? `${sub.destination} (${sub.destination_name})` : sub.destination;
  return `${o} → ${d}`;
}

/** Ищет подписку по номеру в списке или по id. */
export async function resolveSubArg(env, chatId, arg) {
  const subs = await subsOfUser(env, chatId);
  const byId = subs.find((s) => s.id === arg);
  if (byId) return byId;
  const n = parseInt(arg, 10);
  if (Number.isFinite(n) && n >= 1 && n <= subs.length) return subs[n - 1];
  return null;
}

async function answerCallbackSafe(token, id) {  if (!id) return;
  try {
    await answerCallback(token, id);
  } catch {
    /* ignore */
  }
}

async function summaryFor(sub, res, env) {
  let data;
  try {
    data = await fetchPrices({
      origin: sub.origin, destination: sub.destination, from: sub.from, to: sub.to, mode: sub.mode,
      maxTransfers: sub.max_transfers || 1,
    });
  } catch (err) {
    return `${sub.origin} → ${sub.destination}\nИсточник цен недоступен: ${String((err && err.message) || err)}`;
  }
  return summaryMessage(sub, { ...data.summary, reason: data.reason }, {
    chartUrl: chartUrl(sub.origin, sub.destination, sub.from, sub.to),
    lastChecked: new Date().toLocaleString('ru-RU'),
  });
}

function fmtTime(iso) {
  if (!iso) return 'ещё нет';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'ещё нет';
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function modeLabel(mode) {
  return { direct: 'только прямые', connections: 'только связки', both: 'прямые и связки' }[mode] || mode;
}

function presetDates(kind) {
  const d = new Date();
  const iso = (x) => x.toISOString().slice(0, 10);
  if (kind === '7') return [iso(new Date(d.getTime() + 864e5)), iso(new Date(d.getTime() + 8 * 864e5))];
  if (kind === '30') return [iso(new Date(d.getTime() + 864e5)), iso(new Date(d.getTime() + 31 * 864e5))];
  return [iso(new Date(d.getTime() + 864e5)), iso(new Date(d.getTime() + 31 * 864e5))];
}

function isoPlus(days) {
  return new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
}

function toIso(s) {
  const m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
}
