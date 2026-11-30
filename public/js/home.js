import { getSocialSvg, getInitials, UI_ICONS } from './icons.js';

const THEME_STORAGE_KEY = 'devlinks_theme_override';

const els = {
  themeToggle: document.getElementById('homeThemeToggle'),
  themeKnob: document.getElementById('homeThemeKnob'),
  loggedOutActions: document.getElementById('homeLoggedOutActions'),
  accountMenu: document.getElementById('accountMenu'),
  accountMenuBtn: document.getElementById('accountMenuBtn'),
  accountMiniAvatar: document.getElementById('accountMiniAvatar'),
  accountMenuHandle: document.getElementById('accountMenuHandle'),
  accountDropdown: document.getElementById('accountDropdown'),
  accountDropdownUser: document.getElementById('accountDropdownUser'),
  accountMyPageLink: document.getElementById('accountMyPageLink'),
  publicLogoutBtn: document.getElementById('publicLogoutBtn'),
  claimForm: document.getElementById('claimForm'),
  claimOriginPrefix: document.getElementById('claimOriginPrefix'),
  claimUsernameInput: document.getElementById('claimUsernameInput'),
  featuredExampleLink: document.getElementById('featuredExampleLink'),
  mockSocialsRow: document.getElementById('mockSocialsRow'),
};

function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.classList.toggle('light', isLight);
  els.themeToggle.setAttribute('aria-pressed', String(isLight));
  els.themeKnob.innerHTML = isLight ? UI_ICONS.sun : UI_ICONS.moon;
}

const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
applyTheme(savedTheme === 'light' ? 'light' : 'dark');

els.themeToggle.addEventListener('click', () => {
  const next = document.documentElement.classList.contains('light') ? 'dark' : 'light';
  localStorage.setItem(THEME_STORAGE_KEY, next);
  applyTheme(next);
});

// Show compact host prefix in handle claim box
if (els.claimOriginPrefix) {
  els.claimOriginPrefix.textContent = `${window.location.host}/@`;
}

// Render sample icons in phone mockup
if (els.mockSocialsRow) {
  els.mockSocialsRow.innerHTML = ['discord', 'steam', 'roblox', 'github']
    .map((p) => `<span class="mock-social-dot">${getSocialSvg(p)}</span>`)
    .join('');
}

// Claim handle CTA
els.claimForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = els.claimUsernameInput.value.trim().replace(/^@+/, '').toLowerCase();
  const target = raw
    ? `/admin?mode=register&username=${encodeURIComponent(raw)}`
    : '/admin?mode=register';
  window.location.href = target;
});

// Account dropdown
function setDropdownOpen(open) {
  els.accountDropdown?.classList.toggle('hidden', !open);
  els.accountMenuBtn?.setAttribute('aria-expanded', String(open));
}

function updateHeaderAuth(viewer) {
  setDropdownOpen(false);
  if (viewer?.authenticated && viewer.username) {
    els.loggedOutActions?.classList.add('hidden');
    els.accountMenu?.classList.remove('hidden');

    const handleText = `@${viewer.username}`;
    els.accountMenuHandle.textContent = handleText;
    els.accountDropdownUser.textContent = handleText;
    els.accountMyPageLink.href = `/@${encodeURIComponent(viewer.username)}`;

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
      els.accountMiniAvatar.textContent = getInitials(viewer.display_name, handleText);
    }
  } else {
    els.accountMenu?.classList.add('hidden');
    els.loggedOutActions?.classList.remove('hidden');
  }
}

els.accountMenuBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = !els.accountDropdown.classList.contains('hidden');
  setDropdownOpen(!isOpen);
});

document.addEventListener('click', (e) => {
  if (els.accountMenu && !els.accountMenu.contains(e.target)) {
    setDropdownOpen(false);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setDropdownOpen(false);
});

els.publicLogoutBtn?.addEventListener('click', async () => {
  els.publicLogoutBtn.disabled = true;
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } finally {
    els.publicLogoutBtn.disabled = false;
    updateHeaderAuth({ authenticated: false });
  }
});

async function loadHomeState() {
  try {
    const res = await fetch('/api/home', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json();
    updateHeaderAuth(data.viewer);

    if (data.featuredUsername && els.featuredExampleLink) {
      els.featuredExampleLink.href = `/@${encodeURIComponent(data.featuredUsername)}`;
      els.featuredExampleLink.textContent = `Ver exemplo (@${data.featuredUsername}) ↗`;
    } else if (els.featuredExampleLink) {
      els.featuredExampleLink.parentElement.classList.add('hidden');
    }
  } catch {
    // Keep default logged-out view
  }
}

loadHomeState();
