// about.js — Studio positioning, proof metrics, strategy & visual systems
// capabilities, 4-step assistive delivery roadmap, testimonials, and CTA.

import { qs, qsa, el, revealOnScroll } from './util.js';
import { getSiteContent } from './shell.js';

const container = qs('#studio-container') || qs('#pane');

const DEFAULT_ABOUT_HTML = `
  <p>Control Tee Studios (CTRL+) is a Nairobi brand strategy and visual systems practice partnering with established organizations, scaling enterprises, and ambitious institutions.</p>
  <p>Clients rarely come to us with a finished brief. Our role is to bring clarity to incomplete ideas, establish a decisive strategic direction, and build cohesive visual systems delivered reliably on schedule.</p>
`;

const DEFAULT_PROCESS = [
  {
    title: 'Structured Discovery',
    body: 'We take rough goals, internal notes, or fragmented brand assets and turn them into a clear strategic brief.',
  },
  {
    title: 'Positioning & Direction',
    body: 'We define how your organization should look, sound, and make people feel before any visual production begins.',
  },
  {
    title: 'Visual System Design',
    body: 'We build the identity architecture—logo systems, typography, colour, motion behaviour, and real-world applications.',
  },
  {
    title: 'Guidelines & Handover',
    body: 'We deliver complete asset kits and practical brand guidelines on time so your team can execute consistently.',
  },
];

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

