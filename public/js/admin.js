import {
  SOCIAL_PLATFORMS,
  LINK_ICONS,
  UI_ICONS,
  getSocialSvg,
  getSocialName,
  getLinkIconHtml,
  getInitials,
} from './icons.js';

const state = {
  authConfigured: false,
  profile: {
    display_name: '',
    handle: '@usuario',
    bio: '',
    avatar_url: '',
    default_theme: 'dark',
    footer_text: '',
  },
  links: [],
  socials: [],
  editingLinkId: null,
  editingSocialId: null,
  previewTheme: 'dark',
  dragLinkId: null,
  dragSocialId: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'success') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = (type === 'success' ? '✓ ' : '⚠ ') + message;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast--leaving');
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && url.startsWith('/api/admin/')) {
      showAuthScreen(true);
    }
    throw new Error(data.error || 'Ocorreu um erro na requisição.');
  }
  return data;
}

/* ==================== Auth Flow ==================== */

function showAuthScreen(configured) {
  state.authConfigured = configured;
  $('studioShell').classList.add('hidden');
  $('authScreen').classList.remove('hidden');
  $('authError').classList.add('hidden');
  $('authPassword').value = '';
  $('authPasswordConfirm').value = '';

  if (!configured) {
    $('authTitle').textContent = 'Configuração Inicial';
    $('authSubtitle').textContent =
      'Crie sua senha de administrador para proteger o painel. Você poderá alterá-la quando quiser.';
    $('authPasswordLabel').textContent = 'Nova senha (mín. 4 caracteres)';
    $('authConfirmWrap').classList.remove('hidden');
    $('authPasswordConfirm').required = true;
    $('authSubmitBtn').textContent = 'Criar senha e entrar';
  } else {
    $('authTitle').textContent = 'Entrar no Painel';
    $('authSubtitle').textContent =
      'Digite sua senha de administrador para gerenciar seu perfil e seus links.';
    $('authPasswordLabel').textContent = 'Senha';
    $('authConfirmWrap').classList.add('hidden');
    $('authPasswordConfirm').required = false;
    $('authSubmitBtn').textContent = 'Entrar';
  }
  setTimeout(() => $('authPassword').focus(), 40);
}

$('toggleAuthPwd').addEventListener('click', () => {
  const input = $('authPassword');
  input.type = input.type === 'password' ? 'text' : 'password';
});

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('authError');
  errorEl.classList.add('hidden');

  const password = $('authPassword').value;
  if (!state.authConfigured) {
    const confirmPwd = $('authPasswordConfirm').value;
    if (password !== confirmPwd) {
      errorEl.textContent = 'As senhas não coincidem.';
      errorEl.classList.remove('hidden');
      return;
    }
  }

  const btn = $('authSubmitBtn');
  btn.disabled = true;
  try {
    const endpoint = state.authConfigured ? '/api/auth/login' : '/api/auth/setup';
    await api(endpoint, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    await loadAdminStudio();
    showToast(state.authConfigured ? 'Login realizado com sucesso!' : 'Senha criada! Bem-vindo ao painel.');
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  showAuthScreen(true);
  showToast('Você saiu do painel.');
});

/* ==================== Tabs ==================== */

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-selected', String(b === btn));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tab}`);
    });
  });
});

/* ==================== Live Preview ==================== */

function setPreviewTheme(theme) {
  state.previewTheme = theme === 'light' ? 'light' : 'dark';
  const phone = $('previewPhone');
  phone.classList.toggle('light', state.previewTheme === 'light');
  $('previewSwitchKnob').innerHTML =
    state.previewTheme === 'light' ? UI_ICONS.sun : UI_ICONS.moon;

  document.querySelectorAll('[data-preview-theme]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.previewTheme === state.previewTheme);
  });
}

document.querySelectorAll('[data-preview-theme]').forEach((btn) => {
  btn.addEventListener('click', () => setPreviewTheme(btn.dataset.previewTheme));
});

