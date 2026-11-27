import { MIME_TO_EXT } from './shared/validation.js';
import { injectOpenGraphMeta } from './shared/og.js';
import {
  ensureDbReady,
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
} from './worker/db.js';
import {
  isPasswordConfigured,
  seedAdminPasswordFromEnv,
  setAdminPassword,
  verifyAdminPassword,
  createSession,
  destroySession,
  destroyOtherSessions,
  getSessionToken,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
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

async function requireAuth(db, request) {
  const token = await getSessionToken(db, request);
  if (!token) return null;
  return token;
}

async function servePublicIndex(request, env) {
  const url = new URL(request.url);
  const assetReq = new Request(new URL('/index.html', url.origin), { method: 'GET' });
  const assetRes = await env.ASSETS.fetch(assetReq);
  if (!assetRes.ok) return assetRes;

  const html = await assetRes.text();
  const profile = await getProfile(env.DB);
  const enrichedHtml = injectOpenGraphMeta(html, profile, request.url);

  return new Response(enrichedHtml, {
    status: 200,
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

  // ==================== Public API ====================
  if (method === 'GET' && pathname === '/api/public') {
    const [profile, links, socials] = await Promise.all([
      getProfile(db),
      getLinks(db, { activeOnly: true }),
      getSocials(db, { activeOnly: true }),
    ]);
    return jsonResponse({ profile, links, socials });
  }

  // ==================== Auth API ====================
  if (method === 'GET' && pathname === '/api/auth/status') {
    await seedAdminPasswordFromEnv(db, env);
    const configured = await isPasswordConfigured(db);
    const authenticated = configured && Boolean(await getSessionToken(db, request));
    return jsonResponse({ configured, authenticated });
  }

  if (method === 'POST' && pathname === '/api/auth/setup') {
    await seedAdminPasswordFromEnv(db, env);
    if (await isPasswordConfigured(db)) {
      return jsonResponse({ error: 'A senha de administrador já foi configurada.' }, 409);
    }
    try {
      const { password } = await readJsonBody(request);
      await setAdminPassword(db, password);
      const { setCookie } = await createSession(db, request);
      return jsonResponse({ ok: true }, 201, { 'Set-Cookie': setCookie });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    await seedAdminPasswordFromEnv(db, env);
    if (!(await isPasswordConfigured(db))) {
      return jsonResponse({ error: 'Configure uma senha inicial primeiro.' }, 400);
    }

    const clientIp = request.headers.get('cf-connecting-ip') || 'unknown';
    const rate = await checkLoginRateLimit(db, clientIp);
    if (!rate.allowed) {
      return jsonResponse(
        { error: `Muitas tentativas de login. Tente novamente em ${rate.secondsLeft}s.` },
        429
      );
    }

    const { password } = await readJsonBody(request);
    if (!(await verifyAdminPassword(db, password))) {
      await recordLoginFailure(db, clientIp);
      return jsonResponse({ error: 'Senha incorreta.' }, 401);
    }

    await clearLoginFailures(db, clientIp);
    const { setCookie } = await createSession(db, request);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': setCookie });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const clearCookie = await destroySession(db, request);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearCookie });
  }

  if (method === 'PUT' && pathname === '/api/auth/password') {
    const sessionToken = await requireAuth(db, request);
    if (!sessionToken) {
      return jsonResponse({ error: 'Não autorizado. Faça login no painel.' }, 401);
    }
    const { currentPassword, newPassword } = await readJsonBody(request);
    if (!(await verifyAdminPassword(db, currentPassword))) {
      return jsonResponse({ error: 'Senha atual incorreta.' }, 401);
    }
    try {
      await setAdminPassword(db, newPassword);
      await destroyOtherSessions(db, sessionToken);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ error: err.message }, 400);
    }
  }

  // ==================== Admin API ====================
  if (pathname.startsWith('/api/admin/')) {
    const sessionToken = await requireAuth(db, request);
    if (!sessionToken) {
      return jsonResponse({ error: 'Não autorizado. Faça login no painel.' }, 401);
    }

    if (method === 'GET' && pathname === '/api/admin/data') {
      const [profile, links, socials] = await Promise.all([
        getProfile(db),
        getLinks(db),
        getSocials(db),
      ]);
      return jsonResponse({ profile, links, socials });
    }

    if (method === 'PUT' && pathname === '/api/admin/profile') {
      try {
        const body = await readJsonBody(request);
        const previousAvatar = (await getProfile(db)).avatar_url;
        const updated = await updateProfile(db, body);
        if (body?.avatar_url !== undefined && previousAvatar !== updated.avatar_url) {
          await deleteUploadedAvatarIfOwned(db, previousAvatar);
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

        const previousAvatar = (await getProfile(db)).avatar_url;
        await saveUploadedAvatar(db, {
          filename,
          contentType: file.type,
          dataBase64,
          size: bytes.byteLength,
        });

        const newAvatarUrl = `/uploads/${filename}`;
        const updated = await updateProfile(db, { avatar_url: newAvatarUrl });
        if (previousAvatar && previousAvatar !== newAvatarUrl) {
          await deleteUploadedAvatarIfOwned(db, previousAvatar);
        }
        return jsonResponse({ avatar_url: updated.avatar_url, profile: updated });
      } catch (err) {
        return jsonResponse({ error: err.message || 'Falha ao enviar imagem.' }, 400);
      }
    }

    if (method === 'DELETE' && pathname === '/api/admin/avatar') {
      const previousAvatar = (await getProfile(db)).avatar_url;
      const updated = await updateProfile(db, { avatar_url: '' });
      await deleteUploadedAvatarIfOwned(db, previousAvatar);
      return jsonResponse({ profile: updated });
    }

    // Links CRUD
    if (method === 'POST' && pathname === '/api/admin/links') {
      try {
        const link = await createLink(db, await readJsonBody(request));
        return jsonResponse({ link }, 201);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    if (method === 'PUT' && pathname === '/api/admin/links/reorder') {
      try {
        const body = await readJsonBody(request);
        const links = await reorderLinks(db, body?.ids);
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
          const updated = await updateLink(db, id, await readJsonBody(request));
          if (!updated) return jsonResponse({ error: 'Link não encontrado.' }, 404);
          return jsonResponse({ link: updated });
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }
      }
      if (method === 'DELETE') {
        const deleted = await deleteLink(db, id);
        if (!deleted) return jsonResponse({ error: 'Link não encontrado.' }, 404);
        return jsonResponse({ ok: true });
      }
    }

    // Socials CRUD
    if (method === 'POST' && pathname === '/api/admin/socials') {
      try {
        const social = await createSocial(db, await readJsonBody(request));
        return jsonResponse({ social }, 201);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }

    if (method === 'PUT' && pathname === '/api/admin/socials/reorder') {
      try {
        const body = await readJsonBody(request);
        const socials = await reorderSocials(db, body?.ids);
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
          const updated = await updateSocial(db, id, await readJsonBody(request));
          if (!updated) return jsonResponse({ error: 'Rede social não encontrada.' }, 404);
          return jsonResponse({ social: updated });
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }
      }
      if (method === 'DELETE') {
        const deleted = await deleteSocial(db, id);
        if (!deleted) return jsonResponse({ error: 'Rede social não encontrada.' }, 404);
        return jsonResponse({ ok: true });
      }
    }

    // Backup / Restore
    if (method === 'GET' && pathname === '/api/admin/export') {
      const [profile, links, socials] = await Promise.all([
        getProfile(db),
        getLinks(db),
        getSocials(db),
      ]);
      return jsonResponse({
        exportedAt: new Date().toISOString(),
        profile,
        links,
        socials,
      });
    }

    if (method === 'POST' && pathname === '/api/admin/import') {
      try {
        const data = await importBackupData(db, await readJsonBody(request));
        return jsonResponse(data);
      } catch (err) {
        return jsonResponse({ error: err.message }, 400);
      }
    }
  }

  return jsonResponse({ error: 'Endpoint não encontrado.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        await ensureDbReady(env.DB);
        return await handleApi(request, env, url);
      }

      if (pathname.startsWith('/uploads/') && (request.method === 'GET' || request.method === 'HEAD')) {
        await ensureDbReady(env.DB);
        const filename = pathname.slice('/uploads/'.length);
        return await serveUploadedFile(env.DB, filename);
      }

      if ((pathname === '/' || pathname === '/index.html') && (request.method === 'GET' || request.method === 'HEAD')) {
        await ensureDbReady(env.DB);
        return await servePublicIndex(request, env);
      }

      if ((pathname === '/admin' || pathname === '/admin/') && (request.method === 'GET' || request.method === 'HEAD')) {
        const adminReq = new Request(new URL('/admin.html', url.origin), { method: 'GET' });
        return await env.ASSETS.fetch(adminReq);
      }

      return await env.ASSETS.fetch(request);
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
        return jsonResponse({ error: 'Erro interno no servidor.' }, 500);
      }
      return new Response('Erro interno no servidor.', { status: 500 });
    }
  },
};
