import * as THREE from 'three';
import { BridgeSpan } from './CrayboxBlueprint';

/**
* Salafia City — Southeast BOX road & sidewalk infrastructure.
*
* The road system is derived from the terrain itself rather than painted on top of it:
*   1. the island outline is traced from the heightfield (marching squares),
*   2. distance-to-water fields drive the coastal ring, the highway ring and the port,
*   3. every at-grade corridor is graded into the shared 161x161 heightfield (the same grid
*      used by the render mesh *and* the Cannon heightfield), so road, terrain and collider
*      cannot disagree,
*   4. ribbon meshes sample the *graded* heightfield, which is what keeps asphalt flush.
*/

export type RoadKind = 'boulevard' | 'street' | 'highway' | 'ramp' | 'port' | 'pier';

export interface Vec2 {
	x: number;
	z: number;
}

export interface RoadStation extends Vec2 {
	/** Surface elevation: graded ground for at-grade roads, deck height for elevated ones. */
	y: number;
	dirX: number;
	dirZ: number;
	norX: number;
	norZ: number;
	distance: number;
}

export interface RoadPath {
	id: string;
	kind: RoadKind;
	/** Elevated roads keep their own deck plane and do not grade the terrain underneath. */
	elevated: boolean;
	halfWidth: number;
	sidewalkWidth: number;
	/** Extra-wide promenade on the +normal side (water side of the boulevard). */
	promenadeWidth: number;
	/** Half width of the terrain grading corridor, including shoulders. */
	corridor: number;
	stations: RoadStation[];
	length: number;
}

export interface RoadIntersection {
	x: number;
	z: number;
	roadA: string;
	roadB: string;
	angle: number;
}

export interface RoadBlock {
	x: number;
	z: number;
}

export interface RoadNetwork {
	island: Vec2[];
	roads: RoadPath[];
	intersections: RoadIntersection[];
	blocks: RoadBlock[][];
	/** Grade pads at ramp merges and other hand-tuned earthworks. */
	pads: { x: number; z: number; radius: number; y: number }[];
	seaLevel: number;
	stats: {
		roads: number;
		atGradeRoads: number;
		elevatedRoads: number;
		intersections: number;
		blocks: number;
		lengthM: number;
	};
}

export interface RoadNetworkOptions {
	getHeightAt: (x: number, z: number) => number;
	bridges: BridgeSpan[];
	spawn: [number, number, number];
	seaLevel?: number;
	worldHalf?: number;
	/** Contour sampling step in metres for the coastline trace. */
	traceStep?: number;
}

const EPS = 1e-6;
const YELLOW: [number, number, number] = [0.95, 0.68, 0.05];

