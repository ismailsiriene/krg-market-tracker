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
  resetAll,
  setCloudUser,
  getCloudUser,
  hydrateCloudLogs,
  hydrateCloudMappings,
  recordUsage,
  getUsageStat,
  isProductHidden,
  toggleHideProduct,
  toggleHideBrand,
  getHiddenCounts,
  getCurrency,
  setCurrency,
  getLanguage,
  setLanguage,
  getStartupAnimationEnabled,
  setStartupAnimationEnabled,
  clearArchiveOnly,
  getEffectiveQty,
  roundMoney,
  formatMoney
} from './store.js';

import {
  t,
  getCategoryLabel,
  getUnitLabel,
  setActiveLanguage,
  applyLanguageToDom
} from './i18n.js';

import {
  initFirebase,
  isFirebaseReady,
  subscribeAuth,
  subscribeCloudData,
  signInWithGoogle,
  signOutUser
} from './firebase.js';

import {
  initIdbStorage,
  saveImage,
  resolveImageSrc,
  getIdbImageStats
} from './idb.js';

import {
  loadCatalog,
  getBrandById,
  getCategoryById,
  getProductById,
  getAllCategories,
  getCatalogCounts,
  getDistributorsWithCounts,
  getAllDistributorsRanked,
  getAllManufacturersRanked,
  getAllBrandsRanked,
  getHiddenEntities,
  getCategories,
  getManufacturers,
  getBrandsByManufacturer,
  getProductsByBrand,
  searchCompaniesAndBrands,
  findProductByBarcode,
  addCustomProduct,
  updateProduct,
  deleteProduct,
  updateBrand,
  bulkImportProducts,
  normalizeBarcodes,
  getProductUnitPrice,
  setProductUnitPrice,
  findBrandMetadata,
  getManufacturersForPicker,
  getBrandsForPicker,
  getProductNamesForPicker,
  getSizeFlavorsForPicker,
  getDistributorsForPicker
} from './catalog.js';

import { compressImageFile, compressVideoFrame, analyzeProductPhoto } from './media.js';
import { parseCsvText, getSampleCsvTemplate } from './csv.js';
import { startBarcodeScanner, stopBarcodeScanner, lookupOpenFoodFacts } from './scanner.js';
import { formatShortDate, formatWhatsAppReturnList, copyTextToClipboard } from './whatsapp.js';

const NEEDS_VERIFY_GROUP_KEY = '__NEEDS_VERIFY__';

// ---------- UI State ----------
const ui = {
  activeTab: 'log', // 'log' | 'returns' | 'history'
  distributorFilter: 'ALL',
  categoryId: null,
  manufacturerName: null,
  brandId: null,
  autoSkippedCompany: false,
  searchQuery: '',
  searchDetail: null, // null | { type: 'company'|'brand', name, brandId?, brandIds?, primaryCategoryId? }
  historyFilter: 'all', // 'all' | 'returned' | 'replaced'
  catalogSort: 'frecency', // 'frecency' | 'recent' | 'az' | 'za'
  returnsSort: 'expiry',   // 'expiry' | 'value' | 'qty' | 'newest' | 'distributor'
  historySort: 'newest',   // 'newest' | 'oldest' | 'distributor'
  showHidden: false,
  pendingPhotoRef: null,

  // Active sheet context
  openSheet: null,
  pendingDistributorBrandId: null,
  afterDistributorCallback: null,
  logProductId: null,
  logType: 'expiry', // 'expiry' | 'damaged'
  logPhotoRef: null,

  // Unified Product Editor (Quick Log / Edit)
  editorMode: 'add', // 'add' | 'edit'
  editorLogType: 'expiry', // 'expiry' | 'damaged'
  editorProductId: null,
  editorBarcodes: [],
  editorPhotoRef: null,
  editorAfterSave: null,

  // Brand Manager Sheet
  editBrandId: null,
  editBrandAfterSave: null,
  settingsBrandQuery: '',

  // Scanner context
  scannerTarget: 'lookup', // 'lookup' | 'productChip'

  // Stacked Unified Camera + Gallery Photo Capture
  photoCaptureTarget: null, // 'pending' | 'product' | 'log'
  cameraFacing: 'environment',
  cameraStream: null,
  cameraTorchOn: false,
  cameraSessionId: 0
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

function getCategoryIconSvg(iconName, size = 22) {
  const s = `width="${size}" height="${size}"`;
  switch (iconName) {
    case 'cup':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" y1="2" x2="6" y2="4"></line><line x1="10" y1="2" x2="10" y2="4"></line><line x1="14" y1="2" x2="14" y2="4"></line></svg>`;
    case 'cookie':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"></path><path d="M8.5 8.5v.01"></path><path d="M16 15.5v.01"></path><path d="M12 12v.01"></path><path d="M11 17v.01"></path><path d="M7 14v.01"></path></svg>`;
    case 'milk':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8"></path><path d="M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2"></path><path d="M7 15a6.472 6.472 0 0 1 5 0 6.47 6.47 0 0 0 5 0"></path></svg>`;
    case 'coffee':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"></path><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path><line x1="6" y1="1" x2="6" y2="4"></line><line x1="10" y1="1" x2="10" y2="4"></line><line x1="14" y1="1" x2="14" y2="4"></line></svg>`;
    case 'oil':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>`;
    case 'sauce':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"></path><path d="M10 3v4l-3 4v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8l-3-4V3"></path><line x1="7" y1="14" x2="17" y2="14"></line></svg>`;
    case 'snowflake':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="2" x2="12" y2="22"></line><line x1="2" y1="12" x2="22" y2="12"></line><path d="m20 16-4-4 4-4"></path><path d="m4 8 4 4-4 4"></path><path d="m16 4-4 4-4-4"></path><path d="m8 20 4-4 4 4"></path></svg>`;
    case 'sparkle':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"></path></svg>`;
    case 'care':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"></path></svg>`;
    case 'baby':
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M9 10h.01"></path><path d="M15 10h.01"></path><path d="M9.5 15a3.5 3.5 0 0 0 5 0"></path><path d="M12 3c-1 1-1 2.5 0 3"></path></svg>`;
    case 'can':
    default:
      return `<svg viewBox="0 0 24 24" ${s} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14a9 3 0 0 0 18 0V5"></path><path d="M3 12a9 3 0 0 0 18 0"></path></svg>`;
  }
}

function chevronSvg() {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
}

function pencilSvg() {
  return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>`;
}

function eyeOffSvg() {
  return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
}

function eyeSvg() {
  return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
}

function trashSvg() {
  return `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`;
}

function renderThumbHtml({ imageRef, fallbackIcon = 'can', alt = 'Product', size = 'md', clickable = false, title = '' }) {
  const src = resolveImageSrc(imageRef);
  const sizeClass = size === 'sm' ? ' sm' : '';
  const iconSize = size === 'sm' ? 18 : 22;
  const clickAttrs = (clickable && src)
    ? `data-view-photo="${esc(src)}" data-photo-title="${esc(title || alt)}"`
    : '';
  const clickClass = (clickable && src) ? ' clickable' : '';

  if (src) {
    return `
      <div class="product-thumb${sizeClass}${clickClass}" ${clickAttrs}>
        <img src="${esc(src)}" alt="${esc(alt)}" class="product-thumb-img" loading="lazy">
        <div class="product-thumb-fallback hidden" data-cat-icon="${esc(fallbackIcon)}">${getCategoryIconSvg(fallbackIcon, iconSize)}</div>
      </div>
    `;
  }

  return `
    <div class="product-thumb${sizeClass}">
      <div class="product-thumb-fallback" data-cat-icon="${esc(fallbackIcon)}">${getCategoryIconSvg(fallbackIcon, iconSize)}</div>
    </div>
  `;
}

function bindThumbFallbacks(container) {
  container.querySelectorAll('.product-thumb-img').forEach((img) => {
    img.addEventListener('error', () => {
      img.classList.add('hidden');
      const fallback = img.nextElementSibling;
      if (fallback) fallback.classList.remove('hidden');
      const wrap = img.closest('.product-thumb');
      if (wrap) {
        wrap.classList.remove('clickable');
        wrap.removeAttribute('data-view-photo');
      }
    }, { once: true });
  });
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

function getLogIcon(item) {
  const p = item.productId ? getProductById(item.productId) : null;
  return p?.categoryIcon || 'can';
}

function getLogThumbRef(item) {
  if (item.photoDataUrl) return item.photoDataUrl;
  const p = item.productId ? getProductById(item.productId) : null;
  return p?.imageUrl || null;
}

function getItemTotalValue(item) {
  const qty = getEffectiveQty(item);
  const unitPrice = Number(item.unitPrice) || 0;
  const stored = Number(item.totalPrice) || 0;
  return stored > 0 ? stored : (unitPrice > 0 ? qty * unitPrice : 0);
}

function summarizeLogMetrics(entries) {
  const totalsByCurrency = {};
  let totalUnits = 0;
  let numericTotal = 0;

  for (const item of entries) {
    totalUnits += getEffectiveQty(item);
    const val = getItemTotalValue(item);
    if (val > 0) {
      const cur = item.currency === 'USD' ? 'USD' : (item.currency === 'IQD' ? 'IQD' : getCurrency());
      totalsByCurrency[cur] = (totalsByCurrency[cur] || 0) + val;
      numericTotal += val;
    }
  }

  const parts = Object.entries(totalsByCurrency)
    .filter(([, val]) => val > 0)
    .map(([cur, val]) => formatMoney(val, cur));

  return {
    count: entries.length,
    totalUnits,
    totalsByCurrency,
    hasValue: parts.length > 0,
    formattedValue: parts.length ? parts.join(' + ') : formatMoney(0, getCurrency()),
    numericTotal
  };
}

function formatItemPricePillHtml(item) {
  const unitPrice = Number(item.unitPrice) || 0;
  if (unitPrice <= 0) return '';
  const qty = getEffectiveQty(item);
  const cur = item.currency === 'USD' ? 'USD' : (item.currency === 'IQD' ? 'IQD' : getCurrency());
  const total = getItemTotalValue(item);
  const unitStr = cur === 'USD' ? formatMoney(unitPrice, cur) : Math.round(unitPrice).toLocaleString('en-US');
  return `<span class="pill pill-price">${esc(unitStr)} &times; ${qty} = ${esc(formatMoney(total, cur))}</span>`;
}

function getReturnRouting(item) {
  const brand = item.brandId ? getBrandById(item.brandId) : null;
  if (brand) {
    if (brand.needsVerification) {
      return {
        groupKey: NEEDS_VERIFY_GROUP_KEY,
        displayGroup: t('returns.needsVerifyGroup'),
        needsVerification: true,
        suggestedAgent: brand.default_distributor !== 'Unassigned' ? brand.default_distributor : null,
        brandName: brand.name
      };
    }
    return {
      groupKey: brand.confirmedReturnDistributor || brand.effectiveDistributor,
      displayGroup: brand.confirmedReturnDistributor || brand.effectiveDistributor,
      needsVerification: false,
      suggestedAgent: null,
      brandName: brand.name
    };
  }

  const dist = item.distributor || 'Unassigned';
  if (dist === 'Unassigned') {
    return {
      groupKey: NEEDS_VERIFY_GROUP_KEY,
      displayGroup: t('returns.needsVerifyGroup'),
      needsVerification: true,
      suggestedAgent: null,
      brandName: item.brandName || ''
    };
  }
  return {
    groupKey: dist,
    displayGroup: dist,
    needsVerification: false,
    suggestedAgent: null,
    brandName: item.brandName || ''
  };
}

function getPendingLogsForCompany(companyName, brandIds = []) {
  const targetMfg = String(companyName || '').trim().toLowerCase();
  const brandSet = new Set(brandIds || []);
  return getState().logs.filter((log) => {
    if (log.status !== 'pending') return false;
    if (brandSet.has(log.brandId)) return true;
    const brand = log.brandId ? getBrandById(log.brandId) : null;
    if (brand && brand.manufacturer.toLowerCase() === targetMfg) return true;
    const prod = log.productId ? getProductById(log.productId) : null;
    return Boolean(prod && prod.manufacturer.toLowerCase() === targetMfg);
  });
}

function getPendingLogsForBrand(brandId, brandName = '') {
  const targetName = String(brandName || '').trim().toLowerCase();
  return getState().logs.filter((log) => {
    if (log.status !== 'pending') return false;
    if (brandId && log.brandId === brandId) return true;
    return Boolean(targetName && (log.brandName || '').toLowerCase() === targetName);
  });
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

// ---------- Sheet Management ----------
function openSheet(sheetId) {
  closeAllSheets();
  ui.openSheet = sheetId;
  document.getElementById('sheetBackdrop').classList.remove('hidden');
  document.getElementById(sheetId).classList.remove('hidden');
}

function closeAllSheets() {
  closePhotoCaptureSheet();
  if (ui.openSheet === 'scannerSheet') {
    stopBarcodeScanner();
  }
  ui.openSheet = null;
  document.querySelectorAll('.picker-dropdown').forEach((d) => d.classList.add('hidden'));
  document.getElementById('sheetBackdrop').classList.add('hidden');
  document.querySelectorAll('.bottom-sheet').forEach((s) => s.classList.add('hidden'));
}

// ---------- Startup Motion Animation Controller ----------
let splashTimer = null;
let splashRemoveTimer = null;

function dismissStartupSplash(immediate = false) {
  clearTimeout(splashTimer);
  clearTimeout(splashRemoveTimer);
  const splash = document.getElementById('startupSplash');
  if (!splash) return;

  if (immediate) {
    splash.classList.add('hidden');
    splash.classList.remove('is-exiting', 'is-playing');
    return;
  }

  if (splash.classList.contains('hidden')) return;
  splash.classList.add('is-exiting');
  splashRemoveTimer = setTimeout(() => {
    splash.classList.add('hidden');
    splash.classList.remove('is-exiting', 'is-playing');
  }, 400);
}

function playStartupSplash({ force = false, isBoot = false } = {}) {
  const splash = document.getElementById('startupSplash');
  if (!splash) return;
  if (!force && !getStartupAnimationEnabled()) {
    document.documentElement.classList.add('no-splash');
    dismissStartupSplash(true);
    return;
  }

  // On initial page boot, CSS keyframes already started on #startupSplash.is-playing.
  // Never strip/re-add is-playing or force reflow here (that caused a dark flash + double cycle).
  if (isBoot && !force && splash.classList.contains('is-playing') && !splash.classList.contains('hidden')) {
    const startedAt = typeof window.__splashStartedAt === 'number' ? window.__splashStartedAt : performance.now();
    const elapsed = Math.max(0, performance.now() - startedAt);
    const remaining = Math.max(260, 1650 - elapsed);
    clearTimeout(splashTimer);
    clearTimeout(splashRemoveTimer);
    document.documentElement.classList.remove('no-splash');
    splashTimer = setTimeout(() => dismissStartupSplash(false), remaining);
    return;
  }

  clearTimeout(splashTimer);
  clearTimeout(splashRemoveTimer);
  document.documentElement.classList.remove('no-splash');
  splash.classList.remove('hidden', 'is-exiting', 'is-playing');
  // Force reflow so CSS keyframes replay smoothly when Preview runs
  void splash.offsetWidth;
  splash.classList.add('is-playing');

  splashTimer = setTimeout(() => dismissStartupSplash(false), 1650);
}

// ---------- Stacked Unified Camera + Gallery Capture Controller ----------
function stopCameraStream() {
  const video = document.getElementById('cameraVideo');
  if (ui.cameraStream) {
    for (const track of ui.cameraStream.getTracks()) {
      try { track.stop(); } catch {}
    }
    ui.cameraStream = null;
  }
  if (video) {
    video.srcObject = null;
  }
  ui.cameraTorchOn = false;
  document.getElementById('btnCameraTorch')?.classList.remove('active');
}

function showCameraFallback() {
  document.getElementById('cameraLoadingState')?.classList.add('hidden');
  document.getElementById('cameraTopBar')?.classList.add('hidden');
  document.getElementById('cameraLiveDock')?.classList.add('hidden');
  document.getElementById('cameraFallbackState')?.classList.remove('hidden');
  document.getElementById('cameraFallbackDock')?.classList.remove('hidden');
}

async function startLiveCamera(facing = ui.cameraFacing) {
  const mySession = ++ui.cameraSessionId;
  stopCameraStream();

  const video = document.getElementById('cameraVideo');
  const loadingEl = document.getElementById('cameraLoadingState');
  const fallbackEl = document.getElementById('cameraFallbackState');
  const topBar = document.getElementById('cameraTopBar');
  const torchBtn = document.getElementById('btnCameraTorch');
  const liveDock = document.getElementById('cameraLiveDock');
  const fallbackDock = document.getElementById('cameraFallbackDock');
  const shutterBtn = document.getElementById('btnCameraShutter');

  loadingEl?.classList.remove('hidden');
  fallbackEl?.classList.add('hidden');
  topBar?.classList.add('hidden');
  torchBtn?.classList.add('hidden');
  fallbackDock?.classList.add('hidden');
  liveDock?.classList.remove('hidden');
  if (shutterBtn) shutterBtn.disabled = true;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraFallback();
    return;
  }

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1280 },
        height: { ideal: 960 }
      },
      audio: false
    });
  } catch (err) {
    if (facing === 'environment' && err?.name === 'OverconstrainedError') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch {
        if (mySession === ui.cameraSessionId) showCameraFallback();
        return;
      }
    } else {
      if (mySession === ui.cameraSessionId) showCameraFallback();
      return;
    }
  }

  // User closed the capture sheet while permission dialog was still open
  if (mySession !== ui.cameraSessionId) {
    for (const track of stream.getTracks()) {
      try { track.stop(); } catch {}
    }
    return;
  }

  ui.cameraStream = stream;
  ui.cameraFacing = facing;
  if (video) {
    video.srcObject = stream;
    video.dataset.facing = facing;
    try {
      await video.play();
    } catch {
      if (mySession === ui.cameraSessionId) showCameraFallback();
      return;
    }
  }

  const videoTrack = stream.getVideoTracks?.()[0];
  const caps = videoTrack?.getCapabilities ? videoTrack.getCapabilities() : null;
  if (caps?.torch) {
    torchBtn?.classList.remove('hidden');
  }

  loadingEl?.classList.add('hidden');
  topBar?.classList.remove('hidden');
  if (shutterBtn) shutterBtn.disabled = false;
}

function openPhotoCaptureSheet(target) {
  ui.photoCaptureTarget = target;
  ui.cameraFacing = 'environment';
  document.getElementById('photoCaptureBackdrop')?.classList.remove('hidden');
  document.getElementById('photoCaptureSheet')?.classList.remove('hidden');
  startLiveCamera('environment');
}

function closePhotoCaptureSheet() {
  ui.cameraSessionId += 1;
  stopCameraStream();
  document.getElementById('photoCaptureBackdrop')?.classList.add('hidden');
  document.getElementById('photoCaptureSheet')?.classList.add('hidden');
  ui.photoCaptureTarget = null;
}

async function applyCapturedPhoto(compressed) {
  const target = ui.photoCaptureTarget;
  const ref = saveImage(compressed.dataUrl);
  const kb = Math.max(1, Math.round((compressed.approxBytes || 0) / 1024));
  closePhotoCaptureSheet();

  if (target === 'pending') {
    ui.pendingPhotoRef = ref;
    await analyzeProductPhoto(compressed);
    renderPendingPhotoBanner();
    showToast(t('editor.photoCompressed', { kb }));
  } else if (target === 'product') {
    ui.editorPhotoRef = ref;
    renderEditorPhotoPreview();
    showToast(t('editor.photoCompressed', { kb }));
  } else if (target === 'log') {
    ui.logPhotoRef = ref;
    renderLogPhotoPreview();
    showToast(t('editor.photoCompressed', { kb }));
  }
}

// ---------- Grouped Searchable Frecency Picker Helper ----------
function bindSearchablePicker(inputId, dropdownId, getOptionsFn, onPick = null) {
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);
  if (!input || !dropdown) return;

  const renderGroupHtml = (items) => items.slice(0, 20).map((opt) => {
    const val = typeof opt === 'string' ? opt : opt.value;
    const label = typeof opt === 'string' ? opt : opt.label;
    const meta = typeof opt === 'string' ? '' : (opt.meta || '');
    return `
      <button type="button" class="picker-option" data-pick-val="${esc(val)}">
        <span>${esc(label)}</span>
        ${meta ? `<span class="picker-option-meta">${esc(meta)}</span>` : ''}
      </button>
    `;
  }).join('');

  const renderOptions = () => {
    const query = input.value.trim().toLowerCase();
    const rawResult = getOptionsFn(query);

    let html = '';
    let headerTitle = t('picker.selectOption');
    if (Array.isArray(rawResult)) {
      const filtered = query
        ? rawResult.filter((opt) => {
            const text = typeof opt === 'string' ? opt : `${opt.label} ${opt.sub || ''}`;
            return text.toLowerCase().includes(query);
          })
        : rawResult;
      if (filtered.length) html = renderGroupHtml(filtered);
    } else if (rawResult && typeof rawResult === 'object') {
      const primary = rawResult.primary || [];
      const other = rawResult.other || [];
      if (primary.length && !other.length && rawResult.primaryLabel) {
        headerTitle = rawResult.primaryLabel;
      } else if (other.length && !primary.length) {
        headerTitle = rawResult.otherLabel || t('picker.otherCategories');
      }
      if (primary.length) {
        if (other.length && rawResult.primaryLabel) {
          html += `<div class="picker-group-label">${esc(rawResult.primaryLabel)}</div>`;
        }
        html += renderGroupHtml(primary);
      }
      if (other.length) {
        if (primary.length) {
          html += `<div class="picker-group-label">${esc(rawResult.otherLabel || t('picker.otherCategories'))}</div>`;
        }
        html += renderGroupHtml(other);
      }
    }

    if (!html) {
      dropdown.classList.add('hidden');
      dropdown.innerHTML = '';
      return;
    }

    const headerHtml = `
      <div class="picker-header">
        <span class="picker-header-title">${esc(headerTitle)}</span>
        <button type="button" class="picker-close-btn" data-picker-close aria-label="${esc(t('btn.close'))}">${esc(t('btn.closeList'))}</button>
      </div>
    `;
    dropdown.innerHTML = headerHtml + html;
    dropdown.classList.remove('hidden');

    const closeDropdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropdown.classList.add('hidden');
      input.blur();
    };
    const closeBtn = dropdown.querySelector('[data-picker-close]');
    if (closeBtn) {
      closeBtn.addEventListener('mousedown', closeDropdown);
      closeBtn.addEventListener('click', closeDropdown);
    }

    dropdown.querySelectorAll('[data-pick-val]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const picked = btn.dataset.pickVal;
        input.value = picked;
        dropdown.classList.add('hidden');
        if (typeof onPick === 'function') onPick(picked);
      });
    });
  };

  input.addEventListener('focus', renderOptions);
  input.addEventListener('input', renderOptions);
  input.addEventListener('blur', () => {
    setTimeout(() => dropdown.classList.add('hidden'), 120);
  });
}

function getDistributorPickerOptions() {
  return getAllDistributorsRanked().map((name) => {
    const stat = getUsageStat('distributor', name);
    return { value: name, label: name, meta: stat?.usageCount ? `${stat.usageCount}×` : '' };
  });
}

function getManufacturerPickerOptions() {
  return getAllManufacturersRanked().map((name) => {
    const stat = getUsageStat('manufacturer', name);
    return { value: name, label: name, meta: stat?.usageCount ? `${stat.usageCount}×` : '' };
  });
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
  if (!tab) return;
  closeAllSheets();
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

// ---------- Rendering: Log / Browse View (Category -> Company -> Brand -> Product) ----------
function renderDistributorChips() {
  const container = document.getElementById('distributorChips');
  const dists = getDistributorsWithCounts(ui.showHidden);

  container.innerHTML = dists.map((d) => {
    const isActive = ui.distributorFilter === d.name;
    let displayLabel = d.label;
    if (d.name === 'ALL') displayLabel = t('filter.allBrands');
    else if (d.name === 'NEEDS_VERIFY') displayLabel = t('filter.verifyAgent');
    else if (d.name === 'Unassigned') displayLabel = t('filter.unassigned');
    return `
      <button type="button" class="chip ${isActive ? 'active' : ''}" data-dist-filter="${esc(d.name)}">
        ${esc(displayLabel)}<span class="chip-count">(${d.brandCount})</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('[data-dist-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.distributorFilter = btn.dataset.distFilter;
      ui.categoryId = null;
      ui.manufacturerName = null;
      ui.brandId = null;
      ui.autoSkippedCompany = false;
      ui.searchDetail = null;
      if (ui.distributorFilter !== 'ALL' && ui.distributorFilter !== 'NEEDS_VERIFY' && ui.distributorFilter !== 'Unassigned') {
        recordUsage({ distributor: ui.distributorFilter, weight: 1 });
      }
      renderLogView();
    });
  });
}

