import { CityMasks, MaskSample, TILE_RAIL, TILE_ROAD, normalizeYaw } from './CityMasks';
import { AssetPool, NatureKind } from './AssetRegistry';
import { Rgb, applyZoneBias, computeInstanceTint, zoneTintBias } from './CityInstances';

/**
 * Biome-aware procedural city builder.
 *
 * Everything here is deterministic (hash of the world cell plus a salt, never `Math.random`) and
 * free of rendering concerns: it consumes the spatial masks and a terrain height function and
 * returns plain placement records that `CityChunkStreamer` turns into instanced batches.
 */

export type CityZone =
  | 'downtown'
  | 'midtown'
  | 'suburbs'
  | 'plateau_town'
  | 'sloped_hills'
  | 'villa'
  | 'southport'
  | 'harbour'
  | 'coastal_pier'
  | 'desert_cabin'
  | 'mountain_cabin'
  | 'bay_town'
  | 'hangar';

export type CityBiome = 'southeast_city' | 'southwest_mountain' | 'northwest_peninsula' | 'northeast_desert';

export interface CityAssetChoice {
  id: string;
  pool: AssetPool;
  natureKind?: NatureKind;
  /** Normalized metric footprint. */
  width: number;
  depth: number;
  height: number;
  collidable: boolean;
  castShadow: boolean;
}

export interface CityBiomeStats {
  center: [number, number];
  avgHeight: number;
  maxHeight: number;
  landRatio: number;
}

export interface CityBuildContext {
  masks: CityMasks;
  getHeightAt: (x: number, z: number) => number;
  classifyBiome: (x: number, z: number) => CityBiome;
  biomeStats: Partial<Record<CityBiome, CityBiomeStats>>;
  assets: CityAssetChoice[];
  seaLevel: number;
  worldHalf: number;
  /** Deterministic seed offset; the same world always rebuilds identically. */
  seed?: number;
}

export interface CityPlacement {
  assetId: string;
  zone: CityZone;
  pool: AssetPool;
  natureKind?: NatureKind;
  x: number;
  y: number;
  z: number;
  /** Rotation about Y so the model's +Z axis points at the road. */
  yaw: number;
  scale: number;
  tint: Rgb;
  width: number;
  depth: number;
  height: number;
  collidable: boolean;
  castShadow: boolean;
  isNature: boolean;
}

export interface CityBuildStats {
  buildings: number;
  natureProps: number;
  streetProps: number;
  byZone: Record<string, number>;
  byPool: Record<string, number>;
  rejectedOnRoad: number;
  rejectedInWater: number;
  rejectedOffTerrain: number;
}

export interface CityBuildResult {
  buildings: CityPlacement[];
  nature: CityPlacement[];
  streetProps: CityPlacement[];
  stats: CityBuildStats;
}

/* ------------------------------------------------------------------ budgets */

export const BUILDING_TARGET = 1800;
export const NATURE_TARGET = 700;
export const STREET_PROP_TARGET = 300;

/** Steep lots are capped by design: they are expensive to see and to collide with. */
export const SLOPED_HOUSE_BUDGET = 380;

/** Quotas total exactly `BUILDING_TARGET`, so a healthy map lands on target without trimming. */
export const ZONE_QUOTAS: Record<CityZone, number> = {
  downtown: 200,
  midtown: 300,
  suburbs: 360,
  plateau_town: 120,
  sloped_hills: SLOPED_HOUSE_BUDGET,
  villa: 70,
  southport: 85,
  harbour: 60,
  coastal_pier: 40,
  desert_cabin: 45,
  mountain_cabin: 60,
  bay_town: 60,
  hangar: 20,
};

const ZONE_POOLS: Record<CityZone, AssetPool[]> = {
  downtown: ['downtown_skyscraper'],
  midtown: ['midtown_commercial'],
  suburbs: ['suburban_house'],
  plateau_town: ['suburban_house', 'midtown_commercial'],
  sloped_hills: ['villa'],
  villa: ['villa', 'mountain_cabin'],
  southport: ['industrial_port'],
  harbour: ['industrial_port', 'harbour_pier'],
  coastal_pier: ['harbour_pier'],
  desert_cabin: ['desert_cabin'],
  mountain_cabin: ['mountain_cabin', 'desert_cabin'],
  // Hangar lots reuse the shed-like industrial models; the catalog ships no bespoke hangar art.
  hangar: ['industrial_port'],
  bay_town: ['suburban_house', 'midtown_commercial'],
};

