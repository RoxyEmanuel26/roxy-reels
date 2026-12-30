const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE_URL = 'https://www.missav-j.com';
const API_BASE_URL = 'https://server.apijav.com/wp-json/myvideo/v1/posts';
const PER_PAGE = 1000;
const CONCURRENCY = 4;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const MAX_SITEMAP_BYTES = 50 * 1024 * 1024;
const MAX_SITEMAP_URLS = 50_000;
const VIDEO_BUCKET_SIZE = 5_000;
const DEFAULT_CURATED_MAX_VIDEOS = 6_000;
const DEFAULT_TOP_VIEWS_QUOTA = 1_000;

const STATIC_ROUTES = [
  '',
  'trending',
  'recent',
  'actors',
  'categories',
  'studios',
  'popular-actors',
  'dmca',
  '2257',
  'privacy-policy',
  'terms',
  'contact'
];
const STUDIOS = [
  'S1', 'Madonna', "Moody's", 'SOD',
  'Attackers', 'IdeaPocket', 'Fitch', 'FALENO',
  'Premium', 'kawaii', 'Wanz Factory', 'E-BODY',
  'PRESTIGE', 'FALENO TUBE'
];

const VIDEO_FILE_PATTERN = /^sitemap_videos_(?:featured|catalog)_(\d+)\.xml$/;
const SITEMAP_FILE_PATTERN = /^sitemap(?:_[A-Za-z0-9-]+)*\.xml$/;

function decodeHtmlEntities(value) {
  if (!value) return '';
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&hellip;/g, '…')
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')
    .replace(/&#8216;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;/g, '"')
    .replace(/&#8221;/g, '"')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return code >= 32 ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return code >= 32 ? String.fromCharCode(code) : '';
    })
    .replace(/<[^>]*>/g, '')
    .trim();
}

function escXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function slugify(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  if (date > new Date().toISOString().slice(0, 10)) return null;
  return date;
}

function parseDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const seconds = Math.floor(value);
    return seconds >= 1 && seconds <= 28_800 ? seconds : null;
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\d+$/.test(value.trim())) return parseDuration(Number(value.trim()));
  const match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return seconds >= 1 && seconds <= 28_800 ? seconds : null;
}

