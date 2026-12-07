# Goldfish Studio and Instatic: setup comparison

**Bottom line:** Instatic gets from checkout to a working development CMS with fewer prerequisites because it defaults to SQLite and makes local configuration optional. Goldfish's extra effort is primarily its required PostgreSQL database, session-secret setup, and explicit migration—not its build step. Instatic also offers one-click hosted templates; that is a hosting integration, not just a shorter command sequence.

This comparison follows the user journey to a working CMS, then notes the alternatives that materially reduce or add setup work. It does not assume the products must use the same database or deployment model.

## Shortest path to a working CMS

| | Goldfish Studio | Instatic |
|---|---|---|
| Runtime/tooling | Node.js 22.12 on the 22.x line and pnpm 12 | Bun 1.4.1+ |
| Required local service | A running PostgreSQL server and permission to create a database | None: SQLite is the local default |
| Setup before starting | Install dependencies; create a database; copy `.env.example`; generate and set `SESSION_SECRET`; apply migrations | Install dependencies |
| Start and first run | `pnpm dev`, then open `/install` to create the administrator | `bun run dev`, then open the site and follow its first-run flow |

Goldfish's current [Getting started instructions](../README.md#L50-L92) make the database, secret, and migration requirements explicit. Its [environment template](../.env.example#L1-L7) defaults `DATABASE_URL` to PostgreSQL and leaves `SESSION_SECRET` blank. The app does not require a separate user-invoked Studio build during development: [`pnpm dev` and `pnpm build` both run the generated Studio build automatically](../package.json#L11-L18).

Instatic's [Quick start](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/README.md#L166-L179) is `git clone`, `cd`, `bun install`, `bun run dev`. Its [.env.example](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/.env.example#L1-L7) says local development normally needs no env file; it defaults to SQLite and skips Docker. Its dev script creates the database directory as needed ([`scripts/dev.ts`](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/scripts/dev.ts#L1-L8)). A Bun version is still a prerequisite, but no database service or manual secret setup is needed for this path.

## What makes the difference

1. **Database setup is the largest local gap.** Goldfish requires PostgreSQL before the app can start. Instatic's default SQLite path removes database installation, service startup, database creation, and connection-string setup. Matching that convenience in Goldfish would require a supported local database alternative or a helper that provisions PostgreSQL; it is not just a documentation edit.
2. **Goldfish asks the developer to prepare application configuration.** A generated session secret and `.env.local` are reasonable safeguards, but they add a manual step that Instatic avoids for local development. A setup command could generate the local secret and configure defaults without weakening production requirements.
3. **Goldfish exposes migrations as a separate step.** This is explicit and appropriate for database lifecycle control, but it is another prerequisite before first run. A local bootstrap could validate the database and run migrations with a clear, visible result. Avoid silently running production migrations at every server start.
4. **Build is not the main source of friction.** Goldfish already folds its generated Studio build into `pnpm dev` and `pnpm build`. Instatic likewise provides `bun run start` to build and serve its admin app ([Quick start](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/README.md#L177-L179)). Simplifying or hiding Goldfish's internal build further would save little for users.
5. **The README feels longer than the install path itself.** The core local instructions occupy [Getting started](../README.md#L48-L92); the rest of the README also covers deployment, backups, narration, and optional recording cleanup. Those topics are useful operational and product documentation, not steps every new local user must perform.

## Alternate paths that change the effort

- **Instatic hosted install:** its README presents Railway templates that generate secrets, attach storage, and configure health checks, as well as Render and Docker/VPS options ([deployment options](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/README.md#L43-L68)). This gives it a materially shorter hosted path than Goldfish's documented flow, which asks the operator to create PostgreSQL, apply migrations, configure server variables, build/start the app, and claim `/install` ([Goldfish deployment steps](../README.md#L94-L127)).
- **Instatic self-hosted install:** its VPS guide offers a Compose SQLite mode with one app container, or a Postgres mode with app and database containers; source-build and published-image variants are documented ([VPS setup matrix and prerequisites](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/docs/deployment/vps.md#L9-L56)). SQLite is a one-command Compose start after obtaining the files; Postgres requires configuration, including a database password ([Postgres setup](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/docs/deployment/vps.md#L96-L123)). Docker reduces manual service wiring but remains a prerequisite.
- **Goldfish hosted install:** the README currently documents a Node.js host setup rather than a bundled application/database stack. Migration is intentionally run from the operator's computer, separately from the hosting provider's build/start commands ([Goldfish deployment steps](../README.md#L100-L123)).

These are not perfectly equivalent promises: Instatic offers SQLite as a product mode and provider-specific templates, while Goldfish documents PostgreSQL and a Node.js host. The extra setup is real, but some of it follows from those product and deployment choices.

## Recommended simplifications

1. **Add a short, copy-paste local quick path near the top of the README.** Keep detailed explanations and operational guidance linked below it. The current steps are already explicit; make the minimum path easier to scan rather than removing security or migration context.
2. **Implemented: local bootstrap wizard.** `pnpm run setup` offers a persistent local PostgreSQL container through Docker Compose, an existing PostgreSQL/Neon path with hidden input and connection checks, and manual instructions. It creates `.env.local` safely, generates a session secret when needed, and asks before running migrations against an existing database; see [Getting started](../README.md#L50-L82) and [scripts/setup.mjs](../scripts/setup.mjs).
3. **Treat SQLite support as a larger, optional parity project.** It would remove the strongest prerequisite, but changes the database layer and should be justified and validated as a product-level decision—not presented as a quick install-script fix.
4. **For hosted installs, decide whether a first-party deployment template is in scope.** Instatic's one-click advantage comes from maintained platform templates and storage/health-check wiring. A Goldfish equivalent would need to preserve its external PostgreSQL, migration, secret, and persistent-storage requirements.
5. **Keep optional feature requirements out of the first-run path.** Continue explaining narration and Clear where relevant, but make clear they are not required to install or start the ordinary application; the README already states that Clear is not installed during ordinary setup.

## Caveats

- This compares setup friction, not feature parity or overall quality. SQLite versus PostgreSQL and managed templates versus operator-managed deployment have different trade-offs.
- Instatic's checked source revision is [`629f600`](https://github.com/CoreBunch/Instatic/commit/629f6008032324c5a315a1b9fbc55661cbe64b03). Its README describes the project as pre-1.0 and says workflows may change ([maturity note](https://github.com/CoreBunch/Instatic/blob/629f6008032324c5a315a1b9fbc55661cbe64b03/README.md#L195-L206)).
- Goldfish's README has pre-existing working-tree changes; local source references above point to the inspected working-tree content. No existing files were changed for this comparison.
