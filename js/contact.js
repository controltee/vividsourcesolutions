// contact.js — low-friction structured project brief writing to Supabase
// `inquiries`, paired with live availability and one-click direct contact.

import { qs, el } from './util.js';
import { supabase } from './supabase.js';
import { getSiteContent } from './shell.js';

const SERVICE_OPTIONS = [
  'Brand Strategy & Positioning',
  'Visual Identity System',
  'Rebrand',
  'Campaign Branding',
  'Motion Design',
  'Brand Guidelines & Rollout',
];

const STAGE_OPTIONS = [
  'We only have a rough idea',
  'We have a brief / clear scope',
  'Existing brand needing a refresh',
  'Ongoing campaign partner',
];

const BUDGET_OPTIONS = [
  'KES 20,000 – 50,000',
  'KES 50,000 – 150,000',
  'KES 150,000 – 350,000',
  'KES 350,000+',
  'Not sure yet — advise us',
];

const TIMELINE_OPTIONS = [
  'Immediate (2–4 weeks)',
  '1–2 months',
  '3+ months',
  'Flexible',
];

function createPillGroup({ label, hint, options, multi = false, initial = [] }) {
  const selected = new Set(initial);
  const buttons = options.map((opt) => {
    const btn = el(
      'button',
      {
        type: 'button',
        class: 'brief-pill',
        'aria-pressed': String(selected.has(opt)),
      },
      opt
    );
    btn.addEventListener('click', () => {
      if (multi) {
        if (selected.has(opt)) selected.delete(opt);
        else selected.add(opt);
        btn.setAttribute('aria-pressed', String(selected.has(opt)));
      } else {
        const wasSelected = selected.has(opt);
        selected.clear();
        if (!wasSelected) selected.add(opt);
        for (const b of buttons) {
          b.setAttribute('aria-pressed', String(selected.has(b.textContent)));
        }
      }
    });
    return btn;
  });

  const node = el(
    'div',
    { class: 'brief-group' },
    el('span', { class: 'brief-group__label' }, label),
    hint ? el('span', { class: 'brief-group__hint' }, hint) : null,
    el('div', { class: 'brief-pills', role: 'group', 'aria-label': label }, ...buttons)
  );

  return {
    node,
    values: () => [...selected],
    value: () => [...selected][0] || null,
  };
}

