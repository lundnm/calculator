// Calculator for Meta Ray-Ban Display (brief r7.1): a swipe-and-select
// TI-84-style keypad. Native buttons in a 5-column grid; the browser's
// spatial navigation moves focus and Enter (pinch) presses the focused key.
// TI-84 math: precedence, parentheses (auto-closed on =), implied
// multiplication, (−) negation, % (÷100), Ans continuation, SYNTAX ERROR.
// No sensors, no network, no storage.

const APP = 'calculator';
const BIN = '+−×÷';
const MAX_LEN = 48;
const FLASH_MS = 140;

// ------------------------------------------------------------------ math
// Expression characters: 0-9 . + − × ÷ ( ) ⁻ (negation) % and A (Ans).
class CalcError extends Error {}
const SYNTAX = 'SYNTAX ERROR', DIV0 = "CAN'T DIVIDE BY 0", OVERFLOW = 'OVERFLOW';

function tokenize(src, ans) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const c = src[i];
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const lit = src.slice(i, j);
      if ((lit.match(/\./g) || []).length > 1 || lit === '.') throw new CalcError(SYNTAX);
      out.push({ t: 'n', v: Number(lit) });
      i = j;
    } else if (c === 'A') { out.push({ t: 'n', v: ans }); i++; }
    else { out.push({ t: c }); i++; }
  }
  return out;
}

