// Calculator for Meta Ray-Ban Display (brief r5: the twist arch).
//
// Arch, left to right: 4 3 2 1 0 ⌫ HOME . 5 6 7 8 9 (steps -6..+6, HOME = 0).
// - Pinch and hold: the selector starts at HOME; wrist roll (Neural Band
//   RelativeOrientationSensor 'emg-wrist', roll about the forearm axis +Y,
//   offset from a reference captured at pinch start after discarding the first
//   readings) moves it one step per 15°, clamped at ±6. An elastic band
//   stretches from HOME to the selection. Release enters the item (nothing at
//   HOME) and the selector snaps straight back to HOME (no overshoot: owner,
//   Gate A). The last entered item keeps a mark.
// - A quick pinch tap (< 300 ms, no roll step) presses the focused operator.
//   Swipes move focus among the operators (native spatial navigation).
// - No twist (no sensor, denied, silent): "TWIST UNAVAILABLE", and the arch
//   works by swipes through the HOME button (up onto it, left/right step,
//   tap enters, down returns).
// - Draws only during a pinch or the snap; no network, no storage.
//
// Test hook (the twin can't twist): window.__calcSim, see BUILD_NOTES.md.

const APP = 'calculator';
const ITEMS = { '-6': '4', '-5': '3', '-4': '2', '-3': '1', '-2': '0', '-1': '⌫', '0': '', '1': '.', '2': '5', '3': '6', '4': '7', '5': '8', '6': '9' };
const STEP_DEG = 15, MAX_STEP = 6;
const TAP_MS = 300;
const DISCARD = 3;                // first readings after start() are unreliable
const SNAP_MS = 260;
const SILENCE_MS = 7000;          // backstop, longer than the platform's ~5 s NotReadableError
const FOREARM_AXIS = [0, 1, 0];

// ------------------------------------------------------------------ math (left to right)
export function evaluate(tokens) {
  let acc = null, op = null;
  for (const t of tokens) {
    if ('+−×÷'.includes(t)) { op = t; continue; }
    const v = Number(t);
    if (!Number.isFinite(v)) return { error: "DIDN'T CATCH THAT" };
    if (acc === null) { acc = v; continue; }
    if (op === '÷' && v === 0) return { error: "CAN'T DIVIDE BY 0" };
    acc = op === '+' ? acc + v : op === '−' ? acc - v : op === '×' ? acc * v : op === '÷' ? acc / v : v;
  }
  return { value: acc ?? 0 };
}
export function formatNumber(x) {
  if (!Number.isFinite(x)) return '0';
  if (Math.abs(x) >= 1e15) return x.toExponential(4).toUpperCase().replace('E+', 'E');
  const s = Number(x.toFixed(8)).toLocaleString('en-US', { maximumFractionDigits: 8 });
  return s === '-0' ? '0' : s;
}

// ------------------------------------------------------------------ wrist math
const toW3C = (q, order) => (!q || q.length !== 4 ? null : order === 'wxyz' ? [q[1], q[2], q[3], q[0]] : [q[0], q[1], q[2], q[3]]);
function twistAngle(q) {
  const d = q[0] * FOREARM_AXIS[0] + q[1] * FOREARM_AXIS[1] + q[2] * FOREARM_AXIS[2];
  return 2 * Math.atan2(d, q[3]);
}
function wrapAngle(a) { const x = (a + Math.PI) % (2 * Math.PI); return (x < 0 ? x + 2 * Math.PI : x) - Math.PI; }

