// shell.js — renders the persistent rail nav from live data, promotes primary
// studio routes, renders availability status + persistent CTA, and shares cache.

import { qs, qsa, el, slugify, projectHref, routeSlugs } from './util.js';
import { supabase } from './supabase.js';
import './work-navigation.js';

const clientHref = (slug) => `/clients/${encodeURIComponent(slug)}`;

const NAV_KEY = 'ct:nav:v6';
const NAV_TTL = 5 * 60 * 1000;
const SITE_KEY = 'ct:site:v2';
const SITE_TTL = 5 * 60 * 1000;
const STAMP_KEY = 'ct:content-stamp';
const DESKTOP = window.matchMedia('(min-width: 900px)');

export function contentStamp() {
  try {
    const raw = Number(localStorage.getItem(STAMP_KEY));
    return Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

export function isCacheFresh(cached, ttl = SITE_TTL) {
  return Boolean(cached) && Date.now() - cached.t < ttl && cached.t >= contentStamp();
}

// --- Shared Site Content Cache ---------------------------------------------
let siteContentPromise = null;

export function getSiteContent() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(SITE_KEY));
    if (isCacheFresh(cached, SITE_TTL) && cached.settings) {
      return Promise.resolve(cached.settings);
    }
  } catch {
    /* refetch */
  }

  if (!siteContentPromise) {
    siteContentPromise = supabase
      .from('site_content')
      .select('id, content')
      .then(({ data, error }) => {
        siteContentPromise = null;
        if (error) throw error;
        const settings = Object.fromEntries((data || []).map((row) => [row.id, row.content]));
        try {
          sessionStorage.setItem(SITE_KEY, JSON.stringify({ t: Date.now(), settings }));
        } catch {
          /* storage blocked */
        }
        return settings;
      })
      .catch((err) => {
        siteContentPromise = null;
        throw err;
      });
  }

  return siteContentPromise;
}

// --- Nav data --------------------------------------------------------------
async function loadNav() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(NAV_KEY));
    if (isCacheFresh(cached, NAV_TTL) && Array.isArray(cached.groups)) {
      return cached.groups;
    }
  } catch {
    /* refetch */
  }

  const [cats, projs] = await Promise.all([
    supabase.from('categories').select('id, name, slug, sort_order').order('sort_order'),
    supabase
      .from('projects')
      .select('id, title, slug, category_id, client_id, sort_order, clients(*)')
      .eq('is_published', true)
      .order('sort_order')
      .order('title'),
  ]);
  if (cats.error) throw cats.error;
  if (projs.error) throw projs.error;

  const byCategory = new Map();
  for (const p of projs.data) {
    if (!p.slug) continue;
    if (!byCategory.has(p.category_id)) byCategory.set(p.category_id, []);
    byCategory.get(p.category_id).push(p);
  }

  const groups = cats.data
    .map((c) => {
      const catProjects = byCategory.get(c.id) || [];
      return {
        slug: c.slug,
        name: c.name,
        total: catProjects.length,
        items: nestRepeatClients(catProjects),
      };
    })
    .filter((g) => g.total > 0);

  try {
    sessionStorage.setItem(NAV_KEY, JSON.stringify({ t: Date.now(), groups }));
  } catch {
    /* storage blocked */
  }
  return groups;
}

function nestRepeatClients(projects) {
  const counts = new Map();
  for (const p of projects) {
    if (p.client_id) counts.set(p.client_id, (counts.get(p.client_id) || 0) + 1);
  }

  const emitted = new Set();
  const items = [];
  for (const p of projects) {
    if (!p.client_id || counts.get(p.client_id) < 2) {
      items.push({ type: 'project', slug: p.slug, title: p.title });
      continue;
    }
    if (emitted.has(p.client_id)) continue;
    emitted.add(p.client_id);
    const name = p.clients?.name || 'Client';
    items.push({
      type: 'client',
      name: p.clients?.card_title?.trim() || name,
      slug: slugify(name) || String(p.client_id),
      projects: projects
        .filter((sib) => sib.client_id === p.client_id)
        .map((sib) => ({ slug: sib.slug, title: sib.title })),
    });
  }
  return items;
}

// --- Primary Nav & Persistent Conversion Chrome ----------------------------
function normalizePath(pathname) {
  const clean = (pathname || '/').replace(/\/+$/, '').replace(/\.html$/, '');
  return clean === '' || clean === '/index' ? '/' : clean;
}

