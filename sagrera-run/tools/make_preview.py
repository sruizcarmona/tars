#!/usr/bin/env python3
"""Render a PNG preview of the lap + your three pass points (for chat / sanity checks).

  python3 tools/make_preview.py [data/route.json] [data/preview-lap.png]
"""
import json
import math
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

src = sys.argv[1] if len(sys.argv) > 1 else "data/route.json"
out = sys.argv[2] if len(sys.argv) > 2 else "data/preview-lap.png"

d = json.load(open(src))
pts, cum = d["points"], d["cum"]
sp = d["spectator"]
lat0 = sum(p[0] for p in pts) / len(pts)
k = math.cos(math.radians(lat0))
MX = [(p[1] - sp["lng"]) * 111320 * k for p in pts]
MY = [(p[0] - sp["lat"]) * 111320 for p in pts]


def idx_at(dist):
    for i, c in enumerate(cum):
        if c >= dist:
            return i
    return len(cum) - 1


fig, ax = plt.subplots(figsize=(4.6, 10.2), dpi=130)
fig.patch.set_facecolor("#0d1117")
ax.set_facecolor("#0d1117")

ax.plot(MX, MY, "-", color="#1f6feb", lw=7, alpha=0.25, solid_capstyle="round")
ax.plot(MX, MY, "-", color="#58a6ff", lw=2.4, solid_capstyle="round")

ax.plot(MX[0], MY[0], "o", color="#3fb950", ms=9, mec="#0d1117", mew=2)
ax.annotate("START / FINISH", (MX[0], MY[0]), xytext=(10, 6),
            textcoords="offset points", color="#3fb950", fontsize=10, fontweight="bold")

for m in d["passMeters"]:
    i = idx_at(m)
    ax.plot(MX[i], MY[i], "o", mfc="none", mec="#ffd60a", ms=13, mew=2.2)
    ax.annotate(f"{m/1000:.1f} km", (MX[i], MY[i]), xytext=(12, -4),
                textcoords="offset points", color="#ffd60a", fontsize=10, fontweight="bold")

ax.plot(0, 0, "o", color="#ff453a", ms=9, mec="white", mew=2)
ax.annotate("YOU", (0, 0), xytext=(12, 8), textcoords="offset points",
            color="#ff453a", fontsize=11, fontweight="bold")

ax.set_aspect("equal")
ax.axis("off")
ax.set_title(
    f"{d['name']}\none {d['lapMeters']/1000:.2f} km lap  ×  {d['laps']} laps"
    "  —  route passes you 3× per lap",
    color="#e6edf3", fontsize=10.5, pad=14)

fig.tight_layout()
fig.savefig(out, facecolor="#0d1117")
print("wrote", out)
