// JARVIS Air Strings — holographic hand instrument.
// MediaPipe Hand Landmarker (on-device) + Canvas HUD + Karplus-Strong synthesis.
// No audio files, no server: camera frames never leave the device.

const video = document.getElementById('cam');
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const $ = id => document.getElementById(id);

let W = 0, H = 0;
function resize() {
  W = canvas.width = innerWidth * devicePixelRatio;
  H = canvas.height = innerHeight * devicePixelRatio;
}
addEventListener('resize', resize); resize();

// ---------- music ----------
const SCALES = {
  pentatonic: [0, 2, 4, 7, 9],
  hijaz:      [0, 1, 4, 5, 7, 8, 10],        // D Eb F# G A Bb C
  rast:       [0, 2, 3.5, 5, 7, 9, 10.5],    // quarter-tone third/seventh
  minor:      [0, 2, 3, 5, 7, 8, 10],
};
const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const BASE = 146.83; // D3

function freqForLength(lenPx) {
  const scale = SCALES[$('scale').value];
  const t = Math.min(1, Math.max(0, 1 - lenPx / (Math.max(W, H) * 0.75)));
  const steps = scale.length * 2;
  const idx = Math.round(t * steps);
  const semis = scale[idx % scale.length] + 12 * Math.floor(idx / scale.length);
  return { freq: BASE * Math.pow(2, semis / 12), semis };
}

// ---------- audio: Karplus-Strong plucked string ----------
let AC = null, master = null, wet = null;
function audio() {
  if (AC) return AC;
  AC = new (window.AudioContext || window.webkitAudioContext)();
  master = AC.createGain(); master.gain.value = 0.9;
  const comp = AC.createDynamicsCompressor();
  master.connect(comp).connect(AC.destination);
  // generated impulse reverb
  const verb = AC.createConvolver();
  const len = AC.sampleRate * 2.2, buf = AC.createBuffer(2, len, AC.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
  }
  verb.buffer = buf;
  wet = AC.createGain(); wet.gain.value = $('reverb').value / 100 * 0.6;
  master.connect(verb).connect(wet).connect(comp);
  $('reverb').addEventListener('input', e => wet.gain.value = e.target.value / 100 * 0.6);
  return AC;
}

function pluck(freq, velocity = 0.8, pan = 0) {
  const ac = audio(); if (ac.state === 'suspended') ac.resume();
  const sr = ac.sampleRate, dur = 2.4;
  const buf = ac.createBuffer(1, sr * dur, sr);
  const out = buf.getChannelData(0);
  const N = Math.round(sr / freq);
  const ring = new Float32Array(N);
  for (let i = 0; i < N; i++) ring[i] = Math.random() * 2 - 1;
  let idx = 0;
  for (let i = 0; i < out.length; i++) {
    const cur = ring[idx], nxt = ring[(idx + 1) % N];
    ring[idx] = 0.996 * 0.5 * (cur + nxt);
    out[i] = cur * Math.pow(1 - i / out.length, 0.4);
    idx = (idx + 1) % N;
  }
  const src = ac.createBufferSource(); src.buffer = buf;
  const g = ac.createGain(); g.gain.value = velocity;
  const p = ac.createStereoPanner(); p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
  src.connect(g).connect(p).connect(master);
  src.start();
  const semis = Math.round(12 * Math.log2(freq / 261.63));
  $('note').textContent = NOTE_NAMES[((semis % 12) + 12) % 12] + (4 + Math.floor(semis / 12));
}

// ---------- strings ----------
const strings = [];   // {a:{x,y}, b:{x,y}, vib:0..1, hue, cool:timestamp}
const particles = [];
const MAX_STRINGS = 24;

function addString(a, b) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 60 * devicePixelRatio) return;
  if (strings.length >= MAX_STRINGS) strings.shift();
  strings.push({ a, b, vib: 0, hue: 190 + Math.random() * 40, cool: 0 });
  $('count').textContent = strings.length;
  strike(strings[strings.length - 1], 0.5);
}

function strike(s, velocity) {
  const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const { freq } = freqForLength(len);
  pluck(freq, velocity, ((s.a.x + s.b.x) / 2 / W) * 2 - 1);
  s.vib = 1;
  for (let i = 0; i < 14; i++) {
    const t = Math.random();
    particles.push({
      x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t,
      vx: (Math.random() - .5) * 2.4, vy: (Math.random() - .5) * 2.4,
      life: 1, hue: s.hue,
    });
  }
}

