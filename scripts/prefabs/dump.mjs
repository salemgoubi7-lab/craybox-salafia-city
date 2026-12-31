// STEP 2.10 — abandoned / dump lot dressing for the east back lot.
// Every piece is a standalone low-poly prefab so the layout can batch the repeats into
// InstancedMesh draws (bags, barrels, tyres, boxes, dumpsters) and keep one car wreck.
import { Buf, mix } from './glb.mjs';
import { C, chainFence } from './geomkit.mjs';

const BLACK = [0, 0, 0];
const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

const DIRT = hex('#B9A483');
const DIRT_DARK = hex('#8E7A5C');
const ASPHALT_BROKEN = hex('#6A6A66');
const BAG = hex('#3F4448');
const BAG_LIGHT = hex('#5A6166');
const BARREL = hex('#7C4A2E');
const TYRE = hex('#23262A');
const CARD = hex('#B4885A');
const DUMPSTER = hex('#2F6B4F');
const DUMPSTER_LID = hex('#245240');
const RUST = hex('#8A5A3A');

/** Flat ground patch: dirt with broken asphalt slabs. No collider — it is 4 cm of paint. */
export function buildDumpPatch() {
  const buf = new Buf();
  buf.boxMinMax(-7.5, 0, -5, 7.5, 0.03, 5, DIRT);
  // broken asphalt slabs scattered deterministically across the pad
  const slabs = [
    [-5.4, -3.1, 3.2, 2.2],
    [-1.2, 2.4, 2.8, 1.8],
    [3.4, -2.2, 3.0, 2.6],
    [1.0, -4.0, 2.2, 1.4],
  ];
  for (const [x, z, w, d] of slabs) {
    buf.boxMinMax(x - w / 2, 0.031, z - d / 2, x + w / 2, 0.052, z + d / 2, ASPHALT_BROKEN);
  }
  // tyre ruts / dirt streaks
  for (let i = 0; i < 5; i += 1) {
    const x = -6 + i * 3;
    buf.boxMinMax(x - 0.6, 0.053, -4.6, x + 0.6, 0.062, -2.6, DIRT_DARK);
  }
  return { nodes: [{ name: 'DumpPatch', buf }], colliders: [], notes: 'flat dirt/asphalt paint, walkable' };
}

/** Dirt access path from the avenue kerb to the lot (2.6 m wide, painted). */
export function buildDirtPath() {
  const buf = new Buf();
  buf.boxMinMax(-7, 0, -1.3, 7, 0.03, 1.3, DIRT);
  for (let i = 0; i < 7; i += 1) {
    const x = -6 + i * 2;
    buf.boxMinMax(x - 0.7, 0.031, -0.9, x + 0.7, 0.045, 0.9, i % 2 === 0 ? DIRT_DARK : ASPHALT_BROKEN);
  }
  return { nodes: [{ name: 'DirtPath', buf }], colliders: [], notes: 'dirt access path, walkable' };
}

export function buildTrashBag() {
  const buf = new Buf();
  // three stacked sacks so one instance reads as a small pile
  for (const [x, z, r, y, shade] of [
    [0, 0, 0.34, 0, BAG],
    [0.42, 0.18, 0.28, 0, BAG_LIGHT],
    [0.16, 0.06, 0.26, 0.42, BAG],
  ]) {
    buf.boxMinMax(x - r, y, z - r * 0.8, x + r, y + r * 1.5, z + r * 0.8, shade);
    buf.boxMinMax(x - r * 0.3, y + r * 1.5, z - r * 0.3, x + r * 0.3, y + r * 1.75, z + r * 0.3, mix(shade, BLACK, 0.3));
  }
  return {
    nodes: [{ name: 'TrashBag', buf }],
    colliders: [{ name: 'bag_pile', size: [0.8, 0.55, 0.6], offset: [0.2, 0.27, 0.09] }],
  };
}

export function buildBarrel() {
  const buf = new Buf();
  buf.boxMinMax(-0.29, 0, -0.29, 0.29, 0.9, 0.29, BARREL);
  for (const y of [0.18, 0.62]) {
    buf.boxMinMax(-0.31, y, -0.31, 0.31, y + 0.07, 0.31, mix(BARREL, BLACK, 0.35));
  }
  buf.boxMinMax(-0.3, 0.9, -0.3, 0.3, 0.94, 0.3, RUST);
  return {
    nodes: [{ name: 'Barrel', buf }],
    colliders: [{ name: 'barrel', size: [0.6, 0.94, 0.6], offset: [0, 0.47, 0] }],
  };
}

export function buildTyre() {
  const buf = new Buf();
  // octagonal ring approximated with 8 boxes — reads as a tyre at 3 m and costs 96 tris
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const cx = Math.cos(a) * 0.32;
    const cz = Math.sin(a) * 0.32;
    buf.boxMinMax(cx - 0.16, 0, cz - 0.16, cx + 0.16, 0.22, cz + 0.16, TYRE);
  }
  return {
    nodes: [{ name: 'Tyre', buf }],
    colliders: [{ name: 'tyre', size: [0.72, 0.22, 0.72], offset: [0, 0.11, 0] }],
  };
}