export function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(edge0: number, edge1: number, v: number): number {
	if (edge1 <= edge0) return v < edge0 ? 0 : 1;
	const t = clamp((v - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/* ------------------------------------------------------------------ polyline maths */

export function polylineLength(points: Vec2[]): number {
	let total = 0;
	for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
	return total;
}

export function pointInPolygon(x: number, z: number, polygon: Vec2[]): boolean {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const zi = polygon[i].z;
		const zj = polygon[j].z;
		if (zi > z !== zj > z && x < ((polygon[j].x - polygon[i].x) * (z - zi)) / (zj - zi + EPS) + polygon[i].x) {
			inside = !inside;
		}
	}
	return inside;
}

export function polygonArea(polygon: Vec2[]): number {
	let area = 0;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		area += (polygon[j].x + polygon[i].x) * (polygon[j].z - polygon[i].z);
	}
	return Math.abs(area) / 2;
}

/** Douglas-Peucker simplification for the traced coastline. */
export function simplifyPolyline(points: Vec2[], tolerance: number, closed = false): Vec2[] {
	if (points.length < 3) return points.slice();
	const keep = new Uint8Array(points.length);
	keep[0] = 1;
	keep[points.length - 1] = 1;
	const stack: [number, number][] = [[0, points.length - 1]];
	while (stack.length) {
		const [first, last] = stack.pop() as [number, number];
		if (last <= first + 1) continue;
		const ax = points[first].x;
		const az = points[first].z;
		const bx = points[last].x;
		const bz = points[last].z;
		const dx = bx - ax;
		const dz = bz - az;
		const len = Math.hypot(dx, dz) || 1;
		let worst = -1;
		let worstDist = tolerance;
		for (let i = first + 1; i < last; i += 1) {
			const d = Math.abs((points[i].x - ax) * dz - (points[i].z - az) * dx) / len;
			if (d > worstDist) {
				worstDist = d;
				worst = i;
			}
		}
		if (worst >= 0) {
			keep[worst] = 1;
			stack.push([first, worst], [worst, last]);
		}
	}
	const out = points.filter((_, i) => keep[i]);
	return closed && out.length > 2 ? out : out;
}

/** Chaikin corner cutting: turns the traced raster staircase into a smooth shoreline. */
export function chaikin(points: Vec2[], iterations = 2, closed = true): Vec2[] {
	let current = points.slice();
	for (let iter = 0; iter < iterations; iter += 1) {
		const next: Vec2[] = [];
		const n = current.length;
		if (n < 3) return current;
		if (!closed) next.push(current[0]);
		for (let i = 0; i < (closed ? n : n - 1); i += 1) {
			const a = current[i];
			const b = current[(i + 1) % n];
			next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
			next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
		}
		if (!closed) next.push(current[n - 1]);
		current = next;
	}
	return current;
}

/** Triangular moving average over a closed ring; kills the march-scale staircase of an iso-contour. */
function smoothClosedPolygon(points: Vec2[], halfWindow: number, passes = 2): Vec2[] {
	const n = points.length;
	if (n < 5 || halfWindow < 1) return points;
	let current = points;
	for (let pass = 0; pass < passes; pass += 1) {
		const next: Vec2[] = new Array(n);
		for (let i = 0; i < n; i += 1) {
			let sx = 0;
			let sz = 0;
			let total = 0;
			for (let k = -halfWindow; k <= halfWindow; k += 1) {
				const p = current[(i + k + n) % n];
				const w = 1 - Math.abs(k) / (halfWindow + 1);
				sx += p.x * w;
				sz += p.z * w;
				total += w;
			}
			next[i] = { x: sx / total, z: sz / total };
		}
		current = next;
	}
	return current;
}

/** Resamples a polyline at a fixed spacing and attaches tangents/normals. */
export function resamplePolyline(points: Vec2[], step: number, closed = false): RoadStation[] {
	const src = closed && points.length > 1 ? points.concat([points[0]]) : points.slice();
	if (src.length < 2) return [];
	const out: RoadStation[] = [];
	let carry = 0;
	let travelled = 0;
	for (let i = 1; i < src.length; i += 1) {
		const ax = src[i - 1].x;
		const az = src[i - 1].z;
		const bx = src[i].x;
		const bz = src[i].z;
		const segLen = Math.hypot(bx - ax, bz - az);
		if (segLen < EPS) continue;
		const dirX = (bx - ax) / segLen;
		const dirZ = (bz - az) / segLen;
		let t = carry;
		while (t <= segLen) {
			const x = ax + dirX * t;
			const z = az + dirZ * t;
			out.push({ x, z, y: 0, dirX, dirZ, norX: -dirZ, norZ: dirX, distance: travelled });
			t += step;
		}
		carry = t - segLen;
		travelled += segLen;
	}
	if (!closed && src.length > 1) {
		const last = src[src.length - 1];
		const prev = src[src.length - 2];
		const len = Math.hypot(last.x - prev.x, last.z - prev.z) || 1;
		out.push({
			x: last.x,
			z: last.z,
			y: 0,
			dirX: (last.x - prev.x) / len,
			dirZ: (last.z - prev.z) / len,
			norX: -(last.z - prev.z) / len,
			norZ: (last.x - prev.x) / len,
			distance: travelled,
		});
	}
	return out;
}

/** Centripetal Catmull-Rom spline through waypoints, used for the curved interchanges. */
export function catmullRom(points: Vec2[], perSegment = 12): Vec2[] {
	if (points.length < 3) return points.slice();
	const out: Vec2[] = [];
	const p = [points[0], ...points, points[points.length - 1]];
	for (let i = 1; i < p.length - 2; i += 1) {
		const p0 = p[i - 1];
		const p1 = p[i];
		const p2 = p[i + 1];
		const p3 = p[i + 2];
		for (let s = 0; s < perSegment; s += 1) {
			const t = s / perSegment;
			const t2 = t * t;
			const t3 = t2 * t;
			out.push({
				x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
				z: 0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
			});
		}
	}
	out.push(points[points.length - 1]);
	return out;
}

/** Moving average that keeps the endpoints pinned — the base of every road profile. */
export function smoothSeries(values: number[], radius: number): number[] {
	const n = values.length;
	if (n === 0 || radius <= 0) return values.slice();
	const out = new Array<number>(n).fill(0);
	for (let i = 0; i < n; i += 1) {
		let sum = 0;
		let count = 0;
		for (let k = -radius; k <= radius; k += 1) {
			const j = i + k;
			if (j < 0 || j >= n) continue;
			// Triangular kernel: the centre station dominates, ends fade out.
			const w = radius + 1 - Math.abs(k);
			sum += values[j] * w;
			count += w;
		}
		out[i] = sum / count;
	}
	out[0] = values[0];
	out[n - 1] = values[n - 1];
	return out;
}

/** Caps the longitudinal gradient by repeated relaxation toward the allowed slope. */
export function limitGradient(values: number[], step: number, maxGradient: number): number[] {
	const out = values.slice();
	const maxDelta = Math.abs(maxGradient) * step;
	for (let pass = 0; pass < 4; pass += 1) {
		for (let i = 1; i < out.length; i += 1) {
			const d = out[i] - out[i - 1];
			if (d > maxDelta) out[i] = out[i - 1] + maxDelta;
			else if (d < -maxDelta) out[i] = out[i - 1] - maxDelta;
		}
		for (let i = out.length - 2; i >= 0; i -= 1) {
			const d = out[i] - out[i + 1];
			if (d > maxDelta) out[i] = out[i + 1] + maxDelta;
			else if (d < -maxDelta) out[i] = out[i + 1] - maxDelta;
		}
	}
	return out;
}

/* --------------------------------------------------------------- terrain field */

export interface TerrainField {
	step: number;
	origin: number;
	size: number;
	seaLevel: number;
	heights: Float32Array;
	waterDistance: Float32Array;
	heightAt(x: number, z: number): number;
	waterDistanceAt(x: number, z: number): number;
	isLand(x: number, z: number): boolean;
}

export function buildTerrainField(
getHeightAt: (x: number, z: number) => number,
opts: { seaLevel: number; worldHalf: number; step?: number }
): TerrainField {
	const step = opts.step ?? 16;
	const half = opts.worldHalf;
	const size = Math.floor((half * 2) / step) + 1;
	const heights = new Float32Array(size * size);
	const waterDistance = new Float32Array(size * size);
	const landingLevel = opts.seaLevel + 0.35;

	for (let iz = 0; iz < size; iz += 1) {
		for (let ix = 0; ix < size; ix += 1) {
			const x = -half + ix * step;
			const z = -half + iz * step;
			const h = getHeightAt(x, z);
			heights[iz * size + ix] = Number.isFinite(h) ? h : opts.seaLevel;
		}
	}

	// Chamfer distance transform (metres) from every cell to the nearest water cell.
	const INF = 1e9;
	for (let i = 0; i < waterDistance.length; i += 1) {
		waterDistance[i] = heights[i] < landingLevel ? 0 : INF;
	}
	for (let iz = 0; iz < size; iz += 1) {
		for (let ix = 0; ix < size; ix += 1) {
			const i = iz * size + ix;
			let d = waterDistance[i];
			if (d === 0) continue;
			if (ix > 0) d = Math.min(d, waterDistance[i - 1] + step);
			if (iz > 0) {
				d = Math.min(d, waterDistance[i - size] + step);
				if (ix > 0) d = Math.min(d, waterDistance[i - size - 1] + step * 1.4142);
				if (ix + 1 < size) d = Math.min(d, waterDistance[i - size + 1] + step * 1.4142);
			}
			waterDistance[i] = d;
		}
	}
	for (let iz = size - 1; iz >= 0; iz -= 1) {
		for (let ix = size - 1; ix >= 0; ix -= 1) {
			const i = iz * size + ix;
			let d = waterDistance[i];
			if (d === 0) continue;
			if (ix + 1 < size) d = Math.min(d, waterDistance[i + 1] + step);
			if (iz + 1 < size) {
				d = Math.min(d, waterDistance[i + size] + step);
				if (ix + 1 < size) d = Math.min(d, waterDistance[i + size + 1] + step * 1.4142);
				if (ix > 0) d = Math.min(d, waterDistance[i + size - 1] + step * 1.4142);
			}
			waterDistance[i] = d;
		}
	}

	const bilinear = (arr: Float32Array, x: number, z: number): number => {
		const gx = clamp((x + half) / step, 0, size - 1.0001);
		const gz = clamp((z + half) / step, 0, size - 1.0001);
		const x0 = Math.floor(gx);
		const z0 = Math.floor(gz);
		const fx = gx - x0;
		const fz = gz - z0;
		const h00 = arr[z0 * size + x0];
		const h10 = arr[z0 * size + x0 + 1];
		const h01 = arr[(z0 + 1) * size + x0];
		const h11 = arr[(z0 + 1) * size + x0 + 1];
		return h00 + (h10 - h00) * fx + (h01 - h00) * fz + (h11 - h01 - h10 + h00) * fx * fz;
	};

	return {
		step,
		origin: -half,
		size,
		seaLevel: opts.seaLevel,
		heights,
		waterDistance,
		heightAt: (x, z) => bilinear(heights, x, z),
		waterDistanceAt: (x, z) => bilinear(waterDistance, x, z),
		isLand: (x, z) => bilinear(heights, x, z) >= landingLevel,
	};
}

/* ------------------------------------------------------------ coastline tracing */

/** Marching-squares contour of the shoreline; returns every closed loop it finds. */
export function traceShorelines(field: TerrainField): Vec2[][] {
	return traceContours(field.heights, field.size, field.step, field.origin, field.seaLevel + 0.35);
}

/** Marching squares over any scalar grid; returns every closed loop it can stitch. */
export function traceContours(values: Float32Array, n: number, stepSize: number, origin: number, level: number): Vec2[][] {
	const segs: [number, number, number, number][] = [];
	const cornerValue = (ix: number, iz: number) => values[iz * n + ix] - level;
	const lerpEdge = (ax: number, az: number, bx: number, bz: number, va: number, vb: number): Vec2 => {
		const t = Math.abs(va - vb) < EPS ? 0.5 : clamp(va / (va - vb), 0, 1);
		return { x: ax + (bx - ax) * t, z: az + (bz - az) * t };
	};

	for (let iz = 0; iz < n - 1; iz += 1) {
		for (let ix = 0; ix < n - 1; ix += 1) {
			const x0 = origin + ix * stepSize;
			const z0 = origin + iz * stepSize;
			const x1 = x0 + stepSize;
			const z1 = z0 + stepSize;
			const v00 = cornerValue(ix, iz);
			const v10 = cornerValue(ix + 1, iz);
			const v11 = cornerValue(ix + 1, iz + 1);
			const v01 = cornerValue(ix, iz + 1);
			let code = 0;
			if (v00 > 0) code |= 1;
			if (v10 > 0) code |= 2;
			if (v11 > 0) code |= 4;
			if (v01 > 0) code |= 8;
			if (code === 0 || code === 15) continue;
			const bottom = () => lerpEdge(x0, z0, x1, z0, v00, v10);
			const right = () => lerpEdge(x1, z0, x1, z1, v10, v11);
			const top = () => lerpEdge(x0, z1, x1, z1, v01, v11);
			const left = () => lerpEdge(x0, z0, x0, z1, v00, v01);
			const push = (a: Vec2, b: Vec2) => segs.push([a.x, a.z, b.x, b.z]);
			switch (code) {
				case 1:
				case 14:
				push(left(), bottom());
				break;
				case 2:
				case 13:
				push(bottom(), right());
				break;
				case 3:
				case 12:
				push(left(), right());
				break;
				case 4:
				case 11:
				push(right(), top());
				break;
				case 6:
				case 9:
				push(bottom(), top());
				break;
				case 7:
				case 8:
				push(left(), top());
				break;
				case 5:
				push(left(), top());
				push(bottom(), right());
				break;
				case 10:
				push(left(), bottom());
				push(right(), top());
				break;
				default:
				break;
			}
		}
	}

	// Stitch segments into loops by matching quantised endpoints.
	const key = (x: number, z: number) => `${Math.round(x * 8)}:${Math.round(z * 8)}`;
	const adjacency = new Map<string, number[]>();
	segs.forEach((s, i) => {
		const ka = key(s[0], s[1]);
		const kb = key(s[2], s[3]);
		if (!adjacency.has(ka)) adjacency.set(ka, []);
		if (!adjacency.has(kb)) adjacency.set(kb, []);
		(adjacency.get(ka) as number[]).push(i);
		(adjacency.get(kb) as number[]).push(i);
	});

	const used = new Uint8Array(segs.length);
	const loops: Vec2[][] = [];
	for (let i = 0; i < segs.length; i += 1) {
		if (used[i]) continue;
		used[i] = 1;
		const loop: Vec2[] = [{ x: segs[i][0], z: segs[i][1] }, { x: segs[i][2], z: segs[i][3] }];
		let guard = 0;
		while (guard < segs.length * 4) {
			guard += 1;
			const tail = loop[loop.length - 1];
			const head = loop[0];
			if (loop.length > 1 && key(tail.x, tail.z) === key(head.x, head.z)) break;
			const candidates = adjacency.get(key(tail.x, tail.z)) || [];
			let advanced = false;
			for (const ci of candidates) {
				if (used[ci]) continue;
				const s = segs[ci];
				const aMatched = key(s[0], s[1]) === key(tail.x, tail.z);
				const bMatched = key(s[2], s[3]) === key(tail.x, tail.z);
				if (!aMatched && !bMatched) continue;
				used[ci] = 1;
				loop.push(aMatched ? { x: s[2], z: s[3] } : { x: s[0], z: s[1] });
				advanced = true;
				break;
			}
			if (!advanced) break;
		}
		if (loop.length > 8) {
			loop.pop();
			loops.push(loop);
		}
	}
	return loops;
}

/** Picks the shoreline loop that encloses the spawn and returns a smoothed island outline. */
export function selectIslandOutline(loops: Vec2[][], spawnX: number, spawnZ: number): Vec2[] {
	let best: Vec2[] = [];
	let bestArea = -1;
	for (const loop of loops) {
		if (!pointInPolygon(spawnX, spawnZ, loop)) continue;
		const area = polygonArea(loop);
		if (area > bestArea) {
			bestArea = area;
			best = loop;
		}
	}
	if (best.length === 0) {
		for (const loop of loops) {
			const area = polygonArea(loop);
			if (area > bestArea) {
				bestArea = area;
				best = loop;
			}
		}
	}
	const simplified = simplifyPolyline(best, 6, true);
	return chaikin(simplified, 2, true);
}

/** Walks inland along the shoreline normals until the requested distance-to-water. */
export function coastalRingAtDistance(field: TerrainField, targetDistance: number, spawn?: Vec2): Vec2[] {
// The ring is the iso-contour of the distance-to-water field: a constant inland offset that
// follows bays, peninsulas and capes without ever cutting a corner or leaving dry land.
const loops = traceContours(field.waterDistance, field.size, field.step, field.origin, targetDistance);
if (loops.length === 0) return [];
let best: Vec2[] = [];
if (spawn) {
let bestArea = -1;
for (const loop of loops) {
if (!pointInPolygon(spawn.x, spawn.z, loop)) continue;
const area = polygonArea(loop);
if (area > bestArea) {
bestArea = area;
best = loop;
}
}
}
if (best.length === 0) {
let bestArea = -1;
for (const loop of loops) {
const area = polygonArea(loop);
if (area > bestArea) {
bestArea = area;
best = loop;
}
}
}
if (best.length < 8) return [];
return chaikin(simplifyPolyline(best, 4, true), 2, true);
}

/* --------------------------------------------------------------- road profiles */

/** Builds stations for an at-grade road: smoothed, gradient-capped profile on the ground. */
export function buildGradeProfile(
points: Vec2[],
getHeightAt: (x: number, z: number) => number,
opts: { step: number; smoothRadius: number; maxGradient: number; seaLevel: number; closed?: boolean }
): RoadStation[] {
	const stations = resamplePolyline(points, opts.step, opts.closed);
	if (stations.length < 2) return stations;
	const raw = stations.map((s) => Math.max(getHeightAt(s.x, s.z), opts.seaLevel + 2.2));
	const smoothed = smoothSeries(raw, opts.smoothRadius);
	const limited = limitGradient(smoothed, opts.step, opts.maxGradient);
	limited.forEach((y, i) => {
		stations[i].y = y;
	});
	return stations;
}

/** Deck elevation for viaducts: terrain-following with clearance, blended into both abutments. */
export function buildDeckProfile(
stations: RoadStation[],
getHeightAt: (x: number, z: number) => number,
opts: { clearance: number; maxGradient: number; step: number; anchors?: { index: number; y: number; blend: number }[] }
): RoadStation[] {
	const raw = stations.map((s) => getHeightAt(s.x, s.z) + opts.clearance);
	let deck = smoothSeries(raw, 6);
	for (const anchor of opts.anchors || []) {
		deck = deck.map((y, i) => {
			const d = Math.abs(i - anchor.index) * opts.step;
			const w = 1 - smoothstep(0, anchor.blend, d);
			return lerp(y, anchor.y, w);
		});
	}
	deck = limitGradient(smoothSeries(deck, 4), opts.step, opts.maxGradient);
	deck.forEach((y, i) => {
		stations[i].y = y;
	});
	return stations;
}

/* ------------------------------------------------------------ network construction */

interface RoadSpec {
	id: string;
	kind: RoadKind;
	points: Vec2[];
	halfWidth: number;
	sidewalkWidth: number;
	promenadeWidth?: number;
	closed?: boolean;
	smoothRadius?: number;
	maxGradient?: number;
	elevated?: boolean;
	clearance?: number;
	anchors?: { fraction: number; y: number; blend: number }[];
}

/** Shortest distance from a point to a polyline, sampled at its vertices. */
function distanceToRing(ring: Vec2[], x: number, z: number): number {
	let best = Infinity;
	for (const p of ring) {
		const d = Math.hypot(p.x - x, p.z - z);
		if (d < best) best = d;
	}
	return best;
}

function nearestStationIndex(stations: RoadStation[], x: number, z: number): number {
	let best = 0;
	let bestD = Infinity;
	for (let i = 0; i < stations.length; i += 1) {
		const d = (stations[i].x - x) ** 2 + (stations[i].z - z) ** 2;
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	}
	return best;
}

function islandBounds(island: Vec2[]) {
	let minX = Infinity;
	let maxX = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	for (const p of island) {
		if (p.x < minX) minX = p.x;
		if (p.x > maxX) maxX = p.x;
		if (p.z < minZ) minZ = p.z;
		if (p.z > maxZ) maxZ = p.z;
	}
	return { minX, maxX, minZ, maxZ };
}

/** Walks a line and returns the intervals where the predicate holds. */
function runsWhere(sample: (t: number) => boolean, t0: number, t1: number, step: number): [number, number][] {
	const runs: [number, number][] = [];
	let start: number | null = null;
	for (let t = t0; t <= t1; t += step) {
		const ok = sample(t);
		if (ok && start === null) start = t;
		if (!ok && start !== null) {
			runs.push([start, t - step]);
			start = null;
		}
	}
	if (start !== null) runs.push([start, t1]);
	return runs;
}

export function buildSoutheastRoadNetwork(options: RoadNetworkOptions): RoadNetwork {
	const getHeightAt = options.getHeightAt;
	const seaLevel = options.seaLevel ?? 0;
	const worldHalf = options.worldHalf ?? 4000;
	const field = buildTerrainField(getHeightAt, { seaLevel, worldHalf, step: 16 });
	const loops = traceShorelines(field);
	const island = selectIslandOutline(loops, options.spawn[0], options.spawn[2]);
	const bounds = islandBounds(island);

	const roads: RoadPath[] = [];
	const pads: { x: number; z: number; radius: number; y: number }[] = [];
	const stationStep = 5;

	const commit = (spec: RoadSpec): RoadPath | null => {
		const stations = resamplePolyline(spec.points, stationStep, !!spec.closed);
		if (stations.length < 2) return null;
		if (spec.elevated) {
			buildDeckProfile(stations, getHeightAt, {
				clearance: spec.clearance ?? 8.5,
				maxGradient: spec.maxGradient ?? 0.07,
				step: stationStep,
				anchors: (spec.anchors || []).map((a) => ({
					index: Math.round(clamp(a.fraction, 0, 1) * (stations.length - 1)),
					y: a.y,
					blend: a.blend,
				})),
			});
		} else {
			const graded = buildGradeProfile(stations, getHeightAt, {
				step: stationStep,
				smoothRadius: spec.smoothRadius ?? 9,
				maxGradient: spec.maxGradient ?? 0.08,
				seaLevel,
				closed: !!spec.closed,
			});
			graded.forEach((s, i) => {
				stations[i].y = s.y;
			});
		}
		const corridor = spec.halfWidth + spec.sidewalkWidth + (spec.promenadeWidth ?? 0) + 14;
		const makeRoad = (run: RoadStation[], suffix: string): RoadPath => {
			const road: RoadPath = {
				id: suffix ? `${spec.id}${suffix}` : spec.id,
				kind: spec.kind,
				elevated: !!spec.elevated,
				halfWidth: spec.halfWidth,
				sidewalkWidth: spec.sidewalkWidth,
				promenadeWidth: spec.promenadeWidth ?? 0,
				corridor,
				stations: run,
				length: run[run.length - 1].distance - run[0].distance,
			};
			roads.push(road);
			return road;
		};
		if (spec.elevated) return makeRoad(stations, '');

		// At-grade roads stop at the waterline: split them into runs that stay on dry land.
		const dry = stations.map((st) => getHeightAt(st.x, st.z) >= seaLevel - 0.5);
		// Short wet notches (a river mouth, a tidal cut) are bridged; long ones split the road.
		for (let i = 0; i < dry.length; i += 1) {
			if (dry[i]) continue;
			let j = i;
			while (j < dry.length && !dry[j]) j += 1;
			if (j - i < 5) for (let k = i; k < j; k += 1) dry[k] = true;
			i = j;
		}
		const runs: RoadStation[][] = [];
		let current: RoadStation[] = [];
		for (let i = 0; i < stations.length; i += 1) {
			if (dry[i]) {
				current.push(stations[i]);
			} else {
				if (current.length >= 8) runs.push(current);
				current = [];
			}
		}
		if (current.length >= 8) runs.push(current);
		if (runs.length === 0) return null;
		const built = runs.map((run, i) => makeRoad(run, runs.length > 1 ? `_${i}` : ''));
		return built[0];
	};

	/* 1. Coastal bay boulevard: constant-distance ring hugging the shoreline. */
	const boulevardPoints = smoothClosedPolygon(coastalRingAtDistance(field, 58, { x: options.spawn[0], z: options.spawn[2] }), 4, 2);
	if (boulevardPoints.length > 8) {
		commit({
			id: 'coast_boulevard',
			kind: 'boulevard',
			points: boulevardPoints,
			halfWidth: 9,
			sidewalkWidth: 3.5,
			promenadeWidth: 7,
			closed: true,
			smoothRadius: 11,
		});
	}
	const boulevard = roads.find((r) => r.id === 'coast_boulevard');

	/* 2. Urban grid: orthogonal streets that stop on the boulevard. */
	const spacing = 210;
	const gridMargin = 82;
	const minRun = 150;
	const gridX: number[] = [];
	const gridZ: number[] = [];
	for (let x = Math.ceil(bounds.minX / spacing) * spacing; x <= bounds.maxX; x += spacing) gridX.push(x);
	for (let z = Math.ceil(bounds.minZ / spacing) * spacing; z <= bounds.maxZ; z += spacing) gridZ.push(z);

	const extendToRing = (fixedX: number | null, fixedZ: number | null, end: Vec2): Vec2 => {
		if (!boulevard) return end;
		const station = boulevard.stations[nearestStationIndex(boulevard.stations, end.x, end.z)];
		if (!station) return end;
		const dist = Math.hypot(station.x - end.x, station.z - end.z);
		if (dist > 110) return end;
		const projected = fixedX !== null ? { x: fixedX, z: station.z } : { x: station.x, z: fixedZ as number };
		return Math.hypot(projected.x - end.x, projected.z - end.z) < dist + 6 ? projected : end;
	};

	let streetCount = 0;
	for (const x of gridX) {
		for (const [z0, z1] of runsWhere((z) => field.waterDistanceAt(x, z) >= gridMargin, bounds.minZ, bounds.maxZ, 12)) {
			if (z1 - z0 < minRun) continue;
			commit({
				id: `street_x_${streetCount++}`,
				kind: 'street',
				points: [extendToRing(x, null, { x, z: z0 }), extendToRing(x, null, { x, z: z1 })],
				halfWidth: 7.5,
				sidewalkWidth: 3.2,
			});
		}
	}
	for (const z of gridZ) {
		for (const [x0, x1] of runsWhere((x) => field.waterDistanceAt(x, z) >= gridMargin, bounds.minX, bounds.maxX, 12)) {
			if (x1 - x0 < minRun) continue;
			commit({
				id: `street_z_${streetCount++}`,
				kind: 'street',
				points: [extendToRing(null, z, { x: x0, z }), extendToRing(null, z, { x: x1, z })],
				halfWidth: 7.5,
				sidewalkWidth: 3.2,
			});
		}
	}

	/* 3. Southern port: quay avenue, dock roads and piers. */
	const coastZAt = (x: number): number | null => {
		const midZ = (bounds.minZ + bounds.maxZ) / 2;
		for (let z = midZ; z <= bounds.maxZ + 200; z += 8) {
			if (!field.isLand(x, z)) return z - 8;
		}
		return null;
	};
	const spanX = bounds.maxX - bounds.minX;
	const portXs: number[] = [];
	const portCoastZ: number[] = [];
	for (let x = bounds.minX + spanX * 0.22; x <= bounds.maxX - spanX * 0.18; x += 190) {
		const cz = coastZAt(x);
		if (cz !== null) {
			portXs.push(x);
			portCoastZ.push(cz);
		}
	}
	if (portXs.length >= 3) {
		// Keep the quay parallel to the shore: one deep bay in the sample row must not drag the whole
		// avenue inland, so columns whose shoreline jumps away from the median are dropped.
		const sorted = [...portCoastZ].sort((a, b) => a - b);
		const median = sorted[Math.floor(sorted.length / 2)];
		const cols = portXs
			.map((x, i) => ({ x, z: portCoastZ[i] }))
			.filter((c) => Math.abs(c.z - median) < 260);
		if (cols.length >= 3) {
			const quayPts = catmullRom(cols.map((c) => ({ x: c.x, z: c.z - 58 })), 6);
			commit({ id: 'port_quay', kind: 'port', points: quayPts, halfWidth: 8, sidewalkWidth: 2.4 });
			cols.forEach((c, i) => {
				commit({
					id: `port_dock_${i}`,
					kind: 'port',
					points: [{ x: c.x, z: c.z - 58 }, { x: c.x, z: c.z - 158 }],
					halfWidth: 6,
					sidewalkWidth: 2,
				});
				commit({
					id: `port_pier_${i}`,
					kind: 'pier',
					points: [{ x: c.x, z: c.z - 40 }, { x: c.x, z: c.z + 120 }],
					halfWidth: 5,
					sidewalkWidth: 0,
					elevated: true,
					clearance: 0,
					anchors: [
						{ fraction: 1, y: seaLevel + 2.6, blend: 110 },
						{ fraction: 0, y: seaLevel + 2.6, blend: 70 },
					],
					maxGradient: 0.14,
				});
			});
		}
	}


	/* 4. Elevated highway artery landing every incoming bridge, with interchanges. */
	const landings: { x: number; z: number; y: number; id: string }[] = [];
	for (const bridge of options.bridges) {
		if (bridge.kind === 'rail') continue;
		for (const endpoint of [bridge.start, bridge.end]) {
			const x = endpoint[0];
			const z = endpoint[2];
			if (!field.isLand(x, z)) continue;
			if (field.waterDistanceAt(x, z) > 260) continue;
			if (landings.some((l) => Math.hypot(l.x - x, l.z - z) < 240)) continue;
			landings.push({ x, z, y: Math.max(endpoint[1], seaLevel + 2.5), id: bridge.id });
		}
	}
	const highwayRing = coastalRingAtDistance(field, 330, { x: options.spawn[0], z: options.spawn[2] });
	// Only the abutments that actually reach this ring may be spliced into it: bridges to the other
	// islands would otherwise drag the spline across the whole archipelago.
	const nearRing = landings.filter((l) => distanceToRing(highwayRing, l.x, l.z) < 320);
	if (highwayRing.length > 8 && nearRing.length > 0) {
		const ringStations = resamplePolyline(smoothClosedPolygon(highwayRing, 5, 3), 16, true);
		const anchors = nearRing
			.map((l) => ({ ...l, ring: nearestStationIndex(ringStations, l.x, l.z) }))
			.sort((a, b) => a.ring - b.ring);
		// The artery runs the ring, splicing each bridge landing in at its nearest ring station so
		// the deck physically meets every incoming bridge abutment.
		const stride = Math.max(2, Math.round(60 / 16));
		const waypoints: Vec2[] = [];
		const landingAt = new Map<number, { x: number; z: number }>();
		for (const anchor of anchors) landingAt.set(Math.round(anchor.ring / stride) * stride, anchor);
		for (let i = 0; i < ringStations.length; i += stride) {
			const landing = landingAt.get(i);
			if (landing) waypoints.push({ x: landing.x, z: landing.z });
			else waypoints.push({ x: ringStations[i].x, z: ringStations[i].z });
		}
		waypoints.push({ x: waypoints[0].x, z: waypoints[0].z });
		const spline = catmullRom(waypoints, 8);
		commit({
			id: 'highway_artery',
			kind: 'highway',
			points: spline,
			halfWidth: 8,
			sidewalkWidth: 0,
			elevated: true,
			clearance: 9.5,
			maxGradient: 0.065,
			anchors: anchors.map((a) => {
				const k = waypoints.findIndex((p) => Math.hypot(p.x - a.x, p.z - a.z) < 1e-6);
				return { fraction: k < 0 ? 0 : k / Math.max(1, waypoints.length - 1), y: a.y, blend: 260 };
			}),
		});
	}

	/* 5. Interchange ramps: curved connectors from the artery down onto the grid. */
	const artery = roads.find((r) => r.id === 'highway_artery');
	if (artery) {
		let rampIndex = 0;
		for (const fraction of [0.3, 0.55, 0.78]) {
			const source = artery.stations[Math.floor(artery.stations.length * fraction)];
			if (!source) continue;
			let best: RoadStation | null = null;
			let bestD = Infinity;
			for (const road of roads) {
				if (road.kind !== 'street') continue;
				for (const st of road.stations) {
					const d = Math.hypot(st.x - source.x, st.z - source.z);
					if (d > 150 && d < bestD) {
						bestD = d;
						best = st;
					}
				}
			}
			if (!best) continue;
			const midX = (source.x + best.x) / 2;
			const midZ = (source.z + best.z) / 2;
			const side = Math.sign(source.z - best.z) || 1;
			const curve = catmullRom(
			[
			{ x: source.x, z: source.z },
			{ x: source.x + (midX - source.x) * 0.35, z: source.z + (midZ - source.z) * 0.45 + side * 26 },
			{ x: midX, z: midZ },
			{ x: best.x, z: best.z },
		],
			12
			);
			const groundEnd = getHeightAt(best.x, best.z);
			commit({
				id: `interchange_ramp_${rampIndex++}`,
				kind: 'ramp',
				points: curve,
				halfWidth: 4.6,
				sidewalkWidth: 0,
				elevated: true,
				clearance: 0,
				anchors: [
				{ fraction: 0, y: source.y, blend: 85 },
				{ fraction: 1, y: groundEnd + 0.08, blend: 120 },
			],
				maxGradient: 0.085,
			});
			pads.push({ x: best.x, z: best.z, radius: 20, y: groundEnd });
		}
	}

	/* 6. Intersections and city blocks. */
	const intersections = detectIntersections(roads);
	const blocks: RoadBlock[][] = [];
	for (let i = 0; i < gridX.length - 1; i += 1) {
		for (let j = 0; j < gridZ.length - 1; j += 1) {
			const cx = (gridX[i] + gridX[i + 1]) / 2;
			const cz = (gridZ[j] + gridZ[j + 1]) / 2;
			if (!pointInPolygon(cx, cz, island)) continue;
			if (field.waterDistanceAt(cx, cz) < gridMargin + 28) continue;
			blocks.push([
			{ x: gridX[i], z: gridZ[j] },
			{ x: gridX[i + 1], z: gridZ[j] },
			{ x: gridX[i + 1], z: gridZ[j + 1] },
			{ x: gridX[i], z: gridZ[j + 1] },
		]);
		}
	}

	const lengthM = roads.reduce((sum, r) => sum + r.length, 0);
	return {
		island,
		roads,
		intersections,
		blocks,
		pads,
		seaLevel,
		stats: {
			roads: roads.length,
			atGradeRoads: roads.filter((r) => !r.elevated).length,
			elevatedRoads: roads.filter((r) => r.elevated).length,
			intersections: intersections.length,
			blocks: blocks.length,
			lengthM: Math.round(lengthM),
		},
	};
}

export function detectIntersections(roads: RoadPath[]): RoadIntersection[] {
	const cell = 120;
	const hash = new Map<string, { road: RoadPath; i: number }[]>();
	const keyOf = (x: number, z: number) => `${Math.floor(x / cell)}:${Math.floor(z / cell)}`;
	roads.forEach((road) => {
		if (road.elevated) return;
		for (let i = 0; i < road.stations.length - 1; i += 1) {
			const a = road.stations[i];
			const k = keyOf(a.x, a.z);
			if (!hash.has(k)) hash.set(k, []);
			(hash.get(k) as { road: RoadPath; i: number }[]).push({ road, i });
		}
	});

	const out: RoadIntersection[] = [];
	const seen = new Set<string>();
	const segmentHit = (a: RoadStation, b: RoadStation, c: RoadStation, d: RoadStation) => {
		const rX = b.x - a.x;
		const rZ = b.z - a.z;
		const sX = d.x - c.x;
		const sZ = d.z - c.z;
		const denom = rX * sZ - rZ * sX;
		if (Math.abs(denom) < 1e-9) return null;
		const t = ((c.x - a.x) * sZ - (c.z - a.z) * sX) / denom;
		const u = ((c.x - a.x) * rZ - (c.z - a.z) * rX) / denom;
		if (t < 0 || t > 1 || u < 0 || u > 1) return null;
		return { x: a.x + rX * t, z: a.z + rZ * t, angle: Math.atan2(sZ, sX) - Math.atan2(rZ, rX) };
	};

	roads.forEach((roadA) => {
		if (roadA.elevated) return;
		for (let i = 0; i < roadA.stations.length - 1; i += 1) {
			const a = roadA.stations[i];
			const b = roadA.stations[i + 1];
			const neighbours = hash.get(keyOf(a.x, a.z)) || [];
			for (const entry of neighbours) {
				if (entry.road === roadA) continue;
				const c = entry.road.stations[entry.i];
				const d = entry.road.stations[entry.i + 1];
				const hit = segmentHit(a, b, c, d);
				if (!hit) continue;
				const pair = [roadA.id, entry.road.id].sort().join('|');
				const key = `${Math.round(hit.x / 14)}:${Math.round(hit.z / 14)}:${pair}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push({ x: hit.x, z: hit.z, roadA: roadA.id, roadB: entry.road.id, angle: hit.angle });
			}
		}
	});
	return out;
}

/* ------------------------------------------------------------------- grading pass */

export interface GradingOptions {
	gridRes: number;
	worldSize: number;
	seaLevel: number;
	blend?: number;
	maxCut?: number;
	pads?: { x: number; z: number; radius: number; y: number }[];
}

export interface GradingReport {
	gradedVertices: number;
	corridorVertices: number;
	maxCut: number;
	maxFill: number;
}

/**
* Pulls the shared heightfield toward the road profiles. It edits the very grid the render mesh
* and the Cannon heightfield are built from, so a graded road is graded for physics as well.
*/
export function gradeTerrainForRoads(grid: number[][], network: RoadNetwork, opts: GradingOptions): GradingReport {
	const blend = opts.blend ?? 46;
	const maxCut = opts.maxCut ?? 14;
	const cell = 48;
	type Entry = { x: number; z: number; y: number; corridor: number };
	const buckets = new Map<string, Entry[]>();
	const keyOf = (x: number, z: number) => `${Math.floor(x / cell)}:${Math.floor(z / cell)}`;
	for (const road of network.roads) {
		if (road.elevated) continue;
		// One probe every ~10 m is ample at a 46 m falloff.
		for (let i = 0; i < road.stations.length; i += 2) {
			const st = road.stations[i];
			const k = keyOf(st.x, st.z);
			if (!buckets.has(k)) buckets.set(k, []);
			(buckets.get(k) as Entry[]).push({ x: st.x, z: st.z, y: st.y, corridor: road.corridor });
		}
	}

	const size = opts.worldSize / opts.gridRes;
	const half = opts.worldSize / 2;
	let graded = 0;
	let corridor = 0;
	let maxCutSeen = 0;
	let maxFillSeen = 0;

	for (let zi = 0; zi <= opts.gridRes; zi += 1) {
		for (let xi = 0; xi <= opts.gridRes; xi += 1) {
			const x = -half + xi * size;
			const z = -half + zi * size;
			const original = grid[zi][xi];
			if (original < opts.seaLevel + 0.5) continue;

			let targetY = NaN;
			let weight = 0;
			const bx = Math.floor(x / cell);
			const bz = Math.floor(z / cell);
			for (let oz = -1; oz <= 1; oz += 1) {
				for (let ox = -1; ox <= 1; ox += 1) {
					const bucket = buckets.get(`${bx + ox}:${bz + oz}`);
					if (!bucket) continue;
					for (const entry of bucket) {
						const d = Math.hypot(entry.x - x, entry.z - z);
						if (d > entry.corridor + blend) continue;
						const w = d <= entry.corridor ? 1 : 1 - smoothstep(entry.corridor, entry.corridor + blend, d);
						if (w > weight) {
							weight = w;
							targetY = entry.y;
						}
					}
				}
			}
			for (const pad of opts.pads || []) {
				const d = Math.hypot(pad.x - x, pad.z - z);
				if (d > pad.radius + blend) continue;
				const w = d <= pad.radius ? 1 : 1 - smoothstep(pad.radius, pad.radius + blend, d);
				if (w > weight) {
					weight = w;
					targetY = pad.y;
				}
			}
			if (!Number.isFinite(targetY) || weight <= 0.001) continue;

			const clampedTarget = clamp(targetY, original - maxCut, original + maxCut);
			const delta = (clampedTarget - original) * weight;
			if (Math.abs(delta) < 0.01) continue;
			grid[zi][xi] = Math.round((original + delta) * 10) / 10;
			graded += 1;
			if (weight > 0.85) corridor += 1;
			if (delta > 0) maxFillSeen = Math.max(maxFillSeen, delta);
			else maxCutSeen = Math.max(maxCutSeen, -delta);
		}
	}

	return { gradedVertices: graded, corridorVertices: corridor, maxCut: maxCutSeen, maxFill: maxFillSeen };
}

/* ------------------------------------------------------------------ mesh building */

export interface RoadMeshOptions {
	/** Post-grading height lookup: the asphalt is glued to the graded ground. */
	getHeightAt: (x: number, z: number) => number;
	asphaltLift?: number;
	markingLift?: number;
	curbHeight?: number;
	pillarSpacing?: number;
	sidewalkColliders?: boolean;
}

export interface RoadCollider {
	kind: 'deck' | 'pillar' | 'sidewalk';
	x: number;
	y: number;
	z: number;
	halfX: number;
	halfY: number;
	halfZ: number;
	yaw: number;
}

export interface RoadMeshSet {
	asphalt: THREE.BufferGeometry;
	markings: THREE.BufferGeometry;
	sidewalk: THREE.BufferGeometry;
	curb: THREE.BufferGeometry;
	structure: THREE.BufferGeometry;
	colliders: RoadCollider[];
	stats: {
		asphaltQuads: number;
		markingQuads: number;
		sidewalkQuads: number;
		pillars: number;
		deckSegments: number;
		colliders: number;
		collidersByKind: { deck: number; pillar: number; sidewalk: number };
	};
}

class MeshBucket {
	positions: number[] = [];
	normals: number[] = [];
	uvs: number[] = [];
	colors: number[] = [];
	indices: number[] = [];

	get quadCount(): number {
		return this.indices.length / 6;
	}

	quad(
	ax: number, ay: number, az: number,
	bx: number, by: number, bz: number,
	cx: number, cy: number, cz: number,
	dx: number, dy: number, dz: number,
	color?: [number, number, number]
	): void {
		const base = this.positions.length / 3;
		// normal from the (a,b,c) triangle
		const ux = bx - ax;
		const uy = by - ay;
		const uz = bz - az;
		const vx = cx - ax;
		const vy = cy - ay;
		const vz = cz - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz) || 1;
		nx /= len;
		ny /= len;
		nz /= len;
		this.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
		for (let i = 0; i < 4; i += 1) this.normals.push(nx, ny, nz);
		if (color) for (let i = 0; i < 4; i += 1) this.colors.push(color[0], color[1], color[2]);
		this.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
		this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
	}

	box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, yaw: number): void {
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		const px = (lx: number, lz: number) => cx + lx * c + lz * s;
		const pz = (lx: number, lz: number) => cz - lx * s + lz * c;
		const x0 = -hx;
		const x1 = hx;
		const z0 = -hz;
		const z1 = hz;
		const y0 = cy - hy;
		const y1 = cy + hy;
		// sides
		this.quad(px(x0, z0), y0, pz(x0, z0), px(x1, z0), y0, pz(x1, z0), px(x1, z0), y1, pz(x1, z0), px(x0, z0), y1, pz(x0, z0));
		this.quad(px(x1, z0), y0, pz(x1, z0), px(x1, z1), y0, pz(x1, z1), px(x1, z1), y1, pz(x1, z1), px(x1, z0), y1, pz(x1, z0));
		this.quad(px(x1, z1), y0, pz(x1, z1), px(x0, z1), y0, pz(x0, z1), px(x0, z1), y1, pz(x0, z1), px(x1, z1), y1, pz(x1, z1));
		this.quad(px(x0, z1), y0, pz(x0, z1), px(x0, z0), y0, pz(x0, z0), px(x0, z0), y1, pz(x0, z0), px(x0, z1), y1, pz(x0, z1));
		// top + bottom
		this.quad(px(x0, z0), y1, pz(x0, z0), px(x0, z1), y1, pz(x0, z1), px(x1, z1), y1, pz(x1, z1), px(x1, z0), y1, pz(x1, z0));
		this.quad(px(x1, z0), y0, pz(x1, z0), px(x1, z1), y0, pz(x1, z1), px(x0, z1), y0, pz(x0, z1), px(x0, z0), y0, pz(x0, z0));
	}

	toGeometry(name: string): THREE.BufferGeometry {
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
		geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
		geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
		if (this.colors.length) geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
		geo.setIndex(this.indices);
		geo.computeBoundingSphere();
		geo.name = name;
		return geo;
	}
}

/** Spatial hash over every at-grade station, used to trim sidewalks at junctions. */
class StationIndex {
	private buckets = new Map<string, { x: number; z: number; half: number; roadId: string }[]>();
	private cell = 24;

	add(x: number, z: number, half: number, roadId: string): void {
		const k = `${Math.floor(x / this.cell)}:${Math.floor(z / this.cell)}`;
		if (!this.buckets.has(k)) this.buckets.set(k, []);
		(this.buckets.get(k) as { x: number; z: number; half: number; roadId: string }[]).push({ x, z, half, roadId });
	}

	/** Smallest clearance to a station of another road, minus that road's half width. */
	clearance(x: number, z: number, excludeRoadId: string): number {
		const bx = Math.floor(x / this.cell);
		const bz = Math.floor(z / this.cell);
		let best = Infinity;
		for (let oz = -1; oz <= 1; oz += 1) {
			for (let ox = -1; ox <= 1; ox += 1) {
				const bucket = this.buckets.get(`${bx + ox}:${bz + oz}`);
				if (!bucket) continue;
				for (const entry of bucket) {
					if (entry.roadId === excludeRoadId) continue;
					const d = Math.hypot(entry.x - x, entry.z - z) - entry.half;
					if (d < best) best = d;
				}
			}
		}
		return best;
	}
}

export function buildRoadMeshes(network: RoadNetwork, opts: RoadMeshOptions): RoadMeshSet {
	const getHeightAt = opts.getHeightAt;
	const asphaltLift = opts.asphaltLift ?? 0.06;
	const markingLift = opts.markingLift ?? 0.12;
	const curbHeight = opts.curbHeight ?? 0.16;
	const pillarSpacing = opts.pillarSpacing ?? 42;
	const wantSidewalkColliders = opts.sidewalkColliders !== false;

	const asphalt = new MeshBucket();
	const markings = new MeshBucket();
	const sidewalk = new MeshBucket();
	const curb = new MeshBucket();
	const structure = new MeshBucket();
	const colliders: RoadCollider[] = [];
	interface SidewalkRun {
		startX: number;
		startZ: number;
		endX: number;
		endZ: number;
		yaw: number;
		length: number;
		sumY: number;
		count: number;
	}
	const sidewalkRuns = new Map<string, SidewalkRun>();

	let pillarCount = 0;
	let deckSegments = 0;

	const index = new StationIndex();
	for (const road of network.roads) {
		if (road.elevated) continue;
		for (const st of road.stations) index.add(st.x, st.z, road.halfWidth, road.id);
	}
	const clearanceToOthers = (x: number, z: number, selfId: string) => index.clearance(x, z, selfId);

	// Staggered asphalt heights keep coplanar overlaps at junctions from z-fighting.
	const atGradeRoads = network.roads.filter((r) => !r.elevated);
	const liftFor = (road: RoadPath) => {
		const i = atGradeRoads.indexOf(road);
		return asphaltLift + Math.max(0, i) * 0.0025;
	};

	const intersectionsFor = new Map<string, RoadIntersection[]>();
	for (const it of network.intersections) {
		for (const id of [it.roadA, it.roadB]) {
			if (!intersectionsFor.has(id)) intersectionsFor.set(id, []);
			(intersectionsFor.get(id) as RoadIntersection[]).push(it);
		}
	}
	const halfWidthOf = new Map<string, number>();
	for (const road of network.roads) halfWidthOf.set(road.id, road.halfWidth);

	/** True when the point sits inside another road's carriageway (junction box). */
	const insideJunction = (x: number, z: number, road: RoadPath, margin: number): boolean => {
		const list = intersectionsFor.get(road.id);
		if (!list) return false;
		for (const it of list) {
			const otherHalf = halfWidthOf.get(it.roadA === road.id ? it.roadB : it.roadA) ?? 8;
			if (Math.hypot(it.x - x, it.z - z) < otherHalf + margin) return true;
		}
		return false;
	};

	for (const road of network.roads) {
		const stations = road.stations;
		const n = stations.length;
		const hw = road.halfWidth;
		const closed = road.kind === 'boulevard';
		const segments = closed ? n : n - 1;
		const lift = road.elevated ? 0 : liftFor(road);
		const surfaceY = (st: RoadStation, lateral: number) =>
		road.elevated ? st.y : getHeightAt(st.x + st.norX * lateral, st.z + st.norZ * lateral) + lift;

		for (let i = 0; i < segments; i += 1) {
			const a = stations[i];
			const b = stations[(i + 1) % n];
			const segLen = Math.hypot(b.x - a.x, b.z - a.z);
			if (segLen < 0.2) continue;

			/* carriageway */
			for (const [l0, l1] of [[-hw, 0], [0, hw]] as [number, number][]) {
				asphalt.quad(
				a.x + a.norX * l0, surfaceY(a, l0), a.z + a.norZ * l0,
				a.x + a.norX * l1, surfaceY(a, l1), a.z + a.norZ * l1,
				b.x + b.norX * l1, surfaceY(b, l1), b.z + b.norZ * l1,
				b.x + b.norX * l0, surfaceY(b, l0), b.z + b.norZ * l0
				);
			}

			/* sidewalks, trimmed at junctions and clipped to dry land */
			if (road.sidewalkWidth > 0 || road.promenadeWidth > 0) {
				for (const side of [-1, 1] as const) {
					const width = side > 0 && road.promenadeWidth > 0 ? road.promenadeWidth : road.sidewalkWidth;
					if (width <= 0) continue;
					const inner = side * hw;
					const outer = side * (hw + width);
					const midLat = (inner + outer) / 2;
					const mx = (a.x + b.x) / 2 + a.norX * midLat;
					const mz = (a.z + b.z) / 2 + a.norZ * midLat;
					if (clearanceToOthers(mx, mz, road.id) < 2.6) continue;
					if (insideJunction(mx, mz, road, 1.5)) continue;
					if (road.elevated) continue;
					const topA = getHeightAt(a.x + a.norX * midLat, a.z + a.norZ * midLat) + lift + curbHeight;
					const topB = getHeightAt(b.x + b.norX * midLat, b.z + b.norZ * midLat) + lift + curbHeight;
					sidewalk.quad(
					a.x + a.norX * inner, topA, a.z + a.norZ * inner,
					a.x + a.norX * outer, topA, a.z + a.norZ * outer,
					b.x + b.norX * outer, topB, b.z + b.norZ * outer,
					b.x + b.norX * inner, topB, b.z + b.norZ * inner
					);
					const innerA = surfaceY(a, inner);
					const innerB = surfaceY(b, inner);
					curb.quad(
					a.x + a.norX * inner, innerA, a.z + a.norZ * inner,
					b.x + b.norX * inner, innerB, b.z + b.norZ * inner,
					b.x + b.norX * inner, topB, b.z + b.norZ * inner,
					a.x + a.norX * inner, topA, a.z + a.norZ * inner
					);
					if (wantSidewalkColliders) {
						const key = `${road.id}:${side}`;
						const run = sidewalkRuns.get(key);
						const yaw = Math.atan2(a.dirX, a.dirZ);
						const straight = !!run && Math.abs(((yaw - run.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.05;
						if (run && straight && run.length + segLen <= 110) {
							run.endX = b.x + b.norX * midLat;
							run.endZ = b.z + b.norZ * midLat;
							run.length += segLen;
							run.sumY += topB;
							run.count += 1;
						} else {
							if (run) flushSidewalkRun(colliders, run, width);
							sidewalkRuns.set(key, {
								startX: a.x + a.norX * midLat,
								startZ: a.z + a.norZ * midLat,
								endX: b.x + b.norX * midLat,
								endZ: b.z + b.norZ * midLat,
								yaw,
								length: segLen,
								sumY: topA + topB,
								count: 2,
							});
						}
					}
				}
			}

			/* lane markings */
			if (road.kind !== 'pier') {
				const edgeLat = hw - 0.45;
				for (const side of [-1, 1] as const) {
					const lat = side * edgeLat;
					if (insideJunction((a.x + b.x) / 2 + a.norX * lat, (a.z + b.z) / 2 + a.norZ * lat, road, 3.2)) continue;
					stripe(markings, a, b, lat - 0.08, lat + 0.08, markingLift, road, getHeightAt);
				}
				if (road.kind === 'street' || road.kind === 'boulevard' || road.kind === 'port') {
					if (!insideJunction((a.x + b.x) / 2, (a.z + b.z) / 2, road, 3.2)) {
						const dashed = road.kind === 'street';
						const phase = a.distance % 10;
						const drawIt = !dashed || phase < 5;
						if (drawIt) {
							if (dashed) {
								stripe(markings, a, b, -0.1, 0.1, markingLift, road, getHeightAt, YELLOW);
							} else {
								stripe(markings, a, b, -0.28, -0.1, markingLift, road, getHeightAt, YELLOW);
								stripe(markings, a, b, 0.1, 0.28, markingLift, road, getHeightAt, YELLOW);
							}
						}
					}
				}
			}

			/* viaduct structure: deck slab, parapets and pillars */
			if (road.elevated) {
				const deckBottomA = a.y - 0.9;
				const deckBottomB = b.y - 0.9;
				for (const side of [-1, 1] as const) {
					const lat = side * hw;
					structure.quad(
					a.x + a.norX * lat, deckBottomA, a.z + a.norZ * lat,
					b.x + b.norX * lat, deckBottomB, b.z + b.norZ * lat,
					b.x + b.norX * lat, b.y, b.z + b.norZ * lat,
					a.x + a.norX * lat, a.y, a.z + a.norZ * lat
					);
					const bx = side * (hw - 0.25);
					const pA = a.y + 0.95;
					const pB = b.y + 0.95;
					const inner = side * (hw - 0.55);
					structure.quad(
					a.x + a.norX * inner, pA, a.z + a.norZ * inner,
					b.x + b.norX * inner, pB, b.z + b.norZ * inner,
					b.x + b.norX * bx, pB, b.z + b.norZ * bx,
					a.x + a.norX * bx, pA, a.z + a.norZ * bx
					);
					structure.quad(
					a.x + a.norX * bx, pA, a.z + a.norZ * bx,
					b.x + b.norX * bx, pB, b.z + b.norZ * bx,
					b.x + b.norX * bx, b.y, b.z + b.norZ * bx,
					a.x + a.norX * bx, a.y, a.z + a.norZ * bx
					);
				}
				deckSegments += 1;
				// One physics slab every four stations: the deck is smooth and this keeps the
				// static body count in the hundreds instead of the thousands.
				if (i % 4 === 0) {
					colliders.push({
						kind: 'deck',
						x: (a.x + b.x) / 2,
						y: (a.y + b.y) / 2 - 0.45,
						z: (a.z + b.z) / 2,
						halfX: hw,
						halfY: 0.45,
						halfZ: segLen * 2 + 0.4,
						yaw: Math.atan2(a.dirX, a.dirZ),
					});
				}

				const groundA = getHeightAt(a.x, a.z);
				const clearanceA = a.y - groundA;
				if (clearanceA > 1.6 && i % Math.max(2, Math.round(pillarSpacing / segLen)) === 0) {
					pillarCount += 1;
					const h = clearanceA - 0.9;
					structure.box(a.x, groundA + h / 2, a.z, 0.85, h / 2, 0.85, Math.atan2(a.dirX, a.dirZ));
					// pier cap
					structure.box(a.x, a.y - 1.15, a.z, hw * 0.8, 0.25, 1.1, Math.atan2(a.dirX, a.dirZ));
					colliders.push({
						kind: 'pillar',
						x: a.x,
						y: groundA + h / 2,
						z: a.z,
						halfX: 0.85,
						halfY: h / 2,
						halfZ: 0.85,
						yaw: Math.atan2(a.dirX, a.dirZ),
					});
				}
			}
		}
		for (const [key, run] of sidewalkRuns) {
			if (!key.startsWith(`${road.id}:`)) continue;
			flushSidewalkRun(colliders, run, road.promenadeWidth || road.sidewalkWidth);
			sidewalkRuns.delete(key);
		}
	}

	/* zebra crossings + stop bars at every junction */
	const roadById = new Map<string, RoadPath>();
	for (const road of network.roads) roadById.set(road.id, road);
	for (const it of network.intersections) {
		for (const [selfId, otherId] of [
		[it.roadA, it.roadB],
		[it.roadB, it.roadA],
	] as [string, string][]) {
			const road = roadById.get(selfId);
			if (!road || road.elevated) continue;
			const otherHalf = roadById.get(otherId)?.halfWidth ?? 8;
			const station = road.stations[nearestStationIndex(road.stations, it.x, it.z)];
			if (!station) continue;
			for (const sign of [-1, 1] as const) {
				const offset = otherHalf + 3.6;
				const cx = it.x + station.dirX * offset * sign;
				const cz = it.z + station.dirZ * offset * sign;
				for (let lat = -(road.halfWidth - 0.9); lat <= road.halfWidth - 0.9; lat += 1.15) {
					const lx = cx + station.norX * lat;
					const lz = cz + station.norZ * lat;
					const y = getHeightAt(lx, lz) + markingLift + 0.01;
					const dx = station.dirX * 1.3;
					const dz = station.dirZ * 1.3;
					const nx = station.norX * 0.32;
					const nz = station.norZ * 0.32;
				markings.quad(
					lx - dx - nx, y, lz - dz - nz,
					lx + dx - nx, y, lz + dz - nz,
					lx + dx + nx, y, lz + dz + nz,
					lx - dx + nx, y, lz - dz + nz,
					[1, 1, 1]
				);
				}
			}
		}
	}

	return {
		asphalt: asphalt.toGeometry('RoadAsphalt'),
		markings: markings.toGeometry('RoadMarkings'),
		sidewalk: sidewalk.toGeometry('RoadSidewalk'),
		curb: curb.toGeometry('RoadCurb'),
		structure: structure.toGeometry('RoadStructure'),
		colliders,
		stats: {
			asphaltQuads: asphalt.quadCount,
			markingQuads: markings.quadCount,
			sidewalkQuads: sidewalk.quadCount,
			pillars: pillarCount,
			deckSegments,
			colliders: colliders.length,
			collidersByKind: {
				deck: colliders.filter((c) => c.kind === 'deck').length,
				pillar: colliders.filter((c) => c.kind === 'pillar').length,
				sidewalk: colliders.filter((c) => c.kind === 'sidewalk').length,
			},
		},
	};
}

/** Emits one collider for a straight run of sidewalk. */
function flushSidewalkRun(
colliders: RoadCollider[],
run: { startX: number; startZ: number; endX: number; endZ: number; length: number; sumY: number; count: number },
width: number
): void {
	if (run.length < 14) return;
	const dx = run.endX - run.startX;
	const dz = run.endZ - run.startZ;
	const span = Math.hypot(dx, dz);
	if (span < 3) return;
	colliders.push({
		kind: 'sidewalk',
		x: (run.startX + run.endX) / 2,
		y: run.sumY / run.count - 0.18,
		z: (run.startZ + run.endZ) / 2,
		halfX: width / 2,
		halfY: 0.18,
		halfZ: span / 2,
		yaw: Math.atan2(dx, dz),
	});
}

/** Paints a longitudinal stripe between two lateral offsets. */
function stripe(
bucket: MeshBucket,
a: RoadStation,
b: RoadStation,
latFrom: number,
latTo: number,
lift: number,
road: RoadPath,
getHeightAt: (x: number, z: number) => number,
color: [number, number, number] = [1, 1, 1]
): void {
	const y = (st: RoadStation, lat: number) =>
	road.elevated ? st.y + lift : getHeightAt(st.x + st.norX * lat, st.z + st.norZ * lat) + lift;
	const ay0 = y(a, latFrom);
	const ay1 = y(a, latTo);
	const by0 = y(b, latFrom);
	const by1 = y(b, latTo);
	bucket.quad(
	a.x + a.norX * latFrom, ay0, a.z + a.norZ * latFrom,
	a.x + a.norX * latTo, ay1, a.z + a.norZ * latTo,
	b.x + b.norX * latTo, by1, b.z + b.norZ * latTo,
	b.x + b.norX * latFrom, by0, b.z + b.norZ * latFrom,
	color
	);
}