function renderPendingPhotoBanner() {
  const banner = document.getElementById('pendingPhotoBanner');
  const src = resolveImageSrc(ui.pendingPhotoRef);
  if (src) {
    document.getElementById('pendingPhotoThumb').src = src;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function renderBreadcrumb() {
  const bar = document.getElementById('breadcrumbBar');
  const trailEl = document.getElementById('breadcrumbTrail');

  if (ui.searchDetail) {
    trailEl.innerHTML = `${esc(t('search.breadcrumb'))} &rsaquo; <strong>${esc(ui.searchDetail.name)}</strong>`;
    bar.classList.remove('hidden');
    return;
  }

  if (ui.searchQuery.trim() || (!ui.categoryId && !ui.manufacturerName && !ui.brandId)) {
    bar.classList.add('hidden');
    return;
  }

  const parts = [];
  const cat = ui.categoryId ? getCategoryById(ui.categoryId) : null;
  const brand = ui.brandId ? getBrandById(ui.brandId) : null;

  if (cat) {
    const catLabel = getCategoryLabel(cat.id, cat.name);
    parts.push(ui.manufacturerName || brand ? esc(catLabel) : `<strong>${esc(catLabel)}</strong>`);
  }
  if (ui.manufacturerName) {
    parts.push(brand ? esc(ui.manufacturerName) : `<strong>${esc(ui.manufacturerName)}</strong>`);
  }
  if (brand) parts.push(`<strong>${esc(brand.name)}</strong>`);

  trailEl.innerHTML = parts.join(' &rsaquo; ');
  bar.classList.remove('hidden');
}

function renderHomeRecentStripHtml() {
  const logs = getState().logs || [];
  const seen = new Set();
  const recentProducts = [];
  const ordered = [...logs].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  for (const log of ordered) {
    if (!log.productId || seen.has(log.productId)) continue;
    const prod = getProductById(log.productId);
    if (!prod) continue;
    seen.add(prod.id);
    recentProducts.push(prod);
    if (recentProducts.length >= 6) break;
  }

  if (!recentProducts.length) return '';

  return `
    <div class="recent-strip-wrap">
      <div class="section-heading">
        <span>${esc(t('home.recentItemsTitle'))}</span>
      </div>
      <div class="recent-strip">
        ${recentProducts.map((p) => {
          const title = p.sku_name || p.brand;
          const parts = [p.brand && p.brand !== title ? p.brand : '', p.size_flavor].filter(Boolean);
          const mfgFallback = p.manufacturer && p.manufacturer.toLowerCase() !== title.toLowerCase() ? p.manufacturer : '';
          const sub = parts.join(' · ') || mfgFallback || getCategoryLabel(p.categoryId, p.category);
          return `
            <button type="button" class="recent-pill-card" data-recent-product-id="${esc(p.id)}">
              ${renderThumbHtml({ imageRef: p.imageUrl, fallbackIcon: p.categoryIcon, alt: title, size: 'sm' })}
              <span class="recent-pill-meta">
                <span class="recent-pill-title">${esc(title)}</span>
                <span class="recent-pill-sub">${esc(sub || '')}</span>
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderHomeSummaryHtml() {
  const pending = getState().logs.filter((l) => l.status === 'pending');
  const expiryItems = pending.filter((l) => l.type === 'expiry');
  const metrics = summarizeLogMetrics(pending);
  const uniqueGroups = new Set(pending.map((l) => getReturnRouting(l).groupKey));

  const expiringSoon = expiryItems
    .filter((l) => {
      const days = getDaysUntil(l.expiryDate);
      return days !== null && days <= 7;
    })
    .sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));

  const soonRowsHtml = expiringSoon.slice(0, 3).map((item) => {
    const routing = getReturnRouting(item);
    const days = getDaysUntil(item.expiryDate);
    const badge = days < 0
      ? `<span class="pill pill-danger">${esc(t('badge.expired'))}</span>`
      : days === 0
        ? `<span class="pill pill-danger">${esc(t('badge.today'))}</span>`
        : `<span class="pill pill-warning">${esc(t('badge.daysLeft', { days }))}</span>`;

    return `
      <button type="button" class="home-exp-row" data-jump-returns="expiry">
        ${renderThumbHtml({ imageRef: getLogThumbRef(item), fallbackIcon: getLogIcon(item), alt: item.productName, size: 'sm' })}
        <div class="card-body">
          <div class="card-title" style="font-size:13.5px;">${esc(item.productName)}</div>
          <div class="card-sub" style="font-size:11.5px;">${esc(routing.displayGroup)} &middot; ${item.quantity} ${esc(getUnitLabel(item.unit, item.quantity))}</div>
        </div>
        ${badge}
      </button>
    `;
  }).join('');

  return `
    <div class="home-summary-wrap">
      <div class="home-summary-card">
        <div class="home-summary-header">
          <h3 class="home-summary-title">${esc(t('home.expiringSoonTitle'))}</h3>
          <button type="button" class="home-summary-link" data-jump-returns="expiry">
            ${esc(expiringSoon.length > 0 ? t('home.viewAll', { n: expiringSoon.length }) : t('home.queueLink'))}
          </button>
        </div>
        ${expiringSoon.length
          ? `<div class="home-exp-list">${soonRowsHtml}</div>`
          : `<p class="home-summary-empty">${esc(t('home.noExpiringSoon'))}</p>`
        }
      </div>

      <div class="home-summary-card">
        <div class="home-summary-header">
          <h3 class="home-summary-title">${esc(t('home.pendingReturnsTitle'))}</h3>
          <button type="button" class="home-summary-link" data-jump-returns="all">${esc(t('home.openReturns'))}</button>
        </div>
        <div class="home-mini-stats">
          <div class="home-mini-stat">
            <div class="home-mini-val">${metrics.count}</div>
            <div class="home-mini-lbl">${esc(t('home.statPending'))}</div>
          </div>
          <div class="home-mini-stat">
            <div class="home-mini-val warn">${metrics.totalUnits}</div>
            <div class="home-mini-lbl">${esc(t('home.statUnits'))}</div>
          </div>
          <div class="home-mini-stat">
            <div class="home-mini-val primary money">${esc(metrics.formattedValue)}</div>
            <div class="home-mini-lbl">${esc(t('home.statTotalValue'))}</div>
          </div>
          <div class="home-mini-stat">
            <div class="home-mini-val">${uniqueGroups.size}</div>
            <div class="home-mini-lbl">${esc(t('home.statAgents'))}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderDistributorPillHtml(obj, clickable = false, brandId = '') {
  const isVerify = obj.needsVerification;
  const label = isVerify ? t('filter.verifyAgent') : (obj.effectiveDistributor || obj.distributor || t('filter.unassigned'));
  const cls = isVerify ? 'pill pill-verify' : 'pill pill-assigned';
  if (clickable && brandId) {
    return `<button type="button" class="${cls}" style="cursor:pointer;" data-verify-brand="${esc(brandId)}">${esc(label)}</button>`;
  }
  return `<span class="${cls}">${esc(label)}</span>`;
}

function renderProductRowHtml(p, compact = false) {
  const hiddenClass = p.isHidden ? ' is-hidden-item' : '';
  const directHidden = isProductHidden(p.id, null);
  const priceVal = getProductUnitPrice(p, 'pcs');
  return `
    <div class="list-card-shell${hiddenClass}">
      <button type="button" class="list-card-main-btn" data-product-id="${esc(p.id)}">
        ${renderThumbHtml({ imageRef: p.imageUrl, fallbackIcon: p.categoryIcon, alt: p.sku_name })}
        <div class="card-body">
          <div class="card-title">${esc(p.sku_name)}</div>
          <div class="card-sub">
            ${p.size_flavor ? `<span>${esc(p.size_flavor)}</span>` : ''}
            ${!compact ? `<span>${p.size_flavor ? '&middot; ' : ''}${esc(p.brand)}</span>` : ''}
            ${priceVal ? `<span class="pill pill-price">${esc(formatMoney(priceVal, getCurrency()))}</span>` : ''}
            ${!compact ? renderDistributorPillHtml(p) : ''}
            ${p.isHidden ? `<span class="pill pill-hidden">${esc(t('browse.hidden'))}</span>` : ''}
          </div>
        </div>
      </button>
      <div class="card-icon-actions">
        <button
          type="button"
          class="card-mini-btn${directHidden ? ' active' : ''}"
          data-toggle-hide-product="${esc(p.id)}"
          aria-label="${esc(directHidden ? t('btn.restoreProduct') : t('btn.hideProduct'))}"
          title="${esc(directHidden ? t('btn.restoreProduct') : t('btn.hideProduct'))}"
        >${directHidden ? eyeSvg() : eyeOffSvg()}</button>
        <button
          type="button"
          class="card-mini-btn"
          data-edit-product="${esc(p.id)}"
          aria-label="${esc(t('btn.edit'))}"
          title="${esc(t('btn.edit'))}"
        >${pencilSvg()}</button>
      </div>
    </div>
  `;
}

function bindProductRows(container) {
  container.querySelectorAll('[data-product-id]').forEach((btn) => {
    btn.addEventListener('click', () => handleProductSelected(btn.dataset.productId));
  });

  container.querySelectorAll('[data-edit-product]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openProductEditorSheet('edit', btn.dataset.editProduct);
    });
  });

  container.querySelectorAll('[data-toggle-hide-product]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const res = toggleHideProduct(btn.dataset.toggleHideProduct);
      if (res.ok) {
        showToast(res.hidden ? t('settings.productHiddenToast') : t('settings.productRestoredToast'));
      }
    });
  });
}

function renderBrandRowHtml(b) {
  const hiddenClass = b.isHidden ? ' is-hidden-item' : '';
  return `
    <div class="list-card-shell${hiddenClass}">
      <button type="button" class="list-card-main-btn" data-brand-id="${esc(b.id)}">
        <div class="brand-monogram">${esc(getMonogram(b.name))}</div>
        <div class="card-body">
          <div class="card-title">${esc(b.name)}</div>
          <div class="card-sub">
            <span>${esc(b.manufacturer)}</span>
            ${renderDistributorPillHtml(b)}
            ${b.isHidden ? `<span class="pill pill-hidden">${esc(t('browse.hidden'))}</span>` : ''}
          </div>
        </div>
      </button>
      <div class="card-icon-actions">
        <button
          type="button"
          class="card-mini-btn${b.isHidden ? ' active' : ''}"
          data-toggle-hide-brand="${esc(b.id)}"
          aria-label="${esc(b.isHidden ? t('btn.restoreBrand') : t('btn.hideBrand'))}"
          title="${esc(b.isHidden ? t('btn.restoreBrand') : t('btn.hideBrand'))}"
        >${b.isHidden ? eyeSvg() : eyeOffSvg()}</button>
        <button
          type="button"
          class="card-mini-btn"
          data-edit-brand="${esc(b.id)}"
          aria-label="${esc(t('btn.edit'))}"
          title="${esc(t('btn.edit'))}"
        >${pencilSvg()}</button>
        <span style="color:var(--text-muted);font-size:12.5px;font-weight:600;padding-inline-start:2px;">${b.productCount}</span>
      </div>
    </div>
  `;
}

function bindBrandRows(container) {
  container.querySelectorAll('[data-brand-id]').forEach((btn) => {
    btn.addEventListener('click', () => handleBrandSelected(btn.dataset.brandId));
  });

  container.querySelectorAll('[data-edit-brand]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditBrandSheet(btn.dataset.editBrand, () => renderLogView());
    });
  });

  container.querySelectorAll('[data-toggle-hide-brand]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const res = toggleHideBrand(btn.dataset.toggleHideBrand);
      if (res.ok) {
        showToast(res.hidden ? t('settings.brandHiddenToast') : t('settings.brandRestoredToast'));
      }
    });
  });
}

function renderSearchDetailView(list, detail) {
  const isCompany = detail.type === 'company';
  const matchingPending = sortReturnItems(
    isCompany
      ? getPendingLogsForCompany(detail.name, detail.brandIds)
      : getPendingLogsForBrand(detail.brandId, detail.name),
    'expiry'
  );
  const metrics = summarizeLogMetrics(matchingPending);
  const typeLabel = isCompany ? t('search.typeCompany') : t('search.typeBrand');

  const headerCard = `
    <div class="search-detail-card">
      <div class="search-detail-top">
        <div>
          <h3 class="search-detail-title">${esc(detail.name)}</h3>
          <div class="search-detail-sub">${esc(matchingPending.length
            ? t('search.detailSubStats', { type: typeLabel, n: matchingPending.length, units: metrics.totalUnits })
            : t('search.detailSub', { type: typeLabel, n: 0 }))}</div>
        </div>
        ${metrics.hasValue ? `<div class="search-detail-value">${esc(metrics.formattedValue)}</div>` : ''}
      </div>
      <div class="search-detail-actions">
        ${matchingPending.length ? `
          <button type="button" class="btn btn-primary btn-block" id="btnSendAllSearchToArchive">${esc(t('search.sendAllArchive', { n: matchingPending.length }))}</button>
        ` : ''}
        <div class="search-detail-btn-row">
          ${matchingPending.length ? `
            <button type="button" class="wa-btn" id="btnCopySearchWa">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
              ${esc(t('returns.copyWhatsApp', { n: matchingPending.length }))}
            </button>
          ` : ''}
          <button type="button" class="btn ${matchingPending.length ? 'btn-soft-primary' : 'btn-primary'}" id="btnQuickLogEntity">${esc(t('search.logForEntity', { name: detail.name }))}</button>
          <button type="button" class="btn btn-outline" id="btnBrowseFromSearchDetail">${esc(t('search.browseProducts'))}</button>
        </div>
      </div>
    </div>
  `;

  if (!matchingPending.length) {
    list.innerHTML = `
      ${headerCard}
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </div>
        <h3>${esc(t('search.emptyDetailTitle'))}</h3>
        <p>${esc(t('search.emptyDetailSub', { name: detail.name }))}</p>
        <div class="empty-state-action" style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline" id="btnAddEntityProduct">${esc(t('search.logForEntity', { name: detail.name }))}</button>
        </div>
      </div>
    `;
  } else {
    list.innerHTML = `
      ${headerCard}
      <div class="search-detail-items">
        ${matchingPending.map((item) => renderReturnItemHtml(item, getReturnRouting(item))).join('')}
      </div>
    `;
  }

  document.getElementById('btnSendAllSearchToArchive')?.addEventListener('click', () => {
    const ok = matchingPending.length === 1 || window.confirm(t('search.confirmSendAll', { n: matchingPending.length, name: detail.name }));
    if (!ok) return;
    for (const item of matchingPending) {
      resolveLog(item.id, 'returned');
    }
    showToast(t('search.toastSentAll', { n: matchingPending.length }));
  });

  document.getElementById('btnCopySearchWa')?.addEventListener('click', async () => {
    const text = formatWhatsAppReturnList(detail.name, matchingPending, getCurrency());
    const ok = await copyTextToClipboard(text);
    showToast(ok ? t('returns.copiedWa', { name: detail.name }) : t('returns.copyFailed'));
  });

  document.getElementById('btnBrowseFromSearchDetail')?.addEventListener('click', () => {
    const searchInput = document.getElementById('searchInput');
    const clearBtn = document.getElementById('btnClearSearch');
    ui.searchQuery = '';
    if (searchInput) searchInput.value = '';
    if (clearBtn) clearBtn.classList.add('hidden');
    ui.searchDetail = null;
    ui.autoSkippedCompany = false;

    if (isCompany) {
      ui.categoryId = null;
      ui.manufacturerName = detail.name;
      ui.brandId = null;
    } else {
      const b = detail.brandId ? getBrandById(detail.brandId) : null;
      ui.categoryId = detail.primaryCategoryId || null;
      ui.manufacturerName = b?.manufacturer || null;
      ui.brandId = detail.brandId;
    }
    renderLogView();
  });

  const openEntityQuickLog = () => {
    if (isCompany) {
      openProductEditorSheet('add', null, { categoryId: detail.primaryCategoryId || 'drinks', manufacturer: detail.name });
    } else {
      const b = detail.brandId ? getBrandById(detail.brandId) : null;
      openProductEditorSheet('add', null, {
        categoryId: detail.primaryCategoryId || 'drinks',
        manufacturer: b?.manufacturer || '',
        brand: detail.name,
        default_distributor: b?.effectiveDistributor && b.effectiveDistributor !== 'Unassigned' ? b.effectiveDistributor : '',
        distribution_model: b?.distribution_model || ''
      });
    }
  };
  document.getElementById('btnQuickLogEntity')?.addEventListener('click', openEntityQuickLog);
  document.getElementById('btnAddEntityProduct')?.addEventListener('click', openEntityQuickLog);

  list.querySelectorAll('[data-resolve-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { resolveId, resolution } = btn.dataset;
      resolveLog(resolveId, resolution);
      showToast(resolution === 'returned' ? t('returns.markedReturned') : t('returns.markedReplaced'));
    });
  });

  list.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteLog(btn.dataset.deleteId);
      showToast(t('returns.entryRemoved'));
    });
  });

  list.querySelectorAll('[data-assign-brand]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDistributorPrompt(btn.dataset.assignBrand, () => renderLogView());
    });
  });

  list.querySelectorAll('[data-view-photo]').forEach((el) => {
    el.addEventListener('click', () => openLightbox(el.dataset.viewPhoto, el.dataset.photoTitle));
  });

  bindThumbFallbacks(list);
}

function renderLogView() {
  renderPendingPhotoBanner();
  renderDistributorChips();
  renderBreadcrumb();

  const sortSelect = document.getElementById('catalogSortSelect');
  if (sortSelect) sortSelect.value = ui.catalogSort;

  const list = document.getElementById('catalogList');
  const query = ui.searchQuery.trim();

  // Mode A1: Selected Company or Brand from Search -> Expired & Damaged List
  if (ui.searchDetail) {
    renderSearchDetailView(list, ui.searchDetail);
    return;
  }

  // Mode A2/A3: Quick Search (Exact Barcode OR Companies & Brands Only)
  if (query) {
    if (/^\d{8,14}$/.test(query)) {
      const barcodeProduct = findProductByBarcode(query);
      if (barcodeProduct) {
        list.innerHTML = `
          <div class="section-heading">
            <span>${esc(t('search.barcodeMatch', { n: 1 }))}</span>
          </div>
          ${renderProductRowHtml(barcodeProduct)}
        `;
        bindProductRows(list);
        bindThumbFallbacks(list);
        return;
      }
    }

    const { companies, brands } = searchCompaniesAndBrands(query, ui.distributorFilter, ui.catalogSort, ui.showHidden);
    if (!companies.length && !brands.length) {
      list.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          </div>
          <h3>${esc(t('search.emptyTitle'))}</h3>
          <p>${esc(t('search.emptySub'))}</p>
          <div class="empty-state-action">
            <button type="button" class="btn btn-primary" id="btnQuickAddFromSearch">${esc(t('search.quickAdd', { query }))}</button>
          </div>
        </div>
      `;
      document.getElementById('btnQuickAddFromSearch')?.addEventListener('click', () => {
        const isBarcode = /^\d{8,14}$/.test(query);
        openProductEditorSheet('add', null, isBarcode ? { barcodes: [query] } : { brand: query });
      });
      return;
    }

    let html = '';
    if (companies.length) {
      html += `<div class="section-heading"><span>${esc(t('search.companiesSection', { n: companies.length }))}</span></div>`;
      html += companies.map((co, idx) => {
        const pendingCount = getPendingLogsForCompany(co.name, co.brandIds).length;
        return `
          <button type="button" class="list-card search-entity-card" data-search-company-idx="${idx}">
            <div class="list-card-left">
              <div class="brand-monogram">${esc(getMonogram(co.name))}</div>
              <div class="card-body">
                <div class="card-title">${esc(co.name)}</div>
                <div class="card-sub">
                  <span>${esc(t('browse.brandMeta', { brands: co.brandCount, skus: co.productCount }))}</span>
                </div>
              </div>
            </div>
            <div class="card-right">
              ${pendingCount > 0 ? `<span class="pill pill-danger search-entity-badge">${esc(t('search.pendingBadge', { n: pendingCount }))}</span>` : ''}
              ${chevronSvg()}
            </div>
          </button>
        `;
      }).join('');
    }

    if (brands.length) {
      html += `<div class="section-heading" style="${companies.length ? 'margin-top:8px;' : ''}"><span>${esc(t('search.brandsSection', { n: brands.length }))}</span></div>`;
      html += brands.map((b, idx) => {
        const pendingCount = getPendingLogsForBrand(b.id, b.name).length;
        return `
          <button type="button" class="list-card search-entity-card" data-search-brand-idx="${idx}">
            <div class="list-card-left">
              <div class="brand-monogram">${esc(getMonogram(b.name))}</div>
              <div class="card-body">
                <div class="card-title">${esc(b.name)}</div>
                <div class="card-sub">
                  <span>${esc(b.manufacturer)}</span>
                  ${renderDistributorPillHtml(b)}
                </div>
              </div>
            </div>
            <div class="card-right">
              ${pendingCount > 0 ? `<span class="pill pill-danger search-entity-badge">${esc(t('search.pendingBadge', { n: pendingCount }))}</span>` : ''}
              ${chevronSvg()}
            </div>
          </button>
        `;
      }).join('');
    }

    list.innerHTML = html;

    list.querySelectorAll('[data-search-company-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const co = companies[Number(btn.dataset.searchCompanyIdx)];
        if (!co) return;
        ui.searchDetail = {
          type: 'company',
          name: co.name,
          brandIds: co.brandIds,
          primaryCategoryId: co.primaryCategoryId
        };
        recordUsage({ manufacturer: co.name, weight: 1 });
        renderLogView();
      });
    });

    list.querySelectorAll('[data-search-brand-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = brands[Number(btn.dataset.searchBrandIdx)];
        if (!b) return;
        ui.searchDetail = {
          type: 'brand',
          name: b.name,
          brandId: b.id,
          primaryCategoryId: b.primaryCategoryId
        };
        recordUsage({ brandId: b.id, manufacturer: b.manufacturer, weight: 1 });
        renderLogView();
      });
    });
    return;
  }

  // Level 4: Brand -> Products
  if (ui.brandId) {
    const brand = getBrandById(ui.brandId);
    if (!brand) {
      ui.brandId = null;
      return renderLogView();
    }
    const products = getProductsByBrand(ui.brandId, {
      categoryId: ui.categoryId,
      sortBy: ui.catalogSort,
      includeHidden: ui.showHidden
    });

    list.innerHTML = `
      <div class="brand-header-card">
        <div class="brand-header-top">
          <div>
            <h3 class="brand-header-title">${esc(brand.name)}</h3>
            <div class="brand-header-sub">${esc(t('browse.brandHeaderMeta', { mfg: brand.manufacturer, model: brand.distribution_model, n: products.length }))}</div>
          </div>
          <div class="card-icon-actions">
            <button type="button" class="card-mini-btn${brand.isHidden ? ' active' : ''}" id="btnHeaderHideBrand" title="${esc(brand.isHidden ? t('btn.restoreBrand') : t('btn.hideBrand'))}">${brand.isHidden ? eyeSvg() : eyeOffSvg()}</button>
            <button type="button" class="card-mini-btn" id="btnHeaderEditBrand" title="${esc(t('btn.edit'))}">${pencilSvg()}</button>
          </div>
        </div>
        <div class="brand-header-actions">
          ${renderDistributorPillHtml(brand, true, brand.id)}
          ${brand.needsVerification && brand.default_distributor !== 'Unassigned'
            ? `<span class="field-hint">${esc(t('browse.suggested', { name: brand.default_distributor }))}</span>`
            : ''}
          ${brand.isHidden ? `<span class="pill pill-hidden">${esc(t('browse.hiddenBrand'))}</span>` : ''}
        </div>
      </div>
      ${products.length
        ? products.map((p) => renderProductRowHtml(p, true)).join('')
        : `<div class="empty-state"><p>${esc(t('browse.noVisibleProducts'))}</p></div>`
      }
    `;

    list.querySelector('[data-verify-brand]')?.addEventListener('click', () => {
      openDistributorPrompt(brand.id, () => renderLogView());
    });
    document.getElementById('btnHeaderEditBrand')?.addEventListener('click', () => {
      openEditBrandSheet(brand.id, () => renderLogView());
    });
    document.getElementById('btnHeaderHideBrand')?.addEventListener('click', () => {
      const res = toggleHideBrand(brand.id);
      if (res.ok) showToast(res.hidden ? t('settings.brandHiddenToast') : t('settings.brandRestoredToast'));
    });

    bindProductRows(list);
    bindThumbFallbacks(list);
    return;
  }

  // Level 3: Company -> Brands
  if (ui.manufacturerName) {
    const brands = getBrandsByManufacturer(ui.categoryId, ui.manufacturerName, ui.distributorFilter, ui.catalogSort, ui.showHidden);
    list.innerHTML = `
      <div class="section-heading"><span>${esc(t('browse.chooseBrand', { n: brands.length }))}</span></div>
      ${brands.length
        ? brands.map((b) => renderBrandRowHtml(b)).join('')
        : `<div class="empty-state"><p>${esc(t('browse.noBrands'))}</p></div>`
      }
    `;
    bindBrandRows(list);
    return;
  }

  // Level 2: Category -> Companies directly (auto-skip redundant single-brand companies)
  if (ui.categoryId) {
    const mfgs = getManufacturers(ui.categoryId, ui.distributorFilter, ui.catalogSort, ui.showHidden);
    list.innerHTML = `
      <div class="section-heading"><span>${esc(t('browse.chooseCompany', { n: mfgs.length }))}</span></div>
      ${mfgs.length
        ? mfgs.map((m) => `
          <button type="button" class="list-card" data-mfg-name="${esc(m.name)}">
            <div class="list-card-left">
              <div class="brand-monogram">${esc(getMonogram(m.name))}</div>
              <div class="card-body">
                <div class="card-title">${esc(m.name)}</div>
                <div class="card-sub">${esc(t('browse.brandMeta', { brands: m.brandCount, skus: m.productCount }))}</div>
              </div>
            </div>
            <div class="card-right">${chevronSvg()}</div>
          </button>
        `).join('')
        : `<div class="empty-state"><p>${esc(t('browse.noCompanies'))}</p></div>`
      }
    `;

    list.querySelectorAll('[data-mfg-name]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mfgName = btn.dataset.mfgName;
        ui.manufacturerName = mfgName;
        const mfgBrands = getBrandsByManufacturer(ui.categoryId, mfgName, ui.distributorFilter, ui.catalogSort, ui.showHidden);
        if (mfgBrands.length === 1) {
          ui.brandId = mfgBrands[0].id;
          ui.autoSkippedCompany = true;
          recordUsage({ categoryId: ui.categoryId, manufacturer: mfgName, brandId: mfgBrands[0].id, weight: 1 });
        } else {
          ui.brandId = null;
          ui.autoSkippedCompany = false;
          recordUsage({ categoryId: ui.categoryId, manufacturer: mfgName, weight: 1 });
        }
        renderLogView();
      });
    });
    return;
  }

  // Level 1: Quick Re-Log (Recent) Strip + Main Categories Grid + Home Summary Section
  const cats = getCategories(ui.distributorFilter, ui.catalogSort, ui.showHidden);
  const counts = getCatalogCounts({ includeHidden: ui.showHidden });
  const recentStripHtml = renderHomeRecentStripHtml();

  if (!cats.length) {
    list.innerHTML = `
      ${recentStripHtml}
      <div class="empty-state">
        <h3>${esc(t('home.noMatchTitle'))}</h3>
        <p>${esc(t('home.noMatchSub'))}</p>
      </div>
      ${renderHomeSummaryHtml()}
    `;
  } else {
    list.innerHTML = `
      ${recentStripHtml}
      <div class="section-heading">
        <span>${esc(t('home.browseCategories'))}</span>
        <span>${esc(t('home.skusCount', { n: counts.visibleProducts }))}</span>
      </div>
      <div class="category-grid">
        ${cats.map((c) => `
          <button type="button" class="cat-tile" data-cat-id="${esc(c.id)}">
            <div class="cat-icon" data-cat-icon="${esc(c.icon)}">${getCategoryIconSvg(c.icon, 20)}</div>
            <div>
              <div class="cat-tile-title">${esc(getCategoryLabel(c.id, c.name))}</div>
              <div class="cat-tile-meta">${esc(t('home.coSkus', { co: c.manufacturerCount, skus: c.productCount }))}</div>
            </div>
          </button>
        `).join('')}
      </div>
      ${renderHomeSummaryHtml()}
    `;
  }

  list.querySelectorAll('[data-recent-product-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleProductSelected(btn.dataset.recentProductId);
    });
  });

  bindThumbFallbacks(list);

  list.querySelectorAll('[data-cat-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.categoryId = btn.dataset.catId;
      ui.autoSkippedCompany = false;
      recordUsage({ categoryId: ui.categoryId, weight: 1 });
      renderLogView();
    });
  });

  list.querySelectorAll('[data-jump-returns]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.jumpReturns === 'expiry') {
        ui.returnsSort = 'expiry';
        const sel = document.getElementById('returnsSortSelect');
        if (sel) sel.value = 'expiry';
      }
      switchTab('returns');
    });
  });

  bindThumbFallbacks(list);
}

