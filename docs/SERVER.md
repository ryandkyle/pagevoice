# Make speech online instead of on the phone

Use this if the phone gets warm or synthesis is slow. The phone sends text and gets audio back; OCR still happens on the phone.

## Easiest: DeepInfra (no server, about 10¢ a month)

DeepInfra hosts the same Kokoro voices with an OpenAI-compatible endpoint that browsers can call directly. It costs $0.99 per million characters, so a few pages a day comes to pennies a month.

1. Create an account at https://deepinfra.com, add billing, and set a **spending limit**. Then create an API key at https://deepinfra.com/dash/api_keys.
2. In the app, tap the voice name → **☁️ Online** → Service **DeepInfra**. Paste the key, tap **▶ Test**, then **Use server**.

OpenRouter (same Kokoro voices and price) and OpenAI are also in the Service list. The key is stored only on that phone, and anyone using that phone's browser could read it. That's why the spending limit matters.

## Run speech on your own computer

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

In the app, tap the voice name → **☁️ Online** → Service **My own Kokoro server**:
- **Server address:** `https://my-pc.your-tailnet.ts.net`
- **Model:** `kokoro`
- Tap **Find voices** and choose one. `af_heart` is a good default; `am_michael` and `bm_george` are deeper male voices.
- Tap **▶ Test**, then **Use server**.

## Other hosts for your own server

You don't need a 24/7 box. Kokoro-FastAPI's CPU image can run on Google Cloud Run, which scales to zero and whose free tier likely covers light use; the first request after idle waits for the model to load. Modal's free monthly credits would also cover it. Vercel's container runtime is in beta and CPU-only, so it's possible but untested. Railway and Render cost about $25–40/month for an always-on 2 GB container, which isn't worth it next to DeepInfra.
