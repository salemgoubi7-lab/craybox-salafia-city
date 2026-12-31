import test from 'node:test';
import assert from 'node:assert/strict';
import { CityMaskSource, CityMasks, TILE_LAND, TILE_ROAD, TILE_WATER, normalizeYaw } from './CityMasks';
import {
  BUILDING_TARGET,
  CityAssetChoice,
  CityBuildContext,
  CityBuildResult,
  CityBiome,
  NATURE_TARGET,
  SLOPED_HOUSE_BUDGET,
  buildCity,
  classifyZone,
  slopeAt,
} from './CityBuilder';

const RES = 512;
const WORLD = 8000;
const HALF = WORLD / 2;
const SEA = 0;
const WHOLE_HALF = HALF;
const ROAD_SPACING_PX = 8;

/** Chamfer distance transform in pixels, matching the analysis stage's semantics. */
function chamfer(mask: Uint8Array, res: number): Float32Array {
  const dist = new Float32Array(res * res);
  for (let i = 0; i < dist.length; i += 1) dist[i] = mask[i] ? 0 : 1e6;
  for (let y = 0; y < res; y += 1) {
    for (let x = 0; x < res; x += 1) {
      const i = y * res + x;
      if (dist[i] === 0) continue;
      let best = dist[i];
      if (x > 0) best = Math.min(best, dist[i - 1] + 1);
      if (y > 0) {
        best = Math.min(best, dist[i - res] + 1);
        if (x > 0) best = Math.min(best, dist[i - res - 1] + 1.414);
        if (x + 1 < res) best = Math.min(best, dist[i - res + 1] + 1.414);
      }
      dist[i] = best;
    }
  }
  for (let y = res - 1; y >= 0; y -= 1) {
    for (let x = res - 1; x >= 0; x -= 1) {
      const i = y * res + x;
      if (dist[i] === 0) continue;
      let best = dist[i];
      if (x + 1 < res) best = Math.min(best, dist[i + 1] + 1);
      if (y + 1 < res) {
        best = Math.min(best, dist[i + res] + 1);
        if (x + 1 < res) best = Math.min(best, dist[i + res + 1] + 1.414);
        if (x > 0) best = Math.min(best, dist[i + res - 1] + 1.414);
      }
      dist[i] = best;
    }
  }
  return dist;
}

function worldToPx(value: number): number {
  return ((value + HALF) / WORLD) * RES;
}

/** A synthetic four-island archipelago: roads on a grid, a west sea and a south coast. */
function makeMaskSource(): CityMaskSource {
  const classes = new Uint8Array(RES * RES);
  const landMask = new Uint8Array(RES * RES);
  const bridgeMask = new Uint8Array(RES * RES);
  const waterMask = new Uint8Array(RES * RES);
  const roadMask = new Uint8Array(RES * RES);

  for (let pz = 0; pz < RES; pz += 1) {
    for (let px = 0; px < RES; px += 1) {
      const i = pz * RES + px;
      const z = (pz / RES) * WORLD - HALF;
      const x = (px / RES) * WORLD - HALF;
      const isSea = px < 40 || z > 3700 || z < -3800;
      if (isSea) {
        classes[i] = TILE_WATER;
        waterMask[i] = 1;
        continue;
      }
      classes[i] = px % ROAD_SPACING_PX === 0 || pz % ROAD_SPACING_PX === 0 ? TILE_ROAD : TILE_LAND;
      landMask[i] = 1;
      if (classes[i] === TILE_ROAD) roadMask[i] = 1;
    }
  }

  return {
    resolution: RES,
    worldSize: WORLD,
    classes,
    distanceToRoad: chamfer(roadMask, RES),
    distanceToWater: chamfer(waterMask, RES),
    distanceToLand: chamfer(landMask, RES),
    landMask,
    bridgeMask,
  };
}

