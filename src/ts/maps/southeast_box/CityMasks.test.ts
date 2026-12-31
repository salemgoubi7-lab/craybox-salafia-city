import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CityMaskSource,
  CityMasks,
  TILE_LAND,
  TILE_ROAD,
  TILE_WATER,
  buildRoadYawField,
  isBlocked,
  normalizeYaw,
} from './CityMasks';

const RES = 64;
const WORLD = 6400;
const CELL = WORLD / RES;
const HALF = WORLD / 2;

/** Pixel centre in world space. */
function cellCentre(index: number): number {
  return (index + 0.5) * CELL - HALF;
}

/**
 * Synthetic raster: a vertical sea band on the west edge, one horizontal road and one vertical
 * road. Distances are analytic so the assertions state the exact expected metres.
 */
function makeMasks(): CityMasks {
  const classes = new Uint8Array(RES * RES);
  const distanceToRoad = new Float32Array(RES * RES);
  const distanceToWater = new Float32Array(RES * RES);
  const distanceToLand = new Float32Array(RES * RES);
  const landMask = new Uint8Array(RES * RES);
  const bridgeMask = new Uint8Array(RES * RES);

  const waterColumnEnd = 8; // pixels 0..7 are sea
  const roadRow = 32;
  const roadColumn = 40;

  for (let pz = 0; pz < RES; pz += 1) {
    for (let px = 0; px < RES; px += 1) {
      const i = pz * RES + px;
      const isWater = px < waterColumnEnd;
      const isRoad = !isWater && (pz === roadRow || px === roadColumn);
      classes[i] = isWater ? TILE_WATER : isRoad ? TILE_ROAD : TILE_LAND;
      landMask[i] = isWater ? 0 : 1;
      distanceToRoad[i] = Math.min(Math.abs(pz - roadRow), Math.abs(px - roadColumn));
      distanceToWater[i] = px < waterColumnEnd ? 0 : px - (waterColumnEnd - 1);
      distanceToLand[i] = px < waterColumnEnd ? waterColumnEnd - px : 0;
    }
  }

  const source: CityMaskSource = {
    resolution: RES,
    worldSize: WORLD,
    classes,
    distanceToRoad,
    distanceToWater,
    landMask,
    bridgeMask,
    distanceToLand,
  };
  return new CityMasks(source);
}

test('pixelIndex maps world coordinates onto the raster', () => {
  const masks = makeMasks();
  assert.equal(masks.pixelIndex(-HALF + 1, -HALF + 1), 0);
  assert.equal(masks.pixelIndex(HALF - 1, HALF - 1), RES * RES - 1);
  assert.equal(masks.pixelSize, CELL);
});

test('sampleAt reports road distances in metres, not pixels', () => {
  const masks = makeMasks();
  const onRoad = masks.sampleAt(cellCentre(40), cellCentre(10));
  assert.equal(onRoad.classId, TILE_ROAD);
  assert.equal(onRoad.roadDistance, 0);

  const twoCellsAway = masks.sampleAt(cellCentre(30), cellCentre(34));
  assert.equal(twoCellsAway.roadDistance, 2 * CELL);
  assert.equal(twoCellsAway.isLand, true);
});

test('facingYaw points from the lot toward the nearest road', () => {
  const masks = makeMasks();
  // South of the horizontal road: the normal must point north (+Z), yaw 0.
  const south = masks.facingYaw(cellCentre(20), cellCentre(29));
  assert.ok(Math.abs(normalizeYaw(south)) < 1e-6, `expected 0, got ${south}`);

  // North of the horizontal road: the normal points south (-Z), yaw PI.
  const north = masks.facingYaw(cellCentre(20), cellCentre(35));
  assert.ok(Math.abs(Math.abs(normalizeYaw(north)) - Math.PI) < 1e-6, `expected PI, got ${north}`);

  // West of the vertical road: the normal points east (+X), yaw PI/2.
  const west = masks.facingYaw(cellCentre(37), cellCentre(10));
  assert.ok(Math.abs(normalizeYaw(west) - Math.PI / 2) < 1e-6, `expected PI/2, got ${west}`);
});

test('roadTangentYaw follows the road direction', () => {
  const masks = makeMasks();
  const horizontal = masks.roadTangentYawAt(cellCentre(20), cellCentre(32));
  assert.ok(Math.abs(Math.abs(normalizeYaw(horizontal)) - Math.PI / 2) < 1e-6, `got ${horizontal}`);
  const vertical = masks.roadTangentYawAt(cellCentre(40), cellCentre(10));
  assert.ok(Math.abs(normalizeYaw(vertical)) < 1e-6, `got ${vertical}`);
  // Off-road queries search the local window for the closest road pixel.
  const nearHorizontal = masks.roadTangentYawAt(cellCentre(20), cellCentre(33));
  assert.ok(Math.abs(Math.abs(normalizeYaw(nearHorizontal)) - Math.PI / 2) < 1e-6);
});

test('buildRoadYawField only labels road pixels', () => {
  const classes = new Uint8Array(RES * RES).fill(TILE_LAND);
  for (let px = 0; px < RES; px += 1) classes[20 * RES + px] = TILE_ROAD;
  const field = buildRoadYawField(classes, RES);
  assert.equal(field.length, RES * RES);
  // A horizontal road runs along X, so its tangent is +-PI/2 in the atan2(dirX, dirZ) convention.
  assert.ok(Math.abs(Math.abs(normalizeYaw(field[20 * RES + 30])) - Math.PI / 2) < 1e-6);
  // Off-road pixels are never labelled.
  assert.equal(field[25 * RES + 30], 0);
});

test('water and land distance fields agree with the synthetic coast', () => {
  const masks = makeMasks();
  const openSea = masks.sampleAt(cellCentre(2), cellCentre(20));
  assert.equal(openSea.isWater, true);
  assert.equal(openSea.isLand, false);
  assert.equal(masks.landDistanceAt(cellCentre(2), cellCentre(20)), 6 * CELL);
  // Pixel 20 sits 13 cells east of the last water pixel (7).
  assert.equal(masks.waterDistanceAt(cellCentre(20), cellCentre(20)), 13 * CELL);
});

test('isBlocked enforces road clearance, water, and bridges', () => {
  const masks = makeMasks();
  const onRoad = masks.sampleAt(cellCentre(40), cellCentre(10));
  assert.equal(isBlocked(masks, cellCentre(40), cellCentre(10), { roadClearance: 5 }), true);
  assert.equal(
    isBlocked(masks, cellCentre(20), cellCentre(20), { roadClearance: onRoad.roadDistance + 5 }),
    false
  );
  assert.equal(isBlocked(masks, cellCentre(2), cellCentre(20), { roadClearance: 5 }), true);
  assert.equal(
    isBlocked(masks, cellCentre(2), cellCentre(20), { roadClearance: 5, forbidWater: false }),
    false
  );
});

test('normalizeYaw wraps into (-PI, PI]', () => {
  assert.ok(Math.abs(normalizeYaw(3 * Math.PI) - Math.PI) < 1e-9);
  assert.ok(Math.abs(normalizeYaw(-3 * Math.PI) - Math.PI) < 1e-9);
  assert.equal(normalizeYaw(0), 0);
});

test('constructor rejects malformed rasters', () => {
  assert.throws(
    () =>
      new CityMasks({
        resolution: 4,
        worldSize: 100,
        classes: new Uint8Array(15),
        distanceToRoad: new Float32Array(16),
        distanceToWater: new Float32Array(16),
        landMask: new Uint8Array(16),
        bridgeMask: new Uint8Array(16),
      }),
    /classes length mismatch/
  );
});
