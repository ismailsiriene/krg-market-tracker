import {
  getState,
  setBrandDistributor,
  setManyBrandDistributors,
  computeFrecencyScore,
  getUsageStat,
  isBrandHidden,
  isProductHidden,
  recordUsage,
  updatePendingLogsForProduct
} from './store.js';
import { getCustomCatalog, saveCustomCatalog } from './idb.js';

export const DISTRIBUTION_MODELS = [
  'Sole KRG Bottler',
  'Exclusive Iraq Agent',
  'Multi-Agent (Verify)',
  'Open Wholesale (Verify)'
];

const VERIFY_MODELS = new Set([
  'Multi-Agent (Verify)',
  'Open Wholesale (Verify)'
]);

let rawCatalog = null;

export async function loadCatalog() {
  if (rawCatalog) return rawCatalog;
  const response = await fetch('./catalog.json', { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error('Failed to load starter catalog.json');
  }
  rawCatalog = await response.json();
  return rawCatalog;
}

function hashText(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Generates a Firestore-safe ID strictly matching ^[a-z0-9-]+$ (max 64 chars).
 * Falls back to a stable hash for non-Latin names (Kurdish/Arabic).
 */
export function slugifyId(text, prefix = 'item') {
  const raw = String(text || '').trim().toLowerCase();
  const slug = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  if (slug && /^[a-z0-9-]+$/.test(slug)) return slug;
  return `${prefix}-${hashText(raw || String(Date.now()))}`.slice(0, 64);
}

export function normalizeBarcodes(raw) {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[,;|]+/);
  const out = [];
  const seen = new Set();
  for (const part of arr) {
    const cleaned = String(part || '').trim().replace(/\s+/g, '');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

export function makeSubgroupKey(categoryId, subgroupName) {
  return `${categoryId}::${String(subgroupName || 'General').trim()}`;
}

export function isVerifyDistributionModel(model) {
  return VERIFY_MODELS.has(String(model || '').trim());
}

function normalizeDistributionModel(rawModel, fallbackDist = 'Unassigned') {
  const val = String(rawModel || '').trim();
  if (DISTRIBUTION_MODELS.includes(val)) return val;
  if (/sole/i.test(val)) return 'Sole KRG Bottler';
  if (/exclusive/i.test(val)) return 'Exclusive Iraq Agent';
  if (/open|wholesale/i.test(val)) return 'Open Wholesale (Verify)';
  if (/multi|verify/i.test(val)) return 'Multi-Agent (Verify)';
  return fallbackDist && fallbackDist !== 'Unassigned' ? 'Multi-Agent (Verify)' : 'Open Wholesale (Verify)';
}

function getMergedBrandsRaw() {
  const base = rawCatalog?.brands || [];
  const custom = getCustomCatalog();
  const customBrands = custom.brands || [];
  const brandOverrides = custom.brandOverrides || {};

  const seen = new Set();
  const out = [];
  for (const b of [...base, ...customBrands]) {
    if (!b?.id || seen.has(b.id)) continue;
    seen.add(b.id);
    const ov = brandOverrides[b.id];
    out.push(ov ? { ...b, ...ov, id: b.id } : { ...b });
  }
  return out;
}

function hydrateBrand(b) {
  if (!b) return null;
  const { brandDistributors } = getState();
  const confirmed = brandDistributors && brandDistributors[b.id] ? brandDistributors[b.id] : null;
  const defaultDist = String(b.default_distributor || b.distributor || 'Unassigned').trim() || 'Unassigned';
  const model = normalizeDistributionModel(b.distribution_model, defaultDist);
  const isVerifyModel = isVerifyDistributionModel(model);
  const effectiveDistributor = confirmed || defaultDist;
  const needsVerification = !confirmed && (isVerifyModel || effectiveDistributor === 'Unassigned');
  const confirmedReturnDistributor = confirmed || (!isVerifyModel && defaultDist !== 'Unassigned' ? defaultDist : null);

  return {
    ...b,
    name: b.name || 'Generic',
    manufacturer: b.manufacturer || b.name || 'Unknown',
    default_distributor: defaultDist,
    distribution_model: model,
    confirmedDistributor: confirmed,
    effectiveDistributor,
    distributor: effectiveDistributor,
    isVerifyModel,
    needsVerification,
    confirmedReturnDistributor,
    isHidden: isBrandHidden(b.id)
  };
}

function getMergedBrandMap() {
  const map = new Map();
  for (const b of getMergedBrandsRaw()) {
    map.set(b.id, hydrateBrand(b));
  }
  return map;
}

function getMergedProductsRaw() {
  const base = rawCatalog?.products || [];
  const custom = getCustomCatalog();
  const customProducts = custom.products || [];
  const productOverrides = custom.productOverrides || {};
  const deletedSet = new Set(custom.deletedProductIds || []);

  const seen = new Set();
  const out = [];
  for (const p of [...base, ...customProducts]) {
    if (!p?.id || seen.has(p.id) || deletedSet.has(p.id)) continue;
    seen.add(p.id);
    const ov = productOverrides[p.id];
    const merged = ov ? { ...p, ...ov, id: p.id } : { ...p };
    if (merged.barcodes !== undefined) {
      merged.barcodes = normalizeBarcodes(merged.barcodes);
    } else if (merged.barcode) {
      merged.barcodes = normalizeBarcodes([merged.barcode]);
    } else {
      merged.barcodes = [];
    }
    out.push(merged);
  }
  return out;
}

function getCategoryMap() {
  const map = new Map();
  for (const c of rawCatalog?.categories || []) {
    map.set(c.id, c);
  }
  return map;
}

const VALID_PRICE_UNITS = ['pcs', 'packs', 'cartons'];

function normalizeUnitPrices(rawObj, fallbackSinglePrice = null, fallbackUnit = 'pcs') {
  const out = {};
  if (rawObj && typeof rawObj === 'object') {
    for (const u of VALID_PRICE_UNITS) {
      const val = Number(rawObj[u]);
      if (Number.isFinite(val) && val > 0) {
        out[u] = val;
      }
    }
  }
  const targetUnit = VALID_PRICE_UNITS.includes(fallbackUnit) ? fallbackUnit : 'pcs';
  if (out[targetUnit] === undefined && fallbackSinglePrice !== null && fallbackSinglePrice !== undefined && fallbackSinglePrice !== '') {
    const fallback = Number(fallbackSinglePrice);
    if (Number.isFinite(fallback) && fallback > 0) {
      out[targetUnit] = fallback;
    }
  }
  return out;
}

function hydrateProduct(p, brandMap = null, catMap = null) {
  if (!p) return null;
  const bMap = brandMap || getMergedBrandMap();
  const cMap = catMap || getCategoryMap();

  const brand = bMap.get(p.brandId) || hydrateBrand({
    id: p.brandId || slugifyId(p.brand || 'generic', 'brand'),
    name: p.brand || p.brandName || 'Generic',
    manufacturer: p.manufacturer || p.brand || 'Unknown',
    default_distributor: p.default_distributor || 'Unassigned',
    distribution_model: p.distribution_model || 'Open Wholesale (Verify)'
  });

  const catId = p.categoryId || matchCategoryId(p.category);
  const cat = cMap.get(catId) || (rawCatalog?.categories || [])[0] || { id: catId, name: p.category || 'General', icon: 'can' };
  const rawSku = String(p.sku_name ?? p.name ?? '').trim();
  const skuName = rawSku || brand.name;
  const rawSize = String(p.size_flavor ?? p.variant ?? '').trim();
  const sizeFlavor = rawSize === 'Standard' ? '' : rawSize;
  const subgroup = String(p.subgroup ?? p.subCategoryName ?? '').trim();
  const barcodes = normalizeBarcodes(p.barcodes !== undefined ? p.barcodes : p.barcode);
  const imageUrl = String(p.image_url ?? p.imageUrl ?? '').trim();
  const manufacturer = String(p.manufacturer || brand.manufacturer || brand.name).trim();
  const model = brand.distribution_model;
  const hiddenDirect = isProductHidden(p.id, null);
  const hidden = isProductHidden(p.id, brand.id);
  const unitPrices = normalizeUnitPrices(p.unit_prices, p.unit_price);

  return {
    ...p,
    id: p.id,
    brandId: brand.id,
    categoryId: cat.id,
    categoryIcon: cat.icon || 'can',
    // 10 clean normalized fields + per-unit pricing
    category: cat.name,
    subgroup,
    manufacturer,
    default_distributor: brand.effectiveDistributor,
    distribution_model: model,
    brand: brand.name,
    sku_name: skuName,
    size_flavor: sizeFlavor,
    barcodes,
    image_url: imageUrl,
    unit_prices: unitPrices,
    unit_price: unitPrices.pcs ?? null,
    // Routing metadata
    confirmedDistributor: brand.confirmedDistributor,
    confirmedReturnDistributor: brand.confirmedReturnDistributor,
    isVerifyModel: brand.isVerifyModel,
    needsVerification: brand.needsVerification,
    suggestedDistributor: brand.default_distributor,
    effectiveDistributor: brand.effectiveDistributor,
    distributor: brand.effectiveDistributor,
    // Hidden flags
    isHidden: hidden,
    isHiddenDirect: hiddenDirect,
    isBrandHidden: brand.isHidden,
    // Compatibility aliases
    name: skuName,
    variant: sizeFlavor,
    brandName: brand.name,
    categoryName: cat.name,
    subCategoryName: subgroup,
    barcode: barcodes[0] || '',
    imageUrl
  };
}

function getAllHydratedProducts({ includeHidden = false } = {}) {
  const bMap = getMergedBrandMap();
  const cMap = getCategoryMap();
  const list = getMergedProductsRaw().map((p) => hydrateProduct(p, bMap, cMap));
  return includeHidden ? list : list.filter((p) => !p.isHidden);
}

// ---------- Generic Frecency / Recency / Alpha Sorting ----------
function getFrecencyMeta(bucket, key, now) {
  const stat = getUsageStat(bucket, key);
  return {
    score: computeFrecencyScore(bucket, key, now),
    lastUsedAt: stat?.lastUsedAt || 0,
    usageCount: stat?.usageCount || 0
  };
}

export function sortByRank(items, sortBy = 'frecency', bucket, keyFn, labelFn) {
  const list = [...items];
  const now = Date.now();

  if (sortBy === 'za') {
    return list.sort((a, b) => labelFn(b).localeCompare(labelFn(a)));
  }
  if (sortBy === 'az') {
    return list.sort((a, b) => labelFn(a).localeCompare(labelFn(b)));
  }

  const metaMap = new Map();
  for (const item of list) {
    metaMap.set(item, getFrecencyMeta(bucket, keyFn(item), now));
  }

  if (sortBy === 'recent') {
    return list.sort((a, b) => {
      const mA = metaMap.get(a);
      const mB = metaMap.get(b);
      if (mB.lastUsedAt !== mA.lastUsedAt) return mB.lastUsedAt - mA.lastUsedAt;
      if (mB.usageCount !== mA.usageCount) return mB.usageCount - mA.usageCount;
      return labelFn(a).localeCompare(labelFn(b));
    });
  }

  // Default: 'frecency' — Most & Recently Used, tie-break A–Z
  return list.sort((a, b) => {
    const mA = metaMap.get(a);
    const mB = metaMap.get(b);
    if (Math.abs(mB.score - mA.score) > 0.0001) return mB.score - mA.score;
    if (mB.lastUsedAt !== mA.lastUsedAt) return mB.lastUsedAt - mA.lastUsedAt;
    return labelFn(a).localeCompare(labelFn(b));
  });
}

function matchesDistributorFilter(brand, filter) {
  if (!filter || filter === 'ALL') return true;
  if (!brand) return false;
  if (filter === 'NEEDS_VERIFY') return brand.needsVerification;
  if (filter === 'Unassigned') return brand.effectiveDistributor === 'Unassigned';
  return brand.effectiveDistributor === filter;
}

// ---------- Basic Lookups ----------
export function getCatalogCounts({ includeHidden = true } = {}) {
  const custom = getCustomCatalog();
  const prods = getMergedProductsRaw();
  const visibleCount = includeHidden ? prods.length : getAllHydratedProducts({ includeHidden: false }).length;
  return {
    categories: rawCatalog?.categories?.length || 0,
    brands: getMergedBrandsRaw().length,
    products: prods.length,
    visibleProducts: visibleCount,
    customProducts: (custom.products || []).length,
    editedProducts: Object.keys(custom.productOverrides || {}).length,
    deletedProducts: (custom.deletedProductIds || []).length
  };
}

export function getBrandDistributor(brandId) {
  const brand = getBrandById(brandId);
  return brand?.effectiveDistributor || 'Unassigned';
}

export function getBrandById(brandId) {
  if (!brandId) return null;
  const raw = getMergedBrandsRaw().find((b) => b.id === brandId);
  return raw ? hydrateBrand(raw) : null;
}

export function getCategoryById(categoryId) {
  return rawCatalog?.categories?.find((c) => c.id === categoryId) || null;
}

export function getAllCategories() {
  return rawCatalog?.categories ? [...rawCatalog.categories] : [];
}

export function getProductById(productId) {
  if (!productId) return null;
  const p = getMergedProductsRaw().find((item) => item.id === productId);
  return p ? hydrateProduct(p) : null;
}

export function getSubgroupsForCategory(categoryId) {
  const set = new Set();
  for (const p of getMergedProductsRaw()) {
    const cid = p.categoryId || matchCategoryId(p.category);
    if (!categoryId || cid === categoryId) {
      const sg = String(p.subgroup || '').trim();
      if (sg) set.add(sg);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

// ---------- Ranked Lists for Pickers & Settings ----------
export function getAllDistributorsRanked() {
  const set = new Set();
  for (const d of rawCatalog?.distributors || []) {
    if (d && d !== 'Unassigned') set.add(d);
  }
  for (const d of getState().distributors || []) {
    if (d && d !== 'Unassigned') set.add(d);
  }
  for (const b of getMergedBrandMap().values()) {
    if (b.effectiveDistributor && b.effectiveDistributor !== 'Unassigned') {
      set.add(b.effectiveDistributor);
    }
  }
  return sortByRank(
    Array.from(set),
    'frecency',
    'distributor',
    (d) => d,
    (d) => d
  );
}

export function getAllManufacturersRanked() {
  const set = new Set();
  for (const b of getMergedBrandMap().values()) {
    if (b.manufacturer) set.add(b.manufacturer);
  }
  for (const p of getMergedProductsRaw()) {
    if (p.manufacturer) set.add(p.manufacturer);
  }
  return sortByRank(
    Array.from(set),
    'frecency',
    'manufacturer',
    (m) => m,
    (m) => m
  );
}

export function getAllBrandsRanked(includeHidden = true) {
  const brands = Array.from(getMergedBrandMap().values());
  const filtered = includeHidden ? brands : brands.filter((b) => !b.isHidden);
  return sortByRank(filtered, 'frecency', 'brand', (b) => b.id, (b) => b.name);
}

export function getAllBrands() {
  return getAllBrandsRanked(true);
}

// ---------- Per-Item Unit-Aware Price Memory ----------
export function getProductUnitPrice(product, unit = 'pcs') {
  if (!product || !VALID_PRICE_UNITS.includes(unit)) return null;
  const val = Number(product.unit_prices?.[unit]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function setProductUnitPrice(productId, price, unit = 'pcs') {
  const num = Number(price);
  if (!productId || !VALID_PRICE_UNITS.includes(unit) || !Number.isFinite(num) || num <= 0) {
    return { ok: false };
  }
  const current = getProductById(productId);
  if (!current) return { ok: false };

  const nextUnitPrices = { ...(current.unit_prices || {}), [unit]: num };
  const custom = getCustomCatalog();
  const customProducts = [...(custom.products || [])];
  const productOverrides = { ...(custom.productOverrides || {}) };

  const customIdx = customProducts.findIndex((p) => p.id === productId);
  if (customIdx >= 0) {
    customProducts[customIdx] = {
      ...customProducts[customIdx],
      unit_prices: nextUnitPrices,
      unit_price: nextUnitPrices.pcs ?? null
    };
  }
  productOverrides[productId] = {
    ...(productOverrides[productId] || {}),
    unit_prices: nextUnitPrices,
    unit_price: nextUnitPrices.pcs ?? null
  };

  saveCustomCatalog({
    brands: [...(custom.brands || [])],
    products: customProducts,
    productOverrides,
    brandOverrides: { ...(custom.brandOverrides || {}) },
    deletedProductIds: [...(custom.deletedProductIds || [])]
  });
  return { ok: true, unit_prices: nextUnitPrices };
}

// ---------- Cascading ("Differential Diagnosis") Picker Queries ----------
export function findBrandMetadata(brandName) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/['’`]/g, '');
  const target = norm(brandName);
  if (!target) return null;
  const bMap = getMergedBrandMap();
  let matched = null;
  for (const b of bMap.values()) {
    if (norm(b.name) === target) {
      matched = b;
      break;
    }
  }
  if (!matched) return null;
  const catCounts = new Map();
  for (const p of getMergedProductsRaw()) {
    if (p.brandId === matched.id) {
      const cid = p.categoryId || matchCategoryId(p.category);
      catCounts.set(cid, (catCounts.get(cid) || 0) + 1);
    }
  }
  let primaryCategoryId = '';
  let bestCount = -1;
  for (const [cid, count] of catCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      primaryCategoryId = cid;
    }
  }
  return { brand: matched, primaryCategoryId };
}

export function getManufacturersForPicker({ categoryId = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const prods = getAllHydratedProducts({ includeHidden: true });
  const inCatSet = new Set();
  const allSet = new Set();

  for (const p of prods) {
    if (!p.manufacturer) continue;
    allSet.add(p.manufacturer);
    if (!categoryId || p.categoryId === categoryId) {
      inCatSet.add(p.manufacturer);
    }
  }
  for (const b of getMergedBrandMap().values()) {
    if (b.manufacturer) {
      allSet.add(b.manufacturer);
      if (!categoryId) inCatSet.add(b.manufacturer);
    }
  }

  const primaryRanked = sortByRank(Array.from(inCatSet), 'frecency', 'manufacturer', (m) => m, (m) => m);
  const toOpt = (name) => {
    const stat = getUsageStat('manufacturer', name);
    return { value: name, label: name, meta: stat?.usageCount ? `${stat.usageCount}×` : '' };
  };

  if (!q) {
    return { primary: primaryRanked.map(toOpt), other: [] };
  }

  const primary = primaryRanked.filter((m) => m.toLowerCase().includes(q)).map(toOpt);
  const otherNames = Array.from(allSet).filter((m) => !inCatSet.has(m) && m.toLowerCase().includes(q));
  const other = sortByRank(otherNames, 'frecency', 'manufacturer', (m) => m, (m) => m).map(toOpt);
  return { primary, other };
}

export function getBrandsForPicker({ categoryId = '', manufacturer = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const mfgLower = String(manufacturer || '').trim().toLowerCase();
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden: true });
  const primaryIds = new Set();

  for (const p of prods) {
    const catOk = !categoryId || p.categoryId === categoryId;
    const mfgOk = !mfgLower || p.manufacturer.toLowerCase() === mfgLower;
    if (catOk && mfgOk) primaryIds.add(p.brandId);
  }
  if (!categoryId) {
    for (const b of bMap.values()) {
      if (!mfgLower || b.manufacturer.toLowerCase() === mfgLower) {
        primaryIds.add(b.id);
      }
    }
  }

  const primaryBrands = sortByRank(
    Array.from(primaryIds).map((id) => bMap.get(id)).filter(Boolean),
    'frecency',
    'brand',
    (b) => b.id,
    (b) => b.name
  );
  const toOpt = (b) => {
    const stat = getUsageStat('brand', b.id);
    return {
      value: b.name,
      label: b.name,
      sub: b.manufacturer,
      meta: stat?.usageCount ? `${stat.usageCount}×` : ''
    };
  };

  if (!q) {
    return { primary: primaryBrands.map(toOpt), other: [] };
  }

  const matchBrand = (b) => `${b.name} ${b.manufacturer}`.toLowerCase().includes(q);
  const primary = primaryBrands.filter(matchBrand).map(toOpt);
  const otherBrands = sortByRank(
    Array.from(bMap.values()).filter((b) => !primaryIds.has(b.id) && matchBrand(b)),
    'frecency',
    'brand',
    (b) => b.id,
    (b) => b.name
  );
  return { primary, other: otherBrands.map(toOpt) };
}

export function getProductNamesForPicker({ brandName = '', categoryId = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const brandLower = String(brandName || '').trim().toLowerCase();
  if (!brandLower) return { primary: [], other: [] };

  const prods = getAllHydratedProducts({ includeHidden: true }).filter(
    (p) => p.brand.toLowerCase() === brandLower
  );
  const ranked = sortByRank(prods, 'frecency', 'sku', (p) => p.id, (p) => p.sku_name);

  const seenPrimary = new Set();
  const seenOther = new Set();
  const primary = [];
  const other = [];

  for (const p of ranked) {
    const name = p.sku_name;
    if (!name || (q && !name.toLowerCase().includes(q))) continue;
    const isCatMatch = !categoryId || p.categoryId === categoryId;
    if (isCatMatch) {
      if (!seenPrimary.has(name.toLowerCase())) {
        seenPrimary.add(name.toLowerCase());
        primary.push({ value: name, label: name });
      }
    } else if (!seenPrimary.has(name.toLowerCase()) && !seenOther.has(name.toLowerCase())) {
      seenOther.add(name.toLowerCase());
      other.push({ value: name, label: name });
    }
  }
  return { primary, other: q ? other : [] };
}

export function getSizeFlavorsForPicker({ brandName = '', skuName = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const brandLower = String(brandName || '').trim().toLowerCase();
  const skuLower = String(skuName || '').trim().toLowerCase();
  if (!brandLower) return { primary: [], other: [] };

  let prods = getAllHydratedProducts({ includeHidden: true }).filter(
    (p) => p.brand.toLowerCase() === brandLower && p.size_flavor
  );
  if (skuLower) {
    const exactSku = prods.filter((p) => p.sku_name.toLowerCase() === skuLower);
    if (exactSku.length) prods = exactSku;
  }

  const seen = new Set();
  const primary = [];
  for (const p of prods) {
    const val = p.size_flavor;
    const key = val.toLowerCase();
    if (seen.has(key) || (q && !key.includes(q))) continue;
    seen.add(key);
    primary.push({ value: val, label: val });
  }
  return { primary, other: [] };
}

export function getDistributorsForPicker({ categoryId = '', manufacturer = '', query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const mfgLower = String(manufacturer || '').trim().toLowerCase();
  const allRanked = getAllDistributorsRanked();
  const activeSet = new Set();

  if (categoryId || mfgLower) {
    for (const p of getAllHydratedProducts({ includeHidden: true })) {
      const catOk = !categoryId || p.categoryId === categoryId;
      const mfgOk = !mfgLower || p.manufacturer.toLowerCase() === mfgLower;
      if (catOk && mfgOk && p.effectiveDistributor && p.effectiveDistributor !== 'Unassigned') {
        activeSet.add(p.effectiveDistributor);
      }
    }
  }

  const toOpt = (name) => {
    const stat = getUsageStat('distributor', name);
    return { value: name, label: name, meta: stat?.usageCount ? `${stat.usageCount}×` : '' };
  };

  if (!activeSet.size) {
    const filtered = q ? allRanked.filter((d) => d.toLowerCase().includes(q)) : allRanked;
    return { primary: filtered.map(toOpt), other: [] };
  }

  const primaryNames = allRanked.filter((d) => activeSet.has(d));
  const otherNames = allRanked.filter((d) => !activeSet.has(d));
  if (!q) {
    return { primary: primaryNames.map(toOpt), other: [] };
  }
  return {
    primary: primaryNames.filter((d) => d.toLowerCase().includes(q)).map(toOpt),
    other: otherNames.filter((d) => d.toLowerCase().includes(q)).map(toOpt)
  };
}

export function getHiddenEntities() {
  const { hiddenItems } = getState();
  const bMap = getMergedBrandMap();
  const cMap = getCategoryMap();
  const hiddenBrandSet = new Set(hiddenItems.brands || []);
  const hiddenProdSet = new Set(hiddenItems.products || []);

  const brands = Array.from(bMap.values())
    .filter((b) => hiddenBrandSet.has(b.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const products = getMergedProductsRaw()
    .filter((p) => hiddenProdSet.has(p.id))
    .map((p) => hydrateProduct(p, bMap, cMap))
    .sort((a, b) => a.sku_name.localeCompare(b.sku_name));

  return { brands, products };
}

// ---------- Distributor Filter Chips ----------
export function getDistributorsWithCounts(includeHidden = false) {
  if (!rawCatalog) return [];
  const brands = Array.from(getMergedBrandMap().values()).filter((b) => includeHidden || !b.isHidden);
  const counts = new Map();
  let verifyCount = 0;
  let unassignedCount = 0;

  for (const b of brands) {
    if (b.needsVerification) verifyCount += 1;
    const d = b.effectiveDistributor;
    if (d === 'Unassigned') {
      unassignedCount += 1;
    } else {
      counts.set(d, (counts.get(d) || 0) + 1);
    }
  }

  const distNames = sortByRank(
    Array.from(counts.keys()),
    'frecency',
    'distributor',
    (name) => name,
    (name) => name
  );

  const out = [
    { name: 'ALL', label: 'All Brands', brandCount: brands.length }
  ];
  if (verifyCount > 0) {
    out.push({ name: 'NEEDS_VERIFY', label: 'Verify Agent', brandCount: verifyCount });
  }
  for (const name of distNames) {
    out.push({ name, label: name, brandCount: counts.get(name) });
  }
  if (unassignedCount > 0) {
    out.push({ name: 'Unassigned', label: 'Unassigned', brandCount: unassignedCount });
  }
  return out;
}

// ---------- Drill-Down Queries (Frecency-Ranked) ----------
export function getCategories(distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden });

  const list = rawCatalog.categories
    .map((cat) => {
      const catProds = prods.filter(
        (p) => p.categoryId === cat.id && matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
      );
      const subgroups = new Set(catProds.map((p) => p.subgroup).filter(Boolean));
      const mfgs = new Set(catProds.map((p) => p.manufacturer));
      const brands = new Set(catProds.map((p) => p.brandId));
      return {
        ...cat,
        subgroupCount: subgroups.size,
        manufacturerCount: mfgs.size,
        brandCount: brands.size,
        productCount: catProds.length
      };
    })
    .filter((c) => distributorFilter === 'ALL' || c.productCount > 0);

  return sortByRank(list, sortBy, 'category', (c) => c.id, (c) => c.name);
}

export function getSubgroups(categoryId, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden }).filter(
    (p) => p.categoryId === categoryId && matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
  );

  const bySub = new Map();
  for (const p of prods) {
    const name = p.subgroup || 'General';
    if (!bySub.has(name)) bySub.set(name, { brands: new Set(), count: 0 });
    const entry = bySub.get(name);
    entry.brands.add(p.brandId);
    entry.count += 1;
  }

  const list = Array.from(bySub.entries()).map(([name, info]) => ({
    key: makeSubgroupKey(categoryId, name),
    name,
    categoryId,
    brandCount: info.brands.size,
    productCount: info.count
  }));

  return sortByRank(list, sortBy, 'subgroup', (s) => s.key, (s) => s.name);
}

export function getManufacturers(categoryId, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden }).filter(
    (p) => p.categoryId === categoryId && matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
  );

  const byMfg = new Map();
  for (const p of prods) {
    const name = p.manufacturer || p.brand || 'Unknown';
    if (!byMfg.has(name)) byMfg.set(name, { brands: new Set(), count: 0 });
    const entry = byMfg.get(name);
    entry.brands.add(p.brandId);
    entry.count += 1;
  }

  const list = Array.from(byMfg.entries()).map(([name, info]) => ({
    name,
    categoryId,
    brandCount: info.brands.size,
    productCount: info.count
  }));

  return sortByRank(list, sortBy, 'manufacturer', (m) => m.name, (m) => m.name);
}

export function getBrandsInSubgroup(categoryId, subgroupName, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden }).filter(
    (p) => p.categoryId === categoryId &&
      p.subgroup === subgroupName &&
      matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
  );

  const byBrand = new Map();
  for (const p of prods) {
    byBrand.set(p.brandId, (byBrand.get(p.brandId) || 0) + 1);
  }

  const list = Array.from(byBrand.entries()).map(([brandId, productCount]) => ({
    ...bMap.get(brandId),
    productCount
  }));

  return sortByRank(list, sortBy, 'brand', (b) => b.id, (b) => b.name);
}

export function getBrandsByManufacturer(categoryId, manufacturerName, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden }).filter(
    (p) => (!categoryId || p.categoryId === categoryId) &&
      p.manufacturer === manufacturerName &&
      matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
  );

  const byBrand = new Map();
  for (const p of prods) {
    byBrand.set(p.brandId, (byBrand.get(p.brandId) || 0) + 1);
  }

  const list = Array.from(byBrand.entries()).map(([brandId, productCount]) => ({
    ...bMap.get(brandId),
    productCount
  }));

  return sortByRank(list, sortBy, 'brand', (b) => b.id, (b) => b.name);
}

export function getProductsByBrand(brandId, { categoryId = null, subgroup = null, sortBy = 'frecency', includeHidden = false } = {}) {
  if (!rawCatalog) return [];
  const prods = getAllHydratedProducts({ includeHidden }).filter((p) =>
    p.brandId === brandId &&
    (!categoryId || p.categoryId === categoryId) &&
    (!subgroup || p.subgroup === subgroup)
  );

  return sortByRank(
    prods,
    sortBy,
    'sku',
    (p) => p.id,
    (p) => `${p.sku_name} ${p.size_flavor}`
  );
}

export function searchItems(query, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return [];
  const cleaned = String(query || '').trim().toLowerCase();
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const bMap = getMergedBrandMap();

  const matches = getAllHydratedProducts({ includeHidden })
    .filter((item) => matchesDistributorFilter(bMap.get(item.brandId), distributorFilter))
    .filter((item) => {
      const haystack = [
        item.sku_name,
        item.size_flavor,
        item.brand,
        item.manufacturer,
        item.subgroup,
        item.category,
        item.default_distributor,
        item.distribution_model,
        ...item.barcodes
      ].join(' ').toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });

  return sortByRank(
    matches,
    sortBy,
    'sku',
    (p) => p.id,
    (p) => `${p.sku_name} ${p.size_flavor}`
  ).slice(0, 80);
}

export function searchCompaniesAndBrands(query, distributorFilter = 'ALL', sortBy = 'frecency', includeHidden = false) {
  if (!rawCatalog) return { companies: [], brands: [] };
  const cleaned = String(query || '').trim().toLowerCase();
  if (!cleaned) return { companies: [], brands: [] };
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const bMap = getMergedBrandMap();
  const prods = getAllHydratedProducts({ includeHidden }).filter((p) =>
    matchesDistributorFilter(bMap.get(p.brandId), distributorFilter)
  );

  const companiesMap = new Map();
  const brandsMap = new Map();

  for (const p of prods) {
    const mfgName = p.manufacturer || p.brand || 'Unknown';
    const mfgKey = mfgName.toLowerCase();
    if (!companiesMap.has(mfgKey)) {
      companiesMap.set(mfgKey, {
        name: mfgName,
        brands: new Set(),
        categoryIds: new Set(),
        distributors: new Set(),
        productCount: 0
      });
    }
    const co = companiesMap.get(mfgKey);
    co.brands.add(p.brandId);
    co.categoryIds.add(p.categoryId);
    if (p.effectiveDistributor && p.effectiveDistributor !== 'Unassigned') {
      co.distributors.add(p.effectiveDistributor);
    }
    co.productCount += 1;

    const brandObj = bMap.get(p.brandId);
    if (brandObj) {
      if (!brandsMap.has(p.brandId)) {
        brandsMap.set(p.brandId, {
          brand: brandObj,
          categoryIds: new Set(),
          productCount: 0
        });
      }
      const br = brandsMap.get(p.brandId);
      br.categoryIds.add(p.categoryId);
      br.productCount += 1;
    }
  }

  const matchedCompanies = Array.from(companiesMap.values()).filter((c) => {
    const hay = [c.name, ...c.distributors].join(' ').toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });

  const matchedBrands = Array.from(brandsMap.values()).filter((b) => {
    const hay = [b.brand.name, b.brand.manufacturer, b.brand.effectiveDistributor].join(' ').toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });

  const companies = sortByRank(
    matchedCompanies,
    sortBy,
    'manufacturer',
    (c) => c.name,
    (c) => c.name
  ).slice(0, 30).map((c) => ({
    name: c.name,
    brandIds: Array.from(c.brands),
    brandCount: c.brands.size,
    productCount: c.productCount,
    primaryCategoryId: Array.from(c.categoryIds)[0] || ''
  }));

  const brands = sortByRank(
    matchedBrands,
    sortBy,
    'brand',
    (b) => b.brand.id,
    (b) => b.brand.name
  ).slice(0, 40).map((b) => ({
    ...b.brand,
    productCount: b.productCount,
    primaryCategoryId: Array.from(b.categoryIds)[0] || ''
  }));

  return { companies, brands };
}

export function findProductByBarcode(rawCode) {
  if (!rawCatalog) return null;
  const code = String(rawCode || '').trim().replace(/\s+/g, '');
  if (!code) return null;
  const match = getMergedProductsRaw().find((p) => {
    const codes = normalizeBarcodes(p.barcodes !== undefined ? p.barcodes : p.barcode);
    return codes.includes(code);
  });
  return match ? hydrateProduct(match) : null;
}

// ---------- Category Fuzzy Matching ----------
function matchCategoryId(rawCategory) {
  const categories = rawCatalog?.categories || [];
  if (!categories.length) return 'oils-pantry';
  const target = String(rawCategory || '').trim().toLowerCase();
  if (!target) return 'oils-pantry';

  const exact = categories.find((c) => c.id === target || c.name.toLowerCase() === target);
  if (exact) return exact.id;

  if (/drink|bev|soda|juice|water|energy|soft/.test(target)) return 'drinks';
  if (/snack|biscuit|cake|chip|choc|candy|wafer|cracker/.test(target)) return 'snacks';
  if (/dairy|milk|yogurt|labneh|cheese|butter|cream/.test(target)) return 'dairy';
  if (/can|noodle|tuna|bean|sardine/.test(target)) return 'canned';
  if (/tea|coffee|cocoa/.test(target)) return 'tea-coffee';
  if (/oil|ghee|pantry|rice|pasta|flour|sugar|spread|honey/.test(target)) return 'oils-pantry';
  if (/condiment|sauce|paste|ketchup|mayo|pickle|olive|spice|vinegar/.test(target)) return 'condiments';
  if (/frozen|meat|sausage|chicken|burger|nugget|fries/.test(target)) return 'frozen-meat';
  if (/clean|detergent|laundry|dish|bleach|paper|tissue|hygiene/.test(target)) return 'cleaning';
  if (/personal|shampoo|hair|soap|oral|deo|skin|razor|shav/.test(target)) return 'personal-care';
  if (/baby|diaper|wipe|formula|infant/.test(target)) return 'baby-care';

  const partial = categories.find((c) => c.name.toLowerCase().includes(target) || target.includes(c.id));
  return partial ? partial.id : 'oils-pantry';
}

function defaultSubgroupForCategory(categoryId) {
  return getSubgroupsForCategory(categoryId)[0] || 'General';
}

// ---------- In-App Catalog CRUD ----------
export function addCustomProduct({
  sku_name,
  name,
  size_flavor,
  variant,
  categoryId,
  category,
  subgroup = '',
  manufacturer = '',
  brand,
  brandName,
  default_distributor = '',
  distributor = '',
  distribution_model = '',
  barcodes = [],
  barcode = '',
  image_url = '',
  imageUrl = '',
  unit_price = null,
  unit_prices = null,
  price_unit = 'pcs',
  defaultPackSize = null
}) {
  const cleanBrand = String(brand ?? brandName ?? '').trim();
  if (!cleanBrand) throw new Error('Brand is required.');
  const rawName = String(sku_name ?? name ?? '').trim();
  const cleanName = rawName || cleanBrand;
  const cleanMfg = String(manufacturer || '').trim() || cleanBrand;
  const rawSize = String(size_flavor ?? variant ?? '').trim();
  const cleanSize = rawSize === 'Standard' ? '' : rawSize;

  const custom = getCustomCatalog();
  const customBrands = [...(custom.brands || [])];
  const customProducts = [...(custom.products || [])];
  const productOverrides = { ...(custom.productOverrides || {}) };
  const brandOverrides = { ...(custom.brandOverrides || {}) };
  const deletedProductIds = [...(custom.deletedProductIds || [])];

  const resolvedCatId = getCategoryById(categoryId) ? categoryId : matchCategoryId(categoryId || category);
  const resolvedCat = getCategoryById(resolvedCatId);
  const resolvedSubgroup = String(subgroup || '').trim();

  const rawDist = String(default_distributor || distributor || '').trim();
  const cleanModel = normalizeDistributionModel(distribution_model, rawDist || 'Unassigned');

  const mergedBrands = getMergedBrandsRaw();
  let existingBrand = mergedBrands.find((b) => b.name.toLowerCase() === cleanBrand.toLowerCase());

  if (!existingBrand) {
    let brandId = slugifyId(cleanBrand, 'brand');
    const existingIds = new Set(mergedBrands.map((b) => b.id));
    if (existingIds.has(brandId)) {
      brandId = `${brandId.slice(0, 56)}-${Date.now().toString(36).slice(-4)}`;
    }
    existingBrand = {
      id: brandId,
      name: cleanBrand,
      manufacturer: cleanMfg,
      default_distributor: rawDist || 'Unassigned',
      distribution_model: cleanModel
    };
    customBrands.push(existingBrand);
  }

  const cleanBarcodes = normalizeBarcodes(
    (Array.isArray(barcodes) && barcodes.length) ? barcodes : barcode
  );
  const cleanImg = String(image_url || imageUrl || '').trim();
  const cleanUnitPrices = normalizeUnitPrices(unit_prices, unit_price, price_unit);
  const prodId = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const newProduct = {
    id: prodId,
    brandId: existingBrand.id,
    categoryId: resolvedCatId,
    category: resolvedCat?.name || 'Oils & Pantry',
    subgroup: resolvedSubgroup,
    manufacturer: cleanMfg,
    default_distributor: rawDist || existingBrand.default_distributor || 'Unassigned',
    distribution_model: cleanModel,
    brand: existingBrand.name,
    sku_name: cleanName,
    size_flavor: cleanSize,
    barcodes: cleanBarcodes,
    image_url: cleanImg,
    unit_prices: cleanUnitPrices,
    unit_price: cleanUnitPrices.pcs ?? null,
    defaultPackSize: defaultPackSize ? Number(defaultPackSize) : null,
    isCustom: true
  };

  customProducts.push(newProduct);
  saveCustomCatalog({
    brands: customBrands,
    products: customProducts,
    productOverrides,
    brandOverrides,
    deletedProductIds
  });

  if (rawDist && rawDist !== 'Unassigned') {
    setBrandDistributor(existingBrand.id, rawDist, { updateOpenReturns: true });
  }

  recordUsage({
    productId: newProduct.id,
    brandId: existingBrand.id,
    subgroupKey: resolvedSubgroup ? makeSubgroupKey(resolvedCatId, resolvedSubgroup) : null,
    categoryId: resolvedCatId,
    manufacturer: cleanMfg,
    distributor: rawDist && rawDist !== 'Unassigned' ? rawDist : '',
    weight: 2
  });

  return getProductById(newProduct.id);
}

export function updateProduct(productId, updates = {}) {
  const current = getProductById(productId);
  if (!current) throw new Error('Product not found.');

  const cleanBrandName = String(updates.brand ?? updates.brandName ?? current.brand).trim();
  if (!cleanBrandName) throw new Error('Brand is required.');
  const rawName = String(updates.sku_name ?? updates.name ?? current.sku_name).trim();
  const cleanName = rawName || cleanBrandName;
  const rawSize = String(updates.size_flavor ?? updates.variant ?? current.size_flavor).trim();
  const cleanSize = rawSize === 'Standard' ? '' : rawSize;
  const cleanMfg = String(updates.manufacturer ?? current.manufacturer).trim() || cleanBrandName;
  const resolvedCatId = getCategoryById(updates.categoryId)
    ? updates.categoryId
    : matchCategoryId(updates.categoryId || updates.category || current.categoryId);
  const resolvedCat = getCategoryById(resolvedCatId);
  const cleanSubgroup = String(updates.subgroup ?? current.subgroup).trim();
  const cleanDistRaw = String(updates.default_distributor ?? updates.distributor ?? current.default_distributor).trim();
  const cleanDist = cleanDistRaw || 'Unassigned';
  const cleanModel = normalizeDistributionModel(updates.distribution_model ?? current.distribution_model, cleanDist);
  const cleanBarcodes = normalizeBarcodes(updates.barcodes !== undefined ? updates.barcodes : current.barcodes);
  const cleanImg = String(updates.image_url ?? updates.imageUrl ?? current.image_url).trim();

  const nextUnitPrices = { ...(current.unit_prices || {}) };
  if ('unit_prices' in updates && updates.unit_prices && typeof updates.unit_prices === 'object') {
    Object.assign(nextUnitPrices, normalizeUnitPrices(updates.unit_prices));
  }
  if ('unit_price' in updates) {
    if (updates.unit_price === null || updates.unit_price === '' || Number(updates.unit_price) <= 0) {
      delete nextUnitPrices.pcs;
    } else if (Number.isFinite(Number(updates.unit_price))) {
      nextUnitPrices.pcs = Number(updates.unit_price);
    }
  }

  const custom = getCustomCatalog();
  const customBrands = [...(custom.brands || [])];
  const customProducts = [...(custom.products || [])];
  const productOverrides = { ...(custom.productOverrides || {}) };
  const brandOverrides = { ...(custom.brandOverrides || {}) };
  const deletedProductIds = [...(custom.deletedProductIds || [])];

  // Resolve target brand (reuse existing or create new atomic brand)
  const mergedBrands = getMergedBrandsRaw();
  let targetBrand = mergedBrands.find((b) => b.name.toLowerCase() === cleanBrandName.toLowerCase());
  if (!targetBrand) {
    let newBrandId = slugifyId(cleanBrandName, 'brand');
    const existingIds = new Set(mergedBrands.map((b) => b.id));
    if (existingIds.has(newBrandId)) {
      newBrandId = `${newBrandId.slice(0, 56)}-${Date.now().toString(36).slice(-4)}`;
    }
    targetBrand = {
      id: newBrandId,
      name: cleanBrandName,
      manufacturer: cleanMfg,
      default_distributor: cleanDist,
      distribution_model: cleanModel
    };
    customBrands.push(targetBrand);
  }

  const patch = {
    brandId: targetBrand.id,
    brand: targetBrand.name,
    categoryId: resolvedCatId,
    category: resolvedCat?.name || current.category,
    subgroup: cleanSubgroup,
    manufacturer: cleanMfg,
    default_distributor: cleanDist,
    distribution_model: cleanModel,
    sku_name: cleanName,
    size_flavor: cleanSize,
    barcodes: cleanBarcodes,
    image_url: cleanImg,
    unit_prices: nextUnitPrices,
    unit_price: nextUnitPrices.pcs ?? null
  };

  // Update brand override if user changed distributor/model/mfg on the same brand
  const brandChanged = (
    targetBrand.id === current.brandId && (
      cleanDist !== current.default_distributor ||
      cleanModel !== current.distribution_model
    )
  );
  if (brandChanged) {
    brandOverrides[targetBrand.id] = {
      ...(brandOverrides[targetBrand.id] || {}),
      default_distributor: cleanDist,
      distribution_model: cleanModel
    };
  }

  // Write to customProducts if custom, else store in productOverrides
  const customIdx = customProducts.findIndex((p) => p.id === productId);
  if (customIdx >= 0) {
    customProducts[customIdx] = { ...customProducts[customIdx], ...patch };
  }
  productOverrides[productId] = {
    ...(productOverrides[productId] || {}),
    ...patch
  };

  saveCustomCatalog({
    brands: customBrands,
    products: customProducts,
    productOverrides,
    brandOverrides,
    deletedProductIds
  });

  if (cleanDist !== current.default_distributor || targetBrand.id !== current.brandId) {
    if (cleanDist !== current.default_distributor) {
      setBrandDistributor(targetBrand.id, cleanDist, { updateOpenReturns: true });
    }
    updatePendingLogsForProduct(productId, { distributor: cleanDist });
  }

  recordUsage({
    productId,
    brandId: targetBrand.id,
    subgroupKey: cleanSubgroup ? makeSubgroupKey(resolvedCatId, cleanSubgroup) : null,
    categoryId: resolvedCatId,
    manufacturer: cleanMfg,
    distributor: cleanDist !== 'Unassigned' ? cleanDist : '',
    weight: 1
  });

  return getProductById(productId);
}

export function deleteProduct(productId) {
  if (!productId) return { ok: false };
  const custom = getCustomCatalog();
  const customProducts = (custom.products || []).filter((p) => p.id !== productId);
  const productOverrides = { ...(custom.productOverrides || {}) };
  delete productOverrides[productId];

  const isBaseProduct = (rawCatalog?.products || []).some((p) => p.id === productId);
  const deletedSet = new Set(custom.deletedProductIds || []);
  if (isBaseProduct) deletedSet.add(productId);

  saveCustomCatalog({
    brands: [...(custom.brands || [])],
    products: customProducts,
    productOverrides,
    brandOverrides: { ...(custom.brandOverrides || {}) },
    deletedProductIds: Array.from(deletedSet)
  });

  return { ok: true };
}

export function updateBrand(brandId, {
  name,
  manufacturer,
  distributor,
  distribution_model,
  updateOpenReturns = true
} = {}) {
  const current = getBrandById(brandId);
  if (!current) throw new Error('Brand not found.');

  const cleanName = String(name ?? current.name).trim() || current.name;
  const cleanMfg = String(manufacturer ?? current.manufacturer).trim() || cleanName;
  const cleanDist = String(distributor ?? current.effectiveDistributor).trim() || 'Unassigned';
  const cleanModel = normalizeDistributionModel(distribution_model ?? current.distribution_model, cleanDist);

  const custom = getCustomCatalog();
  const customBrands = [...(custom.brands || [])];
  const customProducts = [...(custom.products || [])];
  const productOverrides = { ...(custom.productOverrides || {}) };
  const brandOverrides = { ...(custom.brandOverrides || {}) };
  const deletedProductIds = [...(custom.deletedProductIds || [])];

  const patch = {
    name: cleanName,
    manufacturer: cleanMfg,
    default_distributor: cleanDist,
    distribution_model: cleanModel
  };

  brandOverrides[brandId] = {
    ...(brandOverrides[brandId] || {}),
    ...patch
  };

  const cBrandIdx = customBrands.findIndex((b) => b.id === brandId);
  if (cBrandIdx >= 0) {
    customBrands[cBrandIdx] = { ...customBrands[cBrandIdx], ...patch };
  }

  // Ensure brand-wide edit applies across all products of this brand (clearing conflicting product-level overrides)
  for (const [pid, ov] of Object.entries(productOverrides)) {
    if (ov?.brandId === brandId || (rawCatalog?.products || []).some((p) => p.id === pid && p.brandId === brandId)) {
      productOverrides[pid] = {
        ...ov,
        brand: cleanName,
        manufacturer: cleanMfg,
        default_distributor: cleanDist,
        distribution_model: cleanModel
      };
    }
  }
  for (let i = 0; i < customProducts.length; i++) {
    if (customProducts[i].brandId === brandId) {
      customProducts[i] = {
        ...customProducts[i],
        brand: cleanName,
        manufacturer: cleanMfg,
        default_distributor: cleanDist,
        distribution_model: cleanModel
      };
    }
  }

  saveCustomCatalog({
    brands: customBrands,
    products: customProducts,
    productOverrides,
    brandOverrides,
    deletedProductIds
  });

  setBrandDistributor(brandId, cleanDist, { updateOpenReturns });
  recordUsage({
    brandId,
    manufacturer: cleanMfg,
    distributor: cleanDist !== 'Unassigned' ? cleanDist : '',
    weight: 1
  });

  return getBrandById(brandId);
}

// ---------- Bulk CSV Import (10-col + legacy 9/6-col) ----------
export function bulkImportProducts(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return { added: 0, updated: 0, skipped: 0, totalCatalog: getMergedProductsRaw().length };
  }

  const custom = getCustomCatalog();
  const customBrands = [...(custom.brands || [])];
  const customProducts = [...(custom.products || [])];
  const productOverrides = { ...(custom.productOverrides || {}) };
  const brandOverrides = { ...(custom.brandOverrides || {}) };
  const deletedProductIds = [...(custom.deletedProductIds || [])];

  const brandByLower = new Map();
  const brandIds = new Set();
  for (const b of getMergedBrandsRaw()) {
    brandByLower.set(b.name.toLowerCase(), b);
    brandIds.add(b.id);
  }

  const baseProducts = rawCatalog?.products || [];
  const baseByBarcode = new Map();
  const baseByKey = new Map();
  for (const p of baseProducts) {
    for (const bc of normalizeBarcodes(p.barcodes)) {
      baseByBarcode.set(bc, p);
    }
    const skuKey = `${p.brandId}::${String(p.sku_name || '').toLowerCase()}::${String(p.size_flavor || '').toLowerCase()}`;
    baseByKey.set(skuKey, p);
  }

  const customIdxByBarcode = new Map();
  const customIdxByKey = new Map();
  customProducts.forEach((p, idx) => {
    for (const bc of normalizeBarcodes(p.barcodes !== undefined ? p.barcodes : p.barcode)) {
      customIdxByBarcode.set(bc, idx);
    }
    const skuKey = `${p.brandId}::${String(p.sku_name || p.name || '').toLowerCase()}::${String(p.size_flavor || p.variant || '').toLowerCase()}`;
    customIdxByKey.set(skuKey, idx);
  });

  const distPairs = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cleanName = String(row.sku_name ?? row.name ?? '').trim();
    if (!cleanName) {
      skipped += 1;
      continue;
    }

    const cleanBrand = String(row.brand || '').trim() || 'Generic';
    const cleanMfg = String(row.manufacturer || '').trim() || cleanBrand;
    const cleanDist = String(row.default_distributor ?? row.distributor ?? '').trim();
    const cleanModel = normalizeDistributionModel(row.distribution_model, cleanDist || 'Unassigned');

    const brandLower = cleanBrand.toLowerCase();
    let brand = brandByLower.get(brandLower);
    if (!brand) {
      let brandId = slugifyId(cleanBrand, 'brand');
      if (brandIds.has(brandId)) {
        brandId = `${brandId.slice(0, 56)}-${(Date.now() + i).toString(36).slice(-4)}`;
      }
      brand = {
        id: brandId,
        name: cleanBrand,
        manufacturer: cleanMfg,
        default_distributor: cleanDist || 'Unassigned',
        distribution_model: cleanModel
      };
      customBrands.push(brand);
      brandByLower.set(brandLower, brand);
      brandIds.add(brandId);
    }

    if (cleanDist && cleanDist !== 'Unassigned') {
      distPairs.push([brand.id, cleanDist]);
    }

    const catId = matchCategoryId(row.category);
    const cat = getCategoryById(catId);
    const cleanSubgroup = String(row.subgroup || '').trim();
    const rawSize = String(row.size_flavor ?? row.variant ?? '').trim();
    const cleanSize = rawSize === 'Standard' ? '' : rawSize;
    const cleanBarcodes = normalizeBarcodes(row.barcodes !== undefined ? row.barcodes : row.barcode);
    const cleanImg = String(row.image_url || '').trim();
    const rowPrice = Number(row.unit_price);
    const hasRowPrice = Number.isFinite(rowPrice) && rowPrice > 0;
    const key = `${brand.id}::${cleanName.toLowerCase()}::${cleanSize.toLowerCase()}`;

    // Check if matches base seed product -> append new barcodes & optional image_url/unit_price via override
    let baseMatch = baseByKey.get(key) || null;
    if (!baseMatch) {
      for (const bc of cleanBarcodes) {
        if (baseByBarcode.has(bc)) {
          baseMatch = baseByBarcode.get(bc);
          break;
        }
      }
    }

    if (baseMatch) {
      const existingOv = productOverrides[baseMatch.id] || {};
      const mergedCodes = normalizeBarcodes([
        ...(existingOv.barcodes || baseMatch.barcodes || []),
        ...cleanBarcodes
      ]);
      const prevLen = normalizeBarcodes(existingOv.barcodes || baseMatch.barcodes || []).length;
      const shouldUpdateImg = Boolean(cleanImg && cleanImg !== (existingOv.image_url || baseMatch.image_url));
      const existingPrices = normalizeUnitPrices(existingOv.unit_prices || baseMatch.unit_prices, existingOv.unit_price ?? baseMatch.unit_price);
      const shouldUpdatePrice = hasRowPrice && existingPrices.pcs !== rowPrice;
      if (mergedCodes.length > prevLen || shouldUpdateImg || shouldUpdatePrice) {
        const nextPrices = shouldUpdatePrice ? { ...existingPrices, pcs: rowPrice } : existingPrices;
        productOverrides[baseMatch.id] = {
          ...existingOv,
          barcodes: mergedCodes,
          ...(shouldUpdateImg ? { image_url: cleanImg } : {}),
          ...(shouldUpdatePrice ? { unit_prices: nextPrices, unit_price: nextPrices.pcs ?? null } : {})
        };
        updated += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    // Check custom products
    let existingCustomIdx = customIdxByKey.get(key);
    if (existingCustomIdx === undefined) {
      for (const bc of cleanBarcodes) {
        if (customIdxByBarcode.has(bc)) {
          existingCustomIdx = customIdxByBarcode.get(bc);
          break;
        }
      }
    }

    if (existingCustomIdx !== undefined) {
      const target = customProducts[existingCustomIdx];
      target.sku_name = cleanName;
      target.size_flavor = cleanSize;
      target.categoryId = catId;
      target.category = cat?.name || target.category;
      target.subgroup = cleanSubgroup;
      target.manufacturer = cleanMfg;
      if (cleanDist) target.default_distributor = cleanDist;
      target.distribution_model = cleanModel;
      target.barcodes = normalizeBarcodes([...(target.barcodes || []), ...cleanBarcodes]);
      if (cleanImg) target.image_url = cleanImg;
      if (hasRowPrice) {
        const nextPrices = { ...normalizeUnitPrices(target.unit_prices, target.unit_price), pcs: rowPrice };
        target.unit_prices = nextPrices;
        target.unit_price = nextPrices.pcs ?? null;
      }
      for (const bc of target.barcodes) customIdxByBarcode.set(bc, existingCustomIdx);
      updated += 1;
      continue;
    }

    const newUnitPrices = hasRowPrice ? { pcs: rowPrice } : {};
    const newProduct = {
      id: `csv-${Date.now().toString(36)}-${i.toString(36)}-${Math.random().toString(36).slice(2, 4)}`,
      brandId: brand.id,
      categoryId: catId,
      category: cat?.name || 'Oils & Pantry',
      subgroup: cleanSubgroup,
      manufacturer: cleanMfg,
      default_distributor: cleanDist || brand.default_distributor || 'Unassigned',
      distribution_model: cleanModel,
      brand: brand.name,
      sku_name: cleanName,
      size_flavor: cleanSize,
      barcodes: cleanBarcodes,
      image_url: cleanImg,
      unit_prices: newUnitPrices,
      unit_price: newUnitPrices.pcs ?? null,
      defaultPackSize: null,
      isCustom: true
    };
    const newIdx = customProducts.push(newProduct) - 1;
    for (const bc of cleanBarcodes) customIdxByBarcode.set(bc, newIdx);
    customIdxByKey.set(key, newIdx);
    added += 1;
  }

  saveCustomCatalog({
    brands: customBrands,
    products: customProducts,
    productOverrides,
    brandOverrides,
    deletedProductIds
  });

  if (distPairs.length) {
    setManyBrandDistributors(distPairs, { updateOpenReturns: true });
  }

  return { added, updated, skipped, totalCatalog: getMergedProductsRaw().length };
}
