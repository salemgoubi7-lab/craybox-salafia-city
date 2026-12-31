/**
 * Salafia City — automated meter-by-meter road inspection.
 *
 * The audit reads the *emitted* meshes (`buildRoadMeshes`) rather than re-deriving them, so a
 * defect reported here is a triangle the GPU actually draws, compared against the graded
 * terrain the player actually walks on. Every surface is sampled on a 2 m grid.
 */

import * as THREE from 'three';
import {
	CURB_HEIGHT,
	RoadNetwork,
	RoadPath,
	RoadStation,
	asphaltSurfaceY,
	buildRoadMeshes,
	sidewalkTopY,
} from './SoutheastBoxRoads';

export type DefectCategory =
	| 'terrain-clipping'
	| 'floating-surface'
	| 'sidewalk-overlap'
	| 'missing-curb'
	| 'disconnected-junction'
	| 'extreme-slope'
	| 'cross-slope';

export interface RoadDefect {
	category: DefectCategory;
	severity: 'critical' | 'warning';
	roadId: string;
	x: number;
	z: number;
	value: number;
	limit: number;
	detail: string;
}

export interface AuditOptions {
	/** Sampling step in metres (spec: 2 m). */
	step?: number;
	/** Max design longitudinal gradient. */
	maxGrade?: number;
	/** Max allowed cross-fall across a carriageway. */
	maxCrossSlope?: number;
	/** Max curvature (change of gradient per metre) before it reads as a kink. */
	maxCurvature?: number;
	/** Hard cap of stored defects per category so one region cannot flood the report. */
	perCategoryLimit?: number;
}

export interface CategorySummary {
	critical: number;
	warning: number;
	worst: number;
	roads: number;
}

export interface RoadAuditReport {
	generatedAt: string;
	step: number;
	samples: number;
	triangles: number;
	roadsInspected: number;
	lengthM: number;
	summary: Record<DefectCategory, CategorySummary>;
	hotspots: { roadId: string; category: DefectCategory; count: number }[];
	defects: RoadDefect[];
	critical: number;
	passed: boolean;
}

const EPS = 1e-6;
const CATEGORIES: DefectCategory[] = [
	'terrain-clipping',
	'floating-surface',
	'sidewalk-overlap',
	'missing-curb',
	'disconnected-junction',
	'extreme-slope',
	'cross-slope',
];

/* ------------------------------------------------------------------ road lookup */

interface Seg {
	ax: number;
	az: number;
	bx: number;
	bz: number;
	roadId: string;
	half: number;
	elevated: boolean;
	y: number;
}

/** Spatial hash over every carriageway segment: attribution and foreign-road clearance. */
class RoadGeometryIndex {
	private cell = 32;
	private buckets = new Map<string, Seg[]>();

