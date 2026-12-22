import {
  getState,
  subscribe,
  setBrandDistributor,
  addLog,
  resolveLog,
  reopenLog,
  deleteLog,
  getStorageSizeKB,
  exportBackup,
  importBackup,
  resetAll
} from './store.js';

import {
  loadCatalog,
  getBrandById,
  getCategoryById,
  getSubCategoryById,
  getProductById,
  getDistributorsWithCounts,
  getCategories,
  getSubCategories,
  getBrandsInSubCategory,
  getProductsByBrand,
  searchItems,
  getAllBrands
} from './catalog.js';

import { compressImageFile, analyzeProductPhoto } from './media.js';
import { formatShortDate, formatWhatsAppReturnList, copyTextToClipboard } from './whatsapp.js';

// ---------- UI State ----------
const ui = {
  activeTab: 'log', // 'log' | 'returns' | 'history'
  distributorFilter: 'ALL',
  categoryId: null,
  subCategoryId: null,
  brandId: null,
  searchQuery: '',
  historyFilter: 'all', // 'all' | 'returned' | 'replaced'
  pendingPhotoDataUrl: null,

  // Active sheet context
  openSheet: null,
  pendingDistributorBrandId: null,
  afterDistributorCallback: null,
  logProductId: null,
  logType: 'expiry', // 'expiry' | 'damaged'
  logPhotoDataUrl: null
};

// ---------- Helpers ----------
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCategoryIconSvg(iconName) {
  switch (iconName) {
    case 'cup':
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" y1="2" x2="6" y2="4"></line><line x1="10" y1="2" x2="10" y2="4"></line><line x1="14" y1="2" x2="14" y2="4"></line></svg>`;
    case 'cookie':
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"></path><path d="M8.5 8.5v.01"></path><path d="M16 15.5v.01"></path><path d="M12 12v.01"></path><path d="M11 17v.01"></path><path d="M7 14v.01"></path></svg>`;
    case 'milk':
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8"></path><path d="M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2"></path><path d="M7 15a6.472 6.472 0 0 1 5 0 6.47 6.47 0 0 0 5 0"></path></svg>`;
    case 'can':
    default:
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14a9 3 0 0 0 18 0V5"></path><path d="M3 12a9 3 0 0 0 18 0"></path></svg>`;
  }
}

function chevronSvg() {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
}

function trashSvg() {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`;
}

function getDaysUntil(isoDate) {
  if (!isoDate) return null;
  const target = new Date(isoDate + 'T00:00:00');
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ', ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function getMonogram(name) {
  return (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// ---------- Sheet Management ----------
function openSheet(sheetId) {
  closeAllSheets();
  ui.openSheet = sheetId;
  document.getElementById('sheetBackdrop').classList.remove('hidden');
  document.getElementById(sheetId).classList.remove('hidden');
}

function closeAllSheets() {
  ui.openSheet = null;
  document.getElementById('sheetBackdrop').classList.add('hidden');
  document.querySelectorAll('.bottom-sheet').forEach((s) => s.classList.add('hidden'));
}

// ---------- Rendering: Badges & Tabs ----------
function updatePendingBadge() {
  const pending = getState().logs.filter((l) => l.status === 'pending').length;
  const badge = document.getElementById('pendingBadge');
  if (pending > 0) {
    badge.textContent = pending > 99 ? '99+' : String(pending);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function switchTab(tab) {
  ui.activeTab = tab;
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    const isActive = btn.dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  document.getElementById('viewLog').classList.toggle('active', tab === 'log');
  document.getElementById('viewReturns').classList.toggle('active', tab === 'returns');
  document.getElementById('viewHistory').classList.toggle('active', tab === 'history');

  document.getElementById('appMain').scrollTop = 0;

  if (tab === 'log') renderLogView();
  if (tab === 'returns') renderReturnsView();
  if (tab === 'history') renderHistoryView();
}

// ---------- Rendering: Log View (Search + Drill-Down) ----------
function renderDistributorChips() {
  const container = document.getElementById('distributorChips');
  const dists = getDistributorsWithCounts();

  container.innerHTML = dists.map((d) => {
    const isActive = ui.distributorFilter === d.name;
    return `
      <button type="button" class="chip ${isActive ? 'active' : ''}" data-dist-filter="${esc(d.name)}">
        ${esc(d.label)}<span class="chip-count">${d.brandCount}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('[data-dist-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.distributorFilter = btn.dataset.distFilter;
      ui.categoryId = null;
      ui.subCategoryId = null;
      ui.brandId = null;
      renderLogView();
    });
  });
}

