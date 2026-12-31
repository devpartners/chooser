/** For local development and tests. Same contract as the table store. */
export function memoryStore() {
  const events = new Map();
  const crowds = new Map(); // code -> { viewers: Map, messages: Map }
  return {
    async create(event) {
      if (events.has(event.code)) return false;
      events.set(event.code, structuredClone(event));
      return true;
    },
    async get(code) { return structuredClone(events.get(code) ?? null); },
    async replace(event) { events.set(event.code, structuredClone(event)); },
    async crowd(code) {
      const { viewers, messages } = crowds.get(code) ?? { viewers: new Map(), messages: new Map() };
      return structuredClone({ viewers: [...viewers.values()], messages: [...messages.values()] });
    },
    async addToCrowd(code, kind, item) {
      if (!crowds.has(code)) crowds.set(code, { viewers: new Map(), messages: new Map() });
      crowds.get(code)[kind].set(item.id, structuredClone(item));
    },
    async clearCrowd(code) { crowds.delete(code); },
    async purge(now, limit) {
      const due = [...events.values()].filter((event) => event.deleteAfter < now).slice(0, limit);
      for (const { code } of due) events.delete(code);
      let deleted = due.length;
      for (const list of [...crowds.values()].flatMap(({ viewers, messages }) => [viewers, messages])) {
        for (const { id, deleteAfter } of list.values()) {
          if (deleteAfter < now && deleted < limit) { list.delete(id); deleted++; }
        }
      }
      return deleted;
    },
    async ping() {},
  };
}
