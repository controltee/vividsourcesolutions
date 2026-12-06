// admin.js — the CMS. Supabase email/password auth gate, then Inquiries,
// Projects (+ per-project gallery), Clients, Categories, Client logos,
// and Site & Contact settings.

import { supabase } from '../js/supabase.js';
import { el, qs, qsa, slugify } from '../js/util.js';

const root = qs('#admin-root');
const BUCKET = 'portfolio_assets';
const MAX_UPLOAD_DIMENSION = 1920;
const WARN_BYTES = 500 * 1024;

function field(labelText, control, hint) {
  return el(
    'label',
    { class: 'admin-field' },
    el('span', { class: 'admin-field__label' }, labelText),
    control,
    hint ? el('p', { class: 'admin-field__hint' }, hint) : null
  );
}

// --- Save-state indicator ---------------------------------------------------
function setSaveState(state, message) {
  const indicator = qs('#save-state');
  if (!indicator) return;
  const label = message ?? { idle: '', saving: 'Saving…', saved: 'Saved', error: 'Error' }[state] ?? '';

  indicator.dataset.state = state;
  indicator.replaceChildren(
    state === 'idle' ? null : el('span', { class: 'admin-save-state__icon', 'aria-hidden': 'true' }),
    el('span', { class: 'admin-save-state__label' }, label)
  );

  if (state === 'saved') {
    setTimeout(() => {
      if (indicator.dataset.state === 'saved') setSaveState('idle');
    }, 2400);
  }
}

const CONTENT_STAMP_KEY = 'ct:content-stamp';

async function withSaveState(promise) {
  setSaveState('saving');
  try {
    const result = await promise;
    try {
      localStorage.setItem(CONTENT_STAMP_KEY, String(Date.now()));
    } catch {
      /* private mode / quota */
    }
    setSaveState('saved');
    return result;
  } catch (err) {
    setSaveState('error', `Error: ${err.message}`);
    throw err;
  }
}

// --- Small shared helpers ----------------------------------------------------
async function uniqueSlug(table, base, excludeId) {
  let candidate = base;
  let n = 2;
  for (;;) {
    let query = supabase.from(table).select('id').eq('slug', candidate);
    if (excludeId) query = query.neq('id', excludeId);
    const { data } = await query;
    if (!data?.length) return candidate;
    candidate = `${base}-${n++}`;
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function compressImage(file, maxDimension = MAX_UPLOAD_DIMENSION, quality = 0.82) {
  const bitmap = await createImageBitmap(file);
  let { width, height } = bitmap;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  width = Math.round(width * scale);
  height = Math.round(height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  return { blob, width, height };
}

function storagePathFromUrl(url) {
  const marker = `/object/public/${BUCKET}/`;
  const i = url.indexOf(marker);
  return i === -1 ? null : url.slice(i + marker.length);
}

async function uploadImage(file, pathPrefix, label) {
  const { blob, width, height } = await compressImage(file);
  const path = `${pathPrefix}/${label}-${Date.now()}.webp`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, {
    contentType: 'image/webp',
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return { url: data.publicUrl, width, height, bytes: blob.size };
}

// --- Case-study 4-part narrative helpers -------------------------------------
function parseCaseStudyDescription(raw) {
  const text = (raw || '').trim();
  if (!text) return { challenge: '', idea: '', system: '', outcome: '' };
  const headingRe = /^##\s+(Challenge|Idea|Strategic Idea|System|Visual System|Outcome)\s*$/gim;
  const matches = [...text.matchAll(headingRe)];
  if (!matches.length) {
    return { challenge: text, idea: '', system: '', outcome: '' };
  }
  const out = { challenge: '', idea: '', system: '', outcome: '' };
  for (let i = 0; i < matches.length; i++) {
    const keyRaw = matches[i][1].toLowerCase();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    if (keyRaw.includes('challenge')) out.challenge = body;
    else if (keyRaw.includes('idea')) out.idea = body;
    else if (keyRaw.includes('system')) out.system = body;
    else if (keyRaw.includes('outcome')) out.outcome = body;
  }
  return out;
}

function serializeCaseStudyDescription({ challenge, idea, system, outcome }) {
  const sections = [
    ['Challenge', challenge.trim()],
    ['Idea', idea.trim()],
    ['System', system.trim()],
    ['Outcome', outcome.trim()],
  ].filter(([, val]) => Boolean(val));
  if (!sections.length) return null;
  return sections.map(([title, val]) => `## ${title}\n${val}`).join('\n\n');
}

// --- Video ------------------------------------------------------------------
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const WARN_VIDEO_BYTES = 12 * 1024 * 1024;

const isVideoFile = (file) => (file.type || '').startsWith('video/');

function probeVideo(url) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      video.removeAttribute('src');
      video.load();
      resolve(result);
    };
    video.preload = 'metadata';
    video.muted = true;
    video.addEventListener(
      'loadedmetadata',
      () => done({ width: video.videoWidth || null, height: video.videoHeight || null }),
      { once: true }
    );
    video.addEventListener('error', () => done({ width: null, height: null }), { once: true });
    setTimeout(() => done({ width: null, height: null }), 10000);
    video.src = url;
  });
}

