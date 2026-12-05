/* The road between NEO's window and the library on the server.

   A save is written down in this browser before it is sent, and stays
   written down until the server has it: a dropped connection, a closed tab
   or a crash leaves the words here, and they are sent when NEO next opens.
   A read with no connection gets what this browser last saw.

   NEO itself tries a failed save again every twenty seconds, and handles a
   chapter another device changed; nothing here gets in the way of either. */

(() => {
  const RPC = '/api/gf-studio/library/rpc';
  // (storage names from before the rename, kept so a browser's unsent work is still found)
  const JOURNAL = 'neo-web-journal:';

  class NetworkError extends Error {}
  class AuthError extends Error {}
  class ConversionError extends Error {}

  // A save that found no connection is no accident: the dot says so, and the
  // save is tried again. NEO's own safety net (app/startup.js) never hears of it.
  window.addEventListener('unhandledrejection', (e) => {
    if (!(e.reason instanceof NetworkError) && !(e.reason instanceof AuthError)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });

  async function rpc(method, args) {
    let res;
    try {
      res = await fetch(RPC, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args })
      });
    } catch (err) {
      throw new NetworkError(String((err && err.message) || err));
    }
    if (res.status === 401) throw new AuthError('Signed out');
    if (res.status === 503 && res.headers.get('X-Goldfish-Error') === 'article-conversion') {
      throw new ConversionError('This edit belongs to an item whose ID has changed.');
    }
    if (res.status >= 500) throw new NetworkError('The server answered ' + res.status);
    let body = null;
    try { body = await res.json(); } catch { /* no JSON: the status says it */ }
    if (!res.ok) throw new Error((body && body.error) || 'The server answered ' + res.status);
    return body ? body.result : null;
  }

  // ---------- this browser's own copy: IndexedDB, with localStorage for the last moment ----------
  let idb = null;
  const opened = new Promise((resolve) => {
    try {
      const req = indexedDB.open('neo-web', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('outbox', { keyPath: 'key' });
        req.result.createObjectStore('cache');
      };
      req.onsuccess = () => { idb = req.result; resolve(); };
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch { resolve(); }
  });
  const asked = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const cachePut = (key, v) => {
    if (!idb) return;
    try { idb.transaction('cache', 'readwrite').objectStore('cache').put({ v }, key); } catch { /* a nicety */ }
  };
  const cacheGet = async (key) => {
    if (!idb) return undefined;
    try { return await asked(idb.transaction('cache').objectStore('cache').get(key)); } catch { return undefined; }
  };

  // key -> the newest save for that page the server doesn't have yet
  const pending = new Map();
  // key -> what a save sent from here (not by NEO's own call) left on the server
  const serverHolds = new Map();
  const chains = {};
  let seq = 0;
  const nextId = () => Date.now() * 1000 + (seq++ % 1000);

  // Written to localStorage at once (a closing tab can't wait for
  // IndexedDB), then to IndexedDB, which takes it from there
  function keep(entry) {
    const stored = { id: entry.id, key: entry.key, method: entry.method, args: entry.args, view: entry.view, exp: entry.exp, blocked: !!entry.blocked };
    try { localStorage.setItem(JOURNAL + entry.key, JSON.stringify(stored)); } catch { /* full: IndexedDB has room */ }
    if (!idb) return;
    try {
      const tx = idb.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(stored);
      tx.oncomplete = () => {
        try {
          const j = JSON.parse(localStorage.getItem(JOURNAL + entry.key) || 'null');
          if (j && j.id === entry.id) localStorage.removeItem(JOURNAL + entry.key);
        } catch { /* fine */ }
      };
    } catch { /* localStorage has it */ }
  }
  function forget(entry) {
    if (pending.get(entry.key) !== entry) return; // a newer save took its place
    pending.delete(entry.key);
    try { localStorage.removeItem(JOURNAL + entry.key); } catch { /* fine */ }
    if (idb) { try { idb.transaction('outbox', 'readwrite').objectStore('outbox').delete(entry.key); } catch { /* fine */ } }
    if (!pending.size) window.dispatchEvent(new Event('goldfish-saved'));
  }
  // true once every save has reached the server; false if `ms` passes first
  const settled = (ms) => new Promise((resolve) => {
    const until = Date.now() + ms;
    const look = () => (!pending.size ? resolve(true) : Date.now() > until ? resolve(false) : setTimeout(look, 150));
    look();
  });

  const ready = opened.then(async () => {
    const found = [];
    if (idb) { try { found.push(...await asked(idb.transaction('outbox').objectStore('outbox').getAll())); } catch { /* none */ } }
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (name && name.startsWith(JOURNAL)) found.push(JSON.parse(localStorage.getItem(name)));
      }
    } catch { /* storage off */ }
    for (const e of found) {
      if (!e || !e.key) continue;
      const have = pending.get(e.key);
      if (!have || have.id < e.id) pending.set(e.key, { ...e, attached: false });
    }
    for (const e of pending.values()) keep(e);
    show();
    if (pending.size) flushSoon(0);
  });

  // one request at a time per page, in the order they were asked for
  function inOrder(key, fn) {
    const run = (chains[key] || Promise.resolve()).catch(() => {}).then(fn);
    chains[key] = run;
    run.catch(() => {}).finally(() => { if (chains[key] === run) delete chains[key]; });
    return run;
  }
  const argsToSend = (entry) => {
    if (entry.exp < 0 || !serverHolds.has(entry.key)) return entry.args;
    const args = entry.args.slice();
    args[entry.exp] = serverHolds.get(entry.key);
    return args;
  };
  const canSend = () => [...pending.values()].some((entry) => !entry.blocked);
  function block(entry, err) {
    entry = pending.get(entry.key) || entry;
    entry.blocked = true;
    keep(entry);
    console.error('studio: an edit needs recovery after item ID conversion', err);
    if (window.GoldfishBridge) window.GoldfishBridge.say('An unsent edit needs recovery after item ID conversion. Click the red save indicator to download it.', 10000);
  }

  // ---------- a save NEO asks for ----------
  // spec: { method, args, key, view, exp } — view is what a read of this
  // page returns until the server has it; exp is where `expected` sits in args
  async function write(spec) {
    await ready;
    primed.delete(spec.key); // a read asked for before this save would bring back the old page
    // (books read ahead, web-bridge.js: readAhead, let go of the item this save belongs to)
    window.dispatchEvent(new CustomEvent('goldfish-write', { detail: spec.key }));
    const prior = pending.get(spec.key);
    const entry = { id: nextId(), key: spec.key, method: spec.method, args: spec.args.slice(), view: spec.view, exp: spec.exp, attached: true };
    // an older save of this page never arrived: the server still holds what that one expected
    if (entry.exp >= 0 && prior && prior.exp >= 0) entry.args[entry.exp] = prior.args[prior.exp];
    pending.set(entry.key, entry);
    keep(entry);
    cachePut(entry.key, entry.view);
    show();
    try {
      const result = await inOrder(entry.key, () => rpc(entry.method, argsToSend(entry)));
      serverHolds.delete(entry.key);
      if (result && typeof result.conflict === 'string') {
        // NEO keeps that text as a chapter of its own, then saves over it
        entry.args[entry.exp] = result.conflict;
        if (pending.get(entry.key) === entry) keep(entry);
      } else if (!(result && Array.isArray(result.unseen))) {
        forget(entry);
      }
      online(true);
      return result;
    } catch (err) {
      if (err instanceof ConversionError) {
        block(entry, err);
      } else if (err instanceof NetworkError || err instanceof AuthError) {
        online(false, err instanceof AuthError);
        flushSoon();
      } else {
        forget(entry); // refused for good: sending it again would only be refused again
      }
      throw err;
    } finally {
      entry.attached = false;
      show();
    }
  }

  // ---------- saves nobody is waiting on: the connection dropped, or the tab closed ----------
  let flushTimer = null;
  let backoff = 3000;
  function flushSoon(ms) {
    if (flushTimer) return;
    flushTimer = setTimeout(() => { flushTimer = null; flush(); }, ms === undefined ? backoff : ms);
  }
  let flushing = false;
  async function flush() {
    if (flushing) return;
    flushing = true;
    let waiting = false;
    try {
      for (const entry of [...pending.values()].sort((a, b) => a.id - b.id)) {
        if (entry.blocked) continue;
        if (entry.attached) { waiting = true; continue; }
        await inOrder(entry.key, () => deliver(entry));
      }
      online(true);
      backoff = 3000;
    } catch (err) {
      if (err instanceof NetworkError || err instanceof AuthError) {
        online(false, err instanceof AuthError);
        backoff = Math.min(backoff * 2, 30000);
      } else {
        console.error('studio: a kept save was refused', err);
      }
      waiting = true;
    } finally {
      flushing = false;
      show();
      if (waiting && pending.size) flushSoon();
    }
  }
  async function deliver(entry) {
    if (pending.get(entry.key) !== entry || entry.attached) return;
    let result;
    try {
      result = await rpc(entry.method, argsToSend(entry));
    } catch (err) {
      if (err instanceof ConversionError) { block(entry, err); return; }
      if (err instanceof NetworkError || err instanceof AuthError) throw err;
      forget(entry);
      throw err;
    }
    if (entry.method === 'writeChapter' && result && typeof result.conflict === 'string') {
      // another device wrote this chapter since: its words stay, and these go to the book's Darlings
      await rpc('keepInDarlings', [entry.args[0], entry.args[1], entry.view]);
    } else if (entry.method === 'writeBookMeta' && result && Array.isArray(result.unseen)) {
      // chapters another device added since: they join this list, and it is sent again
      const meta = entry.args[1];
      const order = Array.isArray(meta.chapterOrder) ? meta.chapterOrder : (meta.chapterOrder = []);
      for (const c of result.unseen) if (!order.includes(c)) order.push(c);
      const known = [...new Set([...(Array.isArray(entry.args[2]) ? entry.args[2] : []), ...result.unseen])];
      await rpc('writeBookMeta', [entry.args[0], meta, known]);
    } else if (entry.exp >= 0) {
      serverHolds.set(entry.key, entry.view);
    }
    forget(entry);
  }

  // ---------- a read ----------
  const copy = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
  async function fetchRead(method, args, key) {
    // a save of this page is still on its way: what it holds is the page
    const mine = pending.get(key);
    if (mine) return copy(mine.view);
    try {
      const v = await rpc(method, args);
      online(true);
      cachePut(key, v);
      return v;
    } catch (err) {
      if (err instanceof AuthError) { online(false, true); throw err; }
      if (!(err instanceof NetworkError)) throw err;
      online(false);
      const hit = await cacheGet(key);
      if (hit === undefined) throw err;
      return hit.v;
    }
  }
  async function read(method, args, key) {
    await ready;
    const mine = pending.get(key);
    if (mine) return copy(mine.view);
    const hot = primed.get(key);
    if (hot) {
      primed.delete(key);
      try { return await hot; } catch { /* a fresh read says what is wrong */ }
    }
    return fetchRead(method, args, key);
  }

  // ---------- a read asked for ahead of its time ----------
  // Here every read is a round trip. The pieces a shelf or a book opens with are
  // asked for side by side (web-bridge.js: primeShelves, primeItem), and the
  // reads NEO then makes one after another find each piece ready, or on its way.
  // `from` is the answer already coming in a batch; undefined there means a read
  // of its own.
  const primed = new Map();
  function prime(method, args, key, from) {
    const hot = primed.get(key);
    // (an answer in hand takes the place of one only asked for)
    if (hot && !from) return hot;
    const p = (async () => {
      await ready;
      if (from) {
        const v = await from;
        if (v !== undefined) { online(true); cachePut(key, v); return v; }
      }
      return fetchRead(method, args, key);
    })();
    p.catch(() => { /* the read that comes for it hears the answer */ });
    primed.set(key, p);
    setTimeout(() => { if (primed.get(key) === p) primed.delete(key); }, 15000);
    return p;
  }

  // ---------- the dot: nothing while all is saved ----------
  let offline = false;
  let signedOut = false;
  function online(yes, auth) {
    offline = !yes;
    signedOut = !yes && !!auth;
    if (yes && canSend()) flushSoon(0);
    show();
  }
  let dot = null;
  let showTimer = null;
  const TITLES = {
    'signed-out': 'Signed out. Your words are kept in this browser. Click to sign in again.',
    'needs-recovery': 'An unsent edit needs recovery after item ID conversion. Click to download your kept edits; do not clear this browser’s site data.',
    offline: 'No connection. Your words are kept in this browser and will be saved when it returns.',
    saving: 'Saving…'
  };
  function paint(state) {
    dot.dataset.state = state;
    dot.hidden = !state;
    dot.title = TITLES[state] || '';
  }
  function show() {
    if (!dot) return;
    const busy = pending.size > 0;
    const state = [...pending.values()].some((entry) => entry.blocked) ? 'needs-recovery' : signedOut ? 'signed-out' : busy && offline ? 'offline' : busy ? 'saving' : '';
    clearTimeout(showTimer);
    if (state !== 'saving' || dot.dataset.state === 'saving') { paint(state); return; }
    // a save that lands in a moment never shows at all
    paint('');
    showTimer = setTimeout(() => { if (pending.size) paint('saving'); }, 2500);
  }
  document.addEventListener('DOMContentLoaded', () => {
    dot = document.createElement('button');
    dot.id = 'gs-status';
    dot.type = 'button';
    dot.hidden = true;
    dot.setAttribute('aria-live', 'polite');
    dot.addEventListener('click', () => {
      const blocked = [...pending.values()].filter((entry) => entry.blocked);
      if (blocked.length) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(blocked, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'goldfish-unsent-edits.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (signedOut) window.open('/login?next=%2F', '_blank', 'noopener');
    });
    document.body.appendChild(dot);
    show();
  });
  window.addEventListener('online', () => { if (canSend()) { clearTimeout(flushTimer); flushTimer = null; flushSoon(0); } });
  // registered after NEO's own handler, which saves the page first
  window.addEventListener('load', () => {
    window.addEventListener('beforeunload', (e) => {
      if (!pending.size) return;
      e.preventDefault();
      e.returnValue = '';
    });
  });

  window.GoldfishStore = { rpc, read, write, prime, settled, isOffline: () => offline, NetworkError, AuthError };
})();
