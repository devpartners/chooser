// The watch page with its link-preview tags filled in, so a texted link says
// "Patriots tickets: watch the battle live" instead of showing a bare address.
// Apps that make previews don't run JavaScript, so the server has to do this.
import { existsSync, readFileSync } from 'node:fs';

/** Next to this file once built (see scripts/build-dist.sh); in web/ when running from source. */
function read(name) {
  const file = ['./web/', '../../web/'].map((folder) => new URL(folder + name, import.meta.url)).find((url) => existsSync(url));
  return readFileSync(file, 'utf8');
}

export function loadWatchPage() {
  // Static Web Apps doesn't add the site's headers to anything a function returns.
  const { globalHeaders } = JSON.parse(read('staticwebapp.config.json'));
  const headers = Object.fromEntries(Object.entries(globalHeaders).map(([name, value]) => [name.toLowerCase(), value]));
  return { html: read('watch.html'), headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } };
}

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Previews are copied and kept by whichever app shows them, so they leave out
 * the names, the start time (it can move) and, above all, the winner.
 */
export function renderWatchPage(html, { url, event, status }) {
  const title = !event ? 'Watch the battle' : `${event.title}: ${status === 'finished' ? 'see how it went' : 'watch the battle live'}`;
  const description = event
    ? `${event.choices.length} names, drawn at random until one has been picked ${event.target.toLocaleString('en')} times.`
    : 'Names, drawn at random until one has been picked enough times to win.';
  const tags = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Choose Randomly'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ...(url ? [
      ['property', 'og:url', url.origin + url.pathname],
      ['property', 'og:image', `${url.origin}/preview.png`],
      ['property', 'og:image:width', 1200],
      ['property', 'og:image:height', 630],
      ['property', 'og:image:alt', 'Three racing lanes of colour that read: Who gets it?'],
      ['name', 'twitter:card', 'summary_large_image'],
    ] : []),
  ].map(([kind, name, content]) => `<meta ${kind}="${name}" content="${escape(content)}">`).join('\n');
  // A function, so a "$" in a title is never treated as a replacement pattern.
  return html.replace('<!-- link preview -->', () => tags);
}
