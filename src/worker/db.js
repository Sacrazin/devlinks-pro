import { ALLOWED_SOCIAL_PLATFORMS, sanitizeUrl } from '../shared/validation.js';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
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
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    url TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_links_user ON links(user_id, position, id)`,
  `CREATE INDEX IF NOT EXISTS idx_socials_user ON socials(user_id, position, id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id)`,
];

export async function ensureDbReady(db) {
  try {
    await db.prepare('SELECT id FROM users LIMIT 1').first();
    await db.prepare('SELECT key FROM app_settings LIMIT 1').first();
    return;
  } catch {
    // Tables not created yet — initialize below.
  }

  await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
}

/* ==================== Users ==================== */

export async function getPrimaryUser(db) {
  const owner = await db
    .prepare("SELECT id, username, email, role, created_at FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
    .first();
  if (owner) return owner;
  return (
    (await db
      .prepare('SELECT id, username, email, role, created_at FROM users ORDER BY id ASC LIMIT 1')
      .first()) || null
  );
}

export async function getUserById(db, userId) {
  return (
    (await db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE id = ?')
      .bind(userId)
      .first()) || null
  );
}

export async function getUserByUsername(db, username) {
  const clean = String(username ?? '').trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return null;
  return (
    (await db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE username = ?')
      .bind(clean)
      .first()) || null
  );
}

export async function getUserByEmail(db, email) {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!clean) return null;
  return (
    (await db
      .prepare('SELECT id, username, email, role, created_at FROM users WHERE email = ?')
      .bind(clean)
      .first()) || null
  );
}

export async function getUserWithCredentialsByIdentifier(db, identifier) {
  const raw = String(identifier ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('@') && !raw.startsWith('@')) {
    return (await db.prepare('SELECT * FROM users WHERE email = ?').bind(raw).first()) || null;
  }
  const cleanUser = raw.replace(/^@+/, '');
  return (await db.prepare('SELECT * FROM users WHERE username = ?').bind(cleanUser).first()) || null;
}

export async function createUserAccount(db, { username, email, passwordHash, passwordSalt, displayName = '' }) {
  const countRow = await db.prepare('SELECT COUNT(*) AS c FROM users').first();
  const role = (countRow?.c ?? 0) === 0 ? 'owner' : 'user';
  const cleanDisplay = String(displayName ?? '').trim().slice(0, 80) || username;

  const insertRes = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, password_salt, role)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(username, email, passwordHash, passwordSalt, role)
    .run();

  const userId = insertRes.meta?.last_row_id;

  await db
    .prepare(
      `INSERT INTO profiles (user_id, display_name, handle, bio, avatar_url, default_theme, footer_text)
       VALUES (?, ?, ?, ?, '', 'dark', ?)`
    )
    .bind(
      userId,
      cleanDisplay,
      `@${username}`,
      'Bem-vindo à minha página de links!',
      `Feito com ♥ por @${username}`
    )
    .run();

  return getUserById(db, userId);
}

export async function updateUserEmail(db, userId, email) {
  const existing = await db
    .prepare('SELECT id FROM users WHERE email = ? AND id != ?')
    .bind(email, userId)
    .first();
  if (existing) {
    throw new Error('Este e-mail já está em uso por outra conta.');
  }
  await db.prepare('UPDATE users SET email = ? WHERE id = ?').bind(email, userId).run();
  return getUserById(db, userId);
}

/* ==================== Profiles ==================== */

export async function getProfile(db, userId) {
  return db
    .prepare(
      `SELECT display_name, handle, bio, avatar_url, default_theme, footer_text, updated_at
       FROM profiles WHERE user_id = ?`
    )
    .bind(userId)
    .first();
}

export async function updateProfile(db, userId, { display_name, handle, bio, avatar_url, default_theme, footer_text }) {
  const current = await getProfile(db, userId);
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
      const sanitized = sanitizeUrl(trimmed, {
        allowMailto: false,
        allowRelativeUpload: true,
        trustedAvatarOnly: true,
      });
      if (!sanitized) {
        throw new Error(
          'URL de imagem não permitida. Envie a foto por upload ou use um link HTTPS confiável (GitHub, Discord, Imgur, Steam, etc.).'
        );
      }
      nextAvatar = sanitized;
    }
  }

  await db
    .prepare(
      `UPDATE profiles
       SET display_name = ?, handle = ?, bio = ?, avatar_url = ?, default_theme = ?, footer_text = ?, updated_at = datetime('now')
       WHERE user_id = ?`
    )
    .bind(nextDisplayName, nextHandle, nextBio, nextAvatar, nextTheme, nextFooter, userId)
    .run();

  return getProfile(db, userId);
}

export async function isAvatarReferencedElsewhere(db, avatarUrl, excludeUserId) {
  if (!avatarUrl) return false;
  const row = await db
    .prepare('SELECT user_id FROM profiles WHERE avatar_url = ? AND user_id != ? LIMIT 1')
    .bind(avatarUrl, excludeUserId)
    .first();
  return Boolean(row);
}

/* ==================== Links ==================== */

export async function getLinks(db, userId, { activeOnly = false } = {}) {
  const sql = activeOnly
    ? `SELECT id, title, url, subtitle, icon, is_active, position
       FROM links WHERE user_id = ? AND is_active = 1
       ORDER BY position ASC, id ASC`
    : `SELECT id, title, url, subtitle, icon, is_active, position
       FROM links WHERE user_id = ?
       ORDER BY position ASC, id ASC`;
  const { results } = await db.prepare(sql).bind(userId).all();
  return results ?? [];
}

export async function createLink(db, userId, { title, url, subtitle = '', icon = '', is_active = 1 }) {
  const cleanTitle = String(title ?? '').trim().slice(0, 100);
  if (!cleanTitle) throw new Error('O título do link é obrigatório.');

  const cleanUrl = sanitizeUrl(url);
  if (!cleanUrl) throw new Error('Informe uma URL válida para o link.');

  const cleanSubtitle = String(subtitle ?? '').trim().slice(0, 140);
  const cleanIcon = String(icon ?? '').trim().slice(0, 32);
  const activeVal = is_active ? 1 : 0;

  const row = await db
    .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM links WHERE user_id = ?')
    .bind(userId)
    .first();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = await db
    .prepare(
      `INSERT INTO links (user_id, title, url, subtitle, icon, is_active, position)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, nextPos)
    .run();

  const insertedId = result.meta?.last_row_id;
  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ? AND user_id = ?')
    .bind(insertedId, userId)
    .first();
}

