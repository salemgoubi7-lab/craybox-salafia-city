import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSET_CDN_BASE,
  ASSET_RAW_BASE,
  AssetRegistry,
  CITY_ASSET_CATALOG,
  CityAssetDef,
  assetsForPool,
  computeNormalization,
  patchGlbJsonBuffer,
  resolveAssetUrl,
} from './AssetRegistry';

/**
 * Every `.glb` published by `salemgoubi7-lab/craybox-assets` (branch main). The catalog must cover
 * the repository exactly: a missing entry means a model nobody can place, a stale entry means a 404.
 */
const REPOSITORY_FILES = [
  'building3_big.glb',
  'building_commercial_01.glb',
  'building_commercial_02.glb',
  'building_commercial_03.glb',
  'building_commercial_04.glb',
  'building_commercial_05.glb',
  'building_commercial_06.glb',
  'building_commercial_07.glb',
  'building_commercial_08.glb',
  'building_commercial_09.glb',
  'building_commercial_10.glb',
  'building_industrial_01.glb',
  'building_industrial_02.glb',
  'building_industrial_03.glb',
  'building_industrial_04.glb',
  'building_industrial_05.glb',
  'carve_suspension_bridge.glb',
  'dumpster_by_quaternius_pksbolkzsr.glb',
  'house_rural_01.glb',
  'house_rural_02.glb',
  'house_rural_03.glb',
  'house_rural_04.glb',
  'house_rural_05.glb',
  'house_rural_06.glb',
  'house_rural_07.glb',
  'house_rural_08.glb',
  'house_sloped_01.glb',
  'house_sloped_02.glb',
  'house_sloped_03.glb',
  'house_sloped_04.glb',
  'house_sloped_05.glb',
  'house_sloped_06.glb',
  'house_sloped_07.glb',
  'house_sloped_08.glb',
  'house_sloped_09.glb',
  'house_sloped_10.glb',
  'house_sloped_11.glb',
  'house_sloped_12.glb',
  'house_urban_01.glb',
  'house_urban_02.glb',
  'house_urban_03.glb',
  'house_urban_04.glb',
  'house_urban_05.glb',
  'house_urban_06.glb',
  'house_urban_07.glb',
  'house_urban_08.glb',
  'house_urban_09.glb',
  'house_urban_10.glb',
  'house_urban_11.glb',
  'house_urban_12.glb',
  'house_urban_13.glb',
  'house_urban_14.glb',
  'house_urban_15.glb',
  'kenney_commercial_building_a.glb',
  'kenney_commercial_building_c.glb',
  'kenney_commercial_building_skyscraper_a.glb',
  'kenney_commercial_building_skyscraper_b.glb',
  'kenney_commercial_building_skyscraper_c.glb',
  'kenney_commercial_building_skyscraper_d.glb',
  'kenney_commercial_building_skyscraper_e.glb',
  'kenney_commercial_low_detail_building_a.glb',
  'kenney_commercial_low_detail_building_b.glb',
  'kenney_commercial_low_detail_building_wide_a.glb',
  'kenney_commercial_low_detail_building_wide_b.glb',
  'kenney_industrial_building_a.glb',
  'kenney_industrial_building_b.glb',
  'kenney_industrial_building_c.glb',
  'kenney_industrial_building_d.glb',
  'kenney_industrial_chimney_large.glb',
  'kenney_industrial_chimney_medium.glb',
  'kenney_industrial_detail_tank.glb',
  'kenney_industrial_detail_tank_large.glb',
  'kenney_industrial_shipping_container_a.glb',
  'kenney_industrial_shipping_container_b.glb',
  'kenney_industrial_shipping_container_c.glb',
  'kenney_industrial_solar_panel_flat.glb',
  'kenney_industrial_water_tower.glb',
  'kenney_industrial_windmill_low.glb',
  'kenney_nature_bridge_stone.glb',
  'kenney_nature_bridge_wood.glb',
  'kenney_nature_cactus_short.glb',
  'kenney_nature_cactus_tall.glb',
  'kenney_nature_cliff_blockslope_rock.glb',
  'kenney_nature_cliff_cave_rock.glb',
  'kenney_nature_cliff_large_rock.glb',
  'kenney_nature_ground_riverbend.glb',
  'kenney_nature_ground_rivercross.glb',
  'kenney_nature_ground_riversplit.glb',
  'kenney_nature_ground_riverstraight.glb',
  'kenney_nature_plant_bushlarge.glb',
  'kenney_nature_rock_largea.glb',
  'kenney_nature_rock_largeb.glb',
  'kenney_nature_rock_largec.glb',
  'kenney_nature_tree_pinedefaulta.glb',
  'kenney_nature_tree_pinetalla_detailed.glb',
  'kenney_roads_bridge_pillar.glb',
  'kenney_roads_electricity_pole.glb',
  'kenney_roads_road_bridge.glb',
  'kenney_roads_road_roundabout.glb',
  'kenney_roads_road_side_exit.glb',
  'kenney_roads_road_slant_high.glb',
  'kenney_roads_road_split.glb',
  'kenney_roads_sign_highway_detailed.glb',
  'large_building_by_kenney_h7jaq7bqmq.glb',
  'large_building_by_kenney_yko7f36qk2.glb',
  'modular_roads_pack.glb',
  'palm_trees_by_quaternius_vyslw9dei6.glb',
  'pine_by_quaternius_79gmllnweb.glb',
  'street_light_by_quaternius_0lxf8dl1ju.glb',
  'trafficlight_2.glb',
  'trash_container_open_by_quaternius_ivvdnqxmaw.glb',
  'trashcan_by_quaternius_xswahu252t.glb',
  'trees_by_quaternius_etfgnvsifv.glb',
];