/** Lot pitch in metres. Downtown is dense; cabins and hangars get room to breathe. */
const ZONE_PITCH: Record<CityZone, number> = {
  downtown: 64,
  midtown: 80,
  suburbs: 92,
  plateau_town: 88,
  sloped_hills: 108,
  villa: 130,
  southport: 118,
  harbour: 108,
  coastal_pier: 58,
  desert_cabin: 140,
  mountain_cabin: 140,
  hangar: 190,
  bay_town: 94,
};

const ZONE_TINT_SPREAD: Record<CityZone, number> = {
  downtown: 0.06,
  midtown: 0.1,
  suburbs: 0.14,
  plateau_town: 0.12,
  sloped_hills: 0.13,
  villa: 0.09,
  southport: 0.1,
  harbour: 0.12,
  coastal_pier: 0.16,
  desert_cabin: 0.15,
  mountain_cabin: 0.12,
  bay_town: 0.12,
  hangar: 0.08,
};

/** Fallback order used when a zone starves on the current terrain. */
const OVERFLOW_CHAIN: Record<CityZone, CityZone[]> = {
  downtown: ['midtown', 'suburbs'],
  midtown: ['suburbs'],
  suburbs: ['midtown'],
  plateau_town: ['bay_town', 'suburbs'],
  sloped_hills: ['villa', 'suburbs'],
  villa: ['sloped_hills'],
  southport: ['harbour', 'hangar'],
  harbour: ['southport'],
  coastal_pier: ['harbour'],
  desert_cabin: ['hangar', 'suburbs'],
  mountain_cabin: ['sloped_hills', 'suburbs'],
  bay_town: ['plateau_town'],
  hangar: ['southport'],
};

/* ------------------------------------------------------------------ hashing */

/** Deterministic 2D hash in [0, 1). */
export function detHash(ix: number, iz: number, salt: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(salt | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/* ------------------------------------------------------------------ occupancy */

/**
 * Coarse raster of taken ground. Buildings and nature props both publish their footprint here so
 * nothing interpenetrates and nature can be kept out of the built-up areas.
 */
export class OccupancyGrid {
  public readonly cellSize: number;
  public readonly resolution: number;
  public readonly worldHalf: number;
  private readonly cells: Uint8Array;

  constructor(worldHalf: number, cellSize: number = 16) {
    this.worldHalf = worldHalf;
    this.cellSize = cellSize;
    this.resolution = Math.ceil((worldHalf * 2) / cellSize);
    this.cells = new Uint8Array(this.resolution * this.resolution);
  }

  private toCell(value: number): number {
    return clamp(Math.floor((value + this.worldHalf) / this.cellSize), 0, this.resolution - 1);
  }

  public isFree(x: number, z: number, width: number, depth: number): boolean {
    const halfW = Math.max(width, this.cellSize) / 2;
    const halfD = Math.max(depth, this.cellSize) / 2;
    const x0 = this.toCell(x - halfW);
    const x1 = this.toCell(x + halfW);
    const z0 = this.toCell(z - halfD);
    const z1 = this.toCell(z + halfD);
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        if (this.cells[cz * this.resolution + cx]) return false;
      }
    }
    return true;
  }

  public mark(x: number, z: number, width: number, depth: number): void {
    const halfW = Math.max(width, this.cellSize) / 2;
    const halfD = Math.max(depth, this.cellSize) / 2;
    const x0 = this.toCell(x - halfW);
    const x1 = this.toCell(x + halfW);
    const z0 = this.toCell(z - halfD);
    const z1 = this.toCell(z + halfD);
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        this.cells[cz * this.resolution + cx] = 1;
      }
    }
  }

  public get occupiedCells(): number {
    let count = 0;
    for (let i = 0; i < this.cells.length; i += 1) count += this.cells[i];
    return count;
  }
}

/* ------------------------------------------------------------------ terrain helpers */

/** Local slope magnitude (rise over run) of the terrain height function. */
export function slopeAt(getHeightAt: (x: number, z: number) => number, x: number, z: number, probe: number = 25): number {
  const hx = getHeightAt(x + probe, z) - getHeightAt(x - probe, z);
  const hz = getHeightAt(x, z + probe) - getHeightAt(x, z - probe);
  return Math.hypot(hx, hz) / (probe * 2);
}

