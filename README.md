# Calculator

Your TI-84, rebuilt in light, for **Meta Ray-Ban Display** glasses. Swipe to a key and pinch to press it, or select **SAY** and just say the math.

**Launch URL:** https://lundnm.github.io/calculator/

## Layout

```
 ┌──────────────────────────────┐
 │       12.5 × 4 = 50  [SAY]   │  ← previous calculation, and SAY
 │ 2 + 3 × 4                    │  ← what you're typing
 │                           14 │  ← the answer
 └──────────────────────────────┘
 [CLR][DEL][ ( ][ ) ][ ÷ ]
 [ 7 ][ 8 ][ 9 ][(−)][ × ]
 [ 4 ][ 5 ][ 6 ][ % ][ − ]
 [ 1 ][ 2 ][ 3 ][ . ][ + ]
 [     0     ][    =    ]
```

It's an inverted TI-84 drawn in light: each key is a glowing glass edge (white numbers, blue operators and =, yellow CLR and DEL), and the readout is a grey-green glass LCD with HUD corners. A soft light glides to whichever key you're on, presses ripple, and answers roll into place with one sweep of light. Then everything is still.

## How to use it

| Input | What it does |
|---|---|
| Swipe ↑ ↓ ← → | Move to the neighbouring key (focus starts on 5) |
| Pinch | Press the focused key |
| Swipe ↑ from the top row, then pinch **SAY** | Speak (or write) the math, e.g. "15 percent of 80" or "84 divided by 3". It's worked out at once, as if you pressed = |
| Back | Leave the app |

## Math, the TI-84 way

- Normal precedence: 2 + 3 × 4 = 14. Parentheses work, and any left open close themselves on =.
- Implied multiplication: 2(3 + 1) = 8.
- **(−)** is the negative sign, separate from the − key: (−)5 × 2 = −10.
- **%** divides the number before it by 100: 200 × 10 % = 20.
- After =, typing a digit starts fresh, and typing an operator carries the answer on as `Ans`.
- A malformed expression shows SYNTAX ERROR. DEL or CLR gets you out. Dividing by 0 shows "CAN'T DIVIDE BY 0".
- Big numbers get separators, and switch to `E` notation when they're too long to fit.

## Say the math

SAY opens the glasses' text composer. Whatever it hands back is read as keypad maths: digits or number words (zero to ninety-nine, hundred, thousand, million, "point five"), plus / minus / times / x / divided by / over / percent / of / negative, and open or close bracket. Words like "what's" and "equals" are ignored. "15 percent of 80" is 12, "a hundred divided by 8" is 12.5. If it can't be read, the readout shows what was heard and "DIDN'T CATCH THAT", and nothing else changes.

## Data and battery

Nothing is stored and nothing is sent anywhere. No sensors or microphone API are used (speech comes only through the system composer), and nothing animates while you're idle. A service worker caches the app for offline use.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js` | The app: keypad, readout, math |
| `sw.js` | Service worker for offline use |
| `icon.svg`, `icon.png`, `favicon.png` | Icons |
| `.well-known/meta-wearables-manifest.json` | Web App manifest for the glasses |
| `.nojekyll` | Keeps GitHub Pages from dropping `.well-known/` |

Plain HTML, CSS and JS with no build step, rendered on a 600×600 additive display, where black is see-through.

The earlier twist-dial version (pinch and turn your wrist along an arch of digits) lives on the `twist` branch.
