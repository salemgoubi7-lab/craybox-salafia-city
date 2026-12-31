import * as THREE from 'three';
import { BridgeSpan, PlanRoadChain, classifyBiome } from './CrayboxBlueprint';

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
	/** True only for the rings that really close on themselves. */
	closed?: boolean;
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
	/** Centre-line chains traced from the layout plan (the authoritative 4-island network). */
	planRoads?: PlanRoadChain[];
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
/**
 * Caps the rate of change of the gradient (a vertical curve). A heightfield sampled every 25 m
 * cannot follow a profile that kinks: the chord cuts under the asphalt and grass pokes through.
 */
export function limitCurvature(values: number[], step: number, maxCurvature: number): number[] {
	const out = values.slice();
	if (out.length < 3) return out;
	const maxSecond = maxCurvature * step * step;
	for (let pass = 0; pass < 12; pass += 1) {
		let changed = false;
		for (let i = 1; i < out.length - 1; i += 1) {
			const second = out[i + 1] - 2 * out[i] + out[i - 1];
			const excess = Math.abs(second) - maxSecond;
			if (excess <= 0) continue;
			const sign = Math.sign(second);
			out[i] += (sign * excess) / 2;
			out[i - 1] -= (sign * excess) / 8;
			out[i + 1] -= (sign * excess) / 8;
			changed = true;
		}
		if (!changed) break;
	}
	return out;
}

export function limitGradient(values: number[], step: number, maxGradient: number): number[] {
	const out = values.slice();
	const maxDelta = Math.abs(maxGradient) * step;
	for (let pass = 0; pass < 2; pass += 1) {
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
	const curved = limitCurvature(smoothed, opts.step, 0.0022);
	const limited = limitGradient(curved, opts.step, opts.maxGradient);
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
	// Anchors may pull the deck below the hillside it crosses; re-lift it so a viaduct never
	// dives into a slope, then let the gradient limiter spread the correction.
	for (let pass = 0; pass < 2; pass += 1) {
		let changed = false;
		for (let i = 0; i < deck.length; i += 1) {
			const nearAnchor = (opts.anchors || []).some((a) => Math.abs(i - a.index) * opts.step < 45);
			if (nearAnchor) continue;
			const ground = getHeightAt(stations[i].x, stations[i].z);
			const floor = ground + Math.max(3.5, opts.clearance * 0.45);
			if (deck[i] < floor) {
				deck[i] = floor;
				changed = true;
			}
		}
		if (!changed) break;
		deck = limitGradient(smoothSeries(deck, 3), opts.step, opts.maxGradient);
	}
	deck.forEach((y, i) => {
		stations[i].y = y;
	});
	return stations;
}

/* --------------------------------------------------------------- zone helpers */

function segmentDistance2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
	const dx = bx - ax;
	const dz = bz - az;
	const len2 = dx * dx + dz * dz;
	let t = len2 < EPS ? 0 : ((px - ax) * dx + (pz - az) * dz) / len2;
	t = t < 0 ? 0 : t > 1 ? 1 : t;
	return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function distanceToPolyline(points: Vec2[], x: number, z: number): number {
	let best = Infinity;
	for (let i = 1; i < points.length; i += 1) {
		const d = segmentDistance2D(x, z, points[i - 1].x, points[i - 1].z, points[i].x, points[i].z);
		if (d < best) best = d;
	}
	return best;
}

/** Closest point on a polyline, with the arc position of the segment that owns it. */
export function projectOnPolyline(points: Vec2[], x: number, z: number): { x: number; z: number; dist: number; index: number } {
	let best = { x: points[0].x, z: points[0].z, dist: Infinity, index: 0 };
	for (let i = 1; i < points.length; i += 1) {
		const a = points[i - 1];
		const b = points[i];
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const len2 = dx * dx + dz * dz;
		let t = len2 < EPS ? 0 : ((x - a.x) * dx + (z - a.z) * dz) / len2;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const px = a.x + dx * t;
		const pz = a.z + dz * t;
		const d = Math.hypot(x - px, z - pz);
		if (d < best.dist) best = { x: px, z: pz, dist: d, index: i };
	}
	return best;
}

/**
 * Rings come out of the marching squares with an arbitrary winding. Flip them so the
 * +normal side (where the promenade is built) always faces the water.
 */
export function orientRingToWater(points: Vec2[], field: TerrainField): Vec2[] {
	if (points.length < 8) return points;
	let plus = 0;
	let minus = 0;
	for (let i = 0; i < points.length; i += Math.max(1, Math.floor(points.length / 24))) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
		const nx = -(b.z - a.z) / len;
		const nz = (b.x - a.x) / len;
		plus += field.waterDistanceAt(a.x + nx * 12, a.z + nz * 12);
		minus += field.waterDistanceAt(a.x - nx * 12, a.z - nz * 12);
	}
	return plus <= minus ? points : points.slice().reverse();
}

/** Seaward unit normal at a station, resolved from the distance-to-water field. */
function seawardNormal(x: number, z: number, nx: number, nz: number, field: TerrainField): Vec2 {
	const ahead = field.waterDistanceAt(x + nx * 14, z + nz * 14);
	const behind = field.waterDistanceAt(x - nx * 14, z - nz * 14);
	const sign = ahead <= behind ? 1 : -1;
	return { x: nx * sign, z: nz * sign };
}

/** Groups a polyline into the runs of consecutive samples that satisfy `test`. */
function runsInside(points: Vec2[], test: (x: number, z: number) => boolean): Vec2[][] {
	const runs: Vec2[][] = [];
	let current: Vec2[] = [];
	for (const p of points) {
		if (test(p.x, p.z)) {
			current.push(p);
		} else if (current.length) {
			if (current.length > 1) runs.push(current);
			current = [];
		}
	}
	if (current.length > 1) runs.push(current);
	return runs;
}

/** Longest cyclic run of station indices satisfying `test`. */
function longestCyclicRun(count: number, test: (i: number) => boolean): { start: number; length: number } {
	let best = { start: 0, length: 0 };
	let runStart = -1;
	let runLen = 0;
	for (let k = 0; k < count * 2; k += 1) {
		const i = k % count;
		if (test(i)) {
			if (runStart < 0) runStart = k;
			runLen += 1;
			if (runLen > best.length) best = { start: runStart % count, length: runLen };
		} else {
			runStart = -1;
			runLen = 0;
		}
		if (best.length >= count) break;
	}
	return { start: best.start, length: Math.min(best.length, count) };
}

/** Interpolated surface elevation of a road at an arbitrary point (nearest segment). */
export function profileYAt(road: RoadPath, x: number, z: number): number {
	const stations = road.stations;
	let best = stations[0].y;
	let bestDist = Infinity;
	for (let i = 0; i < stations.length - 1; i += 1) {
		const a = stations[i];
		const b = stations[i + 1];
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const len2 = dx * dx + dz * dz;
		let t = len2 < EPS ? 0 : ((x - a.x) * dx + (z - a.z) * dz) / len2;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const px = a.x + dx * t;
		const pz = a.z + dz * t;
		const d = Math.hypot(x - px, z - pz);
		if (d < bestDist) {
			bestDist = d;
			best = a.y + (b.y - a.y) * t;
		}
	}
	return best;
}

const ROAD_RANK: Record<RoadKind, number> = {
	boulevard: 5,
	highway: 5,
	port: 4,
	ramp: 3,
	street: 2,
	pier: 1,
};

/**
 * Junction welding. Every at-grade road that meets a more important road is held at that road's
 * elevation for `plateau` metres either side of the junction and then eased back to its own
 * profile over `fade`. A plateau is what stops the two graded benches from meeting in a step:
 * the benches overlap for tens of metres, and a step in that overlap is what tilts pavement
 * and pushes grass through asphalt.
 */
