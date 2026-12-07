/* NEO's menu bar: the template buildMenu() makes in main.js, and the state
   the window reports to tick it. scripts/build-studio.mjs puts that code, as
   it is, where the mark below stands; around it are stand-ins for the parts
   of Electron it touches. web-menu.js draws what it builds. */

window.GoldfishMenuCore = (() => {
  const plat = (navigator.platform || '').toLowerCase();
  const process = { platform: plat.includes('mac') ? 'darwin' : plat.includes('win') ? 'win32' : 'linux' };

  const handlers = {};
  const ipcMain = {
    on: (channel, fn) => { handlers[channel] = fn; },
    handle: (channel, fn) => { handlers[channel] = fn; }
  };
  const logError = (source, err) => console.error('[neo menu]', source, err);

  // settings.json on the desktop: this browser's own, here
  // (stored names from before the rename, kept so settings carry over)
  const SETTINGS = 'neo-web-settings';
  const readSettings = () => { try { return JSON.parse(localStorage.getItem(SETTINGS) || '{}'); } catch { return {}; } };
  const writeSettings = (obj) => { try { localStorage.setItem(SETTINGS, JSON.stringify(obj)); } catch { /* storage off */ } };

  const roomColor = (theme) => (theme === 'light' ? '#efede8' : '#191919');
  const win = {
    webContents: { send: (_channel, msg) => window.GoldfishBridge.deliver(msg) },
    isDestroyed: () => false,
    isFullScreen: () => !!document.fullscreenElement,
    setFullScreen: (on) => {
      const done = on ? document.documentElement.requestFullscreen() : document.exitFullscreen();
      if (done && done.catch) done.catch(() => {});
    },
    setBackgroundColor: () => {}
  };
  const BrowserWindow = { getFocusedWindow: () => win, getAllWindows: () => [win], fromWebContents: () => win };
  const require = () => ({ systemPreferences: { setUserDefault() {} } });
  const setImmediate = (fn) => setTimeout(fn, 0);

  // What the desktop does with a computer of its own, and a tab can't:
  // these items stay out of the bar (named by their English text, the key
  // every language's label is found by)
  const NOT_HERE = new Set([
    'Email Draft to Myself', 'Email Settings…', 'Library Folder…', 'Cover Art…', 'Import Manuscripts…',
    'Paperback for KDP…', 'NEO for iPad and iPhone…', 'Check for Update…',
    // (the desktop app's release notes)
    'What’s New in NEO…'
  ]);
  const hidden = new Set();
  const t = (s, vars) => {
    const out = window.NeoI18n.t(s, vars);
    if (NOT_HERE.has(s)) hidden.add(out);
    return out;
  };

  const listLanguages = () => (window.GOLDFISH_BUILD || {}).locales || [];
  let uiLanguage = 'en';
  function setUiLanguage(code) {
    try { localStorage.setItem('neo-web-ui-language', code); } catch { /* storage off */ }
    sendToWindow({ type: 'uiLanguage', value: code });
  }
  const chooseLibraryFolder = async () => {};
  const showPocketInfo = async () => {};

  // (macOS adds items of its own to a native Edit menu; there is none here)
  const editMenuState = { index: -1, ours: [], edit: null };
  const menuTitle = (s) => s;
  const watchEditMenu = () => {};
  const hideSystemEditItems = () => {};
  const shaped = (items) => ({
    items: items.map((it) => ({ ...it, submenu: Array.isArray(it.submenu) ? Object.assign(shaped(it.submenu), { on() {} }) : undefined }))
  });
  const Menu = {
    buildFromTemplate: (template) => Object.assign(shaped(template), { template }),
    setApplicationMenu: (menu) => { if (window.GoldfishMenu) window.GoldfishMenu.render(menu.template, hidden); }
  };

  /*__NEO_MAIN_JS__*/

  return {
    // what the window tells the main process, and what it hears back
    ipc(channel, ...args) {
      const fn = handlers[channel];
      if (!fn) return undefined;
      const e = { sender: {}, returnValue: undefined };
      const out = fn(e, ...args);
      return e.returnValue !== undefined ? e.returnValue : out;
    },
    build() {
      uiLanguage = window.NeoI18n.getLocale();
      try { buildMenu(); } catch (err) { logError('menu', err); }
    }
  };
})();
