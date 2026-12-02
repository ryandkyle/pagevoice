import './style.css';
import { recognizeImage, photoToDataUrl } from './ocr.js';
import { chunkText } from './text.js';
import { ChunkedAudioPlayer } from './player.js';
import { setupVoicePicker, sampleTextFor, sampleUrl, shortLabel, loadCatalog } from './voices.js';
import { LocalPiperEngine, ServerEngine, SERVER_PRESETS, KOKORO_VOICES, OPENAI_VOICES } from './engines.js';

const DEFAULT_VOICE = 'en_US-hfc_female-medium';
const CHARS_PER_SECOND = 15; // used only to estimate duration before all audio exists

const $ = (id) => document.getElementById(id);
const els = {
  voice: $('voice'), voiceLabel: $('voice-label'), voiceDialog: $('voice-dialog'),
  welcome: $('welcome'), welcomeClose: $('welcome-close'), install: $('install'), iosHint: $('ios-hint'),
  camera: $('camera'), gallery: $('gallery'), append: $('append'), skipUnclear: $('skip-unclear'), ocrMode: $('ocr-mode'), skipUnclearRow: $('skip-unclear-row'),
  status: $('status'), statusText: $('status-text'), statusBar: $('status-bar'),
  editView: $('edit-view'), readView: $('read-view'), text: $('text'),
  read: $('read'), clear: $('clear'), back: $('back'), chunks: $('chunks'),
  player: $('player'), play: $('play'), pos: $('pos'), dur: $('dur'),
  track: $('track'), buffered: $('buffered'), played: $('played'),
};

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

function showStatus(text, progress) {
  els.status.hidden = !text;
  els.statusText.textContent = text ?? '';
  if (progress == null) els.statusBar.removeAttribute('value');
  else els.statusBar.value = progress;
}

const fmt = (s) => {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// ---------- first-run help + install ----------
if (store.get('welcomed') !== '1') els.welcome.hidden = false;
els.welcomeClose.onclick = () => { els.welcome.hidden = true; store.set('welcomed', '1'); };

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  els.install.hidden = false;
});
els.install.onclick = async () => {
  installPrompt?.prompt();
  await installPrompt?.userChoice;
  installPrompt = null;
  els.install.hidden = true;
};
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (isIos && !standalone) els.iosHint.hidden = false;

// ---------- text ----------
els.text.value = store.get('text', '');
els.skipUnclear.checked = store.get('skipUnclear', '1') === '1';
els.skipUnclear.onchange = () => store.set('skipUnclear', els.skipUnclear.checked ? '1' : '0');
function canReadOnline() { return Boolean(server.url && server.ocrModel); }
function renderOcrMode() {
  const online = els.ocrMode.querySelector('option[value=online]');
  online.disabled = !canReadOnline();
  online.textContent = canReadOnline() ? 'online (more accurate)' : 'online (set up an online service first)';
  if (!canReadOnline()) els.ocrMode.value = 'local';
  els.skipUnclearRow.hidden = els.ocrMode.value === 'online';
}
els.ocrMode.onchange = () => { store.set('ocrMode', els.ocrMode.value); renderOcrMode(); };
els.text.oninput = () => store.set('text', els.text.value);
els.clear.onclick = () => {
  if (els.text.value && !confirm('Clear all the text?')) return;
  els.text.value = '';
  store.set('text', '');
};

// ---------- OCR ----------
async function handleImages(files) {
  if (!files?.length) return;
  const texts = [];
  let dropped = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      const label = files.length > 1 ? `Reading page ${i + 1} of ${files.length}` : 'Reading the page';
      if (els.ocrMode.value === 'online') {
        try {
          showStatus(`${label} online…`, null);
          texts.push(await ServerEngine.readPage(server, await photoToDataUrl(files[i])));
          continue;
        } catch (err) {
          showStatus(`Online reading failed (${err.message ?? err}). Reading on the phone instead…`, null);
        }
      }
      const result = await recognizeImage(files[i], (p, status) => {
        const recognizing = status === 'recognizing text';
        showStatus(recognizing ? `${label}…` : `${label} (getting ready, first time takes longer)…`, recognizing ? p : null);
      }, { skipUnclear: els.skipUnclear.checked });
      texts.push(result.text);
      dropped += result.dropped;
    }
    const newText = texts.filter(Boolean).join('\n\n');
    const existing = els.text.value.trim();
    els.text.value = els.append.checked && existing ? `${existing}\n\n${newText}` : newText;
    store.set('text', els.text.value);
    if (!newText) showStatus('No words found. Try again with good light, holding the phone flat above the page.', 0);
    else if (dropped) showStatus(`Skipped ${dropped} unclear word${dropped === 1 ? '' : 's'}. Untick "Skip unclear words" to keep everything.`, 1);
    else showStatus(null);
  } catch (err) {
    showStatus(`Couldn't read the photo: ${err.message ?? err}. Check your internet connection the first time you use the app.`, 0);
  }
}
els.camera.onchange = (e) => { handleImages([...e.target.files]); e.target.value = ''; };
els.gallery.onchange = (e) => { handleImages([...e.target.files]); e.target.value = ''; };