function renderPendingPhotoBanner() {
  const banner = document.getElementById('pendingPhotoBanner');
  if (ui.pendingPhotoDataUrl) {
    document.getElementById('pendingPhotoThumb').src = ui.pendingPhotoDataUrl;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function renderBreadcrumb() {
  const bar = document.getElementById('breadcrumbBar');
  const trailEl = document.getElementById('breadcrumbTrail');

  if (ui.searchQuery.trim() || !ui.categoryId) {
    bar.classList.add('hidden');
    return;
  }

  const parts = [];
  const cat = getCategoryById(ui.categoryId);
  const sub = ui.subCategoryId ? getSubCategoryById(ui.subCategoryId) : null;
  const brand = ui.brandId ? getBrandById(ui.brandId) : null;

  if (cat) parts.push(sub ? esc(cat.name) : `<strong>${esc(cat.name)}</strong>`);
  if (sub) parts.push(brand ? esc(sub.name) : `<strong>${esc(sub.name)}</strong>`);
  if (brand) parts.push(`<strong>${esc(brand.name)}</strong>`);

  trailEl.innerHTML = parts.join(' &rsaquo; ');
  bar.classList.remove('hidden');
}

function renderLogView() {
  renderPendingPhotoBanner();
  renderDistributorChips();
  renderBreadcrumb();

  const list = document.getElementById('catalogList');
  const query = ui.searchQuery.trim();

  // Mode A: Quick Search Results
  if (query) {
    const matches = searchItems(query, ui.distributorFilter);
    if (!matches.length) {
      list.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          </div>
          <h3>No matching products</h3>
          <p>Try another brand, flavor, or switch distributor filter to "All Categories".</p>
        </div>
      `;
      return;
    }

    list.innerHTML = `
      <div class="section-heading">
        <span>Search Results (${matches.length})</span>
      </div>
      ${matches.map((p) => renderProductRowHtml(p)).join('')}
    `;
    bindProductRows(list);
    return;
  }

  // Mode B: Step-by-Step Drill-Down
  // Level 4: Brand -> Flavors / Sizes
  if (ui.brandId) {
    const brand = getBrandById(ui.brandId);
    const products = getProductsByBrand(ui.brandId, ui.subCategoryId);
    const isUnassigned = brand.distributor === 'Unassigned';

    list.innerHTML = `
      <div class="section-heading">
        <span>${esc(brand.name)} &middot; ${products.length} item${products.length === 1 ? '' : 's'}</span>
        <button type="button" class="pill ${isUnassigned ? 'pill-unassigned' : 'pill-assigned'}" id="btnEditBrandDist" style="border:none;cursor:pointer;">
          ${esc(brand.distributor)}
        </button>
      </div>
      ${products.map((p) => renderProductRowHtml(p, true)).join('')}
    `;

    document.getElementById('btnEditBrandDist')?.addEventListener('click', () => {
      openDistributorPrompt(brand.id, () => renderLogView());
    });
    bindProductRows(list);
    return;
  }

  // Level 3: Sub-Category -> Brands
  if (ui.subCategoryId) {
    const brands = getBrandsInSubCategory(ui.subCategoryId, ui.distributorFilter);
    list.innerHTML = `
      <div class="section-heading"><span>Choose Brand (${brands.length})</span></div>
      ${brands.map((b) => {
        const isUnassigned = b.distributor === 'Unassigned';
        return `
          <button type="button" class="list-card" data-brand-id="${esc(b.id)}">
            <div class="list-card-left">
              <div class="brand-monogram">${esc(getMonogram(b.name))}</div>
              <div class="card-body">
                <div class="card-title">${esc(b.name)}</div>
                <div class="card-sub">
                  <span class="pill ${isUnassigned ? 'pill-unassigned' : 'pill-assigned'}">${esc(b.distributor)}</span>
                </div>
              </div>
            </div>
            <div class="card-right">
              <span>${b.productCount}</span>
              ${chevronSvg()}
            </div>
          </button>
        `;
      }).join('')}
    `;

    list.querySelectorAll('[data-brand-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        handleBrandSelected(btn.dataset.brandId);
      });
    });
    return;
  }

  // Level 2: Category -> Sub-Categories
  if (ui.categoryId) {
    const subs = getSubCategories(ui.categoryId, ui.distributorFilter);
    list.innerHTML = `
      <div class="section-heading"><span>Choose Sub-Category</span></div>
      ${subs.map((s) => `
        <button type="button" class="list-card" data-sub-id="${esc(s.id)}">
          <div class="list-card-left">
            <div class="card-body">
              <div class="card-title">${esc(s.name)}</div>
              <div class="card-sub">${s.brandCount} brand${s.brandCount === 1 ? '' : 's'} &middot; ${s.productCount} items</div>
            </div>
          </div>
          <div class="card-right">${chevronSvg()}</div>
        </button>
      `).join('')}
    `;

    list.querySelectorAll('[data-sub-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.subCategoryId = btn.dataset.subId;
        renderLogView();
      });
    });
    return;
  }

  // Level 1: Main Categories Grid
  const cats = getCategories(ui.distributorFilter);
  if (!cats.length) {
    list.innerHTML = `
      <div class="empty-state">
        <h3>No products for this distributor</h3>
        <p>Select "All Categories" or assign more brands to this distributor.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = `
    <div class="section-heading"><span>Browse Categories</span></div>
    <div class="category-grid">
      ${cats.map((c) => `
        <button type="button" class="cat-tile" data-cat-id="${esc(c.id)}">
          <div class="cat-icon">${getCategoryIconSvg(c.icon)}</div>
          <div>
            <div class="cat-tile-title">${esc(c.name)}</div>
            <div class="cat-tile-meta">${c.subCategoryCount} sub &middot; ${c.productCount} SKUs</div>
          </div>
        </button>
      `).join('')}
    </div>
  `;

  list.querySelectorAll('[data-cat-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.categoryId = btn.dataset.catId;
      renderLogView();
    });
  });
}

function renderProductRowHtml(p, compact = false) {
  const isUnassigned = p.distributor === 'Unassigned';
  return `
    <button type="button" class="list-card" data-product-id="${esc(p.id)}">
      <div class="list-card-left">
        <div class="card-body">
          <div class="card-title">${esc(p.name)}</div>
          <div class="card-sub">
            <span>${esc(p.variant)}</span>
            ${!compact ? `<span class="pill ${isUnassigned ? 'pill-unassigned' : 'pill-assigned'}">${esc(p.distributor)}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="card-right">
        <span class="pill pill-neutral">Log</span>
      </div>
    </button>
  `;
}

function bindProductRows(container) {
  container.querySelectorAll('[data-product-id]').forEach((btn) => {
    btn.addEventListener('click', () => handleProductSelected(btn.dataset.productId));
  });
}

// ---------- Learn-Once Distributor Mapping ----------
function handleBrandSelected(brandId) {
  const brand = getBrandById(brandId);
  if (!brand) return;

  if (brand.distributor === 'Unassigned') {
    openDistributorPrompt(brandId, () => {
      ui.brandId = brandId;
      renderLogView();
    });
  } else {
    ui.brandId = brandId;
    renderLogView();
  }
}

function handleProductSelected(productId) {
  const product = getProductById(productId);
  if (!product) return;

  if (product.distributor === 'Unassigned') {
    openDistributorPrompt(product.brandId, () => {
      openLogSheet(productId);
    });
  } else {
    openLogSheet(productId);
  }
}

function openDistributorPrompt(brandId, onDone) {
  const brand = getBrandById(brandId);
  if (!brand) return;

  ui.pendingDistributorBrandId = brandId;
  ui.afterDistributorCallback = onDone || null;

  document.getElementById('distSheetTitle').textContent = `Who distributes ${brand.name}?`;
  document.getElementById('distSheetSubtitle').textContent =
    brand.distributor === 'Unassigned'
      ? `Ask once — we'll remember this for all ${brand.name} products.`
      : `Currently assigned to: ${brand.distributor}`;

  const input = document.getElementById('newDistributorInput');
  input.value = brand.distributor === 'Unassigned' ? '' : brand.distributor;

  const saved = getState().distributors;
  const existingSection = document.getElementById('existingDistSection');
  const chipsContainer = document.getElementById('savedDistChips');

  if (saved.length > 0) {
    existingSection.classList.remove('hidden');
    chipsContainer.innerHTML = saved.map((name) => `
      <button type="button" class="chip" data-pick-dist="${esc(name)}">${esc(name)}</button>
    `).join('');
    chipsContainer.querySelectorAll('[data-pick-dist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        input.value = btn.dataset.pickDist;
        saveDistributorChoice(btn.dataset.pickDist);
      });
    });
  } else {
    existingSection.classList.add('hidden');
  }

  openSheet('distributorSheet');
  setTimeout(() => input.focus(), 180);
}

