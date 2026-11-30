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

export const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export const RESERVED_USERNAMES = new Set([
  'admin',
  'api',
  'uploads',
  'login',
  'entrar',
  'logout',
  'sair',
  'register',
  'signup',
  'cadastro',
  'reset',
  'forgot',
  'css',
  'js',
  'assets',
  'public',
  'static',
  'health',
  'me',
  'root',
  'support',
  'help',
  'system',
  'www',
  'devlinks',
]);

export function normalizeUsername(raw) {
  const clean = String(raw ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();

  if (clean.length < 3 || clean.length > 24) {
    throw new Error('O @usuário deve ter entre 3 e 24 caracteres.');
  }
  if (!/^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])$/.test(clean) || clean.includes('..')) {
    throw new Error('Use apenas letras minúsculas, números, ponto, traço ou underline (sem espaços).');
  }
  if (RESERVED_USERNAMES.has(clean)) {
    throw new Error('Este nome de usuário é reservado. Escolha outro.');
  }
  return clean;
}

export function normalizeEmail(raw) {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (!clean || clean.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new Error('Informe um endereço de e-mail válido.');
  }
  return clean;
}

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
