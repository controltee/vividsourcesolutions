import { qs } from './util.js';
import { getSiteContent } from './shell.js';

function cleanQuotes(str) {
  return (str || '').replace(/^["“]+|["”]+$/g, '').trim();
}

(async () => {
  try {
    const settings = await getSiteContent();
    const intro = qs('#contact-intro');
    const cleanedBody = cleanQuotes(settings.contact_body);
    if (intro && cleanedBody) intro.textContent = cleanedBody;

    const email = qs('#contact-email');
    if (email && settings.contact_email) {
      email.href = `mailto:${settings.contact_email}`;
      email.textContent = settings.contact_email;
      email.hidden = false;
    }
  } catch {
    /* keep the static copy */
  }
})();