// ---------- voice ----------
let voiceId = store.get('voice', DEFAULT_VOICE);
let server = (() => {
  const base = { url: '', apiKey: '', model: 'kokoro', voice: '', speed: 1, ocrModel: '' };
  try { return { ...base, ...JSON.parse(store.get('server', '{}')) }; } catch { return base; }
})();
if (!server.ocrModel) {
  const preset = SERVER_PRESETS[server.preset] ?? Object.values(SERVER_PRESETS).find((p) => p.url && p.url === server.url);
  if (preset?.ocrModel) server.ocrModel = preset.ocrModel;
}
let mode = store.get('engine', 'local') === 'server' && server.url ? 'server' : 'local';

function renderVoiceLabel() {
  els.voiceLabel.textContent = mode === 'server' ? `☁️ ${server.voice || 'Online'}` : shortLabel(voiceId);
}
renderVoiceLabel();

/** Settings changed while reading: keep what's been heard, re-voice from the current piece on. */
function voiceChanged() {
  renderVoiceLabel();
  if (!els.readView.hidden && player) revoiceFrom(player.chunks.length ? player.currentIndex : 0);
}

const picker = setupVoicePicker(els.voiceDialog, {
  current: () => voiceId,
  onChoose(id) {
    const changed = id !== voiceId || mode !== 'local';
    voiceId = id;
    mode = 'local';
    store.set('voice', id);
    store.set('engine', 'local');
    if (changed) voiceChanged();
  },
  onPreview: previewVoice,
});

