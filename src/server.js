import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { injectOpenGraphMeta } from './shared/og.js';
import { normalizeEmail } from './shared/validation.js';
import {
  ROOT_DIR,
  UPLOADS_DIR,
  getPrimaryUser,
  getUserByUsername,
  updateUserEmail,
  getProfile,
  updateProfile,
  isAvatarReferencedElsewhere,
  getLinks,
  createLink,
  updateLink,
  deleteLink,
  reorderLinks,
  getSocials,
  createSocial,
  updateSocial,
  deleteSocial,
  reorderSocials,
  importBackupData,
  isRegistrationEnabled,
  setRegistrationEnabled,
  getModerationStats,
  listAllUsersForModeration,
  deleteUserAccountById,
} from './db.js';
import {
  registerUser,
  authenticateUser,
  verifyUserPassword,
  setUserPassword,
  createSession,
  destroySession,
  destroyOtherSessions,
  getAuthContext,
  requireAuth,
  requireOwner,
  checkRateLimit,
  recordRateHit,
  clearRateHits,
  createPasswordResetToken,
  verifyPasswordResetToken,
  consumePasswordResetToken,
} from './auth.js';
import { avatarUpload, deleteLocalUploadIfOwned } from './upload.js';
import { sendPasswordResetEmail } from './email.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '2mb' }));

// Static assets & uploaded avatars (index disabled so GET / injects Open Graph meta tags)
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
app.use(express.static(PUBLIC_DIR, { index: false }));

function getRequestOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function getViewer(req) {
  const ctx = getAuthContext(req);
  if (!ctx) return { authenticated: false, username: null, display_name: '', avatar_url: '' };
  const viewerProfile = getProfile(ctx.user.id);
  return {
    authenticated: true,
    username: ctx.user.username,
    display_name: viewerProfile?.display_name || '',
    avatar_url: viewerProfile?.avatar_url || '',
  };
}

function buildPublicPayload(req, user) {
  return {
    user: { username: user.username },
    viewer: getViewer(req),
    profile: getProfile(user.id),
    links: getLinks(user.id, { activeOnly: true }),
    socials: getSocials(user.id, { activeOnly: true }),
  };
}

// ==================== Public API ====================

app.get('/api/home', (req, res) => {
  const primary = getPrimaryUser();
  return res.json({
    viewer: getViewer(req),
    featuredUsername: primary?.username || null,
  });
});

app.get('/api/public', (req, res) => {
  const primary = getPrimaryUser();
  if (!primary) {
    return res.status(404).json({ error: 'Nenhum perfil cadastrado ainda.', viewer: getViewer(req) });
  }
  return res.json(buildPublicPayload(req, primary));
});

app.get('/api/public/:username', (req, res) => {
  const user = getUserByUsername(req.params.username);
  if (!user) {
    return res.status(404).json({
      error: 'Perfil não encontrado.',
      username: String(req.params.username || '').replace(/^@+/, '').toLowerCase(),
      viewer: getViewer(req),
    });
  }
  return res.json(buildPublicPayload(req, user));
});

// ==================== Auth API ====================

app.get('/api/auth/status', (req, res) => {
  const ctx = getAuthContext(req);
  res.json({
    authenticated: Boolean(ctx),
    user: ctx ? ctx.user : null,
    allowRegistration: isRegistrationEnabled(),
  });
});

