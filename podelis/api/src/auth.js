/**
 * Проверка подписи Telegram Mini App initData.
 *
 * Подпись: hash = HMAC-SHA256(key = secret_key, data_check_string),
 * secret_key = HMAC-SHA256(key = "WebAppData", msg = BOT_TOKEN).
 * data_check_string — пары key=value из initData (без hash), отсортированные по ключу,
 * соединённые переводом строки.
 *
 * Если initData нет или подпись неверна — гостевой режим: локальный id,
 * без привязки к Telegram.
 */

const enc = new TextEncoder();

export function bytesToHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmac(key, message, subtle) {
  const cryptoKey = await subtle.importKey(
    'raw',
    typeof key === 'string' ? enc.encode(key) : key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await subtle.sign('HMAC', cryptoKey, typeof message === 'string' ? enc.encode(message) : message);
  return new Uint8Array(sig);
}

export async function sha256Hex(message, subtle) {
  const sub = subtle || globalThis.crypto.subtle;
  const digest = await sub.digest('SHA-256', typeof message === 'string' ? enc.encode(message) : message);
  return bytesToHex(digest);
}

/**
 * @param {string} initData — сырая строка initData от Telegram
 * @param {string} botToken — токен бота
 * @param {SubtleCrypto} subtle — crypto.subtle
 * @returns {Promise<{ok: boolean, user?: object, reason?: string}>}
 */
export async function verifyInitData(initData, botToken, subtle) {
  if (!initData) return { ok: false, reason: 'no_init_data' };
  if (!botToken) return { ok: false, reason: 'no_bot_token' };
  let params;
  try {
    params = new URLSearchParams(initData);
  } catch (err) {
    return { ok: false, reason: 'bad_init_data' };
  }
  const hash = params.get('hash');
  if (!hash) return { ok: false, reason: 'no_hash' };
  params.delete('hash');
  params.delete('signature');

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');

  const secretKey = await hmac('WebAppData', botToken, subtle);
  const computed = bytesToHex(await hmac(secretKey, dataCheckString, subtle));
  if (computed.length !== hash.length) return { ok: false, reason: 'bad_signature' };
  let diff = 0;
  for (let i = 0; i < computed.length; i += 1) {
    diff |= computed.charCodeAt(i) ^ hash.charCodeAt(i);
  }
  if (diff !== 0) return { ok: false, reason: 'bad_signature' };

  const userRaw = params.get('user');
  let user = null;
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch (err) {
      user = null;
    }
  }
  if (!user || !user.id) return { ok: false, reason: 'no_user' };
  return { ok: true, user, auth_date: params.get('auth_date') };
}

/**
 * Определяет личность пользователя.
 * @returns {Promise<{id: string, tg_id: number|null, name: string, guest: boolean, reason?: string}>}
 */
export async function resolveUser(initData, guestId, botToken, subtle) {
  if (initData) {
    const check = await verifyInitData(initData, botToken, subtle);
    if (check.ok) {
      const name = [check.user.first_name, check.user.last_name].filter(Boolean).join(' ') || 'Участник';
      return {
        id: `tg:${check.user.id}`,
        tg_id: check.user.id,
        name,
        guest: false,
      };
    }
    if (guestId) return guestIdentity(guestId, check.reason);
    return { id: null, tg_id: null, name: 'Гость', guest: true, reason: check.reason };
  }
  if (guestId) return guestIdentity(guestId, 'guest_mode');
  return { id: null, tg_id: null, name: 'Гость', guest: true, reason: 'anonymous' };
}

function guestIdentity(guestId, reason) {
  const id = String(guestId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'guest';
  return { id: `guest:${id}`, tg_id: null, name: 'Гость', guest: true, reason };
}
