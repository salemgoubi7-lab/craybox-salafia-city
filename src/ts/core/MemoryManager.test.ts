import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDownsampledSize,
  estimateShadowMapVRAMBytes,
  estimateTextureVRAMBytes,
  formatMB,
} from './MemoryManager';

test('estimateTextureVRAMBytes calculates RGBA8 + mipmap footprint accurately', () => {
  // 2048x2048 RGBA8 = 16 MB; with mipmaps (~4/3) = 21.33 MB
  const bytes2k = estimateTextureVRAMBytes(2048, 2048, true);
  assert.equal(Math.round(bytes2k / 1048576), 21);
  assert.equal(estimateTextureVRAMBytes(1024, 1024, false), 1024 * 1024 * 4);
  assert.equal(estimateTextureVRAMBytes(0, 512, true), 0);
});

test('estimateShadowMapVRAMBytes compares desktop vs mobile CSM footprint', () => {
  const desktop = estimateShadowMapVRAMBytes(3, 2048);
  const mobile = estimateShadowMapVRAMBytes(2, 1024);
  assert.equal(desktop / 1048576, 48);
  assert.equal(mobile / 1048576, 8);
  assert.equal(desktop / mobile, 6);
});

test('computeDownsampledSize caps oversized textures while keeping aspect ratio', () => {
  assert.deepEqual(computeDownsampledSize(2048, 2048, 1024), {
    width: 1024,
    height: 1024,
    changed: true,
  });
  assert.deepEqual(computeDownsampledSize(1024, 512, 512), {
    width: 512,
    height: 256,
    changed: true,
  });
  assert.deepEqual(computeDownsampledSize(512, 512, 1024), {
    width: 512,
    height: 512,
    changed: false,
  });
});

test('formatMB produces compact human-readable memory labels', () => {
  assert.equal(formatMB(0), '0.0 MB');
  assert.equal(formatMB(5.5 * 1048576), '5.5 MB');
  assert.equal(formatMB(-100), '0.0 MB');
});
