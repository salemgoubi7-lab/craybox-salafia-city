#!/usr/bin/env python3
"""Gate values on actually-missed NW pixels (>31m from game) vs land they would eat."""
import json
import numpy as np
from PIL import Image

data = json.load(open('/tmp/roads2.json'))
img = np.asarray(Image.open('public/assets/aistudio/1798712568842_ca0b7bc5.jpg').convert('RGB')).astype(int)
SIZE = 1024
r, g, b = img[:, :, 0], img[:, :, 1], img[:, :, 2]
mx = img.max(axis=2); mn = img.min(axis=2)
lum = 0.299 * r + 0.587 * g + 0.114 * b
gd = g - np.maximum(r, b)
spread = mx - mn

def w2px(v): return (v + 4000) / 8000 * SIZE
def px2w(p): return p / SIZE * 8000 - 4000

def chamfer_to(mask):
    INF = 1e6
    d = np.where(mask, 0.0, INF).astype(np.float32)
    H, W = d.shape
    for y in range(H):
        for x in range(W):
            if d[y, x] == 0: continue
            v = d[y, x]
            if x > 0: v = min(v, d[y, x - 1] + 1)
            if y > 0: v = min(v, d[y - 1, x] + 1)
            if x > 0 and y > 0: v = min(v, d[y - 1, x - 1] + 1.4142)
            if x < W - 1 and y > 0: v = min(v, d[y - 1, x + 1] + 1.4142)
            d[y, x] = v
    for y in range(H - 1, -1, -1):
        for x in range(W - 1, -1, -1):
            if d[y, x] == 0: continue
            v = d[y, x]
            if x < W - 1: v = min(v, d[y, x + 1] + 1)
            if y < H - 1: v = min(v, d[y + 1, x] + 1)
            if x < W - 1 and y < H - 1: v = min(v, d[y + 1, x + 1] + 1.4142)
            if x > 0 and y < H - 1: v = min(v, d[y + 1, x - 1] + 1.4142)
            d[y, x] = v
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

gameRoad = np.zeros((SIZE, SIZE), bool)
for rd in data.get('roads', []):
    st = rd['stations']; hw = rd.get('halfWidth', 8)
    for i in range(len(st)):
        stamp(gameRoad, [(st[i][0], st[i][2])], hw)
        if i + 1 < len(st):
            a, c = st[i], st[i + 1]
            n = max(1, int(np.hypot(c[0] - a[0], c[2] - a[2]) / 4))
            for k in range(1, n):
                t = k / n
                stamp(gameRoad, [(a[0] + (c[0] - a[0]) * t, a[2] + (c[2] - a[2]) * t)], hw)
for br in data.get('bridges', []):
    if br.get('kind') == 'rail': continue
    s, e = br['start'], br['end']; hw = br.get('width', 28) / 2
    n = max(2, int(np.hypot(e[0] - s[0], e[2] - s[2]) / 4))
    for k in range(n + 1):
        t = k / n
        stamp(gameRoad, [(s[0] + (e[0] - s[0]) * t, s[2] + (e[2] - s[2]) * t)], hw)

PX_M = 8000 / SIZE
dGame = chamfer_to(~gameRoad) * PX_M

strong = (spread < 50) & (lum >= 58) & (lum <= 212)
thin75 = (gd < 75) & (spread < 90) & (lum >= 55) & (lum <= 232) & (g >= 70)
roadOrig = strong | thin75
land = (g > r * 1.08) & (g > b * 1.08) & (g > 50) & ~roadOrig

yy, xx = np.mgrid[0:SIZE, 0:SIZE]
wx_all, wz_all = px2w(xx), px2w(yy)
NW = (wz_all < 440) & (wx_all < -320 - np.maximum(0, wz_all + 760) * 0.42)
missedNW = roadOrig & (dGame > 31) & NW
print("missed NW px @31m:", int(missedNW.sum()))

# Gate values on missed pixels that pass the CURRENT gate (they were captured but not built)
cur = missedNW & thin75
print(" of which pass current thin gate:", int(cur.sum()))
for name, arr in (('gd', gd), ('spread', spread), ('lum', lum), ('g', g)):
    v = arr[cur]
    print(f"  {name}: p5/25/50/75/95 =", [round(float(np.percentile(v, p)), 1) for p in (5, 25, 50, 75, 95)])

# Wider gates: how many missed NW captured, how much clean land eaten (whole map)
for dom, sp, lmax in ((75, 90, 232), (85, 110, 240), (95, 135, 245), (110, 150, 250), (95, 110, 240)):
    gate = (gd < dom) & (spread < sp) & (lum >= 55) & (lum <= lmax) & (g >= 70)
    cap = int((gate & missedNW).sum())
    eaten = int((gate & land).sum())
    print(f"gate dom<{dom} sp<{sp} lum<={lmax}: missedNW captured {cap}/{int(missedNW.sum())}, land eaten {eaten}")

# Missed NW pixels NOT passing current gate: what are they?
notcap = missedNW & ~thin75
print("\nmissed NW not passing current gate:", int(notcap.sum()))
for name, arr in (('gd', gd), ('spread', spread), ('lum', lum), ('g', g)):
    v = arr[notcap]
    if len(v):
        print(f"  {name}: p5/25/50/75/95 =", [round(float(np.percentile(v, p)), 1) for p in (5, 25, 50, 75, 95)])
print(" notcap strong:", int((notcap & strong).sum()), " thin-only:", int((notcap & thin75 & ~strong).sum()))
