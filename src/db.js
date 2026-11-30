import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  ALLOWED_SOCIAL_PLATFORMS,
  sanitizeUrl,
} from './shared/validation.js';

export { ALLOWED_SOCIAL_PLATFORMS, sanitizeUrl };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data');

export const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(ROOT_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Keep prototype multi-user DB separate from single-user devlinks.db on main branch
const dbPath = path.join(DATA_DIR, 'devlinks-multi.db');
export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '@usuario',
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    default_theme TEXT NOT NULL DEFAULT 'dark',
    footer_text TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS socials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    url TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_links_user ON links(user_id, position, id);
  CREATE INDEX IF NOT EXISTS idx_socials_user ON socials(user_id, position, id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);
`);

function hashSeedPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

function seedInitialOwnerIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c ?? 0;
  if (count > 0) return;

  // Try to import existing single-user data from data/devlinks.db if present
  const legacyPath = path.join(DATA_DIR, 'devlinks.db');
  let legacyProfile = null;
  let legacyLinks = [];
  let legacySocials = [];

  if (fs.existsSync(legacyPath)) {
    try {
      const legacyDb = new DatabaseSync(legacyPath, { readOnly: true });
      legacyProfile = legacyDb
        .prepare('SELECT display_name, handle, bio, avatar_url, default_theme, footer_text FROM profile WHERE id = 1')
        .get();
      legacyLinks = legacyDb
        .prepare('SELECT title, url, subtitle, icon, is_active, position FROM links ORDER BY position ASC, id ASC')
        .all();
      legacySocials = legacyDb
        .prepare('SELECT platform, url, label, is_active, position FROM socials ORDER BY position ASC, id ASC')
        .all();
      legacyDb.close();
    } catch {
      // Fall back to default starter seed
    }
  }

  const defaultPass = process.env.ADMIN_PASSWORD?.trim() || '123456';
  const defaultEmail = process.env.OWNER_EMAIL?.trim() || 'sacrazin@devlinks.local';
  const { hash, salt } = hashSeedPassword(defaultPass);

  db.exec('BEGIN');
  try {
    const userRes = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, password_salt, role)
         VALUES (?, ?, ?, ?, 'owner')`
      )
      .run('sacrazin', defaultEmail, hash, salt);

    const ownerId = Number(userRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO profiles (user_id, display_name, handle, bio, avatar_url, default_theme, footer_text)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ownerId,
      legacyProfile?.display_name ?? 'Mateus',
      legacyProfile?.handle ?? '@sacrazin',
      legacyProfile?.bio ?? 'Bem-vindo ao meu cantinho de links e plataformas.',
      legacyProfile?.avatar_url ?? '',
      legacyProfile?.default_theme === 'light' ? 'light' : 'dark',
      legacyProfile?.footer_text ?? 'Feito com ♥ por @sacrazin'
    );

    const insertLink = db.prepare(`
      INSERT INTO links (user_id, title, url, subtitle, icon, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    if (legacyLinks.length > 0) {
      legacyLinks.forEach((l, idx) => {
        insertLink.run(ownerId, l.title, l.url, l.subtitle || '', l.icon || '', l.is_active ? 1 : 0, idx);
      });
    } else {
      const starterLinks = [
        ['Meu Portfólio / GitHub', 'https://github.com/sacrazin', 'Projetos e experimentos de desenvolvimento web', 'code'],
        ['Melhor jogo já feito', 'https://store.steampowered.com/', 'Você pode editar este link no painel', 'gamepad'],
      ];
      starterLinks.forEach(([title, url, subtitle, icon], idx) => {
        insertLink.run(ownerId, title, url, subtitle, icon, 1, idx);
      });
    }

    const insertSocial = db.prepare(`
      INSERT INTO socials (user_id, platform, url, label, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    if (legacySocials.length > 0) {
      legacySocials.forEach((s, idx) => {
        insertSocial.run(ownerId, s.platform, s.url, s.label || '', s.is_active ? 1 : 0, idx);
      });
    } else {
      const starterSocials = [
        ['discord', 'https://discord.com/', 'Discord'],
        ['github', 'https://github.com/sacrazin', 'GitHub'],
        ['steam', 'https://store.steampowered.com/', 'Steam'],
      ];
      starterSocials.forEach(([platform, url, label], idx) => {
        insertSocial.run(ownerId, platform, url, label, 1, idx);
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

seedInitialOwnerIfEmpty();

/* ==================== Users ==================== */

export function getPrimaryUser() {
  return (
    db
      .prepare("SELECT id, username, email, role, created_at FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
      .get() ||
    db.prepare('SELECT id, username, email, role, created_at FROM users ORDER BY id ASC LIMIT 1').get() ||
    null
  );
}

export function getUserById(userId) {
  return (
    db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE id = ?')
      .get(userId) || null
  );
}

export function getUserByUsername(username) {
  const clean = String(username ?? '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return null;
  return (
    db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE username = ?')
      .get(clean) || null
  );
}

export function getUserByEmail(email) {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!clean) return null;
  return (
    db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE email = ?')
      .get(clean) || null
  );
}

export function getUserWithCredentialsByIdentifier(identifier) {
  const raw = String(identifier ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('@') && !raw.startsWith('@')) {
    return db.prepare('SELECT * FROM users WHERE email = ?').get(raw) || null;
  }
  const cleanUser = raw.replace(/^@+/, '');
  return db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUser) || null;
}

export function createUserAccount({ username, email, passwordHash, passwordSalt, displayName = '' }) {
  const role = (db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c ?? 0) === 0 ? 'owner' : 'user';
  const cleanDisplay = String(displayName ?? '').trim().slice(0, 80) || username;

  db.exec('BEGIN');
  try {
    const res = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, password_salt, role)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(username, email, passwordHash, passwordSalt, role);

    const userId = Number(res.lastInsertRowid);

    db.prepare(
      `INSERT INTO profiles (user_id, display_name, handle, bio, avatar_url, default_theme, footer_text)
       VALUES (?, ?, ?, ?, '', 'dark', ?)`
    ).run(
      userId,
      cleanDisplay,
      `@${username}`,
      'Bem-vindo à minha página de links!',
      `Feito com ♥ por @${username}`
    );

    db.exec('COMMIT');
    return getUserById(userId);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateUserEmail(userId, email) {
  const existing = db
    .prepare('SELECT id FROM users WHERE email = ? AND id != ?')
    .get(email, userId);
  if (existing) {
    throw new Error('Este e-mail já está em uso por outra conta.');
  }
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, userId);
  return getUserById(userId);
}

/* ==================== Profiles ==================== */

export function getProfile(userId) {
  return db
    .prepare(
      `SELECT display_name, handle, bio, avatar_url, default_theme, footer_text, updated_at
       FROM profiles WHERE user_id = ?`
    )
    .get(userId);
}

export function updateProfile(userId, { display_name, handle, bio, avatar_url, default_theme, footer_text }) {
  const current = getProfile(userId);
  if (!current) throw new Error('Perfil não encontrado.');

  const nextDisplayName =
    display_name !== undefined ? String(display_name).trim().slice(0, 80) : current.display_name;
  const rawHandle = handle !== undefined ? String(handle).trim().slice(0, 50) : current.handle;
  const nextHandle = rawHandle || current.handle;
  const nextBio = bio !== undefined ? String(bio).trim().slice(0, 260) : current.bio;
  const nextTheme =
    default_theme === 'light' ? 'light' : default_theme === 'dark' ? 'dark' : current.default_theme;
  const nextFooter =
    footer_text !== undefined ? String(footer_text).trim().slice(0, 120) : current.footer_text;

  let nextAvatar = current.avatar_url;
  if (avatar_url !== undefined) {
    const trimmed = String(avatar_url).trim();
    if (!trimmed) {
      nextAvatar = '';
    } else {
      const sanitized = sanitizeUrl(trimmed, { allowMailto: false, allowRelativeUpload: true });
      if (!sanitized) {
        throw new Error('URL da imagem de perfil inválida.');
      }
      nextAvatar = sanitized;
    }
  }

  db.prepare(`
    UPDATE profiles
    SET display_name = ?, handle = ?, bio = ?, avatar_url = ?, default_theme = ?, footer_text = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `).run(nextDisplayName, nextHandle, nextBio, nextAvatar, nextTheme, nextFooter, userId);

  return getProfile(userId);
}

export function isAvatarReferencedElsewhere(avatarUrl, excludeUserId) {
  if (!avatarUrl) return false;
  const row = db
    .prepare('SELECT user_id FROM profiles WHERE avatar_url = ? AND user_id != ? LIMIT 1')
    .get(avatarUrl, excludeUserId);
  return Boolean(row);
}

/* ==================== Links ==================== */

export function getLinks(userId, { activeOnly = false } = {}) {
  if (activeOnly) {
    return db
      .prepare(`
        SELECT id, title, url, subtitle, icon, is_active, position
        FROM links WHERE user_id = ? AND is_active = 1
        ORDER BY position ASC, id ASC
      `)
      .all(userId);
  }
  return db
    .prepare(`
      SELECT id, title, url, subtitle, icon, is_active, position
      FROM links WHERE user_id = ?
      ORDER BY position ASC, id ASC
    `)
    .all(userId);
}

export function createLink(userId, { title, url, subtitle = '', icon = '', is_active = 1 }) {
  const cleanTitle = String(title ?? '').trim().slice(0, 100);
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  const cleanUrl = sanitizeUrl(url);
  if (!cleanUrl) throw new Error('Informe uma URL válida para o link.');

  const cleanSubtitle = String(subtitle ?? '').trim().slice(0, 140);
  const cleanIcon = String(icon ?? '').trim().slice(0, 32);
  const activeVal = is_active ? 1 : 0;

  const row = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM links WHERE user_id = ?')
    .get(userId);
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = db
    .prepare(`
      INSERT INTO links (user_id, title, url, subtitle, icon, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(userId, cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, nextPos);

  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ? AND user_id = ?')
    .get(result.lastInsertRowid, userId);
}

export function updateLink(userId, id, fields) {
  const existing = db.prepare('SELECT * FROM links WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) return null;

  const cleanTitle =
    fields.title !== undefined ? String(fields.title).trim().slice(0, 100) : existing.title;
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  let cleanUrl = existing.url;
  if (fields.url !== undefined) {
    const sanitized = sanitizeUrl(fields.url);
    if (!sanitized) throw new Error('Informe uma URL válida para o link.');
    cleanUrl = sanitized;
  }

  const cleanSubtitle =
    fields.subtitle !== undefined ? String(fields.subtitle).trim().slice(0, 140) : existing.subtitle;
  const cleanIcon =
    fields.icon !== undefined ? String(fields.icon).trim().slice(0, 32) : existing.icon;
  const activeVal =
    fields.is_active !== undefined ? (fields.is_active ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE links
    SET title = ?, url = ?, subtitle = ?, icon = ?, is_active = ?
    WHERE id = ? AND user_id = ?
  `).run(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, id, userId);

  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ? AND user_id = ?')
    .get(id, userId);
}

export function deleteLink(userId, id) {
  const result = db.prepare('DELETE FROM links WHERE id = ? AND user_id = ?').run(id, userId);
  return result.changes > 0;
}

export function reorderLinks(userId, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  const stmt = db.prepare('UPDATE links SET position = ? WHERE id = ? AND user_id = ?');
  db.exec('BEGIN');
  try {
    ids.forEach((id, index) => {
      stmt.run(index, Number(id), userId);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getLinks(userId);
}

/* ==================== Socials / Platforms ==================== */

export function getSocials(userId, { activeOnly = false } = {}) {
  if (activeOnly) {
    return db
      .prepare(`
        SELECT id, platform, url, label, is_active, position
        FROM socials WHERE user_id = ? AND is_active = 1
        ORDER BY position ASC, id ASC
      `)
      .all(userId);
  }
  return db
    .prepare(`
      SELECT id, platform, url, label, is_active, position
      FROM socials WHERE user_id = ?
      ORDER BY position ASC, id ASC
    `)
    .all(userId);
}

export function createSocial(userId, { platform, url, label = '', is_active = 1 }) {
  const cleanPlatform = String(platform ?? '').trim().toLowerCase();
  if (!ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform)) {
    throw new Error('Plataforma inválida.');
  }

  let rawUrl = String(url ?? '').trim();
  if (cleanPlatform === 'email' && rawUrl && !rawUrl.toLowerCase().startsWith('mailto:')) {
    rawUrl = `mailto:${rawUrl}`;
  }

  const cleanUrl = sanitizeUrl(rawUrl, { allowMailto: true });
  if (!cleanUrl) throw new Error('Informe uma URL (ou e-mail) válida.');

  const cleanLabel = String(label ?? '').trim().slice(0, 60);
  const activeVal = is_active ? 1 : 0;

  const row = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM socials WHERE user_id = ?')
    .get(userId);
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = db
    .prepare(`
      INSERT INTO socials (user_id, platform, url, label, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(userId, cleanPlatform, cleanUrl, cleanLabel, activeVal, nextPos);

  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ? AND user_id = ?')
    .get(result.lastInsertRowid, userId);
}

export function updateSocial(userId, id, fields) {
  const existing = db.prepare('SELECT * FROM socials WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) return null;

  const cleanPlatform =
    fields.platform !== undefined
      ? String(fields.platform).trim().toLowerCase()
      : existing.platform;

  if (!ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform)) {
    throw new Error('Plataforma inválida.');
  }

  let cleanUrl = existing.url;
  if (fields.url !== undefined) {
    let rawUrl = String(fields.url).trim();
    if (cleanPlatform === 'email' && rawUrl && !rawUrl.toLowerCase().startsWith('mailto:')) {
      rawUrl = `mailto:${rawUrl}`;
    }
    const sanitized = sanitizeUrl(rawUrl, { allowMailto: true });
    if (!sanitized) throw new Error('Informe uma URL (ou e-mail) válida.');
    cleanUrl = sanitized;
  }

  const cleanLabel =
    fields.label !== undefined ? String(fields.label).trim().slice(0, 60) : existing.label;
  const activeVal =
    fields.is_active !== undefined ? (fields.is_active ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE socials
    SET platform = ?, url = ?, label = ?, is_active = ?
    WHERE id = ? AND user_id = ?
  `).run(cleanPlatform, cleanUrl, cleanLabel, activeVal, id, userId);

  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ? AND user_id = ?')
    .get(id, userId);
}

export function deleteSocial(userId, id) {
  const result = db.prepare('DELETE FROM socials WHERE id = ? AND user_id = ?').run(id, userId);
  return result.changes > 0;
}

export function reorderSocials(userId, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  const stmt = db.prepare('UPDATE socials SET position = ? WHERE id = ? AND user_id = ?');
  db.exec('BEGIN');
  try {
    ids.forEach((id, index) => {
      stmt.run(index, Number(id), userId);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getSocials(userId);
}

/* ==================== Backup / Restore ==================== */

export function importBackupData(userId, payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Arquivo de backup inválido.');
  }
  const { profile, links, socials } = payload;
  if (!profile || !Array.isArray(links) || !Array.isArray(socials)) {
    throw new Error('Estrutura do backup incompleta (esperado: profile, links, socials).');
  }

  db.exec('BEGIN');
  try {
    updateProfile(userId, {
      display_name: profile.display_name ?? '',
      handle: profile.handle ?? undefined,
      bio: profile.bio ?? '',
      avatar_url: profile.avatar_url ?? '',
      default_theme: profile.default_theme === 'light' ? 'light' : 'dark',
      footer_text: profile.footer_text ?? '',
    });

    db.prepare('DELETE FROM links WHERE user_id = ?').run(userId);
    const insertLink = db.prepare(`
      INSERT INTO links (user_id, title, url, subtitle, icon, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    links.forEach((item, idx) => {
      const cleanTitle = String(item?.title ?? '').trim().slice(0, 100);
      const cleanUrl = sanitizeUrl(item?.url);
      if (cleanTitle && cleanUrl) {
        insertLink.run(
          userId,
          cleanTitle,
          cleanUrl,
          String(item?.subtitle ?? '').trim().slice(0, 140),
          String(item?.icon ?? '').trim().slice(0, 32),
          item?.is_active === 0 || item?.is_active === false ? 0 : 1,
          idx
        );
      }
    });

    db.prepare('DELETE FROM socials WHERE user_id = ?').run(userId);
    const insertSocial = db.prepare(`
      INSERT INTO socials (user_id, platform, url, label, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    socials.forEach((item, idx) => {
      const cleanPlatform = String(item?.platform ?? '').trim().toLowerCase();
      let rawUrl = String(item?.url ?? '').trim();
      if (cleanPlatform === 'email' && rawUrl && !rawUrl.toLowerCase().startsWith('mailto:')) {
        rawUrl = `mailto:${rawUrl}`;
      }
      const cleanUrl = sanitizeUrl(rawUrl, { allowMailto: true });
      if (ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform) && cleanUrl) {
        insertSocial.run(
          userId,
          cleanPlatform,
          cleanUrl,
          String(item?.label ?? '').trim().slice(0, 60),
          item?.is_active === 0 || item?.is_active === false ? 0 : 1,
          idx
        );
      }
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    profile: getProfile(userId),
    links: getLinks(userId),
    socials: getSocials(userId),
  };
}

/* ==================== App Settings & Owner Moderation ==================== */

export function isRegistrationEnabled() {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'allow_registration'")
    .get();
  if (!row) return true;
  return row.value !== '0' && row.value !== 'false';
}

export function setRegistrationEnabled(enabled) {
  const value = enabled ? '1' : '0';
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES ('allow_registration', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(value);
  return isRegistrationEnabled();
}

export function getModerationStats() {
  const totalUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c ?? 0;
  const totalLinks = db.prepare('SELECT COUNT(*) AS c FROM links').get()?.c ?? 0;
  const totalSocials = db.prepare('SELECT COUNT(*) AS c FROM socials').get()?.c ?? 0;
  return {
    totalUsers,
    totalLinks,
    totalSocials,
    allowRegistration: isRegistrationEnabled(),
  };
}

export function listAllUsersForModeration() {
  return db
    .prepare(`
      SELECT
        u.id,
        u.username,
        u.email,
        u.role,
        u.created_at,
        COALESCE(p.display_name, '') AS display_name,
        COALESCE(p.avatar_url, '') AS avatar_url,
        (SELECT COUNT(*) FROM links l WHERE l.user_id = u.id) AS links_count,
        (SELECT COUNT(*) FROM socials s WHERE s.user_id = u.id) AS socials_count
      FROM users u
      LEFT JOIN profiles p ON p.user_id = u.id
      ORDER BY CASE WHEN u.role = 'owner' THEN 0 ELSE 1 END, u.created_at DESC, u.id DESC
    `)
    .all();
}

export function deleteUserAccountById(targetUserId, actingOwnerId) {
  const target = db
    .prepare('SELECT id, username, role FROM users WHERE id = ?')
    .get(targetUserId);
  if (!target) return null;
  if (target.id === actingOwnerId) {
    throw new Error('Você não pode excluir sua própria conta de moderador.');
  }
  if (target.role === 'owner') {
    throw new Error('Não é possível excluir uma conta com papel owner.');
  }

  const profile = getProfile(target.id);
  const avatarUrl = profile?.avatar_url || '';

  const res = db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  if (res.changes === 0) return null;

  return {
    deleted: true,
    username: target.username,
    avatarUrl,
  };
}
