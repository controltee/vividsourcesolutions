// client.js — renders all published case studies for a repeat client.

import { qs, qsa, el, revealOnScroll, routeSlugs, slugify } from './util.js';
import { supabase } from './supabase.js';
import { backToWorkLink, restoreWorkPosition } from './work-navigation.js';
import { pictureFor } from './image.js';
import { CARD_SIZES, projectCard, cardSkeletons } from './project-card.js';

const container = qs('#client-container') || qs('#pane');

function renderSkeleton() {
  container.replaceChildren(
    el(
      'div',
      { class: 'client-head', 'aria-busy': 'true' },
      el('div', { class: 'skeleton skeleton--line' }),
      el('div', { class: 'skeleton skeleton--title' })
    ),
    el('div', { class: 'project-grid' }, ...cardSkeletons(3))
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

async function loadClient() {
  const slug = routeSlugs().client;
  if (!slug) {
    notFound('Client not found', 'That link is missing a client. Head back to the work to pick one.');
    return;
  }

  const { data: clients, error: clientError } = await supabase.from('clients').select('*');
  if (clientError) throw clientError;

  const client = (clients || []).find(
    (c) => slugify(c.name) === slug || String(c.id) === slug
  );

  if (!client) {
    notFound('Client not found', 'We couldn’t find that client archive. It may have been moved.');
    return;
  }

  document.title = `${client.name} · Control Tee Studios`;

  const { data: projects, error: projError } = await supabase
    .from('projects')
    .select(
      'id, title, slug, summary, cover_url, banner_w, banner_h, category_id, client_id, sort_order, categories(name)'
    )
    .eq('client_id', client.id)
    .eq('is_published', true)
    .order('sort_order')
    .order('title');

  if (projError) throw projError;

  const list = (projects || []).filter((p) => p.slug);
  const bannerUrl = client.banner_url || client.cover_url;
  const bannerW = client.banner_url ? client.banner_w : client.cover_w;
  const bannerH = client.banner_url ? client.banner_h : client.cover_h;

  const bannerEl = bannerUrl
    ? pictureFor(bannerUrl, bannerW, bannerH, {
        alt: `${client.name} brand showcase`,
        sizes: '(max-width: 900px) 100vw, 75vw',
        loading: 'eager',
        priority: true,
      })
    : null;
  if (bannerEl) bannerEl.classList.add('client-head__banner');

  const countLabel = `${list.length} ${list.length === 1 ? 'project' : 'projects'}`;

  const header = el(
    'header',
    { class: 'client-head' },
    el(
      'nav',
      { class: 'client-head__crumb', 'aria-label': 'Breadcrumb' },
      el('a', { href: '/#work-heading' }, 'Work'),
      el('span', { 'aria-hidden': 'true' }, '/'),
      el('span', {}, client.name)
    ),
    bannerEl,
    el('p', { class: 'client-head__eyebrow' }, 'Client Archive'),
    el('h1', { class: 'client-head__title' }, client.name),
    el('p', { class: 'client-head__count' }, countLabel),
    client.description?.trim()
      ? el('p', { class: 'client-head__summary' }, client.description.trim())
      : null
  );

  if (!list.length) {
    container.replaceChildren(
      header,
      el('p', { class: 'pane__msg' }, 'No published projects for this client yet.')
    );
    return;
  }

  const cards = list.map((project, i) => {
    const card = projectCard(project, {
      eager: i < 6,
      priority: i === 0 && !bannerUrl,
      category: project.categories?.name || null,
      sizes: CARD_SIZES,
    });
    card.style.setProperty('--stagger', `${Math.min(i, 6) * 45}ms`);
    return card;
  });

  const grid = el('div', { class: 'project-grid' }, ...cards);
  container.replaceChildren(header, grid);
  revealOnScroll(qsa('.project-card', grid));
  restoreWorkPosition();
}

renderSkeleton();
loadClient().catch((err) => {
  console.error('[client] failed to load:', err);
  notFound('Something went wrong', 'This client page didn’t load properly. Please refresh.');
});