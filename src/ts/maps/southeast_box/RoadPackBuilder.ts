import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import type { PlanRoadChain } from './CrayboxBlueprint';

/**
 * Builds the road surface exclusively from the ready-made modular road pack
 * (public/assets/roadpack/*.glb, extracted from the owner's pack).
 *
 * Assembly rules (pieces only, no procedural slabs):
 * - Each land plan chain is tiled end-to-end with straight pack pieces.
 *   Pieces are scaled UNIFORMLY (same factor on width and length) so the
 *   pack artwork is never stretched; the uniform factor comes from the
 *   plan street width vs the piece width.
 * - Every piece is pitched to the terrain slope between its two ends and
 *   lifted above the highest sampled corner, so pieces never sink into
 *   hillsides (the previous flat placement showed as dashed fragments).
 * - Junctions (chain ends meeting other chains) get the pack's square
 *   cross piece at the same uniform scale family.
 * - All placements are rendered as InstancedMesh per sub-mesh: thousands
 *   of tiles cost a handful of draw calls.
 *
 * Pieces are flat in the pack, centred at their group centre, ground y=0,
 * long axis along local Z for straight_ns / cross_small.
 */

const PACK_DIR = 'assets/roadpack/';

const loader = new GLTFLoader();

function loadPiece(file: string): Promise<THREE.Group> {
	const url = new URL(PACK_DIR + file, document.baseURI).href;
	return new Promise((resolve, reject) => {
		loader.load(url, (gltf) => resolve(gltf.scene as THREE.Group), undefined, reject);
	});
}

interface Template {
	group: THREE.Group;
	/** world size of the unscaled template */
	size: THREE.Vector3;
	/** per-submesh matrix relative to the template group root */
	subMeshes: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; rel: THREE.Matrix4 }[];
}

function makeTemplate(group: THREE.Group): Template {
	group.updateMatrixWorld(true);
	const box = new THREE.Box3().setFromObject(group);
	const size = new THREE.Vector3();
	box.getSize(size);
	// The extracted pack pieces have identity node transforms (geometry is
	// baked in world space), so each sub-mesh transform is already relative
	// to the template root. Compose it manually from TRS to avoid relying
	// on Matrix4.invert (absent in this project's three version).
	const subMeshes: Template['subMeshes'] = [];
	group.traverse((o) => {
		if (o instanceof THREE.Mesh) {
			const rel = new THREE.Matrix4().compose(o.position, o.quaternion, o.scale);
			subMeshes.push({ geometry: o.geometry, material: o.material as THREE.Material | THREE.Material[], rel });
		}
	});
	return { group, size, subMeshes };
}

export interface RoadPackResult {
	group: THREE.Group;
	piecesPlaced: number;
	chainsUsed: number;
}

