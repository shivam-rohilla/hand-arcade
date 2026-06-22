/* ============================================================
   Hand Fruit Ninja — app.js
   MediaPipe Hands -> index fingertip becomes a blade.
   Swipe through fruit to slice; avoid bombs; don't drop fruit.
   ============================================================ */

// ---------- DOM ----------
const video   = document.getElementById('video');
const canvas  = document.getElementById('game');
const ctx     = canvas.getContext('2d');
const statusEl= document.getElementById('status');
const scoreEl = document.getElementById('score');
const bestEl  = document.getElementById('best');
const livesEl = document.getElementById('lives');
const comboEl = document.getElementById('combo');
const startScreen = document.getElementById('startScreen');
const overScreen  = document.getElementById('overScreen');
const startBtn = document.getElementById('startBtn');
const restartBtn = document.getElementById('restartBtn');
const finalScore = document.getElementById('finalScore');

// ---------- Tunables ----------
const W = 640, H = 480;
const GRAV = 0.34;            // gravity per ~16ms frame
const MIN_SWIPE = 14;         // px the blade must travel to count as a cut
const BOMB_CHANCE = 0.12;
const COMBO_WINDOW = 700;     // ms

const FRUITS = [
  { e: '🍉', c: '#ff5e7e' }, { e: '🍊', c: '#ffa53d' }, { e: '🍎', c: '#ff4d4d' },
  { e: '🍋', c: '#ffe23d' }, { e: '🍇', c: '#b07cff' }, { e: '🥝', c: '#9bd64a' },
];
const BOMB = { e: '💣', c: '#888' };
const HAND_COLORS = { Left: '#ff8a3d', Right: '#ffd93d' };

// ---------- State ----------
let phase = 'ready';          // ready | playing | over
let score = 0, lives = 3, combo = 0, lastSliceTime = 0;
let best = +(localStorage.getItem('fn_best') || 0);
let fruits = [], particles = [];
let blades = {};              // id -> {x,y,px,py,trail:[], lastSeen, color}
let spawnTimer = 0, spawnEvery = 1100, lastT = 0;

bestEl.textContent = best ? 'Best ' + best : '';

// ============================================================
//  Audio
// ============================================================
let actx = null;
function sfx(freq, dur = 0.1, type = 'triangle', vol = 0.18) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = vol;
    o.connect(g); g.connect(actx.destination); o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
    o.stop(actx.currentTime + dur);
  } catch (e) {}
}
const sliceSfx = () => sfx(600 + Math.random() * 300, 0.09, 'sawtooth', 0.15);
const bombSfx  = () => { sfx(120, 0.4, 'square', 0.25); };
const dropSfx  = () => sfx(180, 0.18, 'sine', 0.16);

// ============================================================
//  Geometry
// ============================================================
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// ============================================================
//  Spawning
// ============================================================
function spawnOne() {
  const isBomb = Math.random() < BOMB_CHANCE;
  const type = isBomb ? BOMB : FRUITS[(Math.random() * FRUITS.length) | 0];
  const r = 30 + Math.random() * 10;
  const x = 70 + Math.random() * (W - 140);
  // aim the launch toward the middle-ish so it arcs nicely
  const vx = (W / 2 - x) / 90 + (Math.random() - 0.5) * 4;
  const vy = -(15 + Math.random() * 5);
  fruits.push({
    x, y: H + r, vx, vy, r, type, bomb: isBomb,
    sliced: false, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
  });
}
function spawnWave() {
  const n = 1 + ((Math.random() * 3) | 0);   // 1..3
  for (let i = 0; i < n; i++) spawnOne();
}

// ============================================================
//  Slicing
// ============================================================
function sliceFruit(f) {
  f.sliced = true;
  // juice particles
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5;
    particles.push({
      x: f.x, y: f.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2,
      life: 1, color: f.type.c,
    });
  }
  if (f.bomb) { bombSfx(); endGame(); return; }

  sliceSfx();
  const now = performance.now();
  combo = (now - lastSliceTime < COMBO_WINDOW) ? combo + 1 : 1;
  lastSliceTime = now;
  let gained = 1;
  if (combo >= 2) {
    gained = combo;                         // combo bonus
    comboEl.textContent = `${combo}x COMBO  +${gained}`;
    comboEl.classList.remove('show');
    void comboEl.offsetWidth;               // restart animation
    comboEl.classList.add('show');
  }
  score += gained;
  scoreEl.textContent = score;
}

function checkSlices() {
  for (const id in blades) {
    const b = blades[id];
    const segLen = Math.hypot(b.x - b.px, b.y - b.py);
    if (segLen < MIN_SWIPE) continue;        // not a real swipe
    if (performance.now() - b.lastSeen > 120) continue;
    for (const f of fruits) {
      if (f.sliced) continue;
      if (distToSegment(f.x, f.y, b.px, b.py, b.x, b.y) < f.r) sliceFruit(f);
    }
    // collapse the segment so we don't re-cut until the hand moves again
    b.px = b.x; b.py = b.y;
  }
}

