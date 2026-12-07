import type { NextConfig } from 'next';

const studioCsp = [
  "default-src 'self'",
  // Hunspell runs as WebAssembly in the spellcheck worker
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // 'self', not 'none': Safari holds the PDF print frame (a blob: of this page's own making) to this rule
  "frame-ancestors 'self'",
].join('; ');

const config: NextConfig = {
  // the end-to-end tests build beside a running dev server, not over it
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // /studio/ keeps its slash (see middleware)
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
  // Files read at run time must ship with the routes that read them;
  // .goldfish/ holds downloaded runtime data that must never be traced into the build.
  outputFileTracingIncludes: {
    '/api/analytics/send': ['./vendor/dbip/dbip-country-lite.mmdb.gz'],
    // the studio applies database updates itself, so the migrations ship with it
    '/api/gf-studio/maintenance': ['./drizzle/**'],
    // an app's publish draws the built-in cover from the studio's own file (src/server/covers.ts)
    '/api/mcp': ['./src/studio/goldfish-covers.js', './vendor/neo/styles.css', './vendor/neo/fonts/**'],
  },
  // (a native canvas: loaded by Node, not bundled)
  serverExternalPackages: ['@napi-rs/canvas'],
  outputFileTracingExcludes: { '*': ['./.goldfish/**'] },
  async rewrites() {
    // (before the category page, which would otherwise take the feed's address as a category's)
    return { beforeFiles: [{ source: '/category/:path+/feed.xml', destination: '/feeds/category/:path+' }], afterFiles: [], fallback: [] };
  },
  async headers() {
    const common = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
    ];
    return [
      { source: '/:path*', headers: common },
      {
        source: '/studio/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: studioCsp },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'private, no-cache' },
        ],
      },
      {
        // the pages where the writer lets an AI app in: never inside another site's frame
        source: '/oauth/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
      {
        // an AI app's picture upload link (src/app/upload): the same
        source: '/upload/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
};

export default config;
