/*
 * Goldfish Studio editorial cover generator.
 * Replaces NEO's covers.js at build time (scripts/build-studio.mjs) while keeping
 * the window.NeoCovers interface expected by vendor/neo (shelf, print) and editor-host.js.
 *
 * Uploaded user covers (coverMode === 'image') bypass this generator entirely.
 * Reloading a cover updates meta.coverSeed, deterministically cycling through curated
 * rich palettes, editorial font pairings, and minimal line-art emblems.
 */

// eslint-disable-next-line no-unused-vars
const NeoCovers = (() => {
  'use strict';

  const TILE_W = 260;
  const TILE_H = 375;
  const FULL_W = 1200;
  const FULL_H = 1800;

  // Curated rich editorial palettes: diagonal gradient + warm metallic/cream accent
  const PALETTES = [
    { id: 'navy-gold',       bg1: '#1d2b36', bg2: '#0f1820', accent: '#d9a45b', ink: '#fbf7ef', author: '#efe7d8' },
    { id: 'espresso-cream',  bg1: '#5c3424', bg2: '#331c13', accent: '#e8c48d', ink: '#fbf7ef', author: '#f0e5d4' },
    { id: 'teal-seafoam',    bg1: '#1a3a40', bg2: '#0d2026', accent: '#9bd1c8', ink: '#f5fbf9', author: '#e2f0ed' },
    { id: 'forest-brass',    bg1: '#1e3529', bg2: '#101f18', accent: '#d4b475', ink: '#f8f5ec', author: '#e9e2d2' },
    { id: 'burgundy-gold',   bg1: '#4a1d28', bg2: '#270e15', accent: '#e4be86', ink: '#fcf6ef', author: '#f0e2d6' },
    { id: 'slate-amber',     bg1: '#2a303b', bg2: '#151920', accent: '#dfb06c', ink: '#f7f4ee', author: '#e6e1d7' },
    { id: 'plum-rose',       bg1: '#38223d', bg2: '#1e1122', accent: '#e2b3a3', ink: '#faf5f7', author: '#ece0e4' },
    { id: 'terracotta-sand', bg1: '#6a3324', bg2: '#3b1a12', accent: '#eccba0', ink: '#fdf8f1', author: '#f3e7d8' },
    { id: 'indigo-silver',   bg1: '#1c2442', bg2: '#0e1326', accent: '#c5cfe4', ink: '#f6f8fc', author: '#e2e7f2' },
    { id: 'olive-ochre',     bg1: '#343b24', bg2: '#1d2213', accent: '#dec07c', ink: '#f9f6ec', author: '#ebe5d3' },
    { id: 'oxblood-linen',   bg1: '#4c221f', bg2: '#29110f', accent: '#dfc6a4', ink: '#faf6f0', author: '#ede3d6' },
    { id: 'storm-copper',    bg1: '#24343d', bg2: '#121c22', accent: '#d99b72', ink: '#f7f5f2', author: '#e8e2dc' },
  ];

  // Editorial font pairings using faces already bundled in vendor/neo/fonts
  const TEMPLATES = [
    {
      id: 'baskerville-jost',
      titleFamily: 'Libre Baskerville',
      titleWeight: 400,
      titleCaps: false,
      titleTracking: 0.01,
      titleScale: 1.0,
      subtitleFamily: 'Libre Baskerville',
      subtitleItalic: true,
      authorFamily: 'Jost',
      authorWeight: 500,
    },
    {
      id: 'bodoni-josefin',
      titleFamily: 'Libre Bodoni',
      titleWeight: 400,
      titleCaps: false,
      titleTracking: 0.015,
      titleScale: 1.04,
      subtitleFamily: 'Libre Bodoni',
      subtitleItalic: true,
      authorFamily: 'NEO Josefin',
      authorWeight: 600,
    },
    {
      id: 'playfair-jost',
      titleFamily: 'NEO Playfair',
      titleWeight: 900,
      titleCaps: false,
      titleTracking: 0.005,
      titleScale: 1.02,
      subtitleFamily: 'Gelasio',
      subtitleItalic: true,
      authorFamily: 'Jost',
      authorWeight: 500,
    },
    {
      id: 'cinzel-garamond',
      titleFamily: 'NEO Cinzel',
      titleWeight: 900,
      titleCaps: true,
      titleTracking: 0.06,
      titleScale: 0.88,
      subtitleFamily: 'Alegreya',
      subtitleItalic: true,
      authorFamily: 'NEO Josefin',
      authorWeight: 600,
    },
    {
      id: 'alegreya-jost',
      titleFamily: 'Alegreya',
      titleWeight: 700,
      titleCaps: false,
      titleTracking: 0.01,
      titleScale: 1.08,
      subtitleFamily: 'Alegreya',
      subtitleItalic: true,
      authorFamily: 'Jost',
      authorWeight: 500,
    },
    {
      id: 'gelasio-josefin',
      titleFamily: 'Gelasio',
      titleWeight: 400,
      titleCaps: false,
      titleTracking: 0.01,
      titleScale: 1.02,
      subtitleFamily: 'Gelasio',
      subtitleItalic: true,
      authorFamily: 'NEO Josefin',
      authorWeight: 600,
    },
    {
      id: 'pagella-jost',
      titleFamily: 'TeX Gyre Pagella',
      titleWeight: 400,
      titleCaps: false,
      titleTracking: 0.015,
      titleScale: 1.04,
      subtitleFamily: 'TeX Gyre Pagella',
      subtitleItalic: true,
      authorFamily: 'Jost',
      authorWeight: 500,
    },
    {
      id: 'source-serif-josefin',
      titleFamily: 'Source Serif Pro',
      titleWeight: 700,
      titleCaps: false,
      titleTracking: 0.005,
      titleScale: 1.0,
      subtitleFamily: 'Source Serif Pro',
      subtitleItalic: true,
      authorFamily: 'NEO Josefin',
      authorWeight: 600,
    },
  ];

  // FNV-1a 32-bit hash for deterministic, well-distributed selections
  function hash(str) {
    let h = 2166136261;
    const s = String(str ?? '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  // Wait for our cover web fonts before measuring and painting
  const SAMPLE = 'Aя';
  const ready = (typeof document !== 'undefined' && document.fonts)
    ? Promise.all([
        ...TEMPLATES.map((t) => document.fonts.load(`${t.titleWeight} 28px "${t.titleFamily}"`, SAMPLE)),
        ...TEMPLATES.map((t) => document.fonts.load(`${t.subtitleItalic ? 'italic ' : ''}400 18px "${t.subtitleFamily}"`, SAMPLE)),
        document.fonts.load('500 16px "Jost"', SAMPLE),
        document.fonts.load('600 16px "NEO Josefin"', SAMPLE),
      ]).catch(() => null)
    : Promise.resolve();

  // ---------- minimal line-art emblems (drawn in a normalized -100..100 box) ----------
  const MOTIFS = [
    function clock(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.72);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 82, 0, Math.PI * 2); ctx.stroke();

      ctx.save();
      ctx.strokeStyle = hexToRgba(accent, 0.55);
      ctx.lineWidth = 1.1;
      ctx.setLineDash([3, 6]);
      ctx.beginPath(); ctx.arc(0, 0, 68, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = hexToRgba(accent, 0.85);
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 70, Math.sin(a) * 70);
        ctx.lineTo(Math.cos(a) * 82, Math.sin(a) * 82);
        ctx.stroke();
      }

      ctx.lineCap = 'round';
      ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -52); ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(40, 18); ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
    },

    function botanical(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.62);
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(0, 0, 80, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.42);
      ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.arc(0, 0, 52, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.75);
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 34, Math.sin(a) * 34, 18, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = hexToRgba(accent, 0.35);
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
    },

    function waves(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.6);
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(0, -10, 70, 0, Math.PI * 2); ctx.stroke();

      const rows = [
        { y: 26, w: 1.6, a: 0.8 },
        { y: 46, w: 1.3, a: 0.58 },
        { y: 66, w: 1.0, a: 0.36 },
      ];
      for (const r of rows) {
        ctx.strokeStyle = hexToRgba(accent, r.a);
        ctx.lineWidth = r.w;
        ctx.beginPath();
        ctx.moveTo(-88, r.y);
        ctx.quadraticCurveTo(-44, r.y - 22, 0, r.y);
        ctx.quadraticCurveTo(44, r.y + 22, 88, r.y);
        ctx.stroke();
      }

      ctx.fillStyle = hexToRgba(accent, 0.8);
      ctx.beginPath();
      ctx.moveTo(0, -64); ctx.lineTo(7, -16); ctx.lineTo(0, -8); ctx.lineTo(-7, -16);
      ctx.closePath(); ctx.fill();

      ctx.fillStyle = hexToRgba(accent, 0.35);
      ctx.beginPath();
      ctx.moveTo(0, -8); ctx.lineTo(7, 0); ctx.lineTo(0, 22); ctx.lineTo(-7, 0);
      ctx.closePath(); ctx.fill();
    },

    function compass(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.62);
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(0, 0, 78, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.35);
      ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.arc(0, 0, 56, 0, Math.PI * 2); ctx.stroke();

      // Diagonal hairlines
      ctx.strokeStyle = hexToRgba(accent, 0.45);
      ctx.beginPath();
      ctx.moveTo(-42, -42); ctx.lineTo(42, 42);
      ctx.moveTo(42, -42); ctx.lineTo(-42, 42);
      ctx.stroke();

      // 4-point star
      ctx.strokeStyle = hexToRgba(accent, 0.85);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -78); ctx.lineTo(14, -14); ctx.lineTo(78, 0); ctx.lineTo(14, 14);
      ctx.lineTo(0, 78); ctx.lineTo(-14, 14); ctx.lineTo(-78, 0); ctx.lineTo(-14, -14);
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = hexToRgba(accent, 0.28);
      ctx.beginPath();
      ctx.moveTo(0, -78); ctx.lineTo(14, -14); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(78, 0); ctx.lineTo(14, 14); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 78); ctx.lineTo(-14, 14); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-78, 0); ctx.lineTo(-14, -14); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    },

    function crescent(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.5);
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(0, 0, 80, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.85);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(-6, 0, 44, Math.PI * 0.28, Math.PI * 1.72, false);
      ctx.arc(16, 0, 38, Math.PI * 1.52, Math.PI * 0.48, true);
      ctx.closePath();
      ctx.fillStyle = hexToRgba(accent, 0.16);
      ctx.fill();
      ctx.stroke();

      // Three small 4-point stars
      const stars = [[34, -28, 8], [46, 12, 5.5], [22, 34, 4.5]];
      ctx.fillStyle = hexToRgba(accent, 0.85);
      for (const [sx, sy, r] of stars) {
        ctx.beginPath();
        ctx.moveTo(sx, sy - r);
        ctx.quadraticCurveTo(sx, sy, sx + r, sy);
        ctx.quadraticCurveTo(sx, sy, sx, sy + r);
        ctx.quadraticCurveTo(sx, sy, sx - r, sy);
        ctx.quadraticCurveTo(sx, sy, sx, sy - r);
        ctx.fill();
      }
    },

    function diamond(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.72);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -84); ctx.lineTo(66, 0); ctx.lineTo(0, 84); ctx.lineTo(-66, 0);
      ctx.closePath(); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.48);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -56); ctx.lineTo(44, 0); ctx.lineTo(0, 56); ctx.lineTo(-44, 0);
      ctx.closePath(); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.42);
      ctx.beginPath();
      ctx.moveTo(0, -84); ctx.lineTo(0, 84);
      ctx.moveTo(-66, 0); ctx.lineTo(66, 0);
      ctx.stroke();

      ctx.fillStyle = hexToRgba(accent, 0.35);
      ctx.beginPath();
      ctx.moveTo(0, -18); ctx.lineTo(14, 0); ctx.lineTo(0, 18); ctx.lineTo(-14, 0);
      ctx.closePath(); ctx.fill();

      ctx.fillStyle = accent;
      for (const [x, y] of [[0, -84], [66, 0], [0, 84], [-66, 0]]) {
        ctx.beginPath(); ctx.arc(x, y, 2.8, 0, Math.PI * 2); ctx.fill();
      }
    },

    function arch(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.75);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-54, 72);
      ctx.lineTo(-54, -14);
      ctx.arc(0, -14, 54, Math.PI, 0, false);
      ctx.lineTo(54, 72);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.42);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-40, 72);
      ctx.lineTo(-40, -14);
      ctx.arc(0, -14, 40, Math.PI, 0, false);
      ctx.lineTo(40, 72);
      ctx.stroke();

      // Sun & horizon inside arch
      ctx.strokeStyle = hexToRgba(accent, 0.65);
      ctx.beginPath(); ctx.moveTo(-40, 32); ctx.lineTo(40, 32); ctx.stroke();
      ctx.fillStyle = hexToRgba(accent, 0.3);
      ctx.beginPath(); ctx.arc(0, 32, 20, Math.PI, 0, false); ctx.fill();
      ctx.strokeStyle = hexToRgba(accent, 0.78);
      ctx.beginPath(); ctx.arc(0, 32, 20, Math.PI, 0, false); ctx.stroke();

      for (let i = 1; i <= 5; i++) {
        const a = Math.PI + (i * Math.PI) / 6;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 26, 32 + Math.sin(a) * 26);
        ctx.lineTo(Math.cos(a) * 36, 32 + Math.sin(a) * 36);
        ctx.stroke();
      }
    },

    function hourglass(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.45);
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(0, 0, 82, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.8);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-42, -62); ctx.lineTo(42, -62);
      ctx.moveTo(-42, 62); ctx.lineTo(42, 62);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-34, -62);
      ctx.bezierCurveTo(-34, -18, -6, -8, 0, 0);
      ctx.bezierCurveTo(6, -8, 34, -18, 34, -62);
      ctx.moveTo(-34, 62);
      ctx.bezierCurveTo(-34, 18, -6, 8, 0, 0);
      ctx.bezierCurveTo(6, 8, 34, 18, 34, 62);
      ctx.stroke();

      ctx.fillStyle = hexToRgba(accent, 0.32);
      ctx.beginPath();
      ctx.moveTo(-24, 58); ctx.lineTo(0, 26); ctx.lineTo(24, 58); ctx.closePath();
      ctx.fill();

      ctx.save();
      ctx.strokeStyle = hexToRgba(accent, 0.65);
      ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(0, 56); ctx.stroke();
      ctx.restore();
    },

    function astrolabe(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.68);
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.arc(0, 0, 76, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.58);
      ctx.lineWidth = 1.2;
      ctx.save();
      ctx.rotate(Math.PI / 6);
      ctx.beginPath(); ctx.ellipse(0, 0, 76, 30, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.rotate(-Math.PI / 3);
      ctx.beginPath(); ctx.ellipse(0, 0, 76, 30, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = hexToRgba(accent, 0.4);
      ctx.beginPath(); ctx.moveTo(-84, 0); ctx.lineTo(84, 0); ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(54, -31, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(-44, 38, 2.5, 0, Math.PI * 2); ctx.fill();
    },

    function quill(ctx, accent) {
      ctx.strokeStyle = hexToRgba(accent, 0.58);
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.ellipse(0, 0, 56, 82, 0, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.85);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-24, 58);
      ctx.quadraticCurveTo(-4, 4, 28, -56);
      ctx.stroke();

      ctx.fillStyle = hexToRgba(accent, 0.18);
      ctx.beginPath();
      ctx.moveTo(28, -56);
      ctx.bezierCurveTo(40, -18, 22, 20, -10, 34);
      ctx.bezierCurveTo(-18, 2, -2, -32, 28, -56);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = hexToRgba(accent, 0.45);
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(10, -24); ctx.lineTo(24, -14);
      ctx.moveTo(0, -6); ctx.lineTo(18, 4);
      ctx.moveTo(-8, 12); ctx.lineTo(8, 20);
      ctx.stroke();
    },
  ];

  // ---------- text wrapping helpers ----------
  function setTracking(ctx, px) {
    try { ctx.letterSpacing = `${px}px`; } catch { /* older engines */ }
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = current + ' ' + words[i];
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);

    if (lines.length <= maxLines) return lines;
    // Clamp gracefully to maxLines with an ellipsis if extremely long
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    kept[maxLines - 1] = last + '…';
    return kept;
  }

  function pickStyle(seed) {
    const h1 = hash('p:' + seed);
    const h2 = hash('f:' + seed);
    const h3 = hash('m:' + seed);
    return {
      palette: PALETTES[h1 % PALETTES.length],
      template: TEMPLATES[h2 % TEMPLATES.length],
      motif: MOTIFS[h3 % MOTIFS.length],
    };
  }

  function paintBackground(ctx, w, h, palette) {
    // 160deg linear gradient matching the editorial cover aesthetic
    const angle = (160 * Math.PI) / 180;
    const dx = Math.sin(angle) * w * 0.6;
    const dy = -Math.cos(angle) * h * 0.6;
    const grad = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
    grad.addColorStop(0, palette.bg1);
    grad.addColorStop(1, palette.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle soft radial highlight near the upper center for depth
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.38, 0, w * 0.5, h * 0.45, h * 0.62);
    glow.addColorStop(0, hexToRgba(palette.accent, 0.06));
    glow.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  // Draw the full framed editorial cover onto any canvas (both shelf tiles and full exports)
  function renderCover(canvas, meta, opts = {}) {
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    const seed = String(meta.coverSeed || meta.id || 'book');
    const { palette, template, motif } = pickStyle(seed);

    paintBackground(ctx, w, h, palette);
    if (opts.artOnly) return canvas;

    // Scale relative to our 600 × 900 reference coordinate space
    const s = w / 600;
    const cx = w / 2;

    // Double hairline frame
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.34);
    ctx.lineWidth = Math.max(1, 1.2 * s);
    const outer = 24 * s;
    ctx.strokeRect(outer, outer, w - outer * 2, h - outer * 2);

    ctx.strokeStyle = hexToRgba(palette.accent, 0.16);
    ctx.lineWidth = Math.max(0.75, 1.0 * s);
    const inner = 32 * s;
    ctx.strokeRect(inner, inner, w - inner * 2, h - inner * 2);
    ctx.restore();

    const padX = 56 * s;
    const maxW = w - padX * 2;
    const rawTitle = String(meta.title || '').trim() || (typeof NeoI18n !== 'undefined' ? NeoI18n.t('Untitled') : 'Untitled');
    const titleText = template.titleCaps ? rawTitle.toUpperCase() : rawTitle;
    const subtitleText = String(meta.subtitle || '').trim();
    const rawAuthor = String(meta.author || '').trim();
    const authorText = rawAuthor && rawAuthor !== 'Anonymous' ? rawAuthor.toUpperCase() : '';

    // ---- Top block: Title + Rule + Subtitle ----
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    let titleSize = 46 * template.titleScale * s;
    const minTitleSize = 24 * s;
    let titleLines = [];
    while (titleSize >= minTitleSize) {
      ctx.font = `${template.titleWeight} ${titleSize}px "${template.titleFamily}", Georgia, serif`;
      setTracking(ctx, titleSize * template.titleTracking);
      titleLines = wrapLines(ctx, titleText, maxW, 4);
      const widest = titleLines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      if (widest <= maxW && (titleLines.length <= 3 || titleSize <= 34 * s)) break;
      titleSize -= 2 * s;
    }

    const titleLineH = titleSize * 1.18;
    let y = 76 * s;
    ctx.fillStyle = palette.ink;
    ctx.font = `${template.titleWeight} ${titleSize}px "${template.titleFamily}", Georgia, serif`;
    setTracking(ctx, titleSize * template.titleTracking);
    for (const ln of titleLines) {
      ctx.fillText(ln, cx, y);
      y += titleLineH;
    }

    // Accent rule
    const ruleY = y + 22 * s;
    const ruleW = 58 * s;
    ctx.fillStyle = hexToRgba(palette.accent, 0.78);
    ctx.fillRect(cx - ruleW / 2, ruleY, ruleW, Math.max(1, 1.3 * s));
    let topEndY = ruleY + 12 * s;

    // Optional italic subtitle
    if (subtitleText) {
      const subSize = 19 * s;
      const subLineH = subSize * 1.42;
      ctx.font = `${template.subtitleItalic ? 'italic ' : ''}400 ${subSize}px "${template.subtitleFamily}", Georgia, serif`;
      setTracking(ctx, 0);
      ctx.fillStyle = hexToRgba(palette.accent, 0.92);
      const subLines = wrapLines(ctx, subtitleText, maxW, 2);
      let sy = ruleY + 20 * s;
      for (const ln of subLines) {
        ctx.fillText(ln, cx, sy);
        sy += subLineH;
      }
      topEndY = sy + 10 * s;
    }
    ctx.restore();

    // ---- Bottom block: Author ----
    const bottomY = h - 76 * s;
    if (authorText) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      let auSize = 17.5 * s;
      ctx.font = `${template.authorWeight} ${auSize}px "${template.authorFamily}", sans-serif`;
      setTracking(ctx, auSize * 0.22);
      const measured = ctx.measureText(authorText).width;
      if (measured > maxW) {
        auSize = Math.max(10 * s, auSize * (maxW / measured));
        ctx.font = `${template.authorWeight} ${auSize}px "${template.authorFamily}", sans-serif`;
        setTracking(ctx, auSize * 0.16);
      }
      ctx.fillStyle = hexToRgba(palette.author, 0.88);
      ctx.fillText(authorText, cx, bottomY);
      ctx.restore();
    }

    // ---- Middle block: Minimal line-art emblem ----
    const bottomLimit = authorText ? bottomY - 46 * s : h - 72 * s;
    const availH = Math.max(0, bottomLimit - topEndY);
    if (availH >= 80 * s) {
      const motifRadius = Math.min(availH * 0.42, 112 * s);
      const motifCenterY = topEndY + availH / 2;
      ctx.save();
      ctx.translate(cx, motifCenterY);
      ctx.scale(motifRadius / 100, motifRadius / 100);
      motif(ctx, palette.accent);
      ctx.restore();
    }

    return canvas;
  }

  // ---------- cache & NEO-compatible API ----------
  const cache = new Map();

  function paintInto(canvas, seed) {
    const { palette } = pickStyle(String(seed || 'book'));
    paintBackground(canvas.getContext('2d'), canvas.width, canvas.height, palette);
    return canvas;
  }

  function paintAbstract(seed) {
    const key = 'abs:' + seed;
    if (cache.has(key)) return cache.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = TILE_W;
    canvas.height = TILE_H;
    paintInto(canvas, seed);
    const entry = { url: canvas.toDataURL('image/jpeg', 0.9), canvas };
    cache.set(key, entry);
    return entry;
  }

  function fitImage(key, dataUrl) {
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = TILE_W;
        canvas.height = TILE_H;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(TILE_W / img.width, TILE_H / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (TILE_W - dw) / 2, (TILE_H - dh) / 2, dw, dh);
        const entry = { url: canvas.toDataURL('image/jpeg', 0.9), canvas };
        cache.set(key, entry);
        resolve(entry);
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function plan(meta) {
    const seed = String(meta.coverSeed || meta.id || 'book');
    const title = String(meta.title || '').trim();
    const subtitle = String(meta.subtitle || '').trim();
    const author = String(meta.author || '').trim();
    const cacheKey = `tile:${seed}|${title}|${subtitle}|${author}`;
    let entry = cache.get(cacheKey);
    if (!entry) {
      const canvas = document.createElement('canvas');
      canvas.width = TILE_W;
      canvas.height = TILE_H;
      renderCover(canvas, meta);
      entry = { url: canvas.toDataURL('image/jpeg', 0.92), canvas };
      cache.set(cacheKey, entry);
    }
    const { palette, template } = pickStyle(seed);
    return {
      url: entry.url,
      template: template.id,
      palette: palette.id,
      lines: [],
      ink: { light: true, scrim: false },
      authorInk: { light: true, scrim: false },
      seed,
      longAuthor: author.length > 16,
    };
  }

  function dress(el, planned) {
    for (const c of [...el.classList]) if (c.startsWith('cv-')) el.classList.remove(c);
    el.classList.add('gs-cover-drawn');
    el.style.background = `#1d1d1d url("${planned.url}") center / cover no-repeat`;
    const titleEl = el.querySelector('.b-title');
    if (titleEl) titleEl.textContent = '';
  }

  function renderFull(meta, opts = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = FULL_W;
    canvas.height = FULL_H;
    return renderCover(canvas, meta, opts);
  }

  function forget(key) {
    for (const k of [...cache.keys()]) {
      if (k === key || k.startsWith(`tile:${key}|`) || k === `abs:${key}`) cache.delete(k);
    }
  }

  return { plan, dress, paintAbstract, paintInto, renderFull, fitImage, forget, hash, ready, TEMPLATES };
})();