async function uploadVideo(file, pathPrefix, label) {
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error(
      `${file.name} is ${(file.size / 1024 / 1024).toFixed(0)}MB. The limit is ${MAX_VIDEO_BYTES / 1024 / 1024}MB — export it smaller (1080p, H.264, around 4–8 Mbps) and try again.`
    );
  }
  const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || 'mp4').toLowerCase();
  const path = `${pathPrefix}/${label}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType: file.type || 'video/mp4',
    upsert: false,
  });
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  const { width, height } = await probeVideo(data.publicUrl);
  return { url: data.publicUrl, width, height, bytes: file.size };
}

function fieldSizeWarning(bytes) {
  return bytes > WARN_BYTES
    ? el(
        'p',
        { class: 'admin-error', 'aria-live': 'polite' },
        `Heads up: this upload is ${(bytes / 1024).toFixed(0)}KB after compression, over the 500KB target.`
      )
    : null;
}

// --- Auth --------------------------------------------------------------------
function renderLogin(errorMessage) {
  const emailInput = el('input', {
    class: 'admin-input',
    id: 'login-email',
    type: 'email',
    required: true,
    autocomplete: 'username',
  });
  const passwordInput = el('input', {
    class: 'admin-input',
    id: 'login-password',
    type: 'password',
    required: true,
    autocomplete: 'current-password',
  });
  const submitBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'submit' }, 'Sign in');

  const form = el(
    'form',
    { class: 'admin-login__form' },
    el('div', { class: 'admin-field' }, el('label', { class: 'admin-field__label', for: 'login-email' }, 'Email'), emailInput),
    el(
      'div',
      { class: 'admin-field' },
      el('label', { class: 'admin-field__label', for: 'login-password' }, 'Password'),
      passwordInput
    ),
    errorMessage ? el('p', { class: 'admin-error', 'aria-live': 'polite' }, errorMessage) : null,
    submitBtn
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submitBtn.disabled = true;
    submitBtn.textContent = 'Signing in…';
    const { error } = await supabase.auth.signInWithPassword({
      email: emailInput.value.trim(),
      password: passwordInput.value,
    });
    if (error) renderLogin(error.message);
  });

  root.replaceChildren(
    el(
      'div',
      { class: 'admin-login' },
      el('div', { class: 'admin-login__card' }, el('p', { class: 'admin-login__brand' }, 'Control Tee'), form)
    )
  );
}

// --- App shell + tabs ----------------------------------------------------------
const TABS = [
  { id: 'inquiries', label: 'Inquiries' },
  { id: 'projects', label: 'Projects' },
  { id: 'clients', label: 'Clients' },
  { id: 'categories', label: 'Categories' },
  { id: 'logos', label: 'Client logos' },
  { id: 'settings', label: 'Site & Contact' },
];

const STATE_KEY = 'ct:admin-view';

function readState() {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY)) || {};
  } catch {
    return {};
  }
}

function writeState(patch) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({ ...readState(), ...patch }));
  } catch {
    /* private mode / quota */
  }
}

const savedState = readState();
let activeTabId = TABS.some((t) => t.id === savedState.tab) ? savedState.tab : 'projects';

let projectsView =
  savedState.project && typeof savedState.project === 'string'
    ? { mode: 'editor', projectId: savedState.project, showGallery: !!savedState.gallery }
    : { mode: 'list' };

function setProjectsView(next) {
  projectsView = next;
  writeState(
    next.mode === 'editor'
      ? { project: String(next.projectId), gallery: !!next.showGallery }
      : { project: null, gallery: false }
  );
}

let clientsView =
  savedState.client && typeof savedState.client === 'string'
    ? { mode: 'editor', clientId: savedState.client }
    : { mode: 'list' };

function setClientsView(next) {
  clientsView = next;
  writeState(next.mode === 'editor' ? { client: String(next.clientId) } : { client: null });
}

function showLoading(panel) {
  if (!panel.childNodes.length) panel.replaceChildren(el('p', {}, 'Loading…'));
}

function renderActiveTab(panel) {
  if (activeTabId === 'inquiries') renderInquiriesTab(panel);
  else if (activeTabId === 'categories') renderCategoriesTab(panel);
  else if (activeTabId === 'clients') enterClientsTab(panel);
  else if (activeTabId === 'logos') renderLogosTab(panel);
  else if (activeTabId === 'settings') renderSettingsTab(panel);
  else enterProjectsTab(panel);
}

const THEME_KEY = 'ct:theme';

function currentTheme() {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function initAdminThemeToggle(btn) {
  const sync = () => {
    const isLight = currentTheme() === 'light';
    btn.setAttribute('aria-pressed', String(isLight));
    btn.textContent = isLight ? 'Dark mode' : 'Light mode';
  };
  sync();
  btn.addEventListener('click', () => {
    const next = currentTheme() === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage blocked */
    }
    sync();
  });
}

function renderApp() {
  const themeBtn = el('button', { class: 'admin-btn', id: 'admin-theme-toggle', type: 'button' }, 'Light mode');
  initAdminThemeToggle(themeBtn);

  const topbar = el(
    'header',
    { class: 'admin-topbar' },
    el('div', { class: 'admin-topbar__brand' }, 'Control Tee · Admin'),
    el(
      'div',
      { class: 'admin-topbar__right' },
      el('span', { class: 'admin-save-state', id: 'save-state', 'aria-live': 'polite' }),
      themeBtn,
      el('button', { class: 'admin-btn', id: 'logout-btn', type: 'button' }, 'Sign out')
    )
  );

  const tabButtons = TABS.map((t) =>
    el(
      'button',
      {
        class: 'admin-tab',
        type: 'button',
        'aria-current': t.id === activeTabId ? 'page' : false,
        'data-tab': t.id,
      },
      t.label
    )
  );
  const tabsNav = el('nav', { class: 'admin-tabs', 'aria-label': 'Admin sections' }, ...tabButtons);
  const panel = el('div', { class: 'admin-panel', id: 'admin-panel' });

  root.replaceChildren(el('div', { class: 'admin-app' }, topbar, tabsNav, panel));

  qs('#logout-btn').addEventListener('click', () => supabase.auth.signOut());
  tabButtons.forEach((btn) =>
    btn.addEventListener('click', () => {
      if (btn.dataset.tab === activeTabId) return;
      activeTabId = btn.dataset.tab;
      writeState({ tab: activeTabId });
      tabButtons.forEach((b) => {
        if (b.dataset.tab === activeTabId) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      panel.replaceChildren();
      renderActiveTab(panel);
    })
  );

  renderActiveTab(panel);
}

// --- Inquiries tab -----------------------------------------------------------
async function renderInquiriesTab(panel) {
  showLoading(panel);
  const { data: rows, error } = await supabase
    .from('inquiries')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    const isMissingTable = /relation|schema cache|does not exist/i.test(error.message);
    panel.replaceChildren(
      el(
        'section',
        {},
        el('h2', { class: 'admin-section__title' }, 'Inquiries'),
        el(
          'p',
          { class: 'admin-error', 'aria-live': 'polite' },
          isMissingTable
            ? 'Run sql/010_conversion_architecture.sql in the Supabase SQL Editor to enable the project brief inbox.'
            : `Failed to load inquiries: ${error.message}`
        )
      )
    );
    return;
  }

  if (!rows?.length) {
    panel.replaceChildren(
      el(
        'section',
        {},
        el('h2', { class: 'admin-section__title' }, 'Inquiries'),
        el('p', { class: 'admin-field__hint' }, 'No project briefs submitted yet. Briefs sent from /contact will appear here.')
      )
    );
    return;
  }

  const cards = rows.map((item) => {
    const dateStr = new Date(item.created_at).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

    const statusSelect = el(
      'select',
      { class: 'admin-select', 'aria-label': 'Inquiry status' },
      ...['new', 'replied', 'archived'].map((st) =>
        el('option', { value: st, selected: item.status === st }, st[0].toUpperCase() + st.slice(1))
      )
    );
    statusSelect.addEventListener('change', async () => {
      await withSaveState(
        supabase.from('inquiries').update({ status: statusSelect.value }).eq('id', item.id).throwOnError()
      );
      renderInquiriesTab(panel);
    });

    const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Delete inquiry from ${item.name}?`)) return;
      await withSaveState(supabase.from('inquiries').delete().eq('id', item.id).throwOnError());
      renderInquiriesTab(panel);
    });

    const subject = encodeURIComponent(`Project Inquiry — ${item.organization || item.name}`);
    const replyLink = el(
      'a',
      { class: 'admin-btn admin-btn--primary', href: `mailto:${item.email}?subject=${subject}` },
      'Reply ↗'
    );

    const pills = [
      ...(item.services || []),
      item.idea_stage ? `Stage: ${item.idea_stage}` : null,
      item.budget_range ? `Budget: ${item.budget_range}` : null,
      item.timeline ? `Timeline: ${item.timeline}` : null,
    ].filter(Boolean);

    return el(
      'article',
      { class: 'admin-inquiry-card' },
      el(
        'div',
        { class: 'admin-inquiry-card__head' },
        el(
          'div',
          { class: 'admin-list__main' },
          el('span', { class: 'admin-list__title' }, `${item.name}${item.organization ? ` · ${item.organization}` : ''}`),
          el('span', { class: 'admin-list__meta' }, `${item.email} · ${dateStr}`)
        ),
        el(
          'div',
          { class: 'admin-list__actions' },
          el(
            'span',
            { class: `admin-badge${item.status === 'new' ? ' admin-badge--live' : ''}` },
            (item.status || 'new').toUpperCase()
          ),
          statusSelect,
          replyLink,
          deleteBtn
        )
      ),
      pills.length
        ? el(
            'div',
            { class: 'admin-inquiry-pills' },
            ...pills.map((p) => el('span', { class: 'admin-inquiry-pill' }, p))
          )
        : null,
      el('p', { class: 'admin-inquiry-card__body' }, item.message)
    );
  });

  panel.replaceChildren(
    el(
      'section',
      {},
      el('h2', { class: 'admin-section__title' }, `Inquiries (${rows.length})`),
      el('div', { class: 'admin-list' }, ...cards)
    )
  );
}

// --- Categories tab --------------------------------------------------------------
function categoryForm(existing) {
  const nameInput = el('input', {
    class: 'admin-input',
    required: true,
    value: existing?.name || '',
  });
  const slugInput = el('input', { class: 'admin-input', value: existing?.slug || '' });
  let slugTouched = !!existing;
  nameInput.addEventListener('input', () => {
    if (!slugTouched) slugInput.value = slugify(nameInput.value);
  });
  slugInput.addEventListener('input', () => {
    slugTouched = true;
  });

  const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });
  const submitBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'submit' }, existing ? 'Save' : 'Add category');

  const form = el(
    'form',
    { class: 'admin-form' },
    el('div', { class: 'admin-form__row' }, field('Name', nameInput), field('Slug', slugInput)),
    errorEl,
    el('div', { class: 'admin-form__actions' }, submitBtn)
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const name = nameInput.value.trim();
    if (!name) return;
    const baseSlug = slugify(slugInput.value || name);
    if (!baseSlug) {
      errorEl.textContent = 'Slug can’t be empty.';
      return;
    }
    try {
      const slug = await uniqueSlug('categories', baseSlug, existing?.id);
      if (existing) {
        await withSaveState(supabase.from('categories').update({ name, slug }).eq('id', existing.id).throwOnError());
      } else {
        const { data: rows } = await supabase.from('categories').select('sort_order').order('sort_order', { ascending: false }).limit(1);
        const sort_order = (rows?.[0]?.sort_order ?? -1) + 1;
        await withSaveState(supabase.from('categories').insert({ name, slug, sort_order }).throwOnError());
      }
      renderCategoriesTab(qs('#admin-panel'));
    } catch (err) {
      errorEl.textContent = err.message;
    }
  });

  return form;
}

async function moveCategory(categories, id, direction) {
  const i = categories.findIndex((c) => c.id === id);
  const j = i + direction;
  if (j < 0 || j >= categories.length) return;
  const a = categories[i];
  const b = categories[j];
  await withSaveState(
    Promise.all([
      supabase.from('categories').update({ sort_order: b.sort_order }).eq('id', a.id).throwOnError(),
      supabase.from('categories').update({ sort_order: a.sort_order }).eq('id', b.id).throwOnError(),
    ])
  );
  renderCategoriesTab(qs('#admin-panel'));
}

async function deleteCategory(id, projectCount, panel) {
  if (projectCount > 0) {
    alert(`Can’t delete: ${projectCount} project(s) still use this category. Move or delete them first.`);
    return;
  }
  if (!confirm('Delete this category? This can’t be undone.')) return;
  await withSaveState(supabase.from('categories').delete().eq('id', id).throwOnError());
  renderCategoriesTab(panel);
}