export async function updateLink(db, userId, id, fields) {
  const existing = await db
    .prepare('SELECT * FROM links WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first();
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
       WHERE id = ? AND user_id = ?`
    )
    .bind(cleanTitle, cleanUrl, cleanSubtitle, cleanIcon, activeVal, id, userId)
    .run();

  return db
    .prepare('SELECT id, title, url, subtitle, icon, is_active, position FROM links WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first();
}

export async function deleteLink(db, userId, id) {
  const result = await db
    .prepare('DELETE FROM links WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function reorderLinks(db, userId, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  if (ids.length > 0) {
    const stmts = ids.map((id, index) =>
      db.prepare('UPDATE links SET position = ? WHERE id = ? AND user_id = ?').bind(index, Number(id), userId)
    );
    await db.batch(stmts);
  }
  return getLinks(db, userId);
}

/* ==================== Socials / Platforms ==================== */

export async function getSocials(db, userId, { activeOnly = false } = {}) {
  const sql = activeOnly
    ? `SELECT id, platform, url, label, is_active, position
       FROM socials WHERE user_id = ? AND is_active = 1
       ORDER BY position ASC, id ASC`
    : `SELECT id, platform, url, label, is_active, position
       FROM socials WHERE user_id = ?
       ORDER BY position ASC, id ASC`;
  const { results } = await db.prepare(sql).bind(userId).all();
  return results ?? [];
}

export async function createSocial(db, userId, { platform, url, label = '', is_active = 1 }) {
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

  const row = await db
    .prepare('SELECT COALESCE(MAX(position), -1) AS maxPos FROM socials WHERE user_id = ?')
    .bind(userId)
    .first();
  const nextPos = (row?.maxPos ?? -1) + 1;

  const result = await db
    .prepare(
      `INSERT INTO socials (user_id, platform, url, label, is_active, position)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, cleanPlatform, cleanUrl, cleanLabel, activeVal, nextPos)
    .run();

  const insertedId = result.meta?.last_row_id;
  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ? AND user_id = ?')
    .bind(insertedId, userId)
    .first();
}

