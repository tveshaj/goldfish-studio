# Goldfish Studio

A web CMS for one writer, in the family of WordPress and Ghost: a studio (`/studio`) where books and posts are written and published, and the public website readers see. Next.js 15, Postgres via Drizzle, pnpm.

## Map

| Area | Where |
|---|---|
| Studio UI (vanilla JS + CSS) | `src/studio/` → built into `public/studio/` |
| The editor and Library shelf | `vendor/neo` (vendored NEO, MIT) |
| Public website | `src/app/_site`, `src/app/[...path]`, `src/themes.ts`, site part of `src/app/globals.css` |
| Login | `src/app/login/` (Next, own scoped `login.css`) |
| Brand logos (final artwork, `-on-dark` / `-on-light`) | `public/brand/` |
| Server logic and API | `src/server/`, `src/app/api/` |
| AI connector (MCP): OAuth, tools, sign-in and upload pages | `src/server/mcp/`, `src/app/api/mcp/`, `src/app/oauth/`, `src/app/upload/`, `src/app/.well-known/`; spec in `docs/mcp-connector.md` |
| Tests | `tests/` (vitest), `e2e/` (Playwright, Chromium + WebKit) |

## NEO is an ingredient

NEO supplies the editor experience, one ingredient in our product; everything around it is ours. We fit NEO, we never customise it.

- `vendor/neo` stays byte-for-byte upstream. `scripts/build-studio.mjs` assembles NEO's window with our pieces; when NEO changes shape, the build script adapts.
- The snapshot is NEO commit `7366b41f5a21d90b049e0408f250a42da056c900` (v2.0.0). Update it deliberately, not automatically.
- Our code talks to NEO only through `window.Studio` (`src/studio/editor-host.js`). NEO's globals are read there and nowhere else.
- NEO's look is fitted only in `src/studio/neo-theme.css`, loaded last. Our own components never borrow from it.
- Our names are ours: `gs-*` classes, `Studio`, `Goldfish`. NEO is credited, but its name stays out of our identifiers.
- NEO-owned hooks the e2e suite relies on: `.fr-choice`, `.fr-font`, `.options-modal .m-ok`, `.modal-backdrop`, `.about-line`.

## Studio design

Read [DESIGN.md](DESIGN.md) before touching any studio CSS or any JS that builds studio UI. It covers tokens, components, patterns and the deliberate exceptions.

- Write every value as a `--gs-*` token from `tokens.css` and build from the `gs-*` components in `components.css`. A screen's sheet positions components; their look stays in `components.css`.
- Sheet order is `tokens.css` → `components.css` → screen sheets (`admin.css`, `publish.css`, `web-menu.css`, …) → `neo-theme.css`. A screen rule with equal specificity overrides a component (e.g. `.sa-field { display: block }`), so raise the screen selector with a compound class when you mean to keep the component's layout.
- NEO styles its shelf by ID with `body.light` / `.bright` variants; to win, anchor on `#shelf-header` or another ID.
- The website keeps its own themes. Studio changes stay out of `src/app/_site`, `src/themes.ts` and the site part of `globals.css`.

## Generated files

`public/studio/` and `public/site-fonts/` are build output. Edit `src/studio/` and rebuild with `pnpm build:studio` (also run by `dev` and `build`).

Hosts may cache `/studio/` files for days under their names, so the build adds `?v=<content hash>` to every script and sheet `index.html` names. Files NEO loads by its own fixed paths (locales, fonts, dictionaries, the spellcheck worker) carry no hash: after updating the NEO snapshot, purge the host's cache.

## Checks

- `pnpm exec tsc --noEmit`
- `pnpm test` (vitest)
- `TEST_DATABASE_URL=postgres://localhost:5432/<db> pnpm test:e2e --project=chromium --project=webkit`. The default DB is in `e2e/env.ts`. Use a throwaway DB name per session and `dropdb` it after.

Known flakes, so rerun them alone before investigating: the menu keyboard test in `e2e/menu.spec.ts`, and the WebKit first-run step in publish's "post deleted" test.

## Commits and releases

- Whenever asked to commit or push, read and follow `.gemini/skills/git-release-planner/SKILL.md` first to classify the changes and decide whether to commit/push only or cut a new tag/release (using `v1.0.0-beta.N` while in beta).
- Never add `Co-authored-by:` trailers to commit messages.