function saveDistributorChoice(rawName) {
  const name = rawName.trim();
  if (!name) {
    showToast('Please enter or pick a distributor name.');
    return;
  }
  const brand = getBrandById(ui.pendingDistributorBrandId);
  const res = setBrandDistributor(ui.pendingDistributorBrandId, name);
  if (!res.ok) {
    showToast(res.error || 'Could not save distributor.');
    return;
  }

  const cb = ui.afterDistributorCallback;
  ui.afterDistributorCallback = null;
  closeAllSheets();
  showToast(`${brand?.name || 'Brand'} → ${name}`);
  if (typeof cb === 'function') cb();
}

// ---------- Dual Logging Sheet ----------
function openLogSheet(productId) {
  const product = getProductById(productId);
  if (!product) return;

  ui.logProductId = productId;
  ui.logType = 'expiry';
  ui.logPhotoDataUrl = ui.pendingPhotoDataUrl || null;

  document.getElementById('logSheetTitle').textContent = product.name;
  document.getElementById('logSheetMeta').textContent = `${product.brandName} · ${product.variant}`;

  const distBtn = document.getElementById('btnChangeLogDistributor');
  distBtn.textContent = `Distributor: ${product.distributor}`;
  distBtn.onclick = () => {
    openDistributorPrompt(product.brandId, () => openLogSheet(productId));
  };

  // Reset fields
  document.getElementById('expiryDateInput').value = addDaysIso(7);
  document.getElementById('expiryQtyInput').value = '1';
  document.getElementById('expiryUnitSelect').value = 'pcs';
  document.getElementById('damagedQtyInput').value = '1';
  document.getElementById('packSizeInput').value = product.defaultPackSize ? String(product.defaultPackSize) : '';
  document.getElementById('logNoteInput').value = '';

  setLogType('expiry');
  renderLogPhotoPreview();
  openSheet('logSheet');
}