// ---------- Learn-Once Distributor / Verify Agent Mapping ----------
function handleBrandSelected(brandId) {
  const brand = getBrandById(brandId);
  if (!brand) return;

  recordUsage({
    brandId: brand.id,
    categoryId: ui.categoryId,
    manufacturer: brand.manufacturer,
    distributor: !brand.needsVerification ? brand.effectiveDistributor : '',
    weight: 1
  });

  if (brand.needsVerification) {
    openDistributorPrompt(brandId, () => {
      ui.brandId = brandId;
      renderLogView();
    });
  } else {
    ui.brandId = brandId;
    renderLogView();
  }
}

function handleProductSelected(productId, logPrefill = null) {
  const product = getProductById(productId);
  if (!product) return;

  recordUsage({
    productId: product.id,
    brandId: product.brandId,
    categoryId: product.categoryId,
    manufacturer: product.manufacturer,
    distributor: !product.needsVerification ? product.effectiveDistributor : '',
    weight: 1
  });

  if (product.needsVerification) {
    openDistributorPrompt(product.brandId, () => {
      openLogSheet(productId, logPrefill);
    });
  } else {
    openLogSheet(productId, logPrefill);
  }
}

function openDistributorPrompt(brandId, onDone) {
  const brand = getBrandById(brandId);
  if (!brand) return;

  ui.pendingDistributorBrandId = brandId;
  ui.afterDistributorCallback = onDone || null;

  document.getElementById('distSheetTitle').textContent = brand.needsVerification
    ? t('dist.verifyTitle', { name: brand.name })
    : t('dist.titleFor', { name: brand.name });
  document.getElementById('distSheetSubtitle').textContent = brand.needsVerification
    ? t('dist.verifySub', { model: brand.distribution_model })
    : t('dist.currentSub', { name: brand.effectiveDistributor });

  const suggestedWrap = document.getElementById('suggestedDistWrap');
  const suggestedNameEl = document.getElementById('suggestedDistName');
  const confirmBtn = document.getElementById('btnConfirmSuggestedDist');
  const hasSuggestion = brand.default_distributor &&
    brand.default_distributor !== 'Unassigned' &&
    (brand.needsVerification || brand.confirmedDistributor !== brand.default_distributor);

  if (hasSuggestion) {
    suggestedNameEl.textContent = brand.default_distributor;
    suggestedWrap.classList.remove('hidden');
    confirmBtn.onclick = () => saveDistributorChoice(brand.default_distributor);
  } else {
    suggestedWrap.classList.add('hidden');
    confirmBtn.onclick = null;
  }

  const input = document.getElementById('newDistributorInput');
  input.value = brand.confirmedDistributor || (brand.default_distributor !== 'Unassigned' ? brand.default_distributor : '');

  const topDists = getAllDistributorsRanked().slice(0, 8);
  const existingSection = document.getElementById('existingDistSection');
  const chipsContainer = document.getElementById('savedDistChips');

  if (topDists.length > 0) {
    existingSection.classList.remove('hidden');
    chipsContainer.innerHTML = topDists.map((name) => `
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
}

function saveDistributorChoice(rawName) {
  const name = String(rawName || '').trim();
  if (!name) {
    showToast(t('dist.requiredToast'));
    return;
  }
  const brand = getBrandById(ui.pendingDistributorBrandId);
  const res = setBrandDistributor(ui.pendingDistributorBrandId, name, { updateOpenReturns: true });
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

// ---------- Dual Logging Sheet + Unit-Aware Price Calculator ----------
function getActiveLogUnit() {
  if (ui.logType === 'damaged') return 'pcs';
  return document.getElementById('expiryUnitSelect').value || 'pcs';
}

function getActiveLogUnitSingular(unit) {
  if (ui.logType === 'damaged') return getUnitLabel('damaged', 1);
  return getUnitLabel(unit, 1);
}

function getActiveLogQty() {
  const inputId = ui.logType === 'damaged' ? 'damagedQtyInput' : 'expiryQtyInput';
  return Math.max(1, parseInt(document.getElementById(inputId).value, 10) || 1);
}

function renderPriceCalcBar(barId, qty, unit, rawPriceStr, isDamaged = false) {
  const cur = getCurrency();
  const unitPrice = rawPriceStr === '' ? 0 : roundMoney(parseFloat(rawPriceStr), cur);
  const unitDisplay = isDamaged
    ? getUnitLabel('damaged', qty)
    : getUnitLabel(unit, qty);

  const bar = document.getElementById(barId);
  if (!bar) return;

  if (unitPrice > 0) {
    const total = roundMoney(qty * unitPrice, cur);
    bar.classList.remove('muted');
    bar.innerHTML = `
      <span class="calc-total-formula">${qty} ${esc(unitDisplay)} &times; ${esc(formatMoney(unitPrice, cur))}</span>
      <span class="calc-total-value">${esc(formatMoney(total, cur))}</span>
    `;
  } else {
    bar.classList.add('muted');
    bar.innerHTML = `
      <span class="calc-total-formula">${qty} ${esc(unitDisplay)}</span>
      <span class="calc-total-value">${esc(t('editor.priceOptional'))}</span>
    `;
  }
}

function updateLogPriceCalcSummary() {
  const qty = getActiveLogQty();
  const unit = getActiveLogUnit();
  const rawPrice = document.getElementById('logUnitPriceInput').value.trim();
  renderPriceCalcBar('logPriceCalcSummary', qty, unit, rawPrice, ui.logType === 'damaged');
}

function updateProdPriceCalcSummary() {
  const qtyEl = document.getElementById('prodQtyInput');
  const unitEl = document.getElementById('prodUnitSelect');
  const priceEl = document.getElementById('prodUnitPrice');
  const labelEl = document.getElementById('prodUnitPriceLabel');
  const badgeEl = document.getElementById('prodCurrencyBadge');
  if (!qtyEl || !unitEl || !priceEl) return;

  const qty = Math.max(1, parseInt(qtyEl.value, 10) || 1);
  const isDamaged = ui.editorMode === 'add' && ui.editorLogType === 'damaged';
  const unit = isDamaged ? 'pcs' : (unitEl.value || 'pcs');
  const cur = getCurrency();
  if (labelEl) labelEl.textContent = t('editor.unitPriceLabel', { unit: getUnitLabel(unit, 1) });
  if (badgeEl) badgeEl.textContent = cur;
  renderPriceCalcBar('prodPriceCalcSummary', qty, unit, priceEl.value.trim(), isDamaged);
}

function setEditorLogType(type) {
  const next = type === 'damaged' ? 'damaged' : 'expiry';
  ui.editorLogType = next;
  document.getElementById('prodSegExpiry')?.classList.toggle('active', next === 'expiry');
  document.getElementById('prodSegDamaged')?.classList.toggle('active', next === 'damaged');
  document.getElementById('prodExpiryDateGroup')?.classList.toggle('hidden', next !== 'expiry');
  document.getElementById('prodUnitWrap')?.classList.toggle('hidden', next !== 'expiry');
  document.getElementById('prodPackSizeWrap')?.classList.toggle('hidden', next !== 'damaged');
  const qtyLabel = document.getElementById('prodQtyLabel');
  if (qtyLabel) qtyLabel.textContent = next === 'damaged' ? t('log.damagedUnits') : t('editor.quantity');
  updateProdPriceCalcSummary();
}

function syncLogUnitPriceForUnit(product, overridePrice = null) {
  const unit = getActiveLogUnit();
  const singular = getActiveLogUnitSingular(unit);
  const cur = getCurrency();
  document.getElementById('logUnitPriceLabel').textContent = t('editor.unitPriceLabel', { unit: singular });
  document.getElementById('logCurrencyBadge').textContent = cur;

  if (overridePrice !== null && Number(overridePrice) > 0) {
    document.getElementById('logUnitPriceInput').value = String(overridePrice);
  } else {
    const saved = product ? getProductUnitPrice(product, unit) : null;
    document.getElementById('logUnitPriceInput').value = saved !== null ? String(saved) : '';
  }
  updateLogPriceCalcSummary();
}

function openLogSheet(productId, prefill = null) {
  const product = getProductById(productId);
  if (!product) return;

  ui.logProductId = productId;
  ui.logType = 'expiry';
  ui.logPhotoRef = ui.pendingPhotoRef || null;

  const thumbContainer = document.getElementById('logSheetThumb');
  const thumbSrc = resolveImageSrc(product.imageUrl);
  if (thumbSrc) {
    thumbContainer.innerHTML = `<img src="${esc(thumbSrc)}" alt="${esc(product.sku_name)}">`;
    thumbContainer.style.cursor = 'pointer';
    thumbContainer.onclick = () => openLightbox(thumbSrc, product.sku_name);
    const img = thumbContainer.querySelector('img');
    img?.addEventListener('error', () => {
      thumbContainer.innerHTML = getCategoryIconSvg(product.categoryIcon, 24);
      thumbContainer.onclick = null;
      thumbContainer.style.cursor = 'default';
    }, { once: true });
  } else {
    thumbContainer.innerHTML = getCategoryIconSvg(product.categoryIcon, 24);
    thumbContainer.onclick = null;
    thumbContainer.style.cursor = 'default';
  }

  document.getElementById('logSheetTitle').textContent = product.sku_name;
  const metaParts = [product.brand, product.size_flavor, product.manufacturer].filter(Boolean);
  document.getElementById('logSheetMeta').textContent = metaParts.join(' · ');

  const distBtn = document.getElementById('btnChangeLogDistributor');
  distBtn.classList.toggle('verify', product.needsVerification);
  distBtn.textContent = product.needsVerification
    ? t('log.verifyAgentBtn', { name: product.default_distributor !== 'Unassigned' ? product.default_distributor : t('filter.unassigned') })
    : t('log.agentPrefix', { name: product.effectiveDistributor });
  distBtn.onclick = () => {
    openDistributorPrompt(product.brandId, () => openLogSheet(productId, prefill));
  };

  const initQty = prefill?.quantity > 0 ? Math.max(1, parseInt(prefill.quantity, 10)) : 1;
  const initUnit = (prefill?.unit === 'packs' || prefill?.unit === 'cartons') ? prefill.unit : 'pcs';

  document.getElementById('expiryDateInput').value = addDaysIso(7);
  document.getElementById('expiryQtyInput').value = String(initQty);
  document.getElementById('expiryUnitSelect').value = initUnit;
  document.getElementById('damagedQtyInput').value = String(initQty);
  document.getElementById('packSizeInput').value = product.defaultPackSize ? String(product.defaultPackSize) : '';
  document.getElementById('logNoteInput').value = '';

  setLogType('expiry', prefill?.unitPrice > 0 ? prefill.unitPrice : null);
  renderLogPhotoPreview();
  openSheet('logSheet');
}

function setLogType(type, overridePrice = null) {
  ui.logType = type;
  document.getElementById('segExpiry').classList.toggle('active', type === 'expiry');
  document.getElementById('segDamaged').classList.toggle('active', type === 'damaged');
  document.getElementById('expiryFields').classList.toggle('hidden', type !== 'expiry');
  document.getElementById('damagedFields').classList.toggle('hidden', type !== 'damaged');
  const product = ui.logProductId ? getProductById(ui.logProductId) : null;
  syncLogUnitPriceForUnit(product, overridePrice);
}

function renderLogPhotoPreview() {
  const wrap = document.getElementById('logPhotoPreviewWrap');
  const label = document.getElementById('btnLogAttachPhotoLabel');
  const src = resolveImageSrc(ui.logPhotoRef);
  if (src) {
    document.getElementById('logPhotoPreview').src = src;
    wrap.classList.remove('hidden');
    label.textContent = t('log.changePhoto');
  } else {
    wrap.classList.add('hidden');
    label.textContent = t('log.attachPhoto');
  }
}

// ---------- Unified Visual-First Product Editor (Add & Edit) ----------
function populateCategorySelect() {
  const catSel = document.getElementById('prodCategory');
  const cats = getAllCategories();
  catSel.innerHTML = cats.map((c) => `<option value="${esc(c.id)}">${esc(getCategoryLabel(c.id, c.name))}</option>`).join('');
}

function updateMainBarcodeBadge() {
  const badge = document.getElementById('mainBarcodeCountBadge');
  if (!badge) return;
  const n = ui.editorBarcodes.length;
  badge.textContent = n === 0 ? t('editor.optional') : (n === 1 ? t('editor.oneCode') : t('editor.nCodes', { n }));
}

function updateSeeMoreHint() {
  const hint = document.getElementById('seeMoreMetaHint');
  if (!hint) return;
  const parts = [];
  const nameVal = document.getElementById('prodSkuName').value.trim();
  const sizeVal = document.getElementById('prodSizeFlavor').value.trim();
  const distVal = document.getElementById('prodDistributor').value.trim();
  if (nameVal) parts.push(nameVal);
  if (sizeVal) parts.push(sizeVal);
  if (distVal) parts.push(distVal);
  if (ui.editorBarcodes.length) parts.push(t('editor.nCodes', { n: ui.editorBarcodes.length }));
  hint.textContent = parts.length ? parts.join(' · ') : t('editor.seeMoreDefault');
}

function renderBarcodeChips() {
  const container = document.getElementById('barcodeChipsList');
  if (!ui.editorBarcodes.length) {
    container.innerHTML = `<span class="field-hint">${esc(t('editor.noBarcodes'))}</span>`;
    updateMainBarcodeBadge();
    updateSeeMoreHint();
    return;
  }

  container.innerHTML = ui.editorBarcodes.map((code, idx) => `
    <span class="barcode-chip">
      <span>${esc(code)}</span>
      <button type="button" class="barcode-chip-remove" data-remove-barcode-idx="${idx}" aria-label="${esc(t('btn.remove'))} ${esc(code)}">&times;</button>
    </span>
  `).join('');

  container.querySelectorAll('[data-remove-barcode-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeBarcodeIdx);
      ui.editorBarcodes.splice(idx, 1);
      renderBarcodeChips();
    });
  });

  updateMainBarcodeBadge();
  updateSeeMoreHint();
}

function appendBarcodeChip(rawCode) {
  const codes = normalizeBarcodes(rawCode);
  if (!codes.length) return false;
  let added = 0;
  for (const c of codes) {
    if (!ui.editorBarcodes.includes(c)) {
      ui.editorBarcodes.push(c);
      added += 1;
    }
  }
  renderBarcodeChips();
  return added > 0;
}

function renderEditorPhotoPreview() {
  const box = document.getElementById('btnProdPhoto');
  const emptyEl = document.getElementById('prodPhotoEmpty');
  const imgEl = document.getElementById('prodPhotoPreview');
  const changePill = document.getElementById('prodPhotoChangePill');
  const removeBtn = document.getElementById('btnRemoveProdPhoto');
  const urlVal = document.getElementById('prodImageUrl').value.trim();
  const src = resolveImageSrc(ui.editorPhotoRef) || urlVal || null;

  if (src) {
    imgEl.src = src;
    imgEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');
    changePill.classList.remove('hidden');
    removeBtn.classList.remove('hidden');
    box.classList.add('has-photo');
  } else {
    imgEl.src = '';
    imgEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    changePill.classList.add('hidden');
    removeBtn.classList.add('hidden');
    box.classList.remove('has-photo');
  }
}

function openProductEditorSheet(mode = 'add', productId = null, prefill = {}, afterSave = null) {
  populateCategorySelect();
  ui.editorMode = mode;
  ui.editorProductId = mode === 'edit' ? productId : null;
  ui.editorAfterSave = afterSave || null;
  ui.editorPhotoRef = null;

  const isEdit = mode === 'edit';
  const existing = isEdit ? getProductById(productId) : null;
  if (isEdit && !existing) {
    showToast('Product not found.');
    return;
  }

  document.getElementById('productEditorTitle').textContent = isEdit ? t('editor.editTitle') : t('editor.quickLogTitle');
  document.getElementById('productEditorSubtitle').textContent = isEdit ? t('editor.editSub') : t('editor.quickLogSub');
  document.getElementById('prodCurrencyBadge').textContent = getCurrency();

  const quickLogSec = document.getElementById('prodQuickLogSection');
  const noteGroup = document.getElementById('prodNoteGroup');
  quickLogSec?.classList.toggle('hidden', isEdit);
  noteGroup?.classList.toggle('hidden', isEdit);

  const catSel = document.getElementById('prodCategory');
  const wantedCat = existing ? existing.categoryId : (prefill.categoryId || ui.categoryId || 'drinks');
  if (catSel.querySelector(`option[value="${wantedCat}"]`)) {
    catSel.value = wantedCat;
  }

  document.getElementById('prodManufacturer').value = existing
    ? existing.manufacturer
    : (prefill.manufacturer || ui.manufacturerName || '');
  document.getElementById('prodBrand').value = existing ? existing.brand : (prefill.brand || '');

  // Show Qty + Unit/Pack + Live Total Bar on Add/Quick Log mode; clean single-unit price edit on Edit mode
  const addQtyRow = document.getElementById('prodAddQtyRow');
  const calcBar = document.getElementById('prodPriceCalcSummary');
  addQtyRow?.classList.toggle('hidden', isEdit);
  calcBar?.classList.toggle('hidden', isEdit);

  if (!isEdit) {
    document.getElementById('prodQtyInput').value = String(prefill.quantity > 0 ? prefill.quantity : 1);
    document.getElementById('prodUnitSelect').value = (prefill.unit === 'packs' || prefill.unit === 'cartons') ? prefill.unit : 'pcs';
    document.getElementById('prodExpiryDateInput').value = prefill.expiryDate || addDaysIso(7);
    document.getElementById('prodPackSizeInput').value = prefill.packSize ? String(prefill.packSize) : '';
    document.getElementById('prodNoteInput').value = prefill.note || '';
  }

  // Strict per-item pricing: strictly blank on Add unless explicitly passed in prefill
  const existingPcsPrice = existing ? getProductUnitPrice(existing, 'pcs') : null;
  document.getElementById('prodUnitPrice').value = existing
    ? (existingPcsPrice !== null ? String(existingPcsPrice) : '')
    : (prefill.unit_price > 0 ? String(prefill.unit_price) : '');

  if (isEdit) {
    document.getElementById('prodUnitPriceLabel').textContent = t('editor.unitPriceLabel', { unit: getUnitLabel('pcs', 1) });
  } else {
    setEditorLogType(prefill.logType === 'damaged' ? 'damaged' : 'expiry');
  }

  // Fields inside collapsed "See more"
  document.getElementById('prodSkuName').value = existing
    ? (existing.sku_name === existing.brand ? '' : existing.sku_name)
    : (prefill.sku_name || prefill.name || '');
  document.getElementById('prodSizeFlavor').value = existing ? existing.size_flavor : (prefill.size_flavor || prefill.variant || '');

  const existingDist = existing ? (existing.effectiveDistributor || existing.distributor || 'Unassigned') : '';
  document.getElementById('prodDistributor').value = existing
    ? (existingDist === 'Unassigned' ? '' : existingDist)
    : (prefill.default_distributor || prefill.distributor || '');
  document.getElementById('prodDistModel').value = existing
    ? existing.distribution_model
    : (prefill.distribution_model || 'Multi-Agent (Verify)');

  ui.editorBarcodes = existing
    ? [...existing.barcodes]
    : normalizeBarcodes(prefill.barcodes || prefill.barcode || []);
  document.getElementById('prodBarcodeAddInput').value = '';
  renderBarcodeChips();

  const imgRef = existing ? existing.image_url : (prefill.image_url || prefill.imageUrl || '');
  if (imgRef && imgRef.startsWith('idb:')) {
    ui.editorPhotoRef = imgRef;
    document.getElementById('prodImageUrl').value = '';
  } else if (!isEdit && !imgRef && ui.pendingPhotoRef) {
    ui.editorPhotoRef = ui.pendingPhotoRef;
    document.getElementById('prodImageUrl').value = '';
  } else {
    document.getElementById('prodImageUrl').value = imgRef || '';
  }
  renderEditorPhotoPreview();

  const seeMore = document.getElementById('prodSeeMoreDetails');
  seeMore.open = !isEdit && Boolean(prefill.sku_name || prefill.name || prefill.size_flavor || prefill.barcodes?.length);
  updateSeeMoreHint();

  const extraActions = document.getElementById('editProductExtraActions');
  const addFooter = document.getElementById('addModeFooter');
  const editFooter = document.getElementById('editModeFooter');
  extraActions.classList.toggle('hidden', !isEdit);
  addFooter.classList.toggle('hidden', isEdit);
  editFooter.classList.toggle('hidden', !isEdit);

  if (isEdit) {
    const directHidden = isProductHidden(existing.id, null);
    document.getElementById('btnToggleHideProduct').textContent = directHidden ? t('btn.restoreProduct') : t('btn.hideProduct');
  }

  openSheet('productEditorSheet');
}

function submitProductEditor(andLog) {
  const brand = document.getElementById('prodBrand').value.trim();
  const categoryId = document.getElementById('prodCategory').value;
  const manufacturer = document.getElementById('prodManufacturer').value.trim();
  const rawPrice = document.getElementById('prodUnitPrice').value.trim();
  const addQty = Math.max(1, parseInt(document.getElementById('prodQtyInput').value, 10) || 1);
  const isAddQuickLog = ui.editorMode === 'add' && Boolean(andLog) && !ui.editorAfterSave;
  const isDamagedLog = ui.editorMode === 'add' && ui.editorLogType === 'damaged';
  const addUnit = isDamagedLog ? 'pcs' : (document.getElementById('prodUnitSelect').value || 'pcs');
  const expiryDate = document.getElementById('prodExpiryDateInput').value;
  const packSizeRaw = parseInt(document.getElementById('prodPackSizeInput').value, 10);
  const noteText = document.getElementById('prodNoteInput').value.trim();
  const skuName = document.getElementById('prodSkuName').value.trim();
  const sizeFlavor = document.getElementById('prodSizeFlavor').value.trim();
  const defaultDistributor = document.getElementById('prodDistributor').value.trim();
  const distributionModel = document.getElementById('prodDistModel').value;
  const imageUrlField = document.getElementById('prodImageUrl').value.trim();

  const pendingBarcode = document.getElementById('prodBarcodeAddInput').value.trim();
  if (pendingBarcode) {
    appendBarcodeChip(pendingBarcode);
    document.getElementById('prodBarcodeAddInput').value = '';
  }

  if (!brand) {
    showToast(t('editor.brandRequired'));
    document.getElementById('prodBrand').focus();
    return;
  }

  if (isAddQuickLog && ui.editorLogType === 'expiry' && !expiryDate) {
    showToast(t('log.needExpiry'));
    document.getElementById('prodExpiryDateInput').focus();
    return;
  }

  const cur = getCurrency();
  const parsedPrice = rawPrice === '' ? null : roundMoney(parseFloat(rawPrice), cur);
  const usedPhotoRef = ui.editorPhotoRef;
  const payload = {
    sku_name: skuName, // optional; catalog.js defaults cleanly to brand
    size_flavor: sizeFlavor, // optional; stays '' when empty
    categoryId,
    manufacturer,
    brand,
    default_distributor: defaultDistributor || 'Unassigned',
    distribution_model: distributionModel,
    barcodes: [...ui.editorBarcodes],
    image_url: usedPhotoRef || imageUrlField || '',
    unit_price: parsedPrice && parsedPrice > 0 ? parsedPrice : null,
    price_unit: ui.editorMode === 'add' ? addUnit : 'pcs'
  };

  try {
    let saved;
    if (ui.editorMode === 'edit' && ui.editorProductId) {
      saved = updateProduct(ui.editorProductId, payload);
      showToast(t('editor.updatedToast', { name: saved.sku_name }));
    } else {
      saved = addCustomProduct(payload);
      if (!isAddQuickLog) {
        showToast(t('editor.savedToast', { name: saved.sku_name }));
      }
    }

    const cb = ui.editorAfterSave;
    ui.editorAfterSave = null;
    ui.editorPhotoRef = null;

    if (isAddQuickLog && saved) {
      const unitPrice = parsedPrice && parsedPrice > 0 ? parsedPrice : 0;
      const entry = {
        type: ui.editorLogType,
        productId: saved.id,
        brandId: saved.brandId,
        brandName: saved.brand,
        productName: saved.sku_name,
        variantLabel: saved.size_flavor,
        categoryName: saved.category,
        subCategoryName: saved.subgroup || '',
        distributor: saved.needsVerification ? 'Unassigned' : saved.effectiveDistributor,
        unitPrice,
        currency: cur,
        note: noteText,
        photoDataUrl: saved.image_url || usedPhotoRef || null
      };

      if (ui.editorLogType === 'expiry') {
        entry.expiryDate = expiryDate;
        entry.quantity = addQty;
        entry.unit = addUnit;
        entry.totalPrice = roundMoney(addQty * unitPrice, cur);
      } else {
        entry.damagedCount = addQty;
        entry.packSize = packSizeRaw > 0 ? packSizeRaw : null;
        entry.unit = 'pcs';
        entry.totalPrice = roundMoney(addQty * unitPrice, cur);
      }

      const logRes = addLog(entry);
      if (!logRes.ok) {
        showToast(logRes.error || 'Could not save entry.');
        return;
      }

      if (unitPrice > 0) {
        setProductUnitPrice(saved.id, unitPrice, addUnit);
      }

      recordUsage({
        productId: saved.id,
        brandId: saved.brandId,
        categoryId: saved.categoryId,
        manufacturer: saved.manufacturer,
        distributor: !saved.needsVerification ? saved.effectiveDistributor : '',
        weight: 2
      });

      if (ui.pendingPhotoRef && usedPhotoRef === ui.pendingPhotoRef) {
        ui.pendingPhotoRef = null;
        renderPendingPhotoBanner();
      }

      closeAllSheets();
      renderLogView();
      showToast(t('log.addedToast', { name: saved.sku_name }));
      return;
    }

    closeAllSheets();
    renderLogView();

    if (typeof cb === 'function') {
      cb(saved);
    }
  } catch (err) {
    showToast(err.message || 'Could not save product.');
  }
}

// ---------- Brand & Distributor Manager Sheet ----------
function openEditBrandSheet(brandId, afterSave = null) {
  const brand = getBrandById(brandId);
  if (!brand) return;

  ui.editBrandId = brandId;
  ui.editBrandAfterSave = afterSave || null;

  document.getElementById('editBrandTitle').textContent = t('brandSheet.title', { name: brand.name });
  document.getElementById('editBrandSubtitle').textContent = t('brandSheet.sub');
  document.getElementById('editBrandName').value = brand.name;
  document.getElementById('editBrandMfg').value = brand.manufacturer;
  document.getElementById('editBrandDist').value = brand.effectiveDistributor === 'Unassigned' ? '' : brand.effectiveDistributor;
  document.getElementById('editBrandModel').value = brand.distribution_model;
  document.getElementById('editBrandUpdateReturns').checked = true;
  document.getElementById('btnToggleHideBrand').textContent = brand.isHidden
    ? t('btn.restoreBrand')
    : t('btn.hideBrand');

  openSheet('editBrandSheet');
}

// ---------- Barcode Scanner & Open Food Facts Lookup ----------
function openScanner(target = 'lookup') {
  ui.scannerTarget = target;
  document.getElementById('scannerSubtitle').textContent = target === 'productChip'
    ? t('scanner.chipSub')
    : t('scanner.lookupSub');
  document.getElementById('manualBarcodeInput').value = '';
  document.getElementById('scannerStatus').textContent = t('scanner.starting');
  openSheet('scannerSheet');

  startBarcodeScanner(
    'barcodeReader',
    (code) => handleBarcodeDetected(code),
    (errMsg) => {
      document.getElementById('scannerStatus').textContent = errMsg;
    }
  ).then((started) => {
    if (started) {
      document.getElementById('scannerStatus').textContent = t('scanner.pointCamera');
    }
  });
}

async function handleBarcodeDetected(rawCode) {
  const code = String(rawCode || '').trim().replace(/\s+/g, '');
  if (!code) return;

  await stopBarcodeScanner();

  if (ui.scannerTarget === 'productChip') {
    const added = appendBarcodeChip(code);
    openSheet('productEditorSheet');
    showToast(added ? t('scanner.attachedToast', { code }) : t('scanner.duplicateToast', { code }));
    return;
  }

  // 1. Check local catalog (multi-origin barcodes array)
  const localMatch = findProductByBarcode(code);
  if (localMatch) {
    closeAllSheets();
    showToast(t('scanner.foundLocal', { name: localMatch.sku_name }));
    handleProductSelected(localMatch.id);
    return;
  }

  // 2. Fallback to Open Food Facts v2 API
  document.getElementById('scannerStatus').textContent = t('scanner.searchingOff', { code });
  const result = await lookupOpenFoodFacts(code);

  if (result.found) {
    openProductEditorSheet('add', null, {
      sku_name: result.name,
      brand: result.brand,
      size_flavor: result.variant,
      categoryId: result.categoryId,
      barcodes: [code],
      image_url: result.imageUrl
    });
    showToast(t('scanner.foundOnline'));
  } else {
    openProductEditorSheet('add', null, { barcodes: [code] });
    showToast(result.offline ? t('scanner.offlineAdd') : t('scanner.notFoundOnline'));
  }
}

// ---------- Rendering: Manager Return Queue ----------
function sortReturnItems(items, sortBy) {
  const list = [...items];
  switch (sortBy) {
    case 'value':
      return list.sort((a, b) => getItemTotalValue(b) - getItemTotalValue(a) || getEffectiveQty(b) - getEffectiveQty(a));
    case 'qty':
      return list.sort((a, b) => getEffectiveQty(b) - getEffectiveQty(a) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    case 'newest':
      return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    case 'distributor':
      return list.sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    case 'expiry':
    default:
      return list.sort((a, b) => {
        const aDate = a.type === 'expiry' && a.expiryDate ? a.expiryDate : '9999-12-31';
        const bDate = b.type === 'expiry' && b.expiryDate ? b.expiryDate : '9999-12-31';
        if (aDate !== bDate) return aDate.localeCompare(bDate);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }
}

function sortDistributorGroups(groupKeys, grouped, sortBy) {
  return [...groupKeys].sort((a, b) => {
    if (a === NEEDS_VERIFY_GROUP_KEY) return -1;
    if (b === NEEDS_VERIFY_GROUP_KEY) return 1;

    const aItems = grouped.get(a);
    const bItems = grouped.get(b);

    if (sortBy === 'value') {
      const sumVal = (arr) => arr.reduce((sum, item) => sum + getItemTotalValue(item), 0);
      const diff = sumVal(bItems) - sumVal(aItems);
      if (diff !== 0) return diff;
    } else if (sortBy === 'expiry') {
      const soonest = (arr) => arr.reduce((min, item) => {
        const val = item.type === 'expiry' && item.expiryDate ? item.expiryDate : '9999-12-31';
        return val < min ? val : min;
      }, '9999-12-31');
      const diff = soonest(aItems).localeCompare(soonest(bItems));
      if (diff !== 0) return diff;
    } else if (sortBy === 'qty') {
      const total = (arr) => arr.reduce((sum, item) => sum + getEffectiveQty(item), 0);
      const diff = total(bItems) - total(aItems);
      if (diff !== 0) return diff;
    } else if (sortBy === 'newest') {
      const newest = (arr) => arr.reduce((max, item) => ((item.createdAt || '') > max ? (item.createdAt || '') : max), '');
      const diff = newest(bItems).localeCompare(newest(aItems));
      if (diff !== 0) return diff;
    }

    return a.localeCompare(b);
  });
}

function renderReturnsView() {
  const sortSelect = document.getElementById('returnsSortSelect');
  if (sortSelect) sortSelect.value = ui.returnsSort;

  const pending = getState().logs.filter((l) => l.status === 'pending');
  const totalMetrics = summarizeLogMetrics(pending);

  const grouped = new Map();
  const groupLabels = new Map();
  for (const item of pending) {
    const routing = getReturnRouting(item);
    if (!grouped.has(routing.groupKey)) {
      grouped.set(routing.groupKey, []);
      groupLabels.set(routing.groupKey, routing.displayGroup);
    }
    grouped.get(routing.groupKey).push({ item, routing });
  }

  for (const [key, entries] of grouped.entries()) {
    const sortedItems = sortReturnItems(entries.map((e) => e.item), ui.returnsSort);
    const byId = new Map(entries.map((e) => [e.item.id, e]));
    grouped.set(key, sortedItems.map((it) => byId.get(it.id)));
  }

  const groupKeys = sortDistributorGroups(
    Array.from(grouped.keys()),
    new Map(Array.from(grouped.entries()).map(([k, v]) => [k, v.map((e) => e.item)])),
    ui.returnsSort
  );

  const summary = document.getElementById('returnsSummary');
  summary.classList.add('four-col');
  summary.innerHTML = `
    <div class="summary-box">
      <div class="summary-value">${totalMetrics.count}</div>
      <div class="summary-label">${esc(t('returns.pending'))}</div>
    </div>
    <div class="summary-box">
      <div class="summary-value warn">${totalMetrics.totalUnits}</div>
      <div class="summary-label">${esc(t('returns.totalUnits'))}</div>
    </div>
    <div class="summary-box">
      <div class="summary-value money">${esc(totalMetrics.formattedValue)}</div>
      <div class="summary-label">${esc(t('returns.totalValue'))}</div>
    </div>
    <div class="summary-box">
      <div class="summary-value">${groupKeys.length}</div>
      <div class="summary-label">${esc(t('returns.suppliers'))}</div>
    </div>
  `;

  const container = document.getElementById('returnsList');
  if (!pending.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </div>
        <h3>${esc(t('returns.emptyTitle'))}</h3>
        <p>${esc(t('returns.emptySub'))}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = groupKeys.map((groupKey) => {
    const entries = grouped.get(groupKey);
    const label = groupLabels.get(groupKey);
    const isVerifyGroup = groupKey === NEEDS_VERIFY_GROUP_KEY;
    const gm = summarizeLogMetrics(entries.map((e) => e.item));

    return `
      <article class="dist-group-card${isVerifyGroup ? ' verify-group' : ''}">
        <div class="dist-group-header">
          <div class="dist-group-top">
            <div>
              <h3 class="dist-group-name">${esc(label)}</h3>
              <div class="dist-group-stats">
                ${esc(t('returns.groupStats', { n: entries.length, units: gm.totalUnits }))}${gm.hasValue ? ` &middot; <strong>${esc(gm.formattedValue)}</strong>` : ''}
                ${isVerifyGroup ? esc(t('returns.confirmOnceHint')) : ''}
              </div>
            </div>
            ${isVerifyGroup ? `<span class="pill pill-verify">${esc(t('filter.verifyAgent'))}</span>` : ''}
          </div>
          <button type="button" class="wa-btn" data-copy-wa="${esc(groupKey)}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            ${esc(t('returns.copyWhatsApp', { n: entries.length }))}
          </button>
        </div>
        <div>
          ${entries.map(({ item, routing }) => renderReturnItemHtml(item, routing)).join('')}
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-copy-wa]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.copyWa;
      const entries = grouped.get(key) || [];
      const label = groupLabels.get(key) || t('filter.unassigned');
      const text = formatWhatsAppReturnList(label, entries.map((e) => e.item), getCurrency());
      const ok = await copyTextToClipboard(text);
      showToast(ok ? t('returns.copiedWa', { name: label }) : t('returns.copyFailed'));
    });
  });

  container.querySelectorAll('[data-resolve-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { resolveId, resolution } = btn.dataset;
      resolveLog(resolveId, resolution);
      showToast(resolution === 'returned' ? t('returns.markedReturned') : t('returns.markedReplaced'));
    });
  });

  container.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      deleteLog(btn.dataset.deleteId);
      showToast(t('returns.entryRemoved'));
    });
  });

  container.querySelectorAll('[data-assign-brand]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openDistributorPrompt(btn.dataset.assignBrand, () => renderReturnsView());
    });
  });

  container.querySelectorAll('[data-view-photo]').forEach((el) => {
    el.addEventListener('click', () => openLightbox(el.dataset.viewPhoto, el.dataset.photoTitle));
  });

  bindThumbFallbacks(container);
}

