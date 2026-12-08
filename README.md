# Calculator

A twist-dial calculator for **Meta Ray-Ban Display** glasses. Pinch, turn your wrist to pull an elastic selector out to a digit, and let go to enter it.

**Launch URL:** https://lundnm.github.io/calculator/

## Layout

```
              ( ○ )            ← blank home circle
          ⌫          .
        0              5
      1                  6
     2       + − ×        7
     3       ÷ = C        8
     4                    9
```

The answer and your expression show at the top.

## How to use it

| Input | What it does |
|---|---|
| Pinch and hold, turn your wrist | The selector stretches from home along the arch, one step per ~15°, up to 6 steps each way |
| Release the pinch | Enters the selected digit, `.` or ⌫, and the selector snaps back to home. Releasing at home enters nothing |
| Swipe | Move between the operator keys |
| Quick tap | Press the focused operator |
| Back | Leave the app |

- Every pinch starts at the home circle, so no digit is more than about a quarter turn away.
- The last digit you entered stays marked on the arch.
- Math chains left to right. ⌫ deletes, C clears, and dividing by 0 shows "CAN'T DIVIDE BY 0".

**No twist?** If the Neural Band's wrist reading isn't available, the app shows "TWIST UNAVAILABLE" and the arch works by swipes: up onto home, left and right to step, tap to enter, down to the operators.

## How the twist works

The app reads the Neural Band's wrist orientation through the W3C Generic Sensor API (`RelativeOrientationSensor` with `sensorId: 'emg-wrist'`), only while a pinch is held. Roll is measured around the forearm axis from the pose at the start of each pinch.

## Data and battery

Nothing is stored and nothing is sent anywhere. Nothing animates while idle: drawing happens only during a pinch and the snap-back. A service worker caches the app for offline use.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js` | The app: arch, elastic selector, wrist input, math |
| `sw.js` | Service worker for offline use |
| `kit/` | Shared 8-bit kit: pixel font and styles |
| `icon.svg`, `icon.png`, `favicon.png` | Icons |
| `.well-known/meta-wearables-manifest.json` | Web App manifest for the glasses |
| `.nojekyll` | Keeps GitHub Pages from dropping `.well-known/` |

Plain HTML, CSS and JS with no build step, rendered on a 600×600 additive display, where black is see-through.
