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

/** One-tap setups. Hosted ones need the user's own API key (stored only on their phone). */
export const SERVER_PRESETS = {
  deepinfra: { label: 'DeepInfra (Kokoro voices, about $1 per million characters)', url: 'https://api.deepinfra.com/v1/openai', model: 'hexgrad/Kokoro-82M', voice: 'af_heart', ocrModel: 'Qwen/Qwen3-VL-30B-A3B-Instruct', needsKey: true, keyUrl: 'https://deepinfra.com/dash/api_keys' },
  openrouter: { label: 'OpenRouter (Kokoro voices)', url: 'https://openrouter.ai/api/v1', model: 'hexgrad/kokoro-82m', voice: 'af_heart', ocrModel: 'qwen/qwen3-vl-30b-a3b-instruct', needsKey: true, keyUrl: 'https://openrouter.ai/settings/keys' },
  openai: { label: 'OpenAI', url: 'https://api.openai.com', model: 'gpt-4o-mini-tts', voice: 'onyx', ocrModel: 'gpt-4.1-mini', needsKey: true, keyUrl: 'https://platform.openai.com/api-keys' },
  own: { label: 'My own Kokoro server', url: '', model: 'kokoro', voice: 'af_heart', ocrModel: '', needsKey: false },
};

/** Kokoro v1.0 English voices, offered when a server doesn't list its own. */
export const KOKORO_VOICES = ['af_heart', 'af_bella', 'af_nicole', 'af_sarah', 'af_sky', 'am_michael', 'am_fenrir', 'am_puck', 'am_adam', 'bf_emma', 'bf_isabella', 'bm_george', 'bm_lewis', 'bm_fable'];
export const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'];

const PAGE_PROMPT = 'Transcribe only the main body text of this book page as plain text. '
  + 'Omit running headers, page numbers, footnote markers, handwriting and margin notes. '
  + 'Join words hyphenated across line breaks. Merge lines into paragraphs separated by one blank line. '
  + 'If the photo shows two pages, transcribe the left page first. Output only the text, nothing else.';

export class ServerEngine {
  /** cfg: { url, apiKey, model, voice, speed } */
  constructor(cfg) {
    this.cfg = cfg;
    this.controller = new AbortController();
  }

  /**
   * "https://api.openai.com" -> https://api.openai.com/v1/audio/speech
   * "https://api.deepinfra.com/v1/openai" or "https://openrouter.ai/api/v1" -> base + /audio/speech
   */
  static endpoint(url, path) {
    const base = url.trim().replace(/\/+$/, '');
    let pathname = '';
    try { pathname = new URL(base).pathname; } catch { /* leave as typed */ }
    return /\/v1(\/|$)/.test(pathname) ? `${base}${path}` : `${base}/v1${path}`;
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

  /**
   * Read a page photo with a vision model via OpenAI-compatible chat completions.
   * Handles curved pages far better than Tesseract and skips headers/page numbers.
   */
  static async readPage(cfg, imageDataUrl, signal) {
    const res = await fetch(ServerEngine.endpoint(cfg.url, '/chat/completions'), {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
      body: JSON.stringify({
        model: cfg.ocrModel,
        temperature: 0,
        max_tokens: 4000,
        messages: [{
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: imageDataUrl } },
            { type: 'text', text: PAGE_PROMPT },
          ],
        }],
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Page reading failed (${res.status})${detail ? `: ${detail}` : ''}`);
    }
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content ?? '';
    return (Array.isArray(text) ? text.map((p) => p.text ?? '').join('') : text)
      .replace(/^```[a-z]*\n?|```$/gm, '')
      .trim();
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
