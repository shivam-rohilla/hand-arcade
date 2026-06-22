# Hand Arcade ✋🎮

Three webcam-controlled mini experiments, all running 100% in the browser with
[MediaPipe Hands](https://developers.google.com/mediapipe). No installs, no
servers, no data leaving your device.

| Game | Folder | What you do |
|------|--------|-------------|
| ✊✋✌️ **Rock Paper AI** | [`rps/`](rps/) | Shake & throw vs. a pattern-learning AI |
| 🎹 **Air Piano** | [`air-piano/`](air-piano/) | Pinch in the air to play notes / theremin |
| 🥷🍉 **Hand Fruit Ninja** | [`fruit-ninja/`](fruit-ninja/) | Slice fruit with your fingertip, dodge bombs |

## Run locally

The camera only works over `http://localhost` or HTTPS (browsers block it on
`file://`). From this folder:

```bash
python -m http.server 8000
# then open http://localhost:8000
```

## Deploy to Netlify

It's a pure static site — no build step.

**Option A — drag & drop:** zip this folder (or drag the folder) onto
<https://app.netlify.com/drop>.

**Option B — Netlify CLI:**

```bash
npm install -g netlify-cli
netlify login
netlify deploy --prod
# Publish directory: .  (just press enter; netlify.toml already sets it)
```

**Option C — Git:** push to GitHub and "Add new site → Import from Git" in
Netlify. No build command; publish directory `.`.

Netlify serves HTTPS automatically, so the camera works in production.

## Privacy

All hand tracking and game logic run locally in your browser. Nothing is
uploaded.
