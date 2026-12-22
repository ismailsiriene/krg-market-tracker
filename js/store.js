const STORAGE_KEY = 'krg_returns_v1';

const DEFAULT_STATE = {
  version: 1,
  brandDistributors: {}, // { [brandId]: string }
  distributors: [],      // saved distributor company names
  logs: []               // expiry & damaged return records
};

function generateId() {
  return 'log_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      version: 1,
      brandDistributors: parsed.brandDistributors && typeof parsed.brandDistributors === 'object' ? parsed.brandDistributors : {},
      distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : []
    };
  } catch (err) {
    console.warn('Failed to parse saved state, starting fresh:', err);
    return structuredClone(DEFAULT_STATE);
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

export function setBrandDistributor(brandId, rawName) {
  const name = rawName.trim();
  if (!brandId || !name) return { ok: false, error: 'Distributor name is required.' };

  if (name === 'Unassigned') {
    delete state.brandDistributors[brandId];
  } else {
    state.brandDistributors[brandId] = name;
    if (!state.distributors.some((d) => d.toLowerCase() === name.toLowerCase())) {
      state.distributors.push(name);
      state.distributors.sort((a, b) => a.localeCompare(b));
    }
  }

  // Retroactively update any pending logs for this brand so the Manager Queue stays accurate
  for (const entry of state.logs) {
    if (entry.brandId === brandId && entry.status === 'pending') {
      entry.distributor = name;
    }
  }

  const res = persist();
  if (res.ok) notify();
  return res;
}

export function addLog(entry) {
  const newRecord = {
    id: generateId(),
    type: entry.type, // 'expiry' | 'damaged'
    status: 'pending', // 'pending' | 'returned' | 'replaced'
    productId: entry.productId,
    brandId: entry.brandId,
    brandName: entry.brandName,
    productName: entry.productName,
    variantLabel: entry.variantLabel,
    categoryName: entry.categoryName,
    subCategoryName: entry.subCategoryName,
    distributor: entry.distributor || 'Unassigned',
    expiryDate: entry.expiryDate || null,
    quantity: Number(entry.quantity) || 1,
    unit: entry.unit || 'pcs',
    damagedCount: Number(entry.damagedCount) || 0,
    packSize: entry.packSize ? Number(entry.packSize) : null,
    note: (entry.note || '').trim(),
    photoDataUrl: entry.photoDataUrl || null,
    createdAt: new Date().toISOString(),
    resolvedAt: null
  };

  state.logs.unshift(newRecord);
  const res = persist();
  if (!res.ok) {
    // Roll back in memory if quota exceeded
    state.logs.shift();
    return res;
  }
  notify();
  return { ok: true, record: newRecord };
}

export function resolveLog(logId, resolution) {
  const item = state.logs.find((l) => l.id === logId);
  if (!item) return { ok: false, error: 'Item not found.' };
  item.status = resolution; // 'returned' | 'replaced'
  item.resolvedAt = new Date().toISOString();
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function reopenLog(logId) {
  const item = state.logs.find((l) => l.id === logId);
  if (!item) return { ok: false, error: 'Item not found.' };
  item.status = 'pending';
  item.resolvedAt = null;
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function deleteLog(logId) {
  const idx = state.logs.findIndex((l) => l.id === logId);
  if (idx === -1) return { ok: false };
  state.logs.splice(idx, 1);
  const res = persist();
  if (res.ok) notify();
  return res;
}

export function exportBackup() {
  return JSON.stringify({
    exportedAt: new Date().toISOString(),
    app: 'KRG Market Expiry & Returns Tracker',
    data: state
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
      version: 1,
      brandDistributors: incoming.brandDistributors || {},
      distributors: Array.isArray(incoming.distributors) ? incoming.distributors : [],
      logs: incoming.logs || []
    };
    const res = persist();
    if (res.ok) notify();
    return res;
  } catch {
    return { ok: false, error: 'Could not read JSON backup file.' };
  }
}

export function resetAll() {
  state = structuredClone(DEFAULT_STATE);
  const res = persist();
  if (res.ok) notify();
  return res;
}