// ============================================================
//  Update + render loop
// ============================================================
function loop(t) {
  requestAnimationFrame(loop);
  if (!video.videoWidth) return;
  canvas.width = W; canvas.height = H;
  const dt = lastT ? (t - lastT) : 16; lastT = t;
  const s = Math.min(3, dt / 16.67);         // frame-rate independence (clamped)

  ctx.clearRect(0, 0, W, H);

  if (phase === 'playing') {
    // spawn
    spawnTimer += dt;
    spawnEvery = Math.max(550, 1100 - score * 6);
    if (spawnTimer >= spawnEvery) { spawnTimer = 0; spawnWave(); }

    // physics
    for (const f of fruits) {
      f.vy += GRAV * s; f.x += f.vx * s; f.y += f.vy * s; f.rot += f.vr * s;
    }
    checkSlices();

    // cull + missed fruit
    fruits = fruits.filter((f) => {
      if (f.sliced) return false;
      if (f.y - f.r > H + 40) {               // fell off the bottom
        if (!f.bomb) { loseLife(); dropSfx(); }
        return false;
      }
      return true;
    });
  }

  // particles
  particles = particles.filter((p) => p.life > 0);
  for (const p of particles) {
    p.vy += GRAV * 0.6 * s; p.x += p.vx * s; p.y += p.vy * s; p.life -= 0.02 * s;
  }

  drawFruits();
  drawParticles();
  drawBlades(t);
}

// ============================================================
//  Drawing
// ============================================================
function drawFruits() {
  for (const f of fruits) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.font = `${f.r * 2}px serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (f.bomb) { ctx.shadowColor = '#ff3b3b'; ctx.shadowBlur = 18; }
    ctx.fillText(f.type.e, 0, 0);
    ctx.restore();
  }
}
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawBlades(t) {
  for (const id in blades) {
    const b = blades[id];
    // fade old trail points
    b.trail = b.trail.filter((p) => t - p.t < 220);
    if (b.trail.length > 1) {
      for (let i = 1; i < b.trail.length; i++) {
        const p0 = b.trail[i - 1], p1 = b.trail[i];
        const a = 1 - (t - p1.t) / 220;
        ctx.strokeStyle = b.color;
        ctx.globalAlpha = Math.max(0, a) * 0.9;
        ctx.lineWidth = 10 * a + 2;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // blade tip
    ctx.beginPath(); ctx.arc(b.x, b.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = b.color; ctx.stroke();
  }
}

// ============================================================
//  Lives / game over
// ============================================================
function loseLife() {
  lives--;
  livesEl.textContent = '❤️'.repeat(Math.max(0, lives)) + '🖤'.repeat(3 - Math.max(0, lives));
  if (lives <= 0) endGame();
}
function endGame() {
  if (phase !== 'playing') return;
  phase = 'over';
  if (score > best) { best = score; localStorage.setItem('fn_best', best); }
  bestEl.textContent = 'Best ' + best;
  finalScore.textContent = `Score: ${score}   •   Best: ${best}`;
  overScreen.hidden = false;
}
function startGame() {
  if (actx && actx.state === 'suspended') actx.resume();
  score = 0; lives = 3; combo = 0; fruits = []; particles = [];
  spawnTimer = 0; lastT = 0;
  scoreEl.textContent = '0';
  livesEl.textContent = '❤️❤️❤️';
  startScreen.hidden = true; overScreen.hidden = true;
  phase = 'playing';
}

// ============================================================
//  MediaPipe
// ============================================================
function onResults(results) {
  const hands = results.multiHandLandmarks || [];
  const handed = results.multiHandedness || [];
  const now = performance.now();
  const seen = new Set();

  for (let i = 0; i < hands.length; i++) {
    const lm = hands[i];
    const label = (handed[i] && handed[i].label) || ('H' + i);
    const id = label + i;
    seen.add(id);
    const tip = lm[8];
    const x = (1 - tip.x) * W, y = tip.y * H;     // mirror x
    let b = blades[id];
    if (!b) b = blades[id] = { x, y, px: x, py: y, trail: [], color: HAND_COLORS[label] || '#fff' };
    else { b.px = b.x; b.py = b.y; b.x = x; b.y = y; }
    b.lastSeen = now;
    b.trail.push({ x, y, t: now });
    if (b.trail.length > 16) b.trail.shift();
  }
  // drop stale blades
  for (const id in blades) {
    if (!seen.has(id) && now - (blades[id].lastSeen || 0) > 200) delete blades[id];
  }

  statusEl.textContent = hands.length ? `${hands.length} blade(s) active` : 'Show your hand ✋';
}

async function initMediaPipe() {
  const hands = new Hands({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}` });
  hands.setOptions({
    maxNumHands: 2, modelComplexity: 1,
    minDetectionConfidence: 0.55, minTrackingConfidence: 0.55,
  });
  hands.onResults(onResults);

  const camera = new Camera(video, {
    onFrame: async () => { await hands.send({ image: video }); },
    width: W, height: H,
  });

  try {
    await camera.start();
    statusEl.textContent = 'Ready! Press Start 🥷';
    startBtn.disabled = false;
    startBtn.textContent = 'Start';
  } catch (err) {
    statusEl.textContent = '⚠️ Camera blocked. Allow camera & use a local server.';
    console.error(err);
  }
}

// ---------- events + boot ----------
startBtn.addEventListener('click', startGame);
restartBtn.addEventListener('click', startGame);
requestAnimationFrame(loop);
initMediaPipe();
