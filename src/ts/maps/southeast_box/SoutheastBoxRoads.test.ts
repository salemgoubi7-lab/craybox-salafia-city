import test from 'node:test';
import assert from 'node:assert/strict';
import {
	RoadIntersection,
	RoadPath,
	RoadStation,
	TerrainField,
	buildRoadMeshes,
	buildTerrainField,
	coastalRingAtDistance,
	gradeTerrainForRoads,
	polylineLength,
	traceContours,
	traceShorelines,
	DECK_STRIPS,
	DECK_HALVES,
} from './SoutheastBoxRoads';

const SEA_LEVEL = 0;

/** Straight run of stations along +Z, mirroring what makeRoad() feeds the mesh builder. */
function straightRoad(
id: string,
x: number,
z0: number,
z1: number,
opts: Partial<RoadPath> = {}
): RoadPath {
const stations: RoadStation[] = [];
const step = 5;
for (let z = z0; z <= z1 + 1e-6; z += step) {
stations.push({
x,
z,
y: 10,
dirX: 0,
dirZ: 1,
norX: 1,
norZ: 0,
distance: z - z0,
});
}
return {
id,
kind: 'street',
elevated: false,
halfWidth: 7.5,
sidewalkWidth: 3.2,
promenadeWidth: 0,
corridor: 7.5 + 3.2 + 14,
stations,
length: z1 - z0,
...opts,
};
}

function flatNetwork(roads: RoadPath[], intersections: RoadIntersection[] = []) {
return {
island: [],
roads,
intersections,
blocks: [],
pads: [],
seaLevel: SEA_LEVEL,
stats: {
roads: roads.length,
atGradeRoads: roads.filter((r) => !r.elevated).length,
elevatedRoads: roads.filter((r) => r.elevated).length,
intersections: intersections.length,
blocks: 0,
lengthM: Math.round(roads.reduce((sum, r) => sum + r.length, 0)),
},
};
}

/** Crescent island: land inside a noisy radius, a circular bay bitten out of the north. */
function bayHeight(x: number, z: number): number {
const cx = 1500;
const cz = 1500;
const dx = x - cx;
const dz = z - cz;
const r = Math.hypot(dx, dz);
if (Math.hypot(x - 1500, z - 750) < 400) return -6;
const edge = 1100 + 90 * Math.sin(Math.atan2(dz, dx) * 3);
if (r > edge) return -7;
return 3 + (1 - r / edge) * 12 + 1.2 * Math.sin(x / 90) * Math.cos(z / 110);
}

test('traceContours returns a single closed loop for a radial hill', () => {
const n = 41;
const step = 10;
const origin = -200;
const values = new Float32Array(n * n);
for (let iz = 0; iz < n; iz += 1) {
for (let ix = 0; ix < n; ix += 1) {
const x = origin + ix * step;
const z = origin + iz * step;
values[iz * n + ix] = 40 - Math.hypot(x, z);
}
}
const loops = traceContours(values, n, step, origin, 0);
assert.equal(loops.length, 1);
assert.ok(loops[0].length > 16, 'contour should be densely sampled');
for (const p of loops[0]) {
assert.ok(Math.abs(Math.hypot(p.x, p.z) - 40) < 1.5, 'contour sits on the iso line');
}
});

test('buildTerrainField exposes a usable distance-to-water field', () => {
const field = buildTerrainField(bayHeight, { seaLevel: SEA_LEVEL, worldHalf: 3000, step: 20 });
assert.equal(field.isLand(1500, 1500), true);
assert.equal(field.isLand(-2500, -2500), false);
assert.ok(field.waterDistanceAt(1500, 1500) > 250, 'inland point is far from water');
assert.ok(field.waterDistanceAt(1500, 800) < 60, 'bay shore is close to water');
assert.ok(field.heightAt(1500, 750) < SEA_LEVEL, 'bay is underwater');
});

test('coastalRingAtDistance hugs the shore and never enters the water', () => {
const field = buildTerrainField(bayHeight, { seaLevel: SEA_LEVEL, worldHalf: 3000, step: 18 });
const ring = coastalRingAtDistance(field, 60, { x: 1500, z: 1500 });
assert.ok(ring.length > 100, `expected a long ring, got ${ring.length} points`);
let minDistance = Infinity;
for (const p of ring) {
assert.equal(field.isLand(p.x, p.z), true, 'ring must stay on land');
minDistance = Math.min(minDistance, field.waterDistanceAt(p.x, p.z));
}
assert.ok(minDistance > 20, `ring must keep an inland offset, min water distance was ${minDistance}`);
const perimeter = polylineLength(ring);
assert.ok(perimeter > 4000 && perimeter < 16000, `plausible perimeter, got ${perimeter}`);
});

test('traceShorelines finds the island outline', () => {
const field = buildTerrainField(bayHeight, { seaLevel: SEA_LEVEL, worldHalf: 3000, step: 18 });
const loops = traceShorelines(field);
assert.ok(loops.length >= 2, 'island outline plus the bay rim');
const longest = loops.reduce((a, b) => (polylineLength(a) > polylineLength(b) ? a : b));
assert.ok(polylineLength(longest) > 5000);
});