function renderLivePreview() {
  const p = state.profile;
  const initials = escapeHtml(getInitials(p.display_name, p.handle));

  if (p.avatar_url) {
    $('previewAvatar').innerHTML = `<img src="${escapeHtml(p.avatar_url)}" alt="Avatar" onerror="this.outerHTML='<div class=preview-avatar__fallback>${initials}</div>'" />`;
  } else {
    $('previewAvatar').innerHTML = `<div class="preview-avatar__fallback">${initials}</div>`;
  }

  $('previewName').textContent = p.display_name || '';
  $('previewHandle').textContent = p.handle || '@usuario';
  $('previewBio').textContent = p.bio || '';
  $('previewFooter').textContent = p.footer_text || '';

  const activeLinks = state.links.filter((l) => l.is_active);
  if (activeLinks.length === 0) {
    $('previewLinks').innerHTML = `<div style="text-align:center;font-size:0.75rem;opacity:0.65;padding:12px;">Nenhum link ativo</div>`;
  } else {
    $('previewLinks').innerHTML = activeLinks
      .map(
        (link) => `
          <div class="preview-link-btn">
            ${getLinkIconHtml(link.icon)}
            <div class="preview-link-btn__text">
              <span class="preview-link-btn__title">${escapeHtml(link.title)}</span>
              ${link.subtitle ? `<span class="preview-link-btn__sub">${escapeHtml(link.subtitle)}</span>` : ''}
            </div>
          </div>
        `
      )
      .join('');
  }

  const activeSocials = state.socials.filter((s) => s.is_active);
  $('previewSocials').innerHTML = activeSocials
    .map(
      (s) => `
        <span class="preview-social-icon" title="${escapeHtml(s.label || getSocialName(s.platform))}">
          ${getSocialSvg(s.platform)}
        </span>
      `
    )
    .join('');
}

/* ==================== Profile Tab ==================== */

function renderAvatarPreview() {
  const p = state.profile;
  const initials = escapeHtml(getInitials(p.display_name, p.handle));
  if (p.avatar_url) {
    $('adminAvatarPreview').innerHTML = `<img src="${escapeHtml(p.avatar_url)}" alt="Avatar" onerror="this.outerHTML='<div class=avatar-editor__fallback>${initials}</div>'" />`;
    $('removeAvatarBtn').disabled = false;
  } else {
    $('adminAvatarPreview').innerHTML = `<div class="avatar-editor__fallback">${initials}</div>`;
    $('removeAvatarBtn').disabled = true;
  }
}

function populateProfileForm() {
  const p = state.profile;
  $('profileDisplayName').value = p.display_name || '';
  $('profileHandle').value = p.handle || '';
  $('profileBio').value = p.bio || '';
  $('profileFooter').value = p.footer_text || '';
  $('profileAvatarUrl').value = p.avatar_url || '';
  $('bioCounter').textContent = `${(p.bio || '').length} / 260`;

  document.querySelectorAll('#defaultThemeGroup .segmented__btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.theme === (p.default_theme || 'dark'));
  });

  renderAvatarPreview();
}

// Live preview bindings while typing
['profileDisplayName', 'profileHandle', 'profileBio', 'profileFooter', 'profileAvatarUrl'].forEach((id) => {
  $(id).addEventListener('input', () => {
    state.profile.display_name = $('profileDisplayName').value;
    state.profile.handle = $('profileHandle').value;
    state.profile.bio = $('profileBio').value;
    state.profile.footer_text = $('profileFooter').value;
    state.profile.avatar_url = $('profileAvatarUrl').value.trim();
    $('bioCounter').textContent = `${state.profile.bio.length} / 260`;
    renderAvatarPreview();
    renderLivePreview();
  });
});

document.querySelectorAll('#defaultThemeGroup .segmented__btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.profile.default_theme = btn.dataset.theme;
    document.querySelectorAll('#defaultThemeGroup .segmented__btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    setPreviewTheme(btn.dataset.theme);
  });
});