export function mount(root) {
  const $ = (id) => root.querySelector(`#${id}`);
  const arch = $('calc-arch'), band = $('calc-band'), homeBtn = $('calc-home'), ops = $('calc-ops');
  const answerEl = $('calc-answer'), exprEl = $('calc-expr'), noteEl = $('calc-note');
  const bctx = band.getContext('2d');
  const d = root.dataset;

  // ---------------------------------------------------------------- state
  let tokens = [];            // e.g. ['12.5', '×', '4']
  let result = null;          // after "=": { value } or { error }
  let mode = 'pending';       // 'twist' | 'swipe' (fallback) | 'pending'
  let sel = 0;                // highlighted step, -6..6
  let lastStep = null;        // last entered step (the mark)
  let pinch = null;           // { t0, ref, n, maxStep, gotReading }
  let snap = null;            // { from, t0 }
  let raf = 0;
  let geom = null;
  let sensor = null, order = 'xyzw', silenceTimer = 0, strikes = 0;
  let readingSource = null;   // 'real' | 'sim'

  // ---------------------------------------------------------------- layout
  const items = {};
  for (let k = -MAX_STEP; k <= MAX_STEP; k++) {
    const el = document.createElement('div');
    el.className = 'calc-item' + (k === 0 ? ' is-home' : '');
    el.textContent = ITEMS[k];
    el.dataset.step = String(k);
    arch.append(el);
    items[k] = el;
  }
  function layout() {
    const W = root.clientWidth || innerWidth, H = root.clientHeight || innerHeight;
    const m = Math.min(W, H);
    const cy = H - Math.round(m * 0.075);
    const R = Math.round(Math.min(W * 0.42, cy - m * 0.3));
    const cx = Math.round(W / 2);
    const dia = Math.round(Math.min(m * 0.095, R * 2 * Math.sin(Math.PI / 24) * 0.9));
    geom = { W, H, cx, cy, R, dia };
    root.style.setProperty('--d', `${dia}px`);
    for (let k = -MAX_STEP; k <= MAX_STEP; k++) { const p = pos(k); items[k].style.left = `${p.x}px`; items[k].style.top = `${p.y}px`; }
    const h = pos(0);
    Object.assign(homeBtn.style, { left: `${h.x - dia / 2}px`, top: `${h.y - dia / 2}px`, width: `${dia}px`, height: `${dia}px` });
    // Operator block inside the curve, under HOME.
    // The block's top corners must clear the ring of items: keep them inside
    // a circle of radius R - 0.8 * dia around the arch center.
    const bw = Math.round(R * 1.0), inner = R - dia * 0.8;
    const top = Math.round(cy - Math.sqrt(Math.max(0, inner * inner - (bw / 2) ** 2))), bottom = cy - Math.round(m * 0.01);
    Object.assign(ops.style, { left: `${cx - bw / 2}px`, top: `${top}px`, width: `${bw}px`, height: `${Math.max(60, bottom - top)}px` });
    band.width = Math.ceil(W / 3); band.height = Math.ceil(H / 3);
    band.style.width = `${band.width * 3}px`; band.style.height = `${band.height * 3}px`;
    draw();
  }
  function pos(s) {            // s may be fractional (during the snap)
    const a = (90 - s * STEP_DEG) * Math.PI / 180;
    return { x: geom.cx + geom.R * Math.cos(a), y: geom.cy - geom.R * Math.sin(a) };
  }

  // ---------------------------------------------------------------- render
  function renderDisplay() {
    let big, expr = tokens.join(' ');
    if (result && result.error) { big = result.error; }
    else if (result) { big = formatNumber(result.value); }
    else {
      const lastNum = [...tokens].reverse().find((t) => !'+−×÷'.includes(t));
      big = lastNum ? (lastNum.includes('.') ? (() => { const [i, f] = lastNum.split('.'); return `${formatNumber(Number(i || 0))}.${f}`; })() : formatNumber(Number(lastNum))) : '0';
    }
    answerEl.textContent = big;
    answerEl.className = 'calc-answer' + (result && result.error ? ' is-msg' : big.length > 13 ? ' is-m' : big.length > 9 ? ' is-l' : '');
    exprEl.textContent = result && !result.error ? `${expr} =` : expr;
    d.expr = expr; d.answer = big; d.error = result && result.error ? result.error : '';
  }
  function renderArch() {
    for (let k = -MAX_STEP; k <= MAX_STEP; k++) {
      items[k].classList.toggle('is-sel', k === sel && (pinch !== null || mode === 'swipe' && document.activeElement === homeBtn));
      items[k].classList.toggle('is-last', k === lastStep);
    }
    d.sel = String(sel); d.last = lastStep === null ? '' : ITEMS[lastStep];
  }
  function draw() {
    if (!geom) return;
    bctx.clearRect(0, 0, band.width, band.height);
    let s = null;
    if (snap) { const p = Math.min(1, (performance.now() - snap.t0) / SNAP_MS); s = snap.from * (1 - (1 - (1 - p) ** 3)); }   // ease-out, no overshoot
    else if (pinch) s = sel;
    if (s === null || Math.abs(s) < 0.01) return;
    const a = pos(0), b = pos(s);
    const ax = a.x / 3, ay = a.y / 3, bx = b.x / 3, by = b.y / 3;
    const len = Math.hypot(bx - ax, by - ay);
    const thick = Math.max(1, Math.round(4 - len / 30));        // thinner as it stretches
    const n = Math.max(1, Math.ceil(len));
    for (const [w, col] of [[thick + 2, '#b45cff'], [thick, '#ffec27']]) {
      bctx.fillStyle = col;
      for (let i = 0; i <= n; i++) {
        const x = Math.round(ax + ((bx - ax) * i) / n), y = Math.round(ay + ((by - ay) * i) / n);
        bctx.fillRect(x - (w >> 1), y - (w >> 1), w, w);
      }
    }
  }
  function loop() {
    raf = 0;
    if (document.hidden) return;
    draw();
    if (snap && performance.now() - snap.t0 >= SNAP_MS) { snap = null; draw(); }
    d.animating = String(!!snap);
    if (snap) raf = requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- entering
  function enter(step) {
    const it = ITEMS[step];
    if (!it) return;                                   // HOME enters nothing
    if (result) { tokens = []; result = null; }        // after "=", an entry starts a new calculation
    const last = tokens[tokens.length - 1];
    const isOp = (t) => t !== undefined && '+−×÷'.includes(t);
    if (it === '⌫') {
      if (last === undefined) { /* nothing */ }
      else if (isOp(last)) tokens.pop();
      else { const t = last.slice(0, -1); if (t) tokens[tokens.length - 1] = t; else tokens.pop(); }
    } else if (it === '.') {
      if (last === undefined || isOp(last)) tokens.push('0.');
      else if (!last.includes('.')) tokens[tokens.length - 1] = last + '.';
    } else if (last === undefined || isOp(last)) tokens.push(it);
    else tokens[tokens.length - 1] = last === '0' ? it : last + it;
    lastStep = step;
    renderDisplay();
  }
  function pressOp(op) {
    if (op === 'C') { tokens = []; result = null; lastStep = null; renderDisplay(); renderArch(); return; }
    if (op === '=') {
      if (!tokens.length) return;
      const t = '+−×÷'.includes(tokens[tokens.length - 1]) ? tokens.slice(0, -1) : tokens;
      result = evaluate(t);
      renderDisplay();
      return;
    }
    if (result) { tokens = result.error ? [] : [String(Number(result.value.toFixed(10)))]; result = null; }
    if (!tokens.length) tokens = ['0'];
    if ('+−×÷'.includes(tokens[tokens.length - 1])) tokens[tokens.length - 1] = op; else tokens.push(op);
    renderDisplay();
  }
  ops.addEventListener('click', (e) => { const b = e.target.closest('[data-op]'); if (b) pressOp(b.dataset.op); });

  function springBack() {
    const from = sel;
    sel = 0;
    if (from !== 0) { snap = { from, t0: performance.now() }; d.animating = 'true'; if (!raf) raf = requestAnimationFrame(loop); }
    renderArch();
  }

  // ---------------------------------------------------------------- twist mode: pinch = Enter held
  function onReading(rawQ) {
    if (!pinch) return;
    pinch.gotReading = true;
    clearTimeout(silenceTimer);
    pinch.n++;
    if (pinch.n <= DISCARD) return;                   // let the band's fusion settle
    const q = toW3C(rawQ, order);
    if (!q) return;
    const angle = twistAngle(q);
    if (pinch.ref === null) { pinch.ref = angle; return; }
    const roll = wrapAngle(angle - pinch.ref) * 180 / Math.PI;
    const step = Math.max(-MAX_STEP, Math.min(MAX_STEP, Math.round(roll / STEP_DEG)));
    d.roll = roll.toFixed(1);
    if (step !== sel) { sel = step; pinch.maxStep = Math.max(pinch.maxStep, Math.abs(step)); renderArch(); draw(); }
  }
  function pinchStart() {
    if (mode !== 'twist' || pinch) return;
    if (snap) { snap = null; }
    pinch = { t0: performance.now(), ref: null, n: 0, maxStep: 0, gotReading: false };
    sel = 0;
    d.pinch = '1';
    renderArch(); draw();
    if (readingSource === 'real' && sensor) {
      try { sensor.start(); } catch { toFallback(); return; }
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => { if (pinch && !pinch.gotReading) toFallback(); }, SILENCE_MS);
    }
  }
  function pinchEnd() {
    if (!pinch) return;
    const p = pinch;
    pinch = null;
    d.pinch = '0';
    clearTimeout(silenceTimer);
    if (readingSource === 'real' && sensor) { try { sensor.stop(); } catch { /* already stopped */ } }
    const dur = performance.now() - p.t0;
    if (dur < TAP_MS && p.maxStep === 0) {             // AC-3: a tap presses the focused operator, never the arch
      sel = 0; renderArch(); draw();
      const f = document.activeElement;
      if (f && f.dataset && f.dataset.op && ops.contains(f)) pressOp(f.dataset.op);
      return;
    }
    if (readingSource === 'real' && !p.gotReading && dur >= 400 && ++strikes >= 3) toFallback();
    if (p.gotReading) strikes = 0;
    if (sel !== 0) enter(sel);
    springBack();
  }
  root.ownerDocument.addEventListener('keydown', (e) => {
    if (mode !== 'twist' || e.key !== 'Enter' || !root.contains(document.activeElement) && document.activeElement !== document.body) return;
    e.preventDefault();                                // the operator is pressed on release, only if it was a tap
    if (!e.repeat) pinchStart();
  });
  root.ownerDocument.addEventListener('keyup', (e) => {
    if (mode !== 'twist' || e.key !== 'Enter') return;
    e.preventDefault();
    pinchEnd();
  });

  // ---------------------------------------------------------------- fallback: swipes on HOME
  function toFallback() {
    if (mode === 'swipe') return;
    mode = 'swipe';
    d.mode = 'swipe';
    if (pinch) { pinch = null; d.pinch = '0'; sel = 0; draw(); }
    try { sensor && sensor.stop(); } catch { /* ignore */ }
    noteEl.textContent = 'TWIST UNAVAILABLE';
    homeBtn.tabIndex = 0;
    renderArch();
  }
  homeBtn.addEventListener('keydown', (e) => {
    if (mode !== 'swipe') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      sel = Math.max(-MAX_STEP, Math.min(MAX_STEP, sel + (e.key === 'ArrowRight' ? 1 : -1)));
      renderArch(); draw();
    }
  });
  homeBtn.addEventListener('click', () => { if (mode !== 'swipe') return; if (sel !== 0) enter(sel); springBack(); });
  homeBtn.addEventListener('blur', () => { if (mode === 'swipe') { sel = 0; renderArch(); draw(); } });
  homeBtn.addEventListener('focus', () => renderArch());

  function toTwist(source) {
    mode = 'twist'; readingSource = source; d.mode = source === 'sim' ? 'sim' : 'twist';
    noteEl.textContent = '';
    homeBtn.tabIndex = -1;
    if (document.activeElement === homeBtn) $('calc-eq').focus({ preventScroll: true });
    renderArch();
  }

  // ---------------------------------------------------------------- sensor detection
  function setupSensor() {
    const RO = globalThis.RelativeOrientationSensor;
    if (!RO || !RO.__imuQuatWrapped) return false;
    try {
      order = RO.__imuQuatOrder === 'wxyz' ? 'wxyz' : 'xyzw';
      sensor = new RO({ sensorId: 'emg-wrist' });
      sensor.addEventListener('reading', () => onReading(sensor.quaternion));
      sensor.addEventListener('error', () => toFallback());   // NotAllowedError / NotReadableError
      toTwist('real');
      return true;
    } catch { return false; }
  }
  let polls = 0;
  (function detect() {
    if (mode !== 'pending') return;
    if (setupSensor()) return;
    if (++polls >= 8) { toFallback(); return; }          // the marker arrives a few hundred ms after load
    setTimeout(detect, 200);
  })();

  // ---------------------------------------------------------------- test hook (simulated wrist)
  const sim = {
    enable() { try { sensor && sensor.stop(); } catch { /* */ } sensor = null; order = 'xyzw'; toTwist('sim'); return true; },
    fallback() { toFallback(); return true; },
    pinchStart() { pinchStart(); for (let i = 0; i <= DISCARD; i++) onReading([0, 0, 0, 1]); return true; },
    roll(deg) { const h = (deg * Math.PI / 180) / 2; onReading([0, Math.sin(h), 0, Math.cos(h)]); return d.sel; },
    pinchEnd() { pinchEnd(); return true; },
    hold(deg, ms = 400) { return new Promise((ok) => { sim.pinchStart(); sim.roll(deg); setTimeout(() => { sim.pinchEnd(); ok(d.expr); }, ms); }); },
  };
  if (root.ownerDocument.defaultView) root.ownerDocument.defaultView.__calcSim = sim;

  // ---------------------------------------------------------------- start
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (pinch) { pinch = null; d.pinch = '0'; try { sensor && sensor.stop(); } catch { /* */ } } snap = null; sel = 0; if (raf) cancelAnimationFrame(raf); raf = 0; draw(); renderArch(); d.animating = 'false'; }
  });
  try { new ResizeObserver(layout).observe(root); } catch { addEventListener('resize', layout); }
  d.mode = 'pending'; d.pinch = '0'; d.animating = 'false'; d.sel = '0'; d.last = '';
  layout();
  renderDisplay();
  renderArch();
  $('calc-eq').focus({ preventScroll: true });
  return { root, sim };
}

// ------------------------------------------------------------------ standalone
const appRoot = document.querySelector(`[data-app="${APP}"]`);
if (appRoot && !appRoot.dataset.mounted) {
  appRoot.dataset.mounted = 'true';
  mount(appRoot);
  try {
    if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
  } catch { /* unavailable */ }
}
