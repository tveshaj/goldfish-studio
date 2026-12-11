#!/usr/bin/env node
// Fills public/studio with NEO's own window (vendor/neo, untouched) and the
// pieces that stand in for its desktop shell (src/studio). Modelled
// on NEO's scripts/pocket-www.js, which does the same for NEO Pocket.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const neo = path.join(root, 'vendor', 'neo');
const lucide = path.join(root, 'vendor', 'lucide');
const web = path.join(root, 'src', 'studio');
const out = path.join(root, 'public', 'studio');
const mods = path.join(root, 'node_modules');
// what the studio is called on screen; NEO's own files keep NEO's name
const { name: BRAND } = JSON.parse(fs.readFileSync(path.join(root, 'src', 'brand.json'), 'utf8'));

if (!fs.existsSync(path.join(neo, 'index.html'))) {
  throw new Error('The vendored editor source is missing from vendor/neo.');
}

const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};
const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true, dereference: true });
const changed = (what) => new Error(`NEO changed shape: ${what}. Update scripts/build-studio.mjs for this version.`);

fs.rmSync(out, { recursive: true, force: true });

// ---- the window, as it is ----
const { APP_FILES } = createRequire(import.meta.url)(path.join(neo, 'scripts', 'app-files.js'));
for (const f of [...APP_FILES, 'manuscript.js', 'styles.css', 'i18n.js', 'whats-new.json']) copy(path.join(neo, f), path.join(out, f));
copyDir(path.join(neo, 'fonts'), path.join(out, 'fonts'));
copyDir(path.join(neo, 'locales'), path.join(out, 'locales'));
fs.rmSync(path.join(out, 'locales', '_template.json'), { force: true });
copy(path.join(neo, 'LICENSE'), path.join(out, 'NEO-LICENSE.txt'));
copy(path.join(root, 'LICENSE'), path.join(out, 'GOLDFISH-LICENSE.txt'));
copy(path.join(mods, 'jszip', 'dist', 'jszip.min.js'), path.join(out, 'jszip.min.js'));

// Only the Lucide icons used by the studio are shipped under /studio/icons/.
for (const name of ['arrow-down', 'arrow-left', 'arrow-right', 'arrow-up', 'check', 'chevron-right', 'download', 'external-link', 'grip-vertical', 'info', 'lock', 'minus', 'pencil', 'pin', 'plus', 'share', 'square-arrow-up-right-exit', 'trash-2', 'x']) {
  copy(path.join(lucide, 'icons', `${name}.svg`), path.join(out, 'icons', `${name}.svg`));
}
copy(path.join(lucide, 'LICENSE'), path.join(out, 'icons', 'LICENSE.txt'));

// Icons used by the public site live outside /studio/ so logged-out readers can load them.
const siteIcons = path.join(root, 'public', 'site-icons');
fs.rmSync(siteIcons, { recursive: true, force: true });
for (const name of ['arrow-left', 'facebook', 'github', 'globe', 'instagram', 'link', 'linkedin', 'lock', 'lock-open', 'mail', 'phone', 'share', 'youtube']) {
  copy(path.join(lucide, 'icons', `${name}.svg`), path.join(siteIcons, `${name}.svg`));
}
copy(path.join(lucide, 'LICENSE'), path.join(siteIcons, 'LICENSE.txt'));

// ---- polyfills for the platform features the studio's own UI uses, loaded by studio/platform.js only where missing ----
const polyfills = path.join(out, 'polyfills');
copy(path.join(mods, '@microsoft', 'focusgroup-polyfill', 'build', 'index-shadowless.min.mjs'), path.join(polyfills, 'focusgroup.mjs'));
copy(path.join(mods, '@oddbird', 'popover-polyfill', 'dist', 'popover.js'), path.join(polyfills, 'popover.mjs'));
copy(path.join(mods, 'interestfor', 'src', 'interestfor.min.js'), path.join(polyfills, 'interestfor.mjs'));
copy(path.join(mods, 'interestfor', 'LICENSE'), path.join(polyfills, 'interestfor-LICENSE.txt'));
copy(path.join(mods, '@oddbird', 'css-anchor-positioning', 'dist', 'css-anchor-positioning-fn.js'), path.join(polyfills, 'anchor-positioning.mjs'));

