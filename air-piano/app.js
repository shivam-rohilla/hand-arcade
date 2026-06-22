/* ============================================================
   Air Piano — app.js
   MediaPipe Hands -> pinch detection -> WebAudio synth
   Two modes: Keys (tap keys in the air) and Theremin (continuous)
   ============================================================ */

// ---------- DOM ----------
const video    = document.getElementById('video');
const overlay  = document.getElementById('overlay');
const octx     = overlay.getContext('2d');
const statusEl = document.getElementById('status');
const nowPlaying = document.getElementById('nowPlaying');
const octLabel = document.getElementById('octLabel');
const thereminInfo = document.getElementById('thereminInfo');

// ---------- Config ----------
let mode = 'keys';            // 'keys' | 'theremin'
let baseMidi = 60;            // C4
let scaleName = 'major';

const SCALES = {
  major:     [0, 2, 4, 5, 7, 9, 11, 12],
  minor:     [0, 2, 3, 5, 7, 8, 10, 12],
  penta:     [0, 3, 5, 7, 10, 12, 15, 17],   // minor pentatonic — easy to jam
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
};

const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const HAND_COLORS = { Left: '#7c5cff', Right: '#00e0c6' };

let keys = [];   // [{midi, freq, name}]
function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function midiToName(m) { return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }

function rebuildKeys() {
  const offs = SCALES[scaleName];
  keys = offs.map((o) => {
    const midi = baseMidi + o;
    return { midi, freq: midiToFreq(midi), name: midiToName(midi) };
  });
  octLabel.textContent = midiToName(baseMidi);
}

// ============================================================
//  Synth
// ============================================================
class Synth {
  constructor() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    // gentle fade-in of master to avoid a startup click
    this.master.gain.setTargetAtTime(0.85, this.ctx.currentTime, 0.2);
    this.wave = 'triangle';
    this.voices = {};   // id -> {osc, g, freq}
  }
  resume() { if (this.ctx.state === 'suspended') this.ctx.resume(); }

  noteOn(id, freq, vol = 0.5) {
    const now = this.ctx.currentTime;
    let v = this.voices[id];
    if (v) {                                   // already sounding -> glide
      v.osc.frequency.setTargetAtTime(freq, now, 0.02);
      v.g.gain.setTargetAtTime(vol, now, 0.02);
      v.freq = freq;
      return;
    }
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = this.wave;
    osc.frequency.value = freq;
    g.gain.value = 0;
    osc.connect(g); g.connect(this.master);
    osc.start();
    g.gain.setTargetAtTime(vol, now, 0.012);   // attack
    this.voices[id] = { osc, g, freq };
  }
  setVol(id, vol) {
    const v = this.voices[id];
    if (v) v.g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.04);
  }
  noteOff(id) {
    const v = this.voices[id];
    if (!v) return;
    const now = this.ctx.currentTime;
    v.g.gain.setTargetAtTime(0.0001, now, 0.06);  // release
    v.osc.stop(now + 0.4);
    delete this.voices[id];
  }
  setWave(w) {
    this.wave = w;
    for (const id in this.voices) this.voices[id].osc.type = w;
  }
}
let synth = null;   // created on first user gesture (autoplay policy)

// ============================================================
//  Geometry helpers
// ============================================================
const mx = (lm) => 1 - lm.x;                 // mirror x to match selfie view
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

// pinch ratio: thumb-tip(4) to index-tip(8) over hand size(wrist0 -> middleMCP9)
function pinchRatio(lm) {
  const handSize = dist(lm[0], lm[9]) || 0.0001;
  return dist(lm[4], lm[8]) / handSize;
}

// per-hand interaction state (pinch hysteresis, current note)
const handState = {};   // id -> {pinching, note}
const PINCH_ON = 0.45, PINCH_OFF = 0.65;

// ============================================================
//  Per-frame processing
// ============================================================
function onResults(results) {
  const W = overlay.width = video.videoWidth || 640;
  const H = overlay.height = video.videoHeight || 480;
  octx.clearRect(0, 0, W, H);

  if (mode === 'keys') drawKeyboard(W, H);
  else drawThereminGuides(W, H);

  const hands = results.multiHandLandmarks || [];
  const handed = results.multiHandedness || [];
  const seenLabels = new Set();
  const seenIds = new Set();
  const playingNames = [];

  for (let i = 0; i < hands.length; i++) {
    const lm = hands[i];
    let label = (handed[i] && handed[i].label) || ('H' + i);
    if (seenLabels.has(label)) label = label + i;   // guard against dup labels
    const id = mode + '-' + label;
    seenLabels.add(label);
    seenIds.add(id);
    const color = HAND_COLORS[handed[i] && handed[i].label] || '#ffffff';

    const ratio = pinchRatio(lm);
    const st = handState[id] || (handState[id] = { pinching: false, note: null });
    if (!st.pinching && ratio < PINCH_ON) st.pinching = true;
    else if (st.pinching && ratio > PINCH_OFF) st.pinching = false;

    const idx = lm[8], thumb = lm[4];
    const ix = mx(idx) * W, iy = idx.y * H;
    const tx = mx(thumb) * W, ty = thumb.y * H;

    if (mode === 'keys') {
      if (st.pinching) {
        const k = Math.min(keys.length - 1, Math.max(0, Math.floor(mx(idx) * keys.length)));
        if (synth) synth.noteOn(id, keys[k].freq, 0.5);
        st.note = k;
        playingNames.push(keys[k].name);
        highlightKey(W, H, k, color);
      } else if (synth) {
        synth.noteOff(id);
        st.note = null;
      }
    } else {
      // theremin: height -> pitch, left/right -> volume, pinch -> on
      if (st.pinching) {
        const lo = baseMidi - 12, hi = baseMidi + 12;
        const m = lo + (1 - idx.y) * (hi - lo);      // higher hand = higher pitch
        const vol = 0.06 + mx(idx) * 0.6;            // right side = louder
        if (synth) synth.noteOn(id, midiToFreq(m), vol);
        playingNames.push(midiToName(Math.round(m)));
      } else if (synth) {
        synth.noteOff(id);
      }
    }

    drawHand(lm, W, H, color, st.pinching, ix, iy, tx, ty);
  }

  // release voices for hands that disappeared this frame
  for (const id in handState) {
    if (!seenIds.has(id)) {
      if (synth) synth.noteOff(id);
      delete handState[id];
    }
  }

  nowPlaying.textContent = playingNames.length ? '♪ ' + playingNames.join('  ') : '—';
  statusEl.textContent = hands.length ? `${hands.length} hand(s) — pinch to play` : 'Show your hand ✋';
}

