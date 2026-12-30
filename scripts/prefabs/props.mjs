// STEP 2.7 — street props (palms, fences, lamps, hydrant, bush, bin).
import { Buf } from './glb.mjs';
import { chainFence, fireHydrant, palmTree, streetLamp, trashBin, woodFence, bush } from './geomkit.mjs';

export function buildPalmTree() {
  const buf = new Buf();
  palmTree(buf, { height: 8.4 });
  return {
    nodes: [{ name: 'PalmTree', buf }],
    colliders: [{ name: 'trunk', size: [0.5, 6.0, 0.5], offset: [0, 3.0, 0] }],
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

export function buildBush() {
  const buf = new Buf();
  bush(buf, { r: 0.95 });
  return { nodes: [{ name: 'Bush', buf }], colliders: [] };
}

export function buildTrashBin() {
  const buf = new Buf();
  trashBin(buf, {});
  return {
    nodes: [{ name: 'TrashBin', buf }],
    colliders: [{ name: 'body', size: [0.7, 1.05, 0.7], offset: [0, 0.52, 0] }],
  };
}
