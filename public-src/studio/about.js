/* Goldfish's About content, shared by Settings and the editor. */
(() => {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function license(name, path) {
    let text;
    let status;
    window.GoldfishDialog.open({
      cls: 'ga-license',
      content(dialog) {
        window.GoldfishDialog.title(dialog, dialog.appendChild(el('h2', '', `${name} license (MIT)`)));
        status = dialog.appendChild(el('p', 'ga-license-status', 'Loading the license…'));
        status.setAttribute('role', 'status');
        text = dialog.appendChild(el('pre', 'ga-license-text'));
        text.hidden = true;
        text.tabIndex = 0;
        text.setAttribute('role', 'region');
        text.setAttribute('aria-label', `${name} license text`);
        const foot = dialog.appendChild(el('form', 'gs-dialog-foot'));
        foot.method = 'dialog';
        const close = foot.appendChild(el('button', 'gs-btn gs-btn--secondary', 'Close'));
        close.autofocus = true;
      }
    });
    fetch(path).then((response) => {
      if (!response.ok) throw new Error('The server answered ' + response.status);
      return response.text();
    }).then((body) => {
      text.textContent = body;
      text.hidden = false;
      status.textContent = '';
    }).catch((err) => { status.textContent = 'Could not load the license: ' + err.message; });
  }

  function logo(kind, label) {
    const name = kind === 'icon' ? 'icon' : 'logo';
    const mark = el('span', 'gs-logo' + (kind === 'icon' ? ' gs-logo--icon' : ''));
    if (label) { mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', label); }
    else mark.setAttribute('aria-hidden', 'true');
    for (const room of ['dark', 'light']) {
      const img = mark.appendChild(el('img', 'gs-logo-on-' + room));
      img.src = `/brand/goldfish-${name}-on-${room}.svg`;
      img.alt = '';
    }
    return mark;
  }

  function draw(parent, heading) {
    const content = parent.appendChild(el('div', 'sa-about'));
    const product = content.appendChild(el('div', 'sa-about-part'));
    product.appendChild(logo('full')).classList.add('sa-about-logo');
    product.appendChild(el('p', 'sa-about-copy', 'Goldfish is a publishing system for writers: a studio for your work and a website for your readers, together in one place.'));
    product.appendChild(el('p', 'sa-about-copy', 'In the studio, write and organise books and articles, prepare them for publication, and choose what readers can see. On your website, shape the home page, choose a theme, and share your writing as individual articles or books published chapter by chapter.'));
    product.appendChild(el('p', 'sa-about-copy', 'Goldfish brings writing, publishing and managing your site into one considered workspace—so you can focus on the work, from the first draft to the page your readers visit.'));
    const developer = product.appendChild(el('p', 'sa-about-copy', 'Built by '));
    const site = developer.appendChild(el('a', 'gs-link', 'tveshaj.com'));
    site.href = 'https://tveshaj.com';
    site.target = '_blank';
    site.rel = 'noopener';
    site.appendChild(el('span', 'gs-out gs-out--icon')).setAttribute('aria-hidden', 'true');

    const credits = content.appendChild(el('div', 'sa-about-part'));
    credits.appendChild(el(heading, '', 'License'));
    credits.appendChild(el('p', 'sa-about-copy', 'Goldfish Studio is open source under the MIT license.'));
    const goldfishLicense = credits.appendChild(el('button', 'gs-link', 'Goldfish license (MIT)'));
    goldfishLicense.type = 'button';
    goldfishLicense.addEventListener('click', () => license('Goldfish', 'GOLDFISH-LICENSE.txt'));
    const acknowledgments = content.appendChild(el('div', 'sa-about-part'));
    acknowledgments.appendChild(el(heading, '', 'Credits'));
    acknowledgments.appendChild(el('p', 'sa-about-copy', 'The editor is powered by NEO, a writing app by Hugh Howey. NEO is open source under the MIT license.'));
    const showLicense = acknowledgments.appendChild(el('button', 'gs-link', 'NEO license (MIT)'));
    showLicense.type = 'button';
    showLicense.addEventListener('click', () => license('NEO', 'NEO-LICENSE.txt'));
  }

  function open() {
    window.GoldfishDialog.open({
      cls: 'ga-about-dialog',
      content(dialog) {
        window.GoldfishDialog.title(dialog, dialog.appendChild(el('h2', '', window.GOLDFISH_BUILD.name)));
        draw(dialog, 'h3');
        const foot = dialog.appendChild(el('form', 'gs-dialog-foot'));
        foot.method = 'dialog';
        const close = foot.appendChild(el('button', 'gs-btn gs-btn--secondary', 'Back to writing'));
        close.autofocus = true;
      }
    });
  }

  window.GoldfishAbout = { draw, open, logo };
})();
