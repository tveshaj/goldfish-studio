/* The shelf is the site's back office, with its own way around: Library
   (the shelves, and the Trash), Site (what readers see) and Studio (how
   the place is run). Site and Studio each have tabs of their own, one
   showing at a time. The editor header belongs to the page, and shows only in
   a book (web-menu.css). Every view has an address (#site/redirects,
   #studio/backups, #trash), so a reload stays where it was. */

(() => {
  const BUILD = window.GOLDFISH_BUILD;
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
  const jumpTo = (section) => section.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start'
  });
  const sectionJumps = (wrap) => {
    const jump = wrap.appendChild(el('nav', 'gs-section-jump'));
    jump.setAttribute('aria-label', 'On this page');
    window.GoldfishPlatform.keepFocusInStrip(jump);
    return jump;
  };
  const link = (cls, text, href, newTab) => {
    const a = el('a', cls, text);
    a.href = href;
    if (newTab) {
      a.target = '_blank'; a.rel = 'noopener';
      if (cls.includes('gs-link')) a.appendChild(el('span', 'gs-out gs-out--icon')).setAttribute('aria-hidden', 'true');
    }
    return a;
  };
  const failure = (err) => String((err && err.message) || err);
  async function call(path, body, method = 'POST') {
    const res = await fetch(path, body === undefined && method === 'POST' ? { credentials: 'same-origin' } : {
      method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('You are signed out. Reload the page and sign in again.');
    if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
    return data.result;
  }

  async function readModelDownload(response, onProgress) {
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => null);
      throw new Error((data && data.error) || 'The server answered ' + response.status);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let finished = false;
    try {
      while (true) {
        const part = await reader.read();
        pending += decoder.decode(part.value, { stream: !part.done });
        const lines = pending.split('\n');
        pending = lines.pop();
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.error) throw new Error(event.error);
          if (event.done) finished = true;
          else onProgress(event);
        }
        if (part.done) break;
      }
      if (!finished || pending.trim()) throw new Error('The model download was interrupted. Try again.');
    } finally { reader.releaseLock(); }
  }

  const TABS = [['library', 'Library'], ['site', 'Site'], ['studio', 'Studio']];
  const VIEWS = ['site', 'studio', 'trash'];
  const TITLES = { site: 'Site', studio: 'Studio' };
  // The empty key is the view its main tab opens on.
  const SUBS = {
    site: [['analytics', 'Analytics', siteAnalytics], ['content', 'Content', siteContent], ['home', 'Home page', (p) => window.GoldfishSiteBuilder.home(p)], ['theme', 'Theme', (p) => window.GoldfishSiteBuilder.theme(p)], ['redirects', 'Redirects', siteRedirects], ['general', 'General', siteGeneral]],
    studio: [['', 'Profile', settingsProfile], ['connected-apps', 'Connected apps', (p) => window.GoldfishConnectedApps.page(p)], ['narration', 'Narration', settingsNarration], ['backups', 'Backups', settingsBackups], ['options', 'Options', settingsOptions], ['shortcuts', 'Shortcuts', settingsShortcuts], ['about', 'About', settingsAbout]]
  };
  // addresses that moved, and where they are now
  const MOVED = {
    '#settings/writing': '#studio/options',
    '#settings/password': '#studio',
    '#studio/writing': '#studio/options',
    '#studio/password': '#studio'
  };
  let shelf = null;
  let host = null;
  let nav = null;
  let narrationAvailable = null;
  let narrationCheck = null;
  let analyticsEnabled = null;
  let analyticsError = '';
  async function readAnalyticsSetting() {
    try {
      const result = await call('/api/gf-studio/site/analytics?settings=1', undefined, 'GET');
      if (typeof result.enabled !== 'boolean') throw new Error('Invalid analytics setting.');
      analyticsEnabled = result.enabled;
      analyticsError = '';
    } catch (err) {
      analyticsEnabled = null;
      analyticsError = failure(err);
    }
  }
  function syncAnalyticsTab() {
    const tabs = host.querySelector('nav[aria-label="Site"]');
    if (!tabs) return;
    const existing = tabs.querySelector('a[href="#site/analytics"]');
    if (analyticsEnabled && !existing) tabs.prepend(link('gs-tab', 'Analytics', '#site/analytics'));
    if (!analyticsEnabled && existing) existing.remove();
  }
  function hasNarration() {
    if (narrationAvailable !== null) return Promise.resolve(narrationAvailable);
    if (!narrationCheck) {
      narrationCheck = call('/api/gf-studio/site/narration')
        .then((result) => { narrationAvailable = result.available !== false; return narrationAvailable; })
        .catch(() => true)
        .finally(() => { narrationCheck = null; });
    }
    return narrationCheck;
  }
  function subsFor(view) {
    const list = SUBS[view] || [];
    if (view === 'studio' && narrationAvailable === false) return list.filter(([key]) => key !== 'narration');
    if (view === 'site' && analyticsEnabled !== true) return list.filter(([key]) => key !== 'analytics');
    return list;
  }
  // a view with changes not yet saved says so (Site → General, Studio → Options): leaving it
  // asks first. unsaved.where names the view in the question.
  let unsaved = null;
  let shownAt = /^#(edit|publish)(\/|$)/.test(location.hash) ? '' : location.hash;
  function where() {
    const [view, sub = ''] = location.hash.slice(1).split('/');
    if (!VIEWS.includes(view)) return { view: 'library', sub: '' };
    return { view, sub: subsFor(view).some((s) => s[0] === sub) ? sub : '' };
  }

  async function show() {
    if (MOVED[location.hash]) history.replaceState(history.state, '', MOVED[location.hash]);
    else if (location.hash === '#settings' || location.hash.startsWith('#settings/')) {
      history.replaceState(history.state, '', '#studio' + location.hash.slice('#settings'.length));
    }
    const target = window.GoldfishNavigation.index();
    if (unsaved && unsaved() && location.hash !== shownAt) {
      // (back where it was while asking; on to where it was going only if the answer is yes)
      const to = location.hash;
      history.replaceState(history.state, '', shownAt || location.pathname);
      if (!(await window.GoldfishDialog.confirm({
        message: `Leave without saving?\n\nYour changes to ${unsaved.where} have not been saved, and will be lost.`,
        action: 'Leave without saving', cancel: 'Stay', danger: true
      }))) return;
      history.replaceState(history.state, '', to);
    }
    const destination = location.hash;
    const navigation = await window.GoldfishNavigation.show(destination);
    if (location.hash !== destination) return;
    if (!navigation.allowed) {
      const traversing = window.GoldfishNavigation.cancel(shownAt, target);
      if (!shownAt && !traversing) show();
      return;
    }
    window.GoldfishNavigation.accept(target);
    unsaved = null;
    shownAt = destination;
    if (navigation.handled) return;
    if (location.hash === '#studio' || location.hash.startsWith('#studio/')) {
      await hasNarration();
      if (location.hash !== destination) return;
    }
    if (location.hash === '#site' || location.hash.startsWith('#site/')) {
      await readAnalyticsSetting();
      if (location.hash !== destination) return;
      if (location.hash === '#site/analytics' && analyticsEnabled === false) {
        history.replaceState(history.state, '', '#site/general');
        shownAt = '#site/general';
      }
      // Site opens on Analytics, or on Content while analytics is off or its setting is unknown
      const [, sub = ''] = location.hash.slice(1).split('/');
      if (!SUBS.site.some(([key]) => key === sub)) {
        const first = '#site/' + subsFor('site')[0][0];
        history.replaceState(history.state, '', first);
        shownAt = first;
      }
    }
    const { view, sub } = where();
    if (view === 'studio' && narrationAvailable === false && location.hash === '#studio/narration') {
      history.replaceState(history.state, '', '#studio');
      shownAt = '#studio';
    }
    shelf.dataset.view = view;
    host.dataset.view = view;
    // (the Trash is a room of the Library)
    for (const a of nav.querySelectorAll('a[data-view]')) {
      if (a.dataset.view === (view === 'trash' ? 'library' : view)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    host.textContent = '';
    shelf.scrollTop = 0;
    if (view === 'trash') { window.GoldfishTrash.draw(host); return; }
    const list = subsFor(view);
    if (!list.length) return;
    const p = host.appendChild(el('div', 'sa-page'));
    p.appendChild(el('h2', '', TITLES[view]));
    const tabs = p.appendChild(el('nav', 'gs-tabs sa-subtabs'));
    tabs.setAttribute('aria-label', TITLES[view]);
    for (const [key, name] of list) {
      const a = tabs.appendChild(link('gs-tab', name, '#' + view + (key ? '/' + key : '')));
      if (key === sub) a.setAttribute('aria-current', 'page');
    }
    if (location.hash === '#site/analytics' && analyticsEnabled === null) {
      const problem = section(p, 'Analytics', 'The analytics setting could not be loaded.');
      problem.appendChild(el('p', 'sa-status', analyticsError)).setAttribute('role', 'status');
      problem.appendChild(button('gs-btn gs-btn--secondary', 'Try again', show));
      return;
    }
    if (view === 'site' && sub !== 'general' && analyticsEnabled === null) {
      const notice = p.appendChild(el('p', 'sa-status', 'Analytics setting unavailable: ' + analyticsError + ' '));
      notice.setAttribute('role', 'status');
      notice.appendChild(link('gs-link', 'Open Site General', '#site/general'));
    }
    list.find((s) => s[0] === sub)[2](p);
  }

  const section = (p, title, hint) => {
    const s = p.appendChild(el('section', 'sa-section'));
    s.appendChild(el('h3', '', title));
    if (hint) s.appendChild(el('p', 'sa-hint', hint));
    return s;
  };
  function field(form, name, label, opts = {}) {
    const wrap = form.appendChild(el('label', 'sa-field'));
    wrap.appendChild(el('span', 'sa-field-name', label));
    const input = wrap.appendChild(el(opts.lines ? 'textarea' : 'input'));
    if (opts.lines) input.rows = opts.lines; else input.type = opts.type || 'text';
    input.name = name;
    input.autocomplete = opts.autocomplete || 'off';
    input.spellcheck = false;
    if (opts.max) input.maxLength = opts.max;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (opts.hint) wrap.appendChild(el('span', 'sa-hint', opts.hint));
    return input;
  }
  const switchField = window.GoldfishPlatform.switchField;
  const status = (parent) => {
    const s = parent.appendChild(el('span', 'sa-status'));
    s.setAttribute('role', 'status');
    return s;
  };
  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  /* ============================ SITE ============================ */

  function countsInfo(report) {
    const title = report.querySelector('h3');
    const head = el('div', 'sa-analytics-head');
    title.replaceWith(head);
    head.appendChild(title);
    const info = head.appendChild(button('gs-icon-btn gs-i gs-i-info', '', null, 'How counts work'));
    const tip = head.appendChild(el('div', 'sa-analytics-tip'));
    tip.id = 'site-analytics-counts';
    tip.setAttribute('popover', 'auto');
    info.setAttribute('popovertarget', tip.id);
    info.style.setProperty('anchor-name', '--sa-analytics-counts');
    tip.style.setProperty('position-anchor', '--sa-analytics-counts');
    tip.addEventListener('beforetoggle', (e) => {
      if (e.newState === 'open') window.GoldfishPlatform.anchor({ excludeInlineStyles: false }).catch(() => {});
    });
    tip.appendChild(el('h4', '', 'How counts work'));
    const how = tip.appendChild(el('ul'));
    for (const line of [
      'A visitor is one browser on one device in a calendar month. Goldfish tells visitors apart with a one-way code made from their IP address and browser and a secret that changes every month. The code cannot be turned back into an address or linked across months.',
      'A visit ends after 30 minutes without activity.',
      'Countries are looked up from the IP address when a page is opened. The address itself is never stored.',
      'When a reader clicks a link on your site that leads to another website, only that website’s name is recorded, such as example.com. Nothing is tracked after they leave.',
      'Not counted: your own visits while signed in, previews, known bots, and readers whose browser asks not to be tracked.',
      'Records older than 13 months are deleted.',
    ]) how.appendChild(el('li', '', line));
    tip.appendChild(el('h4', '', 'Why'));
    tip.appendChild(el('p', '', 'No cookies, no cross-site tracking and no third parties: everything stays in your own database, collecting only what these counts need.'));
  }

  function siteAnalytics(p) {
    const report = section(p, 'Activity', 'Counts are based on visits in the selected period. Countries are approximate and may not be available.');
    countsInfo(report);
    const controls = report.appendChild(el('div', 'gs-setting'));
    const label = controls.appendChild(el('label', 'gs-setting-name', 'Time period'));
    label.htmlFor = 'site-analytics-period';
    const period = controls.appendChild(el('select', 'gs-input gs-setting-control sa-analytics-period'));
    period.id = label.htmlFor;
    for (const [value, title] of [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']]) {
      const option = period.appendChild(el('option', '', title));
      option.value = value;
    }
    period.value = '30';
    const results = report.appendChild(el('div', 'sa-analytics'));
    const regions = new Intl.DisplayNames(undefined, { type: 'region' });
    const countryName = (code) => { try { return regions.of(code) || code; } catch { return code; } };
    let generation = 0;
    async function load() {
      const current = ++generation;
      results.textContent = '';
      results.appendChild(el('p', 'sa-hint', 'Loading analytics…')).setAttribute('role', 'status');
      try {
        const data = await call('/api/gf-studio/site/analytics?days=' + period.value, undefined, 'GET');
        if (current !== generation || !results.isConnected) return;
        results.textContent = '';
        const summary = results.appendChild(el('ul', 'sa-analytics-summary'));
        for (const [label, value] of [['Visitors', data.stats.visitors], ['Visits', data.stats.visits], ['Pageviews', data.stats.pageviews]]) {
          const row = summary.appendChild(el('li', 'gs-card'));
          row.appendChild(el('span', '', label));
          row.appendChild(el('span', '', Number(value).toLocaleString()));
        }
        const panels = results.appendChild(el('div', 'sa-analytics-panels'));
        for (const [key, title, unit] of [['path', 'Pages', 'visitors'], ['referrer', 'Referrers', 'visitors'], ['country', 'Countries', 'visitors'], ['event', 'Outbound links', 'clicks']]) {
          const part = panels.appendChild(el('article', 'gs-card sa-analytics-panel'));
          part.appendChild(el('h3', '', title));
          part.appendChild(el('p', 'sa-hint', key === 'referrer'
            ? 'Unique visitors. Direct includes visits with no known referrer.'
            : unit === 'visitors' ? 'Unique visitors' : 'Clicks on links to other sites'));
          const list = part.appendChild(el('ul', 'sa-links sa-analytics-list'));
          if (!data[key].length && (key !== 'referrer' || !data.direct)) list.appendChild(el('li', 'sa-hint', 'Nothing recorded in this period.'));
          if (key === 'referrer' && data.direct) {
            const row = list.appendChild(el('li'));
            row.appendChild(el('span', '', 'Direct'));
            row.appendChild(el('span', '', Number(data.direct).toLocaleString()));
          }
          for (const item of data[key]) {
            const row = list.appendChild(el('li'));
            row.appendChild(el('span', '', key === 'country' ? countryName(item.x) : item.x));
            row.appendChild(el('span', '', Number(item.y).toLocaleString()));
          }
        }
      } catch (err) {
        if (current !== generation || !results.isConnected) return;
        results.textContent = '';
        results.appendChild(el('p', 'sa-status', failure(err))).setAttribute('role', 'status');
        results.appendChild(button('gs-btn gs-btn--secondary', 'Try again', load));
      }
    }
    period.addEventListener('change', load);
    load();
  }

  function siteContent(p) {
    const s = section(p, 'On the site', 'Everything on your shelves, and how much of it readers can see. Open one to publish it, or to see what has changed since you did.');
    s.appendChild(el('div', 'sp-items'));
    fillItems();
    window.GoldfishPublish.refresh();
    const feeds = section(p, 'Feeds', 'Readers can follow the site in a feed reader. Each book, category and tag has a feed of its own too, linked from its page.');
    const list = feeds.appendChild(el('ul', 'sa-links'));
    for (const [path, what] of [['/', 'The site'], ['/feed.xml', 'Everything new'], ['/articles/feed.xml', 'Articles only']]) {
      const li = list.appendChild(el('li'));
      li.appendChild(el('span', '', what));
      li.appendChild(link('', location.host + path, path, true));
    }
  }
  function fillItems() {
    const rows = host.querySelector('.sp-items');
    if (!rows) return;
    const P = window.GoldfishPublish;
    const { items, known, failed } = P.state();
    rows.textContent = '';
    if (!known) { rows.appendChild(el('p', 'sa-hint', failed || 'Looking along your shelves…')); return; }
    if (!items.length) { rows.appendChild(el('p', 'sa-hint', 'Nothing on your shelves yet. In the Library, the + on a shelf starts a book or an article.')); return; }
    for (const it of items) {
      const row = rows.appendChild(button('sp-item', undefined, () => P.open(it.bookId)));
      row.dataset.bookId = it.bookId;
      row.appendChild(el('span', 'sp-item-type', it.type === 'article' ? 'Article' : 'Book'));
      row.appendChild(el('span', 'sp-item-title', it.title));
      row.appendChild(el('span', 'sp-state' + (P.waiting(it) ? ' st-changed' : it.published ? ' st-published' : ''), P.standing(it)));
    }
  }

  // Old addresses, and where each sends its readers (src/server/redirects.ts)
  function siteRedirects(p) {
    const s = section(p, 'Redirects', 'When a book or an article changes its address, the old one is listed here and sends readers on to the new one. You can add redirects of your own, and delete one to use its address again.');
    const form = s.appendChild(el('form', 'sa-form sa-redirect'));
    const from = field(form, 'from', 'From', { placeholder: '/old-page', hint: 'A path on this site with no page at it. End it with /* to take in everything under it.' });
    const to = field(form, 'to', 'To', { placeholder: '/articles/new-page', hint: 'A path on this site, or a full address (https://…). With /* at the end of both, the rest of the address is carried across.' });
    const row = form.appendChild(el('div', 'sa-actions'));
    const add = row.appendChild(el('button', 'gs-btn gs-btn--primary', 'Add redirect'));
    add.type = 'submit';
    const said = status(row);
    const list = s.appendChild(el('div', 'sr-list'));
    list.appendChild(el('p', 'sa-hint', 'Looking for redirects…'));

    const draw = (rows) => {
      if (!list.isConnected) return;
      list.textContent = '';
      if (!rows.length) { list.appendChild(el('p', 'sa-hint', 'No redirects yet.')); return; }
      for (const r of rows) {
        const line = list.appendChild(el('div', 'sr-row'));
        line.dataset.from = r.key;
        const way = line.appendChild(el('span', 'sr-way'));
        way.appendChild(el('span', 'sr-from', r.from));
        way.appendChild(el('span', 'sr-arrow', '→'));
        way.appendChild(el('span', 'sr-to', r.to));
        const facts = [r.kind === 'moved' ? `Moved: ${r.title}` : 'Added', day(r.createdAt),
          r.hits ? `used ${r.hits.toLocaleString()} ${r.hits === 1 ? 'time' : 'times'}, last ${day(r.lastHitAt)}` : 'not used yet'];
        line.appendChild(el('span', 'sr-meta', facts.join(' · ')));
        const gone = line.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive gs-btn--sm sr-delete', 'Delete', async () => {
          if (!(await window.GoldfishDialog.confirm({
            message: `Delete the redirect from ${r.from}?\n\nLinks to that address will stop working, and it is free to use again.`,
            action: 'Delete', danger: true
          }))) return;
          gone.disabled = true;
          try {
            draw(await call('/api/gf-studio/site/redirects?from=' + encodeURIComponent(r.key), undefined, 'DELETE'));
            said.textContent = `The redirect from ${r.from} is deleted.`;
          } catch (err) { said.textContent = failure(err); gone.disabled = false; }
        }));
        gone.setAttribute('aria-label', `Delete the redirect from ${r.from}`);
      }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      add.disabled = true;
      try {
        draw(await call('/api/gf-studio/site/redirects', { from: from.value, to: to.value }));
        said.textContent = 'Added.';
        form.reset();
      } catch (err) {
        said.textContent = failure(err);
      }
      add.disabled = false;
    };
    call('/api/gf-studio/site/redirects').then(draw).catch((err) => { list.textContent = ''; list.appendChild(el('p', 'sa-hint', failure(err))); });
  }

  // Site → General: one form, kept in the page until Save changes. Leaving with changes asks first.
  function siteGeneral(p) {
    const wrap = p.appendChild(el('div', 'sg'));
    wrap.appendChild(el('p', 'sa-hint', 'Looking up the site’s settings…'));
    fetch('/api/gf-studio/site', { credentials: 'same-origin' }).then(async (res) => {
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
      if (wrap.isConnected) generalForm(wrap, data.result);
    }).catch((err) => { wrap.textContent = ''; wrap.appendChild(el('p', 'sa-hint', failure(err))); });
  }

  const GENERAL_KEYS = ['title', 'description', 'image', 'imageAlt', 'icon', 'email', 'phone', 'profiles', 'blockAi', 'noindex'];
  // what is compared and sent: words trimmed, empty profile rows left out
  const settled = (d) => Object.fromEntries(GENERAL_KEYS.map((k) => [k,
    k === 'profiles' ? d.profiles.filter((r) => r.url.trim()).map((r) => ({ platform: r.platform, label: r.platform === 'other' ? r.label.trim() : '', url: r.url.trim() }))
      : typeof d[k] === 'string' ? d[k].trim() : d[k]]));
  const copy = (d) => structuredClone(d);

  function generalForm(wrap, info) {
    const platforms = info.platforms;
    const fromServer = (s) => ({ ...Object.fromEntries(GENERAL_KEYS.map((k) => [k, s[k]])), profiles: s.profiles.map((r) => ({ ...r })) });
    let kept = fromServer(info);
    let draft = copy(kept);
    let said = '';
    let problem = null;
    let analyticsSaid = analyticsError;
    let analyticsSaving = false;
    let analyticsPending = null;
    const changes = () => {
      const a = settled(draft);
      const b = settled(kept);
      return GENERAL_KEYS.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    };
    unsaved = () => changes().length > 0;
    unsaved.where = 'Site → General';

    const groups = [
      ['sg-identity', 'Identity', 'Your site’s name and icon, shown at the top of every page, in browser tabs and in feeds.'],
      ['sg-sharing', 'Search & sharing', 'How the home page shows in search results, shared links and feed readers. Each article and book has its own, in its Publish panel.'],
      ['sg-links', 'Links', 'Where else readers can find you. Linked at the foot of every page and for search engines.'],
      ['sg-engines', 'Search engines and AI', 'Who may read the site to index it, or to learn from it.'],
      ['sg-analytics', 'Analytics', 'A private, self-hosted picture of how readers find and use your site. Your own visits and previews are excluded.'],
    ];

    function draw() {
      const top = host.closest('#bookshelf-view');
      const keep = top ? top.scrollTop : 0;
      wrap.textContent = '';
      // (buttons, not links: the address belongs to the tab)
      const jump = sectionJumps(wrap);
      for (const [id, name] of groups) jump.appendChild(button('gs-tab sg-jump-to', name, () => jumpTo(document.getElementById(id))));
      const form = wrap.appendChild(el('form', 'sg-form'));
      form.noValidate = true;
      form.onsubmit = (e) => { e.preventDefault(); saveAll(); };
      const group = ([id, name, hint], cls) => {
        const g = form.appendChild(el('section', 'sg-group ' + cls));
        g.id = id;
        const about = g.appendChild(el('div', 'sg-about'));
        about.appendChild(el('h3', '', name)).id = id + '-label';
        about.appendChild(el('p', 'sa-hint', hint));
        g.setAttribute('aria-labelledby', id + '-label');
        return g.appendChild(el('div', 'sg-fields'));
      };
      const text = (box, key, label, opts = {}) => {
        const input = field(box, key, label, opts);
        input.value = draft[key];
        input.parentNode.dataset.field = key;
        input.addEventListener('input', () => { draft[key] = input.value; touched(); });
        return input;
      };

      const identity = group(groups[0], 'sa-identity');
      const title = text(identity, 'title', 'Site name', { max: 120 });
      title.required = true;
      const iconBox = identity.appendChild(el('div', 'sa-field sa-site-icon'));
      iconBox.dataset.field = 'icon';
      iconBox.appendChild(el('span', 'sa-field-name', 'Icon'));
      window.GoldfishPageMeta.picture(iconBox, {
        value: draft.icon, fallback: '/site-icon', onError: (m) => { said = m; status(); },
        onChange: (id) => { draft.icon = id; touched(); }
      });
      iconBox.appendChild(el('span', 'sa-hint', 'A square picture, 512 × 512 or larger. Without one, the site’s first letter in the theme’s colours.'));

      const sharing = group(groups[1], 'sa-site-picture');
      text(sharing, 'description', 'Description', { lines: 3, max: 300, hint: 'A sentence or two for search results, shared links and feed readers. Google shows about 155 characters.' });
      const pic = sharing.appendChild(el('div', 'sa-field'));
      pic.dataset.field = 'image';
      pic.appendChild(el('span', 'sa-field-name', 'Picture'));
      const altInput = text(sharing, 'imageAlt', 'What the picture shows', { max: 200, hint: 'A few words, for people who cannot see it.' });
      const altWrap = altInput.parentNode;
      altWrap.hidden = !draft.image;
      window.GoldfishPageMeta.picture(pic, {
        value: draft.image, onError: (m) => { said = m; status(); },
        onChange: (id) => { draft.image = id; altWrap.hidden = !id; touched(); }
      });
      pic.appendChild(el('span', 'sa-hint', 'Shown when a link is shared, for any page without a picture of its own (a book shows its cover). Best at 1200 × 630.'));
      const looks = sharing.appendChild(el('div', 'sa-looks'));
      looks.appendChild(el('span', 'sa-field-name', 'Preview'));
      redraw = window.GoldfishPageMeta.preview(looks, () => ({
        title: draft.title.trim(),
        path: '/', description: draft.description.trim(),
        image: draft.image ? '/media/' + draft.image : null, hidden: draft.noindex
      }));

      const links = group(groups[2], 'sa-profiles');
      text(links, 'email', 'Email', { type: 'email', autocomplete: 'email', max: 254, placeholder: 'you@example.com', hint: 'Optional. Shown as an email icon in the footer.' });
      text(links, 'phone', 'Phone', { type: 'tel', autocomplete: 'tel', max: 32, placeholder: '+1 555 123 4567', hint: 'Optional. Include your country code. Shown as a phone icon in the footer.' });
      profilesField(links);

      const engines = group(groups[3], 'sa-engines');
      const toggle = (key, label, hint) => {
        const { row, input } = switchField(engines, 'sg-' + key, key, label, hint);
        row.dataset.field = key;
        input.checked = draft[key];
        input.addEventListener('change', () => { draft[key] = input.checked; touched(); });
      };
      toggle('blockAi', 'Block AI crawlers',
        'When on, robots.txt asks AI crawlers from OpenAI, Anthropic, Google, Common Crawl, Perplexity, Meta, Apple and others not to access the site. Crawlers can ignore this request or hide their identity.');
      toggle('noindex', 'Block this site from search results',
        'When on, search engines are asked not to list any page from this site. They can ignore this request; readers can still visit with the address.');

      const analytics = group(groups[4], 'sa-analytics-settings');
      const analyticsSwitch = switchField(analytics, 'site-analytics-enabled', 'analytics', 'Collect analytics',
        'Saves immediately. Turning this off stops collection and hides Analytics without deleting past data.');
      analyticsSwitch.input.addEventListener('change', async () => {
        const enabled = analyticsSwitch.input.checked;
        analyticsSaving = true;
        analyticsPending = enabled;
        analyticsSaid = 'Saving…';
        updateAnalytics();
        try {
          await call('/api/gf-studio/site/analytics', { enabled });
          analyticsEnabled = enabled;
          analyticsSaid = enabled ? 'Collection is on.' : 'Collection is off.';
          syncAnalyticsTab();
        } catch (err) {
          analyticsSaid = failure(err);
        } finally {
          analyticsSaving = false;
          analyticsPending = null;
          updateAnalytics();
        }
      });
      analytics.appendChild(el('span', 'sa-status')).setAttribute('role', 'status');
      if (analyticsEnabled === null) {
        analytics.appendChild(button('gs-btn gs-btn--secondary', 'Retry analytics setting', async () => {
          analyticsSaving = true;
          analyticsSaid = 'Loading…';
          updateAnalytics();
          await readAnalyticsSetting();
          analyticsSaving = false;
          analyticsSaid = analyticsError;
          syncAnalyticsTab();
          draw();
        }));
      }
      updateAnalytics();

      // the one place it is saved from, in reach however far down the form
      const bar = wrap.appendChild(el('div', 'gs-savebar sg-bar'));
      barSaid = bar.appendChild(el('span', 'sg-said'));
      barSaid.setAttribute('role', 'status');
      const acts = bar.appendChild(el('div', 'sa-actions'));
      discardBtn = acts.appendChild(button('gs-btn gs-btn--secondary sg-discard', 'Discard', () => {
        draft = copy(kept);
        problem = null;
        said = 'Changes discarded.';
        draw();
      }));
      saveBtn = acts.appendChild(button('gs-btn gs-btn--primary sg-save', 'Save changes', () => saveAll()));
      if (top) top.scrollTop = keep;
      mark();
      status();
    }

    // Your profiles elsewhere: a row each, the platform and the address
    function profilesField(box) {
      const set = box.appendChild(el('fieldset', 'sg-profiles'));
      set.dataset.field = 'profiles';
      set.appendChild(el('legend', 'sa-field-name', 'Your profiles elsewhere'));
      const rows = set.appendChild(el('div', 'sg-profile-rows'));
      const nameOf = (id) => (platforms.find((x) => x.id === id) || {}).name || 'Website';
      const guess = (url) => {
        let h = '';
        try { h = new URL(url.trim()).hostname.replace(/^www\./, ''); } catch { return null; }
        const found = platforms.find((x) => x.hosts.some((d) => h === d || h.endsWith('.' + d)));
        return found ? found.id : 'website';
      };
      const drawRows = (focusAt) => {
        rows.textContent = '';
        if (!draft.profiles.length) rows.appendChild(el('p', 'sa-hint', 'None yet.'));
        draft.profiles.forEach((r, i) => {
          const row = rows.appendChild(el('div', 'sg-profile'));
          row.dataset.index = i;
          const pick = row.appendChild(el('select'));
          pick.setAttribute('aria-label', `Profile ${i + 1}: where`);
          for (const x of platforms) pick.appendChild(el('option', '', x.name)).value = x.id;
          pick.value = r.platform;
          const label = row.appendChild(el('input'));
          label.type = 'text';
          label.maxLength = 40;
          label.placeholder = 'Site name';
          label.setAttribute('aria-label', `Profile ${i + 1}: name of the site`);
          label.value = r.label || '';
          label.hidden = r.platform !== 'other';
          const url = row.appendChild(el('input'));
          url.type = 'url';
          url.placeholder = 'https://…';
          url.setAttribute('aria-label', `Profile ${i + 1}: address`);
          url.value = r.url;
          // (chosen by hand, the platform stays; otherwise it follows the address)
          let chosen = !!r.url;
          pick.addEventListener('change', () => { r.platform = pick.value; chosen = true; label.hidden = r.platform !== 'other'; if (!label.hidden) label.focus(); touched(); });
          label.addEventListener('input', () => { r.label = label.value; touched(); });
          url.addEventListener('input', () => {
            r.url = url.value;
            const g = !chosen && guess(url.value);
            if (g && g !== r.platform) { r.platform = g; pick.value = g; label.hidden = g !== 'other'; }
            touched();
          });
          row.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive sg-profile-remove', 'Remove', () => {
            draft.profiles.splice(i, 1);
            touched();
            drawRows(Math.min(i, draft.profiles.length - 1));
          }, `Remove profile ${i + 1} (${nameOf(r.platform)})`));
          if (i === focusAt) url.focus();
        });
        add.hidden = draft.profiles.length >= 10;
        mark();
      };
      const add = set.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm sg-profile-add', 'Add a profile', () => {
        draft.profiles.push({ platform: 'website', label: '', url: '' });
        touched();
        drawRows(draft.profiles.length - 1);
      }));
      set.appendChild(el('span', 'sa-hint', 'Instagram, Goodreads, Substack, LinkedIn, an Amazon author page… The full address, starting https://. Choose Other to name a site that is not listed.'));
      drawRows(-1);
    }

    let redraw = () => {};
    let barSaid = null;
    let saveBtn = null;
    let discardBtn = null;
    function touched() {
      said = '';
      redraw();
      status();
    }
    function updateAnalytics() {
      const input = wrap.querySelector('#site-analytics-enabled');
      const message = wrap.querySelector('#sg-analytics .sa-status');
      if (input) {
        input.checked = analyticsPending === null ? analyticsEnabled === true : analyticsPending;
        input.disabled = analyticsEnabled === null || analyticsSaving;
      }
      if (message) message.textContent = analyticsSaid;
    }
    function status() {
      if (!barSaid) return;
      const n = changes().length;
      barSaid.textContent = said || (n ? 'Unsaved changes. Readers see the site as it was until you save.' : 'All changes saved.');
      barSaid.classList.toggle('sg-dirty', !!n && !said);
      barSaid.classList.toggle('hb-error', !!problem && said === problem.error);
      saveBtn.disabled = !n;
      discardBtn.disabled = !n;
    }
    // the field the server refused, marked where it is
    function mark() {
      for (const old of wrap.querySelectorAll('.sg-error')) old.remove();
      for (const old of wrap.querySelectorAll('[aria-invalid]')) old.removeAttribute('aria-invalid');
      if (!problem || !problem.field) return;
      let at = wrap.querySelector(`[data-field="${problem.field}"]`);
      if (!at) return;
      if (problem.field === 'profiles' && Number.isInteger(problem.index)) at = at.querySelector(`.sg-profile[data-index="${problem.index}"]`) || at;
      const input = at.querySelector('input[type="url"]') || at.querySelector('input:not([hidden]):not([type="checkbox"]), textarea') || at.querySelector('input, select');
      const msg = el('span', 'sg-error', problem.error);
      msg.id = 'sg-error-' + problem.field;
      at.appendChild(msg);
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', msg.id);
      }
    }

    async function saveAll() {
      const keys = changes();
      if (!keys.length) return;
      const now = settled(draft);
      const body = Object.fromEntries(keys.map((k) => [k, now[k]]));
      saveBtn.disabled = true;
      try {
        const res = await fetch('/api/gf-studio/site', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => null);
        if (res.status === 401) throw new Error('You are signed out. Reload the page and sign in again.');
        if (!res.ok) {
          problem = { error: (data && data.error) || 'The server answered ' + res.status, field: data && data.field, index: data && data.index };
          said = problem.error;
          mark();
          status();
          const bad = wrap.querySelector('[aria-invalid="true"]');
          if (bad) { bad.scrollIntoView({ block: 'center' }); bad.focus(); }
          return;
        }
        kept = fromServer(data.result);
        draft = copy(kept);
        problem = null;
        said = 'Saved. The site shows it now.';
        draw();
      } catch (err) {
        said = failure(err);
        status();
      }
    }

    draw();
  }

  /* ============================ SETTINGS ============================ */

  const MIN_PASSWORD = 10;
  const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  function settingsGroup(layout, headingId, title, hint, cls = '') {
    const section = layout.appendChild(el('section', 'sg-group' + (cls ? ' ' + cls : '')));
    const about = section.appendChild(el('div', 'sg-about'));
    about.appendChild(el('h3', '', title)).id = headingId;
    about.appendChild(el('p', 'sa-hint', hint));
    section.setAttribute('aria-labelledby', headingId);
    return section.appendChild(el('div', 'sg-fields'));
  }

  function settingsProfile(p) {
    const layout = p.appendChild(el('div', 'sg sa-profile-layout'));
    const group = (name, title, hint) => settingsGroup(layout, `settings-profile-${name}-heading`, title, hint, 'sa-profile-group');

    const profile = group('details', 'Your details', 'The name and username for your administrator account.');
    const details = profile.appendChild(el('form', 'sa-form sa-profile'));
    details.setAttribute('aria-labelledby', 'settings-profile-details-heading');
    const name = field(details, 'name', 'Name', { autocomplete: 'name', max: 100 });
    const username = field(details, 'username', 'Username', { autocomplete: 'username', max: 32, hint: 'Use 3–32 letters, numbers, dots, underscores or hyphens.' });
    name.required = true;
    username.required = true;
    username.pattern = '[A-Za-z0-9][A-Za-z0-9._\\x2d]{2,31}';
    const profileActions = details.appendChild(el('div', 'sa-actions'));
    const saveProfile = profileActions.appendChild(el('button', 'gs-btn gs-btn--primary', 'Save profile'));
    saveProfile.type = 'submit';
    saveProfile.disabled = true;
    const profileStatus = status(profileActions);
    details.onsubmit = async (e) => {
      e.preventDefault();
      saveProfile.disabled = true;
      try {
        const saved = await call('/api/gf-studio/account/profile', { name: name.value, username: username.value }, 'PUT');
        name.value = saved.name;
        username.value = saved.username;
        profileStatus.textContent = 'Profile saved.';
      } catch (err) {
        profileStatus.textContent = failure(err);
      }
      saveProfile.disabled = false;
    };
    call('/api/gf-studio/account/profile').then((account) => {
      if (!details.isConnected) return;
      name.value = account.name;
      username.value = account.username;
      saveProfile.disabled = false;
    }).catch((err) => {
      if (details.isConnected) profileStatus.textContent = failure(err);
    });

    const security = group('password', 'Password', 'Change the password you use to sign in.');
    const form = security.appendChild(el('form', 'sa-form sa-password'));
    form.setAttribute('aria-labelledby', 'settings-profile-password-heading');
    const current = field(form, 'current', 'Current password', { type: 'password', autocomplete: 'current-password' });
    const next = field(form, 'next', 'New password', { type: 'password', autocomplete: 'new-password', hint: `${MIN_PASSWORD} characters or more.` });
    const again = field(form, 'again', 'New password, again', { type: 'password', autocomplete: 'new-password' });
    const row = form.appendChild(el('div', 'sa-actions'));
    const change = row.appendChild(el('button', 'gs-btn gs-btn--secondary', 'Change password'));
    change.type = 'submit';
    const said = status(row);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (next.value.length < MIN_PASSWORD) { said.textContent = `The new password needs ${MIN_PASSWORD} characters or more.`; return; }
      if (next.value !== again.value) { said.textContent = 'The two new passwords are not the same.'; return; }
      change.disabled = true;
      try {
        await call('/api/gf-studio/account/password', { current: current.value, next: next.value });
        form.reset();
        said.textContent = 'Password changed. Anywhere else you were signed in is signed out.';
      } catch (err) {
        said.textContent = failure(err);
      }
      change.disabled = false;
    };
  }

  function settingsNarration(p) {
    const layout = p.appendChild(el('div', 'sg sa-narration-layout'));
    call('/api/gf-studio/site/narration').then((result) => {
      if (result.available === false) {
        settingsGroup(layout, 'settings-narration-heading', 'Narration', 'Narration isn’t available on this server. It needs a server that can run FFmpeg and background work.');
        return;
      }
      narrationControls(layout, result);
    }).catch((err) => { status(layout).textContent = failure(err); });
  }

  function narrationControls(layout, initial) {
    const controls = settingsGroup(layout, 'settings-narration-heading', 'Narration', 'Add recordings to published articles and book chapters.');
    const general = switchField(controls, 'narration-enabled', 'narration', 'Enable narration', 'Allow writers to publish recordings and readers to listen.');
    const ai = switchField(controls, 'narration-ai-enabled', 'aiNarration', 'Enable AI narration', 'Prepare local AI narration with Kokoro. Turning this off keeps the downloaded model and voice files.');
    general.input.disabled = true;
    ai.input.disabled = true;
    const settingSaid = status(controls);

    const model = settingsGroup(layout, 'settings-narration-model-heading', 'AI narration model', 'Manage the Kokoro model and voice files on this server.');
    const details = model.appendChild(el('p', 'sa-hint sa-model-details', 'Looking for the model…'));
    const bar = model.appendChild(el('progress', 'sa-model-progress'));
    bar.setAttribute('aria-label', 'Model download progress');
    bar.hidden = true;
    const acts = model.appendChild(el('div', 'sa-actions sa-model-actions'));
    const remove = acts.appendChild(button('gs-btn gs-btn--destructive', 'Delete model', removeModel));
    const download = acts.appendChild(button('gs-btn gs-btn--primary', 'Download model', () => start()));
    const said = status(acts);
    download.disabled = true;
    remove.disabled = true;
    let expectedSize = 0;
    let installed = false;
    let settings = { enabled: false, aiEnabled: false };

    function syncSettings() {
      general.input.checked = settings.enabled;
      ai.input.checked = settings.aiEnabled;
    }

    async function saveSetting(key, value) {
      settings = await call('/api/gf-studio/site/narration', { [key]: value });
      syncSettings();
    }

    general.input.addEventListener('change', async () => {
      const on = general.input.checked;
      if (!on && !(await window.GoldfishDialog.confirm({
        message: 'Turn off narration?\n\nThis deletes published recordings and recordings awaiting review. Existing backups and downloaded copies will keep any recordings they contain until you delete those copies.',
        action: 'Turn off narration', danger: true
      }))) { syncSettings(); return; }
      general.input.disabled = true;
      settingSaid.textContent = 'Saving…';
      try {
        await saveSetting('enabled', on);
        settingSaid.textContent = 'Preference saved.';
      } catch (err) { syncSettings(); settingSaid.textContent = failure(err); }
      finally { general.input.disabled = false; }
    });

    ai.input.addEventListener('change', async () => {
      const on = ai.input.checked;
      ai.input.disabled = true;
      settingSaid.textContent = on && !installed ? 'Preparing the model…' : 'Saving…';
      try {
        if (on && !installed && !(await start(true))) {
          syncSettings();
          settingSaid.textContent = 'AI narration was not enabled.';
          return;
        }
        await saveSetting('aiEnabled', on);
        settingSaid.textContent = 'Preference saved.';
      } catch (err) { syncSettings(); settingSaid.textContent = failure(err); }
      finally { ai.input.disabled = false; }
    });

    async function load() {
      const info = await call('/api/gf-studio/site/narration/model');
      expectedSize = info.expectedSize;
      installed = info.state === 'downloaded';
      details.textContent = info.state === 'downloaded'
        ? `Kokoro ${info.version} model file downloaded · ${size(info.size)}. No newer Goldfish-supported version is available.`
        : info.state === 'incomplete'
          ? `Kokoro ${info.version} needs additional voice files. Download them to finish setup.`
        : info.state === 'invalid'
          ? `The Kokoro model file is incomplete or damaged (${size(info.size)}). Download it again or delete it.`
          : `Kokoro ${info.version} · ${size(info.expectedSize)} download · not downloaded.`;
      if (info.partialSize) details.textContent += ` Temporary download file: ${size(info.partialSize)}. Delete it after the download has stopped to reclaim space.`;
      download.textContent = info.state === 'invalid' ? 'Download again' : info.state === 'incomplete' ? 'Finish download' : 'Download model';
      download.disabled = info.state === 'downloaded';
      remove.disabled = info.state === 'missing' && !info.partialSize && !info.size;
    }

    async function start(fromAi = false) {
      download.disabled = true;
      remove.disabled = true;
      ai.input.disabled = true;
      bar.hidden = false;
      bar.removeAttribute('value');
      bar.max = expectedSize;
      said.textContent = 'Starting download…';
      try {
        const response = await fetch('/api/gf-studio/site/narration/model', { method: 'POST', credentials: 'same-origin' });
        await readModelDownload(response, (event) => {
          if (typeof event.bytes === 'number') {
            bar.value = event.bytes;
            said.textContent = `Downloading ${size(event.bytes)} of ${size(expectedSize)}…`;
          }
        });
        await load();
        said.textContent = 'Model file downloaded and verified.';
        return true;
      } catch (err) {
        said.textContent = failure(err);
        try { await load(); } catch (loadErr) { said.textContent += ' ' + failure(loadErr); }
        return false;
      } finally {
        bar.hidden = true;
        ai.input.disabled = fromAi;
      }
    }

    async function removeModel() {
      if (!(await window.GoldfishDialog.confirm({
        message: 'Delete the Kokoro model and voice files?\n\nYou can download them again later. This does not delete recordings.',
        action: 'Delete model', danger: true
      }))) return;
      download.disabled = true;
      remove.disabled = true;
      ai.input.disabled = true;
      try {
        await call('/api/gf-studio/site/narration/model', undefined, 'DELETE');
        settings.aiEnabled = false;
        syncSettings();
        await load();
        said.textContent = 'Model file deleted.';
      } catch (err) {
        said.textContent = failure(err);
        try {
          await load();
          settings = await call('/api/gf-studio/site/narration');
          syncSettings();
        } catch (loadErr) { said.textContent += ' ' + failure(loadErr); }
      } finally {
        ai.input.disabled = false;
      }
    }
    load().then(() => {
      settings = initial;
      syncSettings();
      if (settings.aiEnabled && !installed) settingSaid.textContent = 'AI narration is enabled, but the model or voice files are missing or damaged. Download them again.';
      general.input.disabled = false;
      ai.input.disabled = false;
    }).catch((err) => { details.textContent = failure(err); });
    settingsRecordingCleanup(layout);
  }

  function settingsRecordingCleanup(layout) {
    const endpoint = '/api/gf-studio/site/narration/cleanup/model';
    const group = settingsGroup(layout, 'settings-cleanup-heading', 'Recording cleanup', 'Reduce noise and room echo in uploaded recordings.');
    group.classList.add('sa-cleanup');
    const toggle = switchField(group, 'narration-cleanup-enabled', 'recordingCleanup', 'Offer recording cleanup', 'Offer cleanup after uploads. Review the result before replacing your recording.');
    toggle.input.disabled = true;
    const details = group.appendChild(el('p', 'sa-hint sa-model-details', 'Looking for the cleanup model…'));
    details.id = 'settings-cleanup-details';
    toggle.input.setAttribute('aria-describedby', toggle.input.getAttribute('aria-describedby') + ' ' + details.id);
    const bar = group.appendChild(el('progress', 'sa-model-progress'));
    bar.setAttribute('aria-label', 'Cleanup model download progress');
    bar.hidden = true;
    const actions = group.appendChild(el('div', 'sa-actions sa-model-actions'));
    const remove = actions.appendChild(button('gs-btn gs-btn--destructive', 'Delete cleanup model', removeModel));
    const download = actions.appendChild(button('gs-btn gs-btn--secondary', 'Download cleanup model', () => install()));
    const cancel = actions.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel download', () => controller?.abort()));
    cancel.hidden = true;
    const said = status(actions);
    const about = group.appendChild(el('details', 'sa-hint sa-cleanup-about'));
    about.appendChild(el('summary', '', 'About cleanup'));
    const explanation = about.appendChild(el('p'));
    explanation.appendChild(document.createTextNode('Clear runs on this server and supports speech recordings up to ten minutes. Music may be removed. Audio is not sent to Desert Ant Labs; its SDK sends required licensing and usage identifiers. Turning cleanup off discards cleaned previews, not recordings. '));
    explanation.appendChild(link('gs-link', 'License', 'https://license.desertant.com/1.2', true));
    explanation.appendChild(document.createTextNode(' · '));
    explanation.appendChild(link('gs-link', 'Terms of Service', 'https://license.desertant.com/terms', true));
    const credit = about.appendChild(el('p', '', 'Recording cleanup by '));
    credit.appendChild(link('gs-link', 'Desert Ant Labs', 'https://desertant.com', true));
    let info = null;
    let busy = false;
    let controller = null;

    function sync() {
      if (!busy) toggle.input.checked = !!info?.enabled;
      toggle.input.disabled = busy || !info;
      download.disabled = busy || !info || !info.supported || !!info.missing.length;
      download.hidden = busy || (!!info?.ready && !!info?.accepted);
      download.textContent = info?.ready ? 'Review cleanup terms' : 'Download cleanup model';
      remove.disabled = busy || !(info?.size || info?.partialSize);
      remove.hidden = !(info?.size || info?.partialSize);
      cancel.hidden = !controller;
    }

    async function load() {
      info = await call(endpoint);
      details.textContent = `Clear ${info.version} · ` + (info.ready ? `${size(info.size)} downloaded` : 'Not downloaded')
        + (info.partialSize ? ` · ${size(info.partialSize)} unfinished setup` : '')
        + (!info.supported ? '. Requires Apple silicon macOS or x64/arm64 Linux.' : '')
        + (info.missing.length ? '. Server setup required: ' + info.missing.join(', ') + '.' : '');
      sync();
    }

    toggle.input.addEventListener('change', async () => {
      const enabled = toggle.input.checked;
      if (enabled && (!info.ready || !info.accepted)) { await install(true); return; }
      busy = true;
      sync();
      try {
        info = await call(endpoint, { enabled }, 'PATCH');
        said.textContent = enabled ? 'Recording cleanup is on.' : 'Recording cleanup is off.';
      } catch (error) { said.textContent = failure(error); }
      finally { busy = false; sync(); }
    });

    function consent(enable) {
      return new Promise((resolve) => {
        const dialog = window.GoldfishDialog.open({
          content(d) {
            window.GoldfishDialog.title(d, d.appendChild(el('h2', '', 'Set up recording cleanup')));
            d.appendChild(el('p', '', 'Download Clear to clean uploaded speech recordings up to ten minutes. You always review the result before replacing your recording.'));
            const disclosure = d.appendChild(el('p', '', 'Audio stays on this server. Clear sends required licensing and usage identifiers to Desert Ant Labs. Its terms include attribution, usage restrictions and indemnification. Read the '));
            disclosure.appendChild(link('gs-link', 'license', info.terms, true));
            disclosure.appendChild(document.createTextNode(' and '));
            disclosure.appendChild(link('gs-link', 'Terms of Service', 'https://license.desertant.com/terms', true));
            disclosure.appendChild(document.createTextNode(' before continuing.'));
            if (info.development) d.appendChild(el('p', 'sa-hint', 'Development and evaluation do not require an API key.'));
            const form = d.appendChild(el('form'));
            form.method = 'dialog';
            const agreement = form.appendChild(el('label', 'gs-check'));
            const checkbox = agreement.appendChild(el('input'));
            checkbox.type = 'checkbox';
            checkbox.required = true;
            checkbox.autofocus = true;
            agreement.appendChild(document.createTextNode('I am authorized to accept the license and Terms of Service'));
            const foot = form.appendChild(el('div', 'gs-dialog-foot'));
            const no = foot.appendChild(el('button', 'gs-btn gs-btn--tertiary', 'Cancel'));
            no.value = 'cancel';
            no.formNoValidate = true;
            const yes = foot.appendChild(el('button', 'gs-btn gs-btn--primary', enable ? 'Accept and enable cleanup' : 'Accept and download'));
            yes.value = 'accept';
            yes.disabled = true;
            checkbox.addEventListener('change', () => { yes.disabled = !checkbox.checked; });
          }
        });
        dialog.addEventListener('close', () => { resolve(dialog.returnValue === 'accept'); }, { once: true });
      });
    }

    async function install(enable = false) {
      if (busy) return;
      busy = true;
      sync();
      try {
        if (!info.supported) throw new Error('Clear requires Apple silicon macOS or x64/arm64 Linux.');
        if (info.missing.length) throw new Error('Configure ' + info.missing.join(', ') + ' on the server first.');
        if (!info.accepted && !(await consent(enable))) return;
        controller = new AbortController();
        bar.hidden = false;
        bar.removeAttribute('value');
        said.textContent = 'Preparing cleanup…';
        sync();
        const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptTerms: info.terms }) });
        await readModelDownload(response, (event) => {
          bar.removeAttribute('value');
          let message;
          if (event.stage === 'runtime') message = 'Installing cleanup software…';
          else if (event.stage === 'verify') message = 'Verifying the cleanup model…';
          else if (event.stage === 'download') {
            message = 'Downloading cleanup model…';
            if (typeof event.progress === 'number') {
              if (!Number.isFinite(event.progress) || event.progress < 0 || event.progress > 1) throw new Error('The download reported invalid progress.');
              bar.value = event.progress;
              message = `Downloading cleanup model… ${Math.floor(event.progress * 100)}%`;
            }
          } else throw new Error('The download reported an unknown setup stage.');
          if (said.textContent !== message) said.textContent = message;
        });
        if (enable) info = await call(endpoint, { enabled: true }, 'PATCH');
        said.textContent = enable ? 'Recording cleanup is on.' : 'Cleanup model downloaded. Turn on recording cleanup when you need it.';
      } catch (error) {
        said.textContent = controller?.signal.aborted ? 'Download cancelled. Recording cleanup is off.' : failure(error);
      } finally {
        controller?.abort();
        controller = null;
        bar.hidden = true;
        busy = false;
        try { await load(); } catch (error) { said.textContent += ' ' + failure(error); sync(); }
      }
    }

    async function removeModel() {
      if (!(await window.GoldfishDialog.confirm({
        message: 'Delete the cleanup model?\n\nThis turns off cleanup and discards cleaned previews. Original and published recordings and existing backups are unchanged.',
        action: 'Delete cleanup model', danger: true
      }))) return;
      busy = true;
      sync();
      try {
        info = await call(endpoint, undefined, 'DELETE');
        said.textContent = 'Cleanup model deleted.';
      } catch (error) { said.textContent = failure(error); }
      finally {
        busy = false;
        try { await load(); } catch (error) { said.textContent += ' ' + failure(error); sync(); }
      }
    }
    sync();
    load().catch((error) => { said.textContent = failure(error); });
  }

  function settingsBackups(p) {
    const backups = section(p, 'Backups', 'Create a copy of your Goldfish library whenever you need one. Copies stay here until you delete them.');
    backups.appendChild(el('p', 'sa-hint', 'Published recordings are included; recordings awaiting review are not. Imported recordings remain private until reviewed and published.'));
    const acts = backups.appendChild(el('div', 'sa-actions'));
    acts.appendChild(link('gs-btn gs-btn--secondary', 'Download library (.zip)', '/api/gf-studio/library/export'));
    acts.appendChild(button('gs-btn gs-btn--secondary', 'Add books and articles from a library .zip…', () => window.GoldfishMenu.addFromZip()));
    const create = acts.appendChild(button('gs-btn gs-btn--primary', 'Create backup', async () => {
      create.disabled = true;
      said.textContent = 'Creating backup…';
      try {
        await call('/api/gf-studio/library/backups', {});
        await load();
        said.textContent = 'Backup created.';
      } catch (err) {
        said.textContent = failure(err);
      } finally {
        create.disabled = false;
      }
    }));
    const said = status(acts);
    const days = backups.appendChild(el('ul', 'sa-links sa-backups'));
    days.appendChild(el('li', 'sa-hint', 'Looking for backups…'));
    async function load() {
      const list = await call('/api/gf-studio/library/backups');
      days.textContent = '';
      if (!list.length) days.appendChild(el('li', 'sa-hint', 'No backups yet.'));
      for (const b of list) {
        const li = days.appendChild(el('li'));
        const when = new Date(b.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        li.appendChild(el('span', '', `${when} · ${size(b.size)}`));
        const actions = li.appendChild(el('div', 'sa-backup-actions'));
        actions.appendChild(link('', 'Download', '/api/gf-studio/library/backups?id=' + encodeURIComponent(b.id)));
        actions.appendChild(button('gs-btn gs-btn--destructive gs-btn--sm', 'Delete', async () => {
          if (!(await window.GoldfishDialog.confirm({
            message: `Delete this backup?\n\nThe backup from ${when} will be permanently deleted.`,
            action: 'Delete backup', danger: true
          }))) return;
          try {
            await call('/api/gf-studio/library/backups?id=' + encodeURIComponent(b.id), undefined, 'DELETE');
            await load();
            said.textContent = 'Backup deleted.';
          } catch (err) {
            said.textContent = failure(err);
          }
        }, `Delete backup from ${when}`));
      }
    }
    load().catch((err) => { days.textContent = ''; days.appendChild(el('li', 'sa-hint', failure(err))); });
  }

  // Studio → Options: how the editor works in every book (NEO's Options, through
  // editor-host.js). Kept in the page until Save changes, as Site → General is.
  function settingsOptions(p) {
    const wrap = p.appendChild(el('div', 'sg so'));
    wrap.appendChild(el('p', 'sa-hint', 'Looking up your options…'));
    window.Studio.options.read().then((info) => { if (wrap.isConnected) optionsForm(wrap, info); })
      .catch((err) => { wrap.textContent = ''; wrap.appendChild(el('p', 'sa-hint', failure(err))); });
  }

  const OPTION_KEYS = ['features', 'markdown', 'nbspMarks', 'writingStyle', 'chapterTitles', 'spellLanguage', 'uiLanguage', 'uiZoom', 'appearance'];
  function optionsForm(wrap, info) {
    const O = window.Studio.options;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const defaults = { ...O.defaults(info.features), appearance: 'dark' };
    let kept = { ...copy(info.values), appearance: window.GoldfishPlatform.appearance.read() };
    let draft = copy(kept);
    let said = '';
    let failed = false;
    let leaving = false;
    const changes = () => OPTION_KEYS.filter((k) => !same(draft[k], kept[k]));
    const atDefaults = () => Object.keys(defaults).every((k) => same(draft[k], defaults[k]));
    unsaved = () => !leaving && changes().length > 0;
    unsaved.where = 'Studio → Options';
    const percent = (z) => new Intl.NumberFormat(info.zoom.locale, { style: 'percent' }).format(z);
    const allOn = () => info.features.every((f) => draft.features[f.key]);
    // each control puts the draft back into itself
    const syncs = [];
    const sync = () => { for (const s of syncs) s(); };

    wrap.textContent = '';
    const jump = sectionJumps(wrap);
    const form = wrap.appendChild(el('form', 'sg-form'));
    form.noValidate = true;
    form.onsubmit = (e) => { e.preventDefault(); saveAll(); };
    const group = (id, name, hint) => {
      const g = form.appendChild(el('section', 'sg-group'));
      g.id = id;
      const about = g.appendChild(el('div', 'sg-about'));
      about.appendChild(el('h3', '', name)).id = id + '-label';
      about.appendChild(el('p', 'sa-hint', hint));
      g.setAttribute('aria-labelledby', id + '-label');
      jump.appendChild(button('gs-tab sg-jump-to', name, () => jumpTo(g)));
      return g.appendChild(el('div', 'sg-fields'));
    };
    const toggle = (box, name, label, hint, get, set) => {
      const id = 'so-' + name.replace(':', '-');
      const { row, input } = switchField(box, id, name, label, hint);
      row.dataset.option = name;
      input.addEventListener('change', () => { set(input.checked); touched(); });
      syncs.push(() => { input.checked = get(); });
    };
    const radios = (box, name, label, hint, list, get, set) => {
      const set_ = box.appendChild(el('fieldset', 'gs-radios'));
      set_.dataset.option = name;
      set_.appendChild(el('legend', 'gs-label', label));
      const inputs = list.map(([value, words]) => {
        const row = set_.appendChild(el('label', 'gs-radio'));
        const input = row.appendChild(el('input'));
        input.type = 'radio';
        input.name = name;
        input.value = value;
        row.appendChild(el('span', '', words));
        input.addEventListener('change', () => { if (input.checked) { set(value); touched(); } });
        return input;
      });
      const help = set_.appendChild(el('span', 'gs-hint', hint));
      help.id = 'so-' + name + '-hint';
      set_.setAttribute('aria-describedby', help.id);
      syncs.push(() => { for (const input of inputs) input.checked = input.value === get(); });
    };
    const choice = (box, name, label, hint, list, get, set) => {
      const id = 'so-' + name;
      const row = box.appendChild(el('div', 'gs-setting'));
      row.dataset.option = name;
      row.appendChild(el('label', 'gs-setting-name', label)).htmlFor = id;
      const pick = row.appendChild(el('select', 'gs-input gs-setting-control'));
      pick.id = id;
      pick.name = name;
      for (const [value, words] of list) pick.appendChild(el('option', '', words)).value = value;
      const help = row.appendChild(el('span', 'gs-hint', hint));
      help.id = id + '-hint';
      pick.setAttribute('aria-describedby', help.id);
      pick.addEventListener('change', () => { set(pick.value); touched(); });
      syncs.push(() => { pick.value = get(); });
    };

    const preferences = group('so-preferences', 'Studio preferences', 'The appearance of this studio on this browser, separate from the public site.');
    toggle(preferences, 'appearance', 'Enable dark mode', 'Applies throughout the studio, including the writing page and sign-in. The editor’s Page menu can change the writing page afterward.',
      () => draft.appearance === 'dark', (on) => { draft.appearance = on ? 'dark' : 'light'; });

    const features = group('so-features', 'Features',
      'Turn on what you use. A feature that is off keeps its menu items, keys and right-click choices out of sight. Anything a book already holds still shows.');
    const all = features.appendChild(button('gs-link so-all', '', () => {
      const on = !allOn();
      for (const f of info.features) draft.features[f.key] = on;
      sync();
      touched();
    }));
    syncs.push(() => { all.textContent = allOn() ? 'Turn all off' : 'Turn all on'; });
    for (const f of info.features) {
      toggle(features, 'feature:' + f.key, f.label, f.desc, () => !!draft.features[f.key], (on) => { draft.features[f.key] = on; sync(); });
    }

    const writing = group('so-writing', 'Writing', 'What happens as you type, and how a new book or article begins.');
    toggle(writing, 'markdown', 'Markdown emphasis', '*italic* and **bold** typed as you write become italic and bold.',
      () => draft.markdown, (on) => { draft.markdown = on; });
    toggle(writing, 'nbspMarks', 'Non-breaking marks', 'Tint the spaces and hyphens that hold a line together.',
      () => draft.nbspMarks, (on) => { draft.nbspMarks = on; });
    radios(writing, 'writingStyle', 'A new book or article opens to', 'A blank first chapter to write in, or the outline to plan in first.',
      [['pantser', 'A blank page'], ['plotter', 'The outline']], () => draft.writingStyle, (v) => { draft.writingStyle = v; });
    // (an export setting: there only while More exports is on)
    const titles = writing.appendChild(el('div', 'so-when'));
    toggle(titles, 'chapterTitles', 'Chapter titles only', 'Exports show a chapter’s own title, without “Chapter 7” before it.',
      () => draft.chapterTitles, (on) => { draft.chapterTitles = on; });
    syncs.push(() => { titles.hidden = !draft.features.exports; });

    const language = group('so-language', 'Language and size', 'The editor’s own words, the dictionary your writing is checked against, and how large the controls around the page are.');
    if (info.uiLanguages.length) {
      choice(language, 'uiLanguage', 'Interface language', 'The editor’s menus, panes and messages. Saving reloads the page.',
        info.uiLanguages.map((l) => [l.code, l.name]), () => draft.uiLanguage, (v) => { draft.uiLanguage = v; });
    }
    choice(language, 'spellLanguage', 'Spellcheck language', 'Also sets the quotation marks typed for you.',
      info.spellLanguages.map((l) => [l.code, l.name]), () => draft.spellLanguage, (v) => { draft.spellLanguage = v; });
    const sizeField = language.appendChild(el('div', 'gs-setting so-size'));
    sizeField.dataset.option = 'uiZoom';
    sizeField.appendChild(el('span', 'gs-setting-name', 'Interface size')).id = 'so-size-label';
    const steps = sizeField.appendChild(el('div', 'gs-setting-control so-steps'));
    steps.setAttribute('role', 'group');
    steps.setAttribute('aria-labelledby', 'so-size-label');
    steps.setAttribute('aria-describedby', 'so-size-hint');
    const zoomTo = (direction) => { draft.uiZoom = O.zoomStep(draft.uiZoom, direction); sync(); touched(); };
    const actual = steps.appendChild(button('gs-link so-zoom-reset', 'Reset to 100%', () => { zoomTo(0); larger.focus(); }));
    const smaller = steps.appendChild(button('gs-icon-btn gs-i gs-i-minus', '', () => zoomTo(-1), 'Smaller'));
    const shown = steps.appendChild(el('output', 'so-zoom'));
    shown.setAttribute('aria-live', 'polite');
    const larger = steps.appendChild(button('gs-icon-btn gs-i gs-i-plus', '', () => zoomTo(1), 'Larger'));
    sizeField.appendChild(el('span', 'gs-hint', 'The bars, menus and panes, from 90% to 300%. The words on the page have their own size, in the editor’s View menu.')).id = 'so-size-hint';
    syncs.push(() => {
      shown.textContent = percent(draft.uiZoom);
      smaller.disabled = draft.uiZoom <= info.zoom.min;
      larger.disabled = draft.uiZoom >= info.zoom.max;
      actual.hidden = draft.uiZoom === 1;
    });

    // the one place it is saved from, in reach however far down the form
    const bar = wrap.appendChild(el('div', 'gs-savebar sg-bar'));
    const barSaid = bar.appendChild(el('span', 'sg-said'));
    barSaid.setAttribute('role', 'status');
    const acts = bar.appendChild(el('div', 'sa-actions'));
    const resetBtn = acts.appendChild(button('gs-btn gs-btn--tertiary so-reset', 'Reset to defaults', () => {
      draft = { ...draft, ...copy(defaults) };
      failed = false;
      sync();
      touched('Defaults filled in, apart from the languages. Save changes to keep them.');
    }));
    const discardBtn = acts.appendChild(button('gs-btn gs-btn--secondary sg-discard', 'Discard', () => {
      draft = copy(kept);
      failed = false;
      sync();
      touched('Changes discarded.');
    }));
    const saveBtn = acts.appendChild(button('gs-btn gs-btn--primary sg-save', 'Save changes', () => saveAll()));

    function touched(words = '') {
      said = words;
      status();
    }
    function status() {
      const n = changes().length;
      barSaid.textContent = said || (n ? 'Unsaved changes. The editor works as before until you save.' : 'All changes saved.');
      barSaid.classList.toggle('sg-dirty', !!n && !said);
      barSaid.classList.toggle('hb-error', failed && !!said);
      saveBtn.disabled = !n;
      discardBtn.disabled = !n;
      resetBtn.disabled = atDefaults();
    }

    async function saveAll() {
      const keys = changes();
      if (!keys.length) return;
      const body = {};
      for (const k of keys) {
        body[k] = k === 'features'
          ? Object.fromEntries(Object.entries(draft.features).filter(([key, on]) => kept.features[key] !== on))
          : draft[k];
      }
      saveBtn.disabled = true;
      leaving = 'uiLanguage' in body;
      try {
        if ('appearance' in body) {
          window.GoldfishPlatform.appearance.save(body.appearance);
          kept.appearance = body.appearance;
          delete body.appearance;
        }
        const { reloading } = Object.keys(body).length ? await O.apply(body) : { reloading: false };
        if (reloading) { touched('Saved. The page reloads in the new language…'); return; }
        kept = { ...copy((await O.read()).values), appearance: window.GoldfishPlatform.appearance.read() };
        draft = copy(kept);
        failed = false;
        sync();
        touched('Saved. Every book follows these options now.');
      } catch (err) {
        leaving = false;
        // what was applied stays applied; what was not is still a change to save
        const now = await O.read().catch(() => null);
        if (now) kept = { ...copy(now.values), appearance: window.GoldfishPlatform.appearance.read() };
        failed = true;
        touched(failure(err));
      }
    }

    sync();
    status();
  }

  // Studio → Shortcuts: the editor's keys, for the features that are on
  function settingsShortcuts(p) {
    const s = p.appendChild(el('div', 'sg ss'));
    const lead = s.appendChild(el('p', 'sa-hint', 'Looking up the keys…'));
    window.Studio.shortcuts().then((keys) => {
      if (!s.isConnected) return;
      lead.textContent = `The editor’s keys, for the features turned on in Options. Press ${keys.help} anywhere in the studio to see them over the page.`;
      const legend = s.appendChild(el('p', 'sa-hint ss-legend', keys.legend));
      legend.setAttribute('aria-hidden', 'true');
      const jump = sectionJumps(s);
      const list = s;
      keys.sections.forEach((group, i) => {
        const g = list.appendChild(el('section', 'sg-group ss-group'));
        g.setAttribute('aria-labelledby', 'ss-' + i);
        g.appendChild(el('div', 'sg-about')).appendChild(el('h3', '', group.title)).id = 'ss-' + i;
        jump.appendChild(button('gs-tab sg-jump-to', group.title, () => jumpTo(g)));
        const dl = g.appendChild(el('dl', 'sg-fields ss-list'));
        for (const row of group.rows) {
          const line = dl.appendChild(el('div', 'gs-row ss-row'));
          const dt = line.appendChild(el('dt', '', row.label));
          if (row.detail) dt.appendChild(el('span', 'sa-hint', row.detail));
          const dd = line.appendChild(el('dd'));
          row.keys.forEach((key, k) => {
            if (k) dd.appendChild(el('span', 'ss-or', keys.or));
            // (the symbols are shown; their names are read)
            dd.appendChild(el('kbd', 'gs-kbd', key.shown)).setAttribute('aria-hidden', 'true');
            dd.appendChild(el('span', 'visually-hidden', key.name));
          });
        }
      });
    }).catch((err) => { lead.textContent = failure(err); });
  }

  function settingsAbout(p) {
    const about = section(p, BUILD.name);
    window.GoldfishAbout.draw(about, 'h4');
  }

  /* ======================= RECOMMENDED ACTIONS ======================= */

  // Under the bar: a database update this version needs, and a newer Goldfish to deploy.
  function recommendedActions() {
    const box = el('section');
    box.id = 'goldfish-alerts';
    box.setAttribute('aria-label', 'Recommended actions');
    shelf.prepend(box);
    const DISMISSED = 'goldfish-dismissed-release';
    const dismissed = () => { try { return localStorage.getItem(DISMISSED); } catch { return null; } };
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    let updated = false;

    function alert(title, detail) {
      const item = box.appendChild(el('div', 'gs-alert'));
      const words = item.appendChild(el('div', 'gs-alert-words'));
      const heading = words.appendChild(el('p', 'gs-alert-title', title));
      heading.id = 'goldfish-alert-' + box.children.length;
      item.setAttribute('role', 'group');
      item.setAttribute('aria-labelledby', heading.id);
      const said = words.appendChild(el('p', 'gs-alert-detail', detail));
      return { item, said, actions: item.appendChild(el('div', 'gs-alert-actions')) };
    }

    function draw(state) {
      box.textContent = '';
      const pending = state.database.pending;
      if (pending.length) {
        const db = alert('Update your database',
          `This version of Goldfish needs ${plural(pending.length, 'database update', 'database updates')}. Some features may not work until ${pending.length === 1 ? 'it is' : 'they are'} applied.`);
        const status = db.actions.appendChild(el('span', 'sa-status'));
        status.setAttribute('role', 'status');
        const run = db.actions.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm', 'Update database', async () => {
          if (!(await window.GoldfishDialog.confirm({
            title: 'Update the database?',
            body: `Goldfish will apply ${plural(pending.length, 'update', 'updates')} that this version needs. Database updates cannot be undone from the studio, so make sure your host has a recent backup of the database first.\n\nKeep this page open until it finishes.`,
            action: 'Update database',
          }))) return;
          run.disabled = true;
          run.textContent = 'Updating…';
          status.textContent = '';
          try {
            const next = await call('/api/gf-studio/maintenance', { action: 'migrate' });
            updated = true;
            draw(next);
          } catch (err) {
            run.disabled = false;
            run.textContent = 'Try again';
            status.textContent = failure(err);
          }
        }));
      } else if (updated) {
        const done = alert('Your database is up to date', 'Goldfish applied the updates this version needs.');
        done.actions.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm', 'Dismiss', () => { updated = false; draw(state); }));
      }
      const release = state.update;
      if (release && dismissed() !== release.version) {
        const next = alert(`${release.name} is available`,
          `You have ${state.version}. To update, deploy the new release the way Goldfish was installed; your library and settings stay in the database.`);
        next.actions.appendChild(link('gs-link', 'Release notes', release.url, true));
        next.actions.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm', 'Dismiss', () => {
          try { localStorage.setItem(DISMISSED, release.version); } catch { /* shown again next time */ }
          draw(state);
        }));
      }
    }

    call('/api/gf-studio/maintenance', undefined, 'GET').then(draw)
      .catch((err) => console.warn('Recommended actions are unavailable:', failure(err)));
  }

  document.addEventListener('DOMContentLoaded', () => {
    shelf = document.querySelector('#bookshelf-view');
    host = shelf.appendChild(el('div'));
    host.id = 'goldfish-view';
    recommendedActions();
    nav = document.body.appendChild(el('nav'));
    nav.id = 'goldfish-nav';
    nav.setAttribute('aria-label', 'Studio');
    const tabs = nav.appendChild(el('div', 'sn-tabs'));
    tabs.appendChild(window.GoldfishAbout.logo('icon', BUILD.name)).classList.add('sn-logo');
    for (const [view, name] of TABS) tabs.appendChild(link('', name, '#' + view)).dataset.view = view;
    const side = nav.appendChild(el('div', 'sn-side'));
    side.appendChild(link('gs-link gs-link--quiet', 'View site', '/', true));
    side.appendChild(button('gs-link gs-link--quiet', 'Sign out', () => window.GoldfishMenu.signOut()));
    window.addEventListener('hashchange', show);
    window.addEventListener('beforeunload', (e) => {
      if (unsaved && unsaved()) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('goldfish-status', fillItems);
    show();
  });
})();
