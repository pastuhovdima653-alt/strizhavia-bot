// Telegram Bot API: только long polling (getUpdates). Никаких setWebhook/deleteWebhook.
const API = 'https://api.telegram.org';

export function apiUrl(token, method) {
  return `${API}/bot${token}/${method}`;
}

export async function call(token, method, body) {
  const res = await fetch(apiUrl(token, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${method}: не-JSON ответ (HTTP ${res.status})`);
  }
  if (!data.ok) throw new Error(`${method}: ${data.description || res.status}`);
  return data.result;
}

export async function getUpdates(token, offset, timeout = 0) {
  return call(token, 'getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] });
}

export async function sendMessage(token, chatId, text, extra = {}) {
  return call(token, 'sendMessage', { chat_id: chatId, text, ...extra });
}

export async function answerCallback(token, callbackId, text) {
  return call(token, 'answerCallbackQuery', { callback_query_id: callbackId, text });
}

export async function setMyCommands(token, commands) {
  return call(token, 'setMyCommands', { commands, language_code: 'ru' });
}
