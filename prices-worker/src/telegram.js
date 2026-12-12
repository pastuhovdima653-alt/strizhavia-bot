/**
 * Проверка Telegram initData (Mini App).
 *
 * Telegram передаёт в окно приложения строку initData вида
 *   auth_date=1700000000&user=%7B...%7D&hash=<sha256>&query_id=...
 * Подпись делается ключом, производным от токена бота:
 *   secret = HMAC_SHA256(key="WebAppData", msg=bot_token)
 *   hash   = HMAC_SHA256(key=secret, msg=data_check_string)
 * где data_check_string — пары key=value, отсортированные по ключу, через "\n",
 * без поля hash.
 *
 * Токен бота берётся из переменной окружения PRICE_BOT_TOKEN (секрет воркера).
 * Если токен не задан, проверка невозможна — отдаём честный статус,
 * а не делаем вид, что initData проверен.
 */

function parseInitData(initData) {
  const out = {};
  if (!initData || typeof initData !== 'string') return out;
  for (const part of initData.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = decodeURIComponent(part.slice(0, eq));
    const value = decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
    out[key] = value;
  }
  return out;
}

async function hmac(keyBytes, message) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(message));
  return new Uint8Array(sig);
}

function toHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {string} initData
 * @param {string} botToken токен бота, которому принадлежит Mini App
 * @returns {Promise<{ok:boolean, reason?:string, user?:object, auth_date?:number}>}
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

  const secret = await hmac(new TextEncoder().encode('WebAppData'), botToken);
  const computed = toHex(await hmac(secret, dataCheckString));
  if (computed !== hash) return { ok: false, reason: 'bad_hash' };

  let user = null;
  try { user = fields.user ? JSON.parse(fields.user) : null; } catch { user = null; }
  return {
    ok: true,
    user,
    auth_date: Number(fields.auth_date) || null,
    start_param: fields.start_param || null,
  };
}

/** Короткое описание пользователя для интерфейса. */
export function describeUser(user) {
  if (!user) return null;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ');
  const handle = user.username ? '@' + user.username : null;
  return {
    id: user.id ?? null,
    name: name || handle || 'пользователь Telegram',
    handle,
  };
}
