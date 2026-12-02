import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterOcrBlocks } from '../src/ocrFilter.js';

const word = (text, confidence, x0) => ({ text, confidence, bbox: { x0, x1: x0 + text.length * 20, y0: 0, y1: 40 } });
const line = (y, x0, words) => {
  let x = x0;
  const ws = words.map(([t, c]) => { const w = word(t, c, x); x = w.bbox.x1 + 10; return w; });
  const conf = ws.reduce((n, w) => n + w.confidence, 0) / ws.length;
  return { text: ws.map((w) => w.text).join(' '), confidence: conf, words: ws, bbox: { x0, x1: x, y0: y, y1: y + 40 } };
};
const para = (lines) => ({
  lines,
  confidence: lines.reduce((n, l) => n + l.confidence, 0) / lines.length,
  bbox: { x0: Math.min(...lines.map((l) => l.bbox.x0)), x1: Math.max(...lines.map((l) => l.bbox.x1)), y0: lines[0].bbox.y0, y1: lines.at(-1).bbox.y1 },
});
const body = (y) => line(y, 200, 'the quick brown fox jumps over the lazy dog again'.split(' ').map((t) => [t, 92]));

test('keeps body text, drops margin scribbles, noise words and junk lines', () => {
  const main = para([body(0), body(50), line(100, 200, [['every', 90], ['Ilo', 20], ['quiet', 91], ['b', 60], ['moment', 93], ['a', 88], ['.,~', 70]]), body(150)]);
  const margin = para([line(60, 10, [['Bu', 55], ['spiti', 50]])]);
  const scribble = para([line(400, 200, [['mmwnwm', 20], ['vwvv', 25]])]);
  const { text, dropped } = filterOcrBlocks([{ paragraphs: [main, margin, scribble] }]);
  assert.match(text, /every quiet moment a/);
  assert.doesNotMatch(text, /Ilo|\bb\b|Bu|spiti|mmwnwm|~/);
  assert.equal(dropped, 3 + 2 + 2); // Ilo, b, .,~ + margin note + scribble line
});

test('narrow but confident paragraphs (e.g. a short closing line) are kept', () => {
  const short = para([line(200, 200, [['The', 95], ['end.', 95]])]);
  const { text } = filterOcrBlocks([{ paragraphs: [para([body(0), body(50), body(100)]), short] }]);
  assert.match(text, /The end\.$/);
});

test('turns a lone | between words into I', () => {
  const p = para([body(0), body(50), line(100, 200, [['However,', 95], ['|', 70], ['would', 96], ['suggest', 96]])]);
  assert.match(filterOcrBlocks([{ paragraphs: [p] }]).text, /However, I would suggest/);
});