function labels(value) {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return values
    .map(item => {
      if (typeof item === 'string' || typeof item === 'number') return String(item).trim();
      if (item && typeof item === 'object') return String(item.name || item.title || item.label || '').trim();
      return '';
    })
    .filter(Boolean);
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const clean = String(value ?? '').trim();
    const key = clean.toLocaleLowerCase('en-US');
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

const EDITION_RULES = [
  { key: 'uncensored-leak', suffixRegex: /-uncensored-leak$/i, label: 'Uncensored Leak', titleRegex: /uncensored[\s-]*leak/i },
  { key: 'english-subtitle', suffixRegex: /-(?:english-subtitle|eng-sub)$/i, label: 'English Subtitle', titleRegex: /english[\s-]*sub(?:title)?s?/i },
  { key: 'chinese-subtitle', suffixRegex: /-(?:chinese-subtitle|chinese-sub|chinesesub)$/i, label: 'Chinese Subtitle', titleRegex: /chinese[\s-]*sub(?:title)?s?/i },
  { key: 'uncensored', suffixRegex: /-uncensored$/i, label: 'Uncensored', titleRegex: /\buncensored\b/i }
];

function extractCodeAndEdition(codeValue) {
  const rawCode = String(codeValue ?? '').trim();
  if (!rawCode) {
    return { rawCode: '', baseCode: '', editionKey: 'standard', editionLabel: '' };
  }
  for (const rule of EDITION_RULES) {
    if (rule.suffixRegex.test(rawCode)) {
      return {
        rawCode,
        baseCode: rawCode.replace(rule.suffixRegex, '').trim(),
        editionKey: rule.key,
        editionLabel: rule.label
      };
    }
  }
  return { rawCode, baseCode: rawCode, editionKey: 'standard', editionLabel: '' };
}

function titleHasEditionMarker(title, editionKey) {
  if (!title || !editionKey || editionKey === 'standard') return false;
  const rule = EDITION_RULES.find(r => r.key === editionKey);
  return Boolean(rule && rule.titleRegex.test(title));
}

function formatEditionVideoTitle(post) {
  const title = String(post?.title || '').trim();
  if (!title) return '';
  const { editionKey, editionLabel } = extractCodeAndEdition(post?.code);
  if (editionKey === 'standard' || !editionLabel || titleHasEditionMarker(title, editionKey)) {
    return title;
  }
  return `${title} (${editionLabel})`;
}

function buildVideoSlug(post) {
  const code = slugify(post.code);
  let base = slugify(post.slug || post.title) || 'video';
  if (code && base !== code && !base.startsWith(`${code}-`)) base = `${code}-${base}`;
  base = base.slice(0, 100).replace(/-+$/g, '') || 'video';
  return encodeURIComponent(`${base}-${post.id}`);
}

function buildDescription(post, enrichedPost = null) {
  const { baseCode, editionKey, editionLabel } = extractCodeAndEdition(post.code);
  const enrichedDesc = typeof enrichedPost?.meta_description === 'string'
    ? decodeHtmlEntities(enrichedPost.meta_description).replace(/\s+/g, ' ').trim()
    : '';
  if (enrichedDesc) {
    if (editionKey !== 'standard' && editionLabel && !titleHasEditionMarker(enrichedDesc, editionKey)) {
      return `${editionLabel} — ${enrichedDesc}`.slice(0, 2048);
    }
    return enrichedDesc.slice(0, 2048);
  }

  const rawTitle = String(post.title || '').trim();
  const displayTitle = formatEditionVideoTitle(post) || rawTitle;
  const actor = labels(post.actors).slice(0, 3).join(', ');
  const studio = labels(post.studio)[0] || '';
  const normalizedBase = slugify(baseCode);
  const normalizedTitle = slugify(rawTitle);
  const codePrefix = baseCode && (!normalizedBase || (normalizedTitle !== normalizedBase && !normalizedTitle.startsWith(`${normalizedBase}-`)))
    ? `${baseCode} `
    : '';
  let extra = '';
  if (actor) extra += ` starring ${actor}`;
  if (studio) extra += ` by ${studio}`;
  return `Watch ${codePrefix}${displayTitle}${extra} for free in premium HD streaming quality on MISSAV-J.`
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2048);
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function buildImageProxyUrl(source) {
  const target = safeHttpsUrl(source);
  if (!target) return null;
  let normalized = target;
  try {
    const parsed = new URL(target);
    if (/^(?:[a-z0-9-]+\.)?surrit\.mrstcdn\.store$/i.test(parsed.hostname)) {
      parsed.hostname = 'd.surrit.com';
      normalized = parsed.toString();
    }
  } catch {}
  return `${BASE_URL}/img/${Buffer.from(normalized).toString('base64url')}.jpg`;
}

function buildPlayerUrl(post) {
  const direct = safeHttpsUrl(post.embed_url);
  if (direct) return direct;
  if (typeof post.iframe_html === 'string') {
    const match = post.iframe_html.match(/\bsrc=["']([^"']+)["']/i);
    const iframe = safeHttpsUrl(match?.[1]?.replace(/&amp;|&#038;/g, '&'));
    if (iframe) return iframe;
  }
  return null;
}

const THIRD_PARTY_TAG_NOISE = /^(?:123av|missav|missav-j|javtiful|jable|supjav)$/i;

function buildVideoTags(post) {
  const seen = new Set();
  const cleanTags = [];
  for (const raw of uniqueStrings([
    post.code,
    ...labels(post.studio),
    ...labels(post.categories),
    ...labels(post.tags)
  ])) {
    const tag = raw.slice(0, 100).trim();
    if (!tag || THIRD_PARTY_TAG_NOISE.test(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanTags.push(tag);
    if (cleanTags.length >= 10) break;
  }
  return cleanTags;
}

function normalizePost(post) {
  const id = Number(post?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`Invalid post ID: ${post?.id}`);
  return {
    id,
    title: decodeHtmlEntities(post.title),
    slug: String(post.slug || '').trim(),
    date: String(post.date || '').trim(),
    thumbnail: String(post.thumbnail || '').trim(),
    duration: post.duration,
    views: Math.max(0, Number(post.views) || 0),
    categories: labels(post.categories).map(decodeHtmlEntities),
    tags: labels(post.tags).map(decodeHtmlEntities),
    actors: labels(post.actors).map(decodeHtmlEntities),
    studio: labels(post.studio).map(decodeHtmlEntities),
    code: decodeHtmlEntities(post.code),
    embed_url: String(post.embed_url || '').trim(),
    iframe_html: String(post.iframe_html || '')
  };
}

function standardUrlset(entries) {
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  for (const location of entries) {
    xml += `  <url>\n    <loc>${escXml(location)}</loc>\n  </url>\n`;
  }
  return `${xml}</urlset>\n`;
}

const SITEMAP_VALID_LANGS = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'ms', 'th', 'de', 'fr', 'vi', 'id', 'fil', 'pt'];

function sitemapHreflangCode(lang) {
  return lang === 'fil' ? 'tl' : lang;
}

function buildLocalizedPagesUrlset(routes) {
  const urls = routes.map(route => `${BASE_URL}/en${route ? `/${route}` : '/'}`);
  return standardUrlset(urls);
}

function buildVideoUrlXml(post, enrichedPost = null) {
  const location = `${BASE_URL}/en/watch/${buildVideoSlug(post)}`;
  const date = normalizeDate(post.date);
  const thumbnail = buildImageProxyUrl(post.thumbnail);
  const player = buildPlayerUrl(post);
  const rawTitle = String(post.title || '').trim();
  const title = formatEditionVideoTitle(post);
  const description = rawTitle ? buildDescription(post, enrichedPost) : '';
  const eligible = Boolean(title && description && thumbnail && player && player !== location);

  let xml = `  <url>\n    <loc>${escXml(location)}</loc>\n`;
  if (date) xml += `    <lastmod>${date}</lastmod>\n`;
  if (eligible) {
    xml += '    <video:video>\n';
    xml += `      <video:thumbnail_loc>${escXml(thumbnail)}</video:thumbnail_loc>\n`;
    xml += `      <video:title>${escXml(title)}</video:title>\n`;
    xml += `      <video:description>${escXml(description)}</video:description>\n`;
    xml += `      <video:player_loc>${escXml(player)}</video:player_loc>\n`;
    const duration = parseDuration(post.duration);
    if (duration) xml += `      <video:duration>${duration}</video:duration>\n`;
    if (date) xml += `      <video:publication_date>${date}</video:publication_date>\n`;
    xml += '      <video:family_friendly>no</video:family_friendly>\n';
    xml += '      <video:live>no</video:live>\n';
    for (const tag of buildVideoTags(post)) {
      xml += `      <video:tag>${escXml(tag)}</video:tag>\n`;
    }
    xml += '    </video:video>\n';
  }
  xml += '  </url>\n';
  return { xml, location, date, eligible, thumbnail, player };
}

function actorFiles(actors) {
  const sorted = uniqueStrings(actors).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const files = new Map();
  const perFile = 10_000;
  for (let offset = 0; offset < sorted.length; offset += perFile) {
    const number = Math.floor(offset / perFile) + 1;
    const urls = sorted.slice(offset, offset + perFile)
      .map(actor => `${BASE_URL}/en/actor?name=${encodeURIComponent(actor)}`);
    files.set(`sitemap_actors_${number}.xml`, standardUrlset(urls));
  }
  return files;
}

function buildStaticTaxonomyFiles({ actors = [], categories = [], studios = STUDIOS } = {}) {
  const files = new Map();
  files.set('sitemap_pages.xml', buildLocalizedPagesUrlset(STATIC_ROUTES));
  for (const [name, xml] of actorFiles(actors)) files.set(name, xml);
  files.set('sitemap_categories.xml', standardUrlset(
    uniqueStrings(categories)
      .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
      .map(category => `${BASE_URL}/en/category?name=${encodeURIComponent(category)}`)
  ));
  files.set('sitemap_studios.xml', standardUrlset(
    uniqueStrings(studios)
      .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
      .map(studio => `${BASE_URL}/en/studio?name=${encodeURIComponent(studio)}`)
  ));
  return files;
}

const GENERIC_CODE_PREFIX_REGEX = /^(?:part|vol|ep|episode|top|no|day|year|years|age|best|hot|big|new|ch|ver|v|set)-\d+$/;

function extractLeadingReleaseCode(value) {
  const normalized = slugify(value);
  if (!normalized) return '';
  const fc2Match = normalized.match(/^fc2-(?:ppv-)?(\d{4,8})(?=-|$)/);
  if (fc2Match) return `fc2-${fc2Match[1]}`;
  const numericMatch = normalized.match(/^(\d{6}-\d{2,4})(?=-|$)/);
  if (numericMatch) return numericMatch[1];
  const hyphenMatch = normalized.match(/^((?:[a-z]+\d{0,4}|\d{1,2}[a-z]{2,6})-[a-z]{0,3}\d{2,8})(?=-|$)/);
  if (hyphenMatch && !GENERIC_CODE_PREFIX_REGEX.test(hyphenMatch[1])) {
    return hyphenMatch[1];
  }
  return '';
}

function detectEditionFromPost(post, codeEditionKey) {
  if (codeEditionKey && codeEditionKey !== 'standard') return codeEditionKey;
  const probe = `${decodeHtmlEntities(post?.title || '')} ${String(post?.slug || '')}`;
  for (const rule of EDITION_RULES) {
    if (rule.titleRegex.test(probe)) return rule.key;
  }
  return 'standard';
}

function scoreCloneCandidate(post, preferredIds) {
  let score = 0;
  if (buildPlayerUrl(post)) score += 100;
  if (buildImageProxyUrl(post.thumbnail)) score += 100;
  if (preferredIds && preferredIds.has(String(post.id))) score += 50;
  if (labels(post.actors).length > 0) score += 20;
  if (String(post.code || '').trim()) score += 15;
  if (labels(post.studio).length > 0) score += 10;
  if (labels(post.categories).length > 0) score += 5;
  if (parseDuration(post.duration)) score += 5;
  if (/-[2-9]$/.test(String(post.slug || '').trim())) score -= 5;
  return score;
}

function deduplicateExactVideoClones(posts, options = {}) {
  const preferredIds = options.preferredIds instanceof Set ? options.preferredIds : new Set();
  const groups = new Map();
  const ungrouped = [];

  for (const post of posts) {
    const { baseCode, editionKey: codeEditionKey } = extractCodeAndEdition(post.code);
    const editionKey = detectEditionFromPost(post, codeEditionKey);
    const normalizedBase = slugify(baseCode) || extractLeadingReleaseCode(post.title || post.slug || '');
    const normalizedTitle = decodeHtmlEntities(post.title || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const slugBodyNoDup = slugify(post.slug || post.title || '').replace(/-\d+$/, '');
    let key = null;
    if (normalizedBase && normalizedTitle) {
      key = `code||${normalizedBase}||${editionKey}||${normalizedTitle.slice(0, 64)}`;
    } else if (slugBodyNoDup.length >= 20 && normalizedTitle.length >= 20) {
      key = `nocode||${editionKey}||${normalizedTitle}||${slugBodyNoDup}`;
    }
    if (!key) {
      ungrouped.push(post);
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(post);
  }

  const kept = [...ungrouped];
  const canonicalPairs = [];
  let skippedCount = 0;

  for (const group of groups.values()) {
    if (group.length === 1) {
      kept.push(group[0]);
      continue;
    }
    const sorted = [...group].sort((a, b) => {
      const diff = scoreCloneCandidate(b, preferredIds) - scoreCloneCandidate(a, preferredIds);
      return diff !== 0 ? diff : a.id - b.id;
    });
    const winner = sorted[0];
    const winnerSlug = buildVideoSlug(winner);
    kept.push(winner);
    for (const dup of sorted.slice(1)) {
      canonicalPairs.push([dup.id, winnerSlug]);
      skippedCount += 1;
    }
  }

  kept.sort((a, b) => a.id - b.id);
  canonicalPairs.sort((a, b) => a[0] - b[0]);
  const canonicalMap = {};
  for (const [dupId, targetSlug] of canonicalPairs) {
    canonicalMap[String(dupId)] = targetSlug;
  }

  return { posts: kept, canonicalMap, skippedCount };
}

function parseMaxVideosLimit(rawValue, fallback = DEFAULT_CURATED_MAX_VIDEOS) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') return fallback;
  const trimmed = String(rawValue).trim().toLowerCase();
  if (trimmed === 'all' || trimmed === 'unlimited' || trimmed === 'infinity' || trimmed === '0') {
    return Infinity;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.floor(parsed);
}

function isVideoSitemapEligible(post) {
  const title = formatEditionVideoTitle(post);
  const thumbnail = buildImageProxyUrl(post.thumbnail);
  const player = buildPlayerUrl(post);
  const location = `${BASE_URL}/en/watch/${buildVideoSlug(post)}`;
  return Boolean(title && thumbnail && player && player !== location);
}

function selectCuratedPriorityPosts(posts, options = {}) {
  const maxVideos = options.maxVideos ?? Infinity;
  if (!Number.isFinite(maxVideos) || maxVideos <= 0 || posts.length <= maxVideos) {
    return {
      posts,
      excludedCount: 0,
      tiers: { enriched: 0, topViews: 0, newest: posts.length }
    };
  }

  const preferredIds = options.preferredIds instanceof Set ? options.preferredIds : new Set();
  const topViewsQuota = Math.max(0, Number.isFinite(options.topViewsQuota) ? options.topViewsQuota : DEFAULT_TOP_VIEWS_QUOTA);
  const selected = [];
  const selectedIds = new Set();
  const tryAdd = (post) => {
    if (!post || selected.length >= maxVideos || selectedIds.has(post.id)) return false;
    selected.push(post);
    selectedIds.add(post.id);
    return true;
  };

  // Guarantee the newest post overall is always retained so latest_id checks and daily freshness stay intact.
  let newestOverall = null;
  for (const post of posts) {
    if (!newestOverall || post.id > newestOverall.id) newestOverall = post;
  }

  // Tier 1: All AI-enriched posts (newest first if enriched ever exceeds maxVideos)
  let enrichedAdded = 0;
  const enrichedPosts = posts
    .filter(p => preferredIds.has(String(p.id)))
    .sort((a, b) => b.id - a.id);
  const reserveSlotForLatest = newestOverall && !preferredIds.has(String(newestOverall.id)) && maxVideos > 1 ? 1 : 0;
  for (const post of enrichedPosts) {
    if (selected.length >= maxVideos - reserveSlotForLatest) break;
    if (tryAdd(post)) enrichedAdded += 1;
  }

  let newestAdded = 0;
  if (newestOverall && !selectedIds.has(newestOverall.id)) {
    if (tryAdd(newestOverall)) newestAdded += 1;
  }

  const remaining = posts.filter(p => !selectedIds.has(p.id));
  const eligibleRemaining = remaining.filter(isVideoSitemapEligible);
  const nonEligibleRemaining = remaining.filter(p => !isVideoSitemapEligible(p));

  // Tier 2: Top popular (highest views > 0) video-eligible posts
  let topViewsAdded = 0;
  if (topViewsQuota > 0 && selected.length < maxVideos) {
    const byViews = eligibleRemaining
      .filter(p => (p.views || 0) > 0)
      .sort((a, b) => (b.views - a.views) || (b.id - a.id));
    for (const post of byViews) {
      if (topViewsAdded >= topViewsQuota || selected.length >= maxVideos) break;
      if (tryAdd(post)) topViewsAdded += 1;
    }
  }

  // Tier 3: Freshness — newest video-eligible releases fill the remaining quota
  const byNewestEligible = eligibleRemaining
    .filter(p => !selectedIds.has(p.id))
    .sort((a, b) => b.id - a.id);
  for (const post of byNewestEligible) {
    if (selected.length >= maxVideos) break;
    if (tryAdd(post)) newestAdded += 1;
  }

  // Tier 4: Fallback to newest remaining non-eligible records only if quota is still unfilled
  if (selected.length < maxVideos) {
    const byNewestFallback = nonEligibleRemaining.sort((a, b) => b.id - a.id);
    for (const post of byNewestFallback) {
      if (selected.length >= maxVideos) break;
      if (tryAdd(post)) newestAdded += 1;
    }
  }

  selected.sort((a, b) => a.id - b.id);
  return {
    posts: selected,
    excludedCount: posts.length - selected.length,
    tiers: {
      enriched: enrichedAdded,
      topViews: topViewsAdded,
      newest: newestAdded
    }
  };
}

function buildSitemapSet(posts, options = {}) {
  const actors = options.actors || [];
  const categories = options.categories || [];
  const studios = options.studios || STUDIOS;
  const uniquePosts = new Map();
  for (const rawPost of posts) {
    const post = normalizePost(rawPost);
    if (uniquePosts.has(post.id)) throw new Error(`Duplicate post ID from upstream: ${post.id}`);
    uniquePosts.set(post.id, post);
  }

  const dedupResult = options.deduplicateClones === false
    ? { posts: [...uniquePosts.values()], canonicalMap: {}, skippedCount: 0 }
    : deduplicateExactVideoClones([...uniquePosts.values()], options);
  const curatedResult = selectCuratedPriorityPosts(dedupResult.posts, {
    maxVideos: options.maxVideos ?? Infinity,
    preferredIds: options.preferredIds,
    topViewsQuota: options.topViewsQuota ?? DEFAULT_TOP_VIEWS_QUOTA
  });
  const activePosts = curatedResult.posts;

  const files = buildStaticTaxonomyFiles({ actors, categories, studios });

  const enrichedLookup = options.enrichedByPostId || null;
  const preferredIdSet = options.preferredIds instanceof Set ? options.preferredIds : new Set();
  const isFeaturedPost = (post) => {
    const key = String(post.id);
    if (preferredIdSet.has(key)) return true;
    const enriched = enrichedLookup instanceof Map
      ? enrichedLookup.get(key)
      : (enrichedLookup ? enrichedLookup[key] : null);
    return Boolean(enriched && enriched.status === 'enriched');
  };

  const featuredPosts = activePosts.filter(isFeaturedPost).sort((a, b) => b.id - a.id);
  const catalogPosts = activePosts.filter(p => !isFeaturedPost(p)).sort((a, b) => b.id - a.id);

  const shardSpecs = [];
  for (let i = 0; i < featuredPosts.length; i += VIDEO_BUCKET_SIZE) {
    shardSpecs.push({
      fileName: `sitemap_videos_featured_${Math.floor(i / VIDEO_BUCKET_SIZE) + 1}.xml`,
      posts: featuredPosts.slice(i, i + VIDEO_BUCKET_SIZE)
    });
  }
  for (let i = 0; i < catalogPosts.length; i += VIDEO_BUCKET_SIZE) {
    shardSpecs.push({
      fileName: `sitemap_videos_catalog_${Math.floor(i / VIDEO_BUCKET_SIZE) + 1}.xml`,
      posts: catalogPosts.slice(i, i + VIDEO_BUCKET_SIZE)
    });
  }

  const videoIndex = [];
  let eligibleVideos = 0;
  const missingVideoMetadata = [];
  let latest = null;
  let maxVideoDate = null;
  for (const shard of shardSpecs) {
    const { fileName, posts: bucketPosts } = shard;
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n';
    let newestDate = null;
    for (const post of bucketPosts) {
      const enrichedPost = enrichedLookup instanceof Map
        ? enrichedLookup.get(String(post.id))
        : (enrichedLookup ? enrichedLookup[String(post.id)] : null);
      const built = buildVideoUrlXml(post, enrichedPost);
      xml += built.xml;
      if (built.date && (!newestDate || built.date > newestDate)) newestDate = built.date;
      if (built.date && (!maxVideoDate || built.date > maxVideoDate)) maxVideoDate = built.date;
      if (built.eligible) eligibleVideos += 1;
      else missingVideoMetadata.push(post.id);
      if (!latest || post.id > latest.id) {
        latest = {
          id: post.id,
          fileName,
          url: built.location,
          date: built.date || null,
          thumbnail: built.thumbnail || '',
          player: built.player || ''
        };
      }
    }
    xml += '</urlset>\n';
    files.set(fileName, xml);
    videoIndex.push({ fileName, newestDate });
  }

  const staticLastmod = normalizeDate(options.staticLastmod) || maxVideoDate;
  let index = '<?xml version="1.0" encoding="UTF-8"?>\n';
  index += '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  const staticNames = [...files.keys()].filter(name => !VIDEO_FILE_PATTERN.test(name)).sort((a, b) => {
    const preferred = ['sitemap_pages.xml', 'sitemap_studios.xml', 'sitemap_categories.xml'];
    const ai = preferred.indexOf(a);
    const bi = preferred.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 100 : ai) - (bi === -1 ? 100 : bi);
    return a.localeCompare(b, 'en', { numeric: true });
  });
  for (const name of staticNames) {
    index += `  <sitemap>\n    <loc>${BASE_URL}/sitemaps/${name}</loc>\n`;
    if (staticLastmod) index += `    <lastmod>${staticLastmod}</lastmod>\n`;
    index += '  </sitemap>\n';
  }
  for (const item of videoIndex) {
    index += `  <sitemap>\n    <loc>${BASE_URL}/sitemaps/${item.fileName}</loc>\n`;
    if (item.newestDate) index += `    <lastmod>${item.newestDate}</lastmod>\n`;
    index += '  </sitemap>\n';
  }
  index += '</sitemapindex>\n';
  files.set('sitemap_index.xml', index);

  return {
    files,
    duplicateCanonicals: dedupResult.canonicalMap,
    summary: {
      totalVideos: activePosts.length,
      duplicateClonesSkipped: dedupResult.skippedCount,
      curatedExcludedVideos: curatedResult.excludedCount,
      curatedTiers: curatedResult.tiers,
      eligibleVideos,
      standardOnlyVideos: missingVideoMetadata.length,
      missingVideoMetadata,
      videoFiles: videoIndex.length,
      latest
    }
  };
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function validateSitemapSet(result, expectedTotal) {
  const { files, summary } = result;
  if (!files.has('sitemap_index.xml')) throw new Error('Missing sitemap_index.xml');
  const accountedTotal = summary.totalVideos + (summary.duplicateClonesSkipped || 0) + (summary.curatedExcludedVideos || 0);
  if (accountedTotal !== expectedTotal) {
    throw new Error(`Video count mismatch: expected ${expectedTotal}, generated ${accountedTotal}`);
  }
  const index = files.get('sitemap_index.xml');
  const referenced = [...index.matchAll(/<loc>https:\/\/www\.missav-j\.com\/sitemaps\/([^<]+)<\/loc>/g)]
    .map(match => match[1]);
  if (new Set(referenced).size !== referenced.length) throw new Error('Duplicate sitemap reference in index');
  for (const name of referenced) {
    if (!files.has(name)) throw new Error(`Index references missing file: ${name}`);
  }
  const locations = new Set();
  let watchUrls = 0;
  let videoBlocks = 0;
  for (const [name, xml] of files) {
    const bytes = Buffer.byteLength(xml);
    if (bytes > MAX_SITEMAP_BYTES) throw new Error(`${name} exceeds 50 MiB`);
    if (/<(?:changefreq|priority)>/.test(xml)) throw new Error(`${name} contains ignored sitemap tags`);
    if (name === 'sitemap_index.xml') continue;
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
    if (locs.length > MAX_SITEMAP_URLS) throw new Error(`${name} exceeds 50,000 URLs`);
    if (VIDEO_FILE_PATTERN.test(name) && locs.length > VIDEO_BUCKET_SIZE) {
      throw new Error(`${name} exceeds ${VIDEO_BUCKET_SIZE} video URLs`);
    }
    for (const location of locs) {
      if (locations.has(location)) throw new Error(`Duplicate sitemap URL: ${location}`);
      locations.add(location);
      if (location.includes('/en/watch/')) watchUrls += 1;
    }
    const blocks = [...xml.matchAll(/<video:video>([\s\S]*?)<\/video:video>/g)].map(match => match[1]);
    for (const block of blocks) {
      for (const required of ['thumbnail_loc', 'title', 'description', 'player_loc']) {
        if (!block.includes(`<video:${required}>`)) throw new Error(`${name} has an incomplete video block`);
      }
      videoBlocks += 1;
    }
  }
  if (watchUrls !== summary.totalVideos) throw new Error(`Expected ${summary.totalVideos} watch URLs, found ${watchUrls}`);
  if (videoBlocks !== summary.eligibleVideos) throw new Error('Video enrichment count mismatch');
  if (!summary.latest || !locations.has(escXml(summary.latest.url))) throw new Error('Latest video is missing');
}

function removeGeneratedTempDirectory(fileSystem, target, parent, prefix) {
  const resolved = path.resolve(target);
  if (path.dirname(resolved) !== path.resolve(parent) || !path.basename(resolved).startsWith(prefix)) {
    throw new Error(`Refusing to remove an unexpected temporary directory: ${resolved}`);
  }
  fileSystem.rmSync(resolved, { recursive: true, force: true });
}

function promoteSitemapSet(files, outputDir, fileSystem = fs) {
  const targetDir = path.resolve(outputDir);
  const parent = path.dirname(targetDir);
  fileSystem.mkdirSync(parent, { recursive: true });
  const hasPreviousSet = fileSystem.existsSync(targetDir);
  if (hasPreviousSet && fileSystem.lstatSync(targetDir).isSymbolicLink()) {
    throw new Error('Refusing to replace a symbolic-link sitemap directory');
  }
  const desired = new Set(files.keys());
  let written = 0;
  let unchanged = 0;
  for (const [name, content] of files) {
    if (!SITEMAP_FILE_PATTERN.test(name)) throw new Error(`Unsafe sitemap filename: ${name}`);
    const target = path.join(targetDir, name);
    if (hasPreviousSet && fileSystem.existsSync(target) && fileSystem.readFileSync(target, 'utf8') === content) {
      unchanged += 1;
      continue;
    }
    written += 1;
  }
  let removed = 0;
  const previousNames = hasPreviousSet ? fileSystem.readdirSync(targetDir) : [];
  for (const name of previousNames) {
    if (SITEMAP_FILE_PATTERN.test(name) && !desired.has(name)) removed += 1;
  }
  if (written === 0 && removed === 0) return { written, unchanged, removed };

  // Build the complete replacement next to the current directory so both
  // renames stay on the same filesystem. A failed swap restores the old set.
  const stageDir = fileSystem.mkdtempSync(path.join(parent, '.sitemaps-stage-'));
  const backupDir = path.join(parent, `.sitemaps-backup-${crypto.randomUUID()}`);
  let originalMoved = false;
  let stageMoved = false;
  try {
    for (const name of previousNames) {
      if (!SITEMAP_FILE_PATTERN.test(name)) {
        fileSystem.cpSync(path.join(targetDir, name), path.join(stageDir, name), { recursive: true });
      }
    }
    for (const [name, content] of files) {
      fileSystem.writeFileSync(path.join(stageDir, name), content, 'utf8');
    }
    if (hasPreviousSet) {
      fileSystem.renameSync(targetDir, backupDir);
      originalMoved = true;
    }
    try {
      fileSystem.renameSync(stageDir, targetDir);
      stageMoved = true;
    } catch (error) {
      if (originalMoved) {
        try {
          fileSystem.renameSync(backupDir, targetDir);
          originalMoved = false;
        } catch (rollbackError) {
          throw new Error(`Sitemap swap failed and the previous set remains at ${backupDir}: ${error.message}; rollback: ${rollbackError.message}`);
        }
      }
      throw error;
    }
  } finally {
    if (!stageMoved && fileSystem.existsSync(stageDir)) {
      removeGeneratedTempDirectory(fileSystem, stageDir, parent, '.sitemaps-stage-');
    }
  }
  if (originalMoved) {
    try {
      removeGeneratedTempDirectory(fileSystem, backupDir, parent, '.sitemaps-backup-');
    } catch (error) {
      console.warn(`[WARN] Previous sitemap backup remains at ${backupDir}: ${error.message}`);
    }
  }
  return { written, unchanged, removed };
}

function parseRetryAfter(value) {
  if (!value) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchPage(page, fetchImpl = fetch) {
  const url = `${API_BASE_URL}?per_page=${PER_PAGE}&page=${page}`;
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'MISSAV-J-Sitemap/4.0',
          'X-Client-Site': BASE_URL
        },
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        if (!Array.isArray(data)) throw new Error(`Page ${page} returned non-array JSON`);
        return { data, headers: response.headers };
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable) throw new Error(`Page ${page} returned HTTP ${response.status}`);
      lastError = new Error(`Page ${page} returned HTTP ${response.status}`);
      if (attempt < MAX_ATTEMPTS) {
        const delay = parseRetryAfter(response.headers.get('Retry-After')) ?? (1000 * (2 ** (attempt - 1)));
        await sleep(Math.min(delay, 30_000));
      }
    } catch (error) {
      clearTimeout(timeout);
      lastError = error;
      if (attempt < MAX_ATTEMPTS) await sleep(1000 * (2 ** (attempt - 1)));
    }
  }
  throw new Error(`Failed to fetch page ${page} after ${MAX_ATTEMPTS} attempts: ${lastError?.message || 'unknown error'}`);
}

async function mapConcurrent(items, limit, worker) {
  let cursor = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchAllPosts(fetchImpl = fetch) {
  console.log(`[API] Fetching page 1 (${PER_PAGE} posts per page)...`);
  const first = await fetchPage(1, fetchImpl);
  const total = Number(first.headers.get('x-wp-total'));
  const totalPages = Number(first.headers.get('x-wp-totalpages')) || Math.ceil(total / PER_PAGE);
  if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(totalPages) || totalPages <= 0) {
    throw new Error('Upstream did not return valid X-WP-Total headers');
  }
  const pages = Array.from({ length: totalPages - 1 }, (_, index) => index + 2);
  let completed = 1;
  const remaining = await mapConcurrent(pages, CONCURRENCY, async page => {
    const result = await fetchPage(page, fetchImpl);
    completed += 1;
    console.log(`[API] ${completed}/${totalPages} pages complete (page ${page})`);
    return result.data;
  });
  const posts = [first.data, ...remaining].flat().map(normalizePost);
  if (posts.length !== total) throw new Error(`Upstream total is ${total}, but ${posts.length} records were received`);
  return { posts, total, totalPages };
}

function loadJson(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error(`${filePath} must contain a JSON array`);
  return parsed;
}

function appendGithubOutputs(result) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const { summary, files } = result;
  const latest = summary.latest || {};
  const lines = [
    `total_videos=${summary.totalVideos}`,
    `eligible_videos=${summary.eligibleVideos}`,
    `latest_id=${latest.id || ''}`,
    `latest_file=${latest.fileName || ''}`,
    `latest_url=${latest.url || ''}`,
    `latest_thumbnail=${latest.thumbnail || ''}`,
    `latest_player=${latest.player || ''}`,
    `index_sha256=${sha256(files.get('sitemap_index.xml') || '')}`,
    `latest_shard_sha256=${latest.fileName ? sha256(files.get(latest.fileName) || '') : ''}`
  ];
  fs.appendFileSync(outputPath, `${lines.join(os.EOL)}${os.EOL}`, 'utf8');
}

