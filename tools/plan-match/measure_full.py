#!/usr/bin/env python3
"""Full match measurement: game network (from /tmp/roads2.json) vs plan (1024px).
Roads: classifyLayoutPixel incl. thin gate -> roadAll. Rail: red pixels + game samples.
Outputs per-island coverage and precision at 8/16/31/62 m and a compare map.
Usage: python3 /tmp/measure_full.py [roads2.json] [out_png]
"""
import json, sys
import numpy as np
from PIL import Image
from collections import deque

roads_path = sys.argv[1] if len(sys.argv) > 1 else '/tmp/roads2.json'
out_png = sys.argv[2] if len(sys.argv) > 2 else '/tmp/compare5.png'

data = json.load(open(roads_path))
plan_path = 'public/assets/aistudio/1798712568842_ca0b7bc5.jpg'
img = np.asarray(Image.open(plan_path).convert('RGB')).astype(int)
SIZE = 1024
r, g, b = img[:, :, 0], img[:, :, 1], img[:, :, 2]
mx = img.max(axis=2); mn = img.min(axis=2); lum = (r + g + b) // 3
gd = g - np.maximum(r, b)
roadStrong = (mx - mn < 50) & (lum >= 58) & (lum <= 212)
thin = (gd < 75) & (mx - mn < 90) & (lum >= 55) & (lum <= 232) & (g >= 70)
roadOrig = roadStrong | thin
railOrig = (r > 125) & (r > g * 1.45) & (r > b * 1.45)

def w2px(v):
    return (v + 4000) / 8000 * SIZE

def px2w(p):
    return p / SIZE * 8000 - 4000

def chamfer(mask):
    """Two-pass chamfer distance (px units, 1 / sqrt2 weights) inside mask."""
    INF = 1e6
    d = np.where(mask, INF, 0.0).astype(np.float32)
    H, W = d.shape
    for y in range(H):
        for x in range(W):
            if d[y, x] == 0: continue
            best = d[y, x]
            if x > 0: best = min(best, d[y, x - 1] + 1)
            if y > 0: best = min(best, d[y - 1, x] + 1)
            if x > 0 and y > 0: best = min(best, d[y - 1, x - 1] + 1.4142)
            if x < W - 1 and y > 0: best = min(best, d[y - 1, x + 1] + 1.4142)
            d[y, x] = best
    for y in range(H - 1, -1, -1):
        for x in range(W - 1, -1, -1):
            if d[y, x] == 0: continue
            best = d[y, x]
            if x < W - 1: best = min(best, d[y, x + 1] + 1)
            if y < H - 1: best = min(best, d[y + 1, x] + 1)
            if x < W - 1 and y < H - 1: best = min(best, d[y + 1, x + 1] + 1.4142)
            if x > 0 and y < H - 1: best = min(best, d[y + 1, x - 1] + 1.4142)
            d[y, x] = best
    return d

def stamp(mask, pts_w, radius_m):
    rp = max(1, int(round(radius_m / 8000 * SIZE)))
    for (x, z) in pts_w:
        cx, cy = int(round(w2px(x))), int(round(w2px(z)))
        y0, y1 = max(0, cy - rp), min(SIZE, cy + rp + 1)
        x0, x1 = max(0, cx - rp), min(SIZE, cx + rp + 1)
        yy, xx = np.mgrid[y0:y1, x0:x1]
        m = (xx - cx) ** 2 + (yy - cy) ** 2 <= rp * rp
        sub = mask[y0:y1, x0:x1]
        sub[m] = True

# ---- game road mask: stations stamped with halfWidth + bridge decks (as capsules) ----
gameRoad = np.zeros((SIZE, SIZE), bool)
for rd in data.get('roads', []):
    st = rd['stations']
    hw = rd.get('halfWidth', 8)
    for i in range(len(st)):
        stamp(gameRoad, [(st[i][0], st[i][2])], hw)
        if i + 1 < len(st):
            a, c = st[i], st[i + 1]
            n = max(1, int(np.hypot(c[0] - a[0], c[2] - a[2]) / 4))
            for k in range(1, n):
                t = k / n
                stamp(gameRoad, [(a[0] + (c[0] - a[0]) * t, a[2] + (c[2] - a[2]) * t)], hw)