function initPrimaryChrome() {
  const rail = qs('#rail');
  const head = qs('.rail__head', rail);
  const foot = qs('.rail__foot', rail);
  const path = normalizePath(window.location.pathname);

  if (rail && head) {
    let primary = qs('.rail__primary', rail);
    if (!primary) {
      primary = el(
        'nav',
        { class: 'rail__primary', 'aria-label': 'Primary' },
        el('a', { class: 'rail__primary-link', href: '/' }, 'Selected work'),
        el('a', { class: 'rail__primary-link', href: '/about' }, 'Studio'),
        el(
          'a',
          { class: 'rail__primary-link rail__primary-link--cta', href: '/contact' },
          'Start a project',
          el('span', { 'aria-hidden': 'true' }, '↗')
        )
      );
      head.insertAdjacentElement('afterend', primary);
    }

    for (const link of qsa('.rail__primary-link', primary)) {
      const target = normalizePath(new URL(link.href, window.location.origin).pathname);
      if (target === path) {
        link.classList.add('is-active');
        link.setAttribute('aria-current', 'page');
      }
    }

    // Remove legacy About / Contact links from the bottom footer if present
    if (foot) {
      for (const a of qsa(':scope > a[href="/about"], :scope > a[href="/contact"]', foot)) {
        a.remove();
      }
    }
  }

  // Mobile topbar quick CTA
  const topbar = qs('.topbar');
  const toggle = qs('#rail-toggle', topbar);
  if (topbar && toggle && !qs('.topbar__actions', topbar)) {
    const actions = el('div', { class: 'topbar__actions' });
    if (path !== '/contact') {
      actions.append(el('a', { class: 'topbar__cta', href: '/contact' }, 'Start a project'));
    }
    toggle.replaceWith(actions);
    actions.append(toggle);
  }

  // Persistent sticky top-right CTA in main pane (hidden on /contact)
  const pane = qs('#pane');
  if (pane && path !== '/contact' && !qs('.pane-cta-bar', pane)) {
    pane.prepend(
      el(
        'div',
        { class: 'pane-cta-bar' },
        el(
          'a',
          { class: 'pane-cta', href: '/contact' },
          'Start a project',
          el('span', { 'aria-hidden': 'true' }, '↗')
        )
      )
    );
  }
}

// --- Nav render ------------------------------------------------------------
function projectItem(project, activeSlug) {
  const active = project.slug === activeSlug;
  return el(
    'li',
    {},
    el(
      'a',
      {
        href: projectHref(project.slug),
        class: active ? 'is-active' : false,
        'aria-current': active ? 'page' : false,
      },
      project.title
    )
  );
}

function clientItem(item, active) {
  const isActive = item.slug === active.client;
  return el(
    'li',
    { class: 'rail__client' },
    el(
      'a',
      {
        class: isActive ? 'rail__client-label is-active' : 'rail__client-label',
        href: clientHref(item.slug),
        'aria-current': isActive ? 'page' : false,
      },
      item.name,
      el('span', { class: 'rail__client-count', 'aria-hidden': 'true' }, String(item.projects.length))
    ),
    el(
      'ul',
      { class: 'rail__sublist' },
      ...item.projects.map((project) => projectItem(project, active.project))
    )
  );
}

function groupContainsActive(group, active) {
  if (!active.project && !active.client) return false;
  return group.items.some((item) => {
    if (item.type === 'project') return item.slug === active.project;
    if (item.type === 'client') {
      return (
        item.slug === active.client ||
        item.projects.some((p) => p.slug === active.project)
      );
    }
    return false;
  });
}

function renderNav(groups, active) {
  const nav = qs('#rail-nav');
  if (!nav) return;

  const details = groups.map((group, idx) => {
    const isActiveBranch = groupContainsActive(group, active);
    const summary = el(
      'summary',
      { class: 'rail__group-label' },
      el('span', { class: 'rail__group-title' }, group.name),
      el(
        'span',
        { class: 'rail__group-meta' },
        el('span', { class: 'rail__group-count', 'aria-hidden': 'true' }, String(group.total)),
        el('span', { class: 'rail__group-chevron', 'aria-hidden': 'true' }, '▾')
      )
    );
    const list = el(
      'ul',
      { class: 'rail__list' },
      ...group.items.map((item) =>
        item.type === 'client' ? clientItem(item, active) : projectItem(item, active.project)
      )
    );

    const groupEl = el(
      'details',
      {
        class: 'rail__group rail__group--enter',
        'data-slug': group.slug,
        open: isActiveBranch ? true : false,
      },
      summary,
      list
    );
    groupEl.style.setProperty('--nav-stagger', `${idx * 45}ms`);
    return groupEl;
  });

  nav.replaceChildren(...details);
}

function renderNavMessage(text) {
  const nav = qs('#rail-nav');
  if (nav) nav.replaceChildren(el('p', { class: 'rail__msg' }, text));
}

function renderAvailability(text) {
  const clock = qs('#rail-clock');
  if (!clock) return;
  const label = (text || '').trim();
  if (label === '-') {
    qs('#rail-status')?.remove();
    return;
  }
  const value = label || 'Booking for new projects';
  let status = qs('#rail-status');
  if (!status) {
    status = el('p', { class: 'rail__status', id: 'rail-status' });
    let stack = clock.closest('.rail__meta-stack');
    if (!stack) {
      stack = el('div', { class: 'rail__meta-stack' });
      clock.replaceWith(stack);
      stack.append(clock);
    }
    stack.append(status);
  }
  status.textContent = value;
}

