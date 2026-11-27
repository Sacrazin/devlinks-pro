import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { injectOpenGraphMeta } from './shared/og.js';
import {
  ROOT_DIR,
  UPLOADS_DIR,
  getProfile,
  updateProfile,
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
} from './db.js';
import {
  isPasswordConfigured,
  seedAdminPasswordFromEnv,
  setAdminPassword,
  verifyAdminPassword,
  createSession,
  destroySession,
  destroyOtherSessions,
  getSessionToken,
  requireAuth,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
} from './auth.js';
import { avatarUpload, deleteLocalUploadIfOwned } from './upload.js';

seedAdminPasswordFromEnv();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Static assets & uploaded avatars (index disabled so GET / injects Open Graph meta tags)
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
app.use(express.static(PUBLIC_DIR, { index: false }));

// ==================== Public API ====================

app.get('/api/public', (_req, res) => {
  res.json({
    profile: getProfile(),
    links: getLinks({ activeOnly: true }),
    socials: getSocials({ activeOnly: true }),
  });
});

// ==================== Auth API ====================

app.get('/api/auth/status', (req, res) => {
  const configured = isPasswordConfigured();
  const authenticated = configured && Boolean(getSessionToken(req));
  res.json({ configured, authenticated });
});

app.post('/api/auth/setup', (req, res) => {
  if (isPasswordConfigured()) {
    return res.status(409).json({ error: 'A senha de administrador já foi configurada.' });
  }
  try {
    const { password } = req.body ?? {};
    setAdminPassword(password);
    createSession(req, res);
    return res.status(201).json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  if (!isPasswordConfigured()) {
    return res.status(400).json({ error: 'Configure uma senha inicial primeiro.' });
  }

  const clientIp = req.ip || 'unknown';
  const rate = checkLoginRateLimit(clientIp);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `Muitas tentativas de login. Tente novamente em ${rate.secondsLeft}s.`,
    });
  }

  const { password } = req.body ?? {};
  if (!verifyAdminPassword(password)) {
    recordLoginFailure(clientIp);
    return res.status(401).json({ error: 'Senha incorreta.' });
  }

  clearLoginFailures(clientIp);
  createSession(req, res);
  return res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(req, res);
  return res.json({ ok: true });
});

app.put('/api/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!verifyAdminPassword(currentPassword)) {
    return res.status(401).json({ error: 'Senha atual incorreta.' });
  }
  try {
    setAdminPassword(newPassword);
    destroyOtherSessions(req.sessionToken);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ==================== Admin API ====================

app.get('/api/admin/data', requireAuth, (_req, res) => {
  res.json({
    profile: getProfile(),
    links: getLinks(),
    socials: getSocials(),
  });
});

app.put('/api/admin/profile', requireAuth, (req, res) => {
  try {
    const previousAvatar = getProfile().avatar_url;
    const updated = updateProfile(req.body ?? {});
    if (req.body?.avatar_url !== undefined && previousAvatar !== updated.avatar_url) {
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
  const previousAvatar = getProfile().avatar_url;
  const newAvatarUrl = `/uploads/${req.file.filename}`;
  const updated = updateProfile({ avatar_url: newAvatarUrl });
  if (previousAvatar && previousAvatar !== newAvatarUrl) {
    deleteLocalUploadIfOwned(previousAvatar);
  }
  return res.json({ avatar_url: updated.avatar_url, profile: updated });
});

app.delete('/api/admin/avatar', requireAuth, (_req, res) => {
  const previousAvatar = getProfile().avatar_url;
  const updated = updateProfile({ avatar_url: '' });
  deleteLocalUploadIfOwned(previousAvatar);
  res.json({ profile: updated });
});

// Links CRUD
app.post('/api/admin/links', requireAuth, (req, res) => {
  try {
    const link = createLink(req.body ?? {});
    res.status(201).json({ link });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/links/reorder', requireAuth, (req, res) => {
  try {
    const links = reorderLinks(req.body?.ids);
    res.json({ links });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/links/:id', requireAuth, (req, res) => {
  try {
    const updated = updateLink(Number(req.params.id), req.body ?? {});
    if (!updated) return res.status(404).json({ error: 'Link não encontrado.' });
    res.json({ link: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/links/:id', requireAuth, (req, res) => {
  const deleted = deleteLink(Number(req.params.id));
  if (!deleted) return res.status(404).json({ error: 'Link não encontrado.' });
  res.json({ ok: true });
});

// Socials CRUD
app.post('/api/admin/socials', requireAuth, (req, res) => {
  try {
    const social = createSocial(req.body ?? {});
    res.status(201).json({ social });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/socials/reorder', requireAuth, (req, res) => {
  try {
    const socials = reorderSocials(req.body?.ids);
    res.json({ socials });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/admin/socials/:id', requireAuth, (req, res) => {
  try {
    const updated = updateSocial(Number(req.params.id), req.body ?? {});
    if (!updated) return res.status(404).json({ error: 'Rede social não encontrada.' });
    res.json({ social: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/socials/:id', requireAuth, (req, res) => {
  const deleted = deleteSocial(Number(req.params.id));
  if (!deleted) return res.status(404).json({ error: 'Rede social não encontrada.' });
  res.json({ ok: true });
});

// Backup / Restore
app.get('/api/admin/export', requireAuth, (_req, res) => {
  res.json({
    exportedAt: new Date().toISOString(),
    profile: getProfile(),
    links: getLinks(),
    socials: getSocials(),
  });
});

app.post('/api/admin/import', requireAuth, (req, res) => {
  try {
    const data = importBackupData(req.body);
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ==================== HTML Pages ====================

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.get(['/', '/index.html'], (req, res) => {
  const template = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  const html = injectOpenGraphMeta(template, getProfile(), `${proto}://${host}${req.originalUrl}`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(html);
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
  console.log(`\n✨ DevLinks Pro rodando em: http://localhost:${PORT}`);
  console.log(`⚙️  Painel Admin disponível em: http://localhost:${PORT}/admin\n`);
});
