// project.js — structured 4-part case study narrative (Challenge, Idea, System,
// Outcome), three media renderers (gallery | deck | reel), conversion prompt,
// and sequential Next Project wayfinding.

import { qs, qsa, el, revealOnScroll, routeSlugs, slugify, projectHref, clientHref } from './util.js';
import { supabase } from './supabase.js';
import { backToWorkLink, restoreWorkPosition } from './work-navigation.js';
import { pictureFor } from './image.js';
import { openLightbox } from './lightbox.js';

const container = qs('#project-container') || qs('#pane');

function projectSkeleton() {
  container.replaceChildren(
    el(
      'div',
      { class: 'project', 'aria-busy': 'true' },
      el(
        'div',
        { class: 'project__meta' },
        el('div', { class: 'skeleton skeleton--line', 'aria-hidden': 'true' }),
        el('div', { class: 'skeleton skeleton--title', 'aria-hidden': 'true' }),
        el('div', { class: 'skeleton skeleton--line', 'aria-hidden': 'true' })
      ),
      el(
        'div',
        { class: 'project__media-col' },
        el('div', { class: 'skeleton skeleton--banner', 'aria-hidden': 'true' })
      )
    )
  );
}

function notFound(heading, message) {
  container.replaceChildren(
    el(
      'div',
      { class: 'project__empty' },
      el('h1', {}, heading),
      el('p', {}, message),
      backToWorkLink()
    )
  );
}

function renderBreadcrumbs(project) {
  const parts = [el('a', { href: '/#work-heading' }, 'Work')];

  if (project.categories?.name && project.categories?.slug) {
    parts.push(el('span', { 'aria-hidden': 'true' }, '/'));
    parts.push(
      el(
        'a',
        { href: `/?cat=${encodeURIComponent(project.categories.slug)}#work-heading` },
        project.categories.name
      )
    );
  }

  if (project.clients?.name) {
    const clientSlug = slugify(project.clients.name) || String(project.client_id);
    parts.push(el('span', { 'aria-hidden': 'true' }, '/'));
    parts.push(el('a', { href: clientHref(clientSlug) }, project.clients.name));
  }

  return el('nav', { class: 'project__crumb', 'aria-label': 'Breadcrumb' }, ...parts);
}

function renderNarrative(raw) {
  const text = (raw || '').trim();
  if (!text) return null;

  const headingRe = /^##\s+(Challenge|Idea|Strategic Idea|System|Visual System|Outcome)\s*$/gim;
  const matches = [...text.matchAll(headingRe)];

  if (!matches.length) {
    return el(
      'div',
      { class: 'project__description' },
      ...text.split(/\n{2,}/).map((para) => el('p', {}, para))
    );
  }

  const labelMap = {
    challenge: '01 · Challenge',
    idea: '02 · Strategic Idea',
    'strategic idea': '02 · Strategic Idea',
    system: '03 · Visual System',
    'visual system': '03 · Visual System',
    outcome: '04 · Outcome',
  };

  const blocks = [];
  for (let i = 0; i < matches.length; i++) {
    const rawKey = matches[i][1].toLowerCase();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    if (!body) continue;

    blocks.push(
      el(
        'section',
        { class: 'narrative-block' },
        el('span', { class: 'narrative-block__label' }, labelMap[rawKey] || matches[i][1]),
        el(
          'div',
          { class: 'narrative-block__body' },
          ...body.split(/\n{2,}/).map((para) => el('p', {}, para))
        )
      )
    );
  }

  return blocks.length ? el('div', { class: 'project__narrative' }, ...blocks) : null;
}

function inquiryHrefForProject(project) {
  const params = new URLSearchParams();
  if (project.title) params.set('ref', project.title);
  if (project.categories?.name) params.set('service', project.categories.name);
  const qsStr = params.toString();
  return qsStr ? `/contact?${qsStr}` : '/contact';
}

