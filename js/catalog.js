import { getState } from './store.js';

let rawCatalog = null;

export async function loadCatalog() {
  if (rawCatalog) return rawCatalog;
  const response = await fetch('./catalog.json');
  if (!response.ok) {
    throw new Error('Failed to load starter catalog.json');
  }
  rawCatalog = await response.json();
  return rawCatalog;
}

export function getBrandDistributor(brandId) {
  const { brandDistributors } = getState();
  if (brandDistributors && brandDistributors[brandId]) {
    return brandDistributors[brandId];
  }
  const brand = rawCatalog?.brands.find((b) => b.id === brandId);
  return brand?.distributor || 'Unassigned';
}

export function getBrandById(brandId) {
  const brand = rawCatalog?.brands.find((b) => b.id === brandId);
  if (!brand) return null;
  return { ...brand, distributor: getBrandDistributor(brand.id) };
}

export function getCategoryById(categoryId) {
  return rawCatalog?.categories.find((c) => c.id === categoryId) || null;
}

export function getSubCategoryById(subCategoryId) {
  return rawCatalog?.subCategories.find((s) => s.id === subCategoryId) || null;
}

export function getProductById(productId) {
  const p = rawCatalog?.products.find((item) => item.id === productId);
  if (!p) return null;
  const brand = getBrandById(p.brandId);
  const sub = getSubCategoryById(p.subCategoryId);
  const cat = sub ? getCategoryById(sub.categoryId) : null;
  return {
    ...p,
    brandName: brand?.name || '',
    distributor: brand?.distributor || 'Unassigned',
    subCategoryName: sub?.name || '',
    categoryId: cat?.id || '',
    categoryName: cat?.name || ''
  };
}

function matchesDistributorFilter(brandId, filter) {
  if (!filter || filter === 'ALL') return true;
  const dist = getBrandDistributor(brandId);
  return dist === filter;
}

export function getDistributorsWithCounts() {
  if (!rawCatalog) return [];
  const counts = new Map();
  let unassignedCount = 0;

  for (const b of rawCatalog.brands) {
    const d = getBrandDistributor(b.id);
    if (d === 'Unassigned') {
      unassignedCount += 1;
    } else {
      counts.set(d, (counts.get(d) || 0) + 1);
    }
  }

  const assigned = Array.from(counts.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, brandCount]) => ({ name, brandCount }));

  return [
    { name: 'ALL', label: 'All Categories', brandCount: rawCatalog.brands.length },
    ...assigned.map((a) => ({ name: a.name, label: a.name, brandCount: a.brandCount })),
    { name: 'Unassigned', label: 'Unassigned', brandCount: unassignedCount }
  ];
}

export function getCategories(distributorFilter = 'ALL') {
  if (!rawCatalog) return [];
  return rawCatalog.categories.map((cat) => {
    const subs = rawCatalog.subCategories.filter((s) => s.categoryId === cat.id);
    const subIds = new Set(subs.map((s) => s.id));
    const prods = rawCatalog.products.filter(
      (p) => subIds.has(p.subCategoryId) && matchesDistributorFilter(p.brandId, distributorFilter)
    );
    const activeSubs = subs.filter((s) =>
      rawCatalog.products.some((p) => p.subCategoryId === s.id && matchesDistributorFilter(p.brandId, distributorFilter))
    );
    return {
      ...cat,
      subCategoryCount: activeSubs.length,
      productCount: prods.length
    };
  }).filter((c) => distributorFilter === 'ALL' || c.productCount > 0);
}

export function getSubCategories(categoryId, distributorFilter = 'ALL') {
  if (!rawCatalog) return [];
  return rawCatalog.subCategories
    .filter((s) => s.categoryId === categoryId)
    .map((s) => {
      const prods = rawCatalog.products.filter(
        (p) => p.subCategoryId === s.id && matchesDistributorFilter(p.brandId, distributorFilter)
      );
      const brandSet = new Set(prods.map((p) => p.brandId));
      return { ...s, brandCount: brandSet.size, productCount: prods.length };
    })
    .filter((s) => distributorFilter === 'ALL' || s.productCount > 0);
}

export function getBrandsInSubCategory(subCategoryId, distributorFilter = 'ALL') {
  if (!rawCatalog) return [];
  const prods = rawCatalog.products.filter(
    (p) => p.subCategoryId === subCategoryId && matchesDistributorFilter(p.brandId, distributorFilter)
  );
  const byBrand = new Map();
  for (const p of prods) {
    byBrand.set(p.brandId, (byBrand.get(p.brandId) || 0) + 1);
  }
  return Array.from(byBrand.entries())
    .map(([brandId, productCount]) => {
      const brand = getBrandById(brandId);
      return { ...brand, productCount };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getProductsByBrand(brandId, subCategoryId = null) {
  if (!rawCatalog) return [];
  return rawCatalog.products
    .filter((p) => p.brandId === brandId && (!subCategoryId || p.subCategoryId === subCategoryId))
    .map((p) => getProductById(p.id));
}

export function searchItems(query, distributorFilter = 'ALL') {
  if (!rawCatalog) return [];
  const cleaned = query.trim().toLowerCase();
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  return rawCatalog.products
    .filter((p) => matchesDistributorFilter(p.brandId, distributorFilter))
    .map((p) => getProductById(p.id))
    .filter((item) => {
      const haystack = [
        item.brandName,
        item.name,
        item.variant,
        item.subCategoryName,
        item.categoryName,
        item.distributor
      ].join(' ').toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    })
    .slice(0, 40);
}

export function getAllBrands() {
  if (!rawCatalog) return [];
  return rawCatalog.brands
    .map((b) => ({ ...b, distributor: getBrandDistributor(b.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