function renderReturnItemHtml(item, routing) {
  let badgeHtml = '';
  if (item.type === 'expiry') {
    const days = getDaysUntil(item.expiryDate);
    if (days !== null && days < 0) {
      badgeHtml = `<span class="pill pill-danger">${esc(t('badge.expiredDate', { date: formatShortDate(item.expiryDate) }))}</span>`;
    } else if (days !== null && days <= 7) {
      badgeHtml = `<span class="pill pill-danger">${esc(t('badge.expIn', { days, date: formatShortDate(item.expiryDate) }))}</span>`;
    } else {
      badgeHtml = `<span class="pill pill-warning">${esc(t('badge.expDate', { date: formatShortDate(item.expiryDate) }))}</span>`;
    }
    badgeHtml += `<span class="pill pill-neutral">${item.quantity} ${esc(getUnitLabel(item.unit, item.quantity))}</span>`;
  } else {
    const packText = item.packSize ? t('badge.inPackOf', { n: item.packSize }) : '';
    badgeHtml = `<span class="pill pill-danger">${esc(t('badge.damaged', { n: item.damagedCount, pack: packText }))}</span>`;
  }

  const brandLabel = routing.brandName || item.brandName || '';
  const subParts = [
    brandLabel && brandLabel.toLowerCase() !== (item.productName || '').toLowerCase() ? brandLabel : '',
    item.variantLabel
  ].filter(Boolean);
  return `
    <div class="return-item">
      <div class="return-item-main">
        ${renderThumbHtml({
          imageRef: getLogThumbRef(item),
          fallbackIcon: getLogIcon(item),
          alt: item.productName,
          clickable: true,
          title: item.productName
        })}
        <div class="return-item-info">
          <div class="return-item-title">${esc(item.productName)}</div>
          ${subParts.length ? `<div class="return-item-variant">${esc(subParts.join(' · '))}</div>` : ''}
          <div class="return-item-meta">
            ${badgeHtml}
            ${formatItemPricePillHtml(item)}
            ${routing.needsVerification
              ? `<button type="button" class="pill pill-verify" style="cursor:pointer;" data-assign-brand="${esc(item.brandId)}">${esc(t('filter.verifyAgent'))}${routing.suggestedAgent ? ` (${esc(routing.suggestedAgent)})` : ''}</button>`
              : ''}
          </div>
        </div>
      </div>
      ${item.note ? `<div class="return-item-note">${esc(item.note)}</div>` : ''}
      <div class="return-item-actions">
        <button type="button" class="action-btn primary" data-resolve-id="${esc(item.id)}" data-resolution="returned">${esc(t('btn.returnedRefunded'))}</button>
        <button type="button" class="action-btn subtle" data-resolve-id="${esc(item.id)}" data-resolution="replaced">${esc(t('btn.replaced'))}</button>
        <button type="button" class="action-btn icon-only" data-delete-id="${esc(item.id)}" aria-label="${esc(t('btn.deleteEntryAria'))}">${trashSvg()}</button>
      </div>
    </div>
  `;
}