function renderMeta(project) {
  const facts = [
    el('div', {}, el('dt', {}, 'Client'), el('dd', {}, project.clients?.name || 'Independent')),
  ];
  if (project.date_made) {
    facts.push(el('div', {}, el('dt', {}, 'Year'), el('dd', {}, project.date_made)));
  }
  if (project.categories?.name) {
    facts.push(el('div', {}, el('dt', {}, 'Discipline'), el('dd', {}, project.categories.name)));
  }

  return el(
    'div',
    { class: 'project__meta' },
    renderBreadcrumbs(project),
    project.clients?.name ? el('p', { class: 'project__client' }, project.clients.name) : null,
    el('h1', { class: 'project__title' }, project.title),
    el('dl', { class: 'project__facts' }, ...facts),
    project.services?.length
      ? el(
          'ul',
          { class: 'project__services' },
          ...project.services.map((s) => el('li', {}, s))
        )
      : null,
    renderNarrative(project.description),
    el(
      'a',
      { class: 'project__meta-cta', href: inquiryHrefForProject(project) },
      'Start a similar project ',
      el('span', { 'aria-hidden': 'true' }, '↗')
    )
  );
}

// --- Video -------------------------------------------------------------------
const VIDEO_MAX_VH = 78;

function sizeVideo(figure, video, m) {
  if (!m.width || !m.height) return;
  video.style.aspectRatio = `${m.width} / ${m.height}`;
  figure.style.setProperty('--video-max', `calc(${VIDEO_MAX_VH}vh * ${m.width} / ${m.height})`);
}

function videoFigure(m, { eager = false } = {}) {
  const video = el('video', {
    src: m.media_url,
    controls: true,
    playsinline: true,
    preload: eager ? 'metadata' : 'none',
    'aria-label': m.alt || false,
  });
  const figure = el(
    'figure',
    { class: 'media-video reveal' },
    video,
    m.caption ? el('figcaption', { class: 'media-video__caption' }, m.caption) : null
  );
  sizeVideo(figure, video, m);
  return figure;
}

// --- Mode: gallery -----------------------------------------------------------
function renderGallery(media, title) {
  const wrap = el('div', { class: 'gallery' });
  const images = media.filter((m) => m.kind !== 'video');
  const lightboxItems = images.map((m, i) => ({
    src: m.media_url,
    alt: m.alt || `${title}, image ${i + 1} of ${images.length}`,
    caption: m.caption,
  }));

  let imageIndex = 0;
  media.forEach((m, i) => {
    if (m.kind === 'video') {
      wrap.append(videoFigure(m, { eager: i < 2 }));
      return;
    }
    const position = imageIndex++;
    const picture = pictureFor(m.media_url, m.width, m.height, {
      alt: m.alt || `${title}, image ${position + 1} of ${images.length}`,
      sizes: '(max-width: 700px) 90vw, 45vw',
      loading: i < 2 ? 'eager' : 'lazy',
    });
    const button = el('button', { class: 'gallery__item reveal', type: 'button' }, picture);
    button.addEventListener('click', () => openLightbox(lightboxItems, position, button));
    wrap.append(button);
  });

  return wrap;
}

// --- Mode: deck --------------------------------------------------------------
function renderDeck(media, title) {
  const wrap = el('div', { class: 'deck' });
  media.forEach((m, i) => {
    if (m.kind === 'video') {
      const figure = videoFigure(m, { eager: i < 2 });
      figure.classList.add('deck__item');
      wrap.append(figure);
      return;
    }
    const mediaEl = pictureFor(m.media_url, m.width, m.height, {
      alt: m.alt || `${title}, slide ${i + 1} of ${media.length}`,
      sizes: '(max-width: 1100px) 100vw, 70vw',
      loading: i < 2 ? 'eager' : 'lazy',
    });
    const figure = el('figure', { class: 'deck__item reveal' }, mediaEl);
    wrap.append(figure);
  });
  return wrap;
}

// --- Mode: reel --------------------------------------------------------------
function renderReel(media, project) {
  const videoRow = media.find((m) => m.kind === 'video');
  if (!videoRow) {
    return el('div', { class: 'reel' }, el('p', { class: 'pane__msg' }, 'Video coming soon.'));
  }
  const video = el('video', {
    src: videoRow.media_url,
    poster: project.cover_url || false,
    controls: true,
    playsinline: true,
    preload: 'metadata',
    'aria-label': videoRow.alt || false,
  });
  const figure = el(
    'figure',
    { class: 'reel' },
    video,
    videoRow.caption ? el('figcaption', { class: 'media-video__caption' }, videoRow.caption) : null
  );
  sizeVideo(figure, video, videoRow);
  return figure;
}

