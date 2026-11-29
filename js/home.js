// home.js — the project grid, studio synopsis, and partner marquee.

import { qs, qsa, el, revealOnScroll, slugify, clientHref } from './util.js';
import { supabase } from './supabase.js';
import { getSiteContent, isCacheFresh } from './shell.js';
import { restoreWorkPosition } from './work-navigation.js';
import { pictureFor } from './image.js';
import { CARD_SIZES, projectCard, cardSkeletons } from './project-card.js';

const LOGOS_KEY = 'ct:logos:v1';
const LOGOS_TTL = 5 * 60 * 1000;

// --- Data ------------------------------------------------------------------
async function loadProjects() {
  const [cats, projs, clients] = await Promise.all([
    supabase.from('categories').select('id, sort_order'),
    supabase
      .from('projects')
      .select(
        'id, title, slug, summary, cover_url, banner_w, banner_h, category_id, client_id, sort_order'
      )
      .eq('is_published', true),
    supabase.from('clients').select('*'),
  ]);
  if (cats.error) throw cats.error;
  if (projs.error) throw projs.error;

  const catOrder = new Map(cats.data.map((c) => [c.id, c.sort_order ?? 0]));
  const clientById = new Map((clients.data || []).map((c) => [c.id, c]));
  return projs.data
    .filter((p) => p.slug)
    .map((p) => ({ ...p, client: p.client_id ? clientById.get(p.client_id) || null : null }))
    .sort(
      (a, b) =>
        (catOrder.get(a.category_id) ?? 999) - (catOrder.get(b.category_id) ?? 999) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        a.title.localeCompare(b.title)
    );
}

// --- Client grouping ---------------------------------------------------------
function groupByClient(projects) {
  const byClient = new Map();
  for (const p of projects) {
    if (!p.client_id) continue;
    if (!byClient.has(p.client_id)) byClient.set(p.client_id, []);
    byClient.get(p.client_id).push(p);
  }

  const emitted = new Set();
  const items = [];
  for (const p of projects) {
    const siblings = p.client_id ? byClient.get(p.client_id) : null;
    if (!siblings || siblings.length < 2) {
      items.push({ kind: 'project', project: p });
      continue;
    }
    if (emitted.has(p.client_id)) continue;
    emitted.add(p.client_id);
    items.push({
      kind: 'client',
      client: p.client,
      name: p.client?.card_title?.trim() || p.client?.name || 'Client',
      slug: slugify(p.client?.name) || p.client_id,
      projects: siblings,
    });
  }
  return items;
}

