/**
 * MISSAV-J — UI State Helper (Secured & Optimized)
 * Mengelola elemen UI visual seperti loading skeleton, toast alert,
 * tema warna in-memory, serta tampilan error dan empty states yang aman dari XSS.
 */

// Builds responsive 16:9 card skeleton placeholders shared by page-level and grid-level loaders
function buildGridSkeletonMarkup(count) {
  return Array(count).fill(0).map(() => `
    <div class="video-card skeleton-card">
      <div class="skeleton skeleton-image"></div>
      <div class="card-info">
        <div class="skeleton skeleton-text" style="width:90%"></div>
        <div class="skeleton skeleton-text" style="width:65%"></div>
        <div class="skeleton skeleton-text" style="width:40%"></div>
      </div>
    </div>
  `).join('');
}

// Verified direct image CDN hosts that allow hotlink-free 200 OK browser loads
const DIRECT_THUMBNAIL_HOSTS = ['fourhoi.mrstcdn.store', 'd.surrit.com', 'mrstcdn.store', 'surrit.com'];

function normalizeThumbnailSource(url) {
  if (!url) return '';
  let finalUrl = String(url).trim();
  if (!finalUrl) return '';

  // Bypass proxy apijav lama jika ada (extract URL aslinya)
  if (finalUrl.includes('apijav.php?url=')) {
    try {
      const urlObj = new URL(finalUrl);
      const actualUrl = urlObj.searchParams.get('url');
      if (actualUrl && (actualUrl.startsWith('http') || actualUrl.startsWith('//'))) {
        finalUrl = actualUrl;
      }
    } catch (e) {}
  }

  // Normalisasi protocol-relative URL
  if (finalUrl.startsWith('//')) {
    finalUrl = `https:${finalUrl}`;
  }

  // Rewrite broken 2-level *.surrit.mrstcdn.store SSL host (HTTP 525) to working origin d.surrit.com
  try {
    const parsedImg = new URL(finalUrl);
    if (/^(?:[a-z0-9-]+\.)?surrit\.mrstcdn\.store$/i.test(parsedImg.hostname)) {
      parsedImg.hostname = 'd.surrit.com';
      finalUrl = parsedImg.toString();
    }
  } catch (e) {}

  return finalUrl;
}

// State Tema global (In-memory, tidak disimpan ke localStorage/sessionStorage)
let currentTheme = 'dark';

