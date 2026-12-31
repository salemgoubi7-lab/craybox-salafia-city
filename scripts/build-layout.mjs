// STEP 4 — deterministic Southeast District layout generator.
// Every coordinate below is computed from fixed integers (no Math.random at all)
// and written verbatim into public/maps/southeast_layout.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.resolve(__dirname, '../public/maps/southeast_layout.json');

const TILE = 16;
const AVENUE_NORTH_Z = 88; // avenue asphalt stops at the cross-street junction
const CROSS_Z = 96; // centre line of the east-west street (Idlewood cross)
const CROSS_TILE_X = [16, 32, 48, 64, 80]; // tile centres each side of the junction
const CULDESAC_MOUTH_Z = -232; // south edge of the avenue = cul-de-sac prefab pivot
const CULDESAC_CENTRE_Z = -260; // bulb centre C = (0, -260), 28 m south of the mouth
const CULDESAC_ASPHALT_R = 28; // 56 m drift disc
const CULDESAC_RING = 2.5; // sidewalk ring width
const CULDESAC_OUTER_R = CULDESAC_ASPHALT_R + CULDESAC_RING; // 30.5 m outer curb

const BRIDGE_Z = -210;
const BRIDGE_DECK_Y = 6.5; // deck underside: piers reach exactly to ground Y = 0
const BRIDGE_MODULE = 30;
const BRIDGE_SEGMENT_X = [-75, -45, -15, 15, 45, 75];
const BRIDGE_ABUTMENT_X = [-93, 93]; // 6 m deep blocks, inner faces flush at X = ±90
const BRIDGE_HALF_LENGTH = 90; // deck spans X ∈ [-90, +90]
const BRIDGE_HALF_WIDTH = 6; // 12 m deck => footprint Z ∈ [-216, -204]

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

/** True when a footprint of half size (hx, hz) at (x, z) touches the overpass box. */
const inBridgeFootprint = (x, z, hx = 0, hz = 0) =>
  Math.abs(x) <= BRIDGE_HALF_LENGTH + hx && Math.abs(z - BRIDGE_Z) <= BRIDGE_HALF_WIDTH + hz;

/* ------------------------------------------------------------------- avenue */
const tiles = [];
for (let z = AVENUE_NORTH_Z - TILE / 2; z >= CULDESAC_MOUTH_Z + TILE / 2; z -= TILE) {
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
  id: 'cross_junction_01',
  prefab: 'avenue_cross_16m',
  position: [0, 0, CROSS_Z],
  rotationY: 0,
  category: 'road',
  tags: ['road', 'junction', 'cross'],
});

/* ---------------------------------------- Idlewood cross (east-west street at Z = 96) */
// The avenue ends in a four-way junction; the new street runs 64 m east and west of it,
// four 16 m tiles per arm, and the two rows of lots face it from north and south.
for (const side of [-1, 1]) {
  for (const cx of CROSS_TILE_X) {
    add({
      id: `cross_${side > 0 ? 'e' : 'w'}${String(CROSS_TILE_X.indexOf(cx) + 1).padStart(2, '0')}`,
      prefab: 'avenue_straight_16m',
      position: [side * cx, 0, CROSS_Z],
      rotationY: 90,
      category: 'road',
      tags: ['road', 'cross'],
    });
  }

  // The east arm feeds the block loop; the west arm still ends in a 9 m turnaround.
  if (side < 0) {
    add({
      id: 'cross_end_west',
      prefab: 'street_end_20m',
      position: [side * (CROSS_TILE_X[CROSS_TILE_X.length - 1] + TILE / 2), 0, CROSS_Z],
      rotationY: 90,
      category: 'road',
      tags: ['road', 'cross', 'deadend'],
    });
  }
}

/* --------------------------------------------- East Los Santos street (X = 96) */
// A parallel street at X = 96 hangs off the cross junction and runs 96 m south into its own
// turnaround. The connector back to the avenue is deferred: the dump lot sits in every
// candidate corridor between Z -95 and -120 (see docs/districts.md, phase 3).
const LOOP_X = 96;
const LOOP_TILES_Z = [80, 64, 48, 32, 16, 0, -16, -32, -48, -64, -80, -96];
const LOOP_END_Z = -104;

for (const z of LOOP_TILES_Z) {
  add({
    id: `loop_ns_${String(LOOP_TILES_Z.indexOf(z) + 1).padStart(2, '0')}`,
    prefab: 'avenue_straight_16m',
    position: [LOOP_X, 0, z],
    rotationY: 0,
    category: 'road',
    tags: ['road', 'loop'],
  });
}
add({
  id: 'loop_junction_north',
  prefab: 'avenue_cross_16m',
  position: [LOOP_X, 0, CROSS_Z],
  rotationY: 0,
  category: 'road',
  tags: ['road', 'junction', 'loop'],
});
add({
  id: 'loop_end',
  prefab: 'street_end_20m',
  position: [LOOP_X, 0, LOOP_END_Z],
  rotationY: 0,
  category: 'road',
  tags: ['road', 'loop', 'deadend'],
});

