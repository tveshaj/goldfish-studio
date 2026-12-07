// Goldfish reader analytics: a page view per page and the site name of outbound links.
// No cookies or storage. Nothing is sent when the reader asks not to be tracked.
(() => {
  if (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  const send = (body) => {
    fetch('/api/analytics/send', {
      method: 'POST', keepalive: true, credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => {});
  };
  let shown = location.pathname;
  send({ type: 'pageview', url: shown, referrer: document.referrer });
  // the site moves between pages without reloading, so each new path counts as a page view
  const moved = () => {
    if (location.pathname === shown) return;
    const from = location.origin + shown;
    shown = location.pathname;
    send({ type: 'pageview', url: shown, referrer: from });
  };
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      moved();
      return result;
    };
  }
  addEventListener('popstate', moved);
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href]');
    if (!link) return;
    const url = new URL(link.href, location.href);
    if (/^https?:$/.test(url.protocol) && url.hostname !== location.hostname) {
      send({ type: 'link', url: location.pathname, target: url.hostname });
    }
  }, { capture: true });
})();
