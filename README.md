# PageVoice

Photograph a book page, OCR it on the phone, and listen to it with a real audio timeline: play/pause and −30/−10/−5/+5/+10/+30 s seek.

All processing runs on the device in the browser, with no server and no API keys. First use downloads the OCR language data (~10 MB) and one voice (~60 MB). Both are cached, so later runs work offline.

## How it works

- **OCR:** Tesseract.js v7 (Apache-2.0). Photos are downscaled to 2400 px and contrast-stretched first. Hyphenated line breaks and lone page numbers are cleaned up. The text stays editable before you listen.
- **Chunking:** `src/text.js` (`chunkText`) groups sentences into chunks of about 220 characters (about 15 s of speech). Chunks never cross a paragraph boundary, and over-long sentences are split at commas or between words.
- **Voices:** every Piper voice (38 languages) can be picked from the voice button. Previews play the ~80 KB sample clip published with each voice, so there's no model download just to listen. Also shows download size, a downloaded marker and delete-to-free-space. Changing voice mid-read re-voices from the current piece on.
- **Server speech (optional):** under the voice button → **My server**, point the app at any OpenAI-compatible `/v1/audio/speech` endpoint (self-hosted Kokoro-FastAPI/Speaches, or OpenAI with your own key) so the phone doesn't do the heavy lifting. Setup: [docs/SERVER.md](docs/SERVER.md). `src/engines.js` holds both engines (`LocalPiperEngine`, `ServerEngine`).
- **OCR cleanup:** adaptive thresholding handles shadows and gutters. Per-word confidence filtering (`filterOcrBlocks` in `src/ocrFilter.js`) drops handwriting, margin notes and smudges; untick "Skip unclear words" to keep everything. On a synthetic noisy page this went from 80% of words captured with 17 junk words to 99% with 0.
- **Speech:** Piper neural TTS via `@mintplex-labs/piper-tts-web` (MIT; voices are MIT/CC from rhasspy/piper). It runs ONNX Runtime WebAssembly in a Web Worker (`src/tts.worker.js`), and each chunk comes back as a WAV.
- **Playback:** `src/player.js` (`ChunkedAudioPlayer`) schedules each decoded chunk on the Web Audio clock right after the previous one, so playback is gapless. Seeking works across chunk boundaries. Playback starts as soon as chunk 1 is ready. If you catch up with synthesis, playback waits and then resumes by itself. The browser's built-in speechSynthesis can't do any of this because it exposes no timeline.

## Put it online (one time, no coding, about 10 minutes)

After this you get a link like `https://YOUR-NAME.github.io/pagevoice/`. Anyone can open it on their phone, nothing to install.

1. Sign in at github.com (create a free account if needed).
2. Click **+** (top right) → **New repository**. Name it `pagevoice`, choose **Public**, click **Create repository**.
3. On the new page click **uploading an existing file**. Unzip `pagevoice.zip` on your computer, open the `pagevoice` folder, select **everything inside it** (including the `.github` folder; on a Mac press Cmd+Shift+. to show hidden folders) and drag it onto the page. Click **Commit changes**.
4. Go to **Settings → Pages**. Under **Source** pick **GitHub Actions**.
5. Go to the **Actions** tab. Wait for the green check (about 2 minutes; if nothing is running, click "Deploy to GitHub Pages" → **Run workflow**).
6. Your link is shown under **Settings → Pages**. Send it to whoever will use it.

### For the person using it

1. Open the link in Chrome (Android) or Safari (iPhone), **on Wi-Fi the first time**.
2. Tap **Add app to home screen** (iPhone: Share button → **Add to Home Screen**).
3. Tap **📷 Photo of page**, then **🔊 Read aloud**. Tap the voice name at the top to pick a different voice.

## Run (developers)

```bash
npm install
npm run dev      # open the printed LAN URL on your phone (camera capture needs HTTPS or localhost for some browsers)
npm test
npm run build    # static site in dist/
```

Deploy `dist/` anywhere static. ONNX Runtime needs COOP/COEP (`credentialless`) headers to use multiple threads, which makes synthesis much faster. `vercel.json` sets them on Vercel; on hosts that can't set headers (GitHub Pages), `public/sw.js` adds them and reloads the page once on first visit. On Android Chrome, use "Add to Home screen" to install it as an app.

## Known limits

- Lock-screen and headset controls go through the Media Session API. Chrome on Android may show them only weakly or not at all for Web Audio, unlike an `<audio>` element.
- Synthesis speed depends on the phone. Mid-range phones generate faster than real time with threads on. Without cross-origin isolation it is single-threaded and can fall behind; the play button dims while it waits.
- Speed control isn't implemented. Piper's `length_scale` would be the right way to do it, but this library doesn't expose it.
- Seeking forward is capped at the audio generated so far.

## Ideas / next steps

- Page de-warp and crop before OCR (see nikhaldi/booksnap) for better accuracy on curved pages.
- Kokoro (`kokoro-js`) as an optional higher-quality voice on WebGPU-capable phones.
- Native Android port: CameraX + ML Kit OCR + `TextToSpeech.synthesizeToFile` per chunk + a Media3 ExoPlayer playlist. That would give real lock-screen controls and background playback.