test('catalog covers every model in the external assets repository', () => {
  const catalogFiles = CITY_ASSET_CATALOG.map((asset) => asset.file.replace(/^models\//, '')).sort();
  assert.equal(catalogFiles.length, REPOSITORY_FILES.length, 'catalog size drifted from the repository');
  assert.deepEqual(catalogFiles, REPOSITORY_FILES);
  assert.equal(REPOSITORY_FILES.length, 113);
});

test('catalog ids and files are unique', () => {
  const ids = new Set(CITY_ASSET_CATALOG.map((asset) => asset.id));
  const files = new Set(CITY_ASSET_CATALOG.map((asset) => asset.file));
  assert.equal(ids.size, CITY_ASSET_CATALOG.length, 'duplicate ids would collide in the asset map');
  assert.equal(files.size, CITY_ASSET_CATALOG.length, 'a file is listed in two pools');
});

test('every catalog entry is metric and self-consistent', () => {
  for (const asset of CITY_ASSET_CATALOG) {
    assert.ok(asset.file.startsWith('models/') && asset.file.endsWith('.glb'), asset.file);
    assert.ok(asset.target > 0, `${asset.id} has no target size`);
    assert.ok(['height', 'footprint'].includes(asset.normalize));
    if (asset.pool === 'infrastructure') {
      assert.equal(asset.placeable, false, `${asset.id} is a kit and must not be placed`);
      assert.equal(asset.collidable, false);
    }
    if (asset.pool === 'nature_prop') assert.ok(asset.natureKind, `${asset.id} needs a nature kind`);
    if (asset.natureKind === 'shrub') assert.equal(asset.castShadow, false);
  }
});

test('the placement pools cover the requested districts', () => {
  for (const pool of ['downtown_skyscraper', 'midtown_commercial', 'suburban_house', 'industrial_port', 'harbour_pier', 'desert_cabin', 'mountain_cabin', 'villa', 'nature_prop', 'street_prop'] as const) {
    assert.ok(assetsForPool(pool).length > 0, `pool ${pool} is empty`);
  }
  for (const kind of ['tree', 'palm', 'shrub', 'rock'] as const) {
    assert.ok(
      assetsForPool('nature_prop').some((asset) => asset.natureKind === kind),
      `no nature prop of kind ${kind}`
    );
  }
  // Height hierarchy: skyscrapers must actually be tall and houses must not be.
  const tallest = Math.max(...assetsForPool('downtown_skyscraper').map((a) => a.target));
  const tallestHouse = Math.max(...assetsForPool('suburban_house').map((a) => a.target));
  assert.ok(tallest >= 100, `skyscrapers only reach ${tallest} m`);
  assert.ok(tallestHouse < 15, `suburban houses reach ${tallestHouse} m`);
});

test('resolveAssetUrl points at the public CDN, never at the local origin', () => {
  const url = resolveAssetUrl('models/house_urban_01.glb');
  assert.equal(url, `${ASSET_CDN_BASE}models/house_urban_01.glb`);
  assert.ok(url.startsWith('https://cdn.jsdelivr.net/gh/salemgoubi7-lab/craybox-assets@main/'));
  assert.ok(ASSET_RAW_BASE.startsWith('https://raw.githubusercontent.com/salemgoubi7-lab/craybox-assets/main/'));
  // Absolute inputs survive untouched so tests and mirrors can override the base.
  assert.equal(resolveAssetUrl('https://example.com/a.glb'), 'https://example.com/a.glb');
});

test('computeNormalization fits the requested axis and drops the base to y = 0', () => {
  const box = { min: { x: -2, y: 1, z: -3 }, max: { x: 2, y: 5, z: 3 } };
  const height = computeNormalization(box.min, box.max, 'height', 12);
  assert.equal(height.scale, 3);
  assert.equal(height.height, 12);
  assert.equal(height.width, 12);
  assert.equal(height.depth, 18);
  assert.equal(height.offsetY, -3);
  assert.ok(Math.abs(height.offsetX) < 1e-9);
  assert.ok(Math.abs(height.offsetZ + 0) < 1e-9);

  const footprint = computeNormalization(box.min, box.max, 'footprint', 9);
  assert.equal(footprint.scale, 1.5);
  assert.equal(footprint.depth, 9);
  assert.equal(footprint.height, 6);
  assert.equal(footprint.offsetY, -1.5);

  // Degenerate geometry must not divide by zero.
  const flat = computeNormalization({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 'height', 10);
  assert.equal(flat.scale, 1);
});

/* ------------------------------------------------------------------ GLB patching */

function buildGlb(json: unknown, bin: Uint8Array): ArrayBuffer {
  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = Math.ceil(encoded.length / 4) * 4;
  const binPadded = Math.ceil(bin.length / 4) * 4;
  const total = 12 + 8 + jsonPadded + 8 + binPadded;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPadded, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(encoded, 20);
  for (let i = 20 + encoded.length; i < 20 + jsonPadded; i += 1) out[i] = 0x20;
  const binStart = 20 + jsonPadded;
  view.setUint32(binStart, binPadded, true);
  view.setUint32(binStart + 4, 0x004e4942, true);
  out.set(bin, binStart + 8);
  return out.buffer;
}

function readGlbJson(buffer: ArrayBuffer): { json: any; binLength: number } {
  const view = new DataView(buffer);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binStart = 20 + jsonLength;
  const binLength = view.getUint32(binStart, true);
  return { json, binLength };
}

const WEBP_GLTF = {
  asset: { version: '2.0' },
  extensionsUsed: ['EXT_texture_webp', 'KHR_texture_transform'],
  extensionsRequired: ['EXT_texture_webp'],
  images: [
    { mimeType: 'image/webp', uri: '../textures/diffuse.webp' },
    { mimeType: 'image/webp', uri: '../textures/orm.webp' },
  ],
  textures: [
    { sampler: 0, extensions: { EXT_texture_webp: { source: 0 } } },
    { sampler: 0, extensions: { EXT_texture_webp: { source: 1 } } },
  ],
};

test('patchGlbJsonBuffer resolves EXT_texture_webp and absolute texture URLs', () => {
  const bin = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const patched = patchGlbJsonBuffer(buildGlb(WEBP_GLTF, bin), `${ASSET_CDN_BASE}models/building.glb`);
  const { json, binLength } = readGlbJson(patched);

  assert.equal(json.extensionsRequired.includes('EXT_texture_webp'), false);
  assert.equal(json.extensionsUsed.includes('EXT_texture_webp'), false);
  assert.equal(json.extensionsUsed.includes('KHR_texture_transform'), true, 'other extensions must survive');
  assert.equal(json.textures[0].source, 0);
  assert.equal(json.textures[1].source, 1);
  assert.equal(json.textures[0].extensions, undefined);
  assert.equal(json.images[0].uri, `${ASSET_CDN_BASE}textures/diffuse.webp`);
  assert.equal(json.images[1].uri, `${ASSET_CDN_BASE}textures/orm.webp`);
  // The binary chunk is preserved and the header still describes the whole file.
  assert.equal(binLength, 8);
  const view = new DataView(patched);
  assert.equal(view.getUint32(8, true), patched.byteLength);
});

test('patchGlbJsonBuffer leaves already-valid models untouched', () => {
  const gltf = {
    asset: { version: '2.0' },
    images: [{ mimeType: 'image/png', uri: 'https://example.com/a.png' }],
    textures: [{ source: 0 }],
  };
  const original = buildGlb(gltf, new Uint8Array([0, 0, 0, 0]));
  const patched = patchGlbJsonBuffer(original);
  assert.equal(patched.byteLength, original.byteLength);
  assert.deepEqual(new Uint8Array(patched), new Uint8Array(original));
});

test('patchGlbJsonBuffer ignores non-GLB input', () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(patchGlbJsonBuffer(bytes.buffer).byteLength, 20);
});

/* ------------------------------------------------------------------ loading */

/** Minimal single-triangle GLB, 2 m tall, used to exercise the real GLTFLoader parse path. */
function triangleGlb(): ArrayBuffer {
  const positions = new Float32Array([-1, 0, -1, 1, 0, -1, 0, 2, 1]);
  const bin = new Uint8Array(positions.buffer);
  return buildGlb(
    {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      scene: 0,
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [-1, 0, -1],
          max: [1, 2, 1],
        },
      ],
      bufferViews: [{ buffer: 0, byteLength: bin.length }],
      buffers: [{ byteLength: bin.length }],
    },
    bin
  );
}

