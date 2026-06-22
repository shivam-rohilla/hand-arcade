/* ============================================================
   Rock Paper AI — game.js
   MediaPipe Hands -> gesture -> shake detection -> AI -> score
   ============================================================ */

// ---------- DOM ----------
const video      = document.getElementById('video');
const overlay    = document.getElementById('overlay');
const octx       = overlay.getContext('2d');
const statusEl   = document.getElementById('status');
const playerMoveEl = document.getElementById('playerMove');
const aiMoveEl   = document.getElementById('aiMove');
const aiFaceEl   = document.getElementById('aiFace');
const aiThoughtEl= document.getElementById('aiThought');
const resultEl   = document.getElementById('result');
const countdownEl= document.getElementById('countdown');
const playerScoreEl = document.getElementById('playerScore');
const aiScoreEl  = document.getElementById('aiScore');
const startBtn   = document.getElementById('startBtn');
const autoBtn    = document.getElementById('autoBtn');
const resetBtn   = document.getElementById('resetBtn');
const historyList= document.getElementById('historyList');
const statsEl    = document.getElementById('stats');
const shakeDots  = [...document.querySelectorAll('.shake-meter .dot')];
const modeBtns   = [...document.querySelectorAll('.mode-btn')];

// ---------- Constants ----------
const MOVES = ['rock', 'paper', 'scissors'];
const EMOJI = { rock: '✊', paper: '✋', scissors: '✌️' };
// what each move is BEATEN BY (the counter that defeats it)
const COUNTER = { rock: 'paper', paper: 'scissors', scissors: 'rock' };

const SHAKE_AMP   = 0.045;   // normalized vertical amplitude per pump
const SHAKE_GAP   = 140;     // ms min between counted pumps
const NEEDED_SHAKES = 3;
const ROUND_TIMEOUT = 6000;  // ms fallback if no/too little movement
const SETTLE_MS   = 220;     // wait after last pump for hand to form final shape

// ---------- Game state ----------
let state = 'idle';          // idle | waiting | resolving
let aiMode = 'mindreader';
let autoPlay = false;
let scores = { player: 0, ai: 0 };
let history = [];            // 'w' | 'l' | 'd'

// gesture smoothing
let gestureBuffer = [];
const BUFFER_SIZE = 6;

// shake tracking
let shakeCount = 0;
let lastY = null, dir = 0, pivotY = null, lastShakeTime = 0;
let roundStart = 0;
let captureTimer = null;

// mind-reader memory
let moveCounts = { rock: 0, paper: 0, scissors: 0 };
let transitions = {           // lastMove -> {next move counts}
  rock:     { rock: 0, paper: 0, scissors: 0 },
  paper:    { rock: 0, paper: 0, scissors: 0 },
  scissors: { rock: 0, paper: 0, scissors: 0 },
};
let lastPlayerMove = null;

// ---------- Audio (WebAudio beeps) ----------
let audioCtx = null;
function beep(freq = 440, dur = 0.08, type = 'sine', vol = 0.15) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.value = vol;
    o.connect(g); g.connect(audioCtx.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* audio not allowed yet */ }
}
const sndTick = () => beep(520, 0.06, 'square', 0.10);
const sndShoot= () => beep(880, 0.12, 'sawtooth', 0.18);
const sndWin  = () => { beep(660,0.1,'sine',0.18); setTimeout(()=>beep(990,0.16,'sine',0.18),100); };
const sndLose = () => { beep(300,0.12,'sine',0.18); setTimeout(()=>beep(200,0.2,'sine',0.18),110); };
const sndDraw = () => beep(440,0.14,'triangle',0.15);

// ============================================================
//  Gesture classification from 21 landmarks
// ============================================================
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z||0) - (b.z||0));
}

// A finger is "extended" if its tip is farther from the wrist than its PIP joint.
// Orientation-independent (works whether hand points up, sideways, etc.)
function fingerExtended(lm, tip, pip) {
  return dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.05;
}

function classifyGesture(lm) {
  const index  = fingerExtended(lm, 8, 6);
  const middle = fingerExtended(lm, 12, 10);
  const ring   = fingerExtended(lm, 16, 14);
  const pinky  = fingerExtended(lm, 20, 18);
  const count = [index, middle, ring, pinky].filter(Boolean).length;

  if (count === 0) return 'rock';
  if (index && middle && !ring && !pinky) return 'scissors';
  if (count >= 4) return 'paper';
  if (count === 2 && index && middle) return 'scissors';
  if (count >= 3) return 'paper';
  return null; // ambiguous (e.g. 1 finger) -> ignore
}

function stableGesture() {
  if (gestureBuffer.length === 0) return null;
  const tally = {};
  for (const g of gestureBuffer) tally[g] = (tally[g] || 0) + 1;
  return Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
}

