import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MATRIX_STRIDE,
  TINT_STRIDE,
  applyZoneBias,
  compactRows,
  compactVisibleInstances,
  computeInstanceTint,
  ensureTintBuffer,
  isVisibleTint,
  writeInstanceMatrix,
  writeInstanceTint,
} from './CityInstances';

test('compactRows keeps order and drops hidden rows', () => {
  const stride = 3;
  const source = new Float32Array([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
  const visible = new Uint8Array([1, 0, 1, 1]);
  const out = new Float32Array(12);
  const published = compactRows(source, stride, visible, out);
  assert.equal(published, 3);
  assert.deepEqual(Array.from(out.slice(0, 9)), [1, 1, 1, 3, 3, 3, 4, 4, 4]);
});

test('compactVisibleInstances maps indices through the visibility mask', () => {
  const source = new Int32Array([10, 11, 12, 13, 14]);
  const visible = new Uint8Array([1, 1, 0, 0, 1]);
  const out = new Int32Array(5);
  const published = compactVisibleInstances(source, visible, out);
  assert.equal(published, 3);
  assert.deepEqual(Array.from(out.slice(0, 3)), [10, 11, 14]);
});

function assertClose(actual: ArrayLike<number>, expected: number[], message?: string): void {
  assert.equal(actual.length, expected.length, message);
  for (let i = 0; i < expected.length; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-6, `${message ?? ''} index ${i}: ${actual[i]} != ${expected[i]}`);
  }
}

test('writeInstanceTint writes all three channels unconditionally', () => {
  const buffer = new Float32Array(TINT_STRIDE * 2);
  // Simulate a slot that was zeroed by a previous compaction.
  buffer.fill(0);
  writeInstanceTint(buffer, 1, 0.9, 1.05, 1.1);
  assertClose(buffer, [0, 0, 0, 0.9, 1.05, 1.1]);
  // Rewriting the same slot must not be skipped.
  writeInstanceTint(buffer, 1, 1.2, 0.8, 0.95);
  assertClose(buffer.slice(3), [1.2, 0.8, 0.95]);
});

test('writeInstanceMatrix copies a full 4x4 row', () => {
  const buffer = new Float32Array(MATRIX_STRIDE * 2);
  const matrix = Array.from({ length: MATRIX_STRIDE }, (_, i) => i + 1);
  writeInstanceMatrix(buffer, 1, matrix);
  assert.deepEqual(Array.from(buffer.slice(0, MATRIX_STRIDE)), new Array(MATRIX_STRIDE).fill(0));
  assert.deepEqual(Array.from(buffer.slice(MATRIX_STRIDE)), matrix);
});

test('ensureTintBuffer grows only when needed and preserves content', () => {
  const small = ensureTintBuffer(null, 2);
  assert.equal(small.length, 2 * TINT_STRIDE);
  small[0] = 0.5;
  const same = ensureTintBuffer(small, 1);
  assert.equal(same, small);
  const grown = ensureTintBuffer(small, 4);
  assert.equal(grown.length, 4 * TINT_STRIDE);
  assert.equal(grown[0], 0.5);
});

test('computeInstanceTint stays near white and is deterministic', () => {
  for (let seed = 0; seed < 200; seed += 1) {
    const tint = computeInstanceTint(seed, 0.12);
    assert.ok(tint.r > 0.55 && tint.r < 1.45, `red out of range for seed ${seed}`);
    assert.ok(tint.g > 0.55 && tint.g < 1.45);
    assert.ok(tint.b > 0.55 && tint.b < 1.45);
    const again = computeInstanceTint(seed, 0.12);
    assert.deepEqual(again, tint);
  }
  // Two different seeds must not produce identical tints (they would look stamped).
  assert.notDeepEqual(computeInstanceTint(1), computeInstanceTint(2));
});

test('applyZoneBias clamps to a safe multiplier range', () => {
  const biased = applyZoneBias({ r: 1.44, g: 1.44, b: 1.44 }, { r: 1.2, g: 0.5, b: 1 });
  assert.equal(biased.r, 1.45);
  assert.equal(biased.g, 0.72);
  assert.equal(biased.b, 1.44);
});

test('isVisibleTint rejects zeroed or non-finite slots (the black building bug)', () => {
  const buffer = new Float32Array(TINT_STRIDE * 2);
  writeInstanceTint(buffer, 0, 1, 1, 1);
  assert.equal(isVisibleTint(buffer, 0), true);
  assert.equal(isVisibleTint(buffer, 1), false);
  writeInstanceTint(buffer, 1, Number.NaN, 1, 1);
  assert.equal(isVisibleTint(buffer, 1), false);
  writeInstanceTint(buffer, 1, 0, 1, 1);
  assert.equal(isVisibleTint(buffer, 1), false);
  assert.equal(isVisibleTint(buffer, 99), false);
});

test('republishing a slot keeps a usable tint for every published instance', () => {
  const slots = 4;
  const tints = new Float32Array(slots * TINT_STRIDE);
  for (let i = 0; i < slots; i += 1) {
    const tint = computeInstanceTint(i + 1);
    writeInstanceTint(tints, i, tint.r, tint.g, tint.b);
  }
  const target = new Float32Array(slots * TINT_STRIDE);

  // First flush: everything visible.
  const visible = new Uint8Array([1, 1, 1, 1]);
  const order = new Int32Array([0, 1, 2, 3]);
  const indices = new Int32Array(slots);
  let published = compactVisibleInstances(order, visible, indices);
  assert.equal(published, 4);
  for (let slot = 0; slot < published; slot += 1) {
    const src = indices[slot] * TINT_STRIDE;
    writeInstanceTint(target, slot, tints[src], tints[src + 1], tints[src + 2]);
  }
  for (let slot = 0; slot < 4; slot += 1) assert.ok(isVisibleTint(target, slot));

  // Hide the last two: their tints must not be reused by the remaining slots.
  visible[2] = 0;
  visible[3] = 0;
  published = compactVisibleInstances(order, visible, indices);
  assert.equal(published, 2);
  for (let slot = 0; slot < published; slot += 1) {
    const src = indices[slot] * TINT_STRIDE;
    writeInstanceTint(target, slot, tints[src], tints[src + 1], tints[src + 2]);
  }
  for (let slot = 0; slot < 2; slot += 1) assert.ok(isVisibleTint(target, slot));

  // Unhide them again: slot 0 and 1 keep their index, 2 and 3 come back with their own tints.
  visible[2] = 1;
  visible[3] = 1;
  published = compactVisibleInstances(order, visible, indices);
  assert.equal(published, 4);
  for (let slot = 0; slot < published; slot += 1) {
    const src = indices[slot] * TINT_STRIDE;
    writeInstanceTint(target, slot, tints[src], tints[src + 1], tints[src + 2]);
  }
  for (let slot = 0; slot < 4; slot += 1) {
    assert.ok(isVisibleTint(target, slot), `slot ${slot} went black after unhide`);
  }
  assertClose(target.slice(0, TINT_STRIDE), Array.from(tints.slice(0, TINT_STRIDE)));
});