export async function updateSocial(db, userId, id, fields) {
  const existing = await db
    .prepare('SELECT * FROM socials WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first();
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

  await db
    .prepare(
      `UPDATE socials
       SET platform = ?, url = ?, label = ?, is_active = ?
       WHERE id = ? AND user_id = ?`
    )
    .bind(cleanPlatform, cleanUrl, cleanLabel, activeVal, id, userId)
    .run();

  return db
    .prepare('SELECT id, platform, url, label, is_active, position FROM socials WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first();
}

export async function deleteSocial(db, userId, id) {
  const result = await db
    .prepare('DELETE FROM socials WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function reorderSocials(db, userId, ids) {
  if (!Array.isArray(ids)) throw new Error('Lista de IDs inválida.');
  if (ids.length > 0) {
    const stmts = ids.map((id, index) =>
      db.prepare('UPDATE socials SET position = ? WHERE id = ? AND user_id = ?').bind(index, Number(id), userId)
    );
    await db.batch(stmts);
  }
  return getSocials(db, userId);
}

/* ==================== Uploads ==================== */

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

export async function deleteUploadedAvatarIfOwned(db, avatarUrl, excludeUserId) {
  if (!avatarUrl || typeof avatarUrl !== 'string') return;
  if (!avatarUrl.startsWith('/uploads/')) return;
  if (await isAvatarReferencedElsewhere(db, avatarUrl, excludeUserId)) return;
  const filename = avatarUrl.slice('/uploads/'.length);
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return;
  await db.prepare('DELETE FROM uploads WHERE filename = ?').bind(filename).run();
}

/* ==================== Backup / Restore ==================== */

export async function importBackupData(db, userId, payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Arquivo de backup inválido.');
  }
  const { profile, links, socials } = payload;
  if (!profile || !Array.isArray(links) || !Array.isArray(socials)) {
    throw new Error('Estrutura do backup incompleta (esperado: profile, links, socials).');
  }

  await updateProfile(db, userId, {
    display_name: profile.display_name ?? '',
    handle: profile.handle ?? undefined,
    bio: profile.bio ?? '',
    avatar_url: profile.avatar_url ?? '',
    default_theme: profile.default_theme === 'light' ? 'light' : 'dark',
    footer_text: profile.footer_text ?? '',
  });

  const stmts = [
    db.prepare('DELETE FROM links WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM socials WHERE user_id = ?').bind(userId),
  ];

  links.forEach((item, idx) => {
    const cleanTitle = String(item?.title ?? '').trim().slice(0, 100);
    const cleanUrl = sanitizeUrl(item?.url);
    if (cleanTitle && cleanUrl) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO links (user_id, title, url, subtitle, icon, is_active, position)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            userId,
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
            `INSERT INTO socials (user_id, platform, url, label, is_active, position)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(
            userId,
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
    profile: await getProfile(db, userId),
    links: await getLinks(db, userId),
    socials: await getSocials(db, userId),
  };
}

/* ==================== App Settings & Owner Moderation ==================== */

export async function isRegistrationEnabled(db) {
  const row = await db
    .prepare("SELECT value FROM app_settings WHERE key = 'allow_registration'")
    .first();
  if (!row) return true;
  return row.value !== '0' && row.value !== 'false';
}

export async function setRegistrationEnabled(db, enabled) {
  const value = enabled ? '1' : '0';
  await db
    .prepare(
      `INSERT INTO app_settings (key, value) VALUES ('allow_registration', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    )
    .bind(value)
    .run();
  return isRegistrationEnabled(db);
}

export async function getModerationStats(db) {
  const [uRow, lRow, sRow, allowRegistration] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS c FROM users').first(),
    db.prepare('SELECT COUNT(*) AS c FROM links').first(),
    db.prepare('SELECT COUNT(*) AS c FROM socials').first(),
    isRegistrationEnabled(db),
  ]);
  return {
    totalUsers: uRow?.c ?? 0,
    totalLinks: lRow?.c ?? 0,
    totalSocials: sRow?.c ?? 0,
    allowRegistration,
  };
}

export async function listAllUsersForModeration(db) {
  const { results } = await db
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
  return results ?? [];
}

export async function deleteUserAccountById(db, targetUserId, actingOwnerId) {
  const target = await db
    .prepare('SELECT id, username, role FROM users WHERE id = ?')
    .bind(targetUserId)
    .first();
  if (!target) return null;
  if (target.id === actingOwnerId) {
    throw new Error('Você não pode excluir sua própria conta de moderador.');
  }
  if (target.role === 'owner') {
    throw new Error('Não é possível excluir uma conta com papel owner.');
  }

  const profile = await getProfile(db, target.id);
  const avatarUrl = profile?.avatar_url || '';

  // Explicitly clean child tables as well (belt-and-suspenders alongside ON DELETE CASCADE)
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM links WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM socials WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM profiles WHERE user_id = ?').bind(target.id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
  ]);

  if (avatarUrl) {
    await deleteUploadedAvatarIfOwned(db, avatarUrl, target.id);
  }

  return {
    deleted: true,
    username: target.username,
    avatarUrl,
  };
}
