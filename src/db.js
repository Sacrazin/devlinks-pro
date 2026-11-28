import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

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

const dbPath = path.join(DATA_DIR, 'devlinks.db');
export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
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
    platform TEXT NOT NULL,
    url TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS auth_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

export const ALLOWED_SOCIAL_PLATFORMS = new Set([
  'discord',
  'instagram',
  'youtube',
  'github',
  'steam',
  'roblox',
  'x',
  'linkedin',
  'tiktok',
  'twitch',
  'spotify',
  'whatsapp',
  'email',
  'globe',
]);

export function sanitizeUrl(rawUrl, { allowMailto = true, allowRelativeUpload = false } = {}) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return '';

  if (allowRelativeUpload && value.startsWith('/uploads/')) {
    return value;
  }

  if (allowMailto && /^mailto:[^\s]+@[^\s]+$/i.test(value)) {
    return value;
  }

  let candidate = value;
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (allowMailto && (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:')) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function seedIfEmpty() {
  const existing = db.prepare('SELECT id FROM profile WHERE id = 1').get();
  if (existing) return;

  db.prepare(`
    INSERT INTO profile (id, display_name, handle, bio, avatar_url, default_theme, footer_text)
    VALUES (1, ?, ?, ?, ?, ?, ?)
  `).run(
    'Sacrazin',
    '@sacrazin',
    'Bem-vindo ao meu cantinho de links, projetos e aleatoriedades.',
    '',
    'dark',
    'Feito com ♥ por @sacrazin'
  );

  const insertLink = db.prepare(`
    INSERT INTO links (title, url, subtitle, icon, is_active, position)
    VALUES (?, ?, ?, ?, 1, ?)
  `);

  const starterLinks = [
    ['Meu Portfólio / GitHub', 'https://github.com/sacrazin', 'Projetos e experimentos de desenvolvimento web', 'code', 0],
    ['Melhor jogo já feito', 'https://store.steampowered.com/', 'Você pode editar este link pelo painel /admin', 'gamepad', 1],
    ['Playlist favorita', 'https://www.youtube.com/', 'Músicas e remixes para programar', 'music', 2],
    ["It's all good, man", 'https://sacrazin.github.io/DevLinks/', 'Versão clássica do projeto DevLinks', 'sparkles', 3],
  ];

  for (const [title, url, subtitle, icon, pos] of starterLinks) {
    insertLink.run(title, url, subtitle, icon, pos);
  }

  const insertSocial = db.prepare(`
    INSERT INTO socials (platform, url, label, is_active, position)
    VALUES (?, ?, ?, 1, ?)
  `);

  const starterSocials = [
    ['discord', 'https://discord.com/', 'Discord', 0],
    ['instagram', 'https://instagram.com/', 'Instagram', 1],
    ['youtube', 'https://youtube.com/', 'YouTube', 2],
    ['github', 'https://github.com/sacrazin', 'GitHub', 3],
    ['steam', 'https://store.steampowered.com/', 'Steam', 4],
  ];

  for (const [platform, url, label, pos] of starterSocials) {
    insertSocial.run(platform, url, label, pos);
  }
}

seedIfEmpty();

export function getProfile() {
  return db.prepare(`
    SELECT display_name, handle, bio, avatar_url, default_theme, footer_text, updated_at
    FROM profile WHERE id = 1
  `).get();
}

export function updateProfile({ display_name, handle, bio, avatar_url, default_theme, footer_text }) {
  const current = getProfile();
  const nextDisplayName = display_name !== undefined ? String(display_name).trim().slice(0, 80) : current.display_name;
  const rawHandle = handle !== undefined ? String(handle).trim().slice(0, 50) : current.handle;
  const nextHandle = rawHandle || '@usuario';
  const nextBio = bio !== undefined ? String(bio).trim().slice(0, 260) : current.bio;
  const nextTheme = default_theme === 'light' ? 'light' : default_theme === 'dark' ? 'dark' : current.default_theme;
  const nextFooter = footer_text !== undefined ? String(footer_text).trim().slice(0, 120) : current.footer_text;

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
    UPDATE profile
    SET display_name = ?, handle = ?, bio = ?, avatar_url = ?, default_theme = ?, footer_text = ?, updated_at = datetime('now')
    WHERE id = 1
  `).run(nextDisplayName, nextHandle, nextBio, nextAvatar, nextTheme, nextFooter);

  return getProfile();
}

export function getLinks({ activeOnly = false } = {}) {
  if (activeOnly) {
    return db.prepare(`
      SELECT id, title, url, subtitle, icon, is_active, position
      FROM links WHERE is_active = 1
      ORDER BY position ASC, id ASC
    `).all();
  }
  return db.prepare(`
    SELECT id, title, url, subtitle, icon, is_active, position
    FROM links
    ORDER BY position ASC, id ASC
  `).all();
}

export function createLink({ title, url, subtitle = '', icon = '', is_active = 1 }) {
  const cleanTitle = String(title ?? '').trim().slice(0, 100);
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  const cleanUrl = sanitizeUrl(url);
  if (!cleanUrl) throw new Error('Informe uma URL válida para o link.');

  const cleanSubtitle = String(subtitle ?? '').trim().slice(0, 140);
  const cleanIcon = String(icon ?? '').trim().slice(0, 32);
  const activeVal = is_active ? 1 : 0;

  const row = db.prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM links').get();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = db.prepare(`
    INSERT INTO links (title, url, subtitle, icon, is_active, position)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, nextPos);

  return db.prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ?').get(result.lastInsertRowid);
}

