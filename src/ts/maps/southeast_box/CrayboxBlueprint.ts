import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';

export const WORLD_SIZE = 8000;
export const WORLD_HALF = WORLD_SIZE / 2;
export const SEA_LEVEL = 0.0;
export const WATER_LEVEL = SEA_LEVEL;
export const MAX_ELEVATION = 420;
export const BRIDGE_DECK_Y = 35;
export const GRID_RES = 320; // 321 x 321 heightfield vertices (25 m spacing — fine enough to grade a road corridor)
export const ANALYSIS_RES = 1024; // Native resolution of the source layout/heightmap images: 8000 m / 1024 px = 7.8 m per pixel (halves the 512-px quantisation error of 15.6 m)
export const TEXTURE_RES = 1024; // Crisp terrain & ocean depth textures

export const LAYOUT_MAP_URL = 'assets/aistudio/1798712568842_ca0b7bc5.jpg';
export const HEIGHTMAP_URL = 'assets/aistudio/1798712680098_aedafde0.jpg';
export const SATELLITE_MAP_URL = 'assets/aistudio/IMG_9efeacfd-aadc-474b-a73a-d18e8dbf2ec0_5edec20d.jpg';

export type BiomeId =
	| 'southeast_city'
	| 'southwest_mountain'
	| 'northwest_peninsula'
	| 'northeast_desert';

export type AssetSlotCategory =
	| 'hero_neighborhood'
	| 'urban_blocks'
	| 'industrial_zones'
	| 'street_props'
	| 'nature_zones';

export interface RoadNode {
	x: number;
	y: number;
	z: number;
	biome: BiomeId;
	isBridge: boolean;
}

export interface BridgeSpan {
	id: string;
	kind: 'suspension' | 'highway' | 'rail';
	start: [number, number, number];
	end: [number, number, number];
	center: [number, number, number];
	length: number;
	width: number;
	dirX: number;
	dirZ: number;
	deckY: number;
	pixelCount: number;
}

/** One centre-line chain of the road plan, in world metres. `width` is the plan half-width. */
export interface PlanRoadChain {
	id: string;
	kind: 'road' | 'rail';
	points: { x: number; z: number }[];
	halfWidthM: number;
	/** True when the chain runs over open water (a bridge crossing drawn in the plan). */
	overWater: boolean;
	biome: BiomeId;
}

export type PlanRailChain = PlanRoadChain;

export interface RailSample {
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirZ: number;
	isBridge: boolean;
	biome: BiomeId;
}

export interface AssetSlot {
	id: string;
	category: AssetSlotCategory;
	biome: BiomeId;
	subtype: string;
	x: number;
	y: number;
	z: number;
	rotationY: number;
	width: number;
	depth: number;
	nearRoad: boolean;
}

export interface BiomeSummary {
	id: BiomeId;
	label: string;
	dominantColor: string;
	landRatio: number;
	avgHeight: number;
	maxHeight: number;
	center: [number, number];
}

export interface CrayboxBlueprint {
	version: number;
	name: string;
	worldSize: number;
	waterLevel: number;
	gridResolution: number;
	cellSize: number;
	sources: {
		layout: string;
		heightmap: string;
		satellite: string;
	};
	terrainGrid: number[][];
	biomes: Record<BiomeId, BiomeSummary>;
	roadNetwork: {
		sampleCount: number;
		landNodes: RoadNode[];
		bridgeNodes: RoadNode[];
	};
	railNetwork: {
		sampleCount: number;
		segments: RailSample[];
	};
	bridges: BridgeSpan[];
	/** Centre-line polylines traced directly from the layout plan (1024-px analysis). */
	planRoads: PlanRoadChain[];
	planRails: PlanRailChain[];
	assetSlots: Record<AssetSlotCategory, AssetSlot[]>;
	spawn: {
		player: [number, number, number];
		car: [number, number, number];
		helicopter: [number, number, number];
		lookAt: [number, number, number];
	};
	stats: {
		totalSlots: number;
		bridges: number;
		roadNodes: number;
		railNodes: number;
		landCoveragePct: number;
	};
}

export interface RepoAssetEntry {
	id: string;
	url: string;
	category: AssetSlotCategory;
	biome?: BiomeId;
	subtype?: string;
	targetHeight?: number;
	targetFootprint?: number;
	maxCount?: number;
	castShadow?: boolean;
}

export interface RepoAssetManifest {
	baseUrl?: string;
	assets: RepoAssetEntry[];
}

export interface RepoLoadResult {
	loaded: number;
	placed: number;
	skipped: number;
	errors: string[];
}

export interface BlueprintAnalysisOutput {
	blueprint: CrayboxBlueprint;
	terrainCanvas: HTMLCanvasElement;
	oceanCanvas: HTMLCanvasElement;
	getHeightAt: (x: number, z: number) => number;
}

declare global {
	interface Window {
		CRAYBOX_BLUEPRINT?: CrayboxBlueprint;
		exportCrayboxBlueprint?: () => void;
		loadCrayboxAssetsFromRepo?: (manifestUrl: string) => Promise<RepoLoadResult>;
	}
}

/* Deterministic hash — zero Math.random() */
function detHash01(ix: number, iz: number, salt: number): number {
	let h =
		(Math.imul(ix | 0, 374761393) +
			Math.imul(iz | 0, 668265263) +
			Math.imul(salt | 0, 2246822519)) |
		0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
	const t = clamp((x - e0) / (e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
}

function loadImage(relativeUrl: string): Promise<HTMLImageElement> {
	const url = new URL(relativeUrl, document.baseURI).href;
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
		img.src = url;
	});
}

function readImageData(img: HTMLImageElement, size: number): ImageData {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('2D canvas context unavailable');
	ctx.drawImage(img, 0, 0, size, size);
	return ctx.getImageData(0, 0, size, size);
}

const enum PxClass {
	Water = 0,
	Land = 1,
	Road = 2,
	Rail = 3,
}

function classifyLayoutPixel(r: number, g: number, b: number): PxClass {
	// Black corners & deep blue ocean/canals
	if (r < 36 && g < 36 && b < 36) return PxClass.Water;
	// Red circular railway (#FF0000)
	if (r > 125 && r > g * 1.45 && r > b * 1.45) return PxClass.Rail;
	const mx = Math.max(r, g, b);
	const mn = Math.min(r, g, b);
	const lum = 0.299 * r + 0.587 * g + 0.114 * b;
	// Blue-grey bridge-deck cores: over open water the plan's grey deck strokes (#808080
	// antialiased against #0000FF) read blue-dominant — measured on the NE-south twin and
	// mid twins: spread 38-84, lum ~121-138, b-g 34-109, and 77-92% of stroke pixels trip
	// the blue-water test below, so the whole crossing classified as ocean and no bridge
	// was ever extracted there. Pure ocean (#0000FF, spread 255) can never pass this gate.
	// Checked BEFORE the blue-water test; the (b-g)<90 cap keeps deep canal blue out.
	if (mx - mn < 70 && lum >= 55 && lum <= 232 && b - g < 90) return PxClass.Road;
	if (b > 115 && b > g * 1.28 && b > r * 1.28) return PxClass.Water;
	// Gray road & bridge mask (#808080)
	if (mx - mn < 50 && lum >= 58 && lum <= 212) return PxClass.Road;
	// Thin-street centre-lines: the plan's minor streets are drawn 1-2 px wide; JPEG
	// antialiasing blends them into the green fill, so their cores read as muted green-grey
	// (g only slightly above max(r,b), saturation far below the pure #00FF00 land fill whose
	// dominance is >= ~140). A pixel whose green dominance is < 95 AND whose overall spread
	// is < 135 is a street core or its fringe, never clean land. Measured on the source:
	// pure land dominance p5 = 69 but that tail is exactly these fringe pixels; cores sit at
	// dominance 12-90 with r,g,b all in 80-220. This gate recovers the dense city grids that
	// the pure-grey test missed (they were classified Land and never became roads).
	const greenDom = g - Math.max(r, b);
	if (greenDom < 75 && mx - mn < 90 && lum >= 55 && lum <= 232 && g >= 70) return PxClass.Road;
	// Green land/urban/forest (#00FF00 & dark green ridge)
	if (g > r * 1.08 && g > b * 1.08 && g > 50) return PxClass.Land;
	// Fallback: treat bright non-blue border fringes as road or water
	return b > g ? PxClass.Water : PxClass.Land;
}

/**
 * Classifies any world XZ point into one of the 4 archipelago islands
 * matching the 3D satellite render boundaries cleanly.
 */
export function classifyBiome(worldX: number, worldZ: number): BiomeId {
	// Northwest peninsula occupies top-left (-X, -Z) angled slightly SE across central bay
	if (worldZ < 440 && worldX < -320 - Math.max(0, worldZ + 760) * 0.42) {
		return 'northwest_peninsula';
	}
	// Northeast desert island occupies top-right (+X, -Z) above central channel
	if (worldZ < -240) {
		return 'northeast_desert';
	}
	// Southwest mountain island occupies bottom-left (-X, +Z)
	if (worldX < -360) {
		return 'southwest_mountain';
	}
	// Southeast BOX main starter coastal island
	return 'southeast_city';
}

function worldToGrid(val: number, res: number): number {
	return ((val + WORLD_HALF) / WORLD_SIZE) * res;
}

function gridToWorld(idx: number, res: number): number {
	return (idx / res) * WORLD_SIZE - WORLD_HALF;
}

/**
 * Computes two-pass approximate Euclidean distance transform (in pixels)
 * from every pixel to the nearest target pixel where `isTarget[i] === 1`.
 */
function distanceField(mask: Uint8Array, size: number, maxDist: number): Float32Array {
	const dist = new Float32Array(size * size);
	const INF = maxDist + 2;
	for (let i = 0; i < dist.length; i += 1) {
		dist[i] = mask[i] ? 0 : INF;
	}
	// Forward pass
	for (let y = 0; y < size; y += 1) {
		const row = y * size;
		for (let x = 0; x < size; x += 1) {
			const idx = row + x;
			let d = dist[idx];
			if (d === 0) continue;
			if (x > 0 && dist[idx - 1] + 1 < d) d = dist[idx - 1] + 1;
			if (y > 0) {
				if (dist[idx - size] + 1 < d) d = dist[idx - size] + 1;
				if (x > 0 && dist[idx - size - 1] + 1.414 < d) d = dist[idx - size - 1] + 1.414;
				if (x + 1 < size && dist[idx - size + 1] + 1.414 < d) d = dist[idx - size + 1] + 1.414;
			}
			dist[idx] = d;
		}
	}
	// Backward pass
	for (let y = size - 1; y >= 0; y -= 1) {
		const row = y * size;
		for (let x = size - 1; x >= 0; x -= 1) {
			const idx = row + x;
			let d = dist[idx];
			if (d === 0) continue;
			if (x + 1 < size && dist[idx + 1] + 1 < d) d = dist[idx + 1] + 1;
			if (y + 1 < size) {
				if (dist[idx + size] + 1 < d) d = dist[idx + size] + 1;
				if (x + 1 < size && dist[idx + size + 1] + 1.414 < d) d = dist[idx + size + 1] + 1.414;
				if (x > 0 && dist[idx + size - 1] + 1.414 < d) d = dist[idx + size - 1] + 1.414;
			}
			dist[idx] = d;
		}
	}
	return dist;
}

/**
 * Extracts straight bridge spans crossing open water by clustering
 * road/rail pixels whose distance to green land exceeds a coastal threshold.
 */
