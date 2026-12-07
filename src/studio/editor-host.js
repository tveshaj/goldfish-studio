/* The one place the studio reaches into NEO's editor and shelf (vendor/neo, Hugh Howey's
   writing app, MIT). The rest of the studio talks to window.Studio. NEO's scripts load
   after this one, so its names are read only when a call is made. */
(() => {
  const has = (fn) => typeof fn === 'function';

  // which openFromNeo call is the latest, and for which item: NEO quietly lets an
  // open that a newer one overtook come back with nothing (its openGeneration)
  const opening = { attempt: 0, id: null };

  // A see-through layer while an item that was not read ahead is fetched: shown only if the
  // wait is noticeable, it takes the clicks (no second open), and goes however the open ends.
  const AHEAD_FRESH = 30000;
  function waitLayer(id) {
    let layer = null;
    const meta = typeof bookMetaCache !== 'undefined' ? bookMetaCache.get(id) : null;
    const title = meta && meta.title ? `“${meta.title}”` : 'the item';
    const timer = setTimeout(() => {
      layer = document.body.appendChild(document.createElement('div'));
      layer.className = 'gs-busy';
      layer.setAttribute('role', 'status');
      layer.appendChild(document.createElement('span')).className = 'gs-spinner';
      layer.appendChild(document.createElement('span')).textContent = `Opening ${title}…`;
    }, 150);
    const gone = () => { clearTimeout(timer); if (layer) layer.remove(); window.removeEventListener('hashchange', gone); };
    // (leaving for somewhere else while it loads: the layer stops covering it)
    window.addEventListener('hashchange', gone);
    return gone;
  }

  // presence first (a warning can still stop the open), then NEO opens the item
  async function enterAndOpen(id, run, { mine, previous, startedAt, stale }) {
    if (!(await window.GoldfishPresence.enter(id))) return false;
    try {
      if (location.href !== startedAt) {
        if (!previous || previous.id !== id) window.GoldfishPresence.discard(id);
        return false;
      }
      await run();
      if (location.href !== startedAt) {
        if (book && book.id === id) await window.GoldfishNavigation.withoutUpdates(() => backToShelf());
        else if (!previous || previous.id !== id) window.GoldfishPresence.discard(id);
        return false;
      }
      if (!book || book.id !== id) {
        const overtaken = opening.attempt !== mine;
        // a newer open of the same item carries on: the presence it counts on stays
        if ((!previous || previous.id !== id) && !(overtaken && opening.id === id)) window.GoldfishPresence.discard(id);
        if (!overtaken) window.GoldfishBridge.say('That item could not be opened.', 6000);
        return false;
      }
      window.GoldfishPresence.keep(id);
      window.GoldfishNavigation.editorOpened(id);
      // a copy read ahead a while ago: NEO looks at the server once for what changed since
      if (stale && typeof refreshFromDisk === 'function') refreshFromDisk();
      return true;
    } catch (err) {
      if (!previous || previous.id !== id) window.GoldfishPresence.discard(id);
      throw err;
    }
  }

  const editor = {
    // the book or article open in the editor, or null
    book: () => (typeof book !== 'undefined' && book) || null,
    async open(id) { return openBook(id); },
    async close() { return backToShelf(); },
    async openFromNeo(id, run) {
      const mine = ++opening.attempt;
      opening.id = id;
      const previous = this.book();
      const startedAt = location.href;
      const ahead = window.GoldfishBridge.ahead;
      // read ahead: its pieces are handed over now; otherwise asked for in one request
      const age = previous && previous.id === id ? null : ahead.prime(id);
      const done = age === null ? waitLayer(id) : () => {};
      ahead.opening(true);
      try {
        return await enterAndOpen(id, run, { mine, previous, startedAt, stale: age !== null && age > AHEAD_FRESH });
      } finally {
        ahead.opening(false);
        done();
      }
    },
    async closeFromNeo(run) {
      const closing = this.book();
      await run();
      window.GoldfishPresence.leave();
      window.GoldfishNavigation.editorClosed();
      // read again for next time, once its saves are in
      if (closing && !this.book()) window.GoldfishBridge.ahead.again(closing.id);
    },
    // every word typed goes into the save queue now
    flush() { if (typeof flushAllSaves === 'function') flushAllSaves(); },
    // the chapter the caret is in
    chapterId: () => (typeof currentChapterId === 'string' ? currentChapterId : null),

    // a new book opens with its first chapter in hand (a plotter's opens on its outline)
    async openNew({ id, first }) {
      await openBook(id);
      if (!book || book.id !== id || currentTab !== 'manuscript') return;
      if (!first && !book.chapterOrder.length) first = createChapterAt(storyEnd());
      if (first) focusChapter(first);
    },

    // pieces put back as NEO restores a snapshot (saving.js: restoreSnapshot): the book as it
    // stands is snapshotted first, so no words are lost
    async restore(pieces) {
      await takeSnapshot('r');
      snapshotStructure('snapshot');
      book.chapterTitles = book.chapterTitles || {};
      const back = pieces.filter((piece) => book.chapterOrder.includes(piece.id));
      for (const piece of back) {
        chapterHTML[piece.id] = piece.html;
        if (piece.title) book.chapterTitles[piece.id] = piece.title; else delete book.chapterTitles[piece.id];
      }
      wordCache = {};
      for (const piece of back) await persistChapter(piece.id);
      await saveMeta();
      switchTab('manuscript');
      renderChapters();
      updateCounters();
      scheduleNavRefresh();
    },

    // a kept snapshot, in the book's own history
    keep() { return takeSnapshot(SNAP_KEPT); },
  };

  const shelf = {
    // a book or article on a shelf, as NEO's createBookOnShelf makes one, with the title known
    async create(onShelf, type, title) {
      const meta = await window.neo.createBook({ author: displayAuthor(), title, type });
      const defaults = library.tabDefaults;
      meta.tabNames = {
        notes: (defaults && defaults.notes) || 'Notes',
        outline: (defaults && defaults.outline) || 'Outline'
      };
      let first = null;
      if (type === 'article') {
        // an article is one piece: it opens on its page, with no chapter to make first
        meta.goldfish = { type: 'article' };
        first = 'ch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        await window.neo.writeChapter(meta.id, first, '<p><br></p>');
        meta.chapterOrder = [first];
      }
      await writeBookMeta(meta.id, meta);
      await placeTitle(onShelf, meta.id);
      await writeLibrary(library);
      return { id: meta.id, first };
    },

    // a book back from the Trash, on the shelf it left (or the first one), and the shelf's name
    async putBack(back) {
      const home = library.shelves.find((s) => s.id === back.shelf) || shelvesFor(currentAuthor().id)[0];
      home.bookIds = home.bookIds.filter((b) => b !== back.id);
      // (a bound shelf's pages lead and close it; NEO draws each end in its own order)
      if (PAGE_LEAD.includes(back.kind)) home.bookIds.unshift(back.id);
      else if (PAGE_TAIL.includes(back.kind)) home.bookIds.push(back.id);
      else await placeTitle(home, back.id);
      await writeLibrary(library);
      bookMetaCache.delete(back.id);
      await renderShelves();
      return home.name;
    },
  };

  const covers = {
    // a book's cover as the shelf shows it: the writer's own picture, or Goldfish's drawn one (goldfish-covers.js)
    async picture(it) {
      if (coverMode(it) === 'image') {
        const url = coverUrl(it);
        return { url, blob: async () => (await fetch(url, { credentials: 'same-origin' })).blob() };
      }
      await NeoCovers.ready;
      const full = NeoCovers.renderFull(it, {});
      const small = document.createElement('canvas');
      small.width = 800;
      small.height = Math.round(800 * full.height / full.width);
      small.getContext('2d').drawImage(full, 0, 0, small.width, small.height);
      return { url: small.toDataURL('image/jpeg', 0.85), blob: () => new Promise((resolve) => small.toBlob(resolve, 'image/jpeg', 0.85)) };
    },
  };

  // the editor's words in the writer's language
  const t = (text) => (window.NeoI18n && has(window.NeoI18n.t) ? window.NeoI18n.t(text) : text);

  // NEO reads the library as it starts; Studio can be drawn before that
  async function ready() {
    for (let i = 0; i < 600; i++) {
      if (typeof library !== 'undefined' && library && library.features && typeof library.features === 'object') return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The library did not load. Reload the page.');
  }

  // An appearance change selects a matching page; a later Page menu choice stays
  // on this device until the studio appearance changes again.
  function syncPageAppearance() {
    const { preference, scheme } = window.GoldfishPlatform.appearance.current();
    const key = `${preference}:${scheme}`;
    if (localStorage.getItem('goldfish-page-appearance') === key) return;
    const theme = scheme === 'dark' ? 'night' : 'light';
    if (library.pageTheme !== theme) {
      const previous = library.pageTheme;
      library.pageTheme = theme;
      try {
        rememberDeviceLook(library);
        if (JSON.parse(localStorage.getItem(DEVICE_LOOK_KEY) || '{}').pageTheme !== theme) {
          throw new Error('Could not save the editor page appearance.');
        }
        applyFonts();
      } catch (err) {
        library.pageTheme = previous;
        throw err;
      }
    }
    localStorage.setItem('goldfish-page-appearance', key);
  }
  function reportPageAppearanceError(err) {
    console.error('Could not update the editor page appearance:', err);
    window.GoldfishBridge.say('Could not update the editor page appearance. Check whether browser storage is enabled.', 6000);
  }
  ready().then(() => {
    const sync = () => { try { syncPageAppearance(); } catch (err) { reportPageAppearanceError(err); } };
    window.addEventListener('gs-appearance-change', sync);
    sync();
  }).catch(reportPageAppearanceError);

  // NEO's Options (options.js: openOptions), as values a page of our own can show and change.
  // Painted covers need the desktop's key store, so they stay out.
  const options = {
    ready,
    async read() {
      await ready();
      const features = FEATURES.filter((f) => f.key !== 'covers' && (!IS_POCKET || f.pocket))
        .map((f) => ({ key: f.key, label: t(f.label), desc: t(IS_POCKET && f.pocketDesc ? f.pocketDesc : f.desc) }));
      const langs = window.neo.uiLanguages ? await window.neo.uiLanguages().catch(() => null) : null;
      const spell = Object.entries(SPELL_LANGUAGE_NAMES).map(([code, name]) => ({ code, name }));
      // the dictionary in use when none was chosen (web-bridge.js: wantedLanguage)
      const locale = String(NeoI18n.getLocale() || 'en');
      const chosen = [library.spellLanguage, locale, locale.split('-')[0]].find((c) => c && SPELL_LANGUAGE_NAMES[c]) || 'en-US';
      return {
        features,
        spellLanguages: spell,
        uiLanguages: langs && Array.isArray(langs.list) && langs.list.length > 1 ? langs.list : [],
        zoom: { min: UI_ZOOM_RANGE.min, max: UI_ZOOM_RANGE.max, locale },
        values: {
          features: Object.fromEntries(features.map((f) => [f.key, featureOn(f.key)])),
          markdown: !markdownOff(),
          nbspMarks: !!library.nbspMarks,
          writingStyle: library.writingStyle === 'plotter' ? 'plotter' : 'pantser',
          chapterTitles: !!library.exportCustomChapterTitles,
          spellLanguage: chosen,
          uiLanguage: (langs && langs.current) || null,
          uiZoom: snapZoom(library.uiZoom)
        }
      };
    },
    // how a new library starts (options.js: setupFeatures); languages are the writer's own
    defaults(features) {
      return {
        features: Object.fromEntries(features.map((f) => [f.key, false])),
        markdown: false, nbspMarks: false, writingStyle: 'pantser', chapterTitles: false, uiZoom: 1
      };
    },
    zoomStep: (value, direction) => nextZoomStep(value, direction),
    // the changed values, applied as NEO's Options applies each one. A new interface
    // language reloads the page, so it goes last; the answer says whether it will.
    async apply(changes) {
      await ready();
      if (changes.features) {
        library.features = { ...(library.features || {}) };
        for (const [key, on] of Object.entries(changes.features)) {
          if (key === 'covers' || !FEATURES.some((f) => f.key === key)) continue;
          library.features[key] = !!on;
          if (key === 'vim') library.vimKeys = !!on;
        }
      }
      if ('markdown' in changes) { if (changes.markdown) delete library.markdownOff; else library.markdownOff = true; }
      if ('nbspMarks' in changes) library.nbspMarks = !!changes.nbspMarks;
      if ('writingStyle' in changes) library.writingStyle = changes.writingStyle === 'plotter' ? 'plotter' : 'pantser';
      if ('chapterTitles' in changes) library.exportCustomChapterTitles = !!changes.chapterTitles;
      if ('uiZoom' in changes) library.uiZoom = snapZoom(changes.uiZoom);
      await writeLibrary(library);
      reportFeatures();
      applyLook();
      if ('writingStyle' in changes && window.neo.writingStyleState) window.neo.writingStyleState(library.writingStyle);
      if ('spellLanguage' in changes) {
        await changeSpellLanguage(changes.spellLanguage);
        if (library.spellLanguage !== changes.spellLanguage) throw new Error('That dictionary would not load. The spellcheck language is as it was.');
      }
      if ('uiLanguage' in changes && window.neo.setUiLanguage) { window.neo.setUiLanguage(changes.uiLanguage); return { reloading: true }; }
      return { reloading: false };
    }
  };

  // NEO's keyboard shortcuts (menu.js: shortcutSections), as its reference shows them,
  // following the features that are on
  async function shortcuts() {
    await ready();
    const keyName = (key) => key.replaceAll('⌘', t('Command') + ' ').replaceAll('⇧', t('Shift') + ' ')
      .replaceAll('⌥', t('Option') + ' ').replaceAll('⌃', t('Control') + ' ').replaceAll('−', '-');
    return {
      sections: shortcutSections().map((section) => ({
        title: t(section.title),
        rows: section.rows.map(([keys, label, detail]) => ({
          keys: [keys].flat().map((key) => { const shown = t(key); return { shown, name: keyName(shown).trim() }; }),
          label: t(label),
          detail: detail ? t(detail) : ''
        }))
      })),
      legend: t(IS_MAC ? '⌘ Command · ⇧ Shift · ⌥ Option · ⌃ Control' : 'Ctrl Control · Shift · Alt'),
      help: t(KHELP),
      or: t('or')
    };
  }

  // ---- an AI app editing alongside the writer (docs/mcp-connector.md, Editing alongside the writer) ----
  // NEO re-reads a chapter whose stamp changed, and keeps a twin of it when the page has unsaved
  // words. So while a chapter an app edited lately is busy (unsaved, or typed in a moment ago) its
  // stamp is reported as it was: the writer's next save is merged on the server, and the merged text comes back on
  // a later look. When an app edits the open book, NEO is asked to look now (its own focus
  // refresh), and the caret is kept on its paragraph if paragraphs arrived above it.
  const collab = (() => {
    let lastKey = 0;
    const typed = () => { lastKey = Date.now(); };
    document.addEventListener('keydown', typed, true);
    document.addEventListener('input', typed, true);
    const reported = new Map();
    const busy = (chId) => {
      try {
        // eslint-disable-next-line no-undef
        return chapterHTML[chId] !== savedHTML[chId] || (chId === currentChapterId && Date.now() - lastKey < 1500);
      } catch { return false; }
    };
    function stamps(bookId, real, byApp) {
      if (!real || typeof real !== 'object') return real;
      const out = { ...real };
      const apps = new Set(Array.isArray(byApp) ? byApp : []);
      for (const chId of Object.keys(out)) {
        const key = bookId + '/' + chId;
        // eslint-disable-next-line no-undef
        const before = reported.has(key) ? reported.get(key) : (typeof diskStamps === 'object' ? diskStamps[chId] : undefined);
        if (apps.has(chId) && busy(chId) && before !== undefined) { out[chId] = before; held.add(chId); }
        else reported.set(key, out[chId]);
      }
      return out;
    }
    // once the writer pauses and the page is saved, NEO looks again and takes the merged chapter
    const held = new Set();
    setInterval(() => {
      if (!held.size || [...held].some(busy)) return;
      held.clear();
      window.dispatchEvent(new Event('focus'));
    }, 1000);

    function caretSpot() {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return null;
      const node = sel.getRangeAt(0).startContainer;
      const p = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('.chapter-body > p');
      if (!p) return null;
      return { chapter: p.closest('.chapter')?.dataset.id, text: p.textContent, offset: sel.getRangeAt(0).startOffset };
    }
    function keepCaret(spot) {
      if (!spot) return;
      const now = caretSpot();
      if (now && now.text === spot.text) return;
      const body = document.querySelector(`.chapter[data-id="${CSS.escape(spot.chapter || '')}"] .chapter-body`);
      const p = body && [...body.querySelectorAll(':scope > p')].find((x) => x.textContent === spot.text);
      if (!p) return;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let left = spot.offset;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (left <= n.length) { const r = document.createRange(); r.setStart(n, left); r.collapse(true); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); return; }
        left -= n.length;
      }
    }

    let since = new Date().toISOString();
    let timer = null;
    async function look() {
      timer = null;
      let wait = 60000;
      try {
        // eslint-disable-next-line no-undef
        const open = typeof book === 'object' && book && book.id;
        if (open && document.visibilityState === 'visible') {
          const res = await fetch(`/api/gf-studio/mcp/activity?book=${encodeURIComponent(open)}&since=${encodeURIComponent(since)}`, { credentials: 'same-origin' });
          const data = res.ok ? (await res.json()).result : null;
          if (data && data.enabled) {
            wait = data.recent ? 5000 : 10000;
            if (data.edits.length) {
              since = data.edits[0].at;
              const e = data.edits[0];
              window.GoldfishBridge.say(`${e.app} is editing ${e.where}`, 5000);
              const spot = caretSpot();
              window.dispatchEvent(new Event('focus'));
              setTimeout(() => keepCaret(spot), 1200);
            }
          }
        }
      } catch { /* the next look tries again */ }
      timer = setTimeout(look, wait);
    }
    timer = setTimeout(look, 5000);
    return { stamps };
  })();

  window.Studio = { editor, library: shelf, covers, options, shortcuts, t, collab };
})();
