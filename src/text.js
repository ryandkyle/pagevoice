// Text cleanup for OCR output and splitting into ~15 second speech chunks.

// Piper voices speak roughly 14-16 characters per second, so ~220 chars is about 15 s.
export const TARGET_CHARS = 220;
export const MAX_CHARS = 320;

/** Turn raw OCR text (hard line breaks, hyphenation) into clean paragraphs. */
export function cleanOcrText(raw) {
  return raw
    .replace(/\r/g, '')
    .replace(/[‐‑­-]\n(?=\p{Ll})/gu, '') // re-join words hyphenated across lines
    .split(/\n\s*\n/) // paragraphs
    .map((p) =>
      p
        .split('\n')
        .filter((line) => !/^\s*\d{1,4}\s*$/.test(line)) // lone page numbers
        .join(' ')
        .replace(/[|]/g, 'I') // common Tesseract confusion
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
    .join('\n\n');
}

function splitSentences(paragraph) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
    return [...seg.segment(paragraph)].map((s) => s.segment.trim()).filter(Boolean);
  }
  return paragraph.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}

/** Break one over-long sentence at clause punctuation, then at word boundaries. */
function splitLong(sentence) {
  if (sentence.length <= MAX_CHARS) return [sentence];
  const out = [];
  let cur = '';
  const pieces = sentence.split(/(?<=[,;:—])\s+/);
  for (const piece of pieces) {
    if (piece.length > MAX_CHARS) {
      if (cur) { out.push(cur); cur = ''; }
      for (const word of piece.split(/\s+/)) {
        if ((cur + ' ' + word).trim().length > TARGET_CHARS && cur) { out.push(cur); cur = word; }
        else cur = (cur + ' ' + word).trim();
      }
    } else if ((cur + ' ' + piece).trim().length > TARGET_CHARS && cur) {
      out.push(cur);
      cur = piece;
    } else {
      cur = (cur + ' ' + piece).trim();
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Group sentences into chunks of roughly TARGET_CHARS, never crossing a paragraph boundary. */
export function chunkText(text) {
  const chunks = [];
  for (const paragraph of text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    let cur = '';
    for (const sentence of splitSentences(paragraph).flatMap(splitLong)) {
      const candidate = cur ? `${cur} ${sentence}` : sentence;
      if (cur && candidate.length > TARGET_CHARS) {
        chunks.push(cur);
        cur = sentence;
      } else {
        cur = candidate;
      }
    }
    if (cur) chunks.push(cur);
  }
  return chunks;
}
