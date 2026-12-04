/* Goldfish Studio's editor header. NEO's template supplies the commands and
   their current state; the web product owns their arrangement and presentation. */

(() => {
  const IS_MAC = (navigator.platform || '').toLowerCase().includes('mac');
  // system roles with nothing to do in a tab; pasting is the browser's own (⌘V)
  const NO_ROLE = new Set(['about', 'services', 'hide', 'hideOthers', 'unhide', 'quit', 'close', 'minimize', 'zoom', 'front', 'paste', 'pasteAndMatchStyle', 'windowMenu']);
  const ROLE_KEYS = { undo: 'CmdOrCtrl+Z', redo: 'Shift+CmdOrCtrl+Z', cut: 'CmdOrCtrl+X', copy: 'CmdOrCtrl+C', selectAll: 'CmdOrCtrl+A' };
  // keys a browser keeps for itself, and the ones that stand in for them here
  const REMAPPED = { 'CmdOrCtrl+Shift+T': 'Alt+CmdOrCtrl+T' };

  let model = [];
  let keys = [];       // [{ accelerator, item }] the bar answers itself
  let openIndex = -1;
  let root = null;
  let bar = null;
  let groups = null;
  let overflow = null;
  let publish = null;
  let site = null;
  let live = null;
  let lastEditor = null;
  let lastRange = null;
  let hideTimer = null;
  let silent = false;   // focus moved by the bar itself, which is not a request to preview
  let away = false;     // the window is coming back into focus: the trigger it lands on does not reopen

  // ---------- NEO's template → what a tab can offer ----------
  function prune(items, hidden) {
    const out = [];
    for (const it of items) {
      if (it.visible === false || NO_ROLE.has(it.role) || (it.label && hidden.has(it.label))) continue;
      const submenu = Array.isArray(it.submenu) ? prune(it.submenu, hidden) : null;
      if (it.submenu && !submenu.length) continue;
      out.push({ ...it, submenu, accelerator: REMAPPED[it.accelerator] || it.accelerator || ROLE_KEYS[it.role] });
    }
    // no separator first, last, or beside another
    return out.filter((it, i) => it.type !== 'separator' || (i > 0 && i < out.length - 1 && out[i - 1].type !== 'separator'));
  }
  const tr = (text) => window.Studio.t(text);
  const separator = () => ({ type: 'separator' });
  const clean = (items) => items.filter((item, i) => item.type !== 'separator' ||
    (i > 0 && i < items.length - 1 && items[i - 1].type !== 'separator'));
  function productMenus(template, hidden) {
    const source = prune(template, hidden);
    const menu = (name) => source.find((item) => item.label === tr(name));
    const file = menu('File');
    const edit = menu('Edit');
    const format = menu('Format');
    const view = menu('View');
    const help = menu('Help');
    if (!file || !edit || !format || !view || !help) throw new Error('Editor menu template is missing a required menu');
    const named = (items, name) => items.find((item) => item.label === tr(name));
    const option = named(file.submenu, 'Options…') ||
      source.find((item) => item.role === 'appMenu')?.submenu.find((item) => item.label === tr('Options…'));
    if (!option) throw new Error('Editor menu template is missing Options');
    const formatView = new Set(['Larger Text', 'Smaller Text', 'Reset Text Size', 'Show Pages',
      'Two Pages Side by Side', 'Page Width', 'Typewriter Scrolling'].map(tr));
    const sizeAndLayout = format.submenu.filter((item) => formatView.has(item.label));
    const formatting = clean(format.submenu.filter((item) => !formatView.has(item.label)));
    const documentItems = clean(file.submenu.filter((item) => item !== option && item.label !== tr('Goals…'))
      .map((item) => item.label === tr('Import Chapters…') && window.Studio.editor.book()?.goldfish?.type === 'article'
        ? { ...item, enabled: false } : item));
    const more = clean([
      named(file.submenu, 'Goals…'), option, separator(),
      ...help.submenu.filter((item) => item.type !== 'separator'),
      separator(), { label: tr('Sign Out'), click: signOut }
    ].filter(Boolean));
    return [
      { label: tr('Document'), submenu: documentItems },
      { label: tr('Edit'), submenu: edit.submenu },
      { label: tr('Format'), submenu: formatting },
      { label: tr('View'), submenu: clean([...sizeAndLayout, separator(),
        ...view.submenu.filter((item) => item.label !== tr('Keyboard Shortcuts…'))]) },
      { label: tr('More'), submenu: more }
    ];
  }
  async function addFromZip() {
    const result = await window.GoldfishImportDialog.open({
      title: 'Import library backup',
      description: 'Add books, articles and shelves from a Goldfish library ZIP. Existing IDs are skipped; Trash and the website are not restored.',
      extensions: ['zip'],
      maxSize: 100 * 1024 * 1024,
      async submit([file]) {
        const res = await fetch('/api/gf-studio/library/import', { method: 'POST', credentials: 'same-origin', body: file });
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error((body && body.error) || 'The ZIP could not be read');
        return body.result;
      }
    });
    if (!result) return;
    window.Studio.editor.flush();
    const left = result.recordingsLeftOut;
    const audio = left ? `. ${left} ${left === 1 ? 'recording was' : 'recordings were'} left out because narration is off` : '';
    window.GoldfishBridge.say(`${result.added} items added${result.skipped ? `, ${result.skipped} not imported because their IDs already exist` : ''}${audio}`, left ? 6000 : 4000);
    setTimeout(() => location.reload(), left ? 4000 : 1200);
  }
  async function signOut() {
    window.Studio.editor.flush();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await fetch('/api/gf-studio/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    location.href = '/login';
  }

  // ---------- keys ----------
  function keyLabel(accelerator) {
    const parts = accelerator.replace('CmdOrCtrl-', 'CmdOrCtrl+').split('+');
    const key = parts.pop();
    const name = { Plus: '+', Minus: '−', Enter: IS_MAC ? '↩' : 'Enter' }[key] || key;
    if (!IS_MAC) return [...parts.map((p) => (p === 'CmdOrCtrl' ? 'Ctrl' : p)), name].join('+');
    return (parts.includes('Alt') ? '⌥' : '') + (parts.includes('Shift') ? '⇧' : '') + (parts.includes('CmdOrCtrl') ? '⌘' : '') + name;
  }
  function pressed(e, accelerator) {
    const parts = accelerator.replace('CmdOrCtrl-', 'CmdOrCtrl+').split('+');
    const key = parts.pop();
    const cmd = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (cmd !== parts.includes('CmdOrCtrl') || e.altKey !== parts.includes('Alt')) return false;
    // + sits on the = key, with or without Shift
    if (key === 'Plus') return e.key === '+' || e.key === '=';
    if (key === 'Minus') return e.key === '-' || e.key === '_';
    if (e.shiftKey !== parts.includes('Shift')) return false;
    // by position for letters and digits: Option on a Mac changes what the key types
    if (/^[A-Z]$/.test(key)) return e.code === 'Key' + key;
    if (/^[0-9]$/.test(key)) return e.code === 'Digit' + key;
    return e.key === key;
  }
  function collectKeys(items) {
    for (const it of items) {
      if (it.submenu) collectKeys(it.submenu);
      else if (it.accelerator && it.click && it.registerAccelerator !== false && it.enabled !== false) keys.push({ accelerator: it.accelerator, item: it });
    }
  }
  // NEO's own key handlers go first (they sit on the document); what they
  // leave alone, and a menu item claims, runs here
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const hit = keys.find((k) => pressed(e, k.accelerator));
    if (hit) {
      e.preventDefault();
      hit.item.click(hit.item, null, {});
      return;
    }
    // ⌘S is NEO's snapshot, never the browser's Save Page
    const cmd = IS_MAC ? e.metaKey : e.ctrlKey;
    if (cmd && !e.altKey && e.key.toLowerCase() === 's') e.preventDefault();
  });

  // ---------- what a role does ----------
  function runRole(role) {
    const key = (shift) => new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: IS_MAC, ctrlKey: !IS_MAC, shiftKey: shift, bubbles: true, cancelable: true });
    const target = document.activeElement || document.body;
    // ⌘Z is NEO's first (a capital, a dash, a moved chapter); what it leaves is the page's own undo
    if (role === 'undo') { if (target.dispatchEvent(key(false))) document.execCommand('undo'); }
    else if (role === 'redo') { if (target.dispatchEvent(key(true))) document.execCommand('redo'); }
    else document.execCommand(role);
  }
  function activate(item) {
    const editor = lastEditor;
    const range = lastRange;
    closeMenus();
    conceal();
    if (editor && editor.isConnected) {
      editor.focus({ preventScroll: true });
      if (range && range.startContainer.isConnected && range.endContainer.isConnected) {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    if (item.click) item.click(item, null, {});
    else if (item.role) runRole(item.role);
  }

  // ---------- drawing ----------
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const labelOf = (item) => String(item.label || '').replace(/&&/g, '&');

  function drop(items, sub) {
    const panel = el('div', 'nwm-drop' + (sub ? ' nwm-sub' : ''));
    panel.setAttribute('role', 'menu');
    for (const item of items) {
      if (item.type === 'separator') { panel.appendChild(el('div', 'nwm-sep')).setAttribute('role', 'separator'); continue; }
      const row = el('div', 'nwm-item');
      row.tabIndex = -1;
      const ticks = item.type === 'checkbox' || item.type === 'radio';
      row.setAttribute('role', item.type === 'checkbox' ? 'menuitemcheckbox' : item.type === 'radio' ? 'menuitemradio' : 'menuitem');
      if (ticks) row.setAttribute('aria-checked', item.checked ? 'true' : 'false');
      if (item.enabled === false) row.setAttribute('aria-disabled', 'true');
      row.appendChild(el('span', 'nwm-check', item.checked ? (item.type === 'radio' ? '•' : '✓') : '')).setAttribute('aria-hidden', 'true');
      row.appendChild(el('span', 'nwm-label', labelOf(item)));
      if (item.submenu) {
        row.setAttribute('aria-haspopup', 'true');
        row.setAttribute('aria-expanded', 'false');
        row.appendChild(el('span', 'nwm-arrow', '›')).setAttribute('aria-hidden', 'true');
      } else if (item.accelerator) {
        row.appendChild(el('span', 'nwm-key', keyLabel(item.accelerator)));
      } else if (item.external) {
        row.appendChild(el('span', 'gs-out gs-out--icon nwm-out nwm-key')).setAttribute('aria-hidden', 'true');
      }
      row.neoItem = item;
      panel.appendChild(row);
    }
    return panel;
  }
  function openSub(row) {
    for (const other of row.parentNode.querySelectorAll(':scope > .nwm-item.open')) {
      if (other !== row) {
        other.classList.remove('open');
        other.setAttribute('aria-expanded', 'false');
        const old = other.querySelector(':scope > .nwm-sub');
        if (old) old.remove();
      }
    }
    if (!row.neoItem.submenu || row.classList.contains('open') || row.getAttribute('aria-disabled')) return;
    row.classList.add('open');
    row.setAttribute('aria-expanded', 'true');
    const panel = drop(row.neoItem.submenu, true);
    // a compact header's submenus unfold in place, inside their menu
    show(panel, row, !root.classList.contains('compact'));
  }
  // in the top layer, clear of the header and anything else, and anchored to what opened it:
  // web-menu.css places it and turns it back from an edge it would run off
  function show(panel, source, layered = true) {
    if (layered) panel.setAttribute('popover', 'manual');
    source.appendChild(panel);
    if (!layered) return;
    panel.showPopover({ source });
    window.GoldfishPlatform?.anchor();
  }
  // a focus the bar makes for itself (closing, keys, rebuilding) is not a request to preview
  function quietly(node, options) {
    silent = true;
    try { node.focus(options); } finally { silent = false; }
  }
  const triggers = () => [...groups.children, overflow].map((top) => top.querySelector('.nwm-trigger'));
  // one Tab stop for the whole bar: it moves with the arrow keys
  function rove(i) {
    const target = topAt(i).querySelector('.nwm-trigger');
    for (const t of triggers()) t.tabIndex = t === target || t === overflow.firstChild ? 0 : -1;
  }
  function closeMenus() {
    openIndex = -1;
    if (!bar) return;
    for (const top of bar.querySelectorAll('.nwm-top')) {
      top.classList.remove('open');
      top.querySelector('.nwm-trigger').setAttribute('aria-expanded', 'false');
      const panel = top.querySelector(':scope > .nwm-drop');
      if (panel) panel.remove();
    }
  }
  const topAt = (i) => i === model.length ? overflow : groups.children[i];
  function openMenu(i) {
    closeMenus();
    if (document.querySelector('#editor-view').hidden) return;
    const top = topAt(i);
    if (!top) return;
    openIndex = i;
    top.classList.add('open');
    top.querySelector('.nwm-trigger').setAttribute('aria-expanded', 'true');
    const trigger = top.querySelector('.nwm-trigger');
    const panel = drop(i === model.length ? [...model, ...siteItems()] : model[i].submenu, false);
    panel.setAttribute('aria-labelledby', trigger.id);
    show(panel, top);
    reveal();
  }
  function reveal() {
    clearTimeout(hideTimer);
    if (root) root.classList.add('show');
  }
  function conceal() {
    clearTimeout(hideTimer);
    if (root && openIndex < 0 && !root.contains(document.activeElement)) root.classList.remove('show');
  }
  const concealSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(conceal, 500); };
  const indexOf = (trigger) => trigger.parentNode === overflow ? model.length : [...groups.children].indexOf(trigger.parentNode);

  function mount() {
    root = el('header');
    root.id = 'gs-menu';
    bar = root.appendChild(el('div', 'nwm-bar'));
    const library = document.querySelector('#back-to-shelf');
    library.querySelector('[data-i18n]').removeAttribute('data-i18n');
    library.querySelector('span:last-child').textContent = tr('Library');
    library.removeAttribute('data-i18n-label');
    library.removeAttribute('data-i18n-title');
    library.setAttribute('aria-label', tr('Library'));
    library.title = tr('Library');
    library.classList.add('gs-link', 'gs-link--quiet');
    const libraryIcon = library.querySelector('span:first-child');
    libraryIcon.textContent = '';
    libraryIcon.classList.add('gs-i');
    bar.appendChild(library);
    bar.appendChild(el('span', 'nwm-divider')).setAttribute('aria-hidden', 'true');
    groups = bar.appendChild(el('div', 'nwm-groups'));
    groups.setAttribute('role', 'menubar');
    groups.setAttribute('aria-label', tr('Editor menus'));
    overflow = bar.appendChild(el('div', 'nwm-top nwm-overflow'));
    const overflowButton = overflow.appendChild(el('button', 'nwm-trigger', tr('Menu')));
    overflowButton.id = 'nwm-trigger-menu';
    overflowButton.type = 'button';
    overflowButton.setAttribute('aria-haspopup', 'menu');
    overflowButton.setAttribute('aria-expanded', 'false');
    publish = bar.appendChild(el('button', 'gs-btn gs-btn--primary gs-btn--sm nwm-publish', tr('Publish…')));
    publish.type = 'button';
    publish.addEventListener('click', () => { closeMenus(); window.GoldfishPublish.open(); });
    // before Publish: the page as it is on the site, and the draft as it would be
    site = bar.insertBefore(el('div', 'nwm-site'), publish);
    live = site.appendChild(el('a', 'gs-link gs-link--quiet nwm-live'));
    live.target = '_blank';
    live.rel = 'noopener';
    live.hidden = true;
    live.appendChild(el('span', '', tr('View on site')));
    live.appendChild(el('span', 'gs-out gs-out--icon nwm-out')).setAttribute('aria-hidden', 'true');
    live.addEventListener('click', syncSite);
    const preview = site.appendChild(el('button', 'gs-btn gs-btn--secondary gs-btn--sm nwm-preview', tr('Preview')));
    preview.type = 'button';
    preview.addEventListener('click', () => { closeMenus(); window.GoldfishPublish.preview(); });
    window.addEventListener('goldfish-status', syncSite);
    document.addEventListener('selectionchange', () => {
      const active = document.activeElement;
      const selection = window.getSelection();
      if (active && active.isContentEditable && document.querySelector('#editor-view').contains(active) && selection.rangeCount) {
        lastEditor = active;
        lastRange = selection.getRangeAt(0).cloneRange();
        // (the live link follows the chapter in hand)
        syncSite();
      }
    });
    // Pointer actions retain the editor's selection; keyboard users can focus controls.
    root.addEventListener('mousedown', (e) => {
      if (e.target.closest('.nwm-trigger, .nwm-item, .nwm-live, .nwm-preview')) e.preventDefault();
    });
    root.addEventListener('click', (e) => {
      const row = e.target.closest('.nwm-item');
      if (row && root.contains(row)) {
        e.stopPropagation();
        if (row.getAttribute('aria-disabled')) return;
        if (row.neoItem.submenu) openSub(row); else activate(row.neoItem);
        return;
      }
      const trigger = e.target.closest('.nwm-trigger');
      if (trigger) {
        const i = indexOf(trigger);
        if (openIndex === i) closeMenus(); else openMenu(i);
      }
    });
    root.addEventListener('mouseover', (e) => {
      const row = e.target.closest('.nwm-item');
      if (row && root.contains(row)) {
        for (const lit of root.querySelectorAll('.nwm-item.lit')) lit.classList.remove('lit');
        row.classList.add('lit');
        openSub(row);
        return;
      }
      // as in a desktop menu bar: with nothing open, pointing at a title only lights it; once
      // a menu is open, pointing at another title switches to it, and the focus goes along
      const trigger = e.target.closest('.nwm-trigger');
      if (trigger && openIndex >= 0) {
        const i = indexOf(trigger);
        if (i !== openIndex) {
          openMenu(i);
          if (root.contains(document.activeElement)) { rove(i); quietly(trigger, { focusVisible: false, preventScroll: true }); }
        }
      }
    });
    root.addEventListener('mouseenter', () => { syncSite(); reveal(); });
    root.addEventListener('mouseleave', () => { if (openIndex < 0) concealSoon(); });
    root.addEventListener('focusin', (e) => {
      syncSite();
      reveal();
      // a title the keyboard lands on shows its menu, without going into it
      const trigger = e.target.closest('.nwm-trigger');
      if (!trigger || silent || away) return;
      const i = indexOf(trigger);
      if (i !== openIndex && !(e.relatedTarget && topAt(i).contains(e.relatedTarget))) { rove(i); openMenu(i); }
    });
    // a menu only shown, not gone into, closes as the focus leaves its title for the page
    root.addEventListener('focusout', (e) => {
      if (openIndex >= 0 && !root.contains(e.relatedTarget) && e.relatedTarget) closeMenus();
    });
    root.addEventListener('focusout', concealSoon);
    document.body.appendChild(root);
    const tab = el('button', '', '⋯');
    tab.id = 'gs-menu-tab';
    tab.type = 'button';
    tab.setAttribute('aria-label', tr('Show editor menu'));
    tab.addEventListener('click', () => {
      reveal();
      quietly(root.classList.contains('compact') ? overflow.querySelector('button') : library);
    });
    document.body.appendChild(tab);

    document.addEventListener('mousemove', (e) => {
      if (e.clientY <= 4) reveal();
      else if (openIndex < 0 && root.classList.contains('show') && e.clientY > 64) concealSoon();
    });
    document.addEventListener('mousedown', (e) => { if (openIndex >= 0 && !root.contains(e.target)) { closeMenus(); conceal(); } });
    window.addEventListener('blur', () => { away = true; closeMenus(); conceal(); });
    window.addEventListener('focus', () => setTimeout(() => { away = false; }));
    window.addEventListener('keydown', menuKeys, true);
    window.addEventListener('keyup', altKey, true);
    new ResizeObserver(fitHeader).observe(root);
  }

  // the live link follows the book's standing on the site, and the chapter in hand
  function syncSite() {
    if (!live) return;
    const path = window.GoldfishPublish && window.GoldfishPublish.livePath();
    if (path) live.href = path;
    if (live.hidden === !path) return;
    live.hidden = !path;
    fitHeader();
  }
  // a compact header has no room for them: they wait in its menu instead
  function siteItems() {
    const P = window.GoldfishPublish;
    if (!P) return [];
    const path = P.livePath();
    return [
      separator(),
      ...(path ? [{ label: tr('View on site'), external: true, click: () => window.open(path, '_blank', 'noopener') }] : []),
      { label: tr('Preview'), click: () => P.preview() },
    ];
  }

  function fitHeader() {
    if (!root || !root.isConnected) return;
    const wasCompact = root.classList.contains('compact');
    root.classList.remove('compact');
    const needed = [...groups.children].reduce((sum, top) => sum + top.getBoundingClientRect().width, 0) +
      bar.querySelector('#back-to-shelf').getBoundingClientRect().width + site.getBoundingClientRect().width +
      bar.querySelector('.nwm-divider').getBoundingClientRect().width + publish.getBoundingClientRect().width + 40;
    root.classList.toggle('compact', needed > root.clientWidth);
    if (wasCompact !== root.classList.contains('compact') && openIndex >= 0) {
      const hadFocus = root.contains(document.activeElement);
      closeMenus();
      if (hadFocus) quietly((root.classList.contains('compact') ? overflow : groups.firstElementChild).querySelector('.nwm-trigger'));
    }
  }

  function menuKeys(e) {
    altAlone = e.key === 'Alt' && !e.repeat;
    if (openIndex < 0) {
      const trigger = e.target.closest && e.target.closest('.nwm-trigger');
      if (trigger && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        const top = trigger.parentNode;
        openMenu(indexOf(trigger));
        const rows = [...top.querySelectorAll(':scope > .nwm-drop > .nwm-item:not([aria-disabled])')];
        (e.key === 'ArrowUp' || e.key === 'End' ? rows[rows.length - 1] : rows[0])?.focus();
        e.preventDefault();
        e.stopPropagation();
      } else if (trigger && trigger.parentNode !== overflow && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const i = (indexOf(trigger) + (e.key === 'ArrowRight' ? 1 : -1) + model.length) % model.length;
        rove(i);
        topAt(i).querySelector('.nwm-trigger').focus({ preventScroll: true });
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    const panels = root.querySelectorAll('.nwm-drop');
    const panel = panels[panels.length - 1];
    const rows = [...panel.querySelectorAll(':scope > .nwm-item:not([aria-disabled])')];
    const at = rows.indexOf(document.activeElement);
    const onTrigger = document.activeElement === topAt(openIndex).querySelector('.nwm-trigger');
    // Left and Right only ever show the next menu, from its title: ArrowDown goes in
    const step = (n) => {
      if (openIndex === model.length) return;
      const i = (openIndex + n + model.length) % model.length;
      openMenu(i);
      rove(i);
      quietly(topAt(i).querySelector('.nwm-trigger'), { preventScroll: true });
    };
    if (e.key === 'Escape') {
      if (panels.length > 1) {
        const parent = panel.parentNode;
        parent.classList.remove('open');
        parent.setAttribute('aria-expanded', 'false');
        panel.remove();
        parent.focus();
      } else {
        const trigger = topAt(openIndex).querySelector('.nwm-trigger');
        closeMenus();
        quietly(trigger);
      }
    }
    else if (e.key === 'ArrowDown' && rows.length) rows[(at + 1) % rows.length].focus();
    else if (e.key === 'Home' && rows.length) rows[0].focus();
    else if (e.key === 'End' && rows.length) rows[rows.length - 1].focus();
    else if (e.key === 'ArrowUp' && rows.length) rows[(at <= 0 ? rows.length : at) - 1].focus();
    else if (e.key === 'ArrowRight') {
      if (at >= 0 && rows[at].neoItem.submenu) {
        openSub(rows[at]);
        rows[at].querySelector('.nwm-sub > .nwm-item:not([aria-disabled])')?.focus();
      } else step(1);
    }
    else if (e.key === 'ArrowLeft') {
      if (panels.length > 1) {
        const parent = panel.parentNode;
        parent.classList.remove('open');
        parent.setAttribute('aria-expanded', 'false');
        panel.remove();
        parent.focus();
      } else step(-1);
    }
    // on a title showing its menu, Enter and Space are the button's own: they close it
    else if ((e.key === 'Enter' || e.key === ' ') && !onTrigger) {
      if (at >= 0) {
        if (rows[at].neoItem.submenu) {
          openSub(rows[at]);
          rows[at].querySelector('.nwm-sub > .nwm-item:not([aria-disabled])')?.focus();
        } else activate(rows[at].neoItem);
      } else return;
    }
    else if (e.key === 'Tab') {
      const trigger = topAt(openIndex).querySelector('.nwm-trigger');
      closeMenus();
      quietly(trigger);
      return;
    }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  // Alt on its own opens the bar, as on Windows and Linux (a Mac's Option types accents)
  let altAlone = false;
  function altKey(e) {
    if (IS_MAC || e.key !== 'Alt' || !altAlone) return;
    altAlone = false;
    if (openIndex >= 0) { closeMenus(); conceal(); } else {
      const i = root.classList.contains('compact') ? model.length : 0;
      openMenu(i);
      rove(i);
      quietly(topAt(i).querySelector('.nwm-trigger'));
    }
  }

  function render(template, hidden) {
    if (!root) {
      if (!document.body) { document.addEventListener('DOMContentLoaded', () => render(template, hidden)); return; }
      mount();
    }
    model = productMenus(template, hidden);
    keys = [];
    collectKeys(model);
    const was = openIndex;
    const focused = root.contains(document.activeElement);
    closeMenus();
    groups.textContent = '';
    for (const m of model) {
      const top = groups.appendChild(el('div', 'nwm-top'));
      top.setAttribute('role', 'none');
      const trigger = top.appendChild(el('button', 'nwm-trigger'));
      trigger.type = 'button';
      trigger.id = 'nwm-trigger-' + groups.children.length;
      trigger.setAttribute('role', 'menuitem');
      trigger.tabIndex = groups.children.length === 1 ? 0 : -1;
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.appendChild(el('span', 'nwm-name', labelOf(m)));
    }
    syncSite();
    fitHeader();
    if (was >= 0 && was <= model.length) {
      const next = root.classList.contains('compact') ? model.length : Math.min(was, model.length - 1);
      openMenu(next);
      if (focused) { rove(next); quietly(topAt(next).querySelector('.nwm-trigger')); }
    }
  }

  window.GoldfishMenu = { render, addFromZip, signOut };

  document.addEventListener('DOMContentLoaded', () => {
    window.GoldfishMenuCore.build();
  });
})();
