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

/* ── проверка initData Mini App ──────────────────────────────────────── */

function parseInitData(initData) {
  const out = {};
  if (!initData || typeof initData !== 'string') return out;
  for (const part of initData.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    out[decodeURIComponent(part.slice(0, eq))] = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
  }
  return out;
}

async function hmacSha256(keyBytes, message) {
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

function toHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Проверка подписи Telegram initData (Mini App).
 * Ключ — HMAC от токена бота с ключом "WebAppData".
 */
export async function verifyInitData(initData, botToken) {
  const fields = parseInitData(initData);
  const hash = fields.hash;
  if (!hash) return { ok: false, reason: 'no_hash' };
  if (!botToken) return { ok: false, reason: 'no_bot_token' };
  const dataCheckString = Object.keys(fields)
    .filter((k) => k !== 'hash' && k !== 'signature')
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join('\n');
  const secret = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
  const computed = toHex(await hmacSha256(secret, dataCheckString));
  if (computed !== hash) return { ok: false, reason: 'bad_hash' };
  let user = null;
  try { user = fields.user ? JSON.parse(fields.user) : null; } catch { user = null; }
  return { ok: true, user };
}
