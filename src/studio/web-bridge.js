/* ============================ NEO ON THE WEB ============================ */
/* The window.neo doorway, for a browser tab. Desktop NEO gets it from     */
/* preload.js and main.js; NEO Pocket from pocket-bridge.js, which this    */
/* follows. Books live in the library on the server (outbox.js carries     */
/* the saves there). What only a computer of one's own can do (email,      */
/* painted covers, print-ready PDFs) says so, quietly; writing never does. */

(() => {
  const S = window.GoldfishStore;
  const BUILD = window.GOLDFISH_BUILD || { name: 'NEO', neoVersion: '0', locales: [] };
  const NAME = BUILD.name;
  const rpc = (method, ...args) => S.rpc(method, args);
  const t = (s, vars) => (window.NeoI18n ? window.NeoI18n.t(s, vars) : s);
  const say = (msg, ms) => { if (typeof toast === 'function') toast(msg, ms); };
  const menuIpc = (channel, ...args) => (window.GoldfishMenuCore ? window.GoldfishMenuCore.ipc(channel, ...args) : undefined);
  const snap = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const DESKTOP_ONLY = 'This needs the NEO desktop app. Studio → Download library gives you your books to open there.';

  const plat = (navigator.platform || '').toLowerCase();
  const platform = plat.includes('mac') ? 'darwin' : plat.includes('win') ? 'win32' : 'linux';

  // ---------- interface language: the same locales/ files as the desktop ----------
  // Read synchronously, as on the desktop: app/core.js wants it as it loads.
  const UI_LANGUAGE = 'neo-web-ui-language';
  // The studio's own name, where NEO's words say "NEO". Every string is looked
  // up by its English text, so the name changes at the lookup, in any language,
  // and never inside a title or a name the writer typed (those are filled in after).
  const named = (v) => (typeof v === 'string' ? v.replace(/\bNEO\b/g, NAME)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, s]) => [k, named(s)])) : v);
  const renamed = (dict, keysToo) => new Proxy(dict, {
    get: (d, key) => (typeof key !== 'string' ? d[key]
      : Object.hasOwn(d, key) ? named(d[key])
        : keysToo && key.includes('NEO') ? named(key) : undefined)
  });
  function loadLocale() {
    let want = '';
    try { want = localStorage.getItem(UI_LANGUAGE) || ''; } catch { /* storage off */ }
    want = String(want || navigator.language || 'en').replace('_', '-');
    const codes = BUILD.locales.map((l) => l.code);
    const have = (c) => codes.find((x) => x.toLowerCase() === c.toLowerCase());
    const locale = have(want) || have(want.split('-')[0]) || 'en';
    const get = (code) => {
      try {
        const x = new XMLHttpRequest();
        x.open('GET', 'locales/' + code + '.json', false);
        x.send();
        if (x.status === 200 && x.responseText) return JSON.parse(x.responseText);
      } catch { /* no such language */ }
      return null;
    };
    const english = get('en') || {};
    if (locale === 'en') return { locale, dict: renamed(english, true), base: renamed(english, true) };
    const base = locale.split('-')[0];
    return { locale, dict: renamed({ ...(base !== locale ? get(base) || {} : {}), ...(get(locale) || {}) }, false), base: renamed(english, true) };
  }
  // (the tab's title is set by NEO's own code, with NEO's name after the book's)
  const titleEl = document.querySelector('title');
  if (titleEl) {
    new MutationObserver(() => {
      const want = document.title.replace(/(^| — )NEO$/, '$1' + NAME);
      if (want !== document.title) document.title = want;
    }).observe(titleEl, { childList: true });
  }

  // Letter in the Americas and the Philippines, A4 elsewhere (as main.js)
  const LETTER = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'GT', 'CR', 'PA', 'DO', 'PR', 'SV', 'HN', 'NI', 'BZ'];
  const region = (() => { try { return new Intl.Locale(navigator.language).maximize().region || ''; } catch { return ''; } })();

  // ---------- the menu bar's messages (web-menu.js sends what the desktop's menus do) ----------
  let menuListener = null;
  const deliver = (msg) => {
    if (msg.type === 'about') window.GoldfishAbout.open();
    else if (menuListener) menuListener(msg);
  };
  const isFullScreen = () => !!document.fullscreenElement;
  document.addEventListener('fullscreenchange', () => deliver({ type: 'fullScreen', value: isFullScreen() }));

  // ---------- files the writer picks or drops ----------
  // NEO asks for a file's path and hands it back to read; a browser has no
  // paths, so each file gets a name of its own that ends as the file's does
  const picked = new Map();
  let pickedSeq = 0;
  function pathForFile(file) {
    const token = `goldfish-file/${++pickedSeq}/${file.name}`;
    picked.set(token, file);
    return token;
  }
  function pick(accept, multiple) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = !!multiple;
      input.hidden = true;
      document.body.appendChild(input);
      const done = (list) => { input.remove(); resolve(list); };
      input.addEventListener('change', () => done([...input.files]));
      input.addEventListener('cancel', () => done([]));
      input.click();
    });
  }
  async function importFiles(paths) {
    const out = [];
    for (const p of paths || []) {
      const file = picked.get(p);
      if (!file || !/\.(docx|txt|md|fountain|fdx)$/i.test(file.name)) continue;
      try {
        out.push(await window.GoldfishImport.importFile(file.name, new Uint8Array(await file.arrayBuffer())));
      } catch (err) {
        out.push({ name: file.name, error: String((err && err.message) || err) });
      }
    }
    return out;
  }

  // ---------- exports: the page builds the file, the browser saves it ----------
  const MIME = {
    txt: 'text/plain', md: 'text/markdown', html: 'text/html', fountain: 'text/plain', fdx: 'application/xml',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', epub: 'application/epub+zip',
    png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp'
  };
  function download(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // A PDF is the browser's own printing (Save as PDF is one of its printers),
  // from a frame holding the book. A book gets the desktop's inch of margin;
  // a script lays out its own pages.
  function printPage(html, screenplay) {
    const page = screenplay ? html : String(html).replace('</head>', '<style>@page { margin: 1in; }</style></head>');
    const url = URL.createObjectURL(new Blob([page], { type: 'text/html' }));
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    const gone = () => { frame.remove(); URL.revokeObjectURL(url); };
    frame.onload = () => {
      try {
        frame.contentWindow.addEventListener('afterprint', () => setTimeout(gone, 1000));
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (err) {
        gone();
        say(t('Couldn’t export: {error}', { error: String((err && err.message) || err) }), 8000);
      }
    };
    setTimeout(gone, 10 * 60 * 1000);
    frame.src = url;
    document.body.appendChild(frame);
  }
  async function exportSave({ format, defaultName, content, zipEntries, base64, print }) {
    const name = (defaultName || 'book') + '.' + format;
    if (zipEntries) {
      // the same shape main.js zips on the desktop: [{path, content, base64?, store?}]
      const zip = new window.JSZip();
      for (const e of zipEntries) zip.file(e.path, e.content, { base64: !!e.base64, compression: e.store ? 'STORE' : 'DEFLATE' });
      download(name, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: MIME[format] || 'application/zip' }));
      return name;
    }
    if (base64) {
      const bin = atob(content);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      download(name, new Blob([bytes], { type: MIME[format] || 'application/octet-stream' }));
      return name;
    }
    if (format === 'pdf') { printPage(content, print === 'screenplay'); return null; } // (the print window speaks for itself)
    download(name, new Blob([content], { type: (MIME[format] || 'text/plain') + ';charset=utf-8' }));
    return name;
  }

  // ---------- spellcheck: Pocket's worker (Hunspell and the dictionaries in dict/) ----------
  let spellCodes = null;   // { code: label }, from dict/languages.json
  let spellReady = null;   // { language, ok: Promise<boolean> }
  const spellAdded = new Set();
  let engine = null;
  const lib = () => (typeof library !== 'undefined' && library) || {}; // app/core.js's library.json
  async function spellLanguages() {
    if (!spellCodes) {
      try { spellCodes = await (await fetch('dict/languages.json')).json(); } catch { spellCodes = null; return {}; }
    }
    return spellCodes;
  }
  // the same rule as defaultSpellLanguage() in main.js
  function wantedLanguage(codes) {
    const chosen = lib().spellLanguage;
    if (codes[chosen]) return chosen;
    const ui = String((window.neo.i18n && window.neo.i18n.locale) || 'en');
    if (codes[ui]) return ui;
    const base = ui.split('-')[0];
    return codes[base] ? base : 'en-US';
  }
  function spellEngine() {
    if (engine) return engine;
    const worker = new Worker('pocket-spell.js', { type: 'module' });
    const waiting = new Map();
    let n = 0;
    const fail = () => {
      for (const done of waiting.values()) done({ ok: false, error: 'the spellchecker stopped' });
      waiting.clear();
      engine = null;
      spellReady = null;
    };
    worker.onmessage = (e) => {
      const done = waiting.get(e.data && e.data.id);
      if (done) { waiting.delete(e.data.id); done(e.data); }
    };
    worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fail(); };
    return (engine = (msg) => new Promise((resolve) => {
      const id = ++n;
      waiting.set(id, resolve);
      worker.postMessage({ ...msg, id });
    }));
  }
  // load the dictionary the writer wants (or the one asked for), once
  async function spellEnsure(code) {
    const codes = await spellLanguages();
    const language = code || wantedLanguage(codes);
    if (!codes[language]) return false;
    if (spellReady && spellReady.language === language) return spellReady.ok;
    const custom = (lib().customWords || []).filter((w) => typeof w === 'string' && w);
    const ready = {
      language,
      ok: spellEngine()({ type: 'load', language, custom }).then((r) => {
        if (!r.ok) window.neo.logError('spell: ' + language + ' did not load: ' + r.error);
        return !!r.ok;
      })
    };
    spellReady = ready;
    spellAdded.clear();
    for (const w of custom) spellAdded.add(w);
    return ready.ok;
  }

  // The shelves draw each item's metadata one read after another (app/shelf.js:
  // shelfMeta); the first time the library is read they all come in one request.
  let shelvesPrimed = false;
  function primeShelves(lib) {
    if (shelvesPrimed || !lib || !Array.isArray(lib.shelves)) return;
    shelvesPrimed = true;
    const ids = [...new Set(lib.shelves.flatMap((s) => (s && Array.isArray(s.bookIds) ? s.bookIds : [])))]
      .filter((id) => typeof id === 'string');
    if (!ids.length) return;
    const batch = rpc('readBookMetas', ids);
    for (const id of ids) S.prime('readBookMeta', [id], 'meta:' + id, batch.then((all) => (all ? all[id] : undefined)));
    // then, quietly, every item whole: the latest written first, so opening it waits on nothing
    batch.then((all) => {
      const at = (id) => String((all && all[id] && all[id].modified) || '');
      setTimeout(() => readAllAhead([...ids].sort((a, b) => at(b).localeCompare(at(a)))), 2000);
    }, () => {});
  }

  /* ---------- books read ahead ----------
     A whole item (metadata, chapters, stickies, darlings) in one request, kept here and not in
     the read cache, so NEO's own looks at the server (its 30-second refresh) stay fresh. A save
     to an item lets go of its copy; a copy is handed to NEO's reads only as the item opens. */
  const ahead = new Map();   // bookId -> { at, bundle }
  const reading = new Map(); // bookId -> the request on its way
  const handed = new Set();  // opened since: read again on closing (readAgain), not by the walk
  let opening = 0;
  const itemOf = (key) => (/^(?:meta|ch|aux|json|snap|snap-gone):([^/]+)/.exec(key || '') || [])[1];
  window.addEventListener('goldfish-write', (e) => {
    const id = itemOf(e.detail);
    if (!id) return;
    ahead.delete(id);
    reading.delete(id); // (one on its way read the item before this save)
  });

  function readAhead(bookId) {
    const on = reading.get(bookId);
    if (on) return on.promise;
    const entry = {};
    entry.promise = rpc('readBookBundle', bookId).then((bundle) => {
      if (reading.get(bookId) !== entry) return null;
      if (bundle) ahead.set(bookId, { at: Date.now(), bundle });
      return bundle;
    }, () => null).finally(() => { if (reading.get(bookId) === entry) reading.delete(bookId); });
    reading.set(bookId, entry);
    return entry.promise;
  }

  let queue = [];
  let walking = false;
  async function readAllAhead(ids) {
    queue = ids.filter((id) => typeof id === 'string');
    if (walking) return;
    walking = true;
    try {
      while (queue.length) {
        // (a hidden tab or a book being opened comes first)
        while (document.hidden || opening) await new Promise((r) => setTimeout(r, 500));
        const id = queue.shift();
        if (!ahead.has(id) && !handed.has(id)) await readAhead(id);
      }
    } finally { walking = false; }
  }

  // An item is opening: its pieces go where NEO's reads will look (outbox.js: prime). From a
  // copy read ahead that is at once; otherwise from one request, as the pieces arrive.
  // Answers how old the copy was (ms), or null when it had to be asked for.
  function primeItem(bookId) {
    handed.add(bookId);
    const kept = ahead.get(bookId);
    ahead.delete(bookId);
    const hand = (bundle) => {
      if (!bundle) return;
      const { meta, chapters, stickies, darlings } = bundle;
      for (const [chId, html] of Object.entries(chapters || {})) S.prime('readChapter', [bookId, chId], `ch:${bookId}/${chId}`, Promise.resolve(html));
      S.prime('readJSON', [bookId, 'stickies', []], `json:${bookId}/stickies`, Promise.resolve(stickies));
      S.prime('readJSON', [bookId, 'darlings', []], `json:${bookId}/darlings`, Promise.resolve(darlings));
      return meta;
    };
    if (kept) {
      S.prime('readBookMeta', [bookId], 'meta:' + bookId, Promise.resolve(hand(kept.bundle)));
      return Date.now() - kept.at;
    }
    // (the chapters are put in place before NEO hears the metadata that names them)
    S.prime('readBookMeta', [bookId], 'meta:' + bookId, readAhead(bookId).then((bundle) => {
      ahead.delete(bookId);
      return hand(bundle);
    }));
    return null;
  }

  // the item closed: once its saves are on the server, it is read again for next time
  async function readAgain(bookId) {
    if (await S.settled(15000)) readAhead(bookId);
  }

  window.neo = {
    platform,
    i18n: loadLocale(),
    paper: LETTER.includes(region) ? 'Letter' : 'A4',

    /* ---------- library ---------- */
    readLibrary: async () => {
      let lib;
      try { lib = await S.read('readLibrary', [], 'library'); } catch (err) {
        window.GoldfishLibraryWait.failed();
        throw err;
      }
      primeShelves(lib);
      return lib;
    },
    writeLibrary: (data) => S.write({ method: 'writeLibrary', args: [snap(data)], key: 'library', view: snap(data), exp: -1 }),
    // a served address, so cover art shows (app/shelf.js builds the picture's URL from it)
    libraryPath: async () => location.origin + '/api/gf-studio/library/file',

    /* ---------- books ---------- */
    createBook: (meta) => rpc('createBook', meta),
    duplicateBook: (bookId, title) => rpc('duplicateBook', bookId, title),
    listBooks: () => rpc('listBooks'),
    readBookMeta: (bookId) => S.read('readBookMeta', [bookId], 'meta:' + bookId),
    writeBookMeta: (bookId, meta, known) => S.write({
      method: 'writeBookMeta', args: [bookId, snap(meta), snap(known)], key: 'meta:' + bookId, view: { ...snap(meta), id: bookId }, exp: -1
    }),
    // the desktop asks before a book goes to the system's Trash; here it goes to
    // Deleted Books inside the library, which the Trash (trash.js) shows
    deleteBook: async (bookId, title) => {
      // a server without narration (GOLDFISH_NARRATION=off) answers 404 here: no recordings to speak of
      let recordings = [];
      try {
        const response = await fetch('/api/gf-studio/site/narration/recordings?' + new URLSearchParams({ book: bookId, forDeletion: '1' }), { credentials: 'same-origin' });
        if (response.status !== 404) {
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || 'Could not check recordings.');
          recordings = body.result;
        }
      }
      catch (err) { say((err && err.message) || 'Could not check recordings.'); return false; }
      const live = window.GoldfishPublish.onSite(bookId) ? '\n\nIt is on the site now: it comes off the site too, and links to it stop working. Restored, it comes back as a draft.' : '';
      const audio = recordings.length ? '\n\nIts recordings will be deleted and will not be restored from the Trash. Existing backup copies will remain.' : '';
      if (!(await window.GoldfishDialog.confirm({
        message: `Move “${title || t('Untitled')}” to the Trash?\n\nIt leaves your shelves. You can restore it from the Trash.${live}${audio}`,
        action: 'Move to Trash', danger: true
      }))) return false;
      let gone;
      try { gone = await rpc('deleteBook', bookId, recordings); }
      catch (err) { say((err && err.message) || 'Could not move the item to the Trash.'); return false; }
      window.dispatchEvent(new Event('goldfish-trash'));
      ahead.delete(bookId);
      return gone;
    },

    /* ---------- chapters ---------- */
    readChapter: (bookId, chId) => S.read('readChapter', [bookId, chId], `ch:${bookId}/${chId}`),
    // (a chapter the writer is typing in keeps the stamp NEO last saw: see editor-host.js, collab)
    chapterStamps: async (bookId) => {
      const { stamps, byApp } = await rpc('chapterStampsSeen', bookId);
      return window.Studio && window.Studio.collab ? window.Studio.collab.stamps(bookId, stamps, byApp) : stamps;
    },
    writeChapter: (bookId, chId, html, expected) => S.write({
      method: 'writeChapter', args: [bookId, chId, html, expected === undefined ? null : expected], key: `ch:${bookId}/${chId}`, view: html, exp: 3
    }),
    deleteChapter: (bookId, chId) => S.write({ method: 'deleteChapter', args: [bookId, chId], key: `ch:${bookId}/${chId}`, view: '', exp: -1 }),

    /* ---------- notes / outline / json sidecars ---------- */
    readAux: (bookId, name) => S.read('readAux', [bookId, name], `aux:${bookId}/${name}`),
    writeAux: (bookId, name, html, expected) => S.write({
      method: 'writeAux', args: [bookId, name, html, expected === undefined ? null : expected], key: `aux:${bookId}/${name}`, view: html, exp: 3
    }),
    readJSON: async (bookId, name, fallback) => {
      const v = await S.read('readJSON', [bookId, name, snap(fallback)], `json:${bookId}/${name}`);
      return v === null || v === undefined ? snap(fallback) : v;
    },
    writeJSON: (bookId, name, data) => S.write({ method: 'writeJSON', args: [bookId, name, snap(data)], key: `json:${bookId}/${name}`, view: snap(data), exp: -1 }),

    /* ---------- snapshots of a book ---------- */
    snapshotList: (bookId) => rpc('snapshotList', bookId),
    snapshotRead: (bookId, name, file) => S.read('snapshotRead', [bookId, name, file], `snap:${bookId}/${name}/${file}`),
    snapshotWrite: (bookId, name, file, text) => S.write({ method: 'snapshotWrite', args: [bookId, name, file, text], key: `snap:${bookId}/${name}/${file}`, view: text, exp: -1 }),
    snapshotRemove: (bookId, name) => S.write({ method: 'snapshotRemove', args: [bookId, name], key: `snap-gone:${bookId}/${name}`, view: null, exp: -1 }),

    /* ---------- covers ---------- */
    readCover: (bookId, fname) => rpc('readCover', bookId, fname),
    pickCover: async () => {
      const [file] = await pick('image/png,image/jpeg,image/webp', false);
      return file ? pathForFile(file) : null;
    },
    setCover: async (bookId, srcPath) => {
      const file = picked.get(srcPath);
      if (!file) return null;
      try {
        const res = await fetch('/api/gf-studio/library/cover?book=' + encodeURIComponent(bookId), { method: 'POST', credentials: 'same-origin', body: file });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error((body && body.error) || 'The cover could not be saved');
        return body.result;
      } catch (err) {
        say(String((err && err.message) || err), 6000);
        return null;
      }
    },
    removeCover: (bookId) => rpc('removeCover', bookId),

    /* ---------- import and export ---------- */
    pathForFile,
    importFiles,
    importPick: async (opts) => {
      const chapters = !!(opts && opts.chapters);
      const results = await window.GoldfishImportDialog.open({
        title: chapters ? 'Import chapters' : 'Import manuscript',
        description: chapters
          ? 'Add chapters to the open book after the current chapter. Existing writing stays in place.'
          : 'Create new books or scripts on your Library shelf from manuscript files.',
        extensions: chapters ? ['docx', 'txt', 'md'] : ['docx', 'txt', 'md', 'fountain', 'fdx'],
        multiple: true,
        submit: (files) => importFiles(files.map(pathForFile))
      });
      return results || [];
    },
    exportSave,

    /* ---------- spellcheck ---------- */
    spellCheckWords: async (words) => {
      const out = {};
      for (const w of words) out[w] = true; // no checker: nothing is wrong
      if (!(await spellEnsure())) return out;
      // words learned on another device since the dictionary loaded
      for (const w of lib().customWords || []) {
        if (typeof w !== 'string' || !w || spellAdded.has(w)) continue;
        spellAdded.add(w);
        spellEngine()({ type: 'add', word: w });
      }
      const r = await spellEngine()({ type: 'check', words });
      return r.ok ? r.result : out;
    },
    spellSuggest: async (word) => {
      if (!(await spellEnsure())) return [];
      const r = await spellEngine()({ type: 'suggest', word });
      return r.ok ? r.result : [];
    },
    spellLearn: async (word) => {
      if (typeof word === 'string' && word) {
        spellAdded.add(word);
        if (spellReady) await spellEngine()({ type: 'add', word });
      }
      return true;
    },
    setSpellLanguage: (code) => spellEnsure(code),

    /* ---------- the window ---------- */
    fullscreenToggle: async () => {
      try { await (isFullScreen() ? document.exitFullscreen() : document.documentElement.requestFullscreen()); } catch { /* the browser said no */ }
      return true;
    },
    fullscreenEscape: async () => {
      if (!isFullScreen()) return false;
      try { await document.exitFullscreen(); } catch { /* already out */ }
      return true;
    },
    appVersion: async () => BUILD.neoVersion,
    // (a browser tab is never "an update": What's New stays in the Help menu)
    isPackaged: () => false,
    logError: (msg) => {
      console.error('[neo]', msg);
      if (S.isOffline()) return Promise.resolve(true); // (the server can't be told while it can't be reached)
      return rpc('logError', String(msg)).catch(() => true);
    },

    /* ---------- the menu bar: its messages in, its ticks out ---------- */
    onMenu: (fn) => { menuListener = fn; },
    poetryState: (on) => { menuIpc('poetry:state', on); },
    flushState: (on) => { menuIpc('flush:state', on); },
    scriptState: (st) => { menuIpc('script:state', st); },
    scriptContext: (st) => menuIpc('script:context', st),
    typewriterState: (on) => { menuIpc('typewriter:state', on); },
    nbspMarksState: (on) => { menuIpc('nbspmarks:state', on); },
    pagesState: (st) => { menuIpc('pages:state', st); },
    pageWidthState: (v) => { menuIpc('pagewidth:state', v); },
    vimState: (on) => { menuIpc('vim:state', on); },
    uiZoomState: (z) => { menuIpc('uizoom:state', z); },
    viewState: (st) => { menuIpc('view:state', st); },
    writingStyleState: (st) => { menuIpc('style:state', st); },
    featuresState: (on) => { menuIpc('features:state', on); },
    uiLanguages: async () => menuIpc('i18n:languages'),
    setUiLanguage: (code) => { menuIpc('i18n:set', code); },
    reloadForLanguage: async () => { location.reload(); return true; },

    /* ---------- desktop powers, politely absent ---------- */
    // macOS's accent picker is the system's own setting in a browser:
    // leaving this out keeps the switch for it out of Options
    setPressHold: undefined,
    pressHold: () => false,
    lookUpText: async () => { say(DESKTOP_ONLY, 6000); return true; },
    hasSecret: async () => false,
    setSecret: async () => false,
    paintCover: async () => ({ error: DESKTOP_ONLY }),
    emailDraft: async () => ({ ok: false }),
    printPaperback: async () => { throw new Error(DESKTOP_ONLY); },
    printManuscript: async () => { throw new Error(DESKTOP_ONLY); },
    checkForUpdate: async () => ({ hasUpdate: false, currentVersion: BUILD.neoVersion, canInstall: false }),
    installUpdate: async () => false,
    openRelease: async () => true,
    pocketLibrary: async () => ({ offer: false }),
    usePocketLibrary: async () => false
  };

  window.GoldfishBridge = {
    deliver, pick, download, say,
    // books read ahead: see readAhead
    ahead: {
      prime: primeItem,
      again: readAgain,
      opening: (on) => { opening = Math.max(0, opening + (on ? 1 : -1)); },
    },
  };

})();