function setLogType(type) {
  ui.logType = type;
  document.getElementById('segExpiry').classList.toggle('active', type === 'expiry');
  document.getElementById('segDamaged').classList.toggle('active', type === 'damaged');
  document.getElementById('expiryFields').classList.toggle('hidden', type !== 'expiry');
  document.getElementById('damagedFields').classList.toggle('hidden', type !== 'damaged');
}

function renderLogPhotoPreview() {
  const wrap = document.getElementById('logPhotoPreviewWrap');
  const label = document.getElementById('btnLogAttachPhotoLabel');
  if (ui.logPhotoDataUrl) {
    document.getElementById('logPhotoPreview').src = ui.logPhotoDataUrl;
    wrap.classList.remove('hidden');
    label.textContent = 'Change Photo';
  } else {
    wrap.classList.add('hidden');
    label.textContent = 'Attach Photo';
  }
}

// ---------- Rendering: Manager Return Queue ----------
function renderReturnsView() {
  const pending = getState().logs.filter((l) => l.status === 'pending');
  const expiryCount = pending.filter((l) => l.type === 'expiry').length;
  const damagedCount = pending.filter((l) => l.type === 'damaged').length;

  const grouped = new Map();
  for (const item of pending) {
    const key = item.distributor || 'Unassigned';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }

  // Sort distributors alphabetically, putting Unassigned at the end
  const distNames = Array.from(grouped.keys()).sort((a, b) => {
    if (a === 'Unassigned') return 1;
    if (b === 'Unassigned') return -1;
    return a.localeCompare(b);
  });

  const summary = document.getElementById('returnsSummary');
  summary.innerHTML = `
    <div class="summary-box">
      <div class="summary-value">${pending.length}</div>
      <div class="summary-label">Pending</div>
    </div>
    <div class="summary-box">
      <div class="summary-value warn">${expiryCount}</div>
      <div class="summary-label">Near Expiry</div>
    </div>
    <div class="summary-box">
      <div class="summary-value danger">${damagedCount}</div>
      <div class="summary-label">Damaged</div>
    </div>
  `;

  const container = document.getElementById('returnsList');
  if (!pending.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </div>
        <h3>Return queue is clear</h3>
        <p>Log near-expiry or damaged items from the <strong>Log</strong> tab to group them by distributor here.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = distNames.map((distName) => {
    const items = grouped.get(distName);
    const eCount = items.filter((i) => i.type === 'expiry').length;
    const dCount = items.filter((i) => i.type === 'damaged').length;
    const isUnassigned = distName === 'Unassigned';

    return `
      <article class="dist-group-card">
        <div class="dist-group-header">
          <div class="dist-group-top">
            <div>
              <h3 class="dist-group-name">${esc(distName)}</h3>
              <div class="dist-group-stats">
                ${items.length} pending &middot; ${eCount} expiry &middot; ${dCount} damaged
              </div>
            </div>
            ${isUnassigned ? `<span class="pill pill-unassigned">Assign brands</span>` : ''}
          </div>
          <button type="button" class="wa-btn" data-copy-wa="${esc(distName)}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            Copy for WhatsApp (${items.length})
          </button>
        </div>
        <div>
          ${items.map((item) => renderReturnItemHtml(item)).join('')}
        </div>
      </article>
    `;
  }).join('');

  // Bind WhatsApp Copy
  container.querySelectorAll('[data-copy-wa]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const distName = btn.dataset.copyWa;
      const items = grouped.get(distName) || [];
      const text = formatWhatsAppReturnList(distName, items);
      const ok = await copyTextToClipboard(text);
      showToast(ok ? `Copied ${distName} list for WhatsApp` : 'Could not copy automatically');
    });
  });

  // Bind Resolve & Delete buttons
  container.querySelectorAll('[data-resolve-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { resolveId, resolution } = btn.dataset;
      resolveLog(resolveId, resolution);
      showToast(resolution === 'returned' ? 'Marked as Returned / Refunded' : 'Marked as Replaced');
    });
  });

  container.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteLog(btn.dataset.deleteId);
      showToast('Entry removed');
    });
  });

  container.querySelectorAll('[data-assign-brand]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDistributorPrompt(btn.dataset.assignBrand, () => renderReturnsView());
    });
  });

  container.querySelectorAll('[data-view-photo]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.viewPhoto, img.dataset.photoTitle));
  });
}