// --- Studio synopsis --------------------------------------------------------
function firstParagraphText(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const p = doc.querySelector('p');
  return (p ? p.textContent : doc.body.textContent).trim();
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function typeLoop(node, text) {
  const TYPE_MS = 110;
  const DELETE_MS = 55;
  const HOLD_FULL = 2000;
  const HOLD_EMPTY = 500;
  let count = 0;
  let deleting = false;

  const step = () => {
    node.textContent = text.slice(0, count);
    let delay;
    if (!deleting) {
      if (count < text.length) {
        count += 1;
        delay = TYPE_MS;
      } else {
        deleting = true;
        delay = HOLD_FULL;
      }
    } else if (count > 0) {
      count -= 1;
      delay = DELETE_MS;
    } else {
      deleting = false;
      delay = HOLD_EMPTY;
    }
    setTimeout(step, delay);
  };
  step();
}

// --- Client logo marquee (cached) ------------------------------------------
async function loadLogos() {
  try {
    const cached = JSON.parse(sessionStorage.getItem(LOGOS_KEY));
    if (isCacheFresh(cached, LOGOS_TTL) && Array.isArray(cached.logos)) {
      return cached.logos;
    }
  } catch {
    /* refetch */
  }

  const { data, error } = await supabase
    .from('partner_logos')
    .select('id, name, logo_url')
    .order('created_at');
  if (error) throw error;

  const logos = (data || []).filter((l) => l.logo_url);
  try {
    sessionStorage.setItem(LOGOS_KEY, JSON.stringify({ t: Date.now(), logos }));
  } catch {
    /* storage blocked */
  }
  return logos;
}

async function renderMarquee() {
  const section = qs('#logo-marquee');
  const track = qs('#marquee-track');
  if (!section || !track) return;

  const logos = await loadLogos();
  if (!logos.length) return;

  const item = (logo, isDuplicate) =>
    el(
      'li',
      { class: 'marquee__item', 'aria-hidden': isDuplicate ? 'true' : false },
      el('img', {
        src: logo.logo_url,
        alt: isDuplicate ? '' : logo.name || '',
        loading: 'lazy',
        width: 200,
        height: 200,
      })
    );

  track.replaceChildren(...logos.map((l) => item(l, false)), ...logos.map((l) => item(l, true)));
  track.style.setProperty('--marquee-duration', `${Math.max(18, logos.length * 4)}s`);
  section.hidden = false;
}

async function renderIntro() {
  const section = qs('#home-intro');
  if (!section) return;
  const values = await getSiteContent();
  if (!values) return;

  const headline = (values.home_headline || '').trim() || 'CTRL+T';
  const body = (values.home_intro || '').trim() || firstParagraphText(values.about_body);

  const titleEl = qs('#home-intro-title');
  const typeEl = qs('#home-intro-type');
  titleEl.setAttribute('aria-label', headline);
  if (prefersReducedMotion()) {
    typeEl.textContent = headline;
  } else {
    typeLoop(typeEl, headline);
  }
  const bodyEl = qs('#home-intro-body');
  bodyEl.textContent = body;
  bodyEl.hidden = !body;
  section.hidden = false;
}

// --- Render ----------------------------------------------------------------
function clientCardMedia(group) {
  const own = group.client;
  if (own?.cover_url) {
    return { cover_url: own.cover_url, banner_w: own.cover_w, banner_h: own.cover_h };
  }
  if (own?.banner_url) {
    return { cover_url: own.banner_url, banner_w: own.banner_w, banner_h: own.banner_h };
  }
  return group.projects.find((p) => p.cover_url) || group.projects[0];
}

function clientCard(group, { eager, priority }) {
  const lead = clientCardMedia(group);
  const picture = pictureFor(lead.cover_url, lead.banner_w, lead.banner_h, {
    alt: '',
    sizes: CARD_SIZES,
    loading: eager ? 'eager' : 'lazy',
    priority,
  });
  picture.classList.add('project-card__picture');

  const count = group.projects.length;
  return el(
    'a',
    {
      class: 'project-card project-card--client reveal',
      href: clientHref(group.slug),
    },
    el(
      'div',
      { class: 'project-card__frame' },
      picture,
      el('span', { class: 'project-card__count', 'aria-hidden': 'true' }, `${count} projects`)
    ),
    el(
      'div',
      { class: 'project-card__text' },
      el('h2', { class: 'project-card__title' }, group.name),
      el(
        'p',
        { class: 'project-card__summary' },
        group.client?.description?.trim() ||
          `${count} projects · ${group.projects.map((p) => p.title).join(', ')}`
      )
    )
  );
}

function render(projects) {
  const grid = qs('#project-grid');
  if (!grid) return;
  grid.setAttribute('aria-busy', 'false');
  if (!projects.length) {
    grid.replaceChildren(el('p', { class: 'pane__msg' }, 'No published work yet.'));
    return;
  }
  const items = groupByClient(projects);
  const cards = items.map((item, i) => {
    const opts = { eager: i < 4, priority: i === 0 };
    const card = item.kind === 'client' ? clientCard(item, opts) : projectCard(item.project, opts);
    card.style.setProperty('--stagger', `${Math.min(i, 6) * 55}ms`);
    return card;
  });
  grid.replaceChildren(...cards);
  revealOnScroll(qsa('.project-card', grid));
}

// --- Boot ----------------------------------------------------------------
(async () => {
  const grid = qs('#project-grid');
  if (grid) grid.replaceChildren(...cardSkeletons());
  const introReady = renderIntro().catch((err) => console.error('[home] synopsis failed:', err));
  const marqueeReady = renderMarquee().catch((err) => console.error('[home] logo marquee failed:', err));
  try {
    render(await loadProjects());
    await Promise.all([introReady, marqueeReady]);
    restoreWorkPosition();
  } catch (err) {
    console.error('[home] could not load projects:', err);
    if (grid) {
      grid.setAttribute('aria-busy', 'false');
      grid.replaceChildren(el('p', { class: 'pane__msg' }, 'Work couldn’t load. Please refresh.'));
    }
  }
})();