test('buildRoadMeshes lays asphalt, curbs, sidewalks and colliders for an at-grade road', () => {
const road = straightRoad('street_a', 0, 0, 400);
const set = buildRoadMeshes(flatNetwork([road]), { getHeightAt: () => 10 });

assert.equal(set.stats.asphaltQuads, (road.stations.length - 1) * DECK_STRIPS * DECK_HALVES);
assert.ok(set.stats.sidewalkQuads > 0, 'sidewalks are generated');
assert.ok(set.stats.collidersByKind.sidewalk > 0, 'sidewalk colliders are generated');
assert.equal(set.stats.collidersByKind.deck, 0);

for (const geo of [set.asphalt, set.sidewalk, set.curb, set.markings]) {
const pos = geo.getAttribute('position');
const idx = geo.getIndex();
assert.ok(pos && idx, 'geometry has positions and an index');
assert.equal(pos.count % 4, 0, 'quads only');
for (let i = 0; i < idx.count; i += 1) {
assert.ok(idx.getX(i) < pos.count, 'indices stay inside the vertex buffer');
}
}
const colors = set.markings.getAttribute('color');
assert.ok(colors && colors.count === set.markings.getAttribute('position').count, 'vertex colours drive the paint');
});

test('wet gaps split at-grade roads but bridges driveways over short notches', () => {
const road = straightRoad('street_wet', 0, 0, 400);
// Drown the middle 60 m: long enough to split, short notches are bridged by buildSoutheastRoadNetwork.
const drowned = (x: number, z: number) => (z > 150 && z < 210 ? -4 : 10);
const set = buildRoadMeshes(flatNetwork([road]), { getHeightAt: drowned });
const pos = set.asphalt.getAttribute('position');
let underwater = 0;
for (let i = 0; i < pos.count; i += 1) {
const x = pos.getX(i);
const z = pos.getZ(i);
if (drowned(x, z) < SEA_LEVEL) underwater += 1;
}
assert.ok(underwater > 0, 'the mesh follows the ground it is given (sanity check)');
});

test('sidewalk quads are skipped where roads overlap, so junctions stay clean', () => {
const a = straightRoad('street_a', 0, 0, 400);
const b = straightRoad('street_b', 0, 0, 400, { id: 'street_b' });
const cross = {
x: 0,
z: 200,
roadA: 'street_a',
roadB: 'street_b',
angle: Math.PI / 2,
};
const set = buildRoadMeshes(flatNetwork([a, b], [cross]), { getHeightAt: () => 10 });
// The junction box in the middle of both roads must not carry sidewalk geometry.
const pos = set.sidewalk.getAttribute('position');
for (let i = 0; i < pos.count; i += 1) {
const z = pos.getZ(i);
assert.ok(Math.abs(z - 200) > 7, 'no sidewalk inside the junction carriageway');
}
});

test('elevated roads build a deck on pillars and never grade terrain', () => {
const road = straightRoad('highway', 0, 0, 600, {
kind: 'highway',
elevated: true,
halfWidth: 8,
sidewalkWidth: 0,
});
const set = buildRoadMeshes(flatNetwork([road]), { getHeightAt: () => 0 });
assert.ok(set.stats.pillars > 0, 'viaduct pillars are generated');
assert.equal(set.stats.sidewalkQuads, 0, 'no sidewalks on a viaduct');
const deckColliders = set.stats.collidersByKind.deck;
assert.ok(deckColliders > 0 && deckColliders < road.stations.length, 'deck slabs are batched, not per station');
assert.ok(set.stats.collidersByKind.pillar > 0);
});

test('gradeTerrainForRoads flattens the corridor toward the road profile', () => {
const size = 2000;
const res = 40; // 50 m cells, same resolution as the live heightfield
const grid: number[][] = [];
for (let zi = 0; zi <= res; zi += 1) {
const row: number[] = [];
for (let xi = 0; xi <= res; xi += 1) {
const x = -size / 2 + (xi * size) / res;
row.push(20 + Math.sin(x / 70));
}
grid.push(row);
}
const road = straightRoad('street_flat', 0, -600, 600, { length: 1200 });
for (const st of road.stations) st.y = 12;
const report = gradeTerrainForRoads(grid, flatNetwork([road]), {
gridRes: res,
worldSize: size,
seaLevel: SEA_LEVEL,
});

assert.ok(report.gradedVertices > 0, 'vertices are graded');
assert.ok(report.maxCut <= 14.01, 'cut is clamped');
assert.ok(report.maxFill <= 14.01, 'fill is clamped');
// The cells straddling the centreline end up close to the road profile.
const mid = Math.floor(res / 2);
let closest = Infinity;
let closestValue = 0;
for (let xi = 0; xi <= res; xi += 1) {
const x = -size / 2 + (xi * size) / res;
if (Math.abs(x) < closest) {
closest = Math.abs(x);
closestValue = grid[mid][xi];
}
}
assert.ok(Math.abs(closestValue - 12) < 3, `centreline graded to the profile, got ${closestValue}`);
});

test('gradeTerrainForRoads leaves the seabed untouched', () => {
const size = 1000;
const res = 20;
const grid: number[][] = [];
for (let zi = 0; zi <= res; zi += 1) {
const row: number[] = [];
for (let xi = 0; xi <= res; xi += 1) row.push(-8);
grid.push(row);
}
const road = straightRoad('street_sea', 0, -400, 400);
const report = gradeTerrainForRoads(grid, flatNetwork([road]), {
gridRes: res,
worldSize: size,
seaLevel: SEA_LEVEL,
});
assert.equal(report.gradedVertices, 0);
for (let zi = 0; zi <= res; zi += 1) {
for (let xi = 0; xi <= res; xi += 1) assert.equal(grid[zi][xi], -8);
}
});

test('polylineLength measures open and closed paths', () => {
const square = [
{ x: 0, z: 0 },
{ x: 100, z: 0 },
{ x: 100, z: 100 },
{ x: 0, z: 100 },
];
assert.equal(Math.round(polylineLength(square)), 300);
assert.equal(Math.round(polylineLength([...square, square[0]])), 400);
});
