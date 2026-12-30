/**
 * MISSAV-J — IndexNow Delta Streaming Protocol (Bing, Yandex, Seznam, Naver)
 *
 * Menggunakan single-URL Streaming Mode (GET /indexnow?url=...) khusus untuk URL
 * delta yang benar-benar baru atau baru di-enrich — menghindari peringatan
 * "Avoid IndexNow Batch Mode" di Bing Webmaster sekaligus menghemat kuota Worker.
 *
 * Penggunaan:
 *   node scripts/indexnow.mjs --write-delta=/tmp/indexnow-delta.json --max-urls=50
 *   node scripts/indexnow.mjs --delta-file=/tmp/indexnow-delta.json --delay-ms=350
 *   node scripts/indexnow.mjs --max-urls=25 --dry-run
 *   npm run seo:indexnow
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = 'www.missav-j.com';
const KEY = 'a1be0a661f577bbd2c3eb82350a10d97';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;

const STATIC_CRITICAL_URLS = [
  `https://${HOST}/en/`,
  `https://${HOST}/en/trending`,
  `https://${HOST}/en/recent`,
  `https://${HOST}/en/actors`,
  `https://${HOST}/en/categories`,
  `https://${HOST}/en/studios`,
  `https://${HOST}/en/popular-actors`,
  `https://${HOST}/en/category?name=Uncensored`,
  `https://${HOST}/en/category?name=${encodeURIComponent('Uncensored leak')}`,
  `https://${HOST}/en/category?name=${encodeURIComponent('English Subtitle')}`,
  `https://${HOST}/en/category?name=4K`,
  `https://${HOST}/en/category?name=Cosplay`,
  `https://${HOST}/en/category?name=${encodeURIComponent('Mature Woman')}`,
  `https://${HOST}/en/category?name=${encodeURIComponent('Married Woman')}`,
  `https://${HOST}/en/studio?name=S1`,
  `https://${HOST}/en/studio?name=Moody's`,
  `https://${HOST}/en/studio?name=SOD`,
  `https://${HOST}/en/studio?name=Madonna`,
  `https://${HOST}/en/studio?name=IdeaPocket`,
  `https://${HOST}/en/studio?name=Attackers`,
  `https://${HOST}/en/studio?name=PRESTIGE`,
  `https://${HOST}/en/studio?name=Fitch`,
  `https://${HOST}/en/studio?name=FALENO`,
  `https://${HOST}/en/dmca`,
  `https://${HOST}/en/terms`,
  `https://${HOST}/en/privacy-policy`,
  `https://${HOST}/en/2257`,
  `https://${HOST}/en/contact`
];

const DELTA_CORE_HUB_URLS = [
  `https://${HOST}/en/`,
  `https://${HOST}/en/trending`,
  `https://${HOST}/en/recent`
];

const MAX_INDEXNOW_BATCH = 10000;
const DEFAULT_RECENT_WATCH_LIMIT = 500;
const DEFAULT_STREAM_MAX_URLS = 50;
const DEFAULT_MANUAL_STREAM_MAX_URLS = 25;
const DEFAULT_STREAM_DELAY_MS = 350;

/**
 * Loads a map of video ID -> canonical <loc> URL from generated video sitemaps
 * so IndexNow never invents non-canonical slugs from enriched SEO titles.
 * @param {string} sitemapDir
 * @returns {Map<string, string>}
 */
export function loadCanonicalWatchUrlsById(sitemapDir = path.resolve('sitemaps')) {
  const byId = new Map();
  if (!fs.existsSync(sitemapDir)) return byId;

  const files = fs.readdirSync(sitemapDir)
    .filter(name => /^(?:sitemap_videos_(?:featured|catalog)_\d+\.xml|sitemap_videos_\d+-\d+\.xml)$/.test(name))
    .sort();
  const locRegex = /<loc>(https:\/\/[^<]+-(\d+))<\/loc>/g;

  for (const file of files) {
    const xml = fs.readFileSync(path.join(sitemapDir, file), 'utf8');
    let match;
    while ((match = locRegex.exec(xml)) !== null) {
      byId.set(match[2], match[1]);
    }
  }
  return byId;
}

/**
 * Builds the deduplicated list of canonical IndexNow URLs without emitting
 * redirecting root, studio-alias, wrong legal, or fake watch URLs.
 */
export function buildIndexNowUrls({
  sitemapDir = path.resolve('sitemaps'),
  dataFile = path.resolve('data/seo-enriched-posts.json'),
  maxRecentWatch = DEFAULT_RECENT_WATCH_LIMIT
} = {}) {
  const urls = [...STATIC_CRITICAL_URLS];
  const seen = new Set(urls);

  const canonicalById = loadCanonicalWatchUrlsById(sitemapDir);

  if (fs.existsSync(dataFile)) {
    try {
      const db = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      for (const [id, post] of Object.entries(db.posts || {})) {
        if (post?.status !== 'enriched') continue;
        const canonicalUrl = canonicalById.get(String(id));
        if (canonicalUrl && !seen.has(canonicalUrl)) {
          seen.add(canonicalUrl);
          urls.push(canonicalUrl);
        }
      }
    } catch (e) {}
  }

  // Push newest canonical release URLs from generated sitemaps so Bing/Yandex index new daily codes fast
  const newestWatchEntries = [...canonicalById.entries()]
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .slice(0, maxRecentWatch);
  for (const [, canonicalUrl] of newestWatchEntries) {
    if (urls.length >= MAX_INDEXNOW_BATCH) break;
    if (canonicalUrl && !seen.has(canonicalUrl)) {
      seen.add(canonicalUrl);
      urls.push(canonicalUrl);
    }
  }

  return urls.slice(0, MAX_INDEXNOW_BATCH);
}

