import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';

export const WORLD_SIZE = 8000;
export const WORLD_HALF = WORLD_SIZE / 2;
export const SEA_LEVEL = 0.0;
export const WATER_LEVEL = SEA_LEVEL;
export const MAX_ELEVATION = 420;
export const BRIDGE_DECK_Y = 35;
export const GRID_RES = 160; // 161 x 161 heightfield vertices (50 m spacing)
export const ANALYSIS_RES = 512; // Fast, accurate mask/bridge/rail extraction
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
	if (b > 115 && b > g * 1.28 && b > r * 1.28) return PxClass.Water;
	// Red circular railway (#FF0000)
	if (r > 125 && r > g * 1.45 && r > b * 1.45) return PxClass.Rail;
	// Gray road & bridge mask (#808080)
	const mx = Math.max(r, g, b);
	const mn = Math.min(r, g, b);
	const lum = 0.299 * r + 0.587 * g + 0.114 * b;
	if (mx - mn < 50 && lum >= 58 && lum <= 212) return PxClass.Road;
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
): { bridges: BridgeSpan[]; bridgeMask: Uint8Array } {
	const bridgeMask = new Uint8Array(size * size);
	for (let i = 0; i < classes.length; i += 1) {
		if ((classes[i] === PxClass.Road || classes[i] === PxClass.Rail) && distToGreen[i] >= 5.2) {
			bridgeMask[i] = 1;
		}
	}

	// Connected components separately per type (rail vs highway) so parallel SW-SE bridges stay distinct
	const visited = new Uint8Array(size * size);
	const bridges: BridgeSpan[] = [];
	const queue = new Int32Array(size * size);
	const pxToWorld = WORLD_SIZE / size;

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

					// 8-connected within 2 px so thin antialiased bridge stripes stay linked
					for (let dy = -2; dy <= 2; dy += 1) {
						const ny = py + dy;
						if (ny < 0 || ny >= size) continue;
						for (let dx = -2; dx <= 2; dx += 1) {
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
				if (count < 24) continue;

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
				if (rawLen < 240) continue; // Ignore tiny piers/docks sticking briefly into water

				// Exclude pure dead-end harbor docks (both ends must approach real land/road)
				const pad = 84; // slight overlap into shoreline abutments for seamless driving
				const sX = meanX + dirX * (minProj - pad);
				const sZ = meanZ + dirZ * (minProj - pad);
				const eX = meanX + dirX * (maxProj + pad);
				const eZ = meanZ + dirZ * (maxProj + pad);

				const sampleNearLand = (wx: number, wz: number): boolean => {
					const gx = clamp(Math.round(worldToGrid(wx, size)), 0, size - 1);
					const gz = clamp(Math.round(worldToGrid(wz, size)), 0, size - 1);
					for (let oy = -10; oy <= 10; oy += 2) {
						const ny = gz + oy;
						if (ny < 0 || ny >= size) continue;
						for (let ox = -10; ox <= 10; ox += 2) {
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

	// Deduplicate overlapping suspension bridge segments if any split across pylon shadows
	return { bridges, bridgeMask };
}

function round1(v: number): number {
	return Math.round(v * 10) / 10;
}
function round4(v: number): number {
	return Math.round(v * 10000) / 10000;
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

	// 1. Read analysis resolution (512x512) for fast pixel classification, bridges, rail & slots
	const layoutData = readImageData(layoutImg, ANALYSIS_RES);
	const heightData = readImageData(heightImg, ANALYSIS_RES);
	const satData = readImageData(satImg, ANALYSIS_RES);

	const N = ANALYSIS_RES;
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
	const distToGreen = distanceField(greenMask, N, 64);

	// Reclassify road/rail pixels hugging green land as landMask so terrain stays solid beneath them
	for (let i = 0; i < N * N; i += 1) {
		if ((classes[i] === PxClass.Road || classes[i] === PxClass.Rail) && distToGreen[i] < 5.2) {
			landMask[i] = 1;
		} else if (classes[i] === PxClass.Water) {
			waterMask[i] = 1;
		}
	}
	// Mark any road/rail far from green land as water underneath (bridges will float above!)
	for (let i = 0; i < N * N; i += 1) {
		if (!landMask[i]) waterMask[i] = 1;
	}

	const distToWater = distanceField(waterMask, N, 48);
	const distToLand = distanceField(landMask, N, 48);

	// Helper: calibrated elevation from grayscale Heightmap + island biome profile
	const rawHeightAtPx = (px: number, py: number): number => {
		const x = clamp(px, 0, N - 1);
		const y = clamp(py, 0, N - 1);
		const idx = y * N + x;
		if (!landMask[idx]) {
			const depthT = smoothstep(0, 14, distToLand[idx]);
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
		const shoreT = smoothstep(0.4, 5.5, distToWater[idx]);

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
	const { bridges, bridgeMask } = extractBridges(classes, distToGreen, N, getHeightAt);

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
		18
	);

	for (let py = 0; py < N; py += 4) {
		for (let px = 0; px < N; px += 4) {
			const idx = py * N + px;
			const wx = gridToWorld(px + 0.5, N);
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

	// Sample railway pixels cleanly at denser stride for smooth continuous 3D track geometry
	for (let py = 0; py < N; py += 2) {
		for (let px = 0; px < N; px += 2) {
			const idx = py * N + px;
			if (classes[idx] !== PxClass.Rail) continue;
			const wx = gridToWorld(px + 0.5, N);
			const wz = gridToWorld(py + 0.5, N);
			// Local tangent direction via neighboring rail pixels
			let tx = 0;
			let tz = 0;
			for (let dy = -3; dy <= 3; dy += 1) {
				const ny = py + dy;
				if (ny < 0 || ny >= N) continue;
				for (let dx = -3; dx <= 3; dx += 1) {
					if (dx === 0 && dy === 0) continue;
					const nx = px + dx;
					if (nx < 0 || nx >= N) continue;
					if (classes[ny * N + nx] === PxClass.Rail) {
						// Align vector direction consistently (avoid opposite cancellation)
						if (dx > 0 || (dx === 0 && dy > 0)) {
							tx += dx;
							tz += dy;
						} else {
							tx -= dx;
							tz -= dy;
						}
					}
				}
			}
			const tLen = Math.hypot(tx, tz) || 1;
			const isBr = bridgeMask[idx] === 1;
			railSegments.push({
				x: round1(wx),
				y: round1(isBr ? BRIDGE_DECK_Y : getHeightAt(wx, wz)),
				z: round1(wz),
				dirX: round4(tx / tLen),
				dirZ: round4(tz / tLen),
				isBridge: isBr,
				biome: classifyBiome(wx, wz),
			});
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
			if (distToWater[idx] < 4.0) continue;

			const h = getHeightAt(wx, wz);
			const slope = slopeAt(wx, wz);
			const biome = classifyBiome(wx, wz);
			const roadDist = distToRoad[idx];
			const nearRoad = roadDist > 1.2 && roadDist < 9.0;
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
			if (roadDist >= 4.0 && h >= WATER_LEVEL + 3.5) {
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
			if (distToWater[idx] < 12) continue;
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

			// Crisp asphalt land roads & gravel railway beds drawn directly from Layout Map
			if (cls === PxClass.Road && !isBridge) {
				r = 62 + grain * 0.25;
				g = 66 + grain * 0.25;
				b = 72 + grain * 0.25;
			} else if (cls === PxClass.Rail && !isBridge) {
				r = 108 + grain * 0.3;
				g = 96 + grain * 0.28;
				b = 84 + grain * 0.25;
			}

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
 * Generates an ocean depth color map: bright turquoise shallows hugging every island beach
 * grading smoothly into deep Pacific navy in open sea and central shipping channels.
 */
function buildOceanCanvas(distToLand: Float32Array, analysisSize: number): HTMLCanvasElement {
	const T = 512;
	const canvas = document.createElement('canvas');
	canvas.width = T;
	canvas.height = T;
	const ctx = canvas.getContext('2d')!;
	const out = ctx.createImageData(T, T);
	const dst = out.data;

	for (let py = 0; py < T; py += 1) {
		const ay = Math.min(analysisSize - 1, (py * analysisSize) / T | 0);
		for (let px = 0; px < T; px += 1) {
			const ax = Math.min(analysisSize - 1, (px * analysisSize) / T | 0);
			const d = distToLand[ay * analysisSize + ax];
			const i = (py * T + px) * 4;

			// Shallow turquoise coastal halo -> mid teal channel -> deep navy ocean
			const tMid = smoothstep(0.5, 11, d);
			const tDeep = smoothstep(9, 34, d);
			let r = lerp(82, 34, tMid);
			let g = lerp(188, 118, tMid);
			let b = lerp(196, 148, tMid);
			r = lerp(r, 16, tDeep);
			g = lerp(g, 52, tDeep);
			b = lerp(b, 82, tDeep);

			// Subtle crisp surf foam edge right against the beach
			if (d > 0.2 && d < 2.2) {
				const foam = 1 - Math.abs(d - 1.1) / 1.1;
				r = lerp(r, 224, foam * 0.45);
				g = lerp(g, 244, foam * 0.45);
				b = lerp(b, 248, foam * 0.45);
			}

			// Deterministic wave speckle
			const wv = (detHash01(px >> 1, py >> 1, 91) - 0.5) * 6;
			dst[i] = clamp(Math.round(r + wv), 0, 255);
			dst[i + 1] = clamp(Math.round(g + wv), 0, 255);
			dst[i + 2] = clamp(Math.round(b + wv), 0, 255);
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
