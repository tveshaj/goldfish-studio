/* Publishing, kept out of the writing room.

   + on a shelf asks whether it is a book or an article. The Publish panel is where
   anything goes public: the details readers see, the chapters to publish, and,
   for a chapter already public, what has changed since (added in green,
   removed in red), to publish or to put back as it was. The title, subtitle,
   author and cover are the manuscript's own, and wait to be published like a
   chapter does. The page itself carries no publish controls; a chapter
   with changes not yet public gets a dot in the Chapters pane, and its book
   one on the shelf. */

(() => {
  const S = window.GoldfishStore;
  const E = window.Studio;
  // the book or article open in the editor, or null
  const book = () => E.editor.book();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (cls, text, click) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = click;
    return b;
  };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  async function api(path, body) {
    const res = await fetch('/api/gf-studio/publish' + path, body === undefined ? { credentials: 'same-origin' } : {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('You are signed out. Sign in again in another tab, then try once more.');
    if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
    return data.result;
  }

  /* ============================ + : A BOOK OR A POST ============================ */

  function newItem(shelf) {
    const D = window.GoldfishDialog;
    const modal = D.open({ cls: 'goldfish-new' });
    const close = () => modal.close();
    const foot = (...buttons) => {
      const row = modal.appendChild(el('div', 'gs-dialog-foot'));
      for (const b of buttons) row.appendChild(b);
    };

    function choose() {
      modal.textContent = '';
      D.title(modal, modal.appendChild(el('h2', '', 'What are you starting?')));
      const row = modal.appendChild(el('div', 'gs-choices'));
      const kinds = [
        ['book', 'Book', 'Chapters, published one at a time as each is ready.'],
        ['article', 'Article', 'A single piece: an essay, a reflection, a short story.']
      ];
      for (const [type, name, desc] of kinds) {
        const b = row.appendChild(button('gs-choice', undefined, () => title(type)));
        b.dataset.type = type;
        b.appendChild(el('strong', '', name));
        b.appendChild(el('span', '', desc));
      }
      foot(button('gs-btn gs-btn--tertiary m-cancel', 'Cancel', close));
      row.firstChild.focus();
    }

    function title(type) {
      modal.textContent = '';
      const heading = type === 'article' ? 'Name your article' : 'Name your book';
      D.title(modal, modal.appendChild(el('h2', '', heading)));
      const label = modal.appendChild(el('label', '', 'Title'));
      const input = label.appendChild(el('input'));
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = 'Untitled';
      modal.appendChild(el('p', 'gs-hint', 'You can change it any time, on the title page.'));
      const start = button('gs-btn gs-btn--primary m-ok', 'Start writing', async () => {
        start.disabled = true;
        try {
          const made = await create(shelf, type, input.value.trim());
          close();
          await openNew(made);
        } catch (err) {
          start.disabled = false;
          window.GoldfishBridge.say(String((err && err.message) || err), 6000);
        }
      });
      foot(button('gs-btn gs-btn--tertiary', 'Back', choose), button('gs-btn gs-btn--tertiary m-cancel', 'Cancel', close), start);
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        start.click();
      });
      input.focus();
    }

    choose();
  }

  const create = (shelf, type, title) => E.library.create(shelf, type, title);
  const openNew = (made) => E.editor.openNew(made);

  /* ============================ A POST IS ONE PIECE ============================ */

  // In the editor an article has no Chapters pane, no Outline, no cards beside the page (publish.css),
  // and no third Enter (build-studio.mjs): opening a book calls this
  const isArticle = () => !!(book() && book().goldfish && book().goldfish.type === 'article');
  function editorMode() {
    const view = document.querySelector('#editor-view');
    const nav = document.querySelector('#nav-pane');
    const article = isArticle();
    const kept = nav.dataset.pinned === '1';
    view.classList.toggle('goldfish-article', article);
    // a pane kept open beside books makes no room beside an article
    view.classList.toggle('nav-pinned', kept && !article);
    nav.classList.toggle('open', kept && !article);
  }

  /* ============================ WHAT CHANGED ============================ */

  // the longest run two lists share, in order, as pairs of places
  function common(a, b) {
    const n = a.length;
    const m = b.length;
    if (n * m > 4e6) return [];
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
    const out = [];
    for (let i = 0, j = 0; i < n && j < m;) {
      if (a[i] === b[j]) { out.push([i, j]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    return out;
  }
  const wordsOf = (s) => s.split(/\s+/).filter(Boolean);
  // a paragraph rewritten still shares most of its words with what it was
  function alike(a, b) {
    const x = new Set(wordsOf(a));
    const y = new Set(wordsOf(b));
    let shared = 0;
    for (const w of x) if (y.has(w)) shared++;
    return shared / Math.max(x.size, y.size, 1) >= 0.5;
  }
  // → [{ kind: 'same' | 'add' | 'del', text }], neighbours of a kind run together
  function wordDiff(before, after) {
    const a = wordsOf(before);
    const b = wordsOf(after);
    const parts = [];
    const put = (kind, list) => {
      if (!list.length) return;
      const last = parts[parts.length - 1];
      if (last && last.kind === kind) last.text += ' ' + list.join(' '); else parts.push({ kind, text: list.join(' ') });
    };
    let i = 0;
    let j = 0;
    for (const [pi, pj] of [...common(a, b), [a.length, b.length]]) {
      put('del', a.slice(i, pi));
      put('add', b.slice(j, pj));
      if (pi < a.length) put('same', [a[pi]]);
      i = pi + 1;
      j = pj + 1;
    }
    return parts;
  }
  // The published text against the draft, paragraph by paragraph:
  // → [{ kind: 'same' | 'add' | 'del', text } | { kind: 'edit', parts }]
  function compare(before, after) {
    const rows = [];
    let i = 0;
    let j = 0;
    for (const [pi, pj] of [...common(before, after), [before.length, after.length]]) {
      const came = after.slice(j, pj);
      for (const old of before.slice(i, pi)) {
        const twin = came.findIndex((text) => alike(old, text));
        if (twin < 0) { rows.push({ kind: 'del', text: old }); continue; }
        for (const text of came.splice(0, twin)) rows.push({ kind: 'add', text });
        rows.push({ kind: 'edit', parts: wordDiff(old, came.shift()) });
      }
      for (const text of came) rows.push({ kind: 'add', text });
      if (pi < before.length) rows.push({ kind: 'same', text: before[pi] });
      i = pi + 1;
      j = pj + 1;
    }
    return rows;
  }
  function tally(rows) {
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      if (r.kind === 'add') added += wordsOf(r.text).length;
      if (r.kind === 'del') removed += wordsOf(r.text).length;
      for (const p of r.parts || []) {
        if (p.kind === 'add') added += wordsOf(p.text).length;
        if (p.kind === 'del') removed += wordsOf(p.text).length;
      }
    }
    return { added, removed };
  }
  // a chapter's paragraphs as plain text (the HTML comes cleaned from the server; a template runs nothing)
  function parasOf(html) {
    const holder = document.createElement('template');
    holder.innerHTML = html || '';
    return [...holder.content.children].map((p) => p.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  /* ============================ THE PANEL ============================ */

  const DETAILS = '#details';
  const NARRATION = '#narration';
  const STATES = { new: 'Not published', published: 'Published', changed: 'Changed', removed: 'Removed from draft' };
  // a row's trailing end: the lock where readers need a password, then the state
  const rowEnd = (row, status, cls, locked) => {
    const end = row.appendChild(el('span', 'sp-row-end'));
    if (locked) {
      end.appendChild(el('span', 'gs-i gs-i-lock sp-lock')).setAttribute('aria-hidden', 'true');
      end.appendChild(el('span', 'visually-hidden', 'Private,'));
    }
    end.appendChild(el('span', 'sp-state ' + cls, status));
  };
  let overlay = null;
  let state = null;
  let cameFromShelf = false;
  let busy = false;
  let closedWork = Promise.resolve();
  let returnTo = '#library';

  const editorShowing = () => !document.querySelector('#editor-view').hidden;
  const nameOf = (e, article) => [e.label, e.title].filter(Boolean).join(' · ') || (article ? 'The article' : 'The story');
  const formOf = (data) => ({
    ...data.details, categories: [...data.details.categories], tags: [...data.details.tags],
    cover: data.published || data.hasCover ? data.hasCover : data.type === 'book',
    // who can read each chapter: waits to be published, as the details do
    passwords: Object.fromEntries(data.entries.filter((e) => e.kind !== 'part').map((e) => [e.id, e.password || null]))
  });
  // details typed here and not yet saved (what Discard throws away)
  const edited = () => !!state && !!state.form && JSON.stringify(state.form) !== JSON.stringify(formOf(state.data));
  window.addEventListener('beforeunload', (e) => { if (overlay && edited()) e.preventDefault(); });

  function frame(title, sub) {
    overlay.textContent = '';
    const top = overlay.appendChild(el('header', 'sp-top'));
    const names = top.appendChild(el('div', 'sp-names'));
    names.appendChild(el('span', 'sp-kicker', 'Publish'));
    names.appendChild(el('h2', '', title));
    if (sub) names.appendChild(el('span', 'sp-sub', sub));
    top.appendChild(button('gs-btn gs-btn--tertiary sp-close', 'Close', close));
    return overlay.appendChild(el('div', 'sp-body'));
  }
  function note(text) {
    frame('', '').appendChild(el('p', 'sp-note', text));
  }

  async function open(bookId) {
    if (overlay) return false;
    if (!bookId && book() && editorShowing()) bookId = book().id;
    // (with no book in hand, Site → Content lists them all: admin.js)
    if (!bookId) { location.hash = 'site/content'; return; }
    // a full-page modal <dialog>: Esc or Close asks first when details typed here would be lost
    const from = location.hash;
    overlay = window.GoldfishDialog.open({
      look: '',
      content(d) {
        d.id = 'goldfish-publish';
        d.tabIndex = -1;
        d.setAttribute('aria-label', 'Publish');
        d.addEventListener('cancel', (e) => {
          if (!edited()) return;
          e.preventDefault();
          window.GoldfishDialog.confirm({
            title: 'Close without saving the details?', body: 'What you changed here is not kept.',
            action: 'Close without saving', cancel: 'Keep editing', danger: true
          }).then((yes) => { if (yes && overlay === d) d.close(); });
        });
        d.addEventListener('close', () => { closedWork = closed(d); });
      }
    });
    cameFromShelf = false;
    returnTo = from.startsWith('#edit/') ? from : from.startsWith('#publish/') ? '#edit/' + encodeURIComponent(bookId) : (from || '#library');
    const opened = await window.GoldfishNavigation.withoutUpdates(() => showBook(bookId));
    if (!opened) {
      await window.GoldfishNavigation.withoutUpdates(() => leave());
      return false;
    }
    window.GoldfishNavigation.publishOpened(bookId);
    return true;
  }

  function close() {
    if (overlay) overlay.requestClose();
  }

  async function closed(d) {
    if (overlay !== d) return;
    overlay = null;
    state = null;
    // a book opened only to be published goes back on its shelf
    if (cameFromShelf && book() && !returnTo.startsWith('#edit/')) {
      await window.GoldfishNavigation.withoutUpdates(() => E.editor.close());
    }
    refreshStatus();
    window.GoldfishNavigation.publishClosed(returnTo);
  }

  async function leave() {
    if (!overlay) return true;
    if (edited() && !(await window.GoldfishDialog.confirm({
      title: 'Close without saving the details?', body: 'What you changed here is not kept.',
      action: 'Close without saving', cancel: 'Keep editing', danger: true
    }))) return false;
    const d = overlay;
    const done = new Promise((resolve) => d.addEventListener('close', resolve, { once: true }));
    d.close();
    await done;
    await closedWork;
    return true;
  }

  function standing(it) {
    const pending = waiting(it) ? ' · changes not published' : '';
    if (!it.published) return 'Not published';
    if (it.type === 'article') return (it.private ? 'Private' : 'Public') + pending;
    const locked = it.private ? ` · ${it.private} private` : '';
    return `${it.published} of ${plural(it.total, 'chapter', 'chapters')} public` + locked + pending;
  }

  // the server compares what it holds: every word typed has to be there first
  async function latest(bookId) {
    E.editor.flush();
    await sleep(400);
    const saved = await S.settled(8000);
    return { saved, data: await api('/' + encodeURIComponent(bookId)) };
  }

  async function showBook(bookId) {
    note('Getting the latest draft…');
    try {
      if (!book() || book().id !== bookId || !editorShowing()) {
        cameFromShelf = true;
        if (!(await E.editor.open(bookId))) return false;
      }
      if (!book() || book().id !== bookId) throw new Error('That book could not be opened');
      const voice = fetch('/api/gf-studio/site/narration', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null)).then((body) => (body ? body.result : null)).catch(() => null);
      const [{ data, saved }, settings] = await Promise.all([latest(bookId), voice]);
      if (!overlay) return false;
      // (unknown settings show the item: its view says what went wrong)
      const narrationOn = !settings || !!settings.enabled;
      state = { data, saved, narrationOn, picks: new Set(), view: DETAILS, narrationFor: null, form: formOf(data), message: '' };
      render();
      return true;
    } catch (err) {
      window.GoldfishBridge.say(String((err && err.message) || err), 6000);
      return false;
    }
  }

  function render() {
    const { data } = state;
    const body = frame(data.details.title || 'Untitled', data.published ? location.host + data.path : 'Not on the site yet');
    state.side = body.appendChild(el('nav', 'sp-side'));
    state.side.setAttribute('aria-label', 'Publish sections');
    state.main = body.appendChild(el('main', 'sp-main'));
    state.foot = overlay.appendChild(el('footer', 'sp-foot'));
    renderSide();
    renderMain();
    renderFoot();
    // (the button just pressed is gone: keys stay the panel's)
    if (!overlay.contains(document.activeElement)) overlay.focus();
  }

  // what can carry a recording: text that is on the site (a part is only a heading)
  const voiced = () => state.data.entries.filter((e) => e.state !== 'new' && e.kind !== 'part');
  const recordingsOf = (e, kind) => (e.narration || []).filter((r) => r.state === kind).length;
  // the Narration item's quiet status
  function narrationStatus() {
    const list = voiced();
    if (!list.length) return ['', ''];
    const review = list.reduce((n, e) => n + recordingsOf(e, 'pending'), 0);
    if (review) return [`${review} to review`, 'st-changed'];
    const done = list.filter((e) => recordingsOf(e, 'published')).length;
    if (!done) return ['', ''];
    return [state.data.type === 'article' ? 'Published' : `${done} of ${list.length}`, 'st-published'];
  }
  const show = (view, narrationFor = null) => {
    state.view = view;
    state.narrationFor = narrationFor;
    renderSide();
    renderMain();
  };

  function renderSide() {
    const { data, picks, side } = state;
    const article = data.type === 'article';
    side.textContent = '';
    // Details, the article itself, and Narration: places to go, with no box to tick
    const place = (view, name, [status, cls] = ['', ''], locked = false) => {
      const row = side.appendChild(el('div', 'sp-row sp-place' + (state.view === view ? ' current' : '')));
      const go = row.appendChild(button('sp-row-name', name, () => show(view)));
      if (state.view === view) go.setAttribute('aria-current', 'page');
      if (status) rowEnd(row, status, cls, locked);
      return row;
    };
    place(DETAILS, 'Details', data.published && detailsChanged() ? [STATES.changed, 'st-changed'] : undefined);
    if (article && data.entries[0]) {
      const e = data.entries[0];
      place(e.id, 'Article', [STATES[e.state], 'st-' + e.state], !!wanted(e)).dataset.chapter = e.id;
    }
    if (state.narrationOn || data.entries.some((e) => (e.narration || []).length)) place(NARRATION, 'Narration', narrationStatus());
    if (article) return;

    const ready = data.entries.filter((e) => e.state === 'new' || e.state === 'changed');
    const head = side.appendChild(el('div', 'sp-list-head'));
    head.appendChild(el('span', '', 'Chapters'));
    if (ready.length > 1) {
      const all = ready.every((e) => picks.has(e.id));
      head.appendChild(button('gs-link', all ? 'Select none' : 'Select all', () => {
        for (const e of ready) { if (all) picks.delete(e.id); else picks.add(e.id); }
        renderSide();
        renderFoot();
      }));
    }
    for (const e of data.entries) {
      const name = nameOf(e, article);
      const row = side.appendChild(el('div', 'sp-row' + (state.view === e.id ? ' current' : '') + (e.kind === 'part' ? ' sp-part' : '')));
      row.dataset.chapter = e.id;
      if (e.state === 'new' || e.state === 'changed') {
        const box = row.appendChild(el('input'));
        box.type = 'checkbox';
        box.checked = picks.has(e.id);
        box.setAttribute('aria-label', (e.state === 'new' ? 'Publish ' : 'Publish the changes to ') + name);
        box.onchange = () => {
          if (box.checked) picks.add(e.id); else picks.delete(e.id);
          renderSide();
          renderFoot();
        };
      } else {
        row.appendChild(el('span', 'sp-nocheck'));
      }
      const go = row.appendChild(button('sp-row-name', name, () => show(e.id)));
      if (state.view === e.id) go.setAttribute('aria-current', 'page');
      rowEnd(row, STATES[e.state], 'st-' + e.state, e.kind !== 'part' && !!wanted(e));
    }
  }

  function renderMain() {
    const { data, main } = state;
    main.textContent = '';
    main.scrollTop = 0;
    if (!state.saved) {
      main.appendChild(el('p', 'sp-warn', 'Your latest words have not reached the server yet, so they are not shown here and cannot be published. Check your connection, then open Publish again.'));
    }
    if (state.view === DETAILS) detailsView(main);
    else if (state.view === NARRATION) narrationPage(main);
    else entryView(main, data.entries.find((e) => e.id === state.view));
  }

  // how one piece's narration stands, in a few words
  const voiceOf = (e) => (recordingsOf(e, 'pending') ? 'Ready for review' : recordingsOf(e, 'published') ? 'Published' : 'No recording');

  // Narration: an article's recordings, or a book's published chapters and then one chapter's
  function narrationPage(main) {
    const { data } = state;
    const article = data.type === 'article';
    const wrap = main.appendChild(el('div', 'sp-voice-page'));
    const list = voiced();
    const chosen = article ? list[0] : list.find((e) => e.id === state.narrationFor);
    if (chosen && !article) {
      wrap.appendChild(button('gs-link gs-link--quiet sp-voice-back', 'All chapters', () => show(NARRATION)));
    }
    wrap.appendChild(el('h3', '', chosen && !article ? nameOf(chosen, false) : 'Narration'));
    if (chosen) {
      wrap.appendChild(el('p', 'sp-hint', 'Readers can listen once a recording is published. A recording follows the published text; publishing changes to the text takes it off.'));
      narrationView(wrap, chosen);
      return;
    }
    if (!list.length) {
      wrap.appendChild(el('p', 'sp-hint', 'Recordings go with text that is on the site.'));
      wrap.appendChild(el('p', 'gs-empty', article ? 'Publish the article, then add a recording here.' : 'Publish a chapter, then add a recording to it here.'));
      return;
    }
    wrap.appendChild(el('p', 'sp-hint', 'A recording for each published chapter. Choose one to add, review or publish its recording.'));
    const rows = wrap.appendChild(el('ul', 'sp-voice-list'));
    rows.setAttribute('aria-label', 'Published chapters');
    for (const e of list) {
      const item = rows.appendChild(el('li', 'gs-row sp-voice-row'));
      item.appendChild(button('sp-voice-name', nameOf(e, false), () => show(NARRATION, e.id)));
      const status = voiceOf(e);
      item.appendChild(el('span', 'sp-state' + (status === 'Ready for review' ? ' st-changed' : status === 'Published' ? ' st-published' : ''), status));
    }
  }

  // a title as an address (the server has the last word: sanitize.ts slugify)
  const asAddress = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

  function detailsView(main) {
    const { data, form } = state;
    const article = data.type === 'article';
    const moved = data.published ? data.detailsChanged : [];
    const wrap = main.appendChild(el('div', 'sp-details'));
    wrap.appendChild(el('h3', '', 'Details'));
    wrap.appendChild(el('p', 'sp-hint', 'How it shows on the site. The title, subtitle and author come from the title page.'));
    const jump = wrap.appendChild(el('nav', 'gs-section-jump'));
    jump.setAttribute('aria-label', 'Parts of the details');
    window.GoldfishPlatform.keepFocusInStrip(jump);
    // a group: its name and what it is for on the left, its fields on the right (as Site → General)
    const group = (key, name, about) => {
      const g = wrap.appendChild(el('section', 'sg-group'));
      g.id = 'sp-g-' + key;
      const side = g.appendChild(el('div', 'sg-about'));
      side.appendChild(el('h3', '', name)).id = g.id + '-h';
      g.setAttribute('aria-labelledby', g.id + '-h');
      if (about) side.appendChild(el('p', 'sa-hint', about));
      jump.appendChild(button('gs-tab sg-jump-to', name, () => g.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' })));
      return g.appendChild(el('div', 'sg-fields'));
    };
    const field = (host, key, name, opts = {}) => {
      const label = host.appendChild(el('label', 'sp-field'));
      // (the group's heading already names it: the name stays for screen readers)
      const head = label.appendChild(el('span', 'sp-field-name' + (opts.named ? '' : ' visually-hidden'), name));
      const row = label.appendChild(el('span', 'sp-field-row'));
      if (opts.before) row.appendChild(el('span', 'sp-prefix', opts.before));
      const input = row.appendChild(el(opts.lines ? 'textarea' : 'input'));
      if (opts.lines) input.rows = opts.lines; else input.type = 'text';
      input.value = form[key];
      input.name = key;
      input.spellcheck = !!opts.lines;
      input.autocomplete = 'off';
      if (opts.max) {
        input.maxLength = opts.max;
        const count = label.insertBefore(el('span', 'pm-count sp-count'), row);
        const counted = () => { count.textContent = `${input.value.trim().length} / ${opts.max}`; };
        input.addEventListener('input', counted);
        counted();
      }
      input.addEventListener('input', () => { form[key] = input.value; renderSide(); renderFoot(); });
      // (named by its name alone; the hint is read as its description)
      input.setAttribute('aria-label', name);
      if (opts.hint) {
        const hint = label.appendChild(el('span', 'sp-hint', opts.hint));
        hint.id = 'sp-hint-' + key;
        input.setAttribute('aria-describedby', hint.id);
      }
      return label;
    };

    // the title page changed since it was published: the site keeps the old until the details go out
    const titled = moved.filter((k) => k === 'title' || k === 'subtitle' || k === 'author');
    if (titled.length) {
      const note = wrap.insertBefore(el('div', 'sp-title-changed'), jump);
      note.appendChild(el('p', '', 'Changed on the title page since you published. Readers see the change once you publish the details.'));
      const names = { title: 'Title', subtitle: 'Subtitle', author: 'Author' };
      for (const k of titled) {
        const line = note.appendChild(el('p', 'sp-hint sp-was', names[k] + ': '));
        line.appendChild(el('del', '', data.live[k] || '(none)'));
        line.appendChild(document.createTextNode(' ' + (form[k] || '(none)')));
      }
    }

    // what lists, feeds and search results say when nothing else is given (as src/app does)
    const opening = () => {
      const text = parasOf((data.entries[0] && data.entries[0].draftHtml) || '').join(' ');
      return text.length <= 220 ? text : text.slice(0, 220).replace(/\s+\S*$/, '') + '…';
    };
    const summary = group('summary', 'Summary', article
      ? 'A sentence or two, shown with the title in lists on the site, in feeds and in search results.'
      : 'A sentence or two, shown on the book’s page, with the title in lists on the site, in feeds and in search results.');
    field(summary, 'blurb', 'Summary', {
      lines: 3, max: 600,
      hint: article ? 'Left blank, the opening lines of the article stand in.' : 'Left blank, lists show nothing under the title.'
    });

    const address = group('address', 'Address', 'Where it lives on the site.');
    const slug = field(address, 'slug', 'Address', {
      before: `${location.host}/${article ? 'articles' : 'books'}/`,
      hint: !data.published ? 'Letters, numbers and hyphens.'
        : article ? 'Change it, and the old address sends readers on to the new one.'
          : 'Change it, and the old address sends readers on to the new one, chapter for chapter. A chapter keeps its own part of the address.'
    });
    const more = slug.appendChild(el('span', 'sp-hint sp-address-more'));
    const drawMore = () => {
      more.textContent = '';
      const fromTitle = asAddress(form.title);
      if (fromTitle && fromTitle !== form.slug.trim()) {
        more.appendChild(button('gs-link sp-match', 'Match the title', () => { form.slug = fromTitle; renderMain(); renderSide(); renderFoot(); }));
      }
      if (data.formerSlugs.length) more.appendChild(el('span', 'sp-former', 'Addresses it had before: ' + data.formerSlugs.join(', ')));
    };
    slug.querySelector('input').addEventListener('input', drawMore);
    drawMore();

    const cover = group('cover', 'Cover', article
      ? 'The cover from the shelf, shown small at the top of the article.'
      : 'The cover from the shelf, on the book’s page and in the home page’s books.')
      .appendChild(el('div', 'sp-cover'));
    const label = cover.appendChild(el('label', 'sp-check'));
    const box = label.appendChild(el('input'));
    box.type = 'checkbox';
    box.checked = form.cover;
    label.appendChild(el('span', '', 'Show the cover on the site'));
    const pics = cover.appendChild(el('div', 'sp-covers'));
    const picture = (alt, caption) => {
      const fig = pics.appendChild(el('figure'));
      const img = fig.appendChild(el('img'));
      img.alt = alt;
      if (caption) fig.appendChild(el('figcaption', '', caption));
      return img;
    };
    const replaced = moved.includes('cover') && data.coverPath;
    if (replaced) picture('The cover on the site now', 'On the site now').src = data.coverPath;
    const img = picture('The cover as it will appear', replaced ? 'The cover now' : '');
    pics.hidden = !form.cover;
    box.onchange = () => { form.cover = box.checked; pics.hidden = !box.checked; renderSide(); renderFoot(); seoFold.refresh(); };
    coverPicture().then((c) => { img.src = c.url; coverUrlNow = c.url; if (seoFold) seoFold.refresh(); }).catch(() => { img.hidden = true; });

    // what search engines and shared links are told, and where it is filed: both go with the details
    const meta = window.GoldfishPageMeta;
    const fresh = () => { renderSide(); renderFoot(); };
    const seoBox = group('sharing', 'Search & sharing', 'What search results and shared links show.');
    const values = { description: form.description, image: form.shareImage, imageAlt: form.shareAlt, noindex: form.noindex, blockAi: form.blockAi };
    const site = data.site || { title: '', description: '', image: '' };
    let coverUrlNow = null;
    const seoFold = meta.seo(seoBox, {
      values, what: article ? 'article' : 'book', site,
      onChange: (v) => { form.description = v.description; form.shareImage = v.image; form.shareAlt = v.imageAlt; form.noindex = v.noindex; form.blockAi = v.blockAi; fresh(); },
      onError: (msg) => { state.message = msg; renderFoot(); },
      page: () => {
        const name = !article && form.subtitle ? `${form.title}: ${form.subtitle}` : form.title;
        const cover = form.cover ? coverUrlNow : null;
        const said = form.blurb.trim();
        const byline = `${form.title}${form.author ? ` by ${form.author}` : ''}.`;
        const stand = said || (article ? opening() : byline) || site.description;
        return {
          title: [name, site.title].filter(Boolean).join(' — '),
          path: `/${article ? 'articles' : 'books'}/${asAddress(form.slug) || 'untitled'}`,
          fallbackDescription: stand,
          fallbackDescriptionNote: said ? 'the summary' : article ? (opening() ? 'the opening lines of the article' : 'the site’s description') : `the title and author (“${byline}”)`,
          fallbackImage: cover || (site.image ? '/media/' + site.image : null),
          fallbackImageNote: cover ? 'The cover, as no picture is chosen.' : site.image ? 'The site’s picture, from Site → General.' : '',
          siteHidden: site.noindex
        };
      }
    });
    summary.querySelector('textarea').addEventListener('input', () => seoFold.refresh());

    const terms = group('filing', 'Categories & tags', 'Where it is filed. Each category and tag has a page and a feed of its own.');
    meta.terms(terms, {
      tree: data.taxonomy.categories, tags: data.taxonomy.tags,
      chosen: { categories: form.categories, tags: form.tags },
      onChange: (c) => { form.categories = c.categories; form.tags = c.tags; fresh(); },
      onTree: (tree, removed = []) => {
        data.taxonomy.categories = tree;
        data.details.categories = data.details.categories.filter((id) => !removed.includes(id));
      }
    });
  }

  const coverPicture = () => E.covers.picture(book());
  const base64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  function narrationView(main, entry) {
    const root = main.appendChild(el('section', 'sp-narration'));
    root.setAttribute('aria-label', 'Recordings');
    const content = root.appendChild(el('div'));
    const status = root.appendChild(el('p', 'sp-hint', 'Loading narration…'));
    status.setAttribute('role', 'status');
    const target = new URLSearchParams({ book: state.data.bookId, chapter: entry.id });
    const endpoint = '/api/gf-studio/site/narration/recordings?' + target;
    const jobsEndpoint = '/api/gf-studio/site/narration/jobs?' + target;
    const cleanupEndpoint = '/api/gf-studio/site/narration/cleanup?' + target;
    let enabled = false;
    let aiEnabled = false;
    let cleanupAvailable = false;
    let cleaned = [];
    let cleanupController = null;
    let cleaningId = null;
    let cleanupError = '';
    let working = false;
    let job = null;
    let jobProgress = null;
    let pollTimer = null;
    const generating = () => job && (job.state === 'queued' || job.state === 'running');

    async function request(url, options) {
      const response = await fetch(url, { credentials: 'same-origin', ...options });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error((data && data.error) || 'The server answered ' + response.status);
      return data.result;
    }

    async function clean(id) {
      cleanupController = new AbortController();
      cleaningId = id;
      await perform('Cleaning recording. Your original stays unchanged…', async () => {
        let device = localStorage.getItem('goldfish-cleanup-device');
        if (!device) {
          device = crypto.randomUUID();
          localStorage.setItem('goldfish-cleanup-device', device);
        }
        await request(cleanupEndpoint + '&id=' + encodeURIComponent(id), {
          method: 'POST', headers: { 'X-Goldfish-Device-Id': device }, signal: cleanupController.signal
        });
      }, 'Cleaned recording ready. Compare both versions before choosing.');
      cleanupController = null;
      cleaningId = null;
      draw();
    }

    function draw() {
      if (!root.isConnected) return;
      content.textContent = '';
      if (!enabled) {
        content.appendChild(el('p', 'sp-hint', 'Turn on narration in Studio to add a recording.'));
        return;
      }
      const recordings = content.appendChild(el('div', 'sp-narration-recordings'));
      if (aiEnabled) {
        const ai = content.appendChild(el('div', 'sp-narration-source'));
        ai.appendChild(el('h4', '', 'Generate narration'));
        ai.appendChild(el('p', 'sp-hint', 'Generate an English recording from the published text. Review it before publishing; some links or symbols may need editing.'));
        if (generating()) {
          jobProgress = ai.appendChild(el('progress', 'sp-narration-progress'));
          jobProgress.setAttribute('aria-label', 'Narration generation progress');
          if (job.state === 'running') jobProgress.value = job.progress / 100;
          const actions = ai.appendChild(el('div', 'sp-narration-actions'));
          const cancel = actions.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel generation', async () => {
            await perform('Cancelling…', () => request(jobsEndpoint + '&id=' + encodeURIComponent(job.id), { method: 'DELETE' }));
          }));
          cancel.disabled = working;
        } else {
          if (job && job.state === 'failed') ai.appendChild(el('p', 'gs-error', job.error || 'Narration could not be generated.'));
          const actions = ai.appendChild(el('div', 'sp-narration-actions'));
          const generate = actions.appendChild(button('gs-btn gs-btn--secondary', job && job.state === 'failed' ? 'Try generation again' : 'Generate narration', async () => {
            const pending = entry.narration.find((r) => r.state === 'pending');
            if (pending && !(await window.GoldfishDialog.confirm({
              message: 'Replace the recording waiting for review?\n\nIt will remain available until the new recording is ready.',
              action: 'Generate narration'
            }))) return;
            await perform('Starting narration…', async () => {
              job = await request(jobsEndpoint, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ generation: entry.publishedGeneration, pendingId: pending ? pending.id : null })
              });
              schedulePoll();
            });
          }));
          generate.disabled = working;
        }
      }
      const uploadSection = content.appendChild(el('div', 'sp-narration-source'));
      uploadSection.appendChild(el('h4', '', 'Upload a recording'));
      const uploadHint = uploadSection.appendChild(el('p', 'sp-hint', 'Up to 50 MB and two hours. Converted to mono MP3 on the server; FFmpeg is required.'));
      uploadHint.id = 'sp-narration-upload-hint';
      const fields = uploadSection.appendChild(el('div', 'sp-narration-fields'));
      const fileField = fields.appendChild(el('div'));
      const label = fileField.appendChild(el('label', 'gs-label', 'Recording'));
      const file = fileField.appendChild(el('input', 'sp-narration-file'));
      file.type = 'file';
      file.accept = 'audio/*,.m4a,.mp3,.wav';
      file.setAttribute('aria-describedby', uploadHint.id);
      label.htmlFor = file.id = 'sp-narration-file';
      const qualityField = fields.appendChild(el('div'));
      const qualityLabel = qualityField.appendChild(el('label', 'gs-label', 'Recording quality'));
      const quality = qualityField.appendChild(el('select', 'gs-input'));
      quality.id = 'sp-narration-quality';
      qualityLabel.htmlFor = quality.id;
      for (const [value, name] of [['32', 'Smaller file (32 kbps)'], ['48', 'Balanced (48 kbps)'], ['64', 'Higher quality (64 kbps)']]) {
        const option = quality.appendChild(el('option', '', name));
        option.value = value;
      }
      quality.value = '48';
      const progress = uploadSection.appendChild(el('progress', 'sp-narration-progress'));
      progress.setAttribute('aria-label', 'Recording upload and processing');
      progress.hidden = !working;
      const uploadActions = uploadSection.appendChild(el('div', 'sp-narration-actions'));
      const upload = uploadActions.appendChild(button('gs-btn gs-btn--secondary', 'Upload recording', async () => {
        if (!file.files || !file.files[0]) { status.textContent = 'Choose a recording first.'; return; }
        if (file.files[0].size > 50 * 1024 * 1024) { status.textContent = 'A recording can be 50 MB at most.'; return; }
        if (entry.narration.some((r) => r.state === 'pending') && !(await window.GoldfishDialog.confirm({
          message: 'Replace the recording waiting for review?\n\nThe unpublished recording will be deleted.',
          action: 'Replace recording', danger: true
        }))) return;
        const selected = file.files[0];
        const selectedQuality = quality.value;
        let uploaded = null;
        await perform('Uploading and processing…', async () => {
          uploaded = await request(endpoint + '&generation=' + encodeURIComponent(entry.publishedGeneration) + '&quality=' + encodeURIComponent(selectedQuality), { method: 'POST', body: selected });
        });
        if (uploaded && cleanupAvailable && await window.GoldfishDialog.confirm({
          message: 'Clean this recording?\n\nReduce background noise and room echo with Clear. Cleanup supports speech recordings up to ten minutes. You can compare the result before replacing your original.',
          action: 'Clean recording', cancel: 'Keep original'
        })) await clean(uploaded.id);
      }));
      file.disabled = quality.disabled = upload.disabled = working || !!generating();
      for (const recording of entry.narration) {
        const row = recordings.appendChild(el('div', 'sp-narration-recording gs-card'));
        const restored = recording.state === 'pending' && recording.generation !== entry.publishedGeneration;
        const candidate = cleaned.find((item) => item.recordingId === recording.id);
        row.appendChild(el('p', '', recording.state === 'published' ? 'Published recording' : restored ? 'Restored recording: review before attaching' : 'Ready for review'));
        if (candidate) row.appendChild(el('p', 'sp-hint', 'Original recording'));
        const player = row.appendChild(el('audio'));
        player.controls = true;
        player.preload = 'none';
        player.src = '/api/gf-studio/site/narration/recordings/preview/' + encodeURIComponent(recording.id);
        player.setAttribute('aria-label', recording.state === 'published' ? 'Published recording' : 'Recording preview');
        if (candidate) {
          row.appendChild(el('p', 'sp-hint sp-narration-compare-label', 'Cleaned recording'));
          const preview = row.appendChild(el('audio'));
          preview.controls = true;
          preview.preload = 'none';
          preview.src = '/api/gf-studio/site/narration/cleanup/preview/' + encodeURIComponent(candidate.id);
          preview.setAttribute('aria-label', 'Cleaned recording preview');
          const comparison = row.appendChild(el('div', 'sp-narration-actions'));
          const discard = comparison.appendChild(button('gs-btn gs-btn--tertiary', 'Keep original', async () => {
            await perform('Discarding cleaned recording…', () => request(cleanupEndpoint + '&id=' + encodeURIComponent(candidate.id), { method: 'DELETE' }), 'Original recording kept.');
          }));
          const accept = comparison.appendChild(button('gs-btn gs-btn--secondary', 'Use cleaned recording', async () => {
            if (!(await window.GoldfishDialog.confirm({
              message: 'Use the cleaned recording?\n\nThis replaces the recording waiting for review. Published audio stays unchanged until you publish the cleaned recording. The unpublished original cannot be recovered here after this.',
              action: 'Use cleaned recording'
            }))) return;
            await perform('Keeping cleaned recording…', () => request(cleanupEndpoint + '&id=' + encodeURIComponent(candidate.id), { method: 'PUT' }), 'Cleaned recording kept privately. Review it before publishing.');
          }));
          discard.disabled = accept.disabled = working || !!generating();
        }
        const actions = row.appendChild(el('div', 'sp-narration-actions'));
        const download = actions.appendChild(el('a', 'gs-btn gs-btn--tertiary', 'Download recording'));
        download.href = player.src;
        download.download = 'narration.mp3';
        const remove = actions.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive', 'Delete recording', async () => {
          if (!(await window.GoldfishDialog.confirm({
            message: 'Delete this recording?\n\nIt will be removed from the site. Existing backup copies will remain.',
            action: 'Delete recording', danger: true
          }))) return;
          await perform('Deleting…', () => request(endpoint + '&id=' + encodeURIComponent(recording.id), { method: 'DELETE' }));
        }));
        remove.disabled = working || !!generating();
        if (cleanupAvailable && recording.source === 'uploaded' && !restored && !candidate) {
          const cleanButton = actions.appendChild(button('gs-btn gs-btn--secondary', 'Clean recording', () => clean(recording.id)));
          cleanButton.disabled = working || !!generating();
        }
        if (cleaningId === recording.id) {
          const cancel = actions.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel cleanup', () => cleanupController?.abort()));
          cancel.disabled = !cleanupController;
        }
        if (restored) {
          const attach = actions.appendChild(button('gs-btn gs-btn--secondary', 'Attach to this text', async () => {
            if (!(await window.GoldfishDialog.confirm({
              message: 'Attach this restored recording?\n\nListen to it first and make sure it matches the published text. It will remain private until you publish it.',
              action: 'Attach recording'
            }))) return;
            await perform('Attaching…', () => request(endpoint + '&id=' + encodeURIComponent(recording.id) + '&generation=' + encodeURIComponent(entry.publishedGeneration), { method: 'PATCH' }));
          }));
          attach.disabled = working || !!generating();
        } else if (recording.state === 'pending' && !candidate) {
          const publish = actions.appendChild(button('gs-btn gs-btn--primary', 'Publish recording', async () => {
            if (entry.narration.some((r) => r.state === 'published') && !(await window.GoldfishDialog.confirm({
              message: 'Replace the published recording?\n\nThe current recording will be deleted. Existing backup copies will remain.',
              action: 'Replace recording', danger: true
            }))) return;
            await perform('Publishing recording…', () => request(endpoint + '&id=' + encodeURIComponent(recording.id), { method: 'PUT' }));
          }));
          publish.disabled = working || !!generating();
        }
      }
    }

    async function refresh() {
      [entry.narration, job, cleaned] = await Promise.all([request(endpoint), request(jobsEndpoint), request(cleanupEndpoint).catch((error) => {
        cleanupError = 'Recording cleanup is unavailable: ' + String((error && error.message) || error);
        cleanupAvailable = false;
        return [];
      })]);
      draw();
      // (the sidebar's Narration status follows what is waiting for review)
      if (root.isConnected && state) renderSide();
    }

    function schedulePoll() {
      if (pollTimer || !generating()) return;
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        if (!root.isConnected) return;
        try {
          job = await request(jobsEndpoint);
          if (generating()) {
            if (jobProgress && job.state === 'running') jobProgress.value = job.progress / 100;
            status.textContent = job.state === 'queued' ? 'Waiting to generate narration…' : 'Generating narration…';
            schedulePoll();
          } else {
            await refresh();
            status.textContent = job && job.state === 'completed' ? 'Narration is ready for review.'
              : job && job.state === 'failed' ? 'Narration could not be generated.' : '';
          }
        } catch (error) {
          status.textContent = String((error && error.message) || error);
          schedulePoll();
        }
      }, 2000);
    }

    async function perform(message, action, completed = 'Recording updated.') {
      if (working) return;
      working = true;
      status.textContent = message;
      draw();
      try {
        await action();
        await refresh();
        status.textContent = (generating() ? 'Waiting to generate narration…' : completed) + (cleanupError ? ' ' + cleanupError : '');
        schedulePoll();
      } catch (error) {
        status.textContent = error && error.name === 'AbortError' ? 'Cleanup cancelled. Your original recording is unchanged.' : String((error && error.message) || error);
      } finally {
        working = false;
        draw();
      }
    }

    request('/api/gf-studio/site/narration').then(async (settings) => {
      enabled = settings.enabled;
      aiEnabled = settings.aiEnabled;
      if (enabled) {
        try {
          const cleanup = await request('/api/gf-studio/site/narration/cleanup/model');
          cleanupAvailable = cleanup.enabled && cleanup.accepted && cleanup.ready && cleanup.supported && !cleanup.missing.length;
        } catch (error) {
          cleanupError = 'Recording cleanup is unavailable: ' + String((error && error.message) || error);
        }
      }
      if (enabled) await refresh(); else draw();
      status.textContent = cleanupError || (generating() ? 'Waiting to generate narration…' : '');
      schedulePoll();
    }).catch((error) => { status.textContent = String((error && error.message) || error); });
  }

  function entryView(main, e) {
    const article = state.data.type === 'article';
    const name = nameOf(e, article);
    const head = main.appendChild(el('div', 'sp-doc-head'));
    head.appendChild(el('h3', '', article ? 'Article' : name));
    const line = head.appendChild(el('p', 'sp-hint'));
    const doc = el('div', 'sp-doc');
    const plain = (html) => { for (const text of parasOf(html)) doc.appendChild(el('p', '', text)); };

    if (e.state === 'new') {
      line.textContent = 'Not published. This is what readers would see.';
      plain(e.draftHtml);
    } else if (e.state === 'published') {
      line.textContent = `Published ${day(e.publishedAt)}. Nothing has changed since.`;
      plain(e.publishedHtml);
    } else if (e.state === 'removed') {
      line.textContent = `Published ${day(e.publishedAt)}. It is no longer in your draft, but it is still on the site.`;
      plain(e.publishedHtml);
    } else {
      const rows = compare(parasOf(e.publishedHtml), parasOf(e.draftHtml));
      const { added, removed } = tally(rows);
      const changes = added || removed
        ? [added && `${plural(added, 'word', 'words')} added`, removed && `${plural(removed, 'word', 'words')} removed`].filter(Boolean).join(', ')
        : e.publishedTitle !== e.title ? 'the title changed' : 'only the formatting changed';
      line.textContent = `Published ${day(e.publishedAt)}. Since then: ${changes}. Readers still see the published version.`;
      if (e.publishedTitle !== e.title) {
        const was = doc.appendChild(el('p', 'sp-title-change'));
        was.append('Title: ');
        was.appendChild(el('del', '', e.publishedTitle || '(none)'));
        was.append(' ');
        was.appendChild(el('ins', '', e.title || '(none)'));
      }
      for (const r of rows) {
        const p = doc.appendChild(el('p', r.kind === 'add' ? 'sp-add' : r.kind === 'del' ? 'sp-del' : ''));
        if (r.kind !== 'edit') { p.textContent = r.text; continue; }
        r.parts.forEach((part, i) => {
          if (i) p.append(' ');
          if (part.kind === 'same') p.append(part.text); else p.appendChild(el(part.kind === 'add' ? 'ins' : 'del', '', part.text));
        });
      }
    }
    if (e.state !== 'new') {
      const actions = head.appendChild(el('div', 'sp-actions'));
      if (e.restore) {
        actions.appendChild(button('gs-btn gs-btn--tertiary sp-restore', 'Restore published version', async () => {
          if (!(await window.GoldfishDialog.confirm({
            message: `Put “${name}” back to the published version?\n\nThe changes shown here leave your draft. A snapshot of the book as it is now is taken first, so they can still be found.`,
            action: 'Restore'
          }))) return;
          restore(e, name);
        }));
      }
      actions.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive sp-unpublish', 'Unpublish', async () => {
        const narration = e.narration || [];
        const warning = narration.length ? '\n\nIts recordings will be deleted. Existing backup copies will remain.' : '';
        if (!(await window.GoldfishDialog.confirm({
          message: `Take “${name}” off the site?\n\nYour draft is not touched. Links to it will stop working.${warning}`,
          action: 'Unpublish', danger: true
        }))) return;
        send([], [e.id], narration.map((recording) => recording.id));
      }));
    }
    // who can read it: everyone, or those given its password (a part is only a heading)
    if (e.kind !== 'part') privacyView(main, e);
    // its narration lives in Narration: one line here leads there
    const narrated = state.narrationOn || (e.narration || []).length;
    if (e.state !== 'new' && e.kind !== 'part' && narrated) {
      const voice = main.appendChild(el('p', 'sp-voice-line'));
      voice.append('Narration: ');
      voice.appendChild(el('span', 'sp-voice-status', voiceOf(e)));
      voice.appendChild(button('gs-link sp-voice-open', 'Open narration', () => show(NARRATION, article ? null : e.id)));
    }
    main.appendChild(doc);
  }

  // The draft put back to what was published (a snapshot of it as it stands is taken first)
  async function restore(e, name) {
    if (busy) return;
    const bookId = state.data.bookId;
    busy = true;
    state.message = '';
    renderFoot();
    try {
      if (!book() || book().id !== bookId) throw new Error('That book is no longer open');
      await E.editor.restore(e.restore);
      const fresh = await latest(bookId);
      busy = false;
      if (!overlay || !state) return;
      state = { ...state, ...fresh, picks: new Set(), form: formOf(fresh.data) };
      state.message = `“${name}” is back to the published version.`;
      render();
    } catch (err) {
      busy = false;
      if (!overlay || !state) return;
      state.message = 'Nothing was changed: ' + String((err && err.message) || err);
      renderFoot();
    }
  }

  // what the manuscript changed since it was published, or what was changed here
  const sameList = (a, b) => JSON.stringify([...a].map(String).sort()) === JSON.stringify([...b].map(String).sort());
  const detailsChanged = () => {
    const { data, form } = state;
    const d = data.details;
    return data.detailsChanged.length > 0 || form.blurb.trim() !== d.blurb || form.slug.trim() !== d.slug || form.cover !== data.hasCover
      || form.description.trim() !== d.description || form.shareImage !== d.shareImage || form.shareAlt.trim() !== d.shareAlt
      || form.noindex !== d.noindex || form.blockAi !== d.blockAi || !sameList(form.categories, d.categories) || !sameList(form.tags, d.tags)
      || Object.keys(pendingPasswords()).length > 0;
  };

  function renderFoot() {
    const { data, picks, foot } = state;
    const article = data.type === 'article';
    foot.textContent = '';
    // with details unsaved, the panel closes only by asking (Close, or Esc where closedby is unknown)
    overlay.setAttribute('closedby', edited() ? 'none' : 'closerequest');
    // an article has nothing to tick: its text goes whenever it is new or changed
    const ids = article ? data.entries.filter((e) => e.state === 'new' || e.state === 'changed').map((e) => e.id) : [...picks];
    const n = ids.length;
    const chosen = data.entries.filter((e) => ids.includes(e.id));
    const changesOnly = n > 0 && chosen.every((e) => e.state === 'changed');
    // details changed on a book that is public wait to be published, as a chapter's do
    const pending = data.published && detailsChanged();
    const going = article
      ? (changesOnly ? `The changes to the article go public${pending ? ', with the changed details' : ''}` : 'The article and its details go public')
      : `${plural(n, 'chapter', 'chapters')} selected`;
    const summary = state.message || (n ? going
      : pending ? 'The details have changes that are not on the site' : data.published ? '' : 'Tick what you want to publish');
    foot.appendChild(el('span', 'sp-summary', summary)).setAttribute('role', 'status');
    if (data.published) {
      const view = foot.appendChild(el('a', 'gs-link sp-view', 'View on site'));
      view.href = data.path;
      view.target = '_blank';
      view.rel = 'noopener';
      view.appendChild(el('span', 'gs-out gs-out--icon')).setAttribute('aria-hidden', 'true');
    }
    const locked = chosen.filter((e) => wanted(e));
    const privately = !article && locked.length ? ` (${locked.length} private)` : '';
    const label = !n ? (data.published ? 'Publish details' : 'Save details') : changesOnly ? 'Publish changes' + privately : article ? 'Publish' : `Publish ${plural(n, 'chapter', 'chapters')}${privately}`;
    if (edited()) {
      const discard = foot.appendChild(button('gs-btn gs-btn--secondary sp-discard', 'Discard', () => {
        state.form = formOf(data);
        renderSide();
        renderMain();
        renderFoot();
        overlay.focus();
      }));
      discard.disabled = busy;
    }
    const kind = article ? 'articles' : 'books';
    const moved = () => (data.published && state.form.slug.trim() !== data.details.slug
      ? `\n\nIts address changes from /${kind}/${data.details.slug} to /${kind}/${asAddress(state.form.slug)}. The old address will send readers on.` : '');
    const detailsOnly = async () => {
      if (pending && !(await window.GoldfishDialog.confirm({
        message: `Publish the changed details?\n\nReaders will see them on the site as soon as you do.${moved()}${privacyNews()}`, action: 'Publish'
      }))) return;
      send([], [], []);
    };
    // an article's details can go (or be kept, before it is public) without its text
    if (article && n && detailsChanged()) {
      const keep = foot.appendChild(button('gs-btn gs-btn--secondary sp-details-only', data.published ? 'Publish details' : 'Save details', detailsOnly));
      keep.disabled = busy || !state.saved;
    }
    const go = foot.appendChild(button('gs-btn gs-btn--primary sp-go', busy ? 'Working…' : label, async () => {
      if (!n) { detailsOnly(); return; }
      const names = chosen.map((e) => nameOf(e, article));
      const narration = chosen.filter((e) => e.state === 'changed').flatMap((e) => e.narration || []);
      const aiReplacement = narration.some((recording) => recording.state === 'published' && recording.source === 'ai');
      const audioWarning = narration.length ? '\n\nRecordings for changed text will be deleted and hidden from readers. Existing backup copies will remain.' +
        (aiReplacement ? ' If AI narration is enabled, a replacement will be generated privately for review.' : '') : '';
      const what = article ? `“${data.details.title}”` : names.join(', ');
      const needs = !locked.length ? '' : locked.length === n ? ` Readers will need ${n > 1 ? 'their passwords' : 'its password'}.`
        : ` Readers will need a password for ${locked.map((e) => nameOf(e, article)).join(', ')}.`;
      const ask = `Publish ${what}?\n\nReaders will be able to see ${n > 1 ? 'them' : 'it'} on the site as soon as you do.${needs}${pending ? ' The changed details are published too.' : ''}${moved()}${privacyNews()}${audioWarning}`;
      if (!(await window.GoldfishDialog.confirm({ message: ask, action: 'Publish' }))) return;
      send(ids, [], narration.map((recording) => recording.id));
    }));
    go.disabled = busy || !state.saved || (!n && !detailsChanged());
  }

  async function send(publish, unpublish, acknowledgeNarration = []) {
    if (busy) return;
    const { data, form } = state;
    busy = true;
    state.message = '';
    renderFoot();
    try {
      // taking something off the site leaves the details there as they are
      let details;
      let cover;
      let passwords;
      if (!unpublish.length) {
        passwords = pendingPasswords();
        details = {
          blurb: form.blurb, slug: form.slug, description: form.description, shareImage: form.shareImage,
          shareAlt: form.shareAlt, noindex: form.noindex, blockAi: form.blockAi, categories: form.categories, tags: form.tags
        };
        if (!form.cover) cover = data.hasCover ? null : undefined;
        else if (!data.hasCover || data.detailsChanged.includes('cover')) cover = await base64(await (await coverPicture()).blob());
      }
      const next = await api('/' + encodeURIComponent(data.bookId), { details, publish, unpublish, cover, acknowledgeNarration, passwords });
      busy = false;
      // what went public is kept as a snapshot too: it is in the book's own history from here on
      if (publish.length && book() && book().id === data.bookId) E.editor.keep().catch(() => {});
      if (!overlay || !state) return;
      const view = state.view === NARRATION || next.entries.some((e) => e.id === state.view) ? state.view : DETAILS;
      state = { ...state, data: next, picks: new Set(), view, form: formOf(next) };
      state.message = publish.length ? `Published. It is on the site at ${location.host}${next.path}`
        : unpublish.length ? 'Taken off the site.' : next.published ? 'Details published.' : 'Details saved.';
      render();
    } catch (err) {
      busy = false;
      if (!overlay || !state) return;
      state.message = String((err && err.message) || err);
      renderFoot();
    }
  }

  /* ============================ PRIVATE ============================ */

  // A password the writer shares with the readers they choose. Like the details, a change here
  // waits in the panel (form.passwords) until it is published: Publish details, or Publish with the text.
  const WORDS = ['amber', 'anchor', 'apple', 'birch', 'bramble', 'canyon', 'cedar', 'clover', 'comet', 'copper', 'coral', 'dune',
    'ember', 'fern', 'fjord', 'harbour', 'hazel', 'heron', 'island', 'juniper', 'lantern', 'linen', 'maple', 'meadow', 'moss',
    'nutmeg', 'orchard', 'otter', 'paper', 'pebble', 'quill', 'raven', 'river', 'saffron', 'sparrow', 'swallow', 'thistle',
    'tide', 'velvet', 'willow', 'winter', 'wren'];
  const pick = () => WORDS[crypto.getRandomValues(new Uint32Array(1))[0] % WORDS.length];
  function newPassword() {
    const first = pick();
    let second = pick();
    while (second === first) second = pick();
    return `${first}-${second}`;
  }
  // on the site, it is where it was published; until then it has no address
  const onSite = (e) => e.state !== 'new';
  const readerLink = (e) => {
    const { data } = state;
    if (!data.path || !onSite(e)) return null;
    return location.origin + data.path + (data.type === 'article' ? '' : '/' + e.slug);
  };
  // what goes out with the next publish (what the site has, unless changed here)
  const wanted = (e) => {
    const p = state.form.passwords[e.id];
    return p === undefined ? e.password || null : p === null ? null : p.trim();
  };
  // the visibility changes waiting to go out, by chapter id
  function pendingPasswords() {
    const out = {};
    for (const e of state.data.entries) {
      if (e.kind !== 'part' && wanted(e) !== (e.password || null)) out[e.id] = wanted(e);
    }
    return out;
  }
  // the same, in words, for the question asked before they go out
  function privacyNews() {
    const article = state.data.type === 'article';
    const lines = [];
    for (const [id, password] of Object.entries(pendingPasswords())) {
      const e = state.data.entries.find((x) => x.id === id);
      const name = article ? 'The article' : nameOf(e, false);
      if (password === null) lines.push(`${name} becomes public.`);
      else if (!e.password) lines.push(`${name} becomes private.`);
      else if (onSite(e)) lines.push(`${name} gets a new password: readers who unlocked it will need the new one.`);
    }
    return lines.length ? ' ' + lines.join(' ') : '';
  }
  function setVisibility(e, password, focus) {
    state.form.passwords[e.id] = password;
    renderSide();
    renderMain();
    renderFoot();
    const back = state.main.querySelector(focus);
    if (back) back.focus();
  }
  const WAITING = 'Not published yet. Readers see this once you publish.';

  function privacyView(main, e) {
    const article = state.data.type === 'article';
    const shown = wanted(e);
    const waiting = shown !== (e.password || null);
    if (shown === null) {
      const line = main.appendChild(el('p', 'sp-visibility-line'));
      line.append('Visibility: ');
      line.appendChild(el('span', 'sp-visibility-status', 'Public'));
      line.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm sp-make-private', 'Make private', () => setVisibility(e, newPassword(), '.sp-privacy-input')));
      if (waiting) line.appendChild(el('span', 'sp-hint sp-privacy-pending', WAITING));
      return;
    }
    const box = main.appendChild(el('section', 'gs-card sp-privacy'));
    box.setAttribute('aria-labelledby', 'sp-privacy-title');
    const head = box.appendChild(el('div', 'sp-privacy-head'));
    head.appendChild(el('span', 'gs-i gs-i-lock')).setAttribute('aria-hidden', 'true');
    head.appendChild(el('h4', '', 'Password protected')).id = 'sp-privacy-title';
    head.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm sp-make-public', 'Make public', () => setVisibility(e, null, '.sp-make-private')));
    box.appendChild(el('p', 'sp-hint', 'Readers see the title, then a box for the password. It stays unlocked until they close their browser.'));

    const row = box.appendChild(el('div', 'sp-privacy-row'));
    const input = row.appendChild(el('input', 'gs-input sp-privacy-input'));
    input.type = 'text';
    input.value = state.form.passwords[e.id] ?? shown;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 200;
    input.setAttribute('aria-label', 'Password');
    input.setAttribute('aria-describedby', 'sp-privacy-status');
    const status = el('span', 'sp-hint sp-privacy-status');
    status.id = 'sp-privacy-status';
    status.setAttribute('role', 'status');
    const error = el('span', 'gs-error sp-privacy-error');
    const pendingNote = el('p', 'sp-hint sp-privacy-pending', WAITING);
    // typed changes wait like any detail; too short a password is said at once
    const check = () => {
      const short = input.value.trim().length < 4;
      error.textContent = short ? 'A password has at least 4 characters.' : '';
      input.setAttribute('aria-invalid', String(short));
      pendingNote.hidden = wanted(e) === (e.password || null);
      if (share) share.hidden = !pendingNote.hidden;
    };
    input.addEventListener('input', () => {
      state.form.passwords[e.id] = input.value;
      renderSide();
      renderFoot();
      check();
    });
    const copy = (text, said) => {
      navigator.clipboard.writeText(text).then(() => { status.textContent = said; }, () => { status.textContent = 'Copying is not allowed here. Select the password and copy it.'; });
    };
    row.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm', 'Copy', () => copy(input.value.trim(), 'Password copied.')));
    row.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm', 'New', () => setVisibility(e, newPassword(), '.sp-privacy-input')));
    box.appendChild(error);

    const foot = box.appendChild(el('div', 'sp-privacy-foot'));
    foot.appendChild(pendingNote);
    // (the link goes with the password readers have now: not one still waiting to be published)
    const link = readerLink(e);
    let share = null;
    if (link && e.password) {
      const title = article ? state.data.details.title : (e.title || nameOf(e, false));
      share = foot.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm sp-share', 'Copy link and password', () =>
        copy(`Read “${title}” at ${link}. The password is ${e.password}.`, 'Link and password copied.')));
    }
    foot.appendChild(status);
    check();
  }

  /* ============================ THE DOTS ============================ */

  let items = [];
  let known = false;
  let failed = '';
  const waiting = (it) => it.changed.length > 0 || it.detailsChanged;
  const dots = document.head.appendChild(el('style'));
  async function refreshStatus() {
    try { items = await api(''); known = true; failed = ''; } catch (err) { failed = String((err && err.message) || err); }
    paint();
    // (the Site tab draws its list from this)
    window.dispatchEvent(new Event('goldfish-status'));
  }
  function paint() {
    const chapters = items.flatMap((it) => it.changed).filter(Boolean);
    dots.textContent = chapters.length
      ? chapters.map((id) => `#nav-list .nav-item[data-id="${id.replace(/["\\]/g, '\\$&')}"]::before`).join(',\n') + ' { content: ""; }'
      : '';
    for (const tile of document.querySelectorAll('#shelves .book[data-book-id]')) {
      const it = items.find((x) => x.bookId === tile.dataset.bookId);
      const have = tile.querySelector(':scope > .goldfish-dot');
      if (it && waiting(it) && !have) {
        const dot = tile.appendChild(el('span', 'goldfish-dot'));
        dot.title = 'Has changes that are not on the site yet';
      } else if (have && !(it && waiting(it))) {
        have.remove();
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    // the shelves are redrawn often: the dots go back on each time
    let again = null;
    new MutationObserver(() => { clearTimeout(again); again = setTimeout(paint, 100); })
      .observe(document.querySelector('#shelves'), { childList: true, subtree: true });
    setTimeout(refreshStatus, 1200);
  });
  // once the words typed are saved, see whether something public now differs from its draft
  let look = null;
  window.addEventListener('goldfish-saved', () => {
    if (overlay || !items.some((it) => it.published)) return;
    clearTimeout(look);
    look = setTimeout(refreshStatus, 3000);
  });

  /* ======================= ON THE SITE, AND PREVIEW ======================= */

  const chapterNow = () => E.editor.chapterId();
  // where the open book or article is on the site (the chapter in hand, for a book()), or null
  function livePath() {
    if (!book() || !editorShowing()) return null;
    const it = items.find((x) => x.bookId === book().id && x.published);
    if (!it) return null;
    return (it.type === 'book' && it.pages && it.pages[chapterNow()]) || it.path;
  }
  function previewPath() {
    if (!book() || !editorShowing()) return null;
    const ch = !isArticle() && chapterNow();
    return `/preview/${encodeURIComponent(book().id)}${ch ? '/' + encodeURIComponent(ch) : ''}`;
  }
  // the preview reads the draft from the server: the words typed go there first. The tab
  // opens at once, while the click still counts, and is sent on once they are saved.
  async function preview() {
    const path = previewPath();
    if (!path) return;
    const tab = window.open('', '_blank');
    if (tab) {
      tab.opener = null;
      tab.document.title = 'Preview';
      tab.document.body.textContent = 'Getting the latest draft…';
    }
    E.editor.flush();
    await sleep(400);
    await S.settled(8000);
    if (tab) tab.location.href = path;
    else window.open(path, '_blank', 'noopener');
  }

  window.GoldfishNew = newItem;
  window.GoldfishArticle = isArticle;
  window.GoldfishMode = editorMode;
  window.GoldfishPublish = {
    open, leave, isOpen: () => !!overlay, standing, waiting, refresh: refreshStatus, livePath, previewPath, preview,
    state: () => ({ items, known, failed }),
    onSite: (bookId) => items.some((it) => it.bookId === bookId && it.published)
  };
})();
