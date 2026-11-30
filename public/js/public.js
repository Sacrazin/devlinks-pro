import { getSocialSvg, getSocialName, getLinkIconHtml, getInitials, UI_ICONS } from './icons.js';

const THEME_STORAGE_KEY = 'devlinks_theme_override';

const els = {
  accountMenu: document.getElementById('accountMenu'),
  authLoginBtn: document.getElementById('authLoginBtn'),
  accountMenuBtn: document.getElementById('accountMenuBtn'),
  accountMiniAvatar: document.getElementById('accountMiniAvatar'),
  accountMenuHandle: document.getElementById('accountMenuHandle'),
  accountDropdown: document.getElementById('accountDropdown'),
  accountDropdownUser: document.getElementById('accountDropdownUser'),
  accountMyPageLink: document.getElementById('accountMyPageLink'),
  publicLogoutBtn: document.getElementById('publicLogoutBtn'),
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

function setAccountDropdownOpen(open) {
  if (!els.accountDropdown || !els.accountMenuBtn) return;
  els.accountDropdown.classList.toggle('hidden', !open);
  els.accountMenuBtn.setAttribute('aria-expanded', String(open));
}

function updateAccountMenu(viewer, pageUsername) {
  setAccountDropdownOpen(false);
  if (!els.authLoginBtn || !els.accountMenuBtn) return;

  if (viewer?.authenticated && viewer.username) {
    els.authLoginBtn.classList.add('hidden');
    els.accountMenuBtn.classList.remove('hidden');

    const handleText = `@${viewer.username}`;
    els.accountMenuHandle.textContent = handleText;
    els.accountDropdownUser.textContent = handleText;

    const initials = escapeHtml(getInitials(viewer.display_name, handleText));
    if (viewer.avatar_url) {
      const img = document.createElement('img');
      img.src = viewer.avatar_url;
      img.alt = handleText;
      img.onerror = () => {
        els.accountMiniAvatar.textContent = getInitials(viewer.display_name, handleText);
      };
      els.accountMiniAvatar.innerHTML = '';
      els.accountMiniAvatar.appendChild(img);
    } else {
      els.accountMiniAvatar.innerHTML = initials;
    }

    const isViewingOwnPage = Boolean(pageUsername && viewer.username === pageUsername);
    els.accountMyPageLink.href = `/@${encodeURIComponent(viewer.username)}`;
    els.accountMyPageLink.classList.toggle('hidden', isViewingOwnPage);
  } else {
    els.accountMenuBtn.classList.add('hidden');
    els.authLoginBtn.classList.remove('hidden');
  }
}

els.accountMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = !els.accountDropdown.classList.contains('hidden');
  setAccountDropdownOpen(!isOpen);
});

document.addEventListener('click', (e) => {
  if (els.accountMenu && !els.accountMenu.contains(e.target)) {
    setAccountDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setAccountDropdownOpen(false);
  }
});

els.publicLogoutBtn?.addEventListener('click', async () => {
  els.publicLogoutBtn.disabled = true;
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } finally {
    els.publicLogoutBtn.disabled = false;
    updateAccountMenu({ authenticated: false }, null);
  }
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

function renderNotFound(username) {
  applyTheme('dark');
  const cleanUser = escapeHtml(username || '');
  document.title = cleanUser ? `@${cleanUser} disponível • DevLinks` : 'Perfil não encontrado • DevLinks';
  els.avatarContainer.innerHTML = `<div class="avatar-fallback">?</div>`;
  els.displayName.textContent = cleanUser ? `@${cleanUser} está disponível!` : 'Perfil não encontrado';
  els.handle.textContent = cleanUser ? `/${'@' + cleanUser}` : '@devlinks';
  els.bio.textContent = cleanUser
    ? 'Ninguém garantiu esse endereço ainda. Que tal criar sua página de links agora?'
    : 'Não encontramos a página solicitada.';

  const registerHref = cleanUser
    ? `/admin?mode=register&username=${encodeURIComponent(username)}`
    : '/admin?mode=register';

  els.linksList.innerHTML = `
    <li>
      <a class="link-card" href="${registerHref}">
        <span class="link-card__body">
          <span class="link-card__title">${cleanUser ? `Criar conta como @${cleanUser}` : 'Criar minha página'}</span>
          <span class="link-card__subtitle">Grátis, rápido e personalizável</span>
        </span>
        <span class="link-card__arrow">${UI_ICONS.arrowUpRight}</span>
      </a>
    </li>
    <li>
      <a class="link-card" href="/">
        <span class="link-card__body">
          <span class="link-card__title">Voltar para a página principal</span>
        </span>
        <span class="link-card__arrow">${UI_ICONS.arrowUpRight}</span>
      </a>
    </li>
  `;
  els.socialsRow.innerHTML = '';
  els.footerText.textContent = 'DevLinks Pro';
}

function renderLinks(links, isOwner) {
  if (!links || links.length === 0) {
    els.linksList.innerHTML = `
      <li class="empty-links">
        ${
          isOwner
            ? 'Nenhum link publicado ainda. Clique em <strong>Editar</strong> no topo para adicionar seus links!'
            : 'Este perfil ainda não publicou nenhum link.'
        }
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

function getRequestedUsernameFromPath() {
  const match = window.location.pathname.match(/^\/@([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

async function loadPublicPage() {
  const requestedUser = getRequestedUsernameFromPath();
  const endpoint = requestedUser
    ? `/api/public/${encodeURIComponent(requestedUser)}`
    : '/api/public';

  try {
    const res = await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));

    updateAccountMenu(data.viewer, data.user?.username);

    if (res.status === 404) {
      renderNotFound(requestedUser || data.username);
      return;
    }
    if (!res.ok) throw new Error(data.error || 'Falha ao carregar os dados.');

    const isOwner = Boolean(data.viewer?.authenticated && data.viewer.username === data.user?.username);
    initTheme(data.profile?.default_theme || 'dark');
    renderProfile(data.profile || {});
    renderLinks(data.links || [], isOwner);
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