// ---------- Rendering: Archive View ----------
function renderHistoryView() {
  const sortSelect = document.getElementById('historySortSelect');
  if (sortSelect) sortSelect.value = ui.historySort;

  const allResolved = getState().logs.filter((l) => l.status !== 'pending');
  allResolved.sort((a, b) => {
    const tA = new Date(a.resolvedAt || a.createdAt).getTime() || 0;
    const tB = new Date(b.resolvedAt || b.createdAt).getTime() || 0;
    if (ui.historySort === 'oldest') return tA - tB;
    if (ui.historySort === 'distributor') {
      const cmp = (a.distributor || 'Unassigned').localeCompare(b.distributor || 'Unassigned');
      if (cmp !== 0) return cmp;
      return tB - tA;
    }
    return tB - tA;
  });

  const filtered = ui.historyFilter === 'all'
    ? allResolved
    : allResolved.filter((l) => l.status === ui.historyFilter);

  const hm = summarizeLogMetrics(filtered);
  const histSummary = document.getElementById('historySummary');
  if (histSummary) {
    histSummary.innerHTML = `
      <div class="summary-box">
        <div class="summary-value">${hm.count}</div>
        <div class="summary-label">${esc(t('archive.resolved'))}</div>
      </div>
      <div class="summary-box">
        <div class="summary-value warn">${hm.totalUnits}</div>
        <div class="summary-label">${esc(t('archive.totalUnits'))}</div>
      </div>
      <div class="summary-box">
        <div class="summary-value money">${esc(hm.formattedValue)}</div>
        <div class="summary-label">${esc(t('archive.valueRecovered'))}</div>
      </div>
    `;
  }

  const container = document.getElementById('historyList');
  if (!filtered.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="21 8 21 21 3 21 3 8"></polyline><rect x="1" y="3" width="22" height="5" rx="1"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>
        </div>
        <h3>${esc(t('archive.emptyTitle'))}</h3>
        <p>${esc(t('archive.emptySub'))}</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map((item) => {
    const statusLabel = item.status === 'returned' ? t('archive.returned') : t('archive.replaced');
    const detail = item.type === 'expiry'
      ? `${item.quantity} ${getUnitLabel(item.unit, item.quantity)} · ${t('wa.exp')} ${formatShortDate(item.expiryDate)}`
      : t('badge.brokenUnits', { n: item.damagedCount, pack: item.packSize ? t('badge.inPackOf', { n: item.packSize }) : '' });
    const subParts = [item.variantLabel, item.distributor].filter(Boolean);

    return `
      <article class="history-card">
        <div class="return-item-main">
          ${renderThumbHtml({
            imageRef: getLogThumbRef(item),
            fallbackIcon: getLogIcon(item),
            alt: item.productName,
            clickable: true,
            title: item.productName
          })}
          <div class="return-item-info">
            <div class="return-item-title">${esc(item.productName)}</div>
            <div class="return-item-variant">${esc(subParts.join(' · '))}</div>
            <div class="return-item-meta">
              <span class="pill pill-assigned">${esc(statusLabel)}</span>
              <span class="pill pill-neutral">${esc(detail)}</span>
              ${formatItemPricePillHtml(item)}
            </div>
          </div>
        </div>
        ${item.note ? `<div class="return-item-note">${esc(item.note)}</div>` : ''}
        <div class="history-card-footer">
          <span>${esc(t('archive.resolvedAt', { date: formatDateTime(item.resolvedAt) }))}</span>
          <button type="button" class="text-btn" style="color:var(--primary);" data-reopen-id="${esc(item.id)}">${esc(t('btn.moveBack'))}</button>
        </div>
      </article>
    `;
  }).join('');

  container.querySelectorAll('[data-reopen-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      reopenLog(btn.dataset.reopenId);
      showToast(t('archive.movedBack'));
    });
  });

  container.querySelectorAll('[data-view-photo]').forEach((el) => {
    el.addEventListener('click', () => openLightbox(el.dataset.viewPhoto, el.dataset.photoTitle));
  });

  bindThumbFallbacks(container);
}

