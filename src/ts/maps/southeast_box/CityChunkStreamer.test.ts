import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CityAssetDef, AssetRegistry, LoadedCityAsset } from './AssetRegistry';
import { CityBuildResult, CityPlacement } from './CityBuilder';
import { CityChunkStreamer, CITY_TINT_ATTRIBUTE, composeYawMatrix, publishBatch } from './CityChunkStreamer';
import { MATRIX_STRIDE, TINT_STRIDE, isVisibleTint, writeInstanceTint } from './CityInstances';

function def(id: string): CityAssetDef {
  return {
    id,
    file: `models/${id}.glb`,
    pool: 'suburban_house',
    normalize: 'height',
    target: 8,
    placeable: true,
    castShadow: true,
    collidable: true,
  };
}

function fakeAsset(id: string): LoadedCityAsset {
  return {
    def: def(id),
    parts: [
      {
        geometry: new THREE.BoxBufferGeometry(1, 1, 1),
        material: new THREE.MeshStandardMaterial(),
        localMatrix: new THREE.Matrix4(),
      },
    ],
    width: 10,
    height: 8,
    depth: 10,
    triangleCount: 12,
    url: `https://example.com/${id}.glb`,
  };
}

function placement(assetId: string, x: number, z: number, tint = { r: 1, g: 1, b: 1 }): CityPlacement {
  return {
    assetId,
    zone: 'suburbs',
    pool: 'suburban_house',
    x,
    y: 20,
    z,
    yaw: 0,
    scale: 1,
    tint,
    width: 10,
    depth: 10,
    height: 8,
    collidable: true,
    castShadow: true,
    isNature: false,
  };
}

function fakeRegistry(assets: LoadedCityAsset[]): AssetRegistry {
  const map = new Map(assets.map((asset) => [asset.def.id, asset]));
  return { get: (id: string) => map.get(id) } as unknown as AssetRegistry;
}

function fakeBuild(buildings: CityPlacement[], nature: CityPlacement[] = [], streetProps: CityPlacement[] = []): CityBuildResult {
  return {
    buildings,
    nature,
    streetProps,
    stats: {
      buildings: buildings.length,
      natureProps: nature.length,
      streetProps: streetProps.length,
      byZone: {},
      byPool: {},
      rejectedOnRoad: 0,
      rejectedInWater: 0,
      rejectedOffTerrain: 0,
    },
  };
}

test('composeYawMatrix builds a Y-rotation with uniform scale and translation', () => {
  const out = new Float32Array(MATRIX_STRIDE);
  composeYawMatrix(out, 0, 5, 6, 7, Math.PI / 2, 2);
  assert.ok(Math.abs(out[12] - 5) < 1e-6);
  assert.ok(Math.abs(out[13] - 6) < 1e-6);
  assert.ok(Math.abs(out[14] - 7) < 1e-6);
  const matrix = new THREE.Matrix4().fromArray(Array.from(out));
  const forward = new THREE.Vector3(0, 0, 1).applyMatrix4(matrix).sub(new THREE.Vector3(5, 6, 7));
  // +Z rotated 90 degrees about Y points at +X, scaled by 2.
  assert.ok(Math.abs(forward.x - 2) < 1e-6, `forward.x ${forward.x}`);
  assert.ok(Math.abs(forward.z) < 1e-6);
});

test('streamer publishes only the instances inside the streaming radius', () => {
  const asset = fakeAsset('house');
  const scene = new THREE.Scene();
  const player = { x: 0, y: 0, z: 0 };
  const streamer = new CityChunkStreamer(
    { graphicsWorld: scene, getPlayerPosition: () => player },
    fakeRegistry([asset]),
    fakeBuild([placement('house', 0, 0), placement('house', 400, 0), placement('house', 9000, 9000)]),
    { physics: false, buildingRadius: 800 }
  );
  streamer.buildBatches();
  assert.equal(streamer.batches.length, 1);
  const batch = streamer.batches[0];
  assert.equal(batch.capacity, 3);
  assert.equal(batch.published, 2);
  assert.equal(batch.mesh.count, 2);
  assert.equal(batch.mesh.visible, true);
  assert.equal(batch.mesh.frustumCulled, false, 'world-spanning batches must not be frustum culled');

  // Move the player next to the third placement: the window follows.
  player.x = 9000;
  player.z = 9000;
  streamer.refresh(true);
  assert.equal(batch.published, 1);
  assert.equal(batch.mesh.count, 1);

  streamer.dispose();
});