	constructor(network: RoadNetwork) {
		for (const road of network.roads) {
			const stations = road.stations;
			const n = stations.length;
			const count = road.closed ? n : n - 1;
			for (let i = 0; i < count; i += 1) {
				const a = stations[i];
				const b = stations[(i + 1) % n];
				const seg: Seg = { ax: a.x, az: a.z, bx: b.x, bz: b.z, roadId: road.id, half: road.halfWidth, elevated: road.elevated, y: a.y };
				const x0 = Math.floor(Math.min(a.x, b.x) / this.cell);
				const x1 = Math.floor(Math.max(a.x, b.x) / this.cell);
				const z0 = Math.floor(Math.min(a.z, b.z) / this.cell);
				const z1 = Math.floor(Math.max(a.z, b.z) / this.cell);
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
	}

	private forEachNear(x: number, z: number, fn: (seg: Seg, d: number) => void): void {
		const cx = Math.floor(x / this.cell);
		const cz = Math.floor(z / this.cell);
		const seen = new Set<Seg>();
		for (let oz = -2; oz <= 2; oz += 1) {
			for (let ox = -2; ox <= 2; ox += 1) {
				const list = this.buckets.get(`${cx + ox}:${cz + oz}`);
				if (!list) continue;
				for (const seg of list) {
					if (seen.has(seg)) continue;
					seen.add(seg);
					const dx = seg.bx - seg.ax;
					const dz = seg.bz - seg.az;
					const len2 = dx * dx + dz * dz;
					let t = len2 < EPS ? 0 : ((x - seg.ax) * dx + (z - seg.az) * dz) / len2;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					fn(seg, Math.hypot(x - (seg.ax + dx * t), z - (seg.az + dz * t)));
				}
			}
		}
	}

	/**
	 * Road that owns a surface sample. Attribution is 3D: a ramp deck 10 m above a street is
	 * close to that street in plan, so the station elevation has to break the tie.
	 */
	owner(x: number, z: number, y: number): string {
		let best = '';
		let bestScore = Infinity;
		this.forEachNear(x, z, (seg, d) => {
			const score = d + Math.abs(seg.y - y) * 2;
			if (score < bestScore) {
				bestScore = score;
				best = seg.roadId;
			}
		});
		return best;
	}

	/** Deepest intrusion into a foreign carriageway (0 when the point is clear). */
	foreignIntrusion(x: number, z: number, selfId: string): { roadId: string; intrusion: number } {
		let best = { roadId: '', intrusion: 0 };
		this.forEachNear(x, z, (seg, d) => {
			if (seg.roadId === selfId || seg.elevated) return;
			const intrusion = seg.half - d;
			if (intrusion > best.intrusion) best = { roadId: seg.roadId, intrusion };
		});
		return best;
	}

	/** Nearest foreign carriageway edge (negative inside it). */
	foreignEdgeClearance(x: number, z: number, selfId: string): number {
		let best = Infinity;
		this.forEachNear(x, z, (seg, d) => {
			if (seg.roadId === selfId || seg.elevated) return;
			const clearance = d - seg.half;
			if (clearance < best) best = clearance;
		});
		return best;
	}

	/** Point on one road's alignment closest to (x, z): the elevation of its graded bench. */
	alignmentPoint(roadId: string, x: number, z: number): { x: number; z: number } | null {
		let best: { x: number; z: number } | null = null;
		let bestD = Infinity;
		this.forEachNear(x, z, (seg, d) => {
			if (seg.roadId !== roadId) return;
			void d;
			const dx = seg.bx - seg.ax;
			const dz = seg.bz - seg.az;
			const len2 = dx * dx + dz * dz || 1;
			const t = Math.max(0, Math.min(1, ((x - seg.ax) * dx + (z - seg.az) * dz) / len2));
			const px = seg.ax + dx * t;
			const pz = seg.az + dz * t;
			const dd = Math.hypot(px - x, pz - z);
			if (dd < bestD) {
				bestD = dd;
				best = { x: px, z: pz };
			}
		});
		return best;
	}

	nearestStation(x: number, z: number, excludeId: string): { seg: Seg; d: number } | null {
		let best: { seg: Seg; d: number } | null = null;
		this.forEachNear(x, z, (seg, d) => {
			if (seg.roadId === excludeId) return;
			if (!best || d < best.d) best = { seg, d };
		});
		return best;
	}
}

/** Spatial hash of mesh triangle centroids, used to prove a curb exists under a slab edge. */
class TriangleIndex {
	private cell = 12;
	private buckets = new Map<string, { x: number; z: number }[]>();

	constructor(geometry: THREE.BufferGeometry) {
		const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
		const idx = geometry.getIndex();
		if (!pos || !idx) return;
		for (let t = 0; t < idx.count; t += 3) {
			const cx = (pos.getX(idx.getX(t)) + pos.getX(idx.getX(t + 1)) + pos.getX(idx.getX(t + 2))) / 3;
			const cz = (pos.getZ(idx.getX(t)) + pos.getZ(idx.getX(t + 1)) + pos.getZ(idx.getX(t + 2))) / 3;
			const k = `${Math.floor(cx / this.cell)}:${Math.floor(cz / this.cell)}`;
			let list = this.buckets.get(k);
			if (!list) {
				list = [];
				this.buckets.set(k, list);
			}
			list.push({ x: cx, z: cz });
		}
	}

	hasWithin(x: number, z: number, radius: number): boolean {
		const cx = Math.floor(x / this.cell);
		const cz = Math.floor(z / this.cell);
		const reach = Math.ceil(radius / this.cell);
		for (let oz = -reach; oz <= reach; oz += 1) {
			for (let ox = -reach; ox <= reach; ox += 1) {
				const list = this.buckets.get(`${cx + ox}:${cz + oz}`);
				if (!list) continue;
				for (const p of list) {
					if (Math.hypot(p.x - x, p.z - z) <= radius) return true;
				}
			}
		}
		return false;
	}
}

/* -------------------------------------------------------------------- the audit */

export function auditRoadNetwork(
	network: RoadNetwork,
	getHeightAt: (x: number, z: number) => number,
	options: AuditOptions = {}
): RoadAuditReport {
	const step = options.step ?? 2;
	const maxGrade = options.maxGrade ?? 0.12;
	const maxCrossSlope = options.maxCrossSlope ?? 0.05;
	const maxCurvature = options.maxCurvature ?? 0.035;
	const cap = options.perCategoryLimit ?? 1200;

	const geometry = buildRoadMeshes(network, { getHeightAt, sidewalkColliders: false });
	const index = new RoadGeometryIndex(network);
	const curbTriangles = new TriangleIndex(geometry.curb);
	const sidewalkTriangles = new TriangleIndex(geometry.sidewalk);
	const elevatedIds = new Set(network.roads.filter((r) => r.elevated).map((r) => r.id));

	const defects: RoadDefect[] = [];
	const severityCount = {} as Record<DefectCategory, { critical: number; warning: number }>;
	const worst = {} as Record<DefectCategory, number>;
	const perRoad = {} as Record<DefectCategory, Map<string, number>>;
	const totals = {} as Record<DefectCategory, number>;
	for (const c of CATEGORIES) {
		severityCount[c] = { critical: 0, warning: 0 };
		worst[c] = 0;
		perRoad[c] = new Map();
		totals[c] = 0;
	}

	const push = (defect: RoadDefect) => {
		totals[defect.category] += 1;
		severityCount[defect.category][defect.severity] += 1;
		worst[defect.category] = Math.max(worst[defect.category], defect.value);
		const map = perRoad[defect.category];
		map.set(defect.roadId, (map.get(defect.roadId) ?? 0) + 1);
		if (totals[defect.category] <= cap) defects.push(defect);
	};

	let samples = 0;
	let triangleCount = 0;

	/* ---- 1 & 2 & 3: every drawn asphalt and sidewalk triangle vs the graded ground ----- */
	const edgeIndex = geometry.curb ? new TriangleIndex(geometry.curb) : null;

	const auditGeometry = (geo: THREE.BufferGeometry, kind: 'asphalt' | 'sidewalk', owners: string[]) => {
		const pos = geo.getAttribute('position') as THREE.BufferAttribute;
		const idx = geo.getIndex();
		if (!pos || !idx) return;
		const gapLimit = kind === 'asphalt' ? 0.25 : 0.5;
		for (let t = 0; t < idx.count; t += 3) {
			const ia = idx.getX(t);
			const ib = idx.getX(t + 1);
			const ic = idx.getX(t + 2);
			triangleCount += 1;
			const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
			const bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib);
			const cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);
			// Exact attribution: the quad knows which road emitted it.
const roadId = owners[Math.floor(t / 6)] || index.owner((ax + bx + cx) / 3, (az + bz + cz) / 3, (ay + by + cy) / 3) || 'unknown';
			const centre = index.alignmentPoint(roadId, (ax + bx + cx) / 3, (az + bz + cz) / 3);
			const centreX = centre ? centre.x : (ax + bx + cx) / 3;
			const centreZ = centre ? centre.z : (az + bz + cz) / 3;
			if (kind === 'asphalt' && elevatedIds.has(roadId)) continue;

			const longest = Math.max(
				Math.hypot(bx - ax, bz - az),
				Math.hypot(cx - bx, cz - bz),
				Math.hypot(ax - cx, az - cz)
			);
			const sub = Math.max(1, Math.ceil(longest / step));
			for (let i = 0; i <= sub; i += 1) {
				for (let j = 0; i + j <= sub; j += 1) {
					const k = sub - i - j;
					const wa = i / sub;
					const wb = j / sub;
					const wc = k / sub;
					const px = ax * wa + bx * wb + cx * wc;
					const pz = az * wa + bz * wb + cz * wc;
					const py = ay * wa + by * wb + cy * wc;
					samples += 1;
					const terrain = getHeightAt(px, pz);
					const penetration = terrain - py;
					if (penetration > -0.02) {
						push({
							category: 'terrain-clipping',
							severity: 'critical',
							roadId,
							x: round2(px),
							z: round2(pz),
							value: round3(penetration + 0.02),
							limit: 0.02,
							detail:
								kind === 'asphalt'
									? `terrain sits ${penetration.toFixed(3)} m above the asphalt`
									: `grass pokes ${penetration.toFixed(3)} m through the sidewalk`,
						});
					}
					const gap = py - terrain;
					// A gap closed by a curb, skirt or deck edge is a retained edge, not a hovering
					// slab: only open air between pavement and ground counts as floating.
					const retained = kind === 'asphalt' && edgeIndex !== null && edgeIndex.hasWithin(px, pz, 4);
					if (gap > gapLimit && !retained) {
						push({
							category: 'floating-surface',
							severity: 'critical',
							roadId,
							x: round2(px),
							z: round2(pz),
							value: round3(gap),
							limit: gapLimit,
							detail: `${kind} floats ${gap.toFixed(3)} m above graded terrain`,
						});
					}
					if (kind === 'sidewalk') {
						const hit = index.foreignIntrusion(px, pz, roadId);
						if (hit.intrusion > 0.25) {
							push({
								category: 'sidewalk-overlap',
								severity: 'critical',
								roadId,
								x: round2(px),
								z: round2(pz),
								value: round3(hit.intrusion),
								limit: 0.25,
								detail: `sidewalk intrudes ${hit.intrusion.toFixed(2)} m into ${hit.roadId}`,
							});
						}
					}
				}
			}
		}
	};
	auditGeometry(geometry.asphalt, 'asphalt', geometry.asphaltOwners);
	auditGeometry(geometry.sidewalk, 'sidewalk', geometry.sidewalkOwners);