for br in data.get('bridges', []):
    if br.get('kind') == 'rail':
        continue
    s, e = br['start'], br['end']
    hw = br.get('width', 28) / 2
    n = max(2, int(np.hypot(e[0] - s[0], e[2] - s[2]) / 4))
    for k in range(n + 1):
        t = k / n
        stamp(gameRoad, [(s[0] + (e[0] - s[0]) * t, s[2] + (e[2] - s[2]) * t)], hw)

# ---- game rail mask: samples stamped 5.5m + bridge decks ----
gameRail = np.zeros((SIZE, SIZE), bool)
segs = data.get('railSegs', [])
pts = [(s['x'], s['z']) for s in segs]
stamp(gameRail, pts, 5.5)
# connect consecutive samples < 60 m
for i in range(len(segs) - 1):
    a, c = segs[i], segs[i + 1]
    d = np.hypot(c['x'] - a['x'], c['z'] - a['z'])
    if d < 60:
        n = max(1, int(d / 4))
        for k in range(1, n):
            t = k / n
            stamp(gameRail, [(a['x'] + (c['x'] - a['x']) * t, a['z'] + (c['z'] - a['z']) * t)], 5.5)
for br in data.get('bridges', []):
    if br.get('kind') != 'rail':
        continue
    s, e = br['start'], br['end']
    hw = br.get('width', 16) / 2
    n = max(2, int(np.hypot(e[0] - s[0], e[2] - s[2]) / 4))
    for k in range(n + 1):
        t = k / n
        stamp(gameRail, [(s[0] + (e[0] - s[0]) * t, s[2] + (e[2] - s[2]) * t)], hw)

PX_M = 8000 / SIZE
dRoadOrig = chamfer(~roadOrig)   # distance from each px to nearest orig road px
dRailOrig = chamfer(~railOrig)
dGameRoad = chamfer(~gameRoad)
dGameRail = chamfer(~gameRail)

def biome_mask():
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    wx = px2w(xx); wz = px2w(yy)
    NW = (wz < 440) & (wx < -320 - np.maximum(0, wz + 760) * 0.42)
    NE = (~NW) & (wz < -240)
    SW = (~NW) & (~NE) & (wx < -360)
    SE = (~NW) & (~NE) & (~SW)
    return {'NW': NW, 'NE': NE, 'SW': SW, 'SE': SE}

biomes = biome_mask()
TOLS = [8, 16, 31, 62]

def report(name, orig, dGame):
    out = {}
    for t in TOLS:
        out[t] = float((dGame[orig] * PX_M <= t).mean()) if orig.any() else 0.0
    line = f"{name:22s} " + "  ".join(f"@{t}m {out[t]*100:5.1f}%" for t in TOLS)
    print(line)
    return out

print("=== ROAD recall (orig covered by game) ===")
report("ALL", roadOrig, dGameRoad)
for bn, bm in biomes.items():
    report(bn, roadOrig & bm, dGameRoad)
print("=== ROAD precision (game within orig) ===")
report("ALL", gameRoad, dRoadOrig)
print("=== RAIL recall ===")
report("ALL", railOrig, dGameRail)
for bn, bm in biomes.items():
    report(bn, railOrig & bm, dGameRail)
print("=== RAIL precision ===")
report("ALL", gameRail, dRailOrig)

# ---- compare map ----
img_out = np.full((SIZE, SIZE, 3), 245, np.uint8)
miss31 = roadOrig & (dGameRoad * PX_M > 31)
hit31 = roadOrig & (dGameRoad * PX_M <= 31)
extra = gameRoad & (dRoadOrig * PX_M > 31)
railMiss = railOrig & (dGameRail * PX_M > 31)
railHit = railOrig & (dGameRail * PX_M <= 31)
img_out[hit31] = [30, 180, 60]
img_out[miss31] = [230, 60, 60]
img_out[extra] = [40, 90, 230]
img_out[railHit] = [150, 60, 200]
img_out[railMiss] = [240, 140, 40]
Image.fromarray(img_out).save(out_png)
print("compare map:", out_png)
print(f"roads={len(data.get('roads',[]))} bridges={len(data.get('bridges',[]))} railSegs={len(segs)}")
print("planRoadsLen", data.get('planRoadsLen'), "planRailsLen", data.get('planRailsLen'))