async function main() {
  const root = __dirname;
  const outputDir = path.join(root, 'sitemaps');
  const taxonomiesOnly = process.argv.includes('--taxonomies-only');
  console.log('MISSAV-J deterministic video sitemap generator v4.0');

  const actors = loadJson(path.join(root, 'api', 'actors.json'));
  const categories = loadJson(path.join(root, 'api', 'categories.json'));

  if (taxonomiesOnly) {
    const taxonomyFiles = buildStaticTaxonomyFiles({ actors, categories, studios: STUDIOS });
    for (const [name, xml] of taxonomyFiles) {
      fs.writeFileSync(path.join(outputDir, name), xml, 'utf8');
    }
    const indexPath = path.join(outputDir, 'sitemap_index.xml');
    if (fs.existsSync(indexPath)) {
      const currentIndex = fs.readFileSync(indexPath, 'utf8');
      const dates = [...currentIndex.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map(m => m[1]).sort();
      const staticLastmod = dates[dates.length - 1] || new Date().toISOString().slice(0, 10);
      const updatedIndex = currentIndex.replace(
        /<sitemap>\s*<loc>(https:\/\/www\.missav-j\.com\/sitemaps\/sitemap_(?:pages|categories|studios|actors_\d+)\.xml)<\/loc>(?:\s*<lastmod>[^<]*<\/lastmod>)?\s*<\/sitemap>/g,
        (_, loc) => `<sitemap>\n    <loc>${loc}</loc>\n    <lastmod>${staticLastmod}</lastmod>\n  </sitemap>`
      );
      if (updatedIndex !== currentIndex) fs.writeFileSync(indexPath, updatedIndex, 'utf8');
    }
    console.log(`[SUCCESS] Updated ${taxonomyFiles.size} static taxonomy/page sitemaps in ${outputDir}`);
    return { files: taxonomyFiles };
  }

  console.log(`Source: ${API_BASE_URL}`);
  console.log('Cloudflare Worker requests: 0');
  let preferredIds = new Set();
  const enrichedByPostId = new Map();
  const enrichedPath = path.join(root, 'data', 'seo-enriched-posts.json');
  if (fs.existsSync(enrichedPath)) {
    try {
      const enrichedDb = JSON.parse(fs.readFileSync(enrichedPath, 'utf8'));
      for (const item of Object.values(enrichedDb?.posts || {})) {
        if (item && item.status === 'enriched' && item.video_id) {
          preferredIds.add(String(item.video_id));
          enrichedByPostId.set(String(item.video_id), item);
        }
      }
    } catch {}
  }
  const fetched = await fetchAllPosts();
  const maxVideos = parseMaxVideosLimit(process.env.SITEMAP_MAX_VIDEOS, DEFAULT_CURATED_MAX_VIDEOS);
  const limitLabel = Number.isFinite(maxVideos) ? `curated top ${maxVideos.toLocaleString('en-US')}` : 'unlimited';
  console.log(`[BUILD] Building ${fetched.total.toLocaleString('en-US')} upstream records with clone deduplication (${limitLabel})...`);
  const result = buildSitemapSet(fetched.posts, {
    actors,
    categories,
    studios: STUDIOS,
    preferredIds,
    enrichedByPostId,
    maxVideos
  });
  validateSitemapSet(result, fetched.total);
  const changes = promoteSitemapSet(result.files, outputDir);
  const dupMapPath = path.join(root, 'api', 'duplicate-video-canonicals.json');
  const nextDupJson = `${JSON.stringify(result.duplicateCanonicals, null, 2)}\n`;
  if (!fs.existsSync(dupMapPath) || fs.readFileSync(dupMapPath, 'utf8') !== nextDupJson) {
    fs.writeFileSync(dupMapPath, nextDupJson, 'utf8');
  }
  try {
    const { syncWorkerSeoData } = await import('./scripts/sync-worker-seo-data.mjs');
    const workerSync = syncWorkerSeoData(root);
    console.log(`[Worker Sync] Updated=${workerSync.changed} duplicates=${workerSync.duplicatesCount}`);
  } catch (syncErr) {
    console.warn(`[WARN] Worker sync skipped: ${syncErr.message}`);
  }
  appendGithubOutputs(result);

  const publicSummary = {
    totalVideos: result.summary.totalVideos,
    duplicateClonesSkipped: result.summary.duplicateClonesSkipped,
    curatedExcludedVideos: result.summary.curatedExcludedVideos,
    curatedTiers: result.summary.curatedTiers,
    eligibleVideos: result.summary.eligibleVideos,
    standardOnlyVideos: result.summary.standardOnlyVideos,
    videoFiles: result.summary.videoFiles,
    latestId: result.summary.latest?.id || null,
    written: changes.written,
    unchanged: changes.unchanged,
    removed: changes.removed
  };
  console.log(`[SUCCESS] ${JSON.stringify(publicSummary)}`);
  if (result.summary.standardOnlyVideos > 0) {
    console.warn(`[WARN] ${result.summary.standardOnlyVideos} videos lacked required video metadata. IDs: ${result.summary.missingVideoMetadata.slice(0, 20).join(', ')}`);
  }
  return result;
}

module.exports = {
  BASE_URL,
  DEFAULT_CURATED_MAX_VIDEOS,
  DEFAULT_TOP_VIEWS_QUOTA,
  STUDIOS,
  VIDEO_BUCKET_SIZE,
  actorFiles,
  buildDescription,
  buildImageProxyUrl,
  buildLocalizedPagesUrlset,
  buildSitemapSet,
  buildStaticTaxonomyFiles,
  buildVideoSlug,
  buildVideoUrlXml,
  deduplicateExactVideoClones,
  escXml,
  extractCodeAndEdition,
  fetchAllPosts,
  fetchPage,
  formatEditionVideoTitle,
  isVideoSitemapEligible,
  normalizeDate,
  parseDuration,
  parseMaxVideosLimit,
  promoteSitemapSet,
  selectCuratedPriorityPosts,
  SITEMAP_VALID_LANGS,
  sitemapHreflangCode,
  slugify,
  validateSitemapSet
};

if (require.main === module) {
  main().catch(error => {
    console.error(`[FATAL] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
