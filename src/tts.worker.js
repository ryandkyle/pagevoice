// Runs Piper TTS (ONNX in WebAssembly) off the main thread.
// Messages in:  { type: 'init', voiceId } | { type: 'synth', id, text }
// Messages out: { type: 'progress', loaded, total } | { type: 'ready' } | { type: 'audio', id, wav } | { type: 'error', id?, message }
import { TtsSession } from '@mintplex-labs/piper-tts-web';

let session = null;
let queue = Promise.resolve();

self.onmessage = (e) => {
  const msg = e.data;
  queue = queue.then(() => handle(msg)).catch((err) => {
    self.postMessage({ type: 'error', id: msg.id, message: String(err?.message ?? err) });
  });
};

async function handle(msg) {
  if (msg.type === 'init') {
    session = await TtsSession.create({
      voiceId: msg.voiceId,
      progress: (p) => {
        if (p.url !== 'tts://inference-progress') self.postMessage({ type: 'progress', loaded: p.loaded, total: p.total });
      },
    });
    self.postMessage({ type: 'ready' });
  } else if (msg.type === 'synth') {
    const blob = await session.predict(msg.text);
    const wav = await blob.arrayBuffer();
    self.postMessage({ type: 'audio', id: msg.id, wav }, [wav]);
  }
}
