import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanOcrText, chunkText, MAX_CHARS } from '../src/text.js';

test('cleanOcrText joins lines, fixes hyphenation, drops page numbers', () => {
  const raw = 'It was the best of times, it was the wor-\nst of times, it was\nthe age of wisdom.\n\n42\n\nNext paragraph here.';
  assert.equal(cleanOcrText(raw), 'It was the best of times, it was the worst of times, it was the age of wisdom.\n\nNext paragraph here.');
});

test('chunkText keeps chunks near 15 s and preserves all words', () => {
  const sentence = 'The quick brown fox jumps over the lazy dog near the riverbank. ';
  const text = sentence.repeat(30) + '\n\n' + 'Short para.';
  const chunks = chunkText(text);
  assert.ok(chunks.length > 5);
  for (const c of chunks) assert.ok(c.length <= MAX_CHARS, c.length);
  assert.equal(chunks.at(-1), 'Short para.');
  assert.equal(chunks.join(' ').split(/\s+/).length, text.trim().split(/\s+/).length);
});

test('chunkText splits a giant run-on sentence', () => {
  const text = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
  const chunks = chunkText(text);
  assert.ok(chunks.length >= 4);
  for (const c of chunks) assert.ok(c.length <= MAX_CHARS);
  assert.equal(chunks.join(' '), text);
});
