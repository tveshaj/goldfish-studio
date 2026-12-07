/* Site → Home page and Site → Theme (admin.js shows them). The home page is a
   list of sections: each kind's fields come from the server (src/server/home/
   sections.ts), the theme decides how each looks. What is changed here is a
   draft, saved as it goes, until Publish.

   Home page, two columns: the page's order (left: choose one there; "Add a
   section" opens every kind, in a dialog) and the chosen section's settings
   (right). */

(() => {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (cls, text, click, label) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = click;
    if (label) b.setAttribute('aria-label', label);
    return b;
  };
  const failure = (err) => String((err && err.message) || err);
  async function call(path, body, opts = {}) {
    const res = await fetch(path, body === undefined ? { credentials: 'same-origin' } : {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': opts.type || 'application/json' },
      body: opts.type ? body : JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('You are signed out. Reload the page and sign in again.');
    if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
    return data.result;
  }
  const newId = () => 's-' + Math.random().toString(36).slice(2, 10);
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
  const ROW = 'application/x-goldfish-row';
  // the kinds of section, as the Add dialog groups them (a kind not named here goes under More)
  const GROUPS = [
    ['Openings', ['hero', 'quote']],
    ['Your writing', ['articles', 'books']],
    ['Invitations', ['featured', 'cta']],
    ['About you', ['about', 'story']],
    ['From readers', ['testimonials', 'faq']]
  ];

  /* ============================ SKETCHES ============================ */

  // what each kind of section looks like, in faded blocks
  function sketch(type) {
    const box = el('div', 'hb-sketch sk-' + type);
    box.setAttribute('aria-hidden', 'true');
    const b = (cls, parent = box) => parent.appendChild(el('span', 'sk ' + cls));
    const group = (cls) => box.appendChild(el('span', 'sk-group ' + cls));
    switch (type) {
      case 'hero': b('sk-h w70'); b('sk-l w45'); b('sk-pill'); break;
      case 'story': b('sk-e w25'); b('sk-t w55'); b('sk-l w90'); b('sk-l w85'); b('sk-l w60'); break;
      case 'articles': b('sk-e w25'); for (let i = 0; i < 3; i++) { const r = group('sk-row'); b('sk-l w20', r); b('sk-l w60', r); } break;
      case 'books': b('sk-e w25'); { const g = group('sk-covers'); for (let i = 0; i < 4; i++) b('sk-cover', g); } break;
      case 'about': { const g = group('sk-side'); b('sk-square', g); const w = g.appendChild(el('span', 'sk-group sk-col')); b('sk-t w70', w); b('sk-l w90', w); b('sk-l w80', w); b('sk-pill', w); } break;
      case 'testimonials': b('sk-e w25'); { const g = group('sk-cards'); for (let i = 0; i < 3; i++) { const c = g.appendChild(el('span', 'sk-group sk-card')); b('sk-l w80', c); b('sk-l w60', c); b('sk-l w40', c); } } break;
      case 'featured': { const g = group('sk-side'); b('sk-cover', g); const w = g.appendChild(el('span', 'sk-group sk-col')); b('sk-e w30', w); b('sk-t w70', w); b('sk-l w90', w); const p = w.appendChild(el('span', 'sk-group sk-pills')); b('sk-pill', p); b('sk-pill sk-outline', p); } break;
      case 'quote': b('sk-l w70 sk-on-dark'); b('sk-l w50 sk-on-dark'); b('sk-l w20 sk-on-dark'); break;
      case 'faq': b('sk-e w25'); b('sk-t w50'); for (let i = 0; i < 4; i++) { const r = group('sk-q' + (i === 0 ? ' open' : '')); b('sk-l w60', r); b('sk-chev', r); } break;
      case 'cta': b('sk-t w50'); b('sk-l w40'); b('sk-pill'); break;
      default: b('sk-l w60');
    }
    return box;
  }

  /* ============================ HOME PAGE ============================ */

  function home(p) {
    const s = p.appendChild(el('section', 'sa-section'));
    s.appendChild(el('h3', '', 'Home page'));
    s.appendChild(el('p', 'sa-hint', 'Your front page, one section after another. You choose the sections and what they say; the theme decides how they look. Changes wait for Publish.'));
    const wrap = s.appendChild(el('div', 'hb'));
    wrap.appendChild(el('p', 'sa-hint', 'Opening your home page…'));
    call('/api/gf-studio/site/home').then((h) => { if (wrap.isConnected) { builder(wrap, h); homePresence(wrap); } })
      .catch((err) => { wrap.textContent = ''; wrap.appendChild(el('p', 'sa-hint', failure(err))); });
  }

  // While this screen is open, AI apps are told so, and warn the writer before writing the draft
  // (docs/mcp-connector.md, Open in the studio). The same advisory presence items use, under ~home.
  function homePresence(wrap) {
    const entry = { bookId: '~home', instanceId: crypto.randomUUID() };
    const send = (action) => fetch('/api/gf-studio/presence', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...entry, action })
    }).catch(() => { /* advisory: the next beat tries again */ });
    const bye = () => navigator.sendBeacon('/api/gf-studio/presence', new Blob([JSON.stringify({ ...entry, action: 'leave' })], { type: 'application/json' }));
    send('enter');
    const beat = setInterval(() => {
      if (wrap.isConnected) { send('renew'); return; }
      clearInterval(beat);
      window.removeEventListener('pagehide', bye);
      send('leave');
    }, 30000);
    // (leaving the screen is noticed at the next beat; closing the tab at once)
    window.addEventListener('pagehide', bye);
    window.addEventListener('hashchange', function gone() {
      if (wrap.isConnected) return;
      window.removeEventListener('hashchange', gone);
      clearInterval(beat);
      window.removeEventListener('pagehide', bye);
      send('leave');
    });
  }

  function builder(wrap, h) {
    const types = new Map(h.types.map((t) => [t.type, t]));
    const items = h.items;
    const categories = h.categories || [];
    let list = h.sections;
    let changed = h.changed;
    let problems = h.problems;
    let dirty = false;
    let timer = null;
    let chain = Promise.resolve();
    let error = '';
    let note = '';
    // the section chosen in the middle, kept in the address (#site/home/<id>): the first, to begin with
    let selected = (location.hash.split('/')[2] || '');
    if (!list.some((s) => s.id === selected)) selected = list[0] ? list[0].id : '';
    wrap.textContent = '';

    // ---------- left: the page, in order ----------
    const middle = wrap.appendChild(el('div', 'hb-page hb-col'));
    const top = middle.appendChild(el('div', 'hb-page-head'));
    const words = top.appendChild(el('div'));
    words.appendChild(el('h4', '', 'On the page'));
    words.appendChild(el('p', 'sa-hint', 'Top to bottom. Choose one to change it on the right.'));
    const adder = top.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm gs-i gs-i-plus hb-add-open', 'Add a section', () => addDialog()));
    adder.setAttribute('aria-haspopup', 'dialog');
    const rows = middle.appendChild(el('ol', 'hb-list'));
    rows.setAttribute('aria-label', 'Your home page');
    const drop = el('li', 'hb-drop');
    drop.setAttribute('aria-hidden', 'true');
    // (the page's foot, as Site → General's: a band along the window's bottom edge)
    const foot = el('div', 'gs-savebar sg-bar hb-foot');
    wrap.after(foot);
    const said = foot.appendChild(el('div', 'hb-status'));
    said.setAttribute('role', 'status');
    const acts = foot.appendChild(el('div', 'sa-actions'));
    const preview = acts.appendChild(el('a', 'gs-btn gs-btn--secondary hb-preview', 'Preview'));
    preview.href = '/?preview=1';
    preview.target = '_blank';
    preview.rel = 'noopener';
    // (the save waiting on a timer goes now, before the preview asks for it)
    preview.addEventListener('pointerdown', () => flush());
    const discard = acts.appendChild(button('gs-btn gs-btn--secondary hb-discard', 'Discard changes', async () => {
      if (!(await window.GoldfishDialog.confirm({
        message: 'Discard your changes to the home page?\n\nIt goes back to the page readers see now.', action: 'Discard changes', danger: true
      }))) return;
      await flush();
      try { take(await call('/api/gf-studio/site/home/discard', {})); note = 'Changes discarded.'; } catch (err) { error = failure(err); }
      if (!list.some((s) => s.id === selected)) select(list[0] ? list[0].id : '');
      draw();
      drawInspector();
    }));
    const publish = acts.appendChild(button('gs-btn gs-btn--primary hb-publish', 'Publish', async () => {
      await flush();
      if (!changed || problems.length) { status(); return; }
      if (!(await window.GoldfishDialog.confirm({ message: 'Publish your home page?\n\nReaders see it as soon as you do.', action: 'Publish' }))) return;
      publish.disabled = true;
      try { take(await call('/api/gf-studio/site/home/publish', {})); note = 'Published. Readers see this page now.'; } catch (err) { error = failure(err); }
      draw();
      drawInspector();
    }));

    // ---------- right: the chosen section's settings ----------
    const inspector = wrap.appendChild(el('aside', 'hb-inspector hb-col'));
    inspector.setAttribute('aria-label', 'Section settings');
    const panel = inspector.appendChild(el('div', 'hb-panel'));

    function take(state) {
      list = state.sections;
      changed = state.changed;
      problems = state.problems;
      error = '';
    }

    // which section a problem is about (each starts with its kind's name)
    const problemType = (pr) => h.types.find((t) => pr.startsWith(t.name + ':'));
    function status() {
      said.textContent = '';
      const line = (text, cls) => said.appendChild(el('p', cls || '', text));
      if (error) line(error, 'hb-error');
      else if (dirty) line('Saving…');
      else if (problems.length) {
        for (const pr of problems) {
          const t = problemType(pr);
          const s = t && list.find((x) => x.type === t.type);
          if (!s) { line(pr, 'hb-error'); continue; }
          said.appendChild(el('p', 'hb-error')).appendChild(button('hb-problem', pr, () => { select(s.id); draw(); drawInspector(); }));
        }
      } else if (note) line(note);
      else line(changed ? 'Changes not published. Readers still see the page as it was.' : 'Published. This is the page readers see.');
      discard.disabled = !changed;
      publish.disabled = !changed || problems.length > 0 || dirty;
      for (const row of rows.querySelectorAll('.hb-row')) {
        const t = types.get(row.dataset.type);
        row.classList.toggle('has-problem', !!t && problems.some((pr) => pr.startsWith(t.name + ':')));
      }
    }

    // ---------- saving: a moment after the last change ----------
    function touched() {
      dirty = true;
      note = '';
      clearTimeout(timer);
      timer = setTimeout(flush, 600);
      status();
    }
    function flush() {
      clearTimeout(timer);
      if (!dirty) return chain;
      dirty = false;
      const sending = JSON.parse(JSON.stringify({ sections: list }));
      chain = chain.then(async () => {
        try {
          const state = await call('/api/gf-studio/site/home', sending);
          changed = state.changed;
          problems = state.problems;
          error = '';
        } catch (err) {
          error = 'Not saved: ' + failure(err);
          dirty = true;
        }
        status();
      });
      return chain;
    }

    // ---------- choosing a section ----------
    function select(id) {
      selected = id;
      const at = '#site/home' + (id ? '/' + id : '');
      // (not location.hash: that would redraw the whole view)
      if (location.hash !== at) history.replaceState(history.state, '', at);
      for (const row of rows.querySelectorAll('.hb-row')) {
        const on = row.dataset.id === id;
        row.classList.toggle('selected', on);
        const name = row.querySelector('.hb-name');
        if (on) name.setAttribute('aria-current', 'true'); else name.removeAttribute('aria-current');
      }
    }

    // ---------- what is on the page ----------
    function addSection(type, at) {
      const t = types.get(type);
      if (!t) return;
      if (list.length >= 20) { error = 'A page holds 20 sections at most.'; status(); return; }
      const s = { id: newId(), type, data: structuredClone(t.defaults) };
      list.splice(at, 0, s);
      touched();
      draw();
      select(s.id);
      drawInspector();
      const row = rows.querySelector(`[data-id="${s.id}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
      const first = panel.querySelector('.hb-form input, .hb-form textarea, .hb-form select, .hb-form button');
      if (first) first.focus();
    }
    // every kind of section, grouped; the one chosen goes in after the chosen section (or at the end)
    function addDialog() {
      const after = list.findIndex((s) => s.id === selected);
      const at = after < 0 ? list.length : after + 1;
      const modal = window.GoldfishDialog.open({ cls: 'hb-add-modal', closedby: 'any' });
      const head = modal.appendChild(el('div', 'hb-add-head'));
      const words = head.appendChild(el('div'));
      window.GoldfishDialog.title(modal, words.appendChild(el('h2', '', 'Add a section')));
      words.appendChild(el('p', 'sa-hint', after < 0
        ? 'It goes at the end of the page. You can move it after.'
        : `It goes after ${types.get(list[after].type).name}. You can move it after.`));
      const close = () => modal.close();
      head.appendChild(button('gs-btn gs-btn--tertiary hb-add-close', 'Cancel', close));
      const named = new Set(GROUPS.flatMap(([, kinds]) => kinds));
      const rest = h.types.filter((t) => !named.has(t.type)).map((t) => t.type);
      for (const [name, kinds] of [...GROUPS, ['More', rest]]) {
        const shown = kinds.map((k) => types.get(k)).filter(Boolean);
        if (!shown.length) continue;
        const group = modal.appendChild(el('section', 'hb-add-group'));
        const id = 'hb-add-' + name.toLowerCase().replace(/\W+/g, '-');
        group.setAttribute('aria-labelledby', id);
        group.appendChild(el('h3', '', name)).id = id;
        const grid = group.appendChild(el('div', 'hb-add-grid'));
        for (const t of shown) {
          const card = grid.appendChild(button('hb-kind', undefined, () => { close(); addSection(t.type, at); }, `Add ${t.name}`));
          card.dataset.type = t.type;
          card.appendChild(sketch(t.type));
          card.appendChild(el('strong', '', t.name));
          const desc = card.appendChild(el('span', 'hb-kind-desc', t.description));
          desc.id = 'hb-kind-' + t.type;
          card.setAttribute('aria-describedby', desc.id);
        }
      }
      modal.querySelector('.hb-kind').focus();
    }
    function move(id, to) {
      const from = list.findIndex((s) => s.id === id);
      if (from < 0 || to < 0 || to > list.length) return;
      const [s] = list.splice(from, 1);
      list.splice(to > from ? to - 1 : to, 0, s);
      touched();
      draw();
    }
    function removeSection(s) {
      const at = list.indexOf(s);
      list.splice(at, 1);
      // the one that took its place stays open (or the one before, at the end)
      if (selected === s.id) select((list[at] || list[at - 1] || { id: '' }).id);
      touched();
      draw();
      drawInspector();
    }

    const categoryName = (id) => (categories.find((c) => String(c.id) === String(id)) || {}).name;
    function summary(s) {
      const t = types.get(s.type);
      const d = s.data;
      const words = (v) => clip(String(v || '').trim().replace(/\s+/g, ' '), 60);
      const said = (d.items || []).filter((e) => String(e.quote || '').trim()).length;
      const asked = (d.items || []).filter((e) => String(e.question || '').trim() && String(e.answer || '').trim()).length;
      switch (s.type) {
        case 'hero': return words(d.heading) || words(d.line) || (String(d.buttonLabel || '').trim() ? 'A button' : d.latest ? 'The newest article' : 'Empty, so not shown');
        case 'story': return words(d.title) || words(d.text) || 'Empty, so not shown';
        case 'faq': return asked ? `${asked} ${asked === 1 ? 'question' : 'questions'}` : 'No answered questions yet, so not shown';
        case 'articles': { const c = d.category && categoryName(d.category); return d.category && !c ? 'Category no longer available, so not shown' : `The ${d.count} newest articles${c ? ' in ' + c : ''}`; }
        case 'books': return 'Every book on the site';
        case 'about': return words(d.text) || (d.image ? 'A picture' : 'Empty, so not shown');
        case 'testimonials': return said ? `${said} ${said === 1 ? 'entry' : 'entries'}` : 'No entries yet, so not shown';
        case 'featured': { const it = items.find((i) => i.bookId === d.item); return it ? it.title : 'Nothing chosen, so not shown'; }
        case 'quote': return words(d.text) || 'Empty, so not shown';
        case 'cta': return words(d.heading) || words(d.text) || 'Empty, so not shown';
        default: return t ? t.name : '';
      }
    }

    function field(s, f, data, host, onChange) {
      const wrapF = host.appendChild(el('div', 'sa-field hb-field'));
      const id = `hb-${s.id}-${f.key}-${Math.random().toString(36).slice(2, 6)}`;
      const name = wrapF.appendChild(el('label', 'sa-field-name', f.label));
      name.htmlFor = id;
      let input;
      if (f.kind === 'text' || f.kind === 'link' || f.kind === 'lines' || f.kind === 'number') {
        input = wrapF.appendChild(el(f.kind === 'lines' ? 'textarea' : 'input'));
        if (f.kind === 'lines') input.rows = 4;
        else input.type = f.kind === 'number' ? 'number' : 'text';
        if (f.kind === 'number') { input.min = f.min; input.max = f.max; }
        else input.maxLength = f.max;
        if (f.placeholder) input.placeholder = f.placeholder;
        input.value = data[f.key] ?? '';
        input.spellcheck = f.kind === 'lines' || f.kind === 'text';
        input.addEventListener('input', () => {
          data[f.key] = f.kind === 'number' ? Number(input.value) : input.value;
          onChange();
        });
      } else if (f.kind === 'item') {
        input = wrapF.appendChild(el('select'));
        input.appendChild(el('option', '', items.length ? 'Choose…' : 'Nothing is on the site yet')).value = '';
        for (const it of items) input.appendChild(el('option', '', `${it.title} (${it.type === 'book' ? 'book' : 'article'})`)).value = it.bookId;
        // (one taken off the site since stays chosen, shown as such)
        if (data[f.key] && !items.some((i) => i.bookId === data[f.key])) input.appendChild(el('option', '', 'No longer on the site')).value = data[f.key];
        input.value = data[f.key] || '';
        input.addEventListener('change', () => { data[f.key] = input.value; onChange(); });
      } else if (f.kind === 'category') {
        input = wrapF.appendChild(el('select'));
        input.appendChild(el('option', '', categories.length ? 'Every article' : 'Every article (there are no categories yet)')).value = '';
        for (const c of categories) input.appendChild(el('option', '', '\u2003'.repeat(c.depth) + c.name)).value = String(c.id);
        if (data[f.key] && !categoryName(data[f.key])) input.appendChild(el('option', '', 'Category no longer available')).value = data[f.key];
        input.value = data[f.key] || '';
        input.addEventListener('change', () => { data[f.key] = input.value; onChange(); });
      } else if (f.kind === 'image') {
        input = wrapF.appendChild(el('div', 'hb-image'));
        window.GoldfishPageMeta.picture(input, {
          value: data[f.key], onChange: (v) => { data[f.key] = v; onChange(); },
          onError: (msg) => { error = msg; status(); }
        });
      } else if (f.kind === 'toggle') {
        // (a box beside its words, not under them)
        wrapF.classList.add('hb-toggle');
        input = el('input');
        input.type = 'checkbox';
        input.checked = !!data[f.key];
        input.addEventListener('change', () => { data[f.key] = input.checked; onChange(); });
        wrapF.insertBefore(input, name);
      }
      if (input) input.id = id;
      if (f.hint) wrapF.appendChild(el('span', 'sa-hint', f.hint));
      return wrapF;
    }

    function entries(s, f, host, onChange) {
      const box = host.appendChild(el('fieldset', 'hb-entries'));
      box.appendChild(el('legend', 'sa-field-name', f.label));
      const listOf = () => s.data[f.key];
      const plural = f.noun === 'entry' ? 'entries' : f.noun + 's';
      const article = /^[aeiou]/.test(f.noun) ? 'an' : 'a';
      const open = new Set();
      const entryType = 'application/x-goldfish-entry';
      const drop = el('div', 'hb-drop hb-entry-drop');
      drop.setAttribute('aria-hidden', 'true');
      let dragging = null;
      const placeAt = (y) => {
        const cards = [...box.querySelectorAll(':scope > .hb-entry')];
        const at = cards.findIndex((card) => y < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2);
        return at < 0 ? cards.length : at;
      };
      const redraw = (focusAt, focusOn = 'toggle') => {
        drop.remove();
        for (const old of box.querySelectorAll(':scope > .hb-entry, :scope > .hb-entry-add, :scope > .sa-hint')) old.remove();
        const all = listOf();
        if (!all.length) box.appendChild(el('p', 'sa-hint', `No ${plural} yet.`));
        all.forEach((entry, i) => {
          const card = box.appendChild(el('div', 'hb-entry'));
          const top = card.appendChild(el('div', 'hb-entry-top'));
          const grip = top.appendChild(el('span', 'hb-grip gs-i gs-i-grip hb-entry-grip'));
          grip.draggable = true;
          grip.title = 'Drag to move';
          grip.setAttribute('aria-hidden', 'true');
          grip.addEventListener('dragstart', (e) => {
            dragging = entry;
            e.dataTransfer.setData(entryType, String(i));
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setDragImage(card, 16, 16);
            card.classList.add('dragging');
          });
          grip.addEventListener('dragend', () => { dragging = null; card.classList.remove('dragging'); drop.remove(); });
          const toggle = top.appendChild(button('hb-entry-toggle', undefined, () => {
            if (open.has(entry)) open.delete(entry); else open.add(entry);
            content.hidden = !open.has(entry);
            toggle.setAttribute('aria-expanded', String(!content.hidden));
          }));
          const label = toggle.appendChild(el('span', 'hb-entry-label'));
          label.appendChild(el('span', 'hb-entry-n', `${f.noun[0].toUpperCase() + f.noun.slice(1)} ${i + 1}`));
          const snippet = label.appendChild(el('span', 'hb-entry-summary'));
          const updateSnippet = () => {
            const text = entry.name || entry.question || entry.quote || '';
            snippet.textContent = clip(String(text).trim().replace(/\s+/g, ' '), 60);
          };
          updateSnippet();
          const content = card.appendChild(el('div', 'hb-entry-content'));
          content.id = `hb-${s.id}-${f.key}-entry-${i}`;
          content.hidden = !open.has(entry);
          toggle.setAttribute('aria-controls', content.id);
          toggle.setAttribute('aria-expanded', String(!content.hidden));
          const shift = (by) => { all.splice(i + by, 0, all.splice(i, 1)[0]); onChange(); redraw(i + by, by < 0 ? 'up' : 'down'); };
          const up = top.appendChild(button('gs-icon-btn gs-i gs-i-up hb-entry-up', '', () => shift(-1), `Move ${f.noun} ${i + 1} up`));
          up.disabled = i === 0;
          const down = top.appendChild(button('gs-icon-btn gs-i gs-i-down hb-entry-down', '', () => shift(1), `Move ${f.noun} ${i + 1} down`));
          down.disabled = i === all.length - 1;
          top.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive gs-btn--sm hb-remove', 'Remove', () => {
            all.splice(i, 1); open.delete(entry); onChange(); redraw(Math.min(i, all.length - 1), all.length ? 'toggle' : 'add');
          }, `Remove ${f.noun} ${i + 1}`));
          for (const sub of f.fields) field(s, sub, entry, content, () => { updateSnippet(); onChange(); });
        });
        if (all.length < f.max) {
          box.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm hb-entry-add', `Add ${article} ${f.noun}`, () => {
            const entry = Object.fromEntries(f.fields.map((sub) => [sub.key, '']));
            all.push(entry);
            open.add(entry);
            onChange();
            redraw(all.length - 1, 'input');
          }));
        }
        const target = focusAt >= 0 && box.querySelectorAll('.hb-entry')[focusAt];
        if (focusOn === 'add') box.querySelector('.hb-entry-add')?.focus();
        else if (target) {
          const focus = focusOn === 'input' ? target.querySelector('textarea, input')
            : target.querySelector(`.hb-entry-${focusOn}`);
          (focus && !focus.disabled ? focus : target.querySelector('.hb-entry-toggle')).focus();
        }
      };
      box.addEventListener('dragover', (e) => {
        if (!dragging || !e.dataTransfer.types.includes(entryType)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const cards = box.querySelectorAll(':scope > .hb-entry');
        const before = cards[placeAt(e.clientY)] || box.querySelector('.hb-entry-add');
        if (drop.parentNode !== box || drop.nextSibling !== before) box.insertBefore(drop, before);
      });
      box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) drop.remove(); });
      box.addEventListener('drop', (e) => {
        if (!dragging || !e.dataTransfer.types.includes(entryType)) return;
        e.preventDefault();
        const all = listOf();
        const from = all.indexOf(dragging);
        const at = placeAt(e.clientY);
        const to = at > from ? at - 1 : at;
        drop.remove();
        dragging = null;
        box.querySelector('.hb-entry.dragging')?.classList.remove('dragging');
        if (from < 0 || from === to) return;
        all.splice(to, 0, all.splice(from, 1)[0]);
        onChange();
        redraw(-1);
      });
      redraw(-1);
    }

    // ---------- the left column ----------
    function draw() {
      const keep = rows.scrollTop;
      rows.textContent = '';
      if (!list.length) rows.appendChild(el('li', 'gs-empty hb-empty', 'An empty page. Add a section to begin.'));
      list.forEach((s, i) => {
        const t = types.get(s.type);
        const row = rows.appendChild(el('li', 'hb-row'));
        row.dataset.id = s.id;
        row.dataset.type = s.type;
        const head = row.appendChild(el('div', 'hb-row-head'));
        const grip = head.appendChild(el('span', 'hb-grip gs-i gs-i-grip'));
        grip.draggable = true;
        grip.title = 'Drag to move';
        grip.setAttribute('aria-hidden', 'true');
        grip.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData(ROW, s.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setDragImage(row, 16, 16);
          row.classList.add('dragging');
        });
        grip.addEventListener('dragend', () => { row.classList.remove('dragging'); drop.remove(); });
        const name = head.appendChild(button('hb-name', undefined, () => { select(s.id); drawInspector(); }));
        name.appendChild(el('strong', '', t.name));
        name.appendChild(el('span', 'hb-sum', summary(s)));
        const mark = name.appendChild(el('span', 'hb-mark', 'Needs a fix'));
        mark.setAttribute('aria-hidden', 'true');
        const up = head.appendChild(button('gs-icon-btn gs-i gs-i-up', '', () => move(s.id, i - 1), `Move ${t.name} up`));
        up.disabled = i === 0;
        const down = head.appendChild(button('gs-icon-btn gs-i gs-i-down', '', () => move(s.id, i + 2), `Move ${t.name} down`));
        down.disabled = i === list.length - 1;
        head.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive gs-btn--sm hb-remove', 'Remove', () => removeSection(s), `Remove ${t.name}`));
      });
      rows.scrollTop = keep;
      select(selected);
      status();
    }

    // ---------- the right column ----------
    function drawInspector() {
      panel.textContent = '';
      sectionPanel();
    }

    function sectionPanel() {
      const s = list.find((x) => x.id === selected);
      if (!s) {
        panel.appendChild(el('p', 'hb-none', 'Choose a section on the left to change what it says.'));
        return;
      }
      const t = types.get(s.type);
      const head = panel.appendChild(el('div', 'hb-panel-head'));
      head.appendChild(el('h4', '', t.name));
      head.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive gs-btn--sm hb-remove', 'Remove', () => removeSection(s), `Remove ${t.name}`));
      panel.appendChild(el('p', 'sa-hint', t.description));
      const form = panel.appendChild(el('div', 'hb-form'));
      form.dataset.id = s.id;
      const sum = () => rows.querySelector(`.hb-row[data-id="${s.id}"] .hb-sum`);
      const onChange = () => { const n = sum(); if (n) n.textContent = summary(s); touched(); };
      for (const f of t.fields) {
        if (f.kind === 'entries') entries(s, f, form, onChange);
        else field(s, f, s.data, form, onChange);
      }
    }

    // ---------- moving a section by its grip ----------
    const ours = (e) => e.dataTransfer.types.includes(ROW);
    const placeAt = (y) => {
      const all = [...rows.querySelectorAll(':scope > .hb-row')];
      const at = all.findIndex((r) => y < r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2);
      return at < 0 ? all.length : at;
    };
    rows.addEventListener('dragover', (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const at = placeAt(e.clientY);
      const before = rows.querySelectorAll(':scope > .hb-row')[at] || null;
      if (drop.nextSibling !== before || drop.parentNode !== rows) rows.insertBefore(drop, before);
    });
    rows.addEventListener('dragleave', (e) => { if (!rows.contains(e.relatedTarget)) drop.remove(); });
    rows.addEventListener('drop', (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      const at = placeAt(e.clientY);
      drop.remove();
      const id = e.dataTransfer.getData(ROW);
      if (id) move(id, at);
    });

    draw();
    drawInspector();
  }

  /* ============================ THEME ============================ */

  function theme(p) {
    const s = p.appendChild(el('section', 'sa-section'));
    s.appendChild(el('h3', '', 'Theme'));
    s.appendChild(el('p', 'sa-hint', 'How the whole site looks: the home page, every article, every book and chapter. Changing it changes nothing you wrote. Try one first: only you see it.'));
    const cards = s.appendChild(el('div', 'th-list'));
    const said = s.appendChild(el('p', 'sa-status th-status'));
    said.setAttribute('role', 'status');
    const fonts = p.appendChild(el('section', 'sa-section th-fonts'));
    fonts.appendChild(el('h3', '', 'Fonts'));
    fonts.appendChild(el('p', 'sa-hint', 'The fonts for the whole site, in any theme. They come with the site, so every reader sees the same page on any device. Each matches one you can write in; until you choose, the text is in the one that matches the font you write in. Choose others, try them on the site (only you see it), then activate them.'));
    const fontNow = fonts.appendChild(el('div', 'th-font-now'));
    const fontSaid = fonts.appendChild(el('p', 'sa-status th-font-status'));
    fontSaid.setAttribute('role', 'status');
    const SAMPLE = 'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness…';
    const SAMPLE_HEADING = 'The house by the sea';
    // what each choice comes to: the writer's, else the one they write in / the theme's own
    const resolve = (state, text, heading) => {
      const activeTheme = state.themes.find((t) => t.id === state.active) || state.themes[0];
      const writing = state.fonts.writing || 'Charis SIL';
      const shownText = text || writing;
      const own = activeTheme.headingFont !== 'text' ? activeTheme.headingFont : shownText;
      return { activeTheme, writing, own, text: shownText, heading: heading || own };
    };
    const stack = (state, name) => state.fontStacks[name] || 'serif';
    const sampleOf = (host, state, r) => {
      const box = host.appendChild(el('div', 'sf-sample'));
      box.style.background = r.activeTheme.swatch[0];
      box.style.color = r.activeTheme.swatch[1];
      const h = box.appendChild(el('h3', '', SAMPLE_HEADING));
      h.style.fontFamily = stack(state, r.heading);
      const t = box.appendChild(el('p', '', SAMPLE));
      t.style.fontFamily = stack(state, r.text);
      return { h, t };
    };
    const drawFonts = (state) => {
      fontNow.textContent = '';
      const f = state.fonts;
      const r = resolve(state, f.text, f.heading);
      sampleOf(fontNow, state, r);
      const summary = fontNow.appendChild(el('div', 'th-font-summary'));
      summary.appendChild(el('p', '', `Headings: ${r.heading}${f.heading ? '' : ', the theme’s own'}`));
      summary.appendChild(el('p', '', `Text: ${r.text}${f.text ? '' : ', as you write'}`));
      summary.appendChild(button('gs-btn gs-btn--secondary th-font-change', 'Change fonts…', () => fontDialog(state)));
    };

    // NEO's own way of choosing a face (its first-run page): a sample, and a row of fonts
    // to choose from. Nothing reaches the site until "Use these fonts".
    function fontDialog(state) {
      const f = state.fonts;
      const chosen = { text: f.text || '', heading: f.heading || '' };
      const modal = window.GoldfishDialog.open({ cls: 'sf-modal', closedby: 'any' });
      window.GoldfishDialog.title(modal, modal.appendChild(el('h2', '', 'Site fonts')));
      modal.appendChild(el('p', '', 'Pick a typeface for headings and one for the text; the sample shows them. Preview opens the site in them, for you alone. Readers see them once you activate them.'));
      const r0 = resolve(state, chosen.text, chosen.heading);
      const sample = sampleOf(modal, state, r0);
      const show = (text, heading) => {
        const r = resolve(state, text, heading);
        sample.t.style.fontFamily = stack(state, r.text);
        sample.h.style.fontFamily = stack(state, r.heading);
      };
      const shown = () => show(chosen.text, chosen.heading);

      const group = (key, label, first) => {
        modal.appendChild(el('p', 'sf-label', label)).id = 'sf-' + key;
        const row = modal.appendChild(el('div', 'sf-row'));
        row.setAttribute('role', 'radiogroup');
        row.setAttribute('aria-labelledby', 'sf-' + key);
        const choices = [['', first.label, first.font], ...state.fontNames.map((n) => [n, n, n])];
        const draw = () => {
          row.textContent = '';
          choices.forEach(([value, name, face], i) => {
            const on = chosen[key] === value;
            const b = row.appendChild(button('sf-font' + (on ? ' sel' : ''), name, () => pick(value)));
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
            b.style.fontFamily = stack(state, face);
            b.dataset.i = i;
            b.onmouseenter = () => show(key === 'text' ? value : chosen.text, key === 'heading' ? value : chosen.heading);
            b.onmouseleave = shown;
          });
        };
        const pick = (value) => {
          chosen[key] = value;
          draw();
          shown();
          go.disabled = chosen.text === (f.text || '') && chosen.heading === (f.heading || '');
          tryIt.href = tryAt();
        };
        // arrow keys move along the row, choosing as they go, as radio buttons do
        row.addEventListener('keydown', (e) => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const at = choices.findIndex(([v]) => v === chosen[key]);
          pick(choices[(at + step + choices.length) % choices.length][0]);
          row.querySelector('[aria-checked="true"]').focus();
        });
        draw();
        return row;
      };
      const ownHeading = r0.activeTheme.headingFont !== 'text' ? r0.activeTheme.headingFont : null;
      const headingRow = group('heading', 'Heading font', ownHeading
        ? { label: `The theme’s own (${ownHeading})`, font: ownHeading }
        : { label: 'The theme’s own (as the text)', font: r0.text });
      group('text', 'Text font', { label: f.writingIn && f.writingIn !== r0.writing ? `As you write (${r0.writing}, for ${f.writingIn})` : `As you write (${r0.writing})`, font: r0.writing });
      shown();

      const said = modal.appendChild(el('p', 'sf-error'));
      said.setAttribute('role', 'alert');
      const acts = modal.appendChild(el('div', 'gs-dialog-foot sf-actions'));
      acts.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel', () => modal.close()));
      // the site in these fonts, in a tab of its own, for the writer only (as Try it does for a theme)
      const tryAt = () => `/api/gf-studio/site/theme/preview?fonts=1&text=${encodeURIComponent(chosen.text)}&heading=${encodeURIComponent(chosen.heading)}`;
      const tryIt = acts.appendChild(el('a', 'gs-btn gs-btn--secondary sf-try', 'Preview'));
      tryIt.href = tryAt();
      tryIt.target = '_blank';
      tryIt.rel = 'noopener';
      tryIt.setAttribute('aria-label', 'Preview the site in these fonts');
      const go = acts.appendChild(button('gs-btn gs-btn--primary sf-use', 'Activate', async () => {
        go.disabled = true;
        try {
          const next = await call('/api/gf-studio/site/theme', { fonts: { text: chosen.text || null, heading: chosen.heading || null } });
          modal.close();
          // (the button that opened it is drawn again)
          drawFonts(next);
          fontSaid.textContent = 'The new fonts are active. Readers see them now.';
          fontNow.querySelector('.th-font-change').focus();
        } catch (err) { said.textContent = failure(err); go.disabled = false; }
      }));
      go.disabled = true;
      headingRow.querySelector('[aria-checked="true"]').focus();
    }
    const draw = (state) => {
      const { themes, active } = state;
      drawFonts(state);
      cards.textContent = '';
      for (const t of themes) {
        const card = cards.appendChild(el('div', 'th-card' + (t.id === active ? ' active' : '')));
        card.dataset.theme = t.id;
        const swatch = card.appendChild(el('div', 'th-swatch'));
        swatch.setAttribute('aria-hidden', 'true');
        swatch.style.background = t.swatch[0];
        const ink = swatch.appendChild(el('span', 'th-ink', 'Aa'));
        ink.style.color = t.swatch[1];
        swatch.appendChild(el('span', 'th-accent')).style.background = t.swatch[2];
        const words = card.appendChild(el('div', 'th-words'));
        const name = words.appendChild(el('h4', '', t.name));
        if (t.id === active) name.appendChild(el('span', 'gs-badge th-badge', 'Active'));
        words.appendChild(el('p', 'sa-hint', t.description));
        const row = words.appendChild(el('div', 'sa-actions'));
        if (t.id === active) continue;
        const tryIt = row.appendChild(el('a', 'gs-btn gs-btn--secondary th-try', 'Try it'));
        tryIt.href = '/api/gf-studio/site/theme/preview?theme=' + encodeURIComponent(t.id);
        tryIt.target = '_blank';
        tryIt.rel = 'noopener';
        tryIt.setAttribute('aria-label', `Try the ${t.name} theme`);
        const use = row.appendChild(button('gs-btn gs-btn--primary th-use', 'Activate', async () => {
          if (!(await window.GoldfishDialog.confirm({ message: `Make ${t.name} the site’s theme?\n\nReaders see the whole site in it at once.`, action: 'Activate' }))) return;
          use.disabled = true;
          try { draw(await call('/api/gf-studio/site/theme', { theme: t.id })); said.textContent = `${t.name} is the site’s theme now.`; } catch (err) { said.textContent = failure(err); use.disabled = false; }
        }, `Activate the ${t.name} theme`));
      }
    };
    call('/api/gf-studio/site/theme').then(draw).catch((err) => { said.textContent = failure(err); });
  }

  window.GoldfishSiteBuilder = { home, theme };
})();
