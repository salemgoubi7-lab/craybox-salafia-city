// STEP 4 validation — run with `node scripts/validate-layout.mjs` (`npm run validate:layout`).
// Verifies prefab references, GLB presence (public + dist), determinism, bounds, collider
// overlaps, the garage opening, the modular overpass and the cul-de-sac neighbourhood.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/prefabs/prefabs_manifest.json'), 'utf8'));
const layout = JSON.parse(fs.readFileSync(path.join(root, 'public/maps/southeast_layout.json'), 'utf8'));

const byId = new Map(manifest.prefabs.map((p) => [p.id, p]));
const errors = [];
const warnings = [];

const EPS = 1e-3;
const rot = (v, deg) => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/* --------------------------------------------------------- geometry helpers */
const rectPoly = (position, rotationY, halfX, zMin, zMax) => {
  const pts = [];
  for (const lx of [-halfX, halfX]) {
    for (const lz of [zMin, zMax]) {
      const d = rot([lx, 0, lz], rotationY);
      pts.push([position[0] + d[0], position[2] + d[2]]);
    }
  }
  return [pts[0], pts[1], pts[3], pts[2]];
};

const segDist = (a, b, c, d) => {
  const pointSeg = (p, q, r) => {
    const qx = q[0] - p[0];
    const qz = q[1] - p[1];
    const len = qx * qx + qz * qz;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((r[0] - p[0]) * qx + (r[1] - p[1]) * qz) / len));
    return Math.hypot(r[0] - (p[0] + t * qx), r[1] - (p[1] + t * qz));
  };
  return Math.min(pointSeg(a, b, c), pointSeg(a, b, d), pointSeg(c, d, a), pointSeg(c, d, b));
};

const insidePoly = (pt, poly) => {
  let sign = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]);
    if (Math.abs(cross) < 1e-12) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
};

const polyDistance = (p1, p2) => {
  if (p1.some((p) => insidePoly(p, p2)) || p2.some((p) => insidePoly(p, p1))) return 0;
  let best = Infinity;
  for (let i = 0; i < p1.length; i += 1) {
    for (let j = 0; j < p2.length; j += 1) {
      best = Math.min(best, segDist(p1[i], p1[(i + 1) % p1.length], p2[j], p2[(j + 1) % p2.length]));
    }
  }
  return best;
};

const colliderExtent = (prefab) => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of prefab.colliders || []) {
    minX = Math.min(minX, c.offset[0] - c.size[0] / 2);
    maxX = Math.max(maxX, c.offset[0] + c.size[0] / 2);
    minZ = Math.min(minZ, c.offset[2] - c.size[2] / 2);
    maxZ = Math.max(maxZ, c.offset[2] + c.size[2] / 2);
  }
  return { minX, maxX, minZ, maxZ };
};

const houseFootprint = (inst) => {
  const e = colliderExtent(byId.get(inst.prefab));
  return rectPoly(inst.position, inst.rotationY, (e.maxX - e.minX) / 2, e.minZ, e.maxZ);
};

const yardFootprint = (inst) => {
  const prefab = byId.get(inst.prefab);
  return rectPoly(inst.position, inst.rotationY, prefab.bbox[0] / 2, prefab.bboxMin[2], prefab.bboxMax[2]);
};

const AVENUE_HALF = 8; // 16 m asphalt
const CURB_HALF = 10.5; // asphalt + 2.5 m sidewalk
const CULDESAC = layout.culdesac || { centre: [0, 0, -260], radius: 14.5 };
const CULDESAC_Z = CULDESAC.centre[2];
const AVENUE_POLY = [
  [CURB_HALF, layout.roadAxis.toZ],
  [CURB_HALF, layout.roadAxis.fromZ],
  [-CURB_HALF, layout.roadAxis.fromZ],
  [-CURB_HALF, layout.roadAxis.toZ],
];

/* --------------------------------------------------------------- instances */
const worldBoxes = [];
for (const inst of layout.instances) {
  const prefab = byId.get(inst.prefab);
  if (!prefab) {
    errors.push(`missing prefab in manifest: ${inst.prefab} (instance ${inst.id})`);
    continue;
  }
  const [x, y, z] = inst.position;
  for (const c of [x, y, z]) {
    if (c < layout.bounds[0] || c > layout.bounds[1]) errors.push(`out of bounds: ${inst.id} ${inst.position}`);
  }
  if (!Number.isFinite(inst.rotationY) || inst.rotationY < 0 || inst.rotationY >= 360) {
    errors.push(`bad rotationY: ${inst.id} ${inst.rotationY}`);
  }
  const scale = inst.scale ?? 1;
  for (const collider of prefab.colliders || []) {
    const off = rot([collider.offset[0] * scale, collider.offset[1] * scale, collider.offset[2] * scale], inst.rotationY);
    const swapped = Math.round(inst.rotationY / 90) % 2 === 1;
    const size = swapped
      ? [collider.size[2] * scale, collider.size[1] * scale, collider.size[0] * scale]
      : [collider.size[0] * scale, collider.size[1] * scale, collider.size[2] * scale];
    worldBoxes.push({
      inst,
      name: collider.name,
      center: [x + off[0], y + off[1], z + off[2]],
      size,
      bottom: y + off[1] - size[1] / 2,
      top: y + off[1] + size[1] / 2,
      solid: inst.category !== 'prop' || ['fence', 'palm', 'lamp', 'hydrant', 'bin'].some((t) => (inst.tags || []).includes(t)),
    });
  }
}

// --- collider overlap (solid objects only, props vs props tolerated) ----------
const EPS_OVERLAP = 0.12;
const overlaps = (a, b) => {
  for (let i = 0; i < 3; i += 1) {
    if (Math.abs(a.center[i] - b.center[i]) > (a.size[i] + b.size[i]) / 2 - EPS_OVERLAP) return false;
  }
  return true;
};
for (let i = 0; i < worldBoxes.length; i += 1) {
  for (let j = i + 1; j < worldBoxes.length; j += 1) {
    const a = worldBoxes[i];
    const b = worldBoxes[j];
    if (a.inst.id === b.inst.id) continue;
    if (a.inst.category === 'prop' && b.inst.category === 'prop') continue;
    if (a.inst.category === 'road' || b.inst.category === 'road') continue;
    if (overlaps(a, b)) {
      errors.push(`collider overlap: ${a.inst.id}/${a.name} <-> ${b.inst.id}/${b.name}`);
    }
  }
}

// --- garage opening must stay free ------------------------------------------
for (const inst of layout.instances.filter((i) => i.category === 'garage')) {
  const prefab = byId.get(inst.prefab);
  const door = prefab.doorCollider;
  if (!door) {
    errors.push(`garage ${inst.id} has no doorCollider`);
    continue;
  }
  const clearance = door.clearance;
  const worldDoor = rot([door.offset[0], door.offset[1], door.offset[2]], inst.rotationY);
  const opening = {
    center: [inst.position[0] + worldDoor[0], inst.position[1] + worldDoor[1], inst.position[2] + worldDoor[2]],
    size: Math.round(inst.rotationY / 90) % 2 === 1 ? [door.size[2], door.size[1], door.size[0]] : door.size.slice(),
  };
  for (const box of worldBoxes) {
    if (box.inst.id === inst.id) continue;
    if (overlaps(opening, box)) errors.push(`garage opening blocked by ${box.inst.id}/${box.name}`);
  }
  if (!(clearance.width > 4 && clearance.height > 2.2)) warnings.push(`garage ${inst.id} clearance is small`);
}

/* --------------------------------------------------- GLB presence + normals */
function readGlbNormals(file) {
  const buffer = fs.readFileSync(file);
  const jsonLength = buffer.readUInt32LE(12);
  const gltf = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = buffer.subarray(20 + jsonLength + 8);
  const out = [];
  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives || []) {
      if (prim.attributes.NORMAL === undefined) continue;
      const accessor = gltf.accessors[prim.attributes.NORMAL];
      const view = gltf.bufferViews[accessor.bufferView];
      const offset = (view.byteOffset || 0) + (accessor.byteOffset || 0);
      for (let i = 0; i < accessor.count * 3; i += 1) out.push(bin.readFloatLE(offset + i * 4));
    }
  }
  return out;
}

const distPrefabs = path.join(root, 'dist/assets/prefabs');
const usedPrefabs = new Set(layout.instances.map((i) => i.prefab));
let normalCount = 0;
for (const prefab of manifest.prefabs) {
  const file = path.join(root, 'public/assets/prefabs', prefab.file);
  if (!fs.existsSync(file)) {
    errors.push(`missing prefab file: ${prefab.file}`);
    continue;
  }
  if (usedPrefabs.has(prefab.id) && fs.existsSync(distPrefabs)) {
    if (!fs.existsSync(path.join(distPrefabs, prefab.file))) {
      errors.push(`missing prefab in dist/assets/prefabs: ${prefab.file}`);
    }
  }
  const normals = readGlbNormals(file);
  normalCount += normals.length / 3;
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (Math.abs(length - 1) > 1e-4) {
      errors.push(`non-unit normal in ${prefab.file} at vertex ${i / 3} (|n| = ${length.toFixed(4)})`);
      break;
    }
  }
}

