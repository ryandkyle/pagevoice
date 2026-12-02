// Voice catalog + picker dialog: every Piper voice, grouped by language, with preview,
// download size, "downloaded" marker, and delete-to-free-space.
import { voices as fetchVoices, stored, remove, PATH_MAP, HF_BASE } from '@mintplex-labs/piper-tts-web';

const QUALITY_ORDER = { high: 0, medium: 1, low: 2, x_low: 3 };
const SAMPLE_TEXT = {
  en: 'Hello! This is how I sound reading your book. The quick brown fox jumps over the lazy dog.',
  es: 'Hola. Así es como sueno leyendo tu libro.',
  fr: 'Bonjour. Voici comment je lis votre livre.',
  de: 'Hallo. So klinge ich, wenn ich dein Buch vorlese.',
  it: 'Ciao. Ecco come suono leggendo il tuo libro.',
  pt: 'Olá. É assim que eu soo lendo o seu livro.',
  nl: 'Hallo. Zo klink ik als ik je boek voorlees.',
};

let catalog = null;

/** All usable voices, sorted by language then quality then name. */
export async function loadCatalog() {
  if (catalog) return catalog;
  const all = await fetchVoices();
  catalog = all
    .filter((v) => v.key in PATH_MAP)
    .map((v) => {
      const onnx = Object.entries(v.files).find(([k]) => k.endsWith('.onnx'));
      return {
        id: v.key,
        name: v.name.replace(/_/g, ' '),
        quality: v.quality,
        langCode: v.language.code,
        langLabel: `${v.language.name_english} (${v.language.country_english})`,
        sizeMB: onnx ? Math.round(onnx[1].size_bytes / 1e6) : null,
        speakers: v.num_speakers,
      };
    })
    .sort((a, b) => a.langLabel.localeCompare(b.langLabel)
      || (QUALITY_ORDER[a.quality] ?? 9) - (QUALITY_ORDER[b.quality] ?? 9)
      || a.name.localeCompare(b.name));
  return catalog;
}

/** Pre-made ~80 KB sample clip that ships next to every Piper voice, so previews don't need the model. */
export function sampleUrl(voiceId) {
  const path = PATH_MAP[voiceId];
  return path ? `${HF_BASE}/${path.replace(/[^/]+$/, '')}samples/speaker_0.mp3` : null;
}

export function sampleTextFor(voiceId) {
  return SAMPLE_TEXT[voiceId.slice(0, 2)] ?? SAMPLE_TEXT.en;
}

export async function storedVoices() {
  try { return new Set(await stored()); } catch { return new Set(); }
}

export async function removeVoice(id) {
  try { await remove(id); } catch { /* already gone */ }
}

/** Nice label for a voice id even before the catalog has loaded. */
export function shortLabel(id) {
  const parts = id.split('-');
  if (parts.length < 3) return id;
  const name = parts.slice(1, -1).join('-').replace(/_/g, ' ');
  return `${name[0].toUpperCase()}${name.slice(1)} · ${parts[0].replace('_', '-')}`;
}

/**
 * Wire up the picker dialog.
 * opts.current() -> current voice id
 * opts.onChoose(id) -> called when the user picks a voice
 * opts.onPreview(id) -> Promise that resolves when the preview finishes playing
 */
export function setupVoicePicker(dialog, opts) {
  const langSel = dialog.querySelector('#voice-lang');
  const list = dialog.querySelector('#voice-list');
  const close = dialog.querySelector('#voice-close');
  close.onclick = () => dialog.close();
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  async function render() {
    const [voices, have] = await Promise.all([loadCatalog(), storedVoices()]);
    const current = opts.current();
    const lang = langSel.value || current.split('-')[0];

    if (!langSel.options.length) {
      const langs = [...new Map(voices.map((v) => [v.langCode, v.langLabel])).entries()];
      for (const [code, label] of langs) langSel.add(new Option(label, code));
      langSel.onchange = render;
    }
    langSel.value = lang;

    list.replaceChildren(...voices.filter((v) => v.langCode === lang).map((v) => {
      const li = document.createElement('li');
      li.className = v.id === current ? 'selected' : '';
      const info = document.createElement('button');
      info.className = 'voice-info';
      info.innerHTML = `<strong></strong><span class="meta"></span>`;
      info.querySelector('strong').textContent = v.name;
      info.querySelector('.meta').textContent = [
        v.quality.replace('_', '-'),
        v.sizeMB ? `${v.sizeMB} MB` : null,
        v.speakers > 1 ? `${v.speakers} speakers` : null,
        have.has(v.id) ? '✓ downloaded' : null,
      ].filter(Boolean).join(' · ');
      info.onclick = () => { opts.onChoose(v.id); dialog.close(); };

      const preview = document.createElement('button');
      preview.className = 'icon';
      preview.textContent = '▶';
      preview.setAttribute('aria-label', `Preview ${v.name}`);
      preview.onclick = async () => {
        preview.textContent = '…';
        preview.disabled = true;
        try { await opts.onPreview(v.id); } finally {
          preview.textContent = '▶';
          preview.disabled = false;
          render();
        }
      };
      li.append(info, preview);

      if (have.has(v.id) && v.id !== current) {
        const del = document.createElement('button');
        del.className = 'icon';
        del.textContent = '🗑';
        del.setAttribute('aria-label', `Delete downloaded ${v.name}`);
        del.onclick = async () => { await removeVoice(v.id); render(); };
        li.append(del);
      }
      return li;
    }));
  }

  return {
    async open() {
      dialog.showModal();
      list.replaceChildren(Object.assign(document.createElement('li'), { textContent: 'Loading voices…' }));
      try { await render(); } catch (err) {
        list.replaceChildren(Object.assign(document.createElement('li'), { textContent: `Could not load voices: ${err.message ?? err}` }));
      }
    },
    refresh: () => dialog.open && render(),
  };
}
