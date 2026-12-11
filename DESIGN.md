# Goldfish Studio design

The design language of the studio: the Library, editor, Site, Studio, Trash, publish panel, dialogs and login page. The public website is themed separately (`src/themes.ts`, `src/app/_site`) and is out of scope here.

Values live in [`src/studio/tokens.css`](src/studio/tokens.css); pieces live in [`src/studio/components.css`](src/studio/components.css). This document names the roles and rules; the sheets hold the numbers. When the two disagree, the sheets win and this document is stale.

## Principles

- **The writing is the subject.** The studio is quiet chrome around words. Controls recede until they are reached for; the editor's header rests faded and comes to full strength under the pointer or keyboard focus.
- **One accent.** Gold (`--gs-accent`) marks what is chosen and the one thing to press. Red (`--gs-danger`) is reserved for what cannot be undone. Everything else is neutral.
- **A web CMS, not a desktop app.** No platform-specific menus, shortcuts glyphs or window chrome. One menubar for every OS.
- **One face, few weights.** Studio Sans (Jost, bundled) at 400 and 500; 600 only on filled buttons.
- **Sentence case, plain words.** "Add a section", "Back to Library", "Discard changes". Labels say what happens.

## Foundations

### Type

| Token | Size / line | Role |
|---|---|---|
| `--gs-text-xs` | 11 / 16 | Counts and badges only |
| `--gs-text-sm` | 12 / 18 | Hints, meta, captions, status, chips |
| `--gs-text-md` | 13 / 20 | The studio's body: controls, labels, rows, menus |
| `--gs-text-lg` | 16 / 24 | Section titles, item titles, choice titles |
| `--gs-text-xl` | 20 / 28 | Dialog and panel titles |
| `--gs-text-2xl` | 24 / 32 | Page titles (Library, Site, Studio, Trash, login) |

Rules:
- Always set size and line together, as `font: <weight> var(--gs-text-*)/var(--gs-line-*) var(--gs-font)`.
- Titles are `--gs-medium` in `--gs-text-strong`, no tracking, no uppercase.
- Labels are `--gs-medium`; body, hints and values are `--gs-regular`.
- Interface text has no sizes off this scale.

### Space

