/** What's left once anything false or missing is dropped, so `condition && element` works. */
const real = (children) => children.flat().filter((c) => c !== null && c !== undefined && c !== false);

/** Build an element. Text always goes in as text nodes, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key in el && !key.startsWith('aria')) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...real(children));
  return el;
}
/** Replace everything inside an element. replaceChildren on its own would print "false". */
export const fill = (el, ...children) => el.replaceChildren(...real(children));
export const vh = (text) => h('span', { class: 'visually-hidden' }, text);
export const $ = (selector, root = document) => root.querySelector(selector);

// ---- Pane identity: 8 hues, then the same hues again with a different pattern.
export const HUES = 8;
export const PATTERNS = ['plain', 'stripes', 'dots', 'bars', 'checks', 'rows', 'grid'];
export function paint(el, index) {
  el.dataset.hue = index % HUES;
  el.dataset.pattern = PATTERNS[Math.floor(index / HUES) % PATTERNS.length];
  return el;
}

// ---- Words
export const formatCode = (code) => `${code.slice(0, 3)}-${code.slice(3)}`;
export const cleanCode = (raw) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const whenFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
export const formatWhen = (ms) => whenFormat.format(ms);

export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400); const hh = Math.floor((s % 86400) / 3600);
  const mm = Math.floor((s % 3600) / 60); const ss = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  if (d > 0) return `${count(d, 'day')} ${hh} hr`;
  return hh > 0 ? `${hh}:${two(mm)}:${two(ss)}` : `${mm}:${two(ss)}`;
}

export const formatLength = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} seconds` : count(s / 60, 'minute');
};

// ---- Preferences remembered on this device
export const store = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem(`cr:${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`cr:${key}`, JSON.stringify(value)); } catch { /* private mode */ }
  },
};

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
export const calm = {
  get on() { return store.get('calm', reduced.matches); },
  set on(value) { store.set('calm', value); applyCalm(); },
};
export function applyCalm() { document.documentElement.dataset.calm = calm.on ? 'on' : 'off'; }
applyCalm();
reduced.addEventListener('change', applyCalm);

// ---- Announcements for screen readers: one polite region per page.
let region;
export function announce(text) {
  region ??= document.body.appendChild(h('div', { class: 'visually-hidden', role: 'status' }));
  region.textContent = '';
  setTimeout(() => { region.textContent = text; }, 60);
}
addEventListener('DOMContentLoaded', () => announce(''));

// ---- Sharing
export async function copyText(text, button) {
  const label = button.dataset.label ??= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
    announce('Copied');
  } catch {
    button.textContent = 'Couldn’t copy. Select the text instead.';
    announce(button.textContent);
  }
  clearTimeout(button.reset);
  button.reset = setTimeout(() => { button.textContent = label; }, 2500);
}

export function shareButton(getData) {
  if (!navigator.share) return null;
  return h('button', { type: 'button', class: 'button quiet', onclick: () => navigator.share(getData()).catch(() => {}) }, 'Share');
}

export function calendarButton(event, url) {
  return h('button', {
    type: 'button', class: 'button quiet',
    onclick() {
      const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
      const escape = (s) => s.replace(/[\\;,]/g, '\\$&');
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Chooser//EN', 'BEGIN:VEVENT',
        `UID:${event.code}@chooser.famantics.com`, `DTSTAMP:${stamp(Date.now())}`,
        `DTSTART:${stamp(event.startAt)}`, `DTEND:${stamp(event.startAt + event.durationMs)}`,
        `SUMMARY:${escape(`Battle for ${event.title}`)}`, `DESCRIPTION:${escape(`Watch: ${url}`)}`, `URL:${url}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Starting soon', 'TRIGGER:-PT5M', 'END:VALARM',
        'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      const link = h('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: `battle-${event.code}.ics` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    },
  }, 'Add to calendar');
}