// --- Conversion Band & Next Project Wayfinding -------------------------------
function renderProjectCtaBand(project) {
  return el(
    'aside',
    { class: 'project-cta-band reveal' },
    el(
      'div',
      {},
      el('h2', { class: 'project-cta-band__title' }, 'Building a brand or campaign like this?'),
      el(
        'p',
        { class: 'project-cta-band__body' },
        'Bring us a rough idea or an active brief—we will help structure the strategy, build the visual system, and deliver on schedule.'
      )
    ),
    el(
      'a',
      { class: 'project-cta-band__btn', href: inquiryHrefForProject(project) },
      'Start a project ',
      el('span', { 'aria-hidden': 'true' }, '↗')
    )
  );
}

async function renderNextProject(currentProject) {
  const [cats, projs] = await Promise.all([
    supabase.from('categories').select('id, name, sort_order'),
    supabase
      .from('projects')
      .select('id, title, slug, category_id, sort_order, categories(name)')
      .eq('is_published', true),
  ]);
  if (cats.error || projs.error || !projs.data?.length) return null;

  const catOrder = new Map((cats.data || []).map((c) => [c.id, c.sort_order ?? 0]));
  const ordered = projs.data
    .filter((p) => p.slug)
    .sort(
      (a, b) =>
        (catOrder.get(a.category_id) ?? 999) - (catOrder.get(b.category_id) ?? 999) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
        a.title.localeCompare(b.title)
    );

  if (ordered.length < 2) return null;
  const idx = ordered.findIndex((p) => p.slug === currentProject.slug);
  if (idx === -1) return null;
  const next = ordered[(idx + 1) % ordered.length];

  const label = next.categories?.name
    ? `Next case study · ${next.categories.name}`
    : 'Next case study';

  return el(
    'a',
    { class: 'project-next reveal', href: projectHref(next.slug) },
    el(
      'div',
      {},
      el('span', { class: 'project-next__eyebrow' }, label),
      el('span', { class: 'project-next__title' }, next.title)
    ),
    el('span', { class: 'project-next__arrow', 'aria-hidden': 'true' }, '→')
  );
}

// --- Boot --------------------------------------------------------------------
async function loadProject() {
  const slug = routeSlugs().project;
  if (!slug) {
    notFound('Project not found', 'That link is missing a project. Head back to the work to pick one.');
    return;
  }

  const { data: project, error } = await supabase
    .from('projects')
    .select('*, categories(id, name, slug), clients(name)')
    .eq('slug', slug)
    .single();

  if (error || !project) {
    notFound('Project not found', 'We couldn’t find that project. It may have been moved or removed.');
    return;
  }

  document.title = `${project.title} · Control Tee Studios`;

  const [{ data: media, error: mediaError }, nextCard] = await Promise.all([
    supabase
      .from('project_media')
      .select('media_url, width, height, alt, caption, kind, sort_order')
      .eq('project_id', project.id)
      .order('sort_order'),
    renderNextProject(project).catch(() => null),
  ]);

  if (mediaError) console.error('[project] gallery failed to load:', mediaError);

  const mediaList = media || [];
  let mediaEl;
  if (project.layout === 'deck') mediaEl = renderDeck(mediaList, project.title);
  else if (project.layout === 'reel') mediaEl = renderReel(mediaList, project);
  else mediaEl = renderGallery(mediaList, project.title);

  const rightCol = el(
    'div',
    { class: 'project__media-col' },
    mediaEl,
    renderProjectCtaBand(project),
    nextCard
  );

  container.replaceChildren(el('div', { class: 'project' }, renderMeta(project), rightCol));
  revealOnScroll(qsa('.reveal', container));
  restoreWorkPosition();
}

projectSkeleton();
loadProject().catch((err) => {
  console.error('[project] failed to load:', err);
  notFound('Something went wrong', 'This project didn’t load properly. Please refresh, or head back to the work.');
});