const FALLBACK_BIOME_STATS: CityBiomeStats = { center: [0, 0], avgHeight: 20, maxHeight: 80, landRatio: 0.3 };

function biomeStatsOf(ctx: CityBuildContext, biome: CityBiome): CityBiomeStats {
  return ctx.biomeStats[biome] ?? FALLBACK_BIOME_STATS;
}

/* ------------------------------------------------------------------ zone rules */

export interface ZoneSampleInput {
  sample: MaskSample;
  biome: CityBiome;
  height: number;
  slope: number;
  landDistance: number;
  distanceToCityCenter: number;
  avgHeight: number;
  worldZ: number;
  /** Deterministic jitter in [0, 1) for the lot. */
  roll: number;
  seaLevel: number;
}

/**
 * Decides which zone a lot belongs to, or null when the lot is not buildable.
 * Pure, so the zoning rules are asserted directly in the unit tests.
 */
export function classifyZone(input: ZoneSampleInput): CityZone | null {
  const { sample, biome, height, slope, landDistance, worldZ } = input;
  const aboveSea = height - input.seaLevel;

  if (sample.isWater) {
    // Only the dedicated pier zone may sit over water, and only within sight of the shore.
    if (biome === 'southeast_city' && landDistance <= 42 && input.roll > 0.55) return 'coastal_pier';
    return null;
  }
  if (!sample.isLand) return null;

  switch (biome) {
    case 'southeast_city': {
      // Southport / harbour band: the southern waterfront of the starter island.
      if (worldZ > 2450) {
        if (sample.waterDistance < 240 && slope < 0.18) return 'harbour';
        if (slope < 0.2 && sample.roadDistance < 105) return 'southport';
        return null;
      }
      if (slope < 0.1 && input.distanceToCityCenter < 900 && sample.roadDistance < 34) return 'downtown';
      if (slope < 0.17 && input.distanceToCityCenter < 1500 && sample.roadDistance < 58) return 'midtown';
      // Elevated lots become luxury villas before the plain suburbs claim them.
      if (slope >= 0.15 && slope < 0.34 && height > input.avgHeight + 6) return 'villa';
      if (aboveSea > 0 && slope < 0.19 && sample.roadDistance < 105) return 'suburbs';
      return null;
    }
    case 'northwest_peninsula': {
      if (slope > 0.34) return null;
      // Bayside hills: the peninsula's stepped plateau gives villas their view.
      if (slope >= 0.12 && height > input.avgHeight + 8) return 'villa';
      if (slope > 0.22) return null;
      if (sample.waterDistance < 260) return 'bay_town';
      if (slope < 0.14 && sample.roadDistance < 90) return 'plateau_town';
      return null;
    }
    case 'northeast_desert': {
      if (slope > 0.16) return null;
      // Wide, flat, road-adjacent pads become hangar aprons; the rest are cabins.
      if (sample.roadDistance < 70 && input.roll > 0.7) return 'hangar';
      if (sample.roadDistance < 110) return 'desert_cabin';
      return null;
    }
    case 'southwest_mountain': {
      if (height > input.avgHeight + 18 && slope < 0.3) return 'mountain_cabin';
      if (slope >= 0.18 && slope < 0.42) return 'sloped_hills';
      return null;
    }
    default:
      return null;
  }
}

function pickAsset(candidates: CityAssetChoice[], maxFootprint: number, roll: number): CityAssetChoice | null {
  if (candidates.length === 0) return null;
  const fitting = candidates.filter((asset) => Math.max(asset.width, asset.depth) <= maxFootprint);
  const pool = fitting.length > 0 ? fitting : candidates;
  return pool[Math.floor(roll * pool.length) % pool.length];
}

/* ------------------------------------------------------------------ main entry */

export function buildCity(ctx: CityBuildContext): CityBuildResult {
  const { masks, getHeightAt, classifyBiome, seaLevel, worldHalf } = ctx;
  const seed = ctx.seed ?? 0;
  const occupancy = new OccupancyGrid(worldHalf);
  const buildings: CityPlacement[] = [];
  const nature: CityPlacement[] = [];
  const streetProps: CityPlacement[] = [];
  const byZone: Record<string, number> = {};
  const byPool: Record<string, number> = {};
  const placedByZone = new Map<CityZone, number>();
  const natureCounts: Record<NatureKind, number> = { tree: 0, palm: 0, shrub: 0, rock: 0 };
  let rejectedOnRoad = 0;
  let rejectedInWater = 0;
  let rejectedOffTerrain = 0;

  // Pool lookups are hot: resolve them once instead of filtering the catalog per lot.
  const assetsByPool = new Map<AssetPool, CityAssetChoice[]>();
  for (const asset of ctx.assets) {
    const list = assetsByPool.get(asset.pool) ?? [];
    list.push(asset);
    assetsByPool.set(asset.pool, list);
  }
  const zoneCandidates = new Map<CityZone, CityAssetChoice[]>();
  for (const zone of Object.keys(ZONE_QUOTAS) as CityZone[]) {
    const list: CityAssetChoice[] = [];
    for (const pool of ZONE_POOLS[zone]) list.push(...(assetsByPool.get(pool) ?? []));
    zoneCandidates.set(zone, list);
  }

  const cityStats = biomeStatsOf(ctx, 'southeast_city');

  const allowance = new Map<CityZone, number>();
  for (const zone of Object.keys(ZONE_QUOTAS) as CityZone[]) allowance.set(zone, ZONE_QUOTAS[zone]);

  const attempt = (zone: CityZone, x: number, z: number): boolean => {
    const placed = placedByZone.get(zone) ?? 0;
    if (placed >= (allowance.get(zone) ?? 0)) return false;
    if (buildings.length >= BUILDING_TARGET) return false;

    const sample = masks.sampleAt(x, z);
    const biome = classifyBiome(x, z);
    const isPier = zone === 'coastal_pier';
    const landDistance = masks.landDistanceAt(x, z);

    if (isPier) {
      if (!sample.isWater || landDistance > 42) {
        rejectedInWater += 1;
        return false;
      }
    } else {
      if (sample.isWater || !sample.isLand) {
        rejectedInWater += 1;
        return false;
      }
      if (sample.isBridge || sample.classId === TILE_RAIL) {
        rejectedOnRoad += 1;
        return false;
      }
    }

    const height = getHeightAt(x, z);
    const slope = slopeAt(getHeightAt, x, z);
    const stats = biomeStatsOf(ctx, biome);
    const roll = detHash(Math.round(x), Math.round(z), 1013 + seed);
    const detected = classifyZone({
      sample,
      biome,
      height,
      slope,
      landDistance,
      distanceToCityCenter: Math.hypot(x - cityStats.center[0], z - cityStats.center[1]),
      avgHeight: stats.avgHeight,
      worldZ: z,
      roll,
      seaLevel,
    });
    if (detected !== zone) return false;

    if (!isPier && height <= seaLevel + 0.4) {
      rejectedInWater += 1;
      return false;
    }

    const candidates = zoneCandidates.get(zone) ?? [];
    const asset = pickAsset(candidates, ZONE_PITCH[zone] * 0.82, roll);
    if (!asset) {
      rejectedOffTerrain += 1;
      return false;
    }

    const scale = 0.92 + detHash(Math.round(x), Math.round(z), 7103 + seed) * 0.2;
    const width = asset.width * scale;
    const depth = asset.depth * scale;

    // Realistic sidewalk setback: half the footprint plus a 5-9 m kerb from the centre line.
    const footprintRadius = Math.hypot(width, depth) / 2;
    const setback = isPier ? 3 : 5 + footprintRadius * 0.55;
    if (!isPier && sample.roadDistance < setback) {
      rejectedOnRoad += 1;
      return false;
    }
    if (!occupancy.isFree(x, z, Math.max(width, 18), Math.max(depth, 18))) return false;

    // Front facade parallel to the road: the model's +Z points at the kerb.
    const jitter = (detHash(Math.round(x), Math.round(z), 9239 + seed) - 0.5) * 0.09;
    const yaw = normalizeYaw(sample.roadYaw + jitter);
    const tint = applyZoneBias(
      computeInstanceTint(Math.round(x) * 73856093 + Math.round(z) * 19349663, ZONE_TINT_SPREAD[zone]),
      zoneTintBias(zone)
    );

    occupancy.mark(x, z, Math.max(width, 18), Math.max(depth, 18));
    buildings.push({
      assetId: asset.id,
      zone,
      pool: asset.pool,
      x,
      y: isPier ? seaLevel + 1.1 : height - 0.12,
      z,
      yaw,
      scale,
      tint,
      width,
      depth,
      height: asset.height * scale,
      collidable: asset.collidable,
      castShadow: asset.castShadow,
      isNature: false,
    });
    placedByZone.set(zone, placed + 1);
    byZone[zone] = (byZone[zone] ?? 0) + 1;
    byPool[asset.pool] = (byPool[asset.pool] ?? 0) + 1;
    return true;
  };

  const scanZone = (zone: CityZone, salt: number, pitchScale: number = 1): void => {
    const pitch = Math.max(28, ZONE_PITCH[zone] * pitchScale);
    const offset = detHash(11, (Object.keys(ZONE_QUOTAS) as CityZone[]).indexOf(zone), salt + seed) * pitch;
    outer: for (let wz = -worldHalf + offset; wz <= worldHalf - pitch; wz += pitch) {
      for (let wx = -worldHalf + offset; wx <= worldHalf - pitch; wx += pitch) {
        if ((placedByZone.get(zone) ?? 0) >= (allowance.get(zone) ?? 0)) break outer;
        if (buildings.length >= BUILDING_TARGET) break outer;
        const jitterX = (detHash(Math.round(wx), Math.round(wz), salt + 131) - 0.5) * pitch * 0.55;
        const jitterZ = (detHash(Math.round(wx), Math.round(wz), salt + 977) - 0.5) * pitch * 0.55;
        attempt(zone, wx + jitterX, wz + jitterZ);
      }
    }
  };

  const zoneOrder = Object.keys(ZONE_QUOTAS) as CityZone[];
  for (const zone of zoneOrder) scanZone(zone, 131);

  // Hand the quota a district could not use to the neighbour that still has room (a mountain
  // island rarely has hillside villas, but the valley towns can absorb them).
  for (const zone of zoneOrder) {
    const unmet = (allowance.get(zone) ?? 0) - (placedByZone.get(zone) ?? 0);
    if (unmet <= 0) continue;
    for (const heir of OVERFLOW_CHAIN[zone]) {
      allowance.set(heir, (allowance.get(heir) ?? 0) + unmet);
      break;
    }
  }

  // Density passes: revisit every district at a finer lot pitch until the island hits its target.
  // Occupancy still rejects overlaps, so this only fills genuine gaps between lots.
  for (let pass = 0; pass < 4 && buildings.length < BUILDING_TARGET; pass += 1) {
    const pitchScale = 1 - pass * 0.16;
    for (const zone of zoneOrder) {
      if (buildings.length >= BUILDING_TARGET) break;
      if ((placedByZone.get(zone) ?? 0) >= (allowance.get(zone) ?? 0)) continue;
      scanZone(zone, 3313 + pass * 977, pitchScale);
    }
  }

  /* ---------------- nature props ---------------- */
  const natureBudget: Record<NatureKind, number> = { tree: 330, palm: 150, shrub: 140, rock: 80 };
  const natureCandidates = assetsByPool.get('nature_prop') ?? [];

  const natureKindFor = (biome: CityBiome, slope: number, roll: number): NatureKind => {
    if (biome === 'southeast_city') {
      if (roll < 0.42) return 'palm';
      if (roll < 0.82) return 'tree';
      return 'shrub';
    }
    if (biome === 'northwest_peninsula') {
      if (roll < 0.34) return 'palm';
      if (roll < 0.84) return 'tree';
      return 'rock';
    }
    if (biome === 'northeast_desert') {
      return roll < 0.5 ? 'shrub' : slope > 0.12 ? 'rock' : 'shrub';
    }
    return roll < 0.6 ? 'tree' : slope > 0.16 ? 'rock' : 'tree';
  };

  const naturePitch = 62;
  const natureOffset = detHash(3, 3, 7717 + seed) * naturePitch;
  outerNature: for (let wz = -worldHalf + natureOffset; wz <= worldHalf - naturePitch; wz += naturePitch) {
    for (let wx = -worldHalf + natureOffset; wx <= worldHalf - naturePitch; wx += naturePitch) {
      if (nature.length >= NATURE_TARGET) break outerNature;

      const x = wx + (detHash(Math.round(wx), Math.round(wz), 2749 + seed) - 0.5) * naturePitch * 0.9;
      const z = wz + (detHash(Math.round(wx), Math.round(wz), 3301 + seed) - 0.5) * naturePitch * 0.9;
      const roll = detHash(Math.round(x), Math.round(z), 4483 + seed);
      // Organic thinning: only about a third of the lots carry a prop.
      if (roll > 0.34) continue;

      const sample = masks.sampleAt(x, z);
      if (sample.isWater || !sample.isLand || sample.isBridge) continue;
      if (sample.classId === TILE_ROAD || sample.classId === TILE_RAIL) continue;
      if (sample.roadDistance < 7) continue;
      const height = getHeightAt(x, z);
      if (height <= seaLevel + 0.5) continue;

      const slope = slopeAt(getHeightAt, x, z);
      if (slope > 0.55) continue;

      const biome = classifyBiome(x, z);
      const kind = natureKindFor(biome, slope, detHash(Math.round(x), Math.round(z), 5113 + seed));
      if (natureCounts[kind] >= natureBudget[kind]) continue;
      const options = natureCandidates.filter((asset) => (asset.natureKind ?? 'tree') === kind);
      if (options.length === 0) continue;
      const asset = options[Math.floor(roll * 977) % options.length];

      const clearance = Math.max(7, Math.min(asset.width, asset.depth));
      if (!occupancy.isFree(x, z, clearance, clearance)) continue;

      const scale = 0.82 + detHash(Math.round(x), Math.round(z), 6421 + seed) * 0.42;
      nature.push({
        assetId: asset.id,
        zone: biome === 'northeast_desert' ? 'desert_cabin' : biome === 'southwest_mountain' ? 'mountain_cabin' : 'suburbs',
        pool: 'nature_prop',
        natureKind: kind,
        x,
        y: height - 0.1,
        z,
        yaw: detHash(Math.round(x), Math.round(z), 8191 + seed) * Math.PI * 2,
        scale,
        tint: computeInstanceTint(Math.round(x) * 31 + Math.round(z) * 17, 0.16),
        width: asset.width * scale,
        depth: asset.depth * scale,
        height: asset.height * scale,
        collidable: false,
        castShadow: asset.castShadow,
        isNature: true,
      });
      natureCounts[kind] += 1;
      occupancy.mark(x, z, clearance, clearance);
    }
  }

  /* ---------------- street furniture along the road mask ---------------- */
  const streetAssets = assetsByPool.get('street_prop') ?? [];
  if (streetAssets.length > 0) {
    const res = masks.resolution;
    const stride = Math.max(2, Math.floor(res / 180));
    outerProps: for (let pz = 0; pz < res; pz += stride) {
      for (let px = 0; px < res; px += stride) {
        if (streetProps.length >= STREET_PROP_TARGET) break outerProps;
        const cell = masks.pixelSize;
        const x = (px / res) * masks.worldSize - masks.worldSize / 2 + cell / 2;
        const z = (pz / res) * masks.worldSize - masks.worldSize / 2 + cell / 2;
        const sample = masks.sampleAt(x, z);
        if (sample.classId !== TILE_ROAD || sample.isBridge) continue;
        const roll = detHash(px, pz, 8951 + seed);
        if (roll > 0.16) continue;

        const asset = streetAssets[Math.floor(roll * 7123) % streetAssets.length];
        const tangent = sample.roadTangentYaw;
        // Sit the prop on the kerb, offset perpendicular to the road tangent.
        const side = roll > 0.08 ? 1 : -1;
        // Clear the carriageway: half a road pixel plus a pavement, otherwise the prop lands on asphalt.
        const offset = masks.pixelSize * 0.6 + 6 + detHash(px, pz, 9413 + seed) * 2;
        const propX = x + Math.cos(tangent) * offset * side;
        const propZ = z - Math.sin(tangent) * offset * side;
        const propSample = masks.sampleAt(propX, propZ);
        if (propSample.isWater || !propSample.isLand || propSample.classId === TILE_ROAD) continue;
        const height = getHeightAt(propX, propZ);
        if (height <= seaLevel + 0.4) continue;

        streetProps.push({
          assetId: asset.id,
          zone: 'suburbs',
          pool: 'street_prop',
          x: propX,
          y: height,
          z: propZ,
          yaw: normalizeYaw(tangent + (side > 0 ? Math.PI / 2 : -Math.PI / 2)),
          scale: 1,
          tint: computeInstanceTint(px * 131 + pz, 0.1),
          width: asset.width,
          depth: asset.depth,
          height: asset.height,
          collidable: false,
          castShadow: false,
          isNature: false,
        });
      }
    }
  }

  return {
    buildings,
    nature,
    streetProps,
    stats: {
      buildings: buildings.length,
      natureProps: nature.length,
      streetProps: streetProps.length,
      byZone,
      byPool,
      rejectedOnRoad,
      rejectedInWater,
      rejectedOffTerrain,
    },
  };
}
