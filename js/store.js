import {
  cloudSaveBrandMapping,
  cloudCreateReturnLog,
  cloudUpdateReturnLog,
  cloudDeleteReturnLog
} from './firebase.js';
import {
  saveImageWithId,
  getAllCachedImages,
  getCustomCatalog,
  saveCustomCatalog,
  clearIdbAll
} from './idb.js';

const STORAGE_KEY = 'krg_returns_v1';

function createEmptyUsageStats() {
  return {
    sku: {},
    brand: {},
    subgroup: {},
    category: {},
    manufacturer: {},
    distributor: {}
  };
}

function createEmptyHiddenItems() {
  return {
    products: [],
    brands: []
  };
}

function normalizeSettings(raw) {
  const currency = raw?.currency === 'USD' ? 'USD' : 'IQD';
  const language = raw?.language === 'ckb' || raw?.language === 'ar' ? raw.language : 'en';
  const startupAnimation = raw?.startupAnimation !== false;
  return { currency, language, startupAnimation };
}

function createDefaultState() {
  return {
    version: 2,
    brandDistributors: {}, // confirmed local KRG distributor overrides { [brandId]: string }
    distributors: [],      // confirmed / custom distributor company names
    logs: [],              // expiry & damaged return records
    usageStats: createEmptyUsageStats(),
    hiddenItems: createEmptyHiddenItems(),
    settings: normalizeSettings()
  };
}

function normalizeUsageStats(raw) {
  const base = createEmptyUsageStats();
  if (!raw || typeof raw !== 'object') return base;
  for (const key of Object.keys(base)) {
    if (raw[key] && typeof raw[key] === 'object') {
      base[key] = raw[key];
    }
  }
  return base;
}

function normalizeHiddenItems(raw) {
  const base = createEmptyHiddenItems();
  if (!raw || typeof raw !== 'object') return base;
  if (Array.isArray(raw.products)) base.products = raw.products.filter(Boolean);
  if (Array.isArray(raw.brands)) base.brands = raw.brands.filter(Boolean);
  return base;
}

let cloudUser = null; // Firebase Auth user when signed in

function generateId() {
  return 'log_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    return {
      version: 2,
      brandDistributors: parsed.brandDistributors && typeof parsed.brandDistributors === 'object' ? parsed.brandDistributors : {},
      distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      usageStats: normalizeUsageStats(parsed.usageStats),
      hiddenItems: normalizeHiddenItems(parsed.hiddenItems),
      settings: normalizeSettings(parsed.settings)
    };
  } catch (err) {
    console.warn('Failed to parse saved state, starting fresh:', err);
    return createDefaultState();
  }
}

let state = loadState();
const listeners = new Set();

function notify() {
  for (const cb of listeners) {
    try { cb(state); } catch (e) { console.error(e); }
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    console.error('localStorage save failed:', err);
    return { ok: false, error: err?.name === 'QuotaExceededError' ? 'Storage full. Remove old photos or export & clear history.' : 'Could not save locally.' };
  }
}

function rebuildDistributorList() {
  const names = new Set();
  for (const val of Object.values(state.brandDistributors)) {
    if (val && val !== 'Unassigned') names.add(val);
  }
  state.distributors = Array.from(names).sort((a, b) => a.localeCompare(b));
}

export function setCloudUser(user) {
  cloudUser = user || null;
}

export function getCloudUser() {
  return cloudUser;
}

export function hydrateCloudLogs(logs) {
  state.logs = logs.map((log) => {
    if (log?.photoDataUrl && typeof log.photoDataUrl === 'string' && log.photoDataUrl.startsWith('data:image/')) {
      const ref = saveImageWithId(`cloud_${log.id}`, log.photoDataUrl);
      return { ...log, photoDataUrl: ref };
    }
    return log;
  });
  persist();
  notify();
}

export function hydrateCloudMappings(map) {
  state.brandDistributors = map;
  rebuildDistributorList();
  persist();
  notify();
}

export function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getState() {
  return state;
}

export function getStorageSizeKB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || '';
    return Math.round((raw.length * 2) / 1024);
  } catch {
    return 0;
  }
}