/* ------------------------------------------- East Los Santos lots (block loop inner) */
// Six lots on the west side of X = 96, all 24 m off the axis with yaw 270 so the fronts face
// the street. The dump lot blocks the south end, so the last two slots stay empty.
const LOOP_LOTS = [
  { x: 72, z: 32, prefab: 'house_beige_1story_open', rotationY: 270 },
  { x: 72, z: 8, prefab: 'house_gray_1story_open', rotationY: 270 },
  { x: 72, z: -16, prefab: 'house_yellow_1story_open', rotationY: 270 },
  { x: 72, z: -40, prefab: 'house_white_2story_open', rotationY: 270 },
  { x: 72, z: -64, prefab: 'house_pink_1story_open', rotationY: 270 },
].map((lot, index) => ({
  ...lot,
  id: `loop_house_${String(index + 1).padStart(2, '0')}`,
  position: [lot.x, 0, lot.z],
}));

for (const house of LOOP_LOTS) {
  add({
    id: house.id,
    prefab: house.prefab,
    position: house.position,
    rotationY: house.rotationY,
    category: 'house',
    tags: ['house', 'landmark', 'loop'],
    shadow: true,
    meta: { street: 'block-loop', facesStreet: 1 },
  });
}

add({
  id: 'culdesac_01',
  prefab: 'avenue_culdesac_60m',
  position: [0, 0, CULDESAC_MOUTH_Z],
  rotationY: 0,
  category: 'road',
  tags: ['road', 'culdesac', 'plaza'],
  meta: {
    centreX: 0,
    centreZ: CULDESAC_CENTRE_Z,
    radius: CULDESAC_ASPHALT_R,
    outerRadius: CULDESAC_OUTER_R,
    entranceAxis: '+Z',
    southRimZ: round(CULDESAC_CENTRE_Z - CULDESAC_OUTER_R),
  },
});

/* ------------------------------------------------------- overpass bridge */
// Modular 30 m deck modules tiled end to end along world X at Z = -210. Each module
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
// Lots keep clear of the overpass footprint (Z ∈ [-216, -204]) and of the plaza ring.
const HOUSES = [
  { prefab: 'house_blue_2story_open', position: [24, 0, -28], rotationY: 90, id: 'house_blue' },
  { prefab: 'house_gray_1story_open', position: [24, 0, -90], rotationY: 90, id: 'house_gray_east' },
  { prefab: 'house_beige_1story_open', position: [24, 0, -140], rotationY: 90, id: 'house_beige_east' },
  { prefab: 'house_pink_1story_open', position: [24, 0, -180], rotationY: 90, id: 'house_pink_east' },
  { prefab: 'house_pink_1story_open', position: [-24, 0, -12], rotationY: 270, id: 'house_pink' },
  { prefab: 'house_yellow_1story_open', position: [-24, 0, -65], rotationY: 270, id: 'house_yellow' },
  { prefab: 'house_gray_1story_open', position: [-24, 0, -90], rotationY: 270, id: 'house_gray' },
  { prefab: 'house_white_2story_open', position: [-24, 0, -140], rotationY: 270, id: 'house_white_west' },
  { prefab: 'house_beige_1story_open', position: [-24, 0, -180], rotationY: 270, id: 'house_beige_west' },
];

for (const house of HOUSES) {
  if (inBridgeFootprint(house.position[0], house.position[2], 8, 10)) {
    throw new Error(`avenue house ${house.id} intersects the overpass footprint`);
  }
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
// Six lots at R = 50 m, mirrored about the south axis (270°) with 48° between neighbours.
// The +Z entrance wedge stays completely clear (houses start 30° off the throat axis),
// the front facade (local -Z) faces the plaza centre, so rotationY = 90 - phi. Every lot
// also stays south of the overpass footprint (Z ∈ [-216, -204]) at this radius.
const CULDESAC_HOUSE_R = 50;
const CULDESAC_HOUSES = [
  { phi: 30, prefab: 'house_pink_1story_open' },
  { phi: 150, prefab: 'house_beige_1story_open' },
  { phi: 198, prefab: 'house_yellow_1story_open' },
  { phi: 246, prefab: 'house_white_2story_open' },
  { phi: 294, prefab: 'house_blue_2story_open' },
  { phi: 342, prefab: 'house_gray_1story_open' },
].map((house, index) => {
  const position = aroundCentre(house.phi, CULDESAC_HOUSE_R);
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
    meta: { phiDeg: house.phi, radius: CULDESAC_HOUSE_R, facesCentre: 1 },
  });
}

