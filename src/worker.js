import { MIME_TO_EXT, normalizeEmail } from './shared/validation.js';
import { injectOpenGraphMeta } from './shared/og.js';
import { sendPasswordResetEmail } from './worker/email.js';
import {
  ensureDbReady,
  getPrimaryUser,
  getUserByUsername,
  updateUserEmail,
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
  saveUploadedAvatar,
  getUploadedAvatar,
  deleteUploadedAvatarIfOwned,
  importBackupData,
  isRegistrationEnabled,
  setRegistrationEnabled,
  getModerationStats,
  listAllUsersForModeration,
  deleteUserAccountById,
} from './worker/db.js';
import {
  registerUser,
  authenticateUser,
  verifyUserPassword,
  setUserPassword,
  createSession,
  destroySession,
  destroyOtherSessions,
  getAuthContext,
  createPasswordResetToken,
  verifyPasswordResetToken,
  consumePasswordResetToken,
  checkRateLimit,
  recordRateHit,
  clearRateHits,
} from './worker/auth.js';

// D1 row limit is 1 MB; base64 adds ~33% overhead, so keep raw avatar <= 700 KB.
const MAX_AVATAR_BYTES = 700 * 1024;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomFilename(ext) {
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  let hex = '';
  for (const b of buf) hex += b.toString(16).padStart(2, '0');
  return `avatar-${Date.now()}-${hex}${ext}`;
}

async function getViewer(db, request) {
  const ctx = await getAuthContext(db, request);
  if (!ctx) return { authenticated: false, username: null, display_name: '', avatar_url: '' };
  const vp = await getProfile(db, ctx.user.id);
  return {
    authenticated: true,
    username: ctx.user.username,
    display_name: vp?.display_name || '',
    avatar_url: vp?.avatar_url || '',
  };
}

async function buildPublicPayload(db, request, user) {
  const [viewer, profile, links, socials] = await Promise.all([
    getViewer(db, request),
    getProfile(db, user.id),
    getLinks(db, user.id, { activeOnly: true }),
    getSocials(db, user.id, { activeOnly: true }),
  ]);
  return {
    user: { username: user.username },
    viewer,
    profile,
    links,
    socials,
  };
}

async function serveProfilePage(request, env, username) {
  const url = new URL(request.url);
  const assetReq = new Request(new URL('/profile.html', url.origin), { method: 'GET' });
  const assetRes = await env.ASSETS.fetch(assetReq);
  if (!assetRes.ok) return assetRes;

  const html = await assetRes.text();
  const user = await getUserByUsername(env.DB, username);
  const profile = user
    ? await getProfile(env.DB, user.id)
    : {
        display_name: 'Perfil não encontrado',
        handle: '@devlinks',
        bio: 'Crie sua própria página de links no DevLinks Pro!',
      };

  const enrichedHtml = injectOpenGraphMeta(html, profile, request.url);
  return new Response(enrichedHtml, {
    status: user ? 200 : 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
}

async function serveUploadedFile(db, filename) {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return new Response('Not found', { status: 404 });
  }
  const file = await getUploadedAvatar(db, filename);
  if (!file) {
    return new Response('Not found', { status: 404 });
  }

  const bytes = base64ToUint8(file.data_base64);
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': file.content_type,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, max-age=604800, immutable',
    },
  });
}

