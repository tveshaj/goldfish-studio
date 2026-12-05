/* While the library is read, the shelves show placeholder covers in the shape they had last
   time; NEO's first drawing of the shelves (app/shelf.js: renderShelves) replaces them whole.
   Runs as soon as it loads: #shelves is already on the page, and NEO has not started yet. */
(() => {
  const SHAPE = 'goldfish-shelf-shape';
  const shelves = document.getElementById('shelves');
  if (!shelves) return;

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // how many covers each shelf held when it was last drawn (counts only)
  function shape() {
    try {
      const kept = JSON.parse(localStorage.getItem(SHAPE) || 'null');
      if (Array.isArray(kept) && kept.length && kept.every((n) => Number.isInteger(n) && n >= 0)) {
        return kept.slice(0, 8).map((n) => Math.min(n, 12));
      }
    } catch { /* a first look */ }
    return [3];
  }

  const waiting = () => !!shelves.querySelector('.gs-shelf-wait');
  shelves.setAttribute('aria-busy', 'true');
  const built = document.createDocumentFragment();
  built.appendChild(el('span', 'visually-hidden gs-shelf-wait', 'Loading your library…')).setAttribute('role', 'status');
  for (const covers of shape()) {
    const shelf = built.appendChild(el('section', 'shelf gs-shelf-wait'));
    shelf.setAttribute('aria-hidden', 'true');
    shelf.appendChild(el('span', 'shelf-label gs-skeleton gs-skeleton--line'));
    const row = shelf.appendChild(el('div', 'shelf-books'));
    for (let i = 0; i < covers; i++) row.appendChild(el('span', 'gs-skeleton gs-skeleton--cover'));
  }
  shelves.replaceChildren(built);

  // the real shelves are in: remember their shape for next time
  new MutationObserver(() => {
    if (waiting()) return;
    shelves.removeAttribute('aria-busy');
    const counts = [...shelves.querySelectorAll(':scope > .shelf')].map((s) => s.querySelectorAll('.book').length);
    if (counts.length) { try { localStorage.setItem(SHAPE, JSON.stringify(counts)); } catch { /* a nicety */ } }
  }).observe(shelves, { childList: true });

  // the library could not be read: the placeholders say so instead of waiting forever
  function failed() {
    if (!waiting()) return;
    shelves.removeAttribute('aria-busy');
    const note = el('p', 'gs-empty gs-shelf-wait', 'Your library couldn’t be loaded. Reload the page to try again.');
    note.setAttribute('role', 'alert');
    shelves.replaceChildren(note);
  }

  window.GoldfishLibraryWait = { failed, waiting };
})();
