// STEP 4 — deterministic Southeast District layout generator.
// Every coordinate below is computed from fixed integers (no Math.random at all)
// and written verbatim into public/maps/southeast_layout.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.resolve(__dirname, '../public/maps/southeast_layout.json');

const TILE = 16;
const AVENUE_NORTH_Z = 104; // north edge of the avenue asphalt
const AVENUE_SOUTH_Z = -248; // south edge, where the cul-de-sac neck starts
const CULDESAC_Z = AVENUE_SOUTH_Z; // prefab origin (local z = 0 at its north edge)
const CULDESAC_CENTRE_Z = CULDESAC_Z - 12; // bulb centre C = (0, -260)
const CULDESAC_RADIUS = 14.5; // bulb asphalt radius (12 m disc + 2.5 m sidewalk ring)

const BRIDGE_Z = -140;
const BRIDGE_DECK_Y = 6.5; // deck underside: piers reach exactly to ground Y = 0
const BRIDGE_MODULE = 30;
const BRIDGE_SEGMENT_X = [-75, -45, -15, 15, 45, 75];
const BRIDGE_ABUTMENT_X = [-93, 93]; // 6 m deep blocks, inner faces flush at X = ±90

const round = (v) => Math.round(v * 1000) / 1000;
const rad = (deg) => (deg * Math.PI) / 180;

const instances = [];
let seq = 0;
const nextId = (prefix) => `${prefix}_${String((seq += 1)).padStart(3, '0')}`;

function add(entry) {
  instances.push({ id: entry.id || nextId(entry.prefab.split('/').pop()), ...entry });
}

/** Local prefab offset -> world position (matches the engine's rotationY convention). */
const toWorld = (origin, rotationYdeg, local) => {
  const t = rad(rotationYdeg);
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [round(origin[0] + local[0] * c + local[2] * s), 0, round(origin[2] - local[0] * s + local[2] * c)];
};

/** Polar placement around the cul-de-sac centre (0, CULDESAC_CENTRE_Z). */
const aroundCentre = (phiDeg, r) => [round(r * Math.cos(rad(phiDeg))), 0, round(CULDESAC_CENTRE_Z + r * Math.sin(rad(phiDeg)))];

/* ------------------------------------------------------------------- avenue */
const tiles = [];
for (let z = AVENUE_NORTH_Z - TILE / 2; z >= AVENUE_SOUTH_Z + TILE / 2; z -= TILE) {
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
  meta: {
    centreX: 0,
    centreZ: CULDESAC_CENTRE_Z,
    radius: CULDESAC_RADIUS,
    entranceAxis: '+Z',
    southRimZ: round(CULDESAC_CENTRE_Z - CULDESAC_RADIUS),
  },
});

/* ------------------------------------------------------- overpass bridge */
// Modular 30 m deck modules tiled end to end along world X at Z = -140. Each module
// carries one mid-span pier bent, so pier cadence equals module cadence and no pier
// (or pier collider) ever lands inside the avenue corridor |X| <= 8.
BRIDGE_SEGMENT_X.forEach((x, index) => {
  add({
    id: `overpass_segment_${String(index + 1).padStart(2, '0')}`,
    prefab: 'overpass_bridge_30m',
    position: [x, BRIDGE_DECK_Y, BRIDGE_Z],
    rotationY: 90,
    category: 'road',
    tags: ['road', 'overpass', 'landmark'],
    meta: {
      segmentIndex: index,
      spanAxis: 'x',
      moduleLength: BRIDGE_MODULE,
      deckUndersideY: BRIDGE_DECK_Y,
      deckSurfaceY: BRIDGE_DECK_Y + 1,
      clearance: BRIDGE_DECK_Y,
      pierX: x,
      pierFootprint: 1.2,
    },
  });
});

BRIDGE_ABUTMENT_X.forEach((x, index) => {
  add({
    id: `overpass_abutment_${String(index + 1).padStart(2, '0')}`,
    prefab: 'overpass_abutment',
    position: [x, 0, BRIDGE_Z],
    rotationY: index === 0 ? 180 : 0, // outer end wall faces away from the span
    category: 'road',
    tags: ['road', 'overpass', 'landmark', 'abutment'],
    meta: { spanAxis: 'x', deckSurfaceY: 7.5, innerFaceX: index === 0 ? -90 : 90 },
  });
});