function applySiteSettings(settings) {
  const socialSettingKey = {
    instagram: 'social_instagram_url',
    behance: 'social_behance_url',
    linkedin: 'social_linkedin_url',
  };
  for (const link of qsa('.rail__social a[data-social]')) {
    const url = settings[socialSettingKey[link.dataset.social]];
    if (url) link.href = url;
  }

  if (settings.logo_url) {
    for (const brand of qsa('.rail__brand, .topbar__brand')) {
      brand.replaceChildren(el('img', { class: 'brand-logo', src: settings.logo_url, alt: 'Control Tee Studios' }));
    }
  }

  const tagline = qs('#brand-tagline');
  if (tagline && settings.brand_tagline) {
    tagline.textContent = settings.brand_tagline;
    tagline.hidden = false;
  }

  renderAvailability(settings.booking_status);
}

// --- Theme toggle (light / dark) --------------------------------------------
const THEME_KEY = 'ct:theme';

function currentTheme() {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function initThemeToggle() {
  const btn = qs('#theme-toggle');
  if (!btn) return;
  const labelEl = btn.querySelector('.theme-toggle__label');

  const sync = () => {
    const isLight = currentTheme() === 'light';
    btn.setAttribute('aria-pressed', String(isLight));
    if (labelEl) labelEl.textContent = isLight ? 'Dark mode' : 'Light mode';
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

// --- Cookie notice ----------------------------------------------------------
const COOKIE_KEY = 'ct:cookie-notice';

function initCookieNotice() {
  let dismissed = false;
  try {
    dismissed = localStorage.getItem(COOKIE_KEY) === 'dismissed';
  } catch {
    dismissed = true;
  }
  if (dismissed) return;

  const accept = el('button', { class: 'cookie-notice__accept', type: 'button' }, 'Got it');
  const notice = el(
    'aside',
    { class: 'cookie-notice', role: 'note', 'aria-label': 'Cookie notice' },
    el(
      'p',
      { class: 'cookie-notice__text' },
      'We only store what makes this site work: your theme choice, whether you have seen the opening sequence, your place in the work, and a short cache of the project list. No ad tracking. ',
      el('a', { href: '/cookies' }, 'Cookie policy')
    ),
    accept
  );

  accept.addEventListener('click', () => {
    try {
      localStorage.setItem(COOKIE_KEY, 'dismissed');
    } catch {
      /* not critical */
    }
    notice.remove();
  });

  document.body.append(notice);
}

// --- Clock: Nairobi local time ----------------------------------------------
function initClock() {
  const clock = qs('#rail-clock');
  if (!clock) return;
  const tick = () => {
    const now = new Date();
    const time = now.toLocaleTimeString('en-GB', {
      timeZone: 'Africa/Nairobi',
      hour: '2-digit',
      minute: '2-digit',
    });
    clock.textContent = `Nairobi · ${time}`;
    clock.dateTime = now.toISOString();
  };
  tick();
  setInterval(tick, 15000);
}

// --- Mobile drawer ---------------------------------------------------------
function focusables(container) {
  return qsa(
    'a[href], button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    container
  ).filter((node) => node.offsetParent !== null);
}

function initDrawer() {
  const toggle = qs('#rail-toggle');
  const scrim = qs('#scrim');
  const rail = qs('#rail');
  if (!toggle || !scrim || !rail) return;

  const isOpen = () => document.body.classList.contains('rail-open');

  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables(rail);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  function open() {
    document.body.classList.add('rail-open');
    toggle.setAttribute('aria-expanded', 'true');
    focusables(rail)[0]?.focus();
    document.addEventListener('keydown', onKeydown);
  }

  function close({ restoreFocus = true } = {}) {
    if (!isOpen()) return;
    document.body.classList.remove('rail-open');
    toggle.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKeydown);
    if (restoreFocus) toggle.focus();
  }

  toggle.addEventListener('click', () => (isOpen() ? close() : open()));
  scrim.addEventListener('click', () => close());
  rail.addEventListener('click', (event) => {
    if (event.target.closest('a')) close({ restoreFocus: false });
  });
  DESKTOP.addEventListener('change', (event) => {
    if (event.matches) close({ restoreFocus: false });
  });
}

// --- Boot ------------------------------------------------------------------
async function init() {
  initPrimaryChrome();
  initDrawer();
  initThemeToggle();
  initClock();
  renderAvailability();
  initCookieNotice();
  const active = routeSlugs();

  try {
    const groups = await loadNav();
    if (!groups.length) {
      renderNavMessage('No published work yet.');
    } else {
      renderNav(groups, active);
    }
  } catch (err) {
    console.error('[shell] could not load the project nav:', err);
    renderNavMessage('Work couldn’t load. Please refresh.');
  }

  try {
    applySiteSettings(await getSiteContent());
  } catch (err) {
    console.error('[shell] could not load site settings, keeping static footer links:', err);
  }
}

init();