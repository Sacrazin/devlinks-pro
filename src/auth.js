import crypto from 'node:crypto';
import { db } from './db.js';

const COOKIE_NAME = 'devlinks_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Simple in-memory rate limiter for login attempts
const loginAttempts = new Map();
const MAX_ATTEMPTS = 12;
const WINDOW_MS = 5 * 60 * 1000;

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

export function isPasswordConfigured() {
  const row = db.prepare('SELECT id FROM auth_config WHERE id = 1').get();
  return Boolean(row);
}

export function setAdminPassword(newPassword) {
  const trimmed = String(newPassword ?? '');
  if (trimmed.length < 4) {
    throw new Error('A senha deve ter pelo menos 4 caracteres.');
  }
  const { hash, salt } = hashPassword(trimmed);
  db.prepare(`
    INSERT INTO auth_config (id, password_hash, password_salt, updated_at)
    VALUES (1, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      password_hash = excluded.password_hash,
      password_salt = excluded.password_salt,
      updated_at = datetime('now')
  `).run(hash, salt);
}

export function seedAdminPasswordFromEnv() {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass && !isPasswordConfigured()) {
    setAdminPassword(envPass);
  }
}

export function verifyAdminPassword(password) {
  const row = db.prepare('SELECT password_hash, password_salt FROM auth_config WHERE id = 1').get();
  if (!row) return false;
  return verifyHash(String(password ?? ''), row.password_hash, row.password_salt);
}

export function parseCookies(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    result[key] = decodeURIComponent(val);
  }
  return result;
}

export function cleanupExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

export function createSession(req, res) {
  cleanupExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(token, expiresAt);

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

export function destroyOtherSessions(currentToken) {
  if (currentToken) {
    db.prepare('DELETE FROM sessions WHERE token != ?').run(currentToken);
  } else {
    db.prepare('DELETE FROM sessions').run();
  }
}

export function getSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  const row = db.prepare('SELECT token, expires_at FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row.token;
}

export function requireAuth(req, res, next) {
  const token = getSessionToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Não autorizado. Faça login no painel.' });
  }
  req.sessionToken = token;
  next();
}

export function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= MAX_ATTEMPTS) {
    const secondsLeft = Math.ceil((entry.resetAt - now) / 1000);
    return { allowed: false, secondsLeft };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearLoginFailures(ip) {
  loginAttempts.delete(ip);
}