function extractBridges(
	classes: Uint8Array,
	distToGreen: Float32Array,
	size: number,
	getLandHeight: (x: number, z: number) => number
): {
	bridges: BridgeSpan[];
	bridgeMask: Uint8Array;
	hasOwnStroke: (cx: number, cz: number, ux: number, uz: number, lenM: number) => boolean;
} {
	// All pixel thresholds below are expressed in metres and converted with pxToWorld so the
	// extraction behaves identically at any ANALYSIS_RES (512: 15.6 m/px, 1024: 7.8 m/px).
	const pxToWorld = WORLD_SIZE / size;
	const coastPx = 81 / pxToWorld; // road/rail pixel farther than ~81 m from green land is over water
	const bridgeMask = new Uint8Array(size * size);
	for (let i = 0; i < classes.length; i += 1) {
		if ((classes[i] === PxClass.Road || classes[i] === PxClass.Rail) && distToGreen[i] >= coastPx) {
			bridgeMask[i] = 1;
		}
	}

	// Does a drawn deck stroke actually run along this candidate centreline? Sample the
	// bridge mask along the segment and require a continuous-ish run of mask pixels on the
	// line itself. True twins have their own stroke (measured ~100% coverage); suspension
	// cable fragments are thin arcs whose chord cuts across water with ~0% on-line pixels,
	// so this separates real second decks from cable artefacts where length alone cannot.
	const hasOwnStroke = (cx: number, cz: number, ux: number, uz: number, lenM: number): boolean => {
		const steps = Math.max(8, Math.round(lenM / (pxToWorld * 0.75)));
		let hit = 0;
		for (let s = 0; s <= steps; s += 1) {
			const t = s / steps - 0.5;
			const gx = clamp(Math.round(worldToGrid(cx + ux * lenM * t, size)), 0, size - 1);
			const gz = clamp(Math.round(worldToGrid(cz + uz * lenM * t, size)), 0, size - 1);
			if (bridgeMask[gz * size + gx]) hit += 1;
		}
		return hit / (steps + 1) > 0.45;
	};

	// Connected components separately per type (rail vs highway) so parallel SW-SE bridges stay distinct
	const visited = new Uint8Array(size * size);
	const bridges: BridgeSpan[] = [];
	const queue = new Int32Array(size * size);

	const scanType = (targetClass: PxClass): void => {
		visited.fill(0);
		for (let sy = 0; sy < size; sy += 1) {
			for (let sx = 0; sx < size; sx += 1) {
				const startIdx = sy * size + sx;
				if (!bridgeMask[startIdx] || visited[startIdx]) continue;
				const isRailStart = classes[startIdx] === PxClass.Rail;
				if ((targetClass === PxClass.Rail) !== isRailStart) continue;

				let head = 0;
				let tail = 0;
				queue[tail++] = startIdx;
				visited[startIdx] = 1;

				let sumX = 0;
				let sumZ = 0;
				const xs: number[] = [];
				const zs: number[] = [];

				while (head < tail) {
					const idx = queue[head++];
					const py = (idx / size) | 0;
					const px = idx - py * size;
					const wx = gridToWorld(px + 0.5, size);
					const wz = gridToWorld(py + 0.5, size);
					sumX += wx;
					sumZ += wz;
					xs.push(wx);
					zs.push(wz);

					// 8-connected only: at 1024 px a wider link window welds parallel bridges
					// Bridge strokes at 1024 px are JPEG-fragmented into shards with 1-px gaps;
					// link=1 keeps them as separate <240 m components that all get rejected
					// (measured: the mid twin pair and NW-SE causeway shatter into 140-225 m
					// shards). link=2 (5x5) rejoins each crossing into one component while
					// parallel twins (>= ~30 m apart, ~4 px) stay distinct; the band-split
					// below handles any twins that do weld.
					const link = 2;
					for (let dy = -link; dy <= link; dy += 1) {
						const ny = py + dy;
						if (ny < 0 || ny >= size) continue;
						for (let dx = -link; dx <= link; dx += 1) {
							if (dx === 0 && dy === 0) continue;
							const nx = px + dx;
							if (nx < 0 || nx >= size) continue;
							const nIdx = ny * size + nx;
							if (!bridgeMask[nIdx] || visited[nIdx]) continue;
							if ((classes[nIdx] === PxClass.Rail) !== isRailStart) continue;
							visited[nIdx] = 1;
							queue[tail++] = nIdx;
						}
					}
				}

				const count = xs.length;
				if (count < 8 * (size / 512) * (size / 512)) continue;

				const meanX = sumX / count;
				const meanZ = sumZ / count;

				// 2D covariance PCA -> dominant bridge axis
				let cxx = 0;
				let czz = 0;
				let cxz = 0;
				for (let k = 0; k < count; k += 1) {
					const dx = xs[k] - meanX;
					const dz = zs[k] - meanZ;
					cxx += dx * dx;
					czz += dz * dz;
					cxz += dx * dz;
				}
				const theta = 0.5 * Math.atan2(2 * cxz, cxx - czz);
				const dirX = Math.cos(theta);
				const dirZ = Math.sin(theta);

				let minProj = Infinity;
				let maxProj = -Infinity;
				let minPerp = Infinity;
				let maxPerp = -Infinity;
				for (let k = 0; k < count; k += 1) {
					const dx = xs[k] - meanX;
					const dz = zs[k] - meanZ;
					const p = dx * dirX + dz * dirZ;
					const q = -dx * dirZ + dz * dirX;
					if (p < minProj) minProj = p;
					if (p > maxProj) maxProj = p;
					if (q < minPerp) minPerp = q;
					if (q > maxPerp) maxPerp = q;
				}

				const rawLen = maxProj - minProj;
				const rawWidth = maxPerp - minPerp;
				// 180 m floor: at link=2 the thinnest real crossings (mid twin causeway
				// shards, NW-SE causeway) measure 182-259 m of over-water stroke; the old
				// 240 m floor rejected every one of them. Piers/docks are still excluded by
				// the two-shore landing check below.
				if (rawLen < 180) continue;
				// Wide components are either (a) the suspension bridge, whose drawn cables,
				// pylons and deck merge into one ~167 m-wide blob (measured on the plan:
				// 522 px, 902x167 m, centre (-993,-2197)), or (b) parallel twins welded by
				// antialiasing. Never reject on width alone — that gate deleted the real
				// suspension span. Instead slice the component into bands of <= ~70 m along
				// the perpendicular axis and emit each band that still spans >= 240 m with
				// both landings on real land. Narrow components take the single-span path.
				if (rawWidth > 95 && rawLen > 180) {
					const bandCount = Math.min(4, Math.max(2, Math.ceil(rawWidth / 70)));
					for (let bandIdx = 0; bandIdx < bandCount; bandIdx += 1) {
						const bandLo = minPerp + (rawWidth * bandIdx) / bandCount;
						const bandHi = minPerp + (rawWidth * (bandIdx + 1)) / bandCount;
						const bx: number[] = [];
						const bz: number[] = [];
						for (let k = 0; k < count; k += 1) {
							const dx = xs[k] - meanX;
							const dz = zs[k] - meanZ;
							const q = -dx * dirZ + dz * dirX;
							if (q >= bandLo && (bandIdx === bandCount - 1 ? q <= bandHi : q < bandHi)) {
								bx.push(xs[k]);
								bz.push(zs[k]);
							}
						}
						if (bx.length < 8 * (size / 512) * (size / 512)) continue;
						let bMin = Infinity;
						let bMax = -Infinity;
						let bMinQ = Infinity;
						let bMaxQ = -Infinity;
						let bsx = 0;
						let bsz = 0;
						for (let k = 0; k < bx.length; k += 1) {
							const dx = bx[k] - meanX;
							const dz = bz[k] - meanZ;
							const p = dx * dirX + dz * dirZ;
							const q = -dx * dirZ + dz * dirX;
							if (p < bMin) bMin = p;
							if (p > bMax) bMax = p;
							if (q < bMinQ) bMinQ = q;
							if (q > bMaxQ) bMaxQ = q;
							bsx += bx[k];
							bsz += bz[k];
						}
						const bLen = bMax - bMin;
						if (bLen < 240) continue;
						if ((bMaxQ - bMinQ) > 110) continue; // still a merged blob, not a span
						// Band centreline offset: a band sliced off-centre must emit its span
						// along the BAND's own centre, not the whole component's axis. Without
						// this the suspension deck lands ~80 m off the drawn stroke.
						const bMidQ = (bMinQ + bMaxQ) / 2;
						const bCx = meanX + -dirZ * bMidQ;
						const bCz = meanZ + dirX * bMidQ;
						const bMeanX = bsx / bx.length;
						const bMeanZ = bsz / bx.length;
						const padB = 84;
						const bsX = bCx + dirX * (bMin - padB);
						const bsZ = bCz + dirZ * (bMin - padB);
						const beX = bCx + dirX * (bMax + padB);
						const beZ = bCz + dirZ * (bMax + padB);
						const nearLandB = (wx: number, wz: number): boolean => {
							const gx = clamp(Math.round(worldToGrid(wx, size)), 0, size - 1);
							const gz = clamp(Math.round(worldToGrid(wz, size)), 0, size - 1);
							const reachPx = Math.max(10, Math.round(300 / pxToWorld));
							const stepPx = Math.max(2, Math.round(size / 512));
							for (let oy = -reachPx; oy <= reachPx; oy += stepPx) {
								const ny = gz + oy;
								if (ny < 0 || ny >= size) continue;
								for (let ox = -reachPx; ox <= reachPx; ox += stepPx) {
									const nx = gx + ox;
									if (nx < 0 || nx >= size) continue;
									if (classes[ny * size + nx] === PxClass.Land) return true;
								}
							}
							return false;
						};
						if (!nearLandB(bsX, bsZ) || !nearLandB(beX, beZ)) continue;
						const bsY = Math.max(WATER_LEVEL + 3.5, getLandHeight(bsX, bsZ));
						const beY = Math.max(WATER_LEVEL + 3.5, getLandHeight(beX, beZ));
						const bSuspension =
							!isRailStart && bMeanZ < -1700 && bMeanX > -1900 && bMeanX < -200 && bLen > 480;
						const bDeckY = bSuspension
							? Math.max(BRIDGE_DECK_Y + 6, Math.max(bsY, beY) + 18)
							: Math.max(BRIDGE_DECK_Y, Math.max(bsY, beY) + 8);
						bridges.push({
							id: `${isRailStart ? 'rail' : bSuspension ? 'suspension' : 'highway'}_bridge_${bridges.length + 1}`,
							kind: isRailStart ? 'rail' : bSuspension ? 'suspension' : 'highway',
							start: [round1(bsX), round1(bsY), round1(bsZ)],
							end: [round1(beX), round1(beY), round1(beZ)],
							center: [round1(bMeanX), round1(bDeckY), round1(bMeanZ)],
							length: round1(bLen + padB * 2),
							width: round1(clamp(isRailStart ? Math.max(16, (bMaxQ - bMinQ) * 0.85) : Math.max(28, (bMaxQ - bMinQ) * 0.9), 16, 68)),
							dirX: round4(dirX),
							dirZ: round4(dirZ),
							deckY: round1(bDeckY),
							pixelCount: Math.round(bx.length * pxToWorld * 0.01),
						});
					}
					continue;
				}

				// Exclude pure dead-end harbor docks (both ends must approach real land/road)
				const pad = 84; // slight overlap into shoreline abutments for seamless driving
				const sX = meanX + dirX * (minProj - pad);
				const sZ = meanZ + dirZ * (minProj - pad);
				const eX = meanX + dirX * (maxProj + pad);
				const eZ = meanZ + dirZ * (maxProj + pad);

				const sampleNearLand = (wx: number, wz: number): boolean => {
					const gx = clamp(Math.round(worldToGrid(wx, size)), 0, size - 1);
					const gz = clamp(Math.round(worldToGrid(wz, size)), 0, size - 1);
					const reachPx = Math.max(10, Math.round(300 / pxToWorld));
					const stepPx = Math.max(2, Math.round(size / 512));
					for (let oy = -reachPx; oy <= reachPx; oy += stepPx) {
						const ny = gz + oy;
						if (ny < 0 || ny >= size) continue;
						for (let ox = -reachPx; ox <= reachPx; ox += stepPx) {
							const nx = gx + ox;
							if (nx < 0 || nx >= size) continue;
							if (classes[ny * size + nx] === PxClass.Land) return true;
						}
					}
					return false;
				};
				if (!sampleNearLand(sX, sZ) || !sampleNearLand(eX, eZ)) continue;

				const sY = Math.max(WATER_LEVEL + 3.5, getLandHeight(sX, sZ));
				const eY = Math.max(WATER_LEVEL + 3.5, getLandHeight(eX, eZ));
				const isSuspension =
					!isRailStart && meanZ < -1700 && meanX > -1900 && meanX < -200 && rawLen > 480;
				const deckY = isSuspension
					? Math.max(BRIDGE_DECK_Y + 6, Math.max(sY, eY) + 18)
					: Math.max(BRIDGE_DECK_Y, Math.max(sY, eY) + 8);

				bridges.push({
					id: `${isRailStart ? 'rail' : isSuspension ? 'suspension' : 'highway'}_bridge_${bridges.length + 1}`,
					kind: isRailStart ? 'rail' : isSuspension ? 'suspension' : 'highway',
					start: [round1(sX), round1(sY), round1(sZ)],
					end: [round1(eX), round1(eY), round1(eZ)],
					center: [round1(meanX), round1(deckY), round1(meanZ)],
					length: round1(rawLen + pad * 2),
					width: round1(clamp(isRailStart ? Math.max(16, rawWidth * 0.85) : Math.max(28, rawWidth * 0.9), 16, 68)),
					dirX: round4(dirX),
					dirZ: round4(dirZ),
					deckY: round1(deckY),
					pixelCount: Math.round(count * pxToWorld * 0.01),
				});
			}
		}
	};

	scanType(PxClass.Road);
	scanType(PxClass.Rail);

	// Deduplicate: the suspension stroke is drawn with cables/pyons that can fragment into
	// two clusters, and the wide-band split can re-emit a span already found. Keep the
	// longest span per (kind, centre within 220 m) neighbourhood.
	// Parallel twins are REAL separate decks ~43-62 m apart (measured on the plan: mid
	// twins at (-292,-1500)/(-328,-1551), NE-south twins at (1803,-471)/(1845,-452)), so a
	// centre-distance-only rule deletes the second deck of every twin pair. A span is a
	// duplicate only when it overlaps an already-kept span along BOTH axes: same family
	// (suspension/highway are one road family — a suspension re-emit must collapse against
	// the kept suspension span, not survive as a second 'kind'), axes parallel (|dot|>0.9),
	// axial overlap > 50% of the shorter span, AND centreline offset < 30 m — UNLESS the
	// pair looks like a true twin: offset 30-85 m AND lengths within 10% (measured twin
	// pairs: mid 885/881 m, SW 707/699 m, NE-south 544/536 m). The suspension bridge's
	// cable arcs also sit 70-90 m off the deck centreline but measure 670-780 m against
	// the 1117 m deck, so the length test collapses them while true twins survive.
	// (Verified visually on plan crops: SW crossing is two drawn decks; the suspension
	// extra spans fall on drawn cables/pylons, not decks.) The looser offset-only cut
	// kept those cable spans and dropped road precision to 94.5%.
	const deduped: BridgeSpan[] = [];
	for (const br of bridges.slice().sort((a, b) => b.length - a.length)) {
		const isDup = deduped.some((d) => {
			const fam = (k: BridgeSpan['kind']) => (k === 'rail' ? 'rail' : 'road');
			if (fam(d.kind) !== fam(br.kind)) return false;
			if (Math.abs(d.dirX * br.dirX + d.dirZ * br.dirZ) < 0.9) return false;
			const ux = d.dirX;
			const uz = d.dirZ;
			const cdx = br.center[0] - d.center[0];
			const cdz = br.center[2] - d.center[2];
			const axial = Math.abs(cdx * ux + cdz * uz);
			const perp = Math.abs(-cdx * uz + cdz * ux);
			// True 1D overlap of the two spans projected on the shared axis (centres offset
			// by `axial`). The naive minLen-axial form overstates overlap when lengths differ
			// a lot (a 1285 m chord centred near a 1117 m suspension deck "overlaps" it at
			// perp=965 m), which wrongly killed the mid twin chain candidate.
			const overlap = Math.min(d.length, br.length) - Math.abs(d.length - br.length) / 2 - axial;
			if (overlap <= 0.5 * Math.min(d.length, br.length)) return false;
			if (perp < 30) return true;
			const lenRatio = Math.min(d.length, br.length) / Math.max(d.length, br.length);
			const looksLikeTwin = perp < 85 && lenRatio > 0.9;
			if (!looksLikeTwin) return true;
			// Twin claim must also pass the drawn-stroke test on the candidate centreline:
			// real decks have their own stroke pixels; cable chords cut across open water.
			return !hasOwnStroke(br.center[0], br.center[2], br.dirX, br.dirZ, br.length);
		});
		if (isDup) continue;
		deduped.push(br);
	}
	deduped.forEach((br, i) => {
		br.id = `${br.kind}_bridge_${i + 1}`;
	});
	return {
		bridges: deduped,
		bridgeMask,
		hasOwnStroke,
	};
}

