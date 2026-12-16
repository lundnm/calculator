# Calculator

A TI-84-style calculator for **Meta Ray-Ban Display** glasses. Swipe to a key, pinch to press it.

**Launch URL:** https://lundnm.github.io/calculator/

## Layout

```
 ┌──────────────────────────────┐
 │        12.5 × 4 = 50         │  ← previous calculation
 │ 2 + 3 × 4                    │  ← what you're typing
 │                           14 │  ← the answer
 └──────────────────────────────┘
 [CLR][DEL][ ( ][ ) ][ ÷ ]
 [ 7 ][ 8 ][ 9 ][(−)][ × ]
 [ 4 ][ 5 ][ 6 ][ % ][ − ]
 [ 1 ][ 2 ][ 3 ][ . ][ + ]
 [     0     ][    =    ]
```

It's an inverted TI-84: glowing outlined keys on the see-through black of the display, blue operators and =, yellow CLR and DEL, and a grey-green LCD-style readout.

## How to use it

| Input | What it does |
|---|---|
| Swipe ↑ ↓ ← → | Move to the neighbouring key (focus starts on 5) |
| Pinch | Press the focused key |
| Back | Leave the app |

## Math, the TI-84 way

- Normal precedence: 2 + 3 × 4 = 14. Parentheses work, and any left open close themselves on =.
- Implied multiplication: 2(3 + 1) = 8.
- **(−)** is the negative sign, separate from the − key: (−)5 × 2 = −10.
- **%** divides the number before it by 100: 200 × 10 % = 20.
- After =, typing a digit starts fresh, and typing an operator carries the answer on as `Ans`.
- A malformed expression shows SYNTAX ERROR. DEL or CLR gets you out. Dividing by 0 shows "CAN'T DIVIDE BY 0".
- Big numbers get separators, and switch to `E` notation when they're too long to fit.

## Data and battery

Nothing is stored and nothing is sent anywhere. No sensors are used, and nothing animates while you're idle. A service worker caches the app for offline use.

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