/**
 * Extracts only genuinely added/newly-enriched canonical /en/ URLs from a git diff
 * (or supplied diffText) for IndexNow Streaming Mode.
 */
export function extractDeltaUrlsFromDiff(diffText, {
  sitemapDir = path.resolve('sitemaps'),
  maxUrls = DEFAULT_STREAM_MAX_URLS
} = {}) {
  const limit = Math.max(1, Math.min(200, Number(maxUrls) || DEFAULT_STREAM_MAX_URLS));
  if (!diffText || typeof diffText !== 'string') return [];

  const canonicalById = loadCanonicalWatchUrlsById(sitemapDir);
  const newVideoMap = new Map();
  const newlyEnrichedIds = new Set();

  for (const line of diffText.split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const locMatch = line.match(/^\+\s*<loc>(https:\/\/www\.missav-j\.com\/en\/[^<]+)<\/loc>/);
    if (locMatch) {
      const url = locMatch[1].trim();
      const idMatch = url.match(/-(\d+)$/);
      const sortId = idMatch ? Number(idMatch[1]) : 0;
      if (!newVideoMap.has(url)) newVideoMap.set(url, sortId);
      continue;
    }
    const enrichedIdMatch = line.match(/^\+\s*"video_id"\s*:\s*"(\d+)"/);
    if (enrichedIdMatch) {
      newlyEnrichedIds.add(enrichedIdMatch[1]);
    }
  }

  const ordered = [];
  const seen = new Set();
  const pushUnique = (u) => {
    if (!u || seen.has(u) || ordered.length >= limit) return;
    if (!u.startsWith(`https://${HOST}/en/`)) return;
    seen.add(u);
    ordered.push(u);
  };

  // Refresh main discovery hubs first only when catalog videos changed
  if (newVideoMap.size > 0 || newlyEnrichedIds.size > 0) {
    for (const hub of DELTA_CORE_HUB_URLS) pushUnique(hub);
  }

  // Prioritize newest added video watch URLs
  const sortedNewVideos = [...newVideoMap.entries()].sort((a, b) => b[1] - a[1]);
  for (const [url] of sortedNewVideos) pushUnique(url);

  // Then newly AI-enriched video URLs mapped to canonical sitemap <loc>
  const sortedEnrichedIds = [...newlyEnrichedIds].sort((a, b) => Number(b) - Number(a));
  for (const id of sortedEnrichedIds) {
    const canonical = canonicalById.get(String(id));
    if (canonical) pushUnique(canonical);
  }

  return ordered;
}

