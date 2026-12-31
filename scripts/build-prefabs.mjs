// STEP 2 — compiles every prefab to public/assets/prefabs/**/*.glb plus the
// shared style palette and the collider manifest. Offline + deterministic:
// run `node scripts/build-prefabs.mjs` (wired as `npm run build:prefabs`).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { writeGLB } from './prefabs/glb.mjs';
import { PALETTE, STYLE_BIBLE, MATERIALS } from './prefabs/palette.mjs';
import { C } from './prefabs/geomkit.mjs';
import {
  buildAvenueCulDeSac60,
  buildAvenueCross16, buildAvenueStraight, buildStreetEnd20,
  buildDrivewayPad,
  buildOverpassAbutment,
  buildOverpassBridge,
} from './prefabs/roads.mjs';
import {
  buildGarage,
  buildHouseBeige1Story,
  buildHouseBlue2Story,
  buildHouseGray1Story,
  buildHousePink1Story,
  buildHouseWhite2Story,
  buildHouseYellow1Story,
} from './prefabs/houses.mjs';
import {
  buildBench,
  buildBush,
  buildChainFence,
  buildFireHydrant,
  buildPalmShort,
  buildParkingPad,
  buildStreetLamp,
  buildTrashBin,
  buildWalkwayPad,
  buildWoodFence,
} from './prefabs/props.mjs';
import { buildClothingStore } from './prefabs/store.mjs';
import {
  buildBarrel,
  buildBrokenFence,
  buildCardboardBox,
  buildCarWreck,
  buildDirtPath,
  buildDumpPatch,
  buildDumpPile,
  buildDumpster,
  buildTrashBag,
  buildTyre,
} from './prefabs/dump.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/assets/prefabs');

const PREFABS = [
  { id: 'avenue_straight_16m', file: 'roads/avenue_straight_16m.glb', category: 'road', build: buildAvenueStraight },
  { id: 'avenue_cross_16m', file: 'roads/avenue_cross_16m.glb', category: 'road', build: buildAvenueCross16 },
  { id: 'street_end_20m', file: 'roads/street_end_20m.glb', category: 'road', build: buildStreetEnd20 },
  { id: 'avenue_culdesac_60m', file: 'roads/avenue_culdesac_60m.glb', category: 'road', build: buildAvenueCulDeSac60 },
  { id: 'overpass_bridge_30m', file: 'roads/overpass_bridge_30m.glb', category: 'road', build: buildOverpassBridge },
  { id: 'overpass_abutment', file: 'roads/overpass_abutment.glb', category: 'road', build: buildOverpassAbutment },
  {
    id: 'house_pink_1story_open',
    file: 'houses/house_pink_1story_open.glb',
    category: 'house',
    build: buildHousePink1Story,
  },
  {
    id: 'house_blue_2story_open',
    file: 'houses/house_blue_2story_open.glb',
    category: 'house',
    build: buildHouseBlue2Story,
  },
  {
    id: 'house_beige_1story_open',
    file: 'houses/house_beige_1story_open.glb',
    category: 'house',
    build: buildHouseBeige1Story,
  },
  {
    id: 'house_gray_1story_open',
    file: 'houses/house_gray_1story_open.glb',
    category: 'house',
    build: buildHouseGray1Story,
  },
  {
    id: 'house_white_2story_open',
    file: 'houses/house_white_2story_open.glb',
    category: 'house',
    build: buildHouseWhite2Story,
  },
  {
    id: 'house_yellow_1story_open',
    file: 'houses/house_yellow_1story_open.glb',
    category: 'house',
    build: buildHouseYellow1Story,
  },
  { id: 'driveway_pad', file: 'roads/driveway_pad.glb', category: 'prop', build: buildDrivewayPad },
  { id: 'garage_open_door', file: 'houses/garage_open_door.glb', category: 'garage', build: buildGarage },
  { id: 'palm_short', file: 'props/palm_short.glb', category: 'prop', build: buildPalmShort },
  { id: 'wood_fence_segment', file: 'props/wood_fence_segment.glb', category: 'prop', build: buildWoodFence },
  { id: 'chain_fence_segment', file: 'props/chain_fence_segment.glb', category: 'prop', build: buildChainFence },
  { id: 'street_lamp', file: 'props/street_lamp.glb', category: 'prop', build: buildStreetLamp },
  { id: 'fire_hydrant', file: 'props/fire_hydrant.glb', category: 'prop', build: buildFireHydrant },
  { id: 'trash_bin', file: 'props/trash_bin.glb', category: 'prop', build: buildTrashBin },
  { id: 'bench', file: 'props/bench.glb', category: 'prop', build: buildBench },
  { id: 'bush', file: 'props/bush.glb', category: 'prop', build: buildBush },
  { decal: true, id: 'parking_pad', file: 'lots/parking_pad.glb', category: 'prop', build: buildParkingPad },
  { decal: true, id: 'walkway_pad', file: 'lots/walkway_pad.glb', category: 'prop', build: buildWalkwayPad },
  { decal: true, id: 'dirt_path', file: 'lots/dirt_path.glb', category: 'prop', build: buildDirtPath },
  { decal: true, id: 'dump_patch', file: 'lots/dump_patch.glb', category: 'prop', build: buildDumpPatch },
  { id: 'trash_bag', file: 'dump/trash_bag.glb', category: 'prop', build: buildTrashBag },
  { id: 'barrel', file: 'dump/barrel.glb', category: 'prop', build: buildBarrel },
  { id: 'tyre', file: 'dump/tyre.glb', category: 'prop', build: buildTyre },
  { id: 'cardboard_box', file: 'dump/cardboard_box.glb', category: 'prop', build: buildCardboardBox },
  { id: 'dumpster', file: 'dump/dumpster.glb', category: 'prop', build: buildDumpster },
  { id: 'car_wreck', file: 'dump/car_wreck.glb', category: 'prop', build: buildCarWreck },
  { id: 'broken_fence', file: 'dump/broken_fence.glb', category: 'prop', build: buildBrokenFence },
  { id: 'dump_pile', file: 'dump/dump_pile.glb', category: 'prop', build: buildDumpPile },
  { id: 'clothing_store', file: 'buildings/clothing_store.glb', category: 'building', build: buildClothingStore },
];