export function evaluate(src, ans = 0) {
  try {
    const tk = tokenize(src, ans);
    if (!tk.length) throw new CalcError(SYNTAX);
    let i = 0;
    const peek = () => tk[i] && tk[i].t;
    const startsFactor = (t) => t === 'n' || t === '(' || t === '⁻';
    function expr() {
      let v = term();
      while (peek() === '+' || peek() === '−') { const op = tk[i++].t; const r = term(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    function term() {
      let v = factor();
      for (;;) {
        const t = peek();
        if (t === '×' || t === '÷') {
          i++;
          const r = factor();
          if (t === '÷' && r === 0) throw new CalcError(DIV0);
          v = t === '×' ? v * r : v / r;
        } else if (startsFactor(t)) { v *= factor(); }      // implied multiplication: 2(3+1), (2)(3), 2⁻3
        else return v;
      }
    }
    function factor() {
      if (peek() === '⁻') { i++; return -factor(); }
      let v = primary();
      while (peek() === '%') { i++; v /= 100; }              // TI-84 %: the number before it ÷ 100
      return v;
    }
    function primary() {
      const t = tk[i];
      if (!t) throw new CalcError(SYNTAX);
      if (t.t === 'n') { i++; return t.v; }
      if (t.t === '(') {
        i++;
        const v = expr();
        if (peek() === ')') i++;
        else if (i < tk.length) throw new CalcError(SYNTAX); // unclosed is fine only at the end (auto-close)
        return v;
      }
      throw new CalcError(SYNTAX);
    }
    const v = expr();
    if (i < tk.length) throw new CalcError(SYNTAX);
    if (!Number.isFinite(v)) throw new CalcError(OVERFLOW);
    return { value: Number(v.toPrecision(12)) || 0 };        // drop float noise (0.1 + 0.2), and −0
  } catch (e) {
    if (e instanceof CalcError) return { error: e.message };
    return { error: SYNTAX };
  }
}

const MINUS = '−';
export function formatNumber(x, sci = false) {
  if (!Number.isFinite(x)) return OVERFLOW;
  if (x === 0) return '0';
  const a = Math.abs(x), sign = x < 0 ? MINUS : '';
  if (sci || a >= 1e10 || a < 1e-5) {
    const [m, e] = a.toExponential(9).split('e');
    return `${sign}${m.replace(/\.?0+$/, '')}E${Number(e)}`;
  }
  return sign + a.toLocaleString('en-US', { maximumSignificantDigits: 10 });
}

// For display: spaced binary operators, Ans spelled out, negation kept raised.
export function showExpr(src) {
  return src.replace(/A/g, 'Ans').replace(/[+−×÷]/g, (op) => ` ${op} `).replace(/\s+/g, ' ').trim();
}

// ------------------------------------------------------------------ app
export function mount(root) {
  const $ = (id) => root.querySelector(`#${id}`);
  const keys = $('calc-keys'), histEl = $('calc-hist'), exprBox = $('calc-expr'), exprEl = $('calc-expr-text'), ansEl = $('calc-answer');
  const d = root.dataset;

  let src = '';          // the expression being typed
  let shown = null;      // after "=": { src, value } (or { src, error } on an error)
  let ans = 0;           // TI-84 Ans
  let hist = '';         // one previous calculation, "expr = result"
  let lastDone = null;   // the latest finished calculation, moved to `hist` when a new one starts

  function render() {
    const err = shown && shown.error;
    exprEl.textContent = showExpr(shown ? shown.src : src);
    histEl.textContent = hist;
    ansEl.className = 'calc-answer' + (err ? ' is-err' : '');
    if (err) ansEl.textContent = shown.error;
    else if (shown) {
      ansEl.textContent = formatNumber(shown.value);
      if (ansEl.scrollWidth > ansEl.clientWidth) ansEl.classList.add('is-s');
      if (ansEl.scrollWidth > ansEl.clientWidth) ansEl.textContent = formatNumber(shown.value, true);
    } else ansEl.textContent = src ? '' : '0';
    exprBox.classList.toggle('is-long', exprEl.offsetWidth > exprBox.clientWidth);
    d.expr = exprEl.textContent; d.answer = ansEl.textContent; d.error = err || ''; d.hist = hist;
  }

  // Leaving a finished calculation: it becomes the history line.
  function startNew(withAns) {
    if (lastDone) hist = lastDone;
    lastDone = null;
    src = withAns ? 'A' : '';
    shown = null;
  }

  function press(k) {
    if (k === 'CLR') { src = ''; shown = null; hist = ''; lastDone = null; return render(); }
    if (shown && shown.error) {                    // DEL or any key leaves the error, back to the expression
      src = shown.src; shown = null;
      if (k === 'DEL') { src = src.slice(0, -1); return render(); }
    } else if (shown) {                            // after "=": digits start fresh, operators carry Ans
      if (k === 'DEL') { const back = shown.src.slice(0, -1); startNew(false); src = back; return render(); }
      if (k === '=') return;
      startNew(BIN.includes(k) || k === '%');
    }
    if (k === 'DEL') { src = src.slice(0, -1); return render(); }
    if (k === '=') {
      if (!src) return;
      const open = (src.match(/\(/g) || []).length - (src.match(/\)/g) || []).length;
      const full = open > 0 ? src + ')'.repeat(open) : src;   // auto-close on =
      const r = evaluate(full, ans);
      if (r.error) { shown = { src, error: r.error }; return render(); }
      ans = r.value;
      shown = { src: full, value: r.value };
      lastDone = `${showExpr(full)} = ${formatNumber(r.value)}`;
      return render();
    }
    if (src.length >= MAX_LEN) return;
    if (!src && (BIN.includes(k) || k === '%')) src = 'A';   // TI-84: an operator on an empty line uses Ans
    if (k === '.') {                               // one point per number
      const num = src.match(/[0-9.]*$/)[0];
      if (num.includes('.')) return;
    }
    src += k;
    render();
  }

  keys.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    press(b.dataset.k);
    b.classList.add('is-pressed');                 // the brief press flash
    setTimeout(() => b.classList.remove('is-pressed'), FLASH_MS);
  });

  try { new ResizeObserver(() => render()).observe(root); } catch { /* render on input only */ }
  render();
  $('calc-five').focus({ preventScroll: true });
  return { root, press };
}

// ------------------------------------------------------------------ viewport
// Size the app from the viewport the device actually gives us. On the glasses
// the WebView's layout height can be ~0 (or arrive late), so `100%`, `vh` and
// `vmin` all collapsed and the keypad became a thin line (v5 device bug). Take
// the largest height any API reports; if it's still implausibly short for this
// width, the display is square (600×600), so use the width.
export function fitViewport(doc = document) {
  const w0 = doc.defaultView, de = doc.documentElement, vv = w0.visualViewport;
  const w = Math.max(w0.innerWidth || 0, de.clientWidth || 0, (vv && vv.width) || 0);
  let h = Math.max(w0.innerHeight || 0, de.clientHeight || 0, (vv && vv.height) || 0);
  if (!w) return;
  if (h < w * 0.6) h = w;                          // collapsed or unknown height: assume the square display
  de.style.setProperty('--calc-h', `${Math.round(h)}px`);
  de.style.setProperty('--calc-u', `${(Math.min(w, h) / 100).toFixed(2)}px`);
}

// ------------------------------------------------------------------ standalone
const appRoot = document.querySelector(`[data-app="${APP}"]`);
if (appRoot && !appRoot.dataset.mounted) {
  appRoot.dataset.mounted = 'true';
  fitViewport();
  const refit = () => fitViewport();
  addEventListener('resize', refit);
  addEventListener('load', refit);
  try { visualViewport.addEventListener('resize', refit); } catch { /* not available */ }
  mount(appRoot);
  try {
    if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
  } catch { /* unavailable */ }
}
