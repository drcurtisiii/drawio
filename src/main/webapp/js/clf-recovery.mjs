// A recovery copy of unsaved work, kept in this browser only (IndexedDB), one per tab.
// It is written a moment after each change, removed after a save, removed for everyone on sign-out, and dropped after 14 days.
// A copy is offered back only when the tab that wrote it is gone, and only to the same Google account that was connected
// when it was written (or to a signed-out browser when it was written signed out).
const DB = 'clf-diagrams-recovery', STORE = 'copies', KEEP_MS = 14 * 86400000;

function store(mode, db = indexedDB) {
  return new Promise((resolve, reject) => {
    const open = db.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, {keyPath:'tab'});
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result.transaction(STORE, mode).objectStore(STORE));
  });
}
const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

/** Which stored copies may be offered: not too old, written by a tab that is gone, for the same account. Pure, for tests. */
export function offerable(copies, {now, liveTabs, account}) {
  return copies.filter(c => now - c.at <= KEEP_MS && !liveTabs.includes(c.tab) && (c.account || '') === (account || ''))
    .sort((a, b) => b.at - a.at);
}
export const expired = (copies, now) => copies.filter(c => now - c.at > KEEP_MS);

export function recovery({tab, db = globalThis.indexedDB, locks = globalThis.navigator?.locks} = {}) {
  if (!db || !locks) return null; // without these the browser cannot tell a closed tab from an open one, so nothing is kept
  const lockName = t => 'clf-recovery-' + t;
  let held = false;
  // Holding a lock for as long as the tab lives is how another tab knows this one is still open.
  const hold = () => { if (held) return; held = true; locks.request(lockName(tab), () => new Promise(() => {})); };
  return {
    /** Copies left behind by closed tabs. Call before the first write. Old copies are dropped here. */
    async orphans(account) {
      const all = await done((await store('readonly', db)).getAll());
      const now = Date.now();
      for (const old of expired(all, now)) await done((await store('readwrite', db)).delete(old.tab));
      const live = ((await locks.query()).held || []).map(l => l.name).filter(n => n.startsWith('clf-recovery-')).map(n => n.slice('clf-recovery-'.length));
      return offerable(all, {now, liveTabs: live, account});
    },
    async write(name, xml, account) { hold(); await done((await store('readwrite', db)).put({tab, name, xml, account: account || '', at: Date.now()})); },
    async clear(which = tab) { await done((await store('readwrite', db)).delete(which)); },
    async clearAll() { await done((await store('readwrite', db)).clear()); },
  };
}