function renderSide(settings = {}) {
  const side = qs('#contact-side');
  if (!side) return;

  const statusText = (settings.booking_status || '').trim() || 'Booking for new projects';
  const email = (settings.contact_email || '').trim();
  const ig = (settings.social_instagram_url || '').trim() || 'https://www.instagram.com/control.tee/';
  const be = (settings.social_behance_url || '').trim() || 'https://www.behance.net/controltee';
  const li = (settings.social_linkedin_url || '').trim() || 'https://www.linkedin.com/in/controltee/';

  let emailBlock = null;
  if (email) {
    const copyBtn = el('button', { type: 'button', class: 'contact-side__copy' }, 'Copy email');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(email);
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy email';
        }, 2000);
      } catch {
        copyBtn.textContent = email;
      }
    });

    emailBlock = el(
      'div',
      { class: 'contact-side__block' },
      el('span', { class: 'contact-side__label' }, 'Direct email'),
      el(
        'div',
        { class: 'contact-side__email-row' },
        el('a', { class: 'contact-side__email', href: `mailto:${email}` }, email),
        copyBtn
      )
    );
  }

  side.replaceChildren(
    el(
      'div',
      { class: 'contact-side__block' },
      el('span', { class: 'contact-side__label' }, 'Availability'),
      el('p', { class: 'contact-side__status' }, statusText),
      el('p', { class: 'contact-side__value' }, 'Replies within 1 business day.')
    ),
    emailBlock,
    el(
      'div',
      { class: 'contact-side__block' },
      el('span', { class: 'contact-side__label' }, 'Studio'),
      el('p', { class: 'contact-side__value' }, 'Nairobi, Kenya · EAT (UTC+3)\nWorking across East Africa & globally.')
    ),
    el(
      'div',
      { class: 'contact-side__block' },
      el('span', { class: 'contact-side__label' }, 'Channels'),
      el(
        'ul',
        { class: 'contact-side__socials' },
        el('li', {}, el('a', { href: ig, target: '_blank', rel: 'noopener noreferrer' }, 'Instagram ↗')),
        el('li', {}, el('a', { href: be, target: '_blank', rel: 'noopener noreferrer' }, 'Behance ↗')),
        el('li', {}, el('a', { href: li, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn ↗'))
      )
    )
  );
}

function renderForm(settings = {}) {
  const wrap = qs('#contact-form-wrap');
  if (!wrap) return;

  const params = new URLSearchParams(window.location.search);
  const serviceParam = (params.get('service') || '').toLowerCase();
  const refProject = (params.get('ref') || '').trim();

  const initialServices = SERVICE_OPTIONS.filter(
    (opt) => serviceParam && opt.toLowerCase().includes(serviceParam)
  );

  const servicesGroup = createPillGroup({
    label: 'What do you need help with?',
    hint: 'Select all that apply.',
    options: SERVICE_OPTIONS,
    multi: true,
    initial: initialServices,
  });

  const stageGroup = createPillGroup({
    label: 'Where are you starting from?',
    hint: 'No finished brief required—tell us where things stand.',
    options: STAGE_OPTIONS,
    multi: false,
  });

  const budgetGroup = createPillGroup({
    label: 'Estimated budget',
    options: BUDGET_OPTIONS,
    multi: false,
  });

  const timelineGroup = createPillGroup({
    label: 'Target timeline',
    options: TIMELINE_OPTIONS,
    multi: false,
  });

  const nameInput = el('input', {
    class: 'brief-input',
    type: 'text',
    required: true,
    autocomplete: 'name',
    placeholder: 'Your full name',
  });
  const emailInput = el('input', {
    class: 'brief-input',
    type: 'email',
    required: true,
    autocomplete: 'email',
    placeholder: 'you@organization.com',
  });
  const orgInput = el('input', {
    class: 'brief-input',
    type: 'text',
    autocomplete: 'organization',
    placeholder: 'Company, institution, or brand name',
  });
  const messageInput = el(
    'textarea',
    {
      class: 'brief-textarea',
      required: true,
      placeholder:
        'Share a few lines about your organization, what is changing, and what success looks like...',
    },
    refProject ? `Interested in a scope similar to "${refProject}".\n\n` : ''
  );

  const errorEl = el('p', { class: 'brief-error', 'aria-live': 'polite' });
  const submitBtn = el(
    'button',
    { class: 'brief-submit', type: 'submit' },
    'Send project inquiry ',
    el('span', { 'aria-hidden': 'true' }, '↗')
  );

  const form = el(
    'form',
    { class: 'brief-form' },
    servicesGroup.node,
    stageGroup.node,
    budgetGroup.node,
    timelineGroup.node,
    el(
      'div',
      { class: 'brief-row' },
      el(
        'label',
        { class: 'brief-field' },
        el('span', { class: 'brief-field__label' }, 'Your name *'),
        nameInput
      ),
      el(
        'label',
        { class: 'brief-field' },
        el('span', { class: 'brief-field__label' }, 'Work email *'),
        emailInput
      )
    ),
    el(
      'label',
      { class: 'brief-field' },
      el('span', { class: 'brief-field__label' }, 'Company or organization'),
      orgInput
    ),
    el(
      'label',
      { class: 'brief-field' },
      el('span', { class: 'brief-field__label' }, 'Project context & goals *'),
      messageInput
    ),
    errorEl,
    submitBtn
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.textContent = '';

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const message = messageInput.value.trim();
    if (!name || !email || !message) {
      errorEl.textContent = 'Please fill in your name, work email, and project context.';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending inquiry…';

    const payload = {
      name,
      email,
      organization: orgInput.value.trim() || null,
      services: servicesGroup.values(),
      idea_stage: stageGroup.value(),
      budget_range: budgetGroup.value(),
      timeline: timelineGroup.value(),
      message,
    };

    try {
      const { error } = await supabase.from('inquiries').insert(payload);
      if (error) throw error;

      const studioEmail = (settings.contact_email || '').trim();
      const mailtoSubject = encodeURIComponent(`Project Inquiry — ${payload.organization || name}`);
      const mailtoBody = encodeURIComponent(
        `Name: ${name}\nOrganization: ${payload.organization || 'N/A'}\nServices: ${
          payload.services.join(', ') || 'N/A'
        }\nStage: ${payload.idea_stage || 'N/A'}\nBudget: ${
          payload.budget_range || 'N/A'
        }\nTimeline: ${payload.timeline || 'N/A'}\n\n${message}`
      );

      wrap.replaceChildren(
        el(
          'div',
          { class: 'brief-success', role: 'status' },
          el('span', { class: 'brief-success__badge' }, 'Brief received'),
          el('h2', { class: 'brief-success__title' }, `Thank you, ${name}.`),
          el(
            'p',
            { class: 'brief-success__body' },
            'We have logged your project details and will review them carefully. Expect a personal reply within 24 hours with next steps.'
          ),
          el(
            'div',
            { class: 'brief-success__actions' },
            el('a', { class: 'brief-success__link', href: '/' }, 'Back to selected work →'),
            studioEmail
              ? el(
                  'a',
                  {
                    class: 'brief-success__link',
                    href: `mailto:${studioEmail}?subject=${mailtoSubject}&body=${mailtoBody}`,
                  },
                  'Also send via email client ↗'
                )
              : null
          )
        )
      );
    } catch (err) {
      console.error('[contact] inquiry submit failed:', err);
      errorEl.textContent =
        'Could not send the form right now. Please use our direct email on the right to reach us immediately.';
      submitBtn.disabled = false;
      submitBtn.textContent = 'Send project inquiry ↗';
    }
  });

  wrap.replaceChildren(form);
}

(async () => {
  let settings = {};
  try {
    settings = await getSiteContent();
  } catch {
    /* keep defaults */
  }

  const intro = qs('#contact-intro');
  if (intro && (settings.contact_body || '').trim()) {
    intro.textContent = settings.contact_body.trim();
  }

  renderForm(settings);
  renderSide(settings);
})();