A 4px grid: `--gs-space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 24, `-6` 32, `-7` 48.

| Relationship | Space |
|---|---|
| Icon to its words, label to its field | `-2` (8) |
| Field to the next field | `-5` (24) |
| Between buttons in a group | `-2` (8) |
| Between tabs | `-5` (24) |
| Section to section | `-7` (48) |
| Dialog padding | `-6` (32) |

### Sizes

| Token | Value | Used by |
|---|---|---|
| `--gs-control` | 40 | Buttons, inputs, selects, the save bar's buttons |
| `--gs-field-inset` | 9 | A textarea's top and bottom padding, so its first line sits where an input's text does |
| `--gs-control-sm` | 32 | Small buttons, icon buttons, tabs, chips, the bars' buttons |
| `--gs-row` | 56 | Minimum height of a list row |
| `--gs-bar` | 40 | The studio's top bar and the editor's header |
| `--gs-icon` / `--gs-check` | 16 | Icons and checkboxes |
| `--gs-switch` / `--gs-switch-h` | 32 × 18 | A switch's track |
| `--gs-column` | 1040 | Every page's content width |
| `--gs-form` | 560 | A column of fields; also the hint's max width |
| `--gs-dialog-tall` | 640 | A stable-height manager with a scrolling list and fixed footer |
| `--gs-page-top` | 88 | Where a page's title sits, under the bar |
| `--gs-cover-w` / `--gs-cover-h` | 104 × 150 | A book on the shelf (NEO's tile), for a placeholder standing in for one |
| `--gs-spinner` | 24 | The spinner |
| `--gs-logo-icon` / `--gs-logo` | 24 / 40 | The Goldfish icon in the studio's bar; the full logo's height |

On touch screens (`@media (hover: none)`), the editor header grows to 48px and its targets to 44px, and it stays at full strength since there is no pointer to reveal it.

### Shape

| Token | Value | Used by |
|---|---|---|
| `--gs-radius-sm` | 4 | Chips, badges, small marks |
| `--gs-radius` | 6 | Controls |
| `--gs-radius-lg` | 10 | Cards, card rows, menus, choices |
| `--gs-radius-xl` | 12 | Dialogs |

Elevation: `--gs-shadow-1` for a lifted row, `-2` for menus and popovers, `-3` for dialogs. Shadows are tinted to the room in light mode.

### Colour

Two rooms share one set of role names. The dark room is `:root`; the light room is `body.light`, set by the Studio preferences in Studio → Options. Dark mode is on by default and can be switched off independently of the device appearance. The choice is stored in this browser so it also applies before sign-in. Write roles, never hex.

| Role | Tokens |
|---|---|
| Surfaces, back to front | `--gs-bg` (the room), `--gs-surface` (bars, panes), `--gs-raised` (dialogs, menus, cards), `--gs-field` (inputs) |
| Lines | `--gs-line` (dividers), `--gs-edge` (a control's border), `--gs-edge-strong` (hovered border) |
| Text | `--gs-text-strong` (titles, values), `--gs-text` (body), `--gs-text-muted` (hints, idle tabs), `--gs-text-faint` (placeholders, disabled) |
| States | `--gs-hover`, `--gs-selected`, `--gs-disabled` (opacity) |
| Accent | `--gs-accent` (fills), `--gs-accent-text` (gold words), `--gs-on-accent` |
| Danger | `--gs-danger` (fills), `--gs-danger-text`, `--gs-danger-edge`, `--gs-on-danger` |
| Success | `--gs-success-text` |
| Waiting | `--gs-placeholder` (where something is still on its way), `--gs-veil` (the room, see-through, over a busy screen) |

### Motion

`--gs-fast` (120ms) for hover and press, `--gs-base` (200ms) for reveals, both on `--gs-ease`. Animate colour, opacity and transform only. Every transition is removed under `prefers-reduced-motion`. The two loops, a placeholder's breathing and the spinner's turn, stop too; their words still say what is happening.

### Layers

`--gs-z-bar` < `--gs-z-header` < `--gs-z-panel` < `--gs-z-busy` < `--gs-z-status` < `--gs-z-toast`. Use these, never a raw z-index.

## Components

All in `components.css`, prefixed `gs-`. A screen's own sheet places them (margins, grid) and leaves their look alone.

### Buttons — `.gs-btn`

| Variant | Look | Use |
|---|---|---|
| `--primary` | Gold fill, 600 | The one thing to press on a screen or dialog: Publish, Save, Activate |
| `--secondary` | Bordered | Other actions: Preview, Import, + Shelf, Trash, Add a section |
| `--tertiary` | Muted words | The way out (Cancel) and quiet row actions |
| `--danger` | Red fill | The confirming answer to a destructive question |
| `--destructive` | Red words | A destructive action sitting on a row (Remove, Delete) |
| `--sm` | 32px tall | Dense places: headers, rows, bars |

Rules:
- At most one primary per view.
- Order in a group: tertiary, secondary, primary, with the primary at the trailing end.
- Disabled is `--gs-disabled` opacity; it keeps its variant.
- Press feedback is a 1px drop.

### Icon button — `.gs-icon-btn`

A 16px icon in a 32px square, muted until hovered. It always carries an `aria-label`; the JS `button(cls, text, click, label)` helper's fourth argument sets it.

Use Lucide icons with the existing `--gs-icon` size and `currentColor` for studio interface actions, including the editor. `scripts/build-studio.mjs` copies only the selected SVGs and their license from `vendor/lucide/` into `/studio/icons/` (and `/site-icons/` for the public site); add an asset to `vendor/lucide/icons/` and its list before using it. Decorative icons are hidden from assistive technology; an icon-only control needs its own accessible name. Fit engine-owned controls through `neo-theme.css`, without changing NEO source or semantic indicators such as menu checks.

### Link — `.gs-link`

| Variant | Look | Use |
|---|---|---|
| `.gs-link` | Gold words, underline on hover | An action inside content: Select all, Match the title, + Add a category, Turn all on, Reset to 100%, NEO license |
| `.gs-link--quiet` | Muted words, strong on hover | A way somewhere in the chrome: View site, Sign out, Trash, Back to Library, the editor's View on site |

Links take the size of the words around them; in a header or bar they get a 32px tall hit area. Studio links that already indicate a new tab use Lucide's `square-arrow-up-right-exit`, except the top bar's View site and editor header's View on site, which use `external-link`. The publish panel uses the same icons whether opened from the editor or Site.

**Text link or button?** A text link goes somewhere or shows something: another page, the live site, a reference sheet, a document. A button changes something or starts work: Publish, Import, + Shelf, Change fonts…, Try it, Preview of a draft. When a text link sits in a row with buttons, it follows them with 24px between.

### Fields

- An input, select or textarea is 40px tall (textarea grows from 80px), on `--gs-field`, with a `--gs-edge` border. A textarea's text starts `--gs-field-inset` from its top, level with an input's text.
- On focus the border turns gold; with keyboard focus a gold ring is added.
- `.gs-label` sits above the field and `.gs-hint` sits under it.
- An error, `.gs-error`, sits under the field and sets `aria-invalid` on it.
- A checkbox, `.gs-check`, is a 16px box with its words beside it, never below.
- A switch, `.gs-switch`, is for a setting that is simply on or off (Studio → Options, Site → General and Publish → Details): its words and `.gs-switch-hint` on the left, a 32 × 18 track at the row's trailing edge that turns gold when on. It is `<input type="checkbox" switch role="switch">` with its own `<label for>`, drawn the same in every browser. A checkbox stays for picking items from a list.
- A setting with a select or a stepper sits in a `.gs-setting` row, the same shape as a switch's: `.gs-setting-name` and its `.gs-hint` on the left, the `.gs-setting-control` at the trailing edge (a select is `--gs-setting`, 220px, wide). Under 640px the control drops below the words.
- A choice of one from two or three short options is a radio group, `.gs-radios`: a fieldset whose legend is a `.gs-label`, a `.gs-radio` per option stacked, and one `.gs-hint` under them. Use a select only when the list is long (languages).
- Legacy wrappers (`.sa-field`, `.hb-field`, `.pm-field`, …) pick up the same field style through `components.css`.

### Tabs — `.gs-tabs` / `.gs-tab`

Words over a 1px line, 24px apart, with no inner padding, so the first tab lines up with the page title. The chosen tab is strong text with a 2px gold underline, marked by `aria-current` or `aria-selected`.

### Chip — `.gs-chip`

A 32px bordered choice or chosen thing (tags, font choices) at 12px. A removable chip ends in an icon button with a close icon.

### Section shortcuts — `.gs-section-jump`

A compact sticky strip of tab-like section jumps in `--gs-text-sm`, one step below the page tabs. It scrolls horizontally when needed; the screen positions it within its own scroll area. These are navigation buttons, not a tablist or a selected state.

### Card, row, empty

- `.gs-card`: a `--gs-raised` surface with a `--gs-line` border and the large radius. Use it only when a group needs separating from the room.
- `.gs-row`: a list's row, at least 56px tall, with one top border. Every list (Content, Redirects, Trash, the Home page sections) uses it.
- `.gs-empty`: a dashed, centred note shown in place of an empty list.

### Badge — `.gs-badge`

A 20px gold-tinted mark beside a name ("Active"). Square-cornered, never a pill.

### Logo — `.gs-logo`

The final artwork lives in `public/brand/`, each piece in two variants: `-on-dark` for the dark room, `-on-light` for the light one. Use the files as they are; never recolour or redraw them.

| File | Use |
|---|---|
| `goldfish-icon-on-*.svg` | The tab icon, and the studio's bar (`.gs-logo--icon`, 24px, in the bar's gutter so the tabs keep the page title's edge) |
| `goldfish-logo-on-*.svg` | Icon and words: the sign-in and set-up pages (48px), About in Studio and the editor (`.gs-logo`, 40px) |
| `goldfish-word-on-*.svg` | The words alone, for a place that already shows the icon |

- In the studio, `GoldfishAbout.logo(kind, label)` draws both variants and `components.css` shows the one for the room, so it follows the Studio preference as it changes. With a label it is `role="img"`; without one it is hidden from assistive technology, for a logo beside its own name.
- The login and install pages pick the variant on the server from the same preference (`studioLogo` in `src/app/studio-appearance.ts`). On sign-in the logo is the `h1`, its alt the studio's name.
- The tab icon follows the device's appearance (`prefers-color-scheme`), since it sits on the browser's own chrome.

### Key — `.gs-kbd`

A 24px key cap for a keyboard shortcut: the field background, an edge border with a heavier bottom, sm medium type. It is drawn with `aria-hidden`; a `.visually-hidden` span beside it says the key's name ("Command Shift T"). The editor's ⌘/ sheet draws its keys the same way through `neo-theme.css`.

### Waiting — `.gs-skeleton`, `.gs-spinner`, `.gs-busy`

- `.gs-skeleton` stands in for something still loading, in its shape, and breathes by opacity until it is replaced. `--cover` is a shelf tile, `--line` a label. The Library draws its shelves this way while they are read (`library-wait.js`), with as many covers per shelf as were there last time; if the library cannot be read, a `.gs-empty` note says so.
- `.gs-spinner` is a gold arc turning on an edge ring. It never stands alone: words beside it say what is happening.
- `.gs-busy` is a see-through layer over the whole studio with a spinner and its words ("Opening “Title”…"), `role="status"`. It takes the clicks while the work finishes. Show it only when the wait is noticeable (after 150ms) and remove it however the work ends. Opening an item read ahead skips it.

### Dialog — `.gs-dialog`

- A native `<dialog>`, built by `dialog.js`: 480px wide, 32px padding, the xl radius, `--gs-shadow-3`.
- The title is an `h2` at `--gs-text-xl`.
- `.gs-dialog-foot` right-aligns its buttons in the order Cancel, secondary, primary.
- Focus starts on the primary action, including a destructive confirmation. When required input or consent comes first, focus its control instead; where choices are equal, focus the first. Arrow keys or Space move between grouped dialog actions and Enter activates the focused action. Space retains its usual behavior on other controls and on a lone button.
- `.gs-choices` / `.gs-choice` lay out two or three ways to begin side by side.
- Import dialogs explain their destination and accepted formats, with a shared drop area, a file chooser, and an explicit Import action. Manuscripts create Library items, chapters add to an open book, and backup ZIPs merge into the Library.

### Alert — `.gs-alert`

Something the writer should do, shown under the studio's bar in the page's column (`#goldfish-alerts`, "Recommended actions") and pushing the page down; it is not shown in the editor. A raised card with a 3px gold leading edge: `.gs-alert-title` (md medium) and `.gs-alert-detail` (sm muted) on the left, `.gs-alert-actions` at the trailing end, wrapping under the words when narrow. Its action is a small secondary button, since the page may already have its primary; links and Dismiss follow it. An alert that blocks work (a database update) cannot be dismissed.