export function updateLink(id, fields) {
  const existing = db.prepare('SELECT * FROM links WHERE id = ?').get(id);
  if (!existing) return null;

  const cleanTitle = fields.title !== undefined ? String(fields.title).trim().slice(0, 100) : existing.title;
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  let cleanUrl = existing.url;
  if (fields.url !== undefined) {
    const sanitized = sanitizeUrl(fields.url);
    if (!sanitized) throw new Error('Informe uma URL válida para o link.');
    cleanUrl = sanitized;
  }

  const cleanSubtitle = fields.subtitle !== undefined ? String(fields.subtitle).trim().slice(0, 140) : existing.subtitle;
  const cleanIcon = fields.icon !== undefined ? String(fields.icon).trim().slice(0, 32) : existing.icon;
  const activeVal = fields.is_active !== undefined ? (fields.is_active ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE links
    SET title = ?, url = ?, subtitle = ?, icon = ?, is_active = ?
    WHERE id = ?
  `).run(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, id);

  return db.prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ?').get(id);
}

export function deleteLink(id) {
  const result = db.prepare('DELETE FROM links WHERE id = ?').run(id);
  return result.changes > 0;
}

export function reorderLinks(ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  const stmt = db.prepare('UPDATE links SET position = ? WHERE id = ?');
  db.exec('BEGIN');
  try {
    ids.forEach((id, index) => {
      stmt.run(index, Number(id));
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getLinks();
}

export function getSocials({ activeOnly = false } = {}) {
  if (activeOnly) {
    return db.prepare(`
      SELECT id, platform, url, label, is_active, position
      FROM socials WHERE is_active = 1
      ORDER BY position ASC, id ASC
    `).all();
  }
  return db.prepare(`
    SELECT id, platform, url, label, is_active, position
    FROM socials
    ORDER BY position ASC, id ASC
  `).all();
}

export function createSocial({ platform, url, label = '', is_active = 1 }) {
  const cleanPlatform = String(platform ?? '').trim().toLowerCase();
  if (!ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform)) {
    throw new Error('Plataforma social inválida.');
  }

  let rawUrl = String(url ?? '').trim();
  if (cleanPlatform === 'email' && rawUrl && !rawUrl.toLowerCase().startsWith('mailto:')) {
    rawUrl = `mailto:${rawUrl}`;
  }

  const cleanUrl = sanitizeUrl(rawUrl, { allowMailto: true });
  if (!cleanUrl) throw new Error('Informe uma URL (ou e-mail) válida.');

  const cleanLabel = String(label ?? '').trim().slice(0, 60);
  const activeVal = is_active ? 1 : 0;

  const row = db.prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM socials').get();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = db.prepare(`
    INSERT INTO socials (platform, url, label, is_active, position)
    VALUES (?, ?, ?, ?, ?)
  `).run(cleanPlatform, cleanUrl, cleanLabel, activeVal, nextPos);

  return db.prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ?').get(result.lastInsertRowid);
}

export function updateSocial(id, fields) {
  const existing = db.prepare('SELECT * FROM socials WHERE id = ?').get(id);
  if (!existing) return null;

  const cleanPlatform = fields.platform !== undefined
    ? String(fields.platform).trim().toLowerCase()
    : existing.platform;

  if (!ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform)) {
    throw new Error('Plataforma social inválida.');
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

  const cleanLabel = fields.label !== undefined ? String(fields.label).trim().slice(0, 60) : existing.label;
  const activeVal = fields.is_active !== undefined ? (fields.is_active ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE socials
    SET platform = ?, url = ?, label = ?, is_active = ?
    WHERE id = ?
  `).run(cleanPlatform, cleanUrl, cleanLabel, activeVal, id);

  return db.prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ?').get(id);
}

export function deleteSocial(id) {
  const result = db.prepare('DELETE FROM socials WHERE id = ?').run(id);
  return result.changes > 0;
}

export function reorderSocials(ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  const stmt = db.prepare('UPDATE socials SET position = ? WHERE id = ?');
  db.exec('BEGIN');
  try {
    ids.forEach((id, index) => {
      stmt.run(index, Number(id));
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getSocials();
}

export function importBackupData(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Arquivo de backup inválido.');
  }
  const { profile, links, socials } = payload;
  if (!profile || !Array.isArray(links) || !Array.isArray(socials)) {
    throw new Error('Estrutura do backup incompleta (esperado: profile, links, socials).');
  }

  db.exec('BEGIN');
  try {
    updateProfile({
      display_name: profile.display_name ?? '',
      handle: profile.handle ?? '@usuario',
      bio: profile.bio ?? '',
      avatar_url: profile.avatar_url ?? '',
      default_theme: profile.default_theme === 'light' ? 'light' : 'dark',
      footer_text: profile.footer_text ?? '',
    });

    db.exec('DELETE FROM links');
    const insertLink = db.prepare(`
      INSERT INTO links (title, url, subtitle, icon, is_active, position)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    links.forEach((item, idx) => {
      const cleanTitle = String(item?.title ?? '').trim().slice(0, 100);
      const cleanUrl = sanitizeUrl(item?.url);
      if (cleanTitle && cleanUrl) {
        insertLink.run(
          cleanTitle,
          cleanUrl,
          String(item?.subtitle ?? '').trim().slice(0, 140),
          String(item?.icon ?? '').trim().slice(0, 32),
          item?.is_active === 0 || item?.is_active === false ? 0 : 1,
          idx
        );
      }
    });

    db.exec('DELETE FROM socials');
    const insertSocial = db.prepare(`
      INSERT INTO socials (platform, url, label, is_active, position)
      VALUES (?, ?, ?, ?, ?)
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
    profile: getProfile(),
    links: getLinks(),
    socials: getSocials(),
  };
}