async function handleApi(request, env, url) {
  const db = env.DB;
  const method = request.method.toUpperCase();
  const pathname = url.pathname;
  const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';

  // ==================== Public API ====================
  if (method === 'GET' && pathname === '/api/home') {
    const [viewer, primary] = await Promise.all([getViewer(db, request), getPrimaryUser(db)]);
    return jsonResponse({
      viewer,
      featuredUsername: primary?.username || null,
    });
  }

  if (method === 'GET' && pathname === '/api/public') {
    const primary = await getPrimaryUser(db);
    if (!primary) {
      return jsonResponse({ error: 'Nenhum perfil cadastrado ainda.', viewer: await getViewer(db, request) }, 404);
    }
    return jsonResponse(await buildPublicPayload(db, request, primary));
  }

  const publicUserMatch = pathname.match(/^\/api\/public\/([^/]+)$/);
  if (method === 'GET' && publicUserMatch) {
    let rawParam = publicUserMatch[1];
    try {
      rawParam = decodeURIComponent(rawParam);
    } catch {
      // keep raw
    }
    const user = await getUserByUsername(db, rawParam);
    if (!user) {
      return jsonResponse(
        {
          error: 'Perfil não encontrado.',
          username: rawParam.replace(/^@+/, '').toLowerCase(),
          viewer: await getViewer(db, request),
        },
        404
      );
    }
    return jsonResponse(await buildPublicPayload(db, request, user));
  }

  // ==================== Auth API ====================
  if (method === 'GET' && pathname === '/api/auth/status') {
    const [ctx, allowRegistration] = await Promise.all([
      getAuthContext(db, request),
      isRegistrationEnabled(db),
    ]);
    return jsonResponse({
      authenticated: Boolean(ctx),
      user: ctx ? ctx.user : null,
      allowRegistration,
    });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    if (!(await isRegistrationEnabled(db))) {
      return jsonResponse(
        { error: 'Novos cadastros estão temporariamente pausados pelo administrador.' },
        403
      );
    }

    const rate = await checkRateLimit(db, 'register', clientIp, { maxAttempts: 8 });
    if (!rate.allowed) {
      return jsonResponse(
        { error: `Muitas tentativas de cadastro. Tente novamente em ${rate.secondsLeft}s.` },
        429
      );
    }

    try {
      const { username, email, password, display_name } = await readJsonBody(request);
      const user = await registerUser(db, {
        username,
        email,
        password,
        displayName: display_name,
      });
      await recordRateHit(db, 'register', clientIp, { windowMs: 10 * 60 * 1000 });
      const { setCookie } = await createSession(db, request, user.id);
      return jsonResponse({ ok: true, user }, 201, { 'Set-Cookie': setCookie });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const rate = await checkRateLimit(db, 'login', clientIp, { maxAttempts: 12 });
    if (!rate.allowed) {
      return jsonResponse(
        { error: `Muitas tentativas de login. Tente novamente em ${rate.secondsLeft}s.` },
        429
      );
    }

    const { identifier, email, password } = await readJsonBody(request);
    const loginId = identifier ?? email ?? '';
    const user = await authenticateUser(db, { identifier: loginId, password });
    if (!user) {
      await recordRateHit(db, 'login', clientIp, { windowMs: 5 * 60 * 1000 });
      return jsonResponse({ error: 'E-mail/@usuário ou senha incorretos.' }, 401);
    }

    await clearRateHits(db, 'login', clientIp);
    const { setCookie } = await createSession(db, request, user.id);
    return jsonResponse({ ok: true, user }, 200, { 'Set-Cookie': setCookie });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const clearCookie = await destroySession(db, request);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearCookie });
  }

  if (method === 'POST' && pathname === '/api/auth/forgot-password') {
    const rate = await checkRateLimit(db, 'forgot', clientIp, { maxAttempts: 6 });
    if (!rate.allowed) {
      return jsonResponse(
        { error: `Muitas solicitações de recuperação. Tente novamente em ${rate.secondsLeft}s.` },
        429
      );
    }
    await recordRateHit(db, 'forgot', clientIp, { windowMs: 10 * 60 * 1000 });

    const genericMessage =
      'Se esse e-mail estiver cadastrado, enviamos um link para redefinir sua senha.';

    let reset;
    try {
      const { email } = await readJsonBody(request);
      reset = await createPasswordResetToken(db, email);
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }

    if (!reset) {
      return jsonResponse({ ok: true, message: genericMessage });
    }

    try {
      const resetUrl = `${url.origin}/admin?reset=${encodeURIComponent(reset.rawToken)}`;
      const delivery = await sendPasswordResetEmail(env, {
        to: reset.user.email,
        username: reset.user.username,
        resetUrl,
        expiresMinutes: reset.expiresMinutes,
      });

      const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
      return jsonResponse({
        ok: true,
        message: genericMessage,
        ...(delivery.provider === 'dev-preview' && isLocalhost
          ? { devResetUrl: delivery.previewUrl }
          : {}),
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          message: 'forgot-password email delivery failed',
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return jsonResponse(
        {
          error:
            'Não foi possível enviar o e-mail de recuperação agora. Tente novamente em instantes.',
        },
        502
      );
    }
  }

  if (method === 'GET' && pathname === '/api/auth/reset-password/validate') {
    const token = url.searchParams.get('token');
    const verified = await verifyPasswordResetToken(db, token);
    if (!verified) {
      return jsonResponse({ valid: false, error: 'Link de recuperação inválido ou expirado.' }, 400);
    }
    return jsonResponse({
      valid: true,
      username: verified.user.username,
      email: verified.user.email,
    });
  }

  if (method === 'POST' && pathname === '/api/auth/reset-password') {
    try {
      const { token, newPassword } = await readJsonBody(request);
      const user = await consumePasswordResetToken(db, token, newPassword);
      return jsonResponse({ ok: true, username: user.username });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  if (method === 'PUT' && pathname === '/api/auth/password') {
    const ctx = await getAuthContext(db, request);
    if (!ctx) return jsonResponse({ error: 'Não autorizado. Faça login na sua conta.' }, 401);

    const { currentPassword, newPassword } = await readJsonBody(request);
    if (!(await verifyUserPassword(db, ctx.user.id, currentPassword))) {
      return jsonResponse({ error: 'Senha atual incorreta.' }, 401);
    }
    try {
      await setUserPassword(db, ctx.user.id, newPassword);
      await destroyOtherSessions(db, ctx.user.id, ctx.sessionToken);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  if (method === 'PUT' && pathname === '/api/auth/account') {
    const ctx = await getAuthContext(db, request);
    if (!ctx) return jsonResponse({ error: 'Não autorizado. Faça login na sua conta.' }, 401);
    try {
      const body = await readJsonBody(request);
      const cleanEmail = normalizeEmail(body?.email);
      const updatedUser = await updateUserEmail(db, ctx.user.id, cleanEmail);
      return jsonResponse({ ok: true, user: updatedUser });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  // ==================== Admin API (Scoped to logged-in user) ====================
  if (pathname.startsWith('/api/admin/')) {
    const ctx = await getAuthContext(db, request);
    if (!ctx) return jsonResponse({ error: 'Não autorizado. Faça login na sua conta.' }, 401);
    const userId = ctx.user.id;

    if (method === 'GET' && pathname === '/api/admin/data') {
      const [profile, links, socials] = await Promise.all([
        getProfile(db, userId),
        getLinks(db, userId),
        getSocials(db, userId),
      ]);
      return jsonResponse({ user: ctx.user, profile, links, socials });
    }

    if (method === 'PUT' && pathname === '/api/admin/profile') {
      try {
        const body = await readJsonBody(request);
        const previousAvatar = (await getProfile(db, userId)).avatar_url;
        const updated = await updateProfile(db, userId, body);
        if (body?.avatar_url !== undefined && previousAvatar !== updated.avatar_url) {
          await deleteUploadedAvatarIfOwned(db, previousAvatar, userId);
        }
        return jsonResponse({ profile: updated });
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    if (method === 'POST' && pathname === '/api/admin/avatar') {
      try {
        const formData = await request.formData();
        const file = formData.get('avatar');
        if (!file || typeof file === 'string') {
          return jsonResponse({ error: 'Nenhuma imagem foi enviada.' }, 400);
        }
        const ext = MIME_TO_EXT[file.type];
        if (!ext) {
          return jsonResponse(
            { error: 'Formato inválido. Envie uma imagem JPG, PNG, WEBP ou GIF.' },
            400
          );
        }
        const arrayBuffer = await file.arrayBuffer();
        if (arrayBuffer.byteLength === 0) {
          return jsonResponse({ error: 'Arquivo de imagem vazio.' }, 400);
        }
        if (arrayBuffer.byteLength > MAX_AVATAR_BYTES) {
          return jsonResponse(
            {
              error:
                'A imagem ficou grande demais (máx. 700 KB após otimização). Tente uma imagem menor ou use uma URL externa.',
            },
            400
          );
        }

        const bytes = new Uint8Array(arrayBuffer);
        const filename = randomFilename(ext);
        const dataBase64 = uint8ToBase64(bytes);

        const previousAvatar = (await getProfile(db, userId)).avatar_url;
        await saveUploadedAvatar(db, {
          filename,
          contentType: file.type,
          dataBase64,
          size: bytes.byteLength,
        });

        const newAvatarUrl = `/uploads/${filename}`;
        const updated = await updateProfile(db, userId, { avatar_url: newAvatarUrl });
        if (previousAvatar && previousAvatar !== newAvatarUrl) {
          await deleteUploadedAvatarIfOwned(db, previousAvatar, userId);
        }
        return jsonResponse({ avatar_url: updated.avatar_url, profile: updated });
      } catch (err) {
        return jsonResponse({ error: err.message || 'Falha ao enviar imagem.' }, 400);
      }
    }

    if (method === 'DELETE' && pathname === '/api/admin/avatar') {
      const previousAvatar = (await getProfile(db, userId)).avatar_url;
      const updated = await updateProfile(db, userId, { avatar_url: '' });
      await deleteUploadedAvatarIfOwned(db, previousAvatar, userId);
      return jsonResponse({ profile: updated });
    }

    // Links CRUD
    if (method === 'POST' && pathname === '/api/admin/links') {
      try {
        const link = await createLink(db, userId, await readJsonBody(request));
        return jsonResponse({ link }, 201);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    if (method === 'PUT' && pathname === '/api/admin/links/reorder') {
      try {
        const body = await readJsonBody(request);
        const links = await reorderLinks(db, userId, body?.ids);
        return jsonResponse({ links });
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    const linkMatch = pathname.match(/^\/api\/admin\/links\/(\d+)$/);
    if (linkMatch) {
      const id = Number(linkMatch[1]);
      if (method === 'PUT') {
        try {
          const updated = await updateLink(db, userId, id, await readJsonBody(request));
          if (!updated) return jsonResponse({ error: 'Link não encontrado.' }, 404);
          return jsonResponse({ link: updated });
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }
      }
      if (method === 'DELETE') {
        const deleted = await deleteLink(db, userId, id);
        if (!deleted) return jsonResponse({ error: 'Link não encontrado.' }, 404);
        return jsonResponse({ ok: true });
      }
    }

    // Socials / Platforms CRUD
    if (method === 'POST' && pathname === '/api/admin/socials') {
      try {
        const social = await createSocial(db, userId, await readJsonBody(request));
        return jsonResponse({ social }, 201);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    if (method === 'PUT' && pathname === '/api/admin/socials/reorder') {
      try {
        const body = await readJsonBody(request);
        const socials = await reorderSocials(db, userId, body?.ids);
        return jsonResponse({ socials });
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    const socialMatch = pathname.match(/^\/api\/admin\/socials\/(\d+)$/);
    if (socialMatch) {
      const id = Number(socialMatch[1]);
      if (method === 'PUT') {
        try {
          const updated = await updateSocial(db, userId, id, await readJsonBody(request));
          if (!updated) return jsonResponse({ error: 'Plataforma não encontrada.' }, 404);
          return jsonResponse({ social: updated });
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }
      }
      if (method === 'DELETE') {
        const deleted = await deleteSocial(db, userId, id);
        if (!deleted) return jsonResponse({ error: 'Plataforma não encontrada.' }, 404);
        return jsonResponse({ ok: true });
      }
    }

    // Backup / Restore
    if (method === 'GET' && pathname === '/api/admin/export') {
      const [profile, links, socials] = await Promise.all([
        getProfile(db, userId),
        getLinks(db, userId),
        getSocials(db, userId),
      ]);
      return jsonResponse({
        exportedAt: new Date().toISOString(),
        username: ctx.user.username,
        profile,
        links,
        socials,
      });
    }

    if (method === 'POST' && pathname === '/api/admin/import') {
      try {
        const data = await importBackupData(db, userId, await readJsonBody(request));
        return jsonResponse(data);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }
  }

  // ==================== Owner Moderation API ====================
  if (pathname.startsWith('/api/owner/')) {
    const ctx = await getAuthContext(db, request);
    if (!ctx) return jsonResponse({ error: 'Não autorizado. Faça login na sua conta.' }, 401);
    if (ctx.user.role !== 'owner') {
      return jsonResponse({ error: 'Acesso restrito ao moderador.' }, 403);
    }

    if (method === 'GET' && pathname === '/api/owner/overview') {
      const [stats, users] = await Promise.all([
        getModerationStats(db),
        listAllUsersForModeration(db),
      ]);
      return jsonResponse({ stats, users });
    }

    if (method === 'PUT' && pathname === '/api/owner/settings') {
      const body = await readJsonBody(request);
      if (typeof body?.allowRegistration !== 'boolean') {
        return jsonResponse({ error: 'Configuração inválida.' }, 400);
      }
      await setRegistrationEnabled(db, body.allowRegistration);
      return jsonResponse({ stats: await getModerationStats(db) });
    }

    const delMatch = pathname.match(/^\/api\/owner\/users\/(\d+)$/);
    if (method === 'DELETE' && delMatch) {
      try {
        const targetId = Number(delMatch[1]);
        const removed = await deleteUserAccountById(db, targetId, ctx.user.id);
        if (!removed) return jsonResponse({ error: 'Conta não encontrada.' }, 404);
        const [stats, users] = await Promise.all([
          getModerationStats(db),
          listAllUsersForModeration(db),
        ]);
        return jsonResponse({
          ok: true,
          removedUsername: removed.username,
          stats,
          users,
        });
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }
  }

  return jsonResponse({ error: 'Endpoint não encontrado.' }, 404);
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('X-Frame-Options')) {
    headers.set('X-Frame-Options', 'SAMEORIGIN');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    try {
      let response;
      if (pathname.startsWith('/api/')) {
        await ensureDbReady(env.DB);
        response = await handleApi(request, env, url);
      } else if (pathname.startsWith('/uploads/') && (request.method === 'GET' || request.method === 'HEAD')) {
        await ensureDbReady(env.DB);
        const filename = pathname.slice('/uploads/'.length);
        response = await serveUploadedFile(env.DB, filename);
      } else {
        const profileMatch = pathname.match(/^\/@([^/]+)\/?$/);
        if (profileMatch && (request.method === 'GET' || request.method === 'HEAD')) {
          await ensureDbReady(env.DB);
          let username = profileMatch[1];
          try {
            username = decodeURIComponent(username);
          } catch {
            // keep raw
          }
          response = await serveProfilePage(request, env, username);
        } else if (
          (pathname === '/admin' ||
            pathname === '/admin/' ||
            pathname === '/entrar' ||
            pathname === '/login' ||
            pathname === '/cadastro') &&
          (request.method === 'GET' || request.method === 'HEAD')
        ) {
          const adminReq = new Request(new URL('/admin.html', url.origin), { method: 'GET' });
          response = await env.ASSETS.fetch(adminReq);
        } else if ((pathname === '/' || pathname === '/index.html') && (request.method === 'GET' || request.method === 'HEAD')) {
          const homeReq = new Request(new URL('/index.html', url.origin), { method: 'GET' });
          response = await env.ASSETS.fetch(homeReq);
        } else {
          response = await env.ASSETS.fetch(request);
        }
      }
      return withSecurityHeaders(response);
    } catch (err) {
      console.error(
        JSON.stringify({
          message: 'worker request failed',
          method: request.method,
          path: pathname,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      if (pathname.startsWith('/api/')) {
        return withSecurityHeaders(jsonResponse({ error: 'Erro interno no servidor.' }, 500));
      }
      return withSecurityHeaders(new Response('Erro interno no servidor.', { status: 500 }));
    }
  },
};