function round1(v: number): number {
	return Math.round(v * 10) / 10;
}
function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
}

/* ------------------------------------------------- plan centre-line extraction */

/**
 * Two-pass chamfer distance inside a binary mask (in pixels). Used to measure the plan
 * road half-width per pixel and to keep skeleton points on the true centre-line.
 */
function maskDistance(mask: Uint8Array, size: number): Float32Array {
	const dist = new Float32Array(size * size);
	const INF = 1e6;
	for (let i = 0; i < dist.length; i += 1) dist[i] = mask[i] ? INF : 0;
	for (let y = 0; y < size; y += 1) {
		const row = y * size;
		for (let x = 0; x < size; x += 1) {
			const idx = row + x;
			let d = dist[idx];
			if (d === 0) continue;
			if (x > 0 && dist[idx - 1] + 1 < d) d = dist[idx - 1] + 1;
			if (y > 0) {
				if (dist[idx - size] + 1 < d) d = dist[idx - size] + 1;
				if (x > 0 && dist[idx - size - 1] + 1.4142 < d) d = dist[idx - size - 1] + 1.4142;
				if (x + 1 < size && dist[idx - size + 1] + 1.4142 < d) d = dist[idx - size + 1] + 1.4142;
			}
			dist[idx] = d;
		}
	}
	for (let y = size - 1; y >= 0; y -= 1) {
		const row = y * size;
		for (let x = size - 1; x >= 0; x -= 1) {
			const idx = row + x;
			let d = dist[idx];
			if (d === 0) continue;
			if (x + 1 < size && dist[idx + 1] + 1 < d) d = dist[idx + 1] + 1;
			if (y + 1 < size) {
				if (dist[idx + size] + 1 < d) d = dist[idx + size] + 1;
				if (x + 1 < size && dist[idx + size + 1] + 1.4142 < d) d = dist[idx + size + 1] + 1.4142;
				if (x > 0 && dist[idx + size - 1] + 1.4142 < d) d = dist[idx + size - 1] + 1.4142;
			}
			dist[idx] = d;
		}
	}
	return dist;
}

/**
 * Hysteresis threshold: keep every "weak" pixel (a near-grey, near-desaturated JPEG fringe)
 * that is 8-connected to a "strong" road pixel. The plan's grey strokes are antialiased and
 * the JPEG pass fragments them into hundreds of specks; hysteresis reconnects the real
 * strokes while isolated noise specks (never touching a strong pixel) drop out.
 */
function hysteresisMask(
	strong: Uint8Array,
	weak: Uint8Array,
	size: number
): Uint8Array {
	// Bounded hysteresis: a weak pixel may join only within `maxSteps` 8-connected steps of a
	// strong pixel. Unbounded hysteresis with weak = Land floods entire islands (every road
	// touches green land, so the whole island becomes "road"), which destroyed the measured
	// half-widths (200–300 m) and made the skeleton meaningless. Three steps at 1024 px
	// (≈23 m) bridge the antialiased JPEG gaps in a stroke without ever leaving the stroke.
	const maxSteps = size >= 1024 ? 3 : 2;
	const out = new Uint8Array(strong);
	const queue = new Int32Array(size * size);
	const depth = new Int16Array(size * size);
	let head = 0;
	let tail = 0;
	for (let i = 0; i < strong.length; i += 1) {
		if (strong[i]) queue[tail++] = i;
	}
	while (head < tail) {
		const idx = queue[head++];
		if (depth[idx] >= maxSteps) continue;
		const py = (idx / size) | 0;
		const px = idx - py * size;
		for (let dy = -1; dy <= 1; dy += 1) {
			const ny = py + dy;
			if (ny < 0 || ny >= size) continue;
			for (let dx = -1; dx <= 1; dx += 1) {
				if (dx === 0 && dy === 0) continue;
				const nx = px + dx;
				if (nx < 0 || nx >= size) continue;
				const nIdx = ny * size + nx;
				if (!out[nIdx] && weak[nIdx]) {
					out[nIdx] = 1;
					depth[nIdx] = depth[idx] + 1;
					queue[tail++] = nIdx;
				}
			}
		}
	}
	return out;
}

/**
 * Zhang–Suen thinning to a 1-px skeleton. Runs on a copy so the mask distance (and therefore
 * the measured half-widths) stays available for width sampling along the skeleton.
 */
function skeletonize(maskIn: Uint8Array, size: number): Uint8Array {
	const img = new Uint8Array(maskIn);
	const at = (x: number, y: number) => (x < 0 || y < 0 || x >= size || y >= size ? 0 : img[y * size + x]);
	let changed = true;
	let guard = 0;
	while (changed && guard < 64) {
		guard += 1;
		changed = false;
		for (let step = 0; step < 2; step += 1) {
			const remove: number[] = [];
			for (let y = 1; y < size - 1; y += 1) {
				for (let x = 1; x < size - 1; x += 1) {
					const idx = y * size + x;
					if (!img[idx]) continue;
					const p2 = at(x, y - 1);
					const p3 = at(x + 1, y - 1);
					const p4 = at(x + 1, y);
					const p5 = at(x + 1, y + 1);
					const p6 = at(x, y + 1);
					const p7 = at(x - 1, y + 1);
					const p8 = at(x - 1, y);
					const p9 = at(x - 1, y - 1);
					const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
					if (b < 2 || b > 6) continue;
					let a = 0;
					const seq = [p2, p3, p4, p5, p6, p7, p8, p9];
					for (let k = 0; k < 8; k += 1) {
						if (seq[k] === 0 && seq[(k + 1) % 8] === 1) a += 1;
					}
					if (a !== 1) continue;
					if (step === 0) {
						if (p2 * p4 * p6 !== 0) continue;
						if (p4 * p6 * p8 !== 0) continue;
					} else {
						if (p2 * p4 * p8 !== 0) continue;
						if (p2 * p6 * p8 !== 0) continue;
					}
					remove.push(idx);
				}
			}
			if (remove.length) {
				changed = true;
				for (const idx of remove) img[idx] = 0;
			}
		}
	}
	return img;
}

/** Douglas–Peucker simplification on world-space points (tolerance in metres). */
function simplifyWorldPoints(points: { x: number; z: number }[], tolerance: number): { x: number; z: number }[] {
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
	return points.filter((_, i) => keep[i]);
}

/**
 * Walks a skeleton into maximal chains between endpoints (degree 1) and junctions (degree ≥ 3).
 * Short spur branches (< 25 m) — JPEG/thinning artefacts along stroke edges — are pruned so
 * they never become spurious roads. Chains shorter than 90 m are dropped as noise.
 */
