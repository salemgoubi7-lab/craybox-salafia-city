import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';

/**
 * Loads the unlinked `salemgoubi7-lab/craybox-assets` model repository and normalizes every GLB
 * into an instancing-friendly form (metric scale, ground-level pivot, one entry per mesh part).
 *
 * The repository is not a git submodule and is not mirrored into this project, so every model is
 * fetched from a public CDN. Both remotes publish the same immutable `models/` tree; the jsDelivr
 * edge is used first and raw.githubusercontent is the fallback.
 */

export const ASSET_REPO = 'salemgoubi7-lab/craybox-assets';
export const ASSET_BRANCH = 'main';
export const ASSET_CDN_BASE = `https://cdn.jsdelivr.net/gh/${ASSET_REPO}@${ASSET_BRANCH}/`;
export const ASSET_RAW_BASE = `https://raw.githubusercontent.com/${ASSET_REPO}/${ASSET_BRANCH}/`;

/** Placement pools. Buildings and props are drawn from these buckets by `CityBuilder`. */
export type AssetPool =
  | 'downtown_skyscraper'
  | 'midtown_commercial'
  | 'suburban_house'
  | 'industrial_port'
  | 'harbour_pier'
  | 'desert_cabin'
  | 'mountain_cabin'
  | 'villa'
  | 'nature_prop'
  | 'street_prop'
  | 'infrastructure';

export type NatureKind = 'tree' | 'palm' | 'shrub' | 'rock';

export interface CityAssetDef {
  /** Stable id used for tint seeds, diagnostics, and batching. */
  id: string;
  /** Path inside the assets repository, relative to its root. */
  file: string;
  pool: AssetPool;
  /** Drives metric normalization: match the model's height or its footprint. */
  normalize: 'height' | 'footprint';
  /** Target size in metres for the chosen normalization axis. */
  target: number;
  natureKind?: NatureKind;
  /** `infrastructure` kits are fetched (so nothing 404s) but never instanced. */
  placeable: boolean;
  castShadow: boolean;
  collidable: boolean;
}

type CatalogRow = [
  file: string,
  pool: AssetPool,
  normalize: 'height' | 'footprint',
  target: number,
  natureKind?: NatureKind,
  placeable?: boolean
];

/**
 * Every `.glb` in the assets repository, with its real-world target size.
 * Heights come from the repository manifest where it publishes `targetHeight`, and from the
 * measured glTF bounding boxes for the Kenney/Quaternius kits which ship in unit scale.
 */