function segCross(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (!d) return false;
  const t = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const u = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return t > 0 && t < 1 && u > 0 && u < 1;
}

// ---------- hands ----------
const hands = []; // per hand: {pinching, start, prevTips:{8,12}, palmHold}
let landmarker = null, running = false, lastVideoTime = -1;

async function startCamera() {
  $('status').textContent = 'Loading hand-tracking model…';
  const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
  const fileset = await vision.FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
  landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      delegate: 'GPU',
    },
    runningMode: 'VIDEO', numHands: 2,
  });
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false,
  });
  video.srcObject = stream;
  await video.play();
  running = true;
  $('status').textContent = 'Tracking live. Pinch, drag, release — then sweep through the string.';
  requestAnimationFrame(loop);
}

const toPx = lm => ({ x: (1 - lm.x) * W, y: lm.y * H }); // mirrored selfie view
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function processHands(results, now) {
  const seen = results.landmarks || [];
  $('hands').textContent = seen.length;
  const pinchPoints = [];

  seen.forEach((lm, i) => {
    hands[i] ||= { pinching: false, start: null, prevTips: {}, palmSince: 0 };
    const h = hands[i];
    const thumb = toPx(lm[4]), index = toPx(lm[8]), middle = toPx(lm[12]);
    const wrist = toPx(lm[0]), midMcp = toPx(lm[9]);
    const handSize = Math.max(1, dist(wrist, midMcp));
    const pinchRatio = dist(thumb, index) / handSize;
    const pinchMid = { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 };

    // pinch state machine with hysteresis (no flicker)
    if (!h.pinching && pinchRatio < 0.32) { h.pinching = true; h.start = pinchMid; }
    else if (h.pinching && pinchRatio > 0.48) {
      h.pinching = false;
      if (pinchPoints.length === 0) addString(h.start, pinchMid);
      h.start = null;
    }
    if (h.pinching) pinchPoints.push({ h, at: pinchMid });

    // pluck: fingertip segment crossing a string
    for (const [name, tip] of [['index', index], ['middle', middle]]) {
      const prev = h.prevTips[name];
      if (prev && !h.pinching) {
        for (const s of strings) {
          if (now - s.cool > 180 && segCross(prev, tip, s.a, s.b)) {
            s.cool = now;
            strike(s, Math.min(1, 0.35 + dist(prev, tip) / (90 * devicePixelRatio)));
          }
        }
      }
      h.prevTips[name] = tip;
    }

    // open palm held = clear
    const open = [8, 12, 16, 20].every(t => dist(toPx(lm[t]), wrist) > handSize * 1.7);
    if (open && !h.pinching) {
      h.palmSince ||= now;
      if (now - h.palmSince > 1200 && strings.length) {
        strings.length = 0; $('count').textContent = 0; h.palmSince = now + 9999;
      }
    } else h.palmSince = 0;

    drawHand(lm);
  });

  // two-hand pinch = one string stretched between both hands
  if (pinchPoints.length === 2) {
    const [p, q] = pinchPoints;
    drawPreview(p.at, q.at);
    p.h.twoHand = q.h.twoHand = true;
  } else if (pinchPoints.length === 1 && pinchPoints[0].h.start) {
    drawPreview(pinchPoints[0].h.start, pinchPoints[0].at);
  }
  // release of a two-hand stretch
  if (processHands.wasTwo && pinchPoints.length < 2 && processHands.lastPair) {
    addString(processHands.lastPair[0], processHands.lastPair[1]);
  }
  processHands.wasTwo = pinchPoints.length === 2;
  if (pinchPoints.length === 2) processHands.lastPair = [pinchPoints[0].at, pinchPoints[1].at];
}

const HAND_LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
function drawHand(lm) {
  ctx.save();
  ctx.strokeStyle = 'rgba(87,230,255,.55)'; ctx.lineWidth = 1.4 * devicePixelRatio;
  ctx.shadowColor = '#57e6ff'; ctx.shadowBlur = 8;
  for (const [a, b] of HAND_LINKS) {
    const p = toPx(lm[a]), q = toPx(lm[b]);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  }
  ctx.fillStyle = '#dff6ff';
  for (const p of lm) { const q = toPx(p); ctx.beginPath(); ctx.arc(q.x, q.y, 2.4 * devicePixelRatio, 0, 7); ctx.fill(); }
  ctx.restore();
}

function drawPreview(a, b) {
  ctx.save();
  ctx.setLineDash([8, 8]); ctx.strokeStyle = 'rgba(255,210,122,.9)';
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.restore();
}

