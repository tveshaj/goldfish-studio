/* Advisory presence: it warns about another editor but never locks offline work. */
(() => {
  const prefix = 'goldfish-presence-leave:';
  const current = new Map();
  let timer = null;
  let unavailableShown = false;

  async function send(entry, action) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch('/api/gf-studio/presence', {
        method: 'POST', credentials: 'same-origin', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...entry, action })
      });
      if (!res.ok) throw new Error('Presence check failed (' + res.status + ').');
      return await res.json();
    } finally {
      clearTimeout(timeout);
    }
  }
  function unavailable(err) {
    console.error('Editor presence:', err);
    if (unavailableShown) return;
    unavailableShown = true;
    window.GoldfishBridge.say('Could not check whether this item is open elsewhere. You can keep writing, but simultaneous edits may conflict.', 8000);
  }
  function rememberRelease(entry) {
    const key = prefix + entry.instanceId;
    try { localStorage.setItem(key, JSON.stringify(entry)); }
    catch (err) { console.error('Could not remember editor presence release:', err); }
  }
  async function release(entry) {
    rememberRelease(entry);
    await send(entry, 'leave');
    localStorage.removeItem(prefix + entry.instanceId);
  }
  async function releasePending() {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key));
        if (entry && typeof entry.bookId === 'string' && typeof entry.instanceId === 'string') entries.push(entry);
      } catch (err) { console.error('Could not read editor presence release:', err); }
    }
    for (const entry of entries) await release(entry);
  }
  function discard(bookId, closing = false) {
    const entry = current.get(bookId);
    if (!entry) return;
    current.delete(bookId);
    if (closing) {
      rememberRelease(entry);
      const body = new Blob([JSON.stringify({ ...entry, action: 'leave' })], { type: 'application/json' });
      if (!navigator.sendBeacon('/api/gf-studio/presence', body)) console.error('Could not send editor presence release.');
    } else {
      release(entry).catch((err) => console.error('Could not release editor presence:', err));
    }
    if (!current.size) { clearInterval(timer); timer = null; }
  }
  function leave(closing = false) {
    for (const id of current.keys()) discard(id, closing);
  }
  function keep(bookId) {
    for (const id of current.keys()) if (id !== bookId) discard(id);
  }
  function renew() {
    for (const active of current.values()) {
      send(active, 'renew').then((result) => {
        if (unavailableShown && result.other) {
          window.GoldfishBridge.say('This item is also open elsewhere. Simultaneous edits may conflict or overwrite each other.', 8000);
        }
        unavailableShown = false;
      }).catch(unavailable);
    }
  }
  async function enter(bookId) {
    if (current.has(bookId)) return true;
    const entry = { bookId, instanceId: crypto.randomUUID() };
    let result;
    try {
      await releasePending();
      result = await send(entry, 'enter');
      unavailableShown = false;
    } catch (err) {
      unavailable(err);
    }
    if (result && result.other) {
      const yes = await window.GoldfishDialog.confirm({
        title: 'This item is open elsewhere',
        body: 'Another tab or device has this book or article open. Changes made in both places may conflict or overwrite each other.',
        action: 'Continue anyway', cancel: 'Cancel'
      });
      if (!yes) {
        await release(entry).catch((err) => console.error('Could not release editor presence:', err));
        return false;
      }
    }
    current.set(bookId, entry);
    if (!timer) timer = setInterval(renew, 30000);
    return true;
  }
  let hiddenItem = null;
  window.addEventListener('pagehide', () => {
    hiddenItem = window.Studio.editor.book()?.id;
    leave(true);
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || !hiddenItem) return;
    enter(hiddenItem).then((ok) => {
      if (!ok) window.Studio.editor.close();
    }).catch(unavailable);
  });
  window.addEventListener('online', renew);
  window.GoldfishPresence = { enter, keep, discard, leave };
})();