const CATALOG_ROWS: CatalogRow[] = [
  // --- Downtown skyscrapers -------------------------------------------------
  ['models/kenney_commercial_building_skyscraper_a.glb', 'downtown_skyscraper', 'height', 72],
  ['models/kenney_commercial_building_skyscraper_b.glb', 'downtown_skyscraper', 'height', 118],
  ['models/kenney_commercial_building_skyscraper_c.glb', 'downtown_skyscraper', 'height', 96],
  ['models/kenney_commercial_building_skyscraper_d.glb', 'downtown_skyscraper', 'height', 148],
  ['models/kenney_commercial_building_skyscraper_e.glb', 'downtown_skyscraper', 'height', 88],
  ['models/building_commercial_05.glb', 'downtown_skyscraper', 'height', 22],
  ['models/large_building_by_kenney_h7jaq7bqmq.glb', 'downtown_skyscraper', 'height', 46],

  // --- Midtown commercial ---------------------------------------------------
  ['models/building_commercial_01.glb', 'midtown_commercial', 'height', 8.5],
  ['models/building_commercial_02.glb', 'midtown_commercial', 'height', 4.5],
  ['models/building_commercial_03.glb', 'midtown_commercial', 'height', 8.2],
  ['models/building_commercial_04.glb', 'midtown_commercial', 'height', 7.8],
  ['models/building_commercial_06.glb', 'midtown_commercial', 'height', 6],
  ['models/building_commercial_07.glb', 'midtown_commercial', 'height', 10.5],
  ['models/building_commercial_08.glb', 'midtown_commercial', 'height', 5.8],
  ['models/building_commercial_09.glb', 'midtown_commercial', 'height', 8.5],
  ['models/building_commercial_10.glb', 'midtown_commercial', 'height', 5.2],
  ['models/kenney_commercial_building_a.glb', 'midtown_commercial', 'height', 14],
  ['models/kenney_commercial_building_c.glb', 'midtown_commercial', 'height', 11],
  ['models/kenney_commercial_low_detail_building_a.glb', 'midtown_commercial', 'height', 18],
  ['models/kenney_commercial_low_detail_building_b.glb', 'midtown_commercial', 'height', 22],
  ['models/kenney_commercial_low_detail_building_wide_a.glb', 'midtown_commercial', 'height', 12],
  ['models/kenney_commercial_low_detail_building_wide_b.glb', 'midtown_commercial', 'height', 13],
  ['models/large_building_by_kenney_yko7f36qk2.glb', 'midtown_commercial', 'height', 26],

  // --- Suburban houses ------------------------------------------------------
  ['models/house_urban_01.glb', 'suburban_house', 'height', 8.5],
  ['models/house_urban_02.glb', 'suburban_house', 'height', 4.5],
  ['models/house_urban_03.glb', 'suburban_house', 'height', 9],
  ['models/house_urban_04.glb', 'suburban_house', 'height', 5.8],
  ['models/house_urban_05.glb', 'suburban_house', 'height', 6.8],
  ['models/house_urban_06.glb', 'suburban_house', 'height', 8.2],
  ['models/house_urban_07.glb', 'suburban_house', 'height', 8.4],
  ['models/house_urban_08.glb', 'suburban_house', 'height', 8],
  ['models/house_urban_09.glb', 'suburban_house', 'height', 8.8],
  ['models/house_urban_10.glb', 'suburban_house', 'height', 5.5],
  ['models/house_urban_11.glb', 'suburban_house', 'height', 9.5],
  ['models/house_urban_12.glb', 'suburban_house', 'height', 9.2],
  ['models/house_urban_13.glb', 'suburban_house', 'height', 4.8],
  ['models/house_urban_14.glb', 'suburban_house', 'height', 7.2],
  ['models/house_urban_15.glb', 'suburban_house', 'height', 8.5],

  // --- Hillside villas (shared by the sloped-hills and villa zones) --------
  ['models/house_sloped_01.glb', 'villa', 'height', 11.5],
  ['models/house_sloped_02.glb', 'villa', 'height', 12],
  ['models/house_sloped_03.glb', 'villa', 'height', 10],
  ['models/house_sloped_04.glb', 'villa', 'height', 9.5],
  ['models/house_sloped_05.glb', 'villa', 'height', 9.8],
  ['models/house_sloped_06.glb', 'villa', 'height', 12.5],
  ['models/house_sloped_07.glb', 'villa', 'height', 12.8],
  ['models/house_sloped_08.glb', 'villa', 'height', 11.5],
  ['models/house_sloped_09.glb', 'villa', 'height', 12.5],
  ['models/house_sloped_10.glb', 'villa', 'height', 7.8],
  ['models/house_sloped_11.glb', 'suburban_house', 'height', 4.5],
  ['models/house_sloped_12.glb', 'suburban_house', 'height', 5.5],

  // --- Desert, rural & mountain cabins -------------------------------------
  ['models/house_rural_01.glb', 'desert_cabin', 'height', 4.5],
  ['models/house_rural_03.glb', 'desert_cabin', 'height', 3.8],
  ['models/house_rural_04.glb', 'desert_cabin', 'height', 6.5],
  ['models/house_rural_05.glb', 'desert_cabin', 'height', 5.8],
  ['models/house_rural_07.glb', 'desert_cabin', 'height', 7.8],
  ['models/house_rural_02.glb', 'mountain_cabin', 'height', 5.5],
  ['models/house_rural_06.glb', 'mountain_cabin', 'height', 8.8],
  ['models/house_rural_08.glb', 'mountain_cabin', 'height', 9.5],

  // --- Industrial & port ----------------------------------------------------
  ['models/building_industrial_01.glb', 'industrial_port', 'height', 8.5],
  ['models/building_industrial_03.glb', 'industrial_port', 'height', 7.5],
  ['models/building_industrial_04.glb', 'industrial_port', 'height', 13.5],
  ['models/building_industrial_05.glb', 'industrial_port', 'height', 18],
  ['models/kenney_industrial_building_a.glb', 'industrial_port', 'height', 12],
  ['models/kenney_industrial_building_b.glb', 'industrial_port', 'height', 12],
  ['models/kenney_industrial_building_c.glb', 'industrial_port', 'height', 10],
  ['models/kenney_industrial_building_d.glb', 'industrial_port', 'height', 9],
  ['models/kenney_industrial_chimney_large.glb', 'industrial_port', 'height', 42],
  ['models/kenney_industrial_chimney_medium.glb', 'industrial_port', 'height', 26],
  ['models/kenney_industrial_water_tower.glb', 'industrial_port', 'height', 24],
  ['models/kenney_industrial_windmill_low.glb', 'industrial_port', 'height', 32],

  // --- Harbour & coastal piers ---------------------------------------------
  ['models/building_industrial_02.glb', 'harbour_pier', 'height', 12],
  ['models/kenney_industrial_detail_tank.glb', 'harbour_pier', 'height', 6],
  ['models/kenney_industrial_detail_tank_large.glb', 'harbour_pier', 'height', 9],
  ['models/kenney_industrial_shipping_container_a.glb', 'harbour_pier', 'height', 2.6],
  ['models/kenney_industrial_shipping_container_b.glb', 'harbour_pier', 'height', 2.6],
  ['models/kenney_industrial_shipping_container_c.glb', 'harbour_pier', 'height', 2.6],
  ['models/kenney_industrial_solar_panel_flat.glb', 'harbour_pier', 'footprint', 7],

  // --- Nature ---------------------------------------------------------------
  ['models/trees_by_quaternius_etfgnvsifv.glb', 'nature_prop', 'height', 8, 'tree'],
  ['models/palm_trees_by_quaternius_vyslw9dei6.glb', 'nature_prop', 'height', 7.5, 'palm'],
  ['models/pine_by_quaternius_79gmllnweb.glb', 'nature_prop', 'height', 11, 'tree'],
  ['models/kenney_nature_tree_pinedefaulta.glb', 'nature_prop', 'height', 9, 'tree'],
  ['models/kenney_nature_tree_pinetalla_detailed.glb', 'nature_prop', 'height', 12, 'tree'],
  ['models/kenney_nature_plant_bushlarge.glb', 'nature_prop', 'height', 1.1, 'shrub'],
  ['models/kenney_nature_cactus_short.glb', 'nature_prop', 'height', 2.2, 'shrub'],
  ['models/kenney_nature_cactus_tall.glb', 'nature_prop', 'height', 3.4, 'shrub'],
  ['models/kenney_nature_rock_largea.glb', 'nature_prop', 'footprint', 3, 'rock'],
  ['models/kenney_nature_rock_largeb.glb', 'nature_prop', 'footprint', 2.6, 'rock'],
  ['models/kenney_nature_rock_largec.glb', 'nature_prop', 'footprint', 2.8, 'rock'],
  ['models/kenney_nature_cliff_large_rock.glb', 'nature_prop', 'footprint', 12, 'rock'],
  ['models/kenney_nature_cliff_blockslope_rock.glb', 'nature_prop', 'footprint', 14, 'rock'],
  ['models/kenney_nature_cliff_cave_rock.glb', 'nature_prop', 'footprint', 16, 'rock'],

  // --- Street furniture -----------------------------------------------------
  ['models/street_light_by_quaternius_0lxf8dl1ju.glb', 'street_prop', 'height', 8.5],
  ['models/trafficlight_2.glb', 'street_prop', 'height', 4.6],
  ['models/trashcan_by_quaternius_xswahu252t.glb', 'street_prop', 'height', 1.1],
  ['models/trash_container_open_by_quaternius_ivvdnqxmaw.glb', 'street_prop', 'height', 2.4],
  ['models/dumpster_by_quaternius_pksbolkzsr.glb', 'street_prop', 'height', 1.8],
  ['models/kenney_roads_electricity_pole.glb', 'street_prop', 'height', 9],
  ['models/kenney_roads_sign_highway_detailed.glb', 'street_prop', 'height', 6],

  // --- Infrastructure kits: fetched for completeness, never instanced -------
  ['models/building3_big.glb', 'infrastructure', 'footprint', 400, undefined, false],
  ['models/modular_roads_pack.glb', 'infrastructure', 'footprint', 600, undefined, false],
  ['models/carve_suspension_bridge.glb', 'infrastructure', 'footprint', 36, undefined, false],
  ['models/kenney_roads_road_bridge.glb', 'infrastructure', 'footprint', 12, undefined, false],
  ['models/kenney_roads_road_roundabout.glb', 'infrastructure', 'footprint', 24, undefined, false],
  ['models/kenney_roads_road_side_exit.glb', 'infrastructure', 'footprint', 24, undefined, false],
  ['models/kenney_roads_road_slant_high.glb', 'infrastructure', 'footprint', 24, undefined, false],
  ['models/kenney_roads_road_split.glb', 'infrastructure', 'footprint', 24, undefined, false],
  ['models/kenney_roads_bridge_pillar.glb', 'infrastructure', 'footprint', 12, undefined, false],
  ['models/kenney_nature_ground_riverbend.glb', 'infrastructure', 'footprint', 60, undefined, false],
  ['models/kenney_nature_ground_rivercross.glb', 'infrastructure', 'footprint', 60, undefined, false],
  ['models/kenney_nature_ground_riversplit.glb', 'infrastructure', 'footprint', 60, undefined, false],
  ['models/kenney_nature_ground_riverstraight.glb', 'infrastructure', 'footprint', 60, undefined, false],
  ['models/kenney_nature_bridge_stone.glb', 'infrastructure', 'footprint', 12, undefined, false],
  ['models/kenney_nature_bridge_wood.glb', 'infrastructure', 'footprint', 12, undefined, false],
];