export function extractDeltaUrlsFromGit({
  sitemapDir = path.resolve('sitemaps'),
  maxUrls = DEFAULT_STREAM_MAX_URLS,
  cwd = process.cwd()
} = {}) {
  try {
    const diffText = execFileSync(
      'git',
      ['diff', '-U0', '--', 'sitemaps', 'data/seo-enriched-posts.json'],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    return extractDeltaUrlsFromDiff(diffText, { sitemapDir, maxUrls });
  } catch (err) {
    console.warn('[IndexNow] Gagal membaca git diff delta:', err?.message || err);
    return [];
  }
}

/**
 * Builds a small, bounded list of newest URLs for manual streaming invocations
 * without ever blasting thousands of unchanged URLs in batch mode.
 */
export function buildManualStreamUrls({
  sitemapDir = path.resolve('sitemaps'),
  maxUrls = DEFAULT_MANUAL_STREAM_MAX_URLS
} = {}) {
  const limit = Math.max(1, Math.min(100, Number(maxUrls) || DEFAULT_MANUAL_STREAM_MAX_URLS));
  const canonicalById = loadCanonicalWatchUrlsById(sitemapDir);
  const urls = [];
  const seen = new Set();
  const pushUnique = (u) => {
    if (!u || seen.has(u) || urls.length >= limit) return;
    seen.add(u);
    urls.push(u);
  };

  for (const hub of DELTA_CORE_HUB_URLS) pushUnique(hub);
  const newest = [...canonicalById.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
  for (const [, url] of newest) {
    if (urls.length >= limit) break;
    pushUnique(url);
  }
  return urls;
}

export function buildStreamingPingUrl(targetUrl) {
  return `https://api.indexnow.org/indexnow?url=${encodeURIComponent(targetUrl)}&key=${encodeURIComponent(KEY)}&keyLocation=${encodeURIComponent(KEY_LOCATION)}`;
}

/**
 * Streams URLs individually via IndexNow GET /indexnow?url=... with gentle pacing
 * so Bing classifies submissions as Streaming Mode rather than Batch Mode.
 */
export async function streamIndexNowUrls(urls, {
  delayMs = DEFAULT_STREAM_DELAY_MS,
  fetchImpl = globalThis.fetch,
  dryRun = false,
  maxUrls = DEFAULT_STREAM_MAX_URLS
} = {}) {
  const limit = Math.max(1, Math.min(200, Number(maxUrls) || DEFAULT_STREAM_MAX_URLS));
  const uniqueUrls = [...new Set((Array.isArray(urls) ? urls : []).filter(u => typeof u === 'string' && u.startsWith(`https://${HOST}/`)))].slice(0, limit);

  if (uniqueUrls.length === 0) {
    console.log('[IndexNow Stream] Tidak ada URL delta untuk dikirim.');
    return { attempted: 0, succeeded: 0, failed: 0, rateLimited: false, urls: [] };
  }

  console.log(`[IndexNow Stream] ${dryRun ? '[DRY-RUN] ' : ''}Menyiapkan stream ${uniqueUrls.length} URL (single-URL GET, jeda ${delayMs}ms)...`);

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let rateLimited = false;

  for (let i = 0; i < uniqueUrls.length; i++) {
    const targetUrl = uniqueUrls[i];
    const pingUrl = buildStreamingPingUrl(targetUrl);
    attempted += 1;

    if (dryRun) {
      succeeded += 1;
      continue;
    }

    try {
      const response = await fetchImpl(pingUrl, { method: 'GET' });
      if (response.status === 200 || response.status === 202) {
        succeeded += 1;
      } else if (response.status === 429) {
        failed += 1;
        rateLimited = true;
        console.warn(`[IndexNow Stream] HTTP 429 rate-limited setelah ${succeeded} URL; menghentikan stream dengan aman.`);
        break;
      } else {
        failed += 1;
        const text = await response.text().catch(() => '');
        console.warn(`[IndexNow Stream] HTTP ${response.status} untuk ${targetUrl}: ${text.slice(0, 120)}`);
      }
    } catch (err) {
      failed += 1;
      console.warn(`[IndexNow Stream] Error untuk ${targetUrl}:`, err?.message || err);
    }

    if (delayMs > 0 && i + 1 < uniqueUrls.length) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  console.log(`[IndexNow Stream] Selesai: ${succeeded}/${attempted} sukses, gagal=${failed}${rateLimited ? ' (stopped on 429)' : ''}.`);
  return { attempted, succeeded, failed, rateLimited, urls: uniqueUrls };
}

export async function submitIndexNow(urls = buildManualStreamUrls(), options = {}) {
  return streamIndexNowUrls(urls, options);
}

function parseCliArgs(argv) {
  const opts = {
    writeDelta: '',
    deltaFile: '',
    maxUrls: null,
    delayMs: DEFAULT_STREAM_DELAY_MS,
    dryRun: false
  };
  for (const arg of argv) {
    if (arg.startsWith('--write-delta=')) opts.writeDelta = arg.slice('--write-delta='.length);
    else if (arg.startsWith('--delta-file=')) opts.deltaFile = arg.slice('--delta-file='.length);
    else if (arg.startsWith('--max-urls=')) opts.maxUrls = Number(arg.slice('--max-urls='.length)) || null;
    else if (arg.startsWith('--delay-ms=')) opts.delayMs = Math.max(0, Number(arg.slice('--delay-ms='.length)) || 0);
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.writeDelta) {
    const maxUrls = cli.maxUrls || DEFAULT_STREAM_MAX_URLS;
    const urls = extractDeltaUrlsFromGit({ maxUrls });
    fs.mkdirSync(path.dirname(path.resolve(cli.writeDelta)), { recursive: true });
    fs.writeFileSync(
      cli.writeDelta,
      JSON.stringify({ generatedAt: new Date().toISOString(), count: urls.length, urls }, null, 2),
      'utf8'
    );
    console.log(`[IndexNow Delta] Ditulis ${urls.length} URL ke ${cli.writeDelta}`);
  } else if (cli.deltaFile) {
    let urls = [];
    if (fs.existsSync(cli.deltaFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cli.deltaFile, 'utf8'));
        if (Array.isArray(parsed?.urls)) urls = parsed.urls;
      } catch (err) {
        console.warn('[IndexNow Delta] Gagal membaca delta file:', err?.message || err);
      }
    }
    await streamIndexNowUrls(urls, {
      maxUrls: cli.maxUrls || DEFAULT_STREAM_MAX_URLS,
      delayMs: cli.delayMs,
      dryRun: cli.dryRun
    });
  } else {
    const maxUrls = cli.maxUrls || DEFAULT_MANUAL_STREAM_MAX_URLS;
    const urls = buildManualStreamUrls({ maxUrls });
    await streamIndexNowUrls(urls, {
      maxUrls,
      delayMs: cli.delayMs,
      dryRun: cli.dryRun
    });
  }
}
