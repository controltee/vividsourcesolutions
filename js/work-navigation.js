// work-navigation.js — preserves scroll position when moving between the
// selected work index and individual case studies or client archives.

import { qs, el } from './util.js';

const SCROLL_KEY = 'ct:work-scroll';
const SCROLL_TTL = 15 * 60 * 1000;

function isHomePath(pathname = window.location.pathname) {
  const clean = pathname.replace(/\/+$/, '').replace(/\.html$/, '');
  return clean === '' || clean === '/index';
}

export function backToWorkLink(label = '← Back to selected work') {
  return el('a', { href: '/#work-heading' }, label);
}

export function restoreWorkPosition() {
  if (!isHomePath()) return;

  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    if (raw) {
      sessionStorage.removeItem(SCROLL_KEY);
      const saved = JSON.parse(raw);
      if (saved && Date.now() - saved.t < SCROLL_TTL && Number.isFinite(saved.y)) {
        requestAnimationFrame(() => window.scrollTo({ top: saved.y, behavior: 'instant' }));
        return;
      }
    }
  } catch {
    /* storage blocked */
  }

  if (window.location.hash === '#work-heading') {
    const heading = qs('#work-heading');
    if (heading) {
      requestAnimationFrame(() => heading.scrollIntoView({ behavior: 'smooth' }));
    }
  }
}

document.addEventListener('click', (event) => {
  if (!isHomePath()) return;
  const link = event.target.closest('a[href]');
  if (!link) return;

  const url = new URL(link.href, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;

  try {
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ y: window.scrollY, t: Date.now() }));
  } catch {
    /* storage blocked */
  }
});