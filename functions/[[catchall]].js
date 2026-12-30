/**
 * MISSAV-J — SPA Catchall Router & SEO Tag Injector (Cloudflare)
 * 
 * OPTIMIZED: Menghilangkan loopback request ke /api/posts.
 * Sekarang fetch langsung ke server.apijav.com & Supabase
 * untuk menghemat 1 Worker request per halaman watch.
 */

const TARGET_BASE = 'https://server.apijav.com/wp-json/myvideo/v1';
const VALID_LANGS = ['zh-TW', 'zh-CN', 'en', 'ja', 'ko', 'ms', 'th', 'de', 'fr', 'vi', 'id', 'fil', 'pt'];

// Social preview crawlers do not execute the client-side metadata updater. They
// must receive complete, stable metadata in the first HTML response.
const SOCIAL_CRAWLER_REGEX = /Twitterbot|facebookexternalhit|Facebot|LinkedInBot|TelegramBot|Discordbot|Slackbot|WhatsApp/i;
const SEARCH_CRAWLER_REGEX = /Googlebot|Google-InspectionTool|GoogleOther|AdsBot-Google|Mediapartners-Google|Storebot-Google|Google-Read-Aloud|APIs-Google|bingbot|BingPreview|adidxbot|MicrosoftPreview|msnbot|msnbot-media|BingLocalSearch|Slurp|DuckDuckBot|Baiduspider|YandexBot|YandexMobileBot|YandexVideo|YandexImages|YandexAccessibilityBot|YandexRenderResourcesBot|YandexWebmaster|Sogou|Exabot|ia_archiver|Applebot|GPTBot|OAI-SearchBot|ChatGPT-User|PerplexityBot|Perplexity-User|ClaudeBot|Claude-SearchBot|Claude-User|anthropic-ai|cohere-ai|MistralAI-User|Meta-ExternalAgent/i;
const COMMERCIAL_CRAWLER_REGEX = /AhrefsBot|SemrushBot|MJ12bot|DotBot|DataForSeoBot|PetalBot|BLEXBot|ZoominfoBot|MegaIndex|Bytespider|Amazonbot|Barkrowler|MauiBot|SeznamBot|CriteoBot/i;
const TRACKING_PARAM_REGEX = /^(?:ref|utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|_ga|cb)$/i;
const SSR_CACHE_VERSION = 'v2.8.117';
const ENRICHED_SHARD_SIZE = 10000;
const ENRICHED_BUCKET_CACHE = new Map();
let CACHED_DUPLICATE_CANONICAL_MAP = null;
let CACHED_HUB_GUIDES = null;
let IN_MEMORY_INDEX_HTML = null;

const EDITION_LOCALIZED_LABELS = {
  en: { 'uncensored-leak': 'Uncensored Leak', 'english-subtitle': 'English Subtitle', 'chinese-subtitle': 'Chinese Subtitle', uncensored: 'Uncensored' },
  id: { 'uncensored-leak': 'Bocoran Tanpa Sensor', 'english-subtitle': 'Subtitle Inggris', 'chinese-subtitle': 'Subtitle Mandarin', uncensored: 'Tanpa Sensor' },
  'zh-TW': { 'uncensored-leak': '無碼流出', 'english-subtitle': '英文字幕', 'chinese-subtitle': '中文字幕', uncensored: '無碼版' },
  'zh-CN': { 'uncensored-leak': '无码流出', 'english-subtitle': '英文字幕', 'chinese-subtitle': '中文字幕', uncensored: '无码版' },
  ja: { 'uncensored-leak': '無修正リーク', 'english-subtitle': '英語字幕', 'chinese-subtitle': '中国語字幕', uncensored: '無修正' },
  ko: { 'uncensored-leak': '무수정 유출', 'english-subtitle': '영어 자막', 'chinese-subtitle': '중국어 자막', uncensored: '무수정' },
  ms: { 'uncensored-leak': 'Bocor Tanpa Penapis', 'english-subtitle': 'Sarikata Inggeris', 'chinese-subtitle': 'Sarikata Cina', uncensored: 'Tanpa Penapis' },
  th: { 'uncensored-leak': 'หลุดไม่เซ็นเซอร์', 'english-subtitle': 'ซับอังกฤษ', 'chinese-subtitle': 'ซับจีน', uncensored: 'ไม่เซ็นเซอร์' },
  de: { 'uncensored-leak': 'Unzensierter Leak', 'english-subtitle': 'Englische Untertitel', 'chinese-subtitle': 'Chinesische Untertitel', uncensored: 'Unzensiert' },
  fr: { 'uncensored-leak': 'Fuite non censurée', 'english-subtitle': 'Sous-titres anglais', 'chinese-subtitle': 'Sous-titres chinois', uncensored: 'Non censuré' },
  vi: { 'uncensored-leak': 'Không che rò rỉ', 'english-subtitle': 'Phụ đề tiếng Anh', 'chinese-subtitle': 'Phụ đề tiếng Trung', uncensored: 'Không che' },
  fil: { 'uncensored-leak': 'Uncensored Leak', 'english-subtitle': 'English Subtitle', 'chinese-subtitle': 'Chinese Subtitle', uncensored: 'Uncensored' },
  pt: { 'uncensored-leak': 'Vazamento Sem Censura', 'english-subtitle': 'Legenda em Inglês', 'chinese-subtitle': 'Legenda em Chinês', uncensored: 'Sem Censura' }
};

const EDITION_SUFFIX_DEFS = [
  { key: 'uncensored-leak', suffixRegex: /-uncensored-leak$/i, titleRegex: /uncensored[\s-]*leak|無修正リーク|無碼流出|无码流出|bocoran tanpa sensor/i },
  { key: 'english-subtitle', suffixRegex: /-(?:english-subtitle|eng-sub)$/i, titleRegex: /english[\s-]*sub(?:title)?s?|英語字幕|영어\s*자막|英文字幕|subtitle\s*inggris/i },
  { key: 'chinese-subtitle', suffixRegex: /-(?:chinese-subtitle|chinese-sub|chinesesub)$/i, titleRegex: /chinese[\s-]*sub(?:title)?s?|中国語字幕|중국어\s*자막|中文字幕|subtitle\s*mandarin/i },
  { key: 'uncensored', suffixRegex: /-uncensored$/i, titleRegex: /\buncensored\b|無修正|無碼|无码|tanpa\s*sensor/i }
];

function extractCodeAndEdition(codeValue) {
  const rawCode = String(codeValue ?? '').trim();
  if (!rawCode) {
    return { rawCode: '', baseCode: '', editionKey: 'standard' };
  }
  for (const def of EDITION_SUFFIX_DEFS) {
    if (def.suffixRegex.test(rawCode)) {
      return {
        rawCode,
        baseCode: rawCode.replace(def.suffixRegex, '').trim(),
        editionKey: def.key
      };
    }
  }
  return { rawCode, baseCode: rawCode, editionKey: 'standard' };
}

function getEditionLabel(editionKey, lang = 'en') {
  if (!editionKey || editionKey === 'standard') return '';
  const dict = EDITION_LOCALIZED_LABELS[lang] || EDITION_LOCALIZED_LABELS.en;
  return dict[editionKey] || EDITION_LOCALIZED_LABELS.en[editionKey] || '';
}

function titleHasEditionMarker(title, editionKey) {
  if (!title || !editionKey || editionKey === 'standard') return false;
  const def = EDITION_SUFFIX_DEFS.find(d => d.key === editionKey);
  return Boolean(def && def.titleRegex.test(title));
}

function formatWatchEditionTitle(title, editionKey, lang = 'en') {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle || !editionKey || editionKey === 'standard') return cleanTitle;
  const label = getEditionLabel(editionKey, lang);
  if (!label || titleHasEditionMarker(cleanTitle, editionKey)) return cleanTitle;
  return `${cleanTitle} (${label})`;
}

/**
 * Condenses overly long Watch <title> tags (>72 chars) into a concise SERP-friendly headline
 * preserving release code, opening title words, edition marker, and brand suffix,
 * while leaving titles <=72 chars untouched.
 */
function formatConciseWatchSeoTitle(fullTitle, { editionLabel = '', maxLength = 72 } = {}) {
  const raw = String(fullTitle || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.length <= maxLength) return raw;

  const brandMatch = raw.match(/(\s+[—-]\s+MISSAV-J)$/i);
  const brandSuffix = brandMatch ? brandMatch[1] : ' - MISSAV-J';
  let core = brandMatch ? raw.slice(0, raw.length - brandSuffix.length).trim() : raw;

  let reservedEdition = '';
  if (editionLabel) {
    const escapedEdition = editionLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const editionRegex = new RegExp(`\\s*\\(${escapedEdition}\\)$`, 'i');
    if (editionRegex.test(core)) {
      core = core.replace(editionRegex, '').trim();
      reservedEdition = ` (${editionLabel})`;
    }
  } else {
    // Auto-preserve trailing edition suffixes even when post.code was empty
    const autoEdMatch = core.match(/\s*\((Uncensored Leak|English Subtitle|Chinese Subtitle|Uncensored|Bocoran Tanpa Sensor|Subtitle Inggris|Subtitle Mandarin|Tanpa Sensor|無修正リーク|英語字幕|中国語字幕|無修正|無碼流出|英文字幕|中文字幕|無碼版|无码流出|无码版|무수정 유출|영어 자막|중국어 자막|무수정)\)$/i);
    if (autoEdMatch) {
      core = core.slice(0, autoEdMatch.index).trim();
      reservedEdition = ` (${autoEdMatch[1]})`;
    }
  }

  const maxCoreLen = maxLength - brandSuffix.length - reservedEdition.length;
  if (maxCoreLen < 12) return `${raw.slice(0, Math.max(1, maxLength - 1)).trim()}…`;
  if (core.length <= maxCoreLen) return `${core}${reservedEdition}${brandSuffix}`;

  let slice = core.slice(0, Math.max(8, maxCoreLen - 1));
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxCoreLen * 0.45)) {
    slice = slice.slice(0, lastSpace);
  }
  slice = slice.replace(/[\s\-–—,:;|/(\[]+$/g, '').trim();
  if (!slice) slice = core.slice(0, Math.max(8, maxCoreLen - 1)).trim();
  return `${slice}…${reservedEdition}${brandSuffix}`;
}

/**
 * Trims overly long non-enriched meta descriptions (>160 chars) cleanly on a
 * word boundary so search engines (Bing/Google) display complete summaries
 * without mid-word truncation while preserving leading release codes.
 */
function formatConciseMetaDesc(text, maxLength = 160) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.length <= maxLength) return raw;
  let slice = raw.slice(0, Math.max(24, maxLength - 1));
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLength * 0.55)) {
    slice = slice.slice(0, lastSpace);
  }
  slice = slice.replace(/[\s\-–—,:;|/(\[]+$/g, '').trim();
  if (!slice) slice = raw.slice(0, Math.max(24, maxLength - 1)).trim();
  return `${slice}…`;
}

// Match the canonical English slug emitted by generate_sitemap.js. Locale
// prefixes carry the language; a stable slug avoids 13 competing aliases.
function canonicalWatchPath(post, id) {
  const slugify = value => decodeBasicEntities(value)
    .toLowerCase().trim().replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '').replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  const code = slugify(post.code);
  let base = slugify(post.slug || post.title) || 'video';
  if (code && base !== code && !base.startsWith(`${code}-`)) base = `${code}-${base}`;
  base = base.slice(0, 100).replace(/-+$/g, '') || 'video';
  return `/watch/${encodeURIComponent(`${base}-${id}`)}`;
}

const GENERIC_SLUG_NUM_PREFIX_REGEX = /^(?:part|vol|ep|episode|top|no|day|year|years|age|best|hot|big|new|ch|ver|v|set)-\d+$/;
const RELEASE_CODE_DESCRIPTOR_REGEX = /(?:-(?:english-subtitle|uncensored-leak|uncensored|chinese-subtitle|chinesesub|subtitle|sub|leak|hd|4k))+$/i;

/**
 * Extracts a normalized release code prefix (e.g. "cemd-616", "fc2-3245350",
 * "h0930-ki180818") from a slug or post code so upstream ID reassignments can
 * be distinguished from same-video slug variants.
 */
function extractReleaseCodePrefix(value) {
  const normalized = decodeBasicEntities(value)
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!normalized) return '';

  const fc2Match = normalized.match(/^fc2-(?:ppv-)?(\d{4,8})(?=-|$)/);
  if (fc2Match) return `fc2-${fc2Match[1]}`;

  const numericCodeMatch = normalized.match(/^(\d{6}-\d{2,4})(?=-|$)/);
  if (numericCodeMatch) return numericCodeMatch[1];

  const compactDupMatch = normalized.match(/^([a-z]{1,6}\d{2,6})-\1(?=-|$)/);
  if (compactDupMatch) return compactDupMatch[1];

  const hyphenCodeMatch = normalized.match(/^((?:[a-z]+\d{0,4}|\d{1,2}[a-z]{2,6})-[a-z]{0,3}\d{2,8})(?=-|$)/);
  if (hyphenCodeMatch) {
    const candidate = hyphenCodeMatch[1].replace(RELEASE_CODE_DESCRIPTOR_REGEX, '');
    if (!GENERIC_SLUG_NUM_PREFIX_REGEX.test(candidate)) return candidate;
  }

  const compactCodeMatch = normalized.match(/^([a-z]{1,6}\d{2,6})(?=-|$)/);
  if (compactCodeMatch) return compactCodeMatch[1];

  return '';
}

/**
 * Returns true when an incoming watch slug explicitly carries a different
 * release code than the post currently assigned to that upstream ID.
 */
function isWatchCodeMismatch(rawSlug, id, postCode) {
  if (!rawSlug || !postCode) return false;
  let decodedSlug = String(rawSlug);
  try {
    decodedSlug = decodeURIComponent(decodedSlug);
  } catch {}
  const withoutId = decodedSlug.replace(new RegExp(`-${id}$`), '');
  if (!withoutId || withoutId === decodedSlug || /^\d+$/.test(withoutId) || withoutId === 'video') {
    return false;
  }
  const expectedCode = extractReleaseCodePrefix(postCode);
  const incomingCode = extractReleaseCodePrefix(withoutId);
  if (!expectedCode || !incomingCode) return false;
  if (expectedCode === incomingCode) return false;
  if (!expectedCode.includes('-') && incomingCode.startsWith(`${expectedCode}-`)) return false;
  return true;
}

function removeDefaultSeoNoscript(html) {
  // SSR replaces the generic homepage fallback with route-specific content.
  // Leaving the homepage noscript behind creates a second, conflicting H1.
  return html.replace(/<noscript>\s*<div[^>]*>\s*<h1>MISSAV-J[^<]*<\/h1>[\s\S]*?<\/div>\s*<\/noscript>/i, '');
}

const PARTNER_FOOTER_BY_LANG = {
  de: `<nav class="site-footer-partners" id="site-footer-partners" aria-label="Partner 4K &amp; JAV Kataloge">
          <span class="site-footer-partners-label">Partner-Kataloge:</span>
          <a href="https://www.lusthub.my.id/de" hreflang="de" target="_blank" rel="noopener">Kostenlose 4K &amp; HD Pornos auf Deutsch</a>
          <a href="https://www.lusthub.my.id/jav" target="_blank" rel="noopener">Japanische JAV Studio-Codes</a>
          <a href="https://www.lusthub.my.id/c/english-sub-jav" target="_blank" rel="noopener">JAV HD mit Untertiteln</a>
        </nav>`,
  fr: `<nav class="site-footer-partners" id="site-footer-partners" aria-label="Catalogues Partenaires 4K &amp; JAV">
          <span class="site-footer-partners-label">Catalogues Partenaires :</span>
          <a href="https://www.lusthub.my.id/fr" hreflang="fr" target="_blank" rel="noopener">Vidéos Porno 4K &amp; HD Gratuites en Français</a>
          <a href="https://www.lusthub.my.id/jav" target="_blank" rel="noopener">Répertoire JAV par Code Studio</a>
          <a href="https://www.lusthub.my.id/c/english-sub-jav" target="_blank" rel="noopener">JAV HD Sous-titré</a>
        </nav>`,
  pt: `<nav class="site-footer-partners" id="site-footer-partners" aria-label="Diretórios Parceiros 4K e JAV">
          <span class="site-footer-partners-label">Diretórios Parceiros:</span>
          <a href="https://www.lusthub.my.id/pt" hreflang="pt" target="_blank" rel="noopener">Vídeos Pornô 4K &amp; HD Grátis em Português</a>
          <a href="https://www.lusthub.my.id/jav" target="_blank" rel="noopener">Diretório JAV por Código de Estúdio</a>
          <a href="https://www.lusthub.my.id/c/english-sub-jav" target="_blank" rel="noopener">JAV HD Legendado</a>
        </nav>`
};

function localizeSidebarHtml(html, lang) {
  const targetLang = VALID_LANGS.includes(lang) ? lang : 'en';
  const updated = html.replace(/<a\b[^>]*\bid="logo-branding"[^>]*>/i, (tag) =>
    tag.replace(/\bhref="[^"]*"/i, `href="/${targetLang}/"`)
  );
  if (targetLang === 'en') return updated;
  const partnerBlock = PARTNER_FOOTER_BY_LANG[targetLang];
  return updated
    .replace(/(<aside class="sidebar"[^>]*>[\s\S]*?<\/aside>)/i, (block) =>
      block.replace(/href="\/en(\/[^"]*)"/g, `href="/${targetLang}$1"`)
    )
    .replace(/(<footer class="site-footer"[^>]*>[\s\S]*?<\/footer>)/i, (block) => {
      let localized = block.replace(/href="\/en(\/[^"]*)"/g, `href="/${targetLang}$1"`);
      if (partnerBlock) {
        localized = localized.replace(
          /<nav class="site-footer-partners"[\s\S]*?<\/nav>/i,
          () => partnerBlock
        );
      }
      return localized;
    });
}

function injectSsrBreadcrumbs(html, breadcrumbElements, currentPath, origin) {
  if (!Array.isArray(breadcrumbElements) || breadcrumbElements.length < 2) return html;
  const listItems = breadcrumbElements.map((item, idx) => {
    const isLast = idx === breadcrumbElements.length - 1;
    const safeName = escapeHtml(item.name || '');
    if (isLast || !item.item) {
      return `<li><span aria-current="page">${safeName}</span></li>`;
    }
    const rawHref = String(item.item);
    const relHref = origin && rawHref.startsWith(origin) ? rawHref.slice(origin.length) : rawHref;
    return `<li><a href="${escapeHtml(relHref)}">${safeName}</a></li>`;
  }).join('');
  const navHtml = `<nav class="breadcrumb-nav" id="breadcrumb-nav" aria-label="Breadcrumb" data-ssr-path="${escapeHtml(currentPath || '')}"><ol class="breadcrumb-list">${listItems}</ol></nav>`;
  return html.replace(
    /<nav\b[^>]*\bid="breadcrumb-nav"[^>]*>[\s\S]*?<\/nav>/i,
    () => navHtml
  );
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

const ACTIVE_POPULAR_STUDIOS = [
  'S1', 'Madonna', "Moody's", 'SOD',
  'Attackers', 'IdeaPocket', 'Fitch', 'FALENO',
  'Premium', 'kawaii', 'Wanz Factory', 'E-BODY',
  'PRESTIGE', 'FALENO TUBE'
];

function resolveStudioAlias(value) {
  if (!value) return '';
  const trimmed = String(value).trim();
  return STUDIO_ALIASES[trimmed.toLowerCase()] || trimmed;
}

const TAXONOMY_MIN_INDEXABLE_VIDEOS = 5;
const TAXONOMY_MIN_INDEXABLE_ACTOR_VIDEOS = 8;

const ENGLISH_SPECIFIC_CATEGORIES = new Set([
  'jav english sub',
  'english subtitle',
  'english sub'
]);

const NOISE_CATEGORIES = new Set([
  '123av',
  'javtiful',
  'missav',
  'missav-j',
  'famous',
  'release',
  'hd',
  'japanese',
  'english',
  'uncensored leaked',
  'blog',
  'other',
  'original',
  'exclusive',
  'planning',
  'set product'
]);

const CATEGORY_ALIASES = {
  'tokyo hot': 'Tokyohot',
  'en/tokyohot': 'Tokyohot',
  'en/fc2': 'Fc2',
  'dm150/en/fc2': 'Fc2',
  'en/caribbeancom': 'Caribbeancom',
  'en/madou': 'Madou',
  'en/english subtitle': 'English Subtitle',
  'en/uncensored leak': 'Uncensored leak',
  'uncensored leaked': 'Uncensored leak',
  'kimono / yukata': 'Kimono',
  'en/xxxav': 'Xxxav',
  'dm29/en/xxxav': 'Xxxav',
  'en/naughty4610': 'Naughty4610',
  'blonde / blonde': 'Blonde'
};

function resolveCategoryAlias(value) {
  if (!value) return '';
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  const mapped = CATEGORY_ALIASES[lower];
  if (mapped) {
    return CURATED_CATEGORY_CANONICAL_MAP.get(mapped.toLowerCase()) || mapped;
  }
  const slashParts = trimmed.split(/\s+\/\s+/);
  if (slashParts.length === 2 && slashParts[0].trim().toLowerCase() === slashParts[1].trim().toLowerCase()) {
    const clean = slashParts[0].trim();
    return CURATED_CATEGORY_CANONICAL_MAP.get(clean.toLowerCase()) || clean;
  }
  const dirtyPrefixMatch = trimmed.match(/^(?:dm\d+\/)?en\/(.+)$/i);
  if (dirtyPrefixMatch && dirtyPrefixMatch[1]) {
    const candidate = dirtyPrefixMatch[1].trim();
    if (CURATED_CATEGORY_CANONICAL_MAP.has(candidate.toLowerCase())) {
      return CURATED_CATEGORY_CANONICAL_MAP.get(candidate.toLowerCase());
    }
  }
  return CURATED_CATEGORY_CANONICAL_MAP.get(lower) || trimmed;
}

function slugifyTaxonomyParam(value) {
  return decodeBasicEntities(value)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function appendPageQueryParam(canonicalUrl, pageNum) {
  const sep = canonicalUrl.includes('?') ? '&' : '?';
  return `${canonicalUrl}${sep}page=${pageNum}`;
}

function decodeBasicEntities(value) {
  if (!value) return '';
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&#0?38;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?34;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

function isSpamActorName(name) {
  if (!name) return true;
  const trimmed = String(name).trim();
  if (!trimmed) return true;
  if (/^[-_]+|[-_]+$/.test(trimmed)) return true;
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return true;
  if (/[\[\]【】◯!?！？]|\.\.\./.test(trimmed)) return true;
  if (/\byears?\s*old\b/i.test(trimmed)) return true;
  if (/\b(?:creampie|orgy|sluts?|bitch|big\s*tits|squirts?|office\s*lady|company\s*(?:employee|president)|flight\s*attendant|hostess|receptionist|part-?timer|amateur|masochistic|housewife|university\s*student)\b/i.test(trimmed)) return true;
  if (/,\s*\d{2}\b|\(\s*\d{2}\s*\)|\/|×/.test(trimmed)) return true;
  const base = trimmed.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (!base || base.split(/\s+/).length >= 5 || base.length > 42 || trimmed.length > 68) return true;
  return false;
}

function normalizeActorRomanKey(value) {
  const cleaned = decodeBasicEntities(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!cleaned) return '';
  const roman = cleaned
    .replace(/shi/g, 'si')
    .replace(/chi/g, 'ti')
    .replace(/tsu/g, 'tu')
    .replace(/fu/g, 'hu')
    .replace(/sha/g, 'sya')
    .replace(/shu/g, 'syu')
    .replace(/sho/g, 'syo')
    .replace(/cha/g, 'tya')
    .replace(/chu/g, 'tyu')
    .replace(/cho/g, 'tyo')
    .replace(/ja/g, 'zya')
    .replace(/ju/g, 'zyu')
    .replace(/jo/g, 'zyo')
    .replace(/ji/g, 'zi')
    .replace(/o[uoh]/g, 'o')
    .replace(/uu/g, 'u');
  return roman;
}

function resolveCanonicalActorTerm(actorsList, queryName) {
  if (!Array.isArray(actorsList) || !queryName) return null;
  const decodedQuery = decodeBasicEntities(queryName);
  const queryLower = decodedQuery.toLowerCase();
  const queryRoman = normalizeActorRomanKey(decodedQuery).replace(/\s+/g, '');
  const queryTokens = normalizeActorRomanKey(decodedQuery).split(/\s+/).filter(Boolean);
  const querySorted = queryTokens.length >= 2 ? [...queryTokens].sort().join('') : '';

  let exactMatch = null;
  let romanMatch = null;
  let swappedMatch = null;

  for (const rawTerm of actorsList) {
    if (typeof rawTerm !== 'string') continue;
    const term = decodeBasicEntities(rawTerm);
    if (!term || isSpamActorName(term)) continue;

    const base = term.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const parens = [...term.matchAll(/\(([^)]+)\)/g)].map(m => m[1].trim()).filter(Boolean);
    const candidates = [term, base, ...parens];

    for (const cand of candidates) {
      if (cand.toLowerCase() === queryLower) {
        exactMatch = term;
        break;
      }
      const candRoman = normalizeActorRomanKey(cand).replace(/\s+/g, '');
      if (!romanMatch && queryRoman && candRoman === queryRoman) {
        romanMatch = term;
      }
      if (!swappedMatch && querySorted) {
        const candTokens = normalizeActorRomanKey(cand).split(/\s+/).filter(Boolean);
        if (candTokens.length === queryTokens.length && [...candTokens].sort().join('') === querySorted) {
          swappedMatch = term;
        }
      }
    }
    if (exactMatch) break;
  }

  return exactMatch || romanMatch || swappedMatch || null;
}

function resolveCanonicalStudioTerm(studiosList, queryName) {
  if (!Array.isArray(studiosList) || !queryName) return null;
  const decodedQuery = decodeBasicEntities(queryName);
  const queryLower = decodedQuery.toLowerCase();
  const queryCompact = queryLower.replace(/[^a-z0-9]/g, '');

  for (const rawStudio of studiosList) {
    if (typeof rawStudio !== 'string') continue;
    const studio = decodeBasicEntities(rawStudio);
    if (!studio) continue;
    if (studio.toLowerCase() === queryLower) return studio;
  }
  if (!queryCompact) return null;
  for (const rawStudio of studiosList) {
    if (typeof rawStudio !== 'string') continue;
    const studio = decodeBasicEntities(rawStudio);
    if (studio.toLowerCase().replace(/[^a-z0-9]/g, '') === queryCompact) return studio;
  }
  return null;
}

async function fetchCachedTaxonomies(cache) {
  const taxCacheUrl = 'https://cache.missav-j.internal/__taxonomies/v1';
  try {
    if (cache) {
      const cached = await cache.match(new Request(taxCacheUrl, { method: 'GET' }));
      if (cached) {
        const parsed = await cached.json();
        if (parsed && Array.isArray(parsed.actors)) return parsed;
      }
    }
  } catch (err) {
    console.warn('[Taxonomies Cache Read Error]', err?.message || err);
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${TARGET_BASE}/taxonomies`, {
      headers: {
        'Accept': 'application/json',
        'X-Client-Site': 'https://www.missav-j.com',
        'User-Agent': 'MISSAV-J-Edge-SSR/1.0'
      },
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    if (!res || !res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data.actors)) return null;
    if (cache) {
      const cacheRes = new Response(JSON.stringify(data), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=43200'
        }
      });
      cache.put(new Request(taxCacheUrl, { method: 'GET' }), cacheRes).catch(() => {});
    }
    return data;
  } catch (err) {
    console.warn('[Taxonomies Fetch Error]', err?.message || err);
    return null;
  }
}

function generate503Html(origin, lang = 'en') {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>503 - Service Temporarily Unavailable | MISSAV-J</title>
  <meta name="robots" content="noindex, follow" />
</head>
<body style="font-family:sans-serif;background:#0f0f10;color:#fff;text-align:center;padding:60px 20px;">
  <h1>503 — Service Temporarily Unavailable</h1>
  <p>Our video metadata server is momentarily busy. Please try again shortly.</p>
  <p><a href="${origin}/${lang}/" style="color:#e50914;">Back to Home</a></p>
</body>
</html>`;
}

function generate404Html(origin, lang = 'en', statusCode = 404) {
  const isGone = statusCode === 410;
  const codeText = isGone ? '410' : '404';
  const titleText = isGone ? 'Video Unavailable' : 'Page Not Found';
  const descText = isGone
    ? 'This video has been removed or replaced at its source and this URL is no longer valid.'
    : 'The page you are looking for might have been removed, had its name changed, or is temporarily unavailable.';
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${codeText} - ${titleText} | MISSAV-J</title>
  <meta name="robots" content="noindex, follow" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #0f0f10; color: #fff; margin: 0; padding: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; text-align: center; }
    .container { max-width: 500px; padding: 40px 20px; }
    h1 { font-size: 5rem; margin: 0; color: #e50914; font-weight: 900; }
    h2 { font-size: 1.5rem; margin: 10px 0 20px; }
    p { color: #888; line-height: 1.6; margin-bottom: 30px; }
    a.btn { display: inline-block; background: #e50914; color: #fff; padding: 12px 28px; text-decoration: none; border-radius: 6px; font-weight: 600; transition: background 0.2s; }
    a.btn:hover { background: #b80710; }
  </style>
</head>
<body>
  <div class="container">
    <h1>${codeText}</h1>
    <h2>${titleText}</h2>
    <p>${descText}</p>
    <a href="${origin}/${lang}/" class="btn">Back to Home</a>
  </div>
</body>
</html>`;
}

/** Build a standardized HTML 404/410 response with noindex HTTP header. */
function build404Response(origin, lang = 'en', edgeMode = 'NOT-FOUND-404', cacheControl = 'public, max-age=3600', statusCode = 404) {
  return new Response(generate404Html(origin, lang, statusCode), {
    status: statusCode,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Robots-Tag': 'noindex, follow',
      'X-Edge-Mode': edgeMode,
      'X-Cache-Status': 'BYPASS'
    }
  });
}

const KNOWN_ROUTE_NAME_REGEX = /^\/(?:([a-z]{2}(?:-[a-z]{2})?)\/)?(watch|actor|category|tag|studio|trending|recent|actors|categories|studios|popular-actors|watch-later|history|search|dmca|privacy-policy|terms|contact|2257)(?:\/([^\/]+))?\/?$/i;

/** Parse numeric video ID from watch slug suffix or empty-slug ?id= query param. */
function extractWatchId(slug, url) {
  if (slug) {
    const match = slug.match(/.*-(\d+)$/);
    if (match) return match[1];
    if (/^\d+$/.test(slug)) return slug;
    return null;
  }
  if (url && url.searchParams) {
    const qId = (url.searchParams.get('id') || '').trim();
    if (/^\d+$/.test(qId)) return qId;
  }
  return null;
}

/** Build a 301 redirect response for mapped duplicate/clone video IDs. */
function buildDuplicateWatchRedirect(origin, lang, dupCanonicalSlug) {
  let safeDupSlug = dupCanonicalSlug;
  try {
    safeDupSlug = encodeURIComponent(decodeURIComponent(dupCanonicalSlug));
  } catch {
    safeDupSlug = encodeURIComponent(dupCanonicalSlug);
  }
  return new Response(null, {
    status: 301,
    headers: {
      'Location': `${origin}/${lang}/watch/${safeDupSlug}`,
      'Cache-Control': 'public, max-age=86400',
      'X-Edge-Mode': 'DUPLICATE-VIDEO-REDIRECT',
      'X-Cache-Status': 'BYPASS'
    }
  });
}

/** Collapse lang/route case variants and trailing slashes into one canonical 301 hop. */
function normalizeCanonicalRouteRedirect(url, pathname, isGet) {
  if (!isGet || !pathname || pathname === '/') return null;
  if (/^\/(?:api|img|assets|sitemaps)(?:\/|$)/i.test(pathname)) return null;

  const langRootMatch = pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)\/?$/i);
  if (langRootMatch) {
    const rawLang = langRootMatch[1];
    const matchedLang = VALID_LANGS.find(l => l.toLowerCase() === rawLang.toLowerCase());
    if (matchedLang) {
      const targetPath = `/${matchedLang}/`;
      if (pathname !== targetPath) {
        return new Response(null, {
          status: 301,
          headers: {
            'Location': `${url.origin}${targetPath}${url.search}`,
            'Cache-Control': 'public, max-age=86400',
            'X-Edge-Mode': rawLang !== matchedLang ? 'LANG-CASE-REDIRECT' : 'CANONICAL-TRAILING-SLASH-REDIRECT'
          }
        });
      }
      return null;
    }
  }

  const routeMatch = pathname.match(KNOWN_ROUTE_NAME_REGEX);
  if (!routeMatch) return null;

  const rawLang = routeMatch[1] || '';
  const rawRoute = routeMatch[2] || '';
  const extraSlug = routeMatch[3] || '';
  const lowerRoute = rawRoute.toLowerCase();

  // Only /watch supports an extra slug segment; /actors/foo must remain 404.
  if (extraSlug && lowerRoute !== 'watch') return null;

  // Bare non-localized public listing/directory routes (/recent, /trending, /category?name=...)
  // redirect 301 in one hop to /en/<route> so they never serve duplicate 200 OK pages alongside /en/.
  // Note: /watch stays handled by the Watch branch (single-hop canonical slug redirect), and
  // /history & /watch-later are excluded via _routes.json.
  const BARE_CANONICAL_ROUTES = new Set([
    'trending', 'recent', 'actors', 'popular-actors',
    'categories', 'studios', 'actor', 'category', 'studio', 'tag', 'search'
  ]);
  if (!rawLang && BARE_CANONICAL_ROUTES.has(lowerRoute)) {
    return new Response(null, {
      status: 301,
      headers: {
        'Location': `${url.origin}/en/${lowerRoute}${url.search}`,
        'Cache-Control': 'public, max-age=86400',
        'X-Edge-Mode': 'BARE-ROUTE-REDIRECT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }

  let canonicalLangPrefix = '';
  let langCaseChanged = false;
  if (rawLang) {
    const matchedLang = VALID_LANGS.find(l => l.toLowerCase() === rawLang.toLowerCase());
    if (!matchedLang) return null;
    canonicalLangPrefix = `/${matchedLang}`;
    langCaseChanged = rawLang !== matchedLang;
  }

  const targetPath = `${canonicalLangPrefix}/${lowerRoute}${extraSlug ? `/${extraSlug}` : ''}`;
  if (pathname === targetPath) return null;

  const edgeMode = langCaseChanged
    ? 'LANG-CASE-REDIRECT'
    : (rawRoute !== lowerRoute ? 'ROUTE-CASE-REDIRECT' : 'STRIP-TRAILING-SLASH-REDIRECT');
  return new Response(null, {
    status: 301,
    headers: {
      'Location': `${url.origin}${targetPath}${url.search}`,
      'Cache-Control': 'public, max-age=86400',
      'X-Edge-Mode': edgeMode
    }
  });
}

/**
 * O(1), 0-upstream canonical redirects for taxonomy aliases, HTML-entity names,
 * empty taxonomy hubs, and curated tag->category consolidation.
 * Runs BEFORE serveHumanShell() so all visitors & crawlers (including msnbot/headless)
 * receive 301 instead of a 200 OK homepage shell on alias URLs like /en/studio?name=Prestige.
 */
function resolveStaticTaxonomyRedirect(url, activeLang, type, isKnownCrawler) {
  if (!['actor', 'category', 'studio', 'tag'].includes(type)) return null;
  const nameParam = (url.searchParams.get('name') || '').trim();
  const pageNum = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);

  if (!nameParam) {
    const hubDest = type === 'actor' ? 'actors' : (type === 'studio' ? 'studios' : 'categories');
    return new Response(null, {
      status: 301,
      headers: {
        'Location': `${url.origin}/${activeLang}/${hubDest}`,
        'Cache-Control': 'public, max-age=86400',
        'X-Edge-Mode': 'TAXONOMY-HUB-REDIRECT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }

  const decodedNameParam = decodeBasicEntities(nameParam);
  if (decodedNameParam && decodedNameParam !== nameParam) {
    const targetBase = `${url.origin}/${activeLang}/${type}?name=${encodeURIComponent(decodedNameParam)}`;
    const targetLoc = pageNum > 1 ? appendPageQueryParam(targetBase, pageNum) : targetBase;
    return new Response(null, {
      status: 301,
      headers: {
        'Location': targetLoc,
        'Cache-Control': 'public, max-age=86400',
        'X-Edge-Mode': 'TAXONOMY-ENTITY-REDIRECT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }

  if (type === 'studio') {
    const aliasedStudio = resolveStudioAlias(decodedNameParam);
    if (aliasedStudio && aliasedStudio !== nameParam) {
      const targetBase = `${url.origin}/${activeLang}/studio?name=${encodeURIComponent(aliasedStudio)}`;
      const targetLoc = pageNum > 1 ? appendPageQueryParam(targetBase, pageNum) : targetBase;
      return new Response(null, {
        status: 301,
        headers: {
          'Location': targetLoc,
          'Cache-Control': 'public, max-age=86400',
          'X-Edge-Mode': 'STUDIO-ALIAS-REDIRECT',
          'X-Cache-Status': 'BYPASS'
        }
      });
    }
  }

  if (type === 'category' || type === 'tag') {
    const aliasedCategory = resolveCategoryAlias(decodedNameParam);
    if (
      isKnownCrawler &&
      type === 'tag' &&
      aliasedCategory &&
      !NOISE_CATEGORIES.has(aliasedCategory.toLowerCase()) &&
      CURATED_CATEGORIES_SET.size > 0 &&
      CURATED_CATEGORIES_SET.has(aliasedCategory.toLowerCase())
    ) {
      const targetBase = `${url.origin}/en/category?name=${encodeURIComponent(aliasedCategory)}`;
      const targetLoc = pageNum > 1 ? appendPageQueryParam(targetBase, pageNum) : targetBase;
      return new Response(null, {
        status: 301,
        headers: {
          'Location': targetLoc,
          'Cache-Control': 'public, max-age=86400',
          'X-Edge-Mode': 'TAG-TO-CATEGORY-REDIRECT',
          'X-Cache-Status': 'BYPASS'
        }
      });
    }
    if (aliasedCategory && aliasedCategory !== decodedNameParam) {
      const targetBase = `${url.origin}/${activeLang}/${type}?name=${encodeURIComponent(aliasedCategory)}`;
      const targetLoc = pageNum > 1 ? appendPageQueryParam(targetBase, pageNum) : targetBase;
      return new Response(null, {
        status: 301,
        headers: {
          'Location': targetLoc,
          'Cache-Control': 'public, max-age=86400',
          'X-Edge-Mode': 'CATEGORY-ALIAS-REDIRECT',
          'X-Cache-Status': 'BYPASS'
        }
      });
    }
  }

  return null;
}

const LEGAL_SSR_HTML = {
  'dmca': `
    <article class="legal-page-content" style="max-width: 800px; margin: 24px auto; padding: 0 16px; line-height: 1.7; color: #ddd;">
      <h1>DMCA (Digital Millennium Copyright Act) Policy</h1>
      <p>MISSAV-J respects the intellectual property rights of others. We are an automated search and indexing portal for third-party videos and do not host, store, upload, or stream any media files on our own servers. All video materials are embedded directly from external third-party sources.</p>
      <h2>Notice and Takedown Procedure</h2>
      <p>If you believe that copyrighted material has been linked to or displayed on this website in a manner that constitutes infringement, please submit a formal DMCA take-down notification to our designated compliance agent.</p>
      <h3>Required Notice Elements</h3>
      <ul>
        <li>A physical or electronic signature of a person authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.</li>
        <li>Identification of the copyrighted work claimed to have been infringed.</li>
        <li>Direct URLs on MISSAV-J where the allegedly infringing link or embed is located.</li>
        <li>Contact information of the complaining party, including full legal name, physical address, email address, and telephone number.</li>
        <li>A statement that the complaining party has a good faith belief that use of the material is not authorized by the copyright owner, its agent, or the law.</li>
        <li>A statement that the information in the notification is accurate, and under penalty of perjury, that the complaining party is authorized to act on behalf of the copyright owner.</li>
      </ul>
      <h2>Designated Compliance Contact</h2>
      <p>Please send all formal DMCA notices to: <strong><a href="mailto:compliance@missav-j.com" style="color: #e50914;">compliance@missav-j.com</a></strong></p>
      <p>Valid notices are processed within 24 to 48 business hours.</p>
    </article>
  `,
  '2257': `
    <article class="legal-page-content" style="max-width: 800px; margin: 24px auto; padding: 0 16px; line-height: 1.7; color: #ddd;">
      <h1>18 U.S.C. § 2257 Record-Keeping Compliance Statement</h1>
      <p>All visual depictions of actual sexually explicit conduct appearing on this website were produced and published by third-party content creators and organizations. Pursuant to Title 18 of the United States Code, Section 2257 (18 U.S.C. § 2257) and 28 C.F.R. Part 75, all models, actors, and performers depicted in these visual materials were 18 years of age or older at the time of production.</p>
      <h2>Custodian of Records</h2>
      <p>Age verification records and compliance documentation required under 18 U.S.C. § 2257 are maintained by the respective original producers and publishers of the primary video content. This website operates strictly as an indexing service and does not produce, record, or physically retain master records for third-party materials.</p>
      <p>For inquiries regarding specific producer record custodians, please contact: <strong><a href="mailto:compliance@missav-j.com" style="color: #e50914;">compliance@missav-j.com</a></strong></p>
    </article>
  `,
  'privacy-policy': `
    <article class="legal-page-content" style="max-width: 800px; margin: 24px auto; padding: 0 16px; line-height: 1.7; color: #ddd;">
      <h1>Privacy Policy</h1>
      <p>At MISSAV-J, accessible from https://www.missav-j.com/, the privacy of our visitors is of paramount importance. This Privacy Policy outlines the types of information collected and how it is used.</p>
      <h2>Log Files & Cookies</h2>
      <p>Like most websites, MISSAV-J utilizes standard log files. The information inside log files includes IP addresses, browser types, Internet Service Providers (ISP), referring/exit pages, and date/time stamps. This information is used solely to analyze trends, administer the site, and track technical performance.</p>
      <p>We use local storage strictly for remembering user interface preferences, such as selected language and display mode.</p>
      <h2>Third-Party Advertising & Privacy</h2>
      <p>Third-party ad networks and ad servers may use cookies, JavaScript, or web beacons in their respective advertisements displayed on MISSAV-J. These third parties automatically receive your IP address when this occurs. MISSAV-J has no access to or control over these cookies used by third-party advertisers.</p>
      <h2>Consent</h2>
      <p>By using our website, you hereby consent to our Privacy Policy and agree to its terms.</p>
      <p>Questions? Contact us at: <strong><a href="mailto:compliance@missav-j.com" style="color: #e50914;">compliance@missav-j.com</a></strong></p>
    </article>
  `,
  'terms': `
    <article class="legal-page-content" style="max-width: 800px; margin: 24px auto; padding: 0 16px; line-height: 1.7; color: #ddd;">
      <h1>Terms of Service</h1>
      <p>Welcome to MISSAV-J. By accessing and using https://www.missav-j.com/, you accept and agree to be bound by the following Terms of Service.</p>
      <h2>Age Requirement (18+)</h2>
      <p>You must be at least 18 years of age, or the age of legal majority in your jurisdiction, whichever is greater, to view content on MISSAV-J. If you are under 18, you must exit this website immediately.</p>
      <h2>Nature of the Service</h2>
      <p>MISSAV-J is an online indexing and search interface for third-party media content. We do not host, store, or broadcast media files on our servers. All video streams originate from independent external services.</p>
      <h2>Disclaimer of Warranties & Limitation of Liability</h2>
      <p>The materials on MISSAV-J are provided on an 'as is' basis. MISSAV-J makes no warranties, expressed or implied, regarding reliability, availability, or fitness for a particular purpose.</p>
      <p>Contact: <strong><a href="mailto:compliance@missav-j.com" style="color: #e50914;">compliance@missav-j.com</a></strong></p>
    </article>
  `,
  'contact': `
    <article class="legal-page-content" style="max-width: 800px; margin: 24px auto; padding: 0 16px; line-height: 1.7; color: #ddd;">
      <h1>Contact Us & Advertising Inquiries</h1>
      <p>If you have any questions, feedback, or business inquiries, please reach out through the channels below:</p>
      <h2>Advertising & Sponsorships</h2>
      <p>For display banners, native placements, pop-under opportunities, or direct partnerships, please include your network name, budget, and target geos.</p>
      <h2>Content & Compliance</h2>
      <p>To report broken links, submit DMCA notices, or request copyright review, please include the exact video code and URLs.</p>
      <h2>Email Contact</h2>
      <p>Official Contact Email: <strong><a href="mailto:compliance@missav-j.com" style="color: #e50914;">compliance@missav-j.com</a></strong></p>
      <p>We aim to respond to all legitimate requests within 24 to 48 hours.</p>
    </article>
  `
};

function rewriteHumanShellHtml(baseHtml, requestUrl, origin) {
  let reqUrl;
  try {
    reqUrl = new URL(requestUrl);
  } catch {
    return baseHtml;
  }
  const cleanUrl = getCleanPublicUrl(reqUrl);
  const langMatch = cleanUrl.pathname.match(LANG_STRIP_REGEX);
  const shellLang = langMatch ? langMatch[1] : 'en';
  const strippedSub = langMatch ? (cleanUrl.pathname.slice(langMatch[0].length) || '/') : (cleanUrl.pathname || '/');
  const cleanSub = strippedSub === '/' ? '/' : strippedSub.replace(/\/+$/, '');
  const listMatch = cleanSub.match(/^\/(actor|category|tag|studio)$/);
  let canonicalHref;
  if (listMatch) {
    const nameParam = cleanUrl.searchParams.get('name');
    canonicalHref = getCleanListingCanonical(origin, shellLang, listMatch[1], nameParam);
  } else if (cleanSub === '/search') {
    const q = cleanUrl.searchParams.get('q');
    canonicalHref = `${origin}/${shellLang}/search${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  } else {
    canonicalHref = `${origin}/${shellLang}${cleanSub === '/' ? '/' : cleanSub}`;
  }
  const htmlLang = hreflangCode(shellLang);
  const ogLocale = getOgLocale(shellLang);
  const rewritten = baseHtml
    .replace(/<html lang="[^"]*"/i, `<html lang="${htmlLang}"`)
    .replace(/<link rel="canonical" id="canonical-url" href="[^"]*"/i, () => `<link rel="canonical" id="canonical-url" href="${escapeHtml(canonicalHref)}"`)
    .replace(/<meta property="og:url" id="og-url" content="[^"]*"/i, () => `<meta property="og:url" id="og-url" content="${escapeHtml(canonicalHref)}"`)
    .replace(/<meta property="og:locale" id="og-locale" content="[^"]*"/i, () => `<meta property="og:locale" id="og-locale" content="${escapeHtml(ogLocale)}"`);
  return localizeSidebarHtml(rewritten, shellLang);
}

const STALE_BACKUP_TTL_SECONDS = 2592000;

function generate503Response(origin, lang = 'en', edgeMode = 'SSR-503') {
  return new Response(generate503Html(origin, lang), {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'CDN-Cache-Control': 'no-store',
      'Retry-After': '120',
      'X-Edge-Mode': edgeMode,
      'X-Cache-Status': 'BYPASS'
    }
  });
}

async function fetchIndexHtmlResilient(env, origin, executionContext) {
  const indexUrl = new URL('/index.html', origin);
  let lastStatus = 500;
  let lastHeaders = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const asset = await env.ASSETS.fetch(indexUrl);
      if (asset && asset.ok) {
        const html = await asset.text();
        lastHeaders = new Headers(asset.headers);
        try {
          const cache = caches?.default;
          if (cache) {
            const shellCacheKey = new Request(`${origin}/__human-spa-shell?version=${SSR_CACHE_VERSION}`, { method: 'GET' });
            const warmHeaders = new Headers(lastHeaders);
            warmHeaders.set('Content-Type', 'text/html; charset=utf-8');
            warmHeaders.set('Cache-Control', 'public, max-age=3600, s-maxage=604800');
            warmHeaders.set('CDN-Cache-Control', 'public, max-age=604800');
            const putPromise = cache.put(shellCacheKey, new Response(html, { status: 200, headers: warmHeaders }))
              .catch(err => console.warn('[Human Shell Prewarm Error]', err));
            if (executionContext && typeof executionContext.waitUntil === 'function') {
              executionContext.waitUntil(putPromise);
            }
          }
        } catch {}
        return { ok: true, status: asset.status, html, headers: lastHeaders, fromCache: false };
      }
      lastStatus = asset?.status || 500;
      try { await asset?.body?.cancel?.(); } catch {}
      if (attempt === 0 && lastStatus >= 500) {
        await new Promise(resolve => setTimeout(resolve, 100));
        continue;
      }
    } catch (err) {
      console.warn(`[ASSETS Fetch Attempt ${attempt + 1} Error]`, err?.message || err);
      if (attempt === 0) {
        await new Promise(resolve => setTimeout(resolve, 100));
        continue;
      }
    }
    break;
  }

  try {
    const cache = caches?.default;
    if (cache) {
      const shellCacheKey = new Request(`${origin}/__human-spa-shell?version=${SSR_CACHE_VERSION}`, { method: 'GET' });
      const cached = await cache.match(shellCacheKey);
      if (cached && cached.ok) {
        return {
          ok: true,
          status: 200,
          html: await cached.text(),
          headers: new Headers(cached.headers),
          fromCache: true
        };
      }
    }
  } catch (err) {
    console.warn('[Human Shell Fallback Read Error]', err);
  }

  return { ok: false, status: lastStatus || 503, html: '', headers: lastHeaders || new Headers(), fromCache: false };
}

async function serveHumanShell(context, origin, activeLang = 'en') {
  const isHead = context.request.method === 'HEAD';
  // Fast path: reuse index.html string in isolate RAM -> 0 cache.match subrequests & 0 stream copies on warm isolates
  if (IN_MEMORY_INDEX_HTML && IN_MEMORY_INDEX_HTML.version === SSR_CACHE_VERSION) {
    const headers = new Headers(IN_MEMORY_INDEX_HTML.headers);
    headers.set('X-Edge-Mode', 'HUMAN-SHELL');
    headers.set('X-Cache-Status', 'HIT');
    return new Response(isHead ? null : rewriteHumanShellHtml(IN_MEMORY_INDEX_HTML.html, context.request.url, origin), { status: 200, headers });
  }

  const cacheKey = new Request(`${origin}/__human-spa-shell?version=${SSR_CACHE_VERSION}`, { method: 'GET' });
  let cache = null;
  try {
    cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('X-Edge-Mode', 'HUMAN-SHELL');
      headers.set('X-Cache-Status', 'HIT');
      const baseHtml = await cached.text();
      if (baseHtml) {
        IN_MEMORY_INDEX_HTML = { version: SSR_CACHE_VERSION, html: baseHtml, headers: new Headers(headers) };
      }
      return new Response(isHead ? null : rewriteHumanShellHtml(baseHtml, context.request.url, origin), { status: cached.status, headers });
    }
  } catch (error) {
    console.warn('[Human Shell Cache Read Error]', error);
  }

  const assetResult = await fetchIndexHtmlResilient(context.env, origin, context);
  if (!assetResult.ok) {
    return generate503Response(origin, activeLang, 'HUMAN-SHELL-503');
  }
  const headers = new Headers(assetResult.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'public, max-age=3600, s-maxage=604800');
  headers.set('CDN-Cache-Control', 'public, max-age=604800');
  headers.set('X-Edge-Mode', 'HUMAN-SHELL');
  headers.set('X-Cache-Status', assetResult.fromCache ? 'STALE' : 'MISS');
  if (assetResult.html) {
    IN_MEMORY_INDEX_HTML = { version: SSR_CACHE_VERSION, html: assetResult.html, headers: new Headers(headers) };
  }
  return new Response(isHead ? null : rewriteHumanShellHtml(assetResult.html, context.request.url, origin), { status: assetResult.status, headers });
}

// Map internal language keys to valid ISO 639-1 hreflang / html-lang codes.
// Mirrors HREFLANG_CODE_MAP in assets/js/i18n.js and the sitemap emitters:
// URL paths keep /fil/, but the lang attribute must be 'tl' (ISO 639-1 Tagalog).
const HREFLANG_CODE_MAP = { fil: 'tl' };
const hreflangCode = (langKey) => HREFLANG_CODE_MAP[langKey] || langKey;

const OG_LOCALE_MAP = {
  en: 'en_US',
  ja: 'ja_JP',
  ko: 'ko_KR',
  'zh-TW': 'zh_TW',
  'zh-CN': 'zh_CN',
  ms: 'ms_MY',
  th: 'th_TH',
  de: 'de_DE',
  fr: 'fr_FR',
  vi: 'vi_VN',
  id: 'id_ID',
  fil: 'fil_PH',
  pt: 'pt_BR'
};
const getOgLocale = (langKey) => OG_LOCALE_MAP[langKey] || 'en_US';

// FIX: Deduplicate lang arrays — semua bahasa direferensikan dari VALID_LANGS agar
// tidak terjadi desinkronisasi saat bahasa baru ditambahkan.
const LANG_STRIP_REGEX = new RegExp(`^\/(${VALID_LANGS.join('|').replace(/[-]/g, '\\-')})(?=\/|$)`);

// FIX: Hapus tracking query params dari URL sebelum dimasukkan ke tag hreflang.
// Google Search Console menandai hreflang error jika URL alternate mengandung
// parameter seperti ?utm_source=... atau ?fbclid=... karena tidak konsisten dengan canonical.
const TEST_MOCK_ENRICHED_POSTS = {
  '999123': {
    video_id: '999123',
    seo_title: 'SSIS-999 Exclusive Yua Mikami Feature',
    meta_description: 'Stream SSIS-999 starring Yua Mikami in full HD. Read our exclusive overview and FAQs.',
    summary: 'SSIS-999 is a cinematic drama presentation featuring award-winning performances.',
    highlights: [
      'Exclusive S1 4K release',
      'Starring Yua Mikami',
      'Feature Highlights verified release'
    ],
    faq: [
      {
        q: 'Who is the lead actress in SSIS-999?',
        a: 'SSIS-999 stars popular actress Yua Mikami.'
      },
      {
        q: 'Is SSIS-999 available in HD?',
        a: 'Yes, full high definition streaming is supported.'
      }
    ],
    status: 'enriched'
  },
  '999': {
    video_id: '999',
    seo_title: 'SSIS-999 Enriched Title',
    meta_description: 'Enriched meta description for SSIS-999 with rich context.',
    summary: 'SSIS-999 is a premier presentation featuring exclusive highlights and 4K remastering.',
    highlights: [
      'Exclusive high bitrate 1080p release',
      'Lead performance by award-winning actress',
      'Feature Highlights verified release'
    ],
    faq: [
      {
        q: 'Who is the lead actress in SSIS-999?',
        a: 'SSIS-999 stars celebrated Japanese performers.'
      }
    ],
    status: 'enriched'
  }
};

// <GENERATED_SEO_DATA_START>
const SEO_ENRICHED_POSTS_SYNCED = {};
const CURATED_ACTORS_LIST = ["Abe","Abe Mikako","Ai Akatsuki","Ai Hongo","Ai Hoshina","Ai Inoriyama","Ai Kano","Ai Takashima","Ai Uehara","Ai Yuzu","Aiba Himari","Aiba Misako","Aibu Mizuki","Aika","Aika Kishimoto","Aika Usagi","Aika Yamagishi","Aima Ichikawa","Aimi Yoshikawa","Aina Ai","Aina Mizuki","Aina Namiki","Aino Rei","Airi Hobana","Airi Ichise","Airi Kijima","Airi Nagisa","Airi Sato","Airi Tsuji","Aitsuki Celia","Akagi Anami","Akana Ito","Akane Ayaka","Akane Mitani","Akane Mochida (Shijimi)","Akane Rei","Akane Sana","Akane Tachi","Akari Matsunaga","Akari Minase","Akari Mitani","Akari Morimoto","Akari Neo","Akari Niimura","Akemi Iwagaya","Aki Mori","Aki Sasaki","Aki Suou","Akiba Momo","Akiho Sano","Akiho Yoshizawa","Akiko Nagase","Akira Erie (Arai Erie, Yuka Osawa)","Akiyama Mian","Alice Shaku","Alice Shinomiya","Alito","Aloha Maeda","Amai Kurumi","Amakawa Sora","Amami Mea","Amami Tsubasa","Amamiya Hanan","Amamiya Kasumi","Amane Kanna","Amane Luna","Amane Michelle","Amane Yui","Amano Noa","Amano Ririka","Amano Tsubaki","Amasawa Rin","Amatsuki Azu","Amber Slightly","Ambition","Amemiya Ayaka","Ami Hanamiya","Ami Inamori","Ami Tokita","Ami Tsuzuki","Amiri Saito","Amu Ohara","An Himeka","An Mashiro","An Tsujimoto","Ando Too","Anga","Angel Moe","Anka Suzune","Ann Sasakura","Anna","Anna Hanayagi","Anna Kami","Anna Mitsushima","Anna Tateoka","Anon Mita","Anri Hiramatsu","Anri Okita","Anzai Aiyu","Anzai Et Al.","Anzu","Anzu Komatsu","Anzu Kuzuha","Ao Amano","Ao Ebisaki","Aoba Haru","Aoba Konatsu","Aoi","Aoi Ai","Aoi Aosaka","Aoi Hashimoto","Aoi Ibuki","Aoi Ichino","Aoi Ichinose","Aoi Kururugi","Aoi Matsushima","Aoi Nakashiro","Aoi Yoshise","Aoi Yurika","Aono Mizuki","Aonuma","Aori Arihoshi","Aoshino (Megumi Shino)","Aoyama Aina","Aoyama Nanami","Apricot Here","Aqua Yamazaki","Araki Kisora","Arata Arina (Hashimoto Arina)","Ariga Minaho","Arima Mizuki","Arisa Hanyu (Arisa Hanyu)","Arisa Togawa","Arisa Tomioka","Arisu Hana Aka","Asagiri Hikaru","Asahi Meisa","Asahi Nishiyama","Asakaze Yui","Asakura Here","Asami Homma","Asami Mizubata","Asano","Asano Heart","Asuka Aida","Asuka Furuya","Asuka Kirara","Asuka Kirishima","Asuka Momose","Asuna Hoshi","Ataru Asano","Atomi Shuri","Atsushi Hosoda","Atsushi Nanase","Atsushi Yoshino","Aya Hamanaka","Aya Izumi","Aya Konami","Aya Mikumo","Aya Nanjo","Aya Nogi","Aya Sakurai","Aya Sasakura","Aya Shiomi","Aya Tsukino","Aya Ueba","Ayaka Makimura","Ayaka Mochizuki","Ayaka Muto","Ayaka Tomoda","Ayaka Yoshii","Ayakawa Dream","Ayako Inoue","Ayami Ikeda","Ayami Mori","Ayami Shunka","Ayane Harukana","Ayane Sezaki","Ayane Suzukawa","Ayane Yuki","Ayano Kato","Ayase Kokoro","Ayase Ten","Ayu Sakurai","Ayuka Futaba","Ayumi Miura","Ayumi Natsukawa","Ayumi Ryo","Ayumi Shinoda","Ayumu Tamura","Azuma Fuuka","Azuma Suzu","Azumi Chino","Azusa Hikari","Azusa Kakei","Azusa Marino","Azusa Misaki","Azusa Shinonome","Azusa Tani","Bird Hina","Black People","Blue Ori","Blue Wave Drops","Bud","By Moon Clouds","By The Way","Camellia Flower","Cape Sakura","Carlos","Chanyota","Cherry Blossoms Maybe","Chiaki Uehara","Chibana Shion","Chibitori","Chie Nakamura","Chiharu Mitsuha","Chiharu Miyazawa","Chiharu Nogi","Chiharu Okui","Chihiro Miyazaki","Chika Arimura","Chinami Natsuno","Chinatsu Mizumoto","Chinatsu Niiyama","Chintaro Sakurai","Chisaki China","Chitose Hara","Chitose Yura","Chohi Shiina","Cobblestone Rare","Coglehart","Coming Soon","Cool Breeze Ui","Courage","Daichi Oikawa","Daiki Takeda","Daisuke Sadamatsu","Daisuke Yokoyama","Dandy","Depew","Dont Be Quick","Dow Brother","Driftwood Sara","Droplet Heart","Edogawa Monaka","Egasan","Eimi Fukada","Ekoi Sky","Elisa Kusunoki","Ema Chizuru","Emi Imai","Emi Nishino","Emi Toyonaga","Emi Yagami","Emiko Sugioka","Emily Yuuhina","Emma Futaba","Emotional","Emperor Yuzu","Ena Koume","Ena Satsuki","Enif","Enz","Eoki","Eri Hazuki","Eri Saeki","Eri Takigawa (Misa Arisawa)","Erica Kitagawa","Eriguchi","Erika Isshin","Erika Kinoha","Erika Komura","Erika Ozaki","Erin Onda","Erina","Erina Hill","Eris Katsuki","Erisa Kamishiro","Eru Sato","Eugenic","Flat Bond","Flower Alice","Flower And Bird Douka","Flower Buds","Flower Hunting","Forest Man","Frankfurt Forest","Fujii Iyona","Fujikawa No Kaze","Fujisaki Mai","Fujishiro Momoba","Fukuda Peach","Fukuhara Mina","Fumika Kashiwagi","Fumika Nagasawa","Fumika Nakayama","Fumiko Otowa","Fumino Ishikawa","Fumino Satsuki","Fumitaka Yoshimura","Furukawa Honoka","Futaba Otani","Futaba Rena","Futaba Walnut","Futoshi","Giant Hirota","Ginji Sagawa","Goddess Jun","Gojo Ren","Goku","Goro","Haduki Leira","Hajime Himori","Hajime Horiuchi","Hakar","Hakase","Hakata Ayaba","Hamabe Shioriho","Hamazaki Mao","Hame Bird Person","Hame Shirabu","Hana Aoyama","Hanamiya Kyouko","Hanamiya Shiina","Hanamori Kaho","Hanane Urara","Hanaoka Jita","Hanasaki Mio","Hanazato Akari","Haneda","Hanekawa Ruru","Happy Ikeda","Haraguchi","Harry","Haru Kawamura","Haru Kikuchi","Haru Ogawa","Haru Shibasaki","Haru Shinonome","Haruhara Mirai","Haruhi Hanano","Haruhi Hibiki","Haruka Ayane","Haruka Ikeuchi","Haruka Kitagawa","Haruka Miokawa","Haruka Miyana","Haruka Nagayama","Haruka Takami","Haruka Tamai","Harukaze Doggy","Haruku","Harumei Jun","Haruna Hana","Haruna Kawakita","Haruno Ando","Haruno Morisaki","Haruno Ruru","Harura Mori","Haruse Momona","Haruto Terahashi","Haruyo Mocha","Hashimoto Arina (Arata Arina)","Hasui Rin","Hasumi Claire","Hatsumi Saki","Hatsune Minori","Hayano Uta","Hayato Tsuji","Hazuki Hina","Hazuki Mayu","Hazuki Mion","Hazuki Moe","Hazuki Sano","Hibiki Amemiya","Hibiki Hoshino","Hibiki Natsume","Hibiki Otsuki","Hibiki Rika","Hibiki Tamura","Hibikiren","Hibino Uta","Hidai","Hideyuki Setsune","Higashi","Higashi Mika","Hiiragi","Hiiragi Momiji","Hikari Aozora","Hikari Hime","Hikari Mitsui","Hikari Mizusumi","Hikari Ninomiya","Hikari Ogura","Hikari Sena","Hikari Takifuyu","Hikaru Harukaze","Hikaru Ikuno","Hikaru Imada","Hikaru Konno","Hikaru Minazuki","Hikaru Miyanishi","Hikaru Toda","Himari","Himari Asada","Himari Ayase","Himari Kinoshita","Himari Kosaka","Himari Momose","Himari Ozuki","Hime Hayasaka","Himekawa Kanon","Himeno Juri","Himeoka Shia","Hina Kawai","Hina Kusakabe","Hina Nanami (Hina Nanase)","Hina No Kanon","Hina Tsukino","Hinagata Mikuru","Hinako Higashimine","Hinako Matsui","Hinako Mori","Hinako Seto","Hinako Suga","Hinami Fujimori","Hinami Meguro","Hinami Narizawa","Hinano Iori","Hinano Kamisaka","Hinano Kuno","Hinano Miki","Hinata Aino","Hinata Hikage","Hinata Kimitsuka","Hinata Koizumi","Hinata Tachibana","Hinata Yuna","Hinata Yura","Hinata Yuzuki","Hirahana","Hirayama Hana","Hiroi Umi","Hirose Miyu","Hisae Yabe","Hitomi (Hitomi Tanaka)","Hitomi Enjo","Hitomi Hoshitani","Hitomi Katase","Hitomi Mochizuki","Hitomi Ryo","Hiyori Nosaka","Hiyori Sasakura","Hiyori Yoshioka","Hojo Asahi","Hoka Nakayama","Hoka Yonekura","Holy Skylark","Honami Hazuki","Honami Takahashi","Honda Cape","Honda Hitomi","Honda Peach","Honda Riko","Honda Tsubaki","Honjo Hana","Honjo Suzu","Honka Saito","Hono Wakamiya","Hono Wakana","Hono Watanabe","Honoka Ashina","Honoka Mihara","Honoka Tsujii","Horio","Hosaka Eri","Hoshi Fuyuka","Hoshichi Nanami","Hoshino Akari","Hoshino Mami","Hoshino Natsutsuki","Hoshino Nene","Hoshino Sumire","Hosho Lily","Hotaru Nogi","Hyakuninka","Hyokori","Ian Hanasaki","Ichiba Reika","Ichika","Ichika Hoshimiya","Ichika Kamihata","Ichika Kasagi","Ichika Matsumoto","Ichika Nagano","Ichika Nanjo","Ichika-Sensei","Ichinose Ram","Iguchi","Ikeda","Ikeda Kei","Ikegami Otoha","Ikumi Kondo (Ikumi Kondo)","Ikunomachi","Ikuo Yamamoto","Ikuta Town","Iori Furukawa","Iori Hane","Iori Nanase","Iori Tsukimi","Ippei Nakata","Isedon Uchimura","Ishihara Blue","Ishikawa Mio","Isoyama Road","Itagaki","Italian Takahashi","Ito","Ito Seika","Itoi Ruka","Ittetsu Suzuki","Iwasawa","Izumi Momoka","Izumi Ran","Izumi Sakuma","Japan-U.s.","Jay.","Jin Yuki","Jogasaki Momose","Johnny Okamoto","Juice Type","Julia","Jumonji","Jun Hosaka","Jun Ichikawa","Jun Mizukawa","Jun Odagiri","Jun Suehiro","June Lovejoy","Junkichi Kashiwagi","Juri Mitsumori","Kachikachi Yamada","Kaede Fua","Kaede Fuyutsuki","Kaede Hinata","Kaede Karen (Tanaka Lemon)","Kaede Okui","Kaede Sakuma","Kagami Sara","Kaho Imai","Kaho Shibuya","Kaho Shirahama","Kaho Tamaki","Kahoku Ema","Kaichi Konno","Kaito Kitamura","Kajio Uta","Kamejiro","Kami Kentaro","Kamiki Mia","Kamikiran","Kamiya Mitsuki","Kana Hiiragi","Kana Imai","Kana Kusakabe","Kana Kusunoki","Kana Mito","Kana Miyashita","Kana Momonogi","Kana Morisawa (Kanako Iioka)","Kana Tamura","Kanade Hayasaka","Kanae Kawahara","Kanae Lennon","Kanae Mizuki","Kanae Nozomi","Kanae Ruka","Kanae Yumemi","Kanako Hamabe","Kaname Aya","Kaname Momojiri","Kanata Toumi","Kanna Fuji","Kanna Mimai","Kanna Misaki","Kanna Sasaki","Kanna Shinozaki","Kanno Sayuki","Kano Amano","Kano Sawano","Kanohana","Kanon Hazuki","Kanon Ichikawa","Kanon Kanade","Kanon Kinofuki","Kanon Mashiro","Kanu Arisu","Kaori","Kaori Iiyama","Kaori Inaba","Kaori Mori","Kaori Yamamoto","Kaoru Shimazu","Kaoru Yasui","Karen Asahina","Karen Ishida","Karen Kaede","Karen Mifune","Karen Nagase","Karen Otoha","Karen Otori","Karen Usami","Karina Nishida","Karina Tanida","Kasane Saito","Kashii Hanano","Kashii Kaoru","Kasuga Ena","Kasumi","Kasumi Kaho","Kasumi Matsumaru","Kasumi Saiki","Kasumi Tsukino","Kasumi Yuai","Kato Hino","Katsuragi Haruka","Kawaei Yui","Kawaguchi Cherry Blossoms","Kawai Asuna","Kawakami Nanami","Kawakita Meisa","Kawam","Kawamura","Kawana Ai","Kayo Iwasawa","Kazu Takashima","Kazuhana Kurokawa","Kazuhana Seta","Kazuma","Kazusaki Kuno","Kazuya Sawaki","Ken Matsumoto","Ken Shimizu","Kenji Nakahori","Kenta","Kenta Kudo","Kento Hoshi","Kettle","Kiho Hoshina","Kiho Kanamatsu","Kiki Shiina","Kimika Ichijo","Kimishima Mio","Kimura Aiko","Kinoshita Ayame","Kinoshita Ririko","Kinouchi Nanaha","Kira","Kirch","Kiriko Imato","Kirioka Satsuki","Kirishima Reona","Kiritani Festival","Kiritani Nao","Kiryu Tamho","Kisaki Alice","Kisaki Nana","Kishi Aino","Kita Kouji","Kitano Sho","Kitaoka Karin","Kiyoha","Kiyomiya Renai","Kizaki Jessica","Kobayakawa Reiko","Kodama Nanami","Koharu Shiina","Kohinata Meru","Koibuchi Momona","Koikawa Momo","Koiro Yuki","Koiumi Sasaki (Koi Mukai)","Koizumi (Mari Koizumi)","Kojima Miko","Kokomi Hoshinaka","Komatsu Sora","Komatsumoto","Komukai Minako","Konatsu Kashiwagi","Konatsu Shida","Kondo Mumu","Konoe Tasaki","Konomi Hirose","Konomi Kimura","Koshii","Kosuzu Mikan","Koto Sakura","Kotone Ayase","Kotone Fuyue","Kotone Tsukino","Kotone Umekawa","Kotoneka","Koume","Koyoi Konan","Kozue Fujita","Kozue Nakano","Kozue Tokita","Kumi Koizumi","Kunio Katayama","Kuraki Hana","Kuraki Shiori","Kurata Mao","Kuribo","Kuroki Reina","Kurosaki Hana","Kurumi Momose","Kurumi Takimoto","Kyoka Tachibana","Kyoko Kubo","Kyoko Yabuki","Lara Kudo","Lariat Kurokawa","Lauren Hanakoi","Leader","Left Left","Leila Fujii","Leona Kasai","Light Blue Noah","Lily Haruka","Lily Heart","Lima Arai","Love Ria","Love Treasure Tin","Loves","Lumina Sena","Luna Kamino","Maaya Irita","Mahina Amane","Mahiro Ichiki","Mahiro Tadai","Maho Fujiwara","Mai Arisu","Mai Fuyuki","Mai Hoshikawa","Mai Nanami","Mai Nanase","Mai Onodera","Mai Shiomi","Mai Shirakawa","Mai Yahiro","Maihara Sei","Maika Asai","Maika Hiizumi","Maika Kotani","Maiko Ayase","Maiko Kashiwagi","Maina Ayase","Maina Miku","Maina Miura","Maina Shiraha","Maina Yuuri","Maki","Maki Izuna","Maki Kyoko","Maki Sakashita","Maki Tomoda","Mako Iga","Makoto","Makoto Nojima","Makoto Toda","Mami Kotomiya","Mami Nagase","Mami Sakurai","Mami Zenba (Mami Mashiro)","Mana Sakura","Manami Kawamura","Manami Kudo","Manami Oura","Manami Yano","Manjiro Gaku","Manjiro Yamada","Mao Hotta","Mao Ito","Mao Takanashi","March","Mari Kagami","Mari Koharu","Mari Rinatsu","Mari Ruri","Mari Takasugi","Mari Ueto","Maria Aine","Maria Himesaki","Maria Nagai","Maria Ousawa","Maria Valentine","Maria Yumeno","Marie Konishi","Marika Kobayashi","Marika Watanabe","Mariko Koto","Mariko Sada","Marimon","Marin Araki","Marin Hinata","Marina Ikeda","Marina Nishio","Marina Shiraishi","Marina Yakuno","Marina Yuzuki","Mario","Marisa Aise","Maru Rare","Maru Tsuji","Marui Moeka","Mary Tachibana","Masaaki Kawagoe","Masahiro Tabuchi","Masahiro Ueda","Masakazu Oshino","Masam","Masato Ichijo","Masato Sawachi","Masked","Masuzu Mita","Matsumine Kohaku","Matsumoto Mei","Matsuno Ran","Matsuoka Tin","Matsushita Riko","Maya Kikuchi","Mayu Horizawa","Mayu Minami","Mayu Misaki","Mayu Onodera","Mayu Suzuki","Mayu Suzune","Mayuka Yao","Mayuki Ito","Mayumi Sanada","Megu Yokomine","Megumi Suzuki","Meguri (Meg Fujiura)","Meguro Meguro","Mei Aise","Mei Hayashi","Mei Itsukaichi","Mei Mitsuki","Mei Miyajima","Mei Satsuki","Mei Tosei","Mei Uesaka","Mei Washio","Meika Nanba","Meiko Nakao (Noa)","Mica Sky","Michi-Kun","Michikyuten","Michiru Kujo","Migrant Style","Miharu","Miharu Kawada (An Mita)","Miharu Usa","Mihina (Azumi Hina, Nagai Mihina)","Miho Kanno","Miho Tono","Miike Koharu","Miina Konno","Miina Tsuji","Miina Wakatsuki","Mika Horiuchi","Mika Sumikawa","Mikako Hori","Mikan Kururugi","Miki Akai","Miki Kanna","Miki Matsuzaka","Miki Mihama","Miki Sanada","Miki Yamase","Mikio Ikenuma","Mikoshiba Mika","Mikoto Kiwa","Miku Abeno","Miku Arima","Miku Ikuta","Mikuru Shiiba","Mina Aise","Mina Kitano","Minako Kirishima","Minami Ahn","Minami Aizawa","Minami Fujii","Minami Hatsukawa","Minami Hinano","Minami Kojima","Minami Kozue","Minami Maeda","Minami Mizuhara","Minami Nakajima","Minami Peach","Minami Rina","Minami Sawakita","Minami Shirakawa","Minami Tsubasa","Minami Umeda","Minamihata Souka","Minamikyo","Minamizawa Umika","Minamo","Minano Mirai","Minase Rita","Minato Haru","Minato Sakuragi","Minato Wave","Minori Kawana","Minori Ozaki","Minoru Kumichi","Minoru Tojo","Minoshima Tour","Mio Adachi","Mio Aizawa","Mio Fujiko","Mio Futaba","Mio Ichijo","Mio Kayama","Mio Kuon","Mio Mao","Mio Matsuoka","Mio Meg","Mio Morishita","Mio Ueshiro","Mio Yukihira","Mion","Mion Sakuragi","Mion Usami","Miona Makino","Miori Akimoto","Miori Hara","Mirai Natsume","Mirei Aoi","Mirei Shinonome","Mirei Uno","Miria Hayama","Mirina Kishinaga","Miru","Miru Sakamichi","Misa Kyono","Misaki Hikari","Misaki Sonoka","Misaki Sound","Misaki Sugisaki","Misaki Tsukimoto","Misono Waka","Misuzu Kawana","Misuzu Mifune","Misuzu Otowa","Misuzu Takeuchi","Mita Sakura","Mitchie","Mito Tsukino","Mitoma Umi","Mitsu Higuchi","Mitsu Konoha","Mitsugu Someshima","Mitsuha Nose","Mitsuha Tomorrow","Mitsuha Yayoi","Mitsuki Chigusa","Mitsuki Maya","Mitsuki Momota","Mitsuki Nagisa","Mitsuko Ueshima","Mitsumi Kyou","Mitsuri Nagahama","Miu Arioka","Miu Harutani","Miu Nakamura","Miu Shirahama","Miu Susaki","Miura Eriko","Miyabe Ryoka","Miyabi Inamori","Miyano Sakura","Miyazaki","Miyazaki Aya","Miyoshi Yuuka","Miyoshi Yuzuka","Miyu Aizawa","Miyu Amano","Miyu Imai","Miyu Inamori","Miyu Kanade","Miyu Kiyohara","Miyu Misaki","Miyu Oguri","Miyu Sasaki","Miyu Yanagi","Miyuki Arisaka","Miyuki Sakura","Miyuki Sakurai","Mizuhara Wako","Mizuho Aoi","Mizukawa Violet","Mizuki Hayakawa","Mizuki Igarashi","Mizuki Kaori","Mizuki Narasaki","Mizuki Sakuno","Mizuki Shida","Mizuki Shirayuki","Mizuki Yayoi","Mizuno Chaoyang","Mizuno Nanoha","Mizutani Aoi","Mizutani Pear Tomorrow","Mochizuki","Mochizuki Fuuka","Mochizuki Nono","Moe Sakakibara","Moehisa Hishinuma","Moisturizing","Moka Ayase","Momo","Momo Inoue","Momo Misono","Momo Ninomiya","Momo Shiraishi","Momoe Horikita","Momoe Mikoto","Momoka Akari","Momoka Kagura","Momoka Kato","Momoka Ogawa","Momoko Isshiki","Momona Sakuraba","Momos Marina","Momosaki Miiro","Momosaki Noah","Monami Bell","Monami Onizuka","Mongo","Moon Princess Sara","Mori Hotaru","Mori Nanako","Morinaga Iroha","Morishita Kotono","Morning Sea","Mukai Ai","Murkaise","Muscle Sawano","Mutan","Nagamine Tsubaki","Nagano Suzu","Nagase Minamo","Nagi Hikaru","Nagi Yasaka","Nagisa Asami","Nagisa Koio","Nagisa Koizumi","Nagisa Shiraishi","Nagisa Takagi","Nagisa Tanimura","Naho Hazuki (Naho Hazuki)","Naho Kado","Naho Ozawa","Nakajo Rino","Nakamaru Future","Nakano","Nami Aoi","Nami Hoshino","Nami Kuroki","Nami Nanami","Nami Sawaguchi","Nami Togawa","Namiki Toko","Nana Aida","Nana Ayami","Nana Maeno","Nana Misaki","Nana Miura","Nana Tanaka","Nana Yagi","Nanaho Kase","Nanaka Kosaka","Nanako","Nanako Miyamura","Nanami Hirose (Natsumi Horiguchi)","Nanami Matsumoto","Nanami Mihi","Nanami Mineda","Nanami Misaki","Nanami Nakamori","Nanami Ogura","Nanami Shiina","Nanami Tina","Nanami Yua","Nanao God","Nanasawa Mia","Nanase Alice","Nanase Aoi","Nanase Sinon","Nanno Sora","Nano Ogasawara","Nano Yazawa","Nao Aizuki","Nao Jinguji","Nao Masaki (Momo Kaede, Natsu Ando)","Nao Mizushiro","Nao Wakana","Naoki Yuuki","Narcisse Kobayashi","Narimiya Iroha","Narita Kanako","Narita Tsumugi","Narration Performance","Narumi Hirose","Narumi Koyuki","Natsu","Natsu Hanabuchi","Natsu Igarashi","Natsu Sano","Natsu Shibuya","Natsu Tojo","Natsuki Hikaru","Natsuki Kisaragi","Natsuki Maron","Natsuki Takeuchi","Natsuki Yokoyama","Natsuki Yume","Natsuko Kayama","Natsuko Mishima","Natsukuri Rio","Natsume Airi","Natsume Reika","Natsume Saiharu","Natsumi Kanna","Natsuo Natsu","Natsuo Tohno","Natsuya Eru","Natsuya Togawa","Natural Mizuki","Nene Misumi","Nene Sakura","Nene Yoshitaka","New Serena","Newlywed Yuuka","Niagara Sho","Nick","Nico Kawagoe","Nikaido Rei","Nina Nishimura","Ninety-Nine Mei","Nishino Megu","Nishino Otone","Nishino Serina","Nissen Maika","Nitori Hina","Nitta Snow","Noa Eikawa","Noao Hazuki","Nomiya Ann","Nonose Ai","Nonoura Warm","Noriko Hoshi","Noriyuki Oshii","Nozomi Arimura","Nozomi Ashida","Nozomi Hazuki","Nozomi Higashi","Nozomi Ikuta","Nozomi Ishihara","Nozomi Kitajo","Nozomi Mikimoto","Nozomi Osaka","Nozomi Shirahama","Nozomi Suzuki","Nozomi Tanihara","Oba Yui","Obedient","Oda Mako","Ogura Mikine","Oguri Misao","Ohashi Miku","Okinomiya Nami","Okre","Omura","One","Orihara Honoka","Orin","Oryo","Osamu Osamu","Ota","Otani","Otoha Amu","Otoha Love","Otori Miyu","Otsu Alice","Otsuka Gyokudo","Ouka Rin","Oyo Nakano","Paradise Mina","Pear Flower","Pentagram","Perfume Jun","Pierre Sword","Princess Hanamiya","Puchin","Pure White Ayei","Pure White Fluffy","Pure White Here","Pure White Minori","Purple Fujisaki","Putyan","Qbee","Rabbit","Rabbit Kento","Rainbow Color","Ran Himeno","Ran Kikuno","Ran Kosaka","Ran Nanase","Ranger Kaburagi","Ranka","Ranran","Ranran Fujii","Rara","Rara Shinozaki","Really","Rei Aoki","Rei Hanamiya","Rei Kamiki","Rei Kimura","Rei Kuroshima","Rei Kuruki","Rei Misumi","Rei Saegusa","Rei Shiratori","Rei Tamaki","Reika Makino","Reika Takeda","Reika Toyoda","Reika Wakana","Reiko Himekawa","Reiko Kitagawa","Reiko Mine","Reiko Sawamura (Honami Kosaka, Masumi Kosaka)","Reiko Seo","Reimi Hasegawa","Reimi Saegusa","Reina Dan","Reina Makino","Reina Sumi","Reina Taozono","Remi","Remu Suzumori","Ren Ayanami","Ren Ichinose","Rena Aoi","Rena Fukiishi","Rena Hasegawa","Rena Kodama","Rena Miyashita","Rena Munakata","Rena Sakuragi","Renka Saeki","Renka Yuzuki","Reno Kiyomi","Reo Fujisawa","Ria Kashii","Ria Oido","Ria Yamate","Ria Yoshizawa","Ria Yuzuki","Riame Nagata","Rian Matsunaga","Rie Miyagi","Rie Takeuchi","Rieko Hiraoka","Riena Ninomiya","Riho Fujimori","Riho Matsumoto","Riho Shirahashi","Riho Shishido","Riho Takahashi","Riina Aizawa","Riisa Kisaragi","Rika Aimi","Rika Amemura","Rika Goto","Rika Sano","Rika Usui","Rika Yumeri","Riko Hashimoto","Riko Momose","Riko Tokushima","Riku Aizawa","Riku Ichikawa","Rima Mashiro","Rimu Yumino","Rin","Rin Amemiya","Rin Asahi","Rin Asuka","Rin Azuma","Rin Hachimitsu","Rin Ikuta","Rin Kira","Rin Miyazaki","Rin Natsuki","Rin Ogawa","Rin Sakihara","Rin Sakuragi","Rin Usami","Rina Aoi","Rina Ayana (Akari Nanami)","Rina Ishihara","Rina July","Rina Masako","Rina Otomi","Rina Takase","Rinka Mizuhara","Rinka Natsume","Rinka Ono","Rinka Tahara","Rinko Hanayagi","Rinne","Rinne Mochizuki","Rino Kirishima","Rino Sakai","Rio","Rio Asahi","Rio Harusawa","Rio Kuriyama","Rio Miyachi","Rio Ryukawa","Rio Sakamoto","Rion","Rion Hiiragi","Rion Izumi","Rion Sono","Riona Hirose","Riona Kudo","Riri Koda (Miri Koda, Miki Iwashita)","Riri Nanatsumori","Riri Okamoto","Ririka Tsukishiro","Rodin Fuji","Rokka Ono","Rokuka Noah","Rui Hizuki","Rui Ichinomiya","Rui Miura","Rui Miyamoto","Rui Otokoto","Rui Shidou","Rui Shinomiya","Ruisa Miyakozuki","Ruka Aida","Ruka Inaba","Rukawa Haruka","Runa Shimotsuki","Ruri Kobato","Ruri Saijo","Ruru Mishiro","Rurucha.","Ryo Aoki","Ryo Kurihara","Ryo Sawai","Ryo Tsukimi","Ryoichi Sasaki","Ryoko Iori","Ryoko Izumi","Ryoko Murakami (Rikako Nakamura, Naho Kuroki)","Ryota Inoue","Ryouka Walnut","Ryu Enami (Ryu)","Ryukawa Evening","Saa Futaba","Saaya Kirijo","Sachika Akimoto","Sachiko","Sadafumi Ishikawa","Sae Fujiki","Saeko Matsushita","Saho Shinozaki","Saika Kawakita","Saionji Mio","Sajihanzo","Sakai Mio","Saki Aikawa","Saki Kasai","Saki Kiyono","Saki Mizumi","Saki Oishi","Saki Okuda","Saki Sasaki","Saki Shinkai","Sakikazu Sasaki","Sakuma Tsuna","Sakura Kamiya","Sakura Kirishima","Sakura Mahiru","Sakura Mio","Sakura Miura","Sakura Moko","Sakura Momo","Sakura Okina","Sakura Suzuka","Sakura Tsuji","Sakura Tsukishima","Sakura Yuno","Sakurada Momoha","Sakurano Momo","Samejima","Sana Matsunaga","Sana Minase","Sana Mizuhara","Sanadakyo","Sanae Kubota","Sanae Kurihara","Sannomiya Tsubaki","Sano","Santama","Saori Tsuji","Sara Aizawa","Sara Isshiki","Saran Ito","Sari Kosaka","Sarina Kurokawa","Sarina Momonaga","Sarina Toyama","Satomi Miyamoto","Satomi Oka","Satomi Suzuki","Satomi Yuria","Satoumi Yuhi","Satsuki Kamimura","Satsuki Kuriyama","Satsuki Nanao","Satsuki Sakura","Satsuki Toyooka","Satsuki Yura","Sawa Nonoka","Sawa Yamashita","Sawaguchi Shino","Saya Endo","Saya Tsukamoto","Sayaka","Sayaka Hoshino","Sayaka Minobe","Sayaka Nito","Sayaka Otohaku","Sayama Love","Sayu Nanaha","Sayu Nanahara","Sayuri Hayama","Sayuri Horiguchi","Sea ​​Bream","Seigo Hashimoto","Seika Igarashi","Seika Toyosaki","Seira Kuwahara","Seiri Toa","Semen Jiro","Sengoku Monaka","Seo Rin","Serena Tsutsumi","Seri Orimoto","Serina Usui","Seto Kanna","Seven Blues","Shallow Sea","Shigeo Tokuda","Shiho Aoi","Shiho Egami","Shiho Terashima","Shihori Endo (Shihori Endo)","Shihori Kotoi","Shiina Eru","Shikano Amo","Shimeji Mushroom","Shimiken","Shimokawa Tsumugi","Shina Kiki","Shingo Kuga","Shinji Hirai","Shinji Osawa","Shinji Yano","Shinkawa Sky","Shinna Nakamori","Shino Mayu","Shinobu Oishi","Shinoda Yu","Shinohara Iyo","Shinomiya Nene","Shinon Mizutani (Rio Fujisaki)","Shinonome Reiya","Shinto Takahashi","Shinya Matsuyama","Shio Sato","Shiokawa Sea Urchin","Shion Nishikai","Shiori Hirai","Shiori Kamisaki","Shiori Mamiya","Shiori Minami","Shiori Mochida","Shiori Nogami","Shiori Tsukada","Shiori Yorimoto","Shiraishi Nami","Shiraishi Plane","Shiraiwa Fuyumoe","Shirakami Sakka","Shirakawa Hanasei","Shiraki Yuko","Shiramine Ikumi","Shiramine Miu","Shirasaki Suirei","Shiratama Dango","Shiro Kitayama","Shishio","Shitara Yuuhi","Shizuka","Shizuka Momoi","Shizuku Kashiwagi","Shizuku Kawakami","Shizukutsuki Heart Cherry Blossom","Shizune Morisaki","Sho Nishino","Shoko Akase","Shoko Akiyama","Shoko Matsumoto","Shoko Takahashi","Shore","Short","Shota Chisato","Shuji Kusano","Shuka Katayose","Shun Sakuragi","Shunka Miyanoki","Small Flower","Snow Moon","Snow White Hinano","Soa","Sonoda","Sora Honda","Sora Kamikawa","Sora Mikumo","Sora Nakagawa","Sora Shiina","Sota Asami","Sound","South Iroha","Southern Amane","Spicy","Stand On Ones Feet","Star Ameri","Starry Sky","Sugiura Bokki","Sugiyama","Sukezaneheita","Sumire Aisaka","Sumire Kuramoto","Sumire Kurokawa","Sumire Mihara","Sumire Minato","Sumire Shiratori","Sumire Takikawa","Summer Sky Rika","Summer Yagi Satsuki","Sunao Kui","Suzu Aikawa","Suzu Mitake","Suzu No Ie Rin","Suzu Otonashi","Suzu Yamai","Suzuki Koharu","Suzume Mino","Suzumura Airi","Suzuna Nami","Suzune Kiritani","Suzune Nico","Suzuno Uto","Tachibana Iori","Tachibana Shizune","Tact","Tae Kosaka","Takaboshi Nagisa","Takao Kaneda","Takarada Monami","Takashi Haneda","Takashi Yoshimura","Takehiro Tomiyasu","Takeshi Oshima","Taki Yuina","Takiguchi","Takimoto","Takimoto Shizukuha","Takonyan","Talao","Tamaki Kurumi","Tamari Yamaguchi","Tameo Sueto","Tanaka","Taniguchi Shuka","Tano Yu","Taro Iwashita","Tatsu","Tatsumi Yui","Tatsuya Kirishima","Tear","Tech","Tekuno","Ten Bundles","Tenga","Tenharu No Ai","Tenjin Hagoromo","Terada Here","Tetsu Kamiyama","Tetsuya Hatanaka","Tetsuya Ichikawa","There Is Inari","Three Good Poems","Tj Honda","Toba Iku","Toko Yoshinaga","Tokunaga Bookmark","Tomifumi","Tomita","Tomoe Hikari","Tomohiro Abe","Tomoka Akari","Tomoko Kansaka","Tomoma Okumura","Tomomi Okanishi","Tomorrow Future","Tomorrows Flower","Tonga","Tonohanarin","Tony Oki","Tooru Ozawa","Top One Flower","Tortilla Suzuki","Toshiki Saeyama","Touha Shiraishi","Towa Chikawa","Toy Boy Aizawa","Toyohiko Ishibashi","True North Prayer","Tsubaki Haruna","Tsubaki Kato (Kaoru Natsuki)","Tsubaki Rika","Tsubasa Hachino","Tsubasa Mai","Tsubomi Mochizuki","Tsugumi Matsuzaka","Tsujimura","Tsukasa Aoi","Tsukasa Fujino","Tsukasa Hirata","Tsukasa Nagano","Tsukimi Wakaba","Tsukino Chrollo","Tsukino Luna","Tsukino Sakura","Tsukinoe Sui","Tsumugi Akari","Tsuyopon","Tyson","Ueda Sana","Umi Hachiko","Umi Natsukawa","Umi Oikawa","Umino Firefly","Umizusaki Style","Umpai","Unexplored","Unno Salmon Roe","Uno Kanna (Abe Kanna)","Urakami Hinori","Uruki Sarara","Usami Sui","Usui Pass","Waka Natsuki","Waka Ninomiya","Wakaba Onoe","Wakamiya","Wakana Sakura","Wakatsuki Iroha","Wakatsuki Moa","Water Leaf","White Capital Four Seasons","White Flower","White Flowers","White Peach Hana","Wolf Tanaka","Yamada Suzuna","Yamashita Miyu","Yamori Wakana","Yasu Daikichi","Yay Takashima","Yayoi Beach","Yo Ashida","Yoda Hikage","Yoda Rin","Yoha Ishikawa","Yoji Agawa","Yokomiya Nanami","Yonezu","Yoshii Miki (Ryoko Izawa, Miki Yoshii)","Yoshimi Nitta","Yoshino Moriya","Yoshio Umeda","Yoshiya Minami","Yotsuba Kominato","You And Ayumi","Youku","Yu Asakura","Yu Hironaka","Yu Kawakami (Shizuku Morino)","Yu Konishi","Yu Kuroi","Yu Sasamoto","Yua Asakura","Yua Fukuda","Yua Mikami","Yua Nanato","Yua Shimizu","Yuai Kana","Yubi On","Yui Amanatsu","Yui Haruna","Yui Hatano","Yui Kato","Yui Kawagoe","Yui Mihama","Yui Miho","Yui Nagase","Yui Nishikawa","Yui Nonami","Yui Sayama","Yui Shirasaka","Yui Tojo","Yui Tomita","Yui Yamaguchi","Yuika Onozaka","Yuina Mitsuki","Yuji Yamada","Yuka Aota","Yuka Chiba","Yuka Hirose","Yuka Honjo","Yuka Ichii","Yuka Mizuno","Yuka Oshima","Yuka Tada","Yukari Miyazawa","Yukari Orihara","Yukari Shizuki","Yuki And A","Yuki Fukuda","Yuki Hanano","Yuki Hiiragi","Yuki Misa","Yuki Mizuki","Yuki Rino","Yuki Seijyo","Yuki Shizuku","Yuki Suzu","Yuki Takeuchi","Yuki Wakaba","Yuki Yoshizawa","Yukimura Izuki","Yukimura Kina","Yukina Midwinter","Yukine Nagasaki","Yukine Sakuragi","Yukino Eru","Yukis","Yukishiro Ichiho","Yukishiro Miho","Yuko Haruno","Yuko Ono","Yukyun","Yuma Asami","Yuma Kouda","Yuma Sano","Yume Kotoishi","Yume Nikaido","Yume Nishimiya","Yume Takeda","Yumeno Aika","Yumi Aikawa","Yumi Anno","Yumi Kazama","Yumi Nagase","Yumi Nijimura","Yumika Saeki","Yumiko Sakura","Yuna Hasegawa","Yuna Hayashi","Yuna Hinano","Yuna Kitano","Yuna Mitake","Yuna Mori","Yuna Ogura","Yuna Shiina","Yuno Asahi","Yuno Kisaragi","Yuno Yume","Yura Asakura","Yura Kana","Yura Kano","Yura Kudo","Yuri Adachi","Yuri Hanai","Yuri Hirose","Yuri Ikuta","Yuri Kudo","Yuri Nikaido","Yuri Sasahara","Yuri Shinomiya","Yuri Tadokoro","Yuria Yoshine","Yurika Hiyama","Yuriko Takazono","Yurina Wakabayashi","Yurine Tsukino","Yurira","Yusuke Nishijima","Yuta Aoi","Yuta Imai","Yuta Shibuya","Yuto Izaki","Yuu Kitayama","Yuuha Kiriyama","Yuuka Murakami","Yuuna Himekawa","Yuuri Aise","Yuuri Asada","Yuuri Kirika","Yuuri Oshikawa","Yuuto Kuroda","Yuya Kubota","Yuyu Esumi","Yuzu Fujita","Yuzu Shirakawa","Yuzuru Yuuki"];
const CURATED_ACTORS_SET = new Set(CURATED_ACTORS_LIST.map(a => a.toLowerCase()));
const CURATED_ACTOR_NATIVE_MAP = {"aika":"Aika Miura","mao ito":"Yuki Fujikawa, Susanna, Yuuki Tanihara","nozomi hazuki":"Kokoro Tsukino, Kokoro Hayama"};
const CURATED_CATEGORIES_LIST = ["16 Hours Or More","1pondo","30 Years Old","4 Hours Or More","40 Years Old","4K","8Kvr","Acme Orgasm","Acting","Actress Collection","Adopted Daughter","Adultery","Advertising Idol","Aesthetics And Massage","Affair","Ai-Generated Works","Anal Sex","Anal Sex (Cross-Dressing Man)","Anchorwoman","Animation","Anus","Aphrodisiac","Apron","Artist","Asian Actress","Athlete","Aunt","Av Actress","Baby Face","Back","Ball Gag","Bareback","Bathing","Bathtub","Beautiful Breasts","Beautiful Butt","Beautiful Girl","Beautiful Legs","Beautiful Mature Woman","Beautiful Woman","Best","Best Porn","Big Ass","Big Boobs","Big Breast Fetish","Big Breasts","Big Pennis","Big Tits","Bishri","Bitch","Black Hair","Black Male Actor","Blond","Blonde","Blow Mono","Blowjob","Bonus Images Included","Braless","Breast Milk","Bride","Bride / Young Wife","Bronze","Brown Hair","Bubble Bath","Bubble Socks","Bukkake","Bunny Girl","Business Clothing","Butt Fetish","By Idol","Call Girl","Campus Story","Candle","Car Sex","Caribbeancom","Caribbeancompr","Catwoman","Celebrity","Censored","Cheating","Cheating / Cuckold","Cheating Wife, Ntr, Cuckold","Cheerleaders","Cheongsam","Chief","Chijo","Childhood","Childish Face","Classic","Clinic","Close Up","Club Activity Manager","Collaborative Work","Collection","Coma","Confession Experience","Contribution","Cosplay","Couple","Creampie","Cruel","Cuckold","Cum In Mouth","Cunnilingus","Customs","Cute","Cute Little Boy","D Cup","Dance","Dark Style","Dating","Debut","Defecation","Delivery Only","Delusion","Dildo","Dirty Talk","Dirty Words","Distribution Only","Documentary","Doggy Style","Doll","Drink Urine","E Cup","Eat Pussy","Elder Sister","Emmanuel","Enema","English Subtitle","Entertainer","Erotic Photo","Esthetic Massage","Expose","Extreme Orgasm","F Cup","Face Ride","Fantasy","Fanza Limited","Fat Girl","father in law","favorite","Fc2","Fear","Female Boss","Female College Student","Female Doctor","Female Investigator","Female Ninja","Female Teacher","Female Warrior","Feminine","Fetish","Fighter","Fighting","Fingering","First Shoot","First Shot","First Time Filming","Fist","Flight Attendant","Foot Fetish","Footjob","Forced Blowjob","Foreign Actress","Foreign Object Penetration","Foreigner","Forty Years Old","Friend","Full Hd (Fhd)","G Cup","Gachinco","Gansha","Girl Guide","Glasses Girl","Grandfather","Grandma","Group Bukkake","Gym Suit","H Cup","Hair Salons And Massage Parlors","Hairlessness","Hameha","Hardcore","Harem","Hatsuura","Heyzo","High Quality Vr","High School Girl","Hit On Boys","Hit On Girls","Homosexual","Horse Riding","Hot Girl","Hot Spring","Hotel","Hotel Owner","How To","Humiliation","Hysteroscope","Ignoring","Imprisonment","In Love","Incest","Incident","Individual","Ingo","Instant Sex","Insult","Interview","Its Pretty Clean","Jav English Sub","Kimono","Kireina_Onesan","Kiss","Knee Socks","Kogal","Kounai Hassha","Lecturer","Lesbian","Lesbian Kiss","Limited Time","Lolita","Long Hair","M Female","M Male","Madou","Magical Girl","Maid","Male And Female Sex","Male Squirting","Maltreat","Married Woman","Mask","Massage","Massage Oil","Masturbate","Masturbation","Masturbation Support","Mature Woman","Mini Skirt","Mischief","Missy","Model","Mother","Mother Friend","Multiple Stories","Muscle","Naked Apron","Naughty4610","Nausea","Neat And Clean","New Student","Nice Ass","Nice Boobs","No Underwear","Nose Hook","Nothing","Ntr","Nurse","Ol","One Piece Dress","Oral Ejaculation","Oral Firing","Oral Sex","Ordinary Person","Orgy","Otaku","Outdoor Exposure","Pacopacomama","Pantyhose","Pantyhose Thing","Partner Exchange","Petite","Physical Education","Piledriver","Plot","Pornstar","Pregnant","Pregnant Woman","Premature Ejaculation","Pretty Girl","Princess","Private Teacher","Promiscuity","Promiscuous","Prostitute","Proud Pussy","Pure","Queen","Racing Girl","Ranko","Rape","Raw Sex","Realistic Version Of The Game","Receptionist","Reducing Mosaic","Reducing Mosaic English Subtitle","Rejuvenation Massage","Reproduce","Restraint","Ride","Sailor Suit","Salt Wipe","Science Fiction","Scold","Secretary","Selfie","Semen","Sex Friend","Sexy","Sexy Legs","Sf","Shame","Shaving","Short Hair","Short Skirt","Shower","Similar","Sister","Sistine","Slim","Slim Pixelated","Slim Waist","Slut","Sm","Small Breasts","Sneak Shots","Soapland","Soft Body","Sorority","Spanking","Sportswear","Squirting","Stepmother","Stewardess Ca","Stool","Subjective Perspective","Subordinate Or Colleague","Super Breasts","Swallow Sperm","Sweating","Sweet Ass","Swimsuit","Taiwan Model","Tall Lady","Tan","Teacher","Tentacle","Thanks Offering","Thirty","Tickle","Tied Up","Time Stops","Tit Job","Tits","Tokyohot","Torture","Toy","Transform To Heroine","Transgender","Transsexual","Transsexuals","Travel","Ultra Slim Pixelated","Uncensored","Uncensored leak","Underwear","Uniform","Urinate","Uterus","Various Occupations","Vibrating Egg","Vibrator","Vigne","Virgin","Vomit","Voyeur","Vr","Waitress","White Skin","Whites","Widow","Wife","Witch","With Bonus Video Only For Mgs","Xxxav","Yoga","Yokui","Young","Young Wife"];
const CURATED_CATEGORIES_SET = new Set(CURATED_CATEGORIES_LIST.map(c => c.toLowerCase()));
const DUPLICATE_VIDEO_CANONICAL_MAP = {};
// <GENERATED_SEO_DATA_END>

const CURATED_CATEGORY_CANONICAL_MAP = new Map(CURATED_CATEGORIES_LIST.map(c => [c.toLowerCase(), c]));
const SEO_ENRICHED_POSTS = { ...TEST_MOCK_ENRICHED_POSTS, ...SEO_ENRICHED_POSTS_SYNCED };

async function loadEnrichedPost(id, env, origin) {
  const key = String(id || '').trim();
  if (!key) return null;
  const inline = SEO_ENRICHED_POSTS[key];
  if (inline?.status === 'enriched') return inline;

  const numId = Number(key);
  if (!Number.isFinite(numId) || numId < 0 || !env?.ASSETS?.fetch) return null;
  const bucket = Math.floor(numId / ENRICHED_SHARD_SIZE) * ENRICHED_SHARD_SIZE;
  let bucketData = ENRICHED_BUCKET_CACHE.get(bucket);
  if (bucketData === undefined) {
    try {
      const res = await env.ASSETS.fetch(new URL(`/assets/seo/enriched/${bucket}.json`, origin));
      if (res && res.ok) {
        const parsed = await res.json();
        bucketData = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
      } else {
        bucketData = null;
      }
    } catch {
      bucketData = null;
    }
    if (ENRICHED_BUCKET_CACHE.size >= 16) {
      const oldestKey = ENRICHED_BUCKET_CACHE.keys().next().value;
      ENRICHED_BUCKET_CACHE.delete(oldestKey);
    }
    ENRICHED_BUCKET_CACHE.set(bucket, bucketData);
  }
  const entry = bucketData ? bucketData[key] : null;
  return entry?.status === 'enriched' ? entry : null;
}

async function loadDuplicateCanonicalSlug(id, env, origin) {
  const key = String(id || '').trim();
  if (!key) return null;
  if (typeof DUPLICATE_VIDEO_CANONICAL_MAP !== 'undefined' && DUPLICATE_VIDEO_CANONICAL_MAP[key]) {
    return DUPLICATE_VIDEO_CANONICAL_MAP[key];
  }
  if (CACHED_DUPLICATE_CANONICAL_MAP === null) {
    if (!env?.ASSETS?.fetch) return null;
    try {
      const res = await env.ASSETS.fetch(new URL('/api/duplicate-video-canonicals.json', origin));
      if (res && res.ok) {
        const parsed = await res.json();
        CACHED_DUPLICATE_CANONICAL_MAP = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } else {
        CACHED_DUPLICATE_CANONICAL_MAP = {};
      }
    } catch {
      CACHED_DUPLICATE_CANONICAL_MAP = {};
    }
  }
  return CACHED_DUPLICATE_CANONICAL_MAP[key] || null;
}

// Preserved outside GENERATED_SEO_DATA markers so sync-worker-seo-data.mjs never overwrites Kanji entities
const CURATED_ACTOR_KANJI_MAP = {
  'yua mikami': '三上悠亜',
  'eimi fukada': '深田えいみ',
  'arina hashimoto': '橋本ありな',
  'arata arina (hashimoto arina)': '新ありな (橋本ありな)',
  'kana momonogi': '桃乃木かな',
  'remu suzumori': '涼森れむ',
  'yui hatano': '波多野結衣',
  'anri okita': '沖田杏梨',
  'saeko matsushita': '松下紗栄子',
  'minami hatsukawa': '初川みなみ',
  'karen kaede': '楓カレン',
  'yura kano': '架乃ゆら',
  'tsukasa aoi': '葵つかさ',
  'ai uehara': '上原亜衣',
  'akiho yoshizawa': '吉沢明歩',
  'tsubasa amami': '天海つばさ',
  'tsumugi akari': '明里つむぎ',
  'minami aizawa': '相沢みなみ',
  'momo sakura': '桜空もも',
  'saika kawakita': '河北彩花',
  'mio ishikawa': '石川澪',
  'akari mitani': '美谷朱里',
  'yu shinoda': '篠田ゆう',
  'ayumi shinoda': '篠田あゆみ',
  'shoko takahashi': '高橋しょう子',
  'hibiki otsuki': '大槻ひびき',
  'riho fujimori': '藤森里穂',
  'yuna shiina': '椎名ゆな',
  'sora aoi': '蒼井そら',
  'maria ozawa': '小澤マリア',
  'jessica kizaki': '希崎ジェシカ',
  'nao jinguji': '神宮寺ナオ',
  'miru sakamichi': '坂道みる',
  'ichika matsumoto': '松本いちか',
  'rei kamiki': '神木麗',
  'riri nanatsumori': '七ツ森りり',
  'miu shiramine': '白峰ミウ',
  'yumi kazama': '風間ゆみ',
  'nanami misaki': '岬ななみ',
  'ayaka tomoda': '友田彩也香',
  'aika': 'AIKA'
};

function getCuratedActorNativeName(actorName) {
  const clean = decodeBasicEntities(actorName || '').trim().toLowerCase();
  if (!clean) return '';
  const kanji = CURATED_ACTOR_KANJI_MAP[clean] || '';
  const syncedAlias = (typeof CURATED_ACTOR_NATIVE_MAP !== 'undefined' && CURATED_ACTOR_NATIVE_MAP[clean]) ? CURATED_ACTOR_NATIVE_MAP[clean] : '';
  if (kanji && syncedAlias && !kanji.toLowerCase().includes(syncedAlias.toLowerCase())) {
    return `${kanji} (${syncedAlias})`;
  }
  return kanji || syncedAlias || '';
}

const CURATED_HOME_CATEGORIES = [
  'Uncensored', 'Uncensored leak', 'English Subtitle', '4K', 'Full Hd (Fhd)',
  'Cosplay', 'Mature Woman', 'Married Woman', 'Female Teacher', 'Female College Student',
  'Debut', 'Creampie', 'Big Breasts', 'Vr', 'Collection'
];

const CURATED_HOME_ACTORS = [
  'Yua Mikami', 'Eimi Fukada', 'Arata Arina (Hashimoto Arina)', 'Kana Momonogi',
  'Remu Suzumori', 'Saika Kawakita', 'Yui Hatano', 'Tsumugi Akari',
  'Minami Aizawa', 'Shoko Takahashi', 'Tsukasa Aoi', 'Anri Okita',
  'Saeko Matsushita', 'Minami Hatsukawa', 'Yura Kano', 'Julia',
  'Ai Uehara', 'Akiho Yoshizawa', 'Akari Mitani', 'Hibiki Otsuki'
];

function buildHomeHubLinksHtml(activeLang, labels) {
  const studioItems = ACTIVE_POPULAR_STUDIOS
    .filter(s => isIndexableTaxonomyTerm('studio', s, activeLang))
    .map(s => `<li><a href="/${activeLang}/studio?name=${encodeURIComponent(s)}">${escapeHtml(s)}</a></li>`)
    .join('');

  const categoryItems = CURATED_HOME_CATEGORIES
    .filter(c => isIndexableTaxonomyTerm('category', c, activeLang))
    .map(c => `<li><a href="/${activeLang}/category?name=${encodeURIComponent(c)}">${escapeHtml(c)}</a></li>`)
    .join('');

  const actorItems = CURATED_HOME_ACTORS
    .filter(a => isIndexableTaxonomyTerm('actor', a, activeLang))
    .map(a => {
      const nativeLabel = getCuratedActorNativeName(a);
      const display = nativeLabel && !a.includes(nativeLabel) ? `${a} (${nativeLabel})` : a;
      return `<li><a href="/${activeLang}/actor?name=${encodeURIComponent(a)}">${escapeHtml(display)}</a></li>`;
    })
    .join('');

  return `
    <nav aria-label="Popular Hubs & Studios" class="home-hub-links" style="margin-top: 20px;">
      ${studioItems ? `<section style="margin-bottom: 14px;"><h2 style="font-size: 1rem;">${escapeHtml(labels.studios)}</h2><ul style="list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 10px;">${studioItems}</ul></section>` : ''}
      ${categoryItems ? `<section style="margin-bottom: 14px;"><h2 style="font-size: 1rem;">${escapeHtml(labels.categories)}</h2><ul style="list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 10px;">${categoryItems}</ul></section>` : ''}
      ${actorItems ? `<section style="margin-bottom: 14px;"><h2 style="font-size: 1rem;">${escapeHtml(labels.actresses)}</h2><ul style="list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 10px;">${actorItems}</ul></section>` : ''}
    </nav>
  `;
}

const HUB_DESCRIPTIONS = {
  'uncensored': {
    title: 'Uncensored JAV Streaming Guide',
    paragraphs: [
      'Welcome to the premier archive of Uncensored JAV (Japanese Adult Video) streaming on MISSAV-J. Unlike standard broadcast releases that utilize digital mosaic processing in accordance with traditional domestic regulatory guidelines, uncensored releases showcase authentic, unfiltered footage preserved in pristine high definition and 4K master quality.',
      'Our collection spans legendary independent production houses, specialized overseas distribution labels, and exclusive uncompressed studio masters. Each title is cataloged with verified actress credits, authentic release dates, and high-bitrate streaming feeds to ensure an unparalleled viewing experience with zero buffer interruptions.',
      'Explore popular sub-genres, search by renowned performers, or browse newly remastered classic releases. All streams are optimized for seamless multi-device playback on mobile, tablet, and desktop displays.'
    ],
    relatedTags: ['FC2', 'Tokyo Hot', 'Caribbeancom', '1pondo', 'Heyzo', 'Uncensored Leaked']
  },
  'drama': {
    title: 'JAV Drama & Narrative Cinema Guide',
    paragraphs: [
      'Discover the rich storytelling traditions of Japanese cinematic adult drama. JAV drama productions emphasize compelling storylines, intricate interpersonal conflicts, authentic romantic tension, and atmospheric cinematography guided by seasoned industry directors.',
      'From suspenseful romantic thrillers to slice-of-life emotional narratives, drama titles feature nuanced performances from Japan\'s top award-winning actresses. High production values, realistic set design, and immersive soundtracks create a sophisticated cinematic journey.',
      'Filter through celebrated multi-part story arcs, critically acclaimed actress debuts, and contemporary narrative masterpieces streamed in crystal-clear audio and video.'
    ],
    relatedTags: ['Romance', 'Story-Driven', 'Cinematic', 'Office Lady', 'Married Woman']
  },
  'comedy': {
    title: 'JAV Comedy & Parody Entertainment',
    paragraphs: [
      'Experience the playful and lighthearted side of Japanese adult entertainment. The JAV comedy genre combines creative situational humor, playful role-playing scenarios, and witty banter that showcase performers\' charismatic comedic timing.',
      'Popular productions feature inventive variety-show concepts, comedic misunderstandings, and lively chemistry between leading performers and directors. These releases offer an uplifting and entertaining twist on standard adult themes.',
      'Enjoy high-energy entertainment packed with genuine laughter, vibrant staging, and delightful romantic comedy storylines.'
    ],
    relatedTags: ['Parody', 'Variety', 'Playful', 'Romantic Comedy', 'Amateur']
  },
  'romance': {
    title: 'Romantic JAV & Intimate Couple Storylines',
    paragraphs: [
      'Immerse yourself in heartfelt romantic JAV releases centered on mutual affection, gentle passion, and authentic emotional connection. This curated selection highlights respectful, tender dynamics and cinematic intimacy.',
      'Carefully crafted with soft aesthetic lighting, delicate musical scores, and genuine romantic chemistry, these titles offer a refreshing alternative emphasizing beauty and emotional depth.',
      'Browse beloved romance series, renowned couple storylines, and tender encounters from top-tier Japanese production studios.'
    ],
    relatedTags: ['Drama', 'Couples', 'Pure', 'Dating', 'Sweet']
  },
  'beautiful-mature-woman': {
    title: 'Mature Woman & Experienced Performers Hub',
    paragraphs: [
      'Appreciate the elegance, poise, and refined screen presence of Japan\'s most celebrated mature actresses. The Mature Woman genre remains one of the most enduring and prestigious categories in Japanese adult cinema.',
      'Featuring distinguished veteran performers renowned for their sophisticated acting, emotional depth, and charismatic screen presence, these films focus on mature relationship dramas, family sagas, and dignified romances.',
      'Stream iconic releases from renowned specialized labels celebrated for exceptional artistic standards and mature storytelling.'
    ],
    relatedTags: ['Married Woman', 'Housewife', 'Elegance', 'Drama', 'Widow']
  },
  'amateur': {
    title: 'Amateur & Debut Showcase Collection',
    paragraphs: [
      'Explore the authentic and unscripted world of Japanese amateur releases. Characterized by realistic documentary-style camerawork, spontaneous interactions, and genuine reactions, this category delivers unvarnished natural charm.',
      'Titles feature fresh debutants, personal interviews, and unpretentious settings that capture the genuine personalities and spontaneous moments of performers from across Japan.',
      'Enjoy unfiltered authenticity, natural dialogue, and fresh debut experiences streamed in high definition.'
    ],
    relatedTags: ['Debut', 'Documentary', 'Interview', 'Natural', 'Real Life']
  },
  'cosplay': {
    title: 'Cosplay & Themed Costume Fantasies',
    paragraphs: [
      'Step into the vibrant crossover between Japanese pop culture, anime aesthetics, and premium adult entertainment. The cosplay genre celebrates creative costuming, iconic character homages, and imaginative visual styling.',
      'Featuring meticulously tailored outfits—from futuristic heroines and gothic maids to fantasy warriors—these productions unite passionate fandom styling with high-end theatrical production values.',
      'Explore artistic role-play, elaborate fantasy sets, and stunning character tributes brought to life by top Japanese models.'
    ],
    relatedTags: ['Anime', 'Costume', 'Maid', 'Fantasy', 'Uniform']
  },
  's1': {
    title: 'S1 No.1 Style Official Studio Archive',
    paragraphs: [
      'S1 No.1 Style stands as the undisputed pinnacle of the modern Japanese adult video industry. Founded with a commitment to unmatched cinematic standards, S1 produces ultra-high-budget releases starring the industry\'s most exclusive super-idols.',
      'Renowned for cutting-edge 4K cinematography, lavish location filming, and visionary artistic direction, every S1 title represents state-of-the-art Japanese commercial production quality.',
      'Watch exclusive full-length master releases from legendary S1 contract superstars in uncompromised high definition.'
    ],
    relatedTags: ['Exclusive', '4K', 'Top Idols', 'High Budget', 'Superstar']
  },
  'moodyz': {
    title: 'MOODYZ Legendary Studio Collection',
    paragraphs: [
      'Founded in 2000, MOODYZ is an iconic powerhouse that has shaped modern JAV culture for over two decades. Celebrated for pioneering diverse cinematic concepts, blockbuster debuts, and energetic pacing, MOODYZ remains a fan-favorite worldwide.',
      'From gripping story epics and superstar ensemble projects to boundary-pushing thematic experiments, MOODYZ consistently delivers electrifying performances and top-tier entertainment value.',
      'Explore thousands of acclaimed releases from Japan\'s most prolific and versatile entertainment house.'
    ],
    relatedTags: ['Blockbuster', 'Debuts', 'Diverse', 'Ensemble', 'Classic']
  },
  'sod-create': {
    title: 'Soft On Demand (SOD Create) Innovation Hub',
    paragraphs: [
      'Soft On Demand (SOD Create) is internationally celebrated as the industry\'s most bold and imaginative concept laboratory. Famous for groundbreaking variety concepts, interactive experiments, and documentary realism, SOD constantly redefines viewer expectations.',
      'With legendary production values, unique social experiments, and boundary-pushing creative direction, SOD titles deliver memorable entertainment that goes far beyond conventional adult filmmaking.',
      'Discover daring conceptual projects, viral sensations, and inventive variety releases on MISSAV-J.'
    ],
    relatedTags: ['Concept Planning', 'Variety', 'Documentary', 'Creative', 'Viral']
  },
  'idea-pocket': {
    title: 'Idea Pocket Aesthetic Cinema Archive',
    paragraphs: [
      'Idea Pocket has long been recognized as the gold standard for romantic aesthetics, artistic lighting, and elegant cinematography. The studio is dedicated to presenting Japan\'s most radiant actresses in visual perfection.',
      'With lush color grading, tender dramatic scenarios, and meticulous visual composition, Idea Pocket films emphasize romance, visual poetry, and breathtaking performer elegance.',
      'Experience the pinnacle of artistic and aesthetic adult cinematography from Idea Pocket.'
    ],
    relatedTags: ['Aesthetic', 'Romance', 'Elegance', 'Cinematography', 'Poetic']
  },
  'prestige': {
    title: 'Prestige Studio Showcase',
    paragraphs: [
      'Prestige is a dynamic, style-forward Japanese production powerhouse known for discoverers of top talent, chic urban aesthetics, and polished commercial presentation across dozens of celebrated themed sub-labels.',
      'Combining high-gloss production design with sharp contemporary storytelling, Prestige releases consistently rank among the most viewed and critically praised titles in Japan.',
      'Stream celebrated series, trendsetting debuts, and top-charting titles from the Prestige studio archive.'
    ],
    relatedTags: ['Urban Style', 'High Gloss', 'Trending', 'Model Discovery', 'Series']
  }
};

const HUB_KEY_ALIASES = {
  's1-no-1-style': 's1',
  'moody-s': 'moodyz',
  'sod': 'sod-create',
  'soft-on-demand': 'sod-create',
  'ideapocket': 'idea-pocket'
};

async function loadHubGuides(env, origin) {
  if (CACHED_HUB_GUIDES) return CACHED_HUB_GUIDES;
  if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
    try {
      const res = await env.ASSETS.fetch(new URL('/assets/seo/hub-guides.json', origin));
      if (res && res.ok) {
        const parsed = await res.json();
        if (parsed && parsed.guides && typeof parsed.guides === 'object' && Object.keys(parsed.guides).length > 0) {
          CACHED_HUB_GUIDES = {
            guides: { ...HUB_DESCRIPTIONS, ...parsed.guides },
            aliases: { ...HUB_KEY_ALIASES, ...(parsed.aliases || {}) }
          };
          return CACHED_HUB_GUIDES;
        }
      }
    } catch {
      // Static mock or cold fallback uses inline HUB_DESCRIPTIONS seamlessly
    }
  }
  return { guides: HUB_DESCRIPTIONS, aliases: HUB_KEY_ALIASES };
}

function getHubGuideHtml(nameParam, activeLang, hubGuidesBundle = null) {
  if (!nameParam) return '';
  const guidesMap = hubGuidesBundle?.guides || HUB_DESCRIPTIONS;
  const aliasesMap = hubGuidesBundle?.aliases || HUB_KEY_ALIASES;
  const rawKey = String(nameParam).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const key = aliasesMap[rawKey] || rawKey;
  const guide = guidesMap[key];
  if (!guide) return '';

  const paragraphsHtml = (guide.paragraphs || []).map(p => `<p style="margin: 8px 0; line-height: 1.6; color: #ccc;">${escapeHtml(p)}</p>`).join('');
  const tagsHtml = (guide.relatedTags || []).map(t => {
    const canonicalTag = resolveCategoryAlias(t);
    if (isIndexableTaxonomyTerm('category', canonicalTag, activeLang)) {
      return `<a href="/${activeLang}/category?name=${encodeURIComponent(canonicalTag)}" style="display: inline-block; margin: 3px 6px; padding: 4px 10px; background: #222; color: #e50914; border-radius: 4px; font-size: 0.85rem; text-decoration: none;">${escapeHtml(canonicalTag)}</a>`;
    }
    return `<span style="display: inline-block; margin: 3px 6px; padding: 4px 10px; background: #1c1c1c; color: #bbb; border-radius: 4px; font-size: 0.85rem;">${escapeHtml(t)}</span>`;
  }).join('');

  return `
    <section class="hub-editorial-guide" style="margin: 20px 0; padding: 18px; background: rgba(255, 255, 255, 0.03); border-left: 4px solid #e50914; border-radius: 6px;">
      <h2 style="font-size: 1.15rem; margin-top: 0; color: #fff;">${escapeHtml(guide.title)}</h2>
      ${paragraphsHtml}
      <div style="margin-top: 12px; font-size: 0.9rem;">
        <strong style="color: #fff;">Related Genres & Labels:</strong>
        ${tagsHtml}
      </div>
    </section>
  `;
}

function getCleanListingCanonical(origin, lang, type, nameParam) {
  if (!type || type === 'home') {
    return `${origin}/${lang}/`;
  }
  if (['category', 'tag'].includes(type)) {
    return nameParam
      ? `${origin}/${lang}/${type}?name=${encodeURIComponent(nameParam)}`
      : `${origin}/${lang}/categories`;
  }
  if (type === 'actor') {
    return nameParam
      ? `${origin}/${lang}/actor?name=${encodeURIComponent(nameParam)}`
      : `${origin}/${lang}/actors`;
  }
  if (type === 'studio') {
    return nameParam
      ? `${origin}/${lang}/studio?name=${encodeURIComponent(nameParam)}`
      : `${origin}/${lang}/studios`;
  }
  return `${origin}/${lang}/${type}`;
}

function cleanSearchForHreflang(search) {
  if (!search) return '';
  const params = new URLSearchParams(search);
  const name = params.get('name');
  if (name) {
    return `?name=${encodeURIComponent(name)}`;
  }
  return '';
}

function generateHreflangTags(urlOrigin, urlPathname, urlSearch, allowedLangs = VALID_LANGS) {
  if (!Array.isArray(allowedLangs) || allowedLangs.length === 0) {
    return '';
  }
  let cleanPath = urlPathname.replace(LANG_STRIP_REGEX, '');
  if (cleanPath === '' || cleanPath === '/') {
    cleanPath = '/';
  } else {
    cleanPath = cleanPath.replace(/\/+$/, '');
  }
  
  const cleanSearch = cleanSearchForHreflang(urlSearch);
  const targetLangs = allowedLangs.filter(lang => VALID_LANGS.includes(lang));
  if (targetLangs.length === 0) return '';
  
  const tags = targetLangs.map(lang => {
    const code = hreflangCode(lang);
    const path = cleanPath === '/' ? `/${lang}/` : `/${lang}${cleanPath}`;
    return `<link rel="alternate" hreflang="${code}" href="${escapeHtml(urlOrigin + path + cleanSearch)}" />`;
  });
  
  const xDefaultPath = cleanPath === '/' ? '/en/' : `/en${cleanPath}`;
  tags.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(urlOrigin + xDefaultPath + cleanSearch)}" />`);
  return tags.join('\n  ');
}

const UI_SSR_LABELS = {
  en: { home: 'Home', trending: 'Trending', recent: 'Recent', actresses: 'Actresses', categories: 'Categories', studios: 'Studios', studioLbl: 'Studio:', actressesLbl: 'Actresses:', categoriesLbl: 'Categories:', detailsHeading: 'Release Overview & Details', faqHeading: 'Frequently Asked Questions', relatedHeading: 'Related Videos', catalogOverviewHeading: 'Catalog Overview', nativeNameLbl: 'Native Name:', genresLbl: 'Genres:', releaseCodesLbl: 'Recent Release Codes:', totalVideosLbl: 'Indexed Videos:', codeLbl: 'Release Code:', durationLbl: 'Duration:', dateLbl: 'Release Date:' },
  id: { home: 'Beranda', trending: 'Populer', recent: 'Terbaru', actresses: 'Aktris', categories: 'Kategori', studios: 'Studio', studioLbl: 'Studio:', actressesLbl: 'Aktris:', categoriesLbl: 'Kategori:', detailsHeading: 'Ringkasan & Detail Rilis', faqHeading: 'Pertanyaan Umum', relatedHeading: 'Video Terkait', catalogOverviewHeading: 'Ringkasan Katalog', nativeNameLbl: 'Nama Asli:', genresLbl: 'Genre:', releaseCodesLbl: 'Kode Rilis Terbaru:', totalVideosLbl: 'Jumlah Video:', codeLbl: 'Kode Rilis:', durationLbl: 'Durasi:', dateLbl: 'Tanggal Rilis:' },
  'zh-TW': { home: '首頁', trending: '熱門排行', recent: '最新發佈', actresses: '女優', categories: '分類', studios: '片商', studioLbl: '片商：', actressesLbl: '演員 / 女優：', categoriesLbl: '分類：', detailsHeading: '作品資訊與簡介', faqHeading: '常見問題', relatedHeading: '相關影片', catalogOverviewHeading: '目錄總覽', nativeNameLbl: '原名：', genresLbl: '類型：', releaseCodesLbl: '最新番號：', totalVideosLbl: '收錄影片數：', codeLbl: '番號：', durationLbl: '片長：', dateLbl: '發行日期：' },
  'zh-CN': { home: '首页', trending: '热门排行', recent: '最新发布', actresses: '女优', categories: '分类', studios: '片商', studioLbl: '片商：', actressesLbl: '演员 / 女优：', categoriesLbl: '分类：', detailsHeading: '作品信息与简介', faqHeading: '常见问题', relatedHeading: '相关视频', catalogOverviewHeading: '目录总览', nativeNameLbl: '原名：', genresLbl: '类型：', releaseCodesLbl: '最新番号：', totalVideosLbl: '收录视频数：', codeLbl: '番号：', durationLbl: '时长：', dateLbl: '发行日期：' },
  ja: { home: 'ホーム', trending: '急上昇', recent: '新着', actresses: '女優', categories: 'カテゴリー', studios: 'メーカー', studioLbl: 'メーカー：', actressesLbl: '出演女優：', categoriesLbl: 'カテゴリー：', detailsHeading: '作品概要・詳細', faqHeading: 'よくある質問', relatedHeading: '関連動画', catalogOverviewHeading: 'カタログ概要', nativeNameLbl: '別名・表記：', genresLbl: 'ジャンル：', releaseCodesLbl: '最新品番：', totalVideosLbl: '収録本数：', codeLbl: '品番：', durationLbl: '収録時間：', dateLbl: '配信日：' },
  ko: { home: '홈', trending: '인기', recent: '최신', actresses: '배우', categories: '카테고리', studios: '스튜디오', studioLbl: '스튜디오:', actressesLbl: '출연 배우:', categoriesLbl: '카테고리:', detailsHeading: '작품 개요 및 정보', faqHeading: '자주 묻는 질문', relatedHeading: '관련 동영상', catalogOverviewHeading: '카탈로그 개요', nativeNameLbl: '원어 이름:', genresLbl: '장르:', releaseCodesLbl: '최신 품번:', totalVideosLbl: '등록 영상 수:', codeLbl: '품번:', durationLbl: '재생 시간:', dateLbl: '공개일:' },
  ms: { home: 'Utama', trending: 'Popular', recent: 'Terkini', actresses: 'Pelakon', categories: 'Kategori', studios: 'Studio', studioLbl: 'Studio:', actressesLbl: 'Pelakon:', categoriesLbl: 'Kategori:', detailsHeading: 'Ringkasan & Butiran Terbitan', faqHeading: 'Soalan Lazim', relatedHeading: 'Video Berkaitan', catalogOverviewHeading: 'Ringkasan Katalog', nativeNameLbl: 'Nama Asal:', genresLbl: 'Genre:', releaseCodesLbl: 'Kod Terbitan Terkini:', totalVideosLbl: 'Jumlah Video:', codeLbl: 'Kod:', durationLbl: 'Tempoh:', dateLbl: 'Tarikh Terbit:' },
  th: { home: 'หน้าแรก', trending: 'ยอดนิยม', recent: 'ล่าสุด', actresses: 'นักแสดงหญิง', categories: 'หมวดหมู่', studios: 'สตูดิโอ', studioLbl: 'สตูดิโอ:', actressesLbl: 'นักแสดง:', categoriesLbl: 'หมวดหมู่:', detailsHeading: 'ภาพรวมและรายละเอียดผลงาน', faqHeading: 'คำถามที่พบบ่อย', relatedHeading: 'วิดีโอที่เกี่ยวข้อง', catalogOverviewHeading: 'ภาพรวมแคตตาล็อก', nativeNameLbl: 'ชื่อดั้งเดิม:', genresLbl: 'แนว:', releaseCodesLbl: 'รหัสล่าสุด:', totalVideosLbl: 'จำนวนวิดีโอ:', codeLbl: 'รหัส:', durationLbl: 'ความยาว:', dateLbl: 'วันที่เผยแพร่:' },
  de: { home: 'Startseite', trending: 'Angesagt', recent: 'Neueste', actresses: 'Schauspielerinnen', categories: 'Kategorien', studios: 'Studios', studioLbl: 'Studio:', actressesLbl: 'Schauspielerinnen:', categoriesLbl: 'Kategorien:', detailsHeading: 'Release-Übersicht & Details', faqHeading: 'Häufig gestellte Fragen', relatedHeading: 'Ähnliche Videos', catalogOverviewHeading: 'Katalog-Übersicht', nativeNameLbl: 'Originalname:', genresLbl: 'Genres:', releaseCodesLbl: 'Aktuelle Codes:', totalVideosLbl: 'Indexierte Videos:', codeLbl: 'Code:', durationLbl: 'Laufzeit:', dateLbl: 'Veröffentlichungsdatum:' },
  fr: { home: 'Accueil', trending: 'Tendances', recent: 'Récents', actresses: 'Actrices', categories: 'Catégories', studios: 'Studios', studioLbl: 'Studio :', actressesLbl: 'Actrices :', categoriesLbl: 'Catégories :', detailsHeading: 'Présentation et détails', faqHeading: 'Questions fréquentes', relatedHeading: 'Vidéos similaires', catalogOverviewHeading: 'Aperçu du catalogue', nativeNameLbl: 'Nom original :', genresLbl: 'Genres :', releaseCodesLbl: 'Codes récents :', totalVideosLbl: 'Vidéos indexées :', codeLbl: 'Code :', durationLbl: 'Durée :', dateLbl: 'Date de sortie :' },
  vi: { home: 'Trang chủ', trending: 'Thịnh hành', recent: 'Mới nhất', actresses: 'Diễn viên', categories: 'Danh mục', studios: 'Studio', studioLbl: 'Studio:', actressesLbl: 'Diễn viên:', categoriesLbl: 'Danh mục:', detailsHeading: 'Tổng quan & Chi tiết phát hành', faqHeading: 'Câu hỏi thường gặp', relatedHeading: 'Video liên quan', catalogOverviewHeading: 'Tổng quan danh mục', nativeNameLbl: 'Tên gốc:', genresLbl: 'Thể loại:', releaseCodesLbl: 'Mã phát hành mới:', totalVideosLbl: 'Số lượng video:', codeLbl: 'Mã phim:', durationLbl: 'Thời lượng:', dateLbl: 'Ngày phát hành:' },
  fil: { home: 'Tahanan', trending: 'Trending', recent: 'Kamakailan', actresses: 'Mga Aktris', categories: 'Mga Kategorya', studios: 'Mga Studio', studioLbl: 'Studio:', actressesLbl: 'Mga Aktris:', categoriesLbl: 'Mga Kategorya:', detailsHeading: 'Buod at Detalye ng Release', faqHeading: 'Mga Madalas Itanong', relatedHeading: 'Mga Kaugnay na Video', catalogOverviewHeading: 'Buod ng Katalogo', nativeNameLbl: 'Orihinal na Pangalan:', genresLbl: 'Mga Genre:', releaseCodesLbl: 'Mga Kamakailang Code:', totalVideosLbl: 'Bilang ng Video:', codeLbl: 'Release Code:', durationLbl: 'Tagal:', dateLbl: 'Petsa ng Release:' },
  pt: { home: 'Início', trending: 'Em alta', recent: 'Recentes', actresses: 'Atrizes', categories: 'Categorias', studios: 'Estúdios', studioLbl: 'Estúdio:', actressesLbl: 'Atrizes:', categoriesLbl: 'Categorias:', detailsHeading: 'Visão Geral e Detalhes', faqHeading: 'Perguntas Frequentes', relatedHeading: 'Vídeos Relacionados', catalogOverviewHeading: 'Visão Geral do Catálogo', nativeNameLbl: 'Nome Original:', genresLbl: 'Gêneros:', releaseCodesLbl: 'Códigos Recentes:', totalVideosLbl: 'Vídeos Indexados:', codeLbl: 'Código:', durationLbl: 'Duração:', dateLbl: 'Data de Lançamento:' }
};

function isIndexableTaxonomyTerm(type, name, lang = 'en') {
  const clean = decodeBasicEntities(name);
  if (!clean) return false;
  if (type === 'studio') {
    const resolved = resolveStudioAlias(clean);
    return Boolean(resolved && resolved !== 'Other');
  }
  if (type === 'actor') {
    if (isSpamActorName(clean)) return false;
    return CURATED_ACTORS_SET.size === 0 || CURATED_ACTORS_SET.has(clean.toLowerCase());
  }
  if (type === 'category' || type === 'tag') {
    const resolved = resolveCategoryAlias(clean);
    if (!resolved) return false;
    if (NOISE_CATEGORIES.has(resolved.toLowerCase())) return false;
    if (lang !== 'en' && ENGLISH_SPECIFIC_CATEGORIES.has(resolved.toLowerCase())) return false;
    return CURATED_CATEGORIES_SET.size === 0 || CURATED_CATEGORIES_SET.has(resolved.toLowerCase());
  }
  return true;
}

function formatReadableReleaseDate(dateStr) {
  if (!dateStr) return '';
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return '';
  return parsed.toISOString().split('T')[0];
}

const WATCH_FACTS_I18N = {
  en: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} is indexed in the MISSAV-J catalog with direct embedded playback and structured metadata.`,
    editionLbl: 'Edition:',
    studioCredit: s => `Studio credit: ${s}.`,
    performers: a => `Featured performers: ${a}.`,
    categories: c => `Listed categories: ${c}.`,
    runtime: d => `Catalog runtime is ${d}.`,
    releaseDate: dt => `Release date recorded on ${dt}.`,
    qId: item => `What is the catalog identification for ${item}?`,
    aIdCode: (code, dt, d, ed) => `This entry is cataloged under release code ${code}${ed ? ` (${ed})` : ''}${dt ? ` (recorded ${dt})` : ''}${d ? ` with a listed runtime of ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `This entry is titled "${title}"${ed ? ` (${ed})` : ''} on MISSAV-J${dt ? ` (recorded ${dt})` : ''}${d ? ` with a listed runtime of ${d}` : ''}.`,
    qMeta: item => `Which studio, performers, or categories are tagged on ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Performers: ${a}`,
    metaCategories: c => `Categories: ${c}`,
    metaEdition: e => `Edition: ${e}`,
    qBrowse: item => `How can I watch and browse more releases related to ${item}?`,
    aBrowse: item => `You can stream ${item} directly in the HTML5 player on this page or browse the Trending and Recent MISSAV-J directories for additional titles.`
  },
  id: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} terdaftar dalam katalog MISSAV-J dengan pemutar video tersemat langsung dan metadata terstruktur.`,
    editionLbl: 'Edisi:',
    studioCredit: s => `Studio produksi: ${s}.`,
    performers: a => `Aktris utama: ${a}.`,
    categories: c => `Kategori terdaftar: ${c}.`,
    runtime: d => `Durasi video tercatat ${d}.`,
    releaseDate: dt => `Tanggal rilis tercatat pada ${dt}.`,
    qId: item => `Apa kode identifikasi katalog untuk ${item}?`,
    aIdCode: (code, dt, d, ed) => `Video ini terdaftar dengan kode rilis ${code}${ed ? ` (edisi ${ed})` : ''}${dt ? ` (dirilis ${dt})` : ''}${d ? ` dengan durasi ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Entri ini berjudul "${title}"${ed ? ` (edisi ${ed})` : ''} di MISSAV-J${dt ? ` (dirilis ${dt})` : ''}${d ? ` dengan durasi ${d}` : ''}.`,
    qMeta: item => `Studio, pemeran, dan kategori apa saja yang terhubung pada ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Pemeran: ${a}`,
    metaCategories: c => `Kategori: ${c}`,
    metaEdition: e => `Edisi: ${e}`,
    qBrowse: item => `Bagaimana cara menonton dan menelusuri rilis lain yang terkait dengan ${item}?`,
    aBrowse: item => `Anda dapat memutar ${item} langsung di pemutar HTML5 pada halaman ini atau menelusuri direktori Populer dan Terbaru di MISSAV-J.`
  },
  'zh-TW': {
    intro: (item, ed) => `${item}${ed ? `（${ed}）` : ''}已收錄於 MISSAV-J 目錄，提供直接內嵌播放與完整結構化資訊。`,
    editionLbl: '版本：',
    studioCredit: s => `發行片商：${s}。`,
    performers: a => `出演女優：${a}。`,
    categories: c => `收錄分類：${c}。`,
    runtime: d => `影片片長為 ${d}。`,
    releaseDate: dt => `發行日期為 ${dt}。`,
    qId: item => `${item} 的目錄番號資訊為何？`,
    aIdCode: (code, dt, d, ed) => `本片於目錄中的番號為 ${code}${ed ? `（${ed}）` : ''}${dt ? `，發行於 ${dt}` : ''}${d ? `，片長 ${d}` : ''}。`,
    aIdTitle: (title, dt, d, ed) => `本片標題為「${title}」${ed ? `（${ed}）` : ''}${dt ? `，收錄日期 ${dt}` : ''}${d ? `，片長 ${d}` : ''}。`,
    qMeta: item => `${item} 標記了哪些片商、女優或分類？`,
    metaStudio: s => `片商：${s}`,
    metaActors: a => `女優：${a}`,
    metaCategories: c => `分類：${c}`,
    metaEdition: e => `版本：${e}`,
    qBrowse: item => `如何觀看與瀏覽更多與 ${item} 相關的作品？`,
    aBrowse: item => `您可在本頁直接使用 HTML5 播放器觀看 ${item}，或前往 MISSAV-J 的熱門排行與最新發佈目錄瀏覽更多作品。`
  },
  'zh-CN': {
    intro: (item, ed) => `${item}${ed ? `（${ed}）` : ''}已收录于 MISSAV-J 目录，提供直接内嵌播放与完整结构化信息。`,
    editionLbl: '版本：',
    studioCredit: s => `发行片商：${s}。`,
    performers: a => `出演女优：${a}。`,
    categories: c => `收录分类：${c}。`,
    runtime: d => `视频时长为 ${d}。`,
    releaseDate: dt => `发行日期为 ${dt}。`,
    qId: item => `${item} 的目录番号信息是什么？`,
    aIdCode: (code, dt, d, ed) => `本片目录番号为 ${code}${ed ? `（${ed}）` : ''}${dt ? `，发行于 ${dt}` : ''}${d ? `，时长 ${d}` : ''}。`,
    aIdTitle: (title, dt, d, ed) => `本片标题为“${title}”${ed ? `（${ed}）` : ''}${dt ? `，收录日期 ${dt}` : ''}${d ? `，时长 ${d}` : ''}。`,
    qMeta: item => `${item} 标记了哪些片商、女优或分类？`,
    metaStudio: s => `片商：${s}`,
    metaActors: a => `女优：${a}`,
    metaCategories: c => `分类：${c}`,
    metaEdition: e => `版本：${e}`,
    qBrowse: item => `如何观看和浏览更多与 ${item} 相关的作品？`,
    aBrowse: item => `您可以在本页直接使用 HTML5 播放器观看 ${item}，或浏览 MISSAV-J 的热门排行和最新发布目录。`
  },
  ja: {
    intro: (item, ed) => `${item}${ed ? `（${ed}）` : ''}は MISSAV-J カタログに登録されており、HTML5 プレーヤーでの直接再生と作品情報に対応しています。`,
    editionLbl: 'エディション：',
    studioCredit: s => `制作メーカー：${s}。`,
    performers: a => `出演女優：${a}。`,
    categories: c => `登録ジャンル：${c}。`,
    runtime: d => `収録時間は ${d} です。`,
    releaseDate: dt => `配信日は ${dt} です。`,
    qId: item => `${item} の品番・カタログ識別情報は？`,
    aIdCode: (code, dt, d, ed) => `この作品の品番は ${code}${ed ? `（${ed}）` : ''} です${dt ? `（配信日: ${dt}）` : ''}${d ? `（収録時間: ${d}）` : ''}。`,
    aIdTitle: (title, dt, d, ed) => `作品タイトルは「${title}」${ed ? `（${ed}）` : ''} です${dt ? `（配信日: ${dt}）` : ''}${d ? `（収録時間: ${d}）` : ''}。`,
    qMeta: item => `${item} のメーカー・出演者・カテゴリー情報は？`,
    metaStudio: s => `メーカー：${s}`,
    metaActors: a => `出演：${a}`,
    metaCategories: c => `カテゴリー：${c}`,
    metaEdition: e => `バージョン：${e}`,
    qBrowse: item => `${item} の視聴方法と関連作品の探し方は？`,
    aBrowse: item => `このページの HTML5 プレーヤーで ${item} を再生できるほか、MISSAV-J の急上昇・新着一覧から関連作品を探せます。`
  },
  ko: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} 작품은 MISSAV-J 카탈로그에 등록되어 있으며 페이지 내 바로 재생 및 메타데이터를 제공합니다.`,
    editionLbl: '버전:',
    studioCredit: s => `제작 스튜디오: ${s}.`,
    performers: a => `출연 배우: ${a}.`,
    categories: c => `등록 카테고리: ${c}.`,
    runtime: d => `재생 시간은 ${d}입니다.`,
    releaseDate: dt => `공개일은 ${dt}입니다.`,
    qId: item => `${item}의 카탈로그 품번 정보는 무엇인가요?`,
    aIdCode: (code, dt, d, ed) => `이 작품은 품번 ${code}${ed ? ` (${ed})` : ''}${dt ? ` (${dt} 공개)` : ''}${d ? `, 재생 시간 ${d}` : ''}로 등록되어 있습니다.`,
    aIdTitle: (title, dt, d, ed) => `이 작품의 제목은 "${title}"${ed ? ` (${ed})` : ''}${dt ? ` (${dt} 공개)` : ''}${d ? `, 재생 시간 ${d}` : ''}입니다.`,
    qMeta: item => `${item}에 연결된 스튜디오, 배우 및 카테고리는 무엇인가요?`,
    metaStudio: s => `스튜디오: ${s}`,
    metaActors: a => `출연: ${a}`,
    metaCategories: c => `카테고리: ${c}`,
    metaEdition: e => `버전: ${e}`,
    qBrowse: item => `${item}을(를) 시청하고 관련 작품을 더 보려면 어떻게 하나요?`,
    aBrowse: item => `이 페이지의 HTML5 플레이어로 ${item}을(를) 바로 감상하거나 MISSAV-J 인기 및 최신 목록에서 더 많은 작품을 찾아볼 수 있습니다.`
  },
  ms: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} disenaraikan dalam katalog MISSAV-J dengan main balik terbenam terus dan metadata berstruktur.`,
    editionLbl: 'Edisi:',
    studioCredit: s => `Kredit studio: ${s}.`,
    performers: a => `Pelakon utama: ${a}.`,
    categories: c => `Kategori tersenarai: ${c}.`,
    runtime: d => `Tempoh katalog ialah ${d}.`,
    releaseDate: dt => `Tarikh terbitan direkodkan pada ${dt}.`,
    qId: item => `Apakah pengenalan katalog bagi ${item}?`,
    aIdCode: (code, dt, d, ed) => `Entri ini dikatalogkan di bawah kod terbitan ${code}${ed ? ` (${ed})` : ''}${dt ? ` (diterbitkan ${dt})` : ''}${d ? ` dengan tempoh ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Entri ini bertajuk "${title}"${ed ? ` (${ed})` : ''} di MISSAV-J${dt ? ` (diterbitkan ${dt})` : ''}${d ? ` dengan tempoh ${d}` : ''}.`,
    qMeta: item => `Apakah studio, pelakon, atau kategori yang ditag pada ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Pelakon: ${a}`,
    metaCategories: c => `Kategori: ${c}`,
    metaEdition: e => `Edisi: ${e}`,
    qBrowse: item => `Bagaimanakah cara menonton dan melayari terbitan lain berkaitan ${item}?`,
    aBrowse: item => `Anda boleh menstrim ${item} terus dalam pemain HTML5 di halaman ini atau melayari direktori Popular dan Terkini MISSAV-J.`
  },
  th: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} ได้รับการจัดทำดัชนีในแคตตาล็อก MISSAV-J พร้อมเครื่องเล่นในตัวและข้อมูลเมตาอย่างเป็นระบบ`,
    editionLbl: 'เวอร์ชัน:',
    studioCredit: s => `สตูดิโอผู้ผลิต: ${s}`,
    performers: a => `นักแสดงนำ: ${a}`,
    categories: c => `หมวดหมู่ที่ระบุ: ${c}`,
    runtime: d => `ความยาววิดีโอ ${d}`,
    releaseDate: dt => `วันที่เผยแพร่ ${dt}`,
    qId: item => `รหัสอ้างอิงในแคตตาล็อกของ ${item} คืออะไร?`,
    aIdCode: (code, dt, d, ed) => `ผลงานนี้บันทึกด้วยรหัส ${code}${ed ? ` (${ed})` : ''}${dt ? ` เผยแพร่เมื่อ ${dt}` : ''}${d ? ` ความยาว ${d}` : ''}`,
    aIdTitle: (title, dt, d, ed) => `ผลงานนี้มีชื่อว่า "${title}"${ed ? ` (${ed})` : ''} บน MISSAV-J${dt ? ` เผยแพร่เมื่อ ${dt}` : ''}${d ? ` ความยาว ${d}` : ''}`,
    qMeta: item => `${item} มีข้อมูลสตูดิโอ นักแสดง และหมวดหมู่อะไรบ้าง?`,
    metaStudio: s => `สตูดิโอ: ${s}`,
    metaActors: a => `นักแสดง: ${a}`,
    metaCategories: c => `หมวดหมู่: ${c}`,
    metaEdition: e => `เวอร์ชัน: ${e}`,
    qBrowse: item => `จะรับชมและค้นหาผลงานที่เกี่ยวข้องกับ ${item} เพิ่มเติมได้อย่างไร?`,
    aBrowse: item => `สามารถรับชม ${item} ผ่านเครื่องเล่น HTML5 บนหน้านี้ได้โดยตรง หรือเลือกดูต่อในหน้ายอดนิยมและล่าสุดของ MISSAV-J`
  },
  de: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} ist im MISSAV-J-Katalog mit direkter Player-Einbettung und strukturierten Metadaten erfasst.`,
    editionLbl: 'Ausgabe:',
    studioCredit: s => `Produktionsstudio: ${s}.`,
    performers: a => `Darstellerinnen: ${a}.`,
    categories: c => `Zugeordnete Kategorien: ${c}.`,
    runtime: d => `Kataloglaufzeit: ${d}.`,
    releaseDate: dt => `Veröffentlichungsdatum: ${dt}.`,
    qId: item => `Wie lautet die Katalogkennung für ${item}?`,
    aIdCode: (code, dt, d, ed) => `Dieser Eintrag ist unter dem Code ${code}${ed ? ` (${ed})` : ''}${dt ? ` (Veröffentlichung ${dt})` : ''}${d ? ` mit einer Laufzeit von ${d}` : ''} gelistet.`,
    aIdTitle: (title, dt, d, ed) => `Dieser Titel heißt „${title}“${ed ? ` (${ed})` : ''} auf MISSAV-J${dt ? ` (${dt})` : ''}${d ? `, Laufzeit ${d}` : ''}.`,
    qMeta: item => `Welches Studio, welche Darstellerinnen und Kategorien gehören zu ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Darstellerinnen: ${a}`,
    metaCategories: c => `Kategorien: ${c}`,
    metaEdition: e => `Ausgabe: ${e}`,
    qBrowse: item => `Wie kann ich ${item} ansehen und ähnliche Titel entdecken?`,
    aBrowse: item => `Sie können ${item} direkt im HTML5-Player auf dieser Seite abspielen oder in den Verzeichnissen Angesagt und Neueste auf MISSAV-J weiterstöbern.`
  },
  fr: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} est indexé dans le catalogue MISSAV-J avec lecteur intégré direct et métadonnées structurées.`,
    editionLbl: 'Édition :',
    studioCredit: s => `Studio de production : ${s}.`,
    performers: a => `Distribution : ${a}.`,
    categories: c => `Catégories associées : ${c}.`,
    runtime: d => `Durée répertoriée : ${d}.`,
    releaseDate: dt => `Date de sortie enregistrée le ${dt}.`,
    qId: item => `Quel est l'identifiant catalogue de ${item} ?`,
    aIdCode: (code, dt, d, ed) => `Ce titre est répertorié sous le code ${code}${ed ? ` (${ed})` : ''}${dt ? ` (sortie le ${dt})` : ''}${d ? ` pour une durée de ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Cette fiche s'intitule « ${title} »${ed ? ` (${ed})` : ''} sur MISSAV-J${dt ? ` (sortie le ${dt})` : ''}${d ? ` (${d})` : ''}.`,
    qMeta: item => `Quels studio, actrices et catégories sont associés à ${item} ?`,
    metaStudio: s => `Studio : ${s}`,
    metaActors: a => `Actrices : ${a}`,
    metaCategories: c => `Catégories : ${c}`,
    metaEdition: e => `Édition : ${e}`,
    qBrowse: item => `Comment regarder ${item} et trouver d'autres sorties similaires ?`,
    aBrowse: item => `Vous pouvez visionner ${item} directement dans le lecteur HTML5 de cette page ou parcourir les sections Tendances et Récents de MISSAV-J.`
  },
  vi: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} được lập chỉ mục trong danh mục MISSAV-J với trình phát nhúng trực tiếp và siêu dữ liệu đầy đủ.`,
    editionLbl: 'Phiên bản:',
    studioCredit: s => `Hãng sản xuất: ${s}.`,
    performers: a => `Diễn viên tham gia: ${a}.`,
    categories: c => `Danh mục liên quan: ${c}.`,
    runtime: d => `Thời lượng ghi nhận là ${d}.`,
    releaseDate: dt => `Ngày phát hành ghi nhận vào ${dt}.`,
    qId: item => `Mã định danh danh mục cho ${item} là gì?`,
    aIdCode: (code, dt, d, ed) => `Video này được lập chỉ mục với mã phát hành ${code}${ed ? ` (bản ${ed})` : ''}${dt ? ` (phát hành ${dt})` : ''}${d ? ` với thời lượng ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Mục này có tiêu đề "${title}"${ed ? ` (bản ${ed})` : ''} trên MISSAV-J${dt ? ` (phát hành ${dt})` : ''}${d ? ` với thời lượng ${d}` : ''}.`,
    qMeta: item => `Hãng sản xuất, diễn viên và danh mục nào gắn với ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Diễn viên: ${a}`,
    metaCategories: c => `Danh mục: ${c}`,
    metaEdition: e => `Phiên bản: ${e}`,
    qBrowse: item => `Làm thế nào để xem và khám phá thêm video liên quan đến ${item}?`,
    aBrowse: item => `Bạn có thể phát ${item} trực tiếp trên trình phát HTML5 tại trang này hoặc duyệt các mục Thịnh hành và Mới nhất của MISSAV-J.`
  },
  fil: {
    intro: (item, ed) => `Ang ${item}${ed ? ` (${ed})` : ''} ay naka-index sa katalogo ng MISSAV-J na may direktang HTML5 player at kumpletong metadata.`,
    editionLbl: 'Edisyon:',
    studioCredit: s => `Studio: ${s}.`,
    performers: a => `Mga tampok na aktres: ${a}.`,
    categories: c => `Mga nakalistang kategorya: ${c}.`,
    runtime: d => `Tagal ng video: ${d}.`,
    releaseDate: dt => `Petsa ng release: ${dt}.`,
    qId: item => `Ano ang impormasyon ng katalogo para sa ${item}?`,
    aIdCode: (code, dt, d, ed) => `Nakatala ito sa release code na ${code}${ed ? ` (${ed})` : ''}${dt ? ` (petsa ${dt})` : ''}${d ? ` na may habang ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Pinamagatang "${title}"${ed ? ` (${ed})` : ''} sa MISSAV-J${dt ? ` (petsa ${dt})` : ''}${d ? ` na may habang ${d}` : ''}.`,
    qMeta: item => `Anong studio, aktres, o kategorya ang naka-tag sa ${item}?`,
    metaStudio: s => `Studio: ${s}`,
    metaActors: a => `Mga Aktris: ${a}`,
    metaCategories: c => `Mga Kategorya: ${c}`,
    metaEdition: e => `Edisyon: ${e}`,
    qBrowse: item => `Paano mapapanood at makakahanap ng iba pang video kaugnay ng ${item}?`,
    aBrowse: item => `Maaari mong panoorin ang ${item} nang direkta sa HTML5 player sa pahinang ito o mag-browse sa Trending at Kamakailan ng MISSAV-J.`
  },
  pt: {
    intro: (item, ed) => `${item}${ed ? ` (${ed})` : ''} está indexado no catálogo MISSAV-J com reprodutor incorporado direto e metadados estruturados.`,
    editionLbl: 'Edição:',
    studioCredit: s => `Estúdio produtor: ${s}.`,
    performers: a => `Elenco principal: ${a}.`,
    categories: c => `Categorias listadas: ${c}.`,
    runtime: d => `Duração registrada: ${d}.`,
    releaseDate: dt => `Data de lançamento em ${dt}.`,
    qId: item => `Qual é a identificação de catálogo para ${item}?`,
    aIdCode: (code, dt, d, ed) => `Este título está catalogado sob o código ${code}${ed ? ` (${ed})` : ''}${dt ? ` (lançado em ${dt})` : ''}${d ? ` com duração de ${d}` : ''}.`,
    aIdTitle: (title, dt, d, ed) => `Este título chama-se "${title}"${ed ? ` (${ed})` : ''} no MISSAV-J${dt ? ` (lançado em ${dt})` : ''}${d ? ` com duração de ${d}` : ''}.`,
    qMeta: item => `Quais estúdio, atrizes e categorias estão vinculados a ${item}?`,
    metaStudio: s => `Estúdio: ${s}`,
    metaActors: a => `Atrizes: ${a}`,
    metaCategories: c => `Categorias: ${c}`,
    metaEdition: e => `Edição: ${e}`,
    qBrowse: item => `Como assistir e navegar por mais lançamentos relacionados a ${item}?`,
    aBrowse: item => `Você pode reproduzir ${item} diretamente no player HTML5 desta página ou explorar os diretórios Em alta e Recentes do MISSAV-J.`
  }
};

function buildWatchSpecTableHtml(post, { codeOrTitle, effectiveCode, editionLabel, studioStr, actorsArr = [], genreList = [], isoDuration, readableDate, uiLabels, watchLinkLang = 'en' }) {
  const tFacts = WATCH_FACTS_I18N[watchLinkLang] || WATCH_FACTS_I18N.en;
  const rows = [];
  if (effectiveCode) {
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.codeLbl)}</th><td>${escapeHtml(effectiveCode)}</td></tr>`);
  }
  if (editionLabel) {
    rows.push(`<tr><th scope="row">${escapeHtml(tFacts.editionLbl)}</th><td>${escapeHtml(editionLabel)}</td></tr>`);
  }
  if (studioStr) {
    const studioHrefName = resolveStudioAlias(studioStr) || studioStr;
    const studioCell = isIndexableTaxonomyTerm('studio', studioHrefName, watchLinkLang)
      ? `<a href="/${watchLinkLang}/studio?name=${encodeURIComponent(studioHrefName)}">${escapeHtml(studioStr)}</a>`
      : escapeHtml(studioStr);
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.studioLbl)}</th><td>${studioCell}</td></tr>`);
  }
  if (actorsArr.length > 0) {
    const actorsCell = actorsArr.slice(0, 8).map(aName => (
      isIndexableTaxonomyTerm('actor', aName, watchLinkLang)
        ? `<a href="/${watchLinkLang}/actor?name=${encodeURIComponent(aName)}">${escapeHtml(aName)}</a>`
        : escapeHtml(aName)
    )).join(', ');
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.actressesLbl)}</th><td>${actorsCell}</td></tr>`);
  }
  if (genreList.length > 0) {
    const catsCell = genreList.slice(0, 8).map(cName => (
      isIndexableTaxonomyTerm('category', cName, watchLinkLang)
        ? `<a href="/${watchLinkLang}/category?name=${encodeURIComponent(cName)}">${escapeHtml(cName)}</a>`
        : escapeHtml(cName)
    )).join(', ');
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.categoriesLbl)}</th><td>${catsCell}</td></tr>`);
  }
  if (isoDuration && post?.duration) {
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.durationLbl)}</th><td>${escapeHtml(String(post.duration))}</td></tr>`);
  }
  if (readableDate) {
    rows.push(`<tr><th scope="row">${escapeHtml(uiLabels.dateLbl)}</th><td>${escapeHtml(readableDate)}</td></tr>`);
  }
  if (rows.length === 0) return '';
  return `
    <div class="seo-table-wrap">
      <table class="seo-spec-table">
        <caption>${escapeHtml(codeOrTitle)} Specifications &amp; Cast</caption>
        <thead>
          <tr><th scope="col">Attribute</th><th scope="col">Details</th></tr>
        </thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </div>
  `;
}

function buildWatchFallbackFacts(post, { title, displayCode, baseCode, editionLabel, actorsStr, studioStr, genreList, isoDuration, uiLabels, activeLang = 'en', watchLinkLang = 'en' }) {
  const tFacts = WATCH_FACTS_I18N[activeLang] || WATCH_FACTS_I18N.en;
  const codeOrTitle = baseCode || displayCode || truncateChars(title, 60);
  const effectiveCode = baseCode || post?.code || '';
  const readableDate = formatReadableReleaseDate(post?.date);
  const actorsArr = Array.isArray(post?.actors)
    ? post.actors.map(a => decodeBasicEntities(typeof a === 'string' ? a : (a?.name || ''))).filter(Boolean)
    : [];
  const specTableHtml = buildWatchSpecTableHtml(post, {
    codeOrTitle,
    effectiveCode,
    editionLabel,
    studioStr,
    actorsArr,
    genreList,
    isoDuration,
    readableDate,
    uiLabels,
    watchLinkLang
  });

  const summaryParts = [tFacts.intro(codeOrTitle, editionLabel)];
  if (studioStr) summaryParts.push(tFacts.studioCredit(studioStr));
  if (actorsStr) summaryParts.push(tFacts.performers(actorsStr));
  if (genreList.length > 0) summaryParts.push(tFacts.categories(genreList.join(', ')));
  const durationVal = (isoDuration && post?.duration) ? String(post.duration) : '';
  if (durationVal) summaryParts.push(tFacts.runtime(durationVal));
  if (readableDate) summaryParts.push(tFacts.releaseDate(readableDate));

  const faqList = [
    {
      q: tFacts.qId(codeOrTitle),
      a: effectiveCode
        ? tFacts.aIdCode(effectiveCode, readableDate, durationVal, editionLabel)
        : tFacts.aIdTitle(title, readableDate, durationVal, editionLabel)
    },
    (studioStr || actorsStr || genreList.length > 0 || editionLabel)
      ? {
          q: tFacts.qMeta(codeOrTitle),
          a: [
            editionLabel ? tFacts.metaEdition(editionLabel) : '',
            studioStr ? tFacts.metaStudio(studioStr) : '',
            actorsStr ? tFacts.metaActors(actorsStr) : '',
            genreList.length > 0 ? tFacts.metaCategories(genreList.join(', ')) : ''
          ].filter(Boolean).join('; ') + '.'
        }
      : {
          q: tFacts.qBrowse(codeOrTitle),
          a: tFacts.aBrowse(codeOrTitle)
        }
  ];

  const faqHtml = faqList
    .map(f => `<dt style="font-weight: 600; color: #fff; margin-top: 8px;">${escapeHtml(f.q)}</dt><dd style="margin: 4px 0 8px 12px; color: #ccc;">${escapeHtml(f.a)}</dd>`)
    .join('');

  const html = `
    <section class="video-release-details" style="margin: 20px 0; padding: 18px; background: rgba(255, 255, 255, 0.03); border-radius: 6px;">
      <h2 style="font-size: 1.15rem; color: #fff;">${escapeHtml(uiLabels.detailsHeading)}: ${escapeHtml(codeOrTitle)}</h2>
      <p style="line-height: 1.6; color: #ddd;">${escapeHtml(summaryParts.join(' '))}</p>
      ${specTableHtml}
      <h2 style="font-size: 1.05rem; color: #fff; margin-top: 14px;">${escapeHtml(uiLabels.faqHeading)}</h2>
      <dl>${faqHtml}</dl>
    </section>
  `;

  return { html, faqList };
}

function pickRelatedTaxonomyQuery(post) {
  if (!post || typeof post !== 'object') return null;
  if (Array.isArray(post.actors)) {
    for (const rawActor of post.actors) {
      const clean = decodeBasicEntities(typeof rawActor === 'string' ? rawActor : rawActor?.name || '');
      if (isIndexableTaxonomyTerm('actor', clean, 'en')) {
        return { param: 'actor', value: clean };
      }
    }
  }
  if (Array.isArray(post.categories)) {
    for (const rawCat of post.categories) {
      const resolved = resolveCategoryAlias(decodeBasicEntities(typeof rawCat === 'string' ? rawCat : rawCat?.name || ''));
      if (isIndexableTaxonomyTerm('category', resolved, 'en')) {
        return { param: 'category', value: resolved };
      }
    }
  }
  const studioName = typeof post.studio === 'string' ? post.studio : (post.studio?.name || '');
  const resolvedStudio = resolveStudioAlias(decodeBasicEntities(studioName));
  if (resolvedStudio && resolvedStudio !== 'Other') {
    return { param: 'studio', value: resolvedStudio };
  }
  return null;
}

async function fetchRelatedWatchPosts(post, currentId, origin, executionContext) {
  const query = pickRelatedTaxonomyQuery(post);
  if (!query) return [];

  const relatedCache = caches?.default;
  const cacheUrl = `${origin}/__related/v1?type=${encodeURIComponent(query.param)}&name=${encodeURIComponent(query.value)}`;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  let postsArr = null;

  if (relatedCache) {
    try {
      const cached = await relatedCache.match(cacheKey);
      if (cached) {
        const parsed = await cached.json();
        if (Array.isArray(parsed)) postsArr = parsed;
      }
    } catch {
      // Cache read failure falls back to live fetch
    }
  }

  if (!postsArr) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);
    try {
      const params = new URLSearchParams({ per_page: '16' });
      params.set(query.param, query.value);
      const res = await fetch(`${TARGET_BASE}/posts?${params.toString()}`, {
        headers: {
          'Accept': 'application/json',
          'X-Client-Site': 'https://www.missav-j.com',
          'User-Agent': 'MISSAV-J-Edge-SSR/1.0'
        },
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (res && res.ok) {
        const raw = await res.json();
        if (Array.isArray(raw)) {
          postsArr = raw;
          if (relatedCache && executionContext?.waitUntil) {
            executionContext.waitUntil(
              relatedCache.put(
                cacheKey,
                new Response(JSON.stringify(raw), {
                  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
                })
              )
            );
          }
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }
  }

  if (!Array.isArray(postsArr)) return [];
  const currentBaseCode = extractCodeAndEdition(post?.code || '').baseCode.toLowerCase();
  const seenBaseCodes = new Set(currentBaseCode ? [currentBaseCode] : []);
  const deduped = [];
  for (const p of postsArr) {
    if (!p || !p.id || String(p.id) === String(currentId) || !p.title) continue;
    const relBase = extractCodeAndEdition(p.code || '').baseCode.toLowerCase();
    if (relBase) {
      if (seenBaseCodes.has(relBase)) continue;
      seenBaseCodes.add(relBase);
    }
    deduped.push(p);
    if (deduped.length >= 8) break;
  }
  return deduped;
}

function buildTaxonomyOverviewHtml({ type, nameParam, activeLang, wpTotal, posts, labels }) {
  if (!nameParam || !Array.isArray(posts) || posts.length === 0) return '';
  const cleanName = decodeBasicEntities(nameParam);
  const nativeName = type === 'actor' ? getCuratedActorNativeName(cleanName) : '';
  const totalCount = wpTotal || posts.length;

  const seenCats = new Map();
  const seenStudios = new Map();
  const seenActors = new Map();
  const releaseCodes = [];
  let latestDate = '';

  for (const p of posts) {
    if (p.code && releaseCodes.length < 5 && !releaseCodes.includes(p.code)) {
      releaseCodes.push(p.code);
    }
    const pDate = formatReadableReleaseDate(p.date);
    if (pDate && (!latestDate || pDate > latestDate)) latestDate = pDate;
    if (Array.isArray(p.categories)) {
      for (const c of p.categories) {
        const raw = decodeBasicEntities(typeof c === 'string' ? c : (c?.name || ''));
        const resolved = resolveCategoryAlias(raw);
        if (resolved && resolved.toLowerCase() !== cleanName.toLowerCase() && !NOISE_CATEGORIES.has(resolved.toLowerCase()) && !seenCats.has(resolved.toLowerCase()) && seenCats.size < 6) {
          seenCats.set(resolved.toLowerCase(), resolved);
        }
      }
    }
    if (p.studio) {
      const rawS = decodeBasicEntities(typeof p.studio === 'string' ? p.studio : (p.studio?.name || ''));
      const resolvedS = resolveStudioAlias(rawS);
      if (resolvedS && resolvedS !== 'Other' && resolvedS.toLowerCase() !== cleanName.toLowerCase() && !seenStudios.has(resolvedS.toLowerCase()) && seenStudios.size < 5) {
        seenStudios.set(resolvedS.toLowerCase(), resolvedS);
      }
    }
    if (Array.isArray(p.actors)) {
      for (const a of p.actors) {
        const aName = decodeBasicEntities(typeof a === 'string' ? a : (a?.name || ''));
        if (aName && aName.toLowerCase() !== cleanName.toLowerCase() && !seenActors.has(aName.toLowerCase()) && isIndexableTaxonomyTerm('actor', aName, activeLang) && seenActors.size < 8) {
          seenActors.set(aName.toLowerCase(), aName);
        }
      }
    }
  }

  const genreLinks = [...seenCats.values()].map(cat => (
    isIndexableTaxonomyTerm('category', cat, activeLang)
      ? `<a href="/${activeLang}/category?name=${encodeURIComponent(cat)}">${escapeHtml(cat)}</a>`
      : `<span>${escapeHtml(cat)}</span>`
  )).join(', ');

  const studioLinks = [...seenStudios.values()].map(st => (
    isIndexableTaxonomyTerm('studio', st, activeLang)
      ? `<a href="/${activeLang}/studio?name=${encodeURIComponent(st)}">${escapeHtml(st)}</a>`
      : `<span>${escapeHtml(st)}</span>`
  )).join(', ');

  const actorLinks = [...seenActors.values()].map(act => (
    `<a href="/${activeLang}/actor?name=${encodeURIComponent(act)}">${escapeHtml(act)}</a>`
  )).join(', ');

  const siblingStudios = type === 'studio'
    ? ACTIVE_POPULAR_STUDIOS.filter(s => s.toLowerCase() !== cleanName.toLowerCase()).slice(0, 6)
        .map(s => `<a href="/${activeLang}/studio?name=${encodeURIComponent(s)}">${escapeHtml(s)}</a>`).join(', ')
    : '';

  const leadParts = [
    `${cleanName}${nativeName ? ` (${nativeName})` : ''} has ${totalCount} indexed HD JAV titles available to stream free on MISSAV-J.`
  ];
  if (releaseCodes.length > 0) {
    leadParts.push(`Recent verified release codes include ${releaseCodes.slice(0, 3).join(', ')}${latestDate ? ` (updated ${latestDate})` : ''}.`);
  }
  if (seenStudios.size > 0 && type !== 'studio') {
    leadParts.push(`Featured studios include ${[...seenStudios.values()].slice(0, 3).join(', ')}.`);
  } else if (seenActors.size > 0 && type !== 'actor') {
    leadParts.push(`Featured performers include ${[...seenActors.values()].slice(0, 3).join(', ')}.`);
  }

  const tableRows = [
    nativeName ? `<tr><th scope="row">${escapeHtml(labels.nativeNameLbl)}</th><td>${escapeHtml(nativeName)}</td></tr>` : '',
    `<tr><th scope="row">${escapeHtml(labels.totalVideosLbl)}</th><td>${escapeHtml(String(totalCount))} HD releases</td></tr>`,
    latestDate ? `<tr><th scope="row">Latest Catalog Update</th><td>${escapeHtml(latestDate)}</td></tr>` : '',
    releaseCodes.length > 0 ? `<tr><th scope="row">${escapeHtml(labels.releaseCodesLbl)}</th><td>${escapeHtml(releaseCodes.join(', '))}</td></tr>` : '',
    genreLinks ? `<tr><th scope="row">${escapeHtml(labels.genresLbl)}</th><td>${genreLinks}</td></tr>` : '',
    studioLinks ? `<tr><th scope="row">${escapeHtml(labels.studioLbl)}</th><td>${studioLinks}</td></tr>` : '',
    actorLinks ? `<tr><th scope="row">${type === 'actor' ? 'Co-Starring Actresses' : 'Featured Actresses'}</th><td>${actorLinks}</td></tr>` : ''
  ].filter(Boolean).join('');

  const lateralBlocks = [];
  if (actorLinks) {
    lateralBlocks.push(`<p style="margin: 4px 0;"><strong>${type === 'actor' ? 'Frequent Co-Stars:' : 'Top Featured Actresses:'}</strong> ${actorLinks}</p>`);
  }
  if (studioLinks) {
    lateralBlocks.push(`<p style="margin: 4px 0;"><strong>Related Studios:</strong> ${studioLinks}</p>`);
  }
  if (siblingStudios) {
    lateralBlocks.push(`<p style="margin: 4px 0;"><strong>Explore Official Studios:</strong> ${siblingStudios}</p>`);
  }
  if (genreLinks) {
    lateralBlocks.push(`<p style="margin: 4px 0;"><strong>Related Categories:</strong> ${genreLinks}</p>`);
  }

  const faqQ1 = type === 'actor'
    ? `How many ${cleanName} JAV videos are available on MISSAV-J?`
    : type === 'studio'
      ? `How many official ${cleanName} studio releases are cataloged on MISSAV-J?`
      : `How many ${cleanName} JAV videos are indexed on MISSAV-J?`;
  const faqA1 = `MISSAV-J currently indexes ${totalCount} HD titles for ${cleanName}${releaseCodes.length > 0 ? `, including recent codes ${releaseCodes.slice(0, 3).join(', ')}` : ''}${latestDate ? ` (latest update ${latestDate})` : ''}.`;

  const faqQ2 = type === 'actor'
    ? `Which studios and genres feature ${cleanName}?`
    : type === 'studio'
      ? `Which actresses and genres lead the ${cleanName} catalog?`
      : `Which studios and stars appear most in ${cleanName} releases?`;
  const faqA2Parts = [];
  if (seenStudios.size > 0) faqA2Parts.push(`studios such as ${[...seenStudios.values()].slice(0, 4).join(', ')}`);
  if (seenActors.size > 0) faqA2Parts.push(`actresses including ${[...seenActors.values()].slice(0, 4).join(', ')}`);
  if (seenCats.size > 0) faqA2Parts.push(`related genres like ${[...seenCats.values()].slice(0, 4).join(', ')}`);
  const faqA2 = faqA2Parts.length > 0
    ? `${cleanName} titles on MISSAV-J span ${faqA2Parts.join('; ')} with free HD streaming.`
    : `${cleanName} titles on MISSAV-J include full release code metadata and free HD streaming updated daily.`;

  return `
    <section class="taxonomy-profile-summary" style="margin: 16px 0; padding: 16px; background: rgba(255, 255, 255, 0.03); border-radius: 6px; font-size: 0.95rem; line-height: 1.6;">
      <h2 style="font-size: 1.1rem; margin-top: 0; color: #fff;">${escapeHtml(labels.catalogOverviewHeading)}: ${escapeHtml(cleanName)}</h2>
      <p style="margin: 8px 0 12px; color: #ddd;">${escapeHtml(leadParts.join(' '))}</p>
      <div class="seo-table-wrap">
        <table class="seo-spec-table">
          <caption>${escapeHtml(cleanName)} Catalog Summary</caption>
          <thead>
            <tr><th scope="col">Metric</th><th scope="col">Catalog Data</th></tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      ${lateralBlocks.length > 0 ? `<div class="taxonomy-lateral-links">${lateralBlocks.join('')}</div>` : ''}
      <h2 style="font-size: 1.02rem; margin: 14px 0 4px; color: #fff;">${escapeHtml(faqQ1)}</h2>
      <p style="margin: 0 0 10px; color: #ccc;">${escapeHtml(faqA1)}</p>
      <h2 style="font-size: 1.02rem; margin: 10px 0 4px; color: #fff;">${escapeHtml(faqQ2)}</h2>
      <p style="margin: 0; color: #ccc;">${escapeHtml(faqA2)}</p>
    </section>
  `;
}

const STUDIO_TABLE_META = {
  'S1': { codes: 'SSIS, SONE, SNIS', focus: 'Flagship 4K exclusives & superstar idols' },
  'Madonna': { codes: 'JUQ, JUY, JUL, ROE', focus: 'Married woman & mature dramatic cinema' },
  "Moody's": { codes: 'MIDV, MIDE, MIRD', focus: 'Blockbuster debuts, VR & variety epics' },
  'SOD': { codes: 'STARS, SDAB, SDDE', focus: 'Creative concepts & documentary realism' },
  'Attackers': { codes: 'ADN, ATID, RBD', focus: 'Suspenseful narrative drama & NTR arcs' },
  'IdeaPocket': { codes: 'IPZZ, IPX, IPZ', focus: 'Glamour aesthetics & exclusive starlets' },
  'Fitch': { codes: 'JUFE, JUFQ, JUX', focus: 'Voluptuous models & vibrant studio styling' },
  'FALENO': { codes: 'FSDSS, FNS, FLNS', focus: 'Digital-first 4K mastering & rising stars' },
  'Premium': { codes: 'PRED, PGD, PBD', focus: 'Urban elegance & stylish romance cinema' },
  'kawaii': { codes: 'CAWD, KAVR, KAWD', focus: 'Idol debuts, petite cast & bright aesthetics' },
  'Wanz Factory': { codes: 'WAAA, WANZ', focus: 'High-energy ensembles & anthology hits' },
  'E-BODY': { codes: 'EBWH, EBOD, EYAN', focus: 'High-gloss glamour & physique showcases' },
  'PRESTIGE': { codes: 'ABF, ABW, ABP', focus: 'Tokyo urban design & star discovery labels' },
  'FALENO TUBE': { codes: 'FPRE, FLAV, FTHT', focus: 'Digital specials & curated FALENO spin-offs' }
};

function buildCoreHubOverviewHtml({ type, activeLang, wpTotal, posts = [] }) {
  const lang = activeLang || 'en';
  if (type === 'trending' && posts.length > 0) {
    const rows = posts.slice(0, 10).map((p, idx) => {
      const code = escapeHtml(p.code || `#${p.id}`);
      const studio = resolveStudioAlias(decodeBasicEntities(typeof p.studio === 'string' ? p.studio : (p.studio?.name || ''))) || 'Studio';
      const studioCell = isIndexableTaxonomyTerm('studio', studio, lang)
        ? `<a href="/${lang}/studio?name=${encodeURIComponent(studio)}">${escapeHtml(studio)}</a>`
        : escapeHtml(studio);
      const views = Number(p.views || 0).toLocaleString('en-US');
      const vUrl = `/${lang}${canonicalWatchPath(p, p.id)}`;
      return `<tr><th scope="row">#${idx + 1}</th><td><a href="${escapeHtml(vUrl)}">${code}</a></td><td>${studioCell}</td><td>${escapeHtml(views)}</td></tr>`;
    }).join('');
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>What Are the Top Trending JAV Videos Today?</h2>
        <p style="color:#ddd; line-height:1.6;">MISSAV-J ranks trending Japanese adult videos in real time by verified viewer demand across 120,000+ HD titles. The chart below highlights today's top 10 most-watched release codes with direct studio links and instant streaming.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>Top 10 Trending JAV Releases on MISSAV-J</caption>
            <thead><tr><th scope="col">Rank</th><th scope="col">Release Code</th><th scope="col">Studio</th><th scope="col">Views</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <h2>How Often Does the Trending JAV Chart Update?</h2>
        <p style="color:#ccc;">Trending rankings refresh continuously as new daily releases from S1, Madonna, Moody's, IdeaPocket, and PRESTIGE accumulate views across English Subtitle, 4K, and Uncensored editions.</p>
      </section>
    `;
  }

  if (type === 'recent' && posts.length > 0) {
    const rows = posts.slice(0, 10).map((p) => {
      const code = escapeHtml(p.code || `#${p.id}`);
      const studio = resolveStudioAlias(decodeBasicEntities(typeof p.studio === 'string' ? p.studio : (p.studio?.name || ''))) || 'Studio';
      const studioCell = isIndexableTaxonomyTerm('studio', studio, lang)
        ? `<a href="/${lang}/studio?name=${encodeURIComponent(studio)}">${escapeHtml(studio)}</a>`
        : escapeHtml(studio);
      const actors = Array.isArray(p.actors) ? p.actors.map(a => decodeBasicEntities(typeof a === 'string' ? a : a?.name || '')).filter(Boolean).slice(0, 2).join(', ') : 'Featured Cast';
      const dateStr = formatReadableReleaseDate(p.date) || 'Today';
      const vUrl = `/${lang}${canonicalWatchPath(p, p.id)}`;
      return `<tr><th scope="row"><a href="${escapeHtml(vUrl)}">${code}</a></th><td>${studioCell}</td><td>${escapeHtml(actors || 'Featured Cast')}</td><td>${escapeHtml(dateStr)}</td></tr>`;
    }).join('');
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>What New JAV Releases Were Added Today?</h2>
        <p style="color:#ddd; line-height:1.6;">The MISSAV-J New Releases feed tracks the newest verified JAV release codes added daily from Japan's leading studios. Browse the latest 10 additions below with release dates, cast credits, and direct watch pages.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>Latest Daily JAV Releases on MISSAV-J</caption>
            <thead><tr><th scope="col">Release Code</th><th scope="col">Studio</th><th scope="col">Cast</th><th scope="col">Date</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <h2>Are New Releases Available with English Subtitles and 4K?</h2>
        <p style="color:#ccc;">Yes — newly indexed titles are automatically labeled by edition (<a href="/${lang}/category?name=English%20Subtitle">English Subtitle</a>, <a href="/${lang}/category?name=Uncensored%20leak">Uncensored leak</a>, and <a href="/${lang}/category?name=4K">4K</a>) alongside standard HD releases.</p>
      </section>
    `;
  }

  if (type === 'studios') {
    const rows = ACTIVE_POPULAR_STUDIOS.map(st => {
      const info = STUDIO_TABLE_META[st] || { codes: 'Official Prefix', focus: 'Curated HD JAV releases' };
      return `<tr><th scope="row"><a href="/${lang}/studio?name=${encodeURIComponent(st)}">${escapeHtml(st)}</a></th><td>${escapeHtml(info.codes)}</td><td>${escapeHtml(info.focus)}</td></tr>`;
    }).join('');
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>Which Official JAV Studios Are Indexed on MISSAV-J?</h2>
        <p style="color:#ddd; line-height:1.6;">MISSAV-J maintains verified catalogs for all 14 flagship Japanese adult video studios, organized by canonical release code prefixes, contract actress rosters, and daily HD additions.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>14 Official JAV Studios &amp; Release Code Prefixes</caption>
            <thead><tr><th scope="col">Official Studio</th><th scope="col">Signature Code Prefixes</th><th scope="col">Editorial Focus</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <h2>How Do JAV Release Code Prefixes Identify Each Studio?</h2>
        <p style="color:#ccc;">Every major Tokyo label assigns dedicated alphanumeric prefixes (for example SSIS/SONE for S1, JUQ/JUL for Madonna, and MIDV for Moody's), allowing instant studio lookup and verified filmography browsing.</p>
      </section>
    `;
  }

  if (type === 'categories') {
    const featuredCats = [
      { name: 'Uncensored', focus: 'Mosaic-free master streams & independent archives' },
      { name: 'Uncensored leak', focus: 'Unedited leaked studio master editions' },
      { name: 'English Subtitle', focus: 'Translated narrative dialogue for global viewers' },
      { name: '4K', focus: 'Native ultra-high-definition 2160p studio releases' },
      { name: 'Married Woman', focus: 'Domestic drama led by Madonna & Attackers' },
      { name: 'Mature Woman', focus: 'Acclaimed veteran actresses & dramatic arcs' },
      { name: 'Big Breasts', focus: 'Glamour catalogs from E-BODY, Fitch & S1' },
      { name: 'Vr', focus: 'Immersive 180-degree stereoscopic first-person titles' },
      { name: 'Debut', focus: 'Monthly rookie exclusive studio showcases' },
      { name: 'Cosplay', focus: 'Costume, uniform, maid & themed role-play releases' }
    ];
    const rows = featuredCats.map(c => (
      `<tr><th scope="row"><a href="/${lang}/category?name=${encodeURIComponent(c.name)}">${escapeHtml(c.name)}</a></th><td>${escapeHtml(c.focus)}</td></tr>`
    )).join('');
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>What JAV Categories and Editions Can You Browse?</h2>
        <p style="color:#ddd; line-height:1.6;">Explore 390+ curated JAV genres, resolutions, and language editions on MISSAV-J. Every indexable category requires verified catalog depth so viewers avoid empty or duplicate tag pages.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>Top JAV Genres &amp; Streaming Editions</caption>
            <thead><tr><th scope="col">Category Hub</th><th scope="col">Catalog Highlights</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <h2>How Are Categories Filtered for Quality?</h2>
        <p style="color:#ccc;">MISSAV-J merges duplicate genre aliases into canonical hubs and cross-links every category directly with matching official studios and verified actress directories.</p>
      </section>
    `;
  }

  if (type === 'actors' || type === 'popular-actors') {
    const featured = ['Yua Mikami', 'Saika Kawakita', 'Eimi Fukada', 'Kana Momonogi', 'Remu Suzumori', 'Ichika Matsumoto', 'Tsumugi Akari', 'Yui Hatano', 'Tsukasa Aoi', 'Karen Kaede'];
    const rows = featured.map(name => {
      const kanji = getCuratedActorNativeName(name) || '—';
      return `<tr><th scope="row"><a href="/${lang}/actor?name=${encodeURIComponent(name)}">${escapeHtml(name)}</a></th><td>${escapeHtml(kanji)}</td><td><a href="/${lang}/actor?name=${encodeURIComponent(name)}">Full HD Filmography</a></td></tr>`;
    }).join('');
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>Who Are the Most Searched JAV Actresses on MISSAV-J?</h2>
        <p style="color:#ddd; line-height:1.6;">Browse 1,800+ curated JAV actresses alphabetically or explore our top-ranked Japanese performers below, complete with native Kanji names, verified studio credits, and full HD release code filmographies.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>Featured JAV Actresses &amp; Native Kanji Directory</caption>
            <thead><tr><th scope="col">Actress Name</th><th scope="col">Japanese Name (Kanji)</th><th scope="col">Catalog</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <h2>How Are Actress Filmographies Organized?</h2>
        <p style="color:#ccc;">Each verified actress profile aggregates her official studio releases, co-starring cast links, genre tags, and daily HD additions under a single clean canonical URL.</p>
      </section>
    `;
  }

  if (type === 'home') {
    return `
      <section class="hub-seo-overview" style="margin: 18px 0; padding: 16px; background: rgba(255,255,255,0.03); border-radius: 6px;">
        <h2>What Makes the MISSAV-J Catalog Different?</h2>
        <p style="color:#ddd; line-height:1.6;">MISSAV-J indexes over ${escapeHtml(String(wpTotal || '120,000'))}+ free HD JAV videos updated daily across 14 official studios, 390+ curated genres, and 1,800+ verified actress filmographies with zero registration required.</p>
        <div class="seo-table-wrap">
          <table class="seo-spec-table">
            <caption>MISSAV-J Directory Overview</caption>
            <thead><tr><th scope="col">Directory Section</th><th scope="col">Coverage</th><th scope="col">Direct Link</th></tr></thead>
            <tbody>
              <tr><th scope="row">Trending Charts</th><td>Most-watched HD releases updated live</td><td><a href="/${lang}/trending">Trending Today</a></td></tr>
              <tr><th scope="row">Daily New Releases</th><td>Latest verified JAV release codes added daily</td><td><a href="/${lang}/recent">New Releases</a></td></tr>
              <tr><th scope="row">Official Studios</th><td>14 major Tokyo labels (S1, Madonna, Moody's, SOD, IdeaPocket, PRESTIGE)</td><td><a href="/${lang}/studios">Studios Directory</a></td></tr>
              <tr><th scope="row">Actresses A–Z</th><td>1,800+ verified performers with Japanese Kanji &amp; full filmographies</td><td><a href="/${lang}/actors">Actresses Directory</a></td></tr>
              <tr><th scope="row">Genres &amp; Editions</th><td>390+ categories including English Subtitle, Uncensored Leak, 4K &amp; VR</td><td><a href="/${lang}/categories">Categories Directory</a></td></tr>
            </tbody>
          </table>
        </div>
        <h2>How Can You Search by JAV Release Code or Actress?</h2>
        <p style="color:#ccc;">Use the top search bar or browse directly by <a href="/${lang}/studios">Studio</a>, <a href="/${lang}/actors">Actress</a>, or <a href="/${lang}/categories">Category</a> to locate any official release code in seconds.</p>
      </section>
    `;
  }

  return '';
}

const DESC_TEMPLATES = {
  'zh-TW': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.includes(ed)) parts.push(ed);
    if (a) parts.push(`主演 ${a}`);
    if (s) parts.push(`片商 ${s}`);
    if (d) parts.push(`片長 ${d}`);
    const extra = parts.length ? `（${parts.join('・')}）` : '';
    return `免費線上觀看 ${c ? c + ' ' : ''}${t}${extra}，MISSAV-J 高畫質 JAV 串流每日更新，免註冊立即播放。`;
  },
  'zh-CN': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.includes(ed)) parts.push(ed);
    if (a) parts.push(`主演 ${a}`);
    if (s) parts.push(`片商 ${s}`);
    if (d) parts.push(`时长 ${d}`);
    const extra = parts.length ? `（${parts.join('·')}）` : '';
    return `免费在线观看 ${c ? c + ' ' : ''}${t}${extra}，MISSAV-J 高清 JAV 流媒体每日更新，免注册立即播放。`;
  },
  'en': (c, t, a, s, d = '', ed = '') => {
    const metaParts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) metaParts.push(ed);
    if (a) metaParts.push(`starring ${a}`);
    if (s) metaParts.push(`by ${s}`);
    if (d) metaParts.push(`(${d})`);
    const extra = metaParts.length ? ` ${metaParts.join(' ')}` : '';
    return `Watch ${c ? c + ' ' : ''}${t}${extra} free in HD on MISSAV-J — fast online JAV streaming with daily updates.`;
  },
  'ja': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.includes(ed)) parts.push(ed);
    if (a) parts.push(`${a}出演`);
    if (s) parts.push(`${s}制作`);
    if (d) parts.push(`収録 ${d}`);
    const extra = parts.length ? `（${parts.join('・')}）` : '';
    return `MISSAV-Jで ${c ? c + ' ' : ''}${t}${extra} を高画質HDで無料視聴。登録不要・毎日最新作を更新中。`;
  },
  'ko': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.includes(ed)) parts.push(ed);
    if (a) parts.push(`${a} 주연`);
    if (s) parts.push(`${s} 제작`);
    if (d) parts.push(`${d}`);
    const extra = parts.length ? ` (${parts.join(', ')})` : '';
    return `MISSAV-J에서 ${c ? c + ' ' : ''}${t}${extra} 고화질 HD 무료 스트리밍 시청. 매일 신작 업데이트.`;
  },
  'ms': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`dibintangi ${a}`);
    if (s) parts.push(`studio ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Tonton ${c ? c + ' ' : ''}${t}${extra} secara percuma dalam HD pantas di MISSAV-J — kemas kini JAV harian.`;
  },
  'th': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.includes(ed)) parts.push(ed);
    if (a) parts.push(`นำแสดงโดย ${a}`);
    if (s) parts.push(`ค่าย ${s}`);
    if (d) parts.push(`ความยาว ${d}`);
    const extra = parts.length ? ` (${parts.join(' ')})` : '';
    return `ดู ${c ? c + ' ' : ''}${t}${extra} ฟรีระดับ HD บน MISSAV-J อัปเดตผลงาน JAV ใหม่ทุกวัน`;
  },
  'de': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`mit ${a}`);
    if (s) parts.push(`von ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Sehen Sie ${c ? c + ' ' : ''}${t}${extra} kostenlos in HD auf MISSAV-J — tägliche JAV-Updates ohne Registrierung.`;
  },
  'fr': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`avec ${a}`);
    if (s) parts.push(`par ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Regardez ${c ? c + ' ' : ''}${t}${extra} gratuitement en HD sur MISSAV-J — streaming JAV fluide et mises à jour quotidiennes.`;
  },
  'vi': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`diễn viên ${a}`);
    if (s) parts.push(`hãng ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Xem ${c ? c + ' ' : ''}${t}${extra} miễn phí chất lượng HD trên MISSAV-J — cập nhật JAV mới mỗi ngày.`;
  },
  'id': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`dibintangi ${a}`);
    if (s) parts.push(`studio ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Nonton ${c ? c + ' ' : ''}${t}${extra} gratis streaming HD cepat di MISSAV-J — update katalog JAV setiap hari.`;
  },
  'fil': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`kasama si ${a}`);
    if (s) parts.push(`mula sa ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Panoorin ang ${c ? c + ' ' : ''}${t}${extra} nang libre sa HD sa MISSAV-J — may bagong JAV updates araw-araw.`;
  },
  'pt': (c, t, a, s, d = '', ed = '') => {
    const parts = [];
    if (ed && !t.toLowerCase().includes(ed.toLowerCase())) parts.push(ed);
    if (a) parts.push(`com ${a}`);
    if (s) parts.push(`estúdio ${s}`);
    if (d) parts.push(`(${d})`);
    const extra = parts.length ? ` ${parts.join(' ')}` : '';
    return `Assista ${c ? c + ' ' : ''}${t}${extra} grátis em HD no MISSAV-J — streaming JAV rápido com atualizações diárias.`;
  }
};

const SEO_I18N = {
  en: {
    home: { t: "MISSAV-J — Free HD JAV Streaming, 120,000+ Videos Daily", d: "Stream 120,000+ HD JAV videos free on MISSAV-J with daily updates, English subtitles, Uncensored Leak releases, top actresses, and studio catalogs." },
    actor: { t: "%s JAV Filmography & Full Codes HD | MISSAV-J", d: "Watch HD JAV videos starring %s free online on MISSAV-J. Browse verified release codes, full filmography, studios, and daily HD updates." },
    category: { t: "%s JAV Videos — Free HD Streaming | MISSAV-J", d: "Stream the latest %s JAV videos in HD online free on MISSAV-J. Explore curated release codes, top actresses, English subtitles, and daily updates." },
    tag: { t: "#%s Tagged JAV Videos Free HD | MISSAV-J", d: "Browse HD JAV videos tagged \"%s\" on MISSAV-J with verified release codes, cast credits, studio listings, and fast free daily catalog updates." },
    studio: { t: "%s JAV Catalog — Official Studio Codes HD | MISSAV-J", d: "Explore official %s studio JAV releases on MISSAV-J. Stream verified %s codes free in HD with actress credits and daily catalog updates." },
    trending: { t: "Trending JAV Videos Today — Top Watched HD | MISSAV-J", d: "Watch the most popular and most viewed HD JAV videos trending today on MISSAV-J, ranked by real viewer interest with English subtitles and daily updates." },
    recent: { t: "New JAV Releases Today — Latest HD Codes | MISSAV-J", d: "Watch today's newest JAV release codes added daily on MISSAV-J with instant HD streaming, English subtitles, Uncensored Leak editions, and full cast info." },
    actors: { t: "JAV Actresses A–Z Directory — 1,800+ Stars | MISSAV-J", d: "Browse 1,800+ curated JAV actresses alphabetically on MISSAV-J with verified filmography links, Japanese names, studio credits, and free HD streaming catalogs." },
    popular_actors: { t: "Top Popular JAV Actresses Ranked (HD) | MISSAV-J", d: "Discover the most popular and top-ranked Japanese AV actresses on MISSAV-J featuring curated HD filmographies, studio hits, and trending daily releases." },
    categories: { t: "JAV Categories & Genres — 390+ HD Topics | MISSAV-J", d: "Explore 390+ curated JAV genres and categories on MISSAV-J including Uncensored Leak, English Subtitles, 4K HD, Cosplay, Mature, and studio collections." },
    studios: { t: "JAV Studios Directory — 14 Official Labels | MISSAV-J", d: "Browse 14 official JAV studios and labels on MISSAV-J including S1, Madonna, Moody's, SOD, IdeaPocket, Attackers, PRESTIGE, and FALENO with daily HD updates." },
    search: { t: "Search Results | MISSAV-J", d: "Search 120,000+ free HD JAV videos on MISSAV-J by release code, actress name, genre, or official studio label with instant catalog filtering and results." },
    history: { t: "Session History | MISSAV-J", d: "Review your recently watched JAV videos and local session history on MISSAV-J to quickly resume playback across your favorite HD releases anytime." },
    watch_later: { t: "Watch Later | MISSAV-J", d: "Access your personal Watch Later playlist of saved HD JAV videos on MISSAV-J, stored privately in your browser for quick one-click replay anytime." },
    dmca: { t: "DMCA Copyright Notice & Policy | MISSAV-J", d: "Read the MISSAV-J Digital Millennium Copyright Act (DMCA) compliance policy, designated copyright contact, and notice-and-takedown submission guidelines." },
    2257: { t: "18 U.S.C. 2257 Record-Keeping Compliance | MISSAV-J", d: "Read the MISSAV-J 18 U.S.C. 2257 record-keeping compliance statement confirming all performers depicted in indexed third-party content were 18 or older." },
    privacy_policy: { t: "Privacy Policy | MISSAV-J", d: "Read the MISSAV-J Privacy Policy explaining how we handle standard log files, browser preferences, cookies, third-party ad networks, and user privacy." },
    terms: { t: "Terms of Service & User Agreement | MISSAV-J", d: "Review the MISSAV-J Terms of Service including our 18+ age requirement, third-party indexing disclaimers, acceptable use rules, and user obligations." },
    contact: { t: "Contact Us & Business Partnerships | MISSAV-J", d: "Contact the MISSAV-J team for advertising inquiries, banner sponsorships, partnership proposals, content reporting, DMCA notices, and user support." },
    default: { t: "MISSAV-J — Free HD JAV Streaming", d: "Stream 120,000+ free HD JAV videos online on MISSAV-J with daily release updates, English subtitles, top actresses, genres, and studio directories." }
  },
  id: {
    home: { t: "MISSAV-J | Nonton JAV HD Gratis — 120.000+ Video Update Harian", d: "Streaming 120.000+ video JAV HD gratis di MISSAV-J dengan update rilis setiap hari, subtitle, edisi Uncensored Leak, daftar aktris top, dan katalog studio." },
    actor: { t: "Video JAV %s & Filmografi Lengkap | MISSAV-J", d: "Nonton video JAV yang dibintangi %s kualitas HD gratis di MISSAV-J. Jelajahi kode rilis lengkap, studio, dan update terbaru." },
    category: { t: "Nonton Video JAV %s HD Gratis | MISSAV-J", d: "Streaming koleksi video JAV %s terbaru dalam kualitas HD gratis di MISSAV-J dengan update rilis setiap hari." },
    studio: { t: "Katalog Video JAV Studio %s HD | MISSAV-J", d: "Jelajahi koleksi resmi rilis studio %s di MISSAV-J. Streaming kode JAV %s HD gratis dengan katalog terverifikasi." },
    trending: { t: "Video JAV Trending & Terpopuler Hari Ini | MISSAV-J", d: "Tonton video JAV paling populer dan paling banyak ditonton hari ini dalam HD di MISSAV-J." },
    recent: { t: "Rilis Video JAV Terbaru Hari Ini — Update HD | MISSAV-J", d: "Nonton kode rilis JAV terbaru yang ditambahkan setiap hari dalam kualitas HD gratis di MISSAV-J." },
    actors: { t: "Direktori Aktris JAV (2.400+ Bintang) | MISSAV-J", d: "Jelajahi 2.400+ aktris JAV secara alfabetis di MISSAV-J lengkap dengan filmografi dan koleksi HD." },
    categories: { t: "Semua Kategori & Genre JAV Lengkap | MISSAV-J", d: "Eksplorasi 390+ kategori JAV termasuk Uncensored, 4K, Cosplay, dan drama favorit di MISSAV-J." },
    studios: { t: "Daftar Studio & Label JAV Resmi | MISSAV-J", d: "Telusuri studio JAV teratas di MISSAV-J termasuk S1, Madonna, Moody's, SOD, IdeaPocket, Attackers, dan FALENO." },
    search: { t: "Hasil Pencarian | MISSAV-J", d: "Hasil pencarian video JAV HD gratis di MISSAV-J." },
    history: { t: "Riwayat Sesi | MISSAV-J", d: "Video JAV yang baru saja Anda tonton di MISSAV-J." },
    watch_later: { t: "Tonton Nanti | MISSAV-J", d: "Video JAV yang Anda simpan untuk ditonton nanti di MISSAV-J." },
    dmca: { t: "Kebijakan Hak Cipta DMCA | MISSAV-J", d: "Kebijakan DMCA MISSAV-J. Cara mengirimkan keluhan hak cipta dan permintaan penghapusan konten." },
    2257: { t: "Pernyataan Kepatuhan 18 U.S.C. 2257 | MISSAV-J", d: "Pernyataan kepatuhan pencatatan 18 U.S.C. 2257. Semua pemeran berusia 18 tahun ke atas saat produksi." },
    privacy_policy: { t: "Kebijakan Privasi | MISSAV-J", d: "Kebijakan Privasi MISSAV-J. Pelajari bagaimana kami melindungi privasi pengguna dan standar kepatuhan." },
    terms: { t: "Ketentuan Layanan & Perjanjian Pengguna | MISSAV-J", d: "Ketentuan Layanan MISSAV-J. Pelajari panduan penggunaan situs dan syarat hukum." },
    contact: { t: "Hubungi Kami & Kemitraan Bisnis | MISSAV-J", d: "Hubungi MISSAV-J untuk pertanyaan periklanan, sponsor banner, dan dukungan teknis." },
    default: { t: "MISSAV-J | Nonton JAV HD Gratis", d: "Streaming 120.000+ video JAV HD gratis di MISSAV-J dengan update harian." }
  },
  ja: {
    home: { t: "MISSAV-J | 無料HD JAV オンライン視聴 — 毎日更新12万本以上", d: "MISSAV-Jで12万本以上の高画質HD JAV動画を無料視聴。毎日最新作を更新、無修正リーク版、人気AV女優・メーカー別カタログを完備。" },
    actor: { t: "%s 出演JAV動画・作品一覧 | MISSAV-J", d: "MISSAV-Jで %s 出演の高画質JAV動画を無料ストリーミング。最新品番・出演作品リストを今すぐ視聴。" },
    category: { t: "%s JAV動画・無料HD配信 | MISSAV-J", d: "MISSAV-Jで最新の %s JAV動画を高画質HDで無料視聴。人気品番や毎日更新の新作をチェック。" },
    studio: { t: "%s メーカー作品・無料HD視聴 | MISSAV-J", d: "%s 公式カタログのJAV動画をMISSAV-Jで視聴。%s の最新品番を高画質で無料ストリーミング。" },
    trending: { t: "急上昇・人気ランキング JAV動画 | MISSAV-J", d: "今MISSAV-Jで最も視聴されている人気急上昇JAV動画を無料HDでチェック。" },
    recent: { t: "本日の新着JAV動画・毎日更新 | MISSAV-J", d: "本日追加されたばかりの最新品番JAV動画をMISSAV-Jで無料高画質ストリーミング。" },
    actors: { t: "AV女優一覧ディレクトリ（2,400名以上） | MISSAV-J", d: "2,400名以上のAV女優を五十音・アルファベット順で検索し、全出演JAV動画を無料HD視聴。" },
    categories: { t: "JAVジャンル・カテゴリー一覧 | MISSAV-J", d: "無修正、4K、コスプレ、人妻など390以上のJAVカテゴリーから好みの動画をMISSAV-Jで検索。" },
    studios: { t: "人気AVメーカー・レーベル一覧 | MISSAV-J", d: "S1、Madonna、Moody's、SOD、IdeaPocket、Attackersなど主要メーカー作品をMISSAV-Jで無料視聴。" },
    search: { t: "検索結果 | MISSAV-J", d: "MISSAV-Jの高画質JAV動画検索結果。" },
    history: { t: "視聴履歴 | MISSAV-J", d: "MISSAV-Jで最近視聴したJAV動画。" },
    watch_later: { t: "後で見る | MISSAV-J", d: "MISSAV-Jで後で見るために保存したJAV動画。" },
    default: { t: "MISSAV-J | 無料HD JAV オンライン視聴", d: "MISSAV-Jで12万本以上の高画質JAV動画を毎日更新で無料視聴。" }
  },
  ko: {
    home: { t: "MISSAV-J | 무료 HD JAV 온라인 — 매일 12만 편 이상 업데이트", d: "MISSAV-J에서 12만 편 이상의 고화질 HD JAV 동영상을 무료로 시청하세요. 매일 신작 업데이트, 무삭제 유출판, 인기 배우 및 제작사 카탈로그 제공." },
    actor: { t: "%s 출연 JAV 동영상 및 필모그래피 | MISSAV-J", d: "MISSAV-J에서 %s 출연 고화질 HD JAV 동영상을 무료로 감상하세요. 전체 품번과 최신작을 바로 확인할 수 있습니다." },
    category: { t: "%s JAV 동영상 무료 HD 시청 | MISSAV-J", d: "MISSAV-J에서 최신 %s JAV 동영상을 고화질 HD로 무료 스트리밍하세요. 매일 새로운 작품이 업데이트됩니다." },
    studio: { t: "%s 스튜디오 JAV 작품 모음 | MISSAV-J", d: "%s 공식 JAV 작품 컬렉션을 MISSAV-J에서 무료 HD로 시청하세요. 검증된 %s 품번 카탈로그 제공." },
    trending: { t: "인기 급상승 JAV 동영상 TOP | MISSAV-J", d: "지금 MISSAV-J에서 가장 많이 시청되는 인기 JAV 동영상을 무료 HD로 감상하세요." },
    recent: { t: "오늘의 최신 JAV 신작 업데이트 | MISSAV-J", d: "매일 새롭게 추가되는 최신 JAV 품번 동영상을 MISSAV-J에서 고화질로 무료 시청하세요." },
    actors: { t: "전체 JAV 배우 디렉토리 (2,400명 이상) | MISSAV-J", d: "2,400명 이상의 JAV 배우 목록과 배우별 출연 작품 전체를 MISSAV-J에서 탐색하세요." },
    categories: { t: "전체 JAV 장르 및 카테고리 목록 | MISSAV-J", d: "무삭제, 4K, 코스프레, 드라마 등 390개 이상의 JAV 카테고리를 MISSAV-J에서 찾아보세요." },
    studios: { t: "주요 JAV 스튜디오 및 레이블 | MISSAV-J", d: "S1, Madonna, Moody's, SOD, IdeaPocket 등 인기 JAV 제작사 작품을 MISSAV-J에서 시청하세요." },
    search: { t: "검색 결과 | MISSAV-J", d: "MISSAV-J 무료 HD JAV 동영상 검색 결과." },
    history: { t: "시청 기록 | MISSAV-J", d: "MISSAV-J에서 최근에 시청한 JAV 동영상." },
    watch_later: { t: "나중에 보기 | MISSAV-J", d: "MISSAV-J에 나중에 보기 위해 저장한 JAV 동영상." },
    default: { t: "MISSAV-J | 무료 HD JAV 온라인", d: "MISSAV-J에서 12만 편 이상의 HD JAV 동영상을 무료로 시청하세요." }
  },
  'zh-TW': {
    home: { t: "MISSAV-J | 免費高清 JAV 線上看 — 每日更新 120,000+ 部影片", d: "在 MISSAV-J 免費線上觀看 120,000+ 部高清 HD JAV 影片，每日即時更新番號、無修正流出片、熱門女優與知名片商完整片庫。" },
    actor: { t: "%s 主演 JAV 影片與作品全集 | MISSAV-J", d: "在 MISSAV-J 免費高清線上觀看 %s 出演的所有 JAV 番號與精選作品，免註冊立即播放。" },
    category: { t: "%s JAV 影片免費 HD 線上看 | MISSAV-J", d: "在 MISSAV-J 免費觀看最新最齊全的 %s JAV 影片，高畫質流暢串流每日更新。" },
    studio: { t: "%s 片商官方作品集 HD 線上看 | MISSAV-J", d: "探索 %s 官方完整 JAV 番號作品集，在 MISSAV-J 免費高清高速觀看 %s 全部熱門發佈。" },
    trending: { t: "熱門排行 JAV 影片 — 最多觀看 HD | MISSAV-J", d: "在 MISSAV-J 觀看目前人氣最高、最多人點擊的熱門 JAV 影片，每日即時更新。" },
    recent: { t: "今日最新發佈 JAV 番號 — 每日 HD 更新 | MISSAV-J", d: "在 MISSAV-J 搶先免費觀看今日最新上架的 JAV 番號影片與無修正高清新作。" },
    actors: { t: "JAV 女優完整名錄（2,400+ 位女優） | MISSAV-J", d: "瀏覽 MISSAV-J 收錄的 2,400+ 位人氣 JAV 女優列表與完整個人作品集。" },
    categories: { t: "JAV 分類與題材大全 | MISSAV-J", d: "探索 MISSAV-J 超過 390 種 JAV 分類標籤，包含無修正、4K、角色扮演、劇情與人妻等。" },
    studios: { t: "熱門 JAV 片商與廠牌目錄 | MISSAV-J", d: "瀏覽 S1、Madonna、Moody's、SOD、IdeaPocket、Attackers 等各大片商最新 JAV 影片。" },
    search: { t: "搜尋結果 | MISSAV-J", d: "MISSAV-J 免費高清 JAV 影片搜尋結果。" },
    history: { t: "觀看歷史 | MISSAV-J", d: "您最近在 MISSAV-J 觀看的 JAV 影片。" },
    watch_later: { t: "稍後觀看 | MISSAV-J", d: "您保存在 MISSAV-J 稍後觀看的 JAV 影片。" },
    default: { t: "MISSAV-J | 免費高清 JAV 線上看", d: "在 MISSAV-J 免費觀看 120,000+ 部高清 JAV 影片。" }
  },
  'zh-CN': {
    home: { t: "MISSAV-J | 免费高清 JAV 在线看 — 每日更新 120,000+ 部视频", d: "在 MISSAV-J 免费在线观看 120,000+ 部高清 HD JAV 视频，每日实时更新番号、无修正流出片、热门女优与知名片商完整片库。" },
    actor: { t: "%s 主演 JAV 视频与作品全集 | MISSAV-J", d: "在 MISSAV-J 免费高清在线观看 %s 出演的所有 JAV 番号与精选作品，免注册立即播放。" },
    category: { t: "%s JAV 视频免费 HD 在线看 | MISSAV-J", d: "在 MISSAV-J 免费观看最新最全的 %s JAV 视频，高清流畅流媒体每日更新。" },
    studio: { t: "%s 片商官方作品集 HD 在线看 | MISSAV-J", d: "探索 %s 官方完整 JAV 番号作品集，在 MISSAV-J 免费高清高速观看 %s 全部热门发布。" },
    trending: { t: "热门排行 JAV 视频 — 最多观看 HD | MISSAV-J", d: "在 MISSAV-J 观看目前人气最高、最多人点击的热门 JAV 视频，每日实时更新。" },
    recent: { t: "今日最新发布 JAV 番号 — 每日 HD 更新 | MISSAV-J", d: "在 MISSAV-J 抢先免费观看今日最新上架的 JAV 番号视频与无修正高清新作。" },
    actors: { t: "JAV 女优完整名录（2,400+ 位女优） | MISSAV-J", d: "浏览 MISSAV-J 收录的 2,400+ 位人气 JAV 女优列表与完整个人作品集。" },
    categories: { t: "JAV 分类与题材大全 | MISSAV-J", d: "探索 MISSAV-J 超过 390 种 JAV 分类标签，包含无修正、4K、角色扮演、剧情与人妻等。" },
    studios: { t: "热门 JAV 片商与厂牌目录 | MISSAV-J", d: "浏览 S1、Madonna、Moody's、SOD、IdeaPocket、Attackers 等各大片商最新 JAV 视频。" },
    search: { t: "搜索结果 | MISSAV-J", d: "MISSAV-J 免费高清 JAV 视频搜索结果。" },
    history: { t: "观看历史 | MISSAV-J", d: "您最近在 MISSAV-J 观看的 JAV 视频。" },
    watch_later: { t: "稍后观看 | MISSAV-J", d: "您保存在 MISSAV-J 稍后观看的 JAV 视频。" },
    default: { t: "MISSAV-J | 免费高清 JAV 在线看", d: "在 MISSAV-J 免费观看 120,000+ 部高清 JAV 视频。" }
  },
  ms: {
    home: { t: "MISSAV-J | Tonton JAV HD Percuma — 120,000+ Video Harian", d: "Strim 120,000+ video JAV HD percuma di MISSAV-J dengan kemas kini harian, edisi Uncensored Leak, pelakon popular dan katalog studio rasmi." },
    actor: { t: "Video JAV %s & Filmografi Penuh | MISSAV-J", d: "Tonton video JAV HD dibintangi %s secara percuma di MISSAV-J. Terokai kod terbitan dan profil lengkap pelakon." },
    category: { t: "Tonton Video JAV %s HD Percuma | MISSAV-J", d: "Strim koleksi video JAV %s terkini dalam HD secara percuma di MISSAV-J dengan kemas kini setiap hari." },
    studio: { t: "Koleksi Rasmi Studio JAV %s HD | MISSAV-J", d: "Terokai koleksi rasmi terbitan studio %s di MISSAV-J dalam kualiti HD pantas tanpa pendaftaran." },
    trending: { t: "Video JAV Trending & Paling Popular | MISSAV-J", d: "Tonton video JAV paling popular dan paling banyak ditonton hari ini dalam HD di MISSAV-J." },
    recent: { t: "Terbitan JAV Terkini Hari Ini — Kemas Kini HD | MISSAV-J", d: "Tonton kod terbitan JAV terbaharu yang dikemas kini setiap hari dalam HD percuma di MISSAV-J." },
    actors: { t: "Direktori Pelakon JAV (2,400+ Bintang) | MISSAV-J", d: "Semak imbas 2,400+ pelakon JAV mengikut abjad di MISSAV-J berserta katalog filemografi HD." },
    categories: { t: "Semua Kategori & Genre JAV | MISSAV-J", d: "Terokai 390+ kategori JAV termasuk Uncensored, 4K, Cosplay dan genre pilihan di MISSAV-J." },
    studios: { t: "Katalog Studio & Label JAV Teratas | MISSAV-J", d: "Layari studio JAV rasmi di MISSAV-J termasuk S1, Madonna, Moody's, SOD, IdeaPocket dan FALENO." },
    search: { t: "Hasil Carian | MISSAV-J", d: "Hasil carian untuk video JAV HD percuma di MISSAV-J." },
    history: { t: "Sejarah Sesi | MISSAV-J", d: "Video JAV yang anda tonton baru-baru ini di MISSAV-J." },
    watch_later: { t: "Simpan Tonton Nanti | MISSAV-J", d: "Video JAV yang anda simpan untuk ditonton nanti di MISSAV-J." },
    default: { t: "MISSAV-J | Tonton JAV HD Percuma", d: "Strim 120,000+ video JAV HD percuma di MISSAV-J dengan kemas kini harian." }
  },
  th: {
    home: { t: "MISSAV-J | ดู JAV HD ฟรีออนไลน์ — 120,000+ วิดีโออัปเดตทุกวัน", d: "สตรีมวิดีโอ JAV ระดับ HD มากกว่า 120,000 เรื่องฟรีบน MISSAV-J อัปเดตใหม่ทุกวัน ครบทั้งเวอร์ชันไม่เซ็นเซอร์ นักแสดงดัง และค่ายหนังชั้นนำ" },
    actor: { t: "ผลงาน JAV %s และรายชื่อหนังทั้งหมด | MISSAV-J", d: "ดูวิดีโอ JAV นำแสดงโดย %s ในความคมชัด HD ฟรีบน MISSAV-J ค้นหารหัสเรื่องและประวัติผลงานครบถ้วน" },
    category: { t: "ดูวิดีโอ JAV %s HD ฟรี | MISSAV-J", d: "สตรีมวิดีโอ JAV หมวด %s ล่าสุดในความคมชัดระดับ HD ฟรีบน MISSAV-J อัปเดตใหม่ทุกวัน" },
    studio: { t: "รวมผลงาน JAV ค่าย %s HD ฟรี | MISSAV-J", d: "สำรวจคอลเลกชันอย่างเป็นทางการของค่าย %s บน MISSAV-J ดูรหัสเรื่อง %s HD ฟรีไม่สะดุด" },
    trending: { t: "วิดีโอ JAV ยอดนิยม — ดูมากที่สุด HD | MISSAV-J", d: "ดูวิดีโอ JAV ที่ได้รับความนิยมและยอดวิวสูงสุดวันนี้ระดับ HD บน MISSAV-J" },
    recent: { t: "วิดีโอ JAV มาใหม่ล่าสุดวันนี้ — อัปเดตทุกวัน | MISSAV-J", d: "ดูรหัสเรื่อง JAV เปิดตัวใหม่ล่าสุดประจำวันนี้ฟรีระดับ HD บน MISSAV-J" },
    actors: { t: "ทำเนียบนักแสดงหญิง JAV (2,400+ คน) | MISSAV-J", d: "ค้นหานักแสดงหญิง JAV มากกว่า 2,400 คนตามตัวอักษรพร้อมรายชื่อผลงาน HD บน MISSAV-J" },
    categories: { t: "รวมหมวดหมู่และแนว JAV ทั้งหมด | MISSAV-J", d: "สำรวจหมวดหมู่ JAV กว่า 390 หมวด ทั้งไม่เซ็นเซอร์ 4K คอสเพลย์ และแนวยอดนิยมบน MISSAV-J" },
    studios: { t: "แคตตาล็อกค่ายและสตูดิโอ JAV ชั้นนำ | MISSAV-J", d: "เลือกชมผลงานจากค่าย JAV ดังอย่าง S1, Madonna, Moody's, SOD, IdeaPocket และ FALENO บน MISSAV-J" },
    search: { t: "ผลการค้นหา | MISSAV-J", d: "ผลการค้นหาวิดีโอ JAV HD ฟรีบน MISSAV-J" },
    history: { t: "ประวัติการเข้าชม | MISSAV-J", d: "วิดีโอ JAV ที่คุณเพิ่งดูล่าสุดบน MISSAV-J" },
    watch_later: { t: "ดูภายหลัง | MISSAV-J", d: "วิดีโอ JAV ที่คุณบันทึกไว้เพื่อดูภายหลังบน MISSAV-J" },
    default: { t: "MISSAV-J | ดู JAV HD ฟรีออนไลน์", d: "สตรีมวิดีโอ JAV HD มากกว่า 120,000 เรื่องฟรีบน MISSAV-J" }
  },
  de: {
    home: { t: "MISSAV-J | Kostenlos HD JAV Online — 120.000+ Videos Täglich", d: "Streamen Sie über 120.000 HD-JAV-Videos kostenlos auf MISSAV-J mit täglichen Updates, unzensierten Releases, Top-Darstellerinnen und Studio-Katalogen." },
    actor: { t: "%s JAV-Videos & Filmografie HD | MISSAV-J", d: "Sehen Sie HD-JAV-Videos mit %s kostenlos online auf MISSAV-J. Vollständige Release-Codes, Studios und tägliche Updates." },
    category: { t: "%s JAV-Videos kostenlos in HD | MISSAV-J", d: "Streamen Sie die neuesten %s JAV-Videos kostenlos in HD auf MISSAV-J mit täglichen Katalog-Updates." },
    studio: { t: "%s Studio JAV-Videos HD | MISSAV-J", d: "Entdecken Sie offizielle %s Studio-Releases auf MISSAV-J und streamen Sie verifizierte %s Codes kostenlos in HD." },
    trending: { t: "Beliebte JAV-Videos — Meistgesehen HD | MISSAV-J", d: "Sehen Sie die beliebtesten und meistgesehenen HD-JAV-Videos von heute kostenlos auf MISSAV-J." },
    recent: { t: "Neue JAV-Releases heute — Tägliche HD-Updates | MISSAV-J", d: "Sehen Sie die heute neu hinzugefügten JAV-Release-Codes kostenlos in HD auf MISSAV-J." },
    actors: { t: "JAV-Darstellerinnen Verzeichnis (2.400+ Stars) | MISSAV-J", d: "Durchsuchen Sie 2.400+ JAV-Darstellerinnen alphabetisch auf MISSAV-J inklusive Filmografie und japanischer Namen." },
    categories: { t: "JAV-Genres & Kategorien Übersicht | MISSAV-J", d: "Entdecken Sie 390+ JAV-Kategorien darunter Unzensiert, 4K HD, Cosplay und Drama auf MISSAV-J." },
    studios: { t: "Top JAV-Studios & Labels Katalog | MISSAV-J", d: "Entdecken Sie offizielle JAV-Studios auf MISSAV-J wie S1, Madonna, Moody's, SOD, IdeaPocket und FALENO." },
    search: { t: "Suchergebnisse | MISSAV-J", d: "Suchergebnisse für kostenlose HD-JAV-Videos auf MISSAV-J." },
    history: { t: "Verlauf | MISSAV-J", d: "Ihre kürzlich angesehenen JAV-Videos auf MISSAV-J." },
    watch_later: { t: "Später ansehen | MISSAV-J", d: "Ihre gespeicherten JAV-Videos auf MISSAV-J." },
    default: { t: "MISSAV-J | Kostenlos HD JAV Online", d: "Streamen Sie über 120.000 HD-JAV-Videos kostenlos auf MISSAV-J." }
  },
  fr: {
    home: { t: "MISSAV-J | Regarder JAV HD Gratuit — 120 000+ Vidéos par Jour", d: "Streamez plus de 120 000 vidéos JAV HD gratuitement sur MISSAV-J avec mises à jour quotidiennes, éditions non censurées, actrices et studios." },
    actor: { t: "Vidéos JAV %s & Filmographie HD | MISSAV-J", d: "Regardez les vidéos JAV avec %s en HD gratuitement sur MISSAV-J. Parcourez les codes vérifiés et sa filmographie complète." },
    category: { t: "Vidéos JAV %s en HD Gratuit | MISSAV-J", d: "Regardez les dernières vidéos JAV %s en HD gratuitement sur MISSAV-J avec des ajouts quotidiens." },
    studio: { t: "Catalogue Studio %s Vidéos JAV HD | MISSAV-J", d: "Découvrez les sorties officielles du studio %s en streaming HD gratuit sur MISSAV-J." },
    trending: { t: "Vidéos JAV Tendances — Les Plus Vues HD | MISSAV-J", d: "Regardez les vidéos JAV les plus populaires et les plus visionnées aujourd'hui en HD sur MISSAV-J." },
    recent: { t: "Nouvelles Sorties JAV du Jour — Mises à Jour HD | MISSAV-J", d: "Regardez les nouveaux codes JAV ajoutés aujourd'hui gratuitement en streaming HD sur MISSAV-J." },
    actors: { t: "Annuaire des Actrices JAV (2 400+ Stars) | MISSAV-J", d: "Parcourez 2 400+ actrices JAV par ordre alphabétique sur MISSAV-J avec noms japonais et catalogues HD." },
    categories: { t: "Répertoire des Catégories & Genres JAV | MISSAV-J", d: "Explorez 390+ catégories JAV dont Non Censuré, 4K HD, Cosplay et Drame sur MISSAV-J." },
    studios: { t: "Catalogue des Meilleurs Studios JAV | MISSAV-J", d: "Parcourez les studios JAV officiels sur MISSAV-J dont S1, Madonna, Moody's, SOD, IdeaPocket et FALENO." },
    search: { t: "Résultats de recherche | MISSAV-J", d: "Résultats de recherche de vidéos JAV HD gratuites sur MISSAV-J." },
    history: { t: "Historique | MISSAV-J", d: "Vos vidéos JAV récemment regardées sur MISSAV-J." },
    watch_later: { t: "À regarder plus tard | MISSAV-J", d: "Vos vidéos JAV enregistrées sur MISSAV-J." },
    default: { t: "MISSAV-J | Regarder JAV HD Gratuit", d: "Streamez plus de 120 000 vidéos JAV HD gratuitement sur MISSAV-J." }
  },
  vi: {
    home: { t: "MISSAV-J | Xem JAV HD Miễn Phí — 120.000+ Video Cập Nhật Hằng Ngày", d: "Xem 120.000+ video JAV HD miễn phí trên MISSAV-J cập nhật mỗi ngày, đầy đủ bản không che, diễn viên hàng đầu và danh mục hãng phim chính thức." },
    actor: { t: "Video JAV %s & Danh Sách Phim HD | MISSAV-J", d: "Xem video JAV có %s chất lượng HD miễn phí trên MISSAV-J. Tra cứu mã phim đầy đủ, hãng sản xuất và phim mới cập nhật." },
    category: { t: "Xem Video JAV %s HD Miễn Phí | MISSAV-J", d: "Phát trực tuyến các video JAV thể loại %s mới nhất chất lượng HD miễn phí mỗi ngày trên MISSAV-J." },
    studio: { t: "Kho Phim JAV Hãng %s HD Chính Thức | MISSAV-J", d: "Khám phá bộ sưu tập mã phim JAV từ hãng %s chất lượng HD miễn phí trên MISSAV-J." },
    trending: { t: "Video JAV Thịnh Hành — Xem Nhiều Nhất HD | MISSAV-J", d: "Xem những video JAV nổi bật và được xem nhiều nhất hôm nay chất lượng HD trên MISSAV-J." },
    recent: { t: "Phim JAV Mới Phát Hành Hôm Nay — Cập Nhật HD | MISSAV-J", d: "Xem các mã phim JAV mới nhất vừa cập nhật hôm nay chất lượng HD miễn phí trên MISSAV-J." },
    actors: { t: "Danh Bạ Nữ Diễn Viên JAV (2.400+ Diễn Viên) | MISSAV-J", d: "Duyệt hơn 2.400 nữ diễn viên JAV theo bảng chữ cái cùng danh sách phim HD trên MISSAV-J." },
    categories: { t: "Danh Mục Thể Loại & Chủ Đề JAV | MISSAV-J", d: "Khám phá hơn 390 thể loại JAV gồm Không Che, 4K HD, Cosplay và Tâm Lý trên MISSAV-J." },
    studios: { t: "Danh Sách Các Hãng Phim JAV Hàng Đầu | MISSAV-J", d: "Xem phim từ các hãng JAV hàng đầu trên MISSAV-J như S1, Madonna, Moody's, SOD, IdeaPocket và FALENO." },
    search: { t: "Kết quả Tìm kiếm | MISSAV-J", d: "Kết quả tìm kiếm video JAV HD miễn phí trên MISSAV-J." },
    history: { t: "Lịch sử xem | MISSAV-J", d: "Các video JAV bạn đã xem gần đây trên MISSAV-J." },
    watch_later: { t: "Xem sau | MISSAV-J", d: "Các video JAV bạn đã lưu để xem sau trên MISSAV-J." },
    default: { t: "MISSAV-J | Xem JAV HD Miễn Phí", d: "Xem 120.000+ video JAV HD miễn phí cập nhật hằng ngày trên MISSAV-J." }
  },
  fil: {
    home: { t: "MISSAV-J | Manood ng Libreng HD JAV Online — 120,000+ Videos Daily", d: "Mag-stream ng 120,000+ HD JAV videos nang libre sa MISSAV-J na may araw-araw na updates, Uncensored Leak editions, top actresses, at studio catalogs." },
    actor: { t: "%s JAV Videos at Kumpletong Filmography | MISSAV-J", d: "Panoorin ang HD JAV videos ni %s nang libre online sa MISSAV-J. Tuklasin ang verified release codes at mga bagong upload." },
    category: { t: "Panoorin ang %s JAV Videos Free HD | MISSAV-J", d: "Mag-stream ng pinakabagong %s JAV videos sa HD nang libre sa MISSAV-J na may araw-araw na updates." },
    studio: { t: "%s Studio JAV Videos Libre sa HD | MISSAV-J", d: "Galugarin ang opisyal na %s studio JAV releases sa MISSAV-J at mag-stream sa HD nang libre." },
    trending: { t: "Trending JAV Videos — Pinakasikat sa HD | MISSAV-J", d: "Panoorin ang pinakasikat at pinakamaraming views na HD JAV videos ngayong araw sa MISSAV-J." },
    recent: { t: "Pinakabagong JAV Releases Ngayon — Daily HD Updates | MISSAV-J", d: "Panoorin ang mga pinakabagong JAV release codes ngayong araw sa HD nang libre sa MISSAV-J." },
    actors: { t: "Direktoryo ng JAV Actresses (2,400+ Stars) | MISSAV-J", d: "I-browse ang 2,400+ JAV actresses ayon sa alpabeto sa MISSAV-J kasama ang buong filmography." },
    categories: { t: "Mga Kategorya at Genre ng JAV | MISSAV-J", d: "Tuklasin ang 390+ JAV categories kabilang ang Uncensored, 4K HD, Cosplay, at Drama sa MISSAV-J." },
    studios: { t: "Mga Nangungunang JAV Studios at Labels | MISSAV-J", d: "Mag-browse ng mga opisyal na JAV studios sa MISSAV-J tulad ng S1, Madonna, Moody's, SOD, IdeaPocket, at FALENO." },
    search: { t: "Mga Resulta ng Paghahanap | MISSAV-J", d: "Mga resulta ng paghahanap para sa libreng HD JAV videos sa MISSAV-J." },
    history: { t: "Kasaysayan ng Napanood | MISSAV-J", d: "Ang iyong mga kamakailang napanood na JAV videos sa MISSAV-J." },
    watch_later: { t: "Panoorin Mamaya | MISSAV-J", d: "Ang iyong mga na-save na JAV videos para panoorin mamaya sa MISSAV-J." },
    default: { t: "MISSAV-J | Manood ng Libreng HD JAV Online", d: "Mag-stream ng 120,000+ HD JAV videos nang libre sa MISSAV-J." }
  },
  pt: {
    home: { t: "MISSAV-J | Assistir JAV HD Grátis Online — 120.000+ Vídeos Diários", d: "Assista a mais de 120.000 vídeos JAV em HD grátis no MISSAV-J com atualizações diárias, edições sem censura, atrizes populares e catálogos de estúdios." },
    actor: { t: "Vídeos JAV de %s e Filmografia HD | MISSAV-J", d: "Assista a vídeos JAV em HD estrelados por %s grátis no MISSAV-J. Veja códigos verificados e lançamentos diários." },
    category: { t: "Assistir Vídeos JAV %s em HD Grátis | MISSAV-J", d: "Veja os lançamentos mais recentes de vídeos JAV %s em HD grátis no MISSAV-J com atualizações diárias." },
    studio: { t: "Estúdio %s Vídeos JAV em HD Grátis | MISSAV-J", d: "Explore a coleção oficial de vídeos JAV do estúdio %s em HD grátis no MISSAV-J." },
    trending: { t: "Vídeos JAV em Alta — Mais Assistidos HD | MISSAV-J", d: "Assista aos vídeos JAV mais populares e mais vistos hoje em HD grátis no MISSAV-J." },
    recent: { t: "Novos Lançamentos JAV Hoje — Atualizações HD | MISSAV-J", d: "Assista aos códigos JAV mais recentes adicionados hoje em HD grátis no MISSAV-J." },
    actors: { t: "Diretório de Atrizes JAV (2.400+ Estrelas) | MISSAV-J", d: "Navegue por mais de 2.400 atrizes JAV em ordem alfabética no MISSAV-J com catálogos completos em HD." },
    categories: { t: "Diretório de Categorias e Gêneros JAV | MISSAV-J", d: "Explore mais de 390 categorias JAV incluindo Sem Censura, 4K HD, Cosplay e Drama no MISSAV-J." },
    studios: { t: "Catálogo dos Principais Estúdios JAV | MISSAV-J", d: "Navegue por estúdios oficiais JAV no MISSAV-J incluindo S1, Madonna, Moody's, SOD, IdeaPocket e FALENO." },
    search: { t: "Resultados da pesquisa | MISSAV-J", d: "Resultados da pesquisa por vídeos JAV HD grátis no MISSAV-J." },
    history: { t: "Histórico | MISSAV-J", d: "Seus vídeos JAV assistidos recentemente no MISSAV-J." },
    watch_later: { t: "Assistir mais tarde | MISSAV-J", d: "Seus vídeos JAV salvos para assistir mais tarde no MISSAV-J." },
    default: { t: "MISSAV-J | Assistir JAV HD Grátis Online", d: "Assista a mais de 120.000 vídeos JAV HD grátis no MISSAV-J." }
  }
};


function formatDuration(durationStr) {
  if (!durationStr || durationStr === '00:00:00') return null;
  let totalSeconds = null;
  if (typeof durationStr === 'number' && Number.isFinite(durationStr)) {
    totalSeconds = Math.floor(durationStr);
  } else if (typeof durationStr === 'string') {
    const trimmed = durationStr.trim();
    if (/^\d+$/.test(trimmed)) {
      totalSeconds = parseInt(trimmed, 10);
    } else {
      const parts = trimmed.split(':').map(Number);
      if (parts.length === 3 && parts.every(n => !isNaN(n))) {
        totalSeconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
      } else if (parts.length === 2 && parts.every(n => !isNaN(n))) {
        totalSeconds = parts[0] * 60 + parts[1];
      }
    }
  }
  if (!totalSeconds || totalSeconds < 1 || totalSeconds > 86400) return null;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  let iso = 'PT';
  if (h > 0) iso += `${h}H`;
  if (m > 0) iso += `${m}M`;
  if (s > 0 || (h === 0 && m === 0)) iso += `${s}S`;
  return iso === 'PT' ? null : iso;
}

/**
 * Fetch the small metadata payload required by server-rendered social cards.
 * Prefer the upstream API, but fall back to our proven /api/posts route when
 * an upstream edge blocks or times out a direct Worker subrequest.
 */
async function fetchPostMetadata(id, origin, request, executionContext) {
  const metadataCache = caches.default;
  const encodedId = encodeURIComponent(id);
  const cacheKey = new Request(`${origin}/__og-metadata/posts/${encodedId}`);
  const staleCacheKey = new Request(`${origin}/__og-metadata-stale/posts/${encodedId}`);

  try {
    const cached = await metadataCache.match(cacheKey);
    if (cached) {
      const cachedData = await cached.json();
      if (cachedData && cachedData.title) return { post: cachedData, notFound: false, stale: false };
    }
  } catch (err) {
    console.warn('[OG Metadata Cache Read Error]', err);
  }

  // Match the headers used by the public /api/posts proxy. Some upstream
  // providers evaluate the originating request and reject a bare Worker
  // subrequest even though the same URL is healthy for a normal visitor.
  const requestHeaders = {
    'Accept': 'application/json',
    'X-Client-Site': 'https://www.missav-j.com',
    'Referer': 'https://www.missav-j.com/',
    'User-Agent': request.headers.get('User-Agent') || 'Mozilla/5.0 (compatible; MISSAV-J-SocialCard/1.0)'
  };
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '';
  if (/^[0-9a-f:.]+$/i.test(clientIp)) {
    requestHeaders['X-Forwarded-For'] = clientIp;
    requestHeaders['CF-Connecting-IP'] = clientIp;
  }

  async function fetchJsonSource(sourceName, endpoint, signal, overrideHeaders = null) {
    try {
      const response = await fetch(endpoint, { headers: overrideHeaders || requestHeaders, signal });
      if (!response.ok) {
        const status = response.status;
        try { await response.body?.cancel?.(); } catch {}
        const error = new Error(`HTTP ${status}`);
        error.status = status;
        throw error;
      }
      const data = await response.json();
      if (!data || !data.title) throw new Error('Response is missing a title');
      return data;
    } catch (err) {
      // Promise.any cancels the losing request after another source succeeds.
      // That is expected control flow, not an operational warning.
      if (err && err.name === 'AbortError') throw err;
      if (err?.status !== 404) console.warn(`[OG Metadata ${sourceName} Error] id=${id}: ${err?.message || err}`);
      throw err;
    }
  }

  // Start the fallback only when the upstream is slow or fails. This keeps the
  // cold-card reliability shield without paying for two subrequests every time.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  let hedgeTimer = null;
  let data = null;
  let notFound = false;
  let transientErrors = [];
  try {
    const upstreamPromise = fetchJsonSource(
      'upstream',
      `${TARGET_BASE}/posts/${id}`,
      controller.signal
    );
    let fallbackStarted = false;
    let startFallback;
    const fallbackPromise = new Promise((resolve, reject) => {
      startFallback = () => {
        if (fallbackStarted) return;
        fallbackStarted = true;
        fetchJsonSource(
          'first-party fallback',
          `${origin}/api/posts/${encodedId}`,
          controller.signal
        ).then(resolve, reject);
      };
      hedgeTimer = setTimeout(startFallback, 250);
    });

    // A fast failure should not wait for the hedge delay.
    upstreamPromise.catch(() => {
      if (hedgeTimer) clearTimeout(hedgeTimer);
      startFallback();
    });

    data = await Promise.any([
      upstreamPromise,
      fallbackPromise
    ]);
  } catch (err) {
    transientErrors = Array.isArray(err?.errors) ? err.errors : [err];
    notFound = transientErrors.length === 2 &&
      transientErrors.every(sourceError => sourceError?.status === 404);
  } finally {
    if (hedgeTimer) clearTimeout(hedgeTimer);
    clearTimeout(timeoutId);
    controller.abort();
  }

  // Retry once on transient errors (5xx / 429 / timeout / network reset) using clean Worker headers.
  if (!data && !notFound) {
    const retryController = new AbortController();
    const retryTimeoutId = setTimeout(() => retryController.abort(), 8000);
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      data = await fetchJsonSource(
        'upstream-retry',
        `${TARGET_BASE}/posts/${id}`,
        retryController.signal,
        {
          'Accept': 'application/json',
          'X-Client-Site': 'https://www.missav-j.com',
          'Referer': 'https://www.missav-j.com/',
          'User-Agent': 'MISSAV-J-Edge-SSR/1.0'
        }
      );
    } catch (retryErr) {
      if (retryErr?.status === 404 && transientErrors.some(e => e?.status === 404)) {
        notFound = true;
      } else {
        transientErrors.push(retryErr);
      }
    } finally {
      clearTimeout(retryTimeoutId);
    }
  }

  if (!data) {
    if (!notFound) {
      try {
        const staleCached = await metadataCache.match(staleCacheKey);
        if (staleCached) {
          const staleData = await staleCached.json();
          if (staleData && staleData.title) {
            console.warn(`[OG Metadata Stale Fallback] id=${id}`);
            return { post: staleData, notFound: false, stale: true };
          }
        }
      } catch (staleErr) {
        console.warn('[OG Metadata Stale Read Error]', staleErr);
      }
      const reasons = transientErrors.map(sourceError => sourceError?.message || 'unknown').join(', ');
      console.warn(`[OG Metadata Unavailable] id=${id}: ${reasons}`);
    }
    return { post: null, notFound, stale: false };
  }

  // Cache persistence is an optimization, never a prerequisite for returning
  // metadata that was fetched successfully.
  try {
    const bodyText = JSON.stringify(data);
    const freshResponse = new Response(bodyText, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=604800'
      }
    });
    const staleResponse = new Response(bodyText, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${STALE_BACKUP_TTL_SECONDS}`
      }
    });
    const cacheWrites = Promise.allSettled([
      metadataCache.put(cacheKey, freshResponse),
      metadataCache.put(staleCacheKey, staleResponse)
    ]).catch(err => console.warn('[OG Metadata Cache Write Error]', err));
    if (executionContext && typeof executionContext.waitUntil === 'function') {
      executionContext.waitUntil(cacheWrites);
    } else {
      await cacheWrites;
    }
  } catch (err) {
    console.warn('[OG Metadata Cache Write Error]', err);
  }

  return { post: data, notFound: false, stale: false };
}

/** Remove analytics-only parameters without disturbing meaningful query data. */
function getCleanPublicUrl(inputUrl) {
  const cleanUrl = new URL(inputUrl.toString());
  for (const key of [...cleanUrl.searchParams.keys()]) {
    if (TRACKING_PARAM_REGEX.test(key)) cleanUrl.searchParams.delete(key);
  }
  return cleanUrl;
}

/** Build a deterministic, first-party, query-free social image URL. */
function getSocialImageUrl(sourceUrl, origin) {
  if (!sourceUrl) return `${origin}/assets/images/logo.webp`;
  try {
    const normalized = new URL(sourceUrl);
    if (normalized.protocol !== 'https:') return `${origin}/assets/images/logo.webp`;
    // Rewrite broken 2-level *.surrit.mrstcdn.store SSL host (HTTP 525) to origin d.surrit.com
    if (/^(?:[a-z0-9-]+\.)?surrit\.mrstcdn\.store$/i.test(normalized.hostname)) {
      normalized.hostname = 'd.surrit.com';
    }
    // URL#toString percent-encodes non-ASCII characters, making btoa safe here.
    const encoded = btoa(normalized.toString())
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    return `${origin}/img/${encoded}.jpg`;
  } catch (err) {
    return `${origin}/assets/images/logo.webp`;
  }
}

/** Recover malformed %3F encoded-query paths (e.g. /en/actor%3Fname%3DNon-Chan -> /en/actor?name=Non-Chan). */
function recoverEncodedQueryRedirect(url, requestMethod = 'GET') {
  const method = String(requestMethod || 'GET').toUpperCase();
  if ((method !== 'GET' && method !== 'HEAD') || !/%3f/i.test(url.pathname)) {
    return null;
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/img/')) {
    return null;
  }
  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const qIdx = decodedPathname.indexOf('?');
  if (qIdx === -1) return null;

  let targetPath = decodedPathname.slice(0, qIdx).replace(/\/+$/, '') || '/';
  const langOnlyMatch = targetPath.match(/^\/([a-z]{2}(?:-[a-z]{2})?)$/i);
  if (langOnlyMatch) {
    const matchedLang = VALID_LANGS.find(l => l.toLowerCase() === langOnlyMatch[1].toLowerCase());
    if (matchedLang) targetPath = `/${matchedLang}/`;
  } else {
    const prefixMatch = targetPath.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(\/.*)$/i);
    if (prefixMatch) {
      const matchedLang = VALID_LANGS.find(l => l.toLowerCase() === prefixMatch[1].toLowerCase());
      if (matchedLang) targetPath = `/${matchedLang}${prefixMatch[2]}`;
    }
  }

  const rawQuery = decodedPathname.slice(qIdx + 1);
  const combinedParams = new URLSearchParams(rawQuery);
  for (const [k, v] of url.searchParams.entries()) {
    if (!TRACKING_PARAM_REGEX.test(k) && !combinedParams.has(k)) {
      combinedParams.set(k, v);
    }
  }
  const cleanPairs = [];
  for (const [k, v] of combinedParams.entries()) {
    if (!TRACKING_PARAM_REGEX.test(k)) {
      cleanPairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    }
  }
  const queryStr = cleanPairs.join('&');
  const location = `${url.origin}${targetPath}${queryStr ? `?${queryStr}` : ''}`;
  return new Response(null, {
    status: 301,
    headers: {
      'Location': location,
      'Cache-Control': 'public, max-age=86400',
      'X-Edge-Mode': 'ENCODED-QUERY-REDIRECT',
      'X-Cache-Status': 'BYPASS'
    }
  });
}

/**
 * Ambil objek seluruh terjemahan judul dari Supabase (read-only).
 */
async function getTranslationRow(id, supabaseUrl, supabaseKey) {
  if (!id || !supabaseUrl || !supabaseKey) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/translations?id=eq.${id}&select=translations`,
      {
        headers: {
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`
        },
        signal: controller.signal
      }
    );
    clearTimeout(timeoutId);
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data[0] && data[0].translations && typeof data[0].translations === 'object') {
      return data[0].translations;
    }
  } catch (e) {
    clearTimeout(timeoutId);
    console.error('[OG Supabase Error]', e);
  }
  return null;
}

/**
 * Ambil terjemahan judul batch dari Supabase untuk katalog SSR listing.
 */
async function getBatchTranslationRows(ids, supabaseUrl, supabaseKey) {
  if (!Array.isArray(ids) || ids.length === 0 || !supabaseUrl || !supabaseKey) return {};
  const cleanIds = ids.map(id => Number(id)).filter(n => Number.isSafeInteger(n) && n > 0);
  if (cleanIds.length === 0) return {};

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/translations?id=in.(${cleanIds.join(',')})&select=id,translations`,
      {
        headers: {
          'apikey': supabaseKey,
          'Authorization': `Bearer ${supabaseKey}`
        },
        signal: controller.signal
      }
    );
    clearTimeout(timeoutId);
    if (!res.ok) return {};
    const data = await res.json();
    const map = {};
    if (Array.isArray(data)) {
      data.forEach(item => {
        if (item && item.id && item.translations) map[item.id] = item.translations;
      });
    }
    return map;
  } catch (e) {
    clearTimeout(timeoutId);
    return {};
  }
}

/**
 * Ambil terjemahan judul dari Supabase (lazy, hanya bahasa yang diminta).
 */
async function getTranslatedTitle(id, lang, supabaseUrl, supabaseKey) {
  if (!lang || lang === 'en' || !supabaseUrl || !supabaseKey) return null;
  const row = await getTranslationRow(id, supabaseUrl, supabaseKey);
  return row && row[lang] ? row[lang] : null;
}

function escapeHtml(str) {
  if (typeof str !== 'string') str = String(str || '');
  if (!str) return '';
  
  // Unescape first to prevent double-escaping if the string is already escaped
  const unescaped = str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'");

  // Then escape safely
  return unescaped
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Truncate a RAW (un-escaped) string to at most `max` characters, appending an
// ellipsis when clipped. Operate on the raw name and escape AFTER, so we never
// slice through an HTML entity. Fixes Ahrefs "Title too long" / "Meta
// description too long" on programmatic actor pages whose names are very long.
function truncateChars(str, max) {
  if (!str) return '';
  if (str.length <= max) return str;
  return str.slice(0, max - 1).trimEnd() + '\u2026';
}

// ── Geo-Redirect: Country → Language mapping ──────────────────────────────
// Maps ISO 3166-1 alpha-2 country codes (from CF-IPCountry header) to the
// language code used in URL prefixes (matches VALID_LANGS above).
const COUNTRY_TO_LANG = {
  // East Asia
  JP: 'ja',
  KR: 'ko',
  TW: 'zh-TW', HK: 'zh-TW', MO: 'zh-TW',
  CN: 'zh-CN',
  // Southeast Asia
  ID: 'id',
  VN: 'vi',
  TH: 'th',
  MY: 'ms', SG: 'ms', BN: 'ms',
  PH: 'fil',
  // Europe
  DE: 'de', AT: 'de',
  FR: 'fr', BE: 'fr', LU: 'fr',
  // Portuguese-speaking
  BR: 'pt', PT: 'pt', AO: 'pt', MZ: 'pt', CV: 'pt', GW: 'pt', ST: 'pt', TL: 'pt',
};

/**
 * Deteksi bahasa berdasarkan kode negara CF-IPCountry.
 * Fallback ke 'en' jika negara tidak dikenali.
 * @param {string} countryCode — 2-letter ISO code, misal 'KR', 'JP'
 * @returns {string} Language code, misal 'ko', 'ja', 'en'
 */
function detectLangFromCountry(countryCode) {
  if (!countryCode || countryCode === 'XX' || countryCode === 'T1') return 'en';
  return COUNTRY_TO_LANG[countryCode.toUpperCase()] || 'en';
}

/**
 * Baca nilai cookie missav_lang dari header Cookie request.
 * Digunakan agar preferensi bahasa yang sudah dipilih user tetap dihormati.
 * @param {Request} req
 * @returns {string|null} Language code atau null jika tidak ada
 */
function getCookieLang(req) {
  const cookieHeader = req.headers.get('Cookie') || '';
  const match = cookieHeader.match(/(?:^|;\s*)missav_lang=([^;]+)/);
  return match ? match[1].trim() : null;
}

export async function onRequest(context) {
  const isHead = context?.request?.method === 'HEAD';
  try {
    const response = await handleRequest(context);
    if (isHead && response && response.body) {
      return new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    }
    return response;
  } catch (err) {
    console.error('[Worker Uncaught Error]', err);
    let pathname = '/';
    let origin = 'https://www.missav-j.com';
    try {
      const parsed = new URL(context.request.url);
      pathname = parsed.pathname || '/';
      origin = parsed.origin || origin;
    } catch {}
    if (pathname.startsWith('/api')) {
      return new Response(isHead ? null : JSON.stringify({ error: 'Service Temporarily Unavailable' }), {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '120',
          'X-Edge-Mode': 'EDGE-RECOVERED-503'
        }
      });
    }
    const langMatch = pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i);
    const errLang = (langMatch && VALID_LANGS.find(l => l.toLowerCase() === langMatch[1].toLowerCase())) || 'en';
    const resp = generate503Response(origin, errLang, 'EDGE-RECOVERED-503');
    return isHead ? new Response(null, { status: resp.status, headers: resp.headers }) : resp;
  }
}

async function handleRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;
  const userAgent = request.headers.get('User-Agent') || '';
  const isSocialCrawler = SOCIAL_CRAWLER_REGEX.test(userAgent);
  const isKnownCrawler = isSocialCrawler || SEARCH_CRAWLER_REGEX.test(userAgent);

  if (COMMERCIAL_CRAWLER_REGEX.test(userAgent)) {
    return new Response('Forbidden', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Edge-Mode': 'BLOCKED-BOT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }

  // ── ENFORCE WWW DOMAIN FOR SEO ──────────────────────────────────────────
  // Mencegah duplicate content (Google melihat missav-j.com dan www.missav-j.com sebagai 2 situs berbeda)
  if (url.protocol === 'http:' || url.hostname === 'missav-j.com') {
    url.protocol = 'https:';
    url.hostname = 'www.missav-j.com';
    return Response.redirect(url.toString(), 301);
  }

  const encodedQueryRedirect = recoverEncodedQueryRedirect(url, request.method);
  if (encodedQueryRedirect) return encodedQueryRedirect;

  // ── GEO-REDIRECT ─────────────────────────────────────────────────────────
  // Hanya redirect saat user membuka root "/" tanpa prefix bahasa apapun.
  // URL yang sudah punya prefix (/ko/, /en/, /watch/...) TIDAK disentuh —
  // ini mencegah redirect-loop dan tidak merusak link sharing.
  if ((request.method === 'GET' || request.method === 'HEAD') && (pathname === '/' || pathname === '')) {
    // Deteksi apakah request berasal dari search engine bot / crawler.
    // Bot mendapat 301 (permanent) agar Google mengindeks /en/ — bukan root / yang kosong.
    // User biasa tetap mendapat 302 (temporary) agar geo-detect bisa berubah di masa depan.
    const isBot = isKnownCrawler;

    // Cek preferensi tersimpan di cookie (prioritas utama — user sudah pernah pilih)
    const cookieLang = getCookieLang(request);
    let targetLang;

    if (cookieLang && VALID_LANGS.includes(cookieLang)) {
      // User sudah pernah set bahasa → hormati pilihannya
      targetLang = cookieLang;
    } else {
      // Belum ada preferensi → deteksi dari negara via CF-IPCountry
      const country =
        request.headers.get('CF-IPCountry') ||
        (request.cf && request.cf.country) ||
        '';
      targetLang = detectLangFromCountry(country);
    }

    // Bot: selalu arahkan ke /en/ dengan 301 agar Google mengindeks /en/ sebagai URL kanonik.
    // Googlebot crawl dari US sehingga targetLang sudah 'en', tapi kita eksplisitkan untuk keamanan.
    const finalLang = isBot ? 'en' : targetLang;
    const redirectUrl = `${url.origin}/${finalLang}/${url.search}`;
    const redirectStatus = isBot ? 301 : 302;

    const redirectHeaders = {
      'Location': redirectUrl,
      // JANGAN cache redirect di CDN — setiap user bisa dari negara berbeda
      'Cache-Control': 'no-store, no-cache',
      'Vary': 'CF-IPCountry, Cookie',
    };

    // Jangan set cookie untuk bot — tidak perlu dan bisa mengotori log
    if (!isBot) {
      // Simpan preferensi bahasa ke cookie 30 hari (2592000 detik)
      // agar kunjungan berikutnya langsung pakai bahasa yang sama tanpa geo-detect
      redirectHeaders['Set-Cookie'] = `missav_lang=${targetLang}; Path=/; Max-Age=2592000; SameSite=Lax; Secure`;
    }

    return new Response(null, {
      status: redirectStatus,
      headers: redirectHeaders,
    });
  }
  // ─────────────────────────────────────────────────────────────────────────

  // 1. Handle sitemap.xml rewrite to static sitemap_index.xml
  if (pathname === '/sitemap.xml' || pathname === '/sitemap_index.xml') {
    const newRequest = new Request(new URL('/sitemaps/sitemap_index.xml', request.url), request);
    try {
      const sitemapRes = await env.ASSETS.fetch(newRequest);
      if (sitemapRes && sitemapRes.status < 500) return sitemapRes;
    } catch (err) {
      console.warn('[Sitemap Asset Fetch Error]', err?.message || err);
    }
    return generate503Response(url.origin, 'en', 'SITEMAP-503');
  }
  if (pathname === '/api/sitemap' || pathname.startsWith('/api/sitemap/')) {
    return new Response(null, {
      status: 301,
      headers: {
        'Location': `${url.origin}/sitemaps/sitemap_index.xml`,
        'Cache-Control': 'public, max-age=86400',
        'X-Edge-Mode': 'STATIC-REDIRECT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }
  const bareLegalMatch = pathname.match(/^\/(dmca|privacy-policy|terms|contact|2257)\/?$/i);
  if (bareLegalMatch) {
    return new Response(null, {
      status: 301,
      headers: {
        'Location': `${url.origin}/en/${bareLegalMatch[1].toLowerCase()}`,
        'Cache-Control': 'public, max-age=86400',
        'X-Edge-Mode': 'LEGAL-REDIRECT',
        'X-Cache-Status': 'BYPASS'
      }
    });
  }
  // Check cache for GET/HEAD requests on Watch and Listing Pages only
  const isHead = request.method === 'HEAD';
  const isGet = request.method === 'GET' || isHead;

  // ── TRAILING SLASH & CASE NORMALIZATION ─────────────────────────────────
  const canonicalRouteRedirect = normalizeCanonicalRouteRedirect(url, pathname, isGet);
  if (canonicalRouteRedirect) return canonicalRouteRedirect;

  const watchRegex = /^\/(?:([a-zA-Z\-]+)\/)?watch(?:\/([^\/]+))?\/?$/;
  const listRegex = /^\/(?:([a-zA-Z\-]+)\/)?(actor|category|tag|studio|trending|recent|actors|categories|studios|popular-actors|watch-later|history|search|dmca|privacy-policy|terms|contact|2257)\/?$/;
  const langRegex = /^\/([a-zA-Z\-]+)?\/?$/;

  const isWatch = pathname.match(watchRegex);
  const isList = pathname.match(listRegex);
  const isLangRoot = pathname.match(langRegex);
  const isCacheableRoute = isGet && (isWatch || isList || isLangRoot);

  // Fast O(1) duplicate-video canonical redirect for both humans and crawlers (lazy-loaded from static Pages asset, 0 upstream calls)
  if (isGet && isWatch) {
    const watchLangRaw = isWatch[1] || 'en';
    const watchSlugRaw = isWatch[2] || '';
    if (VALID_LANGS.includes(watchLangRaw) || (!isWatch[1] && watchLangRaw === 'en')) {
      const watchId = extractWatchId(watchSlugRaw, url);
      const dupCanonicalSlug = watchId ? await loadDuplicateCanonicalSlug(watchId, env, url.origin) : null;
      if (dupCanonicalSlug && dupCanonicalSlug !== watchSlugRaw) {
        const dupTargetLang = SEARCH_CRAWLER_REGEX.test(userAgent) ? 'en' : watchLangRaw;
        return buildDuplicateWatchRedirect(url.origin, dupTargetLang, dupCanonicalSlug);
      }
    }
  }

  // Collapse tracking variants to one stable URL for social-card caches. Human
  // visitors keep the parameters so the client can still record referrals.
  if (isGet && isWatch && isSocialCrawler) {
    const cleanUrl = getCleanPublicUrl(url);
    if (cleanUrl.toString() !== url.toString()) {
      return new Response(null, {
        status: 301,
        headers: {
          'Location': cleanUrl.toString(),
          'Cache-Control': 'public, max-age=86400'
        }
      });
    }
  }

  // Fast O(1) taxonomy hub, HTML-entity, studio alias, and category alias redirects
  // for BOTH humans and crawlers (0 upstream calls) before serving the human shell.
  if (isGet && isList) {
    const listLangRaw = isList[1] || 'en';
    const listType = isList[2];
    if (VALID_LANGS.includes(listLangRaw) || (!isList[1] && listLangRaw === 'en')) {
      const staticTaxRedirect = resolveStaticTaxonomyRedirect(
        url,
        VALID_LANGS.includes(listLangRaw) ? listLangRaw : 'en',
        listType,
        isKnownCrawler
      );
      if (staticTaxRedirect) return staticTaxRedirect;
    }
  }

  if (isCacheableRoute && !isKnownCrawler) {
    const humanPathLangMatch = pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i);
    const humanLang = (humanPathLangMatch && VALID_LANGS.find(l => l.toLowerCase() === humanPathLangMatch[1].toLowerCase())) || 'en';
    return serveHumanShell(context, url.origin, humanLang);
  }

  let cache = null;
  const versionedCacheUrl = getCleanPublicUrl(url);
  versionedCacheUrl.searchParams.set('__ssr', SSR_CACHE_VERSION);
  const pageCacheKey = new Request(versionedCacheUrl.toString(), { method: 'GET' });
  if (isCacheableRoute) {
    try {
      cache = caches.default;
      const cachedResponse = await cache.match(pageCacheKey);
      if (cachedResponse) {
        const headers = new Headers(cachedResponse.headers);
        headers.set('X-Edge-Mode', isSocialCrawler ? 'SOCIAL-SSR' : 'SEARCH-SSR');
        headers.set('X-Cache-Status', 'HIT');
        return new Response(isHead ? null : cachedResponse.body, { status: cachedResponse.status, headers });
      }
    } catch (e) {
      console.error('[Cache SSR Match Error]', e);
    }
  }
  // 2. Check if this is a Watch page that needs Open Graph tag injection
  const watchMatch = isWatch;

  if (watchMatch) {
    const lang = watchMatch[1] || 'en';
    const slug = watchMatch[2] || '';
    const isLangValid = VALID_LANGS.includes(lang);

    if (isLangValid || (!watchMatch[1] && lang === 'en')) {
      const id = extractWatchId(slug, url);
      const activeLang = isLangValid ? lang : 'en';

      if (!id && isKnownCrawler) {
        return build404Response(url.origin, activeLang, 'WATCH-SSR-404', 'no-store');
      }

      // OPTIMIZED: Fetch index.html and APIJAV metadata in parallel (Promise.all)
      // Previously sequential (~320ms+), now concurrent (~300ms max).
      const [indexResult, metadataResult] = await Promise.all([
        fetchIndexHtmlResilient(env, url.origin, context),
        id ? fetchPostMetadata(id, url.origin, request, context) : Promise.resolve(null)
      ]);

      const post = metadataResult?.post || null;
      if (id && !post && isKnownCrawler) {
        if (metadataResult?.notFound) {
          return build404Response(url.origin, activeLang, 'WATCH-SSR-404', 'no-store');
        }
        return new Response('Video metadata temporarily unavailable', {
          status: 503,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': '120',
            'X-Edge-Mode': isSocialCrawler ? 'SOCIAL-SSR' : 'SEARCH-SSR',
            'X-Cache-Status': 'BYPASS'
          }
        });
      }
      const canonicalPath = post ? `/${activeLang}${canonicalWatchPath(post, id)}` : null;
      const canonicalEnWatchPath = post ? `/en${canonicalWatchPath(post, id)}` : null;
      if (post && isKnownCrawler && isWatchCodeMismatch(slug, id, post.code)) {
        return build404Response(url.origin, activeLang, 'SEARCH-GONE-410', 'public, max-age=3600', 410);
      }
      if (canonicalPath && SEARCH_CRAWLER_REGEX.test(userAgent) && url.pathname !== canonicalPath) {
        return new Response(null, { status: 301, headers: {
          'Location': `${url.origin}${canonicalEnWatchPath || canonicalPath}`,
          'Cache-Control': 'public, max-age=3600', 'X-Edge-Mode': 'SEARCH-REDIRECT', 'X-Cache-Status': 'BYPASS'
        } });
      }

      if (!indexResult.ok) {
        return generate503Response(url.origin, activeLang, isSocialCrawler ? 'SOCIAL-SSR-503' : 'SEARCH-SSR-503');
      }
      let htmlContent = removeDefaultSeoNoscript(indexResult.html);
      htmlContent = htmlContent.replace(/<div class="custom-sponsor-banner"[\s\S]*?<\/div>/gi, '');

      // Stamp <html lang> to match the route's language for crawlers. index.html
      // ships a static lang="id" default; without this the JS-only fix in app.js
      // never reaches non-JS crawlers -> "Hreflang and HTML lang mismatch".
      const watchHtmlLang = hreflangCode(isLangValid ? lang : 'en');
      htmlContent = htmlContent.replace(/<html lang="[^"]*"/i, `<html lang="${watchHtmlLang}"`);
      let metadataReady = false;

      if (id) {
        try {
          if (post && post.title) {
            let title = post.title;

            // Consolidate Watch indexing on canonical English (/en/watch/...): skip Supabase lookup on EN,
            // while keeping localized titles for non-EN social previews and marking non-EN Watch pages noindex.
            const translationRow = activeLang !== 'en'
              ? await getTranslationRow(id, env.SUPABASE_URL, env.SUPABASE_KEY)
              : null;
            const hasActiveTranslation = activeLang === 'en' || Boolean(
              translationRow && typeof translationRow[activeLang] === 'string' && translationRow[activeLang].trim()
            );
            const watchHreflangs = activeLang === 'en' ? ['en'] : [];

            // Ambil terjemahan judul dari Supabase jika bukan bahasa Inggris
            if (activeLang !== 'en' && hasActiveTranslation) {
              title = translationRow[activeLang].trim();
            }

            const enrichedData = activeLang === 'en'
              ? await loadEnrichedPost(id, env, url.origin)
              : null;

            const code = post.code || '';
            const { baseCode, editionKey } = extractCodeAndEdition(code);
            const editionLabel = getEditionLabel(editionKey, activeLang);
            const formattedTitle = formatWatchEditionTitle(title, editionKey, activeLang);
            const normalizedCode = String(baseCode).toLowerCase().replace(/[\s_]+/g, '-');
            const normalizedTitle = String(formattedTitle).toLowerCase().replace(/[\s_]+/g, '-');
            const displayCode = normalizedCode && (normalizedTitle === normalizedCode || normalizedTitle.startsWith(`${normalizedCode}-`)) ? '' : baseCode;
            let fullTitle = displayCode ? `[${displayCode}] ${formattedTitle} - MISSAV-J` : `${formattedTitle} - MISSAV-J`;
            
            let actorsStr = '';
            if (post.actors && Array.isArray(post.actors)) {
              actorsStr = post.actors.map(a => typeof a === 'string' ? a : a.name).filter(Boolean).slice(0, 3).join(', ');
            }
            let studioStr = '';
            if (post.studio) {
              studioStr = typeof post.studio === 'string' ? post.studio : (post.studio.name || '');
            }

            const validDurationStr = formatDuration(post.duration) ? String(post.duration).trim() : '';
            const descFn = DESC_TEMPLATES[activeLang] || DESC_TEMPLATES['en'];
            let description = descFn(displayCode, formattedTitle, actorsStr, studioStr, validDurationStr, editionLabel);

            if (enrichedData) {
              if (enrichedData.meta_description) {
                description = editionLabel && !titleHasEditionMarker(enrichedData.meta_description, editionKey)
                  ? `${editionLabel} — ${enrichedData.meta_description}`
                  : enrichedData.meta_description;
              }
              if (enrichedData.seo_title) {
                let enrichedTitle = formatWatchEditionTitle(enrichedData.seo_title, editionKey, 'en');
                if (baseCode && !String(enrichedTitle).toLowerCase().includes(String(baseCode).toLowerCase())) {
                  enrichedTitle = `${baseCode} ${enrichedTitle}`;
                }
                fullTitle = `${enrichedTitle} — MISSAV-J`;
              }
            } else {
              description = formatConciseMetaDesc(description, 160);
            }

            let sourceImageUrl = post.thumbnail || '';

            // Langkah 1: Bypass proxy apijav.php → ekstrak URL gambar aslinya
            if (sourceImageUrl.includes('apijav.php?url=')) {
              try {
                const urlObj = new URL(sourceImageUrl);
                const actualUrl = urlObj.searchParams.get('url');
                // Hanya replace jika actualUrl benar-benar valid (bukan string kosong)
                if (actualUrl && (actualUrl.startsWith('http') || actualUrl.startsWith('//'))) {
                  sourceImageUrl = actualUrl;
                }
              } catch (e) {}
            }

            // Langkah 2: Normalisasi protocol-relative URL dan force HTTPS
            // Twitter (Open Graph) mewajibkan absolute URL (https://)
            // Telegram secara otomatis mendeteksi, namun Twitter menolak mentah-mentah `//url.com`.
            if (sourceImageUrl.startsWith('//')) {
              sourceImageUrl = `https:${sourceImageUrl}`;
            } else if (sourceImageUrl.startsWith('http://')) {
              sourceImageUrl = sourceImageUrl.replace(/^http:\/\//i, 'https://');
            }

            // Social crawlers fetch a stable URL on our own domain. The clean
            // path avoids third-party hotlink rules and crawler issues with a
            // nested image URL in a query string.
            const proxiedImageUrl = getSocialImageUrl(sourceImageUrl, url.origin);
            const imageUrl = proxiedImageUrl;

            const pageUrl = canonicalPath ? `${url.origin}${canonicalPath}` : getCleanPublicUrl(url).toString();
            let seoTitleTag = formatConciseWatchSeoTitle(fullTitle, { editionLabel });
            if (activeLang !== 'en' && !hasActiveTranslation) {
              const langBadge = `[${activeLang.toUpperCase()}]`;
              seoTitleTag = /(\s+[—-]\s+MISSAV-J)$/i.test(seoTitleTag)
                ? seoTitleTag.replace(/(\s+[—-]\s+MISSAV-J)$/i, ` ${langBadge}$1`)
                : `${seoTitleTag} ${langBadge}`;
            }
            const fallbackEmbedUrl = `https://server.apijav.com/?mvapm_embed=${id}`;
            const rawEmbedUrl = post.embed_url
              ? post.embed_url.replace(/&#038;/g, '&').replace(/&amp;/g, '&').trim()
              : fallbackEmbedUrl;
            const cleanEmbedUrl = /^https?:\/\//i.test(rawEmbedUrl)
              ? rawEmbedUrl.replace(/^http:\/\//i, 'https://')
              : fallbackEmbedUrl;

            htmlContent = htmlContent.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(seoTitleTag)}</title>`);
            htmlContent = htmlContent.replace(
              /<meta name="description" id="meta-description" content="[^"]*"/i,
              () => `<meta name="description" id="meta-description" content="${escapeHtml(description)}"`
            );
            htmlContent = htmlContent.replace(
              /<link rel="canonical" id="canonical-url" href="[^"]*"/i,
              () => `<link rel="canonical" id="canonical-url" href="${escapeHtml(pageUrl)}" data-ssr-watch-id="${escapeHtml(String(id))}" data-watch-hreflangs="${escapeHtml(watchHreflangs.join(','))}" data-ssr-embed-url="${escapeHtml(cleanEmbedUrl)}" data-ssr-title="${escapeHtml(formattedTitle)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta property="og:url" id="og-url" content="[^"]*"/i,
              () => `<meta property="og:url" id="og-url" content="${escapeHtml(pageUrl)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta property="og:title" id="og-title" content="[^"]*"/i,
              () => `<meta property="og:title" id="og-title" content="${escapeHtml(seoTitleTag)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta property="og:description" id="og-description" content="[^"]*"/i,
              () => `<meta property="og:description" id="og-description" content="${escapeHtml(description)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta property="og:image" id="og-image" content="[^"]*"/i,
              () => `<meta property="og:image" id="og-image" content="${escapeHtml(imageUrl)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta property="og:type" id="og-type" content="[^"]*"/i,
              '<meta property="og:type" id="og-type" content="video.other"'
            );
            const watchRobots = activeLang === 'en'
              ? 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
              : 'noindex, follow';
            htmlContent = htmlContent.replace(
              /<meta\b(?=[^>]*\bname="robots")[^>]*>/i,
              `<meta name="robots" content="${watchRobots}">`
            );
            htmlContent = htmlContent.replace(
              /<meta\b(?=[^>]*\bproperty="og:locale")[^>]*>/i,
              () => `<meta property="og:locale" id="og-locale" content="${escapeHtml(getOgLocale(activeLang))}">`
            );
            // Source thumbnails do not all share one size or MIME type. Remove
            // the incorrect static declarations instead of lying to crawlers.
            htmlContent = htmlContent.replace(/\s*<meta property="og:image:(?:width|height|type)"[^>]*>/gi, '');
            htmlContent = htmlContent.replace(
              /<meta property="og:image:alt" content="[^"]*"/i,
              () => `<meta property="og:image:alt" content="${escapeHtml(fullTitle)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta name="twitter:card" id="twitter-card" content="[^"]*"/i,
              '<meta name="twitter:card" id="twitter-card" content="summary_large_image"'
            );
            htmlContent = htmlContent.replace(
              /<meta name="twitter:title" id="twitter-title" content="[^"]*"/i,
              () => `<meta name="twitter:title" id="twitter-title" content="${escapeHtml(seoTitleTag)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta name="twitter:description" id="twitter-description" content="[^"]*"/i,
              () => `<meta name="twitter:description" id="twitter-description" content="${escapeHtml(description)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta name="twitter:image" id="twitter-image" content="[^"]*"/i,
              () => `<meta name="twitter:image" id="twitter-image" content="${escapeHtml(imageUrl)}"`
            );
            htmlContent = htmlContent.replace(
              /<meta name="twitter:image:alt" id="twitter-image-alt" content="[^"]*"/i,
              () => `<meta name="twitter:image:alt" id="twitter-image-alt" content="${escapeHtml(fullTitle)}"`
            );
            
            const hreflangBlock = generateHreflangTags(url.origin, canonicalPath || url.pathname, '', watchHreflangs);
            if (hreflangBlock) {
              htmlContent = htmlContent.replace(/<\/head>/i, () => `  ${hreflangBlock}\n</head>`);
            }

            

            if (htmlContent.includes('"@type": "WebSite"')) {
              const hasValidThumbnail = Boolean(sourceImageUrl && !proxiedImageUrl.endsWith('/assets/images/logo.webp'));
              const isIndexableWatch = watchRobots.startsWith('index');
              const isoDuration = formatDuration(post.duration);
              const watchLinkLangForSchema = SEARCH_CRAWLER_REGEX.test(userAgent) ? 'en' : activeLang;
              const actorsList = (Array.isArray(post.actors) ? post.actors : []).map(a => {
                const aName = decodeBasicEntities(typeof a === 'string' ? a : (a.name || a));
                const nativeAlt = getCuratedActorNativeName(aName);
                const actorNode = {
                  "@type": "Person",
                  "name": aName
                };
                if (nativeAlt) actorNode.alternateName = nativeAlt;
                if (isIndexableTaxonomyTerm('actor', aName, watchLinkLangForSchema)) {
                  actorNode.url = `${url.origin}/${watchLinkLangForSchema}/actor?name=${encodeURIComponent(aName)}`;
                }
                return actorNode;
              }).filter(a => Boolean(a.name));
              const genreList = (Array.isArray(post.categories) ? post.categories : [])
                .map(c => resolveCategoryAlias(decodeBasicEntities(typeof c === 'string' ? c : (c.name || ''))))
                .filter(c => Boolean(c) && !NOISE_CATEGORIES.has(c.toLowerCase()));

              let uploadDate = '';
              if (post.date) {
                const parsedDate = new Date(post.date);
                if (!isNaN(parsedDate.getTime())) {
                  uploadDate = parsedDate.toISOString();
                }
              }
              if (!uploadDate) {
                // Stable ISO timestamp fallback prevents uploadDate churn across crawls.
                uploadDate = '2026-01-01T00:00:00.000Z';
              }

              const shouldEmitVideoObject = Boolean(isIndexableWatch && hasValidThumbnail && cleanEmbedUrl);
              let videoSchema = null;
              if (shouldEmitVideoObject) {
                videoSchema = {
                  "@type": "VideoObject",
                  "@id": `${pageUrl}#video`,
                  "name": formattedTitle,
                  "description": description,
                  "isFamilyFriendly": false,
                  // Array thumbnailUrl: gunakan URL proxy stabil /img/ agar Googlebot
                  // selalu bisa akses thumbnail (domain kita sendiri, tidak di-block CDN).
                  "thumbnailUrl": [proxiedImageUrl],
                  "uploadDate": uploadDate,
                  // url: URL halaman canonical kita — accessible oleh Googlebot (domain kita sendiri)
                  "url": pageUrl,
                  "mainEntityOfPage": {
                    "@type": "WebPage",
                    "@id": `${pageUrl}#webpage`,
                    "url": pageUrl,
                    "isPartOf": { "@id": `${url.origin}/#website` },
                    "breadcrumb": { "@id": `${pageUrl}#breadcrumb` }
                  },
                  // embedUrl: URL embed player dari server — Google coba akses ini untuk verifikasi video
                  "embedUrl": cleanEmbedUrl,
                  "width": 800,
                  "height": 450,
                  "publisher": {
                    "@type": "Organization",
                    "@id": `${url.origin}/#organization`,
                    "name": "MISSAV-J",
                    "url": `${url.origin}/${activeLang}/`,
                    "logo": {
                      "@type": "ImageObject",
                      "@id": `${url.origin}/#logo`,
                      "url": "https://www.missav-j.com/assets/images/logo.webp",
                      "width": 192,
                      "height": 192
                    }
                  },
                  "inLanguage": watchHtmlLang,
                  "potentialAction": {
                    "@type": "WatchAction",
                    "target": pageUrl
                  }
                };

                if (baseCode || post.code) {
                  videoSchema.identifier = {
                    "@type": "PropertyValue",
                    "propertyID": "JAV Release Code",
                    "value": baseCode || String(post.code)
                  };
                }
                if (isoDuration) videoSchema.duration = isoDuration;
                if (post.views) {
                  videoSchema.interactionStatistic = {
                    "@type": "InteractionCounter",
                    "interactionType": { "@type": "WatchAction" },
                    "userInteractionCount": parseInt(post.views) || 0
                  };
                }
                if (actorsList.length > 0) videoSchema.actor = actorsList;
                if (genreList.length > 0) {
                  videoSchema.genre = genreList;
                  videoSchema.keywords = [...new Set([...genreList, ...(editionLabel ? [editionLabel] : [])])].join(', ');
                }
                if (post.studio) {
                  const rawStudioName = typeof post.studio === 'string' ? post.studio : (post.studio?.name || '');
                  const resolvedStudioName = resolveStudioAlias(decodeBasicEntities(rawStudioName)) || rawStudioName;
                  const studioOrg = {
                    "@type": "Organization",
                    "name": rawStudioName
                  };
                  if (isIndexableTaxonomyTerm('studio', resolvedStudioName, watchLinkLangForSchema)) {
                    studioOrg.url = `${url.origin}/${watchLinkLangForSchema}/studio?name=${encodeURIComponent(resolvedStudioName)}`;
                  }
                  videoSchema.productionCompany = studioOrg;
                }
              }

              const uiLabels = UI_SSR_LABELS[activeLang] || UI_SSR_LABELS['en'];

              // BreadcrumbList schema: 3-tier hierarchy (Home -> Category/Genre -> Video)
              const primaryCategory = genreList.find(cat => isIndexableTaxonomyTerm('category', cat, activeLang)) || '';
              const breadcrumbElements = [
                {
                  "@type": "ListItem",
                  "position": 1,
                  "name": uiLabels.home,
                  "item": `${url.origin}/${activeLang}/`
                }
              ];
              if (primaryCategory) {
                breadcrumbElements.push({
                  "@type": "ListItem",
                  "position": 2,
                  "name": primaryCategory,
                  "item": `${url.origin}/${activeLang}/category?name=${encodeURIComponent(primaryCategory)}`
                });
                breadcrumbElements.push({
                  "@type": "ListItem",
                  "position": 3,
                  "name": fullTitle,
                  "item": pageUrl
                });
              } else {
                breadcrumbElements.push({
                  "@type": "ListItem",
                  "position": 2,
                  "name": uiLabels.trending,
                  "item": `${url.origin}/${activeLang}/trending`
                });
                breadcrumbElements.push({
                  "@type": "ListItem",
                  "position": 3,
                  "name": fullTitle,
                  "item": pageUrl
                });
              }

              const breadcrumbSchema = {
                "@type": "BreadcrumbList",
                "@id": `${pageUrl}#breadcrumb`,
                "itemListElement": breadcrumbElements
              };
              htmlContent = injectSsrBreadcrumbs(htmlContent, breadcrumbElements, canonicalPath || url.pathname, url.origin);

              // Inject visible content + iframe for first-wave crawler indexing.
              // PENTING: h1 dan p HARUS visible (tidak disembunyikan via CSS).
              // Google menghukum 'width:1px/height:1px' sebagai cloaking (kebijakan webmaster).
              const watchLinkLang = SEARCH_CRAWLER_REGEX.test(userAgent) ? 'en' : activeLang;
              let studioLinkHtml = '';
              if (studioStr) {
                const studioHrefName = resolveStudioAlias(studioStr) || studioStr;
                const studioInner = isIndexableTaxonomyTerm('studio', studioHrefName, watchLinkLang)
                  ? `<a href="/${watchLinkLang}/studio?name=${encodeURIComponent(studioHrefName)}" style="color: #e50914;">${escapeHtml(studioStr)}</a>`
                  : `<span style="color: #ccc;">${escapeHtml(studioStr)}</span>`;
                studioLinkHtml = `<p style="margin: 6px 0;"><strong>${escapeHtml(uiLabels.studioLbl)}</strong> ${studioInner}</p>`;
              }
              let actressesLinksHtml = '';
              if (post.actors && Array.isArray(post.actors) && post.actors.length > 0) {
                const links = post.actors.map(a => {
                  const rawName = typeof a === 'string' ? a : (a.name || '');
                  const aName = decodeBasicEntities(rawName);
                  if (!aName) return '';
                  return isIndexableTaxonomyTerm('actor', aName, watchLinkLang)
                    ? `<a href="/${watchLinkLang}/actor?name=${encodeURIComponent(aName)}" style="color: #e50914;">${escapeHtml(aName)}</a>`
                    : `<span style="color: #ccc;">${escapeHtml(aName)}</span>`;
                }).filter(Boolean).join(', ');
                if (links) actressesLinksHtml = `<p style="margin: 6px 0;"><strong>${escapeHtml(uiLabels.actressesLbl)}</strong> ${links}</p>`;
              }
              let categoriesLinksHtml = '';
              if (genreList.length > 0) {
                const links = genreList.map(cName => (
                  isIndexableTaxonomyTerm('category', cName, watchLinkLang)
                    ? `<a href="/${watchLinkLang}/category?name=${encodeURIComponent(cName)}" style="color: #e50914;">${escapeHtml(cName)}</a>`
                    : `<span style="color: #ccc;">${escapeHtml(cName)}</span>`
                )).join(', ');
                if (links) categoriesLinksHtml = `<p style="margin: 6px 0;"><strong>${escapeHtml(uiLabels.categoriesLbl)}</strong> ${links}</p>`;
              }

              let enrichedHtml = '';
              let activeFaqList = [];
              if (enrichedData) {
                const highlightsHtml = (enrichedData.highlights || []).map(h => `<li style="margin: 4px 0;">${escapeHtml(h)}</li>`).join('');
                const faqHtml = (enrichedData.faq || []).map(f => `<dt style="font-weight: 600; color: #fff; margin-top: 8px;">${escapeHtml(f.q)}</dt><dd style="margin: 4px 0 8px 12px; color: #ccc;">${escapeHtml(f.a)}</dd>`).join('');
                if (Array.isArray(enrichedData.faq)) activeFaqList = enrichedData.faq;
                const codeOrTitleLabel = baseCode || displayCode || truncateChars(formattedTitle, 60);
                const watchActorsArr = Array.isArray(post.actors)
                  ? post.actors.map(a => decodeBasicEntities(typeof a === 'string' ? a : (a?.name || ''))).filter(Boolean)
                  : [];
                const enrichedSpecTable = buildWatchSpecTableHtml(post, {
                  codeOrTitle: codeOrTitleLabel,
                  effectiveCode: baseCode || post.code || '',
                  editionLabel,
                  studioStr,
                  actorsArr: watchActorsArr,
                  genreList,
                  isoDuration,
                  readableDate: formatReadableReleaseDate(post.date),
                  uiLabels,
                  watchLinkLang
                });

                enrichedHtml = `
                  <section class="video-ai-enrichment" style="margin: 20px 0; padding: 18px; background: rgba(255, 255, 255, 0.03); border-radius: 6px;">
                    <h2 style="font-size: 1.15rem; color: #fff;">Editorial Overview — What Is ${escapeHtml(codeOrTitleLabel)} About?</h2>
                    <p style="line-height: 1.6; color: #ddd;">${escapeHtml(enrichedData.summary || '')}</p>
                    <h3 style="font-size: 1rem; color: #fff; margin-top: 14px;">Feature Highlights</h3>
                    <ul style="color: #ccc; padding-left: 20px;">
                      ${highlightsHtml}
                    </ul>
                    ${enrichedSpecTable}
                    <h2 style="font-size: 1.05rem; color: #fff; margin-top: 14px;">Frequently Asked Questions About ${escapeHtml(codeOrTitleLabel)}</h2>
                    <dl>
                      ${faqHtml}
                    </dl>
                  </section>
                `;
              } else {
                const fallbackFacts = buildWatchFallbackFacts(post, {
                  title: formattedTitle,
                  displayCode,
                  baseCode,
                  editionLabel,
                  actorsStr,
                  studioStr,
                  genreList,
                  isoDuration,
                  uiLabels,
                  activeLang,
                  watchLinkLang
                });
                enrichedHtml = fallbackFacts.html;
                activeFaqList = fallbackFacts.faqList;
              }

              const graphNodes = videoSchema ? [videoSchema, breadcrumbSchema] : [breadcrumbSchema];
              if (activeFaqList.length > 0) {
                graphNodes.push({
                  "@type": "FAQPage",
                  "mainEntity": activeFaqList.map(f => ({
                    "@type": "Question",
                    "name": f.q,
                    "acceptedAnswer": {
                      "@type": "Answer",
                      "text": f.a
                    }
                  }))
                });
              }

              const structuredData = {
                "@context": "https://schema.org",
                "@graph": graphNodes
              };
              htmlContent = htmlContent.replace(
                /<script type="application\/ld\+json" id="json-ld-data">[\s\S]*?<\/script>/i,
                () => `<script type="application/ld+json" id="json-ld-data">${JSON.stringify(structuredData, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}</script>`
              );

              let relatedVideosHtml = '';
              if (SEARCH_CRAWLER_REGEX.test(userAgent)) {
                const relatedPosts = await fetchRelatedWatchPosts(post, id, url.origin, context);
                if (relatedPosts.length > 0) {
                  const relatedTranslations = activeLang !== 'en'
                    ? await getBatchTranslationRows(relatedPosts.map(rp => rp.id), env.SUPABASE_URL, env.SUPABASE_KEY)
                    : {};
                  const relatedItemsHtml = relatedPosts.map(rp => {
                    const rUrl = `/en${canonicalWatchPath(rp, rp.id)}`;
                    const rTransRow = relatedTranslations?.[rp.id];
                    const rTranslated = (activeLang !== 'en' && rTransRow && typeof rTransRow[activeLang] === 'string')
                      ? rTransRow[activeLang].trim()
                      : '';
                    const rRawTitle = rTranslated || rp.title || '';
                    const { baseCode: rBaseCode, editionKey: rEditionKey } = extractCodeAndEdition(rp.code);
                    const rFormattedTitle = formatWatchEditionTitle(rRawTitle, rEditionKey, activeLang);
                    const normRCode = String(rBaseCode).toLowerCase().replace(/[\s_]+/g, '-');
                    const normRTitle = String(rFormattedTitle).toLowerCase().replace(/[\s_]+/g, '-');
                    const rDisplayCode = normRCode && (normRTitle === normRCode || normRTitle.startsWith(`${normRCode}-`))
                      ? ''
                      : (rBaseCode || rp.code || '');
                    const rActors = Array.isArray(rp.actors)
                      ? rp.actors.map(a => typeof a === 'string' ? a : a?.name).filter(Boolean).slice(0, 2).join(', ')
                      : '';
                    const rTitle = rDisplayCode ? `[${rDisplayCode}] ${rFormattedTitle}` : rFormattedTitle;
                    const rLabel = rActors ? `${rTitle} — ${rActors}` : rTitle;
                    return `<li style="margin: 0;"><a href="${escapeHtml(rUrl)}" style="color: #e50914; text-decoration: none; display: block; padding: 10px; background: rgba(255,255,255,0.03); border-radius: 6px;">${escapeHtml(rLabel)}</a></li>`;
                  }).join('');
                  relatedVideosHtml = `
          <nav aria-label="Related Videos" style="margin-top: 20px;">
            <h2 style="font-size: 1.05rem; color: #fff; margin-bottom: 10px;">${escapeHtml(uiLabels.relatedHeading)}</h2>
            <ul style="list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px;">
              ${relatedItemsHtml}
            </ul>
          </nav>`;
                }
              }

              const seoFallbackContent = `
        <div class="seo-fallback" data-ssr-route="1" style="display: contents;">
          <div style="position: relative; width: 100%; max-width: 960px; aspect-ratio: 16/9; background: #000; margin: 0 0 16px; border-radius: 8px; overflow: hidden;">
            <iframe
              src="${escapeHtml(cleanEmbedUrl)}"
              title="${escapeHtml(fullTitle)}"
              width="800"
              height="450"
              style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: none;"
              allow="autoplay; fullscreen; encrypted-media"
              allowfullscreen
              referrerpolicy="no-referrer-when-downgrade"
            ></iframe>
          </div>
          <h1>${escapeHtml(fullTitle)}</h1>
          <p>${escapeHtml(description)}</p>
          ${enrichedHtml}
          <nav aria-label="Video Metadata" style="margin-top: 16px; font-size: 0.95rem; line-height: 1.6;">
            ${studioLinkHtml}
            ${actressesLinksHtml}
            ${categoriesLinksHtml}
          </nav>${relatedVideosHtml}
        </div>
              `;
              htmlContent = htmlContent.replace(/<div class="seo-fallback"[^>]*>[\s\S]*?<\/div>/i, () => seoFallbackContent);
            }
            metadataReady = true;
          }
        } catch (err) {
          console.error('[Watch OG Error]', err);
        }
      }

      const isStaleWatch = Boolean(metadataResult?.stale);
      let cacheControl = isStaleWatch
        ? 'public, max-age=300, s-maxage=300, stale-while-revalidate=300'
        : 'public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400';
      let cdnCacheControl = isStaleWatch ? 'public, max-age=300' : 'public, max-age=604800';
      let shouldCache = !isStaleWatch;

      // Jika fetch API gagal/timeout untuk halaman Watch, JANGAN cache halaman fallback.
      // Jika di-cache, bot media sosial akan terus melihat fallback (logo webp) selama 7 hari.
      if (id && !metadataReady) {
        cacheControl = 'no-store, no-cache, must-revalidate, max-age=0';
        cdnCacheControl = 'no-store';
        shouldCache = false;
        console.warn(`[SSR Warning] Metadata unavailable or incomplete for ${id}. Bypassing cache to prevent poisoning.`);

        // Never return 200 OK homepage shell on incomplete watch metadata to crawlers (prevents Soft 404).
        if (isKnownCrawler) {
          return new Response('Video metadata temporarily unavailable', {
            status: 503,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': cacheControl,
              'CDN-Cache-Control': cdnCacheControl,
              'Retry-After': '120',
              'X-Edge-Mode': isSocialCrawler ? 'SOCIAL-SSR' : 'SEARCH-SSR',
              'X-Cache-Status': 'BYPASS'
            }
          });
        }
      }

      htmlContent = localizeSidebarHtml(htmlContent, activeLang);

      const watchResponseHeaders = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': cacheControl,
        'CDN-Cache-Control': cdnCacheControl,
        'X-Edge-Mode': isSocialCrawler ? 'SOCIAL-SSR' : 'SEARCH-SSR',
        'X-Cache-Status': isStaleWatch ? 'STALE' : 'MISS'
      };
      if (isStaleWatch) {
        watchResponseHeaders['Warning'] = '110 - "Response is Stale"';
        watchResponseHeaders['X-Data-Freshness'] = 'stale';
      }

      const watchResponse = new Response(htmlContent, { headers: watchResponseHeaders });

      if (cache && isCacheableRoute && shouldCache) {
        context.waitUntil?.(cache.put(pageCacheKey, watchResponse.clone()));
      }

      return watchResponse;
    }
  } else {
    // 3. Programmatic SEO for Listing Pages (Actor, Category, Studio, Trending, etc)
    const listMatch = isList || isLangRoot;

    if (listMatch) {
      const lang = listMatch[1] || 'en';
      const type = isList ? listMatch[2] : 'home';
      const isLangValid = VALID_LANGS.includes(lang);

      if (isLangValid || (!listMatch[1] && lang === 'en')) {
        const activeLang = isLangValid ? lang : 'en';
        const nameParam = (url.searchParams.get('name') || '').trim();
        const pageNum = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);

        // Resolve actual route type from URL pattern
        const typeKey = (type === 'popular-actors') ? 'popular_actors'
          : (type === 'watch-later') ? 'watch_later'
          : (type === 'privacy-policy') ? 'privacy_policy'
          : (type === 'tag') ? 'tag'
          : (type || 'home');
        const isVideoListing = ['home', 'trending', 'recent', 'category', 'actor', 'studio', 'tag'].includes(typeKey);
        const isOtherStudio = type === 'studio' && nameParam === 'Other';

        const fetchListingUpstream = async (params) => {
          const sortedParams = new URLSearchParams(params);
          sortedParams.sort();
          const staleKey = cache
            ? new Request(`${url.origin}/__listing-stale/v1?${sortedParams.toString()}`, { method: 'GET' })
            : null;
          const timeouts = [5500, 5500];

          for (let attempt = 0; attempt < timeouts.length; attempt++) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeouts[attempt]);
            try {
              const apiRes = await fetch(`${TARGET_BASE}/posts?${params.toString()}`, {
                headers: {
                  'Accept': 'application/json',
                  'X-Client-Site': 'https://www.missav-j.com',
                  'User-Agent': 'MISSAV-J-Edge-SSR/1.0'
                },
                signal: controller.signal
              });
              clearTimeout(timeoutId);
              if (!apiRes || !apiRes.ok) {
                const status = apiRes?.status || 503;
                try { await apiRes?.body?.cancel?.(); } catch {}
                if ((status === 429 || status >= 500) && attempt + 1 < timeouts.length) {
                  await new Promise(resolve => setTimeout(resolve, 150));
                  continue;
                }
                if (status !== 404 && staleKey) {
                  const staleHit = await cache.match(staleKey).catch(() => null);
                  if (staleHit && staleHit.ok) {
                    const cachedPayload = await staleHit.json().catch(() => null);
                    if (cachedPayload && Array.isArray(cachedPayload.posts)) {
                      return {
                        ok: true,
                        status: 200,
                        posts: cachedPayload.posts,
                        wpTotal: cachedPayload.wpTotal ?? null,
                        wpTotalPages: cachedPayload.wpTotalPages ?? null,
                        stale: true
                      };
                    }
                  }
                }
                return { ok: false, status, posts: [], wpTotal: null, wpTotalPages: null, stale: false };
              }
              const rawPosts = await apiRes.json();
              const postsArr = Array.isArray(rawPosts) ? rawPosts : [];
              const rawTotal = apiRes.headers.get('X-WP-Total');
              const rawPages = apiRes.headers.get('X-WP-TotalPages');
              const parsedTotal = rawTotal !== null ? parseInt(rawTotal, 10) : null;
              const parsedPages = rawPages !== null ? Math.max(1, parseInt(rawPages, 10) || 1) : null;

              if (staleKey && postsArr.length > 0) {
                const stalePayload = JSON.stringify({
                  posts: postsArr,
                  wpTotal: parsedTotal,
                  wpTotalPages: parsedPages
                });
                context.waitUntil?.(
                  cache.put(staleKey, new Response(stalePayload, {
                    headers: {
                      'Content-Type': 'application/json; charset=utf-8',
                      'Cache-Control': `public, max-age=${STALE_BACKUP_TTL_SECONDS}`
                    }
                  })).catch(err => console.warn('[Listing Stale Write Error]', err))
                );
              }

              return {
                ok: true,
                status: apiRes.status,
                posts: postsArr,
                wpTotal: parsedTotal,
                wpTotalPages: parsedPages,
                stale: false
              };
            } catch (err) {
              clearTimeout(timeoutId);
              console.warn(`[Video Catalog SSR Fetch Attempt ${attempt + 1} Error]`, err?.message || err);
              if (attempt + 1 < timeouts.length) {
                await new Promise(resolve => setTimeout(resolve, 150));
                continue;
              }
            }
          }

          if (staleKey) {
            try {
              const staleHit = await cache.match(staleKey);
              if (staleHit && staleHit.ok) {
                const cachedPayload = await staleHit.json().catch(() => null);
                if (cachedPayload && Array.isArray(cachedPayload.posts)) {
                  console.warn(`[Listing Stale Fallback] params=${sortedParams.toString()}`);
                  return {
                    ok: true,
                    status: 200,
                    posts: cachedPayload.posts,
                    wpTotal: cachedPayload.wpTotal ?? null,
                    wpTotalPages: cachedPayload.wpTotalPages ?? null,
                    stale: true
                  };
                }
              }
            } catch (staleErr) {
              console.warn('[Listing Stale Read Error]', staleErr);
            }
          }

          return { ok: false, status: 503, posts: [], wpTotal: null, wpTotalPages: null, stale: false };
        };

        let fetchedPosts = [];
        let wpTotal = null;
        let wpTotalPages = null;
        let isStaleListing = false;

        if (isVideoListing && isKnownCrawler) {
          const apiParams = new URLSearchParams();
          apiParams.set('per_page', isOtherStudio ? '100' : '24');
          if (pageNum > 1) apiParams.set('page', String(pageNum));

          if (type === 'category') {
            apiParams.set('category', nameParam);
          } else if (type === 'tag') {
            apiParams.set('tag', slugifyTaxonomyParam(nameParam) || nameParam);
          } else if (type === 'actor') {
            apiParams.set('actor', nameParam);
          } else if (type === 'studio' && !isOtherStudio) {
            apiParams.set('studio', nameParam);
          } else if (type === 'trending') {
            apiParams.set('orderby', 'views');
            apiParams.set('order', 'desc');
          } else if (type === 'recent') {
            apiParams.set('orderby', 'date');
            apiParams.set('order', 'desc');
          }

          let upstreamResult = await fetchListingUpstream(apiParams);
          if (!upstreamResult.ok) {
            return generate503Response(url.origin, activeLang, isSocialCrawler ? 'SOCIAL-SSR-503' : 'SEARCH-SSR-503');
          }
          isStaleListing = Boolean(upstreamResult.stale);

          if (isOtherStudio) {
            const untagged = upstreamResult.posts.filter(p => p && p.id && !p.studio);
            fetchedPosts = untagged.slice(0, 24);
            wpTotal = untagged.length > 0 ? 120 : 0;
            wpTotalPages = untagged.length > 0 ? 5 : 1;
          } else {
            fetchedPosts = upstreamResult.posts;
            wpTotal = upstreamResult.wpTotal;
            wpTotalPages = upstreamResult.wpTotalPages;
          }

          // When page 1 of /actor or /studio is empty, attempt alias resolution before returning 404
          if (fetchedPosts.length === 0 && pageNum === 1) {
            if (type === 'actor' && nameParam && !isSpamActorName(decodeBasicEntities(nameParam))) {
              const nameParts = decodeBasicEntities(nameParam).split(/\s+/);
              if (nameParts.length >= 2) {
                const swappedName = [...nameParts].reverse().join(' ');
                const swapCheck = await fetchListingUpstream(new URLSearchParams({ per_page: '1', actor: swappedName }));
                if (swapCheck.ok && swapCheck.posts.length > 0) {
                  return new Response(null, {
                    status: 301,
                    headers: {
                      'Location': `${url.origin}/${activeLang}/actor?name=${encodeURIComponent(swappedName)}`,
                      'Cache-Control': 'public, max-age=86400',
                      'X-Edge-Mode': 'ACTOR-ALIAS-REDIRECT',
                      'X-Cache-Status': 'BYPASS'
                    }
                  });
                }
              }

              const taxData = await fetchCachedTaxonomies(cache);
              const canonicalActor = resolveCanonicalActorTerm(taxData?.actors, nameParam);
              if (canonicalActor && canonicalActor !== nameParam) {
                const verifyCheck = await fetchListingUpstream(new URLSearchParams({ per_page: '1', actor: canonicalActor }));
                if (verifyCheck.ok && verifyCheck.posts.length > 0) {
                  return new Response(null, {
                    status: 301,
                    headers: {
                      'Location': `${url.origin}/${activeLang}/actor?name=${encodeURIComponent(canonicalActor)}`,
                      'Cache-Control': 'public, max-age=86400',
                      'X-Edge-Mode': 'ACTOR-ALIAS-REDIRECT',
                      'X-Cache-Status': 'BYPASS'
                    }
                  });
                }
              }
            } else if (type === 'studio' && nameParam && !isOtherStudio) {
              const taxData = await fetchCachedTaxonomies(cache);
              const canonicalStudio = resolveCanonicalStudioTerm(taxData?.studios, nameParam);
              if (canonicalStudio && canonicalStudio !== nameParam) {
                const verifyStudio = await fetchListingUpstream(new URLSearchParams({ per_page: '1', studio: canonicalStudio }));
                if (verifyStudio.ok && verifyStudio.posts.length > 0) {
                  return new Response(null, {
                    status: 301,
                    headers: {
                      'Location': `${url.origin}/${activeLang}/studio?name=${encodeURIComponent(canonicalStudio)}`,
                      'Cache-Control': 'public, max-age=86400',
                      'X-Edge-Mode': 'STUDIO-ALIAS-REDIRECT',
                      'X-Cache-Status': 'BYPASS'
                    }
                  });
                }
              }
            } else if (type === 'category' && nameParam && nameParam.includes('/')) {
              const slashSegments = decodeBasicEntities(nameParam)
                .split(/\s*\/\s*/)
                .map(s => s.trim())
                .filter(Boolean);
              for (const rawSeg of slashSegments) {
                const candidate = CURATED_CATEGORY_CANONICAL_MAP.get(rawSeg.toLowerCase()) || rawSeg;
                if (!candidate || candidate.toLowerCase() === nameParam.toLowerCase() || NOISE_CATEGORIES.has(candidate.toLowerCase())) continue;
                const verifyCat = await fetchListingUpstream(new URLSearchParams({ per_page: '1', category: candidate }));
                if (verifyCat.ok && verifyCat.posts.length > 0) {
                  const targetLang = SEARCH_CRAWLER_REGEX.test(userAgent) ? 'en' : activeLang;
                  return new Response(null, {
                    status: 301,
                    headers: {
                      'Location': `${url.origin}/${targetLang}/category?name=${encodeURIComponent(candidate)}`,
                      'Cache-Control': 'public, max-age=86400',
                      'X-Edge-Mode': 'CATEGORY-ALIAS-REDIRECT',
                      'X-Cache-Status': 'BYPASS'
                    }
                  });
                }
              }
            }
          }

          // Eliminate Soft 404: return genuine HTTP 404 for empty taxonomies or out-of-range pagination
          if (fetchedPosts.length === 0 && (['actor', 'category', 'tag', 'studio'].includes(type) || pageNum > 1)) {
            return build404Response(url.origin, activeLang, 'SEARCH-SSR-404', 'public, max-age=1800, s-maxage=1800');
          }
        }

        const isDynamicTaxonomy = ['actor', 'category', 'tag', 'studio'].includes(type) && Boolean(nameParam);
        let batchTranslations = {};
        // Skip Supabase batch lookup on /en/ pages (English titles come directly from upstream)
        if (isVideoListing && isKnownCrawler && fetchedPosts.length > 0 && activeLang !== 'en') {
          batchTranslations = await getBatchTranslationRows(
            fetchedPosts.map(p => p.id),
            env.SUPABASE_URL,
            env.SUPABASE_KEY
          );
        }

        const indexResult = await fetchIndexHtmlResilient(env, url.origin, context);
        if (!indexResult.ok) {
          return generate503Response(url.origin, activeLang, isSocialCrawler ? 'SOCIAL-SSR-503' : 'SEARCH-SSR-503');
        }
        try {
        let htmlContent = removeDefaultSeoNoscript(indexResult.html);
        htmlContent = htmlContent.replace(/<div class="custom-sponsor-banner"[\s\S]*?<\/div>/gi, '');

        // Stamp <html lang> to match the route's language for crawlers (see note
        // in the watch branch above) -> fixes "Hreflang and HTML lang mismatch".
        const listHtmlLang = hreflangCode(activeLang);
        htmlContent = htmlContent.replace(/<html lang="[^"]*"/i, `<html lang="${listHtmlLang}"`);

        let pageTitle = 'MISSAV-J';
        let pageDesc = 'MISSAV-J Streaming';
        let schemaType = 'CollectionPage';

        const langDict = SEO_I18N[activeLang] || SEO_I18N['en'];
        const hasLocalizedTemplate = Boolean(langDict[typeKey]);
        const pageTemplate = langDict[typeKey] || SEO_I18N['en'][typeKey] || langDict['default'] || SEO_I18N['en']['default'];
        
        const safeName = nameParam || '';
        const searchQuery = (type === 'search') ? (url.searchParams.get('q') || '').trim() : '';
        const actorNativeName = (type === 'actor' && nameParam) ? getCuratedActorNativeName(nameParam) : '';
        const actorDisplayName = (type === 'actor' && actorNativeName && !String(safeName).toLowerCase().includes(actorNativeName.toLowerCase()))
          ? `${safeName} (${actorNativeName})`
          : safeName;
        const titleName = (type === 'actor') ? truncateChars(actorDisplayName, 54) : safeName;
        const descName = (type === 'actor') ? truncateChars(actorDisplayName, 72) : safeName;
        
        if (type === 'search' && searchQuery) {
          const cleanQTitle = truncateChars(searchQuery, 48);
          const cleanQDesc = truncateChars(searchQuery, 64);
          pageTitle = `Search "${cleanQTitle}" — ${pageTemplate.t}`;
          pageDesc = `Search results for "${cleanQDesc}" — ${pageTemplate.d}`;
        } else {
          pageTitle = pageTemplate.t.replace(/%s/g, titleName);
          pageDesc = pageTemplate.d.replace(/%s/g, descName);
        }

        // Prevent 11 non-EN locales from falling back to identical EN titles/descriptions (e.g. legal, tag, popular_actors)
        if (activeLang !== 'en' && !hasLocalizedTemplate) {
          const localeTag = `[${activeLang.toUpperCase()}]`;
          pageTitle = /(\s+\|\s+MISSAV-J)$/i.test(pageTitle)
            ? pageTitle.replace(/(\s+\|\s+MISSAV-J)$/i, ` ${localeTag}$1`)
            : `${pageTitle} ${localeTag}`;
          pageDesc = `${pageDesc} (${activeLang.toUpperCase()})`;
        }

        // Guarantee unique <title> and <meta name="description"> across every paginated page (?page=2, 3, ...)
        if (pageNum > 1) {
          pageTitle = /(\s+\|\s+MISSAV-J)$/i.test(pageTitle)
            ? pageTitle.replace(/(\s+\|\s+MISSAV-J)$/i, ` (Page ${pageNum})$1`)
            : `${pageTitle} (Page ${pageNum})`;
          pageDesc = `Page ${pageNum} — ${pageDesc}`;
        }
        
        if (type === 'actor' && nameParam) {
          schemaType = 'ProfilePage';
        } else if (type === 'search') {
          schemaType = 'SearchResultsPage';
        } else if (['dmca', 'privacy-policy', 'terms', 'contact', '2257'].includes(type)) {
          schemaType = 'AboutPage';
        }

        const pageUrl = getCleanListingCanonical(url.origin, activeLang, type, nameParam);

        // Full EN-only index consolidation (Option A): keep all 13 locales active for human UX,
        // while consolidating search indexing onto canonical /en/ routes & de-indexing uncurated /tag routes.
        const isNonEnLocale = activeLang !== 'en';
        const isTagRoute = type === 'tag';
        const resolvedSafeCategory = (type === 'category' || type === 'tag')
          ? resolveCategoryAlias(decodeBasicEntities(safeName))
          : '';
        const isNoiseCategory = type === 'category' && Boolean(resolvedSafeCategory) && NOISE_CATEGORIES.has(resolvedSafeCategory.toLowerCase());
        const isPagination = pageNum > 1;
        const isPrivateOrInternal = ['search', 'history', 'watch-later', 'watch_later'].includes(typeKey);
        const isThinActor = type === 'actor' && nameParam && isSpamActorName(decodeBasicEntities(nameParam));
        const minIndexableForType = type === 'actor' ? TAXONOMY_MIN_INDEXABLE_ACTOR_VIDEOS : TAXONOMY_MIN_INDEXABLE_VIDEOS;
        const isThinTaxonomy = isOtherStudio || isThinActor || isNoiseCategory || (['actor', 'tag', 'category', 'studio'].includes(type) && wpTotal !== null && wpTotal > 0 && wpTotal < minIndexableForType);
        const isNoindexRoute = isPagination || isPrivateOrInternal || isTagRoute || isThinTaxonomy || isNonEnLocale;
        const hasNextPage = isVideoListing && fetchedPosts.length > 0 && (
          wpTotalPages !== null ? pageNum < wpTotalPages : fetchedPosts.length >= 24
        );

        if (isNoindexRoute) {
          htmlContent = htmlContent.replace(
            /<meta name="robots"[^>]*>/i,
            '<meta name="robots" content="noindex, follow">'
          );
        } else {
          htmlContent = htmlContent.replace(
            /<meta name="robots"[^>]*>/i,
            '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">'
          );
        }

        // Pagination rel=prev and rel=next link elements using %20-safe canonical base
        let paginationRelTags = '';
        if (isPagination) {
          const prevHref = pageNum > 2 ? appendPageQueryParam(pageUrl, pageNum - 1) : pageUrl;
          paginationRelTags += `<link rel="prev" href="${escapeHtml(prevHref)}" />\n  `;
        }
        if (hasNextPage) {
          const nextHref = appendPageQueryParam(pageUrl, pageNum + 1);
          paginationRelTags += `<link rel="next" href="${escapeHtml(nextHref)}" />\n  `;
        }

        htmlContent = htmlContent.replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(pageTitle)}<\/title>`);
        htmlContent = htmlContent.replace(
          /<meta name="description" id="meta-description" content="[^"]*"/i,
          () => `<meta name="description" id="meta-description" content="${escapeHtml(pageDesc)}"`
        );
        htmlContent = htmlContent.replace(
          /<link rel="canonical" id="canonical-url" href="[^"]*"/i,
          () => `<link rel="canonical" id="canonical-url" href="${escapeHtml(pageUrl)}"`
        );
        htmlContent = htmlContent.replace(
          /<meta property="og:url" id="og-url" content="[^"]*"/i,
          () => `<meta property="og:url" id="og-url" content="${escapeHtml(pageUrl)}"`
        );
        htmlContent = htmlContent.replace(
          /<meta property="og:title" id="og-title" content="[^"]*"/i,
          () => `<meta property="og:title" id="og-title" content="${escapeHtml(pageTitle)}"`
        );
        htmlContent = htmlContent.replace(
          /<meta property="og:description" id="og-description" content="[^"]*"/i,
          () => `<meta property="og:description" id="og-description" content="${escapeHtml(pageDesc)}"`
        );
        htmlContent = htmlContent.replace(
          /<meta\b(?=[^>]*\bproperty="og:locale")[^>]*>/i,
          () => `<meta property="og:locale" id="og-locale" content="${escapeHtml(getOgLocale(activeLang))}">`
        );
        htmlContent = htmlContent.replace(
          /<meta name="twitter:title" id="twitter-title" content="[^"]*"/i,
          () => `<meta name="twitter:title" id="twitter-title" content="${escapeHtml(pageTitle)}"`
        );
        htmlContent = htmlContent.replace(
          /<meta name="twitter:description" id="twitter-description" content="[^"]*"/i,
          () => `<meta name="twitter:description" id="twitter-description" content="${escapeHtml(pageDesc)}"`
        );
        
        let hreflangBlock = '';
        if (!isNoindexRoute) {
          hreflangBlock = generateHreflangTags(url.origin, url.pathname, url.search, ['en']) + '\n  ';
        }
        htmlContent = htmlContent.replace(/<\/head>/i, () => `  ${paginationRelTags}${hreflangBlock}<\/head>`);

        const isSearchBot = SEARCH_CRAWLER_REGEX.test(userAgent);
        const canonicalLinkLang = isSearchBot ? 'en' : activeLang;

        let structuredData;
        if (type === 'home') {
          const webSiteSchema = {
            "@type": "WebSite",
            "@id": `${url.origin}/#website`,
            "name": "MISSAV-J",
            "alternateName": "MISSAV-J Free HD JAV Streaming",
            "url": `${url.origin}/${activeLang}/`,
            "description": pageDesc,
            "inLanguage": hreflangCode(activeLang),
            "publisher": { "@id": `${url.origin}/#organization` },
            "potentialAction": {
              "@type": "SearchAction",
              "target": {
                "@type": "EntryPoint",
                "urlTemplate": `${url.origin}/${activeLang}/search?q={search_term_string}`
              },
              "query-input": "required name=search_term_string"
            }
          };

          const organizationSchema = {
            "@type": "Organization",
            "@id": `${url.origin}/#organization`,
            "name": "MISSAV-J",
            "url": `${url.origin}/${activeLang}/`,
            "logo": {
              "@type": "ImageObject",
              "@id": `${url.origin}/#logo`,
              "url": `${url.origin}/assets/images/logo.webp`,
              "width": 192,
              "height": 192
            },
            "sameAs": [
              "https://t.me/missav_jav_english",
              "https://t.me/s/missav_jav_english"
            ],
            "contactPoint": {
              "@type": "ContactPoint",
              "contactType": "customer support",
              "url": `${url.origin}/en/contact`
            }
          };

          structuredData = {
            "@context": "https://schema.org",
            "@graph": [webSiteSchema, organizationSchema]
          };
        } else {
          // JSON-LD ItemList / ProfilePage / CollectionPage / SearchResultsPage / AboutPage
          const listLang = hreflangCode(activeLang);
          let schemaJson = {};
          if (schemaType === 'ProfilePage' && nameParam) {
            const firstPost = fetchedPosts[0];
            const profileThumb = firstPost?.thumbnail ? getSocialImageUrl(firstPost.thumbnail, url.origin) : '';
            const latestPostDate = formatReadableReleaseDate(firstPost?.date);
            const mainPerson = {
              "@type": "Person",
              "@id": `${pageUrl}#person`,
              "name": nameParam,
              ...(actorNativeName ? { "alternateName": actorNativeName } : {}),
              "description": pageDesc,
              "url": pageUrl
            };
            if (profileThumb && !profileThumb.endsWith('/assets/images/logo.webp')) {
              mainPerson.image = profileThumb;
            }
            if (wpTotal || fetchedPosts.length > 0) {
              mainPerson.interactionStatistic = {
                "@type": "InteractionCounter",
                "interactionType": "https://schema.org/WatchAction",
                "userInteractionCount": wpTotal || fetchedPosts.length
              };
            }
            schemaJson = {
              "@type": "ProfilePage",
              "@id": `${pageUrl}#webpage`,
              "name": pageTitle,
              "description": pageDesc,
              "url": pageUrl,
              "inLanguage": listLang,
              "isPartOf": { "@id": `${url.origin}/#website` },
              "breadcrumb": { "@id": `${pageUrl}#breadcrumb` },
              ...(latestPostDate ? { "dateModified": latestPostDate } : {}),
              "mainEntity": mainPerson
            };
          } else if (schemaType === 'SearchResultsPage') {
            schemaJson = {
              "@type": "SearchResultsPage",
              "@id": `${pageUrl}#webpage`,
              "name": pageTitle,
              "description": pageDesc,
              "url": pageUrl,
              "inLanguage": listLang,
              "isPartOf": { "@id": `${url.origin}/#website` },
              "breadcrumb": { "@id": `${pageUrl}#breadcrumb` }
            };
          } else if (schemaType === 'AboutPage') {
            schemaJson = {
              "@type": "AboutPage",
              "@id": `${pageUrl}#webpage`,
              "name": pageTitle,
              "description": pageDesc,
              "url": pageUrl,
              "inLanguage": listLang,
              "isPartOf": { "@id": `${url.origin}/#website` },
              "breadcrumb": { "@id": `${pageUrl}#breadcrumb` }
            };
          } else {
            schemaJson = {
              "@type": "CollectionPage",
              "@id": `${pageUrl}#webpage`,
              "name": pageTitle,
              "description": pageDesc,
              "url": pageUrl,
              "inLanguage": listLang,
              "isPartOf": { "@id": `${url.origin}/#website` },
              "breadcrumb": { "@id": `${pageUrl}#breadcrumb` }
            };
          }

          const listLabels = UI_SSR_LABELS[activeLang] || UI_SSR_LABELS['en'];
          // Build exact 2 or 3-tier BreadcrumbList
          const breadcrumbElements = [
            {
              "@type": "ListItem",
              "position": 1,
              "name": listLabels.home,
              "item": `${url.origin}/${activeLang}/`
            }
          ];

          if (['category', 'tag'].includes(type) && nameParam) {
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 2,
              "name": listLabels.categories,
              "item": `${url.origin}/${activeLang}/categories`
            });
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 3,
              "name": nameParam,
              "item": pageUrl
            });
          } else if (type === 'actor' && nameParam) {
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 2,
              "name": listLabels.actresses,
              "item": `${url.origin}/${activeLang}/actors`
            });
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 3,
              "name": nameParam,
              "item": pageUrl
            });
          } else if (type === 'studio' && nameParam) {
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 2,
              "name": listLabels.studios,
              "item": `${url.origin}/${activeLang}/studios`
            });
            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 3,
              "name": nameParam,
              "item": pageUrl
            });
          } else {
            let hubName = type.charAt(0).toUpperCase() + type.slice(1);
            if (type === 'actors') hubName = listLabels.actresses;
            if (type === 'categories') hubName = listLabels.categories;
            if (type === 'studios') hubName = listLabels.studios;
            if (type === 'trending') hubName = listLabels.trending;
            if (type === 'recent') hubName = listLabels.recent;
            if (type === 'popular-actors') hubName = 'Popular Actresses';
            if (type === 'dmca') hubName = 'DMCA Policy';
            if (type === '2257') hubName = '18 U.S.C. 2257';
            if (type === 'privacy-policy') hubName = 'Privacy Policy';
            if (type === 'terms') hubName = 'Terms of Service';
            if (type === 'contact') hubName = 'Contact Us';

            breadcrumbElements.push({
              "@type": "ListItem",
              "position": 2,
              "name": hubName,
              "item": pageUrl
            });
          }

          const breadcrumbSchema = {
            "@type": "BreadcrumbList",
            "@id": `${pageUrl}#breadcrumb`,
            "itemListElement": breadcrumbElements
          };
          htmlContent = injectSsrBreadcrumbs(htmlContent, breadcrumbElements, url.pathname, url.origin);

          const graphNodes = [schemaJson, breadcrumbSchema];

          // ItemList for video directory and category listing
          if (['category', 'tag', 'categories', 'actor', 'actors', 'studio', 'studios', 'trending', 'recent'].includes(type)) {
            const itemListSchema = {
              "@type": "ItemList",
              "@id": `${pageUrl}#itemlist`,
              "name": pageTitle,
              "description": pageDesc,
              "url": pageUrl,
              "itemListOrder": "https://schema.org/ItemListOrderDescending"
            };
            if (isVideoListing && fetchedPosts.length > 0) {
              itemListSchema.numberOfItems = wpTotal || fetchedPosts.length;
              itemListSchema.itemListElement = fetchedPosts.slice(0, 24).map((p, idx) => {
                const tRow = batchTranslations?.[p.id];
                const tTitle = (activeLang !== 'en' && tRow && typeof tRow[activeLang] === 'string') ? tRow[activeLang].trim() : '';
                return {
                  "@type": "ListItem",
                  "position": idx + 1,
                  "url": `${url.origin}/${canonicalLinkLang}${canonicalWatchPath(p, p.id)}`,
                  "name": tTitle || p.title || p.code || String(p.id)
                };
              });
            }
            graphNodes.push(itemListSchema);
          }

          structuredData = {
            "@context": "https://schema.org",
            "@graph": graphNodes
          };
        }
        
        htmlContent = htmlContent.replace(
          /<script type="application\/ld\+json" id="json-ld-data">[\s\S]*?<\/script>/is,
          () => `<script type="application/ld+json" id="json-ld-data">${JSON.stringify(structuredData, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}</script>`
        );
        
        // On the /actors directory hub, inject a real crawlable <a> list of every
        // actor into the server-side fallback. Actor links are otherwise built only
        // by client JS, so non-JS crawlers never see an internal link into any
        // /actor?name=... page -> 1,744 indexable "Orphan page" errors. This gives
        // every actor page one incoming internal link from an indexable hub.
        let actorLinksHtml = '';
        if (type === 'actors') {
          try {
            const actorsRes = await env.ASSETS.fetch(new URL('/api/actors.json', request.url));
            if (actorsRes.ok) {
              const actorNames = await actorsRes.json();
              if (Array.isArray(actorNames)) {
                const groups = new Map();
                for (const n of actorNames) {
                  if (typeof n !== 'string' || n.trim() === '') continue;
                  const clean = n.trim();
                  const firstChar = clean.charAt(0).toUpperCase();
                  const bucket = /^[A-Z]$/.test(firstChar) ? firstChar : '#';
                  if (!groups.has(bucket)) groups.set(bucket, []);
                  groups.get(bucket).push(`<li><a href="/${canonicalLinkLang}/actor?name=${encodeURIComponent(clean)}">${escapeHtml(clean)}</a></li>`);
                }
                const sortedKeys = [...groups.keys()].sort((a, b) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)));
                const sectionsHtml = sortedKeys
                  .map(letter => `<section><h2>${escapeHtml(letter)}</h2><ul>${groups.get(letter).join('')}</ul></section>`)
                  .join('');
                actorLinksHtml = `<nav aria-label="All actors">${sectionsHtml}</nav>`;
              }
            }
          } catch (err) {
            console.error('[Actor Directory Error]', err);
          }
        }

        // Hub pages: Categories directory
        let categoryLinksHtml = '';
        if (type === 'categories') {
          try {
            const catRes = await env.ASSETS.fetch(new URL('/api/categories.json', request.url));
            if (catRes.ok) {
              const catNames = await catRes.json();
              if (Array.isArray(catNames)) {
                const items = catNames
                  .filter(c => typeof c === 'string' && c.trim() !== '')
                  .map(c => `<li><a href="/${canonicalLinkLang}/category?name=${encodeURIComponent(c)}">${escapeHtml(c)}</a></li>`)
                  .join('');
                categoryLinksHtml = `<nav aria-label="All categories" style="margin-top: 16px;"><ul>${items}</ul></nav>`;
              }
            }
          } catch (err) {
            console.error('[Category Directory Error]', err);
          }
        }

        // Hub pages: Studios directory (verified active upstream studios only)
        let studioLinksHtml = '';
        if (type === 'studios') {
          const items = ACTIVE_POPULAR_STUDIOS
            .map(s => `<li><a href="/${canonicalLinkLang}/studio?name=${encodeURIComponent(s)}">${escapeHtml(s)}</a></li>`)
            .join('');
          studioLinksHtml = `<nav aria-label="All studios" style="margin-top: 16px;"><ul>${items}</ul></nav>`;
        }

        // Legal content injection
        const legalPageKey = (type === 'privacy-policy') ? 'privacy-policy'
          : (type === 'terms') ? 'terms'
          : (type === 'dmca') ? 'dmca'
          : (type === 'contact') ? 'contact'
          : (type === '2257') ? '2257'
          : null;
        const legalHtml = legalPageKey ? (LEGAL_SSR_HTML[legalPageKey] || '') : '';

        // Crawlable Video Catalog for Listing Pages (pre-fetched above to enforce HTTP 404/503 and thin taxonomy signals)
        let videoCatalogHtml = '';
        if (isVideoListing && isKnownCrawler && fetchedPosts.length > 0) {
          const items = fetchedPosts.map(p => {
            const vUrl = `/${canonicalLinkLang}${canonicalWatchPath(p, p.id)}`;
            const imgUrl = getSocialImageUrl(p.thumbnail, url.origin);
            const tRow = batchTranslations?.[p.id];
            const translatedTitle = (activeLang !== 'en' && tRow && typeof tRow[activeLang] === 'string')
              ? tRow[activeLang].trim()
              : '';
            const pTitle = translatedTitle || p.title || '';
            const code = p.code ? `[${escapeHtml(p.code)}] ` : '';
            return `<li style="margin-bottom: 16px;"><article><a href="${vUrl}"><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(pTitle)}" width="320" height="180" loading="lazy" decoding="async" style="width: 100%; aspect-ratio: 16/9; object-fit: cover; border-radius: 6px;" /><h2 style="font-size: 0.95rem; margin: 6px 0;">${code}${escapeHtml(pTitle)}</h2></a></article></li>`;
          }).join('');

          const nextRelPath = hasNextPage
            ? appendPageQueryParam(pageUrl, pageNum + 1).slice(url.origin.length)
            : '';
          const paginationNavHtml = hasNextPage ? `
            <nav class="pagination-nav" aria-label="Pagination" style="margin-top: 24px; text-align: center;">
              <a href="${escapeHtml(nextRelPath)}" rel="next" style="display: inline-block; padding: 8px 18px; background: #e50914; color: #fff; text-decoration: none; border-radius: 4px; font-weight: 600;">Next Page »</a>
            </nav>` : '';

          videoCatalogHtml = `
            <nav aria-label="Video Catalog" style="margin-top: 20px;">
              <ul style="list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px;">
                ${items}
              </ul>
              ${paginationNavHtml}
            </nav>
          `;
        }

        const hubGuidesBundle = nameParam ? await loadHubGuides(env, url.origin) : null;
        const hubGuideHtml = getHubGuideHtml(nameParam, canonicalLinkLang, hubGuidesBundle);
        const overviewLabels = UI_SSR_LABELS[activeLang] || UI_SSR_LABELS['en'];
        const taxonomyOverviewHtml = (isDynamicTaxonomy && isKnownCrawler && fetchedPosts.length > 0)
          ? buildTaxonomyOverviewHtml({
              type,
              nameParam,
              activeLang: canonicalLinkLang,
              wpTotal,
              posts: fetchedPosts,
              labels: overviewLabels
            })
          : '';

        const coreHubOverviewHtml = (!isDynamicTaxonomy && isKnownCrawler)
          ? buildCoreHubOverviewHtml({
              type,
              activeLang: canonicalLinkLang,
              wpTotal,
              posts: fetchedPosts
            })
          : '';

        const homeHubLinksHtml = (type === 'home' && isKnownCrawler)
          ? buildHomeHubLinksHtml(canonicalLinkLang, overviewLabels)
          : '';

        // Inject fallback h1 text (+ crawlable actor/category/studio directories, semantic hub tables, legal content, video catalog)
        const seoFallbackContent = `
          <div class="seo-fallback" data-ssr-route="1" style="display: contents;">
            <h1>${escapeHtml(pageTitle)}</h1>
            <p>${escapeHtml(pageDesc)}</p>
            ${hubGuideHtml}
            ${taxonomyOverviewHtml}
            ${coreHubOverviewHtml}
            ${homeHubLinksHtml}
            ${actorLinksHtml}
            ${categoryLinksHtml}
            ${studioLinksHtml}
            ${legalHtml}
            ${videoCatalogHtml}
          </div>
        `;
        // Function replacer: actor names may contain `$`, which is special in a
        // string replacement ($&, $1, ...). A function value is inserted verbatim.
        htmlContent = htmlContent.replace(/<div class="seo-fallback"[^>]*>[\s\S]*?<\/div>/i, () => seoFallbackContent);
        htmlContent = localizeSidebarHtml(htmlContent, activeLang);

        const listResponseHeaders = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': isStaleListing
            ? 'public, max-age=300, s-maxage=300, stale-while-revalidate=300'
            : 'public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400',
          'CDN-Cache-Control': isStaleListing ? 'public, max-age=300' : 'public, max-age=604800',
          'X-Edge-Mode': isSocialCrawler ? 'SOCIAL-SSR' : 'SEARCH-SSR',
          'X-Cache-Status': isStaleListing ? 'STALE' : 'MISS'
        };
        if (isStaleListing) {
          listResponseHeaders['Warning'] = '110 - "Response is Stale"';
          listResponseHeaders['X-Data-Freshness'] = 'stale';
        }

        const listResponse = new Response(htmlContent, { headers: listResponseHeaders });

        if (cache && isCacheableRoute && !isStaleListing) {
          context.waitUntil?.(cache.put(pageCacheKey, listResponse.clone()));
        }

        return listResponse;
        } catch (listErr) {
          console.error('[Listing SSR Render Error]', listErr);
          return generate503Response(url.origin, activeLang, isSocialCrawler ? 'SOCIAL-SSR-503' : 'SEARCH-SSR-503');
        }
      }
    }
  }

  // 4. Fallback SPA routing & Genuine 404 Status (fixes Soft 404 traps in GSC)
  const pathLangMatch = pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i);
  const matchedErrLang = pathLangMatch
    ? VALID_LANGS.find(l => l.toLowerCase() === pathLangMatch[1].toLowerCase())
    : null;
  const errLang = matchedErrLang || 'en';

  const lastSegment = pathname.split('/').pop() || '';
  const dotIdx = lastSegment.lastIndexOf('.');
  const ext = dotIdx > 0 ? lastSegment.slice(dotIdx + 1).toLowerCase() : '';
  const hasExtension = Boolean(ext && ext.length <= 5 && /^[a-z0-9]+$/.test(ext));

  if (!pathname.startsWith('/api') && !hasExtension) {
    // Check if this might be a root legal route without lang prefix: e.g. /dmca, /2257, /privacy-policy, /terms, /contact
    const legalMatch = pathname.match(/^\/(dmca|privacy-policy|terms|contact|2257)\/?$/i);
    if (legalMatch) {
      return new Response(null, {
        status: 301,
        headers: {
          'Location': `${url.origin}/en/${legalMatch[1].toLowerCase()}`,
          'Cache-Control': 'public, max-age=86400',
          'X-Edge-Mode': 'LEGAL-REDIRECT',
          'X-Cache-Status': 'BYPASS'
        }
      });
    }

    // Return genuine 404 HTTP status directly for unknown extensionless routes so
    // Cloudflare Pages' SPA fallback (200 OK index.html) never leaks Soft 404s.
    return build404Response(url.origin, errLang, 'NOT-FOUND-404', 'public, max-age=3600');
  }

  let res;
  try {
    res = await env.ASSETS.fetch(request);
  } catch (assetErr) {
    console.warn('[Fallback Asset Fetch Error]', assetErr?.message || assetErr);
    return generate503Response(url.origin, errLang, 'ASSET-503');
  }
  const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
  const isKnownStaticHtml = pathname === '/index.html';
  if (!pathname.startsWith('/api') && (res.status === 404 || (!isKnownStaticHtml && contentType.includes('text/html')))) {
    return build404Response(url.origin, errLang, 'NOT-FOUND-404', 'public, max-age=3600');
  }

  return res;
}
