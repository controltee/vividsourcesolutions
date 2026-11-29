// about.js — reads about/contact copy + contact email from the shared
// site_content cache (shell.js).

import { qs, el } from './util.js';
import { getSiteContent } from './shell.js';

function cleanQuotes(str) {
  return (str || '').replace(/^["“]+|["”]+$/g, '').trim();
}

function render(values) {
  const pane = qs('#pane');
  const bodyHtml = document.createElement('div');
  bodyHtml.className = 'about__body';
  bodyHtml.innerHTML = values.about_body || '';

  const contactBodyEl = el('p', {}, cleanQuotes(values.contact_body));

  const wrapper = el(
    'div',
    { class: 'about reveal' },
    el(
      'section',
      {},
      el('h1', { class: 'about__title' }, values.about_headline || 'About'),
      bodyHtml
    ),
    el(
      'section',
      {},
      el('h2', { class: 'about__contact-title' }, 'Get in touch'),
      contactBodyEl,
      values.contact_email
        ? el('a', { class: 'about__contact-email', href: `mailto:${values.contact_email}` }, values.contact_email)
        : null
    )
  );

  pane.replaceChildren(wrapper);
  requestAnimationFrame(() => wrapper.classList.add('is-visible'));
}

getSiteContent()
  .then(render)
  .catch((err) => {
    console.error('[about] failed to load site content:', err);
    /* Keep the static fallback already present in about.html */
  });