// ============================================================
//  Drawing
// ============================================================
function drawKeyboard(W, H) {
  const n = keys.length;
  const kw = W / n;
  for (let i = 0; i < n; i++) {
    const x = i * kw;
    octx.fillStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.08)';
    octx.fillRect(x, H * 0.62, kw - 2, H * 0.38);
    octx.fillStyle = 'rgba(255,255,255,0.55)';
    octx.font = `${Math.min(20, kw * 0.35)}px Segoe UI, sans-serif`;
    octx.textAlign = 'center';
    octx.fillText(keys[i].name, x + kw / 2, H * 0.95);
  }
  octx.strokeStyle = 'rgba(255,255,255,0.12)';
  octx.strokeRect(0, H * 0.62, W, H * 0.38);
}

function highlightKey(W, H, i, color) {
  const kw = W / keys.length;
  octx.fillStyle = color + '55';
  octx.fillRect(i * kw, H * 0.62, kw - 2, H * 0.38);
  octx.strokeStyle = color;
  octx.lineWidth = 3;
  octx.strokeRect(i * kw + 1, H * 0.62, kw - 4, H * 0.38);
}

function drawThereminGuides(W, H) {
  octx.strokeStyle = 'rgba(124,92,255,0.25)';
  octx.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    const y = (H / 6) * i;
    octx.beginPath(); octx.moveTo(0, y); octx.lineTo(W, y); octx.stroke();
  }
  octx.fillStyle = 'rgba(255,255,255,0.3)';
  octx.font = '14px Segoe UI, sans-serif';
  octx.textAlign = 'left';  octx.fillText('▲ higher', 10, 24);
  octx.textAlign = 'left';  octx.fillText('▼ lower', 10, H - 14);
  octx.textAlign = 'right'; octx.fillText('louder →', W - 10, H / 2);
}

function drawHand(lm, W, H, color, pinching, ix, iy, tx, ty) {
  // light skeleton
  if (window.drawConnectors && window.HAND_CONNECTIONS) {
    const mirrored = lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));
    drawConnectors(octx, mirrored, HAND_CONNECTIONS, { color: color + '44', lineWidth: 2 });
  }
  // pinch line
  octx.strokeStyle = pinching ? color : color + '66';
  octx.lineWidth = pinching ? 4 : 2;
  octx.beginPath(); octx.moveTo(ix, iy); octx.lineTo(tx, ty); octx.stroke();
  // fingertips
  for (const [x, y] of [[ix, iy], [tx, ty]]) {
    octx.beginPath();
    octx.arc(x, y, pinching ? 12 : 8, 0, Math.PI * 2);
    octx.fillStyle = pinching ? color : color + '88';
    octx.fill();
  }
  if (pinching) {
    octx.beginPath();
    octx.arc((ix + tx) / 2, (iy + ty) / 2, 18, 0, Math.PI * 2);
    octx.strokeStyle = color; octx.lineWidth = 2; octx.stroke();
  }
}

// ============================================================
//  MediaPipe setup
// ============================================================
async function initMediaPipe() {
  const hands = new Hands({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}` });
  hands.setOptions({
    maxNumHands: 2,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });
  hands.onResults(onResults);

  const camera = new Camera(video, {
    onFrame: async () => { await hands.send({ image: video }); },
    width: 640, height: 480,
  });

  try {
    await camera.start();
    statusEl.textContent = 'Ready! Pinch to play 🎶';
  } catch (err) {
    statusEl.textContent = '⚠️ Camera blocked. Allow camera & use a local server.';
    console.error(err);
  }
}

// ============================================================
//  UI events
// ============================================================
function ensureSynth() {
  if (!synth) synth = new Synth();
  synth.resume();
}
document.body.addEventListener('pointerdown', ensureSynth, { once: false });

document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.mode-btn').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  // release everything when switching modes
  if (synth) for (const id in synth.voices) synth.noteOff(id);
  for (const k in handState) delete handState[k];
  mode = b.dataset.mode;
  thereminInfo.hidden = mode !== 'theremin';
}));

document.querySelectorAll('.scale-btn').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.scale-btn').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  scaleName = b.dataset.scale;
  rebuildKeys();
}));

document.querySelectorAll('.wave-btn').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.wave-btn').forEach((x) => x.classList.remove('active'));
  b.classList.add('active');
  ensureSynth();
  synth.setWave(b.dataset.wave);
}));

document.getElementById('octUp').addEventListener('click', () => { baseMidi = Math.min(96, baseMidi + 12); rebuildKeys(); });
document.getElementById('octDown').addEventListener('click', () => { baseMidi = Math.max(24, baseMidi - 12); rebuildKeys(); });

// ---------- boot ----------
rebuildKeys();
initMediaPipe();
