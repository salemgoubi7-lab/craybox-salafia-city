// STEP 2.4–2.7 — Californian suburban houses + the open/close garage.
// Houses are hollow shells: interior floor, partitions with door openings, glazing on both
// faces, reserved furniture slots and (two-storey) walkable stairs.
// Front facade always faces local -Z (documented convention in the layout header).
import { Buf, mix } from './glb.mjs';
import {
  C,
  doorLeaf,
  doorZ,
  gableRoof,
  hipRoof,
  railingX,
  railingZ,
  shedRoof,
  stairColliders,
  stairs,
  wallX,
  wallZ,
  windowX,
  windowZ,
} from './geomkit.mjs';

const BLACK = [0, 0, 0];
const T = 0.24; // wall thickness
const BASE = 0.3; // foundation top = ground floor level
const SLAB = 0.14; // floor / ceiling slab thickness
const DOOR_W = 0.95; // interior door opening
const DOOR_H = 2.05;

function boxCollider(x, y, z, w, h, d, name) {
  return { name, size: [w, h, d], offset: [x, y, z] };
}

function cornerBoards(buf, { W, D, y0, y1, color }) {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      buf.boxMinMax(
        (sx * W) / 2 - (sx * 0.16) / 2 - (sx > 0 ? 0 : 0),
        y0,
        (sz * D) / 2 - (sz * 0.16) / 2,
        (sx * W) / 2 + 0.08,
        y1,
        (sz * D) / 2 + 0.08,
        color
      );
    }
  }
}

// Plinth band around the shell only: a solid slab here would cap the hollow interior.
function floorTrimBand(buf, { W, D, y, color, t = 0.14, h = 0.16 }) {
  const x0 = -W / 2 - 0.06;
  const x1 = W / 2 + 0.06;
  const z0 = -D / 2 - 0.06;
  const z1 = D / 2 + 0.06;
  buf.boxMinMax(x0, y, z0, x1, y + h, z0 + t, color);
  buf.boxMinMax(x0, y, z1 - t, x1, y + h, z1, color);
  buf.boxMinMax(x0, y, z0 + t, x0 + t, y + h, z1 - t, color);
  buf.boxMinMax(x1 - t, y, z0 + t, x1, y + h, z1 - t, color);
}

/* ------------------------------------------------------------------ garage */

