// Turns Tesseract's block/paragraph/line/word tree into listenable text, dropping the
// fragments that make listening painful: handwriting, margin notes, underlines/smudges
// read as letters, and bits of the facing page. Pure function so it can be unit tested.
import { cleanOcrText } from './text.js';

const KEEP_SINGLE = new Set(['a', 'A', 'I', 'O', 'o', '&']);
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const width = (b) => b.bbox.x1 - b.bbox.x0;
const height = (b) => b.bbox.y1 - b.bbox.y0;
const letters = (t) => (t.match(/\p{L}/gu) ?? []).length;

/**
 * @param {Array} blocks  Tesseract `data.blocks`
 * @param {object} [opt]
 * @returns {{ text: string, kept: number, dropped: number }} kept/dropped are word counts
 */
export function filterOcrBlocks(blocks, opt = {}) {
  const minWordConf = opt.minWordConf ?? 30;
  const minLineConf = opt.minLineConf ?? 55;
  const minParaConf = opt.minParaConf ?? 60;

  const paragraphs = (blocks ?? []).flatMap((b) => b.paragraphs ?? []);
  const lines = paragraphs.flatMap((p) => p.lines ?? []);
  if (!lines.length) return { text: '', kept: 0, dropped: 0 };

  // "Body text" geometry: typical line height and width, from confident lines only.
  const good = lines.filter((l) => l.confidence >= 70 && letters(l.text) >= 10);
  const ref = good.length >= 3 ? good : lines;
  const bodyHeight = median(ref.map(height));
  const bodyWidth = median(ref.map(width));

  // Typical gap between words; marks far past the end (or before the start) of a line are
  // usually bits of the facing page, the gutter or the page edge, not words.
  const gaps = lines.flatMap((l) => (l.words ?? []).slice(1).map((w, i) => w.bbox.x0 - l.words[i].bbox.x1)).filter((g) => g > 0);
  const edgeGap = Math.max(3 * median(gaps), bodyHeight * 1.2, 1);

  // Running header: the page's first line, short, with a page number or no lowercase-starting words.
  const firstLine = lines[0];
  const isHeader = (l) => l === firstLine && lines.length > 3 && (l.words ?? []).length <= 6 &&
    ((l.words ?? []).some((w) => /^\d{1,4}$/.test(w.text)) || (l.words ?? []).every((w) => !/^\p{Ll}/u.test(w.text)));

  let kept = 0;
  let dropped = 0;
  const out = [];

  for (const p of paragraphs) {
    const pWords = p.lines.flatMap((l) => l.words ?? []);
    // Narrow, off-size, or low-confidence paragraphs are margin notes, headers or handwriting.
    const narrow = bodyWidth && width(p) < bodyWidth * 0.35;
    const offSize = bodyHeight && median(p.lines.map(height)) > bodyHeight * 1.8;
    if (p.confidence < minParaConf || ((narrow || offSize) && p.confidence < 80)) {
      dropped += pWords.length;
      continue;
    }

    const lineTexts = [];
    for (const l of p.lines) {
      // A lone "|" between two words is almost always the pronoun I.
      const words = (l.words ?? []).map((w, i, ws) => (w.text === '|' && i > 0 && i < ws.length - 1 ? { ...w, text: 'I', confidence: Math.max(w.confidence, 80) } : w));
      if (l.confidence < minLineConf || letters(l.text) < 2 || isHeader(l)) {
        dropped += words.length;
        continue;
      }
      const keptWords = words.filter((w, i) => {
        const t = w.text.trim();
        const isolated = (i === words.length - 1 && i > 0 && w.bbox.x0 - words[i - 1].bbox.x1 > edgeGap) ||
          (i === 0 && words.length > 1 && words[1].bbox.x0 - w.bbox.x1 > edgeGap);
        const ok = t && !(isolated && w.confidence < 80) &&
          w.confidence >= minWordConf &&
          // lone stray letters ("b", "p") are almost always noise unless very confident
          !(letters(t) === 1 && t.replace(/[^\p{L}]/gu, '').length === 1 && !KEEP_SINGLE.has(t.replace(/[^\p{L}&]/gu, '')) && w.confidence < 85) &&
          // strings with no letters or digits at all (".,'~") add nothing
          /[\p{L}\p{N}]/u.test(t);
        if (ok) kept++; else dropped++;
        return ok;
      });
      if (keptWords.length) lineTexts.push(keptWords.map((w) => w.text).join(' '));
    }
    if (lineTexts.length) out.push(lineTexts.join('\n'));
  }

  return { text: cleanOcrText(out.join('\n\n')), kept, dropped };
}