function traceSkeletonChains(
	skeleton: Uint8Array,
	size: number,
	pxToWorld: number
): { chain: number[]; closed: boolean }[] {
	const degree = new Int16Array(size * size);
	const neighboursOf = (idx: number): number[] => {
		const py = (idx / size) | 0;
		const px = idx - py * size;
		const out: number[] = [];
		for (let dy = -1; dy <= 1; dy += 1) {
			const ny = py + dy;
			if (ny < 0 || ny >= size) continue;
			for (let dx = -1; dx <= 1; dx += 1) {
				if (dx === 0 && dy === 0) continue;
				const nx = px + dx;
				if (nx < 0 || nx >= size) continue;
				if (skeleton[ny * size + nx]) out.push(ny * size + nx);
			}
		}
		return out;
	};
	for (let i = 0; i < skeleton.length; i += 1) {
		if (skeleton[i]) degree[i] = neighboursOf(i).length;
	}
	const isNode = (idx: number) => degree[idx] !== 2;
	const visitedEdge = new Set<string>();
	const chains: { chain: number[]; closed: boolean }[] = [];
	const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

	const walk = (start: number, next: number): number[] => {
		const chain = [start, next];
		visitedEdge.add(edgeKey(start, next));
		let prev = start;
		let cur = next;
		let guard = size * size;
		while (!isNode(cur) && guard-- > 0) {
			const nbs = neighboursOf(cur).filter((n) => n !== prev);
			if (nbs.length === 0) break;
			const nxt = nbs[0];
			if (visitedEdge.has(edgeKey(cur, nxt))) break;
			visitedEdge.add(edgeKey(cur, nxt));
			chain.push(nxt);
			prev = cur;
			cur = nxt;
		}
		return chain;
	};

	// Chains anchored at endpoints / junctions.
	for (let i = 0; i < skeleton.length; i += 1) {
		if (!skeleton[i] || !isNode(i)) continue;
		for (const nb of neighboursOf(i)) {
			if (visitedEdge.has(edgeKey(i, nb))) continue;
			const chain = walk(i, nb);
			if (chain.length >= 2) chains.push({ chain, closed: false });
		}
	}
	// Pure cycles (no nodes): ring roads that close on themselves.
	for (let i = 0; i < skeleton.length; i += 1) {
		if (!skeleton[i]) continue;
		for (const nb of neighboursOf(i)) {
			if (visitedEdge.has(edgeKey(i, nb))) continue;
			const chain = walk(i, nb);
			if (chain.length >= 3 && chain[chain.length - 1] === i) {
				chains.push({ chain: chain.slice(0, -1), closed: true });
			} else if (chain.length >= 2) {
				chains.push({ chain, closed: false });
			}
		}
	}

	const chainLengthM = (chain: number[]): number => {
		let total = 0;
		for (let i = 1; i < chain.length; i += 1) {
			const ay = (chain[i - 1] / size) | 0;
			const ax = chain[i - 1] - ay * size;
			const by = (chain[i] / size) | 0;
			const bx = chain[i] - by * size;
			total += Math.hypot(bx - ax, by - ay) * pxToWorld;
		}
		return total;
	};

	// Stitch chains at junction nodes: at every degree>=3 pixel, continue each chain along
	// its straightest available continuation (dot >= 0.35 with the incoming direction).
	// Without this the network shatters into one fragment per block (verified offline:
	// raw tracing keeps only ~15 km of roads; stitching recovers ~36 km in 135 chains).
	const toWorldPt = (idx: number) => {
		const py = (idx / size) | 0;
		const px = idx - py * size;
		return { x: (px + 0.5) * pxToWorld - WORLD_HALF, z: (py + 0.5) * pxToWorld - WORLD_HALF };
	};
	const endDir = (chain: number[], atStart: boolean): { x: number; z: number } => {
		const n = chain.length;
		const a = toWorldPt(atStart ? chain[0] : chain[n - 1]);
		const b = toWorldPt(atStart ? chain[Math.min(5, n - 1)] : chain[Math.max(0, n - 6)]);
		const dx = a.x - b.x;
		const dz = a.z - b.z;
		const len = Math.hypot(dx, dz) || 1;
		return { x: dx / len, z: dz / len };
	};
	const byEndpoint = new Map<number, number[]>();
	chains.forEach((c, i) => {
		if (c.closed || c.chain.length < 2) return;
		for (const e of [c.chain[0], c.chain[c.chain.length - 1]]) {
			const list = byEndpoint.get(e) || [];
			list.push(i);
			byEndpoint.set(e, list);
		}
	});
	const usedChain = new Uint8Array(chains.length);
	const stitched: { chain: number[]; closed: boolean }[] = [];
	for (let i = 0; i < chains.length; i += 1) {
		if (usedChain[i]) continue;
		usedChain[i] = 1;
		let cur = chains[i].chain.slice();
		const curClosed = chains[i].closed;
		if (!curClosed) {
			// Extend forward, then backward, always taking the straightest continuation.
			for (const forward of [true, false]) {
				let guard = chains.length;
				while (guard-- > 0) {
					const endIdx = forward ? cur[cur.length - 1] : cur[0];
					const candidates = byEndpoint.get(endIdx) || [];
					if (candidates.length < 2) break;
					const inDir = endDir(cur, !forward);
					let bestJ = -1;
					let bestDot = 0.35;
					let bestSeg: number[] | null = null;
					for (const j of candidates) {
						if (usedChain[j] || j === i) continue;
						const seg0 = chains[j].chain;
						if (seg0.length < 2) continue;
						// Orient seg so the shared junction sits at the correct end for this merge
						// direction, and take seg's travel direction at the junction in merged order.
						// endDir() returns the OUTWARD direction at an endpoint, hence the negations.
						let seg: number[] | null = null;
						let segDir = { x: 0, z: 0 };
						if (forward) {
							seg = seg0[0] === endIdx ? seg0 : seg0[seg0.length - 1] === endIdx ? seg0.slice().reverse() : null;
							if (seg) { const d = endDir(seg, true); segDir = { x: -d.x, z: -d.z }; } // away from junction
						} else {
							seg = seg0[seg0.length - 1] === endIdx ? seg0 : seg0[0] === endIdx ? seg0.slice().reverse() : null;
							if (seg) segDir = endDir(seg, false); // toward junction (seg ends at junction)
						}
						if (!seg) continue;
						const dot = forward
							? inDir.x * segDir.x + inDir.z * segDir.z
							: -(inDir.x * segDir.x + inDir.z * segDir.z);
						if (dot > bestDot) {
							bestDot = dot;
							bestJ = j;
							bestSeg = seg;
						}
					}
					if (bestJ < 0 || !bestSeg) break;
					usedChain[bestJ] = 1;
					cur = forward ? cur.concat(bestSeg.slice(1)) : bestSeg.slice(0, -1).concat(cur);
				}
			}
		}
		stitched.push({ chain: cur, closed: curClosed });
	}
	chains.length = 0;
	chains.push(...stitched);

	// Prune short spurs attached to a junction, then drop remaining noise chains.
	const endpoints = new Set<number>();
	for (const c of chains) {
		if (!c.closed && c.chain.length > 1) {
			endpoints.add(c.chain[0]);
			endpoints.add(c.chain[c.chain.length - 1]);
		}
	}
	return chains.filter((c) => {
		const len = chainLengthM(c.chain);
		// 45 m floor (was 90 m): the NW grid's shortest true street segments measure
		// 55-90 m and were being dropped wholesale (measured: ~3.4k on-land plan pixels
		// with no chain within 31 m, in 30-90 m fragments). JPEG/thinning artefacts are
		// < 25 m, so 45 m keeps them out while restoring the short streets.
		if (len < 45) return false;
		// No spur pruning: the plan's dense grids are drawn as short junction-to-endpoint
		// segments (blocks ~90-160 m); deleting them removed whole street grids (measured:
		// NW recall stuck at ~65% while its chains existed). The 90 m floor above already
		// (now 45 m — see above)
		// drops JPEG thinning artefacts, which are < 25 m.
		return true;
	});
}

/**
 * Extracts centre-line chains for one plan class (road or rail):
 * hysteresis mask → distance field (half-widths) → Zhang–Suen skeleton → chain tracing →
 * world-space Douglas–Peucker (tolerance 6 m ≈ sub-pixel at 1024). Over-water chains are
 * kept but flagged so the road builder can stop the at-grade network at the shoreline and
 * let the extracted bridge spans own the crossing.
 */
function extractPlanChains(
	classes: Uint8Array,
	size: number,
	targetClass: PxClass,
	distToGreen: Float32Array,
	coastPx: number,
	idPrefix: string,
	kind: 'road' | 'rail'
): PlanRoadChain[] {
	const strong = new Uint8Array(size * size);
	const weak = new Uint8Array(size * size);
	for (let i = 0; i < classes.length; i += 1) {
		const c = classes[i];
		if (c === targetClass) strong[i] = 1;
		// Water is deliberately NOT weak: the classifier's fallback labels shoreline fringe
		// pixels as Water, so a weak-water flood would swallow entire bays and inflate every
		// measured half-width to the clamp. Weak = green land fringe only.
		else if (c === PxClass.Land) weak[i] = 1;
	}
	// One-step fringe only: the classifier's thin-street gate already captures street cores,
	// so a single hysteresis step merely rounds the antialiased edge (widths grow by <=1 px,
	// ~8 m) without the island-flooding that unbounded/multi-step dilation caused earlier
	// (measured 200-300 m half-widths). This keeps 1-px JPEG-broken strokes connected.
	// Mask = strong set only. Any hysteresis dilation was measured to inflate plan strokes
	// 3-4x (half-widths 130-300 m) and spawn thousands of spurious skeleton branches,
	// because every road touches green land. The classifier's thin-street gate already
	// captures street cores, so the strong set alone forms coherent strokes (verified by
	// offline simulation: half-widths 8-16 m, chains to 2.1 km).
	void weak;
	const mask = strong;
	const distIn = maskDistance(mask, size);
	const skeleton = skeletonize(mask, size);
	const pxToWorld = WORLD_SIZE / size;
	let traced = traceSkeletonChains(skeleton, size, pxToWorld);
	// Gap linking for over-water bridge strokes: JPEG noise breaks a bridge stroke into
	// shards; the longest chain ending near the water is extended straight to the nearest
	// chain endpoint on the far shore (within 700 m, roughly collinear) so one chain owns
	// the whole crossing. Land chains are untouched (their gaps are junctions, not breaks).
	{
		const endpointOf = (c: { chain: number[] }) => c.chain[c.chain.length - 1];
		const startpointOf = (c: { chain: number[] }) => c.chain[0];
		const toWorld = (idx: number) => {
			const py = (idx / size) | 0;
			const px = idx - py * size;
			return { x: gridToWorld(px + 0.5, size), z: gridToWorld(py + 0.5, size) };
		};
		const chainLenM = (c: { chain: number[] }) => {
			let t = 0;
			for (let i = 1; i < c.chain.length; i += 1) {
				const a = toWorld(c.chain[i - 1]);
				const b = toWorld(c.chain[i]);
				t += Math.hypot(b.x - a.x, b.z - a.z);
			}
			return t;
		};
		const overWaterFrac = (c: { chain: number[] }) => {
			let n = 0;
			for (const idx of c.chain) if (distToGreen[idx] >= coastPx) n += 1;
			return c.chain.length ? n / c.chain.length : 0;
		};
		const merged = new Set<number>();
		for (let i = 0; i < traced.length; i += 1) {
			if (merged.has(i)) continue;
			const a = traced[i];
			if (overWaterFrac(a) < 0.2 && chainLenM(a) < 500) continue;
			const aEnd = toWorld(endpointOf(a));
			const aPrev = toWorld(a.chain[Math.max(0, a.chain.length - 6)]);
			let bestJ = -1;
			let bestD = 700;
			for (let j = 0; j < traced.length; j += 1) {
				if (j === i || merged.has(j)) continue;
				const bStart = toWorld(startpointOf(traced[j]));
				const d = Math.hypot(bStart.x - aEnd.x, bStart.z - aEnd.z);
				if (d < bestD) {
					bestD = d;
					bestJ = j;
				}
			}
			if (bestJ < 0) continue;
			const b = traced[bestJ];
			const bStart = toWorld(startpointOf(b));
			const dirX = aEnd.x - aPrev.x;
			const dirZ = aEnd.z - aPrev.z;
			const dl = Math.hypot(dirX, dirZ) || 1;
			const dot = ((bStart.x - aEnd.x) * dirX + (bStart.z - aEnd.z) * dirZ) / (dl * (bestD || 1));
			if (dot < 0.55) continue; // far endpoint must lie roughly ahead of the chain
			a.chain = a.chain.concat(b.chain);
			merged.add(bestJ);
		}
		traced = traced.filter((_, i) => !merged.has(i));
	}

	const out: PlanRoadChain[] = [];
	for (const { chain, closed } of traced) {
		const worldPts: { x: number; z: number }[] = [];
		let hwSum = 0;
		let overWater = 0;
		for (const idx of chain) {
			const py = (idx / size) | 0;
			const px = idx - py * size;
			worldPts.push({ x: gridToWorld(px + 0.5, size), z: gridToWorld(py + 0.5, size) });
			hwSum += Math.max(0.6, distIn[idx]) * pxToWorld;
			if (distToGreen[idx] >= coastPx) overWater += 1;
		}
		if (worldPts.length < 3) continue;
		const simplified = simplifyWorldPoints(worldPts, 6);
		if (simplified.length < 2) continue;
		const mid = worldPts[Math.floor(worldPts.length / 2)];
		out.push({
			id: `${idPrefix}_${out.length + 1}`,
			kind,
			points: simplified,
			halfWidthM: Math.round((hwSum / chain.length) * 10) / 10,
			overWater: overWater > chain.length * 0.25,
			biome: classifyBiome(mid.x, mid.z),
		});
		void closed;
	}
	return out;
}

/**
 * Full deterministic analysis pipeline reading Layout Map, Heightmap, and Satellite Render
 * via HTMLCanvasElement getImageData, building window.CRAYBOX_BLUEPRINT + high-res textures.
 */
