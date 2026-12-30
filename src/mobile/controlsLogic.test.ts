import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampJoystickOffset,
  computeJoystickDirections,
  createKeyRefCounter,
  findNearestVehicle,
} from './controlsLogic';

test('joystick deadzone ignores tiny center jitter', () => {
  assert.deepEqual(computeJoystickDirections(0.1, -0.1, 0.22), {
    up: false,
    down: false,
    left: false,
    right: false,
  });
});

test('joystick supports diagonal movement', () => {
  assert.deepEqual(computeJoystickDirections(0.8, -0.7, 0.22), {
    up: true,
    down: false,
    left: false,
    right: true,
  });
});

test('clampJoystickOffset constrains thumb within radius', () => {
  const res = clampJoystickOffset(100, 0, 40);
  assert.equal(Math.round(res.dx), 40);
  assert.equal(Math.round(res.dy), 0);
  assert.equal(res.nx, 1);
  assert.equal(res.ny, 0);
});

test('findNearestVehicle detects vehicles within enter threshold and picks closest', () => {
  const player = { x: 0, y: 0, z: 0 };
  const far = { entityType: 2, position: { x: 30, y: 0, z: 0 } };
  const mid = { entityType: 2, position: { x: 8, y: 0, z: 0 } };
  const close = { entityType: 1, position: { x: 4, y: 0, z: 0 } };
  assert.equal(findNearestVehicle(player, [far], 10.5), null);
  assert.equal(findNearestVehicle(player, [far, mid, close], 10.5), close);
});

test('key ref counter prevents joystick release from cancelling gas pedal', () => {
  const events: Array<[string, boolean]> = [];
  const counter = createKeyRefCounter((code, pressed) => events.push([code, pressed]));

  counter.setKeySource('KeyW', 'joystick', true);
  counter.setKeySource('KeyW', 'btn-gas', true);
  assert.equal(counter.isPressed('KeyW'), true);
  assert.deepEqual(events, [['KeyW', true]]);

  counter.releaseSource('joystick');
  assert.equal(counter.isPressed('KeyW'), true);
  assert.equal(events.length, 1);

  counter.setKeySource('KeyW', 'btn-gas', false);
  assert.equal(counter.isPressed('KeyW'), false);
  assert.deepEqual(events, [
    ['KeyW', true],
    ['KeyW', false],
  ]);
});

test('clampUnscaledDelta caps huge background tab spikes and invalid values', async () => {
  const { clampUnscaledDelta } = await import('./controlsLogic');
  assert.equal(clampUnscaledDelta(12.5, 0.05), 0.05);
  assert.equal(clampUnscaledDelta(0.016, 0.05), 0.016);
  assert.equal(clampUnscaledDelta(-1, 0.05), 0);
  assert.equal(clampUnscaledDelta(Number.NaN, 0.05), 0);
});

test('computePortraitFov widens tunnel view on tall portrait phones only', async () => {
  const { computePortraitFov } = await import('./controlsLogic');
  assert.equal(computePortraitFov(844, 390, 80), 80);
  assert.equal(computePortraitFov(390, 844, 80), 98);
  assert.equal(computePortraitFov(100, 900, 80), 100);
});

test('pruneTouchIds drops OS-cancelled stale touch identifiers', async () => {
  const { pruneTouchIds } = await import('./controlsLogic');
  const active = new Set<number>([1, 2, 3]);
  pruneTouchIds(active, [2]);
  assert.deepEqual([...active], [2]);
});

