# Goldfish Studio

> **v1.0.0-beta.1: pre-launch beta.** Goldfish is usable and under active development. Expect rough edges, keep your own backups, and please [share feedback](#feedback).

Goldfish is an open-source publishing system for writers: a studio for your work and a website for your readers, together in one place.

Write and organise books and articles in the studio, decide what to publish, and shape the site where readers find them. Goldfish brings the writing workspace, publishing tools and public website together as one application.

Built by [tveshaj.com](https://tveshaj.com).

## What you can do

- **Write and organise:** keep books and articles in a library, arrange books into chapters, and use the editor for writing.
- **Publish on your terms:** keep drafts separate from published pages, preview your work, and publish articles or books chapter by chapter. Make any chapter or article private, so only readers you give its password can read it.
- **Make the site yours:** build a home page, choose and preview a theme, and manage site settings.
- **Read and share:** a compact reading header keeps navigation and sharing close; draft previews share only an existing published page.
- **Help readers discover your work:** organise publications with categories and tags, and manage search and sharing details, feeds and redirects.
- **See site activity:** view private, self-hosted analytics for pages, referrers, countries and outbound links.
- **Keep a copy of your work:** create or download library backups and import compatible library ZIP archives.

## Feedback

This is a beta, and feedback shapes what comes next. Useful things to report:

- **Bugs:** what you did, what you expected, what happened instead, and your browser and device. Screenshots help.
- **Confusion:** anything that took more than one try to find or understand.
- **Ideas:** what you wanted to do but couldn't.

Report them as [GitHub issues](https://github.com/tveshaj/goldfish-studio/issues). Check open issues first and add to an existing one if it fits. Never include passwords, connection strings or other secrets in an issue.

Report security problems privately instead, through [Report a vulnerability](https://github.com/tveshaj/goldfish-studio/security/advisories/new), so they can be fixed before they are public.

### Contributing code

Pull requests are open to collaborators only. To suggest a change, open an issue describing it instead. You are welcome to fork the project under the [MIT license](LICENSE).

### Known beta limitations

- One writer per installation. The first person to open `/install` becomes the administrator.
- Narration needs a server that can run FFmpeg and background work. Hosts without that run with narration switched off (see [Deploying](#deploying)).
- Beta upgrades may require a migration or conversion step; keep a database backup before updating.

## Working in the studio

The editor and Publish panel have their own studio addresses. Refresh, bookmarks and browser Back/Forward return to the corresponding view; editor writing is autosaved, while unsaved Publish details still require confirmation before leaving.

Goldfish warns when a book or article appears to be open in another tab or device. You can continue, but simultaneous edits can conflict or overwrite one another. This is a best-effort warning, not a lock: a disconnected or sleeping device may not be detected. Offline writing remains available, and unsent saves wait in the browser until a connection returns.

## Getting started

### Requirements

- Git.
- Node.js 22.12 or later on the 22.x line, and pnpm 12. `package.json` declares both; `corepack enable` installs the matching pnpm.
- A PostgreSQL database, or Docker Engine with Docker Compose v2 if you want setup to run a local PostgreSQL container.

### Run locally

1. Clone the repository:

   ```sh
   git clone https://github.com/tveshaj/goldfish-studio.git
   cd goldfish-studio
   ```

2. Install dependencies and run the setup wizard:

   ```sh
   pnpm install --frozen-lockfile
   pnpm run setup
   ```

   The wizard can start PostgreSQL in Docker with a persistent volume, configure an existing PostgreSQL database, or show manual setup instructions. For Neon, it explains how to create a dedicated database and find its **Direct** (not pooled) connection string. Connection strings are entered without terminal echo and saved to the ignored `.env.local`; the wizard tests the connection and asks before applying migrations to an existing database. It generates a session secret if one is not already configured. The Docker volume persists after stopping the container; do not remove it unless you intend to delete the local database.

   For a non-interactive setup, copy `.env.example` to `.env.local`, set `DATABASE_URL` and a `SESSION_SECRET` of at least 32 characters, then run `pnpm db:migrate`. For Neon, use its Direct (not pooled) connection string.

3. Start the development server:

   ```sh
   pnpm dev
   ```

   Open [localhost:3000/install](http://localhost:3000/install) to create the administrator account. Once setup is complete, `/install` is closed and you can sign in to [localhost:3000/studio/](http://localhost:3000/studio/) with your username and password. The public website is at [localhost:3000](http://localhost:3000/).

## Deploying

Goldfish runs as a long-running Node.js server (`pnpm build`, then `pnpm start`) with a PostgreSQL database. The beta uses a [Neon](https://neon.tech) database.

Serverless platforms such as Vercel are not recommended: their request and response size limits break backup downloads, ZIP imports and larger cover images, and narration cannot run there.

### 1. Create the database

Create an empty PostgreSQL database and copy its connection string. On Neon, use the **direct** (not pooled) connection string, for example `postgres://user:password@ep-….neon.tech/goldfish?sslmode=require`. Treat it like a password.

Apply the migrations from your computer. Put the connection string in `.env.deploy.local` as `DATABASE_URL=…`, then run:

```sh
node --env-file=.env.deploy.local scripts/migrate.mjs
```

Git ignores this file, and this keeps the connection string out of your terminal output and shell history. Avoid `.env.production.local`: Next.js loads it into every local production build, including the end-to-end tests, which would then use the live database.

After an upgrade that adds migrations in [`drizzle/`](drizzle/), the studio shows **Update your database** under its bar. **Update database** applies them from the studio after you confirm you have a database backup; a lock keeps two servers or clicks from applying them twice. Running the command above before the new version starts does the same.

### 2. Configure the server

| Variable | Required | Value |
| --- | --- | --- |
| `DATABASE_URL` | Yes | The database connection string. |
| `SESSION_SECRET` | Yes | At least 32 random characters, from `openssl rand -base64 32`. Changing it signs everyone out. |
| `SITE_URL` | Recommended | The public address, for example `https://example.com`, used in feeds and the sitemap. |
| `GOLDFISH_NARRATION` | On hosts without FFmpeg or background work | `off` hides narration in the studio and on the site and stops the narration worker. Remove it to turn narration back on; nothing is lost. |

Use Node.js 22, the build command `pnpm build` and the start command `pnpm start`. Configure the variables above in your host's application settings, then deploy.

### 3. Claim the studio

Open `https://<your site>/install` **as soon as the first deployment is live**: whoever opens it first becomes the administrator. Then sign in at `/studio/`.

### Updates

When the studio is opened, at most once every 12 hours, the server asks GitHub for the releases of [tveshaj/goldfish-studio](https://github.com/tveshaj/goldfish-studio/releases). When one is newer than the running version (`package.json`), the studio shows **Goldfish Studio … is available** with its release notes; pre-releases are offered only while a pre-release is running. The request sends nothing about the site or its readers. Goldfish cannot replace its own code: deploy the new release the way it was installed, then apply any database update the studio asks for. Dismissing the notice hides that version until a newer one appears.

## Analytics

**Site → Analytics** shows visitors, visits, pageviews, popular pages, referrers, countries and outbound link clicks for the last 7, 30 or 90 days. Collection is on by default and can be switched off in **Site → General**; the Analytics tab is hidden until it is switched back on, and existing data is retained. The switch saves immediately and is enforced on the server, including for pages already open. Reports are private to the signed-in writer; there is no public share link or separate dashboard.

The referrers list includes **Direct** for visitors whose visit has no known referring site. This can include bookmarks, typed addresses and links that do not provide a referrer.

Goldfish counts visits itself, in its own database, with no cookies, no third parties and no separate service. The tracker is a small script on public pages. It sends the page path when a page opens and the site name of an outbound link when one is clicked; query strings, fragments, page titles and full referrer addresses are never sent or kept. A referrer is kept only as the other site's name.

- **Visitors** are told apart by a one-way code made from the IP address, the browser's user agent and a secret derived from `SESSION_SECRET` that changes every calendar month (UTC). The IP address is never stored, and codes cannot be linked across months, so a reader who returns next month counts again.
- **Visits** end after 30 minutes without activity.
- **Countries** are looked up from the IP address when the page view is recorded, using the vendored DB-IP Country Lite database (`vendor/dbip/`). Update it deliberately; locations are approximate and depend on the host setting a trustworthy `X-Forwarded-For` header.
- **Not counted:** visits with a writer session cookie, previews and the studio, known bots, and browsers that send Do Not Track or Global Privacy Control.
- **Retention:** records older than 13 months are deleted.

Events are stored in the `analytics_events` table, which is not part of library ZIP backups; back up the database separately. The **i** next to Activity in **Site → Analytics** explains the counts to the writer. Every site also has a brief privacy page at `/privacy`, linked as **Privacy policy** in the footer. It names the site and, when set, the writer from **Studio → Profile → Name**, follows whether analytics is on and points readers to the site's contact details. It is generic and cannot be edited yet; review it and the legal requirements for your site before collecting analytics.

Installations that used the earlier Umami-based analytics keep its data in the PostgreSQL `goldfish_umami` schema, which Goldfish no longer reads. Once it is no longer needed, drop it with `drop schema goldfish_umami cascade`.

## Connected AI apps

An AI app (Claude, ChatGPT, Gemini, Antigravity, Cursor, VS Code, or any app that speaks the [Model Context Protocol](https://modelcontextprotocol.io)) can read the library, edit books and articles alongside the writer, arrange the home page, and publish with the writer's yes. It works on words, not on the site: it can't touch settings, themes, fonts, redirects, narration, backups or the account, and it can't delete an item or a chapter.

- **Turning it on:** **Studio → Connected apps → Allow AI apps to connect**. It is off by default; while off, the connector's addresses answer 404. It needs HTTPS (or `localhost`); the address apps use comes from `SITE_URL`, or else the request's host.
- **Connecting:** **Connect an app** gives a prompt to paste into the app. The app sends the writer to a Goldfish sign-in page, where they choose **Read only**, **Read and edit drafts** (chosen to begin with) or **Read, edit and publish with my yes**. Terminal apps get a code to enter at `/oauth/device/verify`. There are no API keys.
- **Editing:** apps edit paragraph by paragraph, and the open editor shows their changes within seconds. If the writer and an app change the same words at once, the writer's stand and the app's go to the item's Darlings. A snapshot is kept before an app's first edit to a chapter, then every 10 minutes while it works.
- **Publishing:** only apps given **Read, edit and publish with my yes** can publish; a drafts-only app leaves publishing to the writer in the studio. An app that can publish must show the server's review, every warning and a preview, then ask. Publishes that touch narration, or take a whole item off the site, are handed back to the writer in the studio.
- **Pictures:** only ones the writer gives or asks for. Covers stay Goldfish's built-in cover unless the writer asks; the server draws it with the same code the studio uses.
- **Oversight:** the **History** shows what each app did, including the review the writer saw before a publish and their reply. **Revoke** ends one app; **Disconnect all** or changing the password ends them all; turning connections off stops every app at once until it is turned back on.

The design and its guardrails are in [docs/mcp-connector.md](docs/mcp-connector.md). The connector address is `<site>/api/mcp`.

## Backups and narration

Library backups are Goldfish ZIP archives stored in the same database, not independent database backups. Books use `book-…/book.json`; articles use `article-…/article.json`. Their compact IDs encode the UTC year and month and a shared per-month sequence, for example `article-1ABaa`. IDs are unique within one library, not across installations. The ZIP format is not a desktop NEO library. Import merges active items and shelves; it does not restore items in Trash. Existing IDs are skipped and cross-type ID collisions are rejected; archives with older-format IDs cannot be imported. Backups cover the library, not the entire site. Keep separate PostgreSQL backups for a deployment and verify that you can restore them.

Use **Import manuscript** in the Library to create new books or scripts from `.docx`, `.txt`, `.md`, `.fountain`, or `.fdx` files. In an open book, **Document → Import Chapters** adds `.docx`, `.txt`, or `.md` files as chapters when More exports is enabled. Import Goldfish library ZIPs separately under **Studio → Backups**.

Create library backups manually under **Studio → Backups**. Each backup shows its size and remains available until deleted. Download copies to a separate location; stored library backups are not a substitute for independent database backups.

**Studio → Narration** enables uploaded recordings for published articles and chapters. In Publish, select an entry to upload, preview, download, publish or delete its recording. Uploads are limited to 50 MiB and two hours and are converted to mono MP3 at a choice of 32, 48 or 64 kbps; the server needs FFmpeg with the `fd` protocol and `libmp3lame`. Readers can listen on the published page. Turning narration off deletes published recordings and recordings awaiting review.

New library backups include published recordings, not recordings awaiting review. Existing backups are never modified. Imported recordings are private and are restored only for newly imported items; publish the text, review the recording, and explicitly attach and publish it. Backups with recordings are limited to 90 MiB of audio and a 100 MiB archive so they can be imported. Keep separate copies of your audio as well.

**AI narration** uses Kokoro 1.0 q8 and one American English voice locally on the server. Enable it in Studio, then select a published article or chapter in Publish and choose **Generate narration**. Generation runs in the background; listen to the private result and explicitly publish it when satisfied. Republishing changed text removes the old recording after confirmation and queues a private replacement for AI recordings. Uploaded recordings are not regenerated. Jobs can be cancelled or retried; interrupted jobs are retried up to three times. Up to 20 jobs can wait or run.

The model and voice files are downloaded from Hugging Face and checked against pinned sizes and SHA-256 hashes. The download is approximately 89 MiB. Turning AI off retains them; deleting the model disables AI and removes its files without deleting recordings. A newer model requires an explicitly supported Goldfish update; the app does not automatically follow upstream releases.

AI narration is intended for a long-running Node server, not a serverless deployment; on other hosts, set `GOLDFISH_NARRATION=off` (see [Deploying](#deploying)). It needs FFmpeg with `libmp3lame`, CPU inference support from `onnxruntime-node`, enough memory for the model, and writable temporary disk space. The actual runtime has been tested on Apple Silicon macOS; other platforms have not been verified. Long jobs can use several hundred MiB of temporary disk and are limited to 100,000 characters, two hours of audio, and two hours of processing per attempt. Text containing some links, symbols, fractions or ranges is rejected rather than silently dropped; names and other words can still be pronounced incorrectly, so review every recording. Only the published snapshot is used, not subsequent draft edits.

The model, voice files and temporary work are stored on the server in `.goldfish/narration/`, outside library backups. Set `GOLDFISH_MODEL_DIR` to use another persistent writable directory; instances using the same database must share it. The model download contacts Hugging Face, but inference does not send the text to a speech service. The Kokoro model is Apache-2.0 licensed; its English pronunciation stack includes MIT-licensed components and Apache-2.0 Misaki data, with third-party notices in the installed packages. The ONNX Runtime package includes CPU binaries; its optional postinstall is explicitly disabled in the pnpm workspace rather than downloading GPU binaries.

### Recording cleanup with Clear

Clear is an optional, separately licensed speech-cleanup runtime, not part of Kokoro. **Studio → Narration → Recording cleanup** presents its [source-available license 1.2](https://license.desertant.com/1.2), [Terms of Service](https://license.desertant.com/terms), attribution and licensing/usage disclosure. An authorized administrator must explicitly accept before downloading. Nothing from Clear is installed, loaded or downloaded by the ordinary application install or startup.

For local development and evaluation with `pnpm dev` (`NODE_ENV=development`), no API key, app ID or device-ID secret is required. Turn on **Offer recording cleanup** in Studio; its setup dialog asks for explicit acceptance of the vendor terms, downloads Clear and enables cleanup after successful setup. The SDK's normal licensing/usage reporting stays enabled. This exception is for building and testing only, not ordinary business use or a deployed service.

For production server deployments, configure these server-only environment variables and restart the server before setup:

- `DAL_API_KEY`: a **Server** platform key from [Desert Ant Labs](https://platform.desertant.com).
- `DAL_APP_ID`: the app ID registered for that key.
- `DAL_DEVICE_ID_SECRET`: at least 32 characters of cryptographically random secret text, shared across instances and kept stable. For example, generate it with `openssl rand -hex 32`; never expose it to browsers or commit it.

Setup requires npm, writable persistent model storage, network access to the npm registry and Hugging Face, and Apple silicon macOS or x64/arm64 Linux supported by the native SDK. The Clear SDK/core are pinned to 6.0.0, with Koffi 2.16.3. After acceptance, setup installs this optional runtime with lifecycle scripts disabled into `GOLDFISH_MODEL_DIR/clear-6.0.0` (or `.goldfish/narration/clear-6.0.0`), loads the SDK-pinned, SDK-verified weights, and records their local SHA-256 inventory. Cleanup checks that inventory before loading; missing/damaged files require explicit reinstallation. The displayed disk use includes the runtime and weights. Delete cleanup model removes these files and private cleaned previews, not recordings or backups. Updates require a deliberate Goldfish-supported version change, not automatic upstream updates.

Turn on **Offer recording cleanup** to start setup if needed. Consent is requested in a dialog, not through an always-visible checkbox. Setup shows separate installation, download and verification stages, with the SDK's actual download percentage when available; stages without measurable progress use an indeterminate bar. Cancellation or failure leaves cleanup off and allows retry. **Download cleanup model** prepares it without enabling the preference. Privacy, licensing and attribution remain available under **About cleanup**.

An upload then offers **Clean recording**, also available later on matching uploaded recordings. Compare original and cleaned previews and choose **Keep original** or **Use cleaned recording**. Acceptance replaces the private pending recording only; publishing is always a separate action. A published original stays public until a replacement is explicitly published. Failures, cancellation, stale text and changed recordings cannot replace the original. AI-generated audio is never cleaned automatically.

Cleanup processes the stored MP3, not a lossless copy of the pre-conversion upload. It is limited to **ten minutes per recording**, one operation at a time, with a fifteen-minute timeout. The Node SDK uses whole sample arrays; allow at least 1 GiB of available memory and several hundred MiB of temporary disk, in addition to the application. This is for long-running Node servers, not serverless request runtimes. Closing the page or restarting the server can interrupt work; the original survives and cleanup can be retried. Private cleaned candidates survive a reload until accepted, discarded or invalidated. They are not included in library backups.

Clear reduces background noise and room echo in speech, and may remove music or other intentional sounds. Audio processing runs on the Goldfish server, not in the reader's browser, and audio is not uploaded to Desert Ant. **Required licensing/usage reporting stays enabled**: the writer's browser persists a random device ID in local storage and sends it to Goldfish for cleanup; the SDK derives a licensing identifier using the server secret and reports it to Desert Ant. No reader device IDs are created for playback. Review the vendor's current terms and your privacy notice before enabling. SDK reporting is not disabled or bypassed. The terms may change and can impose fees above the vendor's free tier; the deployment operator is responsible for the app's account and key, not public readers.

The consent gate, private-candidate lifecycle and UI can be tested without downloading Clear. Real native inference and listening quality require an authorized installation and have not yet been verified for this integration.

### Resetting a forgotten password

Goldfish does not send email. If you are locked out, reset the administrator password from the server or from your computer with the database connection string:

```bash
pnpm reset-password
```

It reads `DATABASE_URL` from the environment, `.env.local` or `.env`, or accepts a connection string as an argument (`pnpm reset-password "$DATABASE_URL"`). For non-interactive shells, pipe the new password on stdin (`printf '%s\n' "$NEW_PASSWORD" | pnpm reset-password`). Resetting the password signs out all active sessions and clears login rate limits.

### Converting older local item IDs

The one-off converter changes existing Book and Article IDs and their structured references to compact IDs. Published reader URLs remain unchanged; old Studio and preview addresses do not. Older-format ZIPs cannot be imported.

Sync pending edits on every browser and device, then close Studio tabs before conversion. The server cannot check an offline outbox. If an old queued edit later reaches the server, click the red save indicator to download it for manual recovery; do not clear that browser's site data.

Run `node scripts/upgrades/convert-item-ids.mjs` for a dry run. After checking the database name, apply with `node scripts/upgrades/convert-item-ids.mjs --apply --confirm-synced`. The converter accepts only a local PostgreSQL connection and runs in a transaction. If the writer knowingly accepts the risk of unsynced edits, use `--accept-unsynced-risk` instead of `--confirm-synced`. Verify the converted library and public site, create and verify a new Goldfish ZIP backup, and only then remove older server-stored ZIPs. Downloaded ZIPs are not touched.

## Development

Goldfish uses Next.js, React, PostgreSQL and Drizzle.

| Area | Location |
| --- | --- |
| Studio UI | [`src/studio/`](src/studio/) |
| Public website | [`src/app/_site/`](src/app/_site/), [`src/app/[...path]/`](src/app/%5B...path%5D/), [`src/themes.ts`](src/themes.ts) |
| Server and API | [`src/server/`](src/server/), [`src/app/api/`](src/app/api/) |
| Database schema and migrations | [`src/server/db/`](src/server/db/), [`drizzle/`](drizzle/) |
| Tests | [`tests/`](tests/), [`e2e/`](e2e/) |

`public/studio/` and `public/site-fonts/` are generated. Edit the sources instead and run `pnpm build:studio`; `pnpm dev` and `pnpm build` run that build automatically. See [DESIGN.md](DESIGN.md) for studio design conventions and [AGENTS.md](AGENTS.md) for repository boundaries.

Studio APIs live under `/api/gf-studio/`, with separate library, publish, site, account and presence routes. The editor's `window.neo` bridge adapts the vendored editor to Goldfish's library API; other studio features use their own domain routes.

When upgrading an existing local installation to these API paths, sync unsent edits and close old Studio tabs before restarting the server. Reload Studio afterward; browser outbox storage remains unchanged.

### Checks

```sh
pnpm exec tsc --noEmit
pnpm test
pnpm audit
```

`pnpm audit` should report no known vulnerabilities. Overrides in [`pnpm-workspace.yaml`](pnpm-workspace.yaml) lift a few packages that other dependencies pin to vulnerable versions; review them when upgrading Next.js or drizzle-kit.

End-to-end tests use Playwright and **erase data in the test database**. Create a separate, disposable PostgreSQL database; never point them at your development or production database. Install the required browsers, then run:

```sh
pnpm exec playwright install chromium webkit
createdb goldfish_test
TEST_DATABASE_URL=postgres://localhost:5432/goldfish_test pnpm test:e2e --project=chromium --project=webkit
```

The test runner builds and starts its own server. Adjust the test database URL if needed. When finished, remove the disposable database with `dropdb goldfish_test`.

## License and credits

Goldfish Studio is available under the [MIT license](LICENSE). Third-party components have their own licenses.

The editor is powered by [NEO](https://github.com/hughhowey/neo), a writing app by Hugh Howey, available under its own [MIT license](vendor/neo/LICENSE).

Analytics locates countries with IP Geolocation by [DB-IP](https://db-ip.com), available under the [Creative Commons Attribution 4.0 license](vendor/dbip/LICENSE.txt).
