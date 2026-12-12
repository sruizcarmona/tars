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

## Files

| file | purpose |
|---|---|
| `index.html` / `app.js` / `style.css` | the app (vanilla JS + Leaflet from CDN) |
| `data/route.json` | route geometry + cumulative metres + your spot |
| `tools/gpx2json.py` | converts a race GPX → `data/route.json` |

## Swap in the real route

```bash
cd sagrera-run
python3 tools/gpx2json.py /path/to/race.gpx \
    -o data/route.json \
    --lap-meters 5000 --laps 2 \
    --spectator 41.42450,2.18600        # ← where you'll stand
```

Don't know your exact coordinates? Skip `--spectator`, open the app, hit
**⚙️ → 📍 Tap map to set my spot** and tap the map. The pass distances are
re-detected from geometry live, and **copy config JSON** gives you the block to
paste back into this README/roadmap.

Then commit + push — Pages picks it up in ~30 s.

### If the GPX is the full 10 km (both laps)
`gpx2json.py` trims it to the first lap automatically and reports
`trimmedToLap: true` in the JSON. If it *isn't* trimmed, the pass detector
finds 6 passes instead of 3 and the countdown will be wrong — check the printed
`passes/lap` line.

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
