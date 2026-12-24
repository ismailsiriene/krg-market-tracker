/**
 * Media capture, adaptive clarity-first image compression ("only as much as necessary"
 * to preserve crisp expiry-date text while staying safely under Firestore's 245 KB limit),
 * live video frame capture, and a clean adapter hook for connecting a Vision AI API later.
 */

const MAX_DIMENSION = 1024;
const FALLBACK_DIMENSION = 800;
const PASSTHROUGH_MAX_BYTES = 180000;
const TARGET_MAX_BYTES = 215000;

function estimateDataUrlBytes(dataUrl) {
  const commaIdx = dataUrl.indexOf(',');
  const base64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.round((base64Len * 3) / 4);
}

function encodeScaledJpeg(source, maxEdge, quality) {
  let width = source.videoWidth || source.width;
  let height = source.videoHeight || source.height;
  if (width > maxEdge || height > maxEdge) {
    if (width >= height) {
      height = Math.round((height * maxEdge) / width);
      width = maxEdge;
    } else {
      width = Math.round((width * maxEdge) / height);
      height = maxEdge;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  // Paint white backdrop so transparent PNGs convert cleanly to JPEG
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return {
    dataUrl,
    width,
    height,
    approxBytes: estimateDataUrlBytes(dataUrl),
    quality,
    compressed: true,
    capturedAt: new Date().toISOString()
  };
}

function compressDecodedSource(source) {
  // First try keeping up to 1024px so small expiry dates stay sharp
  const primaryQualities = [0.85, 0.78, 0.70];
  let best = null;
  for (const q of primaryQualities) {
    best = encodeScaledJpeg(source, MAX_DIMENSION, q);
    if (best.approxBytes <= TARGET_MAX_BYTES) {
      return best;
    }
  }

  // Only step down to 800px if the 1024px image is still over the Firestore cap
  const fallbackQualities = [0.76, 0.68, 0.60];
  for (const q of fallbackQualities) {
    best = encodeScaledJpeg(source, FALLBACK_DIMENSION, q);
    if (best.approxBytes <= TARGET_MAX_BYTES) {
      return best;
    }
  }

  return best;
}

export function compressVideoFrame(videoEl) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
    throw new Error('Could not capture frame from camera.');
  }
  return compressDecodedSource(videoEl);
}

export function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.onload = (ev) => {
      const rawDataUrl = ev.target.result;
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected photo.'));
      img.onload = () => {
        const rawBytes = estimateDataUrlBytes(rawDataUrl);
        const canPassthrough =
          img.width <= MAX_DIMENSION &&
          img.height <= MAX_DIMENSION &&
          file.size <= PASSTHROUGH_MAX_BYTES &&
          /^image\/(jpeg|webp|png)$/i.test(file.type) &&
          rawBytes <= TARGET_MAX_BYTES;

        if (canPassthrough) {
          resolve({
            dataUrl: rawDataUrl,
            width: img.width,
            height: img.height,
            approxBytes: rawBytes,
            quality: 1,
            compressed: false,
            capturedAt: new Date().toISOString()
          });
          return;
        }

        resolve(compressDecodedSource(img));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Vision AI Adapter Hook (Stub)
 * Replace this body with a POST request to your Vision AI backend later
 * (e.g., Gemini Vision API) to auto-detect brand/product/expiry date from photos.
 */
export async function analyzeProductPhoto(photoRecord) {
  return {
    matched: false,
    provider: 'local-proof-stub',
    confidence: 0,
    suggestions: [],
    capturedAt: photoRecord?.capturedAt || new Date().toISOString()
  };
}