function renderReturnItemHtml(item) {
  let badgeHtml = '';
  if (item.type === 'expiry') {
    const days = getDaysUntil(item.expiryDate);
    if (days !== null && days < 0) {
      badgeHtml = `<span class="pill pill-danger">Expired (${formatShortDate(item.expiryDate)})</span>`;
    } else if (days !== null && days <= 7) {
      badgeHtml = `<span class="pill pill-danger">Exp in ${days}d &middot; ${formatShortDate(item.expiryDate)}</span>`;
    } else {
      badgeHtml = `<span class="pill pill-warning">Exp ${formatShortDate(item.expiryDate)}</span>`;
    }
    badgeHtml += `<span class="pill pill-neutral">${item.quantity} ${esc(item.unit)}</span>`;
  } else {
    const packText = item.packSize ? ` in pack of ${item.packSize}` : '';
    badgeHtml = `<span class="pill pill-danger">Damaged: ${item.damagedCount}${esc(packText)}</span>`;
  }

  return `
    <div class="return-item">
      <div class="return-item-main">
        ${item.photoDataUrl ? `<img src="${item.photoDataUrl}" alt="Proof" class="return-thumb" data-view-photo="${item.photoDataUrl}" data-photo-title="${esc(item.productName)}">` : ''}
        <div class="return-item-info">
          <div class="return-item-title">${esc(item.productName)}</div>
          <div class="return-item-variant">${esc(item.variantLabel)}</div>
          <div class="return-item-meta">
            ${badgeHtml}
            ${item.distributor === 'Unassigned' ? `<button type="button" class="pill pill-unassigned" style="border:none;cursor:pointer;" data-assign-brand="${esc(item.brandId)}">Assign distributor</button>` : ''}
          </div>
        </div>
      </div>
      ${item.note ? `<div class="return-item-note">${esc(item.note)}</div>` : ''}
      <div class="return-item-actions">
        <button type="button" class="action-btn primary" data-resolve-id="${esc(item.id)}" data-resolution="returned">Returned / Refunded</button>
        <button type="button" class="action-btn subtle" data-resolve-id="${esc(item.id)}" data-resolution="replaced">Replaced</button>
        <button type="button" class="action-btn icon-only" data-delete-id="${esc(item.id)}" aria-label="Delete entry">${trashSvg()}</button>
      </div>
    </div>
  `;
}