function classifyBiomeSynthetic(x: number, z: number): CityBiome {
  if (z < -640 && x < -640) return 'northwest_peninsula';
  if (z < -640) return 'northeast_desert';
  if (x < -640) return 'southwest_mountain';
  return 'southeast_city';
}

/** Terrain sculpted so every zone rule has somewhere to fire. */
function heightAt(x: number, z: number): number {
  if (classifyBiomeSynthetic(x, z) === 'southwest_mountain') {
    if (x < -3000 && z > 3000) return 260 + 0.05 * (x + 4000); // high, gentle shelf
    return 90 + 0.34 * Math.min(z, 2000); // steep hillside
  }
  if (classifyBiomeSynthetic(x, z) === 'northeast_desert') return 45 + 4 * Math.sin(x / 900);
  if (classifyBiomeSynthetic(x, z) === 'northwest_peninsula') return 60 + 6 * Math.sin(z / 800);
  // southeast_city
  if (z > 2500) return 12 + 3 * Math.sin(x / 900); // southport waterfront: low and flat
  const distance = Math.hypot(x - 1700, z - 1500);
  if (distance < 2200) return 30 + 2 * Math.sin(x / 600) * Math.cos(z / 700);
  return 30 + (distance - 2200) * 0.24;
}

const ASSETS: CityAssetChoice[] = [
  { id: 'sky_a', pool: 'downtown_skyscraper', width: 18, depth: 18, height: 118, collidable: true, castShadow: true },
  { id: 'sky_b', pool: 'downtown_skyscraper', width: 22, depth: 22, height: 72, collidable: true, castShadow: true },
  { id: 'com_a', pool: 'midtown_commercial', width: 13, depth: 10, height: 8.5, collidable: true, castShadow: true },
  { id: 'com_b', pool: 'midtown_commercial', width: 16, depth: 14, height: 22, collidable: true, castShadow: true },
  { id: 'house_a', pool: 'suburban_house', width: 10, depth: 9, height: 8, collidable: true, castShadow: true },
  { id: 'house_b', pool: 'suburban_house', width: 12, depth: 11, height: 9.2, collidable: true, castShadow: true },
  { id: 'villa_a', pool: 'villa', width: 12, depth: 11, height: 11.5, collidable: true, castShadow: true },
  { id: 'villa_b', pool: 'villa', width: 13, depth: 12, height: 9.8, collidable: true, castShadow: true },
  { id: 'ind_a', pool: 'industrial_port', width: 24, depth: 18, height: 12, collidable: true, castShadow: true },
  { id: 'ind_b', pool: 'industrial_port', width: 16, depth: 12, height: 9, collidable: true, castShadow: true },
  { id: 'pier_a', pool: 'harbour_pier', width: 9, depth: 6, height: 6, collidable: true, castShadow: true },
  { id: 'pier_b', pool: 'harbour_pier', width: 12, depth: 6, height: 2.6, collidable: true, castShadow: true },
  { id: 'cabin_a', pool: 'desert_cabin', width: 9, depth: 7, height: 4.5, collidable: true, castShadow: true },
  { id: 'cabin_b', pool: 'mountain_cabin', width: 10, depth: 9, height: 8.8, collidable: true, castShadow: true },
  { id: 'tree_a', pool: 'nature_prop', natureKind: 'tree', width: 4, depth: 4, height: 9, collidable: false, castShadow: true },
  { id: 'palm_a', pool: 'nature_prop', natureKind: 'palm', width: 5, depth: 5, height: 7.5, collidable: false, castShadow: true },
  { id: 'shrub_a', pool: 'nature_prop', natureKind: 'shrub', width: 2, depth: 2, height: 2.2, collidable: false, castShadow: false },
  { id: 'rock_a', pool: 'nature_prop', natureKind: 'rock', width: 3, depth: 3, height: 2, collidable: false, castShadow: true },
  { id: 'lamp_a', pool: 'street_prop', width: 1, depth: 2, height: 8.5, collidable: false, castShadow: false },
];

