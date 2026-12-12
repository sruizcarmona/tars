#!/usr/bin/env python3
"""sagrera-run — GPX -> route.json converter.

Produces the compact route file the web app reads:

  {
    "name": "...", "placeholder": false,
    "lapMeters": 5000, "laps": 2, "totalMeters": 10000,
    "spectator": {"lat":..,"lng":..},
    "passMeters": [1000, 2800, 4000],   # distance along ONE lap where the route
                                        # comes back next to the spectator
    "points": [[lat,lng], ...],
    "cum": [0.0, 12.4, ...]             # cumulative metres for each point
  }

Usage
-----
  # real race GPX (single 5 km lap trace)
  python3 tools/gpx2json.py race.gpx -o data/route.json \
      --lap-meters 5000 --laps 2 --spectator 41.4245,2.1860

  # no spectator coords yet? it guesses (start of trace) and the web app
  # lets you tap the exact spot on the map.
  python3 tools/gpx2json.py race.gpx -o data/route.json

  # synthetic clover placeholder (3 passes per lap), for UI work
  python3 tools/gpx2json.py --synthetic -o data/route.json
"""
import argparse
import json
import math
import os
import sys
import xml.etree.ElementTree as ET

R = 6371000.0
GPX_NS = "{http://www.topografix.com/GPX/1/1}"


def hav(a, b):
    la1, lo1 = math.radians(a[0]), math.radians(a[1])
    la2, lo2 = math.radians(b[0]), math.radians(b[1])
    h = (math.sin((la2 - la1) / 2) ** 2
         + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2)
    return 2 * R * math.asin(min(1.0, math.sqrt(h)))


def xy_to_ll(x, y, lat0, lon0):
    return (lat0 + y / 111320.0, lon0 + x / (111320.0 * math.cos(math.radians(lat0))))


def read_gpx(path):
    root = ET.parse(path).getroot()
    pts = []
    for p in root.iter(GPX_NS + "trkpt"):
        pts.append((float(p.get("lat")), float(p.get("lon"))))
        continue
    if not pts:  # fall back to rtept / wpt
        for tag in ("rtept", "wpt"):
            for p in root.iter(GPX_NS + tag):
                pts.append((float(p.get("lat")), float(p.get("lon"))))
            if pts:
                break
    return pts


def cumdist(pts):
    cum = [0.0]
    for i in range(1, len(pts)):
        cum.append(cum[-1] + hav(pts[i - 1], pts[i]))
    return cum


def densify(pts, max_gap=30.0):
    """Insert points so no segment is longer than max_gap metres."""
    out = [pts[0]]
    for i in range(1, len(pts)):
        a, b = pts[i - 1], pts[i]
        d = hav(a, b)
        n = max(1, int(math.ceil(d / max_gap)))
        for k in range(1, n + 1):
            t = k / n
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def trim_to_lap(pts, cum, lap_meters):
    """Keep only the first lap_meters of the trace (drop the trailing remainder)."""
    if cum[-1] <= lap_meters * 1.02:
        return pts, cum, False
    keep = [i for i, c in enumerate(cum) if c <= lap_meters]
    if not keep:
        return pts, cum, False
    last = keep[-1]
    # interpolate the exact lap_meters point
    if last + 1 < len(pts):
        a, b = pts[last], pts[last + 1]
        seg = cum[last + 1] - cum[last]
        t = (lap_meters - cum[last]) / seg if seg else 0
        end = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        pts = pts[:last + 1] + [end]
    else:
        pts = pts[:last + 1]
    return pts, cumdist(pts), True


def detect_passes(pts, cum, spectator, thresh=90.0):
    """Local minima of distance-to-spectator = the moments runners pass us."""
    d = [hav(p, spectator) for p in pts]
    n = len(d)
    hits = []
    for i in range(n):
        left = d[i - 1] if i > 0 else 1e18
        right = d[i + 1] if i < n - 1 else 1e18
        if d[i] <= thresh and d[i] <= left and d[i] <= right:
            hits.append((cum[i], d[i]))
    # merge hits closer than 120 m apart, keep the closest
    merged = []
    for c, dd in hits:
        if merged and c - merged[-1][0] < 120:
            if dd < merged[-1][1]:
                merged[-1] = (c, dd)
            continue
        merged.append((c, dd))
    # handle a wrap-around hit (route passes us at the very start/end of the lap)
    return merged


def snap_pass_to_loop_end(passes, lap_meters):
    """If the lap closes on the spectator, the pass may fall at ~0 / ~lap."""
    out = []
    for c, dd in passes:
        if c < 25:
            c = 0.0
        elif c > lap_meters - 25:
            c = float(lap_meters)
        out.append((c, dd))
    return out


