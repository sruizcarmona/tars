# 🏃 sagrera-run — live spectator tracker

A tiny static web app to watch friends run past a fixed spot on a 2-lap, 5 km
loop. Built for GitHub Pages — **no backend, no build step**.

Live: <https://sruizcarmona.github.io/tars/sagrera-run/>

## What it does

- Draws the race lap + your spectator position on a dark map.
- Auto-detects the **3 moments per lap** where the route comes back past you
  (for this course ≈ 1.0 / 2.8 / 4.0 km, so also 6.0 / 7.8 / 9.0 km).
- Floating **bubble per runner** moving along the route from their pace.
- **Countdown cards** (bottom of screen): time + distance until each runner is
  next to you, sorted by who's coming first. Card flashes when < 45 s out.
- Beep on approach (45 s) and on arrival.
- Optional **4:30 pacer** bubble.

## The real route (wired in)

`data/race-2024.gpx` — *46a Cursa de la Sagrera* (Wikiloc recording of the 2024
edition, 741 pts, 9.997 km). It is the **full 10 km / 2-lap** trace; lap 2 starts
at ~5,050 m, confirming a plain 5 km loop run twice.

```bash
python3 tools/gpx2json.py data/race-2024.gpx -o data/route.json \
    --lap-meters 5000 --laps 2 \
    --pass-meters 1000,2800,4000 \
    --spectator 41.422566,2.191116 \
    --name "46a Cursa de la Sagrera"
python3 tools/make_preview.py           # data/preview-lap.png
```

Measured pass points on lap 1 (from the recorded geometry):

| km | lat, lon |
|---|---|
| 1.0 | 41.422494, 2.191576 |
| 2.8 | 41.422951, 2.190596 |
| 4.0 | 41.422252, 2.191175 |

The three are **~43–96 m apart** — i.e. you watch a ~100 m stretch of street, not
one exact dot. So the app treats `passMeters` as the source of truth (editable in
the ⚙️ panel) and the 📍 pin as a cosmetic label.

## Files

| file | purpose |
|---|---|
| `index.html` / `app.js` / `style.css` | the app (vanilla JS + Leaflet from CDN) |
| `data/route.json` | route geometry + cumulative metres + your spot |
| `data/race-2024.gpx` | source GPS trace (both laps) |
| `data/preview-lap.png` / `.svg` | static lap preview |
| `tools/gpx2json.py` | converts a race GPX → `data/route.json` |
| `tools/make_preview.py` | renders the PNG preview |

## Swap in a different route

```bash
cd sagrera-run
python3 tools/gpx2json.py /path/to/race.gpx \
    -o data/route.json \
    --lap-meters 5000 --laps 2 \
    --pass-meters 1000,2800,4000 \
    --spectator 41.42450,2.18600        # ← where you'll stand
```

Skip `--pass-meters` and the script auto-detects the passes from geometry
(`--spectator` becomes the probe point). Full 10 km traces are trimmed to the
first lap automatically (`trimmedToLap: true`).

## Using it on race day

1. Open the page on your phone. Add to home screen for full-screen.
2. **⚙️ → Gun time** (or leave empty and press **▶︎ Start** at the gun — it uses
   *now*).
3. Done. Cards update ~10×/s; state is kept in `localStorage`, so a page reload
   or a phone lock won't lose the clock.
4. Adjust a runner's pace live if they're clearly off (e.g. Carlos blows up).

**Testing:** set **Fast-forward** to 20× or 60× in the panel to watch the whole
race in a minute before the real thing.

## Known limits / next steps

- **Simulated, not GPS.** Positions come from `pace × elapsed`. If the runners
  carry phones with live tracking (Garmin LiveTrack, Strava Beacon, etc.) we can
  add a real feed: poll a JSON endpoint every ~15 s and use its `distance`
  instead of the pace model. GitHub Pages can't host the endpoint itself.
- Map tiles need mobile data. For a data-dead spot, cache tiles for the loop
  (offline PWA) — not done yet.
- Pace is constant per runner; no uphill/traffic drift.