function slugify(file: string): string {
  return file
    .replace(/^models\//, '')
    .replace(/\.glb$/i, '')
    .replace(/[^a-z0-9]+/gi, '_');
}

export const CITY_ASSET_CATALOG: CityAssetDef[] = CATALOG_ROWS.map((row) => {
  const [file, pool, normalize, target] = row;
  const natureKind = row[4];
  const placeable = row[5] !== false;
  return {
    id: slugify(file),
    file,
    pool,
    normalize,
    target,
    natureKind,
    placeable,
    // Small props stay out of the shadow pass: the CSM map is the single biggest per-frame cost.
    castShadow: pool !== 'street_prop' && pool !== 'infrastructure' && natureKind !== 'shrub',
    collidable: placeable && pool !== 'infrastructure' && pool !== 'street_prop',
  };
});

/** Absolute URL of a catalog file on the primary CDN. */
export function resolveAssetUrl(file: string, base: string = ASSET_CDN_BASE): string {
  return new URL(file, base).href;
}

export function assetsForPool(pool: AssetPool, catalog: CityAssetDef[] = CITY_ASSET_CATALOG): CityAssetDef[] {
  return catalog.filter((asset) => asset.pool === pool && asset.placeable);
}

/* ------------------------------------------------------------------ GLB pre-processing */

const GLB_MAGIC = 0x46546c67;
const GLB_CHUNK_JSON = 0x4e4f534a;
const GLB_CHUNK_BIN = 0x004e4942;

interface GltfJson {
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  textures?: Array<{ source?: number; extensions?: Record<string, { source?: number }> }>;
  images?: Array<{ uri?: string; mimeType?: string; bufferView?: number }>;
  [key: string]: unknown;
}

/**
 * three r113 predates `EXT_texture_webp`, and this asset repository declares it as *required*: every
 * affected texture has no top-level `source`, so GLTFLoader would dereference `undefined` and reject
 * the whole model. Rewriting the JSON chunk in place lets the stock loader work unmodified.
 *
 * The same pass resolves the repository's relative `../textures/*.webp` image URIs against the model
 * URL, because the loader concatenates `path + uri` without normalizing `..` segments.
 */
export function patchGlbJsonBuffer(buffer: ArrayBuffer, modelUrl: string = ASSET_CDN_BASE): ArrayBuffer {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) return buffer;

  const jsonLength = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== GLB_CHUNK_JSON) return buffer;

  const jsonBytes = new Uint8Array(buffer, 20, jsonLength);
  const text = new TextDecoder('utf-8').decode(jsonBytes).replace(/\u0000+$/g, '').trim();

  let json: GltfJson;
  try {
    json = JSON.parse(text) as GltfJson;
  } catch {
    return buffer;
  }

  let mutated = false;

  for (const texture of json.textures ?? []) {
    const webp = texture.extensions?.EXT_texture_webp;
    if (webp && typeof webp.source === 'number') {
      texture.source = webp.source;
      delete texture.extensions?.EXT_texture_webp;
      if (texture.extensions && Object.keys(texture.extensions).length === 0) delete texture.extensions;
      mutated = true;
    }
  }

  if (json.images) {
    for (const image of json.images) {
      if (typeof image.uri === 'string' && !/^(https?:|data:|blob:)/i.test(image.uri)) {
        image.uri = new URL(image.uri, modelUrl).href;
        mutated = true;
      }
    }
  }

  for (const key of ['extensionsUsed', 'extensionsRequired'] as const) {
    const list = json[key];
    if (!list) continue;
    const next = list.filter((name) => name !== 'EXT_texture_webp');
    if (next.length !== list.length) {
      json[key] = next;
      mutated = true;
    }
  }

  if (!mutated) return buffer;

  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const paddedLength = Math.ceil(encoded.byteLength / 4) * 4;
  const rest = new Uint8Array(buffer, 20 + jsonLength);
  const total = 12 + 8 + paddedLength + rest.byteLength;
  const out = new Uint8Array(total);
  const outView = new DataView(out.buffer);

  outView.setUint32(0, GLB_MAGIC, true);
  outView.setUint32(4, 2, true);
  outView.setUint32(8, total, true);
  outView.setUint32(12, paddedLength, true);
  outView.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(encoded, 20);
  for (let i = 20 + encoded.byteLength; i < 20 + paddedLength; i += 1) out[i] = 0x20;
  out.set(rest, 20 + paddedLength);
  return out.buffer;
}

