import * as THREE from 'three';
import { CityPlacement, CityBuildResult } from './CityBuilder';
import { AssetRegistry, LoadedCityAsset } from './AssetRegistry';
import {
  MATRIX_STRIDE,
  TINT_STRIDE,
  compactVisibleInstances,
  writeInstanceTint,
} from './CityInstances';
import { getChunkCoord, getChunkKey } from '../../world/ChunkManager';

/**
 * Turns city placements into `InstancedMesh` batches, streams them around the player, and mirrors
 * the buildings as static physics bodies registered with the existing `ChunkManager`.
 *
 * One batch is created per (asset, mesh part). The normalized geometry is shared between every
 * instance of that part and is *never* cloned, which is why the per-instance tint lives in an
 * extra instanced attribute rather than in the geometry's vertex colours.
 */

/** Custom instanced attribute consumed by the injected shader chunk. */
export const CITY_TINT_ATTRIBUTE = 'aCityTint';

/** Opaque handle to a static collider owned by whatever physics engine the map uses. */
export type CityPhysicsBody = object;

export interface CityStreamerHost {
  graphicsWorld: THREE.Scene;
  physicsWorld?: { addBody?: (body: any) => void; removeBody?: (body: any) => void } | null;
  chunkManager?: {
    registerPhysicsBody?: (body: any, x: number, z: number, landmark?: boolean) => void;
    refreshZones?: (force?: boolean) => void;
  } | null;
  /**
   * Builds a static box collider. The map supplies this so the streamer never imports the physics
   * engine, which keeps it unit-testable while still attaching real colliders in the browser.
   */
  createStaticBox?: (
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    yaw: number
  ) => CityPhysicsBody | null;
  getPlayerPosition?: () => { x: number; y: number; z: number } | null;
}

export interface CityStreamerOptions {
  /** Buildings are streamed within this radius (metres). */
  buildingRadius?: number;
  /** Tall downtown towers stay visible further out so the skyline does not pop. */
  landmarkRadius?: number;
  /** Nature and street props are small: short radius keeps the draw-call count low. */
  propRadius?: number;
  /** Hard ceiling on simultaneously visible batches. */
  maxActiveBatches?: number;
  /** Skip static building colliders (used by the browser smoke test). */
  physics?: boolean;
  /** Distance at which a building counts as a landmark. */
  landmarkHeight?: number;
}

export interface CityBatch {
  key: string;
  assetId: string;
  mesh: THREE.InstancedMesh;
  tintAttribute: THREE.InstancedBufferAttribute;
  /** Precomputed instance matrices, `capacity * 16`, row `i` belongs to source slot `i`. */
  matrices: Float32Array;
  /** Precomputed instance tints, `capacity * 3`. */
  tints: Float32Array;
  /** World XZ of every source slot (packed pairs) for the distance test. */
  positions: Float32Array;
  /** 1 when the slot currently passes the distance test. */
  visible: Uint8Array;
  /** Scratch index list reused by every flush. */
  order: Int32Array;
  publishedIndices: Int32Array;
  capacity: number;
  published: number;
  /** Slots passing the current distance test, before the draw-call budget is applied. */
  visibleCount: number;
  radius: number;
  farDistanceSq: number;
}

export interface CityStreamerStats {
  batches: number;
  activeBatches: number;
  instances: number;
  publishedInstances: number;
  triangles: number;
  physicsBodies: number;
  lastFlushMs: number;
}

const CHUNK_SIZE = 250;

