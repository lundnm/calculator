// Calculator v8 for Meta Ray-Ban Display (brief r10): a classic calculator,
// rebuilt in light, plus dictated math. Native buttons in a 5-column grid with
// the operators down the left; the browser's spatial navigation moves focus
// and Enter (pinch) presses the focused key.
// Classic handheld math: precedence, parentheses (auto-closed on =), implied
// multiplication, (−) negation, % (÷100), Ans continuation, SYNTAX ERROR.
// DICTATE is a text field: the system composer's committed text (spoken or
// written) is parsed into
// the same keypad expression and evaluated. All motion is one-shot (Web
// Animations / CSS transitions on transform and opacity); nothing runs while
// idle. No sensors, no network, no storage, no microphone API.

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
      while (peek() === '%') { i++; v /= 100; }              // %: the number before it ÷ 100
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

// ------------------------------------------------------------------ spoken math
// Turns what the system composer committed (dictation, handwriting or the
// keyboard) into a keypad expression: the same characters the keys type, so
// the same keypad maths applies. Returns the expression, or null if any word
// isn't understood. How the glasses' dictation writes numbers ("twelve" or
// "12", "%" or "percent") isn't documented, so both are accepted.
const SMALL = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const BIG = { thousand: 1e3, million: 1e6 };
const SPOKEN_OPS = {
  plus: '+', '+': '+', add: '+', added: '+',
  times: '×', x: '×', '×': '×', '*': '×', multiply: '×', multiplied: '×',
  over: '÷', '÷': '÷', '/': '÷', divide: '÷', divided: '÷',
  percent: '%', '%': '%',
  '(': '(', ')': ')',
};
const FILLER = new Set(['what', 'whats', "what's", 'is', 'the', 'please', 'calculate', 'compute', 'equals', 'equal', 'to',
  'by', 'and', 'hey', 'meta', 'so', 'um', 'uh', 'okay', 'ok', 'dollars', 'dollar', 'bucks', '=', '?', '!', ',', ';', ':', '$']);
const PHRASES = [
  [/\bhow much is\b/g, ' '],
  [/\b(?:multiplied|multiply|times) by\b/g, ' times '],
  [/\b(?:divided|divide) by\b/g, ' over '],
  [/\btake away\b|\bsubtract\b|\bless\b/g, ' minus '],
  [/\bper ?cent\b|\bpercentage\b/g, ' percent '],
  [/\b(?:open|left) (?:bracket|parenthesis|parentheses|paren)\b/g, ' ( '],
  [/\b(?:close|closed|right) (?:bracket|parenthesis|parentheses|paren)\b/g, ' ) '],
];
const isLit = (w) => /^(\d+\.?\d*|\.\d+)$/.test(w);

function readNumber(words, i) {
  let total = 0, cur = 0, any = false, last = '';
  for (; i < words.length; i++) {
    const w = words[i], next = words[i + 1];
    if ((w === 'a' || w === 'an') && !any && (next === 'hundred' || next in BIG)) { cur = 1; any = true; last = 'small'; continue; }
    if (isLit(w)) {
      if (any && last !== 'hundred' && last !== 'big') break;
      cur += Number(w); any = true; last = 'lit';
    } else if (w in SMALL) {
      if (any && !['tens', 'hundred', 'big'].includes(last)) break;
      if (last === 'tens' && SMALL[w] >= 10) break;
      cur += SMALL[w]; any = true; last = 'small';
    } else if (w in TENS) {
      if (any && last !== 'hundred' && last !== 'big') break;
      cur += TENS[w]; any = true; last = 'tens';
    } else if (w === 'hundred') {
      if (last === 'hundred' || last === 'dec') break;
      cur = (any ? cur : 1) * 100; any = true; last = 'hundred';
    } else if (w in BIG) {
      if (last === 'big' && cur === 0) break;
      total += (any && cur ? cur : 1) * BIG[w]; cur = 0; any = true; last = 'big';
    } else if (w === 'and' && any && (last === 'hundred' || last === 'big') && next && (isLit(next) || next in SMALL || next in TENS)) {
      continue;
    } else if (w === 'point' && last !== 'dec') {
      let digits = '', j = i + 1;
      for (; j < words.length; j++) {
        if (/^\d+$/.test(words[j])) digits += words[j];
        else if (words[j] in SMALL && SMALL[words[j]] < 10) digits += SMALL[words[j]];
        else break;
      }
      if (!digits) return null;
      cur += Number(`0.${digits}`); any = true; last = 'dec'; i = j - 1;
    } else break;
  }
  return any ? { value: total + cur, next: i } : null;
}