app.post('/api/auth/register', (req, res) => {
  if (!isRegistrationEnabled()) {
    return res.status(403).json({
      error: 'Novos cadastros estão temporariamente pausados pelo administrador.',
    });
  }

  const clientIp = req.ip || 'unknown';
  const rate = checkRateLimit('register', clientIp, { maxAttempts: 8, windowMs: 10 * 60 * 1000 });
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Muitas tentativas de cadastro. Tente novamente em ${rate.secondsLeft}s.`,
    });
  }

  try {
    const { username, email, password, display_name } = req.body ?? {};
    const user = registerUser({
      username,
      email,
      password,
      displayName: display_name,
    });
    recordRateHit('register', clientIp, { windowMs: 10 * 60 * 1000 });
    createSession(req, res, user.id);
    return res.status(201).json({ ok: true, user });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  const clientIp = req.ip || 'unknown';
  const rate = checkRateLimit('login', clientIp, { maxAttempts: 12, windowMs: 5 * 60 * 1000 });
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Muitas tentativas de login. Tente novamente em ${rate.secondsLeft}s.`,
    });
  }

  const { identifier, email, password } = req.body ?? {};
  const loginId = identifier ?? email ?? '';
  const user = authenticateUser({ identifier: loginId, password });
  if (!user) {
    recordRateHit('login', clientIp, { windowMs: 5 * 60 * 1000 });
    return res.status(401).json({ error: 'E-mail/@usuário ou senha incorretos.' });
  }

  clearRateHits('login', clientIp);
  createSession(req, res, user.id);
  return res.json({ ok: true, user });
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(req, res);
  return res.json({ ok: true });
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  const rate = checkRateLimit('forgot', clientIp, { maxAttempts: 6, windowMs: 10 * 60 * 1000 });
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Muitas solicitações de recuperação. Tente novamente em ${rate.secondsLeft}s.`,
    });
  }
  recordRateHit('forgot', clientIp, { windowMs: 10 * 60 * 1000 });

  const genericMessage =
    'Se esse e-mail estiver cadastrado, enviamos um link para redefinir sua senha.';

  let reset;
  try {
    const { email } = req.body ?? {};
    reset = createPasswordResetToken(email);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  if (!reset) {
    return res.json({ ok: true, message: genericMessage });
  }

  try {
    const origin = getRequestOrigin(req);
    const resetUrl = `${origin}/admin?reset=${encodeURIComponent(reset.rawToken)}`;
    const delivery = await sendPasswordResetEmail({
      to: reset.user.email,
      username: reset.user.username,
      resetUrl,
      expiresMinutes: reset.expiresMinutes,
    });

    const isDevPreview = delivery.provider === 'dev-preview' && process.env.NODE_ENV !== 'production';
    return res.json({
      ok: true,
      message: genericMessage,
      ...(isDevPreview ? { devResetUrl: delivery.previewUrl } : {}),
    });
  } catch (err) {
    console.error('[forgot-password] Erro ao enviar e-mail:', err);
    return res.status(502).json({
      error: 'Não foi possível enviar o e-mail de recuperação agora. Tente novamente em instantes.',
    });
  }
});

app.get('/api/auth/reset-password/validate', (req, res) => {
  const verified = verifyPasswordResetToken(req.query.token);
  if (!verified) {
    return res.status(400).json({ valid: false, error: 'Link de recuperação inválido ou expirado.' });
  }
  return res.json({
    valid: true,
    username: verified.user.username,
    email: verified.user.email,
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  try {
    const { token, newPassword } = req.body ?? {};
    const user = consumePasswordResetToken(token, newPassword);
    return res.json({ ok: true, username: user.username });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.put('/api/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!verifyUserPassword(req.user.id, currentPassword)) {
    return res.status(401).json({ error: 'Senha atual incorreta.' });
  }
  try {
    setUserPassword(req.user.id, newPassword);
    destroyOtherSessions(req.user.id, req.sessionToken);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.put('/api/auth/account', requireAuth, (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body?.email);
    const updatedUser = updateUserEmail(req.user.id, cleanEmail);
    return res.json({ ok: true, user: updatedUser });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ==================== Admin API (Scoped to logged-in user) ====================

app.get('/api/admin/data', requireAuth, (req, res) => {
  res.json({
    user: req.user,
    profile: getProfile(req.user.id),
    links: getLinks(req.user.id),
    socials: getSocials(req.user.id),
  });
});

app.put('/api/admin/profile', requireAuth, (req, res) => {
  try {
    const previousAvatar = getProfile(req.user.id).avatar_url;
    const updated = updateProfile(req.user.id, req.body ?? {});
    if (
      req.body?.avatar_url !== undefined &&
      previousAvatar !== updated.avatar_url &&
      !isAvatarReferencedElsewhere(previousAvatar, req.user.id)
    ) {
      deleteLocalUploadIfOwned(previousAvatar);
    }
    res.json({ profile: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/admin/avatar', requireAuth, avatarUpload.single('avatar'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Nenhuma imagem foi enviada.' });
  }
  const previousAvatar = getProfile(req.user.id).avatar_url;
  const newAvatarUrl = `/uploads/${req.file.filename}`;
  const updated = updateProfile(req.user.id, { avatar_url: newAvatarUrl });
  if (
    previousAvatar &&
    previousAvatar !== newAvatarUrl &&
    !isAvatarReferencedElsewhere(previousAvatar, req.user.id)
  ) {
    deleteLocalUploadIfOwned(previousAvatar);
  }
  return res.json({ avatar_url: updated.avatar_url, profile: updated });
});

app.delete('/api/admin/avatar', requireAuth, (req, res) => {
  const previousAvatar = getProfile(req.user.id).avatar_url;
  const updated = updateProfile(req.user.id, { avatar_url: '' });
  if (!isAvatarReferencedElsewhere(previousAvatar, req.user.id)) {
    deleteLocalUploadIfOwned(previousAvatar);
  }
  res.json({ profile: updated });
});

// Links CRUD
app.post('/api/admin/links', requireAuth, (req, res) => {
  try {
    const link = createLink(req.user.id, req.body ?? {});
    res.status(201).json({ link });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/links/reorder', requireAuth, (req, res) => {
  try {
    const links = reorderLinks(req.user.id, req.body?.ids);
    res.json({ links });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/links/:id', requireAuth, (req, res) => {
  try {
    const updated = updateLink(req.user.id, Number(req.params.id), req.body ?? {});
    if (!updated) return res.status(404).json({ error: 'Link não encontrado.' });
    res.json({ link: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/links/:id', requireAuth, (req, res) => {
  const deleted = deleteLink(req.user.id, Number(req.params.id));
  if (!deleted) return res.status(404).json({ error: 'Link não encontrado.' });
  res.json({ ok: true });
});

// Socials / Platforms CRUD
app.post('/api/admin/socials', requireAuth, (req, res) => {
  try {
    const social = createSocial(req.user.id, req.body ?? {});
    res.status(201).json({ social });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/socials/reorder', requireAuth, (req, res) => {
  try {
    const socials = reorderSocials(req.user.id, req.body?.ids);
    res.json({ socials });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/socials/:id', requireAuth, (req, res) => {
  try {
    const updated = updateSocial(req.user.id, Number(req.params.id), req.body ?? {});
    if (!updated) return res.status(404).json({ error: 'Plataforma não encontrada.' });
    res.json({ social: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/socials/:id', requireAuth, (req, res) => {
  const deleted = deleteSocial(req.user.id, Number(req.params.id));
  if (!deleted) return res.status(404).json({ error: 'Plataforma não encontrada.' });
  res.json({ ok: true });
});

// Backup / Restore
app.get('/api/admin/export', requireAuth, (req, res) => {
  res.json({
    exportedAt: new Date().toISOString(),
    username: req.user.username,
    profile: getProfile(req.user.id),
    links: getLinks(req.user.id),
    socials: getSocials(req.user.id),
  });
});

app.post('/api/admin/import', requireAuth, (req, res) => {
  try {
    const data = importBackupData(req.user.id, req.body);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==================== Owner Moderation API ====================

app.get('/api/owner/overview', requireAuth, requireOwner, (_req, res) => {
  res.json({
    stats: getModerationStats(),
    users: listAllUsersForModeration(),
  });
});

app.put('/api/owner/settings', requireAuth, requireOwner, (req, res) => {
  if (typeof req.body?.allowRegistration !== 'boolean') {
    return res.status(400).json({ error: 'Configuração inválida.' });
  }
  setRegistrationEnabled(req.body.allowRegistration);
  return res.json({ stats: getModerationStats() });
});

app.delete('/api/owner/users/:id', requireAuth, requireOwner, (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const removed = deleteUserAccountById(targetId, req.user.id);
    if (!removed) return res.status(404).json({ error: 'Conta não encontrada.' });
    if (removed.avatarUrl && !isAvatarReferencedElsewhere(removed.avatarUrl, targetId)) {
      deleteLocalUploadIfOwned(removed.avatarUrl);
    }
    return res.json({
      ok: true,
      removedUsername: removed.username,
      stats: getModerationStats(),
      users: listAllUsersForModeration(),
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ==================== HTML Pages ====================

function renderProfileHtml(req, res, user, statusCode = 200) {
  const template = fs.readFileSync(path.join(PUBLIC_DIR, 'profile.html'), 'utf8');
  const fullUrl = `${getRequestOrigin(req)}${req.originalUrl}`;
  const profile = user
    ? getProfile(user.id)
    : { display_name: 'Perfil não encontrado', handle: '@devlinks', bio: 'Crie sua própria página de links!' };
  const html = injectOpenGraphMeta(template, profile, fullUrl);
  res.status(statusCode);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(html);
}

app.get(['/admin', '/entrar', '/login', '/cadastro'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('/@:username', (req, res) => {
  const user = getUserByUsername(req.params.username);
  renderProfileHtml(req, res, user, user ? 200 : 404);
});

// Error handler (multer & unexpected errors)
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'A imagem deve ter no máximo 5 MB.' });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err?.message) {
    return res.status(400).json({ error: err.message });
  }
  return res.status(500).json({ error: 'Erro interno no servidor.' });
});

app.listen(PORT, () => {
  console.log(`\n✨ DevLinks Pro (Protótipo Multi-Contas) rodando em: http://localhost:${PORT}`);
  console.log(`🔐 Entrar / Criar Conta / Painel: http://localhost:${PORT}/admin\n`);
});
