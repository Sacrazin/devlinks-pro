const COOKIE_NAME = 'devlinks_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const PBKDF2_ITERATIONS = 100000;
const MAX_ATTEMPTS = 12;
const WINDOW_MS = 5 * 60 * 1000;

const textEncoder = new TextEncoder();

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  const clean = String(hex ?? '').trim();
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  if (typeof crypto.subtle?.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(password, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return new Uint8Array(derived);
}

async function hashPassword(password) {
  const salt = randomHex(16);
  const derived = await derivePbkdf2(password, salt);
  return { hash: bytesToHex(derived), salt };
}

export async function isPasswordConfigured(db) {
  const row = await db.prepare('SELECT id FROM auth_config WHERE id = 1').first();
  return Boolean(row);
}

export async function setAdminPassword(db, newPassword) {
  const trimmed = String(newPassword ?? '');
  if (trimmed.length < 4) {
    throw new Error('A senha deve ter pelo menos 4 caracteres.');
  }
  const { hash, salt } = await hashPassword(trimmed);
  await db
    .prepare(
      `INSERT INTO auth_config (id, password_hash, password_salt, updated_at)
       VALUES (1, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         password_hash = excluded.password_hash,
         password_salt = excluded.password_salt,
         updated_at = datetime('now')`
    )
    .bind(hash, salt)
    .run();
}

export async function seedAdminPasswordFromEnv(db, env) {
  const envPass = String(env?.ADMIN_PASSWORD ?? '').trim();
  if (envPass && !(await isPasswordConfigured(db))) {
    await setAdminPassword(db, envPass);
  }
}

export async function verifyAdminPassword(db, password) {
  const row = await db
    .prepare('SELECT password_hash, password_salt FROM auth_config WHERE id = 1')
    .first();
  if (!row) return false;
  const derived = await derivePbkdf2(String(password ?? ''), row.password_salt);
  const stored = hexToBytes(row.password_hash);
  return constantTimeEqual(derived, stored);
}

export function parseCookies(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export async function createSession(db, request) {
  const now = Date.now();
  const token = randomHex(32);
  const expiresAt = now + SESSION_TTL_MS;

  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').bind(token, expiresAt),
  ]);

  const url = new URL(request.url);
  const isHttps =
    url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';

  const cookieParts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) cookieParts.push('Secure');

  return { token, setCookie: cookieParts.join('; ') };
}

export async function destroySession(db, request) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[COOKIE_NAME];
  if (token) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  }
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export async function destroyOtherSessions(db, currentToken) {
  if (currentToken) {
    await db.prepare('DELETE FROM sessions WHERE token != ?').bind(currentToken).run();
  } else {
    await db.prepare('DELETE FROM sessions').run();
  }
}

export async function getSessionToken(db, request) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = await db
    .prepare('SELECT token, expires_at FROM sessions WHERE token = ?')
    .bind(token)
    .first();
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  return row.token;
}

export async function checkLoginRateLimit(db, ip) {
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, reset_at FROM login_attempts WHERE ip = ?')
    .bind(ip)
    .first();
  if (!row || now > row.reset_at) {
    return { allowed: true };
  }
  if (row.count >= MAX_ATTEMPTS) {
    const secondsLeft = Math.ceil((row.reset_at - now) / 1000);
    return { allowed: false, secondsLeft };
  }
  return { allowed: true };
}

export async function recordLoginFailure(db, ip) {
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, reset_at FROM login_attempts WHERE ip = ?')
    .bind(ip)
    .first();
  if (!row || now > row.reset_at) {
    await db
      .prepare('INSERT OR REPLACE INTO login_attempts (ip, count, reset_at) VALUES (?, 1, ?)')
      .bind(ip, now + WINDOW_MS)
      .run();
  } else {
    await db
      .prepare('UPDATE login_attempts SET count = count + 1 WHERE ip = ?')
      .bind(ip)
      .run();
  }
}

export async function clearLoginFailures(db, ip) {
  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
}
