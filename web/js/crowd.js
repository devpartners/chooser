import { api } from './api.js';
import { Chat } from './chat.js';
import { announce, calm, h, paint, store } from './ui.js';

/** The API only passes on these. */
const CHEERS = [['👏', 'Clap'], ['🎉', 'Celebrate'], ['🔥', 'On fire'], ['😱', 'Shocked'], ['😭', 'In tears']];
const MOST_AT_ONCE = 10;
const RESEND_MS = 8000;

/** "Emily, Wayne Jr (away)" */
export const listPeople = (people) => people.map(({ name, away }) => (away ? `${name} (away)` : name)).join(', ');

/**
 * Who's here, their cheers and their chat. Kept apart from the battle: if any of this
 * fails, the battle carries on without it.
 */
export class Crowd {
  constructor(event, board, pace) {
    Object.assign(this, { event, pace });
    this.key = `me:${event.code}`;
    // Not randomUUID, which browsers only offer over HTTPS.
    this.me = store.get(this.key) ?? { id: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('') };
    this.people = [];
    this.mine = []; // cheers sent in the last few seconds
    this.seen = new Set();
    this.latest = [];
    this.lastCheer = 0;
    this.since = 0; // time of the newest message so far
    this.chat = new Chat(event.choices, { say: (text) => this.sync(this.me.name, { n: Date.now(), text }), checkIn: () => this.show() });

    this.layer = h('div', { class: 'cheers', 'aria-hidden': 'true' });
    board.append(this.layer);
    this.open = h('button', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => this.show() });
    this.buttons = h('div', { class: 'cheer-buttons', role: 'group', 'aria-label': 'Cheer' },
      CHEERS.map(([emoji, label]) => h('button', { type: 'button', class: 'button quiet', 'aria-label': label, onclick: () => this.cheer(emoji) }, emoji)));
    this.strip = h('p', { class: 'here' });
    this.el = h('div', { class: 'crowd' }, this.chat.toggle, this.open, this.buttons, this.strip);
    this.dialog = this.makeDialog();
    this.render();
    this.run();
  }

  makeDialog() {
    const { choices } = this.event;
    this.list = h('ul', { class: 'people', role: 'list', 'aria-labelledby': 'crowd-title' });
    this.nobody = h('p', {}, 'Nobody has checked in yet.');
    this.cheered = h('p', {});
    this.select = h('select', { id: 'who', onchange: () => { this.other.hidden = this.select.value !== 'other'; if (!this.other.hidden) this.input.focus(); } },
      h('option', { value: '' }, 'Choose your name'), choices.map((name, i) => h('option', { value: String(i) }, name)), h('option', { value: 'other' }, 'Someone else'));
    this.input = h('input', { id: 'who-else', maxLength: 40, autocomplete: 'nickname' });
    this.other = h('div', { class: 'field', hidden: true }, h('label', { for: 'who-else' }, 'Your name'), this.input);
    this.error = h('p', { class: 'error', id: 'who-error', role: 'alert' });
    this.submit = h('button', { class: 'button' });
    return h('dialog', { class: 'crowd-dialog', 'aria-labelledby': 'crowd-title', closedby: 'any' },
      h('h2', { id: 'crowd-title' }, 'Who’s here'), this.nobody, this.list, this.cheered,
      h('form', { novalidate: '', onsubmit: (e) => { e.preventDefault(); this.checkIn(); } },
        h('div', { class: 'field' }, h('label', { for: 'who' }, 'Who are you?'), this.select, h('p', { class: 'hint' }, 'Everyone watching will see your name.')),
        this.other, this.error,
        h('div', { class: 'row' }, this.submit, h('button', { type: 'button', class: 'button quiet', onclick: () => this.dialog.close() }, 'Close'))));
  }

  show() {
    const { choices } = this.event;
    const { name } = this.me;
    const index = choices.indexOf(name);
    this.select.value = !name ? '' : index < 0 ? 'other' : String(index);
    this.other.hidden = this.select.value !== 'other';
    this.input.value = index < 0 ? name ?? '' : '';
    this.error.textContent = '';
    this.dialog.showModal();
  }

  async checkIn() {
    const { value } = this.select;
    const name = value === 'other' ? this.input.value.trim() : this.event.choices[value];
    if (!name) {
      this.error.textContent = value === 'other' ? 'Enter your name.' : 'Choose your name, or “Someone else”.';
      (value === 'other' ? this.input : this.select).focus();
      return;
    }
    this.submit.setAttribute('aria-disabled', 'true');
    try {
      await this.sync(name);
      this.me.name = name;
      store.set(this.key, this.me);
      this.render();
      this.dialog.close();
      announce(`You’re checked in as ${name}. Now you can cheer and chat.`);
    } catch (error) {
      this.error.textContent = error.message;
    } finally {
      this.submit.removeAttribute('aria-disabled');
    }
  }

  cheer(emoji) {
    const at = Date.now();
    if (at - this.lastCheer < 200) return;
    this.lastCheer = at;
    this.mine.push({ n: at, emoji });
    this.unsent = true;
    this.wake?.();
    this.float({ name: this.me.name, emoji });
  }

  // ---- Talking to the server

  async run() {
    document.addEventListener('visibilitychange', this.back = () => { if (!document.hidden) this.wake?.(); });
    while (!this.stopped) {
      // A hidden page goes quiet, which is what marks someone as away.
      if (!document.hidden) await this.sync().catch((error) => { if (error.code === 'removed') this.stop(); });
      this.chat.showAges();
      await new Promise((resolve) => {
        let timer = setTimeout(resolve, this.unsent ? 500 : this.pace());
        this.wake = () => { clearTimeout(timer); timer = setTimeout(resolve, 300); this.wake = null; };
      });
    }
  }

  stop() {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.back);
    this.dialog.close();
    this.el.hidden = true;
    this.chat.el.remove();
  }

  async sync(name = this.me.name, say = undefined) {
    this.mine = this.mine.filter(({ n }) => Date.now() - n < RESEND_MS).slice(-MOST_AT_ONCE);
    this.unsent = false;
    // Recent cheers go out again each time. The server and other viewers drop repeats, so a lost request costs nothing.
    const { people, cheers, messages, you, closed } = await api.crowd(this.event.code, name && { viewer: this.me.id, name, cheers: this.mine, say }, this.since);
    if (closed) { this.stop(); return; }
    this.people = people;
    const fresh = cheers.filter(({ id }) => !this.seen.has(id));
    for (const { id } of fresh) this.seen.add(id);
    for (const { at } of messages) this.since = Math.max(this.since, at);
    const talk = this.chat.receive(messages).filter(({ id }) => !you || !id.startsWith(you));
    talk.slice(-3).forEach((message, i) => setTimeout(() => this.float(message), i * 700));
    // They arrive a couple of seconds' worth at a time, so spread them out again.
    fresh.slice(-MOST_AT_ONCE).forEach((cheer, i, all) => setTimeout(() => this.float(cheer), (i * 1800) / all.length));
    this.render();
  }

  // ---- Showing it

  render() {
    const { people, me, event } = this;
    const here = people.filter(({ away }) => !away).length;
    this.open.className = me.name ? 'button quiet' : 'button go';
    const label = me.name ? `${here || 1} here` : here ? `Check in (${here} here)` : 'Check in';
    if (this.open.textContent !== label) this.open.textContent = label;
    this.buttons.hidden = !me.name;
    this.chat.setName(me.name);
    this.submit.textContent = me.name ? 'Change name' : 'Check in';
    const text = listPeople(people);
    if (this.strip.textContent === text && this.list.childElementCount === people.length) return;
    this.strip.textContent = text;
    this.nobody.hidden = people.length > 0;
    this.list.hidden = !people.length;
    this.list.tabIndex = people.length > 8 ? 0 : -1;
    this.list.replaceChildren(...people.map(({ name, away }) => {
      const player = event.choices.indexOf(name);
      return h('li', { class: away ? 'away' : '' }, player >= 0 ? paint(h('span', { class: 'swatch', 'aria-hidden': 'true' }), player) : h('span', {}), name, away && ' (away)');
    }));
  }

  /** Cheers and messages drift up over the board with their sender's name. With less motion, the latest one just sits in the corner. */
  float({ name, emoji, text }) {
    if (emoji) {
      this.latest = [`${name} ${emoji}`, ...this.latest].slice(0, 5);
      this.cheered.textContent = `Latest cheers: ${this.latest.join(', ')}`;
    }
    const chip = emoji
      ? h('span', { class: 'cheer' }, h('span', { class: 'cheer-emoji' }, emoji), h('span', { class: 'cheer-name' }, name))
      : h('span', { class: 'cheer said' }, h('span', { class: 'said-text' }, h('b', {}, `${name}: `), text));
    if (calm.on) {
      const now = performance.now();
      if (emoji && now - (this.stillAt ?? -Infinity) < 1000) return;
      this.stillAt = now;
      this.layer.replaceChildren(chip);
      setTimeout(() => chip.remove(), 4000);
      return;
    }
    if (emoji && this.layer.childElementCount >= MOST_AT_ONCE) return;
    chip.style.setProperty('--x', Math.random());
    this.layer.append(chip);
    const rise = Math.min(this.layer.clientHeight, innerHeight) * 0.6;
    chip.animate([
      { transform: 'translateY(100%)', opacity: 0 },
      { transform: `translateY(${-rise * 0.15}px)`, opacity: 1, offset: 0.15 },
      { transform: `translateY(${-rise * 0.8}px)`, opacity: 1, offset: 0.8 },
      { transform: `translateY(${-rise}px)`, opacity: 0 },
    ], { duration: emoji ? 2800 : 6000, easing: 'linear' }).finished.catch(() => {}).then(() => chip.remove());
  }
}