/* ---------------------------------------- Idlewood cross houses (Z = 96) */
// Eight lots, four north and four south of the new street. Lot centres sit 24 m off the
// street axis — the same setback the avenue lots use, so the shared driveway pad reaches
// the kerb band exactly — and the 24 m lot pitch leaves a 12 m side yard between
// neighbours. Front facades face the street: rotationY 0 for the north row (front =
// local -Z) and 180 for the south row.
const CROSS_LOT_Z = 24;
const CROSS_LOT_X = [30, 54, 78];
const CROSS_STYLES = {
  north: ['house_beige_1story_open', 'house_pink_1story_open', 'house_white_2story_open', 'house_gray_1story_open', 'house_yellow_1story_open', 'house_blue_2story_open'],
  south: ['house_yellow_1story_open', 'house_gray_1story_open', 'house_blue_2story_open', 'house_pink_1story_open', 'house_beige_1story_open', 'house_white_2story_open'],
};
const CROSS_HOUSES = [];
for (const side of [-1, 1]) {
  const row = side > 0 ? 'north' : 'south';
  CROSS_STYLES[row].forEach((prefab, i) => {
    const sign = i % 2 === 0 ? -1 : 1;
    const index = CROSS_HOUSES.length;
    CROSS_HOUSES.push({
      id: `cross_house_${String(index + 1).padStart(2, '0')}`,
      prefab,
      side,
      position: [sign * CROSS_LOT_X[Math.floor(i / 2)], 0, CROSS_Z + side * CROSS_LOT_Z],
      rotationY: side > 0 ? 0 : 180,
    });
  });
}

for (const house of CROSS_HOUSES) {
  if (inBridgeFootprint(house.position[0], house.position[2], 8, 8)) {
    throw new Error(`cross house ${house.id} intersects the overpass footprint`);
  }
  add({
    id: house.id,
    prefab: house.prefab,
    position: house.position,
    rotationY: house.rotationY,
    category: 'house',
    tags: ['house', 'landmark', 'cross'],
    shadow: true,
    meta: { street: 'cross', side: house.side, facesStreet: 1 },
  });
}

/* ------------------------------------------------- Idlewood north arm (Z 104..168) */
// The junction is a full cross, so the avenue carries on north for five tiles and ends in
// the same 9 m turnaround the side street uses. Four lots face the avenue, two on each
// side, and the bulb verge takes a couple of benches instead of a fifth row. The first lot
// row sits at Z = 144, clear of the cross-street north row (Z 114..126).
const NORTH_ARM_TILES = [112, 128, 144, 160, 176];
const NORTH_BULB_Z = 184;
const NORTH_LOTS = [
  { x: 24, z: 144, prefab: 'house_gray_1story_open' },
  { x: -24, z: 144, prefab: 'house_white_2story_open' },
  { x: 24, z: 168, prefab: 'house_pink_1story_open' },
  { x: -24, z: 168, prefab: 'house_beige_1story_open' },
].map((lot, index) => ({
  ...lot,
  id: `north_house_${String(index + 1).padStart(2, '0')}`,
  position: [lot.x, 0, lot.z],
  rotationY: lot.x > 0 ? 90 : 270,
}));

for (const z of NORTH_ARM_TILES) {
  add({
    id: `avenue_n${String(NORTH_ARM_TILES.indexOf(z) + 1).padStart(2, '0')}`,
    prefab: 'avenue_straight_16m',
    position: [0, 0, z],
    rotationY: 0,
    category: 'road',
    tags: ['road', 'avenue', 'north'],
  });
}
add({
  id: 'avenue_north_end',
  prefab: 'street_end_20m',
  position: [0, 0, NORTH_BULB_Z],
  rotationY: 180,
  category: 'road',
  tags: ['road', 'avenue', 'north', 'deadend'],
});

for (const house of NORTH_LOTS) {
  add({
    id: house.id,
    prefab: house.prefab,
    position: house.position,
    rotationY: house.rotationY,
    category: 'house',
    tags: ['house', 'landmark', 'north'],
    shadow: true,
    meta: { street: 'avenue-north', facesAvenue: 1 },
  });
}

/* ------------------------------------------------ lot frontage paving (driveways) */
// The paving lives in its own prefab so the house bbox stays a clean house-sized box.
// Authored in the house's local frame: driveway on the +X side, walkway on the porch axis.
const PAVING_SPANS = [
  [1.4, 5.8],
  [-2.8, -1.2],
];
for (const house of [...HOUSES, ...CULDESAC_HOUSES, ...CROSS_HOUSES, ...NORTH_LOTS, ...LOOP_LOTS]) {
  add({
    id: `${house.id}_driveway`,
    prefab: 'driveway_pad',
    position: house.position,
    rotationY: house.rotationY,
    category: 'prop',
    instanced: true,
    tags: ['driveway', 'paving'],
    shadow: false,
  });
}

/* --------------------------------------------------------------- street props */
// Fences, lamps, hydrants and bins line the avenue; bushes are added further below.
// Nothing is placed inside the overpass footprint or on the plaza asphalt, and every
// lot keeps its walkway and driveway clear.