// Engine tabs + server form (in the same dialog)
const tabs = els.voiceDialog.querySelectorAll('.seg button');
const srv = {
  pane: $('server-pane'), local: $('local-pane'), url: $('srv-url'), key: $('srv-key'), model: $('srv-model'),
  voice: $('srv-voice'), voices: $('srv-voices'), speed: $('srv-speed'), speedVal: $('srv-speed-val'),
  load: $('srv-load'), ocrModel: $('srv-ocr-model'), test: $('srv-test'), status: $('srv-status'), preset: $('srv-preset'), keyHelp: $('srv-key-help'),
};
for (const [id, p] of Object.entries(SERVER_PRESETS)) srv.preset.add(new Option(p.label, id));
function suggestVoices(model) {
  const list = /kokoro/i.test(model) ? KOKORO_VOICES : /tts|gpt/i.test(model) ? OPENAI_VOICES : [];
  srv.voices.replaceChildren(...list.map((n) => new Option(n, n)));
}
function renderKeyHelp() {
  const p = SERVER_PRESETS[srv.preset.value];
  srv.keyHelp.hidden = !p?.needsKey;
  if (p?.needsKey) {
    srv.keyHelp.replaceChildren('Needs your own API key: ', Object.assign(document.createElement('a'), { href: p.keyUrl, target: '_blank', rel: 'noopener', textContent: 'get one here' }), '. Set a spending limit on it.');
  }
}
srv.preset.onchange = () => {
  const p = SERVER_PRESETS[srv.preset.value];
  srv.url.value = p.url; srv.model.value = p.model; srv.voice.value = p.voice; srv.ocrModel.value = p.ocrModel ?? '';
  suggestVoices(p.model);
  renderKeyHelp();
  srv.status.textContent = p.url ? '' : 'Enter your server\'s https:// address (see docs/SERVER.md).';
};
srv.model.onchange = () => suggestVoices(srv.model.value);
function showTab(which) {
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.mode === which));
  srv.local.hidden = which !== 'local';
  srv.pane.hidden = which !== 'server';
}
for (const t of tabs) t.onclick = () => showTab(t.dataset.mode);
function fillServerForm() {
  srv.preset.value = server.preset ?? (Object.entries(SERVER_PRESETS).find(([, p]) => p.url && p.url === server.url)?.[0] ?? 'deepinfra');
  if (!server.url) { srv.preset.onchange(); return; }
  suggestVoices(server.model);
  renderKeyHelp();
  srv.url.value = server.url; srv.key.value = server.apiKey; srv.model.value = server.model;
  srv.voice.value = server.voice; srv.ocrModel.value = server.ocrModel ?? ''; srv.speed.value = server.speed; srv.speedVal.textContent = `${Number(server.speed).toFixed(2)}×`;
}
const formCfg = () => ({ preset: srv.preset.value, url: srv.url.value.trim(), apiKey: srv.key.value.trim(), model: srv.model.value.trim() || 'kokoro', voice: srv.voice.value.trim(), ocrModel: srv.ocrModel.value.trim(), speed: Number(srv.speed.value) });
function checkUrl(cfg) {
  if (!/^https:\/\//i.test(cfg.url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(cfg.url)) {
    srv.status.textContent = 'The address must start with https:// (phones block plain http from this page).';
    return false;
  }
  return true;
}
srv.speed.oninput = () => { srv.speedVal.textContent = `${Number(srv.speed.value).toFixed(2)}×`; };
srv.load.onclick = async () => {
  const cfg = formCfg();
  if (!checkUrl(cfg)) return;
  srv.status.textContent = 'Looking for voices…';
  const names = await ServerEngine.listVoices(cfg);
  if (names.length) srv.voices.replaceChildren(...names.map((n) => new Option(n, n)));
  if (names.length && !names.includes(srv.voice.value)) srv.voice.value = names[0];
  srv.status.textContent = names.length ? `Found ${names.length} voices. Tap the Voice box to pick one.` : "This service doesn't list its voices; tap the Voice box for common ones.";
};
srv.test.onclick = async () => {
  const cfg = formCfg();
  if (!checkUrl(cfg)) return;
  srv.status.textContent = 'Asking the server to speak…';
  ensureAudio();
  try {
    const audio = await new ServerEngine(cfg).synthesize('Hello! This is how I sound reading your book.');
    await playBuffer(await ctx.decodeAudioData(audio));
    srv.status.textContent = 'Works. Tap "Use server" to read with it.';
  } catch (err) {
    srv.status.textContent = err.message ?? String(err);
  }
};
srv.pane.onsubmit = (e) => {
  e.preventDefault();
  const cfg = formCfg();
  if (!cfg.url) { srv.status.textContent = 'Enter the server address first.'; return; }
  if (SERVER_PRESETS[cfg.preset]?.needsKey && !cfg.apiKey) { srv.status.textContent = 'Paste your API key first.'; return; }
  if (!checkUrl(cfg)) return;
  server = cfg;
  mode = 'server';
  store.set('server', JSON.stringify(server));
  store.set('engine', 'server');
  if (canReadOnline() && store.get('ocrMode', '') !== 'local') els.ocrMode.value = 'online';
  renderOcrMode();
  els.voiceDialog.close();
  voiceChanged();
};

els.voice.onclick = () => {
  fillServerForm();
  srv.status.textContent = '';
  showTab(mode);
  picker.open();
};
loadCatalog().catch(() => {}); // warm the list
els.ocrMode.value = store.get('ocrMode', '') !== 'local' && canReadOnline() ? 'online' : 'local';
renderOcrMode();

// ---------- audio + TTS pipeline ----------
let ctx = null;
let player = null;
let engine = null;
let session = 0; // bumps on every (re)start, so stale results are ignored
let chunkTexts = [];

function ensureAudio() {
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
  if (!player) {
    player = new ChunkedAudioPlayer(ctx);
    player.addEventListener('statechange', render);
  }
}