function fetchStub(handler: (url: string) => { ok: boolean; status?: number; body?: ArrayBuffer }): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    const result = handler(url);
    return {
      ok: result.ok,
      status: result.status ?? (result.ok ? 200 : 404),
      arrayBuffer: async () => result.body ?? new ArrayBuffer(0),
    };
  }) as unknown as typeof fetch;
}

function oneAsset(file: string, target = 10): CityAssetDef {
  return {
    id: 'test_asset',
    file,
    pool: 'suburban_house',
    normalize: 'height',
    target,
    placeable: true,
    castShadow: true,
    collidable: true,
  };
}

test('loadAsset normalizes a real GLB to its target height and ground pivot', async () => {
  const body = triangleGlb();
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/triangle.glb', 10)],
    fetchImpl: fetchStub(() => ({ ok: true, body })),
  });
  const asset = await registry.loadAsset(registry.catalog[0]);
  assert.equal(asset.parts.length, 1);
  assert.ok(Math.abs(asset.height - 10) < 1e-3, `height ${asset.height}`);
  assert.ok(Math.abs(asset.width - 10) < 1e-3, `width ${asset.width}`);
  const translation = new (await import('three')).Vector3();
  asset.parts[0].localMatrix.decompose(translation, new (await import('three')).Quaternion(), new (await import('three')).Vector3());
  assert.ok(Math.abs(translation.y) < 1e-6, `pivot must sit on the ground, got y=${translation.y}`);
  assert.ok(Math.abs(translation.x) < 1e-6 && Math.abs(translation.z) < 1e-6, 'footprint must be centred');
  registry.dispose();
});

