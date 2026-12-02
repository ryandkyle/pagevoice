// Gapless player for a growing list of AudioBuffers, with time-based seek across chunks.
//
// Every chunk is scheduled on the AudioContext clock back to back, so there is no gap between
// chunks. Position is derived from an "anchor": the context time at which a given timeline
// position was (or will be) heard. Seeking simply stops all sources and re-anchors.

export class ChunkedAudioPlayer extends EventTarget {
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.chunks = []; // { buffer, start, end }
    this.complete = false; // true once no more chunks will be appended
    this.playing = false;
    this.pausedAt = 0;
    this.anchorCtx = 0;
    this.anchorPos = 0;
    this.sources = [];
    this.lastScheduledIndex = -1;
  }

  get availableEnd() {
    return this.chunks.length ? this.chunks[this.chunks.length - 1].end : 0;
  }

  get position() {
    if (!this.playing) return this.pausedAt;
    return Math.min(this.anchorPos + (this.ctx.currentTime - this.anchorCtx), this.availableEnd);
  }

  get buffering() {
    return this.playing && !this.complete && this.position >= this.availableEnd - 0.02;
  }

  get currentIndex() {
    const t = this.position;
    const i = this.chunks.findIndex((c) => t < c.end);
    return i === -1 ? this.chunks.length - 1 : i;
  }

  reset() {
    this.#stopSources();
    this.chunks = [];
    this.complete = false;
    this.playing = false;
    this.pausedAt = 0;
    this.lastScheduledIndex = -1;
  }

  append(buffer) {
    const start = this.availableEnd;
    const chunk = { buffer, start, end: start + buffer.duration };
    this.chunks.push(chunk);
    if (!this.playing) return;
    const when = this.anchorCtx + (chunk.start - this.anchorPos);
    if (when >= this.ctx.currentTime + 0.01) {
      this.#scheduleChunk(this.chunks.length - 1, when, 0);
    } else {
      // Playback ran dry while this chunk was being generated: resume from its start.
      this.#scheduleFrom(chunk.start);
    }
  }

  /** Drop chunks from `index` on (e.g. to re-voice them). Playback continues once new chunks arrive. */
  truncate(index) {
    if (index >= this.chunks.length) { this.complete = false; return; }
    const wasPlaying = this.playing;
    const resumeAt = this.chunks[index].start;
    const pos = Math.min(this.position, resumeAt);
    this.#stopSources();
    this.chunks = this.chunks.slice(0, index);
    this.complete = false;
    if (wasPlaying) this.#scheduleFrom(pos);
    else this.pausedAt = pos;
  }

  markComplete() {
    this.complete = true;
  }

  async play() {
    if (this.playing || !this.chunks.length) return;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.complete && this.pausedAt >= this.availableEnd - 0.05) this.pausedAt = 0; // replay from start
    this.playing = true;
    this.#scheduleFrom(this.pausedAt);
    this.#emit();
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = this.position;
    this.playing = false;
    this.#stopSources();
    this.#emit();
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }

  seekTo(t) {
    const target = Math.max(0, Math.min(t, this.availableEnd));
    if (this.playing) this.#scheduleFrom(target);
    else this.pausedAt = target;
    this.#emit();
  }

  seekBy(delta) {
    this.seekTo(this.position + delta);
  }

  #scheduleFrom(t) {
    this.#stopSources();
    this.anchorCtx = this.ctx.currentTime + 0.03;
    this.anchorPos = t;
    let i = this.chunks.findIndex((c) => t < c.end);
    if (i === -1) return; // at the end of what's generated; append() will resume
    this.#scheduleChunk(i, this.anchorCtx, t - this.chunks[i].start);
    for (i += 1; i < this.chunks.length; i++) {
      this.#scheduleChunk(i, this.anchorCtx + (this.chunks[i].start - t), 0);
    }
  }

  #scheduleChunk(index, when, offset) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.chunks[index].buffer;
    src.connect(this.ctx.destination);
    src.start(when, offset);
    src.onended = () => {
      this.sources = this.sources.filter((s) => s !== src);
      if (this.playing && this.complete && index === this.chunks.length - 1 && this.sources.length === 0) {
        this.pausedAt = this.availableEnd;
        this.playing = false;
        this.#emit('ended');
      }
    };
    this.sources.push(src);
    this.lastScheduledIndex = index;
  }

  #stopSources() {
    for (const s of this.sources) {
      s.onended = null;
      try { s.stop(); } catch { /* not started yet */ }
      s.disconnect();
    }
    this.sources = [];
  }

  #emit(type = 'statechange') {
    this.dispatchEvent(new Event(type));
    if (type !== 'statechange') this.dispatchEvent(new Event('statechange'));
  }
}