const round = (v) => Math.round(v * 1000) / 1000;

function compile(def) {
  const built = def.build();
  const translation = {};
  for (const node of built.nodes) {
    if (node.translation) translation[node.name] = node.translation;
  }
  const glb = writeGLB(built.nodes, MATERIALS.cb_lowpoly);

  const target = path.join(outDir, def.file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, glb);

  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  let vertices = 0;
  for (const node of built.nodes) {
    const t = translation[node.name] || [0, 0, 0];
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i], node.buf.min[i] + t[i]);
      max[i] = Math.max(max[i], node.buf.max[i] + t[i]);
    }
    triangles += node.buf.triangleCount;
    vertices += node.buf.vertexCount;
  }

  return {
    id: def.id,
    file: def.file,
    category: def.category,
    pivot: built.pivot || 'bottom_center',
    bbox: [round(max[0] - min[0]), round(max[1] - min[1]), round(max[2] - min[2])],
    bboxMin: min.map(round),
    bboxMax: max.map(round),
    nodes: built.nodes.map((n) => n.name),
    triangles,
    vertices,
    bytes: glb.byteLength,
    material: MATERIALS.cb_lowpoly.name,
    colliders: (built.colliders || []).map((c, i) => ({
      name: c.name || `wall_${i}`,
      shape: 'box',
      size: (c.size || [c.w, c.h, c.d]).map(round),
      offset: (c.offset || [c.x, c.y, c.z]).map(round),
      ...(c.rotationY !== undefined ? { rotationY: round(c.rotationY) } : {}),
      ...(c.stair ? { stair: true } : {}),
    })),
    ...(built.doorCollider
      ? {
          doorCollider: {
            ...built.doorCollider,
            size: built.doorCollider.size.map(round),
            offset: built.doorCollider.offset.map(round),
            entranceOffset: built.doorCollider.entranceOffset.map(round),
          },
        }
      : {}),
    ...(built.notes ? { notes: built.notes } : {}),
    ...(def.decal ? { decal: true } : {}),
    ...(built.bodyExtent
      ? { bodyBbox: [built.bodyExtent.w, built.bodyExtent.h, built.bodyExtent.d] }
      : {}),
    ...(built.doors
      ? {
          doors: built.doors.map((d) => ({
            id: d.id,
            node: d.node,
            hinge: d.hinge.map(round),
            size: d.size.map(round),
            baseYaw: round(d.baseYaw ?? 0),
            openAngle: round(d.openAngle ?? -95),
            collider: { name: d.collider.name, size: d.collider.size.map(round), offset: d.collider.offset.map(round) },
            entrance: d.entrance.map(round),
          })),
        }
      : {}),
    ...(built.furnitureSlots
      ? {
          furnitureSlots: built.furnitureSlots.map((slot) => ({
            ...slot,
            position: slot.position.map(round),
          })),
        }
      : {}),
    ...(built.interior ? { interior: built.interior } : {}),
  };
}

const prefabs = PREFABS.map(compile);

const manifest = {
  version: 1,
  project: 'CRAY BOX — Southeast District',
  unit: 'meter',
  up: '+Y',
  generatedBy: 'scripts/build-prefabs.mjs',
  material: MATERIALS.cb_lowpoly,
  totals: {
    prefabs: prefabs.length,
    bytes: prefabs.reduce((a, p) => a + p.bytes, 0),
    triangles: prefabs.reduce((a, p) => a + p.triangles, 0),
    vertices: prefabs.reduce((a, p) => a + p.vertices, 0),
  },
  prefabs,
};

fs.writeFileSync(path.join(outDir, 'prefabs_manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
fs.writeFileSync(path.join(outDir, 'style_palette.json'), `${JSON.stringify(STYLE_BIBLE, null, 2)}\n`);

console.log('prefabs written to', outDir);
for (const p of prefabs) {
  console.log(
    `  ${p.file.padEnd(42)} ${String(Math.round(p.bytes / 102.4) / 10).padStart(7)} KB  ${String(p.triangles).padStart(5)} tris  bbox ${p.bbox.join(' x ')}`
  );
}
console.log(
  `total ${prefabs.length} prefabs, ${(manifest.totals.bytes / 1024).toFixed(1)} KB, ${manifest.totals.triangles} triangles`
);