function render(values = {}) {
  const bodyHtml = document.createElement('div');
  bodyHtml.className = 'studio__body';
  bodyHtml.innerHTML = (values.about_body || '').trim() || DEFAULT_ABOUT_HTML;

  // Proof stats (only rendered if populated in Admin)
  const stats = [
    { value: values.stat_1_value, label: values.stat_1_label },
    { value: values.stat_2_value, label: values.stat_2_label },
    { value: values.stat_3_value, label: values.stat_3_label },
  ]
    .map((s) => ({ value: (s.value || '').trim(), label: (s.label || '').trim() }))
    .filter((s) => s.value && s.label);

  const statsSection = stats.length
    ? el(
        'section',
        { class: 'studio-stats', 'aria-label': 'Studio track record' },
        ...stats.map((s) =>
          el(
            'div',
            { class: 'studio-stat reveal' },
            el('p', { class: 'studio-stat__value' }, s.value),
            el('p', { class: 'studio-stat__label' }, s.label)
          )
        )
      )
    : null;

  // Capabilities
  const stratTitle =
    (values.pillar_strategy_title || '').trim() || 'Brand Strategy & Positioning';
  const stratBody =
    (values.pillar_strategy_body || '').trim() ||
    'We help leadership and marketing teams move from uncertain positioning to a clear, defensible brand foundation—aligning how the organization speaks, looks, and builds trust.';

  const sysTitle =
    (values.pillar_systems_title || '').trim() || 'Visual Systems & Rollout';
  const sysBody =
    (values.pillar_systems_body || '').trim() ||
    'We translate strategy into durable design systems built to perform across digital products, environmental signage, campaigns, and corporate communications.';

  const capabilitiesSection = el(
    'section',
    { class: 'studio-section' },
    el('p', { class: 'studio__eyebrow' }, 'Capabilities'),
    el('h2', { class: 'studio-section__heading' }, 'Two disciplines working as one system.'),
    el(
      'div',
      { class: 'studio-pillars' },
      el(
        'article',
        { class: 'studio-pillar reveal' },
        el('span', { class: 'studio-pillar__num' }, '01 · STRATEGY'),
        el('h3', { class: 'studio-pillar__title' }, stratTitle),
        el('p', { class: 'studio-pillar__body' }, stratBody),
        el(
          'ul',
          { class: 'studio-pillar__list' },
          el('li', {}, 'Brand Audit & Positioning'),
          el('li', {}, 'Brand Architecture'),
          el('li', {}, 'Audience & Perception Mapping'),
          el('li', {}, 'Creative & Art Direction')
        )
      ),
      el(
        'article',
        { class: 'studio-pillar reveal' },
        el('span', { class: 'studio-pillar__num' }, '02 · VISUAL SYSTEMS'),
        el('h3', { class: 'studio-pillar__title' }, sysTitle),
        el('p', { class: 'studio-pillar__body' }, sysBody),
        el(
          'ul',
          { class: 'studio-pillar__list' },
          el('li', {}, 'Identity & Logo Systems'),
          el('li', {}, 'Typography & Colour Rules'),
          el('li', {}, 'Brand Guidelines'),
          el('li', {}, 'Campaign & Motion Toolkits')
        )
      )
    )
  );

  // Process
  const steps = parseProcessSteps(values.process_steps);
  const processSection = el(
    'section',
    { class: 'studio-section' },
    el('p', { class: 'studio__eyebrow' }, 'Assistive Delivery Process'),
    el(
      'h2',
      { class: 'studio-section__heading' },
      'Clear structure at every stage—even when your idea is still taking shape.'
    ),
    el(
      'div',
      { class: 'studio-process' },
      ...steps.map((step, idx) =>
        el(
          'div',
          { class: 'studio-step reveal' },
          el('span', { class: 'studio-step__num' }, `0${idx + 1}`),
          el('h3', { class: 'studio-step__title' }, step.title),
          step.body ? el('p', { class: 'studio-step__body' }, step.body) : null
        )
      )
    )
  );

  // Testimonials (hidden until populated in Admin)
  const quotes = [
    { quote: values.testimonial_1_quote, author: values.testimonial_1_author },
    { quote: values.testimonial_2_quote, author: values.testimonial_2_author },
  ]
    .map((q) => ({ quote: (q.quote || '').trim(), author: (q.author || '').trim() }))
    .filter((q) => q.quote);

  const testimonialsSection = quotes.length
    ? el(
        'section',
        { class: 'studio-section' },
        el('p', { class: 'studio__eyebrow' }, 'Client Perspective'),
        el('h2', { class: 'studio-section__heading' }, 'Trusted to structure and deliver.'),
        el(
          'div',
          { class: 'studio-quotes' },
          ...quotes.map((q) =>
            el(
              'blockquote',
              { class: 'studio-quote reveal' },
              el('p', { class: 'studio-quote__text' }, `“${q.quote}”`),
              q.author ? el('footer', { class: 'studio-quote__author' }, `— ${q.author}`) : null
            )
          )
        )
      )
    : null;

  // Closing CTA
  const email = (values.contact_email || '').trim();
  const closingSection = el(
    'section',
    { class: 'studio-cta-band reveal' },
    el(
      'div',
      { class: 'studio-cta-band__copy' },
      el('h2', { class: 'studio-cta-band__title' }, 'Ready to turn an idea into a cohesive brand system?'),
      el(
        'p',
        { class: 'studio-cta-band__body' },
        (values.contact_body || '').trim() ||
          'Tell us where your organization is right now. We reply within 24 hours with clear next steps.'
      )
    ),
    el(
      'div',
      { class: 'studio-cta-band__actions' },
      el(
        'a',
        { class: 'studio-cta-band__primary', href: '/contact' },
        'Start a project ',
        el('span', { 'aria-hidden': 'true' }, '↗')
      ),
      email
        ? el('a', { class: 'studio-cta-band__email', href: `mailto:${email}` }, email)
        : null
    )
  );

  container.replaceChildren(
    el(
      'div',
      { class: 'studio' },
      el(
        'section',
        {},
        el('p', { class: 'studio__eyebrow' }, 'Studio · Nairobi, Kenya'),
        el(
          'h1',
          { class: 'studio__title' },
          (values.about_headline || '').trim() ||
            'Strategic clarity and visual systems built to earn trust.'
        ),
        bodyHtml
      ),
      statsSection,
      capabilitiesSection,
      processSection,
      testimonialsSection,
      closingSection
    )
  );

  revealOnScroll(qsa('.reveal', container));
}

getSiteContent()
  .then(render)
  .catch((err) => {
    console.error('[about] failed to load site content:', err);
    render({});
  });