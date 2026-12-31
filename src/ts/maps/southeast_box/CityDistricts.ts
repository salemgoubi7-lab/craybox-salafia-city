import * as THREE from 'three';
import { AssetRegistry, DEFAULT_LOAD_CONCURRENCY } from './AssetRegistry';
import { CityAssetChoice, CityBiome, CityBuildContext, CityBuildResult, buildCity } from './CityBuilder';
import { CityMaskSource, CityMasks } from './CityMasks';
import { CityChunkStreamer, CityStreamerStats } from './CityChunkStreamer';

/**
 * Orchestrates the procedural city: load and normalize the external GLB library, extract the
 * spatial masks, generate placements, and hand them to the instanced streamer.
 *
 * `create()` is a single async step so `SoutheastBoxMap` can register it as one
 * `LoadingManager` entry after the terrain, ocean, bridges, and heightfield physics are up.
 */

export interface CityDistrictProgress {
  /** 0..1 overall progress across the whole city task. */
  fraction: number;
  phase: 'assets' | 'masks' | 'placements' | 'instancing' | 'done';
  loaded: number;
  total: number;
  failed: number;
  deferred: number;
  message: string;
}

export interface CityDistrictHost {
  scene: THREE.Scene;
  physicsWorld?: { addBody?: (body: any) => void; removeBody?: (body: any) => void } | null;
  chunkManager?: {
    registerPhysicsBody?: (body: any, x: number, z: number, landmark?: boolean) => void;
    refreshZones?: (force?: boolean) => void;
  } | null;
  createStaticBox?: (
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    yaw: number
  ) => object | null;
  csm?: { setupMaterial?: (material: THREE.Material) => void } | null;
  registerUpdatable?: (updatable: { updateOrder: number; update: (ts: number, uts: number) => void }) => void;
  getPlayerPosition?: () => { x: number; y: number; z: number } | null;
}

export interface CityDistrictsOptions {
  /** Spatial masks produced by the blueprint analysis. */
  masks: CityMaskSource;
  getHeightAt: (x: number, z: number) => number;
  classifyBiome: (x: number, z: number) => CityBiome;
  biomeStats: CityBuildContext['biomeStats'];
  seaLevel: number;
  worldHalf: number;
  host: CityDistrictHost;
  /** GLB download concurrency. The spec asks for 12. */
  concurrency?: number;
  /** Stop launching downloads after this long so the loading screen can finish. */
  deadlineMs?: number;
  /** Attach static building colliders (default true). */
  physics?: boolean;
  seed?: number;
  onProgress?: (progress: CityDistrictProgress) => void;
  /** Test seam. */
  registry?: AssetRegistry;
}

export interface CityDistrictStats {
  assetsLoaded: number;
  assetsFailed: number;
  assetsDeferred: number;
  buildings: number;
  natureProps: number;
  streetProps: number;
  batches: number;
  activeBatches: number;
  publishedInstances: number;
  physicsBodies: number;
  byZone: Record<string, number>;
  byPool: Record<string, number>;
  buildMs: number;
  loadMs: number;
}

export class CityDistricts {
  public readonly registry: AssetRegistry;
  public readonly streamer: CityChunkStreamer;
  public readonly build: CityBuildResult;
  public readonly loadMs: number;
  public readonly buildMs: number;
  private readonly failed: number;
  private readonly deferred: number;
  private disposed = false;
  private readonly host: CityDistrictHost;

  private constructor(
    registry: AssetRegistry,
    streamer: CityChunkStreamer,
    build: CityBuildResult,
    host: CityDistrictHost,
    loadMs: number,
    buildMs: number,
    failed: number,
    deferred: number
  ) {
    this.registry = registry;
    this.streamer = streamer;
    this.build = build;
    this.host = host;
    this.loadMs = loadMs;
    this.buildMs = buildMs;
    this.failed = failed;
    this.deferred = deferred;
  }