async function renderCategoriesTab(panel) {
  showLoading(panel);

  const [{ data: categories, error }, { data: projectRows }] = await Promise.all([
    supabase.from('categories').select('*').order('sort_order'),
    supabase.from('projects').select('category_id'),
  ]);
  if (error) {
    panel.replaceChildren(el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load categories: ${error.message}`));
    return;
  }

  const countByCategory = {};
  for (const p of projectRows || []) countByCategory[p.category_id] = (countByCategory[p.category_id] || 0) + 1;

  const rows = categories.map((c, i) => {
    const editBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Edit');
    const upBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', disabled: i === 0 }, '↑');
    const downBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', disabled: i === categories.length - 1 }, '↓');
    const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');

    upBtn.addEventListener('click', () => moveCategory(categories, c.id, -1));
    downBtn.addEventListener('click', () => moveCategory(categories, c.id, 1));
    deleteBtn.addEventListener('click', () => deleteCategory(c.id, countByCategory[c.id] || 0, panel));

    const row = el(
      'div',
      { class: 'admin-list__row' },
      el(
        'div',
        { class: 'admin-list__main' },
        el('span', { class: 'admin-list__title' }, c.name),
        el('span', { class: 'admin-list__meta' }, `/${c.slug} · ${countByCategory[c.id] || 0} project(s)`)
      ),
      el('div', { class: 'admin-list__actions' }, upBtn, downBtn, editBtn, deleteBtn)
    );

    editBtn.addEventListener('click', () => {
      row.replaceWith(el('div', { class: 'admin-list__row' }, categoryForm(c)));
    });

    return row;
  });

  panel.replaceChildren(
    el('section', {}, el('h2', { class: 'admin-section__title' }, 'Categories'), el('div', { class: 'admin-list' }, ...rows)),
    el('section', {}, el('h2', { class: 'admin-section__title' }, 'Add a category'), categoryForm())
  );
}

// --- Projects tab ------------------------------------------------------------
const LAYOUT_OPTIONS = [
  { value: 'gallery', label: 'Gallery', hint: 'Mixed-aspect posters in a grid. Click an image to open it full-size.' },
  { value: 'deck', label: 'Deck', hint: 'Full-width slides in a seamless vertical flow, with no gaps and no lightbox. Upload at 1920px wide; any height works and nothing gets cropped.' },
  { value: 'reel', label: 'Reel', hint: 'A single video, poster frame + click to play.' },
];

async function fetchClients() {
  const [{ data: clients }, { data: rows }] = await Promise.all([
    supabase.from('clients').select('id, name').order('name'),
    supabase.from('projects').select('client_id'),
  ]);
  const counts = new Map();
  for (const r of rows || []) {
    if (r.client_id) counts.set(r.client_id, (counts.get(r.client_id) || 0) + 1);
  }
  return (clients || []).map((c) => ({ ...c, projectCount: counts.get(c.id) || 0 }));
}

function clientOptionLabel(client) {
  if (!client.projectCount) return client.name;
  return `${client.name} (${client.projectCount} project${client.projectCount === 1 ? '' : 's'})`;
}

function projectForm(project, categories, clients, onSaved, onCancel) {
  const isNew = !project;
  const title = el('input', { class: 'admin-input', required: true, value: project?.title || '' });
  const slug = el('input', { class: 'admin-input', value: project?.slug || '' });
  let slugTouched = !isNew;
  title.addEventListener('input', () => {
    if (!slugTouched) slug.value = slugify(title.value);
  });
  slug.addEventListener('input', () => {
    slugTouched = true;
  });

  const categorySelect = el(
    'select',
    { class: 'admin-select', required: true },
    ...categories.map((c) => el('option', { value: c.id, selected: c.id === project?.category_id }, c.name))
  );

  const clientSelect = el(
    'select',
    { class: 'admin-select' },
    el('option', { value: '' }, 'Independent / no client'),
    ...clients.map((c) =>
      el('option', { value: c.id, selected: c.id === project?.client_id }, clientOptionLabel(c))
    ),
    el('option', { value: '__new__' }, '+ Add new client…')
  );
  const newClientInput = el('input', {
    class: 'admin-input',
    placeholder: 'New client name',
    'aria-label': 'New client name',
    hidden: true,
  });
  clientSelect.addEventListener('change', () => {
    newClientInput.hidden = clientSelect.value !== '__new__';
  });

  const summary = el('input', {
    class: 'admin-input',
    placeholder: 'Problem → System → Outcome in one crisp sentence',
    value: project?.summary || '',
    maxlength: 140,
  });
  const dateMade = el('input', { class: 'admin-input', placeholder: 'e.g. May 2026', value: project?.date_made || '' });
  const services = el('input', {
    class: 'admin-input',
    placeholder: 'Comma-separated, e.g. Brand Strategy, Visual Identity, Guidelines',
    value: (project?.services || []).join(', '),
  });

  const parsed = parseCaseStudyDescription(project?.description);
  const challengeInput = el(
    'textarea',
    {
      class: 'admin-textarea',
      placeholder: 'What business problem, fragmented visuals, or incomplete brief did the organization bring us?',
    },
    parsed.challenge
  );
  const ideaInput = el(
    'textarea',
    {
      class: 'admin-textarea',
      placeholder: 'How did we structure the strategy and positioning to bring clarity?',
    },
    parsed.idea
  );
  const systemInput = el(
    'textarea',
    {
      class: 'admin-textarea',
      placeholder: 'What identity rules, typography, colour, motion, and real-world applications did we build?',
    },
    parsed.system
  );
  const outcomeInput = el(
    'textarea',
    {
      class: 'admin-textarea',
      placeholder: 'What changed after handover—adoption across teams, brand consistency, or measurable reach?',
    },
    parsed.outcome
  );

  const layoutSelect = el(
    'select',
    { class: 'admin-select' },
    ...LAYOUT_OPTIONS.map((o) => el('option', { value: o.value, selected: o.value === (project?.layout || 'gallery') }, o.label))
  );
  const layoutHint = el(
    'p',
    { class: 'admin-field__hint' },
    LAYOUT_OPTIONS.find((o) => o.value === (project?.layout || 'gallery')).hint
  );
  layoutSelect.addEventListener('change', () => {
    layoutHint.textContent = LAYOUT_OPTIONS.find((o) => o.value === layoutSelect.value).hint;
  });

  const DECK_DEFAULT_CATEGORY_SLUG = 'brand-identity-systems';
  let layoutTouched = !isNew;
  layoutSelect.addEventListener('change', () => {
    layoutTouched = true;
  });
  const suggestLayoutForCategory = () => {
    if (layoutTouched) return;
    const category = categories.find((c) => c.id === categorySelect.value);
    const suggested = category?.slug === DECK_DEFAULT_CATEGORY_SLUG ? 'deck' : 'gallery';
    if (layoutSelect.value === suggested) return;
    layoutSelect.value = suggested;
    layoutHint.textContent = LAYOUT_OPTIONS.find((o) => o.value === suggested).hint;
  };
  categorySelect.addEventListener('change', suggestLayoutForCategory);
  suggestLayoutForCategory();

  const isPublished = el('input', { type: 'checkbox', checked: project?.is_published ?? true });
  const isFeatured = el('input', { type: 'checkbox', checked: project?.is_featured ?? false });

  const coverInput = el('input', { type: 'file', accept: 'image/*' });
  const coverPreview = el(
    'div',
    {},
    project?.cover_url ? el('img', { src: project.cover_url, alt: '', class: 'admin-cover-preview' }) : null
  );
  let pendingCover = null;
  const coverWarning = el('div');
  coverInput.addEventListener('change', async () => {
    const file = coverInput.files[0];
    if (!file) return;
    coverWarning.replaceChildren(el('p', { class: 'admin-field__hint' }, 'Compressing…'));
    pendingCover = await compressImage(file);
    coverWarning.replaceChildren(fieldSizeWarning(pendingCover.blob.size));
    const previewSrc = await blobToDataUrl(pendingCover.blob);
    coverPreview.replaceChildren(el('img', { src: previewSrc, alt: '', class: 'admin-cover-preview' }));
  });

  const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });
  const submitBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'submit' }, isNew ? 'Create project' : 'Save project');
  const cancelBtn = isNew ? null : el('button', { class: 'admin-btn', type: 'button' }, 'Cancel');

  const form = el(
    'form',
    { class: 'admin-form' },
    el('div', { class: 'admin-form__row' }, field('Title', title), field('Slug', slug)),
    el(
      'div',
      { class: 'admin-form__row' },
      field('Category', categorySelect),
      field(
        'Client',
        [clientSelect, newClientInput],
        'Pick the EXISTING client for repeat work. Two projects under the same client share one card on the home page and one entry in the menu.'
      )
    ),
    field('Summary (home card subtitle)', summary),
    el('div', { class: 'admin-form__row' }, field('Date', dateMade), field('Services', services)),
    el(
      'div',
      { class: 'admin-narrative-group' },
      el('p', { class: 'admin-client-group__label' }, 'Case Study Narrative (4-Part Conversion Arc)'),
      field('01 · Challenge', challengeInput),
      field('02 · Strategic Idea', ideaInput),
      field('03 · Visual System', systemInput),
      field('04 · Outcome', outcomeInput)
    ),
    field('Layout', [layoutSelect, layoutHint]),
    field(
      'Cover image (16:10 real-world application mockup)',
      [coverInput, coverWarning, coverPreview],
      'Use an environmental mockup, packaging, UI screen, or brand guidelines spread—not a flat logo on white.'
    ),
    el('label', { class: 'admin-checkbox' }, isPublished, 'Published (visible to site visitors)'),
    el('label', { class: 'admin-checkbox' }, isFeatured, 'Feature on home page (curated Selected Work)'),
    errorEl,
    el('div', { class: 'admin-form__actions' }, submitBtn, cancelBtn)
  );

  cancelBtn?.addEventListener('click', () => (onCancel ? onCancel() : renderProjectsTab(qs('#admin-panel'))));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const titleValue = title.value.trim();
    if (!titleValue) return;
    submitBtn.disabled = true;

    try {
      let clientId = clientSelect.value || null;
      if (clientSelect.value === '__new__') {
        const name = newClientInput.value.trim();
        if (!name) throw new Error('Enter a name for the new client, or pick an existing one.');
        const key = slugify(name);
        const existing = clients.find((c) => slugify(c.name) === key);
        if (existing) {
          clientId = existing.id;
        } else {
          const { data, error } = await supabase.from('clients').insert({ name }).select('id').single();
          if (error) throw error;
          clientId = data.id;
        }
      }

      const baseSlug = slugify(slug.value || titleValue);
      if (!baseSlug) throw new Error('Slug can’t be empty.');
      const finalSlug = await uniqueSlug('projects', baseSlug, project?.id);

      const payload = {
        title: titleValue,
        slug: finalSlug,
        category_id: categorySelect.value,
        client_id: clientId,
        summary: summary.value.trim() || null,
        date_made: dateMade.value.trim() || null,
        services: services.value.split(',').map((s) => s.trim()).filter(Boolean),
        description: serializeCaseStudyDescription({
          challenge: challengeInput.value,
          idea: ideaInput.value,
          system: systemInput.value,
          outcome: outcomeInput.value,
        }),
        layout: layoutSelect.value,
        is_published: isPublished.checked,
        updated_at: new Date().toISOString(),
      };

      const { error: featuredProbe } = await supabase.from('projects').select('is_featured').limit(1);
      if (!featuredProbe) {
        payload.is_featured = isFeatured.checked;
      }

      const { error: probeError } = await supabase
        .from('projects')
        .select('client_sort_order')
        .limit(1);
      if (!probeError) {
        const clientChanged = String(project?.client_id ?? '') !== String(clientId ?? '');
        if (!clientId) {
          payload.client_sort_order = null;
        } else if (clientChanged || project?.client_sort_order == null) {
          const { data: last } = await supabase
            .from('projects')
            .select('client_sort_order')
            .eq('client_id', clientId)
            .not('client_sort_order', 'is', null)
            .order('client_sort_order', { ascending: false })
            .limit(1);
          payload.client_sort_order = (last?.[0]?.client_sort_order ?? -1) + 1;
        }
      }

      if (pendingCover) {
        const uploaded = await uploadImage(
          new File([pendingCover.blob], 'cover.webp', { type: 'image/webp' }),
          finalSlug,
          'cover'
        );
        payload.cover_url = uploaded.url;
        payload.banner_w = uploaded.width;
        payload.banner_h = uploaded.height;
      }

      let savedId = project?.id;
      if (isNew) {
        payload.sort_order = 0;
        const { data, error } = await withSaveState(supabase.from('projects').insert(payload).select('id').single());
        if (error) throw error;
        savedId = data.id;
      } else {
        const { error } = await withSaveState(supabase.from('projects').update(payload).eq('id', project.id).throwOnError());
        if (error) throw error;
      }

      onSaved?.(savedId);
    } catch (err) {
      errorEl.textContent = err.message;
      setSaveState('error', err.message);
    } finally {
      submitBtn.disabled = false;
    }
  });

  return form;
}

let projectsData = null;

function compareProjects(a, b) {
  return (
    String(a.category_id).localeCompare(String(b.category_id)) ||
    (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );
}

async function moveProject(projectsInCategory, id, direction) {
  const i = projectsInCategory.findIndex((p) => p.id === id);
  const j = i + direction;
  if (j < 0 || j >= projectsInCategory.length) return;
  const a = projectsInCategory[i];
  const b = projectsInCategory[j];

  const aSort = a.sort_order;
  const bSort = b.sort_order;
  const role = direction < 0 ? 'up' : 'down';
  a.sort_order = bSort;
  b.sort_order = aSort;
  repaintProjects(a.id, role);

  try {
    await withSaveState(
      Promise.all([
        supabase.from('projects').update({ sort_order: bSort }).eq('id', a.id).throwOnError(),
        supabase.from('projects').update({ sort_order: aSort }).eq('id', b.id).throwOnError(),
      ])
    );
  } catch {
    a.sort_order = aSort;
    b.sort_order = bSort;
    repaintProjects(a.id, role);
  }
}

function repaintProjects(focusId, role) {
  if (!projectsData) return;
  const panel = qs('#admin-panel');
  if (!panel) return;
  projectsData.projects.sort(compareProjects);
  paintProjectsTab(panel, projectsData);
  const btn = qs(
    `.admin-list__row[data-project-id="${CSS.escape(String(focusId))}"] [data-role="${role}"]`,
    panel
  );
  if (btn && !btn.disabled) btn.focus();
}

async function deleteProject(project) {
  if (!confirm(`Delete "${project.title}"? This removes its gallery images and can’t be undone.`)) return;
  await withSaveState(
    (async () => {
      const { data: media } = await supabase.from('project_media').select('media_url').eq('project_id', project.id);
      const paths = (media || []).map((m) => storagePathFromUrl(m.media_url)).filter(Boolean);
      if (project.cover_url) {
        const p = storagePathFromUrl(project.cover_url);
        if (p) paths.push(p);
      }
      if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
      await supabase.from('project_media').delete().eq('project_id', project.id).throwOnError();
      await supabase.from('projects').delete().eq('id', project.id).throwOnError();
    })()
  );
  renderProjectsTab(qs('#admin-panel'));
}

async function renderProjectsTab(panel, focusProjectId) {
  showLoading(panel);

  const [{ data: categories }, { data: projects, error }, clients] = await Promise.all([
    supabase.from('categories').select('*').order('sort_order'),
    supabase.from('projects').select('*').order('category_id').order('sort_order'),
    fetchClients(),
  ]);
  if (error) {
    panel.replaceChildren(el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load projects: ${error.message}`));
    return;
  }

  projectsData = { categories: categories || [], projects: projects || [], clients };

  if (focusProjectId) {
    const project = projects.find((p) => p.id === focusProjectId);
    if (project) {
      renderProjectEditor(panel, project, categories, clients, { showGallery: true });
      return;
    }
  }
  paintProjectsTab(panel, projectsData);
}