function openLightbox(src, title) {
  document.getElementById('photoSheetTitle').textContent = title || t('photo.titleDefault');
  document.getElementById('lightboxImage').src = src;
  openSheet('photoSheet');
}

function updateCloudUi() {
  const statusEl = document.getElementById('cloudSyncStatus');
  const authBtn = document.getElementById('btnCloudAuth');
  const headerEl = document.getElementById('headerStatusText');
  const user = getCloudUser();

  if (user) {
    const label = user.displayName || t('settings.signedIn');
    if (statusEl) statusEl.textContent = t('settings.syncedAs', { name: label });
    if (authBtn) {
      authBtn.textContent = t('settings.signOut');
      authBtn.classList.remove('btn-primary');
      authBtn.classList.add('btn-outline');
      authBtn.disabled = false;
    }
    if (headerEl) headerEl.textContent = '';
  } else {
    if (statusEl) statusEl.textContent = isFirebaseReady() ? t('settings.localSignIn') : t('settings.localOffline');
    if (authBtn) {
      authBtn.textContent = t('settings.signIn');
      authBtn.classList.add('btn-primary');
      authBtn.classList.remove('btn-outline');
      authBtn.disabled = !isFirebaseReady();
    }
    if (headerEl) headerEl.textContent = '';
  }
}

