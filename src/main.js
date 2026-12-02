import './style.css';
import { recognizeImage } from './ocr.js';
import { chunkText } from './text.js';
import { ChunkedAudioPlayer } from './player.js';
import { setupVoicePicker, sampleTextFor, shortLabel, loadCatalog } from './voices.js';

const DEFAULT_VOICE = 'en_US-hfc_female-medium';
const CHARS_PER_SECOND = 15; // used only to estimate duration before all audio exists

const $ = (id) => document.getElementById(id);
const els = {
  voice: $('voice'), voiceLabel: $('voice-label'), voiceDialog: $('voice-dialog'),
  welcome: $('welcome'), welcomeClose: $('welcome-close'), install: $('install'), iosHint: $('ios-hint'),
  camera: $('camera'), gallery: $('gallery'), append: $('append'),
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
  try {
    for (let i = 0; i < files.length; i++) {
      const label = files.length > 1 ? `Reading page ${i + 1} of ${files.length}` : 'Reading the page';
      texts.push(await recognizeImage(files[i], (p, status) => {
        const recognizing = status === 'recognizing text';
        showStatus(recognizing ? `${label}…` : `${label} (getting ready, first time takes longer)…`, recognizing ? p : null);
      }));
    }
    const newText = texts.filter(Boolean).join('\n\n');
    const existing = els.text.value.trim();
    els.text.value = els.append.checked && existing ? `${existing}\n\n${newText}` : newText;
    store.set('text', els.text.value);
    showStatus(newText ? null : 'No words found. Try again with good light, holding the phone flat above the page.', 0);
  } catch (err) {
    showStatus(`Couldn't read the photo: ${err.message ?? err}. Check your internet connection the first time you use the app.`, 0);
  }
}
els.camera.onchange = (e) => { handleImages([...e.target.files]); e.target.value = ''; };
els.gallery.onchange = (e) => { handleImages([...e.target.files]); e.target.value = ''; };

// ---------- voice ----------
let voiceId = store.get('voice', DEFAULT_VOICE);
function renderVoiceLabel() { els.voiceLabel.textContent = shortLabel(voiceId); }
renderVoiceLabel();

const picker = setupVoicePicker(els.voiceDialog, {
  current: () => voiceId,
  onChoose(id) {
    if (id === voiceId) return;
    voiceId = id;
    store.set('voice', id);
    renderVoiceLabel();
    if (!els.readView.hidden && player) revoiceFrom(player.chunks.length ? player.currentIndex : 0);
  },
  onPreview: previewVoice,
});
els.voice.onclick = () => picker.open();
loadCatalog().catch(() => {}); // warm the list

// ---------- audio + TTS pipeline ----------
let ctx = null;
let player = null;
let worker = null;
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

function newTtsWorker(id, onProgress) {
  const w = new Worker(new URL('./tts.worker.js', import.meta.url), { type: 'module' });
  w.postMessage({ type: 'init', voiceId: id });
  w.addEventListener('message', (e) => {
    if (e.data.type === 'progress') onProgress?.(e.data.total ? e.data.loaded / e.data.total : null);
  });
  return w;
}

/** (Re)generate audio for chunkTexts[fromIndex..] with the current voice. */
function synthesizeFrom(fromIndex, { autoplay }) {
  worker?.terminate(); // cancels anything still queued
  const mySession = ++session;
  worker = newTtsWorker(voiceId, (p) => mySession === session && showStatus('Downloading the voice (only the first time)…', p));
  showStatus('Getting the voice ready…', null);

  const decoded = new Map();
  let next = fromIndex;
  let started = !autoplay;

  worker.addEventListener('message', async (e) => {
    if (mySession !== session) return;
    const msg = e.data;
    if (msg.type === 'ready') showStatus(null);
    else if (msg.type === 'error') showStatus(`Speech failed: ${msg.message}`, 0);
    else if (msg.type === 'audio') {
      const buffer = await ctx.decodeAudioData(msg.wav);
      if (mySession !== session) return;
      decoded.set(msg.id, buffer);
      while (decoded.has(next)) {
        player.append(decoded.get(next));
        decoded.delete(next);
        els.chunks.children[next]?.classList.add('ready');
        next++;
      }
      if (next === chunkTexts.length) player.markComplete();
      if (!started) { started = true; player.play(); }
      render();
    }
  });
  for (let id = fromIndex; id < chunkTexts.length; id++) worker.postMessage({ type: 'synth', id, text: chunkTexts[id] });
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

/** Voice changed mid-read: keep what's already been heard, re-voice from the current piece on. */
function revoiceFrom(index) {
  for (let i = index; i < els.chunks.children.length; i++) els.chunks.children[i].classList.remove('ready');
  player.truncate(index);
  synthesizeFrom(index, { autoplay: false });
}

let previewSource = null;
async function previewVoice(id) {
  ensureAudio();
  const wasPlaying = player.playing;
  player.pause();
  previewSource?.stop();
  const w = newTtsWorker(id, (p) => showStatus('Downloading voice for preview…', p));
  try {
    const wav = await new Promise((resolve, reject) => {
      w.onmessage = (e) => {
        if (e.data.type === 'audio') resolve(e.data.wav);
        if (e.data.type === 'error') reject(new Error(e.data.message));
      };
      w.postMessage({ type: 'synth', id: 0, text: sampleTextFor(id) });
    });
    showStatus(null);
    const buffer = await ctx.decodeAudioData(wav);
    await new Promise((resolve) => {
      previewSource = ctx.createBufferSource();
      previewSource.buffer = buffer;
      previewSource.connect(ctx.destination);
      previewSource.onended = resolve;
      previewSource.start();
    });
  } catch (err) {
    showStatus(`Preview failed: ${err.message ?? err}`, 0);
  } finally {
    w.terminate();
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
