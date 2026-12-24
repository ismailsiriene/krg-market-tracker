/**
 * Zero-dependency IndexedDB storage for compressed product/proof photos
 * and user-added / edited / deleted catalog overrides.
 * Maintains synchronous in-memory mirrors hydrated once on app startup.
 */

const DB_NAME = 'krg_market_tracker_db';
const DB_VERSION = 1;
const STORE_IMAGES = 'images';
const STORE_META = 'meta';
const CUSTOM_CATALOG_KEY = 'customCatalog';
const FALLBACK_CATALOG_LS_KEY = 'krg_custom_catalog_v1';
const IDB_TIMEOUT_MS = 1500;

let dbPromise = null;
let idbAvailable = false;

const imageCache = new Map(); // id -> dataUrl

function emptyCustomCatalog() {
  return {
    brands: [],
    products: [],
    productOverrides: {},
    brandOverrides: {},
    deletedProductIds: []
  };
}

function normalizeCustomCatalog(raw) {
  if (!raw || typeof raw !== 'object') return emptyCustomCatalog();
  return {
    brands: Array.isArray(raw.brands) ? raw.brands : [],
    products: Array.isArray(raw.products) ? raw.products : [],
    productOverrides: raw.productOverrides && typeof raw.productOverrides === 'object' ? raw.productOverrides : {},
    brandOverrides: raw.brandOverrides && typeof raw.brandOverrides === 'object' ? raw.brandOverrides : {},
    deletedProductIds: Array.isArray(raw.deletedProductIds) ? raw.deletedProductIds : []
  };
}

let customCatalogCache = emptyCustomCatalog();

function openDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    idbAvailable = false;
    return Promise.resolve(null);
  }

  dbPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (val, avail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      idbAvailable = avail;
      resolve(val);
    };

    const timer = setTimeout(() => {
      console.warn('IndexedDB open timed out; using localStorage fallback.');
      finish(null, false);
    }, IDB_TIMEOUT_MS);

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_IMAGES)) {
          db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onblocked = () => {
        console.warn('IndexedDB open blocked; using localStorage fallback.');
        finish(null, false);
      };
      req.onsuccess = () => finish(req.result, true);
      req.onerror = () => finish(null, false);
    } catch {
      finish(null, false);
    }
  });

  return dbPromise;
}

function loadFallbackCatalogFromLS() {
  try {
    const raw = localStorage.getItem(FALLBACK_CATALOG_LS_KEY);
    if (!raw) return emptyCustomCatalog();
    return normalizeCustomCatalog(JSON.parse(raw));
  } catch {
    return emptyCustomCatalog();
  }
}

export async function initIdbStorage() {
  const db = await openDb();
  if (!db) {
    customCatalogCache = loadFallbackCatalogFromLS();
    return false;
  }

  try {
    const hydrate = Promise.all([
      new Promise((resolve) => {
        const tx = db.transaction(STORE_IMAGES, 'readonly');
        const store = tx.objectStore(STORE_IMAGES);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = req.result || [];
          imageCache.clear();
          for (const row of rows) {
            if (row?.id && row?.dataUrl) {
              imageCache.set(row.id, row.dataUrl);
            }
          }
          resolve();
        };
        req.onerror = () => resolve();
      }),
      new Promise((resolve) => {
        const tx = db.transaction(STORE_META, 'readonly');
        const store = tx.objectStore(STORE_META);
        const req = store.get(CUSTOM_CATALOG_KEY);
        req.onsuccess = () => {
          const val = req.result?.value;
          if (val && typeof val === 'object') {
            customCatalogCache = normalizeCustomCatalog(val);
          } else {
            customCatalogCache = loadFallbackCatalogFromLS();
          }
          resolve();
        };
        req.onerror = () => {
          customCatalogCache = loadFallbackCatalogFromLS();
          resolve();
        };
      })
    ]);

    let timer;
    await Promise.race([
      hydrate,
      new Promise((resolve) => {
        timer = setTimeout(() => {
          console.warn('IndexedDB hydration timed out; continuing with current state.');
          resolve();
        }, IDB_TIMEOUT_MS);
      })
    ]);
    clearTimeout(timer);
    return true;
  } catch (err) {
    console.warn('IndexedDB hydration failed, using fallback:', err);
    customCatalogCache = loadFallbackCatalogFromLS();
    return false;
  }
}

export function saveImageWithId(id, dataUrl) {
  if (!id || !dataUrl) return null;
  if (!idbAvailable) {
    return dataUrl;
  }

  imageCache.set(id, dataUrl);
  openDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_IMAGES, 'readwrite');
      tx.objectStore(STORE_IMAGES).put({ id, dataUrl, savedAt: Date.now() });
    } catch (err) {
      console.warn('IndexedDB image write failed:', err);
    }
  });
  return `idb:${id}`;
}

export function saveImage(dataUrl) {
  if (!dataUrl) return null;
  const id = `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  return saveImageWithId(id, dataUrl);
}

export function resolveImageSrc(ref) {
  if (!ref || typeof ref !== 'string') return null;
  if (ref.startsWith('idb:')) {
    return imageCache.get(ref.slice(4)) || null;
  }
  return ref;
}

export function getAllCachedImages() {
  const out = {};
  for (const [id, dataUrl] of imageCache.entries()) {
    out[id] = dataUrl;
  }
  return out;
}

export function getIdbImageStats() {
  let approxBytes = 0;
  for (const val of imageCache.values()) {
    approxBytes += Math.round((val.length * 3) / 4);
  }
  return {
    count: imageCache.size,
    approxKB: Math.round(approxBytes / 1024)
  };
}

export function getCustomCatalog() {
  return customCatalogCache;
}

export function saveCustomCatalog(nextCatalog) {
  customCatalogCache = normalizeCustomCatalog(nextCatalog);

  if (idbAvailable) {
    openDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put({ key: CUSTOM_CATALOG_KEY, value: customCatalogCache });
      } catch (err) {
        console.warn('IndexedDB catalog write failed:', err);
      }
    });
  } else {
    try {
      localStorage.setItem(FALLBACK_CATALOG_LS_KEY, JSON.stringify(customCatalogCache));
    } catch (err) {
      console.warn('Fallback localStorage catalog write failed:', err);
    }
  }
}

export function clearIdbAll() {
  imageCache.clear();
  customCatalogCache = emptyCustomCatalog();
  try { localStorage.removeItem(FALLBACK_CATALOG_LS_KEY); } catch { /* ignore */ }
  openDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction([STORE_IMAGES, STORE_META], 'readwrite');
      tx.objectStore(STORE_IMAGES).clear();
      tx.objectStore(STORE_META).clear();
    } catch (err) {
      console.warn('IndexedDB clear failed:', err);
    }
  });
}
