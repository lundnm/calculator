// Calculator for Meta Ray-Ban Display (brief r6.1: the twist arch, v3).
//
// Arch, left to right: 4 3 2 1 0 ⌫ HOME . 5 6 7 8 9 (steps -6..+6, HOME = 0).
// - Pinch and hold: the selector starts at HOME; wrist roll (Neural Band
//   RelativeOrientationSensor 'emg-wrist', started ONCE while visible and
//   stopped only when hidden; roll about the forearm axis +Y, offset from the
//   live reading at pinch start) moves it one step per 15°, clamped at ±6. An elastic band
//   stretches from HOME to the selection. Release enters the item (nothing at
//   HOME) and the selector snaps straight back to HOME (no overshoot: owner,
//   Gate A). The last entered item keeps a mark.
// - A quick pinch tap (< 300 ms, no roll step) presses the focused operator.
//   Swipes move focus among the operators (native spatial navigation).
// - Swipes reach the arch in every mode through the HOME button (up onto it,
//   left/right step, tap enters, down returns). No twist (no sensor, denied,
//   silent): "TWIST UNAVAILABLE" once; NotReadableError retries with backoff.
// - A temporary debug line (AC-13) shows sensor state, readings/s, roll, keys.
// - Draws only during a pinch or the snap; no network, no storage.
//
// Test hook (the twin can't twist): window.__calcSim, see BUILD_NOTES.md.

