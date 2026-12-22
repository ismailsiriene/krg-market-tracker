/**
 * Media capture, client-side image compression for localStorage safety,
 * and a clean adapter hook for connecting a Vision AI API later.
 */

const MAX_DIMENSION = 480;
const JPEG_QUALITY = 0.62;

export function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected photo.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
          if (width >= height) {
            height = Math.round((height * MAX_DIMENSION) / width);
            width = MAX_DIMENSION;
          } else {
            width = Math.round((width * MAX_DIMENSION) / height);
            height = MAX_DIMENSION;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        resolve({
          dataUrl,
          width,
          height,
          approxBytes: Math.round((dataUrl.length * 3) / 4),
          capturedAt: new Date().toISOString()
        });
      };
      img.src = ev.target.result;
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