export function weldJunctionProfiles(roads: RoadPath[], intersections: RoadIntersection[], plateau = 0, fade = 72): number {
	const byId = new Map<string, RoadPath>();
	for (const road of roads) byId.set(road.id, road);
	const jobs = new Map<string, { x: number; z: number; y: number }[]>();

	for (const it of intersections) {
		const a = byId.get(it.roadA);
		const b = byId.get(it.roadB);
		if (!a || !b || a.elevated || b.elevated) continue;
		const ya = profileYAt(a, it.x, it.z);
		const yb = profileYAt(b, it.x, it.z);
		const rankA = ROAD_RANK[a.kind] ?? 1;
		const rankB = ROAD_RANK[b.kind] ?? 1;
		const target = rankA === rankB ? (ya + yb) / 2 : rankA > rankB ? ya : yb;
		const adopters: RoadPath[] = rankA === rankB ? [a, b] : rankA > rankB ? [b] : [a];
		for (const road of adopters) {
			const list = jobs.get(road.id) || [];
			list.push({ x: it.x, z: it.z, y: target });
			jobs.set(road.id, list);
		}
	}

	for (const [id, targets] of jobs) {
		const road = byId.get(id);
		if (!road || road.stations.length < 3) continue;
		const ys = road.stations.map((st) => st.y);
		for (const target of targets) {
			for (let i = 0; i < road.stations.length; i += 1) {
				const st = road.stations[i];
				const d = Math.hypot(st.x - target.x, st.z - target.z);
				if (d <= plateau) ys[i] = target.y;
				else if (d <= plateau + fade) ys[i] = lerp(target.y, ys[i], smoothstep(plateau, plateau + fade, d));
			}
		}
		const limited = limitGradient(
			limitCurvature(ys, 5, 0.0022),
			5,
			road.kind === 'street' ? 0.1 : 0.075
		);
		// The limiters ease the blend, which also eases the junction itself: pull the stations at
		// the junction back onto the shared elevation and fade that correction along the road.
		for (const target of targets) {
			let nearest = 0;
			let nearestD = Infinity;
			for (let i = 0; i < road.stations.length; i += 1) {
				const d = Math.hypot(road.stations[i].x - target.x, road.stations[i].z - target.z);
				if (d < nearestD) {
					nearestD = d;
					nearest = i;
				}
			}
			if (nearestD > 25) continue;
			for (let k = 0; k <= 12; k += 1) {
				const w = 1 - k / 12;
				for (const i of [nearest + k, nearest - k]) {
					if (i < 0 || i >= limited.length) continue;
					limited[i] = lerp(limited[i], target.y, w);
				}
			}
		}
		const finalYs = limitGradient(limitCurvature(limited, 5, 0.0028), 5, road.kind === 'street' ? 0.1 : 0.075);
		finalYs.forEach((y, i) => {
			road.stations[i].y = y;
		});
	}
	return jobs.size;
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

/**
 * Salafia City road hierarchy — zones, not a grid.
 *
 *   1. the coastal bay boulevard (promenade on the water side) is the outer boundary,
 *   2. the bay waterfront loop is the inner boundary of the waterfront zone; the two rings
 *      are joined by perpendicular radial streets so lanes stay concentric and never cross,
 *   3. the urban core inside the loop is one orthogonal grid aligned to the main avenue,
 *      clipped at the loop curb — a local street always T-junctions, never slices across,
 *   4. the elevated highway loop is grade separated (nothing crosses it at grade),
 *   5. the southern port quay runs parallel to the boulevard on the seaward side with piers.
 */
export function buildSoutheastRoadNetwork(options: RoadNetworkOptions): RoadNetwork {
	const getHeightAt = options.getHeightAt;
	const seaLevel = options.seaLevel ?? 0;
	const worldHalf = options.worldHalf ?? 4000;
	const field = buildTerrainField(getHeightAt, { seaLevel, worldHalf, step: 16 });
	const loops = traceShorelines(field);
	const island = selectIslandOutline(loops, options.spawn[0], options.spawn[2]);
	const bounds = islandBounds(island);
	const spanX = bounds.maxX - bounds.minX;
	const spanZ = bounds.maxZ - bounds.minZ;

	const roads: RoadPath[] = [];
	const pads: { x: number; z: number; radius: number; y: number }[] = [];
	const junctions: RoadIntersection[] = [];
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
				maxGradient: spec.maxGradient ?? (spec.kind === 'street' ? 0.1 : 0.075),
				seaLevel,
				closed: !!spec.closed,
			});
			graded.forEach((s, i) => {
				stations[i].y = s.y;
			});
		}
		const corridor = spec.halfWidth + spec.sidewalkWidth + (spec.promenadeWidth ?? 0) + 8;
		const makeRoad = (run: RoadStation[], suffix: string): RoadPath => {
			const road: RoadPath = {
				id: suffix ? `${spec.id}${suffix}` : spec.id,
				kind: spec.kind,
				elevated: !!spec.elevated,
				closed: suffix ? false : !!spec.closed,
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
		for (let i = 0; i < dry.length; i += 1) {
			if (dry[i]) continue;
			let j = i;
			while (j < dry.length && !dry[j]) j += 1;
			// A short notch (a river mouth, a tidal cut) is bridged rather than splitting the road.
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

	/* 1. Coastal bay boulevard: primary boundary, promenade always on the water side. */
	const boulevardPoints = orientRingToWater(
		smoothClosedPolygon(coastalRingAtDistance(field, 58, { x: options.spawn[0], z: options.spawn[2] }), 4, 2),
		field
	);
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

	/* 2. Bay waterfront loop: concentric inner ring; the urban core stops at its curb. */
	const loopPoints =
		boulevardPoints.length > 8
			? orientRingToWater(smoothClosedPolygon(coastalRingAtDistance(field, 186, { x: options.spawn[0], z: options.spawn[2] }), 4, 2), field)
			: [];
	if (loopPoints.length > 8) {
		commit({
			id: 'waterfront_loop',
			kind: 'street',
			points: loopPoints,
			halfWidth: 6.8,
			sidewalkWidth: 3,
			closed: true,
			smoothRadius: 9,
		});
	}
	const loopRoad = roads.find((r) => r.id === 'waterfront_loop');

	/* 3. Bay zone: perpendicular radials between the boulevard and the loop (T-junctions). */
	if (boulevard && loopRoad && loopPoints.length > 8) {
		const spacing = 235;
		let travelled = 0;
		let radialCount = 0;
		const lastTargets: Vec2[] = [];
		for (let i = 0; i < boulevard.stations.length; i += 1) {
			const st = boulevard.stations[i];
			const prev = boulevard.stations[(i - 1 + boulevard.stations.length) % boulevard.stations.length];
			travelled += Math.hypot(st.x - prev.x, st.z - prev.z);
			if (travelled < spacing) continue;
			const sea = seawardNormal(st.x, st.z, st.norX, st.norZ, field);
			const inward = { x: -sea.x, z: -sea.z };
			const probe = projectOnPolyline(loopPoints, st.x + inward.x * 150, st.z + inward.z * 150);
			const reach = Math.hypot(probe.x - st.x, probe.z - st.z);
			if (probe.dist > 55 || reach < 90 || reach > 320) continue;
			if (lastTargets.some((t) => Math.hypot(t.x - probe.x, t.z - probe.z) < 90)) continue;
			lastTargets.push({ x: probe.x, z: probe.z });
			travelled = 0;
			const midX = (st.x + probe.x) / 2 + inward.x * 10;
			const midZ = (st.z + probe.z) / 2 + inward.z * 10;
			const radial = commit({
				id: `bay_radial_${radialCount++}`,
				kind: 'street',
				points: catmullRom(
					[
						{ x: st.x, z: st.z },
						{ x: midX, z: midZ },
						{ x: probe.x, z: probe.z },
					],
					8
				),
				halfWidth: 6.5,
				sidewalkWidth: 2.8,
			});
			if (radial) {
				junctions.push({ x: st.x, z: st.z, roadA: radial.id, roadB: boulevard.id, angle: Math.PI / 2 });
				junctions.push({ x: probe.x, z: probe.z, roadA: radial.id, roadB: loopRoad.id, angle: Math.PI / 2 });
			}
		}
	}

	/* 4. Urban core: one orthogonal grid aligned to the main avenue, clipped at the loop curb. */
	const corePitchX = 300;
	const corePitchZ = 240;
	const coreClearance = loopRoad ? loopRoad.halfWidth + loopRoad.sidewalkWidth + 6 : 26;
	const insideCore = (x: number, z: number): boolean => {
		if (!loopRoad || loopPoints.length < 8) return false;
		if (!pointInPolygon(x, z, loopPoints)) return false;
		if (distanceToPolyline(loopPoints, x, z) < coreClearance) return false;
		return true;
	};
	const coreGridX: number[] = [];
	const coreGridZ: number[] = [];
	const avenueX = loopRoad ? Math.round((bounds.minX + spanX / 2) / corePitchX) * corePitchX : 0;
	for (let x = Math.ceil(bounds.minX / corePitchX) * corePitchX; x <= bounds.maxX; x += corePitchX) coreGridX.push(x);
	for (let z = Math.ceil(bounds.minZ / corePitchZ) * corePitchZ; z <= bounds.maxZ; z += corePitchZ) coreGridZ.push(z);

	let streetCount = 0;
	const keptX = new Set<number>();
	const keptZ = new Set<number>();
	const snapToLoop = (end: Vec2): Vec2 | null => {
		if (!loopRoad || loopPoints.length < 8) return null;
		const hit = projectOnPolyline(loopPoints, end.x, end.z);
		if (hit.dist > 60) return null;
		return { x: hit.x, z: hit.z };
	};

	for (const x of coreGridX) {
		const sample: Vec2[] = [];
		for (let z = bounds.minZ; z <= bounds.maxZ; z += 8) sample.push({ x, z });
		const runs = runsInside(sample, insideCore);
		const isAvenue = x === avenueX;
		for (const run of runs) {
			const start = run[0];
			const finish = run[run.length - 1];
			if (Math.hypot(finish.x - start.x, finish.z - start.z) < 160) continue;
			const snapStart = snapToLoop(start);
			const snapEnd = snapToLoop(finish);
			const points: Vec2[] = [
				snapStart ?? start,
				...(snapStart ? [] : []),
				...(snapEnd ? [] : []),
				snapEnd ?? finish,
			];
			if (snapStart) junctions.push({ x: points[0].x, z: points[0].z, roadA: `core_x_${streetCount}`, roadB: loopRoad!.id, angle: Math.PI / 2 });
			if (snapEnd) junctions.push({ x: points[points.length - 1].x, z: points[points.length - 1].z, roadA: `core_x_${streetCount}`, roadB: loopRoad!.id, angle: Math.PI / 2 });
			commit({
				id: `core_x_${streetCount++}`,
				kind: isAvenue ? 'port' : 'street',
				points,
				halfWidth: isAvenue ? 10 : 7,
				sidewalkWidth: isAvenue ? 3.2 : 2.8,
			});
			keptX.add(x);
		}
	}
	for (const z of coreGridZ) {
		const sample: Vec2[] = [];
		for (let x = bounds.minX; x <= bounds.maxX; x += 8) sample.push({ x, z });
		const runs = runsInside(sample, insideCore);
		for (const run of runs) {
			const start = run[0];
			const finish = run[run.length - 1];
			if (Math.hypot(finish.x - start.x, finish.z - start.z) < 160) continue;
			const snapStart = snapToLoop(start);
			const snapEnd = snapToLoop(finish);
			const points: Vec2[] = [snapStart ?? start, snapEnd ?? finish];
			if (snapStart) junctions.push({ x: points[0].x, z: points[0].z, roadA: `core_z_${streetCount}`, roadB: loopRoad!.id, angle: Math.PI / 2 });
			if (snapEnd) junctions.push({ x: points[points.length - 1].x, z: points[points.length - 1].z, roadA: `core_z_${streetCount}`, roadB: loopRoad!.id, angle: Math.PI / 2 });
			commit({
				id: `core_z_${streetCount++}`,
				kind: 'street',
				points,
				halfWidth: 7,
				sidewalkWidth: 2.8,
			});
			keptZ.add(z);
		}
	}

	/* 5. Southern port: quay avenue seaward of the boulevard, with piers into the water. */
	if (boulevard && spanZ > 400) {
		const stations = boulevard.stations;
		const count = stations.length;
		const southLimit = bounds.maxZ - spanZ * 0.42;
		const run = longestCyclicRun(count, (i) => stations[i].z > southLimit);
		const arcLength = run.length * stationStep;
		if (run.length > 24 && arcLength > 320 && arcLength < count * stationStep * 0.62) {
			const quayPoints: Vec2[] = [];
			const fadeSteps = 12;
			for (let k = -fadeSteps; k <= run.length + fadeSteps; k += 1) {
				const idx = (run.start + k + count * 2) % count;
				const st = stations[idx];
				const sea = seawardNormal(st.x, st.z, st.norX, st.norZ, field);
				const fade =
					k < 0 ? clamp(1 + k / fadeSteps, 0, 1) : k > run.length - 1 ? clamp(1 - (k - (run.length - 1)) / fadeSteps, 0, 1) : 1;
				const p = { x: st.x + sea.x * 26 * fade, z: st.z + sea.z * 26 * fade };
				// A concave bay folds an offset polyline back on itself; drop the folded points.
				const previous = quayPoints[quayPoints.length - 1];
				if (previous && Math.hypot(p.x - previous.x, p.z - previous.z) < 4) continue;
				quayPoints.push(p);
			}
			// The apron only exists where there is level ground to build it on: a quay that hangs
			// over the beach is a seawall, and a wall is not what this district needs at the water.
			const apronGround = (x: number, z: number): boolean => {
				const centre = getHeightAt(x, z);
				if (centre < seaLevel + 1.0) return false;
				let lo = centre;
				let hi = centre;
				for (const [dx, dz] of [
					[8, 0],
					[-8, 0],
					[0, 8],
					[0, -8],
				]) {
					const h = getHeightAt(x + dx, z + dz);
					if (h < seaLevel + 0.7) return false;
					lo = Math.min(lo, h);
					hi = Math.max(hi, h);
				}
				return hi - lo < 1.2;
			};
			const dryQuay = runsInside(quayPoints, apronGround);
			let quayIndex = 0;
			let firstQuay: RoadPath | null = null;
			for (const runPoints of dryQuay) {
				if (runPoints.length < 12) continue;
				const quay = commit({
					id: `port_quay_${quayIndex++}`,
					kind: 'port',
					points: runPoints,
					halfWidth: 7.5,
					sidewalkWidth: 2.2,
				});
				if (!quay) continue;
				// Same grade as the boulevard it runs beside: the quay is part of that corridor, and a
				// seaward road 34 m away cannot sit metres lower without a retaining wall.
				for (const st of quay.stations) st.y = profileYAt(boulevard, st.x, st.z);
				const smoothed = smoothSeries(quay.stations.map((st) => st.y), 4);
				const limited = limitGradient(limitCurvature(smoothed, stationStep, 0.004), stationStep, 0.075);
				limited.forEach((y, i) => {
					quay.stations[i].y = y;
				});
				if (!firstQuay) firstQuay = quay;
				if (quay.stations.length > 40) {
					const pierCount = Math.max(1, Math.min(3, Math.floor(quay.length / 220)));
					for (let p = 1; p <= pierCount; p += 1) {
						const idx = Math.round((quay.stations.length - 1) * (p / (pierCount + 1)));
						const st = quay.stations[idx];
						const sea = seawardNormal(st.x, st.z, st.norX, st.norZ, field);
						commit({
							id: `${quay.id}_pier_${p}`,
							kind: 'pier',
							points: [
								{ x: st.x, z: st.z },
								{ x: st.x + sea.x * 104, z: st.z + sea.z * 104 },
							],
							halfWidth: 5,
							sidewalkWidth: 0,
							elevated: true,
							clearance: 0,
							anchors: [
								{ fraction: 0, y: st.y + 0.05, blend: 55 },
								{ fraction: 1, y: seaLevel + 2.6, blend: 70 },
							],
							maxGradient: 0.12,
						});
					}
				}
			}
			void firstQuay;
		}
	}

	/* 6. Elevated highway loop: a true parallel ring, grade separated from the city, plus one
	   elevated connector per incoming bridge so no deck is ever shortcut across a bay. */
	const landings: { x: number; z: number; y: number; id: string }[] = [];
	for (const bridge of options.bridges) {
		if (bridge.kind === 'rail') continue;
		for (const endpoint of [bridge.start, bridge.end]) {
			const x = endpoint[0];
			const z = endpoint[2];
			if (!field.isLand(x, z)) continue;
			if (field.waterDistanceAt(x, z) > 320) continue;
			if (landings.some((l) => Math.hypot(l.x - x, l.z - z) < 240)) continue;
			landings.push({ x, z, y: Math.max(endpoint[1], seaLevel + 2.5), id: bridge.id });
		}
	}
	const highwayRing = coastalRingAtDistance(field, 330, { x: options.spawn[0], z: options.spawn[2] });
	if (highwayRing.length > 16) {
		const ringPoints = smoothClosedPolygon(highwayRing, 5, 2);
		const ringStations = resamplePolyline(ringPoints, stationStep, true);
		const anchors = landings
			.filter((l) => distanceToRing(ringPoints, l.x, l.z) < 340)
			.map((l) => ({ ...l, index: nearestStationIndex(ringStations, l.x, l.z) }));
		const artery = commit({
			id: 'highway_artery',
			kind: 'highway',
			points: ringPoints,
			halfWidth: 8,
			sidewalkWidth: 0,
			closed: true,
			elevated: true,
			clearance: 9.5,
			maxGradient: 0.06,
			anchors: anchors.map((anchor) => ({
				fraction: anchor.index / Math.max(1, ringStations.length - 1),
				y: anchor.y,
				blend: 150,
			})),
		});
		// Every bridge landing gets its own elevated connector onto the artery.
		if (artery) {
			let connectorIndex = 0;
			for (const landing of anchors) {
				const station = artery.stations[landing.index];
				if (!station) continue;
				const span = Math.hypot(station.x - landing.x, station.z - landing.z);
				if (span < 40 || span > 420) continue;
				const midX = (station.x + landing.x) / 2 + (station.z - landing.z) * 0.12;
				const midZ = (station.z + landing.z) / 2 - (station.x - landing.x) * 0.12;
				commit({
					id: `highway_connector_${connectorIndex++}`,
					kind: 'ramp',
					points: catmullRom(
						[
							{ x: station.x, z: station.z },
							{ x: midX, z: midZ },
							{ x: landing.x, z: landing.z },
						],
						10
					),
					halfWidth: 6,
					sidewalkWidth: 0,
					elevated: true,
					clearance: 0,
					anchors: [
						{ fraction: 0, y: station.y, blend: 90 },
						{ fraction: 1, y: landing.y, blend: 90 },
					],
					maxGradient: 0.08,
				});
			}
		}
	}

	/* 7. Interchange ramps: curved connectors from the artery down onto the core grid. */
	const artery = roads.find((r) => r.id === 'highway_artery');
	if (artery) {
		let rampIndex = 0;
		for (const fraction of [0.3, 0.55, 0.78]) {
			const source = artery.stations[Math.floor(artery.stations.length * fraction)];
			if (!source) continue;
			let best: RoadStation | null = null;
			let bestD = Infinity;
			for (const road of roads) {
				if (road.kind !== 'street' || road.elevated) continue;
				for (const st of road.stations) {
					const d = Math.hypot(st.x - source.x, st.z - source.z);
					if (d > 170 && d < bestD) {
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
			const ramp = commit({
				id: `interchange_ramp_${rampIndex++}`,
				kind: 'ramp',
				points: curve,
				halfWidth: 4.8,
				sidewalkWidth: 0,
				elevated: true,
				clearance: 0,
				anchors: [
					{ fraction: 0, y: source.y, blend: 85 },
					{ fraction: 1, y: best.y + 0.05, blend: 120 },
				],
				maxGradient: 0.085,
			});
			if (ramp) pads.push({ x: best.x, z: best.z, radius: 20, y: best.y });
		}
	}

	/* 8. Junctions: structural T-junctions plus every at-grade crossing, then weld. */
	const mounts = junctions.slice();
	// A junction box is one plane: give the grading pass a flat pad at every crossing so the
	// two benches cannot fight over the same handful of heightfield vertices.
	for (const it of mounts) {
		const a = roads.find((r) => r.id === it.roadA);
		const b = roads.find((r) => r.id === it.roadB);
		if (!a || !b || a.elevated || b.elevated) continue;
		pads.push({
			x: it.x,
			z: it.z,
			radius: Math.max(a.halfWidth + a.sidewalkWidth, b.halfWidth + b.sidewalkWidth) + 5,
			y: (profileYAt(a, it.x, it.z) + profileYAt(b, it.x, it.z)) / 2,
		});
	}

	const detected = detectIntersections(roads);
	const merged: RoadIntersection[] = [];
	const seen = new Set<string>();
	for (const it of [...junctions, ...detected]) {
		const a = roads.some((r) => r.id === it.roadA);
		const b = roads.some((r) => r.id === it.roadB);
		if (!a || !b) continue;
		const key = `${Math.round(it.x / 16)}:${Math.round(it.z / 16)}:${[it.roadA, it.roadB].sort().join('|')}`;
		if (seen.has(key)) continue;
		seen.add(key);
		merged.push(it);
	}
	(window as any).SALAFIA_PREWELD = roads.map((r) => ({ id: r.id, ys: r.stations.map((st) => st.y) }));
	weldJunctionProfiles(roads, merged);

	// Exact abutments: after welding, snap every elevated end that lands on a street onto that
	// street's profile and ramp the deck back up over ~60 m, so no ramp hovers over its junction.
	for (const road of roads) {
		if (!road.elevated || road.stations.length < 6) continue;
		for (const atEnd of [true, false]) {
			const index = atEnd ? road.stations.length - 1 : 0;
			const st = road.stations[index];
			let bestY: number | null = null;
			let bestD = Infinity;
			for (const other of roads) {
				if (other === road || other.elevated) continue;
				for (const os of other.stations) {
					const d = Math.hypot(os.x - st.x, os.z - st.z);
					if (d < bestD) {
						bestD = d;
						bestY = os.y;
					}
				}
			}
			if (bestY === null || bestD > 12) continue;
			const target = bestY + 0.05;
			if (Math.abs(st.y - target) < 0.05) continue;
			const rampLength = Math.min(12, road.stations.length);
			for (let k = 0; k < rampLength; k += 1) {
				const i = atEnd ? road.stations.length - 1 - k : k;
				const w = 1 - k / rampLength;
				road.stations[i].y = lerp(road.stations[i].y, target, w);
			}
		}
	}

	/* 9. City blocks: only inside the core, between the streets that actually survived. */
	const blocks: RoadBlock[][] = [];
	const gridXs = [...keptX].sort((a, b) => a - b);
	const gridZs = [...keptZ].sort((a, b) => a - b);
	for (let i = 0; i < gridXs.length - 1; i += 1) {
		for (let j = 0; j < gridZs.length - 1; j += 1) {
			const cx = (gridXs[i] + gridXs[i + 1]) / 2;
			const cz = (gridZs[j] + gridZs[j + 1]) / 2;
			if (!pointInPolygon(cx, cz, loopPoints.length > 8 ? loopPoints : island)) continue;
			if (!insideCore(cx, cz)) continue;
			blocks.push([
				{ x: gridXs[i], z: gridZs[j] },
				{ x: gridXs[i + 1], z: gridZs[j] },
				{ x: gridXs[i + 1], z: gridZs[j + 1] },
				{ x: gridXs[i], z: gridZs[j + 1] },
			]);
		}
	}

	const lengthM = roads.reduce((sum, r) => sum + r.length, 0);
	return {
		island,
		roads,
		intersections: merged,
		blocks,
		pads,
		seaLevel,
		stats: {
			roads: roads.length,
			atGradeRoads: roads.filter((r) => !r.elevated).length,
			elevatedRoads: roads.filter((r) => r.elevated).length,
			intersections: merged.length,
			blocks: blocks.length,
			lengthM: Math.round(lengthM),
		},
	};
}

export function detectIntersections(roads: RoadPath[]): RoadIntersection[] {
	const cell = 40;
	type Ref = { road: RoadPath; i: number };
	const hash = new Map<string, Ref[]>();
	const cellsOf = (ax: number, az: number, bx: number, bz: number): string[] => {
		const keys: string[] = [];
		const pad = 2;
		const x0 = Math.floor((Math.min(ax, bx) - pad) / cell);
		const x1 = Math.floor((Math.max(ax, bx) + pad) / cell);
		const z0 = Math.floor((Math.min(az, bz) - pad) / cell);
		const z1 = Math.floor((Math.max(az, bz) + pad) / cell);
		for (let z = z0; z <= z1; z += 1) for (let x = x0; x <= x1; x += 1) keys.push(`${x}:${z}`);
		return keys;
	};
	for (const road of roads) {
		if (road.elevated) continue;
		const stations = road.stations;
		const count = road.closed ? stations.length : stations.length - 1;
		for (let i = 0; i < count; i += 1) {
			const a = stations[i];
			const b = stations[(i + 1) % stations.length];
			const ref: Ref = { road, i };
			for (const key of cellsOf(a.x, a.z, b.x, b.z)) {
				let list = hash.get(key);
				if (!list) {
					list = [];
					hash.set(key, list);
				}
				list.push(ref);
			}
		}
	}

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

	const out: RoadIntersection[] = [];
	const seen = new Set<string>();
	for (const roadA of roads) {
		if (roadA.elevated) continue;
		const stationsA = roadA.stations;
		const countA = roadA.closed ? stationsA.length : stationsA.length - 1;
		for (let i = 0; i < countA; i += 1) {
			const a = stationsA[i];
			const b = stationsA[(i + 1) % stationsA.length];
			const candidates = new Set<Ref>();
			for (const key of cellsOf(a.x, a.z, b.x, b.z)) {
				const list = hash.get(key);
				if (!list) continue;
				for (const ref of list) candidates.add(ref);
			}
			for (const ref of candidates) {
				if (ref.road === roadA) continue;
				// Test each unordered pair once.
				if (ref.road.id < roadA.id) continue;
				const c = ref.road.stations[ref.i];
				const d = ref.road.stations[(ref.i + 1) % ref.road.stations.length];
				const hit = segmentHit(a, b, c, d);
				if (!hit) continue;
				const pair = [roadA.id, ref.road.id].sort().join('|');
				const key = `${Math.round(hit.x / 12)}:${Math.round(hit.z / 12)}:${pair}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push({ x: hit.x, z: hit.z, roadA: roadA.id, roadB: ref.road.id, angle: hit.angle });
			}
		}
	}
	return out;
}

/* ------------------------------------------------- plan-faithful full-archipelago network */

/**
 * Builds the road network for ALL FOUR islands directly from the centre-line chains traced
 * out of the original layout plan (see CrayboxBlueprint.extractPlanChains). This replaces
 * the procedural single-island generator for the plan network:
 *
 *   - every land chain becomes an at-grade road whose half-width is measured from the plan
 *     stroke itself (clamped to a drivable 5.5–11 m), graded into the shared heightfield by
 *     the same pipeline the SE city always used;
 *   - over-water chains are owned by the extracted bridge spans — the at-grade road stops at
 *     the shoreline and a graded ramp climbs to the bridge deck on each side;
 *   - chains that end mid-land near a bridge landing are extended onto that landing so the
 *     network is continuous across every crossing;
 *   - junctions are detected geometrically and welded exactly like the procedural network.
 *
 * The procedural generator (`buildSoutheastRoadNetwork`) is kept untouched as a fallback and
 * for its port/highway dressing; the map prefers this plan network when chains exist.
 */
export function buildPlanRoadNetwork(options: RoadNetworkOptions): RoadNetwork {
	const getHeightAt = options.getHeightAt;
	const seaLevel = options.seaLevel ?? 0;
	const bridges = options.bridges || [];
	const chains = options.planRoads || [];
	const stationStep = 5;
	const roads: RoadPath[] = [];
	const pads: { x: number; z: number; radius: number; y: number }[] = [];

	const isDry = (x: number, z: number) => getHeightAt(x, z) >= seaLevel + 0.4;

	/** Nearest bridge landing (start/end) within reach of a point, with its deck height. */
	const nearestLanding = (x: number, z: number, maxDist: number) => {
		let best: { x: number; z: number; deckY: number; id: string; dist: number } | null = null;
		for (const br of bridges) {
			if (br.kind === 'rail') continue;
			for (const e of [br.start, br.end]) {
				const d = Math.hypot(e[0] - x, e[2] - z);
				if (d <= maxDist && (!best || d < best.dist)) {
					best = { x: e[0], z: e[2], deckY: br.deckY, id: br.id, dist: d };
				}
			}
		}
		return best;
	};

	/**
	 * Trims a land chain to its dry runs and extends any run end that stops short of a bridge
	 * landing (within 260 m, over water or shoreline) out to that landing so the road meets
	 * the bridge ramp. Returns the runs as point lists.
	 */
	const landRuns = (points: Vec2[]): Vec2[][] => {
		const runs: Vec2[][] = [];
		let current: Vec2[] = [];
		const flush = (run: Vec2[]) => {
			if (run.length >= 2) runs.push(run.slice());
		};
		// Bridge narrow wet notches (<= 60 m of consecutive wet points) instead of cutting
		// the road: heightmap classification dips below sea level along tidal creeks and
		// river mouths that the plan draws as land roads. Wide water still splits the run
		// so bridge spans own the real crossings.
		const MAX_NOTCH = 60;
		let wetStreak: { x: number; z: number }[] = [];
		for (let i = 0; i < points.length; i += 1) {
			const p = points[i];
			if (isDry(p.x, p.z)) {
				if (wetStreak.length && wetStreak.length <= MAX_NOTCH) {
					for (const w of wetStreak) current.push(w);
				} else if (wetStreak.length) {
					flush(current);
					current = [];
				}
				wetStreak = [];
				current.push(p);
			} else {
				wetStreak.push(p);
			}
		}
		if (wetStreak.length && wetStreak.length <= MAX_NOTCH) {
			for (const w of wetStreak) current.push(w);
		}
		flush(current);
		// Extend run ends onto nearby bridge landings (the plan strokes end at the waterline;
		// the bridge abutment sits ~84 m offshore of the stroke end).
		for (const run of runs) {
			for (const atStart of [true, false]) {
				const end = atStart ? run[0] : run[run.length - 1];
				const landing = nearestLanding(end.x, end.z, 260);
				if (!landing || landing.dist < 12) continue;
				const ext = { x: landing.x, z: landing.z };
				if (atStart) run.unshift(ext);
				else run.push(ext);
			}
		}
		// 40 m floor drops junction shards; spur pruning is gone from the tracer, so genuine
		// short grid segments (>= 90 m chains) survive here as full runs.
		return runs.filter((r) => polylineLength(r) >= 40);
	};

	const commitPlanChain = (chain: PlanRoadChain, run: Vec2[], suffix: string): RoadPath | null => {
		const stations = resamplePolyline(run, stationStep, false);
		if (stations.length < 3) return null;
		const halfWidth = clamp(chain.halfWidthM, 5.5, 11);
		const graded = buildGradeProfile(stations, getHeightAt, {
			step: stationStep,
			smoothRadius: 7,
			maxGradient: chain.biome === 'southwest_mountain' ? 0.14 : 0.1,
			seaLevel,
			closed: false,
		});
		graded.forEach((s, i) => {
			stations[i].y = s.y;
		});
		// Bridge approach ramps: where a run end was extended onto a landing, climb from the
		// graded ground profile to the deck height over the last ~110 m so the road meets the
		// bridge slab flush (the bridge itself owns the water crossing).
		for (const atStart of [true, false]) {
			const idx = atStart ? 0 : stations.length - 1;
			const st = stations[idx];
			const landing = nearestLanding(st.x, st.z, 30);
			if (!landing) continue;
			const targetY = landing.deckY + 0.05;
			const rampStations = Math.min(24, stations.length);
			for (let k = 0; k < rampStations; k += 1) {
				const i = atStart ? k : stations.length - 1 - k;
				const w = 1 - k / rampStations;
				stations[i].y = lerp(stations[i].y, targetY, w * w * (3 - 2 * w));
			}
		}
		const corridor = halfWidth + 3 + 8;
		const road: RoadPath = {
			id: suffix ? `${chain.id}${suffix}` : chain.id,
			kind: 'street',
			elevated: false,
			closed: false,
			halfWidth,
			sidewalkWidth: 3,
			promenadeWidth: 0,
			corridor,
			stations,
			length: stations[stations.length - 1].distance - stations[0].distance,
		};
		roads.push(road);
		return road;
	};

	for (const chain of chains) {
		if (chain.kind !== 'road') continue;
		// Wide chains are plan BUILDINGS, not streets: the NE industrial blocks and port
		// sheds are drawn as solid grey rectangles (half-widths 20-54 m measured on the
		// skeleton). Building them as roads paved over the blocks with 22 m slabs.
		// Real streets measure <= ~23 m half-width (highways/twins); 24 m is the ceiling.
		if (chain.halfWidthM > 24) continue;
		if (chain.overWater) {
			// The extracted bridge span owns this crossing; only its dry approach stubs (the
			// parts of the stroke still on land) become road so the deck connects both shores.
			const runs = landRuns(chain.points);
			runs.forEach((run, i) => commitPlanChain(chain, run, runs.length > 1 ? `_a${i}` : ''));
			continue;
		}
		const runs = landRuns(chain.points);
		runs.forEach((run, i) => commitPlanChain(chain, run, runs.length > 1 ? `_r${i}` : ''));
	}

	const intersections = detectIntersections(roads);
	// Junction pads + welding, identical discipline to the procedural network.
	for (const it of intersections) {
		const a = roads.find((r) => r.id === it.roadA);
		const b = roads.find((r) => r.id === it.roadB);
		if (!a || !b) continue;
		pads.push({
			x: it.x,
			z: it.z,
			radius: Math.max(a.halfWidth + a.sidewalkWidth, b.halfWidth + b.sidewalkWidth) + 5,
			y: (profileYAt(a, it.x, it.z) + profileYAt(b, it.x, it.z)) / 2,
		});
	}
	weldJunctionProfiles(roads, intersections);

	const lengthM = roads.reduce((sum, r) => sum + r.length, 0);
	return {
		island: [],
		roads,
		intersections,
		blocks: [],
		pads,
		seaLevel,
		stats: {
			roads: roads.length,
			atGradeRoads: roads.length,
			elevatedRoads: 0,
			intersections: intersections.length,
			blocks: 0,
			lengthM: Math.round(lengthM),
		},
	};
}

/* ------------------------------------------------------------------- grading pass */

export interface GradingOptions {
	gridRes: number;
	worldSize: number;
	seaLevel: number;
	/** Width of the sloped embankment outside the flat bench, in metres. */
	blend?: number;
	/** Extra flat margin beyond the corridor, added on top of the cell diagonal. */
	flatMargin?: number;
	/** How far below the road profile the bench is carved (the asphalt lift). */
	clearance?: number;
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
	const blend = opts.blend ?? 42;
	const maxCut = opts.maxCut ?? 24;
	// A road reads as flat only when every heightfield vertex whose bilinear patch touches the
	// footprint sits on the profile, so the flat bench runs one cell diagonal past the corridor and
	// the natural embankment starts outside it.
	const cellSize = opts.worldSize / opts.gridRes;
	// Embankment falloff: outside the corridor the ground returns to nature over this distance.
	const flatMargin = opts.flatMargin ?? Math.hypot(cellSize, cellSize) + 66;
	const clearance = opts.clearance ?? 0.06;
	const cell = 96;
	type Entry = {
		x: number;
		z: number;
		y: number;
		dirX: number;
		dirZ: number;
		slope: number;
		corridor: number;
		footprint: number;
		norX: number;
		norZ: number;
		hw: number;
		rank: number;
		roadId: string;
	};
	const buckets = new Map<string, Entry[]>();
	const keyOf = (x: number, z: number) => `${Math.floor(x / cell)}:${Math.floor(z / cell)}`;
	let reach = 0;
	for (const road of network.roads) {
		if (road.elevated) continue;
		reach = Math.max(reach, road.corridor + flatMargin + blend);
		// One probe every ~10 m is ample at a 42 m embankment.
		const stations = road.stations;
		const count = stations.length;
		for (let i = 0; i < count; i += 1) {
			const st = stations[i];
			const prev = stations[Math.max(0, i - 1)];
			const next = stations[Math.min(count - 1, i + 1)];
			const run = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
			const k = keyOf(st.x, st.z);
			if (!buckets.has(k)) buckets.set(k, []);
			(buckets.get(k) as Entry[]).push({
				x: st.x,
				z: st.z,
				y: st.y - clearance,
				dirX: (next.x - prev.x) / run,
				dirZ: (next.z - prev.z) / run,
				slope: (next.y - prev.y) / run,
				corridor: road.corridor,
						// Hard zone = pavement plus half a cell of margin, and no more: a laser-flat bench
						// extrapolated across the whole 40 m corridor is what dipped under the deck.
				footprint: road.halfWidth + road.sidewalkWidth + road.promenadeWidth + cellSize * 0.5,
				rank: ROAD_RANK[road.kind] ?? 1,
				norX: st.norX,
				norZ: st.norZ,
				hw: road.halfWidth,
				roadId: road.id,
			});
		}
	}
	const scan = Math.min(4, Math.max(1, Math.ceil(reach / cell)));

	const size = opts.worldSize / opts.gridRes;
	const half = opts.worldSize / 2;
	let graded = 0;
	let corridor = 0;
	let maxCutSeen = 0;
	let maxFillSeen = 0;
        // Smoothing buffer: only vertices the corridor actually moved are candidates.
        const moved: number[][] = [];
        for (let zi = 0; zi <= opts.gridRes; zi += 1) moved.push(new Array(opts.gridRes + 1).fill(0));
        const smoothed: (number | null)[][] = [];
        for (let zi = 0; zi <= opts.gridRes; zi += 1) smoothed.push(new Array(opts.gridRes + 1).fill(null));

	for (let zi = 0; zi <= opts.gridRes; zi += 1) {
		for (let xi = 0; xi <= opts.gridRes; xi += 1) {
			const x = -half + xi * size;
			const z = -half + zi * size;
			const original = grid[zi][xi];
			if (original < opts.seaLevel - 1.5) continue;

			// Nearest footprint wins, never the first bucket scanned: where two corridors overlap the
			// walk order must not decide the elevation, or the bench turns into a sawtooth of two
			// different profiles.
			let targetY = NaN;
			let weight = 0;
			let bestKey = Infinity;
					// Inside a paved footprint that road owns the vertex outright: otherwise a
					// neighbour bench can win a vertex under the pavement and the heightfield
					// bulges through the asphalt between the corner samples.
					let hardY = -Infinity;
					let hardD = Infinity;
				const bx = Math.floor(x / cell);
			const bz = Math.floor(z / cell);
			for (let oz = -scan; oz <= scan; oz += 1) {
				for (let ox = -scan; ox <= scan; ox += 1) {
					const bucket = buckets.get(`${bx + ox}:${bz + oz}`);
					if (!bucket) continue;
					for (const entry of bucket) {
						const d = Math.hypot(entry.x - x, entry.z - z);
						const flat = entry.corridor;
						if (d > flat + flatMargin + blend) continue;
						const w = d <= flat ? 1 : 1 - smoothstep(flat, flat + flatMargin + blend, d);
								if (d <= entry.footprint && d < hardD) {
									const alongFootprint = clamp((x - entry.x) * entry.dirX + (z - entry.z) * entry.dirZ, -12, 12);
									hardD = d;
									// Nearest footprint owns the vertex: the pavement then sits on one road grade and the
									// deck does not have to chord two different profiles.
									hardY = entry.y + entry.slope * alongFootprint;
									}
						const key = d;
						if (key < bestKey || (Math.abs(key - bestKey) < 0.25 && w > weight)) {
							bestKey = key;
							weight = w;
							const along = clamp((x - entry.x) * entry.dirX + (z - entry.z) * entry.dirZ, -12, 12);
						targetY = entry.y + entry.slope * along;
						}
					}
				}
			}
					if (Number.isFinite(hardY)) {
						targetY = hardY - 0.02;
						weight = 1;
						bestKey = -Infinity;
					}

			for (const pad of opts.pads || []) {
				const flat = pad.radius;
				const d = Math.hypot(pad.x - x, pad.z - z);
				if (d > flat + flatMargin + blend) continue;
				const w = d <= flat ? 1 : 1 - smoothstep(flat, flat + flatMargin + blend, d);
				if (d - flat < bestKey) {
					bestKey = d - flat;
					weight = w;
					targetY = pad.y - clearance;
				}
			}
			if (!Number.isFinite(targetY) || weight <= 0.001) continue;

			const clampedTarget = clamp(targetY, original - maxCut, original + maxCut);
			const delta = (clampedTarget - original) * weight;
			// Every vertex the profiles reach belongs to the bench, moved or not: the crease and
			// smoothing passes below need the whole pavement envelope, not only the cut and fill.
			moved[zi][xi] = 1;
			if (Math.abs(delta) < 0.01) continue;
			// Millimetre rounding: a 0.1 m grid quantum would poke through a 0.06 m asphalt lift.
			grid[zi][xi] = Math.round((original + delta) * 1000) / 1000;
			graded += 1;
			if (weight > 0.85) corridor += 1;
			if (delta > 0) maxFillSeen = Math.max(maxFillSeen, delta);
			else maxCutSeen = Math.max(maxCutSeen, -delta);
		}
	}


	// Two light smoothing passes over the corridor: a bench that kinks cell to cell makes the
	// deck chord across the kink, and every chord shows up as a centimetre-scale clip or gap.
	for (let pass = 0; pass < 2; pass += 1) {
	for (let zi = 0; zi <= opts.gridRes; zi += 1) for (let xi = 0; xi <= opts.gridRes; xi += 1) smoothed[zi][xi] = null;
	for (let zi = 1; zi < opts.gridRes; zi += 1) {
	for (let xi = 1; xi < opts.gridRes; xi += 1) {
	const own = grid[zi][xi];
	if (own < opts.seaLevel - 1.5) continue;
	const avg = (own * 2 + grid[zi - 1][xi] + grid[zi + 1][xi] + grid[zi][xi - 1] + grid[zi][xi + 1]) / 6;
	if (Math.abs(avg - own) > 0.35) continue;
	smoothed[zi][xi] = Math.round(avg * 1000) / 1000;
	}
	}
	for (let zi = 1; zi < opts.gridRes; zi += 1) {
	for (let xi = 1; xi < opts.gridRes; xi += 1) {
	const s = smoothed[zi][xi];
	if (s !== null) grid[zi][xi] = s;
	}
	}
	}

	// Crease fill: where two benches meet, the lower one leaves a slack dip under the pavement
	// that the deck bridges over. Lifting such a vertex to its neighbour envelope removes it.
	for (let pass = 0; pass < 3; pass += 1) {
		for (let zi = 1; zi < opts.gridRes; zi += 1) {
			for (let xi = 1; xi < opts.gridRes; xi += 1) {
				if (!moved[zi][xi]) continue;
				const top = Math.max(grid[zi - 1][xi], grid[zi + 1][xi], grid[zi][xi - 1], grid[zi][xi + 1]);
				if (top - grid[zi][xi] > 0.25) continue;
				grid[zi][xi] = Math.max(grid[zi][xi], Math.round((top - 0.02) * 1000) / 1000);
	}
		}
	}
	return { gradedVertices: graded, corridorVertices: corridor, maxCut: maxCutSeen, maxFill: maxFillSeen };
}

/* ------------------------------------------------------------------ mesh building */

export interface RoadMeshOptions {
	/** Post-grading height lookup: used for verges, skirts and pier footings. */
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
	asphaltOwners: string[];
	sidewalkOwners: string[];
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

/* --------------------------------------------------------------- surface maths */

/** Asphalt lift above the graded bench: grading carves exactly this much below the profile. */
export const ASPHALT_LIFT = 0.14;
/** Lateral strips per carriageway: enough crown resolution for the deck to hug a graded bench. */
export const DECK_STRIPS = 4;

/** Lengthways splits of an at-grade deck segment; elevated decks stay whole. */
export const DECK_HALVES = 2;

/** Crown rise at the centreline so the carriageway sheds water. */
export const CROWN_RISE = 0.02;
/** Raised curb height between the asphalt edge and the sidewalk top. */
export const CURB_HEIGHT = 0.16;
/** Longitudinal marking lift above the asphalt. */
export const MARKING_LIFT = 0.12;

/** Crown offset across a carriageway: full rise on the centreline, zero at the curb line. */
export function crownOffset(lateral: number, halfWidth: number): number {
	const t = halfWidth > EPS ? Math.min(1, Math.abs(lateral) / halfWidth) : 1;
	return CROWN_RISE * (1 - t);
}

/** Design crown of an at-grade carriageway relative to its graded bench. */
export function asphaltSurfaceY(stationY: number, lateral: number, halfWidth: number): number {
	return stationY + ASPHALT_LIFT + crownOffset(lateral, halfWidth);
}

/** Sidewalk / promenade top: one curb height above the asphalt edge. */
export function sidewalkTopY(stationY: number): number {
	return stationY + ASPHALT_LIFT + CURB_HEIGHT;
}

/**
 * The pavement is *glued* to the graded bench: the grading pass carves a flat corridor at the
 * design profile, so a surface that follows the bench is exactly the engineered road without
 * ever z-fighting the grass it sits on.
 */
export function atGradeAsphaltY(
	getHeightAt: (x: number, z: number) => number,
	station: { x: number; z: number; norX: number; norZ: number; y: number },
	lateral: number,
	halfWidth: number
): number {
	return getHeightAt(station.x + station.norX * lateral, station.z + station.norZ * lateral) + ASPHALT_LIFT + crownOffset(lateral, halfWidth);
}

/**
* Vertical design grade of an at-grade road: the graded bench sampled at the stations, then run
* through two passes of [1 2 1]/4. Grading leaves centimetre creases between probe lines, and a
* deck glued straight onto those creases wobbles; a road surface is a vertical curve, not a
* polyline through survey noise.
*/
export function designDeckY(
        getHeightAt: (x: number, z: number) => number,
        stations: { x: number; z: number }[],
        closed: boolean
): number[] {
        let ys = stations.map((st) => getHeightAt(st.x, st.z));
        if (ys.length < 3) return ys;
        for (let pass = 0; pass < 2; pass += 1) {
                const n = ys.length;
                ys = ys.map((y, i) => {
                        const prev = i > 0 ? ys[i - 1] : closed ? ys[n - 1] : y;
                        const next = i < n - 1 ? ys[i + 1] : closed ? ys[0] : y;
                        return (prev + 2 * y + next) / 4;
                });
        }
        return ys;
}

/** At-grade sidewalk / promenade top, glued to the bench and lifted by the curb height. */
export function atGradeWalkY(
	getHeightAt: (x: number, z: number) => number,
	station: { x: number; z: number; norX: number; norZ: number; y: number },
	lateral: number
): number {
	return getHeightAt(station.x + station.norX * lateral, station.z + station.norZ * lateral) + ASPHALT_LIFT + CURB_HEIGHT;
}

/* --------------------------------------------------------------- mesh buckets */

class MeshBucket {
	positions: number[] = [];
	normals: number[] = [];
	uvs: number[] = [];
	colors: number[] = [];
	indices: number[] = [];
	/** Road that emitted each quad, in emission order (audit attribution). */
	owners: string[] = [];

	get quadCount(): number {
		return this.indices.length / 6;
	}

	quad(
		ax: number, ay: number, az: number,
		bx: number, by: number, bz: number,
		cx: number, cy: number, cz: number,
		dx: number, dy: number, dz: number,
		color?: [number, number, number],
		owner?: string
	): void {
		const base = this.positions.length / 3;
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
		// World-scale UVs (one tile per 4 m) so no quad ever stretches its texture.
		this.uvs.push(ax / 4, az / 4, bx / 4, bz / 4, cx / 4, cz / 4, dx / 4, dz / 4);
		this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
		this.owners.push(owner ?? '');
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
		this.quad(px(x0, z0), y0, pz(x0, z0), px(x1, z0), y0, pz(x1, z0), px(x1, z0), y1, pz(x1, z0), px(x0, z0), y1, pz(x0, z0));
		this.quad(px(x1, z0), y0, pz(x1, z0), px(x1, z1), y0, pz(x1, z1), px(x1, z1), y1, pz(x1, z1), px(x1, z0), y1, pz(x1, z0));
		this.quad(px(x1, z1), y0, pz(x1, z1), px(x0, z1), y0, pz(x0, z1), px(x0, z1), y1, pz(x0, z1), px(x1, z1), y1, pz(x1, z1));
		this.quad(px(x0, z1), y0, pz(x0, z1), px(x0, z0), y0, pz(x0, z0), px(x0, z0), y1, pz(x0, z0), px(x0, z1), y1, pz(x0, z1));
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

/** Spatial hash over every at-grade carriageway segment, used for junction trimming. */
class CarriagewayIndex {
	private cell = 32;
	private buckets = new Map<string, { ax: number; az: number; bx: number; bz: number; half: number; roadId: string }[]>();

	add(road: RoadPath): void {
		const stations = road.stations;
		const n = stations.length;
		const count = road.closed ? n : n - 1;
		for (let i = 0; i < count; i += 1) {
			const a = stations[i];
			const b = stations[(i + 1) % n];
			const half = road.halfWidth;
			const seg = { ax: a.x, az: a.z, bx: b.x, bz: b.z, half, roadId: road.id };
			const x0 = Math.floor((Math.min(a.x, b.x) - half) / this.cell);
			const x1 = Math.floor((Math.max(a.x, b.x) + half) / this.cell);
			const z0 = Math.floor((Math.min(a.z, b.z) - half) / this.cell);
			const z1 = Math.floor((Math.max(a.z, b.z) + half) / this.cell);
			for (let z = z0; z <= z1; z += 1) {
				for (let x = x0; x <= x1; x += 1) {
					const k = `${x}:${z}`;
					let list = this.buckets.get(k);
					if (!list) {
						list = [];
						this.buckets.set(k, list);
					}
					list.push(seg);
				}
			}
		}
	}

	/** Distance from a point to the nearest *other* carriageway edge (negative when inside it). */
	edgeClearance(x: number, z: number, excludeRoadId: string): number {
		const cx = Math.floor(x / this.cell);
		const cz = Math.floor(z / this.cell);
		let best = Infinity;
		for (let oz = -1; oz <= 1; oz += 1) {
			for (let ox = -1; ox <= 1; ox += 1) {
				const list = this.buckets.get(`${cx + ox}:${cz + oz}`);
				if (!list) continue;
				for (const seg of list) {
					if (seg.roadId === excludeRoadId) continue;
					const dx = seg.bx - seg.ax;
					const dz = seg.bz - seg.az;
					const len2 = dx * dx + dz * dz;
					let t = len2 < EPS ? 0 : ((x - seg.ax) * dx + (z - seg.az) * dz) / len2;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const d = Math.hypot(x - (seg.ax + dx * t), z - (seg.az + dz * t)) - seg.half;
					if (d < best) best = d;
				}
			}
		}
		return best;
	}
}

interface SidewalkRun {
	road: RoadPath;
	side: -1 | 1;
	start: number;
	end: number;
	width: number;
	inner: number;
	outer: number;
}

export function buildRoadMeshes(network: RoadNetwork, opts: RoadMeshOptions): RoadMeshSet {
	const getHeightAt = opts.getHeightAt;
	const markingLift = opts.markingLift ?? MARKING_LIFT;
	const curbHeight = opts.curbHeight ?? CURB_HEIGHT;
	const pillarSpacing = opts.pillarSpacing ?? 42;
	const wantSidewalkColliders = opts.sidewalkColliders !== false;

	const asphalt = new MeshBucket();
	const markings = new MeshBucket();
	const sidewalk = new MeshBucket();
	const curb = new MeshBucket();
	const structure = new MeshBucket();
	const colliders: RoadCollider[] = [];

	let pillarCount = 0;
	let deckSegments = 0;

	const index = new CarriagewayIndex();
	for (const road of network.roads) {
		if (!road.elevated) index.add(road);
	}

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

	const runs: SidewalkRun[] = [];
	const openRuns = new Map<string, SidewalkRun>();

	for (const road of network.roads) {
		const stations = road.stations;
		const n = stations.length;
		const hw = road.halfWidth;
		const closed = !!road.closed;
		const segments = closed ? n : n - 1;
		const surfaceY = (st: RoadStation, lateral: number) =>
			road.elevated ? st.y : atGradeAsphaltY(getHeightAt, st, lateral, hw);
		const walkY = (st: RoadStation, lateral: number) =>
			road.elevated ? st.y : atGradeWalkY(getHeightAt, st, 0);

		for (let i = 0; i < segments; i += 1) {
			const a = stations[i];
			const b = stations[(i + 1) % n];
			const segLen = Math.hypot(b.x - a.x, b.z - a.z);
			if (segLen < 0.2) continue;

			/*
			 * Carriageway deck. Lateral strips keep the crown, and at-grade decks are split lengthways as
			 * well: the deck is glued to the graded bench, so a 5 m chord across a bench kink lifts the
			 * asphalt clear of the ground and reads as a floating slab from a low camera.
			 */
			const halves = road.elevated ? 1 : DECK_HALVES;
			const strips: [number, number][] = [];
			for (let k = 0; k < DECK_STRIPS; k += 1) {
				strips.push([-hw + (2 * hw * k) / DECK_STRIPS, -hw + (2 * hw * (k + 1)) / DECK_STRIPS]);
			}
			for (let hf = 0; hf < halves; hf += 1) {
				const odd = hf > 0;
				const s0 = odd ? { ...a, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, y: (a.y + b.y) / 2 } : a;
				const s1 = hf === halves - 1 ? b : { ...b, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, y: (a.y + b.y) / 2 };
				if (Math.hypot(s1.x - s0.x, s1.z - s0.z) < 0.2) continue;
				for (const [l0, l1] of strips) {
					asphalt.quad(
						s0.x + s0.norX * l0, surfaceY(s0, l0), s0.z + s0.norZ * l0,
						s0.x + s0.norX * l1, surfaceY(s0, l1), s0.z + s0.norZ * l1,
						s1.x + s1.norX * l1, surfaceY(s1, l1), s1.z + s1.norZ * l1,
						s1.x + s1.norX * l0, surfaceY(s1, l0), s1.z + s1.norZ * l0,
						undefined,
						road.id
					);
				}
			}

			/* asphalt edge fascia: closes the few centimetres between a glued deck and the bench it
			follows, so a pavement edge is never an open slab balanced over the verge. */
			if (!road.elevated) {
			for (const side of [-1, 1] as const) {
			const lat = side * hw;
			const ya = surfaceY(a, lat);
			const yb = surfaceY(b, lat);
			const ga = Math.min(ya - 0.02, getHeightAt(a.x + a.norX * lat, a.z + a.norZ * lat));
			const gb = Math.min(yb - 0.02, getHeightAt(b.x + b.norX * lat, b.z + b.norZ * lat));
			if (ya - ga < 0.005 && yb - gb < 0.005) continue;
			curb.quad(
			a.x + a.norX * lat, ya, a.z + a.norZ * lat,
			b.x + b.norX * lat, yb, b.z + b.norZ * lat,
			b.x + b.norX * lat, gb, b.z + b.norZ * lat,
			a.x + a.norX * lat, ga, a.z + a.norZ * lat
			);
			}
			}

			/* sidewalk / promenade runs: opened and closed where the curb is interrupted */
			if (!road.elevated && (road.sidewalkWidth > 0 || road.promenadeWidth > 0)) {
				for (const side of [-1, 1] as const) {
					const width = side > 0 && road.promenadeWidth > 0 ? road.promenadeWidth : road.sidewalkWidth;
					if (width <= 0) continue;
					const inner = side * hw;
					const outer = side * (hw + width);
					const midLat = (inner + outer) / 2;
					const mx = (a.x + b.x) / 2 + a.norX * midLat;
					const mz = (a.z + b.z) / 2 + a.norZ * midLat;
					const terrain = getHeightAt(mx, mz);
					// A ribbon is trimmed when any part of the quad would sit on another carriageway:
					// an oblique junction mouth can clip a corner while the midpoint stays clear.
					let blocked = insideJunction(mx, mz, road, 1.2) || terrain < network.seaLevel + 0.45;
					for (const [st, lat] of [
						[a, inner],
						[a, outer],
						[b, inner],
						[b, outer],
						[a, midLat],
						[b, midLat],
					] as [RoadStation, number][]) {
						const px = st.x + st.norX * lat;
						const pz = st.z + st.norZ * lat;
						const clearance = index.edgeClearance(px, pz, road.id);
						const margin = Math.abs(lat) === Math.abs(hw) ? 0.15 : lat === midLat ? 0.6 : -0.2;
						if (clearance < margin) {
							blocked = true;
							break;
						}
					}
					const key = `${road.id}:${side}`;
					const open = openRuns.get(key);
					if (blocked) {
						if (open) {
							runs.push(open);
							openRuns.delete(key);
						}
						continue;
					}
					if (open && open.end === i) {
						open.end = i + 1;
					} else {
						if (open) runs.push(open);
						openRuns.set(key, { road, side, start: i, end: i + 1, width, inner, outer });
					}
				}
			}

			/* lane markings */
			if (road.kind !== 'pier') {
				const edgeLat = hw - 0.45;
				for (const side of [-1, 1] as const) {
					const lat = side * edgeLat;
					const mx = (a.x + b.x) / 2 + a.norX * lat;
					const mz = (a.z + b.z) / 2 + a.norZ * lat;
					// A circle round the junction node misses oblique mouths, so ask the geometry
					// index instead: no paint where another carriageway is underfoot.
					if (insideJunction(mx, mz, road, 3.2) || index.edgeClearance(mx, mz, road.id) < 0.6) continue;
					stripe(markings, a, b, lat - 0.08, lat + 0.08, markingLift, road, hw, getHeightAt, [1, 1, 1]);
				}
				if (road.kind === 'street' || road.kind === 'boulevard' || road.kind === 'port') {
					const cx = (a.x + b.x) / 2;
					const cz = (a.z + b.z) / 2;
					if (!insideJunction(cx, cz, road, 3.2) && index.edgeClearance(cx, cz, road.id) > 0.6) {
						const dashed = road.kind === 'street';
						const phase = a.distance % 10;
						if (!dashed || phase < 5) {
							if (dashed) {
								stripe(markings, a, b, -0.1, 0.1, markingLift, road, hw, getHeightAt, YELLOW);
							} else {
								stripe(markings, a, b, -0.3, -0.1, markingLift, road, hw, getHeightAt, YELLOW);
								stripe(markings, a, b, 0.1, 0.3, markingLift, road, hw, getHeightAt, YELLOW);
							}
						}
					}
				}
			}

			/* viaduct: deck fascia, parapets, pillars and physics slabs */
			if (road.elevated) {
				for (const side of [-1, 1] as const) {
					const lat = side * hw;
					structure.quad(
						a.x + a.norX * lat, a.y - 0.9, a.z + a.norZ * lat,
						b.x + b.norX * lat, b.y - 0.9, b.z + b.norZ * lat,
						b.x + b.norX * lat, b.y, b.z + b.norZ * lat,
						a.x + a.norX * lat, a.y, a.z + a.norZ * lat
					);
					const parapetOuter = side * (hw - 0.25);
					const parapetInner = side * (hw - 0.75);
					const topA = a.y + 0.95;
					const topB = b.y + 0.95;
					structure.quad(
						a.x + a.norX * parapetInner, topA, a.z + a.norZ * parapetInner,
						b.x + b.norX * parapetInner, topB, b.z + b.norZ * parapetInner,
						b.x + b.norX * parapetOuter, topB, b.z + b.norZ * parapetOuter,
						a.x + a.norX * parapetOuter, topA, a.z + a.norZ * parapetOuter
					);
					structure.quad(
						a.x + a.norX * parapetOuter, topA, a.z + a.norZ * parapetOuter,
						b.x + b.norX * parapetOuter, topB, b.z + b.norZ * parapetOuter,
						b.x + b.norX * parapetOuter, b.y, b.z + b.norZ * parapetOuter,
						a.x + a.norX * parapetOuter, a.y, a.z + a.norZ * parapetOuter
					);
				}
				deckSegments += 1;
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

		for (const [key, run] of openRuns) {
			if (!key.startsWith(`${road.id}:`)) continue;
			runs.push(run);
			openRuns.delete(key);
		}
	}

	/* ---- sidewalk ribbons: continuous, mitred at both ends, with a curb and a verge skirt ---- */
	for (const run of runs) {
		const road = run.road;
		const stations = road.stations;
		const n = stations.length;
		const first = run.start;
		const lastIndex = run.end;
		const segmentCount = lastIndex - first;
		if (segmentCount < 1) continue;
		const top = (st: RoadStation, _lateral?: number) =>
			road.elevated ? st.y : atGradeWalkY(getHeightAt, st, _lateral ?? 0);
		const asphaltEdge = (st: RoadStation, lateral: number) =>
			road.elevated ? st.y : atGradeAsphaltY(getHeightAt, st, lateral, road.halfWidth);
		for (let k = 0; k < segmentCount; k += 1) {
			const a = stations[(first + k) % n];
			const b = stations[(first + k + 1) % n];
			const innerA = run.inner;
			const outerA = run.outer;
			const topInA = top(a, innerA);
			const topInB = top(b, innerA);
			const topOutA = top(a, outerA);
			const topOutB = top(b, outerA);
			/* slab */
			sidewalk.quad(
				a.x + a.norX * innerA, topInA, a.z + a.norZ * innerA,
				a.x + a.norX * outerA, topOutA, a.z + a.norZ * outerA,
				b.x + b.norX * outerA, topOutB, b.z + b.norZ * outerA,
				b.x + b.norX * innerA, topInB, b.z + b.norZ * innerA,
				undefined,
				road.id
			);
			/* curb face from the asphalt edge up to the slab */
			const asphaltA = asphaltEdge(a, innerA);
			const asphaltB = asphaltEdge(b, innerA);
			curb.quad(
				a.x + a.norX * innerA, asphaltA, a.z + a.norZ * innerA,
				b.x + b.norX * innerA, asphaltB, b.z + b.norZ * innerA,
				b.x + b.norX * innerA, topInB, b.z + b.norZ * innerA,
				a.x + a.norX * innerA, topInA, a.z + a.norZ * innerA
			);
			/* outer verge skirt: drops from the slab edge to whatever the graded ground is */
			const gA = Math.min(topOutA - 0.02, getHeightAt(a.x + a.norX * outerA, a.z + a.norZ * outerA));
			const gB = Math.min(topOutB - 0.02, getHeightAt(b.x + b.norX * outerA, b.z + b.norZ * outerA));
			curb.quad(
				a.x + a.norX * outerA, topOutA, a.z + a.norZ * outerA,
				b.x + b.norX * outerA, topOutB, b.z + b.norZ * outerA,
				b.x + b.norX * outerA, gB, b.z + b.norZ * outerA,
				a.x + a.norX * outerA, gA, a.z + a.norZ * outerA
			);
		}
		/* mitred end caps so a trimmed ribbon never shows an open edge */
		for (const [index, outward] of [
			[first, -1],
			[lastIndex % n, 1],
		] as [number, number][]) {
			const st = stations[index];
			const topInner = top(st, run.inner);
			const topOuter = top(st, run.outer);
			const bottom = asphaltEdge(st, run.inner);
			curb.quad(
				st.x + st.norX * run.inner, topInner, st.z + st.norZ * run.inner,
				st.x + st.norX * run.outer, topOuter, st.z + st.norZ * run.outer,
				st.x + st.norX * run.outer, bottom, st.z + st.norZ * run.outer,
				st.x + st.norX * run.inner, bottom, st.z + st.norZ * run.inner
			);
			void outward;
		}
		if (wantSidewalkColliders && segmentCount >= 3) {
			const a = stations[first % n];
			const b = stations[lastIndex % n];
			const midLat = (run.inner + run.outer) / 2;
			const ax = a.x + a.norX * midLat;
			const az = a.z + a.norZ * midLat;
			const bx = b.x + b.norX * midLat;
			const bz = b.z + b.norZ * midLat;
			const span = Math.hypot(bx - ax, bz - az);
			if (span > 8) {
				colliders.push({
					kind: 'sidewalk',
					x: (ax + bx) / 2,
					y: (top(a, midLat) + top(b, midLat)) / 2 - 0.18,
					z: (az + bz) / 2,
					halfX: run.width / 2,
					halfY: 0.18,
					halfZ: span / 2,
					yaw: Math.atan2(bx - ax, bz - az),
				});
			}
		}
	}

	/* ---- zebra crossings + stop bars at every junction ---- */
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
				for (let lat = -(road.halfWidth - 1.0); lat <= road.halfWidth - 1.0; lat += 1.15) {
					const lx = cx + station.norX * lat;
					const lz = cz + station.norZ * lat;
					const y = atGradeAsphaltY(getHeightAt, station, lat, road.halfWidth) + markingLift + 0.01;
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
		asphaltOwners: asphalt.owners,
		sidewalkOwners: sidewalk.owners,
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

/** Paints a longitudinal stripe between two lateral offsets, following the crowned surface. */
function stripe(
	bucket: MeshBucket,
	a: RoadStation,
	b: RoadStation,
	latFrom: number,
	latTo: number,
	lift: number,
	road: RoadPath,
	halfWidth: number,
	getHeightAt: (x: number, z: number) => number,
	color: [number, number, number] = [1, 1, 1]
): void {
	const y = (st: RoadStation, lat: number) =>
		road.elevated ? st.y + lift : atGradeAsphaltY(getHeightAt, st, lat, halfWidth) + lift;
	bucket.quad(
		a.x + a.norX * latFrom, y(a, latFrom), a.z + a.norZ * latFrom,
		a.x + a.norX * latTo, y(a, latTo), a.z + a.norZ * latTo,
		b.x + b.norX * latTo, y(b, latTo), b.z + b.norZ * latTo,
		b.x + b.norX * latFrom, y(b, latFrom), b.z + b.norZ * latFrom,
		color
	);
}