/* --------------------------------------------------------- determinism scan */
const deterministicFiles = [
  'scripts/build-layout.mjs',
  ...fs
    .readdirSync(path.join(root, 'scripts/prefabs'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => `scripts/prefabs/${f}`),
  ...fs
    .readdirSync(path.join(root, 'src/ts/world/prefabs'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `src/ts/world/prefabs/${f}`),
  'src/ts/world/GrassField.ts',
  'src/ts/maps/southeast_box/SoutheastBoxMap.ts',
  'src/ts/characters/ContactShadow.ts',
  'src/ts/characters/Character.ts',
];
for (const rel of deterministicFiles) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  if (/Math\.random\s*\(/.test(fs.readFileSync(file, 'utf8'))) {
    errors.push(`Math.random found in layout/placement code: ${rel}`);
  }
}

/* ------------------------------------------------- restart duplication guard */
// restartScenario() re-runs spawnEntities(), so load() must refuse a second pass.
const prefabManagerSource = fs.readFileSync(path.join(root, 'src/ts/world/prefabs/PrefabManager.ts'), 'utf8');
if (!/private\s+instantiated\s*=\s*false/.test(prefabManagerSource)) {
  errors.push('PrefabManager lost its `instantiated` flag: a restart would build the district twice');
}
if (!/if\s*\(this\.disposed\s*\|\|\s*this\.loading\s*\|\|\s*this\.instantiated\)/.test(prefabManagerSource)) {
  errors.push('PrefabManager.load() lost its re-entry guard: restarting would duplicate houses, bodies, doors and garages');
}

/* ------------------------------------------------------------- overpass bridge */
const bridge = layout.bridge || {};
const segments = layout.instances
  .filter((i) => i.prefab === 'overpass_bridge_30m')
  .sort((a, b) => a.position[0] - b.position[0]);
const abutments = layout.instances
  .filter((i) => i.prefab === 'overpass_abutment')
  .sort((a, b) => a.position[0] - b.position[0]);
const bridgePrefab = byId.get('overpass_bridge_30m');
const abutmentPrefab = byId.get('overpass_abutment');

if (!bridgePrefab) errors.push('manifest is missing overpass_bridge_30m');
if (!abutmentPrefab) errors.push('manifest is missing overpass_abutment');
if (segments.length !== 6) errors.push(`bridge must have 6 modules, found ${segments.length}`);
if (abutments.length !== 2) errors.push(`bridge must have 2 grounded abutments, found ${abutments.length}`);

const moduleLength = bridgePrefab ? bridgePrefab.bbox[2] : 30; // local Z is the module length
const deckSurfaceY = bridge.deckSurfaceY;
const bridgeZ = bridge.z;
const expectedX = [-75, -45, -15, 15, 45, 75];
const pierRows = [];

segments.forEach((segment, index) => {
  if (Math.abs(segment.position[0] - expectedX[index]) > EPS) {
    errors.push(`bridge module ${segment.id} centre X=${segment.position[0]} (expected ${expectedX[index]})`);
  }
  if (Math.abs(segment.position[1] - bridge.deckUndersideY) > EPS) errors.push(`bridge module ${segment.id} Y is not aligned`);
  if (Math.abs(segment.position[2] - bridgeZ) > EPS) errors.push(`bridge module ${segment.id} Z is not aligned`);
  if (segment.rotationY !== 90) errors.push(`bridge module ${segment.id} rotationY must be 90`);
  if (index > 0) {
    const step = segment.position[0] - segments[index - 1].position[0];
    if (Math.abs(step - moduleLength) > EPS) {
      errors.push(`bridge modules ${segments[index - 1].id}->${segment.id} step ${step.toFixed(4)} (expected ${moduleLength})`);
    }
  }
});

if (bridgePrefab && segments.length) {
  for (const segment of segments) {
    const pierBaseY = segment.position[1] + bridgePrefab.bboxMin[1];
    if (Math.abs(pierBaseY) > EPS) errors.push(`bridge module ${segment.id} pier base Y=${pierBaseY} (must sit on ground 0)`);
  }
  const deckUndersideY = segments[0].position[1];
  if (!(deckUndersideY >= 6 && deckUndersideY <= 7)) {
    errors.push(`deck underside clearance ${deckUndersideY} m is outside the required 6-7 m over the avenue`);
  }

  // piers and any low bridge collider must stay clear of the avenue lanes
  const lowBoxes = worldBoxes.filter(
    (b) => (b.inst.prefab === 'overpass_bridge_30m' || b.inst.prefab === 'overpass_abutment') && b.bottom < 4.5
  );
  for (const box of lowBoxes) {
    const minX = box.center[0] - box.size[0] / 2;
    const maxX = box.center[0] + box.size[0] / 2;
    if (maxX > -AVENUE_HALF && minX < AVENUE_HALF) {
      errors.push(
        `bridge collider ${box.inst.id}/${box.name} intrudes into the avenue lanes (X ${minX.toFixed(2)}..${maxX.toFixed(2)})`
      );
    }
  }
  for (const segment of segments) {
    const piers = lowBoxes.filter((b) => b.inst.id === segment.id && b.name.startsWith('pier_col'));
    if (piers.length !== 2) errors.push(`bridge module ${segment.id} must expose 2 pier columns, found ${piers.length}`);
    for (const column of piers) {
      pierRows.push({
        module: segment.id,
        x: Number(column.center[0].toFixed(3)),
        z: Number(column.center[2].toFixed(3)),
        footprint: `${column.size[0]}x${column.size[2]}`,
        baseY: Number(column.bottom.toFixed(3)),
      });
    }
  }

  // guardrails: both parapets present, above the deck surface, full module length
  for (const segment of segments) {
    for (const name of ['parapet_west', 'parapet_east']) {
      const rail = worldBoxes.find((b) => b.inst.id === segment.id && b.name === name);
      if (!rail) {
        errors.push(`bridge module ${segment.id} is missing ${name}`);
        continue;
      }
      const height = rail.top - deckSurfaceY;
      if (height < 1.0) errors.push(`bridge ${segment.id}/${name} is only ${height.toFixed(2)} m above the deck`);
      const span = Math.max(rail.size[0], rail.size[2]);
      if (Math.abs(span - moduleLength) > EPS) errors.push(`bridge ${segment.id}/${name} span ${span} != ${moduleLength}`);
    }
  }

  // abutments: grounded, flush with the deck ends, closing the span
  const deckMinX = segments[0].position[0] - moduleLength / 2;
  const deckMaxX = segments[segments.length - 1].position[0] + moduleLength / 2;
  if (Math.abs(deckMinX - -90) > EPS || Math.abs(deckMaxX - 90) > EPS) {
    errors.push(`bridge deck ends at X ${deckMinX}..${deckMaxX} (expected -90..90)`);
  }
  if (abutmentPrefab) {
    for (const abutment of abutments) {
      if (Math.abs(abutment.position[1]) > EPS) errors.push(`abutment ${abutment.id} must sit on ground Y=0`);
      // local -X is the inner face; a 180 degree rotation mirrors it onto +X
      const inner = abutment.position[0] - (abutment.rotationY === 180 ? -1 : 1) * (abutmentPrefab.bbox[0] / 2 - 0.4);
      const deckEnd = abutment.position[0] < 0 ? deckMinX : deckMaxX;
      if (Math.abs(inner - deckEnd) > 1.0) {
        errors.push(`abutment ${abutment.id} inner face ${inner} is not flush with deck end ${deckEnd}`);
      }
    }
  }
}

/* -------------------------------------------------------- cul-de-sac block */
const CULDESAC_PREFAB_ID = 'avenue_culdesac_60m';
const CULDESAC_ASPHALT_R = 28; // 56 m drift disc
const CULDESAC_RING_W = 2.5;
const CULDESAC_OUTER_R = CULDESAC_ASPHALT_R + CULDESAC_RING_W;
const CULDESAC_HOUSE_R = 50;
const culdesacInst = layout.instances.find((i) => i.prefab === CULDESAC_PREFAB_ID);
const culdesacPrefab = byId.get(CULDESAC_PREFAB_ID);
if (!culdesacInst) errors.push(`layout is missing ${CULDESAC_PREFAB_ID}`);
else {
  if (Math.abs((culdesacInst.meta?.centreZ ?? NaN) - CULDESAC_Z) > EPS) {
    errors.push(`cul-de-sac centre Z ${culdesacInst.meta?.centreZ} != ${CULDESAC_Z}`);
  }
  if (Math.abs((culdesacInst.meta?.radius ?? 0) - CULDESAC.radius) > EPS) {
    errors.push(`cul-de-sac radius ${culdesacInst.meta?.radius} != ${CULDESAC.radius}`);
  }
  if (Math.abs(CULDESAC.radius - CULDESAC_ASPHALT_R) > EPS) {
    errors.push(`cul-de-sac asphalt radius ${CULDESAC.radius} != ${CULDESAC_ASPHALT_R}`);
  }
  if (Math.abs((CULDESAC.outerRadius ?? 0) - CULDESAC_OUTER_R) > EPS) {
    errors.push(`cul-de-sac outer radius ${CULDESAC.outerRadius} != ${CULDESAC_OUTER_R}`);
  }
  // the prefab pivot sits on the avenue mouth plane, the bulb centre 28 m south of it
  if (Math.abs(culdesacInst.position[2] - (CULDESAC_Z + CULDESAC_ASPHALT_R)) > EPS) {
    errors.push(`cul-de-sac pivot Z ${culdesacInst.position[2]} is not tangent to the bulb`);
  }
  if (!culdesacPrefab) errors.push(`manifest is missing ${CULDESAC_PREFAB_ID}`);
  else {
    const ring = culdesacPrefab.colliders.filter((c) => c.rotationY !== undefined);
    if (ring.length < 16) errors.push(`plaza sidewalk ring has only ${ring.length} collider segments`);
    for (const seg of ring) {
      const r = Math.hypot(seg.offset[0], seg.offset[2] + CULDESAC_ASPHALT_R);
      if (Math.abs(r - (CULDESAC_ASPHALT_R + CULDESAC_RING_W / 2)) > 0.25) {
        errors.push(`plaza ring collider ${seg.name} radius ${r.toFixed(2)} != ${CULDESAC_ASPHALT_R + CULDESAC_RING_W / 2}`);
      }
      if (Math.abs(seg.size[1] - 0.18) > EPS) errors.push(`plaza ring collider ${seg.name} height ${seg.size[1]} != 0.18`);
    }
  }
}

// background hills stay gone; bushes are back as gap dressing and must stay deterministic
for (const banned of ['palm_tree', 'hill_large', 'hill_medium', 'hill_small']) {
  const found = layout.instances.filter((i) => i.prefab === banned);
  if (found.length) errors.push(`${found.length} ${banned} instances must be removed from the layout`);
}
const bushes = layout.instances.filter((i) => i.prefab === 'bush');
if (bushes.length < 20) errors.push(`only ${bushes.length} bushes fill the gaps, expected at least 20`);
for (const b of bushes) {
  if (!b.instanced) errors.push(`bush ${b.id} must be instanced`);
  if (b.scale === undefined) errors.push(`bush ${b.id} has no deterministic scale`);
  if (Math.abs(b.position[0]) < 8.6 && b.position[2] > -230) errors.push(`bush ${b.id} sits on the avenue roadway`);
}

// avenue tiles must reach the cul-de-sac neck without gaps
const avenueTiles = layout.instances
  .filter((i) => i.prefab === 'avenue_straight_16m' && (i.tags || []).includes('avenue'))
  .sort((a, b) => b.position[2] - a.position[2]);
const tileLength = byId.get('avenue_straight_16m')?.bbox[2] ?? 16;
if (avenueTiles.length < 2) errors.push('avenue has too few tiles');
const junctionTiles = layout.instances.filter((i) => i.prefab === 'avenue_cross_16m');
for (let i = 1; i < avenueTiles.length; i += 1) {
  const prev = avenueTiles[i - 1];
  const next = avenueTiles[i];
  const step = prev.position[2] - next.position[2];
  if (Math.abs(step - tileLength) <= EPS) continue;
  // a junction may sit between two avenue runs: the step is then one tile plus 16 m
  const mid = (prev.position[2] + next.position[2]) / 2;
  const bridged = junctionTiles.some((j) => Math.abs(j.position[2] - mid) < EPS);
  if (!bridged || Math.abs(step - tileLength * 2) > EPS) {
    errors.push(`avenue tiles ${prev.id}->${next.id} gap ${step}`);
  }
}
if (avenueTiles.length) {
  const southEdge = avenueTiles[avenueTiles.length - 1].position[2] - tileLength / 2;
  if (Math.abs(southEdge - layout.roadAxis.toZ) > EPS) errors.push(`avenue south edge ${southEdge} != ${layout.roadAxis.toZ}`);
  if (culdesacInst && Math.abs(southEdge - culdesacInst.position[2]) > EPS) errors.push('avenue does not meet the cul-de-sac neck');
}

/* --------------------------------------------------- Idlewood cross (E-W street) */
const crossMeta = layout.roadAxis.cross;
if (!crossMeta) {
  errors.push('layout.roadAxis.cross is missing: the east-west street metadata is gone');
} else {
  const crossZ = crossMeta.z;
  const junction = layout.instances.filter((i) => i.id === (crossMeta.junctionId ?? 'cross_junction_01'));
  if (junction.length !== 1) errors.push(`${junction.length} junction tiles, expected exactly 1`);
  else {
    const j = junction[0];
    if (Math.abs(j.position[0]) > EPS || Math.abs(j.position[2] - crossZ) > EPS) {
      errors.push(`junction ${j.id} sits at (${j.position[0]}, ${j.position[2]}), expected (0, ${crossZ})`);
    }
    if (Math.abs(j.rotationY) > EPS) errors.push(`junction ${j.id} must stay axis-aligned`);
    const jDef = byId.get('avenue_cross_16m');
    if (!jDef || (jDef.colliders || []).length !== 4) {
      errors.push('avenue_cross_16m must carry the four corner sidewalk colliders');
    }
  }

  const crossTiles = layout.instances.filter(
    (i) => i.prefab === 'avenue_straight_16m' && (i.tags || []).includes('cross')
  );
  const armTiles = Math.round((crossMeta.tiles ?? 8) / 2);
  if (crossTiles.length !== armTiles * 2) {
    errors.push(`${crossTiles.length} cross-street tiles, expected ${armTiles * 2}`);
  }
  for (const side of [-1, 1]) {
    const arm = crossTiles
      .filter((i) => Math.sign(i.position[0]) === side)
      .sort((a, b) => Math.abs(a.position[0]) - Math.abs(b.position[0]));
    if (arm.length !== armTiles) {
      errors.push(`cross-street ${side > 0 ? 'east' : 'west'} arm has ${arm.length} tiles, expected ${armTiles}`);
    }
    for (let i = 0; i < arm.length; i += 1) {
      const tile = arm[i];
      if (Math.abs(tile.position[2] - crossZ) > EPS) errors.push(`cross tile ${tile.id} is off the street axis`);
      if (Math.abs(tile.rotationY - 90) > EPS) errors.push(`cross tile ${tile.id} must be rotated 90 deg`);
      const expected = 16 + i * 16; // first tile starts at the junction edge
      if (Math.abs(Math.abs(tile.position[0]) - expected) > EPS) {
        errors.push(`cross tile ${tile.id} at |x| = ${Math.abs(tile.position[0])}, expected ${expected}`);
      }
    }
  }

  const crossHouses = layout.instances.filter((i) => i.category === 'house' && (i.tags || []).includes('cross'));
  const rowCount = Math.round((crossMeta.houses ?? 8) / 2);
  if (crossHouses.length !== rowCount * 2) {
    errors.push(`${crossHouses.length} cross-street houses, expected ${rowCount * 2}`);
  }
  const lotOffset = crossMeta.lotOffsetZ ?? 24;
  for (const side of [-1, 1]) {
    const row = crossHouses.filter((h) => Math.sign(h.position[2] - crossZ) === side);
    if (row.length !== rowCount) {
      errors.push(`${side > 0 ? 'north' : 'south'} cross row has ${row.length} houses, expected ${rowCount}`);
    }
    const expectedYaw = side > 0 ? 0 : 180;
    for (const house of row) {
      if (Math.abs(house.rotationY - expectedYaw) > EPS) {
        errors.push(`cross house ${house.id} yaw ${house.rotationY} does not face the street (${expectedYaw})`);
      }
      const offset = Math.abs(house.position[2] - crossZ);
      if (Math.abs(offset - lotOffset) > EPS) errors.push(`cross house ${house.id} lot offset ${offset} != ${lotOffset}`);
      const def = byId.get(house.prefab);
      const frontEdge = offset - def.bbox[2] / 2;
      if (frontEdge < 10.5 + 1) errors.push(`cross house ${house.id} front wall is ${frontEdge.toFixed(2)} m from the street axis`);
    }
    const sorted = row.slice().sort((a, b) => a.position[0] - b.position[0]);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const next = sorted[i];
      const gap = next.position[0] - prev.position[0] - byId.get(prev.prefab).bbox[0] / 2 - byId.get(next.prefab).bbox[0] / 2;
      if (gap < 4) errors.push(`cross houses ${prev.id}/${next.id} are only ${gap.toFixed(2)} m apart`);
    }
  }

  const loopMeta = layout.roadAxis.loop;
  if (!loopMeta) {
    errors.push('layout.roadAxis.loop is missing');
  } else {
    for (const id of loopMeta.junctions) {
      const junction = layout.instances.find((i) => i.id === id);
      if (!junction) errors.push(`block loop junction ${id} is missing`);
      else if (junction.prefab !== 'avenue_cross_16m') errors.push(`block loop junction ${id} is not a junction`);
    }
    const nsTiles = layout.instances
      .filter((i) => (i.tags || []).includes('loop') && i.prefab === 'avenue_straight_16m' && i.rotationY === 0)
      .sort((a, b) => b.position[2] - a.position[2]);
    for (let i = 1; i < nsTiles.length; i += 1) {
      const step = nsTiles[i - 1].position[2] - nsTiles[i].position[2];
      if (Math.abs(step - 16) > EPS) errors.push(`loop street tiles gap ${step}`);
    }
    for (const tile of nsTiles) {
      if (Math.abs(tile.position[0] - loopMeta.x) > EPS) errors.push(`loop tile ${tile.id} is off the street axis`);
    }
    if (nsTiles.length) {
      if (Math.abs(nsTiles[0].position[2] + 8 - (crossMeta.z - 8)) > EPS) {
        errors.push('loop street does not reach the cross junction');
      }
      if (Math.abs(nsTiles[nsTiles.length - 1].position[2] - 8 - loopMeta.endZ) > EPS) {
        errors.push('loop street does not reach its turnaround');
      }
    }
    const loopEnd = layout.instances.find((i) => i.id === 'loop_end');
    if (!loopEnd || loopEnd.prefab !== 'street_end_20m') errors.push('loop street has no turnaround');
    const loopHouses = layout.instances.filter((i) => (i.tags || []).includes('loop') && i.category === 'house');
    if (loopHouses.length !== loopMeta.houses) {
      errors.push(`${loopHouses.length} loop houses, expected ${loopMeta.houses}`);
    }
    for (const house of loopHouses) {
      const off = Math.abs(house.position[0] - loopMeta.x);
      if (Math.abs(off - 24) > EPS) errors.push(`loop house ${house.id} is ${off.toFixed(1)} m off the street`);
      if (Math.abs(house.rotationY - 270) > EPS) errors.push(`loop house ${house.id} does not face the street`);
      if (house.position[2] > crossMeta.z || house.position[2] < loopMeta.endZ) {
        errors.push(`loop house ${house.id} stands outside the street frontage`);
      }
    }
    // nothing but road may stand in the loop carriageway
    for (const inst of layout.instances) {
      if (inst.category === 'road' || !inst.position) continue;
      const inCarriageway = Math.abs(inst.position[0] - loopMeta.x) < 8
        && inst.position[2] < crossMeta.z - 8
        && inst.position[2] > loopMeta.endZ + 8;
      if (inCarriageway) errors.push(`${inst.id} stands in the loop carriageway`);
    }
  }

  const northMeta = layout.roadAxis.northArm;
  if (!northMeta) {
    errors.push('layout.roadAxis.northArm is missing');
  } else {
    const northTiles = layout.instances
      .filter((i) => i.prefab === 'avenue_straight_16m' && (i.tags || []).includes('north'))
      .sort((a, b) => a.position[2] - b.position[2]);
    if (northTiles.length !== northMeta.tiles) {
      errors.push(`${northTiles.length} north-arm tiles, expected ${northMeta.tiles}`);
    }
    for (let i = 1; i < northTiles.length; i += 1) {
      const step = northTiles[i].position[2] - northTiles[i - 1].position[2];
      if (Math.abs(step - 16) > EPS) errors.push(`north-arm tiles gap ${step}`);
    }
    const junctionZ = crossMeta.z;
    if (northTiles.length) {
      const first = northTiles[0].position[2] - 8;
      if (Math.abs(first - (junctionZ + 8)) > EPS) errors.push('north arm does not start at the junction edge');
      const bulb = layout.instances.find((i) => i.prefab === 'street_end_20m' && (i.tags || []).includes('north'));
      if (!bulb) errors.push('north arm has no turnaround');
      else if (Math.abs(bulb.position[2] - (northTiles[northTiles.length - 1].position[2] + 8)) > EPS) {
        errors.push('north turnaround is not flush with the last tile');
      }
    }
    const northHouses = layout.instances.filter((i) => (i.tags || []).includes('north') && i.category === 'house');
    if (northHouses.length !== northMeta.houses) {
      errors.push(`${northHouses.length} north-arm houses, expected ${northMeta.houses}`);
    }
    for (const house of northHouses) {
      const yaw = house.position[0] > 0 ? 90 : 270;
      if (Math.abs(house.rotationY - yaw) > EPS) errors.push(`north house ${house.id} does not face the avenue`);
      if (Math.abs(Math.abs(house.position[0]) - 24) > EPS) errors.push(`north house ${house.id} is off the lot line`);
      if (house.position[2] <= junctionZ + 16) errors.push(`north house ${house.id} crowds the junction`);
    }
  }

  // the new street and its junction stay clear of anything that is not road
  const crossHalf = crossMeta.toX;
  for (const inst of layout.instances) {
    if (inst.category === 'road') continue;
    const prefab = byId.get(inst.prefab);
    const halfZ = (prefab ? prefab.bbox[2] / 2 : 0) + 0;
    if (Math.abs(inst.position[2] - crossZ) - halfZ < 8 - EPS && Math.abs(inst.position[0]) < crossHalf) {
      errors.push(`${inst.category} ${inst.id} stands on the Idlewood cross roadway`);
    }
  }
}

const culdesacHouses = layout.instances.filter((i) => i.category === 'house' && (i.tags || []).includes('culdesac'));
if (culdesacHouses.length !== 6) errors.push(`cul-de-sac must have 6 houses, found ${culdesacHouses.length}`);
for (const house of culdesacHouses) {
  const radius = Math.hypot(house.position[0] - CULDESAC.centre[0], house.position[2] - CULDESAC_Z);
  if (Math.abs(radius - CULDESAC_HOUSE_R) > 2) {
    errors.push(`cul-de-sac house ${house.id} radius ${radius.toFixed(2)} is outside ${CULDESAC_HOUSE_R} ± 2 m`);
  }
}

// nothing may intrude into the overpass footprint (except the avenue corridor itself)
const bridgeFootprint = bridge.footprint || { x: [-90, 90], z: [-216, -204] };
for (const inst of layout.instances) {
  if (inst.category === 'road') continue;
  const prefab = byId.get(inst.prefab);
  if (!prefab) continue;
  const halfX = prefab.bbox[0] / 2;
  const halfZ = prefab.bbox[2] / 2;
  const insideX = Math.abs(inst.position[0]) - halfX < bridgeFootprint.x[1];
  const insideZ = Math.abs(inst.position[2] - bridgeZ) - halfZ < bridgeFootprint.z[1] - bridgeZ;
  if (insideX && insideZ) {
    errors.push(`${inst.category} ${inst.id} intersects the overpass footprint (${inst.position.join(', ')})`);
  }
}

// no prop may stand on the plaza asphalt
for (const inst of layout.instances.filter((i) => i.category === 'prop')) {
  const prefab = byId.get(inst.prefab);
  const d = Math.hypot(inst.position[0] - CULDESAC.centre[0], inst.position[2] - CULDESAC_Z);
  if (d - (prefab ? prefab.bbox[0] / 2 : 0) < CULDESAC_ASPHALT_R) {
    errors.push(`prop ${inst.id} (${inst.prefab}) stands on the plaza asphalt (r=${d.toFixed(1)})`);
  }
}

const culdesacRows = [];
const footprints = culdesacHouses.map((house) => ({
  house,
  collider: houseFootprint(house),
  yard: yardFootprint(house),
}));
for (const entry of footprints) {
  const { house } = entry;
  const t = (house.rotationY * Math.PI) / 180;
  const front = [-Math.sin(t), -Math.cos(t)];
  const toCentre = [CULDESAC.centre[0] - house.position[0], CULDESAC_Z - house.position[2]];
  const length = Math.hypot(toCentre[0], toCentre[1]);
  const facing = (front[0] * toCentre[0] + front[1] * toCentre[1]) / (length || 1);
  if (facing < 0.999) errors.push(`cul-de-sac house ${house.id} does not face the centre (dot ${facing.toFixed(4)})`);
  const roadDistance = polyDistance(entry.collider, AVENUE_POLY);
  const ringDistance =
    Math.min(...entry.yard.map(([x, z]) => Math.hypot(x - CULDESAC.centre[0], z - CULDESAC_Z))) - (CULDESAC.radius + 2.5);
  if (roadDistance < 4) errors.push(`cul-de-sac house ${house.id} collider is only ${roadDistance.toFixed(2)} m from the road/curb (need >= 4)`);
  if (ringDistance < 0) errors.push(`cul-de-sac house ${house.id} yard overlaps the cul-de-sac ring`);
  const radius = Math.hypot(house.position[0] - CULDESAC.centre[0], house.position[2] - CULDESAC_Z);
  culdesacRows.push({
    id: house.id,
    prefab: house.prefab,
    x: Number(house.position[0].toFixed(3)),
    z: Number(house.position[2].toFixed(3)),
    rotationY: house.rotationY,
    radius: Number(radius.toFixed(3)),
    facing: Number(facing.toFixed(4)),
    roadClearance: Number(roadDistance.toFixed(2)),
    ringClearance: Number(ringDistance.toFixed(2)),
  });
}

let minHouseClearance = Infinity;
let minYardClearance = Infinity;
for (let i = 0; i < footprints.length; i += 1) {
  for (let j = i + 1; j < footprints.length; j += 1) {
    const colliderDistance = polyDistance(footprints[i].collider, footprints[j].collider);
    const yardDistance = polyDistance(footprints[i].yard, footprints[j].yard);
    minHouseClearance = Math.min(minHouseClearance, colliderDistance);
    minYardClearance = Math.min(minYardClearance, yardDistance);
    if (colliderDistance < 10) {
      errors.push(
        `cul-de-sac houses ${footprints[i].house.id} <-> ${footprints[j].house.id} clearance ${colliderDistance.toFixed(2)} m < 10 m`
      );
    }
    if (yardDistance < 0) errors.push(`cul-de-sac yards overlap: ${footprints[i].house.id} <-> ${footprints[j].house.id}`);
  }
}
if (!Number.isFinite(minHouseClearance)) minHouseClearance = 0;
if (!Number.isFinite(minYardClearance)) minYardClearance = 0;

// street furniture around the bulb must not sit on the asphalt
for (const inst of layout.instances) {
  if (!(inst.tags || []).includes('culdesac') || inst.category !== 'prop') continue;
  const prefab = byId.get(inst.prefab);
  for (const c of prefab.colliders || []) {
    const d = Math.hypot(inst.position[0] + c.offset[0] - CULDESAC.centre[0], inst.position[2] + c.offset[2] - CULDESAC_Z);
    const half = Math.max(c.size[0], c.size[2]) / 2;
    if (d - half < CULDESAC.radius) errors.push(`cul-de-sac prop ${inst.id} stands on the roadway (r=${d.toFixed(2)})`);
  }
}

/* --------------------------------------------------- houses: shell + interior */
// Part 2 contract: six varied hollow house prefabs at realistic scale, each with interior
// partitions, reserved furniture slots and (two-storey) walkable stairs.
const HOUSE_SPECS = {
  house_pink_1story_open: { floors: 1, paletteKey: 'house_pink', wall: '#E8B4A0' },
  house_blue_2story_open: { floors: 2, paletteKey: 'house_blue', wall: '#7A9BB8' },
  house_beige_1story_open: { floors: 1, paletteKey: 'house_beige', wall: '#D4C4A8' },
  house_gray_1story_open: { floors: 1, paletteKey: 'house_gray', wall: '#C8C8C0' },
  house_white_2story_open: { floors: 2, paletteKey: 'house_white', wall: '#E8E6DC' },
  house_yellow_1story_open: { floors: 1, paletteKey: 'house_yellow', wall: '#E0D4A0' },
};
const STEP_HEIGHT = 0.26; // Character.stepHeight: taller risers are unclimbable
const stylePalette = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/prefabs/style_palette.json'), 'utf8')).palette;
const houseReport = [];

for (const [id, spec] of Object.entries(HOUSE_SPECS)) {
  const prefab = byId.get(id);
  if (!prefab) {
    errors.push(`missing house prefab ${id}`);
    continue;
  }
  if (prefab.category !== 'house') errors.push(`${id} category ${prefab.category} != house`);
  if ((stylePalette[spec.paletteKey] || '').toUpperCase() !== spec.wall.toUpperCase()) {
    errors.push(`${id} palette ${spec.paletteKey} = ${stylePalette[spec.paletteKey]} != ${spec.wall}`);
  }

  const two = spec.floors === 2;
  const body = prefab.bodyBbox;
  if (!body) {
    errors.push(`${id} has no bodyBbox`);
    continue;
  }
  const [bw, bh, bd] = body;
  const limits = two
    ? { w: [10, 12.05], d: [10, 12.05], h: [6.5, 7.55] }
    : { w: [10, 12.05], d: [9, 11.05], h: [4, 5.05] };
  if (bw < limits.w[0] || bw > limits.w[1]) errors.push(`${id} body width ${bw} outside ${limits.w.join('-')} m`);
  if (bd < limits.d[0] || bd > limits.d[1]) errors.push(`${id} body depth ${bd} outside ${limits.d.join('-')} m`);
  if (bh < limits.h[0] || bh > limits.h[1]) errors.push(`${id} body height ${bh} outside ${limits.h.join('-')} m`);

  const interior = prefab.interior;
  if (!interior) {
    errors.push(`${id} has no interior block`);
    continue;
  }
  if (interior.floors !== spec.floors) errors.push(`${id} interior floors ${interior.floors} != ${spec.floors}`);
  const needRooms = two ? ['living_kitchen', 'bedroom_1', 'bathroom_1', 'landing', 'bedroom_2'] : ['living_kitchen', 'bedroom_1', 'bathroom_1'];
  for (const room of needRooms) {
    if (!(interior.rooms || []).includes(room)) errors.push(`${id} interior is missing room ${room}`);
  }

  const partitions = prefab.colliders.filter((c) => c.name.startsWith('partition'));
  if (partitions.length < 3) errors.push(`${id} has ${partitions.length} partition colliders (need >= 3)`);
  if (!prefab.colliders.some((c) => c.name.startsWith('ceiling'))) errors.push(`${id} has no ceiling collider`);

  const slots = prefab.furnitureSlots || [];
  const slotTypes = new Set(slots.map((s) => s.type));
  for (const type of ['bed', 'sofa', 'table', 'kitchen']) {
    if (!slotTypes.has(type)) errors.push(`${id} furniture slots are missing type ${type}`);
  }
  const wallBoxes = prefab.colliders.filter((c) => c.name.startsWith('wall_') || c.name.startsWith('partition'));
  for (const slot of slots) {
    const [sx, sy, sz] = slot.position;
    const [ix0, ix1] = interior.interior.x;
    const [iz0, iz1] = interior.interior.z;
    if (sx < ix0 || sx > ix1 || sz < iz0 || sz > iz1) errors.push(`${id} slot ${slot.id} is outside the interior shell`);
    const level = slot.floor === 1 ? interior.upperFloorY : interior.floorY;
    if (Math.abs(sy - level) > EPS) errors.push(`${id} slot ${slot.id} y ${sy} != floor level ${level}`);
    const blocked = wallBoxes.some(
      (c) =>
        Math.abs(sx - c.offset[0]) < c.size[0] / 2 + 0.1 &&
        Math.abs(sz - c.offset[2]) < c.size[2] / 2 + 0.1 &&
        sy > c.offset[1] - c.size[1] / 2 - 0.05 &&
        sy < c.offset[1] + c.size[1] / 2 + 0.05
    );
    if (blocked) errors.push(`${id} slot ${slot.id} sits inside a wall`);
  }

  let stairReport = null;
  if (two) {
    const st = interior.stairs;
    if (!st) {
      errors.push(`${id} is two-storey but has no stairs`);
    } else {
      if (st.steps < 12) errors.push(`${id} stairs have ${st.steps} steps (need >= 12)`);
      if (st.rise > STEP_HEIGHT + 1e-6) errors.push(`${id} stair rise ${st.rise} exceeds stepHeight ${STEP_HEIGHT}`);
      if (Math.abs(st.topY - interior.upperFloorY) > EPS) errors.push(`${id} stair top ${st.topY} != upper floor ${interior.upperFloorY}`);
      if (Math.abs(st.bottomY - interior.floorY) > EPS) errors.push(`${id} stair bottom ${st.bottomY} != ground floor ${interior.floorY}`);

      const treads = prefab.colliders.filter((c) => c.name.startsWith('stair_') && !c.name.startsWith('stair_rail'));
      if (treads.length !== st.steps) errors.push(`${id} has ${treads.length} tread colliders for ${st.steps} steps`);
      const sortedTreads = [...treads].sort((a, b) => a.offset[1] - b.offset[1]);
      for (let i = 1; i < sortedTreads.length; i += 1) {
        const rise = sortedTreads[i].offset[1] - sortedTreads[i - 1].offset[1];
        if (Math.abs(rise - st.rise) > 2e-3) errors.push(`${id} tread ${i} rise ${rise.toFixed(3)} != ${st.rise}`);
      }
      if (!prefab.colliders.some((c) => c.name.startsWith('stair_rail'))) errors.push(`${id} stair well has no guard rail collider`);

      // the well must stay open: no slab may sit in the headroom above a tread
      const slabs = prefab.colliders.filter((c) => c.name.startsWith('upper_slab'));
      if (slabs.length < 3) errors.push(`${id} upper floor has ${slabs.length} slab pieces (need >= 3 around the well)`);
      let covered = false;
      for (const tread of treads) {
        const top = tread.offset[1] + tread.size[1] / 2;
        for (const slab of slabs) {
          const overlapX = Math.abs(tread.offset[0] - slab.offset[0]) < (tread.size[0] + slab.size[0]) / 2 - 0.02;
          const overlapZ = Math.abs(tread.offset[2] - slab.offset[2]) < (tread.size[2] + slab.size[2]) / 2 - 0.02;
          const above = slab.offset[1] - slab.size[1] / 2 > top + 0.05 && slab.offset[1] - slab.size[1] / 2 < top + 1.9;
          if (overlapX && overlapZ && above) covered = true;
        }
      }
      if (covered) errors.push(`${id} stair well is covered by the upper floor slab`);
      stairReport = { steps: st.steps, rise: st.rise, run: st.run, topY: st.topY, well: st.hole };
    }
  }

  houseReport.push({
    id,
    floors: spec.floors,
    body: body.join(' x '),
    bbox: prefab.bbox.join(' x '),
    rooms: (interior.rooms || []).length,
    partitions: partitions.length,
    slots: slots.length,
    stairs: stairReport,
  });
}

/* ------------------------------------------- STEP 2: doors, glass, stairs, store */
// Swing doors: every house and the store must ship hinged leaves as their own GLB node,
// with a matching closed-door collider and an entrance point outside the facade.
for (const [id, spec] of Object.entries(HOUSE_SPECS)) {
  const prefab = byId.get(id);
  if (!prefab) continue;
  const doors = prefab.doors || [];
  if (doors.length < 2) errors.push(`${id} has ${doors.length} swing doors (need front door + interior)`);
  const nodeNames = new Set(prefab.nodes || []);
  for (const door of doors) {
    if (!nodeNames.has(door.node)) errors.push(`${id} door ${door.id} node "${door.node}" is not in the GLB`);
    if (!(door.openAngle !== 0 && Math.abs(door.openAngle) <= 120)) errors.push(`${id} door ${door.id} openAngle ${door.openAngle}`);
    // the door collider is created by PrefabManager from this block (it is not baked into
    // the shell collider list), so validate its shape and its alignment with the hinge
    const dc = door.collider;
    if (!(dc.size[0] > 0.6 && dc.size[0] < 1.6 && dc.size[1] > 1.8 && dc.size[1] < 2.3 && dc.size[2] > 0.05)) {
      errors.push(`${id} door ${door.id} collider size ${dc.size.join('x')} is not a doorway box`);
    }
    const acrossZ = Math.abs(door.baseYaw) < 1;
    const offPlane = acrossZ ? Math.abs(dc.offset[2] - door.hinge[2]) : Math.abs(dc.offset[0] - door.hinge[0]);
    const alongPlane = acrossZ
      ? Math.abs(dc.offset[0] - (door.hinge[0] + door.size[0] / 2))
      : Math.abs(dc.offset[2] - (door.hinge[2] + door.size[0] / 2));
    if (offPlane > 0.2 || alongPlane > 0.1 || Math.abs(dc.offset[1] - (door.hinge[1] + door.size[1] / 2)) > 0.05) {
      errors.push(`${id} door ${door.id} collider is not aligned with its hinge`);
    }
    const [hx, , hz] = door.hinge;
    const [w, h] = door.size;
    if (!(w > 0.6 && w < 1.6)) errors.push(`${id} door ${door.id} width ${w} outside 0.6-1.6 m`);
    if (!(h > 1.8 && h < 2.3)) errors.push(`${id} door ${door.id} height ${h} outside 1.8-2.3 m`);
    if (!(hx > -7 && hx < 7 && hz > -8 && hz < 8)) errors.push(`${id} door ${door.id} hinge (${hx}, ${hz}) is outside the shell`);
  }
  const front = doors[0];
  if (front && front.entrance[2] > front.hinge[2]) errors.push(`${id} front door entrance must sit outside the -Z facade`);
  if (!(prefab.nodes || []).includes('GlassPanes')) errors.push(`${id} has no GlassPanes node (window panes need the glass material)`);

  const treads = prefab.colliders.filter((c) => c.name.startsWith('stair_') && !c.name.startsWith('stair_rail'));
  if (treads.length && !treads.every((c) => c.stair === true)) errors.push(`${id} stair treads must carry the stair flag`);
}

const storePrefab = byId.get('clothing_store');
if (!storePrefab) {
  errors.push('manifest is missing clothing_store');
} else {
  if (storePrefab.category !== 'building') errors.push(`clothing_store category ${storePrefab.category} != building`);
  const [sw, sh, sd] = storePrefab.bodyBbox || [0, 0, 0];
  if (sw < 9 || sw > 12) errors.push(`clothing_store width ${sw} outside 9-12 m`);
  if (sd < 7 || sd > 10) errors.push(`clothing_store depth ${sd} outside 7-10 m`);
  if (sh < 3.4 || sh > 5.2) errors.push(`clothing_store height ${sh} outside 3.4-5.2 m`);
  if ((storePrefab.doors || []).length < 1) errors.push('clothing_store has no entrance door');
  if ((storePrefab.furnitureSlots || []).length < 6) errors.push('clothing_store needs at least 6 furniture slots');
  if (!(storePrefab.nodes || []).includes('GlassPanes')) errors.push('clothing_store has no GlassPanes node');
  if (!storePrefab.colliders.some((c) => c.name === 'store_ceiling')) errors.push('clothing_store has no ceiling collider');
  const storeInstances = layout.instances.filter((i) => i.prefab === 'clothing_store');
  if (storeInstances.length !== 1) errors.push(`expected exactly one clothing_store instance, found ${storeInstances.length}`);
  const store = storeInstances[0];
  if (!store) {
    errors.push('clothing_store is not placed');
  } else {
    const [sx, , sz] = store.position;
    if (store.category !== 'building') errors.push('clothing_store instance must use the building category');
    if (!store.meta || store.meta.interact !== 'shop') errors.push('clothing_store instance needs meta.interact = shop');
    if (!store.meta || !store.meta.label) errors.push('clothing_store instance needs an Arabic prompt label');
    // storefront must look at the avenue and stay clear of the palm row / lamp line
    if (store.rotationY !== 90) errors.push(`clothing_store rotationY ${store.rotationY} != 90 (front faces the avenue)`);
    const storePoly = rectPoly(store.position, store.rotationY, sw / 2, -sd / 2, sd / 2);
    const palmInstances = layout.instances.filter((i) => i.prefab === 'palm_short');
    for (const palm of palmInstances) {
      if (polyDistance(storePoly, rectPoly(palm.position, palm.rotationY, 0.35, -0.35, 0.35)) < 1.0) {
        errors.push(`clothing_store is within 1 m of palm ${palm.id}`);
      }
    }
    for (const lamp of layout.instances.filter((i) => i.prefab === 'street_lamp' && i.id !== 'store_lamp')) {
      if (polyDistance(storePoly, rectPoly(lamp.position, lamp.rotationY, 0.4, -0.4, 0.4)) < 0.8) {
        errors.push(`clothing_store is within 0.8 m of lamp ${lamp.id}`);
      }
    }
    if (Math.abs(sx) < CURB_HALF + sw / 2) errors.push('clothing_store overlaps the avenue');
    const forecourt = layout.instances.filter((i) => i.id === 'store_parking');
    if (forecourt.length !== 1) errors.push('clothing_store is missing its parking forecourt');
    if (!layout.instances.some((i) => i.id === 'store_bench')) errors.push('clothing_store is missing its bench');
    if (!layout.instances.some((i) => i.id === 'store_lamp')) errors.push('clothing_store is missing its lamp');
    // the front fence must leave a gate wide enough to walk through
    const gatePanels = layout.instances
      .filter((i) => i.prefab === 'wood_fence_segment' && Math.abs(i.position[0] - 13.2) < 0.01 && i.position[2] > 24 && i.position[2] < 46)
      .sort((a, b) => a.position[2] - b.position[2]);
    let gateWidth = 0;
    for (let i = 1; i < gatePanels.length; i += 1) {
      gateWidth = Math.max(gateWidth, gatePanels[i].position[2] - gatePanels[i - 1].position[2] - 4.16);
    }
    if (gateWidth < 2.4) errors.push(`clothing_store front gate is only ${gateWidth.toFixed(2)} m wide`);
    if (Math.abs(sz - 35) > 12) warnings.push(`clothing_store moved to Z ${sz}`);
  }
}

/* ------------------------------------------------------------- abandoned dump lot */
const dumpPatch = layout.instances.filter((i) => i.prefab === 'dump_patch');
if (dumpPatch.length !== 1) {
  errors.push(`expected one dump_patch instance, found ${dumpPatch.length}`);
} else {
  const patch = dumpPatch[0];
  const patchPoly = rectPoly(patch.position, patch.rotationY, 7.5, -5, 5);
  const dumpProps = layout.instances.filter((i) => (i.tags || []).includes('dump') && i.prefab !== 'dump_patch' && i.prefab !== 'dirt_path');
  if (dumpProps.length < 10) errors.push(`dump lot has only ${dumpProps.length} props (need >= 10)`);
  for (const prop of dumpProps) {
    const def = byId.get(prop.prefab);
    if (!def) {
      errors.push(`dump prop ${prop.id} references unknown prefab ${prop.prefab}`);
      continue;
    }
    const poly = rectPoly(prop.position, prop.rotationY, def.bbox[0] / 2, def.bbox[2] / -2, def.bbox[2] / 2);
    if (prop.prefab !== 'broken_fence' && polyDistance(patchPoly, poly) > 0.6) {
      errors.push(`dump prop ${prop.id} (${prop.prefab}) sits outside the dirt patch`);
    }
  }
  const pile = layout.instances.filter((i) => i.id === 'dump_pile');
  if (pile.length !== 1 || !pile[0].meta || pile[0].meta.interact !== 'dump') {
    errors.push('dump lot is missing its meta.interact = dump anchor');
  }
  const paths = layout.instances.filter((i) => i.prefab === 'dirt_path');
  if (paths.length < 2) errors.push(`dump lot has ${paths.length} path pieces (need a kerb-to-lot run)`);
  const pathStarts = paths.map((p) => p.position[0] - (byId.get(p.prefab)?.bbox[0] ?? 0) / 2);
  if (Math.min(...pathStarts) > 11.5) errors.push('dump access path does not reach the avenue kerb');
  // the path must not cut a house, a driveway or the rear fence line
  for (const path of paths) {
    const def = byId.get(path.prefab);
    const pathPoly = rectPoly(path.position, path.rotationY, def.bbox[0] / 2, -def.bbox[2] / 2, def.bbox[2] / 2);
    for (const other of layout.instances) {
      if (!['house', 'garage', 'building'].includes(other.category)) continue;
      const od = byId.get(other.prefab);
      if (!od) continue;
      const poly = rectPoly(other.position, other.rotationY, od.bbox[0] / 2, od.bbox[2] / -2, od.bbox[2] / 2);
      if (polyDistance(pathPoly, poly) < 0.2) errors.push(`dump path ${path.id} runs into ${other.id}`);
    }
    if (Math.abs(path.position[2] + 102.6) < 1.6 && path.position[0] < 31.5) {
      errors.push(`dump path ${path.id} clips the rear fence line`);
    }
  }
}

/* ------------------------------------------------- inter-house gap dressing (Task 5) */
const walkways = layout.instances.filter((i) => i.prefab === 'walkway_pad');
if (walkways.length < 6) errors.push(`only ${walkways.length} side walkways between houses (need >= 6)`);
const houseRows = [-1, 1].map((side) =>
  layout.instances
    .filter(
      (i) =>
        i.category === 'house' &&
        !i.id.startsWith('culdesac_') &&
        !i.id.startsWith('cross_') &&
        !i.id.startsWith('loop_') &&
        !i.id.startsWith('north_') &&
        Math.sign(i.position[0]) === side
    )
    .sort((a, b) => a.position[2] - b.position[2])
);
let gapPairs = 0;
for (const row of houseRows) {
  for (let i = 1; i < row.length; i += 1) {
    const prev = row[i - 1];
    const next = row[i];
    const defPrev = byId.get(prev.prefab);
    const defNext = byId.get(next.prefab);
    const za = prev.position[2] + defPrev.bbox[2] / 2;
    const zb = next.position[2] - defNext.bbox[2] / 2;
    if (zb - za < 8 || zb - za > 60) continue;
    gapPairs += 1;
    const side = Math.sign(next.position[0]);
    const inGap = (inst) => inst.position[2] > za && inst.position[2] < zb && Math.sign(inst.position[0]) === side;
    if (!walkways.some(inGap)) errors.push(`no side walkway between ${prev.id} and ${next.id}`);
    const fences = layout.instances.filter((i) => i.prefab === 'wood_fence_segment' && Math.abs(Math.abs(i.position[0]) - 13.2) < 0.01 && inGap(i));
    // a 12 m gap is all gate: the walkway pad is the only thing that fits
    if (zb - za >= 14 && fences.length < 2) {
      errors.push(`street fence is missing across the ${prev.id}/${next.id} gap`);
    }
    // fences and walkways must never sit inside a driveway or a house
    for (const fence of fences) {
      const poly = rectPoly(fence.position, fence.rotationY, 0.1, -2.08, 2.08);
      for (const other of layout.instances) {
        if (!['house', 'garage', 'building'].includes(other.category)) continue;
        const od = byId.get(other.prefab);
        const polyOther = rectPoly(other.position, other.rotationY, od.bbox[0] / 2, od.bbox[2] / -2, od.bbox[2] / 2);
        if (polyDistance(poly, polyOther) < 0.15) errors.push(`gap fence ${fence.id} clips ${other.id}`);
      }
    }
  }
}
if (gapPairs < 6) errors.push(`only ${gapPairs} inter-house gaps were dressed (expected >= 6)`);

/* ------------------------------------------------------- houses: placement */
const houseInstances = layout.instances.filter((i) => i.category === 'house');
const usedHouseTypes = new Set(houseInstances.map((i) => i.prefab));
for (const id of Object.keys(HOUSE_SPECS)) {
  if (!usedHouseTypes.has(id)) errors.push(`house prefab ${id} exists but is never placed`);
}
for (const inst of houseInstances) {
  if (!HOUSE_SPECS[inst.prefab]) errors.push(`${inst.id} uses retired house prefab ${inst.prefab}`);
}
if (usedHouseTypes.size < 6) errors.push(`only ${usedHouseTypes.size} house types are in use (need 6)`);

const drivewayInstances = layout.instances.filter((i) => i.prefab === 'driveway_pad');
if (drivewayInstances.length !== houseInstances.length) {
  errors.push(`${drivewayInstances.length} driveway pads for ${houseInstances.length} houses`);
}
for (const house of houseInstances) {
  const pad = drivewayInstances.find(
    (d) => d.position[0] === house.position[0] && d.position[2] === house.position[2] && d.rotationY === house.rotationY
  );
  if (!pad) {
    errors.push(`house ${house.id} has no driveway pad aligned with its facade`);
    continue;
  }
  if ((house.tags || []).includes('culdesac')) continue;
  if ((house.tags || []).includes('loop')) {
    const kerb = rot([3.6, 0, -14.4], house.rotationY);
    const kx = house.position[0] + kerb[0];
    const kz = house.position[2] + kerb[2];
    const offX = Math.abs(kx - (layout.roadAxis.loop?.x ?? 96));
    const offZ = Math.abs(kz - (layout.roadAxis.loop?.z ?? -80));
    const off = Math.min(offX, offZ);
    if (off > 10.5 + 0.2 || off < 8 - 0.2) {
      errors.push(`driveway ${pad.id} kerb end ${off.toFixed(2)} m off its loop axis misses the sidewalk band`);
    }
    continue;
  }
  if ((house.tags || []).includes('cross')) {
    // the cross-street rows face the E-W street, so the pad runs along Z
    const kerb = rot([3.6, 0, -14.4], house.rotationY);
    const kerbZ = Math.abs(house.position[2] + kerb[2] - (layout.roadAxis.cross?.z ?? 96));
    if (kerbZ > 10.5 + 0.2 || kerbZ < 8 - 0.2) {
      errors.push(`driveway ${pad.id} kerb end at |z-96| = ${kerbZ.toFixed(2)} misses the cross sidewalk band`);
    }
    continue;
  }
  // kerb end of the pad (local x 3.6, z -14.4) must land on the avenue sidewalk band
  const kerb = rot([3.6, 0, -14.4], house.rotationY);
  const kerbX = Math.abs(house.position[0] + kerb[0]);
  if (kerbX > CURB_HALF + 0.2 || kerbX < AVENUE_HALF - 0.2) {
    errors.push(`driveway ${pad.id} kerb end at |x| = ${kerbX.toFixed(2)} misses the sidewalk band`);
  }
}

/* -------------------------------------------------------------- instanced props */
const instancedProps = layout.instances.filter((i) => i.instanced);
if (instancedProps.length !== layout.stats.instancedProps) {
  errors.push(`stats.instancedProps ${layout.stats.instancedProps} != actual ${instancedProps.length}`);
}
if (instancedProps.length === 0) errors.push('layout has no instanced props');
for (const inst of instancedProps) {
  const prefab = byId.get(inst.prefab);
  if (!prefab) continue;
  if (Math.abs(inst.position[0]) < 1e-6 && Math.abs(inst.position[2]) < 1e-6) {
    errors.push(`instanced prop ${inst.id} sits at the world origin`);
  }
  const onAvenue =
    Math.abs(inst.position[0]) + prefab.bbox[0] / 2 <= AVENUE_HALF &&
    inst.position[2] < layout.roadAxis.fromZ &&
    inst.position[2] > layout.roadAxis.toZ;
  const onBulb =
    Math.hypot(inst.position[0] - CULDESAC.centre[0], inst.position[2] - CULDESAC_Z) - prefab.bbox[0] / 2 < CULDESAC.radius;
  if (onAvenue || onBulb) errors.push(`instanced prop ${inst.id} (${inst.prefab}) stands on the roadway`);
}

// no instanced prop may collapse onto the world origin (the old InstancedMesh material bug)
for (const inst of instancedProps) {
  if (Math.abs(inst.position[0]) < 0.5 && Math.abs(inst.position[2]) < 0.5) {
    errors.push(`instanced prop ${inst.id} (${inst.prefab}) sits at the world origin`);
  }
}

/* ------------------------------------------------------ A2: prop inventory */
// Every prefab that the layout places must be a real, visible mesh with colliders attached:
// the earlier bug left instanced batches rendering invisibly while their bodies stayed live.
const inventory = new Map();
for (const inst of layout.instances) {
  const prefab = byId.get(inst.prefab);
  if (!prefab) continue;
  const row = inventory.get(inst.prefab) || {
    id: inst.prefab,
    count: 0,
    instanced: 0,
    colliders: (prefab.colliders || []).length,
    triangles: prefab.triangles,
    nodes: (prefab.nodes || []).length,
    shadow: 0,
  };
  row.count += 1;
  if (inst.instanced) row.instanced += 1;
  if (inst.shadow !== false) row.shadow += 1;
  inventory.set(inst.prefab, row);
}
// flat paving and background terrain are ground cover: they need no body of their own
const NO_COLLIDER_OK = new Set(['driveway_pad', 'parking_pad', 'dump_patch', 'dirt_path', 'walkway_pad', 'bush']);
for (const row of inventory.values()) {
  if (row.nodes < 1 || row.triangles < 1) errors.push(`prefab ${row.id} has no renderable node`);
  const prefab = byId.get(row.id);
  const decorative = prefab && (prefab.category === 'terrain' || prefab.decal === true || NO_COLLIDER_OK.has(row.id));
  if (row.colliders < 1 && !decorative) {
    errors.push(`prefab ${row.id} is placed but has no collider (invisible collider risk)`);
  }
}
for (const inst of instancedProps) {
  const row = inventory.get(inst.prefab);
  if (row && row.instanced !== row.count) {
    errors.push(`prefab ${inst.prefab} mixes instanced and non-instanced instances`);
  }
}

/* --------------------------------------------- palms, hills, environment pass */
const PALM_PREFAB_ID = 'palm_short';
const palms = layout.instances.filter((i) => i.prefab === PALM_PREFAB_ID);
const palmDef = byId.get(PALM_PREFAB_ID);
if (!palmDef) {
  errors.push(`manifest is missing ${PALM_PREFAB_ID}`);
} else {
  if (!(palmDef.colliders || []).length) errors.push(`${PALM_PREFAB_ID} exposes no trunk collider`);
  if (!(palmDef.bbox[1] >= 4 && palmDef.bbox[1] <= 6)) {
    errors.push(`${PALM_PREFAB_ID} height ${palmDef.bbox[1]} m is outside the 4-6 m short-palm range`);
  }
  if (palmDef.triangles > 260) errors.push(`${PALM_PREFAB_ID} is ${palmDef.triangles} tris (budget 260)`);
}
// Four districts share the palm budget. Palms are instanced per 250 m chunk (two draw
// calls each) and carry two static bodies, and the physics world runs SAPBroadphase, so
// the ceiling guards scene memory rather than collision cost.
if (palms.length < 80 || palms.length > 220) {
  errors.push(`palm count ${palms.length} is outside the 80-220 budget`);
}
if (layout.stats.palms !== palms.length) {
  errors.push(`stats.palms ${layout.stats.palms} != actual ${palms.length}`);
}
const PLAZA_ASPHALT_R = 14.5;
const palmOnAsphalt = (x, z) =>
  (Math.abs(x) < CURB_HALF && z > layout.roadAxis.fromZ && z < layout.roadAxis.toZ) ||
  Math.hypot(x - CULDESAC.centre[0], z - CULDESAC.centre[2]) < PLAZA_ASPHALT_R;
for (const palm of palms) {
  const [x, , z] = palm.position;
  if (Math.abs(x) < 0.5 && Math.abs(z) < 0.5) errors.push(`palm ${palm.id} sits at the world origin`);
  if (!(palm.scale >= 0.8 && palm.scale <= 1.05)) errors.push(`palm ${palm.id} scale ${palm.scale} outside 0.8-1.05`);
  if (palmOnAsphalt(x, z)) errors.push(`palm ${palm.id} stands on asphalt at (${x}, ${z})`);
  if (Math.abs(z - (bridge.z ?? -210)) < 10 && Math.abs(x) < 30) errors.push(`palm ${palm.id} sits in the overpass footprint`);
}
// The background hill ring was removed: it fought the fog horizon and cost five draw
// calls for scenery nobody could reach. Nothing may reintroduce it.
const hills = layout.instances.filter((i) => i.category === 'terrain' || i.prefab.startsWith('terrain_hill'));
if (hills.length !== 0) errors.push(`found ${hills.length} terrain/hill instances (the hill ring is retired)`);
if ('hills' in (layout.stats || {})) errors.push('stats.hills must be removed from the layout');
if ('hills' in (layout.terrain || {})) errors.push('terrain.hills must be removed from the layout');
if (manifest.prefabs.some((p) => p.category === 'terrain')) errors.push('manifest still ships terrain/hill prefabs');
const hillDir = path.join(root, 'public/assets/prefabs/terrain');
if (fs.existsSync(hillDir) && fs.readdirSync(hillDir).length > 0) {
  errors.push('public/assets/prefabs/terrain still contains GLB files');
}

// environment contract: the layout is the single source of truth for sky/fog/light tuning
const env = layout.environment || {};
const envExpect = {
  sunIntensity: 0.85,
  hemiIntensity: 0.55,
  sunElevationDeg: 45,
  fogNear: 150,
  fogFar: 600,
  exposure: 0.95,
};
for (const [key, value] of Object.entries(envExpect)) {
  if (env[key] !== value) errors.push(`environment.${key} is ${env[key]} (expected ${value})`);
}
for (const [key, value] of Object.entries({ fogColor: '#dce8f0', skyTop: '#8fbce0', skyHorizon: '#dce8f0', sun: '#fff4e0', hemiSky: '#a8c8e8', hemiGround: '#8f9a78' })) {
  if (String(env[key] || '').toLowerCase() !== value) errors.push(`environment.${key} is ${env[key]} (expected ${value})`);
}
if (!env.shadow || env.shadow.radius !== 2) errors.push('environment.shadow.radius must be 2');
if (!env.shadow || env.shadow.bias !== -0.0005) errors.push('environment.shadow.bias must be -0.0005');
if (!env.shadow || env.shadow.normalBias !== 0.03) errors.push('environment.shadow.normalBias must be 0.03');
if (String(env.ambient || '').toLowerCase() !== '#ffe9cf') errors.push('environment.ambient must be #ffe9cf (interior fill)');
if (env.ambientIntensity !== 0.42) errors.push('environment.ambientIntensity must be 0.42');
const terrainCfg = layout.terrain || {};
for (const [key, value] of Object.entries({ grass: '#7ba55c', grassLight: '#8fb86a', grassDark: '#6b9550' })) {
  if (String(terrainCfg[key] || '').toLowerCase() !== value) errors.push(`terrain.${key} is ${terrainCfg[key]} (expected ${value})`);
}
if (!terrainCfg.palms || terrainCfg.palms.prefab !== PALM_PREFAB_ID) errors.push('terrain.palms contract is missing');

/* ---------------------------------------------------- deterministic placement */
// No Math.random anywhere in the layout pipeline or the runtime placement code.
const noRandomFiles = [
  'scripts/build-layout.mjs',
  'scripts/build-prefabs.mjs',
  ...fs.readdirSync(path.join(root, 'scripts/prefabs')).map((f) => `scripts/prefabs/${f}`),
  'src/ts/world/prefabs/PrefabManager.ts',
  'src/ts/world/prefabs/DoorController.ts',
  'src/ts/world/prefabs/Interactable.ts',
  'src/PromptUI.ts',
  'src/ts/world/GrassField.ts',
  'src/ts/maps/southeast_box/SoutheastBoxMap.ts',
];
for (const rel of noRandomFiles) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) continue;
  // ignore comments: the codebase documents "no Math.random" in several headers
  const code = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !(trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*'));
    })
    .join('\n');
  if (code.includes('Math.random')) errors.push(`${rel} uses Math.random (placement must stay deterministic)`);
}

