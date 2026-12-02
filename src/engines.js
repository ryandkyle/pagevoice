// Speech engines. Both produce encoded audio (WAV/MP3 ArrayBuffer) for one chunk of text;
// the player doesn't care where it came from.
//
//  LocalPiperEngine  - Piper in a Web Worker on the phone. Private, offline, but heats the phone.
//  ServerEngine      - any OpenAI-compatible POST /v1/audio/speech endpoint: a home Kokoro-FastAPI
//                      or Speaches box (behind HTTPS, e.g. `tailscale serve`), or OpenAI itself.

export class LocalPiperEngine {
  constructor(voiceId, onDownloadProgress) {
    this.voiceId = voiceId;
    this.worker = new Worker(new URL('./tts.worker.js', import.meta.url), { type: 'module' });
    this.pending = new Map();
    this.nextId = 0;
    this.worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'progress') onDownloadProgress?.(msg.total ? msg.loaded / msg.total : null);
      else if (msg.type === 'ready') onDownloadProgress?.(1);
      else if (msg.type === 'audio') this.#settle(msg.id, (p) => p.resolve(msg.wav));
      else if (msg.type === 'error') {
        if (msg.id == null) for (const id of this.pending.keys()) this.#settle(id, (p) => p.reject(new Error(msg.message)));
        else this.#settle(msg.id, (p) => p.reject(new Error(msg.message)));
      }
    };
    this.worker.postMessage({ type: 'init', voiceId });
  }

  #settle(id, fn) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    fn(p);
  }

  /** Requests queue inside the worker and resolve in order. */
  synthesize(text) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'synth', id, text });
    });
  }

  dispose() {
    this.worker.terminate();
    for (const id of this.pending.keys()) this.#settle(id, (p) => p.reject(new Error('cancelled')));
  }
}

export class ServerEngine {
  /** cfg: { url, apiKey, model, voice, speed } */
  constructor(cfg) {
    this.cfg = cfg;
    this.controller = new AbortController();
  }

  static endpoint(url, path) {
    const base = url.trim().replace(/\/+$/, '').replace(/\/v1$/, '');
    return `${base}/v1${path}`;
  }

  #headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.cfg.apiKey) h.Authorization = `Bearer ${this.cfg.apiKey}`;
    return h;
  }

  async synthesize(text) {
    let res;
    try {
      res = await fetch(ServerEngine.endpoint(this.cfg.url, '/audio/speech'), {
        method: 'POST',
        headers: this.#headers(),
        signal: this.controller.signal,
        body: JSON.stringify({
          model: this.cfg.model || 'kokoro',
          voice: this.cfg.voice,
          input: text,
          response_format: 'mp3',
          speed: Number(this.cfg.speed) || 1,
        }),
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new Error("Can't reach the server. Check the address, that it's running, and that it uses https://.");
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Server said ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    return res.arrayBuffer();
  }

  /** Voice names from the server (Kokoro-FastAPI / Speaches style), or [] if it doesn't list them. */
  static async listVoices(cfg) {
    const h = cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
    for (const path of ['/audio/voices', '/voices']) {
      try {
        const res = await fetch(ServerEngine.endpoint(cfg.url, path), { headers: h });
        if (!res.ok) continue;
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.voices ?? data.data ?? [];
        const names = list.map((v) => (typeof v === 'string' ? v : v.id ?? v.voice_id ?? v.name)).filter(Boolean);
        if (names.length) return names;
      } catch { /* try next */ }
    }
    return [];
  }

  dispose() {
    this.controller.abort();
  }
}