/* ------------------------------------------------------------------ normalization */

export interface Normalization {
  /** Uniform scale applied to the model. */
  scale: number;
  /** Translation (metres, already scaled) that puts the footprint centre on X/Z and the base at y = 0. */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  /** Resulting metric size. */
  width: number;
  height: number;
  depth: number;
}

/**
 * Strict metric normalization: fit the requested axis to the target size, centre the footprint on
 * the origin, and drop the base onto the ground plane. Pure so the placement tests can assert it.
 */
export function computeNormalization(
  min: { x: number; y: number; z: number },
  max: { x: number; y: number; z: number },
  mode: 'height' | 'footprint',
  target: number
): Normalization {
  const width = Math.max(0, max.x - min.x);
  const height = Math.max(0, max.y - min.y);
  const depth = Math.max(0, max.z - min.z);
  const axis = mode === 'height' ? height : Math.max(width, depth);
  const scale = axis > 1e-4 && target > 0 ? target / axis : 1;
  const centerX = (min.x + max.x) / 2;
  const centerZ = (min.z + max.z) / 2;
  return {
    scale,
    offsetX: -centerX * scale,
    offsetY: -min.y * scale,
    offsetZ: -centerZ * scale,
    width: width * scale,
    height: height * scale,
    depth: depth * scale,
  };
}

