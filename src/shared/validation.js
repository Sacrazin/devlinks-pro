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
  'linkard',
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

const MAX_URL_LENGTH = 2048;

const BLOCKED_URL_DOMAINS = new Set([
  'grabify.link',
  'grabify.icu',
  'grabify.world',
  'iplogger.org',
  'iplogger.com',
  'iplogger.ru',
  'iplogger.co',
  '2no.co',
  'yip.su',
  'blasze.tk',
  'blasze.com',
  'ps3cfw.com',
  'bmwforum.co',
  'catsnthing.com',
  'curiouscat.club',
  'fortnight.space',
  'fortnitechat.site',
  'freegiftcards.co',
  'gaming-at-my.best',
  'joinmy.site',
  'leancoding.co',
  'locations.quest',
  'lovebird.guru',
  'mymassive.yachts',
  'poweredbysecurity.org',
  'quickmessage.us',
  'shrekis.life',
  'spottyfly.com',
  'starbucksbadger.com',
  'stopify.co',
  'trulove.guru',
  'websresolver.nl',
  'yourmy.monster',
  'ezstat.ru',
  'maper.info',
  'wl.gl',
  'ed.tc',
  'bc.ax',
  'tinyurl.is',
]);

const TRUSTED_AVATAR_DOMAINS = new Set([
  'github.com',
  'avatars.githubusercontent.com',
  'cdn.discordapp.com',
  'media.discordapp.net',
  'i.imgur.com',
  'lh3.googleusercontent.com',
  'gravatar.com',
  'www.gravatar.com',
  'tr.rbxcdn.com',
  'avatars.steamstatic.com',
  'avatars.akamai.steamstatic.com',
  'pbs.twimg.com',
  'static-cdn.jtvnw.net',
  'i.scdn.co',
]);

function matchesDomainSet(hostname, domainSet) {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (domainSet.has(host)) return true;
  for (const domain of domainSet) {
    if (host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

function isUnsafeHostname(hostname) {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host.length > 253) return true;

  // Block localhost and internal/local network names
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block IPv6 literals, IPv4 literals, and numeric/hex/octal IP encodings
  if (host.startsWith('[') || host.includes(':')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (/^(0x[\da-f]+|\d+)$/i.test(host)) return true;

  // Require at least one dot (public-style hostname)
  if (!host.includes('.')) return true;

  return false;
}

export function sanitizeUrl(
  rawUrl,
  { allowMailto = true, allowRelativeUpload = false, trustedAvatarOnly = false } = {}
) {
  const value = String(rawUrl ?? '').trim();
  if (!value) return '';
  if (value.length > MAX_URL_LENGTH) return null;

  if (allowRelativeUpload && value.startsWith('/uploads/')) {
    if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(value) && !value.includes('..')) {
      return value;
    }
    return null;
  }

  if (allowMailto && !trustedAvatarOnly && /^mailto:[^\s]+@[^\s]+$/i.test(value)) {
    return value;
  }

  let candidate = value;
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      // Block embedded credentials phishing (e.g., https://discord.com@evil.com)
      if (parsed.username || parsed.password) return null;

      const hostname = parsed.hostname.toLowerCase();
      if (isUnsafeHostname(hostname)) return null;
      if (matchesDomainSet(hostname, BLOCKED_URL_DOMAINS)) return null;

      if (trustedAvatarOnly) {
        if (parsed.protocol !== 'https:') return null;
        if (!matchesDomainSet(hostname, TRUSTED_AVATAR_DOMAINS)) return null;
      }

      return parsed.toString();
    }
    if (allowMailto && !trustedAvatarOnly && (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:')) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}
