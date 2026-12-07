/* Pieces shared by Site → Home page, the Publish panel and Site → General:
   a picture chooser, the Search & sharing fold (description, picture, hide from
   search engines, and how the page looks in Google and when its link is shared),
   and the Categories & tags fold. The title is never asked for: each page's own
   makes it (src/server/meta.ts). */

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
  const uid = () => Math.random().toString(36).slice(2, 8);
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
  // the Enter that confirms an IME composition (Hindi, Japanese, Chinese…) is not a submit; 229 covers Safari
  const composing = (e) => e.isComposing || e.keyCode === 229;
  async function call(path, body, type, method = 'POST') {
    const res = await fetch(path, body === undefined ? { credentials: 'same-origin' } : {
      method, credentials: 'same-origin', headers: { 'Content-Type': type || 'application/json' },
      body: type ? body : JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('You are signed out. Reload the page and sign in again.');
    if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
    return data.result;
  }

  // A picture kept by the site (site_media): chosen, shown, taken away
  // (fallback and fallbackNote may be functions: what stands in can change while the form is open)
  function picture(host, { value, onChange, onError, fallback, fallbackNote }) {
    const box = host.appendChild(el('div', 'pm-picture'));
    let id = value || '';
    const now = (v) => (typeof v === 'function' ? v() : v);
    const draw = () => {
      box.textContent = '';
      const src = id ? '/media/' + id : now(fallback);
      if (src) {
        const fig = box.appendChild(el('figure', 'pm-picture-shown'));
        const img = fig.appendChild(el('img'));
        img.src = src;
        img.alt = id ? 'The picture as chosen' : 'The picture used when none is chosen';
        if (!id && now(fallbackNote)) fig.appendChild(el('figcaption', 'sa-hint', now(fallbackNote)));
      }
      const row = box.appendChild(el('div', 'sa-actions'));
      const pick = row.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm pm-pick', id ? 'Choose another…' : 'Choose a picture…', async () => {
        const [file] = await window.GoldfishBridge.pick('image/png,image/jpeg,image/webp', false);
        if (!file) return;
        pick.disabled = true;
        try {
          id = (await call('/api/gf-studio/site/media', file, file.type || 'application/octet-stream')).id;
          onChange(id);
          draw();
        } catch (err) {
          (onError || window.alert)(failure(err));
          pick.disabled = false;
        }
      }));
      if (id) row.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm pm-unpick', 'Remove picture', () => { id = ''; onChange(''); draw(); }));
    };
    draw();
    return { set: (v) => { id = v || ''; draw(); } };
  }

  /* ======================= SEARCH & SHARING ======================= */

  const GOOD_LENGTH = 155;
  const PREVIEWS = [['google', 'Google'], ['whatsapp', 'WhatsApp'], ['linkedin', 'LinkedIn'], ['x', 'X']];

  // values: { description, image, imageAlt, noindex, blockAi }; page(): { title, path, fallbackDescription, fallbackDescriptionNote, … }
  function seo(host, { values, onChange, page, onError, site, what = 'page' }) {
    const box = host.appendChild(el('div', 'pm-seo'));
    const changed = () => { onChange(values); previews(); };
    const id = 'pm-' + uid();

    // the summary speaks for the page unless other words are asked for (unticking forgets them)
    const own = box.appendChild(el('label', 'pm-check pm-own'));
    const ownBox = own.appendChild(el('input'));
    ownBox.type = 'checkbox';
    ownBox.checked = !!(values.description || '').trim();
    own.appendChild(el('span', '', 'Use different words for search results and shared links'));
    const ownHint = box.appendChild(el('span', 'sa-hint pm-check-hint'));
    const desc = box.appendChild(el('div', 'sa-field pm-field'));
    const descName = desc.appendChild(el('label', 'sa-field-name', 'Description'));
    descName.htmlFor = id + '-desc';
    const area = desc.appendChild(el('textarea'));
    area.id = id + '-desc';
    area.rows = 3;
    area.maxLength = 300;
    area.value = values.description || '';
    const count = desc.appendChild(el('span', 'pm-count'));
    const hint = desc.appendChild(el('span', 'sa-hint'));
    let kept = area.value;
    const counted = () => {
      const n = area.value.trim().length;
      count.textContent = `${n} / ${GOOD_LENGTH}`;
      count.classList.toggle('over', n > GOOD_LENGTH);
      hint.textContent = n > GOOD_LENGTH ? 'Google shows about 155 characters; the rest is cut off.' : '';
      desc.hidden = !ownBox.checked;
      const p = page();
      ownHint.textContent = `Left as it is, they use ${p.fallbackDescriptionNote || 'the site’s description'}.`;
      ownHint.hidden = ownBox.checked;
    };
    area.addEventListener('input', () => { values.description = area.value; kept = area.value; counted(); changed(); });
    ownBox.addEventListener('change', () => {
      values.description = ownBox.checked ? kept : '';
      area.value = ownBox.checked ? kept : area.value;
      counted();
      changed();
      if (ownBox.checked) area.focus();
    });
    counted();

    const pic = box.appendChild(el('div', 'sa-field pm-field'));
    pic.appendChild(el('span', 'sa-field-name', 'Picture for shared links'));
    const shown = picture(pic, {
      value: values.image, onError, fallback: () => page().fallbackImage, fallbackNote: () => page().fallbackImageNote,
      onChange: (v) => { values.image = v; altBox.hidden = !v; changed(); }
    });
    pic.appendChild(el('span', 'sa-hint', 'Shown when the link is shared. Best at 1200 × 630; it is cropped to fit. PNG, JPEG or WebP, 5 MB at most.'));
    const altBox = box.appendChild(el('div', 'sa-field pm-field'));
    const altName = altBox.appendChild(el('label', 'sa-field-name', 'What the picture shows'));
    altName.htmlFor = id + '-alt';
    const alt = altBox.appendChild(el('input'));
    alt.id = id + '-alt';
    alt.type = 'text';
    alt.maxLength = 200;
    alt.value = values.imageAlt || '';
    alt.addEventListener('input', () => { values.imageAlt = alt.value; changed(); });
    altBox.appendChild(el('span', 'sa-hint', 'A few words, for people who cannot see it.'));
    altBox.hidden = !values.image;

    const toggle = (key, label, hint) => {
      const inputId = id + '-' + key;
      const { input } = window.GoldfishPlatform.switchField(box, inputId, key, label, hint);
      input.checked = !!values[key];
      input.addEventListener('change', () => { values[key] = input.checked; changed(); });
    };
    if (!site.blockAi) toggle('blockAi', `Block AI crawlers from this ${what}`,
      `When on, robots.txt asks AI crawlers not to access this ${what}${what === 'book' ? ' or its chapters' : ''}. Crawlers can ignore this request; shared feeds and listings may still include its content.`);
    if (!site.noindex) toggle('noindex', `Block this ${what} from search results`,
      `When on, search engines are asked not to list this ${what}. They can ignore this request; readers can still open it and follow it in a feed.`);

    const previews = preview(box, () => {
      const p = page();
      return {
        title: p.title, path: p.path,
        description: (values.description || '').trim() || p.fallbackDescription || '',
        image: values.image ? '/media/' + values.image : p.fallbackImage,
        hidden: values.noindex || p.siteHidden
      };
    });
    let standIn = page().fallbackImage;
    return {
      refresh: () => {
        counted();
        previews();
        const next = page().fallbackImage;
        if (!values.image && next !== standIn) shown.set('');
        standIn = next;
      }
    };
  }

  // How a page looks in Google's results, and as a shared link: look() says { title, path, description, image, hidden }.
  // Returns a function that draws it again.
  function preview(host, look) {
    const box = host.appendChild(el('div', 'pm-previews'));
    // focusgroup gives the tabs their roles and arrow keys (studio/platform.js polyfills it where missing);
    // the tabs are made once, so focus stays on the one pressed, and selection follows focus
    const tabs = box.appendChild(el('div', 'gs-tabs pm-preview-tabs'));
    tabs.setAttribute('focusgroup', 'tablist nomemory');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Preview');
    const stage = box.appendChild(el('div', 'pm-preview'));
    stage.setAttribute('role', 'tabpanel');
    stage.tabIndex = 0;
    const tabId = 'pm-pv-' + uid();
    let shown = 'google';
    const tabFor = new Map();
    for (const [key, name] of PREVIEWS) {
      const t = tabs.appendChild(button('gs-tab pm-preview-tab', name, () => choose(key)));
      t.id = `${tabId}-${key}`;
      t.setAttribute('role', 'tab');
      tabFor.set(key, t);
    }
    tabs.addEventListener('focusin', (e) => {
      const key = [...tabFor].find(([, t]) => t === e.target);
      if (key && key[0] !== shown) choose(key[0]);
    });
    function choose(key) {
      shown = key;
      draw();
    }
    const draw = () => {
      for (const [key, t] of tabFor) {
        t.setAttribute('aria-selected', String(key === shown));
        t.toggleAttribute('focusgroupstart', key === shown);
      }
      stage.setAttribute('aria-labelledby', tabFor.get(shown).id);
      const { title, path, description, image, hidden } = look();
      const host = location.host;
      stage.textContent = '';
      stage.dataset.kind = shown;
      if (shown === 'google') {
        const g = stage.appendChild(el('div', 'pv-google'));
        g.appendChild(el('span', 'pv-url', host + (path === '/' ? '' : ' › ' + path.split('/').filter(Boolean).join(' › '))));
        g.appendChild(el('span', 'pv-title', clip(title, 60)));
        g.appendChild(el('span', 'pv-desc', clip(description, GOOD_LENGTH)));
        if (hidden) stage.appendChild(el('p', 'sa-hint pv-hidden', 'Search engines are asked not to show this in their results.'));
        return;
      }
      const card = stage.appendChild(el('div', 'pv-card pv-' + shown));
      if (image) card.appendChild(el('div', 'pv-image')).style.backgroundImage = `url("${image}")`;
      const words = card.appendChild(el('div', 'pv-words'));
      if (shown === 'x') {
        words.appendChild(el('span', 'pv-host', 'From ' + host));
        words.appendChild(el('span', 'pv-title', clip(title, 70)));
      } else if (shown === 'linkedin') {
        words.appendChild(el('span', 'pv-title', clip(title, 90)));
        words.appendChild(el('span', 'pv-host', host));
      } else {
        words.appendChild(el('span', 'pv-title', clip(title, 70)));
        words.appendChild(el('span', 'pv-desc', clip(description, 90)));
        words.appendChild(el('span', 'pv-host', host));
      }
    };
    draw();
    return draw;
  }

  /* ======================= CATEGORIES & TAGS ======================= */

  // tree: [{ id, name, parentId, depth }] in order; chosen: { categories: [ids], tags: [names] }
  function terms(host, { tree, tags, chosen, onChange, onTree }) {
    const box = host.appendChild(el('div', 'pm-terms'));
    const id = 'pm-' + uid();

    const cats = box.appendChild(el('fieldset', 'pm-cats'));
    cats.appendChild(el('legend', 'sa-field-name', 'Categories'));
    const list = cats.appendChild(el('ul', 'pm-tree'));
    const drawTree = () => {
      list.textContent = '';
      if (!tree.length) list.appendChild(el('li', 'sa-hint', 'No categories yet.'));
      for (const c of tree) {
        const li = list.appendChild(el('li'));
        li.style.setProperty('--depth', c.depth);
        const label = li.appendChild(el('label', 'pm-check'));
        const tick = label.appendChild(el('input'));
        tick.type = 'checkbox';
        tick.value = c.id;
        tick.checked = chosen.categories.includes(c.id);
        tick.addEventListener('change', () => {
          chosen.categories = tick.checked ? [...chosen.categories, c.id] : chosen.categories.filter((x) => x !== c.id);
          onChange(chosen);
        });
        label.appendChild(el('span', '', c.name));
      }
    };
    drawTree();

    const addRow = cats.appendChild(el('div', 'pm-add-cat'));
    const opener = addRow.appendChild(button(
      'gs-link gs-i gs-i-plus pm-add-open',
      'Add a category',
      () => addCategory()
    ));
    opener.setAttribute('aria-haspopup', 'dialog');
    const manage = addRow.appendChild(button('gs-link pm-manage-open', 'Manage', () => manageCategories()));
    manage.setAttribute('aria-haspopup', 'dialog');
    const said = cats.appendChild(el('span', 'sa-hint pm-add-said'));
    said.setAttribute('role', 'status');

    // a small dialog: a name, and where it goes in the tree
    function addCategory() {
      const modal = window.GoldfishDialog.open({ cls: 'pm-cat-modal' });
      window.GoldfishDialog.title(modal, modal.appendChild(el('h2', '', 'Add a category')));
      const form = modal.appendChild(el('div', 'pm-add-form'));
      const nameLabel = form.appendChild(el('label', 'sa-field-name', 'Name'));
      nameLabel.htmlFor = id + '-cat';
      const name = form.appendChild(el('input'));
      name.id = id + '-cat';
      name.type = 'text';
      name.maxLength = 80;
      const parentLabel = form.appendChild(el('label', 'sa-field-name', 'Under'));
      parentLabel.htmlFor = id + '-parent';
      const parent = form.appendChild(el('select'));
      parent.id = id + '-parent';
      parent.appendChild(el('option', '', '— None —')).value = '';
      for (const c of tree) parent.appendChild(el('option', '', '\u2003'.repeat(c.depth) + c.name)).value = c.id;
      const problem = form.appendChild(el('p', 'pm-add-problem'));
      problem.setAttribute('role', 'alert');
      const row = modal.appendChild(el('div', 'sf-actions'));
      const close = () => modal.close();
      row.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel', close));
      const go = row.appendChild(button('gs-btn gs-btn--primary pm-add-go', 'Add', async () => {
        if (!name.value.trim()) { problem.textContent = 'A category needs a name.'; name.focus(); return; }
        go.disabled = true;
        try {
          const made = await call('/api/gf-studio/site/categories', { name: name.value, parent: parent.value || null });
          tree = made.categories;
          chosen.categories = [...chosen.categories, made.created.id];
          if (onTree) onTree(tree);
          onChange(chosen);
          drawTree();
          close();
          said.textContent = `“${made.created.name}” added, and ticked.`;
        } catch (err) { problem.textContent = failure(err); go.disabled = false; }
      }));
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); go.click(); } });
      name.focus();
    }

    function manageCategories() {
      const original = tree.map(({ id, name, parentId, position }) => ({ id, name, parentId, position }));
      let draft = tree.map((c) => ({ ...c }));
      const snapshot = () => JSON.stringify(draft.map(({ id, name, parentId }) => ({ id, name, parentId })));
      const initial = snapshot();
      const modal = window.GoldfishDialog.open({ cls: 'pm-manage-modal', closedby: 'none' });
      const header = modal.appendChild(el('header', 'pm-manage-header'));
      window.GoldfishDialog.title(modal, header.appendChild(el('h2', '', 'Manage categories')));
      header.appendChild(el('p', 'gs-hint', 'Drag to reorder. Open a category to see its children.'));
      const scroll = modal.appendChild(el('div', 'pm-manage-scroll'));
      const empty = scroll.appendChild(el('p', 'gs-empty', 'No categories yet. Add a category from the publish panel.'));
      const items = scroll.appendChild(el('ul', 'pm-manage-list'));
      items.setAttribute('aria-label', 'Categories');
      const status = modal.appendChild(el('p', 'sa-hint pm-manage-status'));
      status.setAttribute('role', 'status');
      const problem = modal.appendChild(el('p', 'pm-add-problem'));
      problem.setAttribute('role', 'alert');
      const foot = modal.appendChild(el('div', 'gs-dialog-foot'));
      let saving = false;
      let closing = false;
      let action = null;
      let drag = null;
      let frame = 0;
      let announceTimer;
      const lifetime = new AbortController();
      const rows = new Map();
      const expanded = new Set();
      const dirty = () => snapshot() !== initial || (action && action.kind === 'edit' &&
        (action.name.value !== action.category.name || action.parent.value !== String(action.category.parentId ?? '')));
      const announce = (message) => {
        clearTimeout(announceTimer);
        status.textContent = '';
        announceTimer = setTimeout(() => { status.textContent = message; }, 500);
      };
      const close = async () => {
        if (saving || closing) return;
        if (drag) { finishDrag(false); return; }
        if (dirty()) {
          closing = true;
          const discard = await window.GoldfishDialog.confirm({
            message: 'Discard category changes?\n\nYour changes in this window will not be saved.',
            action: 'Discard changes', danger: true
          });
          closing = false;
          if (!discard) return;
        }
        modal.close();
      };
      modal.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
      modal.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const hint = modal.querySelector('.pm-manage-tip:popover-open');
        if (hint) { e.preventDefault(); hint.hidePopover(); }
        else if (drag) { e.preventDefault(); finishDrag(false); }
      });
      foot.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel', close));
      const save = foot.appendChild(button('gs-btn gs-btn--primary', 'Save changes', async () => {
        if (action || saving || drag) return;
        saving = true;
        refreshControls();
        problem.textContent = '';
        try {
          const next = await call('/api/gf-studio/site/categories', {
            original, categories: draft.map(({ id, name, parentId }) => ({ id, name, parentId }))
          }, undefined, 'PUT');
          const ids = new Set(next.map((c) => c.id));
          const removed = tree.filter((c) => !ids.has(c.id)).map((c) => c.id);
          tree = next;
          chosen.categories = chosen.categories.filter((id) => ids.has(id));
          if (onTree) onTree(tree, removed);
          onChange(chosen);
          drawTree();
          modal.close();
          said.textContent = 'Categories saved.';
        } catch (err) {
          problem.textContent = failure(err);
          saving = false;
          refreshControls();
        }
      }));
      const descendants = (id) => {
        const found = new Set([id]);
        for (const c of draft) if (found.has(c.parentId)) found.add(c.id);
        return found;
      };
      const endOf = (index) => {
        const depth = draft[index].depth;
        let end = index + 1;
        while (end < draft.length && draft[end].depth > depth) end++;
        return end;
      };
      const siblingList = (c) => draft.filter((item) => item.parentId === c.parentId);
      const conflict = (list) => {
        for (const c of list) {
          if (list.some((other) => other.id !== c.id && other.parentId === c.parentId &&
            (other.name.toLowerCase() === c.name.toLowerCase() || other.slug === c.slug))) {
            return `“${c.name}” conflicts with another category there. Move or rename one first.`;
          }
        }
        return '';
      };
      const icon = (host, symbol, label, click) => {
        const wrap = host.appendChild(el('span', 'pm-manage-tool'));
        const control = wrap.appendChild(button(`gs-icon-btn gs-i gs-i-${symbol}`, '', click, label));
        const hint = wrap.appendChild(el('span', 'pm-manage-tip', label));
        hint.id = 'pm-hint-' + uid();
        hint.setAttribute('popover', 'hint');
        control.setAttribute('interestfor', hint.id);
        const anchor = '--pm-hint-' + hint.id;
        control.style.setProperty('anchor-name', anchor);
        hint.style.setProperty('position-anchor', anchor);
        hint.addEventListener('beforetoggle', (e) => {
          if (e.newState === 'open') window.GoldfishPlatform.anchor({ excludeInlineStyles: false }).catch((err) => { problem.textContent = failure(err); });
        });
        return control;
      };
      const changeIcon = (control, symbol, label) => {
        const hint = control.nextElementSibling;
        if (hint.matches(':popover-open')) hint.hidePopover();
        control.className = `gs-icon-btn gs-i gs-i-${symbol}`;
        control.setAttribute('aria-label', label);
        hint.textContent = label;
      };
      const refreshControls = () => {
        save.disabled = saving || !!action || !!drag || snapshot() === initial;
        save.textContent = saving ? 'Saving…' : 'Save changes';
        modal.setAttribute('aria-busy', String(saving));
        foot.querySelector('.gs-btn--tertiary').disabled = saving;
        for (const c of draft) {
          const r = rows.get(c.id);
          const siblings = siblingList(c);
          const blocked = saving || !!action || !!drag;
          r.grip.disabled = blocked && (!drag || drag.category !== c);
          r.up.disabled = blocked || siblings[0] === c;
          r.down.disabled = blocked || siblings[siblings.length - 1] === c;
          r.toggle.disabled = saving || !!drag || (action && descendants(c.id).has(action.category.id));
          r.edit.disabled = saving || !!drag || (!!action && action.category !== c) ||
            (action && action.category === c && action.kind === 'delete' && performance.now() < action.readyAt);
          r.remove.disabled = saving || !!drag || (!!action && action.category !== c);
        }
        if (action) for (const input of action.body.querySelectorAll('input, select')) input.disabled = saving;
      };
      const move = (c, target, after, focus) => {
        const previous = new Map(siblingList(c).map((item) => [item.id, rows.get(item.id).card.getBoundingClientRect().top]));
        const from = draft.indexOf(c);
        const block = draft.splice(from, endOf(from) - from);
        const index = draft.indexOf(target);
        draft.splice(after ? endOf(index) : index, 0, ...block);
        draw(focus);
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          for (const item of siblingList(c)) {
            const card = rows.get(item.id).card;
            const offset = previous.get(item.id) - card.getBoundingClientRect().top;
            if (offset) card.animate([{ translate: `0 ${offset}px` }, { translate: '0 0' }], {
              duration: parseFloat(getComputedStyle(modal).getPropertyValue('--gs-base')), easing: 'ease-out'
            });
          }
        }
        announce(`Moved ${c.name} to position ${siblingList(c).indexOf(c) + 1} of ${siblingList(c).length}.`);
      };
      const endAction = (focus) => {
        const r = rows.get(action.category.id);
        clearTimeout(action.timer);
        action.body.remove();
        r.card.classList.remove('editing', 'deleting');
        r.remove.removeAttribute('aria-describedby');
        action = null;
        draw(focus);
      };
      const applyAction = () => {
        if (!action) return;
        const { category: c, kind, name, parent, error } = action;
        if (kind === 'delete' && performance.now() < action.readyAt) return;
        let next;
        if (kind === 'edit') {
          const normalized = name.value.replace(/\s+/g, ' ').trim();
          if (!normalized || normalized.length > 80) {
            error.textContent = normalized ? 'Use at most 80 characters.' : 'A category needs a name.';
            name.setAttribute('aria-invalid', 'true');
            name.focus();
            return;
          }
          next = draft.map((item) => item === c ? { ...item, name: normalized, parentId: parent.value ? Number(parent.value) : null } : item);
        } else {
          next = draft.filter((item) => item !== c).map((item) => item.parentId === c.id ? { ...item, parentId: c.parentId } : item);
        }
        const message = conflict(next);
        if (message) { error.textContent = message; return; }
        if (kind === 'edit') {
          const updated = next.find((item) => item.id === c.id);
          const changedParent = updated.parentId !== c.parentId;
          c.name = updated.name;
          if (changedParent) {
            const from = draft.indexOf(c);
            const block = draft.splice(from, endOf(from) - from);
            c.parentId = updated.parentId;
            const target = draft.findIndex((item) => item.id === c.parentId);
            draft.splice(target < 0 ? draft.length : endOf(target), 0, ...block);
            let ancestor = c.parentId;
            while (ancestor !== null) {
              expanded.add(ancestor);
              ancestor = draft.find((item) => item.id === ancestor).parentId;
            }
          }
          endAction(rows.get(c.id).edit);
          announce(`Changes to ${c.name} applied. Save changes to keep them.`);
        } else {
          for (const child of draft) if (child.parentId === c.id) child.parentId = c.parentId;
          draft = draft.filter((item) => item !== c);
          endAction(save);
          announce(`“${c.name}” marked for deletion. Save changes to keep it.`);
        }
      };
      const startAction = (c, kind) => {
        if (action || saving || drag) return;
        const r = rows.get(c.id);
        const body = el('div', 'pm-manage-form');
        r.card.insertBefore(body, r.children);
        const error = body.appendChild(el('p', 'gs-error'));
        error.setAttribute('role', 'alert');
        action = { category: c, kind, body, error, readyAt: performance.now() + 500 };
        r.card.classList.add(kind === 'edit' ? 'editing' : 'deleting');
        if (kind === 'edit') {
          const field = (label, tag) => {
            const wrap = body.insertBefore(el('div', 'pm-field'), error);
            const text = wrap.appendChild(el('label', 'gs-label', label));
            const input = wrap.appendChild(el(tag));
            input.id = 'pm-edit-' + uid();
            text.htmlFor = input.id;
            return input;
          };
          action.name = field('Name', 'input');
          action.name.value = c.name;
          action.name.maxLength = 80;
          action.parent = field('Under', 'select');
          action.parent.appendChild(el('option', '', 'Top level')).value = '';
          const excluded = descendants(c.id);
          for (const option of draft) if (!excluded.has(option.id)) {
            action.parent.appendChild(el('option', '', '\u2003'.repeat(option.depth) + option.name)).value = option.id;
          }
          action.parent.value = String(c.parentId ?? '');
          action.name.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !composing(e)) { e.preventDefault(); applyAction(); }
          });
          changeIcon(r.edit, 'check', `Apply changes to ${c.name}`);
          changeIcon(r.remove, 'close', `Cancel editing ${c.name}`);
          action.name.focus();
        } else {
          const explanation = body.insertBefore(el('p', 'gs-hint',
            'Delete this category? Books and articles will be unlinked, not deleted. Its child categories move up one level when you save.'), error);
          explanation.id = 'pm-delete-' + uid();
          changeIcon(r.edit, 'check', `Confirm delete ${c.name}`);
          changeIcon(r.remove, 'close', `Cancel deletion of ${c.name}`);
          r.remove.setAttribute('aria-describedby', explanation.id);
          r.remove.focus();
          const current = action;
          action.timer = setTimeout(() => { if (action === current) refreshControls(); }, 510);
        }
        refreshControls();
      };
      const draw = (focus) => {
        empty.hidden = draft.length > 0;
        for (const [id, r] of rows) if (!draft.some((c) => c.id === id)) { r.card.remove(); rows.delete(id); }
        const walk = (parent, container, depth) => {
          for (const c of draft.filter((item) => item.parentId === parent)) {
            c.depth = depth;
            let r = rows.get(c.id);
            if (!r) {
              const card = el('li', 'gs-card pm-manage-row');
              card.dataset.id = c.id;
              const head = card.appendChild(el('div', 'pm-manage-row-head'));
              const grip = icon(head, 'grip', `Drag ${c.name} to reorder`, () => {});
              grip.classList.add('pm-manage-grip');
              const toggle = head.appendChild(button('pm-manage-toggle', '', () => {
                if (expanded.has(c.id)) expanded.delete(c.id); else expanded.add(c.id);
                draw(toggle);
              }));
              const chevron = toggle.appendChild(el('span', 'gs-i gs-i-chevron'));
              chevron.setAttribute('aria-hidden', 'true');
              const text = toggle.appendChild(el('span', 'pm-manage-name'));
              const count = toggle.appendChild(el('span', 'pm-manage-count'));
              const children = card.appendChild(el('ul', 'pm-manage-children'));
              children.id = 'pm-children-' + uid();
              toggle.setAttribute('aria-controls', children.id);
              const shift = (by) => {
                if (action || drag || saving) return;
                const siblings = siblingList(c);
                const other = siblings[siblings.indexOf(c) + by];
                if (other) move(c, other, by > 0, by > 0 ? r.down : r.up);
              };
              const up = icon(head, 'up', `Move ${c.name} up`, () => shift(-1));
              const down = icon(head, 'down', `Move ${c.name} down`, () => shift(1));
              const edit = icon(head, 'edit', `Edit ${c.name}`, (e) => {
                if (e.detail > 1) return;
                if (action) applyAction(); else startAction(c, 'edit');
              });
              const remove = icon(head, 'trash', `Delete ${c.name}`, (e) => {
                if (e.detail > 1) {
                  if (action && action.category === c && action.kind === 'delete') r.remove.focus({ preventScroll: true });
                  return;
                }
                if (action) endAction(r.edit); else startAction(c, 'delete');
              });
              r = { card, head, grip, toggle, text, count, chevron, children, up, down, edit, remove };
              rows.set(c.id, r);
              grip.addEventListener('pointerdown', (e) => startDrag(e, c));
              grip.addEventListener('lostpointercapture', () => { if (drag && drag.category === c) finishDrag(false); });
            }
            r.text.textContent = c.name;
            const n = draft.filter((item) => item.parentId === c.id).length;
            r.count.textContent = n ? String(n) : '';
            r.chevron.style.visibility = n ? '' : 'hidden';
            r.toggle.setAttribute('aria-label', n ? `${c.name}, ${n} ${n === 1 ? 'child' : 'children'}` : c.name);
            r.toggle.setAttribute('aria-expanded', String(n > 0 && expanded.has(c.id)));
            r.children.hidden = !n || !expanded.has(c.id);
            r.children.setAttribute('aria-label', `Children of ${c.name}`);
            if (!action || action.category !== c) {
              changeIcon(r.edit, 'edit', `Edit ${c.name}`);
              changeIcon(r.remove, 'trash', `Delete ${c.name}`);
            }
            changeIcon(r.up, 'up', `Move ${c.name} up`);
            changeIcon(r.down, 'down', `Move ${c.name} down`);
            r.grip.setAttribute('aria-label', `Drag ${c.name} to reorder`);
            r.grip.nextElementSibling.textContent = `Drag ${c.name} to reorder`;
            if (r.card.parentNode === container && typeof container.moveBefore === 'function') container.moveBefore(r.card, null);
            else container.appendChild(r.card);
            walk(c.id, r.children, depth + 1);
          }
        };
        walk(null, items, 0);
        refreshControls();
        if (focus && focus.isConnected) {
          if (focus.disabled) {
            const r = rows.get(Number(focus.closest('.pm-manage-row')?.dataset.id));
            focus = r && (focus === r.up && !r.down.disabled ? r.down : focus === r.down && !r.up.disabled ? r.up : r.toggle);
          }
          if (!focus) return;
          focus.focus({ preventScroll: true });
          focus.closest('.pm-manage-row')?.scrollIntoView({ block: 'nearest' });
        }
      };
      const dropSpot = () => {
        const siblings = siblingList(drag.category);
        const bounds = scroll.getBoundingClientRect();
        const y = Math.max(bounds.top, Math.min(bounds.bottom, drag.y));
        const others = siblings.filter((c) => c !== drag.category);
        const next = others.find((c) => {
          const rect = rows.get(c.id).card.getBoundingClientRect();
          return y < rect.top + rect.height / 2;
        });
        drag.target = next || others[others.length - 1];
        drag.after = !next;
        if (!drag.target) return;
        const index = siblings.indexOf(drag.category);
        const target = siblings.indexOf(drag.target);
        const destination = target + (drag.after ? 1 : 0);
        const noop = destination === index || destination === index + 1;
        drag.changed = !noop;
        const rect = rows.get(drag.target.id).card.getBoundingClientRect();
        const container = rows.get(drag.category.id).card.parentElement;
        container.toggleAttribute('data-drop', !noop);
        container.style.setProperty('--drop-x', rect.left + 'px');
        container.style.setProperty('--drop-y', (drag.after ? rect.bottom : rect.top) + 'px');
        container.style.setProperty('--drop-w', rect.width + 'px');
      };
      const updateDrag = (time) => {
        if (!drag) return;
        const bounds = scroll.getBoundingClientRect();
        const zone = Math.min(rows.get(drag.category.id).head.offsetHeight, bounds.height / 3);
        const velocity = drag.y < bounds.top + zone ? -Math.min(1, (bounds.top + zone - drag.y) / zone)
          : drag.y > bounds.bottom - zone ? Math.min(1, (drag.y - bounds.bottom + zone) / zone) : 0;
        scroll.scrollTop += velocity * Math.min(32, time - drag.time) * 0.5;
        drag.time = time;
        rows.get(drag.category.id).card.style.translate = `0 ${drag.y - drag.startY + scroll.scrollTop - drag.scrollTop}px`;
        dropSpot();
        frame = requestAnimationFrame(updateDrag);
      };
      const startDrag = (e, c) => {
        if (e.button !== 0 || !e.isPrimary || saving || action || drag || siblingList(c).length < 2) return;
        e.preventDefault();
        const r = rows.get(c.id);
        drag = { category: c, pointer: e.pointerId, startY: e.clientY, y: e.clientY, scrollTop: scroll.scrollTop, time: performance.now() };
        r.grip.setPointerCapture(e.pointerId);
        r.grip.focus({ preventScroll: true });
        r.card.classList.add('dragging');
        modal.classList.add('pm-manage-dragging');
        for (const tip of modal.querySelectorAll('.pm-manage-tip:popover-open')) tip.hidePopover();
        refreshControls();
        frame = requestAnimationFrame(updateDrag);
      };
      const finishDrag = (commit) => {
        if (!drag) return;
        const moving = drag;
        const r = rows.get(moving.category.id);
        drag = null;
        cancelAnimationFrame(frame);
        for (const list of modal.querySelectorAll('[data-drop]')) list.removeAttribute('data-drop');
        const before = r.card.getBoundingClientRect();
        r.card.style.translate = '';
        r.card.classList.remove('dragging');
        modal.classList.remove('pm-manage-dragging');
        if (r.grip.hasPointerCapture(moving.pointer)) r.grip.releasePointerCapture(moving.pointer);
        if (commit && moving.target && moving.changed) move(moving.category, moving.target, moving.after, r.grip);
        else { refreshControls(); r.grip.focus({ preventScroll: true }); if (!commit) announce('Reordering cancelled.'); }
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          for (const animation of r.card.getAnimations()) animation.finish();
          const after = r.card.getBoundingClientRect();
          r.card.animate([{ translate: `0 ${before.top - after.top}px` }, { translate: '0 0' }], {
            duration: parseFloat(getComputedStyle(modal).getPropertyValue('--gs-base')), easing: 'ease-out'
          });
        }
      };
      document.addEventListener('pointermove', (e) => {
        if (drag && e.pointerId === drag.pointer) drag.y = e.clientY;
      }, { signal: lifetime.signal });
      document.addEventListener('pointerup', (e) => {
        if (drag && e.pointerId === drag.pointer) {
          drag.y = e.clientY;
          dropSpot();
          finishDrag(true);
        }
      }, { signal: lifetime.signal });
      document.addEventListener('pointercancel', (e) => {
        if (drag && e.pointerId === drag.pointer) finishDrag(false);
      }, { signal: lifetime.signal });
      modal.addEventListener('close', () => {
        finishDrag(false);
        lifetime.abort();
        clearTimeout(announceTimer);
        if (action) clearTimeout(action.timer);
      }, { once: true });
      window.GoldfishPlatform.tooltips().catch((err) => { problem.textContent = 'Tooltips could not load: ' + failure(err); });
      draw();
      (items.querySelector('.pm-manage-toggle') || foot.querySelector('button')).focus();
    }

    const tg = box.appendChild(el('div', 'sa-field pm-tags'));
    const tagName = tg.appendChild(el('label', 'sa-field-name', 'Tags'));
    tagName.htmlFor = id + '-tag';
    const chips = tg.appendChild(el('ul', 'pm-chips'));
    chips.setAttribute('aria-label', 'Tags chosen');
    const input = tg.appendChild(el('input'));
    input.id = id + '-tag';
    input.type = 'text';
    input.maxLength = 80;
    input.autocomplete = 'off';
    input.placeholder = 'Type a tag, then Enter';
    const known = tg.appendChild(el('datalist'));
    known.id = id + '-known';
    input.setAttribute('list', known.id);
    tg.appendChild(el('span', 'sa-hint', 'A comma or Enter adds it. Capitals do not matter: “Grief” and “grief” are one tag.'));
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const drawTags = () => {
      chips.textContent = '';
      for (const t of chosen.tags) {
        const li = chips.appendChild(el('li', 'gs-chip pm-chip'));
        li.appendChild(el('span', '', t));
        li.appendChild(button('gs-icon-btn gs-i gs-i-close pm-chip-x', '', () => {
          chosen.tags = chosen.tags.filter((x) => x !== t);
          onChange(chosen);
          drawTags();
          input.focus();
        }, `Remove the tag ${t}`));
      }
      known.textContent = '';
      for (const t of tags) if (!chosen.tags.some((x) => same(x, t.name))) known.appendChild(el('option')).value = t.name;
    };
    const take = () => {
      const parts = input.value.split(',').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
      let added = false;
      for (const p of parts) {
        if (chosen.tags.some((x) => same(x, p))) continue;
        // (one already on the site keeps its spelling)
        const found = tags.find((t) => same(t.name, p));
        chosen.tags = [...chosen.tags, found ? found.name : p.slice(0, 80)];
        added = true;
      }
      input.value = '';
      if (added) { onChange(chosen); drawTags(); }
    };
    input.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' && !composing(e)) || e.key === ',') { e.preventDefault(); take(); }
      else if (e.key === 'Backspace' && !input.value && chosen.tags.length) {
        chosen.tags = chosen.tags.slice(0, -1);
        onChange(chosen);
        drawTags();
      }
    });
    input.addEventListener('blur', take);
    drawTags();
  }

  window.GoldfishPageMeta = { picture, seo, terms, preview };
})();