// ============================================================
//  Shake (throwing motion) detection — tracks wrist vertical bob
// ============================================================
function trackShake(y, t) {
  if (lastY === null) { lastY = y; pivotY = y; return; }
  const d = y - lastY;
  const newDir = d > 0 ? 1 : -1;        // 1 = moving down, -1 = moving up
  if (dir === 0) { dir = newDir; pivotY = y; }
  else if (newDir !== dir) {
    const amp = Math.abs(y - pivotY);
    if (amp > SHAKE_AMP) {
      // a real reversal happened
      if (dir === 1 && (t - lastShakeTime) > SHAKE_GAP) {
        // finished a downstroke -> count one pump
        registerShake(t);
      }
      dir = newDir;
      pivotY = y;
    }
    // small reversal => noise, ignore (don't update dir/pivot)
  }
  lastY = y;
}

function registerShake(t) {
  if (state !== 'waiting') return;
  lastShakeTime = t;
  shakeCount = Math.min(shakeCount + 1, NEEDED_SHAKES);
  updateShakeMeter();
  sndTick();
  if (shakeCount >= NEEDED_SHAKES) {
    // throw! let the hand settle into its final shape, then capture
    countdownEl.textContent = 'SHOOT!';
    clearTimeout(captureTimer);
    captureTimer = setTimeout(captureThrow, SETTLE_MS);
  } else {
    countdownEl.textContent = ['', 'Rock…', 'Paper…', 'Scissors…'][shakeCount] || '…';
  }
}

function updateShakeMeter() {
  shakeDots.forEach((dot, i) => dot.classList.toggle('on', i < shakeCount));
}