function paintProjectsTab(panel, { categories, projects, clients }) {
  setProjectsView({ mode: 'list' });

  const categoryById = new Map((categories || []).map((c) => [c.id, c]));
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const byCategory = new Map();
  for (const p of projects) {
    if (!byCategory.has(p.category_id)) byCategory.set(p.category_id, []);
    byCategory.get(p.category_id).push(p);
  }

  const sections = [];
  for (const [categoryId, list] of byCategory) {
    const row = (p, i) => {
      const editBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Edit');
      const galleryBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Gallery');
      const upBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'up', disabled: i === 0 }, '↑');
      const downBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'down', disabled: i === list.length - 1 }, '↓');
      const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');

      upBtn.addEventListener('click', () => moveProject(list, p.id, -1));
      downBtn.addEventListener('click', () => moveProject(list, p.id, 1));
      deleteBtn.addEventListener('click', () => deleteProject(p));
      editBtn.addEventListener('click', () => renderProjectEditor(panel, p, categories, clients));
      galleryBtn.addEventListener('click', () => renderProjectEditor(panel, p, categories, clients, { showGallery: true }));

      const clientName = p.client_id ? clientById.get(p.client_id)?.name : null;
      return el(
        'div',
        { class: 'admin-list__row', 'data-project-id': p.id },
        el(
          'div',
          { class: 'admin-list__main' },
          el('span', { class: 'admin-list__title' }, p.title),
          el(
            'span',
            { class: 'admin-list__meta' },
            `/${p.slug || '(no slug)'} · ${p.layout} · ${clientName || 'Independent'}`
          )
        ),
        p.is_featured ? el('span', { class: 'admin-badge admin-badge--featured' }, 'Featured') : null,
        el('span', { class: `admin-badge${p.is_published ? ' admin-badge--live' : ''}` }, p.is_published ? 'Live' : 'Draft'),
        el('div', { class: 'admin-list__actions' }, upBtn, downBtn, galleryBtn, editBtn, deleteBtn)
      );
    };

    const counts = new Map();
    for (const p of list) {
      if (p.client_id) counts.set(p.client_id, (counts.get(p.client_id) || 0) + 1);
    }
    const emitted = new Set();
    const children = [];
    list.forEach((p, i) => {
      if (!p.client_id || counts.get(p.client_id) < 2) {
        children.push(row(p, i));
        return;
      }
      if (emitted.has(p.client_id)) return;
      emitted.add(p.client_id);
      const siblings = list
        .map((q, qi) => ({ q, qi }))
        .filter(({ q }) => q.client_id === p.client_id);
      children.push(
        el(
          'div',
          { class: 'admin-client-group' },
          el(
            'p',
            { class: 'admin-client-group__label' },
            `${clientById.get(p.client_id)?.name || 'Client'} · ${siblings.length} projects`
          ),
          ...siblings.map(({ q, qi }) => row(q, qi))
        )
      );
    });

    sections.push(
      el(
        'section',
        {},
        el('h2', { class: 'admin-section__title' }, categoryById.get(categoryId)?.name || 'Uncategorized'),
        el('div', { class: 'admin-list' }, ...children)
      )
    );
  }

  const newBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'button' }, '+ New project');
  newBtn.addEventListener('click', () => renderProjectEditor(panel, null, categories, clients));

  panel.replaceChildren(el('div', { class: 'admin-form__actions' }, newBtn), ...sections);
}

async function enterProjectsTab(panel) {
  const { mode, projectId, showGallery } = projectsView;
  if (mode !== 'editor' || !projectId) {
    renderProjectsTab(panel);
    return;
  }
  showLoading(panel);
  const [{ data: categories }, { data: project }, clients] = await Promise.all([
    supabase.from('categories').select('*').order('sort_order'),
    supabase.from('projects').select('*').eq('id', projectId).maybeSingle(),
    fetchClients(),
  ]);
  if (!project) {
    setProjectsView({ mode: 'list' });
    renderProjectsTab(panel);
    return;
  }
  renderProjectEditor(panel, project, categories || [], clients, { showGallery });
}

function renderProjectEditor(panel, project, categories, clients, { showGallery = false, returnTo } = {}) {
  if (!returnTo) {
    setProjectsView(
      project?.id ? { mode: 'editor', projectId: project.id, showGallery } : { mode: 'list' }
    );
  }

  const form = projectForm(
    project,
    categories,
    clients,
    (savedId) => (returnTo ? returnTo() : renderProjectsTab(panel, savedId)),
    returnTo
  );
  const heading = el('h2', { class: 'admin-section__title' }, project ? `Edit: ${project.title}` : 'New project');
  const sections = [el('section', {}, heading, form)];

  if (project?.id) {
    const galleryContainer = el('div');
    sections.push(el('section', {}, el('h2', { class: 'admin-section__title' }, 'Gallery'), galleryContainer));
    renderGalleryManager(galleryContainer, project);
  } else if (showGallery) {
    sections.push(el('p', { class: 'admin-field__hint' }, 'Save the project first, then its gallery can be managed here.'));
  }

  panel.replaceChildren(...sections);
}

// --- Gallery manager (project_media) ------------------------------------------
async function persistAssetOrder(assets) {
  const changed = assets.map((a, i) => ({ a, i })).filter(({ a, i }) => a.sort_order !== i);
  if (!changed.length) return;
  await withSaveState(
    Promise.all(
      changed.map(({ a, i }) =>
        supabase.from('project_media').update({ sort_order: i }).eq('id', a.id).throwOnError()
      )
    )
  );
  for (const { a, i } of changed) a.sort_order = i;
}

