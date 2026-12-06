/**
 * MISSAV-J — Free Telegram Channel Auto-Poster (t.me/s/missav_jav_english)
 *
 * Menggunakan Telegram Bot API (100% gratis) untuk membagikan rilis kanonis terbaru
 * ke channel publik Telegram yang terindeks langsung di web terbuka (Google & Bing).
 * Idempoten via data/telegram-history.json dan keluar rapi jika env token belum diset.
 *
 * Penggunaan:
 *   node scripts/telegram-poster.mjs --dry-run --limit=2
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_CHANNEL_ID=@missav_jav_english node scripts/telegram-poster.mjs --limit=2
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLatestFeedItems } from './generate-feeds.mjs';

const DEFAULT_HISTORY_FILE = path.resolve('data/telegram-history.json');
const DEFAULT_LIMIT = 2;

function escapeTelegramHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatTelegramMessage(item) {
  const title = escapeTelegramHtml((item.title || '').slice(0, 140));
  const summary = escapeTelegramHtml((item.summary || '').slice(0, 260));
  const url = escapeTelegramHtml(item.url || 'https://www.missav-j.com/en/');
  const hashtags = (Array.isArray(item.tags) ? item.tags : [])
    .slice(0, 4)
    .map(t => '#' + String(t).replace(/[^a-zA-Z0-9]+/g, ''))
    .filter(h => h.length > 2)
    .join(' ');

  return [
    `🎬 <b>${title}</b>`,
    summary ? `\n${summary}` : '',
    `\n▶️ <a href="${url}">Watch Full HD on MISSAV-J</a>`,
    `🔗 ${url}`,
    hashtags ? `\n${hashtags}` : ''
  ].filter(Boolean).join('\n');
}

function loadHistory(historyFile) {
  if (!fs.existsSync(historyFile)) return { postedIds: [], updatedAt: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    return {
      postedIds: Array.isArray(parsed?.postedIds) ? parsed.postedIds.map(String) : [],
      updatedAt: parsed?.updatedAt || null
    };
  } catch {
    return { postedIds: [], updatedAt: null };
  }
}

function saveHistory(historyFile, postedIds) {
  fs.mkdirSync(path.dirname(historyFile), { recursive: true });
  // Keep latest 5,000 IDs so file remains compact forever
  const trimmed = [...new Set(postedIds.map(String))].slice(-5000);
  fs.writeFileSync(
    historyFile,
    JSON.stringify({ updatedAt: new Date().toISOString(), postedIds: trimmed }, null, 2) + '\n',
    'utf8'
  );
}

export async function postToTelegramChannel({
  botToken = process.env.TELEGRAM_BOT_TOKEN || '',
  channelId = process.env.TELEGRAM_CHANNEL_ID || '',
  limit = DEFAULT_LIMIT,
  dryRun = false,
  deltaFile = '',
  sitemapDir = path.resolve('sitemaps'),
  dataFile = path.resolve('data/seo-enriched-posts.json'),
  historyFile = DEFAULT_HISTORY_FILE,
  fetchImpl = globalThis.fetch
} = {}) {
  const maxPosts = Math.max(1, Math.min(10, Number(limit) || DEFAULT_LIMIT));
  if (!dryRun && (!botToken || !channelId)) {
    console.log('[Telegram Poster] TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID belum diatur; dilewati dengan aman.');
    return { skipped: true, posted: 0, failed: 0, items: [] };
  }

  let allowedUrlSet = null;
  if (deltaFile && fs.existsSync(deltaFile)) {
    try {
      const parsedDelta = JSON.parse(fs.readFileSync(deltaFile, 'utf8'));
      if (Array.isArray(parsedDelta?.urls)) {
        allowedUrlSet = new Set(parsedDelta.urls.filter(u => typeof u === 'string' && u.includes('/en/watch/')));
      }
    } catch {}
  }

  const history = loadHistory(historyFile);
  const postedSet = new Set(history.postedIds);
  const candidates = loadLatestFeedItems({ sitemapDir, dataFile, limit: 100 })
    .filter(item => item && item.id && !postedSet.has(String(item.id)) && (!allowedUrlSet || allowedUrlSet.has(item.url)))
    .slice(0, maxPosts);

  if (candidates.length === 0) {
    console.log('[Telegram Poster] Tidak ada rilis baru yang belum diposting.');
    return { skipped: false, posted: 0, failed: 0, items: [] };
  }

  let posted = 0;
  let failed = 0;
  const newlyPosted = [];

  for (const item of candidates) {
    const htmlCaption = formatTelegramMessage(item);
    if (dryRun) {
      posted += 1;
      newlyPosted.push(item);
      continue;
    }

    try {
      const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          chat_id: channelId,
          text: htmlCaption,
          parse_mode: 'HTML',
          disable_web_page_preview: false
        })
      });
      if (res && res.ok) {
        posted += 1;
        postedSet.add(String(item.id));
        newlyPosted.push(item);
      } else {
        failed += 1;
        const body = await res?.text?.().catch(() => '');
        console.warn(`[Telegram Poster] HTTP ${res?.status || 0} untuk ID ${item.id}: ${body.slice(0, 140)}`);
      }
    } catch (err) {
      failed += 1;
      console.warn(`[Telegram Poster] Error untuk ID ${item.id}:`, err?.message || err);
    }
  }

  if (!dryRun && newlyPosted.length > 0) {
    saveHistory(historyFile, [...postedSet]);
  }

  console.log(`[Telegram Poster] ${dryRun ? '[DRY-RUN] ' : ''}Selesai: posted=${posted}, failed=${failed}.`);
  return { skipped: false, posted, failed, items: newlyPosted };
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const limitArg = argv.find(a => a.startsWith('--limit='));
  const deltaArg = argv.find(a => a.startsWith('--delta-file='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) || DEFAULT_LIMIT : DEFAULT_LIMIT;
  const deltaFile = deltaArg ? deltaArg.slice('--delta-file='.length) : '';
  await postToTelegramChannel({ dryRun, limit, deltaFile });
}