$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('saveProfileBtn');
  btn.disabled = true;
  try {
    const res = await api('/api/admin/profile', {
      method: 'PUT',
      body: JSON.stringify({
        display_name: $('profileDisplayName').value,
        handle: $('profileHandle').value,
        bio: $('profileBio').value,
        footer_text: $('profileFooter').value,
        avatar_url: $('profileAvatarUrl').value.trim(),
        default_theme: state.profile.default_theme,
      }),
    });
    state.profile = res.profile;
    populateProfileForm();
    renderLivePreview();
    showToast('Perfil salvo com sucesso!');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// Compress & resize large static avatars (JPG/PNG/WEBP) client-side so they load fast and fit cleanly in D1
async function optimizeAvatarFile(file) {
  if (!file || file.type === 'image/gif') return file;
  const maxDim = 512;
  const maxDirectBytes = 350 * 1024;
  if (file.size <= maxDirectBytes) return file;

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(file);
      ctx.drawImage(img, 0, 0, width, height);

      const outputType = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
      const outputExt = outputType === 'image/webp' ? '.webp' : '.jpg';
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) return resolve(file);
          resolve(new File([blob], `avatar${outputExt}`, { type: outputType }));
        },
        outputType,
        0.86
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

// Avatar file upload (click + drag-and-drop)
async function uploadAvatarFile(file) {
  if (!file) return;
  const optimized = await optimizeAvatarFile(file);
  const formData = new FormData();
  formData.append('avatar', optimized);
  try {
    const res = await api('/api/admin/avatar', {
      method: 'POST',
      body: formData,
    });
    state.profile = res.profile;
    populateProfileForm();
    renderLivePreview();
    showToast('Foto de perfil atualizada!');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

$('uploadAvatarBtn').addEventListener('click', () => $('avatarFileInput').click());
$('avatarDropzone').addEventListener('click', () => $('avatarFileInput').click());
$('avatarFileInput').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) uploadAvatarFile(file);
});

const dropzone = $('avatarDropzone');
['dragenter', 'dragover'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
  });
});
dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) uploadAvatarFile(file);
});