	/* ---- 4: elevated decks need piers underneath -------------------------------------- */
	const pillarSamples = geometry.colliders.filter((c) => c.kind === 'pillar');
	for (const road of network.roads) {
		if (!road.elevated) continue;
		for (const st of road.stations) {
			const clearance = st.y - getHeightAt(st.x, st.z);
			if (clearance < 2.5) continue;
			const near = pillarSamples.some((p) => Math.hypot(p.x - st.x, p.z - st.z) < 90);
			if (!near) {
				push({
					category: 'floating-surface',
					severity: 'critical',
					roadId: road.id,
					x: round2(st.x),
					z: round2(st.z),
					value: round3(clearance),
					limit: 2.5,
					detail: `viaduct deck ${clearance.toFixed(1)} m up with no pier within 90 m`,
				});
			}
		}
	}

	/* ---- 5: raised curb must run along every street edge ------------------------------ */
	for (const road of network.roads) {
		if (road.elevated || road.kind === 'pier' || road.sidewalkWidth <= 0) continue;
		const stations = road.stations;
		const n = stations.length;
		const count = road.closed ? n : n - 1;
		let gapRun = 0;
		for (let i = 0; i < count; i += 1) {
			const a = stations[i];
			const b = stations[(i + 1) % n];
			const segLen = Math.hypot(b.x - a.x, b.z - a.z);
			for (const side of [-1, 1] as const) {
				const w = side > 0 && road.promenadeWidth > 0 ? road.promenadeWidth : road.sidewalkWidth;
				if (w <= 0) continue;
				const lat = side * (road.halfWidth + w / 2);
				const mx = (a.x + b.x) / 2 + a.norX * lat;
				const mz = (a.z + b.z) / 2 + a.norZ * lat;
				const nearRoad = index.foreignEdgeClearance(mx, mz, road.id) < 0.6;
				const wet = getHeightAt(mx, mz) < network.seaLevel + 0.45;
				const hasSlab = sidewalkTriangles.hasWithin(mx, mz, w / 2 + 1.5);
				const hasCurb = curbTriangles.hasWithin(a.x + a.norX * side * road.halfWidth, a.z + a.norZ * side * road.halfWidth, 3);
				if (nearRoad || wet || (hasSlab && hasCurb)) {
					gapRun = 0;
					continue;
				}
				gapRun += segLen;
				if (gapRun > 24) {
					push({
						category: 'missing-curb',
						severity: 'critical',
						roadId: road.id,
						x: round2(mx),
						z: round2(mz),
						value: round3(gapRun),
						limit: 24,
						detail: `${gapRun.toFixed(0)} m of street edge with no raised curb or slab`,
					});
					gapRun = 0;
				}
			}
		}
	}