// ---------- Jarvis orb backdrop ----------
let angle = 0;
function drawOrb(now) {
  angle += 0.0035;
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.30;
  ctx.save();
  ctx.strokeStyle = 'rgba(87,230,255,.16)'; ctx.lineWidth = 1;
  for (let ring = 0; ring < 3; ring++) {
    const tilt = [0.35, 1.1, 1.9][ring] + Math.sin(now / 4000 + ring) * 0.08;
    ctx.beginPath();
    for (let i = 0; i <= 90; i++) {
      const t = i / 90 * Math.PI * 2;
      const x = Math.cos(t) * R, y = Math.sin(t) * R * Math.cos(tilt);
      const xr = x * Math.cos(angle + ring) - y * Math.sin(angle + ring) * 0.25;
      const px = cx + xr, py = cy + y;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.stroke();
  }
  // tick ring
  for (let i = 0; i < 72; i++) {
    const t = i / 72 * Math.PI * 2 + angle * 2;
    const r1 = R * 1.12, r2 = R * (i % 6 ? 1.16 : 1.22);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(t) * r1, cy + Math.sin(t) * r1);
    ctx.lineTo(cx + Math.cos(t) * r2, cy + Math.sin(t) * r2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawStrings(now) {
  for (const s of strings) {
    s.vib *= 0.94;
    const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2;
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const amp = Math.sin(now / 28) * 14 * devicePixelRatio * s.vib;
    const cxp = mx + (-dy / len) * amp, cyp = my + (dx / len) * amp;
    ctx.save();
    ctx.strokeStyle = `hsla(${s.hue},100%,72%,.95)`;
    ctx.lineWidth = (1.6 + s.vib * 2.2) * devicePixelRatio;
    ctx.shadowColor = `hsl(${s.hue},100%,65%)`; ctx.shadowBlur = 12 + s.vib * 22;
    ctx.beginPath(); ctx.moveTo(s.a.x, s.a.y);
    ctx.quadraticCurveTo(cxp, cyp, s.b.x, s.b.y); ctx.stroke();
    ctx.fillStyle = '#ffd27a';
    for (const p of [s.a, s.b]) { ctx.beginPath(); ctx.arc(p.x, p.y, 4 * devicePixelRatio, 0, 7); ctx.fill(); }
    ctx.restore();
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * devicePixelRatio; p.y += p.vy * devicePixelRatio; p.life -= 0.03;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    ctx.fillStyle = `hsla(${p.hue},100%,75%,${p.life})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.2 * devicePixelRatio, 0, 7); ctx.fill();
  }
}

// ---------- mouse fallback ----------
let mouseMode = false, mouseStart = null, mousePrev = null;
canvas.addEventListener('pointerdown', e => {
  if (!mouseMode) return;
  mouseStart = { x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio };
});
canvas.addEventListener('pointermove', e => {
  if (!mouseMode) return;
  const p = { x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio };
  if (!mouseStart && mousePrev) {
    const now = performance.now();
    for (const s of strings) {
      if (now - s.cool > 180 && segCross(mousePrev, p, s.a, s.b)) { s.cool = now; strike(s, 0.8); }
    }
  }
  mousePrev = p;
});
canvas.addEventListener('pointerup', e => {
  if (!mouseMode || !mouseStart) return;
  addString(mouseStart, { x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio });
  mouseStart = null;
});

// ---------- main loop ----------
function loop(now) {
  ctx.clearRect(0, 0, W, H);
  drawOrb(now);
  if (running && landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    processHands(landmarker.detectForVideo(video, now), now);
  }
  if (mouseMode && mouseStart && mousePrev) drawPreview(mouseStart, mousePrev);
  drawStrings(now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

$('btn-start').addEventListener('click', async () => {
  audio();
  try { await startCamera(); $('btn-start').disabled = true; }
  catch (err) { $('status').textContent = 'Camera/model failed: ' + err.message + ' — try Mouse mode.'; }
});
$('btn-mouse').addEventListener('click', () => {
  audio(); mouseMode = true;
  $('status').textContent = 'Mouse mode: drag to draw a string, sweep across it to pluck.';
});
$('btn-clear').addEventListener('click', () => { strings.length = 0; $('count').textContent = 0; });
$('btn-strum').addEventListener('click', () => {
  audio();
  [...strings].sort((a, b) => a.a.x - b.a.x)
    .forEach((s, i) => setTimeout(() => strike(s, 0.75), i * 90));
});
