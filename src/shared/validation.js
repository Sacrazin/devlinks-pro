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