export function buildGarage() {
  const body = new Buf();
  const door = new Buf();

  const W = 7;
  const D = 6;
  const H = 3.2;
  const openingW = 5.2;
  const openingH = 2.6;

  // floor + apron
  body.boxMinMax(-W / 2, 0, -D / 2, W / 2, 0.12, D / 2, C.concrete_base);
  body.boxMinMax(-3.1, 0, -D / 2 - 1.6, 3.1, 0.06, -D / 2, C.sidewalk);

  const colliders = [];

  // front wall (door opening left completely free)
  colliders.push(
    ...wallX(body, {
      x0: -W / 2,
      x1: W / 2,
      z0: -D / 2,
      z1: -D / 2 + T,
      y0: 0.12,
      y1: H,
      color: C.house_pink,
      openings: [{ x0: -openingW / 2, x1: openingW / 2, y0: 0, y1: openingH }],
    })
  );
  // back wall + side walls
  colliders.push(
    ...wallX(body, { x0: -W / 2, x1: W / 2, z0: D / 2 - T, z1: D / 2, y0: 0.12, y1: H, color: C.house_pink })
  );
  colliders.push(
    ...wallZ(body, { z0: -D / 2 + T, z1: D / 2 - T, x0: -W / 2, x1: -W / 2 + T, y0: 0.12, y1: H, color: C.house_pink })
  );
  colliders.push(
    ...wallZ(body, { z0: -D / 2 + T, z1: D / 2 - T, x0: W / 2 - T, x1: W / 2, y0: 0.12, y1: H, color: C.house_pink })
  );

  // door surround trim
  for (const sx of [-1, 1]) {
    body.boxMinMax((sx * openingW) / 2 - 0.1, 0, -D / 2 - 0.08, (sx * openingW) / 2 + 0.1, openingH + 0.1, -D / 2 + 0.02, C.trim);
  }
  body.boxMinMax(-openingW / 2 - 0.1, openingH, -D / 2 - 0.08, openingW / 2 + 0.1, openingH + 0.2, -D / 2 + 0.02, C.trim);

  // shed roof, high at the back so rain sheds toward the driveway
  shedRoof(body, {
    z: 0,
    w: W + 0.7,
    d: D + 0.6,
    yHigh: H + 0.45,
    yLow: H + 0.12,
    color: C.roof_grey,
    trim: C.trim,
  });

  // GarageDoor child mesh — pivot at its bottom-centre edge (y = 0 .. openingH)
  const panels = 4;
  for (let i = 0; i < panels; i += 1) {
    const y0 = (i * openingH) / panels + 0.015;
    const y1 = ((i + 1) * openingH) / panels - 0.015;
    const shade = i % 2 === 0 ? C.garage_door : mix(C.garage_door, BLACK, 0.12);
    door.boxMinMax(-openingW / 2 + 0.05, y0, -0.07, openingW / 2 - 0.05, y1, 0.07, shade);
  }
  for (const sx of [-1, 1]) {
    door.boxMinMax((sx * openingW) / 2 - 0.05, 0, -0.07, (sx * openingW) / 2 + 0.05, openingH, 0.07, mix(C.garage_door, BLACK, 0.2));
  }

  return {
    nodes: [
      { name: 'GarageBody', buf: body },
      { name: 'GarageDoor', buf: door, translation: [0, 0, -D / 2 - 0.06] },
    ],
    colliders,
    doorCollider: {
      name: 'GarageDoor',
      size: [openingW + 0.1, openingH, 0.24],
      offset: [0, openingH / 2, -D / 2 - 0.06],
      node: 'GarageDoor',
      openTravel: 0,
      openTiltDegrees: -82,
      clearance: { width: openingW, height: openingH },
      entranceOffset: [0, 1.2, -D / 2 - 1.6],
    },
  };
}

/* --------------------------------------------------------------- shell parts */

function pushBoxes(colliders, boxes, prefix) {
  boxes.forEach((b, i) => {
    colliders.push({
      name: `${prefix}_${String(i).padStart(2, '0')}`,
      size: [b.w, b.h, b.d],
      offset: [b.x, b.y, b.z],
    });
  });
}

/** Window with the trim outside and a glazed pane through the wall so it reads inside too. */
// Panes go to the GlassPanes node (white vertex colour so the shared transparent material
// drives the tint). Mid-wall placement keeps them readable from the interior.
const GLASS_WHITE = [1, 1, 1];

function glazedZ(buf, { x, y, z, w, h, facing, glassBuf }) {
  windowZ(buf, { x, y, z, w, h, facing, trim: C.trim, frameOnly: true });
  (glassBuf || buf).boxMinMax(x - w / 2, y, z - 0.035, x + w / 2, y + h, z + 0.035, GLASS_WHITE);
}

function glazedX(buf, { x, z, y, w, h, facing, glassBuf }) {
  windowX(buf, { x, z, y, w, h, facing, trim: C.trim, frameOnly: true });
  (glassBuf || buf).boxMinMax(x - 0.035, y, z - w / 2, x + 0.035, y + h, z + w / 2, GLASS_WHITE);
}

function doorJambsZ(buf, { x0, x1, y, z }) {
  for (const x of [x0, x1]) {
    buf.boxMinMax(x - 0.05, y, z - T / 2 - 0.02, x + 0.05, y + DOOR_H + 0.05, z + T / 2 + 0.02, C.trim);
  }
  buf.boxMinMax(x0 - 0.05, y + DOOR_H, z - T / 2 - 0.02, x1 + 0.05, y + DOOR_H + 0.09, z + T / 2 + 0.02, C.trim);
}

function doorJambsX(buf, { z0, z1, y, x }) {
  for (const z of [z0, z1]) {
    buf.boxMinMax(x - T / 2 - 0.02, y, z - 0.05, x + T / 2 + 0.02, y + DOOR_H + 0.05, z + 0.05, C.trim);
  }
  buf.boxMinMax(x - T / 2 - 0.02, y + DOOR_H, z0 - 0.05, x + T / 2 + 0.02, y + DOOR_H + 0.09, z1 + 0.05, C.trim);
}

