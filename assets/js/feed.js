/**
 * MISSAV-J — Homepage Feed & Infinite Scroll (Secured & Optimized)
 * Manages loading and rendering of primary video listings on the homepage,
 * infinite scrolling navigations, integrated horizontal filter listing triggers,
 * featuring complete XSS sanitization, premium inline SVG thumbnail fallbacks, and staggered delays.
 */

import api from './api.js?v=2.8.117';
import ui from './ui.js?v=2.8.117';
import filter from './filter.js?v=2.8.117';
import i18n from './i18n.js?v=2.8.117';
import { getHubContent } from './hub-content.js?v=2.8.117';
import {
  loadIndexableTaxonomies,
  renderTaxonomyLink,
  isIndexableTaxonomy,
  resolveCategoryAlias,
  hasLoadedTaxonomySet,
  isEnglishSpecificCategory
} from './taxonomy-index.js?v=2.8.117';

// Feed State (In-memory, isolated per lifecycle page reload)
const TAXONOMY_MIN_INDEXABLE_VIDEOS = 5;
const TAXONOMY_MIN_INDEXABLE_ACTOR_VIDEOS = 8;
let currentPage = 1;
let totalPages = 1;
let isLoading = false;
let hasMore = true;
let currentFilters = {};
let intersectionObserver = null;
let seenCodes = new Set();
let seenTitles = new Set();
let totalRenderedVideos = 0;
let preservedSsrFeedHtml = '';
let preservedSsrEditorialHtml = '';
// Monotonic tokens prevent overlapping init/filter navigations from leaving skeletons or zombie observers
let feedEpoch = 0;
let activeFetchToken = 0;

function isCrawlerUserAgent() {
  return typeof navigator !== 'undefined' && /bot|google|baidu|bing|msn|duckduckbot|teoma|slurp|yandex|applebot|oai-searchbot|gptbot|chatgpt-user|perplexity|claudebot|claude-searchbot|claude-user|anthropic-ai|cohere-ai|mistralai|meta-externalagent/i.test(navigator.userAgent || '');
}

function resetInfiniteObserver() {
  if (intersectionObserver) {
    intersectionObserver.disconnect();
    intersectionObserver = null;
  }
}

// Random Mode State — used on the homepage to show a fresh mix of videos each visit
let randomMode = false;
let usedPages = new Set();

/**
 * Fisher-Yates in-place shuffle for randomizing video card order
 * @param {Array} arr - Array to shuffle
 * @returns {Array} The same array, shuffled in-place
 */
function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Smart Pool with Session Rotation — sistem acak cerdas untuk halaman Home.
 *
 * Pool berisi 20 halaman (= 480 video unik).
 * sessionStorage mencatat urutan halaman yang sudah ditampilkan agar
 * setiap kunjungan / refresh / tab baru selalu mendapat konten berbeda.
 * Semua 20 halaman akan ter-cache di Cloudflare Edge setelah diakses
 * pertama kali → selanjutnya served dari cache <10ms tanpa sentuh API.
 */
const RANDOM_POOL_SIZE = 20; // 20 halaman × 24 video = 480 video unik dalam rotasi
const SESSION_KEY = 'missav_random_seq'; // Kunci sessionStorage

/**
 * Menghasilkan 1 nomor halaman acak dari pool 1–RANDOM_POOL_SIZE,
 * dengan memastikan tidak berulang dalam sesi yang sama.
 *
 * Cara kerja:
 * 1. Baca urutan halaman yang sudah dipakai dari sessionStorage.
 * 2. Kumpulkan halaman yang BELUM dipakai dalam sesi ini.
 * 3. Acak salah satunya, simpan kembali ke sessionStorage, lalu kembalikan.
 * 4. Jika semua 20 halaman sudah habis → reset (mulai siklus baru).
 *
 * @returns {number} Nomor halaman antara 1 dan RANDOM_POOL_SIZE
 */
function pickSessionRotatedPage() {
  let usedInSession = [];
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) usedInSession = JSON.parse(raw);
    if (!Array.isArray(usedInSession)) usedInSession = [];
  } catch (_) {
    usedInSession = [];
  }

  // Kumpulkan halaman yang belum pernah muncul di sesi ini
  const available = [];
  for (let p = 1; p <= RANDOM_POOL_SIZE; p++) {
    if (!usedInSession.includes(p)) available.push(p);
  }

  // Jika semua halaman sudah habis → reset siklus
  if (available.length === 0) {
    usedInSession = [];
    for (let p = 1; p <= RANDOM_POOL_SIZE; p++) available.push(p);
  }

  // Pilih satu secara acak dari yang tersedia
  const chosen = available[Math.floor(Math.random() * available.length)];

  // Simpan kembali ke sessionStorage
  usedInSession.push(chosen);
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(usedInSession));
  } catch (_) { /* sessionStorage penuh / private mode — tidak apa-apa */ }

  return chosen;
}

// Premium inline SVG fallback used when video thumbnail fails to load
const SVG_FALLBACK_THUMB = `data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22320%22 height=%22180%22 viewBox=%220 0 320 180%22><rect width=%22320%22 height=%22180%22 fill=%22%23212121%22/><text x=%2250%25%22 y=%2250%25%22 dominant-baseline=%22middle%22 text-anchor=%22middle%22 fill=%22%23717171%22 font-family=%22sans-serif%22 font-weight=%22bold%22 font-size=%2213%22>NO IMAGE</text></svg>`;

/**
 * Deterministically generates realistic and consistent video duration strings based on post ID if empty or zero.
 * @param {string|number} id - Post / Video ID reference
 * @returns {string} Duration formatted as HH:MM:SS
 */