async function deleteAsset(asset) {
  const path = storagePathFromUrl(asset.media_url);
  await withSaveState(
    (async () => {
      if (path) await supabase.storage.from(BUCKET).remove([path]);
      await supabase.from('project_media').delete().eq('id', asset.id).throwOnError();
    })()
  );
}

async function renderGalleryManager(container, project) {
  if (!container.childNodes.length) container.replaceChildren(el('p', {}, 'Loading gallery…'));
  const { data, error } = await supabase
    .from('project_media')
    .select('*')
    .eq('project_id', project.id)
    .order('sort_order');
  if (error) {
    container.replaceChildren(el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load gallery: ${error.message}`));
    return;
  }

  const assets = data || [];
  const byId = new Map(assets.map((a) => [String(a.id), a]));
  const grid = el('div', { class: 'admin-asset-grid' });

  const nodes = () => qsa('.admin-asset', grid);
  const orderedAssets = () => nodes().map((n) => byId.get(n.dataset.assetId)).filter(Boolean);

  function refreshControls() {
    const list = nodes();
    list.forEach((node, i) => {
      qs('[data-role="up"]', node).disabled = i === 0;
      qs('[data-role="down"]', node).disabled = i === list.length - 1;
      qs('.admin-asset__handle', node).setAttribute(
        'aria-label',
        `Drag to reorder image ${i + 1} of ${list.length}`
      );
    });
  }

  async function saveOrder(errorEl) {
    try {
      await persistAssetOrder(orderedAssets());
      if (errorEl) errorEl.textContent = '';
    } catch (err) {
      if (errorEl) errorEl.textContent = `Could not save the new order: ${err.message}`;
      console.error('[admin] reorder failed:', err);
    }
  }

  let draggingEl = null;

  function insertionTarget(x, y) {
    const others = nodes().filter((n) => n !== draggingEl);
    let best = null;
    let bestDistance = Infinity;
    for (const node of others) {
      const r = node.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const distance = Math.hypot(x - cx, y - cy);
      if (distance < bestDistance) {
        bestDistance = distance;
        const sameRow = Math.abs(y - cy) < r.height / 2;
        best = { node, before: sameRow ? x < cx : y < cy };
      }
    }
    return best;
  }

  grid.addEventListener('dragover', (e) => {
    if (!draggingEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const target = insertionTarget(e.clientX, e.clientY);
    if (!target) return;
    grid.insertBefore(draggingEl, target.before ? target.node : target.node.nextSibling);
  });
  grid.addEventListener('drop', (e) => e.preventDefault());

  function assetCard(asset) {
    const isVideo = asset.kind === 'video';
    const altInput = el('input', {
      class: 'admin-input',
      placeholder: isVideo ? 'Accessible label (required)' : 'Alt text (required)',
      'aria-label': isVideo ? 'Accessible label (required)' : 'Alt text (required)',
      value: asset.alt || '',
    });
    const captionInput = el('input', {
      class: 'admin-input',
      placeholder: isVideo ? 'Description (shown under the video)' : 'Caption (optional)',
      'aria-label': isVideo ? 'Video description' : 'Caption (optional)',
      value: asset.caption || '',
    });
    const saveBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Save');
    const upBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'up' }, '↑');
    const downBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'down' }, '↓');
    const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');
    const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });

    saveBtn.addEventListener('click', async () => {
      const alt = altInput.value.trim();
      if (!alt) {
        errorEl.textContent = 'Alt text is required.';
        return;
      }
      errorEl.textContent = '';
      const caption = captionInput.value.trim() || null;
      await withSaveState(
        supabase.from('project_media').update({ alt, caption }).eq('id', asset.id).throwOnError()
      );
      asset.alt = alt;
      asset.caption = caption;
    });

    upBtn.addEventListener('click', async () => {
      const prev = figure.previousElementSibling;
      if (!prev) return;
      grid.insertBefore(figure, prev);
      refreshControls();
      upBtn.focus();
      await saveOrder(errorEl);
    });
    downBtn.addEventListener('click', async () => {
      const next = figure.nextElementSibling;
      if (!next) return;
      grid.insertBefore(next, figure);
      refreshControls();
      downBtn.focus();
      await saveOrder(errorEl);
    });

    deleteBtn.addEventListener('click', async () => {
      if (!confirm(isVideo ? 'Remove this video from the gallery?' : 'Remove this image from the gallery?')) return;
      try {
        await deleteAsset(asset);
      } catch (err) {
        errorEl.textContent = `Could not delete: ${err.message}`;
        return;
      }
      byId.delete(String(asset.id));
      figure.remove();
      refreshControls();
      await saveOrder(null);
    });

    const dragHandle = el(
      'button',
      {
        class: 'admin-asset__handle',
        type: 'button',
        'aria-label': 'Drag to reorder',
        title: 'Drag to reorder',
      },
      '⠿'
    );

    const figure = el(
      'figure',
      { class: 'admin-asset', draggable: 'false', 'data-asset-id': asset.id },
      dragHandle,
      isVideo
        ? el('video', {
            src: asset.media_url,
            controls: true,
            playsinline: true,
            preload: 'metadata',
            width: asset.width || false,
            height: asset.height || false,
          })
        : el('img', { src: asset.media_url, alt: '', width: asset.width || false, height: asset.height || false }),
      isVideo
        ? el(
            'p',
            { class: 'admin-field__hint' },
            asset.width
              ? `Video · ${asset.width}×${asset.height}`
              : 'Video · size unknown, the page will show it 16:9'
          )
        : null,
      altInput,
      captionInput,
      errorEl,
      el('div', { class: 'admin-asset__actions' }, upBtn, downBtn, saveBtn, deleteBtn)
    );

    dragHandle.addEventListener('pointerdown', () => {
      figure.draggable = true;
    });
    dragHandle.addEventListener('pointerup', () => {
      figure.draggable = false;
    });

    figure.addEventListener('dragstart', (e) => {
      if (!figure.draggable) {
        e.preventDefault();
        return;
      }
      draggingEl = figure;
      e.dataTransfer.setData('text/plain', String(asset.id));
      e.dataTransfer.effectAllowed = 'move';
      figure.classList.add('admin-asset--dragging');
    });

    figure.addEventListener('dragend', async () => {
      figure.draggable = false;
      figure.classList.remove('admin-asset--dragging');
      draggingEl = null;
      refreshControls();
      await saveOrder(errorEl);
    });

    return figure;
  }

  grid.append(...assets.map(assetCard));
  refreshControls();

  const fileInput = el('input', { type: 'file', accept: 'image/*,video/*', multiple: true });
  const uploadStatus = el('p', { class: 'admin-field__hint', 'aria-live': 'polite' });
  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files];
    if (!files.length) return;
    fileInput.disabled = true;
    const oversize = [];
    let nextSort = nodes().length;

    try {
      for (const [i, file] of files.entries()) {
        const video = isVideoFile(file);
        uploadStatus.textContent = video
          ? `Uploading ${i + 1} of ${files.length} — video, ${(file.size / 1024 / 1024).toFixed(1)}MB, this can take a while…`
          : `Uploading ${i + 1} of ${files.length}…`;
        const uploaded = video
          ? await uploadVideo(file, project.slug, `video-${nextSort}`)
          : await uploadImage(file, project.slug, `gallery-${nextSort}`);
        const { data: row, error: insertError } = await supabase
          .from('project_media')
          .insert({
            project_id: project.id,
            media_url: uploaded.url,
            width: uploaded.width,
            height: uploaded.height,
            kind: video ? 'video' : 'image',
            alt: '',
            sort_order: nextSort,
          })
          .select('*')
          .single();
        if (insertError) throw insertError;

        byId.set(String(row.id), row);
        grid.append(assetCard(row));
        refreshControls();
        if (video ? uploaded.bytes > WARN_VIDEO_BYTES : uploaded.bytes > WARN_BYTES) {
          oversize.push(
            video
              ? `${file.name}: ${(uploaded.bytes / 1024 / 1024).toFixed(1)}MB`
              : `${file.name}: ${(uploaded.bytes / 1024).toFixed(0)}KB`
          );
        }
        nextSort += 1;
      }
      uploadStatus.replaceChildren('Done. Add alt text below before publishing.');
      if (oversize.length) {
        uploadStatus.append(
          el('span', { class: 'admin-error' }, ` Heavier than the target: ${oversize.join(', ')}.`)
        );
      }
      try {
        localStorage.setItem(CONTENT_STAMP_KEY, String(Date.now()));
      } catch {
        /* private mode / quota */
      }
    } catch (err) {
      uploadStatus.replaceChildren(el('span', { class: 'admin-error' }, `Upload failed: ${err.message}`));
      setSaveState('error', err.message);
    } finally {
      fileInput.disabled = false;
      fileInput.value = '';
    }
  });

  container.replaceChildren(
    grid,
    el(
      'div',
      { class: 'admin-dropzone' },
      el('label', {}, 'Add images or video: ', fileInput),
      el(
        'p',
        { class: 'admin-field__hint' },
        `Images are re-encoded to WebP and capped at ${MAX_UPLOAD_DIMENSION}px. Video is uploaded exactly as picked — export MP4 (H.264 + AAC) under ${MAX_VIDEO_BYTES / 1024 / 1024}MB.`
      ),
      uploadStatus
    )
  );
}

// --- Clients tab ----------------------------------------------------------------
function bannerPicker({ url, width, urlKey, wKey, hKey, clearedNote }) {
  const input = el('input', { type: 'file', accept: 'image/*' });
  const preview = el('div', {}, url ? el('img', { src: url, alt: '', class: 'admin-cover-preview' }) : null);
  const warning = el('div');
  let pending = null;
  let cleared = false;

  let measured = null;
  if (url && !width) {
    const probe = new Image();
    probe.onload = () => {
      measured = { w: probe.naturalWidth, h: probe.naturalHeight };
    };
    probe.src = url;
  }

  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    cleared = false;
    warning.replaceChildren(el('p', { class: 'admin-field__hint' }, 'Compressing…'));
    pending = await compressImage(file);
    warning.replaceChildren(
      fieldSizeWarning(pending.blob.size),
      el('p', { class: 'admin-field__hint' }, `Will be saved at ${pending.width}×${pending.height}.`)
    );
    preview.replaceChildren(el('img', { src: await blobToDataUrl(pending.blob), alt: '', class: 'admin-cover-preview' }));
  });

  const clearBtn = el('button', { class: 'admin-btn', type: 'button' }, 'Clear');
  clearBtn.addEventListener('click', () => {
    cleared = true;
    pending = null;
    input.value = '';
    warning.replaceChildren();
    preview.replaceChildren(el('p', { class: 'admin-field__hint' }, clearedNote));
  });

  return {
    control: [input, warning, preview],
    clearBtn: url ? clearBtn : null,
    async applyTo(payload, pathPrefix, label) {
      if (pending) {
        const uploaded = await uploadImage(
          new File([pending.blob], `${label}.webp`, { type: 'image/webp' }),
          pathPrefix,
          label
        );
        payload[urlKey] = uploaded.url;
        payload[wKey] = uploaded.width;
        payload[hKey] = uploaded.height;
      } else if (cleared) {
        payload[urlKey] = null;
        payload[wKey] = null;
        payload[hKey] = null;
      } else if (measured) {
        payload[wKey] = measured.w;
        payload[hKey] = measured.h;
      }
    },
  };
}

function clientForm(client, projectCount, onSaved) {
  const name = el('input', { class: 'admin-input', required: true, value: client.name || '' });
  const summary = el('input', { class: 'admin-input', maxlength: 140, value: client.description || '' });

  const hasCardTitle = 'card_title' in client;
  const cardTitle = el('input', { class: 'admin-input', value: client.card_title || '' });
  const hasCardCover = 'cover_w' in client;

  const cardPicker = bannerPicker({
    url: client.cover_url,
    width: client.cover_w,
    urlKey: 'cover_url',
    wKey: 'cover_w',
    hKey: 'cover_h',
    clearedNote: 'Cleared on save. The card falls back to the page banner below, then to the first project’s banner.',
  });

  const pagePicker = bannerPicker({
    url: client.banner_url,
    width: client.banner_w,
    urlKey: 'banner_url',
    wKey: 'banner_w',
    hKey: 'banner_h',
    clearedNote: 'Cleared on save. The client’s page will have no header banner.',
  });

  const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });
  const submitBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'submit' }, 'Save client');
  const cancelBtn = el('button', { class: 'admin-btn', type: 'button' }, 'Cancel');
  cancelBtn.addEventListener('click', () => renderClientsTab(qs('#admin-panel')));

  const form = el(
    'form',
    { class: 'admin-form' },
    field(
      'Name',
      name,
      `The organisation's real name. Printed under "Client" on every project page and used in the Client dropdown. The client page URL is built from it (/clients/${slugify(client.name) || '…'}).`
    ),
    hasCardTitle
      ? field(
          'Card title (home page)',
          cardTitle,
          'The heading on the home card and the client page. Left empty it uses the name above.'
        )
      : field(
          'Card title (home page)',
          el('input', { class: 'admin-input', value: client.name || '', disabled: true }),
          'Needs sql/007_client_card_title.sql run in the Supabase dashboard.'
        ),
    field(
      'Summary (card subtitle)',
      summary,
      'Left empty, the card lists the client’s project titles instead.'
    ),
    hasCardCover
      ? field(
          'Card image (home page)',
          [...cardPicker.control, cardPicker.clearBtn].filter(Boolean),
          'The image for this client’s card on the home grid (16:10 application mockup recommended).'
        )
      : field(
          'Card image (home page)',
          el('input', { class: 'admin-input', value: 'Uses the page banner below', disabled: true }),
          'Needs sql/009_client_card_cover.sql run in the Supabase dashboard.'
        ),
    field(
      'Page banner (wide)',
      [...pagePicker.control, pagePicker.clearBtn].filter(Boolean),
      `The wide banner across the top of this client’s own page${
        projectCount ? ` (${projectCount} project${projectCount === 1 ? '' : 's'})` : ''
      }.`
    ),
    errorEl,
    el('div', { class: 'admin-form__actions' }, submitBtn, cancelBtn)
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    const nameValue = name.value.trim();
    if (!nameValue) return;
    submitBtn.disabled = true;

    try {
      const payload = { name: nameValue, description: summary.value.trim() || null };
      if (hasCardTitle) payload.card_title = cardTitle.value.trim() || null;
      const prefix = `clients/${slugify(nameValue) || client.id}`;
      if (hasCardCover) await cardPicker.applyTo(payload, prefix, 'card');
      await pagePicker.applyTo(payload, prefix, 'banner');
      await withSaveState(supabase.from('clients').update(payload).eq('id', client.id).throwOnError());
      onSaved?.();
    } catch (err) {
      errorEl.textContent = /column|schema cache/i.test(err.message)
        ? `${err.message}. Run sql/006_client_cover.sql and sql/009_client_card_cover.sql in Supabase first.`
        : err.message;
      setSaveState('error', errorEl.textContent);
    } finally {
      submitBtn.disabled = false;
    }
  });

  return form;
}

