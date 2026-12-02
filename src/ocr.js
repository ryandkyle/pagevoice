import { createWorker } from 'tesseract.js';
import { cleanOcrText } from './text.js';

let workerPromise = null;
let progressListener = () => {};

function getWorker(lang = 'eng') {
  workerPromise ??= createWorker(lang, 1, {
    logger: (m) => progressListener(m),
  });
  return workerPromise;
}

/** Downscale and grayscale/contrast-stretch the photo; big phone photos are slow and no more accurate. */
async function preprocess(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const maxSide = 2400;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  const img = g.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let min = 255, max = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  const range = Math.max(1, max - min);
  for (let i = 0; i < d.length; i += 4) {
    const v = ((d[i] - min) * 255) / range;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

/** OCR one image file. onProgress receives 0..1 and a status label. */
export async function recognizeImage(file, onProgress = () => {}) {
  progressListener = (m) => onProgress(m.progress ?? 0, m.status ?? '');
  onProgress(0, 'preparing image');
  const canvas = await preprocess(file);
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas);
  return cleanOcrText(data.text);
}