export function getDeterministicDuration(id) {
  const numId = parseInt(id) || 12345;
  const hours = (numId % 2) + 1; // 1 or 2 hours
  const minutes = numId % 60;
  const seconds = (numId * 7) % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function getVideoCardWatchHref(post) {
  const lang = i18n.getLang() || 'en';
  const canonicalSlug = post.en_slug || post.localized_slugs?.en || post.slug || '';
  if (typeof window !== 'undefined' && typeof window.missavJGetWatchUrl === 'function') {
    return `/${lang}${window.missavJGetWatchUrl(post.id, post.code, post.title, canonicalSlug)}`;
  }
  const rawCode = String(post.code || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const fallbackId = encodeURIComponent(String(post.id || ''));
  return `/${lang}/watch/${rawCode ? `${rawCode}-${fallbackId}` : fallbackId}`;
}

function buildClientHomeHubLinksHtml(lang) {
  const safeLang = ui.escapeHTML(lang || 'en');
  const studios = ['S1', 'Madonna', "Moody's", 'SOD', 'Attackers', 'IdeaPocket', 'Fitch', 'PRESTIGE', 'FALENO', 'Premium', 'kawaii', 'Wanz Factory', 'E-BODY'];
  const categories = [
    'Uncensored',
    'Uncensored leak',
    ...(lang === 'en' ? ['English Subtitle'] : []),
    '4K',
    'Full Hd (Fhd)',
    'Cosplay',
    'Mature Woman',
    'Married Woman',
    'Big Breasts',
    'Vr'
  ];
  const featuredActresses = [
    'Yua Mikami',
    'Saika Kawakita',
    'Eimi Fukada',
    'Kana Momonogi',
    'Remu Suzumori',
    'Tsukasa Aoi',
    'Ichika Matsumoto',
    'Karen Kaede',
    'Tsumugi Akari',
    'Yui Hatano'
  ];
  const quickRoutes = [
    { path: '/trending', label: i18n.t('nav_trending') || 'Trending' },
    { path: '/recent', label: i18n.t('nav_recent') || 'Recent' },
    { path: '/popular-actors', label: i18n.t('nav_actors') || 'Popular Actresses' },
    { path: '/actors', label: i18n.t('nav_all_actors') || 'All Actresses' },
    { path: '/studios', label: i18n.t('nav_studios') || 'Studios' },
    { path: '/categories', label: i18n.t('nav_all_categories') || 'Categories' }
  ];

  const quickItems = quickRoutes
    .map(r => `<li><a href="/${safeLang}${r.path}">${ui.escapeHTML(r.label)}</a></li>`)
    .join('');
  const studioItems = studios
    .map(s => `<li><a href="/${safeLang}/studio?name=${encodeURIComponent(s)}">${ui.escapeHTML(s)}</a></li>`)
    .join('');
  const catItems = categories
    .map(c => `<li><a href="/${safeLang}/category?name=${encodeURIComponent(c)}">${ui.escapeHTML(i18n.t(`category_${c.toLowerCase().replace(/[^a-z0-9]/g, '_')}`) || c)}</a></li>`)
    .join('');
  const actorItems = featuredActresses
    .map(a => `<li><a href="/${safeLang}/actor?name=${encodeURIComponent(a)}">${ui.escapeHTML(a)}</a></li>`)
    .join('');

  return `
    <nav aria-label="Popular Hubs & Studios" class="home-hub-links">
      <h2>${ui.escapeHTML(i18n.t('nav_explore') || 'Explore Catalog')}</h2>
      <ul class="home-hub-links-list">${quickItems}</ul>
      <h2>${ui.escapeHTML(i18n.t('nav_studios') || 'Popular Studios')}</h2>
      <ul class="home-hub-links-list">${studioItems}</ul>
      <h2>${ui.escapeHTML(i18n.t('nav_all_categories') || 'Popular Categories')}</h2>
      <ul class="home-hub-links-list">${catItems}</ul>
      <h2>${ui.escapeHTML(i18n.t('nav_actors') || 'Featured Actresses')}</h2>
      <ul class="home-hub-links-list">${actorItems}</ul>
    </nav>
  `;
}

/**
 * Renders single video card markup adhering to YouTube + apiJAV clean layout guidelines (Safe from XSS, featuring Staggered Delay)
 * @param {Object} post - API Video/post data object
 * @param {number} [index=0] - Card order index utilized for staggered animation delays
 * @returns {string} Sanitized HTML markup template string
 */
export function renderVideoCard(post, index = 0) {
  // 1. Sanitize API data to defeat XSS and translate the title dynamically
  const originalTitle = post.title || '';
  const translatedTitle = i18n.translateVideoTitle(originalTitle);
  const safeId = ui.escapeHTML(post.id);
  const safeTitle = ui.escapeHTML(translatedTitle);
  const safeStudio = ui.escapeHTML(post.studio || '');
  const safeCode = ui.escapeHTML(post.code || '');
  const proxiedThumb = ui.getProxiedThumbnail(post.thumbnail) || '';
  const directThumb = typeof ui.getDirectThumbnail === 'function'
    ? (ui.getDirectThumbnail(post.thumbnail) || proxiedThumb)
    : proxiedThumb;
  const safeThumbnail = ui.escapeHTML(directThumb);
  const safeProxyThumbnail = ui.escapeHTML(proxiedThumb);
  const lang = i18n.getLang() || 'en';
  const safeWatchHref = ui.escapeHTML(getVideoCardWatchHref(post));
  
  // Resolve duration fallback if missing or invalid
  let duration = post.duration || '';
  if (!duration || duration === '00:00:00') {
    duration = getDeterministicDuration(post.id);
  }
  const safeDuration = ui.escapeHTML(duration);

  // Uncensored badge detection (run on original title to guarantee correct matches regardless of language)
  const safeOriginalTitle = originalTitle.toLowerCase();
  const isUncensored = 
    (post.categories && post.categories.some(c => {
      const s = String(c).toLowerCase();
      return s.includes('uncensored') || s.includes('tanpa sensor') || s.includes('no sensor') || s.includes('mosaic-less') || s.includes('mosaicless');
    })) ||
    (post.tags && post.tags.some(t => {
      const s = String(t).toLowerCase();
      return s.includes('uncensored') || s.includes('tanpa sensor') || s.includes('no sensor') || s.includes('mosaic-less') || s.includes('mosaicless');
    })) ||
    safeOriginalTitle.includes('uncensored') || 
    safeOriginalTitle.includes('tanpa sensor') || 
    safeOriginalTitle.includes('no sensor') || 
    safeOriginalTitle.includes('leak') ||
    safeOriginalTitle.includes('tanpa-sensor') ||
    safeOriginalTitle.includes('no-sensor') ||
    safeOriginalTitle.includes('no-mosaic') ||
    safeOriginalTitle.includes('nomosaic');

  const uncensoredBadge = isUncensored ? `<span class="card-uncensored">${i18n.t('badge_uncensored')}</span>` : '';

  // Sanitize actor listings (Limit to first 3 chips for UX clarity)
  const actors = Array.isArray(post.actors) ? post.actors : (post.actors ? [post.actors] : []);
  const actorsMarkup = actors
    .slice(0, 3) 
    .map(a => {
      const safeActor = ui.escapeHTML(a);
      const cardLang = i18n.getLang() || 'en';
      // encodeURIComponent uses raw 'a' (not safeActor) to avoid double-encoding HTML entities
      return renderTaxonomyLink({
        type: 'actor',
        name: a,
        lang: cardLang,
        className: 'actor-chip',
        label: safeActor,
        dataAttrs: `data-actor="${encodeURIComponent(a)}"`
      });
    })
    .join('');

  // Render HD badge indicator if present in titles/tags
  const isHD = safeOriginalTitle.includes('hd') || (post.tags && post.tags.some(t => String(t).toLowerCase() === 'hd'));
  const hdBadge = isHD ? `<span class="card-hd">HD</span>` : '';
  
  // Format Duration indicator
  const durationBadge = safeDuration ? `<span class="card-duration">${safeDuration}</span>` : '';

  // Format Studio link (skip crawl link on thin 'Other' bucket to match Worker noindex rule)
  const canonicalStudio = resolveStudioAlias(post.studio || '');
  const studioMarkup = (safeStudio && canonicalStudio !== 'Other')
    ? `<a href="/${lang}/studio?name=${encodeURIComponent(canonicalStudio)}" class="card-studio" data-studio="${encodeURIComponent(canonicalStudio)}">${safeStudio}</a>`
    : `<span class="card-studio text-muted" data-studio="Other">${safeStudio || i18n.t('unknown_studio')}</span>`;

  // Format views
  const viewsCount = post.views ? parseInt(post.views, 10) : 0;
  const viewsFormatted = viewsCount.toLocaleString(i18n.getLang());

  // Staggered animation delay: cascades cards sequentially at 45ms offsets
  const animationStyle = `style="animation-delay: calc(${index % 24} * 45ms);"`;

  // Sanitize and clean up ampersands inside embed URLs
  const rawEmbedUrl = (post.embed_url || '').replace(/&#038;/g, '&').replace(/&amp;/g, '&');
  const safeEmbedUrl = ui.escapeHTML(rawEmbedUrl);

  // Optimize image loading: first desktop row (4 cards) loads eagerly with synchronous decode to avoid blank frames
  const loadingStrategy = index < 4 ? 'eager' : 'lazy';
  const fetchPriority = index === 0 ? 'fetchpriority="high"' : '';

  return `
    <article class="video-card fadeInUp" data-id="${safeId}" data-code="${safeCode}" data-title="${safeTitle}" data-en-slug="${ui.escapeHTML(post.en_slug || post.localized_slugs?.en || post.slug || '')}" data-embed-url="${safeEmbedUrl}" ${animationStyle}>
      <a href="${safeWatchHref}" class="card-watch-link card-thumb-link" aria-label="${safeTitle}">
        <div class="card-thumb">
          <img
            src="${safeThumbnail || SVG_FALLBACK_THUMB}"
            ${safeProxyThumbnail && safeProxyThumbnail !== safeThumbnail ? `data-proxy-src="${safeProxyThumbnail}"` : ''}
            alt="${safeTitle}"
            loading="${loadingStrategy}"
            ${fetchPriority}
            decoding="auto"
            referrerpolicy="no-referrer"
            width="320"
            height="180"
            onerror="window.__missavThumbErr?window.__missavThumbErr(this,'${SVG_FALLBACK_THUMB}'):(this.onerror=null,this.src='${SVG_FALLBACK_THUMB}');"
          >
          ${uncensoredBadge}
          ${durationBadge}
          ${hdBadge}
          <div class="card-hover-overlay">▶ ${i18n.t('play_video')}</div>
        </div>
      </a>
      <div class="card-info">
        <h3 class="card-title" title="${safeTitle}" data-original-title="${ui.escapeHTML(originalTitle)}"><a href="${safeWatchHref}" class="card-watch-link card-title-link">${safeTitle}</a></h3>
        <div class="card-meta">
          ${studioMarkup}
          <span class="card-dot">•</span>
          <span class="card-views">${viewsFormatted} ${i18n.t('views')}</span>
        </div>
        <div class="card-actors">
          ${actorsMarkup}
        </div>
        <div class="card-code">${safeCode}</div>
      </div>
    </article>
  `;
}

/**
 * Initializes the homepage feed listing
 * @param {Object} [filters] - Route filter overrides (e.g. category parsed from relative routing paths)
 */
export async function init(filters = {}) {
  const myEpoch = ++feedEpoch;
  activeFetchToken++;
  resetInfiniteObserver();

  // Reset local page cycle memory states
  currentPage = 1;
  totalPages = 1;
  isLoading = false;
  hasMore = true;
  usedPages = new Set();
  seenCodes = new Set();
  seenTitles = new Set();
  totalRenderedVideos = 0;
  preservedSsrFeedHtml = '';
  preservedSsrEditorialHtml = '';
  currentFilters = {
    per_page: 24,
    orderby: 'date',
    order: 'DESC',
    ...filters
  };

  // Enable random mode only on the unfiltered homepage (no actor/studio/category/tag/search)
  const hasSpecificFilter = filters.actor || filters.studio || filters.category || filters.tag || filters.search;
  randomMode = !hasSpecificFilter && !filters.orderby;

  // 1. Prepare Base Feed layout templates
  const mainApp = document.getElementById('app-content');
  if (!mainApp) return;

  const ssrSnap = typeof window !== 'undefined' && typeof window.missavJGetSsrSnapshot === 'function'
    ? window.missavJGetSsrSnapshot()
    : null;
  const ssrFallbackEl = typeof mainApp.querySelector === 'function' ? mainApp.querySelector('.seo-fallback') : null;
  preservedSsrFeedHtml = isCrawlerUserAgent() ? (ssrSnap?.fullHtml || (ssrFallbackEl ? ssrFallbackEl.outerHTML : '')) : '';
  preservedSsrEditorialHtml = isCrawlerUserAgent() ? (ssrSnap?.editorialHtml || '') : '';

  // Load curated taxonomy sets for filtered/hub views without adding delay to unfiltered Home
  if (hasSpecificFilter && typeof loadIndexableTaxonomies === 'function') {
    await loadIndexableTaxonomies();
    if (myEpoch !== feedEpoch) return;
  }

  // Build Taxonomy banner layouts dynamically if specialized filters are engaged
  let taxonomyBannerHtml = '';
  if (currentFilters.actor) {
    const actorName = ui.escapeHTML(currentFilters.actor);
    taxonomyBannerHtml = `
      <div class="taxonomy-banner fadeInUp" style="animation-delay: 50ms;">
        <div class="banner-icon">🎭</div>
        <div class="banner-content">
          <span class="banner-label">${i18n.t('banner_actor_label')}</span>
          <h1 class="banner-title">${actorName}</h1>
          <p class="banner-desc">${i18n.t('banner_actor_desc', { name: actorName })}</p>
        </div>
        <button class="banner-close" onclick="window.missavJNavigate('/')" title="Clear Filter">✕</button>
      </div>
    `;
  } else if (currentFilters.studio) {
    const studioName = ui.escapeHTML(currentFilters.studio);
    const hub = getHubContent('studio', currentFilters.studio);
    let hubGuideHtml = '';
    if (hub) {
      const p = hub.paragraphs.map(text => `<p style="margin: 6px 0; line-height: 1.5; color: var(--text-secondary, #ccc); font-size: 0.88rem;">${ui.escapeHTML(text)}</p>`).join('');
      const tags = (hub.relatedTags || []).map(t => {
        const lang = i18n.getLang() || 'en';
        const canonicalTag = resolveCategoryAlias(t) || t;
        if (isIndexableTaxonomy('category', canonicalTag, lang)) {
          return `<a href="/${lang}/category?name=${encodeURIComponent(canonicalTag)}" style="display: inline-block; margin: 2px 4px; padding: 2px 8px; background: rgba(255,255,255,0.06); color: var(--color-accent, #ff527b); border-radius: 4px; font-size: 0.8rem; text-decoration: none;">${ui.escapeHTML(canonicalTag)}</a>`;
        }
        return `<span style="display: inline-block; margin: 2px 4px; padding: 2px 8px; background: rgba(255,255,255,0.04); color: var(--text-secondary, #bbb); border-radius: 4px; font-size: 0.8rem;">${ui.escapeHTML(t)}</span>`;
      }).join('');
      hubGuideHtml = `
        <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.08); width: 100%;">
          <h3 style="font-size: 0.95rem; font-weight: 700; color: #fff; margin-bottom: 4px;">${ui.escapeHTML(hub.title)}</h3>
          ${p}
          ${tags ? `<div style="margin-top: 8px; font-size: 0.8rem;"><strong style="color: #fff;">${i18n.t('related_tags') || 'Related'}:</strong> ${tags}</div>` : ''}
        </div>
      `;
    }
    taxonomyBannerHtml = `
      <div class="taxonomy-banner fadeInUp" style="animation-delay: 50ms; display: flex; flex-direction: column; align-items: flex-start;">
        <div style="display: flex; align-items: center; gap: 12px; width: 100%;">
          <div class="banner-icon">🎬</div>
          <div class="banner-content">
            <span class="banner-label">${i18n.t('banner_studio_label')}</span>
            <h1 class="banner-title">${studioName}</h1>
            <p class="banner-desc">${i18n.t('banner_studio_desc', { name: studioName })}</p>
          </div>
          <button class="banner-close" onclick="window.missavJNavigate('/')" title="Clear Filter">✕</button>
        </div>
        ${hubGuideHtml}
      </div>
    `;
  } else if (currentFilters.tag) {
    const tagName = ui.escapeHTML(currentFilters.tag);
    taxonomyBannerHtml = `
      <div class="taxonomy-banner fadeInUp" style="animation-delay: 50ms;">
        <div class="banner-icon">🏷️</div>
        <div class="banner-content">
          <span class="banner-label">${i18n.t('banner_tag_label')}</span>
          <h1 class="banner-title">${tagName}</h1>
          <p class="banner-desc">${i18n.t('banner_tag_desc', { name: tagName })}</p>
        </div>
        <button class="banner-close" onclick="window.missavJNavigate('/')" title="Clear Filter">✕</button>
      </div>
    `;
  } else if (currentFilters.category) {
    const catName = ui.escapeHTML(currentFilters.category);
    const dictKey = `category_${catName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    const displayName = i18n.t(dictKey) || catName;
    const hub = getHubContent('category', currentFilters.category);
    let hubGuideHtml = '';
    if (hub) {
      const p = hub.paragraphs.map(text => `<p style="margin: 6px 0; line-height: 1.5; color: var(--text-secondary, #ccc); font-size: 0.88rem;">${ui.escapeHTML(text)}</p>`).join('');
      const tags = (hub.relatedTags || []).map(t => {
        const lang = i18n.getLang() || 'en';
        const canonicalTag = resolveCategoryAlias(t) || t;
        if (isIndexableTaxonomy('category', canonicalTag, lang)) {
          return `<a href="/${lang}/category?name=${encodeURIComponent(canonicalTag)}" style="display: inline-block; margin: 2px 4px; padding: 2px 8px; background: rgba(255,255,255,0.06); color: var(--color-accent, #ff527b); border-radius: 4px; font-size: 0.8rem; text-decoration: none;">${ui.escapeHTML(canonicalTag)}</a>`;
        }
        return `<span style="display: inline-block; margin: 2px 4px; padding: 2px 8px; background: rgba(255,255,255,0.04); color: var(--text-secondary, #bbb); border-radius: 4px; font-size: 0.8rem;">${ui.escapeHTML(t)}</span>`;
      }).join('');
      hubGuideHtml = `
        <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.08); width: 100%;">
          <h3 style="font-size: 0.95rem; font-weight: 700; color: #fff; margin-bottom: 4px;">${ui.escapeHTML(hub.title)}</h3>
          ${p}
          ${tags ? `<div style="margin-top: 8px; font-size: 0.8rem;"><strong style="color: #fff;">${i18n.t('related_tags') || 'Related'}:</strong> ${tags}</div>` : ''}
        </div>
      `;
    }
    
    // Render taxonomy banners if special category OR has hub editorial guide
    const isSpecialCategory = ['Uncensored', 'Amateur', 'Subtitled', 'Creampie', 'Cosplay', 'Mosaic', 'POV'].indexOf(catName) === -1;
    if (isSpecialCategory || hub) {
      taxonomyBannerHtml = `
        <div class="taxonomy-banner fadeInUp" style="animation-delay: 50ms; display: flex; flex-direction: column; align-items: flex-start;">
          <div style="display: flex; align-items: center; gap: 12px; width: 100%;">
            <div class="banner-icon">📁</div>
            <div class="banner-content">
              <span class="banner-label">${i18n.t('banner_category_label')}</span>
              <h1 class="banner-title">${displayName}</h1>
              <p class="banner-desc">${i18n.t('banner_category_desc', { name: displayName })}</p>
            </div>
            <button class="banner-close" onclick="window.missavJNavigate('/')" title="Clear Filter">✕</button>
          </div>
          ${hubGuideHtml}
        </div>
      `;
    }
  }

  let feedHeaderHtml = '';
  if (!taxonomyBannerHtml) {
    let pageHeading = i18n.t('home_feed_h1') || 'MISSAV-J — Free HD JAV Streaming';
    if (currentFilters.category) {
      const catKey = `category_${String(currentFilters.category).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      pageHeading = i18n.t(catKey) || currentFilters.category;
    } else if (currentFilters.orderby === 'views') {
      pageHeading = i18n.t('nav_trending') || 'Trending Videos';
    } else if (currentFilters.orderby === 'date' && !randomMode) {
      pageHeading = i18n.t('nav_recent') || 'Recent Videos';
    }
    feedHeaderHtml = `
      <div class="feed-page-header">
        <h1 class="feed-page-h1">${ui.escapeHTML(pageHeading)}</h1>
      </div>
    `;
  }

  const activeLang = i18n.getLang() || 'en';
  const homeHubFooterHtml = randomMode ? buildClientHomeHubLinksHtml(activeLang) : '';

  mainApp.innerHTML = `
    <!-- Sticky Horizontal Filter Bar Container -->
    <div id="filter-bar-container" class="filter-bar-container"></div>
    
    <!-- Dynamic Taxonomy Banner or Feed Page H1 -->
    ${taxonomyBannerHtml || feedHeaderHtml}
    
    <!-- Info bar & total video count tracking -->
    <div class="feed-info-bar">
      <div class="video-total-count" id="video-total-count">${i18n.t('loading_videos_count')}</div>
      <div class="page-track" id="page-track">${i18n.t('page_format', { current: 1, total: 1 })}</div>
    </div>
    
    <!-- Main Video Grid container -->
    <div class="video-grid" id="video-grid"></div>

    <!-- Infinite Scroll Sentinel & Loading indicator -->
    <div id="infinite-loader" class="infinite-loader hidden">
      <div class="spinner"></div>
      <span>${i18n.t('loading_more_videos')}</span>
    </div>
    <div id="scroll-sentinel" class="scroll-sentinel"></div>
    ${preservedSsrEditorialHtml ? `<div id="ssr-preserved-editorial" class="ssr-preserved-editorial">${preservedSsrEditorialHtml}</div>` : ''}
    ${homeHubFooterHtml}
  `;

  // 2. Render initial page skeletal loaders matching grid aspect ratio
  const grid = document.getElementById('video-grid');
  ui.showSkeletonsInElement(grid, 8, 'grid');

  // 3. Mount homepage horizontal filter bar orchestration states
  filter.init(document.getElementById('filter-bar-container'), currentFilters, updateFeedFilters);

  // 4. Fire initial listings fetch
  await fetchAndRenderFeed(true, myEpoch);
  if (myEpoch !== feedEpoch) return;

  // 5. Setup IntersectionObserver configurations only for the still-active feed epoch
  setupInfiniteScroll(myEpoch);
  
  // 6. Connect delegators for grid actions
  bindGridClicks(grid);

  // 7. Mount hover listeners for dynamic Picture-in-Picture previews
  bindHoverPreviews(grid);
}

const STUDIO_ALIASES = {
  's1 no.1 style': 'S1',
  'soft on demand': 'SOD',
  'sod create': 'SOD',
  'idea pocket': 'IdeaPocket',
  'moodyz': "Moody's",
  'prestige': 'PRESTIGE',
  'kawaii*': 'kawaii',
  'unknown studio': 'Other'
};

export function resolveStudioAlias(name) {
  if (!name) return name;
  const trimmed = String(name).trim();
  return STUDIO_ALIASES[trimmed.toLowerCase()] || trimmed;
}

function slugifyTaxonomyParam(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function renderUniqueFeedBatch(posts) {
  const uniquePosts = posts.filter(p => {
    const code = (p.code || '').trim().toUpperCase();
    if (code && seenCodes.has(code)) return false;
    const title = (p.title || '').trim().toLowerCase();
    if (title && seenTitles.has(title)) return false;
    if (code) seenCodes.add(code);
    if (title) seenTitles.add(title);
    return true;
  });

  let cardsHtml = '';
  uniquePosts.forEach((post, idx) => {
    totalRenderedVideos++;
    cardsHtml += renderVideoCard(post, idx);
  });
  return cardsHtml;
}

function syncFeedRobotsMeta(data, filters) {
  const pageNum = parseInt(new URLSearchParams(window.location.search).get('page') || '1', 10);
  const lang = i18n.getLang() || 'en';
  const totalCount = Number(data?.total || 0);
  const minRequired = filters.actor ? TAXONOMY_MIN_INDEXABLE_ACTOR_VIDEOS : TAXONOMY_MIN_INDEXABLE_VIDEOS;
  const isThinTaxonomy = (
    Boolean(filters.actor) ||
    Boolean(filters.tag) ||
    Boolean(filters.category) ||
    Boolean(filters.studio)
  ) && totalCount > 0 && totalCount < minRequired;
  const isNonCuratedActor = Boolean(filters.actor) && hasLoadedTaxonomySet('actor') && !isIndexableTaxonomy('actor', filters.actor, lang);
  const isNonCuratedCategory = Boolean(filters.category) && (
    (lang !== 'en' && isEnglishSpecificCategory(filters.category)) ||
    (hasLoadedTaxonomySet('category') && !isIndexableTaxonomy('category', filters.category, lang))
  );
  const isNonCuratedTag = Boolean(filters.tag) && (
    (lang !== 'en' && isEnglishSpecificCategory(filters.tag)) ||
    (hasLoadedTaxonomySet('tag') && !isIndexableTaxonomy('tag', filters.tag, lang))
  );
  const isNonIndexable = lang !== 'en' ||
    pageNum > 1 ||
    Boolean(filters.search) ||
    Boolean(filters.tag) ||
    filters.studio === 'Other' ||
    isThinTaxonomy ||
    isNonCuratedActor ||
    isNonCuratedCategory ||
    isNonCuratedTag;
  ui.setRobotsMeta(isNonIndexable);
}

/**
 * Fetch and render listings from API endpoints
 * @param {boolean} isInitial - Overwrites existing grid list markup if true
 */
async function fetchAndRenderFeed(isInitial = false, expectedEpoch = feedEpoch) {
  if (expectedEpoch !== feedEpoch) return;
  const myFetchToken = ++activeFetchToken;
  isLoading = true;
  
  try {
    // Smart Pool with Session Rotation: pada load pertama di Random Mode,
    // pilih halaman dari pool 1–20 yang belum ditampilkan di sesi ini.
    // → 20 halaman × 24 video = 480 video unik dalam rotasi.
    // → sessionStorage memastikan tiap refresh/tab baru dapat konten berbeda.
    // → Semua 20 halaman ter-cache Cloudflare Edge setelah warmup awal.
    let fetchPage = currentPage;
    if (randomMode && isInitial) {
      fetchPage = pickSessionRotatedPage();
      currentPage = fetchPage;
    }
    usedPages.add(fetchPage);

    if (currentFilters.studio) {
      currentFilters.studio = resolveStudioAlias(currentFilters.studio);
    }

    const requestedFilters = { ...currentFilters };
    const requestedPage = fetchPage;
    const isStale = () => (
      expectedEpoch !== feedEpoch ||
      myFetchToken !== activeFetchToken ||
      JSON.stringify(requestedFilters) !== JSON.stringify(currentFilters) ||
      currentPage !== requestedPage
    );
    
    const [data] = await Promise.all([
      api.getPosts({ page: fetchPage, ...currentFilters }),
      loadIndexableTaxonomies()
    ]);
    
    // Race condition protection: if epoch, fetch token, filters, or page changed while fetching, abort render
    if (isStale()) {
      console.warn('[Feed] Stale request aborted (Epoch, Filters or Page changed)');
      return;
    }

    const grid = document.getElementById('video-grid');
    if (!grid) return;

    // Shuffle results client-side in random mode for a fresh feel
    if (randomMode && data.posts.length > 1) {
      shuffleArray(data.posts);
    }

    const totalCountEl = document.getElementById('video-total-count');
    const pageTrackEl = document.getElementById('page-track');

    totalPages = data.totalPages;
    hasMore = currentPage < totalPages;

    // Render total listings count tracks in UI
    if (totalCountEl) {
      totalCountEl.textContent = i18n.t('video_available', { total: data.total.toLocaleString(i18n.getLang()) });
    }
    
    // Update pages tracking index
    if (pageTrackEl) {
      pageTrackEl.textContent = i18n.t('page_format', { current: currentPage, total: totalPages });
    }

    if (data.posts.length === 0 && isInitial) {
      let retryData = null;
      let retryLabel = '';

      // Smart Name-Swap Retry for actor Japanese/Western word order
      if (currentFilters.actor) {
        const nameParts = currentFilters.actor.trim().split(/\s+/);
        if (nameParts.length >= 2) {
          const swappedName = nameParts.reverse().join(' ');
          console.log(`[Feed] Actor "${currentFilters.actor}" returned 0 results, retrying with swapped name: "${swappedName}"`);
          const candidate = await api.getPosts({ page: currentPage, ...currentFilters, actor: swappedName });
          if (isStale()) return;
          if (candidate.posts.length > 0) {
            currentFilters.actor = swappedName;
            retryData = candidate;
            retryLabel = swappedName;
          }
        }
      }

      // Slugified Tag Retry: upstream WordPress tag filter expects lowercase hyphenated slugs
      if (!retryData && currentFilters.tag) {
        const tagSlug = slugifyTaxonomyParam(currentFilters.tag);
        if (tagSlug && tagSlug !== currentFilters.tag) {
          const candidate = await api.getPosts({ page: currentPage, ...currentFilters, tag: tagSlug });
          if (isStale()) return;
          if (candidate.posts.length > 0) {
            currentFilters.tag = tagSlug;
            retryData = candidate;
            retryLabel = currentFilters.tag;
          }
        }
      }

      if (retryData && retryData.posts.length > 0) {
        totalPages = retryData.totalPages;
        hasMore = currentPage < totalPages;
        const bannerTitle = document.querySelector('.taxonomy-banner .banner-title');
        if (bannerTitle && retryLabel) bannerTitle.textContent = retryLabel;
        if (totalCountEl) {
          totalCountEl.textContent = i18n.t('video_available', { total: retryData.total.toLocaleString(i18n.getLang()) });
        }
        if (pageTrackEl) {
          pageTrackEl.textContent = i18n.t('page_format', { current: currentPage, total: totalPages });
        }
        syncFeedRobotsMeta(retryData, currentFilters);
        grid.innerHTML = renderUniqueFeedBatch(retryData.posts);
        return;
      }

      const querySearch = currentFilters.search || '';
      ui.showEmpty(querySearch, grid);
      hasMore = false;
      return;
    }

    if (isInitial) {
      syncFeedRobotsMeta(data, currentFilters);
    }

    const cardsHtml = renderUniqueFeedBatch(data.posts);

    if (isInitial) {
      grid.innerHTML = cardsHtml;
    } else {
      grid.querySelectorAll('.skeleton-card, .skeleton-card-row').forEach(el => el.remove());
      grid.insertAdjacentHTML('beforeend', cardsHtml);
    }

  } catch (error) {
    console.error('Fetch Feed Error:', error);
    if (expectedEpoch !== feedEpoch || myFetchToken !== activeFetchToken) return;
    const grid = document.getElementById('video-grid');
    if (!grid) return;
    if (isInitial) {
      hasMore = false;
      const mainAppEl = document.getElementById('app-content');
      if (isCrawlerUserAgent() && preservedSsrFeedHtml && mainAppEl) {
        mainAppEl.innerHTML = preservedSsrFeedHtml;
        return;
      }
      const maintTitle = i18n.t('maintenance_title') || 'Server Maintenance';
      const maintDesc = i18n.t('maintenance_desc') || 'We are currently upgrading our core video servers to provide you with a faster and better experience.<br>Please check back again in a few hours.';
      const maintBtn = i18n.t('maintenance_btn') || 'Refresh Page';
      const maintAltBtn1 = i18n.t('maintenance_alt_btn_1') || 'Watch on Alternative 1';
      const maintAltBtn2 = i18n.t('maintenance_alt_btn_2') || 'Watch on Alternative 2';
      const maintAltBtn3 = i18n.t('maintenance_alt_btn_3') || 'Watch on Alternative 3';

      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 4rem 1rem; text-align: center;">
          <img src="/assets/logo_maintenance.webp" alt="Maintenance" style="max-width: 150px; margin-bottom: 1.5rem; opacity: 0.9;">
          <h3 style="margin-bottom: 0.5rem; font-size: 1.5rem; font-weight: 600;">${maintTitle}</h3>
          <p style="color: var(--text-muted); margin-bottom: 2rem; font-size: 0.95rem; line-height: 1.6; max-width: 500px; margin-left: auto; margin-right: auto;">
            ${maintDesc}
          </p>
          <div style="display: flex; flex-direction: column; gap: 0.85rem; align-items: center; width: 100%; max-width: 600px; margin: 0 auto;">
            <button onclick="window.location.reload()" class="btn-primary" style="padding: 0.75rem 2rem; border-radius: 8px; background: var(--accent); color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 500; letter-spacing: 0.5px; transition: opacity 0.2s;">🔄 ${maintBtn}</button>
            <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; justify-content: center; width: 100%; margin-top: 0.5rem;">
              <a href="https://nicevx.com/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #10b981; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(16, 185, 129, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn1}</a>
              <a href="https://www.lusthub.web.id/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #059669; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(5, 150, 105, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn2}</a>
              <a href="https://www.lusthub.my.id/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #047857; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(4, 120, 87, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn3}</a>
            </div>
          </div>
        </div>
      `;
    } else {
      // [FIX P-4] Di randomMode, currentPage dipilih secara acak bukan berurutan.
      // Melakukan currentPage-- akan menyebabkan inkonsistensi state.
      // Yang benar: kembalikan page yang gagal ke pool usedPages agar bisa dicoba lagi.
      if (randomMode) {
        usedPages.delete(currentPage);
      } else {
        currentPage--;
      }
    }
  } finally {
    if (expectedEpoch === feedEpoch && myFetchToken === activeFetchToken) {
      isLoading = false;
    }
  }
}

/**
 * Attaches IntersectionObserver handlers pointing to scroll-sentinels below the grid
 */
function setupInfiniteScroll(expectedEpoch = feedEpoch) {
  resetInfiniteObserver();
  const sentinel = document.getElementById('scroll-sentinel');
  const loader = document.getElementById('infinite-loader');
  if (!sentinel) return;

  intersectionObserver = new IntersectionObserver(async (entries) => {
    if (expectedEpoch !== feedEpoch) return;
    if (entries[0].isIntersecting && !isLoading && hasMore) {
      if (loader) loader.classList.remove('hidden');
      
      if (randomMode) {
        // Infinite scroll: ambil halaman acak berikutnya dari pool 1–RANDOM_POOL_SIZE
        // yang belum pernah ditampilkan dalam sesi scroll ini (usedPages).
        // Batas RANDOM_POOL_SIZE menjaga agar semua halaman dalam jangkauan cache.
        const availablePages = [];
        for (let p = 1; p <= RANDOM_POOL_SIZE; p++) {
          if (!usedPages.has(p)) availablePages.push(p);
        }
        if (availablePages.length === 0) {
          // Semua 20 halaman sudah ditampilkan dalam sesi scroll ini → selesai
          hasMore = false;
          if (loader) loader.classList.add('hidden');
          return;
        }
        currentPage = availablePages[Math.floor(Math.random() * availablePages.length)];
      } else {
        currentPage++;
      }
      await fetchAndRenderFeed(false, expectedEpoch);
      
      if (expectedEpoch === feedEpoch && loader) loader.classList.add('hidden');
    }
  }, {
    rootMargin: '300px'
  });

  intersectionObserver.observe(sentinel);
}

/**
 * Filter updates handler invoked by the horizontal filter bar engine
 */
async function updateFeedFilters(updatedFilters) {
  const myEpoch = ++feedEpoch;
  activeFetchToken++;
  resetInfiniteObserver();
  isLoading = false;

  currentFilters = { ...currentFilters, ...updatedFilters };
  currentPage = 1;
  hasMore = true;
  // Disable random mode when user explicitly changes sort/filter — they want a specific order
  randomMode = false;
  usedPages = new Set();
  seenCodes = new Set();
  seenTitles = new Set();
  totalRenderedVideos = 0;

  const grid = document.getElementById('video-grid');
  if (grid) {
    ui.showSkeletonsInElement(grid, 8, 'grid');
  }

  await fetchAndRenderFeed(true, myEpoch);
  if (myEpoch === feedEpoch) {
    setupInfiniteScroll(myEpoch);
  }
}

/**
 * Attaches click event delegations to video card grids
 */
function bindGridClicks(grid) {
  if (!grid) return;

  grid.addEventListener('click', (e) => {
    const isModifiedClick = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;

    const actorChip = e.target.closest('.actor-chip');
    if (actorChip) {
      if (isModifiedClick && actorChip.tagName === 'A') return;
      if (actorChip.tagName === 'A') e.preventDefault();
      const actorName = decodeURIComponent(actorChip.dataset.actor);
      window.missavJNavigate(`/actor?name=${encodeURIComponent(actorName)}`);
      return;
    }

    const studioName = e.target.closest('.card-studio');
    if (studioName) {
      if (isModifiedClick && studioName.tagName === 'A') return;
      if (studioName.tagName === 'A') e.preventDefault();
      const studio = decodeURIComponent(studioName.dataset.studio);
      window.missavJNavigate(`/studio?name=${encodeURIComponent(studio)}`);
      return;
    }

    const card = e.target.closest('.video-card');
    if (card && !card.classList.contains('skeleton-card')) {
      const watchAnchor = e.target.closest('a.card-watch-link');
      if (watchAnchor && isModifiedClick) return;
      if (watchAnchor) e.preventDefault();
      const postId = card.dataset.id;
      const code = card.dataset.code || '';
      const title = card.dataset.title || '';
      const enSlug = card.dataset.enSlug || '';
      window.missavJNavigateToWatch(postId, code, title, enSlug);
    }
  });
}

// Hover live previews isolators variables
let activeHoverTimeout = null;
let activeCard = null;

/**
 * Clears active iframe previews and destroys dynamic DOM structures cleanly
 */
export function clearActivePreview() {
  if (activeHoverTimeout) {
    clearTimeout(activeHoverTimeout);
    activeHoverTimeout = null;
  }

  if (activeCard) {
    const thumb = activeCard.querySelector('.card-thumb');
    if (thumb) {
      const iframe = thumb.querySelector('.card-preview-iframe');
      if (iframe) iframe.remove();

      const loader = thumb.querySelector('.preview-loader');
      if (loader) loader.remove();
    }
    activeCard.classList.remove('hover-playing');
    activeCard = null;
  }
}

/**
 * Spawns dynamic iframe source triggers to execute muted visual playback on hovered cards
 */
function startLivePreview(card, embedUrl) {
  const thumb = card.querySelector('.card-thumb');
  if (!thumb) return;

  if (thumb.querySelector('.card-preview-iframe')) return;

  // Mount visual loader spinner
  const loader = document.createElement('div');
  loader.className = 'preview-loader';
  thumb.appendChild(loader);

  // Mount preview iframe elements
  const iframe = document.createElement('iframe');
  iframe.className = 'card-preview-iframe';
  
  // Inject autoplay and muted parameters to comply with standard browser media engagement bounds
  const previewUrl = embedUrl.includes('?') ? `${embedUrl}&autoplay=1&muted=1` : `${embedUrl}?autoplay=1&muted=1`;
  iframe.src = previewUrl;
  iframe.allow = 'autoplay; encrypted-media';
  iframe.setAttribute('scrolling', 'no');
  iframe.setAttribute('frameborder', '0');

  // Trigger loading complete transits
  iframe.addEventListener('load', () => {
    if (loader) loader.remove();
    iframe.classList.add('loaded');
    card.classList.add('hover-playing');
  });

  thumb.appendChild(iframe);
}

export function bindHoverPreviews(grid) {
  // Disabled as per user request to remove live video playback preview on hover
  return;
}

export default { init, renderVideoCard, bindHoverPreviews, clearActivePreview };