export async function analyzeCrayboxMaps(): Promise<BlueprintAnalysisOutput> {
	const [layoutImg, heightImg, satImg] = await Promise.all([
		loadImage(LAYOUT_MAP_URL),
		loadImage(HEIGHTMAP_URL),
		loadImage(SATELLITE_MAP_URL),
	]);

	// 1. Read analysis resolution (1024x1024, the native source size) for pixel classification,
	// bridges, rail centre-lines and slots. Pixel thresholds below scale with N so the geometry
	// is identical in metres to the old 512-px analysis, only the quantisation error halves.
	const layoutData = readImageData(layoutImg, ANALYSIS_RES);
	const heightData = readImageData(heightImg, ANALYSIS_RES);
	const satData = readImageData(satImg, ANALYSIS_RES);

	const N = ANALYSIS_RES;
	const PX = WORLD_SIZE / N; // metres per analysis pixel (7.8125 at 1024)
	const m2px = (metres: number) => metres / PX;
	const classes = new Uint8Array(N * N);
	const greenMask = new Uint8Array(N * N);
	const landMask = new Uint8Array(N * N);
	const waterMask = new Uint8Array(N * N);

	for (let i = 0; i < N * N; i += 1) {
		const o = i * 4;
		const cls = classifyLayoutPixel(layoutData.data[o], layoutData.data[o + 1], layoutData.data[o + 2]);
		classes[i] = cls;
		if (cls === PxClass.Land) {
			greenMask[i] = 1;
			landMask[i] = 1;
		} else if (cls === PxClass.Water) {
			waterMask[i] = 1;
		}
	}

	// Distance from green land (to separate interior land roads/rails from over-water bridges!)
	const distToGreen = distanceField(greenMask, N, Math.ceil(m2px(1000)));

	// Reclassify road/rail pixels hugging green land as landMask so terrain stays solid beneath them
	for (let i = 0; i < N * N; i += 1) {
		if ((classes[i] === PxClass.Road || classes[i] === PxClass.Rail) && distToGreen[i] < m2px(81)) {
			landMask[i] = 1;
		} else if (classes[i] === PxClass.Water) {
			waterMask[i] = 1;
		}
	}
	// Mark any road/rail far from green land as water underneath (bridges will float above!)
	for (let i = 0; i < N * N; i += 1) {
		if (!landMask[i]) waterMask[i] = 1;
	}

	const distToWater = distanceField(waterMask, N, Math.ceil(m2px(750)));
	const distToLand = distanceField(landMask, N, Math.ceil(m2px(750)));

	// Helper: calibrated elevation from grayscale Heightmap + island biome profile
	const rawHeightAtPx = (px: number, py: number): number => {
		const x = clamp(px, 0, N - 1);
		const y = clamp(py, 0, N - 1);
		const idx = y * N + x;
		if (!landMask[idx]) {
			const depthT = smoothstep(0, m2px(219), distToLand[idx]);
			return lerp(WATER_LEVEL - 4, WATER_LEVEL - 34, depthT);
		}
		// 3x3 gentle height smoothing ignoring water pixels
		let sum = 0;
		let wSum = 0;
		for (let dy = -1; dy <= 1; dy += 1) {
			const ny = clamp(y + dy, 0, N - 1);
			for (let dx = -1; dx <= 1; dx += 1) {
				const nx = clamp(x + dx, 0, N - 1);
				const nIdx = ny * N + nx;
				if (!landMask[nIdx]) continue;
				const lum = heightData.data[nIdx * 4] / 255;
				const wt = dx === 0 && dy === 0 ? 2 : 1;
				sum += lum * wt;
				wSum += wt;
			}
		}
		const hNorm = wSum > 0 ? sum / wSum : 0.25;
		const wx = gridToWorld(x + 0.5, N);
		const wz = gridToWorld(y + 0.5, N);
		const biome = classifyBiome(wx, wz);

		// Taper shoreline smoothly down to SEA_LEVEL while keeping all land vertices strictly > SEA_LEVEL + 0.5
		const shoreT = smoothstep(m2px(6), m2px(86), distToWater[idx]);

		let landH = SEA_LEVEL + 4;
		if (biome === 'southwest_mountain') {
			// Dramatic alpine ridge reaching MAX_ELEVATION = 420 m matching Image 2 & Image 3
			landH = SEA_LEVEL + 4 + Math.pow(hNorm, 1.35) * (MAX_ELEVATION - SEA_LEVEL - 4);
		} else if (biome === 'northwest_peninsula') {
			// Stepped urban coastal plateau
			landH = SEA_LEVEL + 4 + Math.pow(hNorm, 1.15) * 165;
		} else if (biome === 'northeast_desert') {
			// Raised sandstone mesa plateau
			landH = SEA_LEVEL + 6 + smoothstep(0.08, 0.72, hNorm) * 125;
		} else {
			// Southeast BOX — flat, drivable coastal plains with subtle gentle relief
			landH = SEA_LEVEL + 3.5 + Math.pow(hNorm, 1.2) * 32;
		}
		return Math.max(SEA_LEVEL + 0.6, lerp(SEA_LEVEL + 0.6, landH, shoreT));
	};

	// 2. Build terrainGrid (161 x 161) used identically by Three.js mesh & Cannon.js Heightfield
	// Orientation: zi = 0 -> worldZ = -WORLD_HALF (top of image, v = 1 with flipY = true)
	const terrainGrid: number[][] = [];
	for (let zi = 0; zi <= GRID_RES; zi += 1) {
		const row: number[] = [];
		const py = Math.round((zi / GRID_RES) * (N - 1));
		for (let xi = 0; xi <= GRID_RES; xi += 1) {
			const px = Math.round((xi / GRID_RES) * (N - 1));
			let h = round1(rawHeightAtPx(px, py));
			if (landMask[py * N + px] && h <= SEA_LEVEL + 0.5) {
				h = round1(SEA_LEVEL + 0.6);
			}
			row.push(h);
		}
		terrainGrid.push(row);
	}

	// Exact triangle-plane height lookup strictly matched to Three.js mesh & Cannon.js Heightfield
	// Diagonal in each cell connects (xi, zi) <-> (xi + 1, zi + 1):
	//   fx <= fz -> triangle (a=(x0,z0), b=(x0,z0+1), c=(x0+1,z0+1))
	//   fx >  fz -> triangle (a=(x0,z0), c=(x0+1,z0+1), d=(x0+1,z0))
	const getHeightAt = (worldX: number, worldZ: number): number => {
		if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return SEA_LEVEL;
		const u = clamp((worldX + WORLD_HALF) / WORLD_SIZE, 0, 1);
		const v = clamp((worldZ + WORLD_HALF) / WORLD_SIZE, 0, 1);
		const gx = clamp(u * GRID_RES, 0, GRID_RES - 0.0001);
		const gz = clamp(v * GRID_RES, 0, GRID_RES - 0.0001);
		const x0 = Math.floor(gx);
		const z0 = Math.floor(gz);
		const fx = gx - x0;
		const fz = gz - z0;
		const h00 = terrainGrid[z0][x0];
		const h10 = terrainGrid[z0][x0 + 1];
		const h01 = terrainGrid[z0 + 1][x0];
		const h11 = terrainGrid[z0 + 1][x0 + 1];
		if (fx <= fz) {
			return h00 + (h01 - h00) * fz + (h11 - h01) * fx;
		}
		return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
	};

	// 3. Extract bridges directly from over-water Road & Rail clusters
	const { bridges, bridgeMask, hasOwnStroke } = extractBridges(classes, distToGreen, N, getHeightAt);

	// 3b. Trace the plan's road & rail centre-lines (1024-px skeleton chains). These are the
	// authoritative network: the road builder consumes them so the 3D network matches the
	// original layout plan instead of a procedurally generated approximation of it.
	const planRoads = extractPlanChains(classes, N, PxClass.Road, distToGreen, m2px(81), 'plan_road', 'road');
	const planRails = extractPlanChains(classes, N, PxClass.Rail, distToGreen, m2px(81), 'plan_rail', 'rail');

	// 3c. Bridges from the traced over-water chains. At 1024 px the plan's bridge strokes are
	// fragmented by JPEG noise into <240 m shards, so the pixel-cluster extractor (3) misses
	// most crossings; the skeleton chains, however, stay continuous across the water. Each
	// over-water chain becomes one span between its first/last land points, with the deck
	// width measured from the plan stroke. Chains that the cluster extractor already found
	// (centre within 180 m) are skipped to avoid duplicates.
	const chainBridges: BridgeSpan[] = [];
	// Twin-aware duplicate test (same rule as extractBridges dedup): a candidate span is a
	// duplicate only if it is in the same family (rail vs road; suspension/highway share the
	// road family), its axis is parallel (|dot|>0.9), it overlaps a kept span along the axis
	// (>50% of the shorter span) AND sits on the same centreline (perp offset < 30 m) —
	// unless the pair looks like a true twin (offset 30-85 m AND lengths within 10%),
	// in which case both decks survive. Suspension cable fragments fail the length test.
	const isSpanDuplicate = (kind: BridgeSpan['kind'], cx: number, cz: number, ux: number, uz: number, lenM: number): boolean => {
		const clash = (br: BridgeSpan) => {
			const fam = (k: BridgeSpan['kind']) => (k === 'rail' ? 'rail' : 'road');
			if (fam(br.kind) !== fam(kind)) return false;
			if (Math.abs(br.dirX * ux + br.dirZ * uz) < 0.9) return false;
			const cdx = cx - br.center[0];
			const cdz = cz - br.center[2];
			const axial = Math.abs(cdx * br.dirX + cdz * br.dirZ);
			const perp = Math.abs(-cdx * br.dirZ + cdz * br.dirX);
			// True 1D projected overlap (see extractBridges dedup): centres offset by
			// `axial` along the shared axis, spans of different lengths.
			const overlap = Math.min(br.length, lenM) - Math.abs(br.length - lenM) / 2 - axial;
			if (overlap <= 0.5 * Math.min(br.length, lenM)) return false;
			if (perp < 30) return true;
			const lenRatio = Math.min(br.length, lenM) / Math.max(br.length, lenM);
			const looksLikeTwin = perp < 85 && lenRatio > 0.9;
			if (!looksLikeTwin) return true;
			// Same drawn-stroke gate as extractBridges: a chain candidate claiming twin
			// status must have mask pixels along its own centreline (real decks do;
			// suspension cable chords do not).
			return !hasOwnStroke(cx, cz, ux, uz, lenM);
		};
		return bridges.some(clash) || chainBridges.some(clash);
	};
	const pushChainBridge = (chain: PlanRoadChain, isRail: boolean) => {
		const pts = chain.points;
		if (pts.length < 2) return;
		let firstLand = -1;
		let lastLand = -1;
		for (let i = 0; i < pts.length; i += 1) {
			const gx = clamp(Math.round(worldToGrid(pts[i].x, N)), 0, N - 1);
			const gz = clamp(Math.round(worldToGrid(pts[i].z, N)), 0, N - 1);
			if (classes[gz * N + gx] === PxClass.Land) {
				if (firstLand < 0) firstLand = i;
				lastLand = i;
			}
		}
		const a = firstLand >= 0 ? pts[firstLand] : pts[0];
		const b = lastLand >= 0 ? pts[lastLand] : pts[pts.length - 1];
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const len = Math.hypot(dx, dz);
		if (len < 200) return;
		// The span must actually run over water: sample the straight chord and require most
		// of it to sit >= 81 m from green land. This rejects bay-mouth chords and diagonal
		// shortcuts across bays that the stroke itself never takes (the plan's real bridges
		// follow their drawn strokes, which hug open water).
		{
			let far = 0;
			let tot = 0;
			const steps = Math.max(4, Math.round(len / 20));
			for (let s = 0; s <= steps; s += 1) {
				const t = s / steps;
				const gx = clamp(Math.round(worldToGrid(a.x + dx * t, N)), 0, N - 1);
				const gz = clamp(Math.round(worldToGrid(a.z + dz * t, N)), 0, N - 1);
				tot += 1;
				if (distToGreen[gz * N + gx] >= m2px(81)) far += 1;
			}
			if (tot === 0 || far / tot < 0.55) return;
		}
		// Both landings must touch real land within 160 m (a crossing needs two shores).
		const nearLandPt = (px: number, pz: number): boolean => {
			const gx = clamp(Math.round(worldToGrid(px, N)), 0, N - 1);
			const gz = clamp(Math.round(worldToGrid(pz, N)), 0, N - 1);
			const reach = Math.max(4, Math.round(m2px(160)));
			for (let oy = -reach; oy <= reach; oy += 1) {
				const ny = gz + oy;
				if (ny < 0 || ny >= N) continue;
				for (let ox = -reach; ox <= reach; ox += 1) {
					const nx = gx + ox;
					if (nx < 0 || nx >= N) continue;
					if (classes[ny * N + nx] === PxClass.Land) return true;
				}
			}
			return false;
		};
		if (!nearLandPt(a.x, a.z) || !nearLandPt(b.x, b.z)) return;
		const cx = (a.x + b.x) / 2;
		const cz = (a.z + b.z) / 2;
		const pad = 60;
		const ux = dx / len;
		const uz = dz / len;
		const candKind: BridgeSpan['kind'] = isRail ? 'rail' : (!isRail && cz < -1700 && cx > -1900 && cx < -200 && len > 480 ? 'suspension' : 'highway');
		if (cx > -700 && cx < 100 && cz > -1900 && cz < -1100) {
		}
		if (isSpanDuplicate(candKind, cx, cz, ux, uz, len + pad * 2)) return;
		const sX = a.x - ux * pad;
		const sZ = a.z - uz * pad;
		const eX = b.x + ux * pad;
		const eZ = b.z + uz * pad;
		const sY = Math.max(WATER_LEVEL + 3.5, getHeightAt(sX, sZ));
		const eY = Math.max(WATER_LEVEL + 3.5, getHeightAt(eX, eZ));
		const isSuspension = !isRail && cz < -1700 && cx > -1900 && cx < -200 && len > 480;
		const deckY = isSuspension
			? Math.max(BRIDGE_DECK_Y + 6, Math.max(sY, eY) + 18)
			: Math.max(BRIDGE_DECK_Y, Math.max(sY, eY) + 8);
		chainBridges.push({
			id: `${isRail ? 'rail' : isSuspension ? 'suspension' : 'highway'}_bridge_${bridges.length + chainBridges.length + 1}`,
			kind: isRail ? 'rail' : isSuspension ? 'suspension' : 'highway',
			start: [round1(sX), round1(sY), round1(sZ)],
			end: [round1(eX), round1(eY), round1(eZ)],
			center: [round1(cx), round1(deckY), round1(cz)],
			length: round1(len + pad * 2),
			width: round1(clamp(isRail ? Math.max(16, chain.halfWidthM * 2 * 0.9) : Math.max(28, chain.halfWidthM * 2 * 0.95), 16, 68)),
			dirX: round4(ux),
			dirZ: round4(uz),
			deckY: round1(deckY),
			pixelCount: 0,
		});
	};
	for (const c of planRoads) if (c.overWater) pushChainBridge(c, false);
	for (const c of planRails) if (c.overWater) pushChainBridge(c, true);
	// 3d. Over-water RUNS inside land chains. Stitching welds a crossing stroke into a long
	// land chain (its over-water fraction stays < 25%, so it is never flagged overWater), and
	// the road builder then drops the wet run, leaving a gap with no bridge. Measured gaps:
	// the west-NW twin crossing, the NE-south twin causeway and the second mid twin. Split
	// every chain at its land/water boundary (distToGreen >= 81 m) and emit a span per wet
	// run that is long, mostly far from green land, and lands on real land at both ends.
	const pushWetRunBridge = (chain: PlanRoadChain, isRail: boolean) => {
		const pts = chain.points;
		if (pts.length < 2) return;
		const isWet = pts.map((p) => {
			const gx = clamp(Math.round(worldToGrid(p.x, N)), 0, N - 1);
			const gz = clamp(Math.round(worldToGrid(p.z, N)), 0, N - 1);
			return distToGreen[gz * N + gx] >= m2px(81);
		});
		let runStart = -1;
		const emitRun = (s: number, e: number) => {
			// s..e inclusive are wet points; landings are the neighbouring dry points.
			const aIdx = s > 0 ? s - 1 : s;
			const bIdx = e < pts.length - 1 ? e + 1 : e;
			const a = pts[aIdx];
			const b = pts[bIdx];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const len = Math.hypot(dx, dz);
			if (len < 200) return;
			let far = 0;
			let tot = 0;
			const steps = Math.max(4, Math.round(len / 20));
			for (let k = 0; k <= steps; k += 1) {
				const t = k / steps;
				const gx = clamp(Math.round(worldToGrid(a.x + dx * t, N)), 0, N - 1);
				const gz = clamp(Math.round(worldToGrid(a.z + dz * t, N)), 0, N - 1);
				tot += 1;
				if (distToGreen[gz * N + gx] >= m2px(81)) far += 1;
			}
			if (tot === 0 || far / tot < 0.55) return;
			const cx = (a.x + b.x) / 2;
			const cz = (a.z + b.z) / 2;
			const pad = 60;
			const ux = dx / len;
			const uz = dz / len;
			const candKind2: BridgeSpan['kind'] = isRail ? 'rail' : (!isRail && cz < -1700 && cx > -1900 && cx < -200 && len > 480 ? 'suspension' : 'highway');
			if (cx > -700 && cx < 100 && cz > -1900 && cz < -1100) {
			}
			if (isSpanDuplicate(candKind2, cx, cz, ux, uz, len + pad * 2)) return;
			const sX = a.x - ux * pad;
			const sZ = a.z - uz * pad;
			const eX = b.x + ux * pad;
			const eZ = b.z + uz * pad;
			const sY = Math.max(WATER_LEVEL + 3.5, getHeightAt(sX, sZ));
			const eY = Math.max(WATER_LEVEL + 3.5, getHeightAt(eX, eZ));
			const isSuspension = !isRail && cz < -1700 && cx > -1900 && cx < -200 && len > 480;
			const deckY = isSuspension
				? Math.max(BRIDGE_DECK_Y + 6, Math.max(sY, eY) + 18)
				: Math.max(BRIDGE_DECK_Y, Math.max(sY, eY) + 8);
			chainBridges.push({
				id: `${isRail ? 'rail' : isSuspension ? 'suspension' : 'highway'}_bridge_${bridges.length + chainBridges.length + 1}`,
				kind: isRail ? 'rail' : isSuspension ? 'suspension' : 'highway',
				start: [round1(sX), round1(sY), round1(sZ)],
				end: [round1(eX), round1(eY), round1(eZ)],
				center: [round1(cx), round1(deckY), round1(cz)],
				length: round1(len + pad * 2),
				width: round1(clamp(isRail ? Math.max(16, chain.halfWidthM * 2 * 0.9) : Math.max(28, chain.halfWidthM * 2 * 0.95), 16, 68)),
				dirX: round4(ux),
				dirZ: round4(uz),
				deckY: round1(deckY),
				pixelCount: 0,
			});
		};
		for (let i = 0; i < pts.length; i += 1) {
			if (isWet[i]) {
				if (runStart < 0) runStart = i;
			} else if (runStart >= 0) {
				emitRun(runStart, i - 1);
				runStart = -1;
			}
		}
		if (runStart >= 0) emitRun(runStart, pts.length - 1);
	};
	for (const c of planRoads) if (!c.overWater) pushWetRunBridge(c, false);
	for (const c of planRails) if (!c.overWater) pushWetRunBridge(c, true);
	bridges.push(...chainBridges);

	// 4. Compute biome summaries from pixel & satellite analysis
	const biomeMeta: Record<BiomeId, { label: string; dominantColor: string }> = {
		southeast_city: { label: 'Southeast BOX — السهل الساحلي الدافئ', dominantColor: '#7EA056' },
		southwest_mountain: { label: 'الجزيرة الجبلية والغابات', dominantColor: '#566A46' },
		northwest_peninsula: { label: 'شبه الجزيرة الحضرية الساحلية', dominantColor: '#7A8B68' },
		northeast_desert: { label: 'الهضبة الصحراوية والصناعية', dominantColor: '#C88952' },
	};
	const biomeAcc: Record<BiomeId, { count: number; hSum: number; hMax: number; xSum: number; zSum: number }> = {
		southeast_city: { count: 0, hSum: 0, hMax: 0, xSum: 0, zSum: 0 },
		southwest_mountain: { count: 0, hSum: 0, hMax: 0, xSum: 0, zSum: 0 },
		northwest_peninsula: { count: 0, hSum: 0, hMax: 0, xSum: 0, zSum: 0 },
		northeast_desert: { count: 0, hSum: 0, hMax: 0, xSum: 0, zSum: 0 },
	};
	let totalLandPx = 0;
	for (let py = 0; py < N; py += 2) {
		for (let px = 0; px < N; px += 2) {
			const idx = py * N + px;
			if (!landMask[idx]) continue;
			totalLandPx += 1;
			const wx = gridToWorld(px + 0.5, N);
			const wz = gridToWorld(py + 0.5, N);
			const b = classifyBiome(wx, wz);
			const h = getHeightAt(wx, wz);
			const acc = biomeAcc[b];
			acc.count += 1;
			acc.hSum += h;
			if (h > acc.hMax) acc.hMax = h;
			acc.xSum += wx;
			acc.zSum += wz;
		}
	}
	const biomes = {} as Record<BiomeId, BiomeSummary>;
	(Object.keys(biomeMeta) as BiomeId[]).forEach((id) => {
		const a = biomeAcc[id];
		biomes[id] = {
			id,
			label: biomeMeta[id].label,
			dominantColor: biomeMeta[id].dominantColor,
			landRatio: totalLandPx > 0 ? round4(a.count / totalLandPx) : 0,
			avgHeight: a.count > 0 ? round1(a.hSum / a.count) : 0,
			maxHeight: round1(a.hMax),
			center: a.count > 0 ? [round1(a.xSum / a.count), round1(a.zSum / a.count)] : [0, 0],
		};
	});

	// 5. Extract roadNetwork & railNetwork samples (compact, exact coordinates)
	const landNodes: RoadNode[] = [];
	const bridgeNodes: RoadNode[] = [];
	const railSegments: RailSample[] = [];
	const distToRoad = distanceField(
		Uint8Array.from(classes, (c) => (c === PxClass.Road ? 1 : 0)),
		N,
		Math.ceil(m2px(281))
	);

	const sampleStride = Math.max(2, Math.round(N / 512) * 4);
	for (let py = 0; py < N; py += sampleStride) {
		for (let pxx = 0; pxx < N; pxx += sampleStride) {
			const idx = py * N + pxx;
			const wx = gridToWorld(pxx + 0.5, N);
			const wz = gridToWorld(py + 0.5, N);
			const b = classifyBiome(wx, wz);
			const isBr = bridgeMask[idx] === 1;
			if (classes[idx] === PxClass.Road) {
				const node: RoadNode = { x: round1(wx), y: round1(getHeightAt(wx, wz)), z: round1(wz), biome: b, isBridge: isBr };
				if (isBr) bridgeNodes.push(node);
				else if (landNodes.length < 1800) landNodes.push(node);
			}
		}
	}

	// Railway from the traced plan chains (not raw pixel sampling): resample every
	// stitched rail chain at 18 m, grade its profile with the same discipline as roads
	// (smoothRadius 10, gradient <= 0.06 — railways cannot climb like streets), and mark
	// samples inside an extracted rail bridge span as bridge deck. This yields the
	// continuous island-spanning loop the plan draws, instead of ~370 scattered specks.
	{
		const railBridges = bridges.filter((br) => br.kind === 'rail');
		const onRailBridge = (x: number, z: number): BridgeSpan | null => {
			for (const br of railBridges) {
				const dx = br.end[0] - br.start[0];
				const dz = br.end[2] - br.start[2];
				const len2 = dx * dx + dz * dz || 1;
				const t = ((x - br.start[0]) * dx + (z - br.start[2]) * dz) / len2;
				if (t < -0.02 || t > 1.02) continue;
				const px = br.start[0] + dx * t;
				const pz = br.start[2] + dz * t;
				if (Math.hypot(x - px, z - pz) <= Math.max(14, br.width * 0.75)) return br;
			}
			return null;
		};
		const resample = (pts: { x: number; z: number }[], stepM: number) => {
			const out: { x: number; z: number }[] = [];
			if (pts.length < 2) return out;
			out.push(pts[0]);
			let acc = 0;
			for (let i = 1; i < pts.length; i += 1) {
				let ax = pts[i - 1].x;
				let az = pts[i - 1].z;
				const bx = pts[i].x;
				const bz = pts[i].z;
				let segLen = Math.hypot(bx - ax, bz - az);
				while (acc + segLen >= stepM && segLen > 0) {
					const need = stepM - acc;
					const t = need / segLen;
					ax += (bx - ax) * t;
					az += (bz - az) * t;
					out.push({ x: ax, z: az });
					segLen = Math.hypot(bx - ax, bz - az);
					acc = 0;
				}
				acc += segLen;
			}
			out.push(pts[pts.length - 1]);
			return out;
		};
			for (const chain of planRails) {
				const pts = resample(chain.points, 18);
				if (pts.length < 2) continue;
				// Graded profile: smooth terrain heights, cap gradient at 6%.
				const hs = pts.map((p) => getHeightAt(p.x, p.z));
				for (let pass = 0; pass < 3; pass += 1) {
					for (let i = 1; i < hs.length - 1; i += 1) {
						hs[i] = (hs[i - 1] + hs[i] * 2 + hs[i + 1]) / 4;
					}
				}
				for (let i = 1; i < hs.length; i += 1) {
					const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z) || 1;
					const maxDelta = d * 0.06;
					const delta = hs[i] - hs[i - 1];
					if (delta > maxDelta) hs[i] = hs[i - 1] + maxDelta;
					else if (delta < -maxDelta) hs[i] = hs[i - 1] - maxDelta;
				}
				for (let i = 0; i < pts.length; i += 1) {
					const p = pts[i];
					const pn = pts[Math.min(i + 1, pts.length - 1)];
					const pp = pts[Math.max(i - 1, 0)];
					let dirX = pn.x - pp.x;
					let dirZ = pn.z - pp.z;
					const dl = Math.hypot(dirX, dirZ) || 1;
					dirX /= dl;
					dirZ /= dl;
					const br = onRailBridge(p.x, p.z);
					railSegments.push({
						x: round1(p.x),
						y: round1(br ? br.deckY : Math.max(hs[i], WATER_LEVEL + 0.5)),
						z: round1(p.z),
						dirX: round4(dirX),
						dirZ: round4(dirZ),
						isBridge: !!br,
						biome: classifyBiome(p.x, p.z),
					});
				}
			}
			// Close the loop: the plan draws ONE circular railway, but JPEG breaks its
			// stroke at every bridge landing and junction into ~27 chains. Link chain
			// endpoints that face each other within 700 m (dot > 0.4 both ways) with graded
			// connector samples so the 3D track is a single continuous loop.
			{
				type RailEnd = { x: number; z: number; dx: number; dz: number; chain: number; atStart: boolean };
				const ends: RailEnd[] = [];
				planRails.forEach((chain, ci) => {
					const pts = chain.points;
					if (pts.length < 2) return;
					const dirAt = (from: { x: number; z: number }, to: { x: number; z: number }) => {
						const dx = to.x - from.x;
						const dz = to.z - from.z;
						const l = Math.hypot(dx, dz) || 1;
						return { dx: dx / l, dz: dz / l };
					};
					const head = dirAt(pts[Math.min(5, pts.length - 1)], pts[0]);
					const tail = dirAt(pts[Math.max(0, pts.length - 6)], pts[pts.length - 1]);
					ends.push({ x: pts[0].x, z: pts[0].z, dx: head.dx, dz: head.dz, chain: ci, atStart: true });
					ends.push({ x: pts[pts.length - 1].x, z: pts[pts.length - 1].z, dx: tail.dx, dz: tail.dz, chain: ci, atStart: false });
				});
				const linked = new Set<string>();
				for (let i = 0; i < ends.length; i += 1) {
					const a = ends[i];
					let bestJ = -1;
					let bestD = 700;
					for (let j = 0; j < ends.length; j += 1) {
						if (j === i) continue;
						const b = ends[j];
						if (b.chain === a.chain) continue;
						const dx = b.x - a.x;
						const dz = b.z - a.z;
						const d = Math.hypot(dx, dz);
						if (d > bestD || d < 1) continue;
						const dotA = (dx * a.dx + dz * a.dz) / d;
						const dotB = (-dx * b.dx - dz * b.dz) / d;
						if (dotA > 0.4 && dotB > 0.4) {
							bestD = d;
							bestJ = j;
						}
					}
					if (bestJ < 0) continue;
					const b = ends[bestJ];
					const key = `${Math.min(i, bestJ)}_${Math.max(i, bestJ)}`;
					if (linked.has(key)) continue;
					linked.add(key);
					const steps = Math.max(2, Math.round(bestD / 18));
					const ya = Math.max(getHeightAt(a.x, a.z), WATER_LEVEL + 0.5);
					const yb = Math.max(getHeightAt(b.x, b.z), WATER_LEVEL + 0.5);
					const brA = onRailBridge(a.x, a.z);
					const brB = onRailBridge(b.x, b.z);
					const yA = brA ? brA.deckY : ya;
					const yB = brB ? brB.deckY : yb;
					for (let s = 1; s < steps; s += 1) {
						const t = s / steps;
						const x = a.x + (b.x - a.x) * t;
						const z = a.z + (b.z - a.z) * t;
						const br = onRailBridge(x, z);
						const groundY = Math.max(getHeightAt(x, z), WATER_LEVEL + 0.5);
						const y = br ? br.deckY : Math.max(groundY, yA + (yB - yA) * t);
						railSegments.push({
							x: round1(x),
							y: round1(y),
							z: round1(z),
							dirX: round4((b.x - a.x) / bestD),
							dirZ: round4((b.z - a.z) / bestD),
							isBridge: !!br,
							biome: classifyBiome(x, z),
						});
					}
				}
			}
		}

		// 6. Smart deterministic assetSlots classification across all 4 islands
	const assetSlots: Record<AssetSlotCategory, AssetSlot[]> = {
		hero_neighborhood: [],
		urban_blocks: [],
		industrial_zones: [],
		street_props: [],
		nature_zones: [],
	};
	let slotCounter = 0;
	const addSlot = (
		category: AssetSlotCategory,
		biome: BiomeId,
		subtype: string,
		x: number,
		z: number,
		rotationY: number,
		width: number,
		depth: number,
		nearRoad: boolean
	) => {
		slotCounter += 1;
		assetSlots[category].push({
			id: `${category}_${String(slotCounter).padStart(4, '0')}`,
			category,
			biome,
			subtype,
			x: round1(x),
			y: round1(getHeightAt(x, z)),
			z: round1(z),
			rotationY: Math.round(rotationY),
			width,
			depth,
			nearRoad,
		});
	};

	const slopeAt = (wx: number, wz: number): number => {
		const d = 50;
		const hx = getHeightAt(wx + d, wz) - getHeightAt(wx - d, wz);
		const hz = getHeightAt(wx, wz + d) - getHeightAt(wx, wz - d);
		return Math.hypot(hx, hz) / (d * 2);
	};

	// Building & nature slots on a deterministic 120 m lot grid (matches 8000x8000 scale)
	for (let wz = -3760; wz <= 3760; wz += 120) {
		for (let wx = -3760; wx <= 3760; wx += 120) {
			const px = clamp(Math.round(worldToGrid(wx, N)), 0, N - 1);
			const py = clamp(Math.round(worldToGrid(wz, N)), 0, N - 1);
		const idx = py * N + px;
		if (!greenMask[idx]) continue;
		if (distToWater[idx] < m2px(62)) continue;

			const h = getHeightAt(wx, wz);
			const slope = slopeAt(wx, wz);
			const biome = classifyBiome(wx, wz);
		const roadDist = distToRoad[idx];
		const nearRoad = roadDist > m2px(19) && roadDist < m2px(141);
			const rotY = Math.round(detHash01(wx, wz, 13) * 4) * 90;

			// Hero starter neighborhood in SE island overlooking the central bay
			if (
				biome === 'southeast_city' &&
				wx >= 200 && wx <= 1900 && wz >= 400 && wz <= 1900 &&
				nearRoad && slope < 0.14 &&
				assetSlots.hero_neighborhood.length < 180
			) {
				addSlot('hero_neighborhood', biome, 'house_lot', wx, wz, rotY, 24, 26, true);
				continue;
			}

			// Industrial & solar farms (NE desert plateau & SE south port)
			if (
				slope < 0.16 &&
				((biome === 'northeast_desert' && wx > 200 && wz < -800) ||
					(biome === 'southeast_city' && wz > 2840 && wx > 900 && wx < 2700))
			) {
				const sub = biome === 'northeast_desert'
					? (detHash01(wx, wz, 71) > 0.55 ? 'solar_array' : 'warehouse_pad')
					: 'port_container_pad';
				if (nearRoad || sub === 'solar_array') {
					addSlot('industrial_zones', biome, sub, wx, wz, rotY, 52, 52, nearRoad);
					continue;
				}
			}

			// Urban blocks near roads on flat land
			if (nearRoad && slope < 0.18 && (biome === 'southeast_city' || biome === 'northwest_peninsula' || biome === 'southwest_mountain')) {
				const sub = biome === 'northwest_peninsula' ? 'midrise_block' : biome === 'southeast_city' ? 'residential_block' : 'port_building';
				addSlot('urban_blocks', biome, sub, wx, wz, rotY, 36, 36, true);
				continue;
			}

		// Nature slots tailored per biome
		if (roadDist >= m2px(62) && h >= WATER_LEVEL + 3.5) {
				if (detHash01(wx, wz, 199) > 0.62) {
					const natureSub =
						biome === 'southeast_city'
							? 'palm_tree'
							: biome === 'southwest_mountain'
								? 'pine_tree'
								: biome === 'northeast_desert'
									? 'cactus_shrub'
									: 'coastal_tree';
					addSlot('nature_zones', biome, natureSub, wx, wz, Math.round(detHash01(wx, wz, 223) * 360), 8, 8, false);
				}
			}
		}
	}

	// Street prop slots evenly along land roads
	for (let i = 0; i < landNodes.length; i += 6) {
		const n = landNodes[i];
		const subtype = i % 18 === 0 ? 'traffic_light' : i % 12 === 0 ? 'dumpster_bin' : 'street_lamp';
		addSlot('street_props', n.biome, subtype, n.x + 18, n.z, (i * 45) % 360, 2, 2, true);
	}

	// 7. Programmatically locate solid inland SE land (Southeast BOX: X in [1000,2200], Z in [1000,2000])
	// well away from shorelines (terrainHeight > WATER_LEVEL + 5) and spawn player, car, and helicopter cleanly on the ground.
	let spawnX = 1650;
	let spawnZ = 1550;
	let foundLand = false;
	let bestScore = Infinity;
	for (let wz = 1000; wz <= 2000; wz += 50) {
		for (let wx = 1000; wx <= 2200; wx += 50) {
		const px = clamp(Math.round(worldToGrid(wx, N)), 0, N - 1);
		const py = clamp(Math.round(worldToGrid(wz, N)), 0, N - 1);
		const idx = py * N + px;
		if (!landMask[idx] || classes[idx] !== PxClass.Land) continue;
		if (distToWater[idx] < m2px(187)) continue;
			const h = getHeightAt(wx, wz);
			if (h <= WATER_LEVEL + 5) continue;
			const s = slopeAt(wx, wz);
			if (s > 0.1) continue;
			const score = Math.hypot(wx - 1650, wz - 1500) + s * 500;
			if (score < bestScore) {
				bestScore = score;
				spawnX = wx;
				spawnZ = wz;
				foundLand = true;
			}
		}
	}
	// Safety fallback scan across entire SE quadrant if the tight box ever lacks a flat inland pixel
	if (!foundLand) {
		for (let wz = 400; wz <= 3400; wz += 50) {
			for (let wx = 400; wx <= 3400; wx += 50) {
				const px = clamp(Math.round(worldToGrid(wx, N)), 0, N - 1);
				const py = clamp(Math.round(worldToGrid(wz, N)), 0, N - 1);
				const idx = py * N + px;
		if (!landMask[idx] || distToWater[idx] < 6) continue;
		if (distToWater[idx] < m2px(94)) continue;
				const h = getHeightAt(wx, wz);
				if (h > WATER_LEVEL + 5) {
					spawnX = wx;
					spawnZ = wz;
					foundLand = true;
					break;
				}
			}
			if (foundLand) break;
		}
	}
	const spawnY = getHeightAt(spawnX, spawnZ);
	const carX = spawnX - 10;
	const carZ = spawnZ + 12;
	const heliX = spawnX + 12;
	const heliZ = spawnZ + 10;
	const heliY = Math.max(WATER_LEVEL + 2, getHeightAt(heliX, heliZ));
	const carY = Math.max(WATER_LEVEL + 2, getHeightAt(carX, carZ));
	const spawn = {
		player: [round1(spawnX), round1(spawnY + 1.0), round1(spawnZ)] as [number, number, number],
		car: [round1(carX), round1(carY + 0.35), round1(carZ)] as [number, number, number],
		helicopter: [round1(heliX), round1(heliY + 0.6), round1(heliZ)] as [number, number, number],
		lookAt: [-600, BRIDGE_DECK_Y + 10, -800] as [number, number, number], // Faces across SE city & central bay bridges
	};

	// 8. Paint crisp 1024x1024 Biome Terrain Texture (clean satellite-matched palette + asphalt roads + gravel railbed)
	const terrainCanvas = buildTerrainCanvas(layoutImg, satImg, heightImg, classes, distToWater, bridgeMask, getHeightAt);
	const oceanCanvas = buildOceanCanvas(distToLand, N);

	const totalSlots =
		assetSlots.hero_neighborhood.length +
		assetSlots.urban_blocks.length +
		assetSlots.industrial_zones.length +
		assetSlots.street_props.length +
		assetSlots.nature_zones.length;

	const blueprint: CrayboxBlueprint = {
		version: 1,
		name: 'CRAY BOX — 4-Island Archipelago',
		worldSize: WORLD_SIZE,
		waterLevel: WATER_LEVEL,
		gridResolution: GRID_RES,
		cellSize: WORLD_SIZE / GRID_RES,
		sources: {
			layout: LAYOUT_MAP_URL,
			heightmap: HEIGHTMAP_URL,
			satellite: SATELLITE_MAP_URL,
		},
		terrainGrid,
		biomes,
		roadNetwork: {
			sampleCount: landNodes.length + bridgeNodes.length,
			landNodes,
			bridgeNodes,
		},
		railNetwork: {
			sampleCount: railSegments.length,
			segments: railSegments,
		},
		bridges,
		planRoads,
		planRails,
		assetSlots,
		spawn,
		stats: {
			totalSlots,
			bridges: bridges.length,
			roadNodes: landNodes.length + bridgeNodes.length,
			railNodes: railSegments.length,
	landCoveragePct: round1((totalLandPx / ((N / 2) * (N / 2))) * 100),
		},
	};

	// Expose globally for inspection, export, and future GitHub asset injection
	window.CRAYBOX_BLUEPRINT = blueprint;
	window.exportCrayboxBlueprint = exportCrayboxBlueprint;

	return {
		blueprint,
		terrainCanvas,
		oceanCanvas,
		getHeightAt,
	};
}

