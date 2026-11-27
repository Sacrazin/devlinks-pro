function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildOpenGraphMeta(profile, requestUrl) {
  const displayName = String(profile?.display_name ?? '').trim();
  const handle = String(profile?.handle ?? '@usuario').trim() || '@usuario';
  const bio = String(profile?.bio ?? '').trim();
  const avatarUrlRaw = String(profile?.avatar_url ?? '').trim();
  const isLight = profile?.default_theme === 'light';

  const ogTitle = displayName ? `${displayName} (${handle})` : handle;
  const pageTitle = `${ogTitle} • DevLinks`;
  const description = bio || `Confira todos os links e redes sociais de ${ogTitle}.`;
  const themeColor = isLight ? '#6366f1' : '#8b5cf6';

  let origin = '';
  let canonicalUrl = '';
  try {
    const parsed = new URL(requestUrl);
    origin = parsed.origin;
    canonicalUrl = `${parsed.origin}/`;
  } catch {
    origin = '';
    canonicalUrl = '';
  }

  let absoluteImageUrl = '';
  if (avatarUrlRaw) {
    try {
      const resolved = avatarUrlRaw.startsWith('/') && origin
        ? new URL(avatarUrlRaw, origin)
        : new URL(avatarUrlRaw);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        absoluteImageUrl = resolved.toString();
      }
    } catch {
      absoluteImageUrl = '';
    }
  }

  const tags = [
    `<title>${escapeHtmlAttr(pageTitle)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(description)}" />`,
    `<meta name="theme-color" content="${escapeHtmlAttr(themeColor)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="DevLinks" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(ogTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}" />`,
  ];

  if (canonicalUrl) {
    tags.push(`<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`);
  }

  if (absoluteImageUrl) {
    tags.push(`<meta property="og:image" content="${escapeHtmlAttr(absoluteImageUrl)}" />`);
    tags.push(`<meta property="og:image:alt" content="${escapeHtmlAttr(`Foto de perfil de ${ogTitle}`)}" />`);
  }

  tags.push(`<meta name="twitter:card" content="summary" />`);
  tags.push(`<meta name="twitter:title" content="${escapeHtmlAttr(ogTitle)}" />`);
  tags.push(`<meta name="twitter:description" content="${escapeHtmlAttr(description)}" />`);

  if (absoluteImageUrl) {
    tags.push(`<meta name="twitter:image" content="${escapeHtmlAttr(absoluteImageUrl)}" />`);
  }

  return tags.join('\n  ');
}

export function injectOpenGraphMeta(html, profile, requestUrl) {
  const metaBlock = buildOpenGraphMeta(profile, requestUrl);
  if (html.includes('<!-- OG_META_START -->') && html.includes('<!-- OG_META_END -->')) {
    return html.replace(
      /<!-- OG_META_START -->[\s\S]*?<!-- OG_META_END -->/,
      `<!-- OG_META_START -->\n  ${metaBlock}\n  <!-- OG_META_END -->`
    );
  }
  return html.replace(/<title>[\s\S]*?<\/title>/i, metaBlock);
}
