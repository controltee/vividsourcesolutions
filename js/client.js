// client.js — one client's body of work, with breadcrumb wayfinding and
// category eyebrows on multi-discipline client portfolios.

import { qs, qsa, el, revealOnScroll, slugify, routeSlugs } from './util.js';
import { supabase } from './supabase.js';
import { backToWorkLink, restoreWorkPosition } from './work-navigation.js';
import { pictureFor } from './image.js';
import { projectCard, cardSkeletons } from './project-card.js';

const pane = qs('#pane');

function notFound(heading, message) {
  document.title = `${heading} · Control Tee`;
  pane.replaceChildren(
    el(
      'div',
      { class: 'client-head' },
      backToWorkLink({ class: 'client-head__back' }),
      el('h1', { class: 'client-head__title' }, heading),
      el('p', { class: 'client-head__count' }, message)
    )
  );
}

function skeleton() {
  pane.replaceChildren(
    el(
      'div',
      { class: 'client-head', 'aria-busy': 'true' },
      el('div', { class: 'skeleton skeleton--title', 'aria-hidden': 'true' }),
      el('div', { class: 'skeleton skeleton--line', 'aria-hidden': 'true' })
    ),
    el('div', { class: 'project-grid' }, ...cardSkeletons(3))
  );
}

async function resolveClient(key) {
  const { data, error } = await supabase.from('clients').select('*');
  if (error) throw error;
  return (data || []).find((c) => slugify(c.name) === key || String(c.id) === key) || null;
}

async function load() {
  const key = routeSlugs().client;
  if (!key) {
    notFound('Client not found', 'That link is missing a client. Head back to the work to pick one.');
    return;
  }

  const client = await resolveClient(key);
  if (!client) {
    notFound('Client not found', 'We couldn’t find that client. They may have been renamed or removed.');
    return;
  }

  const [cats, projs] = await Promise.all([
    supabase.from('categories').select('id, name, sort_order'),
    supabase.from('projects').select('*').eq('is_published', true).eq('client_id', client.id),
  ]);
  if (projs.error) throw projs.error;

  const catMap = new Map((cats.data || []).map((c) => [c.id, c]));

  const byClientOrder = (a, b) => {
    const ao = a.client_sort_order;
    const bo = b.client_sort_order;
    if (ao != null && bo != null) return ao - bo;
    if (ao != null) return -1;
    if (bo != null) return 1;
    return (
      (catMap.get(a.category_id)?.sort_order ?? 999) - (catMap.get(b.category_id)?.sort_order ?? 999) ||
      (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
      a.title.localeCompare(b.title)
    );
  };

  const projects = (projs.data || []).filter((p) => p.slug).sort(byClientOrder);
  const heading = client.card_title?.trim() || client.name;
  document.title = `${client.name} · Control Tee`;

  let banner = null;
  if (client.banner_url) {
    banner = pictureFor(client.banner_url, client.banner_w, client.banner_h, {
      alt: '',
      sizes: '(max-width: 1100px) 100vw, 70vw',
      loading: 'eager',
      priority: true,
    });
    banner.classList.add('client-head__banner');
  }

  const crumb = el(
    'nav',
    { class: 'client-head__crumb', 'aria-label': 'Breadcrumb' },
    el('a', { href: '/#work-heading' }, 'Work'),
    el('span', { 'aria-hidden': 'true' }, '/'),
    el('span', {}, 'Clients')
  );

  const head = el(
    'header',
    { class: 'client-head' },
    crumb,
    banner,
    el('p', { class: 'client-head__eyebrow' }, 'Client'),
    el('h1', { class: 'client-head__title' }, heading),
    client.description?.trim()
      ? el('p', { class: 'client-head__summary' }, client.description.trim())
      : null,
    el(
      'p',
      { class: 'client-head__count' },
      projects.length === 1 ? '1 project' : `${projects.length} projects`
    )
  );

  const grid = projects.length
    ? el(
        'div',
        { class: 'project-grid' },
        ...projects.map((p, i) => {
          const card = projectCard(p, {
            eager: i < 4,
            priority: i === 0,
            category: catMap.get(p.category_id)?.name || null,
          });
          card.style.setProperty('--stagger', `${Math.min(i, 6) * 55}ms`);
          return card;
        })
      )
    : el('p', { class: 'pane__msg' }, 'No published work for this client yet.');

  pane.replaceChildren(head, grid);
  revealOnScroll(qsa('.project-card', pane));
  restoreWorkPosition();
}

skeleton();
load().catch((err) => {
  console.error('[client] failed to load:', err);
  notFound('Something went wrong', 'This page didn’t load properly. Please refresh, or head back to the work.');
});