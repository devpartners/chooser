import { h, paint, store } from './ui.js';

/** The chat panel. crowd.js does the talking to the server. */
export class Chat {
  constructor(names, { say, checkIn, onToggle }) {
    Object.assign(this, { names, onToggle });
    this.seen = new Set();
    this.unread = 0;
    this.shown = store.get('chat', true);

    this.empty = h('p', { class: 'chat-empty' }, 'No messages yet.');
    // Quiet until the messages already there have been filled in, so they aren't all read out.
    this.log = h('div', { class: 'log', role: 'log', 'aria-live': 'off', 'aria-label': 'Messages', tabIndex: 0 }, this.empty);
    this.input = h('input', { id: 'say', maxLength: 280, autocomplete: 'off', enterkeyhint: 'send', 'aria-describedby': 'say-error' });
    this.send = h('button', { class: 'button' }, 'Send');
    this.form = h('form', { class: 'say', novalidate: '', onsubmit: (e) => { e.preventDefault(); this.submit(say); } },
      h('label', { class: 'visually-hidden', for: 'say' }, 'Message'), this.input, this.send);
    this.join = h('button', { type: 'button', class: 'button quiet', 'aria-haspopup': 'dialog', onclick: checkIn }, 'Check in to chat');
    this.error = h('p', { class: 'chat-error', id: 'say-error', role: 'alert' });
    this.el = h('section', { class: 'chat', 'aria-labelledby': 'chat-title' }, h('h2', { id: 'chat-title' }, 'Chat'), this.log, this.join, this.form, this.error);
    // Only on wide screens, where chat and stats compete for room. On phones the page scrolls.
    this.toggle = h('button', { type: 'button', class: 'button quiet chat-toggle', onclick: () => {
      this.shown = !this.shown;
      store.set('chat', this.shown);
      this.render();
      this.onToggle?.();
    } });
    this.render();
  }

  render() {
    if (this.shown) this.unread = 0;
    this.el.classList.toggle('closed', !this.shown);
    this.toggle.setAttribute('aria-pressed', String(this.shown));
    this.toggle.textContent = this.unread ? `Chat (${this.unread} new)` : 'Chat';
    if (this.shown) this.log.scrollTop = this.log.scrollHeight;
  }

  setName(name) {
    this.join.hidden = Boolean(name);
    this.form.hidden = !name;
    this.input.placeholder = name ? `Message as ${name}` : '';
  }

  async submit(say) {
    const text = this.input.value.trim();
    if (!text || this.sending) return;
    this.sending = true;
    this.error.textContent = '';
    this.send.setAttribute('aria-disabled', 'true');
    try {
      await say(text);
      this.input.value = '';
      this.log.scrollTop = this.log.scrollHeight;
    } catch (error) {
      this.error.textContent = `Not sent. ${error.message}`;
    } finally {
      this.sending = false;
      this.send.removeAttribute('aria-disabled');
    }
  }

  /** Adds what's new, and returns it. */
  receive(messages) {
    const fresh = messages.filter(({ id }) => !this.seen.has(id));
    if (fresh.length) {
      this.empty.remove();
      const atEnd = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
      for (const { id, name, text } of fresh) {
        this.seen.add(id);
        const player = this.names.indexOf(name);
        this.log.append(h('p', {}, player >= 0 && paint(h('span', { class: 'swatch', 'aria-hidden': 'true' }), player), h('b', {}, `${name}: `), text));
      }
      // Don't drag someone away from what they've scrolled back to read.
      if (atEnd) this.log.scrollTop = this.log.scrollHeight;
      if (this.loaded && !this.shown) { this.unread += fresh.length; this.render(); }
    }
    const news = this.loaded ? fresh : [];
    if (!this.loaded) {
      this.loaded = true;
      setTimeout(() => this.log.setAttribute('aria-live', 'polite'), 500);
    }
    return news;
  }
}