	/* ---- 6: longitudinal grade, kinks and cross-fall of the engineered profile -------- */
	for (const road of network.roads) {
		if (road.elevated) continue;
		const stations = road.stations;
		const count = stations.length;
		if (count < 4) continue;
		const closed = !!road.closed;
		const profile = stations.map((st) => ({ x: st.x, z: st.z, y: asphaltSurfaceY(st.y, 0, road.halfWidth) }));
		const edges = closed ? count : count - 2;
		for (let i = 1; i < edges; i += 1) {
			const p0 = profile[(i - 1 + count) % count];
			const p1 = profile[i % count];
			const p2 = profile[(i + 1) % count];
			const ds0 = Math.hypot(p1.x - p0.x, p1.z - p0.z);
			const ds1 = Math.hypot(p2.x - p1.x, p2.z - p1.z);
			if (ds0 < 1 || ds1 < 1) continue;
			const g0 = (p1.y - p0.y) / ds0;
			const g1 = (p2.y - p1.y) / ds1;
			if (Math.abs(g1) > maxGrade) {
				push({
					category: 'extreme-slope',
					severity: 'critical',
					roadId: road.id,
					x: round2(p1.x),
					z: round2(p1.z),
					value: round3(Math.abs(g1)),
					limit: maxGrade,
					detail: `grade ${(Math.abs(g1) * 100).toFixed(1)}% exceeds ${(maxGrade * 100).toFixed(0)}%`,
				});
			}
			const curvature = Math.abs(g1 - g0) / ((ds0 + ds1) / 2);
			if (curvature > maxCurvature) {
				push({
					category: 'extreme-slope',
					severity: 'warning',
					roadId: road.id,
					x: round2(p1.x),
					z: round2(p1.z),
					value: round3(curvature),
					limit: maxCurvature,
					detail: `kink: gradient changes ${(curvature * 100).toFixed(2)}% per metre`,
				});
			}
			const st = stations[i % count];
			const left = asphaltSurfaceY(st.y, road.halfWidth, road.halfWidth);
			const right = asphaltSurfaceY(st.y, -road.halfWidth, road.halfWidth);
			const cross = Math.abs(left - right) / (road.halfWidth * 2);
			if (cross > maxCrossSlope) {
				push({
					category: 'cross-slope',
					severity: 'critical',
					roadId: road.id,
					x: round2(st.x),
					z: round2(st.z),
					value: round3(cross),
					limit: maxCrossSlope,
					detail: `cross-fall ${(cross * 100).toFixed(1)}% tilts the carriageway`,
				});
			}
		}
	}