// ---- NEO's two bundled writing fonts, for the public site too (src/themes.ts FONTS) ----
const siteFonts = path.join(root, 'public', 'site-fonts');
fs.rmSync(siteFonts, { recursive: true, force: true });
for (const f of fs.readdirSync(path.join(neo, 'fonts'))) {
  if (/^(iAWriterQuattroS-|LICENSE-(jost|ia-writer-quattro))/.test(f)) copy(path.join(neo, 'fonts', f), path.join(siteFonts, f));
}
// Jost is the same face NEO ships as TTF, here as WOFF2: a third of the bytes on the site's first paint.
// 500 and 600 are the studio's own (studio/tokens.css): its medium labels and its primary button.
for (const style of ['400-normal', '400-italic', '500-normal', '600-normal', '700-normal', '700-italic']) {
  const file = `jost-latin-${style}.woff2`;
  copy(path.join(mods, '@fontsource', 'jost', 'files', file), path.join(siteFonts, file));
}

// ---- and openly licensed stand-ins for the writing fonts readers may not have (src/themes.ts WEB_FONTS) ----
// Each package's own @font-face rules, Latin only, regular and bold, upright and italic: public/site-fonts/faces.css
const STAND_INS = ['@fontsource/gelasio', '@open-metric-fonts/loggia', '@fontsource/libre-baskerville', '@fontsource/eb-garamond',
  '@fontsource/charis-sil', '@fontsource/caladea', '@open-metric-fonts/fidela'];
const faces = [];
for (const pkg of STAND_INS) {
  const dir = fs.realpathSync(path.join(mods, pkg));
  const seen = new Set();
  for (const css of fs.readdirSync(dir).filter((f) => f.endsWith('.css'))) {
    for (const block of fs.readFileSync(path.join(dir, css), 'utf8').match(/@font-face\s*{[^}]*}/g) ?? []) {
      const file = block.match(/url\(['"]?\.\/files\/([^'")]+\.woff2)['"]?\)/)?.[1];
      const weight = block.match(/font-weight:\s*(\d+)/)?.[1];
      if (!file || !/latin/.test(file) || !['400', '700'].includes(weight) || seen.has(file)) continue;
      seen.add(file);
      copy(path.join(dir, 'files', file), path.join(siteFonts, file));
      faces.push(block.replace(/src:[^;]*;/, `src: url(/site-fonts/${file}) format('woff2');`).replace(/font-display:[^;]*;/, '').replace('{', '{\n  font-display: swap;'));
    }
  }
  if (!seen.size) throw new Error(`${pkg} has no Latin faces where they were expected`);
  copy(path.join(dir, 'LICENSE'), path.join(siteFonts, `LICENSE-${pkg.split('/')[1]}.txt`));
}
fs.writeFileSync(path.join(siteFonts, 'faces.css'), `/* made by scripts/build-studio.mjs */\n${faces.join('\n')}\n`);