$('removeAvatarBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/admin/avatar', { method: 'DELETE' });
    state.profile = res.profile;
    populateProfileForm();
    renderLivePreview();
    showToast('Foto de perfil removida.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

/* ==================== Links Tab ==================== */

function populateIconSelect(selectEl, selectedValue = '') {
  selectEl.innerHTML = LINK_ICONS.map(
    (opt) => `<option value="${opt.id}" ${opt.id === selectedValue ? 'selected' : ''}>${opt.label}</option>`
  ).join('');
}

$('addLinkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = $('newLinkTitle').value.trim();
  const url = $('newLinkUrl').value.trim();
  const subtitle = $('newLinkSubtitle').value.trim();
  const emoji = $('newLinkEmoji').value.trim();
  const icon = emoji || $('newLinkIcon').value;

  try {
    const res = await api('/api/admin/links', {
      method: 'POST',
      body: JSON.stringify({ title, url, subtitle, icon }),
    });
    state.links.push(res.link);
    $('addLinkForm').reset();
    renderAdminLinks();
    renderLivePreview();
    showToast('Link adicionado!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function persistLinksOrder(orderedIds) {
  try {
    const res = await api('/api/admin/links/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ids: orderedIds }),
    });
    state.links = res.links;
    renderAdminLinks();
    renderLivePreview();
    showToast('Ordem dos links salva!');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderAdminLinks() {
  $('linksCountBadge').textContent = state.links.length;
  const container = $('adminLinksList');

  if (state.links.length === 0) {
    container.innerHTML = `<div class="item-empty">Você ainda não adicionou nenhum link. Use o formulário acima para criar o primeiro!</div>`;
    return;
  }

  container.innerHTML = state.links
    .map((link, index) => {
      const isEditing = state.editingLinkId === link.id;
      const isKnownIcon = LINK_ICONS.some((opt) => opt.id === link.icon);
      const selectVal = isKnownIcon ? link.icon : '';
      const emojiVal = !isKnownIcon && link.icon ? link.icon : '';

      const iconHtml = link.icon
        ? `<div class="item-icon-badge">${getLinkIconHtml(link.icon)}</div>`
        : `<div class="item-icon-badge">🔗</div>`;

      const editSection = isEditing
        ? `
          <form class="item-edit-form" data-edit-link-form="${link.id}">
            <div class="form-grid">
              <div class="field">
                <label>Título</label>
                <input type="text" name="title" required maxlength="100" value="${escapeHtml(link.title)}" />
              </div>
              <div class="field">
                <label>URL</label>
                <input type="text" name="url" required value="${escapeHtml(link.url)}" />
              </div>
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Subtítulo</label>
                <input type="text" name="subtitle" maxlength="140" value="${escapeHtml(link.subtitle)}" />
              </div>
              <div class="field">
                <label>Ícone ou Emoji</label>
                <div class="icon-select-row">
                  <select name="iconSelect">
                    ${LINK_ICONS.map(
                      (opt) => `<option value="${opt.id}" ${opt.id === selectVal ? 'selected' : ''}>${opt.label}</option>`
                    ).join('')}
                  </select>
                  <input type="text" name="iconEmoji" maxlength="4" placeholder="emoji" value="${escapeHtml(emojiVal)}" />
                </div>
              </div>
            </div>
            <div class="item-edit-actions">
              <button type="button" class="btn btn--ghost btn--sm" data-cancel-link-edit>Cancelar</button>
              <button type="submit" class="btn btn--primary btn--sm">Salvar alterações</button>
            </div>
          </form>
        `
        : '';

      return `
        <div class="item-row ${link.is_active ? '' : 'is-inactive'}" draggable="true" data-link-id="${link.id}">
          <div class="item-row__main">
            <span class="drag-handle" title="Arraste para reordenar">⠿</span>
            ${iconHtml}
            <div class="item-info">
              <div class="item-info__title">${escapeHtml(link.title)}</div>
              <div class="item-info__url">${escapeHtml(link.url)}</div>
            </div>

            <div class="item-actions">
              <label class="mini-switch" title="${link.is_active ? 'Ocultar link' : 'Exibir link'}">
                <input type="checkbox" ${link.is_active ? 'checked' : ''} data-toggle-link="${link.id}" />
                <span class="mini-switch__slider"></span>
              </label>
              <button type="button" class="mini-btn" data-move-link="${link.id}" data-dir="-1" ${index === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
              <button type="button" class="mini-btn" data-move-link="${link.id}" data-dir="1" ${index === state.links.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
              <button type="button" class="mini-btn" data-edit-link="${link.id}" title="Editar">✎</button>
              <button type="button" class="mini-btn mini-btn--danger" data-delete-link="${link.id}" title="Excluir">✕</button>
            </div>
          </div>
          ${editSection}
        </div>
      `;
    })
    .join('');

  bindLinkRowEvents();
}

function bindLinkRowEvents() {
  const container = $('adminLinksList');

  container.querySelectorAll('[data-toggle-link]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const id = Number(cb.dataset.toggleLink);
      try {
        const res = await api(`/api/admin/links/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: cb.checked }),
        });
        state.links = state.links.map((l) => (l.id === id ? res.link : l));
        renderAdminLinks();
        renderLivePreview();
      } catch (err) {
        showToast(err.message, 'error');
        renderAdminLinks();
      }
    });
  });

  container.querySelectorAll('[data-move-link]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.moveLink);
      const dir = Number(btn.dataset.dir);
      const idx = state.links.findIndex((l) => l.id === id);
      const target = idx + dir;
      if (target < 0 || target >= state.links.length) return;
      const reordered = [...state.links];
      [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
      persistLinksOrder(reordered.map((l) => l.id));
    });
  });

  container.querySelectorAll('[data-edit-link]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.editLink);
      state.editingLinkId = state.editingLinkId === id ? null : id;
      renderAdminLinks();
    });
  });

  container.querySelectorAll('[data-cancel-link-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingLinkId = null;
      renderAdminLinks();
    });
  });

  container.querySelectorAll('[data-edit-link-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = Number(form.dataset.editLinkForm);
      const fd = new FormData(form);
      const iconEmoji = String(fd.get('iconEmoji') || '').trim();
      const icon = iconEmoji || String(fd.get('iconSelect') || '');

      try {
        const res = await api(`/api/admin/links/${id}`, {
          method: 'PUT',
          body: JSON.stringify({
            title: fd.get('title'),
            url: fd.get('url'),
            subtitle: fd.get('subtitle'),
            icon,
          }),
        });
        state.links = state.links.map((l) => (l.id === id ? res.link : l));
        state.editingLinkId = null;
        renderAdminLinks();
        renderLivePreview();
        showToast('Link atualizado!');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-delete-link]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.deleteLink);
      if (!confirm('Deseja realmente excluir este link?')) return;
      try {
        await api(`/api/admin/links/${id}`, { method: 'DELETE' });
        state.links = state.links.filter((l) => l.id !== id);
        renderAdminLinks();
        renderLivePreview();
        showToast('Link excluído.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Drag and drop reordering
  container.querySelectorAll('.item-row[data-link-id]').forEach((row) => {
    row.addEventListener('dragstart', (e) => {
      if (state.editingLinkId) {
        e.preventDefault();
        return;
      }
      state.dragLinkId = Number(row.dataset.linkId);
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });

    row.addEventListener('dragend', () => {
      state.dragLinkId = null;
      row.classList.remove('dragging');
      container.querySelectorAll('.item-row').forEach((r) => r.classList.remove('drag-over'));
    });

    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (state.dragLinkId && Number(row.dataset.linkId) !== state.dragLinkId) {
        row.classList.add('drag-over');
      }
    });

    row.addEventListener('dragleave', () => {
      row.classList.remove('drag-over');
    });

    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const targetId = Number(row.dataset.linkId);
      if (!state.dragLinkId || state.dragLinkId === targetId) return;

      const list = [...state.links];
      const fromIdx = list.findIndex((l) => l.id === state.dragLinkId);
      const toIdx = list.findIndex((l) => l.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      persistLinksOrder(list.map((l) => l.id));
    });
  });
}

/* ==================== Socials Tab ==================== */

function initSocialSelect() {
  const sel = $('newSocialPlatform');
  sel.innerHTML = SOCIAL_PLATFORMS.map(
    (p) => `<option value="${p.id}">${p.name}</option>`
  ).join('');

  const updatePlaceholder = () => {
    const plat = SOCIAL_PLATFORMS.find((p) => p.id === sel.value);
    if (plat) $('newSocialUrl').placeholder = plat.placeholder;
  };
  sel.addEventListener('change', updatePlaceholder);
  updatePlaceholder();
}

$('addSocialForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const platform = $('newSocialPlatform').value;
  const url = $('newSocialUrl').value.trim();
  const label = $('newSocialLabel').value.trim();

  try {
    const res = await api('/api/admin/socials', {
      method: 'POST',
      body: JSON.stringify({ platform, url, label }),
    });
    state.socials.push(res.social);
    $('newSocialUrl').value = '';
    $('newSocialLabel').value = '';
    renderAdminSocials();
    renderLivePreview();
    showToast('Rede social adicionada!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function persistSocialsOrder(orderedIds) {
  try {
    const res = await api('/api/admin/socials/reorder', {
      method: 'PUT',
      body: JSON.stringify({ ids: orderedIds }),
    });
    state.socials = res.socials;
    renderAdminSocials();
    renderLivePreview();
    showToast('Ordem das redes salva!');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderAdminSocials() {
  $('socialsCountBadge').textContent = state.socials.length;
  const container = $('adminSocialsList');

  if (state.socials.length === 0) {
    container.innerHTML = `<div class="item-empty">Nenhuma rede social cadastrada ainda.</div>`;
    return;
  }

  container.innerHTML = state.socials
    .map((social, index) => {
      const isEditing = state.editingSocialId === social.id;
      const editSection = isEditing
        ? `
          <form class="item-edit-form" data-edit-social-form="${social.id}">
            <div class="form-grid">
              <div class="field">
                <label>Plataforma</label>
                <select name="platform">
                  ${SOCIAL_PLATFORMS.map(
                    (p) => `<option value="${p.id}" ${p.id === social.platform ? 'selected' : ''}>${p.name}</option>`
                  ).join('')}
                </select>
              </div>
              <div class="field">
                <label>URL ou E-mail</label>
                <input type="text" name="url" required value="${escapeHtml(social.url)}" />
              </div>
            </div>
            <div class="field">
              <label>Tooltip (opcional)</label>
              <input type="text" name="label" maxlength="60" value="${escapeHtml(social.label)}" />
            </div>
            <div class="item-edit-actions">
              <button type="button" class="btn btn--ghost btn--sm" data-cancel-social-edit>Cancelar</button>
              <button type="submit" class="btn btn--primary btn--sm">Salvar</button>
            </div>
          </form>
        `
        : '';

      return `
        <div class="item-row ${social.is_active ? '' : 'is-inactive'}" draggable="true" data-social-id="${social.id}">
          <div class="item-row__main">
            <span class="drag-handle" title="Arraste para reordenar">⠿</span>
            <div class="item-icon-badge">${getSocialSvg(social.platform)}</div>
            <div class="item-info">
              <div class="item-info__title">${escapeHtml(social.label || getSocialName(social.platform))}</div>
              <div class="item-info__url">${escapeHtml(social.url)}</div>
            </div>

            <div class="item-actions">
              <label class="mini-switch" title="${social.is_active ? 'Ocultar' : 'Exibir'}">
                <input type="checkbox" ${social.is_active ? 'checked' : ''} data-toggle-social="${social.id}" />
                <span class="mini-switch__slider"></span>
              </label>
              <button type="button" class="mini-btn" data-move-social="${social.id}" data-dir="-1" ${index === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
              <button type="button" class="mini-btn" data-move-social="${social.id}" data-dir="1" ${index === state.socials.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
              <button type="button" class="mini-btn" data-edit-social="${social.id}" title="Editar">✎</button>
              <button type="button" class="mini-btn mini-btn--danger" data-delete-social="${social.id}" title="Excluir">✕</button>
            </div>
          </div>
          ${editSection}
        </div>
      `;
    })
    .join('');

  bindSocialRowEvents();
}

function bindSocialRowEvents() {
  const container = $('adminSocialsList');

  container.querySelectorAll('[data-toggle-social]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const id = Number(cb.dataset.toggleSocial);
      try {
        const res = await api(`/api/admin/socials/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: cb.checked }),
        });
        state.socials = state.socials.map((s) => (s.id === id ? res.social : s));
        renderAdminSocials();
        renderLivePreview();
      } catch (err) {
        showToast(err.message, 'error');
        renderAdminSocials();
      }
    });
  });

  container.querySelectorAll('[data-move-social]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.moveSocial);
      const dir = Number(btn.dataset.dir);
      const idx = state.socials.findIndex((s) => s.id === id);
      const target = idx + dir;
      if (target < 0 || target >= state.socials.length) return;
      const reordered = [...state.socials];
      [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
      persistSocialsOrder(reordered.map((s) => s.id));
    });
  });

  container.querySelectorAll('[data-edit-social]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.editSocial);
      state.editingSocialId = state.editingSocialId === id ? null : id;
      renderAdminSocials();
    });
  });

  container.querySelectorAll('[data-cancel-social-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.editingSocialId = null;
      renderAdminSocials();
    });
  });

  container.querySelectorAll('[data-edit-social-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = Number(form.dataset.editSocialForm);
      const fd = new FormData(form);
      try {
        const res = await api(`/api/admin/socials/${id}`, {
          method: 'PUT',
          body: JSON.stringify({
            platform: fd.get('platform'),
            url: fd.get('url'),
            label: fd.get('label'),
          }),
        });
        state.socials = state.socials.map((s) => (s.id === id ? res.social : s));
        state.editingSocialId = null;
        renderAdminSocials();
        renderLivePreview();
        showToast('Rede social atualizada!');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-delete-social]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.deleteSocial);
      if (!confirm('Deseja excluir esta rede social?')) return;
      try {
        await api(`/api/admin/socials/${id}`, { method: 'DELETE' });
        state.socials = state.socials.filter((s) => s.id !== id);
        renderAdminSocials();
        renderLivePreview();
        showToast('Rede social removida.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Drag and drop reordering
  container.querySelectorAll('.item-row[data-social-id]').forEach((row) => {
    row.addEventListener('dragstart', (e) => {
      if (state.editingSocialId) {
        e.preventDefault();
        return;
      }
      state.dragSocialId = Number(row.dataset.socialId);
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });

    row.addEventListener('dragend', () => {
      state.dragSocialId = null;
      row.classList.remove('dragging');
      container.querySelectorAll('.item-row').forEach((r) => r.classList.remove('drag-over'));
    });

    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (state.dragSocialId && Number(row.dataset.socialId) !== state.dragSocialId) {
        row.classList.add('drag-over');
      }
    });

    row.addEventListener('dragleave', () => {
      row.classList.remove('drag-over');
    });

    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const targetId = Number(row.dataset.socialId);
      if (!state.dragSocialId || state.dragSocialId === targetId) return;

      const list = [...state.socials];
      const fromIdx = list.findIndex((s) => s.id === state.dragSocialId);
      const toIdx = list.findIndex((s) => s.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      persistSocialsOrder(list.map((s) => s.id));
    });
  });
}