function startsNumber(words, i) {
  const w = words[i], next = words[i + 1];
  if (isLit(w) || w in SMALL || w in TENS || w === 'hundred' || w in BIG) return true;
  if ((w === 'a' || w === 'an') && (next === 'hundred' || next in BIG)) return true;
  return w === 'point' && !!next && (/^\d+$/.test(next) || (next in SMALL && SMALL[next] < 10));
}

export function parseSpoken(text) {
  let s = String(text || '').toLowerCase().replace(/[’‘`]/g, "'");
  s = s.replace(/(\d),(?=\d{3}\b)/g, '$1');            // 1,000
  s = s.replace(/([a-z])-(?=[a-z])/g, '$1 ');           // seventy-five
  s = s.replace(/(\d)\s*x\s*(?=[\d.])/g, '$1 × ');      // 3x4
  s = s.replace(/\.(?!\d)/g, ' ');                      // sentence full stops, not 12.5 or .5
  s = s.replace(/\bwhat'?s\b|\bwhat is\b/g, ' ');
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  s = s.replace(/[–—\-−]/g, ' − ').replace(/([+×*÷/%()=?!,;:$])/g, ' $1 ');
  const words = s.split(/\s+/).filter(Boolean);

  let out = '', last = '';                               // last: num | op | open | close | pct | neg
  const operandBefore = () => last === 'num' || last === 'close' || last === 'pct';
  for (let i = 0; i < words.length;) {
    const w = words[i];
    if (startsNumber(words, i)) {
      const r = readNumber(words, i);
      if (!r || last === 'num') return null;             // "five five", "2 and 3": not a sum we can trust
      const v = Number(r.value.toPrecision(12));
      const str = String(v);
      if (!Number.isFinite(v) || /e/i.test(str)) return null;
      out += str; last = 'num'; i = r.next; continue;
    }
    i++;
    if (w === 'minus' || w === '−') { out += operandBefore() ? '−' : '⁻'; last = operandBefore() ? 'op' : 'neg'; continue; }
    if (w === 'negative') { out += '⁻'; last = 'neg'; continue; }
    if (w === 'of') { if (!operandBefore()) return null; out += '×'; last = 'op'; continue; }
    if (w in SPOKEN_OPS) {
      const k = SPOKEN_OPS[w];
      out += k;
      last = k === '(' ? 'open' : k === ')' ? 'close' : k === '%' ? 'pct' : 'op';
      continue;
    }
    if (FILLER.has(w) || w === 'a' || w === 'an') continue;
    return null;                                         // a word we don't know
  }
  if (!out) return null;
  if (/^[+×÷%]/.test(out)) out = `A${out}`;               // "times 3": carry Ans on, as an operator key does
  return out;
}

// ------------------------------------------------------------------ app
const MISS = "DIDN'T CATCH THAT";
const HINT = 'Speak or write 9 plus 10';
const RESOLVE_MS = 170;      // each answer digit's roll-in; the last starts by 120 ms, so ≤ 290 ms in all
const SWEEP_MS = 320;
const RIPPLE_MS = 360;

export function mount(root) {
  const $ = (id) => root.querySelector(`#${id}`);
  const keys = $('calc-keys'), histEl = $('calc-hist'), exprBox = $('calc-expr'), exprEl = $('calc-expr-text'), ansEl = $('calc-answer');
  const lcd = $('calc-lcd'), sweep = $('calc-sweep'), errEdge = $('calc-lcd-err'), light = $('calc-light'), dictate = $('calc-dictate');
  const d = root.dataset;
  const win = root.ownerDocument.defaultView;
  const reduce = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const moving = () => !reduce.matches && typeof Element.prototype.animate === 'function';

  let src = '';          // the expression being typed
  let shown = null;      // after "=": { src, value } or { src, error }; after a miss: { heard, error, restore }
  let ans = 0;           // Ans, the last answer
  let hist = '';         // one previous calculation, "expr = result"
  let lastDone = null;   // the latest finished calculation, moved to `hist` when a new one starts
  let fx = '';           // a one-shot effect for the next render: 'resolve' | 'error'
  let hinting = false;   // DICTATE has focus: the hint takes the history line (AC-13)

  // ---- effects: all one-shot, transform and opacity only; nothing runs while idle.
  function setAnswer(text, roll) {
    if (!roll || !moving()) { ansEl.textContent = text; return; }
    ansEl.textContent = '';
    const chars = [...text];
    const step = chars.length > 1 ? Math.min(22, 120 / (chars.length - 1)) : 0;
    chars.forEach((ch, i) => {
      const s = root.ownerDocument.createElement('span');
      s.className = 'calc-d';
      s.textContent = ch;
      ansEl.append(s);
      s.animate([{ transform: 'translateY(0.5em) scale(0.9)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: RESOLVE_MS, delay: i * step, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)', fill: 'backwards' });
    });
  }
  function playResolve() {
    if (!moving()) return;
    sweep.animate([
      { transform: 'translateX(-100%) skewX(-14deg)', opacity: 0 },
      { opacity: 1, offset: 0.25 },
      { transform: 'translateX(480%) skewX(-14deg)', opacity: 0 },
    ], { duration: SWEEP_MS, easing: 'cubic-bezier(0.3, 0.6, 0.4, 1)' });
  }
  function playError() {
    if (!moving()) {
      return;
    }
    errEdge.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], { duration: 750, easing: 'ease-out' });
    lcd.animate([
      { transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' },
      { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' },
    ], { duration: 280, easing: 'ease-out' });
  }
  function ripple(key) {
    if (!moving()) return;
    const r = root.ownerDocument.createElement('span');
    r.className = 'calc-ripple';
    key.append(r);
    const a = r.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.28, 1.4)', opacity: 0 }],
      { duration: RIPPLE_MS, easing: 'cubic-bezier(0.15, 0.7, 0.3, 1)' });
    a.onfinish = a.oncancel = () => r.remove();
  }

  // ---- the focus light: glides to the focused control, measured from the real layout.
  function placeLight(el, instant) {
    if (!el || !root.contains(el) || !(el.matches('.calc-key') || el === dictate)) { light.style.opacity = '0'; return; }
    const rr = root.getBoundingClientRect(), er = el.getBoundingClientRect();
    const cx = er.left + er.width / 2 - rr.left, cy = er.top + er.height / 2 - rr.top;
    const w = el.offsetWidth * 1.55, h = el.offsetHeight * 1.75;
    if (instant || !moving()) light.classList.add('is-instant');
    light.style.setProperty('--c', win.getComputedStyle(el).getPropertyValue('--c').trim() || '255 255 255');
    light.style.transform = `translate(${(cx - 50).toFixed(1)}px, ${(cy - 50).toFixed(1)}px) scale(${(w / 100).toFixed(3)}, ${(h / 100).toFixed(3)})`;
    light.style.opacity = '1';
    light.dataset.for = el.dataset.k || el.id;
    d.light = light.dataset.for;
    if (light.classList.contains('is-instant')) { void light.offsetWidth; light.classList.remove('is-instant'); }
  }

  function render() {
    const err = shown && shown.error;
    histEl.textContent = hinting ? HINT : hist;
    histEl.classList.toggle('is-hint', hinting);
    d.hint = hinting ? 'on' : '';
    if (shown && shown.heard) {
      exprEl.textContent = `“${shown.heard}”`;
      exprBox.classList.remove('is-long');
    } else {
      exprEl.textContent = showExpr(shown ? shown.src : src);
      exprBox.classList.toggle('is-long', exprEl.offsetWidth > exprBox.clientWidth);
    }
    ansEl.className = 'calc-answer' + (err ? ' is-err' : '');
    if (err) ansEl.textContent = shown.error;
    else if (shown) {
      let text = formatNumber(shown.value);
      ansEl.textContent = text;
      if (ansEl.scrollWidth > ansEl.clientWidth) ansEl.classList.add('is-s');
      if (ansEl.scrollWidth > ansEl.clientWidth) text = formatNumber(shown.value, true);
      setAnswer(text, fx === 'resolve');
    } else ansEl.textContent = src ? '' : '0';
    if (fx === 'resolve') playResolve();
    if (fx === 'error') playError();
    fx = '';
    d.expr = exprEl.textContent; d.answer = ansEl.textContent; d.error = err || ''; d.hist = hist;
    d.heard = (shown && shown.heard) || '';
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
    if (shown && shown.heard) { ({ src, shown } = shown.restore); }   // a miss changed nothing: pick up where we were
    if (shown && shown.error) {                    // DEL or any key leaves the error, back to the expression
      src = shown.src; shown = null;
      if (k === 'DEL') { src = src.slice(0, -1); return render(); }
    } else if (shown) {                            // after "=": digits start fresh, operators carry Ans
      if (k === 'DEL') { const back = shown.src.slice(0, -1); startNew(false); src = back; return render(); }
      if (k === '=') return render();
      startNew(BIN.includes(k) || k === '%');
    }
    if (k === 'DEL') { src = src.slice(0, -1); return render(); }
    if (k === '=') {
      if (!src) return render();
      const open = (src.match(/\(/g) || []).length - (src.match(/\)/g) || []).length;
      const full = open > 0 ? src + ')'.repeat(open) : src;   // auto-close on =
      const r = evaluate(full, ans);
      if (r.error) { shown = { src, error: r.error }; fx = 'error'; return render(); }
      ans = r.value;
      shown = { src: full, value: r.value };
      lastDone = `${showExpr(full)} = ${formatNumber(r.value)}`;
      fx = 'resolve';
      return render();
    }
    if (src.length >= MAX_LEN) return;
    if (!src && (BIN.includes(k) || k === '%')) src = 'A';   // an operator on an empty line uses Ans
    if (k === '.') {                               // one point per number
      const num = src.match(/[0-9.]*$/)[0];
      if (num.includes('.')) return;
    }
    src += k;
    render();
  }

  // Dictate the math: the composer's committed text, evaluated as if "=" was pressed.
  function hear(text) {
    const heard = String(text).replace(/\s+/g, ' ').trim();
    if (!heard) return;
    if (shown && shown.heard) ({ src, shown } = shown.restore);
    const parsed = parseSpoken(heard);
    const check = parsed && evaluate(parsed + ')'.repeat(Math.max(0, (parsed.match(/\(/g) || []).length - (parsed.match(/\)/g) || []).length)), ans);
    if (!parsed || (check.error && check.error !== DIV0)) {
      shown = { heard, error: MISS, restore: { src, shown } };
      fx = 'error';
      d.dictate = 'miss';
      return render();
    }
    d.dictate = 'ok';
    if (shown) startNew(false);
    src = parsed;
    press('=');
  }

  keys.addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    press(b.dataset.k);
    ripple(b);
    b.classList.add('is-pressed');                 // the brief press-in (also a test hook)
    setTimeout(() => b.classList.remove('is-pressed'), FLASH_MS);
  });

  // The composer commits through input and change. Take it on change; if a
  // runtime only sends input, take it once the text has settled. Either way
  // the field is emptied, so arrow keys leave it straight away (an empty
  // field has no caret to move) and focus stays on DICTATE.
  let dictTimer = 0;
  const takeSpeech = () => {
    clearTimeout(dictTimer);
    const text = dictate.value;
    if (!text) return;
    dictate.value = '';
    hear(text);
  };
  dictate.addEventListener('change', takeSpeech);
  dictate.addEventListener('input', () => { clearTimeout(dictTimer); dictTimer = setTimeout(takeSpeech, 300); });

  let boot = true;                                 // the first placement is instant
  // At a collapsed viewport only a strip of the app is on screen, and spatial
  // navigation searches from what's visible: keep the focused control in view
  // (v7 BUG-3). A no-op at normal sizes, where everything already fits.
  const keepInView = (el) => {
    if (!root.ownerDocument.documentElement.classList.contains('calc-collapsed') || !el || !el.scrollIntoView) return;
    try {
      // The top row (= CLR DEL) and DICTATE: show the readout too, so ↑ always finds DICTATE.
      const idx = [...keys.querySelectorAll('.calc-key')].indexOf(el);
      const topRow = el === dictate || (idx >= 0 && idx < 3);
      if (topRow) win.scrollTo(0, 0);
      else el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch { /* best effort */ }
  };
  // At a 1 px viewport Chromium's spatial navigation can land on the keypad
  // container itself, which isn't a control: hand focus back to the last key.
  let lastCtl = null;
  root.addEventListener('focusin', (e) => {
    if (e.target === keys) { (lastCtl || $('calc-five')).focus({ preventScroll: true }); return; }
    if (e.target.matches('.calc-key') || e.target === dictate) lastCtl = e.target;
    placeLight(e.target, boot); keepInView(e.target);
    if (hinting !== (e.target === dictate)) { hinting = e.target === dictate; render(); }
  });
  root.addEventListener('focusout', (e) => {
    if (!root.contains(e.relatedTarget)) light.style.opacity = '0';
    if (e.target === dictate && e.relatedTarget !== dictate && hinting) { hinting = false; render(); }
  });

  try {
    new ResizeObserver(() => { render(); placeLight(root.ownerDocument.activeElement, true); }).observe(root);
  } catch { /* render on input only */ }
  render();
  $('calc-five').focus({ preventScroll: true });
  if (root.ownerDocument.activeElement !== $('calc-five')) placeLight($('calc-five'), true);
  keepInView($('calc-five'));
  boot = false;
  return { root, press, hear };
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
  const collapsed = h < w * 0.6;
  de.classList.toggle('calc-collapsed', collapsed); // let the root scroll so spatial navigation still works (v7 BUG-3)
  if (collapsed) h = w;                            // collapsed or unknown height: assume the square display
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