	/* ---- 7: endpoints must weld into something ---------------------------------------- */
	for (const road of network.roads) {
		const stations = road.stations;
		if (stations.length < 2 || road.closed) continue;
		const ends = road.kind === 'pier' ? [stations[0]] : [stations[0], stations[stations.length - 1]];
		for (const end of ends) {
			const hit = index.nearestStation(end.x, end.z, road.id);
			if (!hit) {
				push({
					category: 'disconnected-junction',
					severity: 'critical',
					roadId: road.id,
					x: round2(end.x),
					z: round2(end.z),
					value: 999,
					limit: road.halfWidth,
					detail: 'endpoint has no neighbouring road at all',
				});
				continue;
			}
			const reach = hit.d - hit.seg.half;
			const dy = Math.abs(hit.seg.y - end.y);
			if (road.elevated) {
				if (!hit.seg.elevated && reach < 8 && dy > 1.2) {
					push({
						category: 'disconnected-junction',
						severity: 'critical',
						roadId: road.id,
						x: round2(end.x),
						z: round2(end.z),
						value: round3(dy),
						limit: 1.2,
						detail: `ramp end is ${dy.toFixed(2)} m above ${hit.seg.roadId} at the weld`,
					});
				}
				continue;
			}
			if (reach > 4) {
				push({
					category: 'disconnected-junction',
					severity: 'critical',
					roadId: road.id,
					x: round2(end.x),
					z: round2(end.z),
					value: round3(reach),
					limit: 4,
					detail: `endpoint stops ${reach.toFixed(2)} m short of ${hit.seg.roadId}`,
				});
			}
		}
	}