const BIOME_STATS: CityBuildContext['biomeStats'] = {
  southeast_city: { center: [1700, 1500], avgHeight: 34, maxHeight: 320, landRatio: 0.4 },
  northwest_peninsula: { center: [-2200, -1600], avgHeight: 60, maxHeight: 165, landRatio: 0.2 },
  northeast_desert: { center: [2200, -2000], avgHeight: 45, maxHeight: 125, landRatio: 0.2 },
  southwest_mountain: { center: [-2200, 1600], avgHeight: 140, maxHeight: 420, landRatio: 0.2 },
};

function makeContext(): CityBuildContext {
  return {
    masks: new CityMasks(makeMaskSource()),
    getHeightAt: heightAt,
    classifyBiome: classifyBiomeSynthetic,
    biomeStats: BIOME_STATS,
    assets: ASSETS,
    seaLevel: SEA,
    worldHalf: HALF,
    seed: 7,
  };
}

let cached: { ctx: CityBuildContext; result: CityBuildResult } | null = null;

function build(): { ctx: CityBuildContext; result: CityBuildResult } {
  if (!cached) {
    const ctx = makeContext();
    cached = { ctx, result: buildCity(ctx) };
  }
  return cached;
}

test('builds roughly 1,800 buildings across the quotas', () => {
  const { result } = build();
  assert.ok(
    result.buildings.length >= BUILDING_TARGET * 0.92 && result.buildings.length <= BUILDING_TARGET,
    `expected ~${BUILDING_TARGET} buildings, got ${result.buildings.length}`
  );
  assert.equal(result.stats.buildings, result.buildings.length);
});

test('spawns roughly 700 nature props plus street furniture', () => {
  const { result } = build();
  assert.ok(result.nature.length >= NATURE_TARGET * 0.85, `expected ~${NATURE_TARGET} props, got ${result.nature.length}`);
  assert.ok(result.nature.length <= NATURE_TARGET, `nature budget exceeded: ${result.nature.length}`);
  assert.ok(result.streetProps.length > 40, `expected street props, got ${result.streetProps.length}`);
});

test('covers every required zone', () => {
  const { result } = build();
  for (const zone of ['downtown', 'midtown', 'suburbs', 'sloped_hills', 'villa', 'southport', 'harbour', 'coastal_pier', 'desert_cabin', 'mountain_cabin', 'bay_town', 'hangar']) {
    assert.ok((result.stats.byZone[zone] ?? 0) > 0, `zone ${zone} produced no buildings`);
  }
  assert.ok((result.stats.byZone['sloped_hills'] ?? 0) <= SLOPED_HOUSE_BUDGET, 'sloped hills budget exceeded');
});

test('never places a building on a road, a rail line, or underwater', () => {
  const { ctx, result } = build();
  const masks = ctx.masks;
  for (const placement of result.buildings) {
    const sample = masks.sampleAt(placement.x, placement.z);
    assert.equal(sample.isBridge, false, `building ${placement.assetId} landed on a bridge deck`);
    if (placement.zone === 'coastal_pier') {
      assert.equal(sample.isWater, true, 'piers must sit over water');
      continue;
    }
    assert.equal(sample.isWater, false, `building ${placement.assetId} spawned in water at ${placement.x},${placement.z}`);
    assert.ok(sample.roadDistance >= 5, `building ${placement.assetId} sits ${sample.roadDistance} m from a road centre line`);
    assert.ok(placement.y > SEA, 'building spawned below sea level');
  }
});

test('street props sit on the kerb, not in the middle of the road', () => {
  const { ctx, result } = build();
  for (const prop of result.streetProps) {
    const sample = ctx.masks.sampleAt(prop.x, prop.z);
    assert.equal(sample.isWater, false);
    assert.notEqual(sample.classId, TILE_ROAD, 'street prop spawned on the carriageway');
  }
});