const ui = {
  /**
   * Mengamankan teks dari serangan XSS dengan melakukan encoding pada karakter HTML
   * @param {string} str - Teks input mentah dari API atau input user
   * @returns {string} Teks tersanitasi aman dimasukkan ke innerHTML
   */
  escapeHTML(str) {
    if (str === null || str === undefined) return '';
    if (typeof str !== 'string') return String(str);
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  /**
   * Mengubah URL thumbnail eksternal agar dimuat melalui Cloudflare Worker Proxy
   * (digunakan untuk crawler/OG/SEO dan fallback otomatis bila ISP memblokir CDN direct).
   * @param {string} url - URL thumbnail asli
   * @returns {string} URL proxy /img/... atau string kosong
   */
  getProxiedThumbnail(url) {
    const finalUrl = normalizeThumbnailSource(url);
    if (!finalUrl) return '';

    // Stable path keys avoid query-string cache fragmentation across cards and crawlers.
    const bytes = new TextEncoder().encode(finalUrl);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `/img/${encoded}.jpg`;
  },

  /**
   * Mengembalikan URL CDN direct untuk pengunjung manusia (menghemat ~60-80% Worker /img/ requests),
   * sementara domain yang membutuhkan proxy tetap diarahkan melalui /img/.
   * @param {string} url - URL thumbnail asli
   * @returns {string} URL direct https:// atau fallback /img/...
   */
  getDirectThumbnail(url) {
    const finalUrl = normalizeThumbnailSource(url);
    if (!finalUrl) return '';
    try {
      const parsed = new URL(finalUrl);
      if (parsed.protocol === 'https:' && DIRECT_THUMBNAIL_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`))) {
        return parsed.toString();
      }
    } catch (e) {}
    return this.getProxiedThumbnail(finalUrl);
  },

  /**
   * Fallback 2 tahap untuk thumbnail browser: Direct CDN -> Proxy /img/ (saat ISP block) -> SVG NO IMAGE.
   * @param {HTMLImageElement} imgEl
   * @param {string} fallbackSvg
   */
  handleThumbnailError(imgEl, fallbackSvg = '') {
    if (!imgEl) return;
    const proxySrc = imgEl.dataset?.proxySrc || imgEl.getAttribute?.('data-proxy-src') || '';
    const currentSrc = imgEl.getAttribute?.('src') || imgEl.src || '';
    if (proxySrc && imgEl.dataset?.fb !== '1' && currentSrc !== proxySrc) {
      if (imgEl.dataset) imgEl.dataset.fb = '1';
      imgEl.src = proxySrc;
      return;
    }
    imgEl.onerror = null;
    if (fallbackSvg) imgEl.src = fallbackSvg;
  },

  /**
   * Menampilkan skeleton loader dengan efek shimmer di area konten utama
   * @param {number} count - Jumlah kartu skeleton yang ingin dirender
   */
  showSkeletons(count = 8) {
    const mainApp = document.getElementById('app-content');
    if (!mainApp) return;

    mainApp.innerHTML = `
      <div class="video-grid" id="video-grid">
        ${buildGridSkeletonMarkup(count)}
      </div>
    `;
  },

  /**
   * Menyisipkan skeleton loader ke dalam elemen grid atau daftar sidebar tertentu.
   * @param {HTMLElement} element - Target element penampung
   * @param {number} count - Jumlah skeleton
   * @param {'row'|'grid'} [variant='row'] - 'grid' untuk kartu video 16:9, 'row' untuk sidebar watch
   */
  showSkeletonsInElement(element, count = 4, variant = 'row') {
    if (!element) return;
    if (variant === 'grid') {
      element.innerHTML = buildGridSkeletonMarkup(count);
      return;
    }
    element.innerHTML = Array(count).fill(0).map(() => `
      <div class="video-card skeleton-card-row">
        <div class="skeleton skeleton-image-row"></div>
        <div class="card-info-row">
          <div class="skeleton skeleton-text" style="width:85%"></div>
          <div class="skeleton skeleton-text" style="width:50%"></div>
        </div>
      </div>
    `).join('');
  },

  /**
   * Menampilkan pesan toast melayang di bagian bawah layar
   * @param {string} message - Pesan toast
   * @param {number} duration - Durasi tampil (ms)
   */
  showToast(message, duration = 3000) {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }

    // Cegah duplikasi: Jangan tambahkan toast jika pesan yang sama persis sedang tampil
    for (const child of container.children) {
      if (child.textContent === message) {
        return; // Toast dengan pesan ini sudah ada, abaikan
      }
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message; // textContent aman secara default
    container.appendChild(toast);

    // Animasi masuk
    setTimeout(() => toast.classList.add('show'), 50);

    // Animasi keluar & hapus
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 300);
    }, duration);
  },

  /**
   * Sinkronisasi tag meta[name="robots"] di browser agar status error/empty/tipis
   * konsisten dengan SSR untuk crawler (WRS).
   * @param {boolean} isNoindex - True untuk noindex, follow; false untuk index, follow
   */
  setRobotsMeta(isNoindex) {
    if (typeof document === 'undefined' || !document.head) return;
    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.name = 'robots';
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.content = isNoindex
      ? 'noindex, follow'
      : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
  },

  /**
   * Menampilkan halaman error dengan tombol "Coba Lagi" (Aman XSS)
   * @param {string} message - Deskripsi kesalahan
   * @param {HTMLElement} [container] - Container opsional
   * @param {Object} [options] - Opsi tambahan (`noindex: true` hanya untuk 404 permanen)
   */
  showError(message, container = null, { noindex = false } = {}) {
    if (noindex) {
      this.setRobotsMeta(true);
    }
    const target = container || document.getElementById('app-content');
    if (!target) return;

    const safeMessage = this.escapeHTML(message);
    const i18n = window.i18n;
    const maintTitle = i18n ? i18n.t('maintenance_title') : 'Server Maintenance';
    const maintDesc = i18n ? i18n.t('maintenance_desc') : 'We are currently upgrading our core video servers to provide you with a faster and better experience.<br>Please check back again in a few hours.';
    const maintBtn = i18n ? i18n.t('maintenance_btn') : 'Refresh Page';
    const maintAltBtn1 = i18n ? (i18n.t('maintenance_alt_btn_1') || 'Watch on Alternative 1') : 'Watch on Alternative 1';
    const maintAltBtn2 = i18n ? (i18n.t('maintenance_alt_btn_2') || 'Watch on Alternative 2') : 'Watch on Alternative 2';
    const maintAltBtn3 = i18n ? (i18n.t('maintenance_alt_btn_3') || 'Watch on Alternative 3') : 'Watch on Alternative 3';

    target.innerHTML = `
      <div class="empty-state" style="padding: 4rem 1rem; text-align: center;">
        <img src="/assets/logo_maintenance.webp" alt="Maintenance" style="max-width: 150px; margin-bottom: 1.5rem; opacity: 0.9;">
        <h3 style="margin-bottom: 0.5rem; font-size: 1.5rem; font-weight: 600;">${maintTitle}</h3>
        <p style="color: var(--text-muted); margin-bottom: 2rem; font-size: 0.95rem; line-height: 1.6; max-width: 500px; margin-left: auto; margin-right: auto;">
          ${maintDesc}
        </p>
        <div style="display: flex; flex-direction: column; gap: 0.85rem; align-items: center; width: 100%; max-width: 600px; margin: 0 auto;">
          <button id="error-retry-btn" class="btn-primary" style="padding: 0.75rem 2rem; border-radius: 8px; background: var(--accent); color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 500; letter-spacing: 0.5px; transition: opacity 0.2s;">🔄 ${maintBtn}</button>
          <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; justify-content: center; width: 100%; margin-top: 0.5rem;">
            <a href="https://nicevx.com/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #10b981; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(16, 185, 129, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn1}</a>
            <a href="https://www.lusthub.web.id/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #059669; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(5, 150, 105, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn2}</a>
            <a href="https://www.lusthub.my.id/" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 0.75rem 1.25rem; border-radius: 8px; background: #047857; color: white; border: none; cursor: pointer; font-size: 0.95rem; font-weight: 600; text-decoration: none; box-shadow: 0 4px 6px -1px rgba(4, 120, 87, 0.4); transition: transform 0.2s, background 0.2s;">🎥 ${maintAltBtn3}</a>
          </div>
        </div>
      </div>
    `;

    const retryBtn = document.getElementById('error-retry-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        window.location.reload();
      });
    }
  },

  /**
   * Menampilkan halaman kosong jika pencarian tidak ditemukan (Aman XSS)
   * @param {string} query - Kata kunci pencarian yang gagal
   * @param {HTMLElement} [container] - Container opsional
   */
  showEmpty(query, container = null) {
    this.setRobotsMeta(true);
    const target = container || document.getElementById('app-content');
    if (!target) return;

    const safeQuery = this.escapeHTML(query);
    const i18n = window.i18n;
    const titleText = i18n ? i18n.t('no_results_for', { query: safeQuery }) : `Tidak ada hasil untuk "${safeQuery}"`;
    const descText = i18n ? i18n.t('no_results_desc') : 'Coba kata kunci yang berbeda, periksa ejaan, atau hapus filter aktif.';
    const btnText = i18n ? i18n.t('empty_clear_btn') : 'Kembali ke Beranda';

    target.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <h3>${titleText}</h3>
        <p>${descText}</p>
        <button id="empty-clear-btn" class="btn-primary">${btnText}</button>
      </div>
    `;

    const clearBtn = document.getElementById('empty-clear-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        window.missavJNavigate('/');
      });
    }
  },

  /**
   * Inisialisasi tema in-memory pertama kali (Dark theme default)
   */
  initTheme() {
    document.documentElement.setAttribute('data-theme', currentTheme);
    this.updateThemeButtonIcon();
  },

  /**
   * Toggle tema (Dark <=> Light)
   */
  toggleTheme() {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', currentTheme);
    this.updateThemeButtonIcon();
    this.showToast(`Beralih ke Mode ${currentTheme === 'dark' ? 'Gelap' : 'Terang'}`);
  },

  /**
   * Mengubah ikon tombol tema sesuai tema aktif saat ini
   */
  updateThemeButtonIcon() {
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (!themeBtn) return;

    if (currentTheme === 'dark') {
      themeBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="5"></circle>
          <line x1="12" y1="1" x2="12" y2="3"></line>
          <line x1="12" y1="21" x2="12" y2="23"></line>
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
          <line x1="1" y1="12" x2="3" y2="12"></line>
          <line x1="21" y1="12" x2="23" y2="12"></line>
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
        </svg>
      `;
      themeBtn.setAttribute('title', 'Ganti ke Mode Terang');
    } else {
      themeBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>
      `;
      themeBtn.setAttribute('title', 'Ganti ke Mode Gelap');
    }
  },

  /**
   * Render dynamic breadcrumbs based on the current path and active language
   */
  renderBreadcrumbs(routePath, title = '') {
    const breadcrumbNav = document.getElementById('breadcrumb-nav');
    if (!breadcrumbNav) return;

    const cleanRoute = String(routePath || '/').split('?')[0].replace(/\/+$/, '') || '/';
    if (cleanRoute === '/' || cleanRoute === '') {
      breadcrumbNav.classList.add('hidden');
      breadcrumbNav.innerHTML = '';
      return;
    }

    const activeLang = (typeof window !== 'undefined' && window.i18n?.getLang)
      ? window.i18n.getLang()
      : 'en';
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
    const nameParam = (params.get('name') || params.get('q') || '').trim();
    const tLabel = (key, fallback) => (typeof window !== 'undefined' && window.i18n?.t ? (window.i18n.t(key) || fallback) : fallback);

    const items = [{ label: tLabel('nav_home', 'Home'), href: `/${activeLang}/` }];

    if (cleanRoute === '/actor' && nameParam) {
      items.push({ label: tLabel('nav_all_actors', 'All Actors'), href: `/${activeLang}/actors` });
      items.push({ label: nameParam, href: null });
    } else if (cleanRoute === '/studio' && nameParam) {
      items.push({ label: tLabel('nav_studios', 'Popular Studios'), href: `/${activeLang}/studios` });
      items.push({ label: nameParam, href: null });
    } else if ((cleanRoute === '/category' || cleanRoute === '/tag') && nameParam) {
      items.push({ label: tLabel('nav_all_categories', 'All Categories'), href: `/${activeLang}/categories` });
      items.push({ label: nameParam, href: null });
    } else if (cleanRoute === '/watch') {
      // Preserve Edge SSR breadcrumb hierarchy (Home -> Primary Category -> Video) if already hydrated for this URL
      if (breadcrumbNav.getAttribute('data-ssr-path') === window.location.pathname && breadcrumbNav.querySelector('.breadcrumb-list')) {
        breadcrumbNav.classList.remove('hidden');
        return;
      }
      const shortTitle = String(title || 'Video').replace(/\s*[|\u2014-]\s*MISSAV-J.*$/i, '').trim() || 'Video';
      items.push({ label: tLabel('nav_trending', 'Trending'), href: `/${activeLang}/trending` });
      items.push({ label: shortTitle, href: null });
    } else {
      const routeLabels = {
        '/trending': tLabel('nav_trending', 'Trending'),
        '/recent': tLabel('nav_recent', 'Recent'),
        '/actors': tLabel('nav_all_actors', 'All Actors'),
        '/popular-actors': tLabel('nav_actors', 'Popular Actors'),
        '/categories': tLabel('nav_all_categories', 'All Categories'),
        '/studios': tLabel('nav_studios', 'Popular Studios'),
        '/search': nameParam ? `Search: ${nameParam}` : 'Search',
        '/history': tLabel('nav_history', 'Session History'),
        '/watch-later': tLabel('nav_watch_later', 'Watch Later'),
        '/dmca': 'DMCA Policy',
        '/2257': '18 U.S.C. 2257',
        '/privacy-policy': 'Privacy Policy',
        '/terms': 'Terms of Service',
        '/contact': 'Contact Us'
      };
      items.push({ label: routeLabels[cleanRoute] || String(title || cleanRoute.slice(1)), href: null });
    }

    const listItemsHtml = items.map((item, idx) => {
      const isLast = idx === items.length - 1 || !item.href;
      if (isLast) {
        return `<li><span aria-current="page">${this.escapeHTML(item.label)}</span></li>`;
      }
      return `<li><a href="${this.escapeHTML(item.href)}">${this.escapeHTML(item.label)}</a></li>`;
    }).join('');

    breadcrumbNav.innerHTML = `<ol class="breadcrumb-list">${listItemsHtml}</ol>`;
    breadcrumbNav.classList.remove('hidden');
  }
};

if (typeof window !== 'undefined') {
  window.__missavThumbErr = (imgEl, fallbackSvg) => ui.handleThumbnailError(imgEl, fallbackSvg);
}

export default ui;
