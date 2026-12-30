// STEP 2.7 — street props (palms, fences, lamps, hydrant, bin) + background terrain.
import { Buf } from './glb.mjs';
import { chainFence, fireHydrant, hill, shortPalm, streetLamp, trashBin, woodFence } from './geomkit.mjs';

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

/** Background hills — visual only, no colliders, placed around the map perimeter. */
export function buildHillLarge() {
  const buf = new Buf();
  hill(buf, { radius: 110, height: 15, seg: 11, seed: 3 });
  return { nodes: [{ name: 'HillLarge', buf }], colliders: [], notes: 'background terrain, no colliders' };
}

export function buildHillMedium() {
  const buf = new Buf();
  hill(buf, { radius: 80, height: 10, seg: 9, seed: 5 });
  return { nodes: [{ name: 'HillMedium', buf }], colliders: [], notes: 'background terrain, no colliders' };
}

export function buildHillSmall() {
  const buf = new Buf();
  hill(buf, { radius: 58, height: 7, seg: 8, seed: 9 });
  return { nodes: [{ name: 'HillSmall', buf }], colliders: [], notes: 'background terrain, no colliders' };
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