function buildTerrainCanvas(
	layoutImg: HTMLImageElement,
	satImg: HTMLImageElement,
	heightImg: HTMLImageElement,
	analysisClasses: Uint8Array,
	analysisDistToWater: Float32Array,
	analysisBridgeMask: Uint8Array,
	getHeightAt: (x: number, z: number) => number
): HTMLCanvasElement {
	const T = TEXTURE_RES;
	const A = ANALYSIS_RES;
	const canvas = document.createElement('canvas');
	canvas.width = T;
	canvas.height = T;
	const ctx = canvas.getContext('2d')!;

	const layoutData = readImageData(layoutImg, T);
	const satData = readImageData(satImg, T);
	const hData = readImageData(heightImg, T);
	const out = ctx.createImageData(T, T);
	const dst = out.data;

	for (let py = 0; py < T; py += 1) {
		const wz = gridToWorld(py + 0.5, T);
		const ay = Math.min(A - 1, (py * A) / T | 0);
		for (let px = 0; px < T; px += 1) {
			const wx = gridToWorld(px + 0.5, T);
			const ax = Math.min(A - 1, (px * A) / T | 0);
			const i = py * T + px;
			const o = i * 4;
			const aIdx = ay * A + ax;

			const cls = classifyLayoutPixel(layoutData.data[o], layoutData.data[o + 1], layoutData.data[o + 2]);
			const isBridge = analysisBridgeMask[aIdx] === 1;
			const distW = analysisDistToWater[aIdx];

			if ((cls === PxClass.Water || isBridge) && distW <= 0.8) {
				// Seabed sandy-teal tint beneath transparent water plane
				dst[o] = 52;
				dst[o + 1] = 104;
				dst[o + 2] = 118;
				dst[o + 3] = 255;
				continue;
			}

			const biome = classifyBiome(wx, wz);
			const h = getHeightAt(wx, wz);
			const hNorm = hData.data[o] / 255;
			const grain = (detHash01(px, py, 31) - 0.5) * 14 + (detHash01(px >> 2, py >> 2, 57) - 0.5) * 12;

			// Gently tint base biome color using satellite image's hue character WITHOUT raw flat rooftops
			const sr = satData.data[o];
			const sg = satData.data[o + 1];
			const sb = satData.data[o + 2];

			let r = 122;
			let g = 148;
			let b = 86;

			if (biome === 'southeast_city') {
				// Warm California coastal green grass
				r = 118 + grain * 0.65;
				g = 152 + grain * 0.72;
				b = 84 + grain * 0.5;
				// Subtle urban turf variation blending 18% of satellite tonal warmth
				r = lerp(r, clamp(sr * 0.95, 95, 165), 0.18);
				g = lerp(g, clamp(sg * 1.0, 115, 175), 0.18);
				b = lerp(b, clamp(sb * 0.9, 68, 120), 0.18);
			} else if (biome === 'southwest_mountain') {
				// Dark alpine pine forests -> warm granite cliffs on high ridges (420 m peak)
				const rockT = smoothstep(95, 255, h);
				const fr = 66 + grain * 0.5;
				const fg = 94 + grain * 0.6;
				const fb = 54 + grain * 0.45;
				const rr = 146 + hNorm * 32 + grain * 0.7;
				const rg = 138 + hNorm * 28 + grain * 0.7;
				const rb = 122 + hNorm * 22 + grain * 0.6;
				r = lerp(fr, rr, rockT);
				g = lerp(fg, rg, rockT);
				b = lerp(fb, rb, rockT);
			} else if (biome === 'northwest_peninsula') {
				// Coastal cool slate-olive turf with gentle plaza neutrality
				r = 114 + hNorm * 14 + grain * 0.6;
				g = 132 + hNorm * 12 + grain * 0.6;
				b = 96 + hNorm * 10 + grain * 0.5;
			} else {
				// Northeast desert: golden ochre plateau + terracotta mesa slopes
				const mesaT = smoothstep(32, 96, h);
				const dr = 198 + grain * 0.8;
				const dg = 138 + grain * 0.65;
				const db = 88 + grain * 0.5;
				const mr = 216 + grain * 0.7;
				const mg = 172 + grain * 0.6;
				const mb = 118 + grain * 0.45;
				r = lerp(dr, mr, mesaT);
				g = lerp(dg, mg, mesaT);
				b = lerp(db, mb, mesaT);
			}

			// Warm sandy beach ring around every shoreline (matching satellite render)
			if (distW < 7.5 && analysisClasses[aIdx] !== PxClass.Road) {
				const sandT = 1 - smoothstep(0.5, 7.5, distW);
				const srnd = 224 + grain * 0.4;
				const sgnd = 204 + grain * 0.4;
				const sbnd = 156 + grain * 0.35;
				r = lerp(r, srnd, sandT * 0.92);
				g = lerp(g, sgnd, sandT * 0.92);
				b = lerp(b, sbnd, sandT * 0.92);
			}

			// The layout map's road/rail pixels are deliberately NOT baked into the terrain texture:
			// the real 3D network owns the pavement, and painting the source map left grey blotches
			// and rust-red rail dashes smeared across the grass.

			dst[o] = clamp(Math.round(r), 0, 255);
			dst[o + 1] = clamp(Math.round(g), 0, 255);
			dst[o + 2] = clamp(Math.round(b), 0, 255);
			dst[o + 3] = 255;
		}
	}

	ctx.putImageData(out, 0, 0);
	return canvas;
}

