import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildSitemapSet,
  buildVideoUrlXml,
  parseDuration,
  promoteSitemapSet,
  validateSitemapSet
} = require('../generate_sitemap.js');

function post(id, overrides = {}) {
  return {
    id,
    code: `ABC-${id}`,
    slug: `abc-${id}-sample-title`,
    title: `ABC-${id} Sample & Video`,
    date: '2026-09-01T00:00:00Z',
    thumbnail: `https://fourhoi.mrstcdn.store/abc-${id}/cover-n.jpg`,
    duration: '01:02:03',
    categories: ['Drama', 'HD'],
    tags: ['viral'],
    actors: ['Example Actor'],
    studio: 'Example Studio',
    embed_url: `https://server.apijav.com/?mvapm_embed=${id}`,
    ...overrides
  };
}

const options = { actors: ['Zeta', 'Alpha', 'Alpha'], categories: ['Drama', 'HD'], studios: ['Studio'] };

test('sitemap generation is byte-for-byte deterministic and valid', () => {
  const first = buildSitemapSet([post(100), post(1000)], options);
  const second = buildSitemapSet([post(1000), post(100)], options);
  assert.deepEqual([...first.files], [...second.files]);
  assert.doesNotThrow(() => validateSitemapSet(first, 2));
  assert.equal(first.summary.eligibleVideos, 2);
});

test('priority-tiered sharding places AI-enriched featured videos first and consolidates catalog into 5,000-URL shards', () => {
  const enrichedByPostId = new Map([
    ['100', { status: 'enriched', video_id: '100', meta_description: 'Featured enriched summary.' }]
  ]);
  const result = buildSitemapSet(
    [post(100), post(1001, { date: '2026-09-02T00:00:00Z' })],
    { ...options, enrichedByPostId, preferredIds: new Set(['100']) }
  );
  assert.doesNotThrow(() => validateSitemapSet(result, 2));
  assert.ok(result.files.has('sitemap_videos_featured_1.xml'));
  assert.ok(result.files.has('sitemap_videos_catalog_1.xml'));
  const indexXml = result.files.get('sitemap_index.xml');
  assert.ok(
    indexXml.indexOf('sitemap_videos_featured_1.xml') < indexXml.indexOf('sitemap_videos_catalog_1.xml'),
    'Featured AI-enriched shard must appear before general catalog shard in sitemap_index.xml'
  );
});

test('promotion removes stale range-based sitemap files only after a valid consolidated set exists', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'roxy-sitemap-test-'));
  await writeFile(join(directory, 'sitemap_videos_1.xml'), '<stale/>', 'utf8');
  await writeFile(join(directory, 'sitemap_videos_0-999.xml'), '<stale-range/>', 'utf8');
  await writeFile(join(directory, 'notes.txt'), 'keep', 'utf8');
  const result = buildSitemapSet([post(100)], options);
  validateSitemapSet(result, 1);
  const changes = promoteSitemapSet(result.files, directory);
  const names = await readdir(directory);
  assert.equal(changes.removed, 2);
  assert.ok(!names.includes('sitemap_videos_1.xml'));
  assert.ok(!names.includes('sitemap_videos_0-999.xml'));
  assert.ok(names.includes('notes.txt'));
  assert.ok(names.includes('sitemap_videos_catalog_1.xml'));
});

test('a failed sitemap swap restores the previous complete set', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'roxy-sitemap-swap-test-'));
  const directory = join(parent, 'sitemaps');
  const initial = buildSitemapSet([post(100)], options);
  const updated = buildSitemapSet([post(100), post(1001)], options);
  promoteSitemapSet(initial.files, directory);
  const oldIndex = await readFile(join(directory, 'sitemap_index.xml'), 'utf8');
  const oldShard = await readFile(join(directory, 'sitemap_videos_catalog_1.xml'), 'utf8');

  const failingFs = Object.create(fs);
  let renameCount = 0;
  failingFs.renameSync = (source, destination) => {
    renameCount += 1;
    if (renameCount === 2) throw new Error('injected staging failure');
    return fs.renameSync(source, destination);
  };

  assert.throws(() => promoteSitemapSet(updated.files, directory, failingFs), /injected staging failure/);
  assert.equal(await readFile(join(directory, 'sitemap_index.xml'), 'utf8'), oldIndex);
  assert.equal(await readFile(join(directory, 'sitemap_videos_catalog_1.xml'), 'utf8'), oldShard);
  assert.deepEqual(await readdir(parent), ['sitemaps']);
});

