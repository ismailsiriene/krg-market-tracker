/**
 * RFC-4180 compliant CSV parser and 10-column template generator for bulk catalog imports.
 * Supports:
 *  - New 10-column normalized schema:
 *    category,subgroup,manufacturer,default_distributor,distribution_model,brand,sku_name,size_flavor,barcodes,image_url
 *  - Legacy 9-column conflated files (detects company == distributor duplication)
 *  - Legacy 6-column files (name,brand,category,barcode,distributor,image_url)
 */

const HEADER_ALIASES = {
  category: 'category',
  category_name: 'category',
  cat: 'category',
  aisle: 'category',

  subgroup: 'subgroup',
  sub_group: 'subgroup',
  subcategory: 'subgroup',
  sub_category: 'subgroup',

  manufacturer: 'manufacturer',
  company: 'manufacturer',
  parent: 'manufacturer',
  brand_owner: 'manufacturer',

  default_distributor: 'default_distributor',
  distributor: 'default_distributor',
  supplier: 'default_distributor',
  agent: 'default_distributor',

  distribution_model: 'distribution_model',
  model: 'distribution_model',
  channel: 'distribution_model',

  brand: 'brand',
  brand_name: 'brand',

  sku_name: 'sku_name',
  name: 'sku_name',
  product: 'sku_name',
  product_name: 'sku_name',
  title: 'sku_name',

  size_flavor: 'size_flavor',
  variant: 'size_flavor',
  size: 'size_flavor',
  flavor: 'size_flavor',
  pack: 'size_flavor',

  barcodes: 'barcodes',
  barcode: 'barcodes',
  ean: 'barcodes',
  ean13: 'barcodes',
  upc: 'barcodes',
  code: 'barcodes',

  image_url: 'image_url',
  image: 'image_url',
  photo: 'image_url',
  photo_url: 'image_url',

  unit_price: 'unit_price',
  price: 'unit_price',
  cost: 'unit_price'
};

const KNOWN_KRG_DISTRIBUTORS = [
  'al-hayat', 'cci iraq', 'green iraq', 'karwanchi', 'firstray', 'accbc',
  'al mouyasser', 'fattal', 'qmitc', 'al-hakkak', 'al tawasul', 'almarabh',
  'al-amin', 'doust', 'bamo', 'altunkaya', 'sahel al iraq', 'halabja',
  'rasan', 'solico', 'kalleh', 'qerat al-mas', 'cihan group', 'al-yasra',
  'reka zakho', 'barakat al-iraq', 'pan gulf', 'al awsat', 'al-jaaf',
  'brusk', 'jisr al-arab', 'brand co', 'waddi al urdun', 'nosh', 'kogay karwan',
  'al-rayan', 'al-kafeel', 'msa group'
];

function looksLikeKrgDistributor(name) {
  const lower = String(name || '').toLowerCase();
  return KNOWN_KRG_DISTRIBUTORS.some((k) => lower.includes(k));
}

export function splitBarcodeList(raw) {
  const out = [];
  const seen = new Set();
  for (const part of String(raw || '').split(/[,;|]+/)) {
    const cleaned = part.trim().replace(/\s+/g, '');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function tokenizeCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);

  return rows;
}

export function parseCsvText(text) {
  const matrix = tokenizeCsv(text);
  const errors = [];

  if (!matrix.length) {
    return { headers: [], rows: [], errors: ['CSV file is empty.'], schema: 'unknown' };
  }

  const rawHeaders = matrix[0].map((h) => h.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''));
  const headers = rawHeaders.map((key) => HEADER_ALIASES[key] || key);
  const isLegacy9 = rawHeaders.includes('company') && !headers.includes('distribution_model');

  if (!headers.includes('sku_name')) {
    errors.push('Missing required "sku_name" (or "name") column in CSV header.');
    return { headers, rows: [], errors, schema: 'unknown' };
  }

  const rows = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const obj = {
      category: '',
      subgroup: '',
      manufacturer: '',
      default_distributor: '',
      distribution_model: '',
      brand: '',
      sku_name: '',
      size_flavor: '',
      barcodes: [],
      image_url: '',
      unit_price: null
    };

    let rawBarcodes = '';
    let rawPrice = '';
    for (let c = 0; c < headers.length; c++) {
      const col = headers[c];
      const val = cells[c] ?? '';
      if (col === 'barcodes') {
        rawBarcodes = rawBarcodes ? `${rawBarcodes},${val}` : val;
      } else if (col === 'unit_price') {
        rawPrice = val;
      } else if (col in obj) {
        obj[col] = val;
      }
    }

    obj.barcodes = splitBarcodeList(rawBarcodes);
    if (rawPrice !== '') {
      const parsedPrice = parseFloat(String(rawPrice).replace(/,/g, '').trim());
      obj.unit_price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null;
    }

    // Handle legacy 9-column conflated rows where company == distributor
    if (isLegacy9) {
      const mfg = obj.manufacturer.trim();
      const dist = obj.default_distributor.trim();
      if (mfg && dist && mfg.toLowerCase() === dist.toLowerCase() && !looksLikeKrgDistributor(dist)) {
        obj.default_distributor = 'Unassigned';
        obj.distribution_model = 'Multi-Agent (Verify)';
      } else if (!obj.distribution_model) {
        obj.distribution_model = looksLikeKrgDistributor(dist) ? 'Exclusive Iraq Agent' : 'Multi-Agent (Verify)';
      }
    }

    if (!obj.sku_name) {
      errors.push(`Row ${r + 1}: skipped because product name is empty.`);
      continue;
    }

    // Legacy compatibility aliases
    obj.name = obj.sku_name;
    obj.variant = obj.size_flavor;
    obj.distributor = obj.default_distributor;
    rows.push(obj);
  }

  return {
    headers,
    rows,
    errors,
    schema: isLegacy9 ? 'legacy-9col' : (headers.includes('distribution_model') ? 'normalized-10col' : 'legacy-6col')
  };
}

export function getSampleCsvTemplate() {
  return [
    'category,subgroup,manufacturer,default_distributor,distribution_model,brand,sku_name,size_flavor,barcodes,image_url,unit_price',
    'Drinks,Soft Drinks,PepsiCo,Al-Hayat Company (Al Hayat Pepsi),Sole KRG Bottler,Pepsi,Pepsi Cola Can,330ml,6281007011235,,500',
    'Drinks,Energy Drinks,Red Strong,Jisr Al-Arab,Open Wholesale (Verify),Red Strong,Red Strong Classic Energy Can,355ml,,,1000',
    'Snacks,Wafers & Crackers,Eti Gıda,Unassigned,Multi-Agent (Verify),Eti,Eti Wafe Up Hazelnut Cream Wafer,160g,,,1500',
    'Baby Care,Diapers & Wipes,Hayat Kimya,Pan Gulf Marketing,Exclusive Iraq Agent,Molfix,Molfix Midi Pants No.3,108pcs,"8690536845590,6224008817550",,'
  ].join('\n');
}