### Save bar — `.gs-savebar`

The sticky foot of a page with unsaved changes: a status on the left and the actions (Preview, Discard changes, Publish) on the right. It runs full-bleed with a top rule.

## Patterns

- **Page:**
  - The content sits in a `--gs-column` column, starting at `--gs-page-top`.
  - Title at 2xl, then the tabs, then sections.
  - Each section has a lg title, a sm hint capped at `--gs-form`, then its content.
  - Columns align to the page title's left edge and the column's right edge.
- **Section shortcuts:** Site → General, Studio → Options, Studio → Shortcuts and Publish → Details keep their section jumps in a compact sticky strip at the top of the scroll area. The strip sits below the studio bar where present, scrolls horizontally when needed, and leaves section headings and focused fields visible.
- **Editor header:**
  - A 40px bar with Back to Library first, then the menus.
  - The trailing actions are View on site (link with external-link icon), Preview (secondary) and Publish (primary). View on site shows once the piece is published; Preview is always available.
  - The bar rests faded and comes to life on hover or focus.
  - A menu opens on hover; once one is open, moving the pointer across switches menus.
  - The bar never covers the editor's side panes.
- **Editor interface:**
  - Panes, navigation, bottom bar, search, editor-opened engine dialogs and the ⌘/ shortcuts sheet (which opens anywhere in the studio) use studio roles through `neo-theme.css`. The bottom bar stays quiet until reached for; touch targets expand where space permits. On narrow screens its controls scroll horizontally rather than being clipped.
  - The studio room follows the Studio preference. Changing its appearance also selects a matching writing page; the editor's Page menu can override that choice until the appearance changes again. Brighter Interface, focus mode, interface zoom and forced colours must remain usable. Keep the chosen chapter and tab identifiable without colour alone.
  - Keep the manuscript, notes and outline writing, page themes, font previews, and print-oriented content under the writer's own settings. Do not globally remap the engine's paper or ink variables to studio UI tokens.