// street lamps every 30 m, arm pointing at the roadway
for (const side of [-1, 1]) {
  for (let z = 90; z >= -180; z -= 30) {
    if (inBridgeFootprint(side * 11.3, z, 0.5, 0.5)) continue;
    // the Idlewood cross runs through Z 88..104: its own corner lamps take over there
    if (Math.abs(z - CROSS_Z) < 12) continue;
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
  const chainLot = house.prefab === 'house_blue_2story_open' || house.prefab === 'house_pink_1story_open';
  const prefab = chainLot ? 'chain_fence_segment' : 'wood_fence_segment';
  // gaps line up with the driveway + walkway spans (local x maps to world z offset)
  const gaps = PAVING_SPANS.map(([lo, hi]) => (east ? [-hi, -lo] : [lo, hi]));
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
// yard, clear of the porch walkway (local x = 0 .. -5) and the driveway.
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
}

// plaza lamps on the grass verge just outside the sidewalk ring, arms pointing inwards
for (const phi of [210, 250, 290, 330]) {
  add({
    prefab: 'street_lamp',
    position: aroundCentre(phi, CULDESAC_OUTER_R + 1.6),
    rotationY: round(((90 - phi) % 360 + 360) % 360),
    category: 'prop',
    instanced: true,
    tags: ['lamp', 'culdesac'],
    shadow: false,
  });
}

// entrance lamps continue the avenue cadence to the plaza mouth
for (const side of [-1, 1]) {
  add({
    prefab: 'street_lamp',
    position: [side * 11.3, 0, -226],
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

// hydrant on the plaza entrance verge, outside the sidewalk ring
add({
  id: 'hydrant_culdesac',
  prefab: 'fire_hydrant',
  position: [11.5, 0, -228.5],
  rotationY: 0,
  category: 'prop',
  tags: ['hydrant', 'culdesac'],
  shadow: false,
});

// The east street's verges start at |x - LOOP_X| = 10.6, so corner-lot dressing that would
// land there is skipped and the corner house keeps an open side to the new street.
const inEastStreetVerge = (pos) =>
  Math.abs(pos[0] - LOOP_X) < 10.6 && pos[2] < CROSS_Z && pos[2] > LOOP_END_Z;

/* ------------------------------------------------ Idlewood cross street dressing */
// The new rows reuse the cul-de-sac lot recipe: side fences, a rear fence and two short
// front runs that stop either side of the walkway, plus a lamp and a palm per lot.
for (const house of CROSS_HOUSES) {
  const origin = house.position;
  const rot = house.rotationY;

  const placeFence = (local, yaw) => {
    const pos = toWorld(origin, rot, local);
    if (inEastStreetVerge(pos)) return;
    add({
      prefab: 'wood_fence_segment',
      position: pos,
      rotationY: yaw,
      category: 'prop',
      instanced: true,
      tags: ['fence', 'wood', 'cross'],
      shadow: false,
    });
  };
  for (const sx of [-1, 1]) {
    for (const lz of [-6, -2, 2, 6]) placeFence([sx * 12.6, 0, lz], (rot + 90) % 360);
  }
  for (const lx of [-8, -4, 0, 4, 8]) placeFence([lx, 0, 13.5], rot);
  for (const lx of [-9.4, 9.4]) placeFence([lx, 0, -6.6], rot);
}

// kerbside lamps: arms point at the roadway, so the north row faces south and vice versa
for (const sx of [-1, 1]) {
  for (const side of [-1, 1]) {
    add({
      id: `lamp_cross_${sx > 0 ? 'e' : 'w'}${side > 0 ? 'n' : 's'}`,
      prefab: 'street_lamp',
      position: [sx * 13.6, 0, CROSS_Z + side * 11.3],
      rotationY: side > 0 ? 0 : 180,
      category: 'prop',
      instanced: true,
      tags: ['lamp', 'cross'],
      shadow: false,
    });
  }
}

// junction corner furniture: hydrant on the south-east verge, bin on the north-west one
add({
  id: 'hydrant_cross',
  prefab: 'fire_hydrant',
  position: [12.2, 0, 82.4],
  rotationY: 0,
  category: 'prop',
  tags: ['hydrant', 'cross'],
  shadow: false,
});
add({
  id: 'bin_cross',
  prefab: 'trash_bin',
  position: [-12.2, 0, 109.6],
  rotationY: 0,
  category: 'prop',
  instanced: true,
  tags: ['bin', 'cross'],
  shadow: false,
});

/* ---------------------------------------------------- Idlewood north arm dressing */
// Verge palms and kerbside lamps follow the avenue cadence; the turnaround verge takes
// two benches that face the bulb instead of a fence line.
for (const z of [120, 150, 176]) {
  for (const side of [-1, 1]) {
    add({
      id: `lamp_north_${side > 0 ? 'e' : 'w'}_${z}`,
      prefab: 'street_lamp',
      position: [side * 11.3, 0, z],
      rotationY: side > 0 ? 90 : 270,
      category: 'prop',
      instanced: true,
      tags: ['lamp', 'north'],
      shadow: false,
    });
  }
}
add({
  id: 'bench_north_east',
  prefab: 'bench',
  position: [7, 0, 171.5],
  rotationY: 151,
  category: 'prop',
  instanced: true,
  tags: ['bench', 'north'],
  shadow: false,
});
add({
  id: 'bench_north_west',
  prefab: 'bench',
  position: [-7, 0, 171.5],
  rotationY: 209,
  category: 'prop',
  instanced: true,
  tags: ['bench', 'north'],
  shadow: false,
});
add({
  id: 'bin_north_bulb',
  prefab: 'trash_bin',
  position: [10.4, 0, 177.6],
  rotationY: 0,
  category: 'prop',
  instanced: true,
  tags: ['bin', 'north'],
  shadow: false,
});
/* ------------------------------------------------ East Los Santos block loop dressing */
for (const house of LOOP_LOTS) {
  const origin = house.position;
  const rot = house.rotationY;
  for (const sx of [-1, 1]) {
    for (const lz of [-6, -2, 2, 6]) {
      add({
        prefab: 'wood_fence_segment',
        position: toWorld(origin, rot, [sx * 12.6, 0, lz]),
        rotationY: (rot + 90) % 360,
        category: 'prop',
        instanced: true,
        tags: ['fence', 'wood', 'loop'],
        shadow: false,
      });
    }
  }
  for (const lx of [-8, -4, 0, 4, 8]) {
    add({
      prefab: 'wood_fence_segment',
      position: toWorld(origin, rot, [lx, 0, 13.5]),
      rotationY: rot,
      category: 'prop',
      instanced: true,
      tags: ['fence', 'wood', 'loop'],
      shadow: false,
    });
  }
  for (const lx of [-9.4, 9.4]) {
    add({
      prefab: 'wood_fence_segment',
      position: toWorld(origin, rot, [lx, 0, -6.6]),
      rotationY: rot,
      category: 'prop',
      instanced: true,
      tags: ['fence', 'wood', 'loop'],
      shadow: false,
    });
  }
}
for (const z of [64, 0, -64]) {
  add({
    id: `lamp_loop_w_${z}`,
    prefab: 'street_lamp',
    position: [84.7, 0, z],
    rotationY: 270,
    category: 'prop',
    instanced: true,
    tags: ['lamp', 'loop'],
    shadow: false,
  });
}
// The east verge is the district edge: a chain fence line plus palms gives it a boundary
// instead of raw grass, and costs one instanced draw call per prefab.
for (let z = 80; z >= -96; z -= 4) {
  add({
    id: `loop_edge_fence_${80 - z}`,
    prefab: 'chain_fence_segment',
    position: [107.6, 0, z],
    rotationY: 0,
    category: 'prop',
    instanced: true,
    tags: ['fence', 'chain', 'loop', 'edge'],
    shadow: false,
  });
}

/* ---------------------------------------------------- CRAY WEAR clothing store */
// East north stretch, on the first empty lot north of house_blue. Front facade faces
// west (-X, rotationY 90) so the glazed storefront and its door look straight at the
// avenue. Everything below is a fixed table: no random, no derived offsets.
const STORE = { x: 24, z: 35, rotationY: 90 };
add({
  id: 'clothing_store',
  prefab: 'clothing_store',
  position: [STORE.x, 0, STORE.z],
  rotationY: STORE.rotationY,
  category: 'building',
  tags: ['building', 'store', 'landmark', 'interactive'],
  shadow: true,
  meta: { interact: 'shop', label: 'تصفح الملابس', radius: 4.2, interactOffset: [2.8, 0, 2.95] },
});

// forecourt: painted bays + bench + a lamp on the verge, all clear of the palm row
add({
  id: 'store_parking',
  prefab: 'parking_pad',
  position: [15.5, 0, 39],
  rotationY: 90,
  category: 'prop',
  instanced: true,
  tags: ['parking', 'store'],
  shadow: false,
});
add({
  id: 'store_bench',
  prefab: 'bench',
  position: [16.6, 0, 43.4],
  rotationY: 180,
  category: 'prop',
  instanced: true,
  tags: ['bench', 'store'],
  shadow: false,
});
add({
  id: 'store_lamp',
  prefab: 'street_lamp',
  position: [11.9, 0, 44],
  rotationY: 90,
  category: 'prop',
  instanced: true,
  tags: ['lamp', 'store'],
  shadow: false,
});

// front property fence with a 2.9 m pedestrian gate lined up with the store entrance
// (the door lands at Z = 36.4, so the panels stop at 34.95 and resume at 37.85)
for (const z of [28.71, 32.87, 39.93]) {
  add({
    prefab: 'wood_fence_segment',
    position: [13.2, 0, z],
    rotationY: 90,
    category: 'prop',
    instanced: true,
    tags: ['fence', 'wood', 'store'],
    shadow: false,
  });
}

/* ------------------------------------------------------ abandoned dump lot */
// East back lot behind the beige/gray pair: dirt patch + a 2.6 m dirt path from the
// avenue kerb, dressed with instanced rubbish, a car wreck and a broken chain fence.
const DUMP = { x: 45, z: -102.5 };
add({
  id: 'dump_patch',
  prefab: 'dump_patch',
  position: [DUMP.x, 0, DUMP.z],
  rotationY: 0,
  category: 'prop',
  instanced: true,
  tags: ['dump', 'ground'],
  shadow: false,
});
// access path: straight run from the avenue kerb (X = 10.5) into the west side of the
// patch at Z = -105, threading between the rear fence (-102.6) and the palm row
for (const [index, x] of [17.5, 31.5].entries()) {
  add({
    id: `dump_path_${String(index + 1).padStart(2, '0')}`,
    prefab: 'dirt_path',
    position: [x, 0, -105],
    rotationY: 0,
    category: 'prop',
    instanced: true,
    tags: ['dump', 'path'],
    shadow: false,
  });
}

// rubbish: every repeated prop is instanced (one draw call per prefab per chunk)
const DUMP_PROPS = [
  ['dumpster', 39.4, -105.6, 12],
  ['dumpster', 49.2, -99.4, 198],
  ['trash_bag', 40.6, -100.2, 0],
  ['trash_bag', 42.1, -99.4, 73],
  ['trash_bag', 46.6, -106.4, 141],
  ['trash_bag', 50.4, -104.2, 212],
  ['trash_bag', 38.6, -103.2, 289],
  ['barrel', 47.6, -100.4, 0],
  ['barrel', 41.2, -106.8, 0],
  ['tyre', 44.2, -107.0, 0],
  ['tyre', 45.3, -107.0, 0],
  ['tyre', 44.75, -107.0, 0],
  ['cardboard_box', 39.0, -98.6, 26],
  ['cardboard_box', 40.1, -98.9, 302],
  ['cardboard_box', 51.0, -106.0, 118],
];
DUMP_PROPS.forEach(([prefab, x, z, rotationY], index) => {
  add({
    id: `dump_prop_${String(index + 1).padStart(2, '0')}`,
    prefab,
    position: [x, prefab === 'tyre' && index === 11 ? 0.22 : 0, z],
    rotationY,
    category: 'prop',
    instanced: true,
    tags: ['dump', 'rubbish'],
    shadow: false,
  });
});
add({
  id: 'dump_car_wreck',
  prefab: 'car_wreck',
  position: [47.4, 0, -103.4],
  rotationY: 208,
  category: 'prop',
  tags: ['dump', 'wreck'],
  shadow: true,
});
// the mound is the "تفتيش القمامة" anchor
add({
  id: 'dump_pile',
  prefab: 'dump_pile',
  position: [43.6, 0, -101.4],
  rotationY: 0,
  category: 'prop',
  tags: ['dump', 'interactive'],
  shadow: true,
  meta: { interact: 'dump', label: 'تفتيش القمامة', radius: 3.4 },
});
// broken chain fence around the patch, with the path mouth left open on the west side
const DUMP_FENCE = [
  [37.6, -108.4, 90],
  [41.7, -108.4, 90],
  [49.8, -108.4, 90],
  [37.6, -96.6, 90],
  [41.7, -96.6, 90],
  [45.8, -96.6, 90],
  [53.4, -99.8, 0],
  [53.4, -103.9, 0],
];
DUMP_FENCE.forEach(([x, z, rotationY], index) => {
  add({
    id: `dump_fence_${String(index + 1).padStart(2, '0')}`,
    prefab: 'broken_fence',
    position: [x, 0, z],
    rotationY,
    category: 'prop',
    tags: ['dump', 'fence'],
    shadow: false,
  });
});

/* ------------------------------------------------------------------ bushes */
// Soft vegetation that breaks up the bare lawn. Position, yaw and scale all come from a
// running counter, so the district is identical on every build (no Math.random anywhere).
let bushSeq = 0;
function addBush(x, z, scaleHint = 0) {
  bushSeq += 1;
  const scale = round(0.85 + (((bushSeq * 11 + scaleHint) % 5) * 0.06));
  add({
    id: `bush_${String(bushSeq).padStart(3, '0')}`,
    prefab: 'bush',
    position: [round(x), 0, round(z)],
    rotationY: (bushSeq * 47) % 360,
    scale,
    category: 'prop',
    instanced: true,
    tags: ['bush', 'vegetation'],
    shadow: false,
  });
}

/* ------------------------------------------- inter-house gap dressing (Task 5) */
// Every pair of neighbouring houses gets: a side walkway pad at the street end of the
// gap, a completed street-side fence with a 2.9 m gate on the walkway, and one bin or
// hydrant. All of it is derived from the fixed HOUSES table, so it stays deterministic.
const GATE_OFFSET = 4.6;
for (const side of [-1, 1]) {
  const row = [...HOUSES, ...NORTH_LOTS]
    .filter((h) => Math.sign(h.position[0]) === side)
    .sort((a, b) => a.position[2] - b.position[2]);
  row.forEach((house, index) => {
    if (index === 0) return;
    const prev = row[index - 1];
    const za = prev.position[2] + 6.05; // half of the 12.1 m house width along Z
    const zb = house.position[2] - 6.05;
    const span = zb - za;
    if (span < 8 || span > 80) return; // >80 m means a junction sits between them
    const gateZ = za + GATE_OFFSET;
    add({
      id: `gap_walkway_${side > 0 ? 'e' : 'w'}_${index}`,
      prefab: 'walkway_pad',
      position: [side * 16.1, 0, gateZ],
      rotationY: 0,
      category: 'prop',
      instanced: true,
      tags: ['walkway', 'gap'],
      shadow: false,
    });
    // street-side fence across the gap, skipping the gate. Gaps under 14 m leave the gate
    // as the only opening, so a fence there would block the walkway.
    const count = span >= 14 ? Math.max(1, Math.floor((span - 4) / 4)) : 0;
    for (let k = 0; k < count; k += 1) {
      const z = za + 2 + k * 4;
      if (Math.abs(z - gateZ) < 2.9) continue;
      add({
        id: `gap_fence_${side > 0 ? 'e' : 'w'}_${index}_${k}`,
        prefab: 'wood_fence_segment',
        position: [side * 13.2, 0, z],
        rotationY: 90,
        category: 'prop',
        instanced: true,
        tags: ['fence', 'wood', 'gap'],
        shadow: false,
      });
    }
    // one piece of street furniture per gap, alternating deterministically
    const furniture = (index + (side > 0 ? 0 : 1)) % 2 === 0 ? 'trash_bin' : 'fire_hydrant';
    add({
      id: `gap_prop_${side > 0 ? 'e' : 'w'}_${index}`,
      prefab: furniture,
      position: [side * 14.4, 0, gateZ + 2.4],
      rotationY: 0,
      category: 'prop',
      instanced: furniture === 'trash_bin',
      tags: ['gap', furniture === 'trash_bin' ? 'bin' : 'hydrant'],
      shadow: false,
    });
    // two bushes on the side-yard strip between the street fence and the house corner
    for (const z of [za + 1.6, zb - 1.6]) {
      addBush(side * 16.5, z);
    }
  });
}

// one bush midway between neighbouring cul-de-sac lots, on the lawn outside the driveways
for (const house of CULDESAC_HOUSES) {
  const [x, , z] = aroundCentre(house.phi + 24, 42);
  addBush(x, z, house.index);
}

// East Los Santos loop: front-yard bushes on the west verge
for (const [bx, bz] of [[84.6, 20], [84.6, -4], [84.6, -52], [36, -98.5]]) {
  addBush(bx, bz);
}

// Idlewood north arm: bulb and mid-street verges
for (const [bx, bz] of [[-10.6, 168.4], [10.6, 168.4], [-10.6, 132], [10.6, 132]]) {
  addBush(bx, bz);
}

// Idlewood cross: one bush per lot gap on both verges
for (const [bx, bz] of [[-62, 109.6], [-44, 109.6], [20, 109.6], [44, 109.6], [-20, 82.4], [-44, 82.4], [38, 82.4], [62, 82.4]]) {
  addBush(bx, bz);
}

// store forecourt edges and the dump lot perimeter
addBush(19.2, 31.4);
addBush(19.4, 39.6);
addBush(38.6, -96.2, 2);
addBush(52.4, -99.4, 3);
addBush(52.6, -106.2, 1);

/* ------------------------------------------------- short light palms (2026 pass) */
// Deterministic placement in three bands: avenue verge (every 26 m), plaza rim, and each
// lot's front/side yard in the house's local frame. Everything avoids the overpass
// footprint, the paved approaches (driveway + walkway), the plaza asphalt and the lamps.
const PALM_PREFAB = 'palm_short';
const PALM_VERGE_X = 12.5;
const PALM_VERGE_STEP = 26;
const PALM_VERGE_FIRST_Z = 84;
const PALM_PLAZA_R = 33.6;
const PALM_PLAZA_ANGLES = [15, 45, 130, 155, 180, 205, 230, 255, 280, 305, 345];
const PALM_YARD_OFFSETS = [
  [-8.5, -9.5],
  [10.4, -9.5],
  [-10.8, -3.0],
  [10.8, 3.0],
];

const avenueApproachZ = [];
for (const house of HOUSES) {
  const east = house.rotationY === 90;
  for (const [lo, hi] of PAVING_SPANS) {
    avenueApproachZ.push(east ? [house.position[2] - hi, house.position[2] - lo] : [house.position[2] + lo, house.position[2] + hi]);
  }
}

const palmScale = (index) => round(0.82 + ((index * 7 + 3) % 5) * 0.045); // 0.82 .. 1.0
const palmYaw = (index) => (index * 53) % 360; // deterministic variety, no random
let palmSeq = 0;
const addPalm = (x, z, group) => {
  palmSeq += 1;
  add({
    id: `palm_${group}_${String(palmSeq).padStart(3, '0')}`,
    prefab: PALM_PREFAB,
    position: [round(x), 0, round(z)],
    rotationY: palmYaw(palmSeq),
    scale: palmScale(palmSeq),
    category: 'prop',
    instanced: true,
    tags: ['palm', 'prop', group],
    shadow: false,
  });
};

const palmsSkipped = [];
for (const side of [-1, 1]) {
  for (let i = 0; i < 12; i += 1) {
    const z = PALM_VERGE_FIRST_Z - i * PALM_VERGE_STEP;
    if (Math.abs(z - BRIDGE_Z) < 10) {
      palmsSkipped.push({ group: 'verge', z, reason: 'bridge' });
      continue;
    }
    if (avenueApproachZ.some(([a, b]) => z > a - 2.6 && z < b + 2.6)) {
      palmsSkipped.push({ group: 'verge', z, reason: 'approach' });
      continue;
    }
    addPalm(side * PALM_VERGE_X, z, 'verge');
  }
}

for (const phi of PALM_PLAZA_ANGLES) {
  const [x, , z] = aroundCentre(phi, PALM_PLAZA_R);
  addPalm(x, z, 'plaza');
}

// corner quadrants and the strip past the outermost lots: the front verge is only 0.4 m
// deep, so kerbside palms would land inside the lots
for (const cx of [-70, -16, 16, 70]) {
  for (const side of [-1, 1]) addPalm(cx, CROSS_Z + side * 12.5, 'cross');
}
for (const z of [120, 144, 168]) {
  for (const side of [-1, 1]) addPalm(side * PALM_VERGE_X, z, 'north');
}
for (let z = 72; z >= -96; z -= 16) addPalm(110.6, z, 'loop');

for (const house of [...HOUSES, ...CULDESAC_HOUSES, ...CROSS_HOUSES, ...NORTH_LOTS, ...LOOP_LOTS]) {
  for (const [lx, lz] of PALM_YARD_OFFSETS) {
    const [x, , z] = toWorld(house.position, house.rotationY, [lx, 0, lz]);
    if (inEastStreetVerge([x, 0, z])) continue;
    addPalm(x, z, 'yard');
  }
}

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
    toZ: CULDESAC_MOUTH_Z,
    tiles: tiles.length,
    culdesacCentreZ: CULDESAC_CENTRE_Z,
    cross: {
      axis: `Z=${CROSS_Z}`,
      z: CROSS_Z,
      fromX: -CROSS_TILE_X[CROSS_TILE_X.length - 1] - TILE / 2,
      toX: CROSS_TILE_X[CROSS_TILE_X.length - 1] + TILE / 2,
      tiles: CROSS_TILE_X.length * 2,
      junctionId: 'cross_junction_01',
      houses: CROSS_HOUSES.length,
      lotOffsetZ: CROSS_LOT_Z,
    },
    loop: {
      x: LOOP_X,
      endZ: LOOP_END_Z,
      tiles: LOOP_TILES_Z.length,
      houses: LOOP_LOTS.length,
      junctions: ['loop_junction_north'],
    },
    northArm: {
      axis: 'X=0',
      fromZ: NORTH_ARM_TILES[0] - TILE / 2,
      toZ: NORTH_BULB_Z,
      tiles: NORTH_ARM_TILES.length,
      bulbZ: NORTH_BULB_Z,
      houses: NORTH_LOTS.length,
    },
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
    footprint: {
      x: [-BRIDGE_HALF_LENGTH, BRIDGE_HALF_LENGTH],
      z: [BRIDGE_Z - BRIDGE_HALF_WIDTH, BRIDGE_Z + BRIDGE_HALF_WIDTH],
    },
  },
  culdesac: {
    centre: [0, 0, CULDESAC_CENTRE_Z],
    mouthZ: CULDESAC_MOUTH_Z,
    radius: CULDESAC_ASPHALT_R,
    outerRadius: CULDESAC_OUTER_R,
    houseRadius: CULDESAC_HOUSE_R,
    houseAngles: CULDESAC_HOUSES.map((h) => h.phi),
  },
  terrain: {
    type: 'grass',
    groundY: 0,
    roadLift: 0.02,
    sidewalkTop: 0.18,
    chunkAligned: 250,
    grass: '#7BA55C',
    grassLight: '#8FB86A',
    grassDark: '#6B9550',
    dirt: '#C4B08A',
    driveway: '#C8C6BE',
    asphalt: '#5A5C5E',
    sidewalk: '#D0CEC6',
    palms: { prefab: PALM_PREFAB, vergeX: PALM_VERGE_X, vergeStep: PALM_VERGE_STEP, plazaRadius: PALM_PLAZA_R },
  },
  environment: {
    skyTop: '#8FBCE0',
    skyHorizon: '#DCE8F0',
    sun: '#FFF4E0',
    sunIntensity: 0.85,
    sunElevationDeg: 45,
    hemiSky: '#A8C8E8',
    hemiGround: '#8F9A78',
    hemiIntensity: 0.55,
    ambient: '#FFE9CF',
    ambientIntensity: 0.42,
    fogColor: '#DCE8F0',
    fogNear: 150,
    fogFar: 600,
    exposure: 0.95,
    shadow: { radius: 2, bias: -0.0005, normalBias: 0.03 },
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
    buildings: instances.filter((i) => i.category === 'building').length,
    doors: instances.filter((i) => i.category === 'house' || i.category === 'building').length,
    props: instances.filter((i) => i.category === 'prop').length,
    instancedProps: instances.filter((i) => i.instanced).length,
    palms: instances.filter((i) => i.prefab === PALM_PREFAB).length,
    bridgeSegments: instances.filter((i) => i.prefab === 'overpass_bridge_30m').length,
    driveways: instances.filter((i) => i.prefab === 'driveway_pad').length,
    houseTypes: [...new Set(instances.filter((i) => i.category === 'house').map((i) => i.prefab))].sort(),
  },
  instances,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify(layout, null, 2)}\n`);
console.log('layout written ->', outFile);
console.log(layout.stats);
console.log(`palms: ${layout.stats.palms} (verge ${instances.filter((i) => (i.tags || []).includes('verge')).length}, plaza ${instances.filter((i) => (i.tags || []).includes('plaza') && i.prefab === PALM_PREFAB).length}, yard ${instances.filter((i) => (i.tags || []).includes('yard')).length}), skipped ${palmsSkipped.length}`);
for (const skip of palmsSkipped) console.log(`  skipped verge palm z=${skip.z} (${skip.reason})`);