// ---------- Settings & Currency / Money Helpers ----------
export function getCurrency() {
  return state.settings?.currency === 'USD' ? 'USD' : 'IQD';
}

export function setCurrency(code) {
  const next = code === 'USD' ? 'USD' : 'IQD';
  state.settings = { ...(state.settings || {}), currency: next };
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function getLanguage() {
  const lang = state.settings?.language;
  return lang === 'ckb' || lang === 'ar' ? lang : 'en';
}

export function setLanguage(code) {
  const next = code === 'ckb' || code === 'ar' ? code : 'en';
  state.settings = { ...(state.settings || {}), language: next };
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function getStartupAnimationEnabled() {
  return state.settings?.startupAnimation !== false;
}

export function setStartupAnimationEnabled(enabled) {
  state.settings = { ...(state.settings || {}), startupAnimation: Boolean(enabled) };
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function getEffectiveQty(entry) {
  if (!entry) return 0;
  return entry.type === 'expiry' ? (Number(entry.quantity) || 0) : (Number(entry.damagedCount) || 0);
}

export function roundMoney(amount, currency = getCurrency()) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return currency === 'USD' ? Math.round(n * 100) / 100 : Math.round(n);
}

export function formatMoney(amount, currency = getCurrency()) {
  const cur = currency === 'USD' ? 'USD' : 'IQD';
  const n = roundMoney(amount, cur);
  if (cur === 'USD') {
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return Math.round(n).toLocaleString('en-US') + ' IQD';
}

// ---------- Usage & Frecency Tracking ----------
function bumpStat(bucket, key, weight, now) {
  if (!key || !state.usageStats[bucket]) return;
  const cleanKey = String(key).trim();
  if (!cleanKey || cleanKey === 'Unassigned') return;
  const prev = state.usageStats[bucket][cleanKey];
  state.usageStats[bucket][cleanKey] = {
    usageCount: (prev?.usageCount || 0) + weight,
    lastUsedAt: now
  };
}

export function recordUsage({ productId, brandId, subgroupKey, categoryId, manufacturer, distributor, weight = 1 } = {}) {
  const now = Date.now();
  const w = Math.max(1, Number(weight) || 1);
  if (productId) bumpStat('sku', productId, w, now);
  if (brandId) bumpStat('brand', brandId, w, now);
  if (subgroupKey) bumpStat('subgroup', subgroupKey, w, now);
  if (categoryId) bumpStat('category', categoryId, w, now);
  if (manufacturer) bumpStat('manufacturer', manufacturer, w, now);
  if (distributor) bumpStat('distributor', distributor, w, now);
  persist();
}

export function getUsageStat(bucket, key) {
  if (!key || !state.usageStats?.[bucket]) return null;
  return state.usageStats[bucket][String(key).trim()] || null;
}

export function computeFrecencyScore(bucket, key, now = Date.now()) {
  const stat = getUsageStat(bucket, key);
  if (!stat || !stat.usageCount) return 0;
  const ageDays = Math.max(0, (now - (stat.lastUsedAt || 0)) / 86400000);
  const recencyBoost = 1 / (1 + ageDays / 7);
  return stat.usageCount * (1 + 2 * recencyBoost);
}

// ---------- Hide / Restore ("Not Sold Here") ----------
export function isBrandHidden(brandId) {
  if (!brandId) return false;
  return state.hiddenItems.brands.includes(brandId);
}

export function isProductHidden(productId, brandId = null) {
  if (brandId && isBrandHidden(brandId)) return true;
  if (!productId) return false;
  return state.hiddenItems.products.includes(productId);
}

export function toggleHideProduct(productId, hide) {
  if (!productId) return { ok: false };
  const set = new Set(state.hiddenItems.products);
  const shouldHide = hide === undefined ? !set.has(productId) : Boolean(hide);
  if (shouldHide) set.add(productId);
  else set.delete(productId);
  state.hiddenItems.products = Array.from(set);
  const res = persist();
  if (res.ok) notify();
  return { ok: res.ok, hidden: shouldHide };
}

export function toggleHideBrand(brandId, hide) {
  if (!brandId) return { ok: false };
  const set = new Set(state.hiddenItems.brands);
  const shouldHide = hide === undefined ? !set.has(brandId) : Boolean(hide);
  if (shouldHide) set.add(brandId);
  else set.delete(brandId);
  state.hiddenItems.brands = Array.from(set);
  const res = persist();
  if (res.ok) notify();
  return { ok: res.ok, hidden: shouldHide };
}

export function getHiddenCounts() {
  const products = state.hiddenItems.products.length;
  const brands = state.hiddenItems.brands.length;
  return { products, brands, total: products + brands };
}

// ---------- Distributor Overrides ----------
export function setBrandDistributor(brandId, rawName, { updateOpenReturns = true } = {}) {
  return setManyBrandDistributors([[brandId, rawName]], { updateOpenReturns });
}

export function setManyBrandDistributors(pairs, { updateOpenReturns = true } = {}) {
  if (!Array.isArray(pairs) || !pairs.length) return { ok: true };

  const cloudMappings = [];
  const updatedLogs = new Map(); // logId -> distributor
  let changed = false;

  for (const [brandId, rawName] of pairs) {
    const name = String(rawName || '').trim();
    if (!brandId || !name) continue;
    changed = true;

    if (name === 'Unassigned') {
      delete state.brandDistributors[brandId];
    } else {
      state.brandDistributors[brandId] = name;
      cloudMappings.push([brandId, name]);
      bumpStat('brand', brandId, 1, Date.now());
      bumpStat('distributor', name, 1, Date.now());
    }

    if (updateOpenReturns) {
      for (const entry of state.logs) {
        if (entry.brandId === brandId && entry.status === 'pending') {
          entry.distributor = name;
          updatedLogs.set(entry.id, name);
        }
      }
    }
  }

  if (!changed) return { ok: true };
  rebuildDistributorList();

  const res = persist();
  if (res.ok) notify();

  if (cloudUser) {
    for (const [brandId, name] of cloudMappings) {
      cloudSaveBrandMapping(brandId, name).catch((err) => console.error(err));
    }
    for (const [logId, name] of updatedLogs.entries()) {
      cloudUpdateReturnLog(logId, { distributor: name }).catch((err) => console.error(err));
    }
  }
  return res;
}

// ---------- Logs CRUD ----------
export function addLog(entry) {
  const currency = entry.currency === 'USD' ? 'USD' : (entry.currency === 'IQD' ? 'IQD' : getCurrency());
  const quantity = Number(entry.quantity) || 1;
  const damagedCount = Number(entry.damagedCount) || 0;
  const effectiveQty = entry.type === 'expiry' ? quantity : damagedCount;
  const unitPrice = roundMoney(entry.unitPrice || 0, currency);
  const totalPrice = roundMoney(effectiveQty * unitPrice, currency);

  const newRecord = {
    id: generateId(),
    type: entry.type, // 'expiry' | 'damaged'
    status: 'pending', // 'pending' | 'returned' | 'replaced'
    productId: entry.productId,
    brandId: entry.brandId,
    brandName: entry.brandName,
    productName: entry.productName,
    variantLabel: entry.variantLabel || '',
    categoryName: entry.categoryName || '',
    subCategoryName: entry.subCategoryName || '',
    distributor: entry.distributor || 'Unassigned',
    expiryDate: entry.expiryDate || null,
    quantity,
    unit: entry.unit || 'pcs',
    damagedCount,
    packSize: entry.packSize ? Number(entry.packSize) : null,
    unitPrice,
    totalPrice,
    currency,
    note: (entry.note || '').trim(),
    photoDataUrl: entry.photoDataUrl || null,
    ownerId: cloudUser?.uid || 'local',
    ownerName: cloudUser?.displayName || 'Local',
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedByUid: null
  };

  state.logs.unshift(newRecord);
  const res = persist();
  if (!res.ok) {
    state.logs.shift();
    return res;
  }
  notify();

  if (cloudUser) {
    cloudCreateReturnLog(newRecord).catch((err) => console.error(err));
  }
  return { ok: true, record: newRecord };
}

export function resolveLog(logId, resolution) {
  const item = state.logs.find((l) => l.id === logId);
  if (!item) return { ok: false, error: 'Item not found.' };
  const resolvedAt = new Date().toISOString();
  item.status = resolution; // 'returned' | 'replaced'
  item.resolvedAt = resolvedAt;
  item.resolvedByUid = cloudUser?.uid || null;
  const res = persist();
  if (res.ok) notify();

  if (cloudUser) {
    cloudUpdateReturnLog(logId, {
      status: resolution,
      resolvedAt,
      resolvedByUid: cloudUser.uid
    }).catch((err) => console.error(err));
  }
  return res;
}

export function reopenLog(logId) {
  const item = state.logs.find((l) => l.id === logId);
  if (!item) return { ok: false, error: 'Item not found.' };
  item.status = 'pending';
  item.resolvedAt = null;
  item.resolvedByUid = null;
  const res = persist();
  if (res.ok) notify();

  if (cloudUser) {
    cloudUpdateReturnLog(logId, {
      status: 'pending',
      resolvedAt: null,
      resolvedByUid: null
    }).catch((err) => console.error(err));
  }
  return res;
}

export function deleteLog(logId) {
  const idx = state.logs.findIndex((l) => l.id === logId);
  if (idx === -1) return { ok: false };
  state.logs.splice(idx, 1);
  const res = persist();
  if (res.ok) notify();

  if (cloudUser) {
    cloudDeleteReturnLog(logId).catch((err) => console.error(err));
  }
  return res;
}

export function clearArchiveOnly() {
  const archived = state.logs.filter((l) => l.status !== 'pending');
  if (!archived.length) {
    return { ok: true, removedCount: 0 };
  }
  const removedIds = archived.map((l) => l.id);
  state.logs = state.logs.filter((l) => l.status === 'pending');
  const res = persist();
  if (!res.ok) {
    return res;
  }
  notify();

  if (cloudUser) {
    for (const id of removedIds) {
      cloudDeleteReturnLog(id).catch((err) => {
        console.warn('Skipped cloud delete for archived log:', id, err);
      });
    }
  }
  return { ok: true, removedCount: archived.length };
}

export function updatePendingLogsForProduct(productId, patch) {
  let changed = false;
  const updatedIds = [];
  for (const entry of state.logs) {
    if (entry.productId === productId && entry.status === 'pending') {
      if (patch.distributor !== undefined) entry.distributor = patch.distributor;
      changed = true;
      updatedIds.push(entry.id);
    }
  }
  if (!changed) return;
  persist();
  notify();
  if (cloudUser && patch.distributor !== undefined) {
    for (const id of updatedIds) {
      cloudUpdateReturnLog(id, { distributor: patch.distributor }).catch((err) => console.error(err));
    }
  }
}

export function exportBackup() {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    app: 'Market Dijla Project',
    version: 2,
    data: state,
    customCatalog: getCustomCatalog(),
    images: getAllCachedImages()
  }, null, 2);
}

export function importBackup(jsonText) {
  try {
    const parsed = JSON.parse(jsonText);
    const incoming = parsed.data || parsed;
    if (!incoming || !Array.isArray(incoming.logs) || typeof incoming.brandDistributors !== 'object') {
      return { ok: false, error: 'Invalid backup file format.' };
    }
    state = {
      version: 2,
      brandDistributors: incoming.brandDistributors || {},
      distributors: Array.isArray(incoming.distributors) ? incoming.distributors : [],
      logs: incoming.logs || [],
      usageStats: normalizeUsageStats(incoming.usageStats),
      hiddenItems: normalizeHiddenItems(incoming.hiddenItems),
      settings: normalizeSettings(incoming.settings)
    };
    rebuildDistributorList();

    if (parsed.images && typeof parsed.images === 'object') {
      for (const [id, dataUrl] of Object.entries(parsed.images)) {
        if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
          saveImageWithId(id, dataUrl);
        }
      }
    }

    if (parsed.customCatalog && typeof parsed.customCatalog === 'object') {
      saveCustomCatalog(parsed.customCatalog);
    }

    const res = persist();
    if (res.ok) notify();
    return res;
  } catch {
    return { ok: false, error: 'Could not read JSON backup file.' };
  }
}

export function resetAll() {
  state = createDefaultState();
  clearIdbAll();
  const res = persist();
  if (res.ok) notify();
  return res;
}