def build_synthetic():
    """Clover around La Sagrera: start 1 km west, three passes at ~1.0/2.8/4.0 km."""
    lat0, lon0 = 41.4245, 2.1860
    wps = []

    def add(x, y):
        wps.append(xy_to_ll(x, y, lat0, lon0))

    def line(x0, y0, x1, y1, n):
        for i in range(1, n + 1):
            t = i / n
            add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)

    def arc(cx, cy, r, a0, a1, n):
        for i in range(1, n + 1):
            a = math.radians(a0 + (a1 - a0) * i / n)
            add(cx + r * math.cos(a), cy + r * math.sin(a))

    add(-1000, 0)
    line(-1000, 0, 0, 0, 100)              # 1000 m  -> pass #1

    r1 = 1800 / (2 * math.pi)              # 1800 m loop north
    arc(0, r1, r1, -90, 270, 180)

    r2 = 1200 / (2 * math.pi)              # 1200 m loop east
    arc(r2, 0, r2, 180, 540, 120)

    line(0, 0, -1000, 0, 100)              # 1000 m  back to start
    return wps, (lat0, lon0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("gpx", nargs="?")
    ap.add_argument("-o", "--out", default="data/route.json")
    ap.add_argument("--lap-meters", type=float, default=5000.0)
    ap.add_argument("--laps", type=int, default=2)
    ap.add_argument("--spectator", help="lat,lng — where you will stand")
    ap.add_argument("--pass-meters",
                    help="explicit pass distances in metres, comma separated "
                         "(e.g. 1000,2800,4000). Skips geometry auto-detection.")
    ap.add_argument("--name", default=None)
    ap.add_argument("--pass-threshold", type=float, default=90.0)
    ap.add_argument("--synthetic", action="store_true")
    args = ap.parse_args()

    placeholder = False
    if args.synthetic:
        pts, (lat0, lon0) = build_synthetic()
        placeholder = True
        name = args.name or "Sagrera Run — synthetic placeholder"
    else:
        if not args.gpx:
            ap.error("give a GPX file or --synthetic")
        pts = read_gpx(args.gpx)
        if len(pts) < 2:
            sys.exit("no track points found in %s" % args.gpx)
        lat0 = sum(p[0] for p in pts) / len(pts)
        lon0 = sum(p[1] for p in pts) / len(pts)
        name = args.name or os.path.splitext(os.path.basename(args.gpx))[0]

    pts = densify(pts, 25.0)
    cum = cumdist(pts)
    trimmed = False
    if not args.synthetic and cum[-1] > args.lap_meters * 1.02:
        pts, cum, trimmed = trim_to_lap(pts, cum, args.lap_meters)
    lap_meters = cum[-1] if args.synthetic else args.lap_meters

    if args.spectator:
        spectator = {"lat": float(args.spectator.split(",")[0]),
                     "lng": float(args.spectator.split(",")[1])}
    else:
        spectator = {"lat": pts[0][0], "lng": pts[0][1]}

    if args.pass_meters:
        pass_meters = [int(round(float(x))) for x in args.pass_meters.split(",") if x.strip()]
        passes = [(pm, min(hav(p, (spectator["lat"], spectator["lng"]))
                           for p in pts)) for pm in pass_meters]
    else:
        passes = detect_passes(pts, cum, (spectator["lat"], spectator["lng"]),
                               args.pass_threshold)
        passes = snap_pass_to_loop_end(passes, lap_meters)
        pass_meters = [round(c) for c, _ in passes]

    data = {
        "name": name,
        "placeholder": placeholder,
        "lapMeters": round(lap_meters, 2),
        "laps": args.laps,
        "totalMeters": round(lap_meters * args.laps, 2),
        "spectator": spectator,
        "passMeters": pass_meters,
        "points": [[round(p[0], 7), round(p[1], 7)] for p in pts],
        "cum": [round(c, 2) for c in cum],
        "meta": {
            "traceMeters": round(cum[-1], 1),
            "trimmedToLap": trimmed,
            "passDistancesFromSpectator": [round(d, 1) for _, d in passes],
        },
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w") as f:
        json.dump(data, f, separators=(",", ":"))

    print("wrote %s" % args.out)
    print("  trace      : %.0f m (%d pts)" % (cum[-1], len(pts)))
    print("  lap        : %.0f m x %d laps = %.0f m"
          % (lap_meters, args.laps, lap_meters * args.laps))
    print("  spectator  : %.5f, %.5f" % (spectator["lat"], spectator["lng"]))
    print("  passes/lap : %s  (closest approach %s m)"
          % (pass_meters, [round(d) for _, d in passes]))


if __name__ == "__main__":
    main()