/** (Re)generate audio for chunkTexts[fromIndex..] with the current engine and voice. */
function synthesizeFrom(fromIndex, { autoplay }) {
  engine?.dispose(); // cancels anything still queued or in flight
  const mySession = ++session;
  const live = () => mySession === session;
  if (mode === 'server') {
    engine = new ServerEngine(server);
    showStatus('Asking your server for speech…', null);
  } else {
    engine = new LocalPiperEngine(voiceId, (p) => {
      if (!live()) return;
      if (p === 1) showStatus(null);
      else showStatus('Downloading the voice (only the first time)…', p);
    });
    showStatus('Getting the voice ready…', null);
  }
  const myEngine = engine;

  const decoded = new Map();
  let next = fromIndex;
  let started = !autoplay;
  let failed = false;

  const onAudio = async (id, encoded) => {
    const buffer = await ctx.decodeAudioData(encoded);
    if (!live()) return;
    if (id === fromIndex) showStatus(null);
    decoded.set(id, buffer);
    while (decoded.has(next)) {
      player.append(decoded.get(next));
      decoded.delete(next);
      els.chunks.children[next]?.classList.add('ready');
      next++;
    }
    if (next === chunkTexts.length) player.markComplete();
    if (!started) { started = true; player.play(); }
    render();
  };
  const onError = (err) => {
    if (!live() || failed || err?.name === 'AbortError' || err?.message === 'cancelled') return;
    failed = true;
    showStatus(`Speech failed: ${err.message ?? err}`, 0);
  };

  // The phone's worker runs one piece at a time anyway; a server can work ahead on two.
  const ids = chunkTexts.map((_, i) => i).slice(fromIndex);
  const workers = mode === 'server' ? 2 : ids.length;
  const pump = async () => {
    while (ids.length && live() && !failed) {
      const id = ids.shift();
      try { await onAudio(id, await myEngine.synthesize(chunkTexts[id])); } catch (err) { onError(err); }
    }
  };
  for (let i = 0; i < Math.min(workers, ids.length); i++) pump();
}

function startReading() {
  const text = els.text.value.trim();
  if (!text) { showStatus('Take a photo of a page first (or type/paste some text).', 0); return; }
  ensureAudio(); // inside the tap, for mobile autoplay rules
  player.reset();
  chunkTexts = chunkText(text);
  renderChunks();
  els.editView.hidden = true;
  els.readView.hidden = false;
  els.player.hidden = false;
  synthesizeFrom(0, { autoplay: true });
}

function revoiceFrom(index) {
  for (let i = index; i < els.chunks.children.length; i++) els.chunks.children[i].classList.remove('ready');
  player.truncate(index);
  synthesizeFrom(index, { autoplay: false });
}

let previewSource = null;
let previewAudio = null;
function stopPreviews() {
  try { previewSource?.stop(); } catch { /* not started */ }
  previewAudio?.pause();
}
function playBuffer(buffer) {
  stopPreviews();
  return new Promise((resolve) => {
    previewSource = ctx.createBufferSource();
    previewSource.buffer = buffer;
    previewSource.connect(ctx.destination);
    previewSource.onended = resolve;
    previewSource.start();
  });
}

/** Play the voice's ready-made sample clip (~80 KB). Only if that fails, synthesize one locally. */
async function previewVoice(id) {
  ensureAudio();
  const wasPlaying = player.playing;
  player.pause();
  stopPreviews();
  try {
    const url = sampleUrl(id);
    if (!url) throw new Error('no sample');
    previewAudio = new Audio(url);
    await previewAudio.play();
    await new Promise((resolve, reject) => {
      previewAudio.onended = resolve;
      previewAudio.onpause = resolve;
      previewAudio.onerror = () => reject(new Error('sample failed'));
    });
  } catch {
    const local = new LocalPiperEngine(id, (p) => showStatus(p === 1 ? null : 'No sample clip found, downloading the voice to preview…', p));
    try {
      await playBuffer(await ctx.decodeAudioData(await local.synthesize(sampleTextFor(id))));
    } catch (err) {
      showStatus(`Preview failed: ${err.message ?? err}`, 0);
    } finally {
      local.dispose();
    }
  } finally {
    if (wasPlaying) player.play();
  }
}

els.read.onclick = startReading;
els.back.onclick = () => {
  player?.pause();
  els.readView.hidden = true;
  els.editView.hidden = false;
};

