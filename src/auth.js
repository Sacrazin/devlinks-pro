import crypto from 'node:crypto';
import {
  db,
  getUserById,
  getUserByUsername,
  getUserByEmail,
  getUserWithCredentialsByIdentifier,
  createUserAccount,
} from './db.js';
import { normalizeUsername, normalizeEmail } from './shared/validation.js';

const COOKIE_NAME = 'devlinks_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const RESET_TOKEN_TTL_MS = 1000 * 60 * 30; // 30 minutes
const MIN_PASSWORD_LENGTH = 6;

// In-memory rate limiters (keyed by action:ip)
const rateBuckets = new Map();

export function checkRateLimit(bucket, ip, { maxAttempts = 12, windowMs = 5 * 60 * 1000 } = {}) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= maxAttempts) {
    return { allowed: false, secondsLeft: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

export function recordRateHit(bucket, ip, { windowMs = 5 * 60 * 1000 } = {}) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
  } else {
    entry.count += 1;
  }
}

export function clearRateHits(bucket, ip) {
  rateBuckets.delete(`${bucket}:${ip}`);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function verifyHash(password, storedHash, salt) {
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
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

export function registerUser({ username, email, password, displayName = '' }) {
  const cleanUsername = normalizeUsername(username);
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = validateNewPassword(password);

  if (getUserByUsername(cleanUsername)) {
    throw new Error(`O @${cleanUsername} já está em uso. Escolha outro nome de usuário.`);
  }
  if (getUserByEmail(cleanEmail)) {
    throw new Error('Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.');
  }

  const { hash, salt } = hashPassword(cleanPassword);
  return createUserAccount({
    username: cleanUsername,
    email: cleanEmail,
    passwordHash: hash,
    passwordSalt: salt,
    displayName,
  });
}

export function authenticateUser({ identifier, password }) {
  const record = getUserWithCredentialsByIdentifier(identifier);
  if (!record) return null;
  const ok = verifyHash(String(password ?? ''), record.password_hash, record.password_salt);
  if (!ok) return null;
  return {
    id: record.id,
    username: record.username,
    email: record.email,
    role: record.role,
    created_at: record.created_at,
  };
}

export function verifyUserPassword(userId, password) {
  const record = db.prepare('SELECT password_hash, password_salt FROM users WHERE id = ?').get(userId);
  if (!record) return false;
  return verifyHash(String(password ?? ''), record.password_hash, record.password_salt);
}

export function setUserPassword(userId, newPassword) {
  const clean = validateNewPassword(newPassword);
  const { hash, salt } = hashPassword(clean);
  db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, userId);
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

export function cleanupExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

export function createSession(req, res, userId) {
  cleanupExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt
  );

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const cookieParts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) cookieParts.push('Secure');

  res.setHeader('Set-Cookie', cookieParts.join('; '));
  return token;
}

export function destroySession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

export function destroyOtherSessions(userId, currentToken) {
  if (currentToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, currentToken);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function destroyAllUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function getAuthContext(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = db
    .prepare('SELECT token, user_id, expires_at FROM sessions WHERE token = ?')
    .get(token);
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  const user = getUserById(row.user_id);
  if (!user) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return { sessionToken: row.token, user };
}

export function requireAuth(req, res, next) {
  const ctx = getAuthContext(req);
  if (!ctx) {
    return res.status(401).json({ error: 'Não autorizado. Faça login na sua conta.' });
  }
  req.sessionToken = ctx.sessionToken;
  req.user = ctx.user;
  next();
}

export function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Acesso restrito ao moderador.' });
  }
  next();
}

/* ==================== Password Reset ==================== */

export function createPasswordResetToken(email) {
  const cleanEmail = normalizeEmail(email);
  const user = getUserByEmail(cleanEmail);
  if (!user) return null;

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = Date.now() + RESET_TOKEN_TTL_MS;

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?').run(
      user.id,
      Date.now()
    );
    db.prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at, used) VALUES (?, ?, ?, 0)'
    ).run(tokenHash, user.id, expiresAt);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    user,
    rawToken,
    expiresMinutes: Math.round(RESET_TOKEN_TTL_MS / 60000),
  };
}

export function verifyPasswordResetToken(rawToken) {
  const clean = String(rawToken ?? '').trim();
  if (!clean) return null;
  const tokenHash = sha256Hex(clean);
  const row = db
    .prepare('SELECT token_hash, user_id, expires_at, used FROM password_resets WHERE token_hash = ?')
    .get(tokenHash);
  if (!row || row.used || row.expires_at <= Date.now()) return null;

  const user = getUserById(row.user_id);
  if (!user) return null;
  return { tokenHash, user };
}

export function consumePasswordResetToken(rawToken, newPassword) {
  const verified = verifyPasswordResetToken(rawToken);
  if (!verified) {
    throw new Error('Link de recuperação inválido ou expirado. Solicite um novo.');
  }

  const cleanPassword = validateNewPassword(newPassword);
  const { hash, salt } = hashPassword(cleanPassword);

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').run(
      hash,
      salt,
      verified.user.id
    );
    db.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?').run(verified.tokenHash);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(verified.user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return verified.user;
}
