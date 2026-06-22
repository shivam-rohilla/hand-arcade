# Air Piano 🎹✋

Play music in the air with your webcam. Pinch your **thumb + index finger**
together over an on-screen key to play it — both hands work, so you can play
chords.

## Run it

Camera needs `http://localhost` (not `file://`). From this folder:

```bash
python -m http.server 8000
```

Then open **http://localhost:8000** and allow the camera.
(If you're serving the parent `rock paper ai` folder instead, it's at
**http://localhost:8000/air-piano/**.)

## How to play

- **Keys mode** 🎹 — a keyboard sits along the bottom of the video. Move your
  hand over a key and **pinch** to play it. Move while pinched to glide.
- **Theremin mode** 🌊 — pinch to make a continuous tone. Hand **height** sets
  pitch, hand **left/right** sets volume. Very sci-fi.

Controls:
- **Octave ± / −** — shift up or down an octave.
- **Scale** — Major, Minor, Pentatonic (easiest to sound good), Chromatic.
- **Waveform** — Sine, Triangle, Saw, Square (timbre).

## How it works

- **MediaPipe Hands** tracks 21 landmarks on up to 2 hands.
- A **pinch** is detected from the thumb-tip ↔ index-tip distance, normalized by
  hand size (with hysteresis so it doesn't flicker on/off).
- A small **WebAudio** poly-synth plays a voice per hand: oscillator → gain
  envelope (attack/release) → compressor → output.
- Index-fingertip horizontal position picks the key; in theremin mode position
  maps continuously to pitch and volume.

## Files

- `index.html` — layout & controls
- `style.css` — styling
- `app.js` — hand tracking, pinch detection, synth, drawing
