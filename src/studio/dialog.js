/* The studio's dialogs: the platform's <dialog>, opened with showModal(), so the
   page behind is inert, focus stays inside and goes back where it came from on
   close, and Esc (with closedby="any", a click outside too) closes it. Each
   wears the studio's .gs-dialog (components.css); keys pressed in one never reach NEO's handlers. */

(() => {
  let ids = 0;

  function available(node) {
    return !node.matches(':disabled, [aria-disabled="true"]') &&
      !node.closest('[hidden], [inert], [aria-hidden="true"]') &&
      node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible';
  }

  function actions(target, dialog) {
    if (!target.matches('button, a[href]') || target.matches('[role="radio"]')) return [];
    let selector;
    if (dialog.matches('.goldfish-new') && dialog.querySelector('.gs-choices')) {
      selector = '.gs-choices .gs-choice, .gs-dialog-foot button';
    } else if (dialog.matches('.hb-add-modal')) {
      selector = '.hb-kind, .hb-add-close';
    } else if (dialog.matches('.modal-backdrop') && dialog.querySelector('.modal > .fr-choice')) {
      selector = '.modal > .fr-choice, .modal .m-cancel';
    }
    if (selector) {
      const choices = [...dialog.querySelectorAll(selector)].filter(available);
      if (choices.includes(target)) return choices;
    }
    const foot = target.closest('.gs-dialog-foot, .sf-actions, .ms-actions');
    if (foot && dialog.contains(foot)) return [...foot.querySelectorAll('button, a[href]')].filter(available);
    if (dialog.matches('.modal-backdrop') && target.matches('.m-cancel, .m-ok')) {
      return [...target.parentElement.querySelectorAll('button')].filter(available);
    }
    return [];
  }

  function actionKeys(e, dialog) {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, ' ': 1 }[e.key];
    if (!step || !(e.target instanceof Element)) return;
    const buttons = actions(e.target, dialog);
    const at = buttons.indexOf(e.target);
    if (at < 0 || buttons.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[(at + step + buttons.length) % buttons.length].focus();
  }

  // NEO owns these backdrops. Its own observer supplies dialog semantics and focus
  // restoration; only choose a starting action when it has not focused a control.
  const editorDialogs = new MutationObserver((changes) => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (!(node instanceof Element) || !node.matches('.modal-backdrop')) continue;
      const before = document.activeElement;
      requestAnimationFrame(() => {
        if (!node.isConnected || node.hidden || document.activeElement !== before) return;
        if (node.contains(before) && !before.matches('.m-cancel')) return;
        const first = node.querySelector('.modal > .fr-choice, .modal .m-ok');
        if (first && available(first)) first.focus({ preventScroll: true });
      });
    }
  });
  editorDialogs.observe(document.body, { childList: true });
  document.addEventListener('keydown', (e) => {
    const dialog = e.target instanceof Element && e.target.closest('.modal-backdrop');
    if (dialog) actionKeys(e, dialog);
  }, true);

  // a modal <dialog>, already open; it leaves the page when it closes
  function open({ cls = '', closedby = 'closerequest', look = 'gs-dialog', content } = {}) {
    const dialog = document.createElement('dialog');
    dialog.className = `${look} goldfish-dialog ${cls}`.trim();
    dialog.setAttribute('closedby', closedby);
    dialog.addEventListener('keydown', (e) => { actionKeys(e, dialog); e.stopPropagation(); });
    dialog.addEventListener('close', () => dialog.remove());
    if (content) content(dialog);
    document.body.appendChild(dialog);
    dialog.showModal();
    lightDismiss(dialog);
    return dialog;
  }

  // names the dialog after its heading
  function title(dialog, heading) {
    if (!heading.id) heading.id = 'goldfish-dialog-' + ++ids;
    dialog.setAttribute('aria-labelledby', heading.id);
    return heading;
  }

  // where closedby is missing, click-outside is added for closedby="any" (Esc closes a modal anyway)
  function lightDismiss(dialog) {
    if ('closedBy' in HTMLDialogElement.prototype || dialog.getAttribute('closedby') !== 'any') return;
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) dialog.close(); });
  }

  // in place of window.confirm: resolves true only when the action's own button is pressed
  // (message: a window.confirm text, its first paragraph the question)
  function confirm({ message, title: heading, body = '', action = 'OK', cancel = 'Cancel', danger = false }) {
    if (message !== undefined) [heading, body = ''] = String(message).split(/\n\n([\s\S]*)/);
    return new Promise((resolve) => {
      const dialog = open({
        cls: 'goldfish-confirm',
        closedby: 'any',
        content(d) {
          title(d, d.appendChild(Object.assign(document.createElement('h2'), { textContent: heading })));
          for (const para of String(body).split(/\n\n+/).filter(Boolean)) {
            d.appendChild(Object.assign(document.createElement('p'), { textContent: para }));
          }
          const form = d.appendChild(document.createElement('form'));
          form.method = 'dialog';
          form.className = 'gs-dialog-foot';
          form.appendChild(Object.assign(document.createElement('button'), {
            className: 'gs-btn gs-btn--tertiary gd-cancel', textContent: cancel, value: 'cancel'
          }));
          const yes = form.appendChild(Object.assign(document.createElement('button'), {
            className: (danger ? 'gs-btn gs-btn--danger' : 'gs-btn gs-btn--primary') + ' gd-ok', textContent: action, value: 'ok'
          }));
          yes.autofocus = true;
        }
      });
      dialog.addEventListener('close', () => {
        const yes = dialog.returnValue === 'ok';
        dialog.returnValue = '';
        resolve(yes);
      }, { once: true });
    });
  }

  window.GoldfishDialog = { open, title, confirm };
})();
