// home.js — positioning hero, curated 3-column selected work grid,
// capabilities & 4-step assistive process, proof metrics, marquee, and closing CTA.

import { qs, qsa, el, revealOnScroll, slugify, clientHref } from './util.js';
import { supabase } from './supabase.js';
import { getSiteContent, isCacheFresh } from './shell.js';
import { restoreWorkPosition } from './work-navigation.js';
import { pictureFor } from './image.js';
import { CARD_SIZES, projectCard, cardSkeletons } from './project-card.js';

const LOGOS_KEY = 'ct:logos:v1';
const LOGOS_TTL = 5 * 60 * 1000;

const DEFAULT_HEADLINE =
  'Brand identity and visual systems built to make companies unmistakable.';
const DEFAULT_INTRO =
  'Control Tee Studios partners with founders and marketing teams in Nairobi and beyond to turn complex businesses into clear, high-trust brands.';

const DEFAULT_PROCESS = [
  {
    title: 'Structured Discovery',
    body: 'Bring us a rough idea or an incomplete brief—we audit your market, define your audience, and map out the exact scope.',
  },
  {
    title: 'Strategic Direction',
    body: 'We lock in your positioning, brand architecture, and visual territory before any design production begins.',
  },
  {
    title: 'Visual System & Rollout',
    body: 'We build the identity, typography, colour rules, motion behaviour, and real-world applications your team uses daily.',
  },
  {
    title: 'Guidelines & Handover',
    body: 'You receive production-ready asset libraries and clear documentation on schedule, so internal teams can execute without friction.',
  },
];

let allProjects = [];
let activeCategories = [];
let selectedCategory = 'all';
let showAllArchive = false;

// --- Data ------------------------------------------------------------------
async function loadProjects() {
  const [cats, projsRes, clients] = await Promise.all([
    supabase.from('categories').select('id, name, slug, sort_order').order('sort_order'),
    supabase
      .from('projects')
      .select(
        'id, title, slug, summary, cover_url, banner_w, banner_h, category_id, client_id, sort_order, is_featured'
      )
      .eq('is_published', true),
    supabase.from('clients').select('*'),
  ]);

  if (cats.error) throw cats.error;

  let projectRows = projsRes.data;
  if (projsRes.error) {
    // Graceful fallback if sql/010 has not run yet
    const fallback = await supabase
      .from('projects')
      .select(
        'id, title, slug, summary, cover_url, banner_w, banner_h, category_id, client_id, sort_order'
      )
      .eq('is_published', true);
    if (fallback.error) throw fallback.error;
    projectRows = fallback.data;
  }

  const catMap = new Map(cats.data.map((c) => [c.id, c]));
  const clientById = new Map((clients.data || []).map((c) => [c.id, c]));

  const sorted = projectRows
    .filter((p) => p.slug)
    .map((p) => {
      const cat = catMap.get(p.category_id) || null;
      return {
        ...p,
        is_featured: Boolean(p.is_featured),
        category: cat,
        client: p.client_id ? clientById.get(p.client_id) || null : null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.is_featured) - Number(a.is_featured) ||
        (a.category?.sort_order ?? 999) - (b.category?.sort_order ?? 999) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        a.title.localeCompare(b.title)
    );

  const usedCatIds = new Set(sorted.map((p) => p.category_id));
  const populatedCats = cats.data.filter((c) => usedCatIds.has(c.id));

  return { projects: sorted, categories: populatedCats };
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
      items.push({
        kind: 'project',
        project: p,
        isFeatured: Boolean(p.is_featured),
      });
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
      isFeatured: siblings.some((sib) => sib.is_featured),
    });
  }
  return items;
}

// --- Hero Positioning ------------------------------------------------------
function firstParagraphText(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const p = doc.querySelector('p');
  return (p ? p.textContent : doc.body.textContent).trim();
}

