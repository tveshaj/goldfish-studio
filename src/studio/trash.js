/* The Trash: what was taken off the shelves waits here (the library's
   Deleted Books folder) until it is put back or erased for good. A view of
   the Library (admin.js shows it at #trash). */

(() => {
  const rpc = (method, ...args) => window.GoldfishStore.rpc(method, args);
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
  const KINDS = { book: 'Book', article: 'Article', script: 'Script', page: 'Page' };
  const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const failure = (err) => String((err && err.message) || err);

  let host = null;
  let busy = false;
  let link = null;

  function count(n) {
    if (link) link.textContent = n ? `Trash (${n})` : 'Trash';
  }
  async function recount() {
    try { count((await rpc('listDeleted')).length); } catch { /* the link keeps what it said */ }
  }

  async function draw(into, message = '') {
    host = into;
    let list = [];
    let failed = false;
    try { list = await rpc('listDeleted'); } catch (err) { failed = true; message = failure(err); }
    if (host !== into || into.dataset.view !== 'trash') return;
    if (!failed) count(list.length);
    into.textContent = '';
    const page = into.appendChild(el('div', 'sa-page goldfish-trash'));
    // (the title on the line every page's title sits on; the way back beside it)
    const head = page.appendChild(el('div', 'sa-head'));
    head.appendChild(el('h2', '', 'Trash'));
    const back = head.appendChild(el('a', 'gs-link gs-link--quiet sa-back', 'Back to Library'));
    back.href = '#library';
    page.appendChild(el('p', 'sa-hint', failed ? 'The Trash could not be read just now. Go back to the Library and try again.' : list.length
      ? 'These are off your shelves and off the site. Restore one and it goes back on its shelf as a draft, to publish again when you choose.'
      : 'The Trash is empty.'));
    page.appendChild(el('p', 'sa-status st-status', message)).setAttribute('role', 'status');
    const rows = page.appendChild(el('div', 'st-list'));
    for (const it of list) {
      const row = rows.appendChild(el('div', 'st-row'));
      row.dataset.name = it.name;
      row.appendChild(el('span', 'st-title', it.title));
      const facts = [KINDS[it.type] || 'Book', `${it.words.toLocaleString()} ${it.words === 1 ? 'word' : 'words'}`];
      if (it.deletedAt) facts.push('deleted ' + day(it.deletedAt));
      row.appendChild(el('span', 'st-meta', facts.join(' · ')));
      row.appendChild(button('gs-btn gs-btn--secondary gs-btn--sm st-restore', 'Restore', () => act(() => restore(it))));
      row.appendChild(button('gs-btn gs-btn--tertiary gs-btn--destructive gs-btn--sm st-purge', 'Delete permanently', async () => {
        if (!(await window.GoldfishDialog.confirm({
          message: `Delete “${it.title}” permanently?\n\nIt is erased from your library, with its notes and its snapshots, and cannot be restored. Redirects that led to it are deleted too.`,
          action: 'Delete permanently', danger: true
        }))) return;
        act(async () => { await rpc('purgeDeleted', it.name); return `“${it.title}” is deleted.`; });
      }));
    }
  }

  async function act(work) {
    if (busy || !host) return;
    busy = true;
    for (const b of host.querySelectorAll('.st-row button')) b.disabled = true;
    let message;
    try { message = await work(); } catch (err) { message = failure(err); }
    busy = false;
    await draw(host, message);
  }

  // Back to the shelf it left, or the first one if that shelf is gone
  async function restore(it) {
    const back = await rpc('restoreBook', it.name);
    const shelf = await window.Studio.library.putBack(back);
    window.GoldfishPublish.refresh();
    return `“${it.title}” is back on “${shelf}”.`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    link = button('gs-link gs-link--quiet', 'Trash', () => { location.hash = 'trash'; });
    link.id = 'goldfish-trash-link';
    link.title = 'Books and articles you deleted: restore them, or delete them for good';
    document.querySelector('.shelf-header-right').appendChild(link);
    setTimeout(recount, 1500);
  });
  // (web-bridge.js says when a book has gone to the Trash)
  window.addEventListener('goldfish-trash', recount);

  window.GoldfishTrash = { draw };
})();
