// STEP 2.9 — CRAY WEAR clothing store: 10 x 8 m single-storey retail box with a
// glazed storefront, one swinging entrance door, an open interior (counter, display
// tables, wall shelves, two fitting mirrors), a pixel-font sign and reserved
// furniture slots. Front facade faces local -Z, same convention as the houses.
import { Buf, mix } from './glb.mjs';
import { C, doorLeaf, doorZ } from './geomkit.mjs';

const BLACK = [0, 0, 0];
const T = 0.22; // wall thickness
const BASE = 0.16; // shop floor level (kerb height)
const WALL_H = 3.4;
const SLAB = 0.16;
const GLASS_WHITE = [1, 1, 1];

const C_WALL = '#E6DED2';
const C_WALL_LO = '#8E7F6D';
const C_SIGN = '#1F2933';
const C_SIGN_TEXT = '#F5B301';
const C_COUNTER = '#7A5C46';
const C_SHELF = '#9C8468';

const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

const WALL = hex(C_WALL);
const WALL_LO = hex(C_WALL_LO);
const SIGN = hex(C_SIGN);
const SIGN_TEXT = hex(C_SIGN_TEXT);
const COUNTER = hex(C_COUNTER);
const SHELF = hex(C_SHELF);

// 3 x 5 pixel glyphs for the storefront sign (no font files, no textures).
const GLYPHS = {
  C: ['111', '100', '100', '100', '111'],
  R: ['110', '101', '110', '101', '101'],
  A: ['010', '101', '111', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
  W: ['101', '101', '111', '111', '101'],
  E: ['111', '100', '110', '100', '111'],
};

function pixelText(buf, text, { x, y, z, pixel = 0.11, depth = 0.05, color }) {
  const advance = pixel * 4;
  const total = text.length * advance - pixel;
  let cx = x - total / 2;
  for (const ch of text) {
    const glyph = GLYPHS[ch];
    if (glyph) {
      for (let row = 0; row < 5; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          if (glyph[row][col] !== '1') continue;
          // The storefront faces local -Z, so a viewer reads local +X right-to-left: mirror the
          // glyph box about the text centre or the whole sign comes out reversed.
          const px = 2 * x - (cx + col * pixel) - pixel * 0.92;
          const py = y + (4 - row) * pixel;
          buf.boxMinMax(px, py, z, px + pixel * 0.92, py + pixel * 0.92, z + depth, color);
        }
      }
    }
    cx += advance;
  }
}