/**
 * Generates the depth-COLOUR canvas for the base plane under the official
 * Water addon: turquoise shallows -> mid blue -> deep navy by shore
 * distance (0..750 m), gentle fbm variation, and a bright baked surf band
 * hugging the beach so the shoreline stays registered with the terrain.
 */
function buildOceanCanvas(distToLand: Float32Array, analysisSize: number): HTMLCanvasElement {
	// 1024 (matching terrain) so the turquoise shallows + foam stay crisp at
	// ground level instead of blurring away at 512.
	const T = 1024;
	const canvas = document.createElement('canvas');
	canvas.width = T;
	canvas.height = T;
	const ctx = canvas.getContext('2d')!;
	const out = ctx.createImageData(T, T);
	const dst = out.data;

	// Deterministic value-noise fbm for the shoreline breaker mask.
	const lat = (ix: number, iy: number, s: number) => detHash01(ix, iy, s);
	const vnoise = (x: number, y: number, s: number) => {
		const ix = Math.floor(x), iy = Math.floor(y);
		const fx = x - ix, fy = y - iy;
		const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
		const a = lat(ix, iy, s), b = lat(ix + 1, iy, s), c = lat(ix, iy + 1, s), d = lat(ix + 1, iy + 1, s);
		return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
	};
	const fbm = (x: number, y: number) =>
		vnoise(x, y, 101) * 0.55 + vnoise(x * 2.1, y * 2.1, 202) * 0.28 + vnoise(x * 4.3, y * 4.3, 303) * 0.17;

	for (let py = 0; py < T; py += 1) {
		// Canvas row 0 (flipY -> v=1) maps to -Z (north) after rotateX(-PI/2),
		// and analysis row 0 is also north (gridToWorld), so rows align directly.
		const ay = Math.min(analysisSize - 1, (py * analysisSize) / T | 0);
		for (let px = 0; px < T; px += 1) {
			const ax = Math.min(analysisSize - 1, (px * analysisSize) / T | 0);
			const dPx = distToLand[ay * analysisSize + ax]; // analysis pixels (7.8 m/px)
			const i = (py * T + px) * 4;

			const distM = Math.min(750, dPx * 7.8125);
			// Noise mask at ~15 m feature scale over the whole 8 km world.
			const noise = fbm((px / T) * 220, (py / T) * 220);
			// Soft baked surf band hugging the beach.
			const surf = Math.max(0, 1 - distM / 60) * 0.8 + Math.max(0, 1 - Math.abs(distM - 110) / 45) * 0.3;
			// Depth colour gradient for the base plane under the official Water
			// addon: turquoise shallows -> mid blue -> deep navy, with a gentle
			// noise variation and a bright baked surf band at the shoreline.
			const t = Math.min(1, distM / 750);
			const e = t * t * (3 - 2 * t);
			let r: number, g: number, b: number;
			if (e < 0.45) {
				const k = e / 0.45;
				r = 96 + (38 - 96) * k;
				g = 222 + (150 - 222) * k;
				b = 212 + (196 - 212) * k;
			} else {
				const k = (e - 0.45) / 0.55;
				r = 38 + (13 - 38) * k;
				g = 150 + (56 - 150) * k;
				b = 196 + (92 - 196) * k;
			}
			const nv = 0.94 + noise * 0.12;
			r *= nv; g *= nv; b *= nv;
			const sf = Math.min(1, surf) * 0.55;
			r += (245 - r) * sf;
			g += (252 - g) * sf;
			b += (250 - b) * sf;
			dst[i] = clamp(Math.round(r), 0, 255);
			dst[i + 1] = clamp(Math.round(g), 0, 255);
			dst[i + 2] = clamp(Math.round(b), 0, 255);
			dst[i + 3] = 255;
		}
	}
	ctx.putImageData(out, 0, 0);
	return canvas;
}

