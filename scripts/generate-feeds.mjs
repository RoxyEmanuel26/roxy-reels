/**
 * MISSAV-J — Static RSS 2.0 (/feed.xml) & JSON Feed v1.1 (/feed.json) Generator
 *
 * Dibangkitkan dari sitemap video kanonis lokal + data/seo-enriched-posts.json
 * tanpa panggilan upstream atau Cloudflare Worker requests.
 * Memungkinkan sindikasi otomatis gratis (IFTTT, dlvr.it, Make, Bluesky, Mastodon,
 * Feedly, Feedspot) untuk membangun inbound links organik ke halaman /en/watch/.
 *
 * Penggunaan:
 *   node scripts/generate-feeds.mjs
 *   npm run seo:feeds
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_ORIGIN = 'https://www.missav-j.com';
const SITE_TITLE = 'MISSAV-J — Latest HD JAV Releases';
const SITE_DESCRIPTION = 'Daily curated HD JAV streaming catalog updates, English subtitle editions, Uncensored Leak releases, and studio highlights on MISSAV-J.';
const DEFAULT_FEED_LIMIT = 100;

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#0?39;/g, "'");
}

function escapeXml(str) {
  return String(str || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toRfc2822(dateInput, fallbackDate) {
  const parsed = dateInput ? new Date(dateInput) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) return parsed.toUTCString();
  return fallbackDate.toUTCString();
}

function toIso8601(dateInput, fallbackDate) {
  const parsed = dateInput ? new Date(dateInput) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return fallbackDate.toISOString();
}

/**
 * Parses video <url> entries from generated sitemap_videos_*.xml files.
 */
export function loadLatestFeedItems({
  sitemapDir = path.resolve('sitemaps'),
  dataFile = path.resolve('data/seo-enriched-posts.json'),
  limit = DEFAULT_FEED_LIMIT
} = {}) {
  const maxItems = Math.max(1, Math.min(250, Number(limit) || DEFAULT_FEED_LIMIT));
  if (!fs.existsSync(sitemapDir)) return [];

  let enrichedPosts = {};
  if (fs.existsSync(dataFile)) {
    try {
      const db = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (db && typeof db.posts === 'object') enrichedPosts = db.posts;
    } catch {}
  }

  const files = fs.readdirSync(sitemapDir)
    .filter(name => /^sitemap_videos_\d+-\d+\.xml$/.test(name))
    .sort((a, b) => {
      const aNum = Number((a.match(/(\d+)-/) || [])[1] || 0);
      const bNum = Number((b.match(/(\d+)-/) || [])[1] || 0);
      return bNum - aNum;
    });

  const items = [];
  const seenIds = new Set();
  const urlBlockRegex = /<url>([\s\S]*?)<\/url>/g;

  for (const file of files) {
    const xml = fs.readFileSync(path.join(sitemapDir, file), 'utf8');
    let match;
    while ((match = urlBlockRegex.exec(xml)) !== null) {
      const block = match[1];
      const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1]?.trim() || '';
      if (!loc || !loc.startsWith(`${SITE_ORIGIN}/en/watch/`)) continue;
      const idMatch = loc.match(/-(\d+)$/);
      if (!idMatch) continue;
      const id = idMatch[1];
      if (seenIds.has(id)) continue;

      const lastmod = (block.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1]?.trim() || '';
      const pubDateRaw = (block.match(/<video:publication_date>([^<]+)<\/video:publication_date>/) || [])[1]?.trim() || lastmod;
      const thumb = decodeXmlEntities((block.match(/<video:thumbnail_loc>([^<]+)<\/video:thumbnail_loc>/) || [])[1]?.trim() || '');
      const rawTitle = decodeXmlEntities((block.match(/<video:title>([^<]+)<\/video:title>/) || [])[1]?.trim() || '');
      const rawDesc = decodeXmlEntities((block.match(/<video:description>([^<]+)<\/video:description>/) || [])[1]?.trim() || '');
      const tags = [...block.matchAll(/<video:tag>([^<]+)<\/video:tag>/g)]
        .map(m => decodeXmlEntities(m[1]).trim())
        .filter(Boolean)
        .slice(0, 6);

      const enriched = enrichedPosts[id]?.status === 'enriched' ? enrichedPosts[id] : null;
      const title = (enriched?.seo_title || rawTitle || `Release #${id}`).trim();
      const summary = (enriched?.meta_description || enriched?.summary || rawDesc || `Watch ${title} in HD on MISSAV-J.`).trim();

      seenIds.add(id);
      items.push({
        id,
        numericId: Number(id) || 0,
        url: loc,
        title,
        summary,
        thumbnail: thumb && thumb.startsWith('https://') ? thumb : `${SITE_ORIGIN}/assets/images/logo.webp`,
        publishedAt: pubDateRaw,
        tags
      });
    }
    if (items.length >= maxItems * 2) break;
  }

  return items
    .sort((a, b) => b.numericId - a.numericId)
    .slice(0, maxItems);
}