async function loadClientEditorData(clientId) {
  const [{ data: client }, { data: projects }, { data: categories }] = await Promise.all([
    supabase.from('clients').select('*').eq('id', clientId).maybeSingle(),
    supabase.from('projects').select('*'),
    supabase.from('categories').select('*').order('sort_order'),
  ]);
  return { client, projects: projects || [], categories: categories || [] };
}

function orderedForCategory(projects, categoryId) {
  return projects
    .filter((p) => p.category_id === categoryId)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.title.localeCompare(b.title));
}

function hasClientOrder(projects) {
  return projects.length > 0 && 'client_sort_order' in projects[0];
}

function byClientPosition(a, b) {
  const ao = a.client_sort_order;
  const bo = b.client_sort_order;
  if (ao != null && bo != null) return ao - bo;
  if (ao != null) return -1;
  if (bo != null) return 1;
  return a.title.localeCompare(b.title);
}

function reorderWithinClient(mine, project, direction) {
  const list = [...mine].sort(byClientPosition);
  const i = list.findIndex((p) => p.id === project.id);
  const j = i + direction;
  if (i === -1 || j < 0 || j >= list.length) return null;

  [list[i], list[j]] = [list[j], list[i]];

  const changed = [];
  list.forEach((p, idx) => {
    if (p.client_sort_order !== idx) {
      p.client_sort_order = idx;
      changed.push(p);
    }
  });
  return changed;
}

async function persistClientOrder(changed) {
  if (!changed?.length) return;
  await withSaveState(
    Promise.all(
      changed.map((p) =>
        supabase
          .from('projects')
          .update({ client_sort_order: p.client_sort_order })
          .eq('id', p.id)
          .throwOnError()
      )
    )
  );
}

function reorderWithinCategory(projects, project, direction) {
  const list = orderedForCategory(projects, project.category_id);
  const i = list.findIndex((p) => p.id === project.id);
  if (i === -1) return null;

  let j = i + direction;
  while (j >= 0 && j < list.length && list[j].client_id !== project.client_id) j += direction;
  if (j < 0 || j >= list.length) return null;

  [list[i], list[j]] = [list[j], list[i]];

  const changed = [];
  list.forEach((p, idx) => {
    if (p.sort_order !== idx) {
      p.sort_order = idx;
      changed.push(p);
    }
  });
  return changed;
}

async function persistProjectOrder(changed) {
  if (!changed?.length) return;
  await withSaveState(
    Promise.all(
      changed.map((p) =>
        supabase.from('projects').update({ sort_order: p.sort_order }).eq('id', p.id).throwOnError()
      )
    )
  );
}

async function enterClientsTab(panel) {
  const { mode, clientId } = clientsView;
  if (mode !== 'editor' || !clientId) {
    renderClientsTab(panel);
    return;
  }
  showLoading(panel);
  const data = await loadClientEditorData(clientId);
  if (!data.client) {
    setClientsView({ mode: 'list' });
    renderClientsTab(panel);
    return;
  }
  paintClientEditor(panel, data);
}

async function openClientEditor(panel, clientId) {
  setClientsView({ mode: 'editor', clientId });
  showLoading(panel);
  const data = await loadClientEditorData(clientId);
  if (!data.client) {
    setClientsView({ mode: 'list' });
    renderClientsTab(panel);
    return;
  }
  paintClientEditor(panel, data);
}