// ---- where the studio departs from NEO: each edit names the exact lines it expects ----
const edit = (file, edits) => {
  let text = fs.readFileSync(path.join(out, file), 'utf8');
  for (const [from, to] of edits) {
    if (text.split(from).length !== 2) throw changed(`${file} no longer has, exactly once: ${from.split('\n')[0]}`);
    text = text.replace(from, () => to);
  }
  fs.writeFileSync(path.join(out, file), text);
};
edit('app/shelf.js', [
  // + asks whether it is a book or a article (src/studio/publish.js)
  ['blank.onclick = () => createBookOnShelf(shelf);', 'blank.onclick = () => window.GoldfishNew(shelf);'],
  // a book's right-click menu offers Publish…, with a pointer and on a touch screen
  ["      items.push({ label: t('Export…'), value: 'export' });", "      if (!script) items.push({ label: 'Publish…', value: 'goldfishPublish' });\n      items.push({ label: t('Export…'), value: 'export' });"],
  ['      options.push(window.Capacitor', "      if (!script) options.push({ label: 'Publish…', desc: 'Choose what appears on the site.', value: 'goldfishPublish' });\n      options.push(window.Capacitor"],
  ["    if (choice === 'part') {", "    if (choice === 'goldfishPublish') { window.GoldfishPublish.open(meta.id); return; }\n    if (choice === 'part') {"],
  ['      await openBook(meta.id);\n      await doExport(fmt);', '      if (!(await openBook(meta.id))) return;\n      await doExport(fmt);'],
  ['        await openBook(meta.id);\n        await doExport(fmt);', '        if (!(await openBook(meta.id))) return;\n        await doExport(fmt);'],
  // one way off a shelf: to the Trash (src/studio/trash.js), where it can be put back
  ["      : navigator.platform.toLowerCase().includes('win') ? t('Move to Recycle Bin') : t('Move to Trash');", "      : t('Move to Trash');"],
  ["        { label: t('Remove from bookshelf'), desc: t('Takes it off your shelves. The files stay safe in your NEO Library folder on disk.'), value: 'remove' },\n", ''],
  ["      items.push('-', { label: t('Remove from bookshelf'), value: 'remove' }, { label: trashLabel, value: 'trash', danger: true });", "      items.push('-', { label: trashLabel, value: 'trash', danger: true });"],
  ["t('Sends the book folder to your system trash, where you can recover it.')", "'Takes it off your shelves, and off the site if it is there. It waits in the Trash, where you can restore it.'"],
  ["t('Sends the page to your system trash, where you can recover it.')", "'It waits in the Trash, where you can restore it.'"],
]);
// a article is one piece (publish.js: editorMode): the editor is told what is open,
edit('app/editor.js', [
  ['async function openBook(bookId) {', 'async function openBook(bookId) { return window.Studio.editor.openFromNeo(bookId, () => goldfishOpenBook(bookId)); }\nasync function goldfishOpenBook(bookId) {'],
  ['  spEditorMode(); // a script, or a book', '  spEditorMode(); // a script, or a book\n  window.GoldfishMode();'],
]);
edit('app/saving.js', [
  ['async function backToShelf() {', 'async function backToShelf() { return window.Studio.editor.closeFromNeo(goldfishBackToShelf); }\nasync function goldfishBackToShelf() {'],
]);
edit('app/find.js', [
  ['  if (!book || isScript()) return 0;\n  const bookId = book.id;', '  if (!book || isScript() || window.GoldfishArticle()) return 0;\n  const bookId = book.id;'],
  ["  if (!book || isScript() || $('#editor-view').hidden) return;", "  if (!book || isScript() || window.GoldfishArticle() || $('#editor-view').hidden) return;"],
]);
edit('app/nav.js', [
  ["const navFileDrag = (e) => e.dataTransfer.types.includes('Files') && !!book && !isScript() && featureOn('exports');", "const navFileDrag = (e) => e.dataTransfer.types.includes('Files') && !!book && !isScript() && !window.GoldfishArticle() && featureOn('exports');"],
]);
// a third Enter leaves it whole, mid-flow and at the end of it,
edit('app/typing.js', [
  ['        // third Enter: everything from here becomes the next chapter\n        e.preventDefault();', '        // third Enter: everything from here becomes the next chapter\n        e.preventDefault();\n        if (window.GoldfishArticle()) return true;'],
  ["  if (prev && prev.classList.contains('scene-break')) {\n    e.preventDefault();", "  if (prev && prev.classList.contains('scene-break')) {\n    e.preventDefault();\n    if (window.GoldfishArticle()) return true;"],
]);
// and F6 steps past the Chapters pane it does not have
edit('app/startup.js', [
  ['    REGIONS[(here + (e.shiftKey ? REGIONS.length - 1 : 1)) % REGIONS.length].enter();', "    let to = (here + (e.shiftKey ? REGIONS.length - 1 : 1)) % REGIONS.length;\n    if (window.GoldfishArticle() && REGIONS[to].box().id === 'nav-pane') to = (to + (e.shiftKey ? REGIONS.length - 1 : 1)) % REGIONS.length;\n    REGIONS[to].enter();"],
  // (← → along the tabs pass over one that is not shown)
  ["      all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length].focus();", "      const shown = [...all].filter((x) => x.offsetParent);\n      shown[(shown.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : shown.length - 1)) % shown.length].focus();"],
]);
// nor has it an Outline: nothing opens it, and the tab keys go round without it
edit('app/tabs.js', [
  ['function switchTab(name) {\n  closeCardEditor();', "function switchTab(name) {\n  if (name === 'outline' && window.GoldfishArticle()) name = 'manuscript';\n  closeCardEditor();"],
]);
edit('app/typing-rules.js', [
  ['  goToTab(TAB_ORDER[(TAB_ORDER.indexOf(currentTab) + step) % TAB_ORDER.length]);', "  const tabs = window.GoldfishArticle() ? TAB_ORDER.filter((n) => n !== 'outline') : TAB_ORDER;\n  goToTab(tabs[(tabs.indexOf(currentTab) + (step === 1 ? 1 : tabs.length - 1)) % tabs.length]);"],
]);

