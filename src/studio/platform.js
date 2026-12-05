// The web platform features the studio's own UI is built on (popover, anchor
// positioning, focusgroup), polyfilled only where the browser lacks them, and the
// browser's own UI (scrollbars, form controls, the address bar) kept in the
// studio's light or dark room. Loaded before every other studio script.
(() => {
  const base = new URL('../polyfills/', document.currentScript.src);
  const load = (file) => import(new URL(file, base).href);
  const bodyReady = new Promise((done) => {
    if (document.body) done();
    else document.addEventListener('DOMContentLoaded', () => done(), { once: true });
  });

  if (!('popover' in HTMLElement.prototype)) load('popover.mjs').catch(() => {});
  let hints;
  const tooltips = () => hints ||= ('interestForElement' in HTMLButtonElement.prototype
    ? Promise.resolve() : load('interestfor.mjs'));
  if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
    Promise.all([load('focusgroup.mjs'), bodyReady]).then(([m]) => m.polyfillBodyAndObserve()).catch(() => {});
  }
  // the anchor polyfill does not notice anchored elements added later, so it is run again as each opens
  const anchoring = CSS.supports('anchor-name: --a') ? null : load('anchor-positioning.mjs').then((m) => m.default).catch(() => null);
  async function anchor(options = { excludeInlineStyles: true }) {
    const polyfill = anchoring && await anchoring;
    if (polyfill) await polyfill(options);
  }

  function keepFocusInStrip(strip) {
    strip.addEventListener('focusin', (event) => {
      const bounds = event.target.getBoundingClientRect();
      const area = strip.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(strip).paddingLeft);
      const left = bounds.left < area.left + inset ? bounds.left - area.left - inset : Math.max(0, bounds.right - area.right + inset);
      if (left) strip.scrollBy({ left, behavior: 'instant' });
    });
  }

  function switchField(box, id, name, label, hint) {
    const row = box.appendChild(document.createElement('div'));
    row.className = 'gs-switch';
    const title = row.appendChild(document.createElement('label'));
    title.htmlFor = id;
    title.textContent = label;
    const input = row.appendChild(document.createElement('input'));
    input.type = 'checkbox';
    input.id = id;
    input.name = name;
    input.setAttribute('switch', '');
    input.setAttribute('role', 'switch');
    const words = row.appendChild(document.createElement('span'));
    words.className = 'sa-hint gs-switch-hint';
    words.textContent = hint;
    words.id = id + '-hint';
    input.setAttribute('aria-describedby', words.id);
    return { row, input };
  }

  const appearance = window.GoldfishAppearance;
  if (document.body) appearance.apply();
  else bodyReady.then(() => appearance.apply());
  window.GoldfishPlatform = { anchor, appearance, keepFocusInStrip, switchField, tooltips };
})();