test('loadAll retries the raw mirror before reporting a failure', async () => {
  const body = triangleGlb();
  const seen: string[] = [];
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/triangle.glb', 10)],
    fetchImpl: fetchStub((url) => {
      seen.push(url);
      if (url.startsWith(ASSET_CDN_BASE)) return { ok: false, status: 403 };
      return { ok: true, body };
    }),
  });
  const result = await registry.loadAll();
  assert.deepEqual(result, { loaded: 1, failed: 0, deferred: 0 });
  assert.equal(seen.length, 2, 'the CDN is tried first and raw.githubusercontent is the fallback');
  assert.ok(seen[1].startsWith(ASSET_RAW_BASE));
  registry.dispose();
});

test('loadAll reports failures without throwing', async () => {
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/missing.glb')],
    fetchImpl: fetchStub(() => ({ ok: false, status: 404 })),
  });
  const result = await registry.loadAll();
  assert.equal(result.loaded, 0);
  assert.equal(result.failed, 1);
  assert.equal(registry.errors.length, 1);
  assert.match(registry.errors[0].message, /HTTP 404/);
  registry.dispose();
});

test('loadAll honours the deadline and reports deferred models', async () => {
  const body = triangleGlb();
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/a.glb'), { ...oneAsset('models/b.glb'), id: 'test_b' }],
    fetchImpl: fetchStub(() => ({ ok: true, body })),
  });
  const result = await registry.loadAll({ deadlineMs: -1 });
  assert.equal(result.loaded, 0);
  assert.equal(result.deferred, 2);
  registry.dispose();
});

test('onProgress reports every completed model', async () => {
  const body = triangleGlb();
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/a.glb'), { ...oneAsset('models/b.glb'), id: 'test_b' }],
    fetchImpl: fetchStub(() => ({ ok: true, body })),
  });
  const seen: number[] = [];
  registry.onProgress = (progress) => seen.push(progress.loaded);
  await registry.loadAll({ concurrency: 12 });
  assert.equal(seen.length, 2);
  assert.equal(seen[seen.length - 1], 2);
  assert.equal(registry.loadedCount, 2);
  registry.dispose();
});

test('dispose releases the loaded assets and empties the maps', async () => {
  const body = triangleGlb();
  const registry = new AssetRegistry({
    catalog: [oneAsset('models/a.glb')],
    fetchImpl: fetchStub(() => ({ ok: true, body })),
  });
  await registry.loadAll();
  assert.equal(registry.loadedCount, 1);
  registry.dispose();
  assert.equal(registry.loadedCount, 0);
  assert.equal(registry.get('test_asset'), undefined);
});