- **Lists:**
  - Rows are separated by a top border only.
  - A row's actions are tertiary or destructive small buttons at the trailing end.
  - Reordering uses up/down icon buttons and a grip.
- **About:** Studio presents Goldfish and its developer first, followed by its license and credits for the NEO editor. The editor's About dialog shares that content; each full license opens in a scrollable dialog. Goldfish's version stays undisplayed until chosen and is distinct from the engine's version.
- **Profile:** Studio → Profile keeps the administrator's name, username and email together, followed by password management. Email-change verification is not available until outbound email is configured.
- **Search and AI:** Site → General sets site-wide crawler and search-indexing requests. Publish → Details offers each per-item switch only when its site-wide block is off; saved per-item choices remain in place when hidden. The AI request covers the item's public address and a book's chapters and feed, but not shared feeds or listings; crawlers can ignore it.
- **Options:** Studio → Options is the writer's editor options as an inline form: Studio preferences, Features, Writing, then Language and size, closed by the save bar. Nothing reaches the editor until Save changes; leaving with unsaved changes asks first, naming the page. Reset to defaults fills in the defaults for everything but the two languages, and still waits for Save. Inside a book, the editor's own Options… dialog stays, in the studio's look.
- **Shortcuts:** Studio → Shortcuts lists the editor's keys by group as `.gs-row`s, with the label on the left and `.gs-kbd` keys on the right. It follows the features turned on in Options.
- **Connected apps:** Studio → Connected apps opens like Options: the AI connections switch, House style and History as inline `.gs-row` sections. Below a rule, connected apps are cards (`.sc-card`, two to a row where there is room), each with its access badge (Read, Edit drafts, or Edit and publish), when it was last used and Revoke; with none, a first-run box explains what apps can and can't do and offers Connect an app. Connect an app is a three-step dialog: pick the app, copy its prompt (a read-only textarea and Copy), then wait while the screen checks for the new connection. The History groups an app's reads of one item into one line, labels each entry's kind with `.sc-kind`, and keeps what a publish showed the writer behind a "What you were shown" disclosure. The sign-in and upload pages an app sends the writer to are Next pages in the login page's look (`src/app/oauth/oauth.css`), not studio screens.
- **Agents in the editor:** an app's edit to the open book shows in NEO's hint line ("<App> is editing <chapter>"), never as a dialog, so the writer's typing is never interrupted.
- **Destructive flow:** a destructive button on the row opens a dialog, which confirms with a danger button. Trash holds what can still be restored.
- **Publish panel:**
  - A full-page dialog: the item's title in the head, a sidebar of places, the chosen view, and a foot saying what Publish will do.
  - It opens on Details, for books and articles alike. The sidebar's places come first, without checkboxes: Details, then Article for an article, then Narration. A book's chapters follow under a ruled Chapters heading, each with a checkbox to choose what goes public.
  - An article has nothing to tick: Publish includes its text whenever it is new or changed, with the details. While details are also changed, a secondary Save details (or Publish details, once it is public) sends them without the text.
  - A chapter or article view keeps its text in view. Its narration is one line above the text leading to Narration.
  - Privacy sits above the narration line: "Visibility: Public" with a small secondary Make private, or, once private, a card with the password (a readable `.gs-input`, Copy and New), Make public, and Copy link and password for the password readers have now. Like the details, a change of visibility or password waits in the panel ("Not published yet", in the accent) until Publish details, or Publish with the text, sends it; Discard puts it back, and the publish question names what changes. It can be set before a chapter's first publish. In the sidebar a private entry shows a lock just before its state. A part is a heading and is never private.
  - Narration appears only when it is turned on in Studio or recordings exist, with a quiet status beside it (to review, or how many are published). For an article it shows the recordings, then the ways to add one; for a book it lists the published chapters with each one's narration, and a chosen chapter opens in place with a way back to all chapters. Until something is published it says so.
  - On narrow screens the sidebar stacks above the view.
- **Categories:** the book and post publish panels share a manager beside Add a category. Compact boxes follow the Home settings' row pattern: grip, expandable name, movement controls, then edit and trash. Children expand beneath their parent. Edit and delete expand inline, replacing the trailing icons with apply/cancel; deletion's explanation stays visible instead of opening a second dialog. All changes wait for Save. Deleting unlinks content and promotes children; renaming keeps the URL slug. Dragging reorders siblings, while Edit changes parents. Moving changes public category addresses without an automatic redirect.

## Deliberate exceptions

These show content rather than interface, so they keep their own values:
- Font previews: `.sf-sample`, `.sf-font`, `.th-sample`, `.th-ink`.
- The social share mocks in `.pm-preview`.
- The diff colours in `.sp-doc`.
- The section sketch tiles: `.hb-sketch`, `.sk`.
- The editor's paper, writing, page layout and font samples. Compact engine controls may keep their geometry where changing it would disturb the manuscript or navigation.

The login and install pages live in Next (`src/app/login/login.css`, scoped to `.gs-login`). They restate the studio's dark and light values because the studio sheets don't load there; keep them in step with `tokens.css`.
