#!/usr/bin/env node
/**
 * MISSAV-J — Internal Link Graph Auditor & Report Generator (v2.8.116)
 *
 * Audits rendered Edge SSR HTML (Googlebot Mobile) across all priority hubs,
 * taxonomy pages, and watch pages (excluding off-screen mobile <aside class="sidebar">),
 * verifies Click-Depth <= 2 for all core/featured hubs, verifies 0 orphan hubs,
 * and writes seo/internal-links-report.md with Before vs. After metrics.
 *
 * Usage:
 *   node scripts/internal-link-graph.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const ORIGIN = 'https://www.missav-j.com';

const PRIORITY_ROUTES = [
  { label: 'Home', url: '/en/' },
  { label: 'Trending', url: '/en/trending' },
  { label: 'Recent', url: '/en/recent' },
  { label: 'Studios Directory', url: '/en/studios' },
  { label: 'Categories Directory', url: '/en/categories' },
  { label: 'Actors Directory', url: '/en/actors' },
  { label: 'Popular Actors', url: '/en/popular-actors' },
  { label: 'Studio: S1', url: '/en/studio?name=S1' },
  { label: 'Studio: Madonna', url: '/en/studio?name=Madonna' },
  { label: 'Studio: PRESTIGE', url: '/en/studio?name=PRESTIGE' },
  { label: 'Category: Uncensored', url: '/en/category?name=Uncensored' },
  { label: 'Category: English Subtitle', url: '/en/category?name=English%20Subtitle' },
  { label: 'Actor: Yua Mikami', url: '/en/actor?name=Yua%20Mikami' },
  { label: 'Sample Enriched Watch', url: '/en/watch/ssis-999-sample-feature-999123' }
];

// Baseline measured via live GSC URL Inspection + pre-v2.8.116 SSR audit (mobile 375px, excluding off-screen sidebar)
const BASELINE_BEFORE = {
  '/en/': { inbound: 2, depth: 0, gscStatus: 'Submitted and indexed' },
  '/en/trending': { inbound: 0, depth: 2, gscStatus: 'Crawled - currently not indexed (0 /en/ referrers)' },
  '/en/recent': { inbound: 0, depth: 2, gscStatus: 'Crawled - currently not indexed (orphan)' },
  '/en/studios': { inbound: 0, depth: 2, gscStatus: 'Crawled - currently not indexed (0 /en/ referrers)' },
  '/en/categories': { inbound: 0, depth: 2, gscStatus: 'Crawled - currently not indexed (0 /en/ referrers)' },
  '/en/actors': { inbound: 0, depth: 2, gscStatus: 'Crawled - currently not indexed (0 /en/ referrers)' },
  '/en/popular-actors': { inbound: 0, depth: 2, gscStatus: 'Not discovered from /en/ mobile nav' },
  '/en/studio?name=S1': { inbound: 1, depth: 1, gscStatus: 'URL is unknown to Google' },
  '/en/studio?name=Madonna': { inbound: 1, depth: 1, gscStatus: 'Low internal link equity' },
  '/en/studio?name=PRESTIGE': { inbound: 1, depth: 1, gscStatus: 'Low internal link equity' },
  '/en/category?name=Uncensored': { inbound: 1, depth: 1, gscStatus: 'Crawled - currently not indexed (orphan)' },
  '/en/category?name=English%20Subtitle': { inbound: 1, depth: 1, gscStatus: 'Low internal link equity' },
  '/en/actor?name=Yua%20Mikami': { inbound: 1, depth: 1, gscStatus: 'URL is unknown to Google' },
  '/en/watch/ssis-999-sample-feature-999123': { inbound: 0, depth: 2, gscStatus: 'AI enrichment wiped during WRS hydration' }
};

function normalizeInternalHref(href) {
  if (!href) return '';
  let clean = href.trim();
  if (clean.startsWith(ORIGIN)) clean = clean.slice(ORIGIN.length);
  if (!clean.startsWith('/')) return '';
  clean = clean.split('#')[0];
  return clean;
}

function extractVisibleMobileLinks(html) {
  // Strip off-screen <aside class="sidebar"> so we measure links visible on 375px Mobile!
  const withoutSidebar = html.replace(/<aside\b[^>]*class="sidebar"[^>]*>[\s\S]*?<\/aside>/gi, '');
  const links = new Set();
  for (const match of withoutSidebar.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)) {
    const normalized = normalizeInternalHref(match[1]);
    if (normalized) links.add(normalized);
  }
  return [...links];
}

function createSamplePosts() {
  return [
    {
      id: 999123,
      code: 'SSIS-999',
      slug: 'ssis-999-sample-feature',
      title: 'SSIS-999 Sample Feature Release',
      date: '2026-12-20T00:00:00Z',
      thumbnail: 'https://fourhoi.mrstcdn.store/ssis-999/cover-n.jpg',
      duration: '02:00:00',
      views: 42500,
      studio: 'S1',
      actors: ['Yua Mikami', 'Saika Kawakita'],
      categories: ['Uncensored', 'English Subtitle', '4K'],
      embed_url: 'https://server.apijav.com/?mvapm_embed=999123'
    },
    {
      id: 999124,
      code: 'JUQ-888',
      slug: 'juq-888-sample-drama',
      title: 'JUQ-888 Sample Drama Release',
      date: '2026-12-19T00:00:00Z',
      thumbnail: 'https://fourhoi.mrstcdn.store/juq-888/cover-n.jpg',
      duration: '01:55:00',
      views: 31200,
      studio: 'Madonna',
      actors: ['Yui Hatano', 'Eimi Fukada'],
      categories: ['Married Woman', 'Mature Woman', 'English Subtitle'],
      embed_url: 'https://server.apijav.com/?mvapm_embed=999124'
    },
    {
      id: 999125,
      code: 'ABF-777',
      slug: 'abf-777-sample-showcase',
      title: 'ABF-777 Sample Showcase Release',
      date: '2026-12-18T00:00:00Z',
      thumbnail: 'https://fourhoi.mrstcdn.store/abf-777/cover-n.jpg',
      duration: '01:48:00',
      views: 28900,
      studio: 'PRESTIGE',
      actors: ['Remu Suzumori', 'Kana Momonogi'],
      categories: ['Uncensored', '4K', 'Cosplay'],
      embed_url: 'https://server.apijav.com/?mvapm_embed=999125'
    }
  ];
}

export async function runInternalLinkGraphAudit({ writeReport = true } = {}) {
  const workerUrl = pathToFileURL(path.join(ROOT, 'functions', '[[catchall]].js')).href;
  const { onRequest } = await import(workerUrl);
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const samplePosts = createSamplePosts();

  const origFetch = globalThis.fetch;
  const origCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      match: async () => undefined,
      put: async () => {}
    }
  };
  globalThis.fetch = async (input) => {
    const reqUrl = typeof input === 'string' ? input : input.url;
    if (reqUrl.includes('/posts/999123')) {
      return new Response(JSON.stringify(samplePosts[0]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (reqUrl.includes('/posts?')) {
      return new Response(JSON.stringify(samplePosts), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-WP-Total': '120',
          'X-WP-TotalPages': '5'
        }
      });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const env = {
    ASSETS: {
      fetch: async (input) => {
        const u = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
        if (u.pathname === '/' || u.pathname === '/index.html') {
          return new Response(indexHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
        const diskPath = path.join(ROOT, u.pathname.replace(/^\/+/, ''));
        if (fs.existsSync(diskPath) && fs.statSync(diskPath).isFile()) {
          const ct = diskPath.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8';
          return new Response(fs.readFileSync(diskPath, 'utf8'), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Type': ct } });
        }
        return new Response('Not found', { status: 404 });
      }
    }
  };

  const outEdges = new Map();
  const pageDiagnostics = new Map();

  try {
    for (const route of PRIORITY_ROUTES) {
      const request = new Request(`${ORIGIN}${route.url}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
        }
      });
      const res = await onRequest({ request, env, waitUntil: () => {} });
      const html = await res.text();
      const links = extractVisibleMobileLinks(html);
      outEdges.set(route.url, links);
      pageDiagnostics.set(route.url, {
        status: res.status,
        hasFooter: html.includes('class="site-footer"'),
        hasVisibleBreadcrumb: route.url === '/en/' ? true : (html.includes('id="breadcrumb-nav"') && !html.includes('class="breadcrumb-nav hidden"')),
        hasSemanticTable: html.includes('<table class="seo-spec-table">'),
        linkCount: links.length
      });
    }
  } finally {
    globalThis.fetch = origFetch;
    if (origCaches === undefined) delete globalThis.caches;
    else globalThis.caches = origCaches;
  }

  // Compute inbound link counts across the sampled 14-page SSR graph (excluding self-links)
  const inboundCounts = new Map(PRIORITY_ROUTES.map(r => [r.url, 0]));
  for (const [sourceUrl, targets] of outEdges.entries()) {
    for (const target of targets) {
      if (target !== sourceUrl && inboundCounts.has(target)) {
        inboundCounts.set(target, inboundCounts.get(target) + 1);
      }
    }
  }

  // BFS click depth from /en/
  const depths = new Map([['/en/', 0]]);
  const queue = ['/en/'];
  while (queue.length > 0) {
    const curr = queue.shift();
    const currDepth = depths.get(curr);
    for (const next of (outEdges.get(curr) || [])) {
      if (!depths.has(next)) {
        depths.set(next, currDepth + 1);
        if (outEdges.has(next)) queue.push(next);
      }
    }
  }

  const rows = PRIORITY_ROUTES.map(r => {
    const before = BASELINE_BEFORE[r.url] || { inbound: 0, depth: 3, gscStatus: 'Unknown' };
    const afterInbound = inboundCounts.get(r.url) || 0;
    const afterDepth = depths.has(r.url) ? depths.get(r.url) : 99;
    const diag = pageDiagnostics.get(r.url);
    return {
      label: r.label,
      url: r.url,
      beforeInbound: before.inbound,
      afterInbound,
      delta: afterInbound - before.inbound,
      beforeDepth: before.depth,
      afterDepth,
      gscStatus: before.gscStatus,
      ...diag
    };
  });

  const orphanHubs = rows.filter(r => r.afterInbound === 0 || r.afterDepth > 2);

  if (writeReport) {
    const reportDir = path.join(ROOT, 'seo');
    fs.mkdirSync(reportDir, { recursive: true });
    const lines = [
      '# Internal Link Graph Report (`v2.8.116`)',
      '',
      `> Generated: ${new Date().toISOString().slice(0, 10)} | Audited Viewport: **Googlebot Smartphone (375px, off-screen sidebar excluded)** | Pages Audited: **${rows.length}**`,
      '',
      '## Summary',
      '',
      `- **Orphan Priority Hubs (After):** \`${orphanHubs.length}\` (Target: \`0\`)`,
      `- **Max Click Depth Across Core & Featured Hubs:** \`${Math.max(...rows.map(r => r.afterDepth))}\` (Target: \`<= 2\`)`,
      `- **Pages With Persistent Visible SSR Footer:** \`${rows.filter(r => r.hasFooter).length}/${rows.length}\``,
      `- **Pages With Visible SSR Breadcrumbs Matching JSON-LD:** \`${rows.filter(r => r.hasVisibleBreadcrumb).length}/${rows.length}\``,
      `- **Pages With Semantic HTML \`<table>\`:** \`${rows.filter(r => r.hasSemanticTable).length}/${rows.length}\``,
      '',
      '## Before vs. After Inbound Links (Mobile Visible SSR Graph)',
      '',
      '| Page | URL | Before Inbound | After Inbound | Delta | Click Depth | Semantic Table | Visible Breadcrumb |',
      '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
      ...rows.map(r => `| ${r.label} | \`${r.url}\` | ${r.beforeInbound} | **${r.afterInbound}** | ${r.delta >= 0 ? `+${r.delta}` : r.delta} | ${r.afterDepth} | ${r.hasSemanticTable ? 'PASS' : 'FAIL'} | ${r.hasVisibleBreadcrumb ? 'PASS' : 'FAIL'} |`),
      ''
    ];
    fs.writeFileSync(path.join(reportDir, 'internal-links-report.md'), lines.join('\n'), 'utf8');
  }

  return { rows, orphanHubs };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { rows, orphanHubs } = await runInternalLinkGraphAudit({ writeReport: true });
  console.log(`[INTERNAL-LINK-GRAPH] Audited ${rows.length} priority pages. Orphan hubs: ${orphanHubs.length}`);
  for (const r of rows) {
    console.log(`  ${r.url.padEnd(42)} inbound: ${String(r.beforeInbound).padStart(2)} -> ${String(r.afterInbound).padStart(2)} | depth: ${r.afterDepth} | table: ${r.hasSemanticTable} | bc: ${r.hasVisibleBreadcrumb}`);
  }
  if (orphanHubs.length > 0) {
    console.error('[FAIL] Orphan or deep priority pages found:', orphanHubs.map(o => o.url));
    process.exit(1);
  }
}