function paintClientEditor(panel, data, focus) {
  const { client, projects, categories } = data;
  const mine = projects.filter((p) => String(p.client_id) === String(client.id));
  const live = mine.filter((p) => p.is_published).length;
  const heading = client.card_title?.trim() || client.name;

  const backBtn = el('button', { class: 'admin-btn', type: 'button' }, '← All clients');
  backBtn.addEventListener('click', () => {
    setClientsView({ mode: 'list' });
    renderClientsTab(panel);
  });

  const repaint = (f) => paintClientEditor(panel, data, f);

  const catById = new Map(categories.map((c) => [c.id, c]));
  const categoryLabel = (p) => catById.get(p.category_id)?.name || '';
  const clientScoped = hasClientOrder(mine);

  const projectRow = (p, indexInList, listLength) => {
    const upBtn = el('button', {
      class: 'admin-btn admin-btn--icon',
      type: 'button',
      'data-role': 'up',
      disabled: indexInList === 0,
    }, '↑');
    const downBtn = el('button', {
      class: 'admin-btn admin-btn--icon',
      type: 'button',
      'data-role': 'down',
      disabled: indexInList === listLength - 1,
    }, '↓');
    const galleryBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Gallery');
    const editBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button' }, 'Edit');
    const publishBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'publish' },
      p.is_published ? 'Unpublish' : 'Publish');
    const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });

    const move = async (direction, role) => {
      const fieldName = clientScoped ? 'client_sort_order' : 'sort_order';
      const before = new Map(projects.map((q) => [q.id, q[fieldName]]));
      const changed = clientScoped
        ? reorderWithinClient(mine, p, direction)
        : reorderWithinCategory(projects, p, direction);
      if (!changed) return;
      repaint({ id: p.id, role });
      try {
        await (clientScoped ? persistClientOrder(changed) : persistProjectOrder(changed));
      } catch (err) {
        for (const q of projects) q[fieldName] = before.get(q.id);
        repaint({ id: p.id, role });
        console.error('[admin] client reorder failed:', err);
      }
    };
    upBtn.addEventListener('click', () => move(-1, 'up'));
    downBtn.addEventListener('click', () => move(1, 'down'));

    publishBtn.addEventListener('click', async () => {
      const next = !p.is_published;
      p.is_published = next;
      repaint({ id: p.id, role: 'publish' });
      try {
        await withSaveState(
          supabase
            .from('projects')
            .update({ is_published: next, updated_at: new Date().toISOString() })
            .eq('id', p.id)
            .throwOnError()
        );
      } catch (err) {
        p.is_published = !next;
        repaint({ id: p.id, role: 'publish' });
        console.error('[admin] publish toggle failed:', err);
      }
    });

    const openProject = async (showGallery) => {
      const clients = await fetchClients();
      renderProjectEditor(panel, p, categories, clients, {
        showGallery,
        returnTo: () => openClientEditor(panel, client.id),
      });
    };
    editBtn.addEventListener('click', () => openProject(false));
    galleryBtn.addEventListener('click', () => openProject(true));

    return el(
      'div',
      { class: 'admin-list__row', 'data-project-id': p.id },
      el(
        'div',
        { class: 'admin-list__main' },
        el('span', { class: 'admin-list__title' }, p.title),
        el('span', { class: 'admin-list__meta' },
          `/${p.slug || '(no slug)'} · ${p.layout}` +
            (clientScoped && categoryLabel(p) ? ` · ${categoryLabel(p)}` : '')),
        errorEl
      ),
      el('span', { class: `admin-badge${p.is_published ? ' admin-badge--live' : ''}` },
        p.is_published ? 'Live' : 'Draft'),
      el('div', { class: 'admin-list__actions' }, upBtn, downBtn, publishBtn, galleryBtn, editBtn)
    );
  };

  let groups;
  if (clientScoped) {
    const ordered = [...mine].sort(byClientPosition);
    groups = [
      el(
        'div',
        { class: 'admin-client-group' },
        ...ordered.map((p, i) => projectRow(p, i, ordered.length))
      ),
    ];
  } else {
    const usedCategories = [...new Set(mine.map((p) => p.category_id))].sort(
      (a, b) => (catById.get(a)?.sort_order ?? 999) - (catById.get(b)?.sort_order ?? 999)
    );
    groups = usedCategories.map((categoryId) => {
      const inCategory = orderedForCategory(projects, categoryId).filter(
        (p) => String(p.client_id) === String(client.id)
      );
      return el(
        'div',
        { class: 'admin-client-group' },
        el('p', { class: 'admin-client-group__label' },
          `${catById.get(categoryId)?.name || 'Uncategorized'} · ${inCategory.length} project${inCategory.length === 1 ? '' : 's'}`),
        ...inCategory.map((p, i) => projectRow(p, i, inCategory.length))
      );
    });
  }

  const workSection = el(
    'section',
    {},
    el('h2', { class: 'admin-section__title' }, 'Work'),
    el(
      'p',
      { class: 'admin-field__hint' },
      mine.length
        ? `${mine.length} project${mine.length === 1 ? '' : 's'} filed under this client, ${live} live.`
        : 'No projects are filed under this client yet.'
    ),
    ...groups
  );

  panel.replaceChildren(
    el('div', { class: 'admin-form__actions' }, backBtn),
    el(
      'section',
      {},
      el('h2', { class: 'admin-section__title' }, `Client: ${heading}`),
      clientForm(client, mine.length, () => openClientEditor(panel, client.id))
    ),
    workSection
  );

  if (focus) {
    const row = qs(`.admin-list__row[data-project-id="${CSS.escape(String(focus.id))}"]`, panel);
    if (row) {
      const preferred = [focus.role, focus.role === 'up' ? 'down' : 'up', 'publish'];
      for (const role of preferred) {
        const btn = qs(`[data-role="${role}"]`, row);
        if (btn && !btn.disabled) {
          btn.focus();
          break;
        }
      }
    }
  }
}

async function deleteClient(client, projectCount, panel) {
  if (projectCount > 0) {
    alert(`Can’t delete: ${projectCount} project(s) are still filed under ${client.name}. Move or delete them first.`);
    return;
  }
  if (!confirm(`Delete ${client.name}? This can’t be undone.`)) return;
  await withSaveState(supabase.from('clients').delete().eq('id', client.id).throwOnError());
  renderClientsTab(panel);
}

