// project-card.js — uniform 16:10 application card used across the home page
// and per-client portfolio pages.

import { el, projectHref } from './util.js';
import { pictureFor } from './image.js';

export const CARD_SIZES = '(max-width: 640px) 92vw, (max-width: 1120px) 46vw, 32vw';

export function projectCard(
  project,
  { eager = false, priority = false, category = null, clientName = null } = {}
) {
  const picture = pictureFor(project.cover_url, project.banner_w, project.banner_h, {
    alt: '',
    sizes: CARD_SIZES,
    loading: eager ? 'eager' : 'lazy',
    priority,
  });
  picture.classList.add('project-card__picture');

  const eyebrowParts = [
    category,
    clientName && clientName.toLowerCase() !== (project.title || '').toLowerCase()
      ? clientName
      : null,
  ].filter(Boolean);
  const eyebrowText = eyebrowParts.join(' · ');

  return el(
    'a',
    { class: 'project-card reveal', href: projectHref(project.slug) },
    el('div', { class: 'project-card__frame' }, picture),
    el(
      'div',
      { class: 'project-card__text' },
      eyebrowText ? el('span', { class: 'project-card__eyebrow' }, eyebrowText) : null,
      el(
        'div',
        { class: 'project-card__title-row' },
        el('h2', { class: 'project-card__title' }, project.title),
        el('span', { class: 'project-card__arrow', 'aria-hidden': 'true' }, '↗')
      ),
      project.summary ? el('p', { class: 'project-card__summary' }, project.summary) : null
    )
  );
}

export function cardSkeletons(count = 6) {
  return Array.from({ length: count }, () =>
    el(
      'div',
      { class: 'project-card project-card--skeleton', 'aria-hidden': 'true' },
      el('div', { class: 'skeleton skeleton--banner' }),
      el('div', { class: 'skeleton skeleton--line' })
    )
  );
}