// ---------- Settings & Brand Manager ----------
function renderSettingsHiddenSection() {
  const hiddenCounts = getHiddenCounts();
  document.getElementById('toggleShowHidden').checked = ui.showHidden;
  document.getElementById('hiddenItemsSummary').textContent =
    t('settings.hiddenSummary', { products: hiddenCounts.products, brands: hiddenCounts.brands });

  const detailsEl = document.getElementById('hiddenItemsDetails');
  const listEl = document.getElementById('hiddenItemsList');

  if (hiddenCounts.total === 0) {
    detailsEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  detailsEl.classList.remove('hidden');
  const { brands, products } = getHiddenEntities();
  listEl.innerHTML = [
    ...brands.map((b) => `
      <div class="mapping-row">
        <div class="mapping-row-info">
          <strong>${esc(b.name)}</strong>
          <span>${esc(t('settings.hiddenBrandLabel'))}</span>
        </div>
        <button type="button" class="text-btn" style="color:var(--primary);" data-restore-brand="${esc(b.id)}">${esc(t('btn.restore'))}</button>
      </div>
    `),
    ...products.map((p) => `
      <div class="mapping-row">
        <div class="mapping-row-info">
          <strong>${esc(p.sku_name)}</strong>
          <span>${esc([p.brand, p.size_flavor].filter(Boolean).join(' · '))}</span>
        </div>
        <button type="button" class="text-btn" style="color:var(--primary);" data-restore-product="${esc(p.id)}">${esc(t('btn.restore'))}</button>
      </div>
    `)
  ].join('');

  listEl.querySelectorAll('[data-restore-brand]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleHideBrand(btn.dataset.restoreBrand, false);
      renderSettingsHiddenSection();
      showToast(t('settings.brandRestoredToast'));
    });
  });

  listEl.querySelectorAll('[data-restore-product]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleHideProduct(btn.dataset.restoreProduct, false);
      renderSettingsHiddenSection();
      showToast(t('settings.productRestoredToast'));
    });
  });
}

function renderSettingsBrandManager() {
  const mappingsEl = document.getElementById('mappingsList');
  const q = ui.settingsBrandQuery.trim().toLowerCase();
  const allBrands = getAllBrandsRanked(true);
  const filtered = q
    ? allBrands.filter((b) =>
        `${b.name} ${b.manufacturer} ${b.effectiveDistributor} ${b.distribution_model}`.toLowerCase().includes(q)
      )
    : allBrands;

  const shown = filtered.slice(0, 60);
  if (!shown.length) {
    mappingsEl.innerHTML = `<p class="field-hint">${esc(t('settings.noBrandsMatch', { query: ui.settingsBrandQuery }))}</p>`;
    return;
  }

  mappingsEl.innerHTML = shown.map((b) => `
    <div class="mapping-row">
      <div class="mapping-row-info">
        <strong>${esc(b.name)}${b.isHidden ? ` · ${esc(t('browse.hidden'))}` : ''}</strong>
        <span>${esc(b.manufacturer)} &middot; ${b.needsVerification ? esc(t('filter.verifyAgent')) : esc(b.effectiveDistributor)}</span>
      </div>
      <button type="button" class="text-btn" style="color:var(--primary);" data-manage-brand="${esc(b.id)}">${esc(t('btn.edit'))}</button>
    </div>
  `).join('');

  mappingsEl.querySelectorAll('[data-manage-brand]').forEach((btn) => {
    btn.addEventListener('click', () => openEditBrandSheet(btn.dataset.manageBrand, () => openSettingsSheet()));
  });
}

function openSettingsSheet() {
  updateCloudUi();
  const { logs, brandDistributors } = getState();
  const mappedCount = Object.keys(brandDistributors).length;
  const lsKb = getStorageSizeKB();
  const idbStats = getIdbImageStats();
  const counts = getCatalogCounts({ includeHidden: true });

  document.getElementById('storageStats').innerHTML = `
    <span>${esc(t('settings.statsSkus', { n: counts.products }))}</span>
    <span>${esc(t('settings.statsBrands', { n: counts.brands }))}</span>
    <span>${esc(t('settings.statsLogs', { n: logs.length }))}</span>
    <span>${esc(t('settings.statsVerified', { n: mappedCount }))}</span>
    <span>${esc(t('settings.statsPhotos', { n: idbStats.count, kb: idbStats.approxKB }))}</span>
    <span>${esc(t('settings.statsLocal', { kb: lsKb }))}</span>
  `;

  document.getElementById('settingsLanguageSelect').value = getLanguage();
  document.getElementById('settingsCurrencySelect').value = getCurrency();
  const animToggle = document.getElementById('toggleStartupAnim');
  if (animToggle) animToggle.checked = getStartupAnimationEnabled();
  document.getElementById('settingsBrandSearch').value = ui.settingsBrandQuery;
  renderSettingsHiddenSection();
  renderSettingsBrandManager();
  openSheet('settingsSheet');
}

function applyCurrentLanguage() {
  const lang = getLanguage();
  setActiveLanguage(lang);
  applyLanguageToDom(lang);
  updateCloudUi();
  if (ui.activeTab === 'log') renderLogView();
  if (ui.activeTab === 'returns') renderReturnsView();
  if (ui.activeTab === 'history') renderHistoryView();
  if (ui.openSheet === 'settingsSheet') openSettingsSheet();
}