// ============================================================
//  AI brains
// ============================================================
function predictPlayer() {
  // prefer transition (markov) prediction if we have data on lastPlayerMove
  if (lastPlayerMove) {
    const row = transitions[lastPlayerMove];
    const total = row.rock + row.paper + row.scissors;
    if (total >= 2) {
      return Object.entries(row).sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  // else fall back to overall frequency
  const total = moveCounts.rock + moveCounts.paper + moveCounts.scissors;
  if (total >= 2) {
    return Object.entries(moveCounts).sort((a, b) => b[1] - a[1])[0][0];
  }
  return null;
}

function aiPick(playerMove) {
  if (aiMode === 'cheater') {
    return { move: COUNTER[playerMove], thought: 'I saw that. 😏' };
  }
  if (aiMode === 'fair') {
    return { move: MOVES[Math.floor(Math.random() * 3)], thought: 'Pure chance. May the best win.' };
  }
  // mind-reader
  const predicted = predictPlayer();
  if (!predicted) {
    return { move: MOVES[Math.floor(Math.random() * 3)], thought: 'Still learning your style…' };
  }
  return {
    move: COUNTER[predicted],
    thought: `I bet you'll throw ${EMOJI[predicted]} ${predicted}. Countering.`,
  };
}

function learn(playerMove) {
  moveCounts[playerMove]++;
  if (lastPlayerMove) transitions[lastPlayerMove][playerMove]++;
  lastPlayerMove = playerMove;
}

// ============================================================
//  Round flow
// ============================================================
function startRound() {
  if (state === 'waiting') return;
  // resume audio context on user gesture
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  state = 'waiting';
  shakeCount = 0;
  lastY = null; dir = 0; pivotY = null;
  updateShakeMeter();
  clearTimeout(captureTimer);
  resultEl.className = 'result';
  resultEl.textContent = '';
  aiMoveEl.textContent = '–';
  playerMoveEl.textContent = '–';
  aiFaceEl.classList.add('thinking');
  aiThoughtEl.textContent = '';
  countdownEl.textContent = 'Shake to throw!';
  startBtn.disabled = true;
  roundStart = performance.now();
  // fallback: if the player barely moves, just grab whatever after timeout
  captureTimer = setTimeout(captureThrow, ROUND_TIMEOUT);
}

function captureThrow() {
  if (state !== 'waiting') return;
  clearTimeout(captureTimer);
  const playerMove = stableGesture();
  aiFaceEl.classList.remove('thinking');

  if (!playerMove) {
    countdownEl.textContent = '';
    resultEl.textContent = 'No hand detected — try again';
    resultEl.className = 'result draw';
    state = 'idle';
    startBtn.disabled = false;
    if (autoPlay) setTimeout(startRound, 1400);
    return;
  }

  const { move: aiMove, thought } = aiPick(playerMove);
  sndShoot();
  countdownEl.textContent = '';

  playerMoveEl.textContent = EMOJI[playerMove];
  aiMoveEl.textContent = EMOJI[aiMove];
  aiThoughtEl.textContent = thought;

  resolve(playerMove, aiMove);
  learn(playerMove);           // learn AFTER picking, so AI doesn't peek (except cheater)

  state = 'resolving';
  startBtn.disabled = false;
  document.querySelector('.app').classList.add('flash-screen');
  setTimeout(() => document.querySelector('.app').classList.remove('flash-screen'), 500);

  if (autoPlay) setTimeout(startRound, 2000);
}

function resolve(player, ai) {
  let outcome;
  if (player === ai) outcome = 'd';
  else if (COUNTER[player] === ai) outcome = 'l'; // ai played the counter to player
  else outcome = 'w';

  resultEl.classList.add('flash');
  setTimeout(() => resultEl.classList.remove('flash'), 400);

  if (outcome === 'w') {
    scores.player++; resultEl.textContent = 'YOU WIN! 🎉'; resultEl.className = 'result win flash'; sndWin();
  } else if (outcome === 'l') {
    scores.ai++; resultEl.textContent = 'AI WINS 🤖'; resultEl.className = 'result lose flash'; sndLose();
  } else {
    resultEl.textContent = 'DRAW 🤝'; resultEl.className = 'result draw flash'; sndDraw();
  }

  playerScoreEl.textContent = scores.player;
  aiScoreEl.textContent = scores.ai;

  history.unshift(outcome);
  history = history.slice(0, 12);
  renderHistory();
  renderStats();
}

function renderHistory() {
  historyList.innerHTML = '';
  for (const h of history) {
    const d = document.createElement('div');
    d.className = 'h-item ' + h;
    d.textContent = h === 'w' ? 'W' : h === 'l' ? 'L' : 'D';
    historyList.appendChild(d);
  }
}

function renderStats() {
  const total = scores.player + scores.ai + history.filter(h => h === 'd').length;
  const played = history.length;
  const wr = played ? Math.round((history.filter(h=>h==='w').length / played) * 100) : 0;
  statsEl.textContent = `Rounds: ${played}  •  Your win rate: ${wr}%  •  AI brain: ${aiMode}`;
}

// ============================================================
//  MediaPipe wiring
// ============================================================
function onResults(results) {
  overlay.width = video.videoWidth || overlay.clientWidth;
  overlay.height = video.videoHeight || overlay.clientHeight;
  octx.clearRect(0, 0, overlay.width, overlay.height);

  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    const lm = results.multiHandLandmarks[0];

    // draw skeleton
    if (window.drawConnectors && window.HAND_CONNECTIONS) {
      drawConnectors(octx, lm, HAND_CONNECTIONS, { color: '#38e1ff88', lineWidth: 3 });
      drawLandmarks(octx, lm, { color: '#ff4d9d', lineWidth: 1, radius: 3 });
    }

    // gesture
    const g = classifyGesture(lm);
    if (g) {
      gestureBuffer.push(g);
      if (gestureBuffer.length > BUFFER_SIZE) gestureBuffer.shift();
    }
    const live = stableGesture();
    if (state !== 'resolving') {
      playerMoveEl.textContent = live ? EMOJI[live] : '–';
    }

    // motion
    if (state === 'waiting') trackShake(lm[0].y, performance.now());

    statusEl.textContent = live ? `Detected: ${live}` : 'Hand: forming…';
  } else {
    gestureBuffer = [];
    statusEl.textContent = 'Show your hand ✋';
  }
}

async function initMediaPipe() {
  const hands = new Hands({
    locateFile: (f) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`,
  });
  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });
  hands.onResults(onResults);

  const camera = new Camera(video, {
    onFrame: async () => { await hands.send({ image: video }); },
    width: 640,
    height: 480,
  });

  try {
    await camera.start();
    statusEl.textContent = 'Ready! Press Start 👋';
    startBtn.disabled = false;
  } catch (err) {
    statusEl.textContent = '⚠️ Camera blocked. Allow camera & use a local server.';
    console.error(err);
  }
}

// ============================================================
//  UI events
// ============================================================
startBtn.addEventListener('click', () => { if (!audioCtx) beep(1,0.01); startRound(); });

autoBtn.addEventListener('click', () => {
  autoPlay = !autoPlay;
  autoBtn.textContent = `Auto-Play: ${autoPlay ? 'ON' : 'OFF'}`;
  autoBtn.classList.toggle('primary', autoPlay);
  if (autoPlay && state === 'idle') startRound();
});

resetBtn.addEventListener('click', () => {
  scores = { player: 0, ai: 0 };
  history = [];
  moveCounts = { rock: 0, paper: 0, scissors: 0 };
  transitions = {
    rock:     { rock: 0, paper: 0, scissors: 0 },
    paper:    { rock: 0, paper: 0, scissors: 0 },
    scissors: { rock: 0, paper: 0, scissors: 0 },
  };
  lastPlayerMove = null;
  playerScoreEl.textContent = '0';
  aiScoreEl.textContent = '0';
  renderHistory();
  renderStats();
  resultEl.textContent = 'Press Start';
  resultEl.className = 'result';
});

modeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    modeBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    aiMode = btn.dataset.mode;
    renderStats();
    aiThoughtEl.textContent =
      aiMode === 'cheater' ? 'Cheater mode: I will always counter you. 😈' :
      aiMode === 'fair'    ? 'Fair mode: honest random throws. 🎲' :
                             'Mind-reader mode: I learn your habits. 🧠';
  });
});

// ---------- boot ----------
startBtn.disabled = true;
renderStats();
initMediaPipe();