export async function buildRoadsFromPack(
	chains: PlanRoadChain[],
	getHeightAt: (x: number, z: number) => number,
	seaLevel: number
): Promise<RoadPackResult> {
	const [straight, cross] = await Promise.all([loadPiece('straight_ns.glb'), loadPiece('cross_small.glb')]);
	const straightT = makeTemplate(straight);
	const crossT = makeTemplate(cross);

	const placements: Record<'straight' | 'cross', THREE.Matrix4[]> = { straight: [], cross: [] };
	let piecesPlaced = 0;

	const h = (x: number, z: number) => Math.max(getHeightAt(x, z), seaLevel + 0.02);

	// Compose a placement matrix: local +Z along the segment (pitched to the
	// terrain between the piece ends), uniform scale, lifted above corners.
	const pushPlacement = (
		kind: 'straight' | 'cross',
		cx: number,
		cz: number,
		fwdX: number,
		fwdZ: number,
		scaleX: number,
		scaleZ: number,
		lenM: number,
		widM: number
	) => {
		const fl = Math.hypot(fwdX, fwdZ) || 1;
		const fx = fwdX / fl;
		const fz = fwdZ / fl;
		const rx = fz; // right = forward x up -> (fz, 0, -fx) gives right-handed X
		const rz = -fx;
		// Pitch from the AVERAGED front/back edge heights (robust vs corner noise),
		// then lift the whole plane so every sampled terrain point under the piece
		// stays at least 0.3 m below it. Dense sampling (5 along x 3 across) stops
		// convex hill bulges poking through the middle of long tiles.
		const edgeAvg = (along: number) => {
			let sum = 0;
			for (const lat of [-0.5, 0, 0.5]) {
				sum += h(cx + fx * along + rx * lat * widM, cz + fz * along + rz * lat * widM);
			}
			return sum / 3;
		};
		const hF = edgeAvg(lenM / 2);
		const hB = edgeAvg(-lenM / 2);
		let yC = -Infinity;
		for (const u of [-0.5, -0.25, 0, 0.25, 0.5]) {
			for (const lat of [-0.5, 0, 0.5]) {
				const hs = h(cx + fx * u * lenM + rx * lat * widM, cz + fz * u * lenM + rz * lat * widM);
				// plane height at u is yC + u*(hF-hB); require plane - hs >= 0.3
				yC = Math.max(yC, hs - u * (hF - hB) + 0.3);
			}
		}
		// basis vectors (columns of the rotation part), local Y = Z x X
		const zAxis = new THREE.Vector3(fx * lenM, hF - hB, fz * lenM).normalize().multiplyScalar(scaleZ);
		const xAxis = new THREE.Vector3(rx, 0, rz).multiplyScalar(scaleX);
		const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
		// re-orthogonalise X against the pitched Z/Y frame
		const xOrtho = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize().multiplyScalar(scaleX);
		const m = new THREE.Matrix4();
		m.makeBasis(xOrtho, yAxis, zAxis);
		m.setPosition(cx, yC, cz);
		placements[kind].push(m);
		piecesPlaced += 1;
	};

	const landChains = chains.filter((c) => c.kind === 'road' && !c.overWater && c.halfWidthM <= 24 && c.points.length >= 2);

	// --- stitching: plan chains are fragmented; extend any endpoint that is
	// within 75 m of another chain (on dry land) onto that chain, so tiled
	// streets actually connect instead of ending in scattered bars. ---
	let working = landChains.map((c) => ({ chain: c, pts: c.points.map((p) => ({ x: p.x, z: p.z })) }));
	const nearestOnOther = (x: number, z: number, selfIdx: number) => {
		let bestD = Infinity;
		let bx = 0;
		let bz = 0;
		for (let ci = 0; ci < working.length; ci += 1) {
			if (ci === selfIdx) continue;
			const pts = working[ci].pts;
			for (let i = 0; i < pts.length - 1; i += 1) {
				const ax = pts[i].x, az = pts[i].z, bx2 = pts[i + 1].x, bz2 = pts[i + 1].z;
				const dx = bx2 - ax, dz = bz2 - az;
				const L2 = dx * dx + dz * dz || 1;
				const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
				const px = ax + dx * t, pz = az + dz * t;
				const d = Math.hypot(x - px, z - pz);
				if (d < bestD) { bestD = d; bx = px; bz = pz; }
			}
		}
		return { d: bestD, x: bx, z: bz };
	};
	for (let iter = 0; iter < 2; iter += 1) {
		let stitched = 0;
		working.forEach((w, wi) => {
			for (const atStart of [true, false]) {
				const end = atStart ? w.pts[0] : w.pts[w.pts.length - 1];
				const near = nearestOnOther(end.x, end.z, wi);
				if (near.d < 4 || near.d > 75) continue;
				// never stitch across water
				let dry = true;
				for (const t of [0.25, 0.5, 0.75]) {
					if (getHeightAt(end.x + (near.x - end.x) * t, end.z + (near.z - end.z) * t) < seaLevel + 0.15) { dry = false; break; }
				}
				if (!dry) continue;
				if (atStart) w.pts.unshift({ x: near.x, z: near.z }); else w.pts.push({ x: near.x, z: near.z });
				stitched += 1;
			}
		});
		if (!stitched) break;
	}

	// --- smooth (Chaikin x2, endpoints kept) + resample evenly, drop tiny
	// isolated fragments (<45 m) that read as stray bars on the terrain. ---
	working = working.filter((w) => {
		let total = 0;
		for (let i = 0; i < w.pts.length - 1; i += 1) total += Math.hypot(w.pts[i + 1].x - w.pts[i].x, w.pts[i + 1].z - w.pts[i].z);
		if (total < 90) return false;
		let pts = w.pts;
		for (let pass = 0; pass < 2; pass += 1) {
			const out = [pts[0]];
			for (let i = 0; i < pts.length - 1; i += 1) {
				const a = pts[i], b = pts[i + 1];
				out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
				out.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
			}
			out.push(pts[pts.length - 1]);
			pts = out;
		}
		const widthM = Math.max(9, Math.min(24, w.chain.halfWidthM * 2));
		const step = Math.max(8, straightT.size.z * (widthM / straightT.size.x) * 0.55);
		const resampled = [pts[0]];
		let acc = 0;
		for (let i = 0; i < pts.length - 1; i += 1) {
			let a = pts[i];
			const b = pts[i + 1];
			let segLeft = Math.hypot(b.x - a.x, b.z - a.z);
			while (acc + segLeft >= step && segLeft > 0.01) {
				const need = step - acc;
				const t = need / segLeft;
				a = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
				resampled.push(a);
				segLeft = Math.hypot(b.x - a.x, b.z - a.z);
				acc = 0;
			}
			acc += segLeft;
		}
		resampled.push(pts[pts.length - 1]);
		w.pts = resampled;
		return true;
	});

	// --- junction crosses: endpoints touching another chain (end or body) ---
	const allEnds: { x: number; z: number; ci: number; fx: number; fz: number }[] = [];
	working.forEach((w, ci) => {
		const n = w.pts.length;
		allEnds.push({ x: w.pts[0].x, z: w.pts[0].z, ci, fx: w.pts[1].x - w.pts[0].x, fz: w.pts[1].z - w.pts[0].z });
		allEnds.push({ x: w.pts[n - 1].x, z: w.pts[n - 1].z, ci, fx: w.pts[n - 1].x - w.pts[n - 2].x, fz: w.pts[n - 1].z - w.pts[n - 2].z });
	});
	const nearOther = (x: number, z: number, selfCi: number): boolean => {
		for (const o of allEnds) {
			if (o.ci !== selfCi && Math.hypot(o.x - x, o.z - z) < 18) return true;
		}
		for (let ci = 0; ci < working.length; ci += 1) {
			if (ci === selfCi) continue;
			const pts = working[ci].pts;
			for (let i = 0; i < pts.length - 1; i += 1) {
				const ax = pts[i].x, az = pts[i].z, bx = pts[i + 1].x, bz = pts[i + 1].z;
				const dx = bx - ax, dz = bz - az;
				const L2 = dx * dx + dz * dz || 1;
				const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
				if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < 16) return true;
			}
		}
		return false;
	};
	const placedCrosses: { x: number; z: number }[] = [];
	for (const e of allEnds) {
		if (!nearOther(e.x, e.z, e.ci)) continue;
		if (placedCrosses.some((p) => Math.hypot(p.x - e.x, p.z - e.z) < 15)) continue; // one square per junction
		placedCrosses.push({ x: e.x, z: e.z });
		const wM = Math.max(9, Math.min(24, working[e.ci].chain.halfWidthM * 2));
		const s = (wM * 1.05) / crossT.size.x; // junction square ~ street width, aligned with it (no protruding tabs)
		pushPlacement('cross', e.x, e.z, e.fx, e.fz, s, s, crossT.size.z * s, crossT.size.x * s);
	}

	// --- tile every chain end-to-end with pack straights ---
	// Pieces are distributed EVENLY over each segment (n = ceil(len/tileLen)),
	// so no piece ever overshoots a bend; a small +6% length overlap closes seams.
	for (const { chain, pts } of working) {
		const widthM = Math.max(9, Math.min(24, chain.halfWidthM * 2));
		const sX = widthM / straightT.size.x; // width scale from pack artwork
		const tileLen = straightT.size.z * sX;
		for (let i = 0; i < pts.length - 1; i += 1) {
			const a = pts[i];
			const b = pts[i + 1];
			const dx = b.x - a.x;
			const dz = b.z - a.z;
			const segLen = Math.hypot(dx, dz);
			if (segLen < 0.5) continue;
			const ux = dx / segLen;
			const uz = dz / segLen;
			const n = Math.max(1, Math.ceil(segLen / tileLen));
			const chunk = segLen / n;
			for (let k = 0; k < n; k += 1) {
				const centre = chunk * (k + 0.5);
				const cx = a.x + ux * centre;
				const cz = a.z + uz * centre;
				const desiredLen = chunk * 1.06;
				pushPlacement('straight', cx, cz, ux, uz, sX, desiredLen / straightT.size.z, desiredLen, widthM);
			}
		}
	}

	// --- build InstancedMeshes ---
	const root = new THREE.Group();
	root.name = 'RoadPackRoads';
	const templates: Record<'straight' | 'cross', Template> = { straight: straightT, cross: crossT };
	for (const kind of ['straight', 'cross'] as const) {
		const list = placements[kind];
		if (!list.length) continue;
		for (const sub of templates[kind].subMeshes) {
			const inst = new THREE.InstancedMesh(sub.geometry, sub.material, list.length);
			const tmp = new THREE.Matrix4();
			list.forEach((m, i) => {
				tmp.multiplyMatrices(m, sub.rel);
				inst.setMatrixAt(i, tmp);
			});
			inst.instanceMatrix.needsUpdate = true;
			inst.castShadow = false;
			inst.receiveShadow = true;
			inst.frustumCulled = false;
			root.add(inst);
		}
	}

	return { group: root, piecesPlaced, chainsUsed: landChains.length };
}