/** Interior partition along X at `z`, with optional door openings (x0,x1 pairs). */
function partitionX(buf, colliders, { z, x0, x1, y0, y1, doors = [], color = C.wall_int }) {
  const boxes = wallX(buf, {
    x0,
    x1,
    z0: z - T / 2,
    z1: z + T / 2,
    y0,
    y1,
    color,
    openings: doors.map(([a, b]) => ({ x0: a, x1: b, y0, y1: y0 + DOOR_H })),
  });
  pushBoxes(colliders, boxes, 'partition');
  for (const [a, b] of doors) doorJambsZ(buf, { x0: a, x1: b, y: y0, z });
}

/** Interior partition along Z at `x`, with optional door openings (z0,z1 pairs). */
function partitionZ(buf, colliders, { x, z0, z1, y0, y1, doors = [], color = C.wall_int }) {
  const boxes = wallZ(buf, {
    z0,
    z1,
    x0: x - T / 2,
    x1: x + T / 2,
    y0,
    y1,
    color,
    openings: doors.map(([a, b]) => ({ z0: a, z1: b, y0, y1: y0 + DOOR_H })),
  });
  pushBoxes(colliders, boxes, 'partition');
  for (const [a, b] of doors) doorJambsX(buf, { z0: a, z1: b, y: y0, x });
}

/** Slab (floor or ceiling) with an optional rectangular opening for the stair well. */
function slabWithHole(buf, colliders, { y, thick, x0, x1, z0, z1, hole, color, tag }) {
  const rects = [];
  if (hole) {
    rects.push([x0, x1, z0, hole.z0]);
    rects.push([x0, x1, hole.z1, z1]);
    rects.push([x0, hole.x0, hole.z0, hole.z1]);
    rects.push([hole.x1, x1, hole.z0, hole.z1]);
  } else {
    rects.push([x0, x1, z0, z1]);
  }
  let n = 0;
  for (const [ax0, ax1, az0, az1] of rects) {
    if (ax1 - ax0 < 0.02 || az1 - az0 < 0.02) continue;
    buf.boxMinMax(ax0, y, az0, ax1, y + thick, az1, color);
    colliders.push({
      name: `${tag}_${String(n).padStart(2, '0')}`,
      size: [ax1 - ax0, thick, az1 - az0],
      offset: [(ax0 + ax1) / 2, y + thick / 2, (az0 + az1) / 2],
    });
    n += 1;
  }
  return n;
}

/* -------------------------------------------------------------------- houses */

const HOUSE_DEFAULTS = {
  W: 11,
  D: 9.8,
  wallH: 2.85,
  roofH: 1.55,
  roofStyle: 'hip',
  floors: 1,
  doorX: -2.0,
  porch: { x0: -5.0, x1: 0.3, depth: 2.5 },
  chimney: true,
};

/**
 * Builds one hollow house. Returns the GLB nodes, compound Box colliders, the reserved
 * furniture slots and the interior description the validator checks against.
 */
