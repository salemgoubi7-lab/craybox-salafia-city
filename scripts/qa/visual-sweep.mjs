// PHASE 2 — visual camera sweep. Aerial grid over the whole island plus low street-level
// passes at junctions, the coastal boulevard, the port and the highway ramps.
import fs from 'node:fs';
import path from 'node:path';
import { launch, enterWorld, setCamera, shot, hideHud, clearFog, outPath, close } from './browser.mjs';

const only = process.env.SWEEP_ONLY || '';
const viewport = { width: 1280, height: 720 };

const { browser, page, logs } = await launch(viewport);
const shots = [];
try {
  await enterWorld(page);
  await hideHud(page);
  await clearFog(page);

  const info = await page.evaluate(() => {
    const net = window.SALAFIA_ROAD_NETWORK;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of net.island) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const pick = (kind) => net.roads.filter((r) => r.kind === kind).map((r) => {
      const mid = r.stations[Math.floor(r.stations.length / 2)];
      const end = r.stations[r.stations.length - 1];
      return { id: r.id, x: mid.x, y: mid.y, z: mid.z, end: [end.x, end.y, end.z], halfWidth: r.halfWidth, elevated: r.elevated };
    });
    return {
      bounds: { minX, maxX, minZ, maxZ },
      intersections: net.intersections.slice(0, 24),
      boulevard: net.roads.find((r) => r.id === 'coast_boulevard')?.stations.slice(0, 8).map((s) => [s.x, s.y, s.z]) ?? [],
      quay: pick('port').slice(0, 3),
      piers: pick('pier').slice(0, 2),
      ramps: pick('ramp').slice(0, 3),
      highway: pick('highway').slice(0, 1),
      streets: pick('street').slice(0, 6),
      spawn: window.CRAYBOX_CAMERA.position.toArray(),
    };
  });

  fs.writeFileSync(path.join(outPath('reports'), 'sweep-targets.json'), JSON.stringify(info, null, 1));

  const want = (name) => !only || name.includes(only);
  const snap = async (name, from, target, fov = 55) => {
    if (!want(name)) return;
    await setCamera(page, from, target, { fov });
    shots.push(await shot(page, `sweep/${name}`));
  };

  // ---- aerial 3x3 grid over the island ------------------------------------------------
  const { minX, maxX, minZ, maxZ } = info.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ);
  const islandY = await page.evaluate((x, z) => window.getTerrainHeightAt(x, z), cx, cz);

  await snap('aerial/island-top', [cx, islandY + span * 1.15, cz], [cx, islandY, cz + 1], 60);
  for (let gz = -1; gz <= 1; gz += 1) {
    for (let gx = -1; gx <= 1; gx += 1) {
      const tx = cx + gx * span * 0.28;
      const tz = cz + gz * span * 0.28;
      const ty = await page.evaluate((x, z) => window.getTerrainHeightAt(x, z), tx, tz);
      await snap(`aerial/grid_${gx + 1}_${gz + 1}`, [tx, ty + 700, tz + 520], [tx, ty, tz], 58);
    }
  }

  // ---- coastal boulevard --------------------------------------------------------------
  for (let i = 0; i < Math.min(info.boulevard.length, 8); i += 1) {
    const [bx, by, bz] = info.boulevard[i];
    await snap(`boulevard/bay_${i}`, [bx, by + 26, bz], [bx + 30, by + 4, bz + 30], 62);
    await snap(`boulevard/bay_low_${i}`, [bx + 6, by + 2.4, bz + 6], [bx + 70, by + 3, bz - 40], 70);
  }

  // ---- junctions ---------------------------------------------------------------------
  const intersections = info.intersections;
  for (let i = 0; i < intersections.length; i += 1) {
    const it = intersections[i];
    const y = await page.evaluate((x, z) => window.getTerrainHeightAt(x, z), it.x, it.z);
    await snap(`junctions/j${String(i).padStart(2, '0')}`, [it.x + 10, y + 4.2, it.z + 10], [it.x - 2, y + 0.4, it.z - 2], 72);
    if (i % 3 === 0) await snap(`junctions/jtop${String(i).padStart(2, '0')}`, [it.x + 6, y + 46, it.z + 6], [it.x, y, it.z], 55);
  }

  // ---- port / piers ------------------------------------------------------------------
  for (const [i, q] of info.quay.entries()) {
    await snap(`port/quay_${i}`, [q.x + 24, q.y + 14, q.z - 24], [q.x, q.y, q.z], 62);
  }
  for (const [i, p] of info.piers.entries()) {
    await snap(`port/pier_${i}`, [p.x + 26, p.y + 12, p.z], [p.end[0], p.end[1], p.end[2]], 60);
  }

  // ---- highway / ramps ---------------------------------------------------------------
  for (const [i, r] of info.ramps.entries()) {
    await snap(`highway/ramp_${i}`, [r.x + 34, r.y + 18, r.z + 34], [r.x, r.y, r.z], 60);
    await snap(`highway/ramp_low_${i}`, [r.end[0] + 12, r.end[1] + 2.2, r.end[2] + 12], [r.end[0] - 30, r.end[1], r.end[2]], 72);
  }
  for (const [i, h] of info.highway.entries()) {
    await snap(`highway/artery_${i}`, [h.x + 60, h.y + 40, h.z + 60], [h.x, h.y, h.z], 58);
    await snap(`highway/artery_low_${i}`, [h.x + 6, h.y + 2.6, h.z + 6], [h.x + 80, h.y, h.z], 74);
  }

  // ---- street level ------------------------------------------------------------------
  for (const [i, s] of info.streets.entries()) {
    await snap(`streets/street_${i}`, [s.x + 9, s.y + 2.6, s.z + 9], [s.end[0], s.end[1] + 1.5, s.end[2]], 72);
    await snap(`streets/street_top_${i}`, [s.x + 40, s.y + 55, s.z + 40], [s.x, s.y, s.z], 55);
  }
} finally {
  await close(browser);
}

fs.writeFileSync(path.join(outPath('reports'), 'sweep-shots.json'), JSON.stringify(shots, null, 1));
console.log(`${shots.length} screenshots`);
for (const s of shots) console.log(' ' + s);
const errors = logs.filter((l) => /pageerror|\[error\]/.test(l));
if (errors.length) console.log('page errors:\n' + errors.slice(0, 10).join('\n'));
