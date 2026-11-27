import { getSocialSvg, getSocialName, getLinkIconHtml, getInitials, UI_ICONS } from './icons.js';

const THEME_STORAGE_KEY = 'devlinks_theme_override';

const els = {
  avatarContainer: document.getElementById('avatarContainer'),
  displayName: document.getElementById('displayName'),
  handle: document.getElementById('handle'),
  bio: document.getElementById('bio'),
  themeToggle: document.getElementById('themeToggle'),
  themeKnob: document.getElementById('themeKnob'),
  linksList: document.getElementById('linksList'),
  socialsRow: document.getElementById('socialsRow'),
  footerText: document.getElementById('footerText'),
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.classList.toggle('light', isLight);
  els.themeToggle.setAttribute('aria-pressed', String(isLight));
  els.themeKnob.innerHTML = isLight ? UI_ICONS.sun : UI_ICONS.moon;
}

function initTheme(defaultTheme) {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  applyTheme(saved === 'light' || saved === 'dark' ? saved : defaultTheme);
}

els.themeToggle.addEventListener('click', () => {
  const next = document.documentElement.classList.contains('light') ? 'dark' : 'light';
  localStorage.setItem(THEME_STORAGE_KEY, next);
  applyTheme(next);
});

function renderAvatar(profile) {
  const initials = escapeHtml(getInitials(profile.display_name, profile.handle));
  if (profile.avatar_url) {
    const img = document.createElement('img');
    img.className = 'avatar-img';
    img.src = profile.avatar_url;
    img.alt = `Foto de perfil de ${profile.display_name || profile.handle}`;
    img.onerror = () => {
      els.avatarContainer.innerHTML = `<div class="avatar-fallback">${initials}</div>`;
    };
    els.avatarContainer.innerHTML = '';
    els.avatarContainer.appendChild(img);
  } else {
    els.avatarContainer.innerHTML = `<div class="avatar-fallback">${initials}</div>`;
  }
}

function renderProfile(profile) {
  document.title = profile.display_name
    ? `${profile.display_name} (${profile.handle}) • DevLinks`
    : `${profile.handle} • DevLinks`;

  renderAvatar(profile);
  els.displayName.textContent = profile.display_name || '';
  els.handle.textContent = profile.handle || '@usuario';
  els.bio.textContent = profile.bio || '';
  els.footerText.textContent = profile.footer_text || '';
}

function renderLinks(links) {
  if (!links || links.length === 0) {
    els.linksList.innerHTML = `
      <li class="empty-links">
        Nenhum link publicado ainda. Acesse <strong>Editar</strong> no topo para adicionar seus links!
      </li>
    `;
    return;
  }

  els.linksList.innerHTML = links
    .map((link, idx) => {
      const hasIcon = Boolean(link.icon);
      const iconHtml = getLinkIconHtml(link.icon);
      const subtitleHtml = link.subtitle
        ? `<span class="link-card__subtitle">${escapeHtml(link.subtitle)}</span>`
        : '';

      return `
        <li>
          <a
            class="link-card ${hasIcon ? 'link-card--has-icon' : ''}"
            href="${escapeHtml(link.url)}"
            target="_blank"
            rel="noopener noreferrer"
            style="animation-delay: ${idx * 45}ms"
          >
            ${iconHtml}
            <span class="link-card__body">
              <span class="link-card__title">${escapeHtml(link.title)}</span>
              ${subtitleHtml}
            </span>
            <span class="link-card__arrow">${UI_ICONS.arrowUpRight}</span>
          </a>
        </li>
      `;
    })
    .join('');
}

function renderSocials(socials) {
  if (!socials || socials.length === 0) {
    els.socialsRow.innerHTML = '';
    return;
  }

  els.socialsRow.innerHTML = socials
    .map((item) => {
      const label = item.label || getSocialName(item.platform);
      const isMailto = item.url.toLowerCase().startsWith('mailto:');
      const targetAttr = isMailto ? '' : 'target="_blank" rel="noopener noreferrer"';
      return `
        <a
          class="social-btn"
          href="${escapeHtml(item.url)}"
          ${targetAttr}
          title="${escapeHtml(label)}"
          aria-label="${escapeHtml(label)}"
        >
          ${getSocialSvg(item.platform)}
        </a>
      `;
    })
    .join('');
}

async function loadPublicPage() {
  try {
    const res = await fetch('/api/public', { cache: 'no-store' });
    if (!res.ok) throw new Error('Falha ao carregar os dados.');
    const data = await res.json();
    initTheme(data.profile?.default_theme || 'dark');
    renderProfile(data.profile || {});
    renderLinks(data.links || []);
    renderSocials(data.socials || []);
  } catch (err) {
    console.error(err);
    applyTheme('dark');
    els.linksList.innerHTML = `
      <li class="empty-links">
        Não foi possível carregar os links agora. Recarregue a página.
      </li>
    `;
  }
}

loadPublicPage();
