// project-card.js — the banner card used by every project grid: the home page
// and the per-client page.

import { el, projectHref } from './util.js';
import { pictureFor } from './image.js';

export const CARD_SIZES = '(max-width: 700px) 90vw, (max-width: 1100px) 45vw, 30vw';

export function projectCard(project, { eager = false, priority = false, category = null } = {}) {
  const picture = pictureFor(project.cover_url, project.banner_w, project.banner_h, {
    alt: '',
    sizes: CARD_SIZES,
    loading: eager ? 'eager' : 'lazy',
    priority,
  });
  picture.classList.add('project-card__picture');

  return el(
    'a',
    { class: 'project-card reveal', href: projectHref(project.slug) },
    el('div', { class: 'project-card__frame' }, picture),
    el(
      'div',
      { class: 'project-card__text' },
      category ? el('span', { class: 'project-card__eyebrow' }, category) : null,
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