/* --------------------------------------------------- avenue-facing houses */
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

/* ------------------------------------------- cul-de-sac houses (Z = -260) */
// Six lots on the southern / eastern / western arc at R = 40 m, every 48° and mirrored
// about the south axis (270°). The +Z entrance wedge (60°..120°) stays clear, the front
// facade (local -Z) faces the cul-de-sac centre, so rotationY = 90 - phi.
const CULDESAC_R = 40;
const CULDESAC_HOUSES = [
  { phi: 30, prefab: 'house_pink_open' },
  { phi: 150, prefab: 'house_beige_open' },
  { phi: 198, prefab: 'house_gray_open' },
  { phi: 246, prefab: 'house_pink_open' },
  { phi: 294, prefab: 'house_blue_2story_open' },
  { phi: 342, prefab: 'house_beige_open' },
].map((house, index) => {
  const position = aroundCentre(house.phi, CULDESAC_R);
  return {
    ...house,
    index,
    position,
    rotationY: round(((90 - house.phi) % 360 + 360) % 360),
    id: `culdesac_house_${String(index + 1).padStart(2, '0')}`,
  };
});

for (const house of CULDESAC_HOUSES) {
  add({
    id: house.id,
    prefab: house.prefab,
    position: house.position,
    rotationY: house.rotationY,
    category: 'house',
    tags: ['house', 'landmark', 'culdesac'],
    shadow: true,
    meta: { phiDeg: house.phi, radius: CULDESAC_R, facesCentre: 1 },
  });
}

/* --------------------------------------------------------------- street props */
const BRIDGE_CLEAR_HALF_Z = 13; // palms this close to the deck would pierce it
const nearBridge = (z) => Math.abs(z - BRIDGE_Z) < BRIDGE_CLEAR_HALF_Z;

