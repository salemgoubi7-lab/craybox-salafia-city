import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChunkZone,
  DEFAULT_CHUNK_SIZE,
  getChunkCoord,
  getChunkDistance,
  getChunkKey,
  getChunkZone,
} from './ChunkManager';

test('getChunkCoord maps positive and negative world positions onto 250x250 grid', () => {
  assert.deepEqual(getChunkCoord(0, 0, DEFAULT_CHUNK_SIZE), { cx: 0, cz: 0 });
  assert.deepEqual(getChunkCoord(249, 10, DEFAULT_CHUNK_SIZE), { cx: 0, cz: 0 });
  assert.deepEqual(getChunkCoord(250, -1, DEFAULT_CHUNK_SIZE), { cx: 1, cz: -1 });
  assert.deepEqual(getChunkCoord(-251, 500, DEFAULT_CHUNK_SIZE), { cx: -2, cz: 2 });
});

test('getChunkDistance uses Chebyshev distance across the grid', () => {
  assert.equal(getChunkDistance({ cx: 0, cz: 0 }, { cx: 1, cz: 1 }), 1);
  assert.equal(getChunkDistance({ cx: 0, cz: 0 }, { cx: 2, cz: -1 }), 2);
  assert.equal(getChunkDistance({ cx: 1, cz: 2 }, { cx: 5, cz: 0 }), 4);
});

test('getChunkZone assigns Active (0-1), LOD (2-3), and Unloaded (>3)', () => {
  assert.equal(getChunkZone(0), ChunkZone.Active);
  assert.equal(getChunkZone(1), ChunkZone.Active);
  assert.equal(getChunkZone(2), ChunkZone.LOD);
  assert.equal(getChunkZone(3), ChunkZone.LOD);
  assert.equal(getChunkZone(4), ChunkZone.Unloaded);
  assert.equal(getChunkZone(10), ChunkZone.Unloaded);
});

test('getChunkKey creates deterministic grid keys', () => {
  assert.equal(getChunkKey(-2, 3), '-2,3');
});
