/* Addresses for the editor and its Publish panel, alongside the shelf's hashes. */
(() => {
  let suspended = 0;
  const indexKey = 'goldfishRouteIndex';
  let position = Number.isInteger(history.state?.[indexKey]) ? history.state[indexKey] : 0;
  history.replaceState({ ...history.state, [indexKey]: position }, '');
  const editorHash = (id) => '#edit/' + encodeURIComponent(id);
  const publishHash = (id) => '#publish/' + encodeURIComponent(id);
  const currentBook = () => window.Studio.editor.book();
  async function withoutUpdates(fn) {
    suspended++;
    try { return await fn(); } finally { suspended--; }
  }
  function push(hash) {
    if (suspended || location.hash === hash) return;
    position++;
    history.pushState({ ...history.state, [indexKey]: position }, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  function index() {
    if (Number.isInteger(history.state?.[indexKey])) return history.state[indexKey];
    const next = position + 1;
    history.replaceState({ ...history.state, [indexKey]: next }, '');
    return next;
  }
  function cancel(hash, target) {
    if (target !== position) { history.go(position - target); return true; }
    history.replaceState(history.state, '', hash || location.pathname);
    return false;
  }
  function parse(hash) {
    const match = /^#(edit|publish)\/([^/]+)$/.exec(hash);
    if (!match) return null;
    try { return { view: match[1], id: decodeURIComponent(match[2]) }; }
    catch { return null; }
  }
  async function show(hash) {
    const route = parse(hash);
    if (!route && /^#(edit|publish)(\/|$)/.test(hash)) {
      window.GoldfishBridge.say('This studio address is not valid.', 6000);
      return { allowed: false };
    }
    try { return await withoutUpdates(async () => {
      if (window.GoldfishPublish.isOpen() &&
          (!route || route.view !== 'publish' || currentBook()?.id !== route.id)) {
        if (!(await window.GoldfishPublish.leave())) return { allowed: false };
      }
      if (!route) {
        if (currentBook()) await window.Studio.editor.close();
        return { allowed: true, handled: false };
      }
      await window.Studio.options.ready();
      if (!currentBook() || currentBook().id !== route.id) {
        if (!(await window.Studio.editor.open(route.id))) return { allowed: false };
      }
      if (route.view === 'publish' && !window.GoldfishPublish.isOpen()) {
        if (!(await window.GoldfishPublish.open(route.id))) return { allowed: false };
      }
      return { allowed: true, handled: true };
    }); } catch (err) {
      console.error('Could not open studio view:', err);
      window.GoldfishBridge.say('Could not open this studio view. ' + String((err && err.message) || err), 6000);
      return { allowed: false };
    }
  }
  window.GoldfishNavigation = {
    show, withoutUpdates, index, cancel, accept: (target) => { position = target; },
    editorOpened: (id) => push(editorHash(id)),
    editorClosed: () => push('#library'),
    publishOpened: (id) => push(publishHash(id)),
    publishClosed: (back) => push(back)
  };
})();