/** Injects the per-instance tint multiplier into a stock three material. */
export function installInstanceTint(material: THREE.Material): void {
  const inject = (shader: { vertexShader: string; fragmentShader: string }): void => {
    shader.vertexShader = `attribute vec3 ${CITY_TINT_ATTRIBUTE};\nvarying vec3 vCityTint;\n${shader.vertexShader}`;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>\n  vCityTint = ${CITY_TINT_ATTRIBUTE};`
    );
    shader.fragmentShader = `varying vec3 vCityTint;\n${shader.fragmentShader}`;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n  gl_FragColor.rgb *= vCityTint;'
    );
  };
  material.onBeforeCompile = inject as unknown as THREE.Material['onBeforeCompile'];
  (material as unknown as { customProgramCacheKey: () => string }).customProgramCacheKey = () => 'city-instance-tint';
  material.needsUpdate = true;
}

/** Composes a TRS matrix with a Y-only rotation, in three's column-major layout. */
export function composeYawMatrix(
  out: Float32Array,
  offset: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number
): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  out[offset] = c * scale;
  out[offset + 1] = 0;
  out[offset + 2] = -s * scale;
  out[offset + 3] = 0;
  out[offset + 4] = 0;
  out[offset + 5] = scale;
  out[offset + 6] = 0;
  out[offset + 7] = 0;
  out[offset + 8] = s * scale;
  out[offset + 9] = 0;
  out[offset + 10] = c * scale;
  out[offset + 11] = 0;
  out[offset + 12] = x;
  out[offset + 13] = y;
  out[offset + 14] = z;
  out[offset + 15] = 1;
}

/**
 * Publishes the visible subset of a batch into its GPU-facing buffers.
 *
 * The tint is rewritten for **every** published slot, unconditionally. An instance that keeps its
 * buffer slot between two flushes would otherwise keep whatever was left there — and a slot that
 * was zero-filled after compaction multiplies the diffuse colour by 0 and renders pitch black.
 * Exported so the regression test can drive the exact code path the renderer uses.
 */
export function publishBatch(batch: CityBatch, matrixTarget: Float32Array, tintTarget: Float32Array): number {
  const published = compactVisibleInstances(batch.order, batch.visible, batch.publishedIndices);
  for (let slot = 0; slot < published; slot += 1) {
    const source = batch.publishedIndices[slot];
    const srcMatrix = source * MATRIX_STRIDE;
    const dstMatrix = slot * MATRIX_STRIDE;
    for (let i = 0; i < MATRIX_STRIDE; i += 1) matrixTarget[dstMatrix + i] = batch.matrices[srcMatrix + i];
    const srcTint = source * TINT_STRIDE;
    writeInstanceTint(tintTarget, slot, batch.tints[srcTint], batch.tints[srcTint + 1], batch.tints[srcTint + 2]);
  }
  batch.published = published;
  return published;
}

export class CityChunkStreamer {
  public readonly root: THREE.Group = new THREE.Group();
  public readonly batches: CityBatch[] = [];
  public updateOrder: number = 9.5;

  private host: CityStreamerHost;
  private registry: AssetRegistry;
  private build: CityBuildResult;
  private options: Required<CityStreamerOptions>;
  private physicsBodies: CityPhysicsBody[] = [];
  private lastChunkKey: string = '';
  private lastPlayerX = Number.NaN;
  private lastPlayerZ = Number.NaN;
  private lastFlushMs = 0;
  private disposed = false;
  private triangles = 0;

  constructor(host: CityStreamerHost, registry: AssetRegistry, build: CityBuildResult, options: CityStreamerOptions = {}) {
    this.host = host;
    this.registry = registry;
    this.build = build;
    this.options = {
      buildingRadius: options.buildingRadius ?? 1250,
      landmarkRadius: options.landmarkRadius ?? 2100,
      propRadius: options.propRadius ?? 720,
      // Hard cap on city draw calls; the farthest batches are hidden first.
      maxActiveBatches: options.maxActiveBatches ?? 48,
      physics: options.physics !== false,
      landmarkHeight: options.landmarkHeight ?? 40,
    };
    this.root.name = 'CityStreamedBatches';
    this.host.graphicsWorld.add(this.root);
  }

  /** Builds every batch and publishes the initial visible window. */
  public buildBatches(): void {
    const groups = new Map<string, CityPlacement[]>();
    for (const placement of [...this.build.buildings, ...this.build.nature, ...this.build.streetProps]) {
      if (!this.registry.get(placement.assetId)) continue;
      const list = groups.get(placement.assetId) ?? [];
      list.push(placement);
      groups.set(placement.assetId, list);
    }

    for (const [assetId, placements] of groups) {
      const asset = this.registry.get(assetId) as LoadedCityAsset;
      for (let partIndex = 0; partIndex < asset.parts.length; partIndex += 1) {
        this.createBatch(asset, partIndex, placements);
      }
    }

    if (this.options.physics) this.createPhysics();
    this.refresh(true);
  }

  private createBatch(asset: LoadedCityAsset, partIndex: number, placements: CityPlacement[]): void {
    const part = asset.parts[partIndex];
    const capacity = placements.length;
    const matrices = new Float32Array(capacity * MATRIX_STRIDE);
    const tints = new Float32Array(capacity * TINT_STRIDE);
    const positions = new Float32Array(capacity * 2);
    const visible = new Uint8Array(capacity);
    const order = new Int32Array(capacity);
    const publishedIndices = new Int32Array(capacity);

    const placementMatrix = new THREE.Matrix4();
    const composed = new THREE.Matrix4();
    const row = new Float32Array(MATRIX_STRIDE);
    let maxHeight = 0;
    let isNature = true;

    for (let i = 0; i < capacity; i += 1) {
      const placement = placements[i];
      composeYawMatrix(row, 0, placement.x, placement.y, placement.z, placement.yaw, placement.scale);
      placementMatrix.fromArray(row);
      composed.multiplyMatrices(placementMatrix, part.localMatrix);
      matrices.set(composed.elements, i * MATRIX_STRIDE);

      tints[i * TINT_STRIDE] = placement.tint.r;
      tints[i * TINT_STRIDE + 1] = placement.tint.g;
      tints[i * TINT_STRIDE + 2] = placement.tint.b;
      positions[i * 2] = placement.x;
      positions[i * 2 + 1] = placement.z;
      order[i] = i;
      if (placement.isNature === false) isNature = false;
      if (placement.height > maxHeight) maxHeight = placement.height;
    }

    const isProp = isNature || asset.def.pool === 'street_prop';
    const radius = isProp
      ? this.options.propRadius
      : maxHeight >= this.options.landmarkHeight
        ? this.options.landmarkRadius
        : this.options.buildingRadius;

    const tintBuffer = new Float32Array(capacity * TINT_STRIDE).fill(1);
    const tintAttribute = new THREE.InstancedBufferAttribute(tintBuffer, TINT_STRIDE);
    tintAttribute.setUsage(THREE.DynamicDrawUsage);

    const geometry = part.geometry;
    // The normalized geometry belongs to exactly one batch, so the instanced attribute is never
    // shared by two meshes. (Anything else would need a geometry clone, which r113 cannot do for
    // interleaved attributes.)
    geometry.setAttribute(CITY_TINT_ATTRIBUTE, tintAttribute);

    const material = part.material;
    installInstanceTint(material);

    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = `CityBatch_${asset.def.id}_${partIndex}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    // Instances span the whole island, so the object-level bounds are meaningless; the distance
    // window below is the real culling stage.
    mesh.frustumCulled = false;
    mesh.castShadow = asset.def.castShadow;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();

    this.root.add(mesh);
    this.triangles += asset.triangleCount * capacity;

    this.batches.push({
      key: `${asset.def.id}#${partIndex}`,
      assetId: asset.def.id,
      mesh,
      tintAttribute,
      matrices,
      tints,
      positions,
      visible,
      order,
      publishedIndices,
      capacity,
      published: 0,
      visibleCount: 0,
      radius,
      farDistanceSq: radius * radius,
    });
  }

  /** Static box colliders per building, registered with the chunk manager for zone detaching. */
  private createPhysics(): void {
    const physicsWorld = this.host.physicsWorld;
    const chunkManager = this.host.chunkManager;
    const createStaticBox = this.host.createStaticBox;
    if (!physicsWorld?.addBody || !createStaticBox) return;

    for (const placement of this.build.buildings) {
      if (!placement.collidable) continue;
      const halfExtents = {
        x: Math.max(1, placement.width / 2),
        y: Math.max(1, placement.height / 2),
        z: Math.max(1, placement.depth / 2),
      };
      const body = createStaticBox(
        halfExtents,
        { x: placement.x, y: placement.y + halfExtents.y, z: placement.z },
        placement.yaw
      );
      if (!body) continue;
      physicsWorld.addBody(body);
      this.physicsBodies.push(body);
      chunkManager?.registerPhysicsBody?.(body, placement.x, placement.z, placement.height >= 8);
    }
    chunkManager?.refreshZones?.(true);
  }

  /** Recomputes the visible window and republishes every batch that changed. */
  public refresh(force: boolean = false): void {
    if (this.disposed) return;
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const player = this.getPlayerPosition();

    const chunk = getChunkCoord(player.x, player.z, CHUNK_SIZE);
    const key = getChunkKey(chunk.cx, chunk.cz);
    if (!force && key === this.lastChunkKey) {
      const moved = Math.hypot(player.x - this.lastPlayerX, player.z - this.lastPlayerZ);
      // Small moves inside a chunk still shift the window edge; refresh once past a quarter chunk.
      if (moved < CHUNK_SIZE * 0.25) return;
    }
    this.lastChunkKey = key;
    this.lastPlayerX = player.x;
    this.lastPlayerZ = player.z;

    for (const batch of this.batches) this.updateBatchVisibility(batch, player.x, player.z);
    this.enforceDrawCallBudget();
    for (const batch of this.batches) this.flushBatch(batch);

    this.lastFlushMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  }

  private updateBatchVisibility(batch: CityBatch, playerX: number, playerZ: number): void {
    const maxDistSq = batch.farDistanceSq;
    const positions = batch.positions;
    const visible = batch.visible;
    for (let i = 0; i < batch.capacity; i += 1) {
      const dx = positions[i * 2] - playerX;
      const dz = positions[i * 2 + 1] - playerZ;
      visible[i] = dx * dx + dz * dz <= maxDistSq ? 1 : 0;
    }
    batch.visibleCount = 0;
    for (let i = 0; i < batch.capacity; i += 1) batch.visibleCount += visible[i];
  }

  /**
   * Keeps the visible batch count under the draw-call budget by dropping the batches whose nearest
   * visible instance is furthest away first.
   */
  private enforceDrawCallBudget(): void {
    const active = this.batches.filter((batch) => (batch.visibleCount ?? 0) > 0);
    if (active.length <= this.options.maxActiveBatches) return;

    const scored = active
      .map((batch) => ({ batch, nearest: this.nearestVisibleDistanceSq(batch) }))
      .sort((a, b) => a.nearest - b.nearest);

    for (let i = this.options.maxActiveBatches; i < scored.length; i += 1) {
      scored[i].batch.visible.fill(0);
      scored[i].batch.visibleCount = 0;
    }
  }

  private nearestVisibleDistanceSq(batch: CityBatch): number {
    const px = this.lastPlayerX;
    const pz = this.lastPlayerZ;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < batch.capacity; i += 1) {
      if (!batch.visible[i]) continue;
      const dx = batch.positions[i * 2] - px;
      const dz = batch.positions[i * 2 + 1] - pz;
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * Publishes one batch. Matrices *and* tints are rewritten for every published slot: see
   * `publishBatch` for why the tint write must never be skipped.
   */
  private flushBatch(batch: CityBatch): void {
    const matrixTarget = batch.mesh.instanceMatrix.array as Float32Array;
    const tintTarget = batch.tintAttribute.array as Float32Array;
    const published = publishBatch(batch, matrixTarget, tintTarget);

    batch.mesh.count = published;
    batch.mesh.visible = published > 0;
    if (published > 0) {
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.tintAttribute.needsUpdate = true;
    }
  }

  private getPlayerPosition(): { x: number; y: number; z: number } {
    const fromHost = this.host.getPlayerPosition?.();
    if (fromHost) return fromHost;
    const camera = (this.host as { camera?: THREE.Camera }).camera;
    if (camera) return { x: camera.position.x, y: camera.position.y, z: camera.position.z };
    return { x: 0, y: 0, z: 0 };
  }

  /** `IUpdatable` hook: the chunk manager's cadence, not every frame. */
  public update(_timeStep: number, _unscaledTimeStep: number): void {
    this.refresh(false);
  }

  public getStats(): CityStreamerStats {
    let activeBatches = 0;
    let publishedInstances = 0;
    for (const batch of this.batches) {
      if (batch.mesh.visible) activeBatches += 1;
      publishedInstances += batch.published;
    }
    return {
      batches: this.batches.length,
      activeBatches,
      instances: this.build.buildings.length + this.build.nature.length + this.build.streetProps.length,
      publishedInstances,
      triangles: this.triangles,
      physicsBodies: this.physicsBodies.length,
      lastFlushMs: Math.round(this.lastFlushMs * 100) / 100,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const batch of this.batches) {
      (batch.mesh.geometry as THREE.BufferGeometry).deleteAttribute(CITY_TINT_ATTRIBUTE);
      if (batch.mesh.parent) batch.mesh.parent.remove(batch.mesh);
      try {
        (batch.mesh as unknown as { dispose?: () => void }).dispose?.();
      } catch {
        /* already released */
      }
      batch.visible.fill(0);
      batch.published = 0;
    }
    this.batches.length = 0;

    const physicsWorld = this.host.physicsWorld;
    for (const body of this.physicsBodies) {
      try {
        physicsWorld?.removeBody?.(body);
      } catch {
        /* already removed by the chunk manager */
      }
    }
    this.physicsBodies.length = 0;

    this.root.parent?.remove(this.root);
    this.host.chunkManager?.refreshZones?.(true);
    // Shared geometries are owned (and disposed) by the AssetRegistry, never here.
  }
}
