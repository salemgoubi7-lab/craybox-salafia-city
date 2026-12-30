// STEP 4 — deterministic Southeast District layout generator.
// Every coordinate below is computed from fixed integers (no Math.random at all)
// and written verbatim into public/maps/southeast_layout.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.resolve(__dirname, '../public/maps/southeast_layout.json');

const AVENUE_FROM_Z = 100;
const AVENUE_TO_Z = -236; // straight tiles stop where the cul-de-sac bulb starts
const TILE = 16;
const CULDESAC_Z = -236; // junction pivot; bulb centre sits 12 m further south
const CULDESAC_CENTRE_Z = CULDESAC_Z - 12;

const instances = [];
let seq = 0;
const nextId = (prefix) => `${prefix}_${String((seq += 1)).padStart(3, '0')}`;

function add(entry) {
  instances.push({ id: entry.id || nextId(entry.prefab.split('/').pop()), ...entry });
}

/* ------------------------------------------------------------------- avenue */
const tiles = [];
for (let z = AVENUE_FROM_Z - TILE / 2; z > AVENUE_TO_Z; z -= TILE) {
  tiles.push(z);
  add({
    id: `avenue_${String(tiles.length).padStart(2, '0')}`,
    prefab: 'avenue_straight_16m',
    position: [0, 0, z],
    rotationY: 0,
    category: 'road',
    tags: ['road', 'avenue'],
  });
}

add({
  id: 'culdesac_01',
  prefab: 'avenue_culdesac_16m',
  position: [0, 0, CULDESAC_Z],
  rotationY: 0,
  category: 'road',
  tags: ['road', 'culdesac'],
  meta: { bulbCentreZ: CULDESAC_CENTRE_Z, southRimZ: CULDESAC_CENTRE_Z - 12 },
});

add({
  id: 'overpass_01',
  prefab: 'overpass_bridge_30m',
  position: [0, 6.5, -140],
  rotationY: 90,
  category: 'road',
  tags: ['road', 'overpass', 'landmark'],
  meta: { deckElevationY: 6.5, clearance: 6.5, spanAxis: 'x' },
});

/* ------------------------------------------------------------------- houses */
// rotationY: 90 => front facade faces west (east-side lots), 270 => faces east.
const HOUSES = [
  { prefab: 'house_blue_2story_open', position: [24, 0, -28], rotationY: 90, id: 'house_blue' },
  { prefab: 'house_gray_open', position: [24, 0, -90], rotationY: 90, id: 'house_gray_east' },
  { prefab: 'house_beige_open', position: [24, 0, -180], rotationY: 90, id: 'house_beige_east' },
  { prefab: 'house_pink_open', position: [24, 0, -210], rotationY: 90, id: 'house_pink_east' },
  { prefab: 'house_pink_open', position: [-24, 0, -12], rotationY: 270, id: 'house_pink' },
  { prefab: 'house_beige_open', position: [-24, 0, -65], rotationY: 270, id: 'house_beige' },
  { prefab: 'house_gray_open', position: [-24, 0, -90], rotationY: 270, id: 'house_gray' },
  { prefab: 'house_gray_open', position: [-24, 0, -180], rotationY: 270, id: 'house_gray_west' },
  { prefab: 'house_beige_open', position: [-24, 0, -210], rotationY: 270, id: 'house_beige_west' },
];

for (const house of HOUSES) {
  add({ ...house, category: 'house', tags: ['house', 'landmark'], shadow: true });
}

add({
  id: 'garage_east_01',
  prefab: 'garage_open_door',
  position: [22, 0, -52],
  rotationY: 90,
  category: 'garage',
  tags: ['garage', 'interactive'],
  shadow: true,
});