function renderIntro(values = {}) {
  const section = qs('#home-intro');
  if (!section) return;

  const headline = (values.home_headline || '').trim() || DEFAULT_HEADLINE;
  const body =
    (values.home_intro || '').trim() ||
    firstParagraphText(values.about_body) ||
    DEFAULT_INTRO;

  const titleEl = qs('#home-intro-title');
  if (titleEl) {
    titleEl.textContent = headline;
  }

  const bodyEl = qs('#home-intro-body');
  if (bodyEl) {
    bodyEl.textContent = body;
    bodyEl.hidden = !body;
  }

  section.hidden = false;
}

// --- Discipline Filter Bar -------------------------------------------------
function renderFilterBar() {
  const bar = qs('#work-filter');
  if (!bar) return;

  if (activeCategories.length < 2) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  const options = [{ slug: 'all', name: 'Featured' }, ...activeCategories];
  bar.replaceChildren(
    ...options.map((cat) => {
      const active = selectedCategory === cat.slug;
      const btn = el(
        'button',
        {
          type: 'button',
          role: 'tab',
          class: active ? 'work-filter__btn is-active' : 'work-filter__btn',
          'aria-selected': String(active),
        },
        cat.name
      );
      btn.addEventListener('click', () => {
        if (selectedCategory === cat.slug) return;
        selectedCategory = cat.slug;
        showAllArchive = false;
        const url = new URL(window.location.href);
        if (cat.slug === 'all') url.searchParams.delete('cat');
        else url.searchParams.set('cat', cat.slug);
        window.history.replaceState({}, '', url);
        renderFilterBar();
        renderGrid();
      });
      return btn;
    })
  );
}

// --- Card Renderers --------------------------------------------------------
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

function clientCard(group, { eager, priority, showDiscipline }) {
  const lead = clientCardMedia(group);
  const picture = pictureFor(lead.cover_url, lead.banner_w, lead.banner_h, {
    alt: '',
    sizes: CARD_SIZES,
    loading: eager ? 'eager' : 'lazy',
    priority,
  });
  picture.classList.add('project-card__picture');

  const count = group.projects.length;
  const catNames = [...new Set(group.projects.map((p) => p.category?.name).filter(Boolean))];
  const discipline = showDiscipline && catNames.length === 1 ? catNames[0] : 'Brand System';
  const eyebrowText = `${discipline} · ${count} projects`;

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
      el('span', { class: 'project-card__eyebrow' }, eyebrowText),
      el(
        'div',
        { class: 'project-card__title-row' },
        el('h2', { class: 'project-card__title' }, group.name),
        el('span', { class: 'project-card__arrow', 'aria-hidden': 'true' }, '↗')
      ),
      el(
        'p',
        { class: 'project-card__summary' },
        group.client?.description?.trim() || group.projects.map((p) => p.title).join(', ')
      )
    )
  );
}

function renderGrid() {
  const grid = qs('#project-grid');
  const archiveBar = qs('#work-archive-bar');
  if (!grid) return;
  grid.setAttribute('aria-busy', 'false');

  const filtered =
    selectedCategory === 'all'
      ? allProjects
      : allProjects.filter((p) => p.category?.slug === selectedCategory);

  if (!filtered.length) {
    grid.replaceChildren(el('p', { class: 'pane__msg' }, 'No published work in this category yet.'));
    if (archiveBar) archiveBar.hidden = true;
    return;
  }

  const allGrouped = groupByClient(filtered);
  const featuredItems = allGrouped.filter((item) => item.isFeatured);
  const hasCuratedSubset =
    selectedCategory === 'all' &&
    featuredItems.length > 0 &&
    featuredItems.length < allGrouped.length;

  const visibleItems =
    hasCuratedSubset && !showAllArchive ? featuredItems : allGrouped;

  const showDiscipline = selectedCategory === 'all';
  const cards = visibleItems.map((item, i) => {
    const eager = i < 6;
    const priority = i === 0;
    const card =
      item.kind === 'client'
        ? clientCard(item, { eager, priority, showDiscipline })
        : projectCard(item.project, {
            eager,
            priority,
            category: showDiscipline ? item.project.category?.name || null : null,
            clientName: item.project.client?.name || null,
          });
    card.style.setProperty('--stagger', `${Math.min(i, 6) * 55}ms`);
    return card;
  });

  grid.replaceChildren(...cards);
  revealOnScroll(qsa('.project-card', grid));

  if (archiveBar) {
    if (!hasCuratedSubset) {
      archiveBar.hidden = true;
      archiveBar.replaceChildren();
    } else {
      const toggleBtn = el(
        'button',
        { type: 'button', class: 'work-archive-btn' },
        showAllArchive
          ? `Show featured work (${featuredItems.length})`
          : `View all ${allGrouped.length} projects & clients →`
      );
      toggleBtn.addEventListener('click', () => {
        showAllArchive = !showAllArchive;
        renderGrid();
      });
      archiveBar.replaceChildren(toggleBtn);
      archiveBar.hidden = false;
    }
  }
}

