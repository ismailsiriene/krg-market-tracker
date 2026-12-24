/**
 * Camera barcode scanner adapter (using vendored html5-qrcode)
 * and free Open Food Facts v2 API lookup helper.
 */

let scannerInstance = null;
let isScanning = false;
let decodeLocked = false;

export function guessCategoryFromTags(tags = []) {
  const joined = (Array.isArray(tags) ? tags.join(' ') : '').toLowerCase();
  if (/baby|infant|diaper|formula|napp/.test(joined)) return 'baby-care';
  if (/detergent|cleaning|bleach|dish|laundry|soap-powder|tissue|toilet-paper/.test(joined)) return 'cleaning';
  if (/shampoo|toothpaste|deodorant|cosmetic|hygiene|skin-care|shower|soap/.test(joined)) return 'personal-care';
  if (/frozen|ice-cream|sausage|nugget|burger|poultry/.test(joined)) return 'frozen-meat';
  if (/tea|coffee|espresso|cocoa-mix/.test(joined)) return 'tea-coffee';
  if (/oil|olive-oil|rice|pasta|noodle-dry|flour|sugar|honey|spread|nutella|hazelnut-spread|lentil|bulgur/.test(joined)) return 'oils-pantry';
  if (/ketchup|mayonnaise|mustard|sauce|paste|pickle|olive|spice|bouillon|vinegar/.test(joined)) return 'condiments';
  if (/milk|dairy|cheese|yogurt|labneh|butter|cream/.test(joined)) return 'dairy';
  if (/canned|tuna|sardine|bean|chickpea|foul|noodle|ramen/.test(joined)) return 'canned';
  if (/beverage|drink|soda|cola|juice|water|energy-drink/.test(joined)) return 'drinks';
  if (/snack|biscuit|cookie|cake|chip|crisp|chocolate|candy|wafer|croissant/.test(joined)) return 'snacks';
  return 'snacks';
}

export async function stopBarcodeScanner() {
  decodeLocked = false;
  if (!scannerInstance) return;
  const inst = scannerInstance;
  scannerInstance = null;
  const wasScanning = isScanning;
  isScanning = false;
  try {
    if (wasScanning) {
      await inst.stop();
    }
  } catch {
    // Ignore stop errors if camera was already released
  }
  try {
    inst.clear();
  } catch {
    // Ignore clear errors
  }
}

export async function startBarcodeScanner(containerId, onDecoded, onError) {
  await stopBarcodeScanner();

  const Html5QrcodeLib = window.Html5Qrcode;
  if (!Html5QrcodeLib) {
    onError?.('Barcode camera library not loaded. You can type the barcode below.');
    return false;
  }

  const formats = window.Html5QrcodeSupportedFormats;
  const supportedFormats = formats
    ? [
        formats.EAN_13,
        formats.EAN_8,
        formats.UPC_A,
        formats.UPC_E,
        formats.CODE_128,
        formats.CODE_39,
        formats.ITF,
        formats.QR_CODE
      ].filter((f) => f !== undefined)
    : undefined;

  const container = document.getElementById(containerId);
  if (!container) return false;
  container.innerHTML = '';

  const instance = supportedFormats
    ? new Html5QrcodeLib(containerId, { formatsToSupport: supportedFormats, verbose: false })
    : new Html5QrcodeLib(containerId, { verbose: false });

  scannerInstance = instance;
  decodeLocked = false;

  try {
    await instance.start(
      { facingMode: 'environment' },
      {
        fps: 10,
        qrbox: { width: 250, height: 140 },
        aspectRatio: 1.5
      },
      async (decodedText) => {
        if (decodeLocked) return;
        const code = String(decodedText || '').trim();
        if (!code) return;
        decodeLocked = true;
        await stopBarcodeScanner();
        onDecoded?.(code);
      },
      () => {
        // Ignore per-frame decode misses
      }
    );
    isScanning = true;
    return true;
  } catch (err) {
    isScanning = false;
    scannerInstance = null;
    const msg = err?.message || String(err || 'Camera unavailable');
    onError?.(
      /permission|denied|notallowed/i.test(msg)
        ? 'Camera permission denied. Enter the barcode manually below.'
        : 'Camera not available on this device. Enter the barcode manually below.'
    );
    return false;
  }
}

export async function lookupOpenFoodFacts(barcode) {
  const code = String(barcode || '').trim().replace(/\s+/g, '');
  if (!code) return { found: false, barcode: code, offline: false };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_en,brands,quantity,image_front_small_url,image_url,categories_tags`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!resp.ok) {
      return { found: false, barcode: code, offline: false };
    }

    const data = await resp.json();
    if (data?.status === 1 && data?.product) {
      const p = data.product;
      const name = (p.product_name || p.product_name_en || '').trim();
      const brandRaw = (p.brands || '').split(',')[0].trim();
      const variant = (p.quantity || '').trim();
      const imageUrl = (p.image_front_small_url || p.image_url || '').trim();
      const categoryId = guessCategoryFromTags(p.categories_tags || []);

      return {
        found: true,
        barcode: code,
        name: name || `Product ${code}`,
        brand: brandRaw,
        variant,
        imageUrl,
        categoryId
      };
    }

    return { found: false, barcode: code, offline: false };
  } catch {
    clearTimeout(timeout);
    return { found: false, barcode: code, offline: true };
  }
}