/* --------------------------------------------------------------- street props */
const toWorld = (origin, rotationYdeg, local) => {
  const t = (rotationYdeg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [
    Math.round((origin[0] + local[0] * c + local[2] * s) * 1000) / 1000,
    0,
    Math.round((origin[2] - local[0] * s + local[2] * c) * 1000) / 1000,
  ];
};

// palms every 18 m along both sidewalk edges, staggered by 9 m
for (const side of [-1, 1]) {
  const start = side > 0 ? 96 : 87;
  let index = 0;
  for (let z = start; z >= -226; z -= 18) {
    add({
      prefab: 'palm_tree',
      position: [side * 12.2, 0, z],
      rotationY: (index * 47) % 360,
      category: 'prop',
      instanced: true,
      tags: ['palm'],
      shadow: false,
    });
    index += 1;
  }
}

// street lamps every 30 m, arm pointing at the roadway
for (const side of [-1, 1]) {
  let index = 0;
  for (let z = 90; z >= -230; z -= 30) {
    add({
      prefab: 'street_lamp',
      position: [side * 11.3, 0, z],
      rotationY: side > 0 ? 90 : 270,
      category: 'prop',
      instanced: true,
      tags: ['lamp'],
      shadow: false,
    });
    index += 1;
  }
}

add({
  id: 'hydrant_01',
  prefab: 'fire_hydrant',
  position: [10, 0, -35],
  rotationY: 0,
  category: 'prop',
  tags: ['hydrant'],
  shadow: false,
});

// wood fences on lot side boundaries + chain-link frontage for the two hero lots
for (const house of HOUSES) {
  const east = house.rotationY === 90;
  const sign = east ? 1 : -1;
  for (const dz of [-12.6, 12.6]) {
    for (let k = 0; k < 5; k += 1) {
      add({
        prefab: 'wood_fence_segment',
        position: [sign * (15.5 + k * 4), 0, house.position[2] + dz],
        rotationY: 0,
        category: 'prop',
        instanced: true,
        tags: ['fence', 'wood'],
        shadow: false,
      });
    }
  }
}

// front-yard fences along every lot's street edge, gaped at walkway + driveway
for (const house of HOUSES) {
  const east = house.rotationY === 90;
  const sign = east ? 1 : -1;
  const prefab = house.id === 'house_blue' || house.id === 'house_pink' ? 'chain_fence_segment' : 'wood_fence_segment';
  const gaps = east
    ? [[7, 10.6], [-2.2, -0.8]]
    : [[-10.6, -7], [0.8, 2.2]];
  for (let z0 = -12; z0 < 12; z0 += 4) {
    const zc = z0 + 2;
    if (gaps.some(([a, b]) => zc > a - 2.2 && zc < b + 2.2)) continue;
    add({
      prefab,
      position: [sign * 13.2, 0, house.position[2] + zc],
      rotationY: 90,
      category: 'prop',
      instanced: true,
      tags: ['fence', prefab === 'chain_fence_segment' ? 'chain' : 'wood'],
      shadow: false,
    });
  }
}

// bushes hugging the porches
for (const house of HOUSES) {
  const spots = [
    [-5.6, -7.4, 1.0],
    [1.9, -6.6, 0.85],
    [-8.2, -2.6, 0.9],
  ];
  for (const [lx, lz, scale] of spots) {
    add({
      prefab: 'bush',
      position: toWorld(house.position, house.rotationY, [lx, 0, lz]),
      rotationY: 0,
      scale,
      category: 'prop',
      instanced: true,
      tags: ['bush'],
      shadow: false,
    });
  }
}

// bins beside the blue house, exactly like the reference street view
for (const [lx, lz] of [
  [6.6, -5.6],
  [7.3, -4.9],
  [5.9, -4.9],
]) {
  add({
    prefab: 'trash_bin',
    position: toWorld([24, 0, -28], 90, [lx, 0, lz]),
    rotationY: 0,
    category: 'prop',
    instanced: true,
    tags: ['bin'],
    shadow: false,
  });
}

const layout = {
  version: 1,
  map: 'southeast_box',
  district: 'Southeast — Calafia City',
  unit: 'meter',
  up: '+Y',
  chunkSize: 250,
  bounds: [-500, 500],
  rotationConvention:
    'rotationY in degrees, counter-clockwise around +Y. House/garage prefabs model their front facade on local -Z, so 90° faces west (-X) and 270° faces east (+X).',
  roadAxis: { avenue: 'X=0', fromZ: AVENUE_FROM_Z, toZ: CULDESAC_CENTRE_Z - 12, tiles: tiles.length },
  preservedAnchors: {
    player: [0, 1.2, 0],
    car: [-4.5, 0.5, 8.5],
    helicopter: [9, 0.8, 11],
  },
  generatedBy: 'scripts/build-layout.mjs',
  stats: {
    instances: instances.length,
    roads: instances.filter((i) => i.category === 'road').length,
    houses: instances.filter((i) => i.category === 'house').length,
    garages: instances.filter((i) => i.category === 'garage').length,
    props: instances.filter((i) => i.category === 'prop').length,
    instancedProps: instances.filter((i) => i.instanced).length,
  },
  instances,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(layout, null, 2)}\n`);
console.log('layout written ->', outFile);
console.log(layout.stats);