// --- Capabilities & Assistive Delivery Process ---------------------------
function parseProcessSteps(raw) {
  const lines = (raw || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return DEFAULT_PROCESS;
  return lines.slice(0, 4).map((line, i) => {
    const [titlePart, ...rest] = line.split('|');
    return {
      title: (titlePart || `Step ${i + 1}`).trim(),
      body: rest.join('|').trim() || '',
    };
  });
}

function renderCapabilities(values = {}) {
  const section = qs('#home-capabilities');
  if (!section) return;

  const stratTitle =
    (values.pillar_strategy_title || '').trim() || 'Brand Strategy & Positioning';
  const stratBody =
    (values.pillar_strategy_body || '').trim() ||
    'Even when an idea is still half-formed, we bring structure to the table—defining positioning, brand architecture, audience clarity, and verbal direction so decisions become obvious.';

  const sysTitle =
    (values.pillar_systems_title || '').trim() || 'Visual Systems & Rollout';
  const sysBody =
    (values.pillar_systems_body || '').trim() ||
    'We design complete visual identities, typography and colour hierarchies, motion behaviour, and real-world campaign kits built to hold together across every touchpoint.';

  const steps = parseProcessSteps(values.process_steps);

  section.replaceChildren(
    el('p', { class: 'home-section-eyebrow' }, 'Capabilities & Process'),
    el(
      'h2',
      { class: 'home-section-heading' },
      'Structured thinking from rough idea to reliable handover.'
    ),
    el(
      'div',
      { class: 'capabilities-grid' },
      el(
        'article',
        { class: 'capability-card reveal' },
        el('span', { class: 'capability-card__num' }, '01 · STRATEGY'),
        el('h3', { class: 'capability-card__title' }, stratTitle),
        el('p', { class: 'capability-card__body' }, stratBody)
      ),
      el(
        'article',
        { class: 'capability-card reveal' },
        el('span', { class: 'capability-card__num' }, '02 · SYSTEMS'),
        el('h3', { class: 'capability-card__title' }, sysTitle),
        el('p', { class: 'capability-card__body' }, sysBody)
      )
    ),
    el(
      'div',
      { class: 'process-strip' },
      el('p', { class: 'home-section-eyebrow' }, 'How We Deliver'),
      el(
        'div',
        { class: 'process-grid' },
        ...steps.map((step, idx) =>
          el(
            'div',
            { class: 'process-step reveal' },
            el('span', { class: 'process-step__num' }, `0${idx + 1}`),
            el('h3', { class: 'process-step__title' }, step.title),
            step.body ? el('p', { class: 'process-step__body' }, step.body) : null
          )
        )
      )
    )
  );

  section.hidden = false;
  revealOnScroll(qsa('.reveal', section));
}

// --- Proof Metrics & Testimonials (Hidden until populated in Admin) --------
function renderProof(values = {}) {
  const section = qs('#home-proof');
  if (!section) return;

  const stats = [
    { value: values.stat_1_value, label: values.stat_1_label },
    { value: values.stat_2_value, label: values.stat_2_label },
    { value: values.stat_3_value, label: values.stat_3_label },
  ]
    .map((s) => ({ value: (s.value || '').trim(), label: (s.label || '').trim() }))
    .filter((s) => s.value && s.label);

  const quotes = [
    { quote: values.testimonial_1_quote, author: values.testimonial_1_author },
    { quote: values.testimonial_2_quote, author: values.testimonial_2_author },
  ]
    .map((q) => ({ quote: (q.quote || '').trim(), author: (q.author || '').trim() }))
    .filter((q) => q.quote);

  if (!stats.length && !quotes.length) {
    section.hidden = true;
    return;
  }

  const children = [el('p', { class: 'home-section-eyebrow' }, 'Track Record')];

  if (stats.length) {
    children.push(
      el(
        'div',
        { class: 'proof-stats' },
        ...stats.map((s) =>
          el(
            'div',
            { class: 'proof-stat reveal' },
            el('p', { class: 'proof-stat__value' }, s.value),
            el('p', { class: 'proof-stat__label' }, s.label)
          )
        )
      )
    );
  }

  if (quotes.length) {
    children.push(
      el(
        'div',
        { class: 'proof-quotes' },
        ...quotes.map((q) =>
          el(
            'blockquote',
            { class: 'proof-quote reveal' },
            el('p', { class: 'proof-quote__text' }, `“${q.quote}”`),
            q.author ? el('footer', { class: 'proof-quote__author' }, `— ${q.author}`) : null
          )
        )
      )
    );
  }

  section.replaceChildren(...children);
  section.hidden = false;
  revealOnScroll(qsa('.reveal', section));
}

// --- Client Logo Marquee ---------------------------------------------------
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

// --- Closing Conversion Band -----------------------------------------------
function renderClosingBand() {
  const section = qs('#home-closing');
  if (!section) return;

  section.replaceChildren(
    el(
      'div',
      { class: 'home-closing__copy' },
      el('h2', { class: 'home-closing__title' }, 'Have a brand, rebrand, or campaign in mind?'),
      el(
        'p',
        { class: 'home-closing__body' },
        'You do not need a finished brief to start. Share where your organization is right now and we will map out a clear path forward within 24 hours.'
      )
    ),
    el(
      'div',
      { class: 'home-closing__actions' },
      el(
        'a',
        { class: 'home-intro__cta', href: '/contact' },
        'Start a project ',
        el('span', { 'aria-hidden': 'true' }, '↗')
      ),
      el(
        'a',
        { class: 'home-intro__more', href: '/about' },
        'Explore the studio ',
        el('span', { 'aria-hidden': 'true' }, '→')
      )
    )
  );
}

// --- Boot ------------------------------------------------------------------
(async () => {
  const grid = qs('#project-grid');
  if (grid) grid.replaceChildren(...cardSkeletons());
  renderClosingBand();

  const contentReady = getSiteContent()
    .then((values) => {
      renderIntro(values);
      renderCapabilities(values);
      renderProof(values);
    })
    .catch((err) => {
      console.error('[home] site content failed, using defaults:', err);
      renderIntro({});
      renderCapabilities({});
    });

  const marqueeReady = renderMarquee().catch((err) =>
    console.error('[home] logo marquee failed:', err)
  );

  try {
    const { projects, categories } = await loadProjects();
    allProjects = projects;
    activeCategories = categories;

    const initialCat = new URLSearchParams(window.location.search).get('cat');
    if (initialCat && categories.some((c) => c.slug === initialCat)) {
      selectedCategory = initialCat;
    }

    renderFilterBar();
    renderGrid();
    await Promise.all([contentReady, marqueeReady]);
    restoreWorkPosition();
  } catch (err) {
    console.error('[home] could not load projects:', err);
    if (grid) {
      grid.setAttribute('aria-busy', 'false');
      grid.replaceChildren(el('p', { class: 'pane__msg' }, 'Work couldn’t load. Please refresh.'));
    }
  }
})();