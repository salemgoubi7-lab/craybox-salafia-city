/**
 * Spatial masks and distance fields extracted from the Craybox blueprint analysis.
 *
 * The analysis stage classifies every pixel of the layout map into water / land / road / rail and
 * runs an approximate Euclidean distance transform for roads and water. This module turns that raw
 * raster into a queryable world-space surface used by `CityBuilder` to keep buildings off the
 * streets, out of the sea, and aligned with the road they front.
 */

/** Pixel classes, numerically identical to the `PxClass` enum inside `CrayboxBlueprint`. */
export const TILE_WATER = 0;
export const TILE_LAND = 1;
export const TILE_ROAD = 2;
export const TILE_RAIL = 3;

/** Sentinel produced by the analysis distance transform for "farther than the search radius". */
export const DISTANCE_SENTINEL = 1e6;

export interface CityMaskSource {
  /** Raster edge length in pixels (analysis resolution, 512). */
  resolution: number;
  /** World edge length in metres (8000). */
  worldSize: number;
  /** Pixel classes, `resolution * resolution` entries. */
  classes: Uint8Array;
  /** Distance to the nearest road pixel, in pixels. */
  distanceToRoad: Float32Array;
  /** Distance to the nearest water pixel, in pixels. */
  distanceToWater: Float32Array;
  /** 1 where the road/rail pixel sits over open water (a bridge deck). */
  bridgeMask: Uint8Array;
  /** 1 where the pixel is walkable land (terrain exists above sea level). */
  landMask: Uint8Array;
  /** Optional distance to the nearest land pixel, in pixels. Used to keep piers close to shore. */
  distanceToLand?: Float32Array;
}

export interface MaskSample {
  classId: number;
  isBridge: boolean;
  isWater: boolean;
  isLand: boolean;
  /** Metres to the nearest road centre line. */
  roadDistance: number;
  /** Metres to the nearest coastline / water pixel. */
  waterDistance: number;
  /** Yaw (radians) of the outward normal of the nearest road, i.e. the direction buildings face. */
  roadYaw: number;
  /** Yaw (radians) of the road tangent at the nearest road, i.e. the direction of the kerb line. */
  roadTangentYaw: number;
  /** True when the distance transform saturated: the value is a lower bound only. */
  roadDistanceClamped: boolean;
}

const TWO_PI = Math.PI * 2;

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** Wraps an angle into (-PI, PI] so yaw comparisons stay stable. */
export function normalizeYaw(yaw: number): number {
  let a = yaw % TWO_PI;
  if (a <= -Math.PI) a += TWO_PI;
  else if (a > Math.PI) a -= TWO_PI;
  return a;
}

/**
 * Recovers the road tangent yaw for every road pixel by averaging the offsets of neighbouring road
 * pixels inside `radius`. Offsets are direction-folded so opposite neighbours reinforce instead of
 * cancelling. Non-road pixels stay 0 and are never read.
 */
export function buildRoadYawField(classes: Uint8Array, resolution: number, radius: number = 4): Float32Array {
  const yaw = new Float32Array(resolution * resolution);
  for (let py = 0; py < resolution; py += 1) {
    for (let px = 0; px < resolution; px += 1) {
      const idx = py * resolution + px;
      if (classes[idx] !== TILE_ROAD) continue;

      let tx = 0;
      let tz = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const ny = py + dy;
        if (ny < 0 || ny >= resolution) continue;
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = px + dx;
          if (nx < 0 || nx >= resolution) continue;
          if (classes[ny * resolution + nx] !== TILE_ROAD) continue;
          if (dx > 0 || (dx === 0 && dy > 0)) {
            tx += dx;
            tz += dy;
          } else {
            tx -= dx;
            tz -= dy;
          }
        }
      }
      const len = Math.hypot(tx, tz);
      // `atan2(dirX, dirZ)` matches the rail yaw convention used by SoutheastBoxMap.
      yaw[idx] = len > 1e-6 ? Math.atan2(tx / len, tz / len) : 0;
    }
  }
  return yaw;
}

/**
 * Builds the per-pixel "which way does a lot here face" field.
 *
 * The direction is the negated gradient of the road distance field, i.e. straight at the nearest
 * kerb. The gradient is exactly zero on the road itself and on the bisectors between two equally
 * near roads, so those pixels are filled from their neighbours afterwards. Precomputing it once
 * keeps `facingYaw` O(1) for the hundreds of thousands of lot evaluations during generation.
 */
export function buildFacingYawField(
  distanceToRoad: Float32Array,
  roadYawField: Float32Array,
  classes: Uint8Array,
  resolution: number
): Float32Array {
  const field = new Float32Array(resolution * resolution);
  const pending = new Uint8Array(resolution * resolution);

  for (let py = 0; py < resolution; py += 1) {
    for (let px = 0; px < resolution; px += 1) {
      const i = py * resolution + px;
      const left = distanceToRoad[py * resolution + Math.max(0, px - 1)];
      const right = distanceToRoad[py * resolution + Math.min(resolution - 1, px + 1)];
      const down = distanceToRoad[Math.max(0, py - 1) * resolution + px];
      const up = distanceToRoad[Math.min(resolution - 1, py + 1) * resolution + px];
      const dx = right - left;
      const dz = up - down;
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) {
        field[i] = Math.atan2(-dx / len, -dz / len);
      } else {
        pending[i] = 1;
        // On a road pixel the gradient vanishes; face across the carriageway.
        field[i] = classes[i] === TILE_ROAD ? roadYawField[i] + Math.PI / 2 : 0;
      }
    }
  }

  // Propagate into flat spots from any already-resolved neighbour (single sweep each way).
  for (let pass = 0; pass < 4; pass += 1) {
    let remaining = 0;
    for (let py = 0; py < resolution; py += 1) {
      for (let px = 0; px < resolution; px += 1) {
        const i = py * resolution + px;
        if (!pending[i]) continue;
        const neighbours = [
          px > 0 ? i - 1 : -1,
          px + 1 < resolution ? i + 1 : -1,
          py > 0 ? i - resolution : -1,
          py + 1 < resolution ? i + resolution : -1,
        ];
        for (const n of neighbours) {
          if (n < 0 || pending[n]) continue;
          field[i] = field[n];
          pending[i] = 0;
          break;
        }
        if (pending[i]) remaining += 1;
      }
    }
    if (remaining === 0) break;
  }
  return field;
}

/**
 * World-space view over the analysis raster. All distances are returned in metres.
 */
export class CityMasks {
  public readonly resolution: number;
  public readonly worldSize: number;
  public readonly pixelSize: number;
  public readonly roadYawField: Float32Array;

  private readonly classes: Uint8Array;
  private readonly distanceToRoad: Float32Array;
  private readonly distanceToWater: Float32Array;
  private readonly bridgeMask: Uint8Array;
  private readonly landMask: Uint8Array;
  private readonly distanceToLand: Float32Array | null;
  private readonly facingYawField: Float32Array;

  constructor(source: CityMaskSource) {
    const { resolution, worldSize } = source;
    const expected = resolution * resolution;
    if (!resolution || !worldSize) throw new Error('CityMasks requires resolution and worldSize');
    if (source.classes.length !== expected) throw new Error('CityMasks classes length mismatch');
    if (source.distanceToRoad.length !== expected) throw new Error('CityMasks distanceToRoad length mismatch');
    if (source.distanceToWater.length !== expected) throw new Error('CityMasks distanceToWater length mismatch');

    this.resolution = resolution;
    this.worldSize = worldSize;
    this.pixelSize = worldSize / resolution;
    this.classes = source.classes;
    this.distanceToRoad = source.distanceToRoad;
    this.distanceToWater = source.distanceToWater;
    this.bridgeMask = source.bridgeMask;
    this.landMask = source.landMask;
    this.distanceToLand = source.distanceToLand ?? null;
    this.roadYawField = buildRoadYawField(source.classes, resolution);
    this.facingYawField = buildFacingYawField(
      source.distanceToRoad,
      this.roadYawField,
      source.classes,
      resolution
    );
  }

  /** World XZ -> raster index, clamped to the raster edge. */
  public pixelIndex(worldX: number, worldZ: number): number {
    const half = this.worldSize / 2;
    const px = clamp(Math.floor(((worldX + half) / this.worldSize) * this.resolution), 0, this.resolution - 1);
    const pz = clamp(Math.floor(((worldZ + half) / this.worldSize) * this.resolution), 0, this.resolution - 1);
    return pz * this.resolution + px;
  }

  public classAt(worldX: number, worldZ: number): number {
    return this.classes[this.pixelIndex(worldX, worldZ)];
  }

  public isBridgeAt(worldX: number, worldZ: number): boolean {
    return this.bridgeMask[this.pixelIndex(worldX, worldZ)] === 1;
  }

  public isLandAt(worldX: number, worldZ: number): boolean {
    return this.landMask[this.pixelIndex(worldX, worldZ)] === 1;
  }

  /** Metres to the nearest road centre line. */
  public roadDistanceAt(worldX: number, worldZ: number): number {
    const raw = this.distanceToRoad[this.pixelIndex(worldX, worldZ)];
    if (raw >= DISTANCE_SENTINEL) return Number.POSITIVE_INFINITY;
    return raw * this.pixelSize;
  }

  /** Metres to the nearest water pixel. */
  public waterDistanceAt(worldX: number, worldZ: number): number {
    const raw = this.distanceToWater[this.pixelIndex(worldX, worldZ)];
    if (raw >= DISTANCE_SENTINEL) return Number.POSITIVE_INFINITY;
    return raw * this.pixelSize;
  }

  /** Metres to the nearest land pixel. Returns +Infinity when the analysis did not provide the field. */
  public landDistanceAt(worldX: number, worldZ: number): number {
    if (!this.distanceToLand) return Number.POSITIVE_INFINITY;
    const raw = this.distanceToLand[this.pixelIndex(worldX, worldZ)];
    if (raw >= DISTANCE_SENTINEL) return Number.POSITIVE_INFINITY;
    return raw * this.pixelSize;
  }

  /**
   * Yaw of the direction pointing from (worldX, worldZ) toward the nearest road, derived from the
   * negative gradient of the road distance field. Falls back to the local road tangent when the
   * field is flat (on the road itself, or saturated far away).
   */
  public facingYaw(worldX: number, worldZ: number): number {
    return this.facingYawField[this.pixelIndex(worldX, worldZ)];
  }

  /**
   * Road tangent at the nearest road pixel. When the query point is off-road the surrounding window
   * is searched for the closest road pixel so props still align with the kerb.
   */
  public roadTangentYawAt(worldX: number, worldZ: number, searchRadiusPx: number = 3): number {
    const idx = this.pixelIndex(worldX, worldZ);
    if (this.classes[idx] === TILE_ROAD) return this.roadYawField[idx];

    const half = this.worldSize / 2;
    const cx = clamp(Math.floor(((worldX + half) / this.worldSize) * this.resolution), 0, this.resolution - 1);
    const cz = clamp(Math.floor(((worldZ + half) / this.worldSize) * this.resolution), 0, this.resolution - 1);
    let bestYaw = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let dz = -searchRadiusPx; dz <= searchRadiusPx; dz += 1) {
      const nz = cz + dz;
      if (nz < 0 || nz >= this.resolution) continue;
      for (let dx = -searchRadiusPx; dx <= searchRadiusPx; dx += 1) {
        const nx = cx + dx;
        if (nx < 0 || nx >= this.resolution) continue;
        const nIdx = nz * this.resolution + nx;
        if (this.classes[nIdx] !== TILE_ROAD) continue;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          bestYaw = this.roadYawField[nIdx];
        }
      }
    }
    return bestYaw;
  }

  public sampleAt(worldX: number, worldZ: number): MaskSample {
    const idx = this.pixelIndex(worldX, worldZ);
    const classId = this.classes[idx];
    const rawRoad = this.distanceToRoad[idx];
    const clamped = rawRoad >= DISTANCE_SENTINEL;
    const tangent = this.roadTangentYawAt(worldX, worldZ);
    return {
      classId,
      isBridge: this.bridgeMask[idx] === 1,
      isWater: classId === TILE_WATER,
      isLand: this.landMask[idx] === 1,
      roadDistance: clamped ? Number.POSITIVE_INFINITY : rawRoad * this.pixelSize,
      waterDistance: this.waterDistanceAt(worldX, worldZ),
      roadYaw: this.facingYaw(worldX, worldZ),
      roadTangentYaw: classId === TILE_ROAD ? this.roadYawField[idx] : tangent,
      roadDistanceClamped: clamped,
    };
  }
}

export interface BlockedOptions {
  /** Minimum clearance in metres from any road centre line. */
  roadClearance: number;
  /** Minimum clearance in metres from any rail centre line (0 disables the check). */
  railClearance?: number;
  /** Forbid bridge decks entirely (default true). */
  forbidBridges?: boolean;
  /** Forbid water pixels (default true). Piers opt out. */
  forbidWater?: boolean;
}

/**
 * Shared buildability test. Nature props, buildings, and street furniture all route through this so
 * a single rule set decides what "off the road, off the rails, out of the water" means.
 */
export function isBlocked(masks: CityMasks, worldX: number, worldZ: number, options: BlockedOptions): boolean {
  const sample = masks.sampleAt(worldX, worldZ);
  if (options.forbidBridges !== false && sample.isBridge) return true;
  if (options.forbidWater !== false && (sample.isWater || !sample.isLand)) return true;
  if (sample.roadDistance < options.roadClearance) return true;
  const railClearance = options.railClearance ?? 0;
  if (railClearance > 0 && sample.classId === TILE_RAIL) return true;
  return false;
}