// ---- one set of fonts for the studio and the site (src/site-fonts.json): open, served from /site-fonts ----
// Done as NEO does for Linux (app/startup.js installLinuxBodyFonts), on every computer: the menu and the
// first-run picker name these, and a font kept from before reads as its match.
const SITE_FONTS = JSON.parse(fs.readFileSync(path.join(root, 'src', 'site-fonts.json'), 'utf8'));
function installSiteFonts(site) {
  for (const key of Object.getOwnPropertyNames(BODY_FONTS)) delete BODY_FONTS[key];
  Object.assign(BODY_FONTS, site.fonts);
  for (const [old, now] of Object.entries(site.for)) {
    if (!Object.hasOwn(site.fonts, old)) Object.defineProperty(BODY_FONTS, old, { value: site.fonts[now], enumerable: false, writable: true, configurable: true });
  }
  BODY_FONT_CHOICES.splice(0, BODY_FONT_CHOICES.length, ...Object.keys(site.fonts));
  Object.assign(DROPCAP_FONTS, site.dropcaps);
  window.GoldfishSiteFont = (name) => (Object.hasOwn(site.fonts, name) ? name : site.for[name] || Object.keys(site.fonts)[0]);
}
edit('app/startup.js', [
  ['installLinuxBodyFonts();\n', `installLinuxBodyFonts();\n${installSiteFonts.toString()}\ninstallSiteFonts(${JSON.stringify(SITE_FONTS)});\n`],
]);
edit('app/menu.js', [
  // The room follows Goldfish's appearance preference, not the writing-page theme.
  ["  document.body.classList.toggle('light', library.pageTheme === 'light');", ''],
  ["  const f = library.fonts || {};\n  if (f.body && typeof f.body === 'string') {", "  const f = library.fonts || {};\n  // (a font kept from before is its match from now on)\n  if (f.body && typeof f.body === 'string') f.body = window.GoldfishSiteFont(f.body);\n  if (f.body && typeof f.body === 'string') {"],
  ["K('⌘⇧T', 'Ctrl+Shift+T'), tk('Toggle typewriter scrolling')", "K('⌥⌘T', 'Ctrl+Alt+T'), tk('Toggle typewriter scrolling')"],
  ["      [K('⌘⇧I', 'Ctrl+Shift+I'), tk('Import manuscripts')],\n", ''],
]);