export interface LoadedAssetPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /**
   * Maps geometry space to normalized model space. Instances multiply it by the placement matrix,
   * so geometry itself is never cloned and stays shared between every batch that uses it.
   */
  localMatrix: THREE.Matrix4;
}

export interface LoadedCityAsset {
  def: CityAssetDef;
  parts: LoadedAssetPart[];
  width: number;
  height: number;
  depth: number;
  triangleCount: number;
  url: string;
}

export interface AssetLoadError {
  id: string;
  url: string;
  message: string;
}

export interface AssetLoadProgress {
  loaded: number;
  total: number;
  failed: number;
  deferred: number;
  id: string;
  elapsedMs: number;
}

export interface AssetRegistryOptions {
  baseUrl?: string;
  fallbackBaseUrl?: string;
  csm?: { setupMaterial?: (material: THREE.Material) => void } | null;
  catalog?: CityAssetDef[];
  onProgress?: (progress: AssetLoadProgress) => void;
  /** Injected for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

export interface LoadAllOptions {
  concurrency?: number;
  /** Stop launching new downloads after this many milliseconds and report the rest as deferred. */
  deadlineMs?: number;
  /** Only load these ids (used by tests and prefetch). */
  ids?: string[];
}

/** The spec asks for 12 concurrent GLB loads. */
export const DEFAULT_LOAD_CONCURRENCY = 12;