  public static async create(options: CityDistrictsOptions): Promise<CityDistricts> {
    const concurrency = options.concurrency ?? DEFAULT_LOAD_CONCURRENCY;
    const host = options.host;
    const report = options.onProgress ?? (() => undefined);
    const registry = options.registry ?? new AssetRegistry({ csm: host.csm ?? null });

    // `registry.onProgress` is the single source of truth for download progress.
    registry.onProgress = (progress) => {
      report({
        fraction: progress.total > 0 ? progress.loaded / progress.total : 0,
        phase: 'assets',
        loaded: progress.loaded,
        total: progress.total,
        failed: progress.failed,
        deferred: progress.deferred,
        message: `تحميل النماذج ${progress.loaded}/${progress.total}`,
      });
    };

    const loadStart = now();
    const { failed, deferred } = await registry.loadAll({ concurrency, deadlineMs: options.deadlineMs });
    const loadMs = now() - loadStart;

    report({
      fraction: 1,
      phase: 'masks',
      loaded: registry.loadedCount,
      total: registry.catalog.length,
      failed,
      deferred,
      message: 'تحليل مسارات الطرق والسكك والمياه',
    });

    const masks = new CityMasks(options.masks);
    const assets: CityAssetChoice[] = [];
    for (const asset of registry.assets.values()) {
      if (!asset.def.placeable) continue;
      assets.push({
        id: asset.def.id,
        pool: asset.def.pool,
        natureKind: asset.def.natureKind,
        width: asset.width,
        depth: asset.depth,
        height: asset.height,
        collidable: asset.def.collidable,
        castShadow: asset.def.castShadow,
      });
    }

    report({
      fraction: 1,
      phase: 'placements',
      loaded: registry.loadedCount,
      total: registry.catalog.length,
      failed,
      deferred,
      message: 'توزيع المباني والمناطق حسب التضاريس',
    });

    const buildStart = now();
    const build = buildCity({
      masks,
      getHeightAt: options.getHeightAt,
      classifyBiome: options.classifyBiome,
      biomeStats: options.biomeStats,
      assets,
      seaLevel: options.seaLevel,
      worldHalf: options.worldHalf,
      seed: options.seed,
    });
    const buildMs = now() - buildStart;

    report({
      fraction: 1,
      phase: 'instancing',
      loaded: registry.loadedCount,
      total: registry.catalog.length,
      failed,
      deferred,
      message: 'تجميع المباني في دفعات InstancedMesh',
    });

    const streamer = new CityChunkStreamer(
      {
        graphicsWorld: host.scene,
        physicsWorld: host.physicsWorld ?? null,
        chunkManager: host.chunkManager ?? null,
        createStaticBox: host.createStaticBox,
        getPlayerPosition: host.getPlayerPosition,
      },
      registry,
      build,
      { physics: options.physics !== false }
    );
    streamer.buildBatches();
    host.registerUpdatable?.(streamer);

    report({
      fraction: 1,
      phase: 'done',
      loaded: registry.loadedCount,
      total: registry.catalog.length,
      failed,
      deferred,
      message: 'المدينة جاهزة',
    });

    return new CityDistricts(registry, streamer, build, host, loadMs, buildMs, failed, deferred);
  }

  public getStats(): CityDistrictStats {
    const streamStats: CityStreamerStats = this.streamer.getStats();
    return {
      assetsLoaded: this.registry.loadedCount,
      assetsFailed: this.failed,
      assetsDeferred: this.deferred,
      buildings: this.build.stats.buildings,
      natureProps: this.build.stats.natureProps,
      streetProps: this.build.stats.streetProps,
      batches: streamStats.batches,
      activeBatches: streamStats.activeBatches,
      publishedInstances: streamStats.publishedInstances,
      physicsBodies: streamStats.physicsBodies,
      byZone: this.build.stats.byZone,
      byPool: this.build.stats.byPool,
      buildMs: Math.round(this.buildMs),
      loadMs: Math.round(this.loadMs),
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.streamer.dispose();
    this.registry.dispose();
    this.host.scene.remove(this.streamer.root);
  }
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