async function renderClientsTab(panel) {
  showLoading(panel);
  setClientsView({ mode: 'list' });

  const [{ data: clients, error }, { data: projectRows }] = await Promise.all([
    supabase.from('clients').select('*').order('name'),
    supabase.from('projects').select('client_id, is_published'),
  ]);
  if (error) {
    panel.replaceChildren(
      el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load clients: ${error.message}`)
    );
    return;
  }

  const total = new Map();
  const published = new Map();
  for (const p of projectRows || []) {
    if (!p.client_id) continue;
    total.set(p.client_id, (total.get(p.client_id) || 0) + 1);
    if (p.is_published) published.set(p.client_id, (published.get(p.client_id) || 0) + 1);
  }

  const rows = (clients || []).map((c) => {
    const count = total.get(c.id) || 0;
    const live = published.get(c.id) || 0;
    const openBtn = el('button', { class: 'admin-btn admin-btn--icon', type: 'button', 'data-role': 'open' }, 'Open');
    const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');
    deleteBtn.addEventListener('click', () => deleteClient(c, count, panel));
    openBtn.addEventListener('click', () => openClientEditor(panel, c.id));

    return el(
      'div',
      { class: 'admin-list__row', 'data-client-id': c.id },
      c.banner_url
        ? el('img', { src: c.banner_url, alt: '', class: 'admin-list__thumb' })
        : el('span', { class: 'admin-list__thumb admin-list__thumb--empty', 'aria-hidden': 'true' }),
      el(
        'div',
        { class: 'admin-list__main' },
        el('span', { class: 'admin-list__title' }, c.name),
        el(
          'span',
          { class: 'admin-list__meta' },
          `${count} project${count === 1 ? '' : 's'}` +
            (count ? ` · ${live} live` : '') +
            (c.banner_url ? ' · own banner' : ' · banner from first project') +
            (c.card_title ? ` · card: “${c.card_title}”` : '')
        )
      ),
      el(
        'span',
        { class: `admin-badge${live > 1 ? ' admin-badge--live' : ''}` },
        live > 1 ? 'Grouped card' : 'Single card'
      ),
      el('div', { class: 'admin-list__actions' }, openBtn, deleteBtn)
    );
  });

  panel.replaceChildren(
    el(
      'section',
      {},
      el('h2', { class: 'admin-section__title' }, 'Clients'),
      el(
        'p',
        { class: 'admin-field__hint' },
        'A client with two or more published projects becomes one card on the home page and gets its own page. Open a client to set that card and arrange the work underneath it.'
      ),
      rows.length ? el('div', { class: 'admin-list' }, ...rows) : el('p', { class: 'admin-field__hint' }, 'No clients yet.')
    )
  );
}

// --- Client logos tab (partner_logos) -------------------------------------------
const LOGO_MIN_HEIGHT = 200;
const LOGO_MAX_BYTES = 500 * 1024;

async function uploadLogoFile(file) {
  if (file.size > LOGO_MAX_BYTES) {
    throw new Error(`That file is ${(file.size / 1024).toFixed(0)}KB. Keep logos under 500KB.`);
  }
  if (file.type === 'image/svg+xml') {
    const path = `partners/logo-${Date.now()}.svg`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, file, { contentType: 'image/svg+xml', upsert: false });
    if (error) throw error;
    return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const bitmap = await createImageBitmap(file);
  const height = bitmap.height;
  bitmap.close();
  if (height < LOGO_MIN_HEIGHT) {
    throw new Error(
      `This logo is only ${height}px tall. Use at least ${LOGO_MIN_HEIGHT}px (400px, or an SVG, is better).`
    );
  }
  const uploaded = await uploadImage(file, 'partners', 'logo');
  return uploaded.url;
}

async function renderLogosTab(panel) {
  showLoading(panel);
  const { data: logos, error } = await supabase
    .from('partner_logos')
    .select('*')
    .order('created_at');
  if (error) {
    panel.replaceChildren(
      el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load logos: ${error.message}`)
    );
    return;
  }

  const grid = el('div', { class: 'admin-asset-grid' });
  (logos || []).forEach((logo) => {
    const deleteBtn = el('button', { class: 'admin-btn admin-btn--icon admin-btn--danger', type: 'button' }, 'Delete');
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Remove ${logo.name || 'this logo'} from the marquee?`)) return;
      const path = storagePathFromUrl(logo.logo_url || '');
      await withSaveState(
        (async () => {
          if (path) await supabase.storage.from(BUCKET).remove([path]);
          await supabase.from('partner_logos').delete().eq('id', logo.id).throwOnError();
        })()
      );
      renderLogosTab(panel);
    });
    grid.append(
      el(
        'figure',
        { class: 'admin-asset admin-asset--logo' },
        el('img', { src: logo.logo_url, alt: logo.name || '', width: 176, height: 44 }),
        el('p', { class: 'admin-field__hint' }, logo.name || '(unnamed)'),
        el('div', { class: 'admin-asset__actions' }, deleteBtn)
      )
    );
  });

  const nameInput = el('input', { class: 'admin-input', placeholder: 'Client name', 'aria-label': 'Client name' });
  const fileInput = el('input', { type: 'file', accept: 'image/svg+xml,image/png,image/webp' });
  const statusEl = el('p', { class: 'admin-field__hint', 'aria-live': 'polite' });
  const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });
  const addBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'button' }, 'Add logo');

  addBtn.addEventListener('click', async () => {
    errorEl.textContent = '';
    const file = fileInput.files?.[0];
    const name = nameInput.value.trim();
    if (!file) {
      errorEl.textContent = 'Choose a logo file first.';
      return;
    }
    if (!name) {
      errorEl.textContent = 'Add the client name. It becomes the image alt text.';
      return;
    }
    addBtn.disabled = true;
    statusEl.textContent = 'Uploading…';
    try {
      const url = await uploadLogoFile(file);
      await withSaveState(
        supabase.from('partner_logos').insert({ name, logo_url: url }).throwOnError()
      );
      renderLogosTab(panel);
    } catch (err) {
      errorEl.textContent = err.message;
      statusEl.textContent = '';
      addBtn.disabled = false;
    }
  });

  panel.replaceChildren(
    el(
      'section',
      {},
      el('h2', { class: 'admin-section__title' }, 'Client logos'),
      el('p', { class: 'admin-field__hint' }, 'These scroll in the homepage marquee, in the order they were added.'),
      grid
    ),
    el(
      'section',
      {},
      el('h2', { class: 'admin-section__title' }, 'Add a logo'),
      field('Client name', nameInput),
      field('Logo file (SVG or transparent PNG/WebP ≥ 200px tall)', fileInput),
      statusEl,
      errorEl,
      addBtn
    )
  );
}

// --- Site & Contact settings tab ------------------------------------------------
const SETTINGS_GROUPS = [
  {
    title: 'Brand & Availability',
    fields: [
      { id: 'brand_tagline', label: 'Tagline (shown under the logo/name)', type: 'input' },
      { id: 'booking_status', label: 'Availability indicator (shown beside Nairobi clock & on Contact)', hint: 'e.g. Booking for Jan 2027', type: 'input' },
      { id: 'contact_email', label: 'Contact email', hint: 'Used for direct email links and one-click copy.', type: 'input' },
      { id: 'social_instagram_url', label: 'Instagram URL', type: 'input' },
      { id: 'social_behance_url', label: 'Behance URL', type: 'input' },
      { id: 'social_linkedin_url', label: 'LinkedIn URL', type: 'input' },
    ],
  },
  {
    title: 'Home Positioning',
    fields: [
      { id: 'home_headline', label: 'Home: positioning headline (<h1>)', hint: 'e.g. Brand identity and visual systems built to make companies unmistakable.', type: 'input' },
      { id: 'home_intro', label: 'Home: supporting statement', hint: 'One clear sentence explaining who we partner with and how we solve business ambiguity.', type: 'textarea' },
    ],
  },
  {
    title: 'Proof Metrics (Leave blank until ready)',
    fields: [
      { id: 'stat_1_value', label: 'Metric 1 — Number / Headline', hint: 'e.g. 30+', type: 'input' },
      { id: 'stat_1_label', label: 'Metric 1 — Descriptor', hint: 'e.g. Brand & campaign systems delivered', type: 'input' },
      { id: 'stat_2_value', label: 'Metric 2 — Number / Headline', hint: 'e.g. 100%', type: 'input' },
      { id: 'stat_2_label', label: 'Metric 2 — Descriptor', hint: 'e.g. On-schedule handover rate', type: 'input' },
      { id: 'stat_3_value', label: 'Metric 3 — Number / Headline', hint: 'e.g. East Africa & Global', type: 'input' },
      { id: 'stat_3_label', label: 'Metric 3 — Descriptor', hint: 'e.g. Nairobi-led, remote-ready delivery', type: 'input' },
    ],
  },
  {
    title: 'Strategy, Capabilities & Process',
    fields: [
      { id: 'pillar_strategy_title', label: 'Capability 1 — Title', hint: 'Default: Brand Strategy & Positioning', type: 'input' },
      { id: 'pillar_strategy_body', label: 'Capability 1 — Deliverables & value', hint: 'Explain how we turn incomplete ideas into clear brand architecture, messaging, and positioning.', type: 'textarea' },
      { id: 'pillar_systems_title', label: 'Capability 2 — Title', hint: 'Default: Visual Systems Design', type: 'input' },
      { id: 'pillar_systems_body', label: 'Capability 2 — Deliverables & value', hint: 'Identity systems, typography, guidelines, motion, and multi-channel rollout kits.', type: 'textarea' },
      { id: 'process_steps', label: '4-Step Delivery Process (one step per line: Title | Description)', hint: 'Leave blank to use default assistive 4-step process.', type: 'textarea' },
    ],
  },
  {
    title: 'Client Testimonials (Hidden if blank)',
    fields: [
      { id: 'testimonial_1_quote', label: 'Testimonial 1 — Quote', type: 'textarea' },
      { id: 'testimonial_1_author', label: 'Testimonial 1 — Name, Role & Organization', hint: 'e.g. Sarah Mwangi, Head of Marketing at...', type: 'input' },
      { id: 'testimonial_2_quote', label: 'Testimonial 2 — Quote', type: 'textarea' },
      { id: 'testimonial_2_author', label: 'Testimonial 2 — Name, Role & Organization', type: 'input' },
    ],
  },
  {
    title: 'Studio (About) & Contact Copy',
    fields: [
      { id: 'about_headline', label: 'Studio: headline', type: 'input' },
      { id: 'about_body', label: 'Studio: narrative (HTML)', type: 'textarea' },
      { id: 'contact_body', label: 'Contact: intro copy (HTML)', type: 'textarea' },
    ],
  },
];

const ALL_SETTINGS_FIELDS = SETTINGS_GROUPS.flatMap((g) => g.fields);

function logoUploader(currentUrl, onChange) {
  const preview = el('div', { class: 'admin-logo-preview' });
  if (currentUrl) preview.append(el('img', { src: currentUrl, alt: 'Current logo', class: 'admin-cover-preview' }));
  else preview.append(el('p', { class: 'admin-field__hint' }, 'No logo set. The “Control Tee” wordmark is shown.'));

  const fileInput = el('input', { type: 'file', accept: 'image/*', 'aria-label': 'Upload a logo' });
  const status = el('p', { class: 'admin-field__hint', 'aria-live': 'polite' });
  const removeBtn = el('button', { class: 'admin-btn admin-btn--danger', type: 'button' }, 'Remove logo');

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    status.textContent = 'Uploading…';
    try {
      const uploaded = await uploadImage(file, 'branding', 'logo');
      await withSaveState(
        supabase.from('site_content').upsert({ id: 'logo_url', content: uploaded.url }, { onConflict: 'id' }).throwOnError()
      );
      onChange();
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
    }
  });
  removeBtn.addEventListener('click', async () => {
    if (!confirm('Remove the logo and go back to the text wordmark?')) return;
    await withSaveState(
      supabase.from('site_content').upsert({ id: 'logo_url', content: '' }, { onConflict: 'id' }).throwOnError()
    );
    onChange();
  });

  return el(
    'section',
    {},
    el('h2', { class: 'admin-section__title' }, 'Logo'),
    preview,
    field('Upload a logo (PNG/SVG with transparency works best)', fileInput),
    status,
    currentUrl ? el('div', { class: 'admin-form__actions' }, removeBtn) : null
  );
}

async function renderSettingsTab(panel) {
  showLoading(panel);
  const ids = [...ALL_SETTINGS_FIELDS.map((f) => f.id), 'logo_url'];
  const { data, error } = await supabase.from('site_content').select('id, content').in('id', ids);
  if (error) {
    panel.replaceChildren(el('p', { class: 'admin-error', 'aria-live': 'polite' }, `Failed to load settings: ${error.message}`));
    return;
  }
  const values = Object.fromEntries((data || []).map((r) => [r.id, r.content]));

  const inputs = {};
  const groupEls = SETTINGS_GROUPS.map((group) =>
    el(
      'div',
      { class: 'admin-narrative-group' },
      el('p', { class: 'admin-client-group__label' }, group.title),
      ...group.fields.map((f) => {
        const control =
          f.type === 'textarea'
            ? el('textarea', { class: 'admin-textarea' }, values[f.id] || '')
            : el('input', { class: 'admin-input', value: values[f.id] || '' });
        inputs[f.id] = control;
        return field(f.label, control, f.hint);
      })
    )
  );

  const errorEl = el('p', { class: 'admin-error', 'aria-live': 'polite' });
  const saveBtn = el('button', { class: 'admin-btn admin-btn--primary', type: 'submit' }, 'Save settings');
  const form = el('form', { class: 'admin-form' }, ...groupEls, errorEl, el('div', { class: 'admin-form__actions' }, saveBtn));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';
    try {
      const rows = ALL_SETTINGS_FIELDS.map((f) => ({ id: f.id, content: inputs[f.id].value }));
      await withSaveState(supabase.from('site_content').upsert(rows, { onConflict: 'id' }).throwOnError());
    } catch (err) {
      errorEl.textContent = err.message;
    }
  });

  panel.replaceChildren(
    logoUploader(values.logo_url, () => renderSettingsTab(panel)),
    el('section', {}, el('h2', { class: 'admin-section__title' }, 'Site & Contact'), form)
  );
}

// --- Boot ------------------------------------------------------------------------
let appMounted = false;

function mountApp() {
  if (appMounted) return;
  appMounted = true;
  renderApp();
}

function mountLogin(errorMessage) {
  appMounted = false;
  renderLogin(errorMessage);
}

supabase.auth.onAuthStateChange(async (event, session) => {
  if (event === 'SIGNED_OUT') {
    mountLogin();
    return;
  }
  if (session) {
    mountApp();
    return;
  }
  const { data } = await supabase.auth.getSession();
  if (data?.session) mountApp();
  else mountLogin();
});

const {
  data: { session },
} = await supabase.auth.getSession();
if (session) mountApp();
else mountLogin();