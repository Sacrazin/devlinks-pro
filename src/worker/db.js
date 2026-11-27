import { ALLOWED_SOCIAL_PLATFORMS, sanitizeUrl } from '../shared/validation.js';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    display_name TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '@usuario',
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    default_theme TEXT NOT NULL DEFAULT 'dark',
    footer_text TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS socials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    url TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS auth_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS uploads (
    filename TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    ip TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at INTEGER NOT NULL
  )`,
];

export async function ensureDbReady(db) {
  try {
    const existing = await db.prepare('SELECT id FROM profile WHERE id = 1').first();
    if (existing) return;
  } catch {
    // Tables not created yet — initialize below.
  }

  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));

  const existingProfile = await db.prepare('SELECT id FROM profile WHERE id = 1').first();
  if (existingProfile) return;

  const seedStmts = [
    db
      .prepare(
        `INSERT OR IGNORE INTO profile (id, display_name, handle, bio, avatar_url, default_theme, footer_text)
         VALUES (1, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'Sacrazin',
        '@sacrazin',
        'Bem-vindo ao meu cantinho de links, projetos e aleatoriedades.',
        '',
        'dark',
        'Feito com ♥ por @sacrazin'
      ),
  ];

  const starterLinks = [
    ['Meu Portfólio / GitHub', 'https://github.com/sacrazin', 'Projetos e experimentos de desenvolvimento web', 'code', 0],
    ['Melhor jogo já feito', 'https://store.steampowered.com/', 'Você pode editar este link pelo painel /admin', 'gamepad', 1],
    ['Playlist favorita', 'https://www.youtube.com/', 'Músicas e remixes para programar', 'music', 2],
    ["It's all good, man", 'https://sacrazin.github.io/DevLinks/', 'Versão clássica do projeto DevLinks', 'sparkles', 3],
  ];

  for (const [title, url, subtitle, icon, pos] of starterLinks) {
    seedStmts.push(
      db
        .prepare(
          `INSERT INTO links (title, url, subtitle, icon, is_active, position)
           VALUES (?, ?, ?, ?, 1, ?)`
        )
        .bind(title, url, subtitle, icon, pos)
    );
  }

  const starterSocials = [
    ['discord', 'https://discord.com/', 'Discord', 0],
    ['instagram', 'https://instagram.com/', 'Instagram', 1],
    ['youtube', 'https://youtube.com/', 'YouTube', 2],
    ['github', 'https://github.com/sacrazin', 'GitHub', 3],
    ['steam', 'https://store.steampowered.com/', 'Steam', 4],
  ];

  for (const [platform, url, label, pos] of starterSocials) {
    seedStmts.push(
      db
        .prepare(
          `INSERT INTO socials (platform, url, label, is_active, position)
           VALUES (?, ?, ?, 1, ?)`
        )
        .bind(platform, url, label, pos)
    );
  }

  await db.batch(seedStmts);
}

export async function getProfile(db) {
  return db
    .prepare(
      `SELECT display_name, handle, bio, avatar_url, default_theme, footer_text, updated_at
       FROM profile WHERE id = 1`
    )
    .first();
}

export async function updateProfile(db, { display_name, handle, bio, avatar_url, default_theme, footer_text }) {
  const current = await getProfile(db);
  const nextDisplayName =
    display_name !== undefined ? String(display_name).trim().slice(0, 80) : current.display_name;
  const rawHandle = handle !== undefined ? String(handle).trim().slice(0, 50) : current.handle;
  const nextHandle = rawHandle || '@usuario';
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

  await db
    .prepare(
      `UPDATE profile
       SET display_name = ?, handle = ?, bio = ?, avatar_url = ?, default_theme = ?, footer_text = ?, updated_at = datetime('now')
       WHERE id = 1`
    )
    .bind(nextDisplayName, nextHandle, nextBio, nextAvatar, nextTheme, nextFooter)
    .run();

  return getProfile(db);
}

export async function getLinks(db, { activeOnly = false } = {}) {
  const sql = activeOnly
    ? `SELECT id, title, url, subtitle, icon, is_active, position
       FROM links WHERE is_active = 1
       ORDER BY position ASC, id ASC`
    : `SELECT id, title, url, subtitle, icon, is_active, position
       FROM links
       ORDER BY position ASC, id ASC`;
  const { results } = await db.prepare(sql).all();
  return results ?? [];
}

