# Rock Paper AI 🤖✊✋✌️

Play Rock-Paper-Scissors against an AI using your **webcam**. Shake your fist
three times and throw — the camera reads your hand, the AI throws back, and it
keeps score.

## Run it

The camera only works over `http://localhost` (browsers block it on `file://`),
so serve the folder:

```bash
# Python
python -m http.server 8000

# or Node
npx serve .
```

Then open **http://localhost:8000** and allow camera access.

## How to play

1. Press **Start Round**.
2. Shake your fist down-up **three times** (Rock… Paper… Scissors…).
3. On the third pump, hold your shape — ✊ rock, ✋ paper, ✌️ scissors.
4. The AI reveals its move and the score updates.

## AI brains

- **🧠 Mind-reader** (default) — learns your move frequencies and your
  last-move → next-move patterns, then counters your most likely throw.
- **🎲 Fair** — honest random.
- **😈 Cheater** — peeks at your hand and always counters. Joke mode.

**Auto-Play** keeps starting new rounds automatically.

## How it works

- **MediaPipe Hands** detects 21 hand landmarks per frame.
- Fingers are classified as extended/folded by comparing each fingertip's
  distance from the wrist vs. its knuckle → rock / paper / scissors.
- Wrist vertical motion is tracked to detect the three "pumps" of a real throw.
- Gesture is smoothed over recent frames to avoid flicker.

## Files

- `index.html` — layout
- `style.css` — styling & animations
- `game.js` — tracking, gesture logic, AI, scoring