/**
 * Generates deterministic RSS 2.0 (feed.xml) and JSON Feed v1.1 (feed.json).
 */
export function generateFeeds({
  sitemapDir = path.resolve('sitemaps'),
  dataFile = path.resolve('data/seo-enriched-posts.json'),
  outDir = path.resolve('.'),
  limit = DEFAULT_FEED_LIMIT,
  now = new Date()
} = {}) {
  const items = loadLatestFeedItems({ sitemapDir, dataFile, limit });
  const latestItemDate = items[0]?.publishedAt ? new Date(items[0].publishedAt) : now;
  const buildDate = !Number.isNaN(latestItemDate.getTime()) ? latestItemDate : now;

  const rssItemsXml = items.map(item => {
    const categoriesXml = item.tags
      .map(t => `      <category>${escapeXml(t)}</category>`)
      .join('\n');
    return `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.url)}</link>
      <guid isPermaLink="true">${escapeXml(item.url)}</guid>
      <pubDate>${escapeXml(toRfc2822(item.publishedAt, buildDate))}</pubDate>
      <description>${escapeXml(item.summary)}</description>
      <enclosure url="${escapeXml(item.thumbnail)}" type="image/jpeg" length="0" />${categoriesXml ? `\n${categoriesXml}` : ''}
    </item>`;
  }).join('\n');

  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(SITE_TITLE)}</title>
    <link>${SITE_ORIGIN}/en/</link>
    <atom:link href="${SITE_ORIGIN}/feed.xml" rel="self" type="application/rss+xml" />
    <description>${escapeXml(SITE_DESCRIPTION)}</description>
    <language>en</language>
    <lastBuildDate>${escapeXml(buildDate.toUTCString())}</lastBuildDate>
    <image>
      <url>${SITE_ORIGIN}/assets/images/logo.webp</url>
      <title>${escapeXml(SITE_TITLE)}</title>
      <link>${SITE_ORIGIN}/en/</link>
    </image>
${rssItemsXml}
  </channel>
</rss>
`;

  const jsonFeed = {
    version: 'https://jsonfeed.org/version/1.1',
    title: SITE_TITLE,
    home_page_url: `${SITE_ORIGIN}/en/`,
    feed_url: `${SITE_ORIGIN}/feed.json`,
    description: SITE_DESCRIPTION,
    icon: `${SITE_ORIGIN}/assets/images/logo.webp`,
    favicon: `${SITE_ORIGIN}/favicon.png`,
    language: 'en',
    items: items.map(item => ({
      id: item.url,
      url: item.url,
      title: item.title,
      summary: item.summary,
      image: item.thumbnail,
      date_published: toIso8601(item.publishedAt, buildDate),
      ...(item.tags.length > 0 ? { tags: item.tags } : {})
    }))
  };

  fs.mkdirSync(outDir, { recursive: true });
  const rssPath = path.join(outDir, 'feed.xml');
  const jsonPath = path.join(outDir, 'feed.json');
  fs.writeFileSync(rssPath, rssXml, 'utf8');
  fs.writeFileSync(jsonPath, JSON.stringify(jsonFeed, null, 2) + '\n', 'utf8');

  return { count: items.length, rssPath, jsonPath, rssXml, jsonFeed };
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
  const limitArg = process.argv.slice(2).find(a => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) || DEFAULT_FEED_LIMIT : DEFAULT_FEED_LIMIT;
  const result = generateFeeds({ limit });
  console.log(`[Feeds] Generated feed.xml & feed.json with ${result.count} canonical items.`);
}