test('video XML escapes text and includes all required Google video fields', () => {
  const built = buildVideoUrlXml(post(200, { title: 'A&B <Test> "Quoted"' }));
  assert.equal(built.eligible, true);
  assert.match(built.xml, /A&amp;B &lt;Test&gt; &quot;Quoted&quot;/);
  for (const tag of ['thumbnail_loc', 'title', 'description', 'player_loc', 'family_friendly', 'live']) {
    assert.match(built.xml, new RegExp(`<video:${tag}>`));
  }
  assert.doesNotMatch(built.xml, /<priority>|<changefreq>/);
});

test('records missing required metadata stay as standard URLs without invalid video blocks', () => {
  const built = buildVideoUrlXml(post(300, { thumbnail: '', embed_url: '', iframe_html: '' }));
  assert.equal(built.eligible, false);
  assert.match(built.xml, /<loc>https:\/\/www\.missav-j\.com\/en\/watch\//);
  assert.doesNotMatch(built.xml, /<video:video>/);
});

test('duration parsing accepts Google range and rejects empty or oversized values', () => {
  assert.equal(parseDuration('01:02:03'), 3723);
  assert.equal(parseDuration('00:00:00'), null);
  assert.equal(parseDuration('09:00:00'), null);
  assert.equal(parseDuration(120), 120);
});


test('sitemap_pages.xml emits canonical English static routes only (Option A consolidation)', async () => {
  const mod = await import('../generate_sitemap.js');
  const { buildStaticTaxonomyFiles } = mod.default || mod;
  const files = buildStaticTaxonomyFiles();
  const pagesXml = files.get('sitemap_pages.xml');
  assert.doesNotMatch(pagesXml, /xmlns:xhtml=/);
  assert.match(pagesXml, /<loc>https:\/\/www\.missav-j\.com\/en\/<\/loc>/);
  assert.match(pagesXml, /<loc>https:\/\/www\.missav-j\.com\/en\/trending<\/loc>/);
  assert.doesNotMatch(pagesXml, /https:\/\/www\.missav-j\.com\/(?:fr|de|id|ko|ja|ms|zh-CN|zh-TW|th|vi|fil|pt)\//);
  assert.equal((pagesXml.match(/<loc>/g) || []).length, 12);
});

test('sync-taxonomies enforces >=8 actor / >=5 category thresholds, spam/hyphen actor filter, and dirty category exclusion', async () => {
  const {
    isValidActorTerm,
    isValidCategoryTerm,
    MIN_INDEXABLE_VIDEOS,
    MIN_INDEXABLE_ACTOR_VIDEOS,
    MIN_INDEXABLE_CATEGORY_VIDEOS
  } = await import('../scripts/sync-taxonomies.mjs');
  assert.equal(MIN_INDEXABLE_ACTOR_VIDEOS, 8);
  assert.equal(MIN_INDEXABLE_CATEGORY_VIDEOS, 5);
  assert.equal(MIN_INDEXABLE_VIDEOS, 5);

  assert.equal(isValidActorTerm({ name: '-Karin', count: 1 }), false);
  assert.equal(isValidActorTerm({ name: 'Mayu Nozomi', count: 0 }), false);
  assert.equal(isValidActorTerm({ name: 'Mayu Nozomi', count: 7 }), true);
  assert.equal(7 >= MIN_INDEXABLE_ACTOR_VIDEOS, false);
  assert.equal(isValidActorTerm({ name: 'Mayu Nozomi', count: 8 }), true);
  assert.equal(8 >= MIN_INDEXABLE_ACTOR_VIDEOS, true);
  assert.equal(isValidActorTerm({ name: 'Eimi Fukada (深田えいみ)', count: 20 }), true);
  assert.equal(isValidActorTerm({ name: 'Ai, 23 Years Old', count: 10 }), false);
  assert.equal(isValidActorTerm({ name: 'Actress X Nh', count: 15 }), false);
  assert.equal(isValidActorTerm({ name: '123 Yuri', count: 15 }), false);

  assert.equal(isValidCategoryTerm({ name: 'En/tokyohot', count: 1087 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Dm150/en/fc2', count: 21851 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Blonde / Blonde', count: 8 }), false);
  assert.equal(isValidCategoryTerm({ name: '123av', count: 5000 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Javtiful', count: 1200 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Famous', count: 900 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Release', count: 900 }), false);
  assert.equal(isValidCategoryTerm({ name: 'Thin Cat', count: 4 }), true);
  assert.equal(4 >= MIN_INDEXABLE_CATEGORY_VIDEOS, false);
  assert.equal(5 >= MIN_INDEXABLE_CATEGORY_VIDEOS, true);
  assert.equal(isValidCategoryTerm({ name: 'Tokyohot', count: 1087 }), true);
  assert.equal(isValidCategoryTerm({ name: 'Blonde', count: 8 }), true);
});

test('sync-worker-seo-data updates Worker sentinel block from JSON sources cleanly', async () => {
  const { syncWorkerSeoData, START_MARKER, END_MARKER } = await import('../scripts/sync-worker-seo-data.mjs');
  const tmpDir = await mkdtemp(join(tmpdir(), 'worker-sync-test-'));
  try {
    await Promise.all([
      mkdir(join(tmpDir, 'api'), { recursive: true }),
      mkdir(join(tmpDir, 'data'), { recursive: true }),
      mkdir(join(tmpDir, 'functions'), { recursive: true }),
      mkdir(join(tmpDir, 'assets', 'js'), { recursive: true })
    ]);
    await Promise.all([
      writeFile(join(tmpDir, 'api', 'actors.json'), JSON.stringify(['Mayu Nozomi']), 'utf8'),
      writeFile(join(tmpDir, 'api', 'categories.json'), JSON.stringify(['Tokyohot']), 'utf8'),
      writeFile(join(tmpDir, 'assets', 'js', 'actors_data.js'), 'export const ALL_ACTORS = [{"name":"Mayu Nozomi","native":"希美まゆ"}];', 'utf8'),
      writeFile(join(tmpDir, 'data', 'seo-enriched-posts.json'), JSON.stringify({
        posts: { '619': { video_id: '619', seo_title: 'Test Title', meta_description: 'Desc', summary: 'Sum', highlights: ['H1'], faq: [], status: 'enriched' } }
      }), 'utf8'),
      writeFile(join(tmpDir, 'functions', '[[catchall]].js'), `// header\n${START_MARKER}\nconst OLD = true;\n${END_MARKER}\n// footer\n`, 'utf8')
    ]);

    const res = syncWorkerSeoData(tmpDir);
    assert.equal(res.changed, true);
    assert.equal(res.actorsCount, 1);
    assert.equal(res.categoriesCount, 1);
    assert.equal(res.enrichedCount, 1);
    assert.equal(res.shardCount, 1);
    const updated = await readFile(join(tmpDir, 'functions', '[[catchall]].js'), 'utf8');
    const shard0 = await readFile(join(tmpDir, 'assets', 'seo', 'enriched', '0.json'), 'utf8');
    assert.match(updated, /"mayu nozomi":"希美まゆ"/);
    assert.match(updated, /const CURATED_CATEGORIES_LIST = \["Tokyohot"\];/);
    assert.match(updated, /const SEO_ENRICHED_POSTS_SYNCED = \{\};/);
    assert.match(shard0, /"619":\{"video_id":"619"/);
    assert.doesNotMatch(updated, /const OLD = true;/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('deduplicateExactVideoClones removes exact and -2/-3 clones while preserving editions and preferred IDs', async () => {
  const mod = await import('../generate_sitemap.js');
  const { deduplicateExactVideoClones, formatEditionVideoTitle, buildDescription, buildSitemapSet, validateSitemapSet } = mod.default || mod;

  const input = [
    post(100694, { code: 'JURA-140', slug: 'jura-140-married-woman', title: 'JURA-140 Married Woman' }),
    post(125081, { code: 'JURA-140', slug: 'jura-140-married-woman-3', title: 'JURA-140 Married Woman' }),
    post(125082, {
      code: 'JURA-140-ENGLISH-SUBTITLE',
      slug: 'jura-140-english-subtitle-married-woman',
      title: 'JURA-140 Married Woman',
      categories: ['English Subtitle']
    }),
    post(100773, { code: 'HEYZO-3767', slug: 'heyzo-3767-model', title: 'HEYZO-3767 Model', embed_url: '' }),
    post(115453, { code: 'HEYZO-3767', slug: 'heyzo-3767-model', title: 'HEYZO-3767 Model', embed_url: 'https://embed.example/115453' })
  ];

  // Preferred ID 100694 wins over 125081; higher-quality 115453 (has embed_url) wins over 100773; edition 125082 stays distinct
  const dedup = deduplicateExactVideoClones(input, { preferredIds: new Set(['100694']) });
  assert.equal(dedup.skippedCount, 2);
  assert.deepEqual(dedup.posts.map(p => p.id).sort((a, b) => a - b), [100694, 115453, 125082]);
  assert.equal(dedup.canonicalMap['125081'], 'jura-140-married-woman-100694');
  assert.equal(dedup.canonicalMap['100773'], 'heyzo-3767-model-115453');
  assert.equal(dedup.canonicalMap['125082'], undefined);

  // Edition title & description differentiate without doubling existing markers
  assert.equal(
    formatEditionVideoTitle({ code: 'ATID-581-ENGLISH-SUBTITLE', title: 'ATID-581 Newly Married Teacher' }),
    'ATID-581 Newly Married Teacher (English Subtitle)'
  );
  assert.equal(
    formatEditionVideoTitle({ code: 'ATID-581-ENGLISH-SUBTITLE', title: 'ATID-581 English Subtitle Teacher' }),
    'ATID-581 English Subtitle Teacher'
  );
  const stdDesc = buildDescription(post(100694, { code: 'JURA-140', title: 'JURA-140 Married Woman' }));
  const subDesc = buildDescription(post(125082, { code: 'JURA-140-ENGLISH-SUBTITLE', title: 'JURA-140 Married Woman', categories: ['English Subtitle'] }));
  assert.notEqual(stdDesc, subDesc);
  assert.match(subDesc, /English Subtitle/);

  // Full sitemap set accounts for skipped duplicates cleanly during validation
  const result = buildSitemapSet(input, { preferredIds: new Set(['100694']) });
  assert.equal(result.summary.totalVideos, 3);
  assert.equal(result.summary.duplicateClonesSkipped, 2);
  assert.equal(result.duplicateCanonicals['125081'], 'jura-140-married-woman-100694');
  assert.doesNotThrow(() => validateSitemapSet(result, input.length));
});

test('sync-worker-seo-data emits DUPLICATE_VIDEO_CANONICAL_MAP when api/duplicate-video-canonicals.json exists', async () => {
  const { syncWorkerSeoData, START_MARKER, END_MARKER } = await import('../scripts/sync-worker-seo-data.mjs');
  const tmpDir = await mkdtemp(join(tmpdir(), 'worker-dup-sync-'));
  try {
    await Promise.all([
      mkdir(join(tmpDir, 'api'), { recursive: true }),
      mkdir(join(tmpDir, 'data'), { recursive: true }),
      mkdir(join(tmpDir, 'functions'), { recursive: true }),
      mkdir(join(tmpDir, 'assets', 'js'), { recursive: true })
    ]);
    await Promise.all([
      writeFile(join(tmpDir, 'api', 'actors.json'), '[]', 'utf8'),
      writeFile(join(tmpDir, 'api', 'categories.json'), '[]', 'utf8'),
      writeFile(join(tmpDir, 'api', 'duplicate-video-canonicals.json'), JSON.stringify({ '125081': 'jura-140-foo-100694' }), 'utf8'),
      writeFile(join(tmpDir, 'assets', 'js', 'actors_data.js'), 'export const ALL_ACTORS = [];', 'utf8'),
      writeFile(join(tmpDir, 'data', 'seo-enriched-posts.json'), '{"posts":{}}', 'utf8'),
      writeFile(join(tmpDir, 'functions', '[[catchall]].js'), `${START_MARKER}\n${END_MARKER}\n`, 'utf8')
    ]);
    const res = syncWorkerSeoData(tmpDir);
    assert.equal(res.duplicatesCount, 1);
    const updated = await readFile(join(tmpDir, 'functions', '[[catchall]].js'), 'utf8');
    assert.match(updated, /const DUPLICATE_VIDEO_CANONICAL_MAP = \{\};/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('sitemap uses enriched descriptions, strips third-party brand tags, and adds lastmod to static index entries', () => {
  const input = [
    post(105, {
      code: 'SAMPLE-105-ENGLISH-SUBTITLE',
      slug: 'sample-105-english-subtitle-drama',
      title: 'SAMPLE-105 Feature Release',
      date: '2026-10-15T00:00:00Z',
      categories: ['Drama', 'missav', '123av'],
      tags: ['Missav-J', 'Javtiful', 'HD', 'drama'],
      studio: 'IdeaPocket'
    })
  ];
  const enrichedByPostId = new Map([
    ['105', { status: 'enriched', video_id: '105', meta_description: 'Curated release synopsis with full cast overview.' }]
  ]);

  const result = buildSitemapSet(input, { ...options, enrichedByPostId });
  validateSitemapSet(result, 1);

  const videoXml = result.files.get('sitemap_videos_featured_1.xml');
  assert.match(videoXml, /<video:description>English Subtitle — Curated release synopsis with full cast overview\.<\/video:description>/);
  assert.doesNotMatch(videoXml, /<video:tag>(?:123av|missav|missav-j|javtiful)<\/video:tag>/i);
  assert.match(videoXml, /<video:tag>IdeaPocket<\/video:tag>/);
  assert.equal((videoXml.match(/<video:tag>drama<\/video:tag>/gi) || []).length, 1);

  const indexXml = result.files.get('sitemap_index.xml');
  assert.match(indexXml, /<loc>https:\/\/www\.missav-j\.com\/sitemaps\/sitemap_pages\.xml<\/loc>\s*<lastmod>2026-10-15<\/lastmod>/);
  assert.match(indexXml, /<loc>https:\/\/www\.missav-j\.com\/sitemaps\/sitemap_categories\.xml<\/loc>\s*<lastmod>2026-10-15<\/lastmod>/);
  assert.match(indexXml, /<loc>https:\/\/www\.missav-j\.com\/sitemaps\/sitemap_studios\.xml<\/loc>\s*<lastmod>2026-10-15<\/lastmod>/);
  assert.match(indexXml, /<loc>https:\/\/www\.missav-j\.com\/sitemaps\/sitemap_actors_1\.xml<\/loc>\s*<lastmod>2026-10-15<\/lastmod>/);
});

test('curated priority sitemap keeps enriched, latest, and top-views videos while preserving full duplicate canonicals', () => {
  const { parseMaxVideosLimit } = require('../generate_sitemap.js');
  assert.equal(parseMaxVideosLimit('15000'), 15000);
  assert.equal(parseMaxVideosLimit('all'), Infinity);
  assert.equal(parseMaxVideosLimit('0'), Infinity);
  assert.equal(parseMaxVideosLimit(''), 6000);

  const input = [
    post(101, { code: 'OLD-101', title: 'OLD-101 Enriched Classic', views: 50 }),
    post(201, { code: 'POP-201', title: 'POP-201 Viral Hit', views: 95000 }),
    post(202, { code: 'POP-202', title: 'POP-202 Second Hit', views: 80000 }),
    post(301, { code: 'MID-301', title: 'MID-301 Low Views', views: 10 }),
    post(302, { code: 'MID-302', slug: 'mid-302-clone-winner', title: 'MID-302 Clone Winner', views: 15 }),
    post(303, { code: 'MID-302', slug: 'mid-302-clone-winner-2', title: 'MID-302 Clone Winner', views: 5 }),
    post(401, { code: 'NEW-401', title: 'NEW-401 Recent Release', views: 200 }),
    post(402, { code: 'NEW-402', title: 'NEW-402 Brand New Release', views: 120 })
  ];

  // Limit to 4 videos: Tier 1 enriched (101) + guaranteed latest (402) + Tier 2 topViewsQuota=1 (201) + Tier 3 newest (401)
  const result = buildSitemapSet(input, {
    ...options,
    preferredIds: new Set(['101']),
    maxVideos: 4,
    topViewsQuota: 1
  });

  assert.doesNotThrow(() => validateSitemapSet(result, input.length));
  assert.equal(result.summary.totalVideos, 4);
  assert.equal(result.summary.duplicateClonesSkipped, 1);
  assert.equal(result.summary.curatedExcludedVideos, 3);
  assert.equal(result.summary.latest.id, 402);
  // Duplicate canonical map MUST still cover excluded clone 303 -> 302
  assert.equal(result.duplicateCanonicals['303'], 'mid-302-clone-winner-302');

  const featuredShard = result.files.get('sitemap_videos_featured_1.xml');
  const catalogShard = result.files.get('sitemap_videos_catalog_1.xml');
  assert.match(featuredShard, /-101<\/loc>/);
  assert.match(catalogShard, /-201<\/loc>/);
  assert.match(catalogShard, /-401<\/loc>/);
  assert.match(catalogShard, /-402<\/loc>/);
  assert.doesNotMatch(catalogShard, /-301<\/loc>/);
  assert.doesNotMatch(catalogShard, /-302<\/loc>/);
  assert.doesNotMatch(catalogShard, /-202<\/loc>/);
});

test('buildImageProxyUrl rewrites broken d.surrit.mrstcdn.store to d.surrit.com while preserving fourhoi.mrstcdn.store', () => {
  const { buildImageProxyUrl } = require('../generate_sitemap.js');
  const broken = 'https://d.surrit.mrstcdn.store/yuj-079/cover-n.jpg';
  const expected = 'https://d.surrit.com/yuj-079/cover-n.jpg';
  assert.equal(buildImageProxyUrl(broken), `https://www.missav-j.com/img/${Buffer.from(expected).toString('base64url')}.jpg`);
  const working = 'https://fourhoi.mrstcdn.store/fns-168/cover-n.jpg';
  assert.equal(buildImageProxyUrl(working), `https://www.missav-j.com/img/${Buffer.from(working).toString('base64url')}.jpg`);
});

test('deduplicateExactVideoClones catches empty-code clones via leading title code while preserving distinct editions', async () => {
  const mod = await import('../generate_sitemap.js');
  const { deduplicateExactVideoClones } = mod.default || mod;

  const input = [
    post(12301, { code: 'CUS-2572', slug: 'cus-2572-sample-release', title: 'CUS-2572 Sample Release' }),
    post(123737, { code: '', slug: 'cus-2572-sample-release-2', title: 'CUS-2572 Sample Release' }),
    post(123283, { code: 'OFTR-014', slug: 'oftr-014-sample-game', title: 'OFTR-014 Sample Game' }),
    post(123809, { code: '', slug: 'oftr-014-sample-game-2', title: 'OFTR-014 Sample Game' }),
    post(123999, { code: '', slug: 'oftr-014-sample-game-uncensored-leak', title: 'OFTR-014 Sample Game Uncensored Leak' })
  ];

  const dedup = deduplicateExactVideoClones(input);
  assert.equal(dedup.skippedCount, 2);
  assert.deepEqual(dedup.posts.map(p => p.id).sort((a, b) => a - b), [12301, 123283, 123999]);
  assert.equal(dedup.canonicalMap['123737'], 'cus-2572-sample-release-12301');
  assert.equal(dedup.canonicalMap['123809'], 'oftr-014-sample-game-123283');
  assert.equal(dedup.canonicalMap['123999'], undefined, 'Distinct uncensored-leak edition must stay separate');
});

test('deduplicateExactVideoClones collapses coded re-uploads with identical 64-char title lead but differing tails', async () => {
  const mod = await import('../generate_sitemap.js');
  const { deduplicateExactVideoClones } = mod.default || mod;

  const sharedLead = 'GANA-3435 Very Long Descriptive Release Title Exceeding Sixty Four Characters Easily For Testing';
  const input = [
    post(123538, { code: 'GANA-3435', slug: 'gana-3435-very-long-descriptive', title: `${sharedLead} — Actress A` }),
    post(123886, { code: '', slug: 'gana-3435-very-long-descriptive-2', title: `${sharedLead} — Actress A Extended Suffix` }),
    post(123900, { code: 'GANA-3435-ENGLISH-SUBTITLE', slug: 'gana-3435-english-subtitle', title: `${sharedLead} — Actress A` })
  ];

  const dedup = deduplicateExactVideoClones(input);
  assert.equal(dedup.skippedCount, 1);
  assert.deepEqual(dedup.posts.map(p => p.id).sort((a, b) => a - b), [123538, 123900]);
  assert.equal(dedup.canonicalMap['123886'], 'gana-3435-very-long-descriptive-123538');
});