test('every published slot carries a non-zero tint on every flush (no black buildings)', () => {
  const asset = fakeAsset('house');
  const scene = new THREE.Scene();
  const player = { x: 0, y: 0, z: 0 };
  const streamer = new CityChunkStreamer(
    { graphicsWorld: scene, getPlayerPosition: () => player },
    fakeRegistry([asset]),
    fakeBuild([
      placement('house', 0, 0, { r: 1.1, g: 0.95, b: 1.02 }),
      placement('house', 100, 0, { r: 0.9, g: 1.05, b: 1.0 }),
      placement('house', 200, 0, { r: 1.0, g: 1.0, b: 0.92 }),
    ]),
    { physics: false, buildingRadius: 1000 }
  );
  streamer.buildBatches();

  const batch = streamer.batches[0];
  const tintTarget = batch.tintAttribute.array as Float32Array;
  const assertAllTintsUsable = (label: string): void => {
    for (let slot = 0; slot < batch.published; slot += 1) {
      assert.ok(isVisibleTint(tintTarget, slot), `${label}: slot ${slot} is black`);
    }
  };
  assert.equal(batch.published, 3);
  assertAllTintsUsable('initial flush');
  assert.deepEqual(
    Array.from(tintTarget.slice(0, TINT_STRIDE)).map((v) => Math.round(v * 100) / 100),
    [1.1, 0.95, 1.02]
  );

  // The regression: simulate the buffer being left zeroed by a previous compaction, then flush
  // again with the instances still parked in the same slots.
  tintTarget.fill(0);
  streamer.refresh(true);
  assertAllTintsUsable('after zeroed buffer');

  // Hide one instance and re-flush: the two remaining slots are repopulated in order.
  player.x = -5000;
  streamer.refresh(true);
  assert.equal(batch.published, 0);

  player.x = 0;
  streamer.refresh(true);
  assert.equal(batch.published, 3);
  assertAllTintsUsable('after unhide');

  streamer.dispose();
});

test('publishBatch rewrites tints for slots that keep their index', () => {
  const capacity = 2;
  const matrices = new Float32Array(capacity * MATRIX_STRIDE);
  const tints = new Float32Array(capacity * TINT_STRIDE);
  writeInstanceTint(tints, 0, 1.1, 1.1, 1.1);
  writeInstanceTint(tints, 1, 0.8, 0.8, 0.8);
  const batch = {
    matrices,
    tints,
    visible: new Uint8Array([1, 1]),
    order: new Int32Array([0, 1]),
    publishedIndices: new Int32Array(capacity),
    capacity,
    published: 0,
  };
  const matrixTarget = new Float32Array(capacity * MATRIX_STRIDE);
  const tintTarget = new Float32Array(capacity * TINT_STRIDE);
  tintTarget.fill(0);

  assert.equal(publishBatch(batch as never, matrixTarget, tintTarget), 2);
  assert.ok(isVisibleTint(tintTarget, 0));
  assert.ok(isVisibleTint(tintTarget, 1));

  // Slot 0 stays visible but the target was zeroed: publishBatch must rewrite it anyway.
  tintTarget.fill(0);
  batch.visible[1] = 0;
  assert.equal(publishBatch(batch as never, matrixTarget, tintTarget), 1);
  assert.ok(isVisibleTint(tintTarget, 0), 'slot 0 kept its index and must still be rewritten');
  assert.ok(Math.abs(tintTarget[0] - 1.1) < 1e-6);
});