test('nature props avoid roads, water, and buildings', () => {
  const { ctx, result } = build();
  for (const prop of result.nature) {
    const sample = ctx.masks.sampleAt(prop.x, prop.z);
    assert.equal(sample.isWater, false, 'nature prop in water');
    assert.ok(sample.roadDistance >= 7, 'nature prop on a road');
    for (const building of result.buildings) {
      const inside =
        Math.abs(prop.x - building.x) < building.width / 2 && Math.abs(prop.z - building.z) < building.depth / 2;
      assert.equal(inside, false, `nature prop ${prop.assetId} intersects building ${building.assetId}`);
    }
  }
});

/** Smallest angle between the facing normal and the direction of any road pixel in range. */
function nearestRoadAngle(ctx: CityBuildContext, x: number, z: number, yaw: number, radiusPx = 10): number {
  const masks = ctx.masks;
  const res = masks.resolution;
  const cell = masks.pixelSize;
  const px = Math.round(((x + WHOLE_HALF) / masks.worldSize) * res - 0.5);
  const pz = Math.round(((z + WHOLE_HALF) / masks.worldSize) * res - 0.5);
  const nx = Math.sin(yaw);
  const nz = Math.cos(yaw);
  let best = Number.POSITIVE_INFINITY;
  for (let dz = -radiusPx; dz <= radiusPx; dz += 1) {
    for (let dx = -radiusPx; dx <= radiusPx; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      const sx = px + dx;
      const sz = pz + dz;
      if (sx < 0 || sz < 0 || sx >= res || sz >= res) continue;
      if (masks.classAt((sx + 0.5) * cell - WHOLE_HALF, (sz + 0.5) * cell - WHOLE_HALF) !== TILE_ROAD) continue;
      const ox = dx * cell;
      const oz = dz * cell;
      const len = Math.hypot(ox, oz);
      const cosine = (nx * ox + nz * oz) / len;
      best = Math.min(best, Math.acos(Math.max(-1, Math.min(1, cosine))));
    }
  }
  return best;
}

test('building facades face their road and run parallel to it', () => {
  const { ctx, result } = build();
  let checked = 0;
  for (const placement of result.buildings) {
    if (placement.zone === 'coastal_pier') continue;
    const distanceHere = ctx.masks.roadDistanceAt(placement.x, placement.z);
    if (!Number.isFinite(distanceHere) || distanceHere > 130) continue;

    // The model's +Z axis is the facade normal: it must point at a road pixel.
    const angle = nearestRoadAngle(ctx, placement.x, placement.z, placement.yaw);
    assert.ok(
      angle < 0.5,
      `facade at ${placement.x.toFixed(0)},${placement.z.toFixed(0)} misses the road by ${((angle * 180) / Math.PI).toFixed(1)} deg`
    );

    // The frontage runs along the road: both facade ends stay the same distance from the kerb
    // (within one raster cell, which is the resolution limit of the distance field).
    const tx = Math.cos(placement.yaw);
    const tz = -Math.sin(placement.yaw);
    const left = ctx.masks.roadDistanceAt(placement.x + tx * 12, placement.z + tz * 12);
    const right = ctx.masks.roadDistanceAt(placement.x - tx * 12, placement.z - tz * 12);
    if (left !== 0 && right !== 0) {
      assert.ok(
        Math.abs(left - right) <= ctx.masks.pixelSize * 2.5,
        `facade at ${placement.x},${placement.z} is not parallel to its road (${left} vs ${right})`
      );
    }
    checked += 1;
  }
  assert.ok(checked > 300, `only ${checked} buildings close enough to a road to verify alignment`);
});

test('villas and hillside houses respect the slope envelope', () => {
  const { ctx, result } = build();
  for (const placement of result.buildings) {
    if (placement.zone !== 'villa' && placement.zone !== 'sloped_hills') continue;
    const slope = slopeAt(ctx.getHeightAt, placement.x, placement.z);
    if (placement.zone === 'villa') {
      assert.ok(slope < 0.34, `villa on ${slope.toFixed(2)} slope`);
    } else {
      assert.ok(slope >= 0.15 && slope < 0.45, `sloped house on ${slope.toFixed(2)} slope`);
    }
  }
});

