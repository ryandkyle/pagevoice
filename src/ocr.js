import { createWorker } from 'tesseract.js';
import { cleanOcrText } from './text.js';
import { filterOcrBlocks } from './ocrFilter.js';

let workerPromise = null;
let progressListener = () => {};

function getWorker(lang = 'eng') {
  workerPromise ??= createWorker(lang, 1, {
    logger: (m) => progressListener(m),
  });
  return workerPromise;
}

/**
 * Bradley adaptive threshold on a grayscale buffer. Phone photos of books have uneven light
 * (shadow in the gutter, curl near the spine); a per-neighbourhood threshold handles that far
 * better than Tesseract's single global one.
 */
export function adaptiveThreshold(gray, w, h, windowFrac = 1 / 24, t = 0.15) {
  const s = Math.max(8, Math.round(Math.max(w, h) * windowFrac)) >> 1;
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - s), y1 = Math.min(h - 1, y + s);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - s), x1 = Math.min(w - 1, x + s);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integral[(y1 + 1) * (w + 1) + x1 + 1] - integral[y0 * (w + 1) + x1 + 1]
        - integral[(y1 + 1) * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
      out[y * w + x] = gray[y * w + x] * count <= sum * (1 - t) ? 0 : 255;
    }
  }
  return out;
}

/** Downscale, grayscale and binarize the photo; big phone photos are slow and no more accurate. */
async function preprocess(file, { binarize = true } = {}) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const maxSide = 2400;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  const w = (canvas.width = Math.round(bitmap.width * scale));
  const h = (canvas.height = Math.round(bitmap.height * scale));
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const bw = binarize ? adaptiveThreshold(gray, w, h) : null;
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) d[i] = d[i + 1] = d[i + 2] = bw ? bw[p] : gray[p];
  g.putImageData(img, 0, 0);
  return canvas;
}

/**
 * OCR one image file. onProgress receives 0..1 and a status label.
 * With `skipUnclear` (default), low-confidence fragments (handwriting, margin notes, smudges) are dropped.
 * Returns { text, dropped } where dropped is the number of words removed.
 */
export async function recognizeImage(file, onProgress = () => {}, { skipUnclear = true, binarize = true, debug = false } = {}) {
  progressListener = (m) => onProgress(m.progress ?? 0, m.status ?? '');
  onProgress(0, 'preparing image');
  const canvas = await preprocess(file, { binarize });
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  if (debug) return { blocks: data.blocks };
  if (!skipUnclear || !data.blocks) return { text: cleanOcrText(data.text), dropped: 0 };
  const { text, dropped } = filterOcrBlocks(data.blocks);
  return { text, dropped };
}

/** Resize a photo for a vision model: enough detail for small print, small enough to upload fast. */
export async function photoToDataUrl(file, maxSide = 2000) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.85);
}