/* ------------------------------------------------- runtime feature contract */
// The terrain / lighting / grounding work is source-level, so assert the code that
// implements it is present and that the debug-only helpers stay off by default.
const sourceChecks = [
  {
    file: 'src/ts/maps/southeast_box/SoutheastBoxMap.ts',
    must: ['createGrassTexture', 'paintGrassTint', 'GrassField', 'MeshLambertMaterial'],
    mustNot: ['createGridTexture'],
  },
  {
    file: 'src/ts/world/GrassField.ts',
    must: ['InstancedMesh', 'hash01', 'CULL_RADIUS', 'csm.setupMaterial'],
    mustNot: [],
  },
  {
    file: 'src/ts/world/prefabs/PrefabManager.ts',
    must: ['cb_lowpoly_instanced', 'this.material.clone()', 'csm.setupMaterial'],
    mustNot: ['Math.random'],
  },
  {
    file: 'src/ts/world/Sky.ts',
    must: [
      'GradientSkyShader',
      '0xfff4e0',
      'shadow.bias = -0.0005',
      'shadow.normalBias = 0.03',
      'shadow.radius = 2',
      'depthWrite: false',
      'AmbientLight',
      'focusSunShadow',
      'SUN_SHADOW_HALF',
    ],
    mustNot: ["lib/shaders/SkyShader'"],
  },
  {
    file: 'src/lib/shaders/GradientSkyShader.js',
    must: ['topColor', 'horizonColor', 'sunColor'],
    mustNot: [],
  },
  {
    file: 'src/ts/maps/southeast_box/SoutheastBoxMap.ts',
    must: ['spawnYardDirt', '0xdce8f0', 'YardDirt'],
    mustNot: [],
  },
  { file: 'src/ts/characters/ContactShadow.ts', must: ['class ContactShadow', 'polygonOffset'], mustNot: [] },
  { file: 'src/ts/characters/Character.ts', must: ['stepProbe', 'stepHeight', 'stepOffsetY', 'contactShadow'], mustNot: [] },
  { file: 'src/ts/world/World.ts', must: ['Debug_Physics: false'], mustNot: [] },
  {
    // A6/A7: camera raycast pull-in, ground clamp and a near plane that matches the margin
    file: 'src/ts/core/CameraOperator.ts',
    must: ['resolveWallCollision', 'clampAboveGround', 'CAMERA_WALL_MARGIN', 'CAMERA_GROUND_MARGIN', 'raycastClosest'],
    mustNot: [],
  },
  {
    // A9: anti-aliasing, capped pixel ratio and sRGB output
    file: 'src/ts/world/World.ts',
    must: [
      'antialias: true',
      'setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))',
      'sRGBEncoding',
      'PCFSoftShadowMap',
    ],
    mustNot: [],
  },
  {
    // A1/A2: instanced batches keep a real bounding sphere and stream with their chunk
    file: 'src/ts/world/prefabs/PrefabManager.ts',
    must: ['boundingSphere', 'frustumCulled', 'registerChunk', 'cb_lowpoly_instanced'],
    mustNot: [],
  },
  { file: 'src/ts/maps/southeast_box/SoutheastBoxMap.ts', must: ['anisotropy = 4'], mustNot: [] },
  { file: 'scripts/prefabs/houses.mjs', must: ['railingX', 'railingZ', 'furnitureSlots', 'doorLeaf'], mustNot: [] },
  {
    // STEP 2: hinged swing doors with a real collider that is switched off while open
    file: 'src/ts/world/prefabs/DoorController.ts',
    must: ['DOOR_DURATION', 'collisionFilterMask', 'baseYaw', 'openAngle', 'isActorInDoorway', 'فتح الباب'],
    mustNot: ['Math.random'],
  },
  {
    // STEP 2: one contextual Arabic prompt serves doors, garage, store and dump lot
    file: 'src/PromptUI.ts',
    must: ['interactables', 'actionLabel', 'activate()', 'garage-ui'],
    mustNot: ['Math.random'],
  },
  {
    file: 'src/ts/world/prefabs/Interactable.ts',
    must: ['PromptKind', 'ZoneInteractable', 'craybox:interact'],
    mustNot: ['Math.random'],
  },
  {
    // STEP 2: doors, glass and interaction zones are wired from the manifest
    file: 'src/ts/world/prefabs/PrefabManager.ts',
    must: ['spawnDoors', 'glassMaterial', 'ZoneInteractable', 'interactables', 'isStair'],
    mustNot: [],
  },
  { file: 'src/ts/characters/Character.ts', must: ['stepIsStair', 'onStairs'], mustNot: [] },
  { file: 'scripts/prefabs/geomkit.mjs', must: ['shedRoof', 'boxMinMaxFaces', 'innerColor'], mustNot: [] },
];
for (const check of sourceChecks) {
  const file = path.join(root, check.file);
  if (!fs.existsSync(file)) {
    errors.push(`missing runtime source: ${check.file}`);
    continue;
  }
  const text = fs.readFileSync(file, 'utf8');
  for (const needle of check.must) {
    if (!text.includes(needle)) errors.push(`${check.file} is missing "${needle}"`);
  }
  for (const needle of check.mustNot) {
    if (text.includes(needle)) errors.push(`${check.file} still contains "${needle}"`);
  }
}

