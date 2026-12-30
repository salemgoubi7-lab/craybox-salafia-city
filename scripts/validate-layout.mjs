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

// no palm_tree / bush instances remain anywhere in the district
for (const banned of ['palm_tree', 'bush']) {
  const found = layout.instances.filter((i) => i.prefab === banned);
  if (found.length) errors.push(`${found.length} ${banned} instances must be removed from the layout`);
}

// avenue tiles must reach the cul-de-sac neck without gaps
const avenueTiles = layout.instances
  .filter((i) => i.prefab === 'avenue_straight_16m')
  .sort((a, b) => b.position[2] - a.position[2]);
const tileLength = byId.get('avenue_straight_16m')?.bbox[2] ?? 16;
if (avenueTiles.length < 2) errors.push('avenue has too few tiles');
for (let i = 1; i < avenueTiles.length; i += 1) {
  const step = avenueTiles[i - 1].position[2] - avenueTiles[i].position[2];
  if (Math.abs(step - tileLength) > EPS) errors.push(`avenue tiles ${avenueTiles[i - 1].id}->${avenueTiles[i].id} gap ${step}`);
}
if (avenueTiles.length) {
  const southEdge = avenueTiles[avenueTiles.length - 1].position[2] - tileLength / 2;
  if (Math.abs(southEdge - layout.roadAxis.toZ) > EPS) errors.push(`avenue south edge ${southEdge} != ${layout.roadAxis.toZ}`);
  if (culdesacInst && Math.abs(southEdge - culdesacInst.position[2]) > EPS) errors.push('avenue does not meet the cul-de-sac neck');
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
  if (roadDistance < 3) errors.push(`cul-de-sac house ${house.id} collider is only ${roadDistance.toFixed(2)} m from the road/curb`);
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
    if (colliderDistance < 3) {
      errors.push(
        `cul-de-sac houses ${footprints[i].house.id} <-> ${footprints[j].house.id} clearance ${colliderDistance.toFixed(2)} m < 3 m`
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
if (palms.length < 80 || palms.length > 120) {
  errors.push(`palm count ${palms.length} is outside the 80-120 budget`);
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
const hills = layout.instances.filter((i) => i.category === 'terrain');
if (hills.length < 3) errors.push(`expected at least 3 background hills, found ${hills.length}`);
for (const hill of hills) {
  const [x, , z] = hill.position;
  if (Math.abs(x) < 200 && Math.abs(z) < 200) errors.push(`hill ${hill.id} is inside the playable core (${x}, ${z})`);
  if (hill.shadow !== false) errors.push(`hill ${hill.id} must not cast shadows`);
}
if (layout.stats.hills !== hills.length) {
  errors.push(`stats.hills ${layout.stats.hills} != actual ${hills.length}`);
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
if (!env.shadow || env.shadow.radius !== 4) errors.push('environment.shadow.radius must be 4');
const terrainCfg = layout.terrain || {};
for (const [key, value] of Object.entries({ grass: '#7ba55c', grassLight: '#8fb86a', grassDark: '#6b9550' })) {
  if (String(terrainCfg[key] || '').toLowerCase() !== value) errors.push(`terrain.${key} is ${terrainCfg[key]} (expected ${value})`);
}
if (!terrainCfg.palms || terrainCfg.palms.prefab !== PALM_PREFAB_ID) errors.push('terrain.palms contract is missing');
if (!Array.isArray(terrainCfg.hills) || terrainCfg.hills.length !== hills.length) {
  errors.push('terrain.hills does not list every hill instance');
}

/* ---------------------------------------------------- deterministic placement */
// No Math.random anywhere in the layout pipeline or the runtime placement code.
const noRandomFiles = [
  'scripts/build-layout.mjs',
  'scripts/build-prefabs.mjs',
  ...fs.readdirSync(path.join(root, 'scripts/prefabs')).map((f) => `scripts/prefabs/${f}`),
  'src/ts/world/prefabs/PrefabManager.ts',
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
    must: ['GradientSkyShader', '0xfff4e0', 'shadow.radius = 4', 'depthWrite: false'],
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
console.log(`errors              : ${errors.length}`);
for (const e of errors.slice(0, 40)) console.log('  ✖', e);
for (const w of warnings.slice(0, 10)) console.log('  ! ', w);
process.exit(errors.length === 0 ? 0 : 1);