// palms every 18 m along both sidewalk edges, staggered by 9 m
for (const side of [-1, 1]) {
  const start = side > 0 ? 96 : 87;
  let index = 0;
  for (let z = start; z >= -226; z -= 18) {
    if (nearBridge(z)) continue;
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

/* ----------------------------------------- cul-de-sac perimeter props */
// Yard furniture is expressed in each lot's local frame so it always lands inside the
// 24 x 25 m grass yard, clear of the porch walkway (local x = 0 .. -5) and the driveway.
for (const house of CULDESAC_HOUSES) {
  const origin = house.position;
  const rot = house.rotationY;
  const chainFront = house.prefab === 'house_blue_2story_open';

  // side yard fences (panel length runs along the lot's local Z)
  for (const sx of [-1, 1]) {
    for (const lz of [-6, -2, 2, 6]) {
      add({
        prefab: 'wood_fence_segment',
        position: toWorld(origin, rot, [sx * 12.6, 0, lz]),
        rotationY: (rot + 90) % 360,
        category: 'prop',
        instanced: true,
        tags: ['fence', 'wood', 'culdesac'],
        shadow: false,
      });
    }
  }

  // rear yard fence
  for (const lx of [-8, -4, 0, 4, 8]) {
    add({
      prefab: 'wood_fence_segment',
      position: toWorld(origin, rot, [lx, 0, 13.5]),
      rotationY: rot,
      category: 'prop',
      instanced: true,
      tags: ['fence', 'wood', 'culdesac'],
      shadow: false,
    });
  }

  // front stubs leave a 12 m walkway/driveway gap on the cul-de-sac side
  for (const lx of [-8, 8]) {
    add({
      prefab: chainFront ? 'chain_fence_segment' : 'wood_fence_segment',
      position: toWorld(origin, rot, [lx, 0, -12.5]),
      rotationY: rot,
      category: 'prop',
      instanced: true,
      tags: ['fence', chainFront ? 'chain' : 'wood', 'culdesac'],
      shadow: false,
    });
  }

  // palms on the front yard corners, clear of the door path
  for (const sx of [-1, 1]) {
    add({
      prefab: 'palm_tree',
      position: toWorld(origin, rot, [sx * 11, 0, -11]),
      rotationY: (house.index * 53 + (sx > 0 ? 17 : 31)) % 360,
      category: 'prop',
      instanced: true,
      tags: ['palm', 'culdesac'],
      shadow: false,
    });
  }

  // porch bushes
  for (const sx of [-1, 1]) {
    add({
      prefab: 'bush',
      position: toWorld(origin, rot, [sx * 6.5, 0, -9.5]),
      rotationY: 0,
      scale: 0.9,
      category: 'prop',
      instanced: true,
      tags: ['bush', 'culdesac'],
      shadow: false,
    });
  }
}

// rim palms sit between lots so no door path or driveway is blocked
for (const phi of [6, 174, 222, 270, 318]) {
  add({
    prefab: 'palm_tree',
    position: aroundCentre(phi, 21),
    rotationY: (phi * 7) % 360,
    category: 'prop',
    instanced: true,
    tags: ['palm', 'culdesac'],
    shadow: false,
  });
}

// palms flanking the cul-de-sac entrance, just outside the avenue sidewalk
for (const side of [-1, 1]) {
  add({
    prefab: 'palm_tree',
    position: [side * 12.5, 0, -242],
    rotationY: side > 0 ? 113 : 247,
    category: 'prop',
    instanced: true,
    tags: ['palm', 'culdesac'],
    shadow: false,
  });
}

// cul-de-sac lamps on the sidewalk rim, arms pointing at the bulb
for (const phi of [210, 270, 330]) {
  add({
    prefab: 'street_lamp',
    position: aroundCentre(phi, 18.5),
    rotationY: round(((90 - phi) % 360 + 360) % 360),
    category: 'prop',
    instanced: true,
    tags: ['lamp', 'culdesac'],
    shadow: false,
  });
}

// entrance lamps continue the avenue cadence to the bulb
for (const side of [-1, 1]) {
  add({
    prefab: 'street_lamp',
    position: [side * 11.3, 0, -240],
    rotationY: side > 0 ? 90 : 270,
    category: 'prop',
    instanced: true,
    tags: ['lamp', 'culdesac'],
    shadow: false,
  });
}

// bins at the two-storey lot's driveway corner
for (const [dx, dz] of [
  [0, 0],
  [0.75, 0.75],
  [-0.7, 0.7],
]) {
  const blue = CULDESAC_HOUSES.find((h) => h.prefab === 'house_blue_2story_open');
  add({
    prefab: 'trash_bin',
    position: toWorld(blue.position, blue.rotationY, [10.4 + dx, 0, -10.6 + dz]),
    rotationY: 0,
    category: 'prop',
    instanced: true,
    tags: ['bin', 'culdesac'],
    shadow: false,
  });
}

// hydrant on the cul-de-sac entrance verge
add({
  id: 'hydrant_culdesac',
  prefab: 'fire_hydrant',
  position: [11.5, 0, -243.5],
  rotationY: 0,
  category: 'prop',
  tags: ['hydrant', 'culdesac'],
  shadow: false,
});

/* ------------------------------------------------------------------- output */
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
  roadAxis: {
    avenue: 'X=0',
    fromZ: AVENUE_NORTH_Z,
    toZ: AVENUE_SOUTH_Z,
    tiles: tiles.length,
    culdesacCentreZ: CULDESAC_CENTRE_Z,
  },
  bridge: {
    axis: 'X',
    z: BRIDGE_Z,
    deckUndersideY: BRIDGE_DECK_Y,
    deckSurfaceY: BRIDGE_DECK_Y + 1,
    moduleLength: BRIDGE_MODULE,
    segmentX: BRIDGE_SEGMENT_X,
    abutmentX: BRIDGE_ABUTMENT_X,
    avenueClearanceHalfWidth: 8,
  },
  culdesac: {
    centre: [0, 0, CULDESAC_CENTRE_Z],
    radius: CULDESAC_RADIUS,
    houseRadius: CULDESAC_R,
    houseAngles: CULDESAC_HOUSES.map((h) => h.phi),
  },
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
    culdesacHouses: instances.filter((i) => (i.tags || []).includes('culdesac') && i.category === 'house').length,
    garages: instances.filter((i) => i.category === 'garage').length,
    props: instances.filter((i) => i.category === 'prop').length,
    instancedProps: instances.filter((i) => i.instanced).length,
    bridgeSegments: instances.filter((i) => i.prefab === 'overpass_bridge_30m').length,
  },
  instances,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(layout, null, 2)}\n`);
console.log('layout written ->', outFile);
console.log(layout.stats);