// ---- spellcheck: Pocket's worker, Hunspell's browser build, our dictionaries ----
copy(path.join(neo, 'pocket', 'www', 'pocket-spell.js'), path.join(out, 'pocket-spell.js'));
const hun = path.join(mods, '@farscrl', 'hunspell-wasm', 'dist');
const hunIndex = fs.readFileSync(path.join(hun, 'index.mjs'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
if (!hunIndex.includes('import("#hunspell-glue")')) throw changed('hunspell-wasm no longer imports #hunspell-glue');
fs.mkdirSync(path.join(out, 'hunspell'), { recursive: true });
fs.writeFileSync(path.join(out, 'hunspell', 'index.js'), hunIndex.replace('import("#hunspell-glue")', 'import("./hunspell.web.js")'));
copy(path.join(hun, 'lib', 'hunspell.web.mjs'), path.join(out, 'hunspell', 'hunspell.web.js'));

const main = fs.readFileSync(path.join(neo, 'main.js'), 'utf8');
const spellBlock = main.match(/const SPELL_LANGUAGES = \{([\s\S]*?)\n\};/);
if (!spellBlock) throw changed('SPELL_LANGUAGES not found in main.js');
const spellLabels = {};
for (const m of spellBlock[1].matchAll(/'([\w-]+)': \{ label: '([^']*)', pkg: '(dictionary-[\w-]+)' \}/g)) {
  const pkg = path.join(mods, m[3]);
  // only the dictionaries this project installs (package.json)
  if (!fs.existsSync(path.join(pkg, 'index.aff'))) continue;
  for (const f of ['index.aff', 'index.dic']) copy(path.join(pkg, f), path.join(out, 'dict', m[1], f));
  for (const f of ['license', 'LICENSE', 'readme.md']) if (fs.existsSync(path.join(pkg, f))) copy(path.join(pkg, f), path.join(out, 'dict', m[1], f));
  spellLabels[m[1]] = m[2];
}
if (!spellLabels['en-US']) throw new Error('dictionary-en-us is not installed');
fs.writeFileSync(path.join(out, 'dict', 'languages.json'), JSON.stringify(spellLabels) + '\n');

// ---- the desktop shell's stand-ins ----
const slice = (from, to) => {
  const a = main.indexOf(from);
  const b = a < 0 ? -1 : main.indexOf(to, a);
  if (a < 0 || b < 0) throw changed(`main.js no longer has "${a < 0 ? from : to}"`);
  return main.slice(a, b);
};
// NEO's own code, run in the page behind small stand-ins for Electron: the
// import parser, and the menu bar's template with the state that ticks it
const SLICES = {
  'import-core.js': slice('const decodeEntities = (s) => s', '// Same parsing as the picker'),
  'menu-core.js': slice('function sendToWindow(msg) {', '// No generative-AI tools in NEO'),
};
// Format → Body Font names the site's fonts, and nothing from this computer (no Other Font…)
const once = (text, from, to, what) => {
  if (text.split(from).length !== 2) throw changed(`main.js no longer has, exactly once: ${what}`);
  return text.replace(from, () => to);
};
SLICES['menu-core.js'] = once(SLICES['menu-core.js'],
  /const bodyFonts = isMac[\s\S]*?'iA Writer Quattro'\];\n/.exec(SLICES['menu-core.js'])?.[0] ?? '\0',
  `const bodyFonts = ${JSON.stringify(Object.keys(SITE_FONTS.fonts))};\n`, 'const bodyFonts = isMac …');
SLICES['menu-core.js'] = once(SLICES['menu-core.js'],
  "            { type: 'separator' },\n            { feature: 'formatting', label: t('Other Font…'), click: () => sendToWindow({ type: 'bodyFontPick' }) }\n",
  '', 'the Other Font… item');
const MARK = '/*__NEO_MAIN_JS__*/';
for (const f of fs.readdirSync(web)) {
  let text = fs.readFileSync(path.join(web, f), 'utf8');
  if (SLICES[f]) {
    if (!text.includes(MARK)) throw new Error(`${f} has no ${MARK} marker`);
    text = text.replace(MARK, () => SLICES[f]);
  }
  fs.mkdirSync(path.join(out, 'studio'), { recursive: true });
  fs.writeFileSync(path.join(out, 'studio', f), text);
}

const locales = [];
for (const f of fs.readdirSync(path.join(out, 'locales'))) {
  const m = f.match(/^([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*)\.json$/);
  if (!m) continue;
  const data = JSON.parse(fs.readFileSync(path.join(out, 'locales', f), 'utf8'));
  locales.push({ code: m[1], name: (data._meta && data._meta.name) || m[1] });
}
if (!locales.some((l) => l.code === 'en')) locales.push({ code: 'en', name: 'English' });
locales.sort((a, b) => a.name.localeCompare(b.name));
const version = JSON.parse(fs.readFileSync(path.join(neo, 'package.json'), 'utf8')).version;
fs.writeFileSync(path.join(out, 'studio', 'build-info.js'), `window.GOLDFISH_BUILD = ${JSON.stringify({ name: BRAND, neoVersion: version, locales })};\n`);

// ---- the page: NEO's index.html with the stand-ins loaded ahead of the window ----
let html = fs.readFileSync(path.join(neo, 'index.html'), 'utf8');
const swap = (from, to) => {
  if (!html.includes(from)) throw changed(`index.html no longer has ${from}`);
  html = html.replace(from, () => to);
};
// the spellchecker is WebAssembly, and a PDF is printed from a frame of the page's own making
swap(`content="script-src 'self'; object-src 'none'; frame-src 'none'"`, `content="script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; frame-src 'self' blob:"`);
swap('<title>NEO</title>', `<title>${BRAND}</title>`);
swap('<h1>NEO</h1>', `<h1>${BRAND}</h1>`);
swap('title="Import .docx, .txt, or .md manuscripts"><span aria-hidden="true">&#8681;</span> <span data-i18n>Import</span>', 'title="Import manuscripts as new books or scripts"><span aria-hidden="true">&#8681;</span> <span>Import manuscript</span>');
swap('<body>', '<body>\n  <script src="studio/platform.js"></script>');
// Goldfish Studio's framed editorial cover generator (studio/goldfish-covers.js) stands in for NEO's covers.js
swap('<script src="covers.js"></script>', '<script src="studio/goldfish-covers.js"></script>');
swap('<link rel="stylesheet" href="styles.css" />', [
  '<meta name="viewport" content="width=device-width, initial-scale=1" />',
  '  <meta name="color-scheme" content="dark" />',
  '  <meta name="theme-color" content="#191919" />',
  '  <script src="studio/appearance.js"></script>',
  '  <meta name="robots" content="noindex, nofollow" />',
  '  <link rel="icon" href="/brand/goldfish-icon-on-light.svg" type="image/svg+xml" media="(prefers-color-scheme: light)" />',
  '  <link rel="icon" href="/brand/goldfish-icon-on-dark.svg" type="image/svg+xml" media="(prefers-color-scheme: dark)" />',
  '  <link rel="stylesheet" href="styles.css" />',
  '  <link rel="stylesheet" href="/site-fonts/faces.css" />',
  '  <link rel="stylesheet" href="studio/tokens.css" />',
  '  <link rel="stylesheet" href="studio/components.css" />',
  '  <link rel="stylesheet" href="studio/dialog.css" />',
  '  <link rel="stylesheet" href="studio/web-menu.css" />',
  '  <link rel="stylesheet" href="studio/publish.css" />',
  '  <link rel="stylesheet" href="studio/admin.css" />',
  '  <link rel="stylesheet" href="studio/neo-theme.css" />',
].join('\n'));
swap('<script src="i18n.js"></script>', [
  '<script src="jszip.min.js"></script>',
  '<script src="i18n.js"></script>',
  ...['library-wait.js', 'build-info.js', 'outbox.js', 'web-bridge.js', 'editor-host.js', 'import-core.js', 'menu-core.js', 'dialog.js', 'import-dialog.js', 'presence.js', 'navigation.js', 'about.js', 'web-menu.js', 'page-meta.js', 'publish.js', 'trash.js', 'site-builder.js', 'connected-apps.js', 'admin.js'].map((f) => `<script src="studio/${f}"></script>`),
].join('\n  '));
// The host keeps /studio files for a week under fixed names, so each script and sheet the page
// names carries its contents' hash: a deploy fetches exactly the files it changed. (Files NEO
// loads by a path of its own, such as locales, fonts and dictionaries, change only with NEO.)
html = html.replace(/(<(?:script|link)\b[^>]*?\b(?:src|href)=")([^"?#:]+\.(?:js|css))"/g, (whole, start, ref) => {
  const file = ref.startsWith('/') ? path.join(root, 'public', ref) : path.join(out, ref);
  if (!fs.existsSync(file)) throw changed(`index.html names ${ref}, which the build did not make`);
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
  return `${start}${ref}?v=${hash}"`;
});
fs.writeFileSync(path.join(out, 'index.html'), html);

console.log(`public/studio is ready: ${BRAND}, on NEO ${version}, ${Object.keys(spellLabels).length} dictionaries, ${locales.length} languages.`);