export function buildHouse(spec) {
  const cfg = { ...HOUSE_DEFAULTS, ...spec };
  const { wallColor, roofColor, roofStyle, floors, W, D, wallH, roofH, doorX, porch, chimney } = cfg;
  const buf = new Buf();
  // Window panes live in their own node so the runtime can give them the shared transparent
  // glass material; the frames stay in HouseBody.
  const glassBuf = new Buf();
  const nodes = [];
  const doors = [];
  const colliders = [];
  const furnitureSlots = [];
  let doorSeq = 0;

  /** Swing door in an X-aligned opening at plane `z` (front facade or a Z-running partition). */
  const addDoorX = (a, b, z, y0, h, swingDeg, entranceZ) => {
    const w = b - a;
    const leaf = new Buf();
    doorLeaf(leaf, { w, h });
    doorSeq += 1;
    const node = `Door${String(doorSeq).padStart(2, '0')}`;
    nodes.push({ name: node, buf: leaf, translation: [a, y0, z] });
    doors.push({
      id: `door_${String(doorSeq).padStart(2, '0')}`,
      node,
      hinge: [a, y0, z],
      size: [w, h, 0.06],
      baseYaw: 0,
      openAngle: swingDeg,
      collider: { name: `door_${doorSeq}_closed`, size: [w, h, 0.14], offset: [(a + b) / 2, y0 + h / 2, z] },
      entrance: [(a + b) / 2, y0, entranceZ],
    });
  };

  /** Swing door in a Z-aligned opening at plane `x` (partitions running along Z). */
  const addDoorZ = (z0, z1, x, y0, h, swingDeg, entranceX) => {
    const w = z1 - z0;
    const leaf = new Buf();
    doorLeaf(leaf, { w, h });
    doorSeq += 1;
    const node = `Door${String(doorSeq).padStart(2, '0')}`;
    // -90 deg yaw lays the hinge-space leaf along +Z; the runtime adds the swing on top
    nodes.push({ name: node, buf: leaf, translation: [x, y0, z0], rotation: [0, -0.7071068, 0, 0.7071068] });
    doors.push({
      id: `door_${String(doorSeq).padStart(2, '0')}`,
      node,
      hinge: [x, y0, z0],
      size: [w, h, 0.06],
      baseYaw: -90,
      openAngle: swingDeg,
      collider: { name: `door_${doorSeq}_closed`, size: [w, h, 0.14], offset: [x, y0 + h / 2, (z0 + z1) / 2] },
      entrance: [entranceX, y0, (z0 + z1) / 2],
    });
  };

  const wallTop = BASE + wallH * floors;
  const upperY = floors === 2 ? BASE + wallH : null;
  const ceilY = wallTop - SLAB;
  const frontZ = -D / 2;
  const backZ = D / 2;
  const leftX = -W / 2;
  const rightX = W / 2;
  const inX = rightX - T;
  const inZ = backZ - T;
  const groove = mix(wallColor, BLACK, 0.12);
  const winH = 1.5;
  const sillG = BASE + 0.95;
  const sillU = floors === 2 ? upperY + 0.85 : 0;
  const upWinH = 1.45;

  // ---------------------------------------------------------------- structure
  buf.boxMinMax(leftX - 0.25, 0, frontZ - 0.25, rightX + 0.25, BASE, backZ + 0.25, C.concrete_base);
  // 12 mm above the foundation top so the wood never z-fights the concrete slab
  buf.boxMinMax(leftX + T - 0.02, BASE - 0.02, frontZ + T - 0.02, rightX - T + 0.02, BASE + 0.012, backZ - T + 0.02, C.floor_wood);
  colliders.push(boxCollider(0, BASE - 0.003, 0, W - 2 * T, 0.03, D - 2 * T, 'interior_floor'));

  // ------------------------------------------------------------- front facade
  const frontGround = [
    { x: 1.5, w: 1.7 },
    { x: 3.7, w: 1.2 },
  ];
  const frontUpper = [
    { x: -3.1, w: 1.3 },
    { x: 1.2, w: 1.5 },
  ];
  const frontOpenings = [
    { x0: doorX - 0.55, x1: doorX + 0.55, y0: 0, y1: BASE + 2.15 },
    ...frontGround.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: sillG, y1: sillG + winH })),
    ...(floors === 2 ? frontUpper.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: sillU, y1: sillU + upWinH })) : []),
  ];
  pushBoxes(
    colliders,
    wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: frontZ,
      z1: frontZ + T,
      y0: BASE,
      y1: wallTop,
      color: wallColor,
      innerColor: C.wall_int,
      inner: [0, 0, 1],
      openings: frontOpenings,
      grooveColor: groove,
      grooveStep: 0.56,
      // outer face: the default groove plane is z1, which is the interior lining on this wall
      grooveZ: frontZ,
    }),
    'wall_front'
  );

  // -------------------------------------------------------------- back facade
  const backGround = [
    { x: -2.6, w: 1.6 },
    { x: 2.4, w: 1.4 },
  ];
  const backOpenings = [
    ...backGround.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: sillG, y1: sillG + winH })),
    ...(floors === 2 ? backGround.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: sillU, y1: sillU + upWinH })) : []),
  ];
  pushBoxes(
    colliders,
    wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: backZ - T,
      z1: backZ,
      y0: BASE,
      y1: wallTop,
      color: wallColor,
      innerColor: C.wall_int,
      inner: [0, 0, -1],
      openings: backOpenings,
      grooveColor: groove,
      grooveStep: 0.56,
      grooveZ: backZ,
    }),
    'wall_back'
  );

  // -------------------------------------------------------------- side facades
  const sideLeft = [
    { z: -2.0, w: 1.3 },
    { z: 3.0, w: 1.2 },
  ];
  const sideRight = [
    { z: -2.2, w: 1.3 },
    { z: 2.6, w: 1.1 },
  ];
  const sideOpenings = (list) => [
    ...list.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: sillG, y1: sillG + winH })),
    ...(floors === 2 ? list.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: sillU, y1: sillU + upWinH })) : []),
  ];
  pushBoxes(
    colliders,
    wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: leftX,
      x1: leftX + T,
      y0: BASE,
      y1: wallTop,
      color: wallColor,
      innerColor: C.wall_int,
      inner: [1, 0, 0],
      openings: sideOpenings(sideLeft),
      grooveColor: groove,
      grooveStep: 0.56,
      grooveX: leftX,
    }),
    'wall_left'
  );
  pushBoxes(
    colliders,
    wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: rightX - T,
      x1: rightX,
      y0: BASE,
      y1: wallTop,
      color: wallColor,
      innerColor: C.wall_int,
      inner: [-1, 0, 0],
      openings: sideOpenings(sideRight),
      grooveColor: groove,
      grooveStep: 0.56,
      grooveX: rightX,
    }),
    'wall_right'
  );

  floorTrimBand(buf, { W, D, y: BASE - 0.02, color: C.trim });
  if (floors === 2) floorTrimBand(buf, { W, D, y: upperY - 0.08, color: C.trim });
  cornerBoards(buf, { W, D, y0: BASE, y1: wallTop, color: C.trim });

  // ------------------------------------------------------------------ glazing
  for (const w of frontGround) glazedZ(buf, { x: w.x, y: sillG, z: frontZ, w: w.w, h: winH, facing: -1, glassBuf });
  for (const w of backGround) glazedZ(buf, { x: w.x, y: sillG, z: backZ, w: w.w, h: winH, facing: 1, glassBuf });
  for (const w of sideLeft) glazedX(buf, { x: leftX, z: w.z, y: sillG, w: w.w, h: winH, facing: -1, glassBuf });
  for (const w of sideRight) glazedX(buf, { x: rightX, z: w.z, y: sillG, w: w.w, h: winH, facing: 1, glassBuf });
  if (floors === 2) {
    for (const w of frontUpper) glazedZ(buf, { x: w.x, y: sillU, z: frontZ, w: w.w, h: upWinH, facing: -1, glassBuf });
    for (const w of backGround) glazedZ(buf, { x: w.x, y: sillU, z: backZ, w: w.w, h: upWinH, facing: 1, glassBuf });
    for (const w of sideLeft) glazedX(buf, { x: leftX, z: w.z, y: sillU, w: w.w, h: upWinH, facing: -1, glassBuf });
    for (const w of sideRight) glazedX(buf, { x: rightX, z: w.z, y: sillU, w: w.w, h: upWinH, facing: 1, glassBuf });
  }
  doorZ(buf, { x: doorX, y: BASE, z: frontZ, w: 1.1, h: 2.15, facing: -1, trim: C.trim, frameOnly: true });
  // front door swings inward (+Z) and is the first door in every manifest
  addDoorX(doorX - 0.55, doorX + 0.55, frontZ + 0.04, BASE, 2.15, -95, frontZ - 1.1);

  // -------------------------------------------------------- ground floor rooms
  // One back wall splits bedroom (west) + bathroom (east) from the open kitchen/living.
  const backWallZ = 1.42;
  // ground-floor partitions stop under the mid slab so the upper storey keeps its own plan
  const groundTop = floors === 2 ? upperY - SLAB : ceilY;
  if (floors === 2) {
    // the stair hall keeps the east bay open, so the back wall stops at x = 2.9
    partitionX(buf, colliders, { z: backWallZ, x0: -inX, x1: 0.2, y0: BASE, y1: groundTop, doors: [[-3.6, -2.65]] });
    partitionX(buf, colliders, { z: backWallZ, x0: 0.44, x1: 2.9, y0: BASE, y1: groundTop, doors: [[1.2, 2.1]] });
    addDoorX(-3.6, -2.65, backWallZ, BASE, DOOR_H, 95, backWallZ - 1.0);
    addDoorX(1.2, 2.1, backWallZ, BASE, DOOR_H, 95, backWallZ - 1.0);
    partitionZ(buf, colliders, { x: 0.32, z0: backWallZ + T / 2, z1: inZ, y0: BASE, y1: groundTop });
    partitionZ(buf, colliders, { x: 3.02, z0: backWallZ + T / 2, z1: inZ, y0: BASE, y1: groundTop });
  } else {
    partitionX(buf, colliders, {
      z: backWallZ,
      x0: -inX,
      x1: inX,
      y0: BASE,
      y1: groundTop,
      doors: [
        [-3.6, -2.65],
        [2.6, 3.55],
      ],
    });
    addDoorX(-3.6, -2.65, backWallZ, BASE, DOOR_H, 95, backWallZ - 1.0);
    addDoorX(2.6, 3.55, backWallZ, BASE, DOOR_H, 95, backWallZ - 1.0);
    partitionZ(buf, colliders, { x: 0.78, z0: backWallZ + T / 2, z1: inZ, y0: BASE, y1: groundTop });
  }

  furnitureSlots.push(
    { id: 'bed_1', type: 'bed', floor: 0, position: [-2.8, BASE, 3.4], rotationY: 180 },
    { id: 'sofa_1', type: 'sofa', floor: 0, position: [0.2, BASE, -2.4], rotationY: 0 },
    { id: 'table_1', type: 'table', floor: 0, position: [2.9, BASE, -2.0], rotationY: 90 },
    { id: 'kitchen_1', type: 'kitchen', floor: 0, position: [-4.3, BASE, -3.5], rotationY: 0 },
    { id: 'bath_1', type: 'bath', floor: 0, position: [floors === 2 ? 1.6 : 3.6, BASE, 3.5], rotationY: 270 }
  );

  // ------------------------------------------------------- upper floor (2 storey)
  let stairInfo = null;
  if (floors === 2) {
    // run 0.44 m keeps the character's 0.42 m step probe looking exactly one tread ahead
    const stairW = 1.1;
    const stairSteps = 13;
    const stairRise = wallH / stairSteps;
    const stairRun = 0.44;
    const stairX = rightX - T - stairW / 2 - 0.04;
    const stairTopZ = 3.6;
    const stairBottomZ = stairTopZ - stairSteps * stairRun;
    const hole = {
      x0: stairX - stairW / 2 - 0.05,
      x1: inX,
      z0: stairBottomZ - 0.1,
      z1: stairTopZ,
    };

    stairs(buf, {
      x: stairX,
      z: stairTopZ,
      y0: upperY,
      w: stairW,
      steps: stairSteps,
      rise: stairRise,
      run: stairRun,
      color: C.floor_wood,
      facing: -1,
    });
    // stringer skirt so the underside reads as a solid staircase from the living room
    buf.boxMinMax(stairX - stairW / 2 - 0.06, BASE, stairBottomZ, stairX - stairW / 2, upperY, stairTopZ, C.wall_int);
    for (const c of stairColliders({
      x: stairX,
      z: stairTopZ,
      y0: upperY,
      w: stairW,
      steps: stairSteps,
      rise: stairRise,
      run: stairRun,
      facing: -1,
    })) {
      colliders.push(c);
    }
    stairInfo = {
      x: stairX,
      width: stairW,
      steps: stairSteps,
      rise: Number(stairRise.toFixed(4)),
      run: stairRun,
      bottomZ: stairBottomZ,
      topZ: stairTopZ,
      bottomY: BASE,
      topY: upperY,
      hole,
    };

    // upper floor slab with the stair well cut out
    slabWithHole(buf, colliders, {
      y: upperY - SLAB,
      thick: SLAB,
      x0: -inX,
      x1: inX,
      z0: -inZ,
      z1: inZ,
      hole,
      color: C.floor_wood,
      tag: 'upper_slab',
    });

    // guard rails around the open sides of the stair well
    railingZ(buf, { z0: hole.z0, z1: hole.z1, y: upperY, x: hole.x0, h: 1.0 });
    railingX(buf, { x0: hole.x0, x1: hole.x1, y: upperY, z: hole.z0, h: 1.0 });
    colliders.push(boxCollider(hole.x0, upperY + 0.5, (hole.z0 + hole.z1) / 2, 0.14, 1.0, hole.z1 - hole.z0, 'stair_rail_side'));
    colliders.push(boxCollider((hole.x0 + hole.x1) / 2, upperY + 0.5, hole.z0, hole.x1 - hole.x0, 1.0, 0.14, 'stair_rail_front'));

    // upper storey: hall/landing (east, with the stair top) + bedroom (west)
    partitionZ(buf, colliders, { x: 1.02, z0: -inZ, z1: inZ, y0: upperY, y1: ceilY, doors: [[0.8, 1.75]] });
    addDoorZ(0.8, 1.75, 1.02, upperY, DOOR_H, -95, 0.15);

    furnitureSlots.push(
      { id: 'bed_2', type: 'bed', floor: 1, position: [-3.2, upperY, 0.6], rotationY: 180 },
      { id: 'desk_2', type: 'desk', floor: 1, position: [-3.4, upperY, 3.6], rotationY: 0 }
    );
  }

  // ceilings
  // 6 cm into the walls: a hairline gap at the wall head would otherwise show the sky (blue sliver)
  slabWithHole(buf, colliders, {
    y: ceilY,
    thick: SLAB,
    x0: -inX - 0.06,
    x1: inX + 0.06,
    z0: -inZ - 0.06,
    z1: inZ + 0.06,
    hole: null,
    color: C.ceiling,
    tag: 'ceiling',
  });

  // --------------------------------------------------------------------- roof
  const roofArgs = {
    y: wallTop,
    w: W,
    d: D,
    h: roofH,
    overhang: 0.5,
    color: roofColor,
    ridgeColor: mix(roofColor, BLACK, 0.3),
    fasciaColor: C.trim,
  };
  if (roofStyle === 'gable') gableRoof(buf, roofArgs);
  else hipRoof(buf, roofArgs);

  if (chimney) {
    const cx = 2.4;
    const cz = 1.0;
    buf.boxMinMax(
      cx - 0.4,
      wallTop + roofH * 0.25,
      cz - 0.4,
      cx + 0.4,
      wallTop + roofH + 0.12,
      cz + 0.4,
      mix(wallColor, C.trim, 0.35)
    );
    buf.boxMinMax(cx - 0.46, wallTop + roofH + 0.12, cz - 0.46, cx + 0.46, wallTop + roofH + 0.24, cz + 0.46, C.trim_dark);
  }

  // -------------------------------------------------------------------- porch
  const porchFloorY = 0.38;
  if (porch) {
    const { x0, x1, depth } = porch;
    const pz = frontZ - depth;
    buf.boxMinMax(x0, 0, pz, x1, porchFloorY, frontZ, C.sidewalk);
    colliders.push(boxCollider((x0 + x1) / 2, porchFloorY / 2, pz + depth / 2, x1 - x0, porchFloorY, depth, 'porch_floor'));
    // A two-storey porch is capped by the first-floor slab line, so the columns stop under the
    // porch roof instead of running up through it to the second-floor eave.
    const columnTop = (floors === 2 ? upperY : wallTop) - 0.15;
    for (const px of [x0 + 0.22, x1 - 0.22]) {
      buf.boxMinMax(px - 0.13, porchFloorY, pz + 0.18, px + 0.13, columnTop, pz + 0.44, C.trim);
    }
    railingX(buf, { x0: x0 + 0.2, x1: doorX - 1.0, y: porchFloorY, z: pz + 0.3, h: 0.95, color: C.trim });
    railingX(buf, { x0: doorX + 1.0, x1: x1 - 0.2, y: porchFloorY, z: pz + 0.3, h: 0.95, color: C.trim });
    railingZ(buf, { z0: pz + 0.3, z1: frontZ - 0.1, y: porchFloorY, x: x0 + 0.22, h: 0.95, color: C.trim });
    railingZ(buf, { z0: pz + 0.3, z1: frontZ - 0.1, y: porchFloorY, x: x1 - 0.22, h: 0.95, color: C.trim });
    shedRoof(buf, {
      x: (x0 + x1) / 2,
      z: pz + depth / 2,
      w: x1 - x0 + 0.35,
      d: depth + 0.45,
      yHigh: columnTop + 0.5,
      yLow: columnTop + 0.12,
      color: roofColor,
      trim: C.trim,
      // house wall sits at +Z from the porch, so the roof must rise toward it
      highEdge: '+z',
    });
    stairs(buf, { x: doorX, z: pz, y0: porchFloorY, w: 1.7, steps: 2, rise: 0.19, run: 0.34, color: C.sidewalk, facing: -1 });
    colliders.push(
      ...stairColliders({ x: doorX, z: pz, y0: porchFloorY, w: 1.7, steps: 2, rise: 0.19, run: 0.34, facing: -1 }).map((c, i) => ({
        ...c,
        name: `porch_step_${i}`,
      }))
    );
    // short walkway stub: the driveway prefab carries the run to the kerb
    buf.boxMinMax(doorX - 0.8, 0, pz - 1.4, doorX + 0.8, 0.02, pz - 0.68, C.sidewalk);
  }

  const bodyExtent = {
    w: Number((W + 1.0).toFixed(3)),
    d: Number((D + 1.0).toFixed(3)),
    h: Number((wallTop + roofH + (chimney ? 0.24 : 0)).toFixed(3)),
  };

  nodes.unshift({ name: 'HouseBody', buf });
  if (glassBuf.vertexCount > 0) {
    nodes.push({ name: 'GlassPanes', buf: glassBuf });
  }

  return {
    nodes,
    doors,
    colliders,
    furnitureSlots,
    bodyExtent,
    interior: {
      floors,
      floorY: BASE,
      upperFloorY: upperY,
      ceilingY: ceilY,
      wallThickness: T,
      doorWidth: DOOR_W,
      doorHeight: DOOR_H,
      interior: { x: [-inX, inX], z: [-inZ, inZ] },
      rooms:
        floors === 2
          ? ['living_kitchen', 'bedroom_1', 'bathroom_1', 'landing', 'bedroom_2']
          : ['living_kitchen', 'bedroom_1', 'bathroom_1'],
      stairs: stairInfo,
    },
  };
}

