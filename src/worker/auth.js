import { normalizeUsername, normalizeEmail } from '../shared/validation.js';
import {
  getUserById,
  getUserByUsername,
  getUserByEmail,
  getUserWithCredentialsByIdentifier,
  createUserAccount,
} from './db.js';

const COOKIE_NAME = 'devlinks_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const RESET_TOKEN_TTL_MS = 1000 * 60 * 30; // 30 minutes
const PBKDF2_ITERATIONS = 100000;
const MIN_PASSWORD_LENGTH = 6;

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

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(String(value)));
  return bytesToHex(new Uint8Array(digest));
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

export function validateNewPassword(password) {
  const str = String(password ?? '');
  if (str.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`A senha deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
  if (str.length > 128) {
    throw new Error('A senha deve ter no máximo 128 caracteres.');
  }
  return str;
}

export async function registerUser(db, { username, email, password, displayName = '' }) {
  const cleanUsername = normalizeUsername(username);
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = validateNewPassword(password);

  if (await getUserByUsername(db, cleanUsername)) {
    throw new Error(`O @${cleanUsername} já está em uso. Escolha outro nome de usuário.`);
  }
  if (await getUserByEmail(db, cleanEmail)) {
    throw new Error('Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.');
  }

  const { hash, salt } = await hashPassword(cleanPassword);
  return createUserAccount(db, {
    username: cleanUsername,
    email: cleanEmail,
    passwordHash: hash,
    passwordSalt: salt,
    displayName,
  });
}

export async function authenticateUser(db, { identifier, password }) {
  const record = await getUserWithCredentialsByIdentifier(db, identifier);
  if (!record) return null;
  const derived = await derivePbkdf2(String(password ?? ''), record.password_salt);
  const stored = hexToBytes(record.password_hash);
  if (!constantTimeEqual(derived, stored)) return null;
  return {
    id: record.id,
    username: record.username,
    email: record.email,
    role: record.role,
    created_at: record.created_at,
  };
}

export async function verifyUserPassword(db, userId, password) {
  const row = await db
    .prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
    .bind(userId)
    .first();
  if (!row) return false;
  const derived = await derivePbkdf2(String(password ?? ''), row.password_salt);
  const stored = hexToBytes(row.password_hash);
  return constantTimeEqual(derived, stored);
}

export async function setUserPassword(db, userId, newPassword) {
  const clean = validateNewPassword(newPassword);
  const { hash, salt } = await hashPassword(clean);
  await db
    .prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
    .bind(hash, salt, userId)
    .run();
}

/* ==================== Sessions ==================== */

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

export async function createSession(db, request, userId) {
  const now = Date.now();
  const token = randomHex(32);
  const expiresAt = now + SESSION_TTL_MS;

  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(token, userId, expiresAt),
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

export async function destroyOtherSessions(db, userId, currentToken) {
  if (currentToken) {
    await db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?')
      .bind(userId, currentToken)
      .run();
  } else {
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  }
}

export async function getAuthContext(db, request) {
  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = await db
    .prepare('SELECT token, user_id, expires_at FROM sessions WHERE token = ?')
    .bind(token)
    .first();
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }

  const user = await getUserById(db, row.user_id);
  if (!user) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }

  return { sessionToken: row.token, user };
}

/* ==================== Password Reset ==================== */

export async function createPasswordResetToken(db, email) {
  const cleanEmail = normalizeEmail(email);
  const user = await getUserByEmail(db, cleanEmail);
  if (!user) return null;

  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const expiresAt = now + RESET_TOKEN_TTL_MS;

  await db.batch([
    db.prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?').bind(user.id, now),
    db
      .prepare('INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)')
      .bind(tokenHash, user.id, expiresAt),
  ]);

  return {
    user,
    rawToken,
    expiresMinutes: Math.round(RESET_TOKEN_TTL_MS / 60000),
  };
}

export async function verifyPasswordResetToken(db, rawToken) {
  const clean = String(rawToken ?? '').trim();
  if (!clean) return null;
  const tokenHash = await sha256Hex(clean);
  const row = await db
    .prepare('SELECT token_hash, user_id, expires_at, used FROM password_resets WHERE token_hash = ?')
    .bind(tokenHash)
    .first();
  if (!row || row.used || row.expires_at <= Date.now()) return null;

  const user = await getUserById(db, row.user_id);
  if (!user) return null;
  return { tokenHash, user };
}

export async function consumePasswordResetToken(db, rawToken, newPassword) {
  const verified = await verifyPasswordResetToken(db, rawToken);
  if (!verified) {
    throw new Error('Link de recuperação inválido ou expirado. Solicite um novo.');
  }

  const cleanPassword = validateNewPassword(newPassword);
  const { hash, salt } = await hashPassword(cleanPassword);

  await db.batch([
    db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?')
      .bind(hash, salt, verified.user.id),
    db.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?').bind(verified.tokenHash),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(verified.user.id),
  ]);

  return verified.user;
}

/* ==================== Rate Limiting (D1-backed) ==================== */

export async function checkRateLimit(db, bucket, ip, { maxAttempts = 12 } = {}) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, reset_at FROM login_attempts WHERE ip = ?')
    .bind(key)
    .first();
  if (!row || now > row.reset_at) {
    return { allowed: true };
  }
  if (row.count >= maxAttempts) {
    const secondsLeft = Math.ceil((row.reset_at - now) / 1000);
    return { allowed: false, secondsLeft };
  }
  return { allowed: true };
}

export async function recordRateHit(db, bucket, ip, { windowMs = 5 * 60 * 1000 } = {}) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const row = await db
    .prepare('SELECT count, reset_at FROM login_attempts WHERE ip = ?')
    .bind(key)
    .first();
  if (!row || now > row.reset_at) {
    await db
      .prepare('INSERT OR REPLACE INTO login_attempts (ip, count, reset_at) VALUES (?, 1, ?)')
      .bind(key, now + windowMs)
      .run();
  } else {
    await db
      .prepare('UPDATE login_attempts SET count = count + 1 WHERE ip = ?')
      .bind(key)
      .run();
  }
}

export async function clearRateHits(db, bucket, ip) {
  const key = `${bucket}:${ip}`;
  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(key).run();
}
