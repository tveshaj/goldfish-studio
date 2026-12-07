/* Studio → Connected apps (docs/mcp-connector.md): the switch, the apps that are connected
   and a way to connect one, the house style every app reads, and the History of what they
   did. Builds from gs-* components; admin.css (sc-*) only places them. */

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
  async function call(path, body, method = body === undefined ? 'GET' : 'POST') {
    const res = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('You are signed out. Reload the page and sign in again.');
    if (!res.ok) throw new Error((data && data.error) || 'The server answered ' + res.status);
    return data.result;
  }
  const API = '/api/gf-studio/mcp';
  const failure = (err) => String((err && err.message) || err);

  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  function ago(iso) {
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    if (s < 172800) return 'yesterday';
    return day(iso);
  }
  const ACCESS = { read: 'Read', edit: 'Edit drafts', publish: 'Edit and publish' };
  const KIND = { read: 'Read', edit: 'Edit', merge: 'Merge', publish: 'Publish', deferred: 'Handed back', refused: 'Refused' };

  // what a writer pastes into each app; the address is this studio's own
  const RULES = 'Read the house style (goldfish://site/style) before you edit anything. Edit paragraph by paragraph, never a whole chapter. Never publish without showing me the review and getting my yes.';
  const APPS = (address, origin, name) => [
    { id: 'claude', name: 'Claude', how: 'Claude app, Claude Code',
      prompt: `Connect to my Goldfish Studio so you can help with my writing.\n\nAdd a remote MCP server named "${name}" at ${address} (Streamable HTTP). It signs in with OAuth: when a Goldfish sign-in page opens in my browser, I’ll approve it there.\n\nOnce connected, list my books and articles. ${RULES}`,
      fallback: 'In the Claude app, add it under Settings → Connectors → Add custom connector, with the address below.', address: true },
    { id: 'gemini', name: 'Gemini', how: 'Gemini CLI',
      prompt: `Connect to my Goldfish Studio so you can help with my writing.\n\nAdd an MCP server named "${name}" to your settings with httpUrl ${address}. It signs in with OAuth: when a Goldfish sign-in page opens in my browser, I’ll approve it there. If there’s no browser here, use the device code it offers and I’ll enter it on the Goldfish page.\n\nOnce connected, list my books and articles. ${RULES}`,
      fallback: 'Or add it yourself in ~/.gemini/settings.json under mcpServers.' },
    { id: 'antigravity', name: 'Antigravity', how: 'agent',
      prompt: `Connect to my Goldfish Studio so you can help with my writing.\n\nAdd a remote MCP server named "${name}" with serverUrl ${address} to your MCP configuration. It signs in with OAuth: when a Goldfish sign-in page opens in my browser, I’ll approve it there.\n\nOnce connected, list my books and articles. ${RULES}`,
      fallback: 'Or add it yourself in the agent panel → MCP servers → Manage → View raw config.' },
    { id: 'chatgpt', name: 'ChatGPT', how: 'connector',
      prompt: `I’ve added my Goldfish Studio as a connector. Use it to help with my writing.\n\nFirst, list my books and articles. ${RULES}`,
      fallback: `ChatGPT can’t add a connector itself. First add one under Settings → Connectors → Create, named ${name}, with the address below, then paste the prompt into a new chat.`, address: true },
    { id: 'custom', name: 'Custom', how: 'any MCP app',
      prompt: `Connect to my Goldfish Studio, an MCP server for my writing.\n\nName: ${name}\nAddress: ${address}\nTransport: Streamable HTTP\nSign-in: OAuth 2.1 with PKCE. Discovery at ${origin}/.well-known/oauth-protected-resource. A device code is available for machines without a browser.\n\nOnce connected, list my books and articles. ${RULES}`,
      fallback: 'Apps that can’t add servers themselves need the address added in their own settings.', address: true },
  ];

  async function copy(btn, text, field) {
    try { await navigator.clipboard.writeText(text); } catch { if (field) field.select(); return; }
    const was = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = was; }, 1500);
  }

  function section(layout, id, title, hint) {
    const s = layout.appendChild(el('section', 'sg-group'));
    s.id = id;
    const about = s.appendChild(el('div', 'sg-about'));
    about.appendChild(el('h3', '', title)).id = id + '-heading';
    about.appendChild(el('p', 'sa-hint', hint));
    s.setAttribute('aria-labelledby', id + '-heading');
    return s.appendChild(el('div', 'sg-fields'));
  }

  function page(p) {
    const root = p.appendChild(el('div', 'sc'));
    root.appendChild(el('p', 'sa-hint', 'Loading connected apps…'));
    let state = null;
    const draw = (next) => {
      state = next;
      root.textContent = '';
      render(root, state, draw);
    };
    call(API).then(draw).catch((err) => { root.textContent = ''; root.appendChild(el('p', 'sa-status', failure(err))).setAttribute('role', 'status'); });
  }

  function render(root, state, draw) {
    const top = root.appendChild(el('div', 'sg'));
    const sw = section(top, 'sc-ai', 'AI connections', 'Let AI apps like Claude, Gemini and ChatGPT work in your studio, with your permission.');
    const { input } = window.GoldfishPlatform.switchField(sw, 'sc-enabled', 'mcp_enabled', 'Allow AI apps to connect',
      'Off by default. When on, apps you approve can read your library and edit drafts alongside you. Publishing is a separate permission you choose when connecting, and even then only with your yes. Apps never change your theme or settings, or delete anything.');
    input.checked = state.enabled;
    const said = sw.appendChild(el('p', 'sa-status sc-said'));
    said.setAttribute('role', 'status');
    if (!state.secure) {
      said.textContent = 'This studio is served over plain HTTP, so apps can’t connect to it safely. Serve it over HTTPS to turn this on.';
      input.disabled = !state.enabled;
    }
    input.onchange = async () => {
      if (!input.checked && state.connections.length) {
        const ok = await window.GoldfishDialog.confirm({
          message: 'Turn off AI connections?\n\nEvery connected app stops working at once. They work again when you turn this back on.',
          action: 'Turn off', danger: true,
        });
        if (!ok) { input.checked = true; return; }
      }
      input.disabled = true;
      try { draw(await call(API, { enabled: input.checked })); } catch (err) { input.checked = !input.checked; input.disabled = false; said.textContent = failure(err); }
    };

    if (state.enabled) apps(root, state, draw);

    const bottom = root.appendChild(el('div', 'sg sc-bottom'));
    if (state.enabled) houseStyle(section(bottom, 'sc-style', 'House style', 'A note every app reads before it writes.'), state);
    historyList(section(bottom, 'sc-history', 'History', 'Everything connected apps did, newest first. Kept for 90 days.'), state);
  }

  function apps(root, state, draw) {
    const box = root.appendChild(el('section', 'sc-apps'));
    box.setAttribute('aria-labelledby', 'sc-apps-heading');
    const connectApp = () => wizard(state, draw);
    if (!state.connections.length) {
      const hero = box.appendChild(el('div', 'gs-card sc-first'));
      hero.appendChild(el('h3', '', 'Connect your first app')).id = 'sc-apps-heading';
      hero.appendChild(el('p', 'sa-hint', 'An AI app can read your library, edit drafts while you write, and arrange your home page. Before anything goes live, it shows you exactly what will change and waits for your yes.'));
      const two = hero.appendChild(el('div', 'sc-two'));
      for (const [label, list] of [
        ['It can', ['Read and search your books and articles', 'Edit paragraph by paragraph, beside you', 'Publish once you’ve seen the review and said yes']],
        ['It can’t', ['Touch your theme, settings or account', 'Delete anything', 'Publish without asking']],
      ]) {
        const col = two.appendChild(el('div'));
        col.appendChild(el('p', 'gs-label', label));
        const ul = col.appendChild(el('ul', 'sc-list'));
        for (const t of list) ul.appendChild(el('li', '', t));
      }
      hero.appendChild(button('gs-btn gs-btn--primary', 'Connect an app', connectApp));
      return;
    }
    const head = box.appendChild(el('div', 'sc-head'));
    const words = head.appendChild(el('div'));
    words.appendChild(el('h3', '', 'Connected apps')).id = 'sc-apps-heading';
    words.appendChild(el('p', 'sa-hint', `${state.connections.length} connected. Each lasts while it’s used and ends after 14 days unused. Changing your password ends them all.`));
    head.appendChild(button('gs-btn gs-btn--primary', 'Connect an app', connectApp));
    const grid = box.appendChild(el('div', 'sc-cards'));
    for (const c of state.connections) {
      const card = grid.appendChild(el('article', 'gs-card sc-card'));
      const top = card.appendChild(el('div', 'sc-card-top'));
      top.appendChild(el('h4', '', c.app));
      top.appendChild(el('span', 'gs-badge', ACCESS[c.access] || 'Read'));
      card.appendChild(el('p', 'sa-hint', `${c.via === 'device' ? 'Device code' : 'Browser sign-in'} · last used ${ago(c.lastUsedAt)} · ends ${day(c.endsAt)} if unused`));
      if (c.last) {
        const last = card.appendChild(el('p', 'sc-card-last'));
        last.appendChild(el('span', 'sc-kind sc-kind--' + c.last.kind, KIND[c.last.kind] || c.last.kind));
        last.append(' ' + c.last.summary);
      }
      const acts = card.appendChild(el('div', 'sa-actions'));
      acts.appendChild(button('gs-btn gs-btn--tertiary gs-btn--sm', 'Activity', () => document.getElementById('sc-history')?.scrollIntoView({ block: 'start' })));
      acts.appendChild(button('gs-btn gs-btn--destructive gs-btn--sm', 'Revoke', async () => {
        const ok = await window.GoldfishDialog.confirm({
          message: `Revoke ${c.app}?\n\n${c.app} stops working at once and has to be connected again to come back. What it already did stays in the History.`,
          action: 'Revoke', danger: true,
        });
        if (ok) draw(await call(`${API}/connections/${encodeURIComponent(c.id)}`, undefined, 'DELETE'));
      }, `Revoke ${c.app}`));
    }
    if (state.connections.length > 1) {
      box.appendChild(el('div', 'sa-actions sc-after')).appendChild(button('gs-btn gs-btn--destructive', 'Disconnect all', async () => {
        const ok = await window.GoldfishDialog.confirm({
          message: `Disconnect all ${state.connections.length} apps?\n\nEvery app stops working at once. Changing your password does the same.`,
          action: 'Disconnect all', danger: true,
        });
        if (ok) draw(await call(`${API}/connections`, undefined, 'DELETE'));
      }));
    }
  }

  function houseStyle(box, state) {
    const label = box.appendChild(el('label', 'sa-field'));
    label.appendChild(el('span', 'sa-field-name', 'House style'));
    const text = label.appendChild(el('textarea', 'gs-input'));
    text.rows = 4;
    text.maxLength = 2000;
    text.value = state.houseStyle;
    text.placeholder = 'British spelling. Short paragraphs. Never “delve”.';
    label.appendChild(el('span', 'sa-hint', 'Every connected app reads this before it edits: spelling, tone, words to avoid.'));
    const row = box.appendChild(el('div', 'sa-actions'));
    const save = row.appendChild(button('gs-btn gs-btn--secondary', 'Save house style', async () => {
      save.disabled = true;
      try {
        const next = await call(API, { houseStyle: text.value });
        state.houseStyle = next.houseStyle;
        said.textContent = 'House style saved.';
      } catch (err) { said.textContent = failure(err); }
      sync();
    }));
    const said = row.appendChild(el('span', 'sa-status'));
    said.setAttribute('role', 'status');
    const sync = () => { save.disabled = text.value === state.houseStyle; };
    text.oninput = () => { said.textContent = ''; sync(); };
    sync();
  }

  function historyList(box, state) {
    if (!state.history.length) { box.appendChild(el('div', 'gs-empty', 'Nothing yet. What connected apps do shows here.')); return; }
    for (const h of state.history) {
      const row = box.appendChild(el('div', 'gs-row sc-entry'));
      row.appendChild(el('span', 'sa-hint sc-when', ago(h.at))).title = new Date(h.at).toLocaleString();
      const words = row.appendChild(el('div', 'sc-entry-words'));
      const head = words.appendChild(el('div', 'sc-entry-head'));
      head.appendChild(el('span', 'sc-kind sc-kind--' + h.kind, KIND[h.kind] || h.kind));
      head.append(' ' + h.summary + (h.count > 1 ? ` (and ${h.count - 1} more)` : ''));
      words.appendChild(el('div', 'sa-hint', [h.app, h.detail].filter(Boolean).join(' · ')));
      if (h.saw) {
        // what the app showed the writer before publishing, and what they said
        const saw = words.appendChild(el('details', 'sa-hint sc-saw'));
        saw.appendChild(el('summary', '', 'What you were shown'));
        saw.appendChild(el('p', 'sc-saw-review', h.saw.review));
        for (const w of h.saw.warnings) saw.appendChild(el('p', '', '⚠ ' + w));
        saw.appendChild(el('p', '', `Preview ${h.saw.preview}. You said: “${h.saw.reply}”`));
      }
    }
  }

  // Connect an app: pick it, paste its prompt, and wait for it to sign in
  function wizard(state, draw) {
    const origin = state.address.replace(/\/api\/mcp$/, '');
    const known = new Set(state.connections.map((c) => c.id));
    let polling = null;
    const dialog = window.GoldfishDialog.open({ cls: 'sc-wizard', content: (d) => {
      window.GoldfishDialog.title(d, d.appendChild(el('h2', '', 'Connect an app')));
    } });
    dialog.addEventListener('close', () => { clearInterval(polling); call(API).then(draw).catch(() => {}); });
    const body = dialog.appendChild(el('div'));
    const foot = dialog.appendChild(el('div', 'gs-dialog-foot'));
    const step = (n, words) => body.appendChild(el('p', 'sa-hint', `Step ${n} of 3 · ${words}`));

    const one = () => {
      clearInterval(polling);
      body.textContent = ''; foot.textContent = '';
      step(1, 'Which app?');
      const grid = body.appendChild(el('div', 'sc-choices'));
      for (const app of APPS(state.address, origin, state.serverName || 'goldfish')) {
        const choice = grid.appendChild(button('sc-choice', '', () => two(app)));
        choice.appendChild(el('span', 'sc-choice-name', app.name));
        choice.appendChild(el('span', 'sa-hint', app.how));
      }
      foot.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel', () => dialog.close()));
      grid.firstChild.focus();
    };
    const two = (app) => {
      clearInterval(polling);
      body.textContent = ''; foot.textContent = '';
      step(2, `In ${app.name}`);
      body.appendChild(el('p', 'sa-hint', `Paste this into a new ${app.id === 'custom' ? 'chat in your app' : app.name + ' chat'}:`));
      const field = body.appendChild(el('textarea', 'gs-input sc-prompt'));
      field.readOnly = true;
      field.rows = 9;
      field.value = app.prompt;
      field.setAttribute('aria-label', `Prompt for ${app.name}`);
      const acts = body.appendChild(el('div', 'sa-actions sc-prompt-acts'));
      const copyPrompt = acts.appendChild(button('gs-btn gs-btn--secondary', 'Copy prompt', () => copy(copyPrompt, app.prompt, field)));
      body.appendChild(el('p', 'sa-hint sc-fallback', app.fallback));
      if (app.address) {
        const row = body.appendChild(el('div', 'sc-address'));
        row.appendChild(el('code', 'sc-code', state.address));
        const copyAddress = row.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm', 'Copy address', () => copy(copyAddress, state.address)));
      }
      foot.appendChild(button('gs-btn gs-btn--tertiary', 'Back', one));
      foot.appendChild(button('gs-btn gs-btn--primary', 'I’ve pasted it', () => three(app)));
      copyPrompt.focus();
    };
    const three = (app) => {
      body.textContent = ''; foot.textContent = '';
      step(3, 'Waiting for the app');
      const wait = body.appendChild(el('div', 'sc-wait'));
      wait.setAttribute('role', 'status');
      wait.appendChild(el('span', 'gs-spinner'));
      const words = wait.appendChild(el('span', '', `Waiting for ${app.name} to sign in. A Goldfish page opens in your browser for you to approve it.`));
      foot.appendChild(button('gs-btn gs-btn--tertiary', 'Back', () => two(app)));
      const done = foot.appendChild(button('gs-btn gs-btn--primary', 'Close', () => dialog.close()));
      polling = setInterval(async () => {
        try {
          const next = await call(API);
          const fresh = next.connections.find((c) => !known.has(c.id));
          if (!fresh) return;
          clearInterval(polling);
          wait.querySelector('.gs-spinner')?.remove();
          words.textContent = `${fresh.app} is connected${fresh.access === 'publish' ? ', and can edit and publish with your yes' : fresh.access === 'edit' ? ', and can edit drafts' : ' to read'}.`;
          done.focus();
        } catch { /* keep waiting */ }
      }, 3000);
    };
    one();
  }

  window.GoldfishConnectedApps = { page };
})();