/* ------------------------------------------------------------- house variants */

export function buildHousePink1Story() {
  return buildHouse({
    wallColor: C.house_pink,
    roofColor: C.roof_brown,
    roofStyle: 'hip',
    porch: { x0: -5.0, x1: 0.4, depth: 2.5 },
  });
}

export function buildHouseBeige1Story() {
  return buildHouse({
    wallColor: C.house_beige,
    roofColor: C.roof_brown,
    roofStyle: 'gable',
    porch: { x0: -4.8, x1: 0.2, depth: 2.4 },
  });
}

export function buildHouseGray1Story() {
  return buildHouse({
    wallColor: C.house_gray,
    roofColor: C.roof_grey,
    roofStyle: 'hip',
    porch: { x0: -4.8, x1: 0.2, depth: 2.4 },
  });
}

export function buildHouseYellow1Story() {
  return buildHouse({
    wallColor: C.house_yellow,
    roofColor: C.roof_grey,
    roofStyle: 'hip',
    porch: { x0: -4.8, x1: 0.2, depth: 2.4 },
  });
}

export function buildHouseBlue2Story() {
  return buildHouse({
    floors: 2,
    D: 10.4,
    wallColor: C.house_blue,
    roofColor: C.roof_charcoal,
    roofStyle: 'hip',
    roofH: 1.2,
    porch: { x0: -5.2, x1: 0.4, depth: 2.6 },
  });
}

export function buildHouseWhite2Story() {
  return buildHouse({
    floors: 2,
    D: 10.4,
    wallColor: C.house_white,
    roofColor: C.roof_brown,
    roofStyle: 'hip',
    roofH: 1.2,
    porch: { x0: -3.6, x1: 0.1, depth: 2.1 },
  });
}