export async function createLink(db, { title, url, subtitle = '', icon = '', is_active = 1 }) {
  const cleanTitle = String(title ?? '').trim().slice(0, 100);
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  const cleanUrl = sanitizeUrl(url);
  if (!cleanUrl) throw new Error('Informe uma URL válida para o link.');

  const cleanSubtitle = String(subtitle ?? '').trim().slice(0, 140);
  const cleanIcon = String(icon ?? '').trim().slice(0, 32);
  const activeVal = is_active ? 1 : 0;

  const row = await db.prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM links').first();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = await db
    .prepare(
      `INSERT INTO links (title, url, subtitle, icon, is_active, position)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, nextPos)
    .run();

  const insertedId = result.meta?.last_row_id;
  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ?')
    .bind(insertedId)
    .first();
}

export async function updateLink(db, id, fields) {
  const existing = await db.prepare('SELECT * FROM links WHERE id = ?').bind(id).first();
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

  await db
    .prepare(
      `UPDATE links
       SET title = ?, url = ?, subtitle = ?, icon = ?, is_active = ?
       WHERE id = ?`
    )
    .bind(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, id)
    .run();

  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ?')
    .bind(id)
    .first();
}

export async function deleteLink(db, id) {
  const result = await db.prepare('DELETE FROM links WHERE id = ?').bind(id).run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function reorderLinks(db, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  if (ids.length > 0) {
    const stmts = ids.map((id, index) =>
      db.prepare('UPDATE links SET position = ? WHERE id = ?').bind(index, Number(id))
    );
    await db.batch(stmts);
  }
  return getLinks(db);
}

export async function getSocials(db, { activeOnly = false } = {}) {
  const sql = activeOnly
    ? `SELECT id, platform, url, label, is_active, position
       FROM socials WHERE is_active = 1
       ORDER BY position ASC, id ASC`
    : `SELECT id, platform, url, label, is_active, position
       FROM socials
       ORDER BY position ASC, id ASC`;
  const { results } = await db.prepare(sql).all();
  return results ?? [];
}

export async function createSocial(db, { platform, url, label = '', is_active = 1 }) {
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

  const row = await db.prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM socials').first();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = await db
    .prepare(
      `INSERT INTO socials (platform, url, label, is_active, position)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(cleanPlatform, cleanUrl, cleanLabel, activeVal, nextPos)
    .run();

  const insertedId = result.meta?.last_row_id;
  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ?')
    .bind(insertedId)
    .first();
}

export async function updateSocial(db, id, fields) {
  const existing = await db.prepare('SELECT * FROM socials WHERE id = ?').bind(id).first();
  if (!existing) return null;

  const cleanPlatform =
    fields.platform !== undefined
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

  const cleanLabel =
    fields.label !== undefined ? String(fields.label).trim().slice(0, 60) : existing.label;
  const activeVal =
    fields.is_active !== undefined ? (fields.is_active ? 1 : 0) : existing.is_active;

  await db
    .prepare(
      `UPDATE socials
       SET platform = ?, url = ?, label = ?, is_active = ?
       WHERE id = ?`
    )
    .bind(cleanPlatform, cleanUrl, cleanLabel, activeVal, id)
    .run();

  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ?')
    .bind(id)
    .first();
}

export async function deleteSocial(db, id) {
  const result = await db.prepare('DELETE FROM socials WHERE id = ?').bind(id).run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function reorderSocials(db, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  if (ids.length > 0) {
    const stmts = ids.map((id, index) =>
      db.prepare('UPDATE socials SET position = ? WHERE id = ?').bind(index, Number(id))
    );
    await db.batch(stmts);
  }
  return getSocials(db);
}

export async function saveUploadedAvatar(db, { filename, contentType, dataBase64, size }) {
  await db
    .prepare(
      `INSERT OR REPLACE INTO uploads (filename, content_type, data_base64, size, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
    .bind(filename, contentType, dataBase64, size)
    .run();
}

export async function getUploadedAvatar(db, filename) {
  return db
    .prepare('SELECT filename, content_type, data_base64, size FROM uploads WHERE filename = ?')
    .bind(filename)
    .first();
}

export async function deleteUploadedAvatarIfOwned(db, avatarUrl) {
  if (!avatarUrl || typeof avatarUrl !== 'string') return;
  if (!avatarUrl.startsWith('/uploads/')) return;
  const filename = avatarUrl.slice('/uploads/'.length);
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return;
  await db.prepare('DELETE FROM uploads WHERE filename = ?').bind(filename).run();
}

export async function importBackupData(db, payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Arquivo de backup inválido.');
  }
  const { profile, links, socials } = payload;
  if (!profile || !Array.isArray(links) || !Array.isArray(socials)) {
    throw new Error('Estrutura do backup incompleta (esperado: profile, links, socials).');
  }

  await updateProfile(db, {
    display_name: profile.display_name ?? '',
    handle: profile.handle ?? '@usuario',
    bio: profile.bio ?? '',
    avatar_url: profile.avatar_url ?? '',
    default_theme: profile.default_theme === 'light' ? 'light' : 'dark',
    footer_text: profile.footer_text ?? '',
  });

  const stmts = [db.prepare('DELETE FROM links'), db.prepare('DELETE FROM socials')];

  links.forEach((item, idx) => {
    const cleanTitle = String(item?.title ?? '').trim().slice(0, 100);
    const cleanUrl = sanitizeUrl(item?.url);
    if (cleanTitle && cleanUrl) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO links (title, url, subtitle, icon, is_active, position)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(
            cleanTitle,
            cleanUrl,
            String(item?.subtitle ?? '').trim().slice(0, 140),
            String(item?.icon ?? '').trim().slice(0, 32),
            item?.is_active === 0 || item?.is_active === false ? 0 : 1,
            idx
          )
      );
    }
  });

  socials.forEach((item, idx) => {
    const cleanPlatform = String(item?.platform ?? '').trim().toLowerCase();
    let rawUrl = String(item?.url ?? '').trim();
    if (cleanPlatform === 'email' && rawUrl && !rawUrl.toLowerCase().startsWith('mailto:')) {
      rawUrl = `mailto:${rawUrl}`;
    }
    const cleanUrl = sanitizeUrl(rawUrl, { allowMailto: true });
    if (ALLOWED_SOCIAL_PLATFORMS.has(cleanPlatform) && cleanUrl) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO socials (platform, url, label, is_active, position)
             VALUES (?, ?, ?, ?, ?)`
          )
          .bind(
            cleanPlatform,
            cleanUrl,
            String(item?.label ?? '').trim().slice(0, 60),
            item?.is_active === 0 || item?.is_active === false ? 0 : 1,
            idx
          )
      );
    }
  });

  await db.batch(stmts);

  return {
    profile: await getProfile(db),
    links: await getLinks(db),
    socials: await getSocials(db),
  };
}