export function buildCardboardBox() {
  const buf = new Buf();
  buf.boxMinMax(-0.32, 0, -0.26, 0.32, 0.46, 0.26, CARD);
  buf.boxMinMax(-0.32, 0.46, -0.02, 0.32, 0.5, 0.02, mix(CARD, BLACK, 0.25));
  buf.boxMinMax(-0.34, 0.2, -0.28, 0.34, 0.26, 0.28, mix(CARD, BLACK, 0.12));
  return {
    nodes: [{ name: 'CardboardBox', buf }],
    colliders: [{ name: 'box', size: [0.68, 0.5, 0.56], offset: [0, 0.25, 0] }],
  };
}

export function buildDumpster() {
  const buf = new Buf();
  buf.boxMinMax(-1.1, 0, -0.72, 1.1, 1.05, 0.72, DUMPSTER);
  buf.boxMinMax(-1.14, 1.05, -0.76, 1.14, 1.16, 0.76, DUMPSTER_LID);
  // open lid propped back
  buf.boxMinMax(-1.1, 1.16, 0.6, 1.1, 1.22, 1.5, DUMPSTER_LID);
  for (const sx of [-1, 1]) {
    buf.boxMinMax(sx * 0.86 - 0.09, 0, -0.9, sx * 0.86 + 0.09, 0.22, -0.72, mix(DUMPSTER, BLACK, 0.4));
  }
  buf.boxMinMax(-1.0, 0.32, -0.76, 1.0, 0.38, -0.7, mix(DUMPSTER, BLACK, 0.3));
  return {
    nodes: [{ name: 'Dumpster', buf }],
    colliders: [{ name: 'dumpster', size: [2.28, 1.22, 1.52], offset: [0, 0.61, 0] }],
  };
}

/** Rusted sedan wreck: collapsed suspension, missing glass, one door hanging open. */
export function buildCarWreck() {
  const buf = new Buf();
  const body = hex('#7A6A5C');
  const bodyDark = mix(body, BLACK, 0.3);
  buf.boxMinMax(-0.85, 0.22, -2.0, 0.85, 0.82, 2.0, body);
  buf.boxMinMax(-0.78, 0.82, -1.1, 0.78, 1.32, 0.85, mix(body, BLACK, 0.15));
  // cabin roof, slightly sagging
  buf.boxMinMax(-0.8, 1.32, -1.05, 0.8, 1.4, 0.8, bodyDark);
  // bonnet + boot
  buf.boxMinMax(-0.8, 0.8, -2.05, 0.8, 0.9, -1.1, bodyDark);
  buf.boxMinMax(-0.8, 0.8, 0.85, 0.8, 0.88, 2.02, bodyDark);
  // wheels (two missing: only the front axle keeps rims)
  for (const [wx, wz] of [
    [-0.92, -1.35],
    [0.92, -1.35],
    [-0.92, 1.3],
  ]) {
    buf.boxMinMax(wx - 0.14, 0, wz - 0.34, wx + 0.14, 0.56, wz + 0.34, TYRE);
  }
  // hanging driver door
  buf.boxMinMax(0.86, 0.3, -0.75, 0.94, 1.2, 0.05, bodyDark);
  buf.boxMinMax(1.3, 0.3, -0.72, 1.38, 1.18, 0.02, body);
  // broken glass stubs
  buf.boxMinMax(-0.76, 1.0, -1.05, -0.7, 1.3, 0.2, mix(C.glass, BLACK, 0.55));
  return {
    nodes: [{ name: 'CarWreck', buf }],
    colliders: [{ name: 'wreck', size: [2.4, 1.4, 4.1], offset: [0.15, 0.7, 0] }],
  };
}

/** Broken chain-link: two sagging panels with a torn gap in the middle. */
export function buildBrokenFence() {
  const buf = new Buf();
  chainFence(buf, { length: 4, height: 1.9, color: C.fence_chain });
  // bent top rail + a torn section
  buf.boxMinMax(-2, 1.55, -0.05, -0.6, 1.72, 0.05, mix(C.fence_chain, BLACK, 0.4));
  buf.boxMinMax(0.8, 1.2, -0.05, 2, 1.35, 0.05, mix(C.fence_chain, BLACK, 0.4));
  return {
    nodes: [{ name: 'BrokenFence', buf }],
    colliders: [{ name: 'panel', size: [4, 1.9, 0.1], offset: [0, 0.95, 0] }],
  };
}

/** Central rubbish mound: the interaction anchor for "تفتيش القمامة". */
export function buildDumpPile() {
  const buf = new Buf();
  buf.boxMinMax(-1.5, 0, -1.1, 1.5, 0.35, 1.1, DIRT_DARK);
  buf.boxMinMax(-1.2, 0.35, -0.9, 1.2, 0.62, 0.9, mix(DIRT_DARK, BLACK, 0.2));
  const bits = [
    [-0.9, -0.4, 0.5, 0.4, BAG],
    [0.6, 0.3, 0.45, 0.35, BAG_LIGHT],
    [0.1, -0.6, 0.4, 0.3, CARD],
    [-0.4, 0.5, 0.35, 0.3, BARREL],
  ];
  for (const [x, z, w, d, col] of bits) {
    buf.boxMinMax(x - w / 2, 0.62, z - d / 2, x + w / 2, 0.62 + w * 0.9, z + d / 2, col);
  }
  buf.boxMinMax(0.9, 0.62, -0.9, 1.3, 1.0, -0.5, TYRE);
  return {
    nodes: [{ name: 'DumpPile', buf }],
    colliders: [{ name: 'pile', size: [3.0, 1.0, 2.2], offset: [0, 0.5, 0] }],
  };
}
