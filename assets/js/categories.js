/**
 * MISSAV-J — Categories Browse Page
 * Full taxonomy grid for browsing all 499 JAV categories.
 * Integrates an alphabetical A-Z navigation index for instant search and filtering.
 */

import ui from './ui.js?v=2.8.116';
import i18n from './i18n.js?v=2.8.116';
import { ALL_CATEGORIES } from './categories_data.js?v=2.8.116';
import { loadIndexableTaxonomies, isIndexableTaxonomy, hasLoadedTaxonomySet } from './taxonomy-index.js?v=2.8.116';

/**
 * Render category grid cards based on filtered data
 * @param {Array} categories - List of categories to render
 * @param {string} [searchQuery=''] - Active search query for empty state
 */
function renderCategoriesGrid(categories, searchQuery = '') {
  const grid = document.getElementById('categories-grid');
  if (!grid) return;

  if (categories.length === 0) {
    const escapedQuery = ui.escapeHTML(searchQuery);
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; width: 100%;">
        <div class="empty-icon">📁</div>
        <h3>${i18n.t('category_not_found')}</h3>
        <p>${i18n.t('category_not_found_desc', { query: escapedQuery })}</p>
      </div>
    `;
    return;
  }

  const lang = i18n.getLang() || 'en';
  const hasCuratedList = hasLoadedTaxonomySet('category');
  grid.innerHTML = categories.map((cat, idx) => {
    const safeName = ui.escapeHTML(cat.name);
    // Translate category name if dictionary key exists in i18n
    const translatedName = i18n.t(cat.key) || safeName;
    const catHref = `/${lang}/category?name=${encodeURIComponent(cat.name)}`;
    const animationStyle = `style="animation-delay: calc(${idx % 16} * 20ms);"`;
    const isIndexable = hasCuratedList
      ? isIndexableTaxonomy('category', cat.name, lang)
      : !(lang !== 'en' && /^(english sub|english subtitle|jav english sub)$/i.test(cat.name));
    const cardInner = `
        <div class="category-icon-circle">
          <span class="category-icon-emoji">${cat.icon}</span>
        </div>
        <div class="category-info-box">
          <div class="category-browse-name" title="${translatedName}">${translatedName}</div>
        </div>
    `;

    if (!isIndexable) {
      return `
      <div role="link" tabindex="0" class="category-browse-card taxonomy-link-thin fadeInUp" data-nav-href="${catHref}" data-name="${encodeURIComponent(cat.name)}" ${animationStyle}>
        ${cardInner}
      </div>
    `;
    }

    return `
      <a href="${catHref}" class="category-browse-card fadeInUp" data-name="${encodeURIComponent(cat.name)}" ${animationStyle}>
        ${cardInner}
      </a>
    `;
  }).join('');
}

/**
 * Initialize the Categories browse page
 */
export async function init() {
  const mainApp = document.getElementById('app-content');
  if (!mainApp) return;

  await loadIndexableTaxonomies();

  const alphabet = ['ALL', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#'];

  const alphabetHtml = alphabet.map(letter => {
    return `<button class="az-letter-btn ${letter === 'ALL' ? 'active' : ''}" data-letter="${letter}">${letter}</button>`;
  }).join('');

  const ssrSnap = typeof window !== 'undefined' && typeof window.missavJGetSsrSnapshot === 'function'
    ? window.missavJGetSsrSnapshot()
    : null;
  const preservedEditorial = (ssrSnap && ssrSnap.editorialHtml)
    ? `<div id="ssr-preserved-editorial" class="ssr-preserved-editorial">${ssrSnap.editorialHtml}</div>`
    : '';

  mainApp.innerHTML = `
    <div class="taxonomy-browse-header">
      <div>
        <h1 style="font-size: var(--text-lg); font-weight: 800; margin-bottom: var(--space-1);">${i18n.t('categories_browse_title')}</h1>
        <p class="text-muted" style="font-size: var(--text-xs); font-weight: 500;">${i18n.t('categories_browse_desc')}</p>
      </div>
      
      <div class="taxonomy-search-wrapper">
        <input 
          type="text" 
          id="category-search-input" 
          class="taxonomy-search-input" 
          placeholder="${i18n.t('category_search_placeholder')}" 
          autocomplete="off"
          spellcheck="false"
        >
        <span class="taxonomy-search-icon">🔍</span>
      </div>
    </div>

    <!-- A-Z Alphabetical Index Filter Bar -->
    <div class="az-filter-container">
      <div class="az-filter-bar" id="az-filter-bar">
        ${alphabetHtml}
      </div>
    </div>
    
    <div class="actors-grid all-categories-grid" id="categories-grid"></div>
    ${preservedEditorial}
  `;

  // Render all categories initially
  renderCategoriesGrid(ALL_CATEGORIES);

  const searchInput = document.getElementById('category-search-input');
  const azBar = document.getElementById('az-filter-bar');
  let activeLetter = 'ALL';

  function setActiveLetter(letter) {
    activeLetter = letter;
    if (azBar) {
      const buttons = azBar.querySelectorAll('.az-letter-btn');
      buttons.forEach(btn => {
        if (btn.dataset.letter === letter) {
          btn.classList.add('active');
        } else {
          btn.classList.remove('active');
        }
      });
    }
  }

  // Alphabetical Filter Clicks
  if (azBar) {
    azBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.az-letter-btn');
      if (!btn) return;

      const letter = btn.dataset.letter;
      setActiveLetter(letter);

      // Clear search input since we are filtering by letter group
      if (searchInput) searchInput.value = '';

      if (letter === 'ALL') {
        renderCategoriesGrid(ALL_CATEGORIES);
      } else {
        const filtered = ALL_CATEGORIES.filter(cat => {
          const firstChar = cat.name.trim().charAt(0).toUpperCase();
          if (letter === '#') {
            return !/^[A-Z]$/.test(firstChar);
          } else {
            return firstChar === letter;
          }
        });
        renderCategoriesGrid(filtered);
      }
    });
  }

  // Instant local search filter
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const query = e.target.value.trim().toLowerCase();

      // Typing in the search resets the active A-Z filter to "ALL"
      setActiveLetter('ALL');

      if (!query) {
        renderCategoriesGrid(ALL_CATEGORIES);
        return;
      }

      const filtered = ALL_CATEGORIES.filter(cat => {
        const translated = i18n.t(cat.key) || cat.name;
        return cat.name.toLowerCase().includes(query) ||
               translated.toLowerCase().includes(query);
      });

      renderCategoriesGrid(filtered, e.target.value.trim());
    });
  }

  // Click delegation for category cards
  const grid = document.getElementById('categories-grid');
  if (grid) {
    grid.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const card = e.target.closest('.category-browse-card');
      if (card) {
        e.preventDefault();
        const categoryName = decodeURIComponent(card.dataset.name);
        window.missavJNavigate(`/category?name=${encodeURIComponent(categoryName)}`);
      }
    });
  }
}

export default { init };

