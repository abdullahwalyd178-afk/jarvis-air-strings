# JARVIS Air Strings

A Jarvis-style holographic interface where the instrument lives inside the HUD:
pinch the empty air, stretch, release — a glowing string hangs in space.
Sweep a finger through it and it sings.

Built by merging two open-source trend families — hand-tracked "air strings"
instruments and Iron-Man/Jarvis gesture HUDs — into one on-device web app.
A GitHub sweep (Dec 2026, 190+ repos across both families) found no existing
repo combining a spatial HUD with a playable string instrument.

## Features

- **Two-hand tracking** with MediaPipe Hand Landmarker, 100% on-device —
  camera frames never leave the browser.
- **Pinch to draw** strings (hysteresis pinch detection, no flicker);
  **pinch with both hands** to stretch one string between them.
- **Pluck by crossing**: index/middle fingertip segment vs. string segment
  intersection, velocity-sensitive.
- **Karplus-Strong synthesis** — real plucked-string sound generated in code,
  zero audio files, through generated-impulse reverb and stereo panning.
- **Scales**: pentatonic, natural minor, and Arabic maqamat — **Hijaz** and
  **Rast** (with quarter-tones), so any string you draw sounds in tune.
- **Jarvis HUD**: rotating holographic orb with tick ring, glass panels,
  live readouts (strings / hands / last note), particle sparks on pluck.
- **Open palm hold** clears all strings. **Mouse/touch mode** fallback with
  no camera. Strum-all button plays every string in order.

## Run it

Camera access needs HTTPS or localhost:

```sh
npx serve .        # or: python3 -m http.server 8000
# open http://localhost:8000
```

Click **Enable camera**, allow access, pinch-drag-release to draw your first
string, then sweep a finger through it.

## How it works

```
webcam → MediaPipe (21 landmarks/hand) → pinch state machine
       → string geometry → fingertip-crossing detection
       → Karplus-Strong pluck → reverb/pan → speakers
       → Canvas HUD (orb, skeleton, vibrating strings, particles)
```

String length maps to pitch inside the selected scale: long strings are low,
short strings are high.

## License

MIT
