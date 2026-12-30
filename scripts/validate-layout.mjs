// STEP 4 validation — run with `node scripts/validate-layout.mjs`.
// Verifies bounds, prefab references, rotation range, collider overlaps and that
// the garage opening stays free of colliders.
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

const rot = (v, deg) => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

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
      solid: inst.category !== 'prop' || ['fence', 'palm', 'lamp', 'hydrant', 'bin'].some((t) => (inst.tags || []).includes(t)),
    });
  }
}

// --- collider overlap (solid objects only, props vs props tolerated) ----------
const EPS = 0.12;
const overlaps = (a, b) => {
  for (let i = 0; i < 3; i += 1) {
    if (Math.abs(a.center[i] - b.center[i]) > (a.size[i] + b.size[i]) / 2 - EPS) return false;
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

// --- prefab GLB normals must be unit length ---------------------------------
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

let normalCount = 0;
for (const prefab of manifest.prefabs) {
  const file = path.join(root, 'public/assets/prefabs', prefab.file);
  if (!fs.existsSync(file)) {
    errors.push(`missing prefab file: ${prefab.file}`);
    continue;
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

// --- stats -----------------------------------------------------------------
const triangles = layout.instances.reduce((sum, inst) => {
  const p = byId.get(inst.prefab);
  if (!p) return sum;
  return sum + p.triangles;
}, 0);
const instanced = new Set(layout.instances.filter((i) => i.instanced).map((i) => i.prefab));

console.log(`prefabs in manifest : ${manifest.prefabs.length} (${(manifest.totals.bytes / 1024).toFixed(1)} KB)`);
console.log(`layout instances    : ${layout.instances.length}`);
console.log(`unique instanced    : ${[...instanced].join(', ')}`);
console.log(`naive triangles     : ${triangles} (before instancing/batching)`);
console.log(`world colliders     : ${worldBoxes.length}`);
console.log(`prefab normals      : ${normalCount} (all unit length)`);
console.log(`errors              : ${errors.length}`);
for (const e of errors.slice(0, 25)) console.log('  ✖', e);
for (const w of warnings.slice(0, 10)) console.log('  ! ', w);
process.exit(errors.length === 0 ? 0 : 1);