/* ------------------------------------------------------------------- stats */
const triangles = layout.instances.reduce((sum, inst) => {
  const p = byId.get(inst.prefab);
  if (!p) return sum;
  return sum + p.triangles;
}, 0);
const instanced = new Set(instancedProps.map((i) => i.prefab));

console.log(`prefabs in manifest : ${manifest.prefabs.length} (${(manifest.totals.bytes / 1024).toFixed(1)} KB)`);
console.log(`layout instances    : ${layout.instances.length}`);
console.log(`  houses            : ${layout.instances.filter((i) => i.category === 'house').length} (cul-de-sac ${culdesacHouses.length})`);
console.log(`  road pieces       : ${layout.instances.filter((i) => i.category === 'road').length}`);
console.log(`  props             : ${layout.instances.filter((i) => i.category === 'prop').length} (instanced ${instancedProps.length})`);
console.log(`unique instanced    : ${[...instanced].join(', ')}`);
console.log(
  `palms / hills       : ${palms.length} palms (verge ${palms.filter((p) => p.tags.includes('verge')).length}, plaza ${palms.filter((p) => p.tags.includes('plaza')).length}, yard ${palms.filter((p) => p.tags.includes('yard')).length}), ${hills.length} hills`
);
console.log(`naive triangles     : ${triangles} (before instancing/batching)`);
console.log(`world colliders     : ${worldBoxes.length}`);
console.log(`prefab normals      : ${normalCount} (all unit length)`);
console.log(
  `bridge modules      : ${segments.length} x ${moduleLength} m, deck underside ${bridge.deckUndersideY} m, surface ${deckSurfaceY} m`
);
console.log(`pier columns        : ${pierRows.length}`);
for (const pier of pierRows) console.log(`  ${pier.module}: X=${pier.x} Z=${pier.z} footprint ${pier.footprint} baseY=${pier.baseY}`);
console.log(
  `cul-de-sac houses   : ${culdesacHouses.length} (min collider clearance ${minHouseClearance.toFixed(2)} m, min yard gap ${minYardClearance.toFixed(2)} m)`
);
for (const row of culdesacRows) {
  console.log(
    `  ${row.id} ${row.prefab} @ (${row.x}, ${row.z}) rotY=${row.rotationY} R=${row.radius} facing=${row.facing} roadClearance=${row.roadClearance} m`
  );
}
console.log(`house prefabs       : ${houseReport.length} varied styles (${houseReport.filter((h) => h.floors === 2).length} two-storey)`);
for (const h of houseReport) {
  const st = h.stairs ? ` stairs ${h.stairs.steps}x${h.stairs.rise} m -> y ${h.stairs.topY}` : '';
  console.log(`  ${h.id.padEnd(24)} ${h.floors}F body ${h.body} rooms ${h.rooms} partitions ${h.partitions} slots ${h.slots}${st}`);
}
console.log(`house placement     : ${houseInstances.length} houses, ${usedHouseTypes.size} types, ${drivewayInstances.length} driveway pads`);
console.log(
  `step 2 content      : ${layout.instances.filter((i) => i.category === 'building').length} building (store), ` +
    `${manifest.prefabs.reduce((n, p) => n + (p.doors || []).length, 0)} swing door leaves, ` +
    `${layout.instances.filter((i) => (i.tags || []).includes('dump')).length} dump-lot pieces, ` +
    `${layout.instances.filter((i) => i.prefab === 'walkway_pad').length} side walkways`
);
console.log(
  `interaction anchors : ${layout.instances.filter((i) => i.meta && i.meta.interact).map((i) => `${i.id}(${i.meta.interact})`).join(', ')}`
);
console.log(`prefab inventory    : ${inventory.size} types placed`);
for (const row of [...inventory.values()].sort((a, b) => b.count - a.count)) {
  const mode = row.instanced === row.count ? 'instanced' : row.instanced ? 'mixed' : 'group';
  console.log(
    `  ${row.id.padEnd(24)} n=${String(row.count).padEnd(4)} ${mode.padEnd(9)} colliders=${String(row.colliders).padEnd(3)} tris=${row.triangles}`
  );
}
console.log(`errors              : ${errors.length}`);
for (const e of errors.slice(0, 40)) console.log('  ✖', e);
for (const w of warnings.slice(0, 10)) console.log('  ! ', w);
process.exit(errors.length === 0 ? 0 : 1);
