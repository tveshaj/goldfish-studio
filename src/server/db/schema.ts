import { bigint, boolean, check, customType, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

// One row per file of a NEO Library folder, keyed by its path inside it
export const libraryFiles = pgTable('library_files', {
  path: text('path').primaryKey(),
  content: text('content'),
  bytes: bytea('bytes'),
  size: integer('size').notNull(),
  mtime: bigint('mtime', { mode: 'number' }).notNull(),
});

// Advisory editing presence; expired rows do not prevent offline writing.
export const editorPresence = pgTable('editor_presence', {
  bookId: text('book_id').notNull(),
  instanceId: text('instance_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.bookId, t.instanceId] })]);

export const errorLog = pgTable('error_log', {
  id: serial('id').primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  message: text('message').notNull(),
});

export const loginAttempts = pgTable('login_attempts', {
  id: serial('id').primaryKey(),
  ip: text('ip').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

export const backups = pgTable('backups', {
  id: serial('id').primaryKey(),
  day: text('day').notNull(),
  zip: bytea('zip').notNull(),
  size: integer('size').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// The one writer's administrator account. The fixed id makes first-time setup a one-row operation.
export const studioAccount = pgTable('studio_account', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
}, (t) => [check('studio_account_singleton', sql`${t.id} = 1`)]);

// What the Site and Settings tabs keep: the site's name and the session epoch
export const siteSettings = pgTable('site_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// Pictures the home page shows (src/server/home/store.ts)
export const siteMedia = pgTable('site_media', {
  id: text('id').primaryKey(),
  bytes: bytea('bytes').notNull(),
  type: text('type').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// What the public site shows. Its pages read these two tables and nothing else.
export const publications = pgTable('publications', {
  bookId: text('book_id').primaryKey(),
  type: text('type').notNull(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  subtitle: text('subtitle').notNull().default(''),
  author: text('author').notNull().default(''),
  blurb: text('blurb').notNull().default(''),
  cover: bytea('cover'),
  coverType: text('cover_type'),
  coverVersion: integer('cover_version').notNull().default(0),
  // which of the book's covers this is (structure.ts: coverKey)
  coverKey: text('cover_key'),
  // search & sharing: what search results and link previews say, when not the blurb and the cover
  description: text('description').notNull().default(''),
  shareImage: text('share_image'),
  shareAlt: text('share_alt').notNull().default(''),
  noindex: boolean('noindex').notNull().default(false),
  blockAi: boolean('block_ai').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// The writer's tree of categories; a book or article may sit in several
export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  parentId: integer('parent_id').references((): AnyPgColumn => categories.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique().on(t.parentId, t.slug).nullsNotDistinct()]);

export const tags = pgTable('tags', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
});

export const publicationCategories = pgTable('publication_categories', {
  bookId: text('book_id').notNull().references(() => publications.bookId, { onDelete: 'cascade' }),
  categoryId: integer('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.bookId, t.categoryId] })]);

export const publicationTags = pgTable('publication_tags', {
  bookId: text('book_id').notNull().references(() => publications.bookId, { onDelete: 'cascade' }),
  tagId: integer('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.bookId, t.tagId] })]);

// Where an address with no page sends its readers (src/server/redirects.ts):
// to the item that moved from it (book_id), or to an address the writer gave (to_target)
export const redirects = pgTable('redirects', {
  fromPath: text('from_path').primaryKey(),
  wildcard: boolean('wildcard').notNull().default(false),
  bookId: text('book_id').references(() => publications.bookId, { onDelete: 'cascade' }),
  toTarget: text('to_target'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  hits: integer('hits').notNull().default(0),
  lastHitAt: timestamp('last_hit_at', { withTimezone: true }),
});

// A chapter as it was when it was published; an article is one row whose chapter_id is ''
export const publishedChapters = pgTable('published_chapters', {
  bookId: text('book_id').notNull().references(() => publications.bookId, { onDelete: 'cascade' }),
  chapterId: text('chapter_id').notNull(),
  slug: text('slug').notNull(),
  position: integer('position').notNull(),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  title: text('title').notNull(),
  html: text('html').notNull(),
  // the draft it was made from, as JSON [{ id, title, html }]: what Restore puts back
  source: text('source'),
  words: integer('words').notNull(),
  revision: integer('revision').notNull().default(1),
  // A new identity for every published text snapshot, even after unpublishing.
  generation: uuid('generation').notNull().defaultRandom(),
  firstPublishedAt: timestamp('first_published_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.bookId, t.chapterId] }), unique().on(t.bookId, t.slug)]);

// A chapter or article readers open with a password the writer shares (src/server/publish/private.ts).
// Kept readable, so the writer can copy it again. Kept apart from published_chapters, so it survives
// unpublishing and can be set before the first publish. A new key with every new password ends old unlocks.
export const privatePasswords = pgTable('private_passwords', {
  bookId: text('book_id').notNull(),
  chapterId: text('chapter_id').notNull(),
  password: text('password').notNull(),
  key: uuid('key').notNull().defaultRandom(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.bookId, t.chapterId] }), unique().on(t.key)]);

// Wrong passwords readers typed, kept apart from login_attempts so readers cannot lock the writer out
export const unlockAttempts = pgTable('unlock_attempts', {
  id: serial('id').primaryKey(),
  ip: text('ip').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('unlock_attempts_at').on(t.at)]);

export const narrationRecordings = pgTable('narration_recordings', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: text('book_id').notNull(),
  chapterId: text('chapter_id').notNull(),
  generation: uuid('generation').notNull(),
  state: text('state').notNull(),
  source: text('source').notNull(),
  type: text('type').notNull(),
  bytes: bytea('bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique().on(t.bookId, t.chapterId, t.state),
  check('narration_recordings_state', sql`${t.state} in ('pending', 'published')`),
  check('narration_recordings_source', sql`${t.source} in ('uploaded', 'ai')`),
  check('narration_recordings_has_bytes', sql`octet_length(${t.bytes}) > 0`),
]);

export const narrationJobs = pgTable('narration_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: text('book_id').notNull(),
  chapterId: text('chapter_id').notNull(),
  generation: uuid('generation').notNull(),
  state: text('state').notNull().default('queued'),
  progress: integer('progress').notNull().default(0),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  runId: uuid('run_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique().on(t.bookId, t.chapterId),
  check('narration_jobs_state', sql`${t.state} in ('queued', 'running', 'failed', 'completed')`),
  check('narration_jobs_progress', sql`${t.progress} between 0 and 100`),
]);

export const narrationCleanups = pgTable('narration_cleanups', {
  id: uuid('id').primaryKey().defaultRandom(),
  recordingId: uuid('recording_id').notNull().unique().references(() => narrationRecordings.id, { onDelete: 'cascade' }),
  generation: uuid('generation').notNull(),
  pendingId: uuid('pending_id'),
  bytes: bytea('bytes').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [check('narration_cleanups_has_bytes', sql`octet_length(${t.bytes}) between 1 and 52428800`)]);

// Reader analytics (src/server/analytics): one row per page view or outbound link click.
// visitor is a hash that changes every month; no IP address or cookie is kept.
export const analyticsEvents = pgTable('analytics_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  kind: text('kind').notNull(),
  visitor: text('visitor').notNull(),
  visit: uuid('visit').notNull(),
  path: text('path').notNull(),
  referrer: text('referrer'),
  country: text('country'),
  target: text('target'),
}, (t) => [
  index('analytics_events_created_at').on(t.createdAt),
  index('analytics_events_visitor').on(t.visitor, t.createdAt),
  check('analytics_events_kind', sql`${t.kind} in ('pageview', 'link')`),
  check('analytics_events_target', sql`(${t.kind} = 'link') = (${t.target} is not null)`),
]);

// AI connections (docs/mcp-connector.md): the apps that registered, the writer's
// connections to them, and the tokens and codes the OAuth server hands out.
// A token is kept only as its SHA-256; the value itself is shown once.
export const mcpClients = pgTable('mcp_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  registeredIp: text('registered_ip').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastTokenAt: timestamp('last_token_at', { withTimezone: true }),
});

export const mcpConnections = pgTable('mcp_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  clientId: text('client_id').notNull().references(() => mcpClients.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(),
  // how it was approved: in this browser ('browser') or with a device code ('device')
  via: text('via').notNull().default('browser'),
  epoch: integer('epoch').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (t) => [
  check('mcp_connections_scope', sql`${t.scope} in ('goldfish:read', 'goldfish:draft', 'goldfish:publish')`),
  check('mcp_connections_via', sql`${t.via} in ('browser', 'device')`),
]);

export const mcpTokens = pgTable('mcp_tokens', {
  hash: text('hash').primaryKey(),
  kind: text('kind').notNull(),
  clientId: text('client_id').notNull().references(() => mcpClients.id, { onDelete: 'cascade' }),
  connectionId: uuid('connection_id').references(() => mcpConnections.id, { onDelete: 'cascade' }),
  // a device code's short code, as the writer types it
  userCode: text('user_code').unique(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
}, (t) => [
  index('mcp_tokens_connection').on(t.connectionId),
  index('mcp_tokens_expires').on(t.expiresAt),
  check('mcp_tokens_kind', sql`${t.kind} in ('consent', 'code', 'device', 'access', 'refresh')`),
]);

// What connected apps did, for the writer's History (kept 90 days)
export const mcpAudit = pgTable('mcp_audit', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  connectionId: uuid('connection_id').references(() => mcpConnections.id, { onDelete: 'set null' }),
  clientName: text('client_name').notNull(),
  tool: text('tool').notNull(),
  kind: text('kind').notNull(),
  summary: text('summary').notNull(),
  detail: text('detail').notNull().default(''),
  args: jsonb('args').$type<Record<string, unknown>>().notNull().default({}),
  outcome: text('outcome').notNull(),
  itemId: text('item_id'),
  chapterId: text('chapter_id'),
  // what a publish showed and heard: the review, warnings, the writer's reply, how the preview was seen
  change: jsonb('change').$type<Record<string, unknown>>(),
  ms: integer('ms').notNull().default(0),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('mcp_audit_at').on(t.at), index('mcp_audit_connection').on(t.connectionId, t.at)]);

// Fixed-window counters for the connector's rate limits, shared by every instance
export const mcpRateHits = pgTable('mcp_rate_hits', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  bucket: text('bucket').notNull(),
  key: text('key').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('mcp_rate_hits_lookup').on(t.bucket, t.key, t.at)]);

// What an app is told on its next call: the writer's words won where both changed them
export const mcpNotices = pgTable('mcp_notices', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  connectionId: uuid('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
}, (t) => [index('mcp_notices_pending').on(t.connectionId, t.deliveredAt)]);

// A publish the writer was shown: single use, bound to exactly what was reviewed
export const mcpPublishTokens = pgTable('mcp_publish_tokens', {
  hash: text('hash').primaryKey(),
  connectionId: uuid('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  itemId: text('item_id'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  versions: jsonb('versions').$type<Record<string, string>>().notNull(),
  review: jsonb('review').$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
}, (t) => [check('mcp_publish_tokens_kind', sql`${t.kind} in ('item', 'home')`)]);

// Pictures the writer gave an app (in the chat or through an upload link)
export const mcpUploads = pgTable('mcp_uploads', {
  id: uuid('id').primaryKey().defaultRandom(),
  connectionId: uuid('connection_id').notNull().references(() => mcpConnections.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  itemId: text('item_id'),
  linkHash: text('link_hash').unique(),
  mediaId: text('media_id'),
  bytes: bytea('bytes'),
  type: text('type'),
  size: integer('size').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
  usedAt: timestamp('used_at', { withTimezone: true }),
}, (t) => [check('mcp_uploads_purpose', sql`${t.purpose} in ('home_section', 'cover')`)]);

// A home picture an app replaced or removed, kept a day so it can be put back
export const mcpKeptMedia = pgTable('mcp_kept_media', {
  mediaId: text('media_id').primaryKey(),
  connectionId: uuid('connection_id').references(() => mcpConnections.id, { onDelete: 'set null' }),
  until: timestamp('until', { withTimezone: true }).notNull(),
});