test('a shared geometry gets the tint attribute and keeps it until dispose', () => {
  const asset = fakeAsset('house');
  const geometry = asset.parts[0].geometry;
  const scene = new THREE.Scene();
  const streamer = new CityChunkStreamer(
    { graphicsWorld: scene, getPlayerPosition: () => ({ x: 0, y: 0, z: 0 }) },
    fakeRegistry([asset]),
    fakeBuild([placement('house', 0, 0)]),
    { physics: false }
  );
  streamer.buildBatches();
  assert.ok(geometry.getAttribute(CITY_TINT_ATTRIBUTE), 'the batch needs its per-instance tint attribute');
  assert.equal(streamer.root.children.length, 1);

  let geometryDisposed = false;
  const originalDispose = geometry.dispose.bind(geometry);
  geometry.dispose = () => {
    geometryDisposed = true;
    originalDispose();
  };
  streamer.dispose();
  assert.equal(streamer.root.children.length, 0);
  assert.equal(geometry.getAttribute(CITY_TINT_ATTRIBUTE), undefined, 'the attribute is detached on dispose');
  assert.equal(geometryDisposed, false, 'the registry owns the shared geometry, not the streamer');
  assert.equal(scene.children.includes(streamer.root), false);
});

test('the draw-call budget trims the farthest batches first', () => {
  const assets = [fakeAsset('a'), fakeAsset('b'), fakeAsset('c')];
  const buildings = [
    placement('a', 0, 0),
    placement('b', 300, 0),
    placement('c', 600, 0),
  ];
  const streamer = new CityChunkStreamer(
    { graphicsWorld: new THREE.Scene(), getPlayerPosition: () => ({ x: 0, y: 0, z: 0 }) },
    fakeRegistry(assets),
    fakeBuild(buildings),
    { physics: false, buildingRadius: 5000, maxActiveBatches: 2 }
  );
  streamer.buildBatches();
  const stats = streamer.getStats();
  assert.equal(stats.batches, 3);
  assert.equal(stats.activeBatches, 2, 'the farthest batch is dropped to stay inside the budget');
  // The two nearest assets survived.
  const visible = streamer.batches.filter((batch) => batch.mesh.visible).map((batch) => batch.assetId).sort();
  assert.deepEqual(visible, ['a', 'b']);
  streamer.dispose();
});

test('multi-part models become one batch per part', () => {
  const asset = fakeAsset('pack');
  asset.parts.push({
    geometry: new THREE.BoxBufferGeometry(1, 1, 1),
    material: new THREE.MeshStandardMaterial(),
    localMatrix: new THREE.Matrix4().makeTranslation(4, 0, 0),
  });
  const streamer = new CityChunkStreamer(
    { graphicsWorld: new THREE.Scene(), getPlayerPosition: () => ({ x: 0, y: 0, z: 0 }) },
    fakeRegistry([asset]),
    fakeBuild([placement('pack', 0, 0), placement('pack', 50, 0)]),
    { physics: false }
  );
  streamer.buildBatches();
  assert.equal(streamer.batches.length, 2, 'palms and mixed tree packs ship several meshes');
  assert.equal(streamer.batches[0].published, 2);
  assert.equal(streamer.batches[1].published, 2);
  // The second part keeps its own local offset (x + 4) baked into the instance matrices.
  const matrix = new THREE.Matrix4().fromArray(Array.from(streamer.batches[1].matrices.slice(0, MATRIX_STRIDE)));
  assert.ok(Math.abs(matrix.elements[12] - 4) < 1e-6, `part offset ${matrix.elements[12]}`);
  streamer.dispose();
});

test('placements without a loaded asset are skipped instead of crashing', () => {
  const streamer = new CityChunkStreamer(
    { graphicsWorld: new THREE.Scene(), getPlayerPosition: () => ({ x: 0, y: 0, z: 0 }) },
    fakeRegistry([]),
    fakeBuild([placement('missing', 0, 0)]),
    { physics: false }
  );
  streamer.buildBatches();
  assert.equal(streamer.batches.length, 0);
  assert.equal(streamer.getStats().instances, 1, 'stats still count the intended instances');
  streamer.dispose();
});