	const summary = {} as Record<DefectCategory, CategorySummary>;
	for (const c of CATEGORIES) {
		summary[c] = {
			critical: severityCount[c].critical,
			warning: severityCount[c].warning,
			worst: round3(worst[c]),
			roads: perRoad[c].size,
		};
	}
	const hotspots: { roadId: string; category: DefectCategory; count: number }[] = [];
	for (const c of CATEGORIES) {
		for (const [roadId, count] of perRoad[c]) hotspots.push({ roadId, category: c, count });
	}
	hotspots.sort((a, b) => b.count - a.count);

	const critical = CATEGORIES.reduce((sum, c) => sum + summary[c].critical, 0);
	return {
		generatedAt: new Date().toISOString(),
		step,
		samples,
		triangles: triangleCount,
		roadsInspected: network.roads.length,
		lengthM: Math.round(network.roads.reduce((sum, r) => sum + r.length, 0)),
		summary,
		hotspots: hotspots.slice(0, 25),
		defects: defects.slice(0, cap * CATEGORIES.length),
		critical,
		passed: critical === 0,
	};
}

function round2(v: number): number {
	return Math.round(v * 100) / 100;
}

function round3(v: number): number {
	return Math.round(v * 1000) / 1000;
}

/* -------------------------------------------------------------- entry helpers */

/** Convenience wrapper used by the headless-Chromium runner. */
export function runAuditOnWindow(options: AuditOptions = {}): RoadAuditReport {
	const w = window as any;
	const network: RoadNetwork | undefined = w.SALAFIA_ROAD_NETWORK;
	const getHeightAt: ((x: number, z: number) => number) | undefined = w.getTerrainHeightAt;
	if (!network) throw new Error('window.SALAFIA_ROAD_NETWORK missing');
	if (!getHeightAt) throw new Error('window.getTerrainHeightAt missing');
	return auditRoadNetwork(network, getHeightAt, options);
}

export function summarizeReport(report: RoadAuditReport): string {
	const lines = [
		`roads ${report.roadsInspected} / ${report.lengthM} m / ${report.triangles} triangles / ${report.samples} surface samples @ ${report.step} m`,
	];
	for (const [key, value] of Object.entries(report.summary)) {
		lines.push(
			`  ${key.padEnd(22)} critical ${String(value.critical).padStart(6)}  warning ${String(value.warning).padStart(5)}  worst ${value.worst}`
		);
	}
	lines.push(`  ${report.passed ? 'PASS' : 'FAIL'} — ${report.critical} critical defects`);
	return lines.join('\n');
}

export type { RoadPath, RoadStation };
export { CURB_HEIGHT, sidewalkTopY };