/* ==================== Security & Backup Tab ==================== */

$('changePasswordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const currentPassword = $('currentPassword').value;
  const newPassword = $('newPassword').value;
  const confirmNewPassword = $('confirmNewPassword').value;

  if (newPassword !== confirmNewPassword) {
    showToast('As novas senhas não coincidem.', 'error');
    return;
  }

  try {
    await api('/api/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    $('changePasswordForm').reset();
    showToast('Senha alterada com sucesso!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('exportBackupBtn').addEventListener('click', async () => {
  try {
    const data = await api('/api/admin/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devlinks-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON baixado!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('importBackupInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!confirm('Isso substituirá seu perfil, links e redes sociais atuais pelos do backup. Continuar?')) {
      return;
    }
    const res = await api('/api/admin/import', {
      method: 'POST',
      body: JSON.stringify(parsed),
    });
    state.profile = res.profile;
    state.links = res.links;
    state.socials = res.socials;
    populateProfileForm();
    renderAdminLinks();
    renderAdminSocials();
    renderLivePreview();
    showToast('Backup restaurado com sucesso!');
  } catch (err) {
    showToast(err.message || 'Arquivo JSON inválido.', 'error');
  }
});

/* ==================== Bootstrap ==================== */

async function loadAdminStudio() {
  const data = await api('/api/admin/data');
  state.profile = data.profile;
  state.links = data.links;
  state.socials = data.socials;

  $('authScreen').classList.add('hidden');
  $('studioShell').classList.remove('hidden');

  populateProfileForm();
  renderAdminLinks();
  renderAdminSocials();
  setPreviewTheme(state.profile.default_theme || 'dark');
  renderLivePreview();
}

async function init() {
  populateIconSelect($('newLinkIcon'));
  initSocialSelect();

  try {
    const status = await api('/api/auth/status');
    if (status.authenticated) {
      await loadAdminStudio();
    } else {
      showAuthScreen(status.configured);
    }
  } catch (err) {
    showToast(err.message, 'error');
    showAuthScreen(false);
  }
}

init();