/** Downloads window.CRAYBOX_BLUEPRINT as a structured JSON file. */
export function exportCrayboxBlueprint(): void {
	const bp = window.CRAYBOX_BLUEPRINT;
	if (!bp) {
		console.warn('[CrayboxBlueprint] Blueprint is not ready yet.');
		return;
	}
	const blob = new Blob([JSON.stringify(bp)], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = 'craybox_blueprint.json';
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Future GitHub / jsDelivr asset pipeline hook.
 * Fetches a manifest.json, loads GLB/GLTF meshes, auto-normalizes scale & ground pivot via Box3,
 * and populates window.CRAYBOX_BLUEPRINT.assetSlots with zero terrain/road rebuild!
 */
export async function loadCrayboxAssetsFromRepo(
	manifestUrl: string,
	options?: { scene?: THREE.Scene; csm?: any }
): Promise<RepoLoadResult> {
	const blueprint = window.CRAYBOX_BLUEPRINT;
	const result: RepoLoadResult = { loaded: 0, placed: 0, skipped: 0, errors: [] };
	if (!blueprint) {
		result.errors.push('CRAYBOX_BLUEPRINT is not initialized yet.');
		return result;
	}

	const worldScene: THREE.Scene | undefined =
		options?.scene ?? (window as any).world?.graphicsWorld;
	const csm: any = options?.csm ?? (window as any).world?.sky?.csm;
	if (!worldScene) {
		result.errors.push('Three.js Scene is not available.');
		return result;
	}

	const res = await fetch(manifestUrl);
	if (!res.ok) {
		const msg = `Manifest HTTP ${res.status}: ${manifestUrl}`;
		result.errors.push(msg);
		return result;
	}
	const manifest = (await res.json()) as RepoAssetManifest;
	const baseUrl = manifest.baseUrl
		? manifest.baseUrl.endsWith('/') ? manifest.baseUrl : `${manifest.baseUrl}/`
		: manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);

	const container = new THREE.Group();
	container.name = 'CrayboxRepoAssets';
	worldScene.add(container);

	const loader = new GLTFLoader();
	const tmpBox = new THREE.Box3();
	const tmpSize = new THREE.Vector3();
	const tmpCenter = new THREE.Vector3();
	const dummy = new THREE.Object3D();

	for (const entry of manifest.assets || []) {
		const pool = blueprint.assetSlots[entry.category] ?? [];
		const matchingSlots = pool.filter((slot) => {
			if (entry.biome && slot.biome !== entry.biome) return false;
			if (entry.subtype && slot.subtype !== entry.subtype) return false;
			return true;
		});
		const chosen = entry.maxCount ? matchingSlots.slice(0, entry.maxCount) : matchingSlots;
		if (chosen.length === 0) {
			result.skipped += 1;
			continue;
		}

		const modelUrl = /^https?:\/\//i.test(entry.url) ? entry.url : `${baseUrl}${entry.url}`;
		try {
			const gltf = await new Promise<any>((resolve, reject) => {
				loader.load(modelUrl, resolve, undefined, reject);
			});
			const root: THREE.Object3D = gltf.scene;
			root.updateMatrixWorld(true);

			// Normalize scale & bottom-center pivot via Box3
			tmpBox.setFromObject(root);
			tmpBox.getSize(tmpSize);
			tmpBox.getCenter(tmpCenter);
			let scale = 1;
			if (entry.targetHeight && tmpSize.y > 0.001) {
				scale = entry.targetHeight / tmpSize.y;
			} else if (entry.targetFootprint && Math.max(tmpSize.x, tmpSize.z) > 0.001) {
				scale = entry.targetFootprint / Math.max(tmpSize.x, tmpSize.z);
			}
			root.scale.setScalar(scale);
			root.position.set(-tmpCenter.x * scale, -tmpBox.min.y * scale, -tmpCenter.z * scale);
			root.updateMatrixWorld(true);

			// Collect meshes for fast InstancedMesh placement
			const meshes: THREE.Mesh[] = [];
			root.traverse((child: any) => {
				if (child.isMesh && child.geometry) {
					if (csm?.setupMaterial && child.material) {
						csm.setupMaterial(child.material);
					}
					meshes.push(child);
				}
			});

			for (const srcMesh of meshes) {
				const mat = Array.isArray(srcMesh.material)
					? (srcMesh.material[0] as THREE.Material).clone()
					: (srcMesh.material as THREE.Material).clone();
				if (csm?.setupMaterial) csm.setupMaterial(mat);
				const inst = new THREE.InstancedMesh(srcMesh.geometry, mat, chosen.length);
				inst.name = `repo_${entry.id}_${srcMesh.name}`;
				inst.castShadow = entry.castShadow === true;
				inst.receiveShadow = true;

				const localMat = srcMesh.matrixWorld.clone();
				const slotMat = new THREE.Matrix4();
				for (let i = 0; i < chosen.length; i += 1) {
					const s = chosen[i];
					dummy.position.set(s.x, s.y, s.z);
					dummy.rotation.set(0, (s.rotationY * Math.PI) / 180, 0);
					dummy.scale.setScalar(1);
					dummy.updateMatrix();
					slotMat.multiplyMatrices(dummy.matrix, localMat);
					inst.setMatrixAt(i, slotMat);
				}
				inst.instanceMatrix.needsUpdate = true;
				inst.frustumCulled = false;
				container.add(inst);
			}

			result.loaded += 1;
			result.placed += chosen.length;
		} catch (err: any) {
			result.errors.push(`${entry.id}: ${err?.message || String(err)}`);
		}
	}

	return result;
}
