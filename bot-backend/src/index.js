/**
 * Стриж Авиабилеты — backend на Cloudflare Worker.
 *
 * Что делает:
 *  1) POST /webhook — принимает обновления Telegram (проверяет X-Telegram-Bot-Api-Secret-Token),
 *     пересылает их python-админ-боту (переменная ADMIN_BOT_URL) и отвечает на /delete_my_data.
 *  2) GET /health — проверка живости.
 *  3) Cron (см. wrangler.toml) — раз в CHECK_INTERVAL_MINUTES минут проверяет цены
 *     через API Авиасейлс и отправляет уведомления подписчикам, у которых цена снизилась.
 *
 * Подписки хранятся в KV (namespace SUBSCRIPTIONS). Если KV не привязан — работает
 * в демо-режиме: цены берутся из заглушки, отправка сообщений не выполняется.
 */

const API = 'https://api.telegram.org';
const AVIASALES_PRICES = 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';

/** @typedef {{id:number, origin:string, destination:string, departDate:string, returnDate?:string, maxPrice?:number, lastPrice?:number}} Subscription */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return json({ ok: true, service: 'strizh-bot', now: new Date().toISOString() });
    }

    if (url.pathname === '/webhook' && request.method === 'POST') {
      // setWebhook без secret_token: проверяем заголовок вручную.
      const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
        return json({ ok: false, error: 'forbidden' }, 403);
      }
      const update = await request.json().catch(() => null);
      if (!update) return json({ ok: false, error: 'bad json' }, 400);

      const handled = await handleUpdate(update, env);
      // Пересылаем админ-боту (если настроен) — он и делает коммиты и деплой.
      if (env.ADMIN_BOT_URL) {
        await fetch(env.ADMIN_BOT_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(env.ADMIN_BOT_SECRET ? { 'x-bot-secret': env.ADMIN_BOT_SECRET } : {}),
          },
          body: JSON.stringify(update),
        }).catch(() => {});
      }
      return json({ ok: true, handled });
    }

    return json({ ok: false, error: 'not found' }, 404);
  },

  /** Проверка цен по расписанию cron-триггера. */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPriceChecks(env));
  },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function handleUpdate(update, env) {
  const message = update.message || update.edited_message;
  if (!message || !message.chat) return 'ignored';

  const text = (message.text || '').trim().toLowerCase();

  if (text.startsWith('/delete_my_data')) {
    await deleteUserData(message.chat.id, env);
    await sendTelegram(env, message.chat.id, 'Данные удалены. Подписки сняты.');
    return 'deleted';
  }
  if (text.startsWith('/stop') || text.startsWith('/unsubscribe')) {
    await removeSubscriptions(message.chat.id, env);
    await sendTelegram(env, message.chat.id, 'Вы отписались. Уведомлений больше не будет.');
    return 'unsubscribed';
  }
  if (text.startsWith('/start')) {
    await sendTelegram(
      env,
      message.chat.id,
      'Стриж Авиабилеты. Напишите маршрут и даты — например: "Южно-Сахалинск → Москва, 14–21 июля".',
    );
    return 'started';
  }
  return 'acknowledged';
}

/* ───────────────────────────── подписки в KV ───────────────────────────── */

async function listSubscriptions(env) {
  if (!env.SUBSCRIPTIONS) return [];
  const { keys } = await env.SUBSCRIPTIONS.list();
  const out = [];
  for (const key of keys) {
    const value = await env.SUBSCRIPTIONS.get(key.name, 'json');
    if (value) out.push(value);
  }
  return out;
}

async function removeSubscriptions(chatId, env) {
  if (!env.SUBSCRIPTIONS) return;
  const { keys } = await env.SUBSCRIPTIONS.list({ prefix: `sub:${chatId}:` });
  for (const key of keys) await env.SUBSCRIPTIONS.delete(key.name);
  await env.SUBSCRIPTIONS.delete(`user:${chatId}`);
}

async function deleteUserData(chatId, env) {
  await removeSubscriptions(chatId, env);
  if (env.SUBSCRIPTIONS) await env.SUBSCRIPTIONS.delete(`user:${chatId}`);
}

/* ───────────────────────────── проверка цен ───────────────────────────── */

async function runPriceChecks(env) {
  const subs = await listSubscriptions(env);
  if (!subs.length) return { checked: 0, notified: 0 };

  let notified = 0;
  for (const sub of subs) {
    const price = await fetchPrice(env, sub);
    if (price == null) continue;
    if (sub.lastPrice == null || price < sub.lastPrice) {
      const was = sub.lastPrice;
      await sendTelegram(
        env,
        sub.id,
        `Цена снизилась: ${sub.origin} → ${sub.destination}, ${sub.departDate}. ` +
          (was != null ? `Было ${was} ₽. ` : '') +
          `Стало ${price} ₽.`,
      );
      sub.lastPrice = price;
      notified += 1;
      if (env.SUBSCRIPTIONS) {
        await env.SUBSCRIPTIONS.put(`sub:${sub.id}:${sub.origin}-${sub.destination}`, JSON.stringify(sub));
      }
    }
  }
  return { checked: subs.length, notified };
}

/**
 * Возвращает минимальную цену по направлению или null.
 * Если задан AVIASALES_TOKEN — реальный запрос к Aviasales Data API,
 * иначе — заглушка с фиксированными демо-значениями.
 */
async function fetchPrice(env, sub) {
  const origin = cityCode(sub.origin);
  const destination = cityCode(sub.destination);
  if (!origin || !destination) return null;

  if (!env.AVIASALES_TOKEN) {
    // Заглушка: детерминированное «демо»-значение. Подставьте AVIASALES_TOKEN для реальных цен.
    const seed = [...`${origin}${destination}${sub.departDate}`].reduce((a, c) => a + c.charCodeAt(0), 0);
    return 9000 + (seed % 4000);
  }

  const params = new URLSearchParams({
    origin,
    destination,
    departure_at: sub.departDate,
    one_way: 'false',
    currency: 'rub',
    token: env.AVIASALES_TOKEN,
  });
  if (sub.returnDate) params.set('return_at', sub.returnDate);

  const resp = await fetch(`${AVIASALES_PRICES}?${params.toString()}`);
  if (!resp.ok) return null;
  const data = await resp.json();
  const prices = data?.data || [];
  if (!prices.length) return null;
  return Math.round(prices[0].price);
}

function cityCode(name) {
  const map = {
    'южно-сахалинск': 'UFO',
    'южно сахалинск': 'UFO',
    'хабаровск': 'KHV',
    'владивосток': 'VVO',
    'москва': 'SVO',
    'санкт-петербург': 'LED',
    'новосибирск': 'OVB',
    'иркутск': 'IKT',
    'якутск': 'YKS',
    'владимир': 'VVO',
  };
  return map[String(name).trim().toLowerCase()] || null;
}

/* ───────────────────────────── Telegram ───────────────────────────── */

async function sendTelegram(env, chatId, text) {
  if (!env.BOT_TOKEN) return false;
  const resp = await fetch(`${API}/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  return resp.ok;
}
