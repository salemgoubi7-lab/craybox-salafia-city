// STEP 2.7 — street props (palms, fences, lamps, hydrant, bin).
import { Buf, mix } from './glb.mjs';
import { C, bush, chainFence, fireHydrant, shortPalm, streetLamp, trashBin, woodFence } from './geomkit.mjs';

const BLACK = [0, 0, 0];
const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

/**
 * Short light palm: 4.5 m trunk, 5.28 m overall at scale 1; layout scales 0.82-1.0
 * land every instance in the 4.3-5.3 m band. Two trunk colliders follow the lean.
 */
export function buildPalmShort() {
  const buf = new Buf();
  shortPalm(buf, { height: 4.5 });
  return {
    nodes: [{ name: 'PalmShort', buf }],
    colliders: [
      { name: 'trunk_low', size: [0.42, 2.6, 0.42], offset: [0.1, 1.3, 0] },
      { name: 'trunk_high', size: [0.42, 2.5, 0.42], offset: [0.42, 3.75, 0] },
    ],
  };
}

export function buildWoodFence() {
  const buf = new Buf();
  buf.push({ x: -2, y: 0, z: 0 });
  woodFence(buf, { length: 4, height: 1.8 });
  buf.pop();
  return {
    nodes: [{ name: 'WoodFence', buf }],
    colliders: [{ name: 'panel', size: [4, 1.8, 0.2], offset: [0, 0.9, 0] }],
  };
}

export function buildChainFence() {
  const buf = new Buf();
  buf.push({ x: -2, y: 0, z: 0 });
  chainFence(buf, { length: 4, height: 2.0 });
  buf.pop();
  return {
    nodes: [{ name: 'ChainFence', buf }],
    colliders: [{ name: 'panel', size: [4, 2.0, 0.12], offset: [0, 1.0, 0] }],
  };
}

export function buildStreetLamp() {
  const buf = new Buf();
  streetLamp(buf, { height: 7.2 });
  return {
    nodes: [{ name: 'StreetLamp', buf }],
    colliders: [{ name: 'pole', size: [0.45, 7.2, 0.45], offset: [0, 3.6, 0] }],
  };
}

export function buildFireHydrant() {
  const buf = new Buf();
  fireHydrant(buf, {});
  return {
    nodes: [{ name: 'FireHydrant', buf }],
    colliders: [{ name: 'body', size: [0.42, 0.9, 0.42], offset: [0, 0.45, 0] }],
  };
}

export function buildTrashBin() {
  const buf = new Buf();
  trashBin(buf, {});
  return {
    nodes: [{ name: 'TrashBin', buf }],
    colliders: [{ name: 'body', size: [0.7, 1.05, 0.7], offset: [0, 0.52, 0] }],
  };
}

/** Park bench for the store forecourt. */
export function buildBench() {
  const buf = new Buf();
  const wood = hex('#8B6A45');
  const leg = hex('#4A4E52');
  for (let i = 0; i < 3; i += 1) {
    buf.boxMinMax(-0.9, 0.42 + i * 0.02, -0.22 + i * 0.17, 0.9, 0.48 + i * 0.02, -0.1 + i * 0.17, wood);
  }
  for (let i = 0; i < 3; i += 1) {
    buf.boxMinMax(-0.9, 0.62 + i * 0.16, 0.2, 0.9, 0.72 + i * 0.16, 0.26, wood);
  }
  for (const sx of [-0.78, 0.78]) {
    buf.boxMinMax(sx - 0.05, 0, -0.24, sx + 0.05, 0.46, 0.24, leg);
    buf.boxMinMax(sx - 0.05, 0.46, 0.16, sx + 0.05, 1.1, 0.26, leg);
  }
  return {
    nodes: [{ name: 'Bench', buf }],
    colliders: [{ name: 'bench', size: [1.9, 0.5, 0.55], offset: [0, 0.25, 0] }],
  };
}

/** Painted parking bay (8 x 6 m) with two stall lines. */
export function buildParkingPad() {
  const buf = new Buf();
  buf.boxMinMax(-4, 0, -3, 4, 0.04, 3, hex('#6E6E6A'));
  for (const x of [-2.6, 0, 2.6]) {
    buf.boxMinMax(x - 0.06, 0.041, -2.6, x + 0.06, 0.055, 2.6, hex('#E8E4D8'));
  }
  buf.boxMinMax(-3.9, 0.041, -2.9, 3.9, 0.055, -2.76, hex('#E8E4D8'));
  return { nodes: [{ name: 'ParkingPad', buf }], colliders: [], notes: 'painted bays, walkable' };
}

/** Concrete side walkway strip (1.4 x 8 m) used between neighbouring houses. */
export function buildWalkwayPad() {
  const buf = new Buf();
  buf.boxMinMax(-0.7, 0, -4, 0.7, 0.03, 4, C.sidewalk);
  for (let i = -3; i <= 3; i += 1) {
    buf.boxMinMax(-0.7, 0.031, i * 1.0 - 0.03, 0.7, 0.045, i * 1.0 + 0.03, mix(C.sidewalk, BLACK, 0.12));
  }
  return { nodes: [{ name: 'WalkwayPad', buf }], colliders: [], notes: 'flat paving, walkable' };
}

/**
 * Low garden bush: three faceted blobs, 1.9 m wide and 1.25 m tall at scale 1. Soft
 * vegetation, so no collider — the player walks through it and no body is wasted.
 */
export function buildBush() {
  const buf = new Buf();
  // four blobs stacked and offset so the silhouette reads as foliage, not a green rock
  bush(buf, { x: 0, y: 0, z: 0, r: 0.84 });
  bush(buf, { x: -0.36, y: 0.44, z: 0.26, r: 0.6, color: mix(C.palm_leaf, BLACK, 0.12) });
  bush(buf, { x: 0.38, y: 0.4, z: -0.24, r: 0.56, color: mix(C.palm_leaf, BLACK, 0.2) });
  bush(buf, { x: 0.04, y: 0.72, z: 0.02, r: 0.46, color: mix(C.palm_leaf, BLACK, 0.06) });
  return {
    nodes: [{ name: 'Bush', buf }],
    colliders: [],
  };
}