// ---------- Event Wiring ----------
function wireEvents() {
  // Bottom nav tabs via event delegation using closest('.nav-btn')
  document.getElementById('bottomNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-btn');
    if (btn?.dataset.tab) switchTab(btn.dataset.tab);
  });

  // Keyboard support for <label role="button"> file picker triggers
  document.querySelectorAll('label[role="button"]').forEach((lbl) => {
    lbl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const forId = lbl.getAttribute('for');
        if (forId) document.getElementById(forId)?.click();
      }
    });
  });

  // Cascading ("Differential Diagnosis") Pickers
  bindSearchablePicker('newDistributorInput', 'distSearchPickerList', getDistributorPickerOptions);

  bindSearchablePicker('prodManufacturer', 'prodMfgPicker', (q) => {
    const catId = document.getElementById('prodCategory').value;
    const cat = getCategoryById(catId);
    const catLabel = cat ? getCategoryLabel(cat.id, cat.name) : '';
    const res = getManufacturersForPicker({ categoryId: catId, query: q });
    return {
      ...res,
      primaryLabel: catLabel ? t('picker.inCategory', { name: catLabel }) : t('picker.companies'),
      otherLabel: t('picker.otherCategories')
    };
  }, (pickedMfg) => {
    if (ui.editorMode === 'add') {
      const currentBrand = document.getElementById('prodBrand').value.trim();
      if (currentBrand) {
        const meta = findBrandMetadata(currentBrand);
        if (meta && meta.brand.manufacturer.toLowerCase() !== pickedMfg.toLowerCase()) {
          document.getElementById('prodBrand').value = '';
        }
      }
    }
    updateSeeMoreHint();
  });

  const applyBrandAutoFill = (rawName) => {
    if (ui.editorMode !== 'add') return;
    const meta = findBrandMetadata(rawName);
    if (!meta) return;
    const { brand, primaryCategoryId } = meta;
    const catSel = document.getElementById('prodCategory');
    if (primaryCategoryId && catSel?.querySelector(`option[value="${primaryCategoryId}"]`)) {
      catSel.value = primaryCategoryId;
    }
    const mfgInput = document.getElementById('prodManufacturer');
    if (mfgInput) mfgInput.value = brand.manufacturer;
    const distInput = document.getElementById('prodDistributor');
    if (distInput && !distInput.value.trim()) {
      distInput.value = brand.effectiveDistributor === 'Unassigned' ? '' : brand.effectiveDistributor;
    }
    const modelSel = document.getElementById('prodDistModel');
    if (modelSel) modelSel.value = brand.distribution_model;
    updateSeeMoreHint();
  };

  bindSearchablePicker('prodBrand', 'prodBrandPicker', (q) => {
    const catId = document.getElementById('prodCategory').value;
    const mfg = document.getElementById('prodManufacturer').value.trim();
    const cat = getCategoryById(catId);
    const catLabel = cat ? getCategoryLabel(cat.id, cat.name) : '';
    const res = getBrandsForPicker({ categoryId: catId, manufacturer: mfg, query: q });
    return {
      ...res,
      primaryLabel: mfg ? t('picker.mfgBrands', { name: mfg }) : (catLabel ? t('picker.inCategory', { name: catLabel }) : t('picker.brands')),
      otherLabel: t('picker.otherCategories')
    };
  }, (pickedName) => {
    applyBrandAutoFill(pickedName);
    updateSeeMoreHint();
  });

  document.getElementById('prodBrand').addEventListener('change', (e) => applyBrandAutoFill(e.target.value));
  document.getElementById('prodBrand').addEventListener('blur', (e) => applyBrandAutoFill(e.target.value));

  bindSearchablePicker('prodSkuName', 'prodNamePicker', (q) => {
    const brandName = document.getElementById('prodBrand').value.trim();
    const catId = document.getElementById('prodCategory').value;
    const res = getProductNamesForPicker({ brandName, categoryId: catId, query: q });
    return {
      ...res,
      primaryLabel: brandName ? t('picker.brandProducts', { name: brandName }) : t('picker.products'),
      otherLabel: t('picker.otherCategories')
    };
  }, () => updateSeeMoreHint());

  bindSearchablePicker('prodSizeFlavor', 'prodSizePicker', (q) => {
    const brandName = document.getElementById('prodBrand').value.trim();
    const skuName = document.getElementById('prodSkuName').value.trim();
    return getSizeFlavorsForPicker({ brandName, skuName, query: q });
  }, () => updateSeeMoreHint());

  bindSearchablePicker('prodDistributor', 'prodDistPicker', (q) => {
    const catId = document.getElementById('prodCategory').value;
    const mfg = document.getElementById('prodManufacturer').value.trim();
    const res = getDistributorsForPicker({ categoryId: catId, manufacturer: mfg, query: q });
    return {
      ...res,
      primaryLabel: t('picker.suggestedAgents'),
      otherLabel: t('picker.allDistributors')
    };
  }, () => updateSeeMoreHint());

  bindSearchablePicker('editBrandMfg', 'editBrandMfgPicker', getManufacturerPickerOptions);
  bindSearchablePicker('editBrandDist', 'editBrandDistPicker', getDistributorPickerOptions);

  // Search input
  const searchInput = document.getElementById('searchInput');
  const clearBtn = document.getElementById('btnClearSearch');
  searchInput.addEventListener('input', () => {
    ui.searchQuery = searchInput.value;
    ui.searchDetail = null;
    clearBtn.classList.toggle('hidden', !ui.searchQuery);
    renderLogView();
  });
  clearBtn.addEventListener('click', () => {
    ui.searchQuery = '';
    ui.searchDetail = null;
    searchInput.value = '';
    clearBtn.classList.add('hidden');
    renderLogView();
    searchInput.focus();
  });

  // Barcode scanner buttons & manual lookup
  document.getElementById('btnScanBarcode').addEventListener('click', () => openScanner('lookup'));
  document.getElementById('btnScanBarcodeMain').addEventListener('click', () => openScanner('productChip'));
  document.getElementById('btnScanBarcodeChip').addEventListener('click', () => openScanner('productChip'));
  document.getElementById('manualBarcodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = document.getElementById('manualBarcodeInput').value.trim();
    if (!val) {
      showToast(t('scanner.enterBarcode'));
      return;
    }
    handleBarcodeDetected(val);
  });

  // Sort selectors
  document.getElementById('catalogSortSelect').addEventListener('change', (e) => {
    ui.catalogSort = e.target.value;
    renderLogView();
  });
  document.getElementById('returnsSortSelect').addEventListener('change', (e) => {
    ui.returnsSort = e.target.value;
    renderReturnsView();
  });
  document.getElementById('historySortSelect').addEventListener('change', (e) => {
    ui.historySort = e.target.value;
    renderHistoryView();
  });

  // + Quick Log button & unified editor live Qty × Unit × Price calculator
  document.getElementById('btnOpenAddProduct').addEventListener('click', () => openProductEditorSheet('add'));
  document.getElementById('prodSegExpiry')?.addEventListener('click', () => setEditorLogType('expiry'));
  document.getElementById('prodSegDamaged')?.addEventListener('click', () => setEditorLogType('damaged'));
  document.querySelectorAll('[data-prod-add-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('prodExpiryDateInput').value = addDaysIso(Number(btn.dataset.prodAddDays));
    });
  });
  document.getElementById('prodQtyInput').addEventListener('input', updateProdPriceCalcSummary);
  document.getElementById('prodUnitSelect').addEventListener('change', updateProdPriceCalcSummary);
  document.getElementById('prodUnitPrice').addEventListener('input', updateProdPriceCalcSummary);
  ['prodSkuName', 'prodSizeFlavor', 'prodDistributor'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateSeeMoreHint);
  });
  document.getElementById('btnAddBarcodeChip').addEventListener('click', () => {
    const inp = document.getElementById('prodBarcodeAddInput');
    if (appendBarcodeChip(inp.value)) {
      inp.value = '';
    } else if (inp.value.trim()) {
      showToast(t('scanner.duplicateToast', { code: inp.value.trim() }));
    }
  });
  document.getElementById('prodBarcodeAddInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('btnAddBarcodeChip').click();
    }
  });
  document.getElementById('btnSaveProductOnly').addEventListener('click', () => submitProductEditor(false));
  document.getElementById('productEditorForm').addEventListener('submit', (e) => {
    e.preventDefault();
    submitProductEditor(ui.editorMode === 'add');
  });
  document.getElementById('btnToggleHideProduct').addEventListener('click', () => {
    if (!ui.editorProductId) return;
    const res = toggleHideProduct(ui.editorProductId);
    if (res.ok) {
      document.getElementById('btnToggleHideProduct').textContent = res.hidden ? t('btn.restoreProduct') : t('btn.hideProduct');
      showToast(res.hidden ? t('settings.productHiddenToast') : t('settings.productRestoredToast'));
    }
  });
  document.getElementById('btnDeleteProduct').addEventListener('click', () => {
    if (!ui.editorProductId) return;
    const p = getProductById(ui.editorProductId);
    if (window.confirm(t('editor.confirmDelete', { name: p?.sku_name || '' }))) {
      deleteProduct(ui.editorProductId);
      closeAllSheets();
      renderLogView();
      showToast(t('editor.deletedToast'));
    }
  });

  // Product editor photo button -> unified Camera + Gallery capture sheet + URL preview
  document.getElementById('btnProdPhoto').addEventListener('click', () => {
    openPhotoCaptureSheet('product');
  });
  document.getElementById('prodImageUrl').addEventListener('input', () => {
    if (!ui.editorPhotoRef) renderEditorPhotoPreview();
  });
  document.getElementById('btnRemoveProdPhoto').addEventListener('click', (e) => {
    e.stopPropagation();
    ui.editorPhotoRef = null;
    document.getElementById('prodImageUrl').value = '';
    renderEditorPhotoPreview();
  });

  // Edit Brand Manager form
  document.getElementById('editBrandForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ui.editBrandId) return;
    const name = document.getElementById('editBrandName').value.trim();
    if (!name) {
      showToast(t('brandSheet.required'));
      return;
    }
    try {
      const updated = updateBrand(ui.editBrandId, {
        name,
        manufacturer: document.getElementById('editBrandMfg').value.trim(),
        distributor: document.getElementById('editBrandDist').value.trim() || 'Unassigned',
        distribution_model: document.getElementById('editBrandModel').value,
        updateOpenReturns: document.getElementById('editBrandUpdateReturns').checked
      });
      const cb = ui.editBrandAfterSave;
      ui.editBrandAfterSave = null;
      closeAllSheets();
      showToast(t('editor.updatedToast', { name: updated.name }));
      if (typeof cb === 'function') cb();
    } catch (err) {
      showToast(err.message || 'Could not save brand.');
    }
  });
  document.getElementById('btnToggleHideBrand').addEventListener('click', () => {
    if (!ui.editBrandId) return;
    const res = toggleHideBrand(ui.editBrandId);
    if (res.ok) {
      document.getElementById('btnToggleHideBrand').textContent = res.hidden ? t('btn.restoreBrand') : t('btn.hideBrand');
      showToast(res.hidden ? t('settings.brandHiddenToast') : t('settings.brandRestoredToast'));
    }
  });

  // Edit from Log Sheet button
  document.getElementById('btnEditFromLog').addEventListener('click', () => {
    const pid = ui.logProductId;
    if (!pid) return;
    openProductEditorSheet('edit', pid, {}, (updated) => {
      if (updated) openLogSheet(updated.id);
    });
  });

  // Drill-down Back button (Search Detail <- Brand <- Company <- Category)
  document.getElementById('btnDrillBack').addEventListener('click', () => {
    if (ui.searchDetail) ui.searchDetail = null;
    else if (ui.brandId && ui.autoSkippedCompany) {
      ui.brandId = null;
      ui.manufacturerName = null;
      ui.autoSkippedCompany = false;
    } else if (ui.brandId) ui.brandId = null;
    else if (ui.manufacturerName) ui.manufacturerName = null;
    else if (ui.categoryId) ui.categoryId = null;
    renderLogView();
  });

  // Top-bar Snap Photo button -> unified Camera + Gallery capture sheet
  document.getElementById('btnSnapPhoto').addEventListener('click', () => {
    openPhotoCaptureSheet('pending');
  });
  document.getElementById('btnClearPendingPhoto').addEventListener('click', () => {
    ui.pendingPhotoRef = null;
    renderPendingPhotoBanner();
  });

  // Close sheet triggers
  document.getElementById('sheetBackdrop').addEventListener('click', closeAllSheets);
  document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', closeAllSheets);
  });

  // Unified Camera + Gallery capture sheet controls (stacked above underlying forms)
  document.getElementById('btnClosePhotoCapture').addEventListener('click', closePhotoCaptureSheet);
  document.getElementById('photoCaptureBackdrop').addEventListener('click', closePhotoCaptureSheet);
  document.getElementById('btnRetryLiveCamera').addEventListener('click', () => startLiveCamera(ui.cameraFacing));
  document.getElementById('btnCameraFlip').addEventListener('click', () => {
    const nextFacing = ui.cameraFacing === 'environment' ? 'user' : 'environment';
    startLiveCamera(nextFacing);
  });
  document.getElementById('btnCameraTorch').addEventListener('click', async () => {
    const track = ui.cameraStream?.getVideoTracks?.()[0];
    if (!track?.applyConstraints) return;
    const next = !ui.cameraTorchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      ui.cameraTorchOn = next;
      document.getElementById('btnCameraTorch').classList.toggle('active', next);
    } catch {
      showToast('Flash not supported on this camera');
    }
  });
  document.getElementById('btnCameraShutter').addEventListener('click', async () => {
    const video = document.getElementById('cameraVideo');
    const flash = document.getElementById('cameraFlashFx');
    if (flash) {
      flash.classList.add('active');
      setTimeout(() => flash.classList.remove('active'), 110);
    }
    try {
      const compressed = compressVideoFrame(video);
      await applyCapturedPhoto(compressed);
    } catch (err) {
      showToast(err?.message || t('camera.captureFailed'));
    }
  });
  const handleSharedPhotoInput = async (inputEl) => {
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      await applyCapturedPhoto(compressed);
    } catch (err) {
      showToast(err?.message || 'Could not process photo');
    }
  };
  document.getElementById('sharedGalleryInput').addEventListener('change', (e) => handleSharedPhotoInput(e.currentTarget));
  document.getElementById('sharedCameraFileInput').addEventListener('click', () => {
    if (ui.cameraStream) {
      stopCameraStream();
      showCameraFallback();
    }
  });
  document.getElementById('sharedCameraFileInput').addEventListener('change', (e) => handleSharedPhotoInput(e.currentTarget));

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

  // Log form segmented control & live calculator listeners
  document.getElementById('segExpiry').addEventListener('click', () => setLogType('expiry'));
  document.getElementById('segDamaged').addEventListener('click', () => setLogType('damaged'));
  document.getElementById('expiryUnitSelect').addEventListener('change', () => {
    const product = ui.logProductId ? getProductById(ui.logProductId) : null;
    syncLogUnitPriceForUnit(product);
  });
  document.getElementById('expiryQtyInput').addEventListener('input', updateLogPriceCalcSummary);
  document.getElementById('damagedQtyInput').addEventListener('input', updateLogPriceCalcSummary);
  document.getElementById('logUnitPriceInput').addEventListener('input', updateLogPriceCalcSummary);

  // Quick date chips
  document.querySelectorAll('[data-add-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('expiryDateInput').value = addDaysIso(Number(btn.dataset.addDays));
    });
  });

  // Quantity steppers (shared across Log sheet and Add Product sheet)
  document.querySelectorAll('.step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.stepTarget);
      const next = Math.max(1, (parseInt(target.value, 10) || 1) + Number(btn.dataset.step));
      target.value = String(next);
      if (btn.dataset.stepTarget === 'prodQtyInput') {
        updateProdPriceCalcSummary();
      } else {
        updateLogPriceCalcSummary();
      }
    });
  });

  // Log sheet photo button -> unified Camera + Gallery capture sheet
  document.getElementById('btnLogAttachPhoto').addEventListener('click', () => {
    openPhotoCaptureSheet('log');
  });
  document.getElementById('btnRemoveLogPhoto').addEventListener('click', () => {
    ui.logPhotoRef = null;
    renderLogPhotoPreview();
  });

  // Log form submit (weighs frecency heavily + learn-once per-item/per-unit price!)
  document.getElementById('logForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const product = getProductById(ui.logProductId);
    if (!product) return;

    const currency = getCurrency();
    const activeUnit = getActiveLogUnit();
    const rawPrice = document.getElementById('logUnitPriceInput').value.trim();
    const unitPrice = rawPrice === '' ? 0 : roundMoney(parseFloat(rawPrice), currency);

    const entry = {
      type: ui.logType,
      productId: product.id,
      brandId: product.brandId,
      brandName: product.brand,
      productName: product.sku_name,
      variantLabel: product.size_flavor,
      categoryName: product.category,
      subCategoryName: product.subgroup || '',
      distributor: product.needsVerification ? 'Unassigned' : product.effectiveDistributor,
      unitPrice,
      currency,
      note: document.getElementById('logNoteInput').value,
      photoDataUrl: ui.logPhotoRef
    };

    if (ui.logType === 'expiry') {
      const expiryDate = document.getElementById('expiryDateInput').value;
      if (!expiryDate) {
        showToast(t('log.needExpiry'));
        return;
      }
      entry.expiryDate = expiryDate;
      entry.quantity = Math.max(1, parseInt(document.getElementById('expiryQtyInput').value, 10) || 1);
      entry.unit = activeUnit;
      entry.totalPrice = roundMoney(entry.quantity * unitPrice, currency);
    } else {
      entry.damagedCount = Math.max(1, parseInt(document.getElementById('damagedQtyInput').value, 10) || 1);
      const packRaw = parseInt(document.getElementById('packSizeInput').value, 10);
      entry.packSize = packRaw > 0 ? packRaw : null;
      entry.unit = 'pcs';
      entry.totalPrice = roundMoney(entry.damagedCount * unitPrice, currency);
    }

    const res = addLog(entry);
    if (!res.ok) {
      showToast(res.error || 'Could not save entry.');
      return;
    }

    if (unitPrice > 0) {
      setProductUnitPrice(product.id, unitPrice, activeUnit);
    }

    recordUsage({
      productId: product.id,
      brandId: product.brandId,
      categoryId: product.categoryId,
      manufacturer: product.manufacturer,
      distributor: !product.needsVerification ? product.effectiveDistributor : '',
      weight: 2
    });

    if (ui.pendingPhotoRef && ui.logPhotoRef === ui.pendingPhotoRef) {
      ui.pendingPhotoRef = null;
      renderPendingPhotoBanner();
    }

    closeAllSheets();
    showToast(t('log.addedToast', { name: product.sku_name }));
  });

  // Archive filter chips
  document.querySelectorAll('[data-history-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ui.historyFilter = btn.dataset.historyFilter;
      document.querySelectorAll('[data-history-filter]').forEach((c) => {
        c.classList.toggle('active', c.dataset.historyFilter === ui.historyFilter);
      });
      renderHistoryView();
    });
  });

  // Settings sheet & controls
  document.getElementById('btnOpenSettings').addEventListener('click', openSettingsSheet);
  document.getElementById('settingsLanguageSelect').addEventListener('change', (e) => {
    setLanguage(e.target.value);
    applyCurrentLanguage();
    showToast(t('settings.languageChanged'));
  });
  document.getElementById('settingsCurrencySelect').addEventListener('change', (e) => {
    const next = e.target.value === 'USD' ? 'USD' : 'IQD';
    setCurrency(next);
    document.getElementById('prodCurrencyBadge').textContent = next;
    document.getElementById('logCurrencyBadge').textContent = next;
    updateProdPriceCalcSummary();
    updateLogPriceCalcSummary();
    showToast(t('settings.currencySet', { cur: next }));
  });
  document.getElementById('toggleShowHidden').addEventListener('change', (e) => {
    ui.showHidden = Boolean(e.target.checked);
    renderLogView();
    showToast(ui.showHidden ? t('settings.showingHiddenToast') : t('settings.concealedHiddenToast'));
  });
  document.getElementById('settingsBrandSearch').addEventListener('input', (e) => {
    ui.settingsBrandQuery = e.target.value;
    renderSettingsBrandManager();
  });

  // Bulk CSV Import
  const importCsvInput = document.getElementById('importCsvInput');
  importCsvInput.addEventListener('change', async () => {
    const file = importCsvInput.files?.[0];
    importCsvInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCsvText(text);
      if (!parsed.rows.length) {
        showToast(parsed.errors[0] || 'No valid rows found in CSV.');
        return;
      }
      const stats = bulkImportProducts(parsed.rows);
      renderLogView();
      openSettingsSheet();
      const schemaLabel = parsed.schema === 'normalized-10col'
        ? '10-col'
        : (parsed.schema === 'legacy-9col' ? 'legacy 9-col' : 'legacy 6-col');
      showToast(`Imported (${schemaLabel}): ${stats.added} new, ${stats.updated} updated, ${stats.skipped} skipped`);
    } catch (err) {
      showToast(err.message || 'CSV import failed');
    }
  });

  document.getElementById('btnDownloadCsvTemplate').addEventListener('click', () => {
    const csv = getSampleCsvTemplate();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'market-dijla-catalog-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(t('settings.sampleDownloaded'));
  });

  document.getElementById('btnExportJson').addEventListener('click', () => {
    const json = exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `market-dijla-backup-${addDaysIso(0)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(t('settings.backupExported'));
  });

  const importInput = document.getElementById('importJsonInput');
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    const text = await file.text();
    const res = importBackup(text);
    if (res.ok) {
      applyCurrentLanguage();
      showToast(t('settings.backupRestored'));
      openSettingsSheet();
    } else {
      showToast(res.error || 'Import failed');
    }
  });

  document.getElementById('btnClearArchiveOnly').addEventListener('click', () => {
    const archivedCount = getState().logs.filter((l) => l.status !== 'pending').length;
    if (archivedCount === 0) {
      showToast(t('settings.archiveAlreadyEmpty'));
      return;
    }
    if (window.confirm(t('settings.confirmClearArchive', { n: archivedCount }))) {
      const res = clearArchiveOnly();
      if (res.ok) {
        openSettingsSheet();
        showToast(t('settings.clearedArchiveToast', { n: res.removedCount }));
      }
    }
  });

  document.getElementById('btnResetAll').addEventListener('click', () => {
    if (window.confirm(t('settings.confirmResetAll'))) {
      resetAll();
      ui.showHidden = false;
      ui.searchDetail = null;
      applyCurrentLanguage();
      closeAllSheets();
      showToast(t('settings.resetAllDone'));
    }
  });

  document.getElementById('btnCloudAuth')?.addEventListener('click', async () => {
    try {
      if (getCloudUser()) {
        await signOutUser();
        showToast(t('settings.signedOutToast'));
      } else {
        await signInWithGoogle();
        showToast(t('settings.cloudConnectedToast'));
      }
    } catch (err) {
      console.error('Auth error:', err);
      showToast(t('settings.authError'));
    }
  });

  // Startup Motion Animation controls (Settings toggle, Preview, tap-to-skip)
  document.getElementById('toggleStartupAnim')?.addEventListener('change', (e) => {
    const enabled = Boolean(e.target.checked);
    setStartupAnimationEnabled(enabled);
    if (!enabled) {
      document.documentElement.classList.add('no-splash');
    } else {
      document.documentElement.classList.remove('no-splash');
    }
    showToast(enabled ? t('settings.startupAnimOn') : t('settings.startupAnimOff'));
  });
  document.getElementById('btnPreviewSplash')?.addEventListener('click', () => {
    playStartupSplash({ force: true });
  });
  document.getElementById('startupSplash')?.addEventListener('click', () => {
    dismissStartupSplash(false);
  });

  // Stop live camera tracks cleanly if user switches apps or tabs
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ui.cameraStream) {
      stopCameraStream();
      showCameraFallback();
    }
  });

  // Re-render on store changes
  subscribe(() => {
    updatePendingBadge();
    if (ui.activeTab === 'log') renderLogView();
    if (ui.activeTab === 'returns') renderReturnsView();
    if (ui.activeTab === 'history') renderHistoryView();
  });

  // Escape key closes topmost overlay first (splash -> camera capture -> underlying sheet)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const splash = document.getElementById('startupSplash');
    if (splash && !splash.classList.contains('hidden')) {
      dismissStartupSplash(false);
      return;
    }
    if (ui.photoCaptureTarget) {
      closePhotoCaptureSheet();
      return;
    }
    if (ui.openSheet) closeAllSheets();
  });
}

// ---------- Init ----------
let unsubCloud = null;

async function init() {
  // Wire UI handlers & saved language first so tabs/buttons respond immediately
  setActiveLanguage(getLanguage());
  applyLanguageToDom(getLanguage());
  playStartupSplash({ isBoot: true });
  wireEvents();
  window.addEventListener('online', updateCloudUi);
  window.addEventListener('offline', updateCloudUi);
  updateCloudUi();
  updatePendingBadge();

  try {
    try {
      await initIdbStorage();
    } catch (idbErr) {
      console.warn('IndexedDB init skipped:', idbErr);
    }

    await loadCatalog();
    renderLogView();

    // Load Firebase SDK asynchronously in the background so blocked CDNs never break local mode
    initFirebase()
      .then((ready) => {
        updateCloudUi();
        if (!ready) return;
        subscribeAuth((user) => {
          setCloudUser(user);
          updateCloudUi();
          if (unsubCloud) {
            unsubCloud();
            unsubCloud = null;
          }
          if (user) {
            unsubCloud = subscribeCloudData(
              (logs) => hydrateCloudLogs(logs),
              (mappings) => hydrateCloudMappings(mappings),
              (err) => console.error('Cloud sync listener error:', err)
            );
          }
        });
      })
      .catch((err) => {
        console.warn('Cloud sync unavailable:', err);
        updateCloudUi();
      });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    }
  } catch (err) {
    console.error(err);
    document.getElementById('catalogList').innerHTML = `
      <div class="empty-state">
        <h3>${esc(t('browse.failedCatalog'))}</h3>
        <p>${esc(err.message)}</p>
      </div>
    `;
  }
}

init();