// ---------- player UI ----------
function renderChunks() {
  lastIndex = -1;
  els.chunks.replaceChildren(...chunkTexts.map((t, i) => {
    const li = document.createElement('li');
    li.textContent = t;
    li.onclick = () => { const c = player.chunks[i]; if (c) { player.seekTo(c.start); if (!player.playing) player.play(); } };
    return li;
  }));
}

function estimatedDuration() {
  if (!player) return 0;
  if (player.complete) return player.availableEnd;
  const remainingChars = chunkTexts.slice(player.chunks.length).reduce((n, t) => n + t.length, 0);
  return player.availableEnd + remainingChars / CHARS_PER_SECOND;
}

let lastIndex = -1;
function render() {
  if (!player) return;
  const pos = player.position;
  const total = Math.max(estimatedDuration(), 0.001);
  els.pos.textContent = fmt(pos);
  els.dur.textContent = (player.complete ? '' : '~') + fmt(total);
  els.played.style.width = `${(pos / total) * 100}%`;
  els.buffered.style.width = `${(player.availableEnd / total) * 100}%`;
  els.play.textContent = player.playing ? '⏸' : '▶';
  els.play.setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
  els.play.classList.toggle('waiting', player.buffering);

  const idx = player.chunks.length ? player.currentIndex : -1;
  if (idx !== lastIndex) {
    els.chunks.children[lastIndex]?.classList.remove('current');
    const li = els.chunks.children[idx];
    li?.classList.add('current');
    li?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    lastIndex = idx;
  }
  updateMediaSession(pos, total);
}

(function tick() { if (player?.playing) render(); requestAnimationFrame(tick); })();

els.play.onclick = () => player?.toggle();
for (const b of document.querySelectorAll('[data-seek]')) {
  b.onclick = () => player?.seekBy(Number(b.dataset.seek));
}

function seekFromPointer(e) {
  const r = els.track.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  player?.seekTo(frac * estimatedDuration());
}
els.track.addEventListener('pointerdown', (e) => {
  els.track.setPointerCapture(e.pointerId);
  seekFromPointer(e);
});
els.track.addEventListener('pointermove', (e) => { if (els.track.hasPointerCapture(e.pointerId)) seekFromPointer(e); });

document.addEventListener('keydown', (e) => {
  if (!player || e.target === els.text || els.voiceDialog.open) return;
  if (e.key === ' ') { e.preventDefault(); player.toggle(); }
  if (e.key === 'ArrowLeft') player.seekBy(e.shiftKey ? -30 : -10);
  if (e.key === 'ArrowRight') player.seekBy(e.shiftKey ? 30 : 10);
});

// ---------- lock screen / headset controls (where the browser supports them for Web Audio) ----------
if ('mediaSession' in navigator) {
  navigator.mediaSession.metadata = new MediaMetadata({ title: 'PageVoice', artist: 'Reading aloud' });
  const ms = navigator.mediaSession;
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch { /* unsupported */ } };
  set('play', () => player?.play());
  set('pause', () => player?.pause());
  set('seekbackward', (d) => player?.seekBy(-(d.seekOffset || 10)));
  set('seekforward', (d) => player?.seekBy(d.seekOffset || 10));
  set('seekto', (d) => player?.seekTo(d.seekTime));
}
let lastMsUpdate = 0;
function updateMediaSession(pos, total) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.playbackState = player.playing ? 'playing' : 'paused';
  const now = performance.now();
  if (now - lastMsUpdate < 1000) return;
  lastMsUpdate = now;
  try { navigator.mediaSession.setPositionState({ duration: total, position: Math.min(pos, total), playbackRate: 1 }); } catch { /* ignore */ }
}

// ---------- offline + speed ----------
// The service worker caches the app and adds the headers that let speech use all CPU cores
// (needed on hosts like GitHub Pages that can't set headers). First visit reloads once to apply them.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').then(() => {
    if (window.crossOriginIsolated) return;
    let reloaded = false;
    try { reloaded = sessionStorage.getItem('coi-reload') === '1'; } catch { /* ignore */ }
    if (reloaded) return;
    const reload = () => { try { sessionStorage.setItem('coi-reload', '1'); } catch { /* ignore */ } location.reload(); };
    if (navigator.serviceWorker.controller) reload();
    else navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
  }).catch(() => {});
}
