# La Mitja — Sub 1:24

Half marathon training tracker for **La Mitja de Granollers, 24 January 2027 (10:30 start)**.
Target **1:24:24** (sub 4:00/km flat-equivalent). B-goal ~1:27.

Live: **https://www.ruizsergio.com/tars/mitja-sub84/**

## Files

- `index.html` — shell (Tailwind CDN, React 18 UMD, Babel-standalone).
- `app.jsx` — the whole app: countdown, session list with per-session checkboxes, result logging with pace delta, course card, race strategy, race-day block, nutrition, export/import.
- `training_plan.json` — the plan data, fetched at runtime.
- `plan.html` — printable static version.

Progress is saved in the browser's LocalStorage under `mitjaSub84.*` keys. Nothing is uploaded. Use **Export / Import** to move progress between devices.

## The course

180 m of climb, net zero. Climbs 11 km to La Garriga, four short ramps, then downhill home.
It runs ~1:40 slower than flat, so sub-4:00/km here equals flat 3:53/km.

Three gears: **4:12** up (km 0–11.3), **3:54** rolling (km 11.3–16.7), **3:36** down (km 16.7–21.1).