// ---------- Rendering: History View ----------
function renderHistoryView() {
  const allResolved = getState().logs
    .filter((l) => l.status !== 'pending')
    .sort((a, b) => new Date(b.resolvedAt || b.createdAt) - new Date(a.resolvedAt || a.createdAt));

  const filtered = ui.historyFilter === 'all'
    ? allResolved
    : allResolved.filter((l) => l.status === ui.historyFilter);

  const container = document.getElementById('historyList');
  if (!filtered.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
        </div>
        <h3>No resolved items yet</h3>
        <p>Items marked as <strong>Returned / Refunded</strong> or <strong>Replaced</strong> appear here.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map((item) => {
    const statusLabel = item.status === 'returned' ? 'Returned / Refunded' : 'Replaced';
    const detail = item.type === 'expiry'
      ? `${item.quantity} ${item.unit} · Exp ${formatShortDate(item.expiryDate)}`
      : `${item.damagedCount} broken unit(s)${item.packSize ? ` in pack of ${item.packSize}` : ''}`;

    return `
      <article class="history-card">
        <div class="return-item-main">
          ${item.photoDataUrl ? `<img src="${item.photoDataUrl}" alt="Proof" class="return-thumb" data-view-photo="${item.photoDataUrl}" data-photo-title="${esc(item.productName)}">` : ''}
          <div class="return-item-info">
            <div class="return-item-title">${esc(item.productName)}</div>
            <div class="return-item-variant">${esc(item.variantLabel)} &middot; ${esc(item.distributor)}</div>
            <div class="return-item-meta">
              <span class="pill pill-assigned">${statusLabel}</span>
              <span class="pill pill-neutral">${esc(detail)}</span>
            </div>
          </div>
        </div>
        ${item.note ? `<div class="return-item-note">${esc(item.note)}</div>` : ''}
        <div class="history-card-footer">
          <span>Resolved ${formatDateTime(item.resolvedAt)}</span>
          <button type="button" class="text-btn" style="color:var(--primary);" data-reopen-id="${esc(item.id)}">Move back</button>
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-reopen-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      reopenLog(btn.dataset.reopenId);
      showToast('Moved back to Return Queue');
    });
  });

  container.querySelectorAll('[data-view-photo]').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.dataset.viewPhoto, img.dataset.photoTitle));
  });
}

function openLightbox(src, title) {
  document.getElementById('photoSheetTitle').textContent = title || 'Proof Photo';
  document.getElementById('lightboxImage').src = src;
  openSheet('photoSheet');
}

// ---------- Settings & Backup ----------
function openSettingsSheet() {
  const { logs, brandDistributors } = getState();
  const mappedCount = Object.keys(brandDistributors).length;
  const kb = getStorageSizeKB();

  document.getElementById('storageStats').innerHTML = `
    <span><strong>${logs.length}</strong> logs</span>
    <span><strong>${mappedCount}</strong> brands mapped</span>
    <span><strong>${kb} KB</strong> used</span>
  `;

  const mappingsEl = document.getElementById('mappingsList');
  const assignedBrands = getAllBrands().filter((b) => b.distributor !== 'Unassigned');

  if (!assignedBrands.length) {
    mappingsEl.innerHTML = `<p class="field-hint">No distributors assigned yet. Select any brand while logging to save it once.</p>`;
  } else {
    mappingsEl.innerHTML = assignedBrands.map((b) => `
      <div class="mapping-row">
        <div class="mapping-row-info">
          <strong>${esc(b.name)}</strong>
          <span>${esc(b.distributor)}</span>
        </div>
        <button type="button" class="text-btn" style="color:var(--primary);" data-edit-map="${esc(b.id)}">Edit</button>
      </div>
    `).join('');

    mappingsEl.querySelectorAll('[data-edit-map]').forEach((btn) => {
      btn.addEventListener('click', () => openDistributorPrompt(btn.dataset.editMap, () => openSettingsSheet()));
    });
  }

  openSheet('settingsSheet');
}

// ---------- Event Wiring ----------
function wireEvents() {
  // Bottom nav tabs
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Search input
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('btnClearSearch');
  searchInput.addEventListener('input', () => {
    ui.searchQuery = searchInput.value;
    clearBtn.classList.toggle('hidden', !ui.searchQuery);
    renderLogView();
  });
  clearBtn.addEventListener('click', () => {
    ui.searchQuery = '';
    searchInput.value = '';
    clearBtn.classList.add('hidden');
    renderLogView();
    searchInput.focus();
  });

  // Drill-down Back button
  document.getElementById('btnDrillBack').addEventListener('click', () => {
    if (ui.brandId) ui.brandId = null;
    else if (ui.subCategoryId) ui.subCategoryId = null;
    else if (ui.categoryId) ui.categoryId = null;
    renderLogView();
  });

  // Snap Photo (top toolbar)
  const photoInput = document.getElementById('photoFileInput');
  document.getElementById('btnSnapPhoto').addEventListener('click', () => photoInput.click());
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0];
    photoInput.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      ui.pendingPhotoDataUrl = compressed.dataUrl;
      await analyzeProductPhoto(compressed); // Vision AI integration hook
      renderPendingPhotoBanner();
      showToast('Proof photo ready — select a product to attach');
    } catch (err) {
      showToast(err.message || 'Could not process photo');
    }
  });
  document.getElementById('btnClearPendingPhoto').addEventListener('click', () => {
    ui.pendingPhotoDataUrl = null;
    renderPendingPhotoBanner();
  });

  // Close sheet triggers
  document.getElementById('sheetBackdrop').addEventListener('click', closeAllSheets);
  document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', closeAllSheets);
  });

  // Distributor form
  document.getElementById('distributorForm').addEventListener('submit', (e) => {
    e.preventDefault();
    saveDistributorChoice(document.getElementById('newDistributorInput').value);
  });
  document.getElementById('btnSkipDistributor').addEventListener('click', () => {
    const cb = ui.afterDistributorCallback;
    ui.afterDistributorCallback = null;
    closeAllSheets();
    if (typeof cb === 'function') cb();
  });

  // Log form segmented control
  document.getElementById('segExpiry').addEventListener('click', () => setLogType('expiry'));
  document.getElementById('segDamaged').addEventListener('click', () => setLogType('damaged'));

  // Quick date chips
  document.querySelectorAll('[data-add-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('expiryDateInput').value = addDaysIso(Number(btn.dataset.addDays));
    });
  });

  // Quantity steppers
  document.querySelectorAll('.step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.stepTarget);
      const next = Math.max(1, (parseInt(target.value, 10) || 1) + Number(btn.dataset.step));
      target.value = String(next);
    });
  });

  // Log sheet photo attachment
  const logPhotoInput = document.getElementById('logPhotoFileInput');
  document.getElementById('btnLogAttachPhoto').addEventListener('click', () => logPhotoInput.click());
  logPhotoInput.addEventListener('change', async () => {
    const file = logPhotoInput.files?.[0];
    logPhotoInput.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      ui.logPhotoDataUrl = compressed.dataUrl;
      renderLogPhotoPreview();
    } catch (err) {
      showToast(err.message || 'Could not process photo');
    }
  });
  document.getElementById('btnRemoveLogPhoto').addEventListener('click', () => {
    ui.logPhotoDataUrl = null;
    renderLogPhotoPreview();
  });

  // Log form submit
  document.getElementById('logForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const product = getProductById(ui.logProductId);
    if (!product) return;

    const entry = {
      type: ui.logType,
      productId: product.id,
      brandId: product.brandId,
      brandName: product.brandName,
      productName: product.name,
      variantLabel: product.variant,
      categoryName: product.categoryName,
      subCategoryName: product.subCategoryName,
      distributor: product.distributor,
      note: document.getElementById('logNoteInput').value,
      photoDataUrl: ui.logPhotoDataUrl
    };

    if (ui.logType === 'expiry') {
      const expiryDate = document.getElementById('expiryDateInput').value;
      if (!expiryDate) {
        showToast('Please select an expiry date.');
        return;
      }
      entry.expiryDate = expiryDate;
      entry.quantity = Math.max(1, parseInt(document.getElementById('expiryQtyInput').value, 10) || 1);
      entry.unit = document.getElementById('expiryUnitSelect').value;
    } else {
      entry.damagedCount = Math.max(1, parseInt(document.getElementById('damagedQtyInput').value, 10) || 1);
      const packRaw = parseInt(document.getElementById('packSizeInput').value, 10);
      entry.packSize = packRaw > 0 ? packRaw : null;
    }

    const res = addLog(entry);
    if (!res.ok) {
      showToast(res.error || 'Could not save entry.');
      return;
    }

    // Clear snapped photo banner once attached
    if (ui.pendingPhotoDataUrl && ui.logPhotoDataUrl === ui.pendingPhotoDataUrl) {
      ui.pendingPhotoDataUrl = null;
      renderPendingPhotoBanner();
    }

    closeAllSheets();
    showToast(`Added ${product.name} to Returns`);
  });

  // History filter chips
  document.querySelectorAll('[data-history-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.historyFilter = btn.dataset.historyFilter;
      document.querySelectorAll('[data-history-filter]').forEach((c) => {
        c.classList.toggle('active', c.dataset.historyFilter === ui.historyFilter);
      });
      renderHistoryView();
    });
  });

  // Settings sheet
  document.getElementById('btnOpenSettings').addEventListener('click', openSettingsSheet);

  document.getElementById('btnExportJson').addEventListener('click', () => {
    const json = exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `krg-returns-backup-${addDaysIso(0)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup JSON exported');
  });

  const importInput = document.getElementById('importJsonInput');
  document.getElementById('btnImportJson').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    const text = await file.text();
    const res = importBackup(text);
    if (res.ok) {
      showToast('Backup restored');
      openSettingsSheet();
    } else {
      showToast(res.error || 'Import failed');
    }
  });

  document.getElementById('btnResetAll').addEventListener('click', () => {
    if (window.confirm('Clear all saved return logs and distributor mappings?')) {
      resetAll();
      closeAllSheets();
      showToast('All local data cleared');
    }
  });

  // Re-render on store changes
  subscribe(() => {
    updatePendingBadge();
    if (ui.activeTab === 'log') renderLogView();
    if (ui.activeTab === 'returns') renderReturnsView();
    if (ui.activeTab === 'history') renderHistoryView();
  });

  // Escape key closes sheets on desktop
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.openSheet) closeAllSheets();
  });
}

// ---------- Init ----------
async function init() {
  try {
    await loadCatalog();
    wireEvents();
    updatePendingBadge();
    renderLogView();

    // Update online/offline status text
    const updateConn = () => {
      document.getElementById('headerStatusText').textContent =
        navigator.onLine ? 'Expiry & Returns · Local Ready' : 'Offline Mode · Local Ready';
    };
    window.addEventListener('online', updateConn);
    window.addEventListener('offline', updateConn);
    updateConn();

    // Register service worker for PWA offline capability
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    }
  } catch (err) {
    console.error(err);
    document.getElementById('catalogList').innerHTML = `
      <div class="empty-state">
        <h3>Failed to load catalog</h3>
        <p>${esc(err.message)}</p>
      </div>
    `;
  }
}

init();
