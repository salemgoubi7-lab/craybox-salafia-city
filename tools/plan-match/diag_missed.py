#!/usr/bin/env python3
"""Diagnose missed plan road pixels: component sizes, biome, over-water fraction."""
import json
import numpy as np
from PIL import Image
from collections import deque

data = json.load(open('/tmp/roads2.json'))
img = np.asarray(Image.open('public/assets/aistudio/1798712568842_ca0b7bc5.jpg').convert('RGB')).astype(int)
SIZE = 1024
r, g, b = img[:, :, 0], img[:, :, 1], img[:, :, 2]
mx = img.max(axis=2); mn = img.min(axis=2); lum = (r + g + b) // 3
gd = g - np.maximum(r, b)
roadStrong = (mx - mn < 50) & (lum >= 58) & (lum <= 212)
thin = (gd < 75) & (mx - mn < 90) & (lum >= 55) & (lum <= 232) & (g >= 70)
roadOrig = roadStrong | thin
# land = green classification approx
land = (g > r * 1.08) & (g > b * 1.08) & (g > 50)

def w2px(v):
    return (v + 4000) / 8000 * SIZE
def px2w(p):
    return p / SIZE * 8000 - 4000

def chamfer(mask):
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
dGame = chamfer(~gameRoad) * PX_M
dLand = chamfer(~land) * PX_M  # distance to green land

missed = roadOrig & (dGame > 31)
print("missed px @31m:", int(missed.sum()), "of", int(roadOrig.sum()))

# connected components (8-conn) of missed
H, W = missed.shape
visited = np.zeros_like(missed)
comps = []
ys, xs = np.where(missed)
missed_set = set(zip(ys.tolist(), xs.tolist()))
for (sy, sx) in list(missed_set):
    if visited[sy, sx]: continue
    q = deque([(sy, sx)]); visited[sy, sx] = True; pts = []
    while q:
        y, x = q.popleft(); pts.append((y, x))
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                ny, nx = y + dy, x + dx
                if 0 <= ny < H and 0 <= nx < W and missed[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True; q.append((ny, nx))
    comps.append(pts)
comps.sort(key=len, reverse=True)
print("components:", len(comps))
for th in (5, 20, 50, 100, 200, 500):
    n = sum(len(c) for c in comps if len(c) >= th)
    print(f"  px in comps >={th}px: {n} ({n/max(1,int(missed.sum()))*100:.1f}%)")

def biome_of(wx, wz):
    if wz < 440 and wx < -320 - max(0, wz + 760) * 0.42: return 'NW'
    if wz < -240: return 'NE'
    if wx < -360: return 'SW'
    return 'SE'

print("\nTop 25 missed components:")
for c in comps[:25]:
    arr = np.array(c)
    cy, cx = arr.mean(axis=0)
    wx, wz = px2w(cx), px2w(cy)
    dvals = dLand[arr[:, 0], arr[:, 1]]
    over_water = float((dvals >= 81).mean())
    # bbox diagonal in metres as rough length
    h = (arr[:, 0].max() - arr[:, 0].min()) * PX_M
    w = (arr[:, 1].max() - arr[:, 1].min()) * PX_M
    print(f"  {len(c):5d}px {biome_of(wx, wz)} centre({wx:+7.0f},{wz:+7.0f}) bbox {w:.0f}x{h:.0f}m overWater81={over_water*100:.0f}%")

# missed by biome and over-water
yy, xx = np.mgrid[0:SIZE, 0:SIZE]
wx_all, wz_all = px2w(xx), px2w(yy)
for bn in ('NW', 'NE', 'SW', 'SE'):
    if bn == 'NW': bm = (wz_all < 440) & (wx_all < -320 - np.maximum(0, wz_all + 760) * 0.42)
    elif bn == 'NE': bm = (wz_all < -240) & ~((wz_all < 440) & (wx_all < -320 - np.maximum(0, wz_all + 760) * 0.42))
    elif bn == 'SW': bm = (wx_all < -360) & (wz_all >= -240)
    else: bm = (wx_all >= -360) & (wz_all >= -240)
    m = missed & bm
    ow = m & (dLand >= 81)
    print(f"{bn}: missed={int(m.sum())} overWater81={int(ow.sum())} ({ow.sum()/max(1,m.sum())*100:.0f}%)")