const APP = 'calculator';
const ITEMS = { '-6': '4', '-5': '3', '-4': '2', '-3': '1', '-2': '0', '-1': '⌫', '0': '', '1': '.', '2': '5', '3': '6', '4': '7', '5': '8', '6': '9' };
const STEP_DEG = 15, MAX_STEP = 6;  // Q4/Q4b: ~15° of turn per arch item
const MAX_DEG = STEP_DEG * MAX_STEP; // the dial's accumulator is clamped here (no wind-up past the ends)
const SMOOTH = 0.4;                // low-pass per reading (~40 ms time constant at ~50 readings/s)
const HYST_DEG = 4.5;              // hysteresis: cross a boundary by this much before the item changes
const SPIKE_DEG = 30;              // a single reading jumping more than this (or 600°/s) is a spike
const SPIKE_DPS = 600;
const REANCHOR_DEG = 10;           // two consecutive "spikes" that agree = a real jump: re-anchor, add nothing
const RELEASE_MS = 150;            // AC-3: a keyup followed by a keydown within this is the same pinch
const TAP_MS = 300;
const DISCARD = 10;               // first readings after start() are unreliable (fusion + wrist mirror settle)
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
  const answerEl = $('calc-answer'), exprEl = $('calc-expr'), noteEl = $('calc-note'), dbg1 = $('calc-debug1'), dbg2 = $('calc-debug2');
  const bctx = band.getContext('2d');
  const d = root.dataset;

  // ---------------------------------------------------------------- state
  let tokens = [];            // e.g. ['12.5', '×', '4']
  let result = null;          // after "=": { value } or { error }
  let mode = 'pending';       // 'twist' | 'swipe' (fallback) | 'pending'
  let sel = 0;                // highlighted step, -6..6
  let lastStep = null;        // last entered step (the mark)
  let pinch = null;           // { t0, ref, maxStep, gotReading, swipeSel }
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
      items[k].classList.toggle('is-sel', k === sel && (pinch !== null || document.activeElement === homeBtn));
      items[k].classList.toggle('is-last', k === lastStep);
    }
    d.sel = String(sel); d.last = lastStep === null ? '' : ITEMS[lastStep];
  }
  function draw() {
    if (!geom) return;
    bctx.clearRect(0, 0, band.width, band.height);
    let s = null;
    if (snap) { const p = Math.min(1, (performance.now() - snap.t0) / SNAP_MS); s = snap.from * (1 - (1 - (1 - p) ** 3)); }   // ease-out, no overshoot
    else if (pinch) s = pinch.pos;                    // glides with the smoothed dial, not per step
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
    bctx.fillStyle = '#fff1e8';                       // the selector at the band's tip
    bctx.fillRect(Math.round(bx) - 2, Math.round(by) - 2, 5, 5);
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

  function springBack(fromPos) {
    const from = fromPos ?? sel;
    sel = 0;
    if (from !== 0) { snap = { from, t0: performance.now() }; d.animating = 'true'; if (!raf) raf = requestAnimationFrame(loop); }
    renderArch();
  }

  // ---------------------------------------------------------------- AC-13 debug line (temporary, removed before Gate C)
  // Shows: sensor state, readings/s, live roll (deg), and Enter keydown/keyup
  // arrival with the ms between them, so the device test tells us whether a
  // held pinch reaches the page and whether the band streams.
  let sensorState = 'none';   // none | pending | settling | on | quiet | retry N | denied | error | hidden | sim
  let rateCount = 0, rateT0 = performance.now(), rate = 0, liveRoll = null;
  let keyLog = [], keyT = 0, dbgT = 0;
  function logKey(k) {                                 // last 4 Enter events with ms since the previous one
    const now = performance.now();
    keyLog.push(`${k}${keyT ? Math.min(9999, Math.round(now - keyT)) : 0}`);
    keyT = now;
    if (keyLog.length > 4) keyLog.shift();
    renderDebug(true);
  }
  function renderDebug(force) {
    const now = performance.now();
    if (!force && now - dbgT < 250) return;           // at most 4 updates/s
    dbgT = now;
    const r = liveRoll === null ? '--' : `${liveRoll >= 0 ? '+' : ''}${Math.round(liveRoll)}`;
    const keys = keyLog.length ? keyLog.join(' ') : 'KEY -';
    dbg1.textContent = `${sensorState.toUpperCase()} ${rate}/S R${r}${pinch && pinch.spikes ? ` SP${pinch.spikes}` : ''}`;   // "ON 50/S R+12"
    dbg2.textContent = `${keys} >${why}`;             // "D0 U420 D60 U900 >REL 8"
    d.sensor = sensorState; d.rate = String(rate); d.keys = keys; d.why = why;
  }
  function setState(st) { sensorState = st; renderDebug(true); }

  // ---------------------------------------------------------------- wrist stream (AC-7)
  // ONE sensor, start()ed once when visible, stop()ped only when hidden.
  // The stream is always alive while visible (so the band streams
  // continuously), but roll only matters while a pinch is held.
  let settle = 0;             // readings left to discard after start()
  let latest = null;          // { angle, t } from the live stream (settled readings only)
  let gotAny = false;         // any settled reading since the last start()
  let retries = 0, retryTimer = 0;
  function onReading(rawQ) {
    rateCount++;
    const now = performance.now();
    if (now - rateT0 >= 1000) { rate = Math.round(rateCount * 1000 / (now - rateT0)); rateCount = 0; rateT0 = now; }
    if (settle > 0) { settle--; if (sensorState !== 'sim') setState('settle'); return; }   // fusion / wrist mirror settling
    const q = toW3C(rawQ, order);
    if (!q) return;
    const angle = twistAngle(q);
    latest = { angle, t: now };
    if (!gotAny) {
      gotAny = true; retries = 0;
      clearTimeout(silenceTimer);
      if (readingSource === 'real') { setState('on'); if (mode === 'swipe' && !denied) toTwist('real'); }
    }
    if (readingSource === 'real' && sensorState !== 'on') sensorState = 'on';
    armSilence();
    if (pinch) {
      pinch.gotReading = true;
      dial(angle, now);
    } else {
      liveRoll = wrapAngle(angle) * 180 / Math.PI;    // shown for diagnosis only; moves nothing (AC-2)
    }
    renderDebug();
  }
  // Silence backstop: longer than the platform's ~5 s NotReadableError.
  // Silent from start() -> no stream -> fallback + retry. Silent later while
  // idle is only shown as QUIET (the band may have dropped to pinch-only).
  function armSilence() {
    clearTimeout(silenceTimer);
    if (readingSource !== 'real' || document.hidden) return;
    silenceTimer = setTimeout(() => {
      if (!gotAny) { setState('quiet'); toFallback(); scheduleRetry(); }
      else { setState('quiet'); }
    }, SILENCE_MS);
  }
  let denied = false;
  function startSensor() {
    if (!sensor || document.hidden || denied) return;
    clearTimeout(retryTimer);
    settle = DISCARD; latest = null; gotAny = false;
    try { sensor.start(); setState('pending'); armSilence(); }
    catch { setState('error'); toFallback(); scheduleRetry(); }
  }
  function stopSensor() {
    clearTimeout(silenceTimer); clearTimeout(retryTimer);
    try { sensor && sensor.stop(); } catch { /* already stopped */ }
  }
  function scheduleRetry() {                           // NotReadableError: retry with backoff (1, 2, 4, 8, 16, 30 s)
    if (denied || !sensor || document.hidden) return;
    clearTimeout(retryTimer);
    const wait = Math.min(30000, 1000 * 2 ** retries++);
    setState(`retry ${retries}`);
    retryTimer = setTimeout(() => { stopSensor(); startSensor(); }, wait);
  }

  // ---------------------------------------------------------------- the dial (AC-2, r6.2)
  // Relative and accumulating: each accepted reading adds its delta to an
  // accumulator clamped at ±MAX_DEG, so over-turning past an end costs
  // nothing to undo. A single-reading spike is dropped; the accumulator is
  // low-passed; the item changes only past a boundary plus HYST_DEG.
  function dial(angle, now) {
    const p = pinch;
    if (p.prev === null) { p.prev = angle; p.prevT = now; liveRoll = 0; renderDebug(); return; }
    const delta = wrapAngle(angle - p.prev) * 180 / Math.PI;
    const dt = Math.max(0, now - p.prevT) / 1000;
    if (Math.abs(delta) > Math.max(SPIKE_DEG, SPIKE_DPS * dt)) {
      // Spike. If the previous reading was a spike too and this one agrees with
      // it, the stream really jumped (a gap): re-anchor there, add nothing.
      if (p.spike !== null && Math.abs(wrapAngle(angle - p.spike) * 180 / Math.PI) < REANCHOR_DEG) { p.prev = angle; p.prevT = now; p.spike = null; }
      else p.spike = angle;
      p.spikes++;
      renderDebug();
      return;
    }
    p.spike = null; p.prev = angle; p.prevT = now;
    p.acc = Math.max(-MAX_DEG, Math.min(MAX_DEG, p.acc + delta));
    p.smooth += SMOOTH * (p.acc - p.smooth);
    p.pos = p.smooth / STEP_DEG;
    liveRoll = p.smooth; d.roll = p.smooth.toFixed(1);
    // Hysteresis: leave item `sel` only once past its boundary by HYST_DEG.
    let step = sel;
    while (step < MAX_STEP && p.smooth > (step + 0.5) * STEP_DEG + HYST_DEG) step++;
    while (step > -MAX_STEP && p.smooth < (step - 0.5) * STEP_DEG - HYST_DEG) step--;
    if (step !== sel) { sel = step; p.maxStep = Math.max(p.maxStep, Math.abs(step)); renderArch(); }
    draw();
    renderDebug();
  }

  // ---------------------------------------------------------------- pinch = Enter held (twist mode)
  function pinchStart() {
    if (mode !== 'twist' || pinch) return;
    if (snap) { snap = null; }
    // Start from the live stream (no per-pinch discard). If the latest
    // reading is stale, the first reading during the pinch is the start.
    const now = performance.now();
    const fresh = latest && now - latest.t < 300;
    pinch = { t0: now, upT: 0, prev: fresh ? latest.angle : null, prevT: now, acc: 0, smooth: 0, pos: 0, spike: null, spikes: 0,
      maxStep: 0, gotReading: false, swipeSel: document.activeElement === homeBtn ? sel : 0 };
    sel = 0; liveRoll = fresh ? 0 : liveRoll;
    d.pinch = '1';
    renderArch(); draw();
  }
  // The pinch truly ended. Only this enters (never a timer on the hold, never
  // the selector stopping). `upT` is when the (final) keyup arrived.
  function pinchEnd() {
    if (!pinch) return;
    clearTimeout(releaseTimer); releaseTimer = 0;
    const p = pinch;
    pinch = null;
    d.pinch = '0'; d.releasing = '0';
    const dur = (p.upT || performance.now()) - p.t0;
    if (dur < TAP_MS && p.maxStep === 0) {             // AC-3: a tap presses the focused key, never a twist entry
      sel = 0;
      const f = document.activeElement;
      if (f === homeBtn) { sel = p.swipeSel; why = sel !== 0 ? `TAP ${ITEMS[sel]}` : 'TAP HOME'; if (sel !== 0) enter(sel); springBack(); renderDebug(true); return; }   // AC-4: swipe path on the arch
      renderArch(); draw();
      if (f && f.dataset && f.dataset.op && ops.contains(f)) { why = `TAP ${f.dataset.op}`; pressOp(f.dataset.op); }
      renderDebug(true);
      return;
    }
    if (readingSource === 'real' && !p.gotReading && dur >= 400 && ++strikes >= 3) { setState('quiet'); toFallback(); }
    if (p.gotReading) strikes = 0;
    why = sel !== 0 ? `REL ${ITEMS[sel]}` : 'REL HOME';
    if (sel !== 0) { entries++; enter(sel); }
    d.entries = String(entries);
    springBack(p.pos || sel);
    renderDebug(true);
  }
  // Keys (AC-3). keydown starts a pinch; e.repeat and duplicate keydowns
  // during a pinch are ignored. keyup only arms a short release window: a
  // keydown inside RELEASE_MS continues the same pinch; otherwise the pinch
  // ends when the window closes. A keyup with no pinch does nothing.
  let releaseTimer = 0, why = '-', entries = 0;
  const isEnter = (e) => e.key === 'Enter' || e.code === 'NumpadEnter';
  function keyDown(repeat) {
    if (repeat) return;
    if (pinch && releaseTimer) { clearTimeout(releaseTimer); releaseTimer = 0; pinch.upT = 0; d.releasing = '0'; pinch.rejoins = (pinch.rejoins || 0) + 1; return; }   // same pinch
    pinchStart();
  }
  function keyUp() {
    if (!pinch) return;
    pinch.upT = performance.now();
    clearTimeout(releaseTimer);
    d.releasing = '1';
    releaseTimer = setTimeout(pinchEnd, RELEASE_MS);
  }
  root.ownerDocument.addEventListener('keydown', (e) => {
    if (!isEnter(e)) return;
    logKey(e.repeat ? 'R' : 'D');
    if (mode !== 'twist' || !root.contains(document.activeElement) && document.activeElement !== document.body) return;
    e.preventDefault();                                // pressed on release, only if it was a tap
    keyDown(e.repeat);
  });
  root.ownerDocument.addEventListener('keyup', (e) => {
    if (!isEnter(e)) return;
    logKey('U');
    if (mode !== 'twist') return;
    e.preventDefault();
    keyUp();
  });
  addEventListener('blur', () => { if (pinch) { clearTimeout(releaseTimer); releaseTimer = 0; pinch = null; d.pinch = '0'; d.releasing = '0'; sel = 0; why = 'BLUR'; renderArch(); draw(); renderDebug(true); } });

  // ---------------------------------------------------------------- the arch by swipes (AC-4, AC-6): every mode
  function toFallback() {
    if (pinch) { pinch = null; d.pinch = '0'; sel = 0; draw(); }
    if (mode === 'swipe') return;
    mode = 'swipe';
    d.mode = 'swipe';
    if (!noted) { noteEl.textContent = 'TWIST UNAVAILABLE'; noted = true; }
    renderArch();
  }
  let noted = false;
  homeBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (pinch) { e.preventDefault(); return; }
      e.preventDefault();
      sel = Math.max(-MAX_STEP, Math.min(MAX_STEP, sel + (e.key === 'ArrowRight' ? 1 : -1)));
      renderArch(); draw();
    }
  });
  homeBtn.addEventListener('click', () => { if (mode === 'twist') return; if (sel !== 0) enter(sel); springBack(); });
  homeBtn.addEventListener('blur', () => { if (!pinch) { sel = 0; renderArch(); draw(); } });
  homeBtn.addEventListener('focus', () => renderArch());

  function toTwist(source) {
    mode = 'twist'; readingSource = source; d.mode = source === 'sim' ? 'sim' : 'twist';
    noteEl.textContent = '';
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
      sensor.addEventListener('error', (e) => {
        const name = e && e.error && e.error.name;
        toFallback();
        if (name === 'NotAllowedError') { denied = true; stopSensor(); setState('denied'); }
        else { setState('error'); scheduleRetry(); }   // NotReadableError: band not worn / cannot start
      });
      toTwist('real');
      startSensor();                                   // the one start() (AC-7)
      return true;
    } catch { return false; }
  }
  let polls = 0;
  setState('pending');
  (function detect() {
    if (mode !== 'pending') return;
    if (setupSensor()) return;
    if (++polls >= 8) { setState('none'); toFallback(); return; }   // the marker arrives a few hundred ms after load
    setTimeout(detect, 200);
  })();

  // ---------------------------------------------------------------- test hook (simulated wrist)
  const q0 = (deg) => { const h = (deg * Math.PI / 180) / 2; return [0, Math.sin(h), 0, Math.cos(h)]; };
  // Readings are fed through the real onReading path. roll() glides there in
  // 3° readings (a real turn), then holds still so the low-pass settles.
  let simDeg = 0;
  const feed = (deg) => { simDeg = deg; onReading(q0(deg)); };
  const sim = {
    // Simulates the one start(): settling readings (garbage, discarded) then a live stream at 0°.
    enable() { stopSensor(); sensor = null; order = 'xyzw'; toTwist('sim'); sensorState = 'sim'; settle = DISCARD; gotAny = false; for (let i = 0; i < DISCARD; i++) onReading(q0(170)); feed(0); renderDebug(true); return true; },
    fallback() { toFallback(); return true; },
    // A live reading with no pinch (moves nothing), e.g. to test AC-2's "roll without a pinch".
    stream(deg) { feed(deg); return d.sel; },
    // Pinch at the wrist's current angle 0° (re-zeroes the sim wrist).
    pinchStart() { feed(0); keyDown(false); return true; },
    // Turn the wrist smoothly to `deg` (absolute sim wrist angle), then hold still.
    roll(deg) {
      const n = Math.max(1, Math.ceil(Math.abs(deg - simDeg) / 3)), from = simDeg;
      for (let i = 1; i <= n; i++) feed(from + ((deg - from) * i) / n);
      for (let i = 0; i < 12; i++) feed(deg);
      return d.sel;
    },
    // One raw reading, no glide and no settling (noise and spike checks).
    raw(deg) { onReading(q0(deg)); return d.sel; },
    // Key events through the real key logic: down() = Enter keydown, up() = keyup (arms the release window).
    down() { logKey('D'); if (!pinch) feed(0); keyDown(false); return d.pinch; },   // a new pinch re-zeroes the sim wrist; a rejoin keeps it
    up() { logKey('U'); keyUp(); return d.releasing; },
    // Immediate true end of the pinch (as if the release window had closed).
    pinchEnd() { if (pinch && !pinch.upT) pinch.upT = performance.now(); pinchEnd(); return true; },
    hold(deg, ms = 400) { return new Promise((ok) => { sim.pinchStart(); sim.roll(deg); setTimeout(() => { sim.pinchEnd(); ok(d.expr); }, ms); }); },
    state() { return { mode, sensor: sensorState, rate, roll: liveRoll, keys: keyLog.join(' '), why, entries, pinch: !!pinch, releasing: !!releaseTimer, sel, pos: pinch ? pinch.pos : 0 }; },
  };
  if (root.ownerDocument.defaultView) root.ownerDocument.defaultView.__calcSim = sim;

  // ---------------------------------------------------------------- start
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (pinch) { clearTimeout(releaseTimer); releaseTimer = 0; pinch = null; d.pinch = '0'; d.releasing = '0'; }
      if (sensor) { stopSensor(); setState('hidden'); }   // the only stop() (AC-7, battery)
      snap = null; sel = 0; if (raf) cancelAnimationFrame(raf); raf = 0; draw(); renderArch(); d.animating = 'false';
    } else if (sensor && !denied) { retries = 0; startSensor(); }   // restart on visible
  });
  try { new ResizeObserver(layout).observe(root); } catch { addEventListener('resize', layout); }
  d.mode = mode === 'twist' && readingSource === 'sim' ? 'sim' : mode; d.pinch = '0'; d.animating = 'false'; d.sel = '0'; d.last = '';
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
