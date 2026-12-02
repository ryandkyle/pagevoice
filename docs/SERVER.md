# Run speech on your own computer

Use this if the phone gets warm or synthesis is slow. The phone sends text to your computer and gets audio back; OCR still happens on the phone.

PageVoice works with any OpenAI-compatible `POST /v1/audio/speech` server. Kokoro-FastAPI is the easiest choice. It has about 50 natural voices, runs on CPU or an NVIDIA GPU, and allows browser requests (CORS) by default.

## 1. Start the speech server (Docker)

```bash
# CPU (any computer)
docker run -d --name kokoro --restart unless-stopped -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
# NVIDIA GPU (much faster; RTX 50-series: use tag latest-cu128)
docker run -d --name kokoro --restart unless-stopped --gpus all -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-gpu:latest
```

Check it at http://localhost:8880/docs. Pin a release tag instead of `latest` once you're happy with it.

If you want the Piper voices instead, Speaches (https://github.com/speaches-ai/speaches) serves both Piper and Kokoro through the same API.

## 2. Give it an HTTPS address

The app is served over HTTPS, so phones refuse to call a plain `http://192.168…` address. Pick one of these:

- **Tailscale (private, simplest):** install Tailscale on the computer and on the phone, then run `tailscale serve --bg 8880` on the computer. It prints an address like `https://my-pc.your-tailnet.ts.net`. Only your own devices can reach it.
- **Cloudflare Tunnel:** use this if the person reading isn't on your tailnet. Anyone with the address can use it, so put Cloudflare Access or an API key in front of it.

## 3. Point the app at it

In the app, tap the voice name, then **🖥️ My server**:
- **Server address:** `https://my-pc.your-tailnet.ts.net`
- **Model:** `kokoro`
- Tap **Find voices** and choose one. `af_heart` is a good default; `am_michael` and `bm_george` are deeper male voices.
- Tap **▶ Test**, then **Use server**.

## Using OpenAI instead

Set the address to `https://api.openai.com`, paste your own API key, set the model to `gpt-4o-mini-tts`, and set the voice to e.g. `onyx`. The key is stored only on that phone. This is paid per use.