export class AssetRegistry {
  public readonly baseUrl: string;
  public readonly fallbackBaseUrl: string;
  public readonly catalog: CityAssetDef[];
  public readonly assets: Map<string, LoadedCityAsset> = new Map();
  public readonly errors: AssetLoadError[] = [];
  public onProgress?: (progress: AssetLoadProgress) => void;

  private readonly csm: { setupMaterial?: (material: THREE.Material) => void } | null;
  private readonly fetchImpl: typeof fetch;
  private readonly bufferCache: Map<string, Promise<ArrayBuffer>> = new Map();
  private readonly textureCache: Map<string, THREE.Texture> = new Map();
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private loader: GLTFLoader | null = null;
  private disposed = false;
  private startedAt = 0;

  constructor(options: AssetRegistryOptions = {}) {
    this.baseUrl = options.baseUrl ?? ASSET_CDN_BASE;
    this.fallbackBaseUrl = options.fallbackBaseUrl ?? ASSET_RAW_BASE;
    this.catalog = options.catalog ?? CITY_ASSET_CATALOG;
    this.csm = options.csm ?? null;
    this.onProgress = options.onProgress;
    this.fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : (undefined as unknown as typeof fetch));
  }

  public get placeableCatalog(): CityAssetDef[] {
    return this.catalog.filter((asset) => asset.placeable);
  }

  public get loadedCount(): number {
    return this.assets.size;
  }

  public get(id: string): LoadedCityAsset | undefined {
    return this.assets.get(id);
  }

  public byPool(pool: AssetPool): LoadedCityAsset[] {
    return this.catalog
      .filter((def) => def.pool === pool && def.placeable)
      .map((def) => this.assets.get(def.id))
      .filter((asset): asset is LoadedCityAsset => asset !== undefined);
  }

  /** Downloads the raw GLB bytes ahead of parsing so downloads overlap with the map analysis. */
  public prefetch(ids?: string[]): void {
    if (this.disposed || !this.fetchImpl) return;
    const targets = ids ? this.catalog.filter((def) => ids.includes(def.id)) : this.catalog;
    for (const def of targets) {
      this.fetchBuffer(def).catch(() => undefined);
    }
  }

  public async loadAll(options: LoadAllOptions = {}): Promise<{ loaded: number; failed: number; deferred: number }> {
    const concurrency = Math.max(1, options.concurrency ?? DEFAULT_LOAD_CONCURRENCY);
    const deadline = options.deadlineMs ?? Number.POSITIVE_INFINITY;
    const queue = options.ids
      ? this.catalog.filter((def) => options.ids!.includes(def.id))
      : this.catalog.slice();
    // Heavy world kits load last so a slow network can defer them without losing city density.
    queue.sort((a, b) => Number(a.placeable === false) - Number(b.placeable === false));

    this.startedAt = now();
    let cursor = 0;
    let loaded = 0;
    let failed = 0;
    let deferred = 0;
    let completed = 0;

    const report = (id: string): void => {
      this.onProgress?.({
        loaded,
        total: queue.length,
        failed,
        deferred,
        id,
        elapsedMs: now() - this.startedAt,
      });
    };

    const worker = async (): Promise<void> => {
      while (true) {
        if (this.disposed) return;
        const index = cursor;
        cursor += 1;
        if (index >= queue.length) return;
        const def = queue[index];
        if (now() - this.startedAt > deadline) {
          deferred += 1;
          completed += 1;
          report(def.id);
          continue;
        }
        try {
          await this.loadAsset(def);
          loaded += 1;
        } catch (error) {
          failed += 1;
          this.errors.push({
            id: def.id,
            url: resolveAssetUrl(def.file, this.baseUrl),
            message: error instanceof Error ? error.message : String(error),
          });
        }
        completed += 1;
        report(def.id);
        if (completed === queue.length) return;
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    return { loaded, failed, deferred };
  }

  public async loadAsset(def: CityAssetDef): Promise<LoadedCityAsset> {
    const existing = this.assets.get(def.id);
    if (existing) return existing;

    const buffer = await this.fetchBuffer(def);
    const modelUrl = resolveAssetUrl(def.file, this.baseUrl);
    const patched = patchGlbJsonBuffer(buffer, modelUrl);
    const gltf = await this.parseGlb(patched, resolveAssetUrl('models/', this.baseUrl));
    const asset = this.normalizeAsset(def, gltf);
    this.assets.set(def.id, asset);
    return asset;
  }

  private fetchBuffer(def: CityAssetDef): Promise<ArrayBuffer> {
    const cached = this.bufferCache.get(def.id);
    if (cached) return cached;

    const request = (async (): Promise<ArrayBuffer> => {
      const primary = resolveAssetUrl(def.file, this.baseUrl);
      const fallback = resolveAssetUrl(def.file, this.fallbackBaseUrl);
      let lastError: Error | null = null;
      for (const url of [primary, fallback]) {
        try {
          const response = await this.fetchImpl(url, { cache: 'force-cache' } as RequestInit);
          if (!response.ok) {
            lastError = new Error(`HTTP ${response.status} for ${url}`);
            continue;
          }
          return await response.arrayBuffer();
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
        }
      }
      throw lastError ?? new Error(`Unable to fetch ${def.file}`);
    })();

    this.bufferCache.set(def.id, request);
    return request;
  }

  private parseGlb(buffer: ArrayBuffer, baseUrl: string): Promise<any> {
    if (!this.loader) {
      this.loader = new GLTFLoader();
      const manager = this.loader.manager;
      // Reuse decoded textures across models: many kits share the same atlas.
      manager.addHandler(/\.webp(\?.*)?$/i, {
        load: (url: string, onLoad: (texture: THREE.Texture) => void, _onProgress: unknown, onError: (e: unknown) => void) => {
          const cached = this.textureCache.get(url);
          if (cached) {
            onLoad(cached);
            return;
          }
          const image = new Image();
          image.crossOrigin = 'anonymous';
          image.onload = () => {
            const texture = new THREE.Texture(image);
            texture.flipY = false;
            texture.encoding = THREE.sRGBEncoding;
            texture.needsUpdate = true;
            this.textureCache.set(url, texture);
            this.ownedTextures.push(texture);
            onLoad(texture);
          };
          image.onerror = (event) => onError(event);
          image.src = url;
        },
      } as unknown as THREE.Loader);
    }
    return new Promise((resolve, reject) => {
      this.loader!.parse(buffer, baseUrl, resolve, reject);
    });
  }

  private normalizeAsset(def: CityAssetDef, gltf: any): LoadedCityAsset {
    const root: THREE.Object3D = gltf.scene ?? gltf.scenes?.[0];
    if (!root) throw new Error(`GLB ${def.file} has no scene`);

    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) throw new Error(`GLB ${def.file} has no geometry`);
    const size = box.getSize(new THREE.Vector3());
    const norm = computeNormalization(box.min, box.max, def.normalize, def.target);

    const meshes: THREE.Mesh[] = [];
    root.traverse((child: any) => {
      if (child.isMesh && child.geometry) meshes.push(child as THREE.Mesh);
    });

    const scaleMatrix = new THREE.Matrix4().makeScale(norm.scale, norm.scale, norm.scale);
    const parts: LoadedAssetPart[] = [];
    let triangles = 0;

    for (const mesh of meshes) {
      const geometry = mesh.geometry as THREE.BufferGeometry;
      geometry.computeBoundingBox();
      const geometryBox = geometry.boundingBox;
      const instanceMatrix = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, scaleMatrix);

      // Re-pivot every part on its own footprint so multi-object packs (palms, mixed trees) place
      // each variant exactly where the builder asks instead of inheriting the pack's offset.
      const partBox = geometryBox
        ? geometryBox.clone().applyMatrix4(instanceMatrix)
        : new THREE.Box3().setFromObject(mesh);
      const pivot = new THREE.Matrix4().makeTranslation(
        -((partBox.min.x + partBox.max.x) / 2),
        -partBox.min.y,
        -((partBox.min.z + partBox.max.z) / 2)
      );
      const localMatrix = new THREE.Matrix4().multiplyMatrices(pivot, instanceMatrix);

      const sourceMaterial = Array.isArray(mesh.material) ? (mesh.material[0] as THREE.Material) : (mesh.material as THREE.Material);
      const material = sourceMaterial.clone();
      material.side = THREE.FrontSide;
      this.csm?.setupMaterial?.(material);
      this.ownedMaterials.push(material);
      this.ownedGeometries.push(geometry);

      const position = geometry.getAttribute('position');
      triangles += (geometry.index ? geometry.index.count : position ? position.count : 0) / 3;
      parts.push({ geometry, material, localMatrix });
    }

    if (parts.length === 0) throw new Error(`GLB ${def.file} contains no meshes`);

    return {
      def,
      parts,
      width: norm.width,
      height: norm.height,
      depth: norm.depth,
      triangleCount: Math.round(triangles),
      url: resolveAssetUrl(def.file, this.baseUrl),
    };
  }

  /**
   * Releases the GPU resources this registry created. Geometries are de-duplicated first so the
   * shared buffers referenced by several batches are only disposed once.
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const geometries = new Set(this.ownedGeometries);
    for (const geometry of geometries) {
      try {
        geometry.dispose();
      } catch {
        /* already released */
      }
    }
    for (const material of this.ownedMaterials) {
      try {
        material.dispose();
      } catch {
        /* already released */
      }
    }
    for (const texture of this.ownedTextures) {
      try {
        texture.dispose();
      } catch {
        /* already released */
      }
    }
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
    this.ownedTextures.length = 0;
    this.textureCache.clear();
    this.bufferCache.clear();
    this.assets.clear();
  }
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}
