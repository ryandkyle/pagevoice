import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChunkedAudioPlayer } from '../src/player.js';

class FakeCtx {
  currentTime = 0; state = 'running'; destination = {}; started = [];
  async resume() {}
  createBufferSource() {
    const ctx = this;
    return { connect() {}, disconnect() {}, start(when, offset) { this.when = when; this.offset = offset; ctx.started.push(this); }, stop() { this.stopped = true; } };
  }
}
const buf = (duration) => ({ duration });

test('schedules chunks back to back with no gap', async () => {
  const ctx = new FakeCtx();
  const p = new ChunkedAudioPlayer(ctx);
  p.append(buf(15)); p.append(buf(14));
  await p.play();
  const [a, b] = ctx.started;
  assert.equal(b.when - a.when, 15);
  p.append(buf(16)); // arrives while playing
  assert.equal(ctx.started[2].when - a.when, 29);
});

test('seek across chunk boundary uses correct chunk and offset', async () => {
  const ctx = new FakeCtx();
  const p = new ChunkedAudioPlayer(ctx);
  [15, 15, 15].forEach((d) => p.append(buf(d)));
  await p.play();
  ctx.currentTime = 12; // ~12 s in
  p.seekBy(5);
  const live = ctx.started.filter((s) => !s.stopped);
  assert.equal(live[0].buffer, p.chunks[1].buffer);
  assert.ok(Math.abs(live[0].offset - (12 - 0.03 + 5 - 15)) < 1e-9);
  assert.equal(live.length, 2);
  ctx.currentTime += 1;
  assert.ok(Math.abs(p.position - (12 - 0.03 + 5 + 1 - 0.03)) < 1e-9);
});

test('seek clamps to start and to generated audio; pause holds position', async () => {
  const ctx = new FakeCtx();
  const p = new ChunkedAudioPlayer(ctx);
  p.append(buf(15));
  p.seekBy(-30); assert.equal(p.position, 0);
  p.seekBy(30); assert.equal(p.position, 15);
  p.seekTo(4); p.pause(); assert.equal(p.position, 4);
});

test('resumes when playback ran dry before next chunk arrived', async () => {
  const ctx = new FakeCtx();
  const p = new ChunkedAudioPlayer(ctx);
  p.append(buf(10));
  await p.play();
  ctx.currentTime = 20; // stalled 10 s
  assert.ok(p.buffering);
  p.append(buf(10));
  const last = ctx.started.at(-1);
  assert.equal(last.offset, 0);
  assert.ok(last.when >= 20);
  assert.ok(Math.abs(p.position - (10 - 0.03)) < 0.05);
});

test('truncate drops later chunks and resumes when replacements arrive', async () => {
  const ctx = new FakeCtx();
  const p = new ChunkedAudioPlayer(ctx);
  [10, 10, 10].forEach((d) => p.append(buf(d)));
  p.markComplete();
  await p.play();
  ctx.currentTime = 12; // in chunk 1
  p.truncate(1);
  assert.equal(p.chunks.length, 1);
  assert.equal(p.complete, false);
  assert.ok(p.position <= 10);
  p.append(buf(8));
  assert.equal(p.chunks[1].start, 10);
  assert.equal(ctx.started.filter((s) => !s.stopped).at(-1).buffer, p.chunks[1].buffer);
});

test('ServerEngine.endpoint handles bases with and without /v1', async () => {
  const { ServerEngine } = await import('../src/engines.js');
  assert.equal(ServerEngine.endpoint('https://api.openai.com', '/audio/speech'), 'https://api.openai.com/v1/audio/speech');
  assert.equal(ServerEngine.endpoint('https://api.deepinfra.com/v1/openai/', '/audio/speech'), 'https://api.deepinfra.com/v1/openai/audio/speech');
  assert.equal(ServerEngine.endpoint('https://openrouter.ai/api/v1', '/audio/speech'), 'https://openrouter.ai/api/v1/audio/speech');
  assert.equal(ServerEngine.endpoint('https://pc.tail.ts.net', '/audio/voices'), 'https://pc.tail.ts.net/v1/audio/voices');
  assert.equal(ServerEngine.endpoint('https://pc.tail.ts.net/v1', '/audio/speech'), 'https://pc.tail.ts.net/v1/audio/speech');
});
