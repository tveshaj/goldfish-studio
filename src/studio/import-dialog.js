/* A file selection is confirmed before any importer changes the library. */
(() => {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (cls, text, click) => {
    const node = el('button', cls, text);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  };

  function open({ title, description, extensions, multiple = false, maxSize, submit }) {
    return new Promise((resolve) => {
      let files = [];
      let busy = false;
      let result = null;
      const dialog = window.GoldfishDialog.open({
        cls: 'gs-import',
        content(d) {
          window.GoldfishDialog.title(d, d.appendChild(el('h2', '', title)));
          d.appendChild(el('p', '', description));
          const drop = d.appendChild(el('div', 'gs-import-drop'));
          drop.appendChild(el('p', '', multiple ? 'Drop files here or choose files.' : 'Drop a file here or choose a file.'));
          const input = drop.appendChild(el('input'));
          input.type = 'file';
          input.accept = extensions.map((ext) => '.' + ext).join(',');
          input.multiple = multiple;
          input.hidden = true;
          const choose = drop.appendChild(button('gs-btn gs-btn--secondary', multiple ? 'Choose files' : 'Choose file', () => input.click()));
          choose.autofocus = true;
          drop.appendChild(el('p', 'gs-hint', 'Accepted: ' + extensions.map((ext) => '.' + ext).join(', ') + (maxSize ? ' · Maximum 100 MiB' : '')));
          const selected = d.appendChild(el('p', 'gs-import-selected', 'No files selected.'));
          selected.setAttribute('aria-live', 'polite');
          const error = d.appendChild(el('p', 'gs-error'));
          error.setAttribute('role', 'alert');
          const foot = d.appendChild(el('div', 'gs-dialog-foot'));
          const cancel = foot.appendChild(button('gs-btn gs-btn--tertiary', 'Cancel', () => d.close()));
          const start = foot.appendChild(button('gs-btn gs-btn--primary', 'Import', async () => {
            if (!files.length) {
              error.textContent = 'Choose a file to import.';
              choose.focus();
              return;
            }
            busy = true;
            start.disabled = cancel.disabled = choose.disabled = true;
            error.textContent = '';
            start.textContent = 'Importing…';
            try {
              result = await submit(files);
              busy = false;
              d.close();
            } catch (err) {
              error.textContent = String((err && err.message) || err);
              busy = false;
              start.disabled = cancel.disabled = choose.disabled = false;
              start.textContent = 'Import';
            }
          }));

          function select(list) {
            if (busy) return;
            const next = [...list];
            files = [];
            selected.textContent = 'No files selected.';
            if (!next.length) return;
            if (!multiple && next.length !== 1) {
              error.textContent = 'Choose one file.';
              return;
            }
            const invalid = next.find((file) => !extensions.some((ext) => file.name.toLowerCase().endsWith('.' + ext)));
            if (invalid) {
              error.textContent = `${invalid.name} is not a supported file.`;
              return;
            }
            if (maxSize && next.some((file) => file.size > maxSize)) {
              error.textContent = 'That ZIP is too large. The maximum is 100 MiB.';
              return;
            }
            files = next;
            error.textContent = '';
            selected.textContent = files.map((file) => file.name).join(', ');
          }
          input.addEventListener('change', () => { select(input.files); input.value = ''; });
          drop.addEventListener('dragover', (event) => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            drop.classList.add('is-dragging');
          });
          drop.addEventListener('dragleave', (event) => {
            if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-dragging');
          });
          drop.addEventListener('drop', (event) => {
            event.preventDefault();
            drop.classList.remove('is-dragging');
            select(event.dataTransfer.files);
          });
          d.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
        }
      });
      dialog.addEventListener('close', () => resolve(result), { once: true });
    });
  }

  window.GoldfishImportDialog = { open };
})();