export function buildClothingStore() {
  const buf = new Buf();
  const glassBuf = new Buf();
  const nodes = [];
  const doors = [];
  const colliders = [];
  const furnitureSlots = [];

  const frontZ = -4; // 8 m deep
  const backZ = 4;
  const leftX = -5; // 10 m wide
  const rightX = 5;
  const W = rightX - leftX; // 10 m wide
  const inX = rightX - T;
  const inZ = backZ - T;
  const ceilY = BASE + WALL_H;

  // ---------------------------------------------------------------- shell
  buf.boxMinMax(leftX - 0.3, 0, frontZ - 0.3, rightX + 0.3, BASE, backZ + 0.3, C.concrete_base);
  buf.boxMinMax(leftX + T, BASE, frontZ + T, rightX - T, BASE + 0.012, backZ - T, C.floor_tile);
  colliders.push({ name: 'store_floor', size: [W - 2 * T, 0.03, backZ - frontZ - 2 * T], offset: [0, BASE - 0.003, 0] });

  // storefront: low plinth + glazed bays either side of the entrance
  const doorX = -1.4;
  const doorW = 1.5;
  buf.boxMinMax(leftX, BASE, frontZ - 0.06, rightX, BASE + 0.55, frontZ + T, WALL_LO);
  buf.boxMinMax(leftX, BASE + 2.75, frontZ - 0.06, rightX, BASE + WALL_H, frontZ + T, WALL);
  colliders.push({ name: 'front_plinth', size: [W, 0.55, T + 0.06], offset: [0, BASE + 0.275, frontZ + T / 2] });
  colliders.push({ name: 'front_head', size: [W, WALL_H - 2.75, T + 0.06], offset: [0, BASE + (WALL_H + 2.75) / 2, frontZ + T / 2] });

  // glazed bays (left of the door, right of the door)
  const bays = [
    { x: -3.5, w: 2.4 },
    { x: 2.0, w: 4.2 },
  ];
  for (const bay of bays) {
    glassBuf.boxMinMax(bay.x - bay.w / 2, BASE + 0.55, frontZ + 0.02, bay.x + bay.w / 2, BASE + 2.75, frontZ + 0.09, GLASS_WHITE);
    // slim mullions
    for (let i = 0; i <= 2; i += 1) {
      const mx = bay.x - bay.w / 2 + (bay.w * i) / 2;
      buf.boxMinMax(mx - 0.045, BASE + 0.55, frontZ + 0.01, mx + 0.045, BASE + 2.75, frontZ + 0.13, C.metal);
    }
    buf.boxMinMax(bay.x - bay.w / 2, BASE + 0.5, frontZ + 0.01, bay.x + bay.w / 2, BASE + 0.6, frontZ + 0.14, C.metal);
  }
  // door jamb strip between the two bays
  buf.boxMinMax(doorX - doorW / 2 - 0.12, BASE + 0.5, frontZ + 0.01, doorX - doorW / 2, BASE + 2.75, frontZ + 0.14, C.metal);
  buf.boxMinMax(doorX + doorW / 2, BASE + 0.5, frontZ + 0.01, doorX + doorW / 2 + 0.12, BASE + 2.75, frontZ + 0.14, C.metal);
  buf.boxMinMax(doorX - doorW / 2, BASE + 2.65, frontZ + 0.01, doorX + doorW / 2, BASE + 2.78, frontZ + 0.14, C.metal);
  doorZ(buf, { x: doorX, y: BASE + 0.5, z: frontZ + T, w: doorW, h: 2.15, facing: -1, trim: C.metal, frameOnly: true });

  // swinging glass door (solid leaf so the collider reads and the prompt makes sense)
  {
    const leaf = new Buf();
    doorLeaf(leaf, { w: doorW, h: 2.15, panel: mix(WALL_LO, BLACK, 0.15), knob: true });
    nodes.push({ name: 'StoreDoor', buf: leaf, translation: [doorX - doorW / 2, BASE + 0.5, frontZ + T + 0.02] });
    doors.push({
      id: 'store_door',
      node: 'StoreDoor',
      hinge: [doorX - doorW / 2, BASE + 0.5, frontZ + T + 0.02],
      size: [doorW, 2.15, 0.06],
      baseYaw: 0,
      openAngle: -100,
      collider: { name: 'store_door_closed', size: [doorW, 2.15, 0.14], offset: [doorX, BASE + 1.575, frontZ + T + 0.02] },
      entrance: [doorX, BASE, frontZ - 1.2],
    });
  }

  // side + back walls
  for (const sx of [-1, 1]) {
    buf.boxMinMax(sx > 0 ? rightX - T : leftX, BASE, frontZ + T, sx > 0 ? rightX : leftX + T, BASE + WALL_H, backZ, WALL);
    colliders.push({
      name: `store_side_${sx > 0 ? 'east' : 'west'}`,
      size: [T, WALL_H, backZ - frontZ - T],
      offset: [sx * (W / 2 - T / 2), BASE + WALL_H / 2, (frontZ + T + backZ) / 2],
    });
  }
  buf.boxMinMax(leftX, BASE, backZ - T, rightX, BASE + WALL_H, backZ, WALL);
  colliders.push({ name: 'store_back', size: [W, WALL_H, T], offset: [0, BASE + WALL_H / 2, backZ - T / 2] });

  // ceiling slab + parapet roof
  buf.boxMinMax(leftX - 0.25, BASE + WALL_H, frontZ - 0.25, rightX + 0.25, ceilY + SLAB, backZ + 0.25, C.ceiling);
  colliders.push({ name: 'store_ceiling', size: [W + 0.5, SLAB, backZ - frontZ + 0.5], offset: [0, BASE + WALL_H + SLAB / 2, 0] });
  buf.boxMinMax(leftX - 0.3, BASE + WALL_H + SLAB, frontZ - 0.3, rightX + 0.3, BASE + WALL_H + SLAB + 0.34, frontZ - 0.1, WALL_LO);
  buf.boxMinMax(leftX - 0.3, BASE + WALL_H + SLAB, backZ + 0.1, rightX + 0.3, BASE + WALL_H + SLAB + 0.34, backZ + 0.3, WALL_LO);

  // sign band across the storefront
  buf.boxMinMax(leftX - 0.15, BASE + 2.85, frontZ - 0.16, rightX + 0.15, BASE + WALL_H - 0.1, frontZ - 0.02, SIGN);
  pixelText(buf, 'CRAY', { x: 1.9, y: BASE + 2.95, z: frontZ - 0.22, pixel: 0.105, depth: 0.06, color: SIGN_TEXT });
  pixelText(buf, 'WEAR', { x: -2.6, y: BASE + 2.95, z: frontZ - 0.22, pixel: 0.105, depth: 0.06, color: SIGN_TEXT });

  // ------------------------------------------------------------- interior fit-out
  // counter along the back wall (east half)
  buf.boxMinMax(1.2, BASE, 2.5, 4.4, BASE + 1.02, 3.4, COUNTER);
  buf.boxMinMax(1.1, BASE + 1.02, 2.42, 4.5, BASE + 1.08, 3.48, mix(COUNTER, BLACK, 0.25));
  colliders.push({ name: 'counter', size: [3.2, 1.08, 0.9], offset: [2.8, BASE + 0.54, 2.95] });

  // display tables (two), with a folded-stack of shirts on each
  for (const [tx, tz] of [
    [-2.4, 0.4],
    [1.4, 0.2],
  ]) {
    buf.boxMinMax(tx - 1.0, BASE, tz - 0.55, tx + 1.0, BASE + 0.78, tz + 0.55, SHELF);
    buf.boxMinMax(tx - 1.05, BASE + 0.78, tz - 0.6, tx + 1.05, BASE + 0.84, tz + 0.6, mix(SHELF, BLACK, 0.2));
    for (let i = 0; i < 3; i += 1) {
      const cxi = tx - 0.62 + i * 0.62;
      buf.boxMinMax(cxi - 0.2, BASE + 0.84, tz - 0.26, cxi + 0.2, BASE + 0.98, tz + 0.26, mix(C.house_pink, BLACK, i * 0.14));
    }
    colliders.push({ name: 'display_table', size: [2.1, 0.98, 1.2], offset: [tx, BASE + 0.49, tz] });
  }

  // wall shelving on the west wall (three bays)
  for (let i = 0; i < 3; i += 1) {
    const sz = -2.2 + i * 1.6;
    for (let level = 0; level < 3; level += 1) {
      const sy = BASE + 0.75 + level * 0.62;
      buf.boxMinMax(leftX + T, sy, sz - 0.62, leftX + T + 0.42, sy + 0.06, sz + 0.62, SHELF);
      // folded garments on the shelf
      for (let g = 0; g < 3; g += 1) {
        const gz = sz - 0.42 + g * 0.42;
        buf.boxMinMax(leftX + T + 0.05, sy + 0.06, gz - 0.15, leftX + T + 0.38, sy + 0.28, gz + 0.15, mix(C.house_blue, BLACK, level * 0.12));
      }
    }
    buf.boxMinMax(leftX + T, BASE, sz - 0.62, leftX + T + 0.06, BASE + 2.0, sz - 0.56, C.metal);
    buf.boxMinMax(leftX + T, BASE, sz + 0.56, leftX + T + 0.06, BASE + 2.0, sz + 0.62, C.metal);
  }
  colliders.push({ name: 'shelving', size: [0.45, 2.0, 5.0], offset: [leftX + T + 0.22, BASE + 1.0, -0.6] });

  // fitting mirrors on the east wall
  for (const mz of [-1.9, -0.6]) {
    buf.boxMinMax(rightX - T - 0.06, BASE + 0.12, mz - 0.42, rightX - T - 0.01, BASE + 2.05, mz + 0.42, C.trim);
    glassBuf.boxMinMax(rightX - T - 0.09, BASE + 0.2, mz - 0.34, rightX - T - 0.05, BASE + 1.97, mz + 0.34, GLASS_WHITE);
  }
  // changing-room stub
  buf.boxMinMax(rightX - T - 2.2, BASE, -2.6, rightX - T - 2.0, BASE + 2.2, -1.4, WALL);
  colliders.push({ name: 'changing_wall', size: [0.2, 2.2, 1.2], offset: [rightX - T - 2.1, BASE + 1.1, -2.0] });

  furnitureSlots.push(
    { id: 'counter_1', type: 'counter', floor: 0, position: [2.8, BASE, 2.95], rotationY: 180 },
    { id: 'display_1', type: 'display_table', floor: 0, position: [-2.4, BASE, 0.4], rotationY: 0 },
    { id: 'display_2', type: 'display_table', floor: 0, position: [1.4, BASE, 0.2], rotationY: 0 },
    { id: 'shelf_1', type: 'shelf', floor: 0, position: [leftX + T + 0.3, BASE, -2.2], rotationY: 0 },
    { id: 'shelf_2', type: 'shelf', floor: 0, position: [leftX + T + 0.3, BASE, -0.6], rotationY: 0 },
    { id: 'shelf_3', type: 'shelf', floor: 0, position: [leftX + T + 0.3, BASE, 1.0], rotationY: 0 },
    { id: 'mirror_1', type: 'mirror', floor: 0, position: [rightX - T - 0.1, BASE, -1.9], rotationY: 270 },
    { id: 'mirror_2', type: 'mirror', floor: 0, position: [rightX - T - 0.1, BASE, -0.6], rotationY: 270 }
  );

  nodes.unshift({ name: 'StoreBody', buf });
  if (glassBuf.vertexCount > 0) nodes.push({ name: 'GlassPanes', buf: glassBuf });

  return {
    nodes,
    doors,
    colliders,
    furnitureSlots,
    bodyExtent: { w: W + 1.2, d: backZ - frontZ + 1.0, h: BASE + WALL_H + SLAB + 0.34 },
    interior: {
      floors: 1,
      floorY: BASE,
      ceilingY: BASE + WALL_H,
      wallThickness: T,
      doorWidth: doorW,
      doorHeight: 2.15,
      interior: { x: [-inX, inX], z: [frontZ + T, inZ] },
      rooms: ['sales_floor', 'changing_room', 'counter'],
    },
    notes: 'CRAY WEAR clothing store: glazed storefront, swinging entrance door, open interior',
  };
}