test('every placement carries a usable tint (no black buildings)', () => {
  const { result } = build();
  for (const placement of [...result.buildings, ...result.nature, ...result.streetProps]) {
    for (const channel of [placement.tint.r, placement.tint.g, placement.tint.b]) {
      assert.ok(Number.isFinite(channel));
      assert.ok(channel > 0.5 && channel < 1.5, `tint ${channel} out of range for ${placement.assetId}`);
    }
  }
});

test('generation is deterministic', () => {
  const first = build().result;
  const second = buildCity(makeContext());
  assert.equal(second.buildings.length, first.buildings.length);
  assert.deepEqual(second.stats.byZone, first.stats.byZone);
  assert.deepEqual(
    second.buildings.slice(0, 50).map((p) => [p.assetId, Math.round(p.x), Math.round(p.z), p.yaw]),
    first.buildings.slice(0, 50).map((p) => [p.assetId, Math.round(p.x), Math.round(p.z), p.yaw])
  );
});

test('classifyZone maps terrain signatures onto the right district', () => {
  const base = {
    sample: {
      classId: TILE_LAND,
      isBridge: false,
      isWater: false,
      isLand: true,
      roadDistance: 20,
      waterDistance: 500,
      roadYaw: 0,
      roadTangentYaw: Math.PI / 2,
      roadDistanceClamped: false,
    },
    biome: 'southeast_city' as CityBiome,
    height: 30,
    slope: 0.05,
    landDistance: 0,
    distanceToCityCenter: 300,
    avgHeight: 34,
    worldZ: 1500,
    roll: 0.5,
    seaLevel: SEA,
  };
  assert.equal(classifyZone(base), 'downtown');
  assert.equal(classifyZone({ ...base, slope: 0.15 }), 'midtown');
  assert.equal(classifyZone({ ...base, slope: 0.16, distanceToCityCenter: 2600 }), 'suburbs');
  assert.equal(classifyZone({ ...base, slope: 0.25, height: 80 }), 'villa');
  assert.equal(
    classifyZone({ ...base, worldZ: 2600, slope: 0.05, sample: { ...base.sample, waterDistance: 100 } }),
    'harbour'
  );
  assert.equal(
    classifyZone({ ...base, worldZ: 2600, slope: 0.05, sample: { ...base.sample, waterDistance: 800 } }),
    'southport'
  );
  assert.equal(
    classifyZone({ ...base, sample: { ...base.sample, isWater: true, isLand: false }, landDistance: 20, roll: 0.8 }),
    'coastal_pier'
  );
  assert.equal(
    classifyZone({ ...base, sample: { ...base.sample, isWater: true, isLand: false }, landDistance: 400 }),
    null
  );
  assert.equal(
    classifyZone({ ...base, biome: 'northeast_desert', slope: 0.05, roll: 0.95, sample: { ...base.sample, roadDistance: 30 } }),
    'hangar'
  );
  assert.equal(
    classifyZone({ ...base, biome: 'northeast_desert', slope: 0.05, sample: { ...base.sample, roadDistance: 100 } }),
    'desert_cabin'
  );
  assert.equal(classifyZone({ ...base, biome: 'southwest_mountain', height: 300, slope: 0.1 }), 'mountain_cabin');
  assert.equal(classifyZone({ ...base, biome: 'southwest_mountain', height: 100, slope: 0.3 }), 'sloped_hills');
  assert.equal(
    classifyZone({ ...base, biome: 'northwest_peninsula', slope: 0.05, sample: { ...base.sample, waterDistance: 100 } }),
    'bay_town'
  );
  assert.equal(
    classifyZone({
      ...base,
      biome: 'northwest_peninsula',
      slope: 0.05,
      sample: { ...base.sample, waterDistance: 900, roadDistance: 40 },
    }),
    'plateau_town'
  );
});
