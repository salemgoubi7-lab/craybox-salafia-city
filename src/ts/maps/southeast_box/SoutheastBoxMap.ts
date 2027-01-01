import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../../world/World';
import { LoadingManager } from '../../core/LoadingManager';
import { CharacterSpawnPoint } from '../../world/CharacterSpawnPoint';
import { VehicleSpawnPoint } from '../../world/VehicleSpawnPoint';
import { CollisionGroups } from '../../enums/CollisionGroups';
import { getSharedCannonMaterial } from '../../physics/SharedPhysicsMaterials';
import {
	BlueprintAnalysisOutput,
	BridgeSpan,
	CrayboxBlueprint,
	GRID_RES,
	SEA_LEVEL,
	WORLD_HALF,
	WORLD_SIZE,
	analyzeCrayboxMaps,
	exportCrayboxBlueprint,
	loadCrayboxAssetsFromRepo,
} from './CrayboxBlueprint';
import {
	RoadNetwork,
	buildRoadMeshes,
	buildPlanRoadNetwork,
	gradeTerrainForRoads,
} from './SoutheastBoxRoads';
import { Water } from 'three/examples/jsm/objects/Water';

export const SOUTHEAST_BOX_SIZE = WORLD_SIZE; // 8000 m
export const SOUTHEAST_BOX_HALF = WORLD_HALF; // 4000 m

/**
 * Phase 1 — CRAY BOX 4-Island Archipelago built deterministically from the 3 official maps:
 * Layout Map (water / land / road / rail), Heightmap (relief), and 3D Satellite Render (biome colors).
 * Exposes window.CRAYBOX_BLUEPRINT, exportCrayboxBlueprint(), and loadCrayboxAssetsFromRepo().
 */
export class SoutheastBoxMap {
	private world: World;
	private rootGroup: THREE.Group = new THREE.Group();
	private ownedBodies: CANNON.Body[] = [];
	private spawnAnchors: THREE.Object3D[] = [];
	private ownedGeometries: THREE.BufferGeometry[] = [];
	private ownedMaterials: THREE.Material[] = [];
	private ownedTextures: THREE.Texture[] = [];
	private waterUpdater: { updateOrder: number; update: (ts: number, uts: number) => void } | null = null;
	private exportButton: HTMLButtonElement | null = null;
	private blueprint: CrayboxBlueprint | null = null;
	private roadNetwork: RoadNetwork | null = null;
	private getHeightAt: (x: number, z: number) => number = () => 2;
	private terrainGrid: number[][] | null = null;
	private built: boolean = false;
	private building: boolean = false;
	private pendingSpawn: LoadingManager | null = null;
	private disposed: boolean = false;

	constructor(world: World) {
		this.world = world;
		this.rootGroup.name = 'CrayboxArchipelago';
	}

	public build(): void {
		this.world.waterLevel = SEA_LEVEL;

		// Atmospheric fog is owned by the AtmosphereSystem (colour locked to
		// the sky horizon, density keyframed by time of day). Reuse the world's
		// shared fog instance so there is exactly one fog authority.
		const fog = this.world.atmoFog ?? new THREE.FogExp2(0xcfe8ff, 0.00022);
		this.world.graphicsWorld.fog = fog;

		// Initial daylight through the time-of-day clock (mid-morning).
		if (this.world.atmosphere) {
			this.world.atmosphere.setTimeOfDay(10.5);
		} else if (this.world.sky) {
			this.world.sky.phi = 44;
			this.world.sky.theta = 138;
		}

		this.world.graphicsWorld.add(this.rootGroup);
		this.mountExportButton();

		// Expose terrain query globally for vehicles/debugging
		(window as any).getTerrainHeightAt = (x: number, z: number) => this.getGroundHeight(x, z);
		// Inspection hooks: the road QA pipeline drives the camera and reads perf counters.
		(window as any).CRAYBOX_CAMERA = this.world.camera;
		(window as any).CRAYBOX_WORLD = this.world;

		// Expose future GitHub manifest loader bound directly to the live scene & CSM
		window.loadCrayboxAssetsFromRepo = (manifestUrl: string) =>
			loadCrayboxAssetsFromRepo(manifestUrl, {
				scene: this.world.graphicsWorld,
				csm: this.world.sky?.csm,
			});
	}

	public spawnEntities(loadingManager: LoadingManager): void {
		if (this.built) {
			this.placeActors(loadingManager);
			return;
		}

		this.pendingSpawn = loadingManager;
		if (this.building) return;
		this.building = true;

		const tracker = loadingManager.addLoadingEntry('blueprint:archipelago');
			analyzeCrayboxMaps()
			.then(async (output) => {
				if (this.disposed) return;
				await this.assembleWorld(output);
				this.built = true;
				this.building = false;
				if (this.pendingSpawn) {
					this.placeActors(this.pendingSpawn);
					this.pendingSpawn = null;
				}
				loadingManager.doneLoading(tracker);
			})
			.catch((err) => {
				console.error('[CrayboxBlueprint] Failed to analyze archipelago maps:', err);
				this.building = false;
				loadingManager.doneLoading(tracker);
			});
	}

	private async assembleWorld(output: BlueprintAnalysisOutput): Promise<void> {
		this.blueprint = output.blueprint;
		this.getHeightAt = output.getHeightAt;
		this.terrainGrid = output.blueprint.terrainGrid;

		// Salafia City roads are graded into the shared heightfield *before* the terrain mesh and
		// the Cannon heightfield are built, so ground, collider and asphalt cannot disagree.
		this.buildRoadInfrastructure(output);

		this.buildTerrain(output);
		this.buildOcean(output);
		this.buildHeightfieldPhysics(output.blueprint.terrainGrid);
		this.buildRoadSurface();

		console.info(
			`[CRAY BOX Blueprint ready] ${output.blueprint.stats.bridges} bridges, ` +
				`${output.blueprint.stats.railNodes} rail samples, ` +
				`${output.blueprint.stats.totalSlots} asset slots (SEA_LEVEL=${SEA_LEVEL}).`
		);
	}

	/* ------------------------------------------- 0. Salafia City road infrastructure */
	private buildRoadInfrastructure(output: BlueprintAnalysisOutput): void {
		const started = performance.now();
		// Roads removed at the owner's request: keep an empty network object so
		// downstream consumers (grading, meshes, audit hooks) stay valid no-ops.
		const planChains = output.blueprint.planRoads ?? [];
		const network: RoadNetwork = {
			island: [],
			roads: [],
			intersections: [],
			blocks: [],
			pads: [],
			seaLevel: SEA_LEVEL,
			stats: {
				roads: 0,
				atGradeRoads: 0,
				elevatedRoads: 0,
				intersections: 0,
				blocks: 0,
				lengthM: 0,
			},
		};
		const grade = gradeTerrainForRoads(output.blueprint.terrainGrid, network, {
			gridRes: GRID_RES,
			worldSize: WORLD_SIZE,
			seaLevel: SEA_LEVEL,
			pads: network.pads,
		});
		this.roadNetwork = network;
		(window as any).SALAFIA_ROAD_NETWORK = network;
		(window as any).CRAYBOX_PLAN_ROADS = planChains;

		// Actors are re-seated on the graded surface, never on the pre-grading one.
		const sp = output.blueprint.spawn;
		const seat = (p: [number, number, number], lift: number) => {
			p[1] = Math.round((this.getHeightAt(p[0], p[2]) + lift) * 100) / 100;
		};
		seat(sp.player, 0.9);
		seat(sp.car, 0.7);
		seat(sp.helicopter, 1.1);

		console.info(
			`[Salafia roads] ${network.stats.roads} paths / ${network.stats.lengthM} m, ` +
				`${network.stats.atGradeRoads} at-grade + ${network.stats.elevatedRoads} elevated, ` +
				`${network.stats.intersections} junctions, ${network.stats.blocks} blocks, ` +
				`${grade.gradedVertices} vertices graded (cut ${grade.maxCut.toFixed(1)} m / fill ${grade.maxFill.toFixed(1)} m) ` +
				`in ${(performance.now() - started).toFixed(0)} ms.`
		);
	}

	/* ---------------------------------- 0b. Road, sidewalk and viaduct meshes + colliders */
	private buildRoadSurface(): void {
		const network = this.roadNetwork;
		if (!network) return;
		const started = performance.now();
		const meshes = buildRoadMeshes(network, { getHeightAt: this.getHeightAt });

		const asphaltMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0x4a4e55).convertSRGBToLinear(),
			roughness: 0.96,
			metalness: 0.02,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -2,
			side: THREE.DoubleSide,
		});
		const markingMat = new THREE.MeshStandardMaterial({
			vertexColors: THREE.VertexColors,
			roughness: 0.6,
			metalness: 0,
			polygonOffset: true,
			polygonOffsetFactor: -3,
			polygonOffsetUnits: -6,
		});
		const sidewalkMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0xb8b3a7).convertSRGBToLinear(),
			roughness: 0.94,
			metalness: 0,
		});
		const curbMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0x8b867b).convertSRGBToLinear(),
			roughness: 0.92,
			metalness: 0,
		});
		const structureMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0xa5a096).convertSRGBToLinear(),
			roughness: 0.86,
			metalness: 0.08,
			side: THREE.DoubleSide,
		});
		const mats = [asphaltMat, markingMat, sidewalkMat, curbMat, structureMat];
		if (this.world.sky?.csm) mats.forEach((m) => this.world.sky?.csm?.setupMaterial(m));

		const roadGroup = new THREE.Group();
		roadGroup.name = 'SalafiaCityRoads';
		const parts: [THREE.BufferGeometry, THREE.Material, string, boolean][] = [
			[meshes.asphalt, asphaltMat, 'RoadAsphalt', true],
			[meshes.markings, markingMat, 'RoadMarkings', false],
			[meshes.sidewalk, sidewalkMat, 'RoadSidewalk', true],
			[meshes.curb, curbMat, 'RoadCurb', false],
			[meshes.structure, structureMat, 'RoadStructure', true],
		];
		for (const [geo, mat, name, shadows] of parts) {
			const mesh = new THREE.Mesh(geo, mat);
			mesh.name = name;
			mesh.receiveShadow = shadows;
			mesh.castShadow = false;
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			roadGroup.add(mesh);
		}
		this.rootGroup.add(roadGroup);
		this.ownedGeometries.push(meshes.asphalt, meshes.markings, meshes.sidewalk, meshes.curb, meshes.structure);
		this.ownedMaterials.push(...mats);
		// The road group spans the whole island: skipping culling for it costs one draw call per
		// material and avoids popping as the camera turns.
		roadGroup.traverse((obj) => {
			obj.frustumCulled = false;
		});

		const groundMat = getSharedCannonMaterial('groundMat', 0.45);
		for (const c of meshes.colliders) {
			const body = new CANNON.Body({ mass: 0, material: groundMat });
			const shape = new CANNON.Box(new CANNON.Vec3(c.halfX, c.halfY, c.halfZ));
			shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
			body.addShape(shape);
			body.position.set(c.x, c.y, c.z);
			body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), c.yaw);
			body.computeAABB();
			this.world.physicsWorld.addBody(body);
			this.ownedBodies.push(body);
			this.world.chunkManager?.registerPhysicsBody(body, c.x, c.z, false);
		}

		console.info(
			`[Salafia roads] surface built: ${meshes.stats.asphaltQuads} asphalt quads, ` +
				`${meshes.stats.markingQuads} markings, ${meshes.stats.sidewalkQuads} sidewalk quads, ` +
				`${meshes.stats.pillars} viaduct pillars, ${meshes.stats.colliders} colliders ` +
				`in ${(performance.now() - started).toFixed(0)} ms.`
		);
	}

	/* ------------------------------------------------------------- 1. Terrain */
	private buildTerrain(output: BlueprintAnalysisOutput): void {
		const geo = new THREE.PlaneBufferGeometry(WORLD_SIZE, WORLD_SIZE, GRID_RES, GRID_RES);
		geo.rotateX(-Math.PI / 2);

		const pos = geo.getAttribute('position') as THREE.BufferAttribute;
		const grid = output.blueprint.terrainGrid;
		const stride = GRID_RES + 1;
		for (let zi = 0; zi <= GRID_RES; zi += 1) {
			for (let xi = 0; xi <= GRID_RES; xi += 1) {
				const idx = zi * stride + xi;
				pos.setY(idx, grid[zi][xi]);
			}
		}
		// Match Cannon.js Heightfield triangulation diagonal ((xi,zi)-(xi+1,zi+1))
		// instead of PlaneBufferGeometry's default ((xi,zi+1)-(xi+1,zi)), keeping
		// upward +Y front-face winding so the visual mesh and collider are identical.
		const indices = new Uint32Array(GRID_RES * GRID_RES * 6);
		let ptr = 0;
		for (let zi = 0; zi < GRID_RES; zi += 1) {
			for (let xi = 0; xi < GRID_RES; xi += 1) {
				const a = zi * stride + xi;
				const b = (zi + 1) * stride + xi;
				const c = (zi + 1) * stride + (xi + 1);
				const d = zi * stride + (xi + 1);
				indices[ptr++] = a;
				indices[ptr++] = b;
				indices[ptr++] = c;
				indices[ptr++] = a;
				indices[ptr++] = c;
				indices[ptr++] = d;
			}
		}
		geo.setIndex(new THREE.BufferAttribute(indices, 1));
		pos.needsUpdate = true;
		geo.computeVertexNormals();
		geo.computeBoundingSphere();

		const tex = new THREE.CanvasTexture(output.terrainCanvas);
		tex.flipY = true;
		tex.encoding = THREE.sRGBEncoding;
		const maxAniso = this.world.renderer?.capabilities?.getMaxAnisotropy?.() || 1;
		tex.magFilter = THREE.LinearFilter;
		tex.minFilter = THREE.LinearMipmapLinearFilter;
		tex.anisotropy = maxAniso;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;

		const mat = new THREE.MeshLambertMaterial({
			map: tex,
			side: THREE.FrontSide,
		});
		if (this.world.sky?.csm) this.world.sky.csm.setupMaterial(mat);

		const mesh = new THREE.Mesh(geo, mat);
		mesh.name = 'ArchipelagoTerrain';
		mesh.receiveShadow = true;
		mesh.castShadow = false;

		this.ownedGeometries.push(geo);
		this.ownedMaterials.push(mat);
		this.ownedTextures.push(tex);
		this.rootGroup.add(mesh);
	}

	/* --------------------------------------------------------------- 2. Ocean */
	private buildOcean(output: BlueprintAnalysisOutput): void {
		// Official three.js Water addon (no hand-written shaders): planar
		// reflections + scrolling normal-map ripples + sun glitter. A depth-
		// colour base plane sits just below it so the approved turquoise
		// shallows survive through the transparent official surface.
		const depthTex = new THREE.CanvasTexture(output.oceanCanvas);
		depthTex.flipY = true;
		depthTex.encoding = THREE.sRGBEncoding;
		depthTex.magFilter = THREE.LinearFilter;
		depthTex.minFilter = THREE.LinearMipmapLinearFilter;
		depthTex.anisotropy = this.world.renderer?.capabilities?.getMaxAnisotropy?.() || 1;
		depthTex.generateMipmaps = true;
		depthTex.needsUpdate = true;

		// Depth-colour base (turquoise -> navy) just under the official surface.
		const baseGeo = new THREE.PlaneBufferGeometry(WORLD_SIZE, WORLD_SIZE, 1, 1);
		baseGeo.rotateX(-Math.PI / 2);
		const baseMat = new THREE.MeshLambertMaterial({ map: depthTex });
		const base = new THREE.Mesh(baseGeo, baseMat);
		base.position.set(0, SEA_LEVEL - 0.45, 0);

		// Tileable procedural normal map for the official Water addon
		// (sum of integer-frequency waves => perfectly periodic).
		const NS = 256;
		const nCanvas = document.createElement('canvas');
		nCanvas.width = NS;
		nCanvas.height = NS;
		const nCtx = nCanvas.getContext('2d')!;
		const nImg = nCtx.createImageData(NS, NS);
		const waves: [number, number, number, number][] = [
			[3, 2, 1.0, 0.0], [5, -3, 0.7, 1.7], [-7, 4, 0.5, 3.1],
			[11, 9, 0.32, 5.2], [-13, -6, 0.24, 2.4], [17, 12, 0.16, 4.0],
		];
		const heightAt = (u: number, v: number) => {
			let h = 0;
			for (const [fx, fy, amp, ph] of waves) {
				h += amp * Math.sin((fx * u + fy * v) * Math.PI * 2 + ph);
			}
			return h;
		};
		const strength = 0.85;
		for (let y = 0; y < NS; y += 1) {
			for (let x = 0; x < NS; x += 1) {
				const u = x / NS;
				const v = y / NS;
				const dx = (heightAt((u + 1 / NS) % 1, v) - heightAt((u - 1 / NS + 1) % 1, v)) * strength;
				const dy = (heightAt(u, (v + 1 / NS) % 1) - heightAt(u, (v - 1 / NS + 1) % 1)) * strength;
				const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
				const i = (y * NS + x) * 4;
				nImg.data[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
				nImg.data[i + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
				nImg.data[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
				nImg.data[i + 3] = 255;
			}
		}
		nCtx.putImageData(nImg, 0, 0);
		const waterNormals = new THREE.CanvasTexture(nCanvas);
		waterNormals.wrapS = THREE.RepeatWrapping;
		waterNormals.wrapT = THREE.RepeatWrapping;

		const sunDir = new THREE.Vector3(0.5, 0.8, 0.3).normalize();
		// Extended past the world edge so the reflective surface reaches the
		// horizon instead of ending in a straight line at the map border.
		const waterGeo = new THREE.PlaneBufferGeometry(20000, 20000, 1, 1);
		waterGeo.rotateX(-Math.PI / 2);
		const water = new Water(waterGeo, {
			textureWidth: 256,
			textureHeight: 256,
			waterNormals,
			sunDirection: sunDir.clone(),
			sunColor: 0xffffff,
			waterColor: 0x2a6f8f,
			distortionScale: 1.4,
			alpha: 0.55,
			fog: true,
		});
		water.position.set(0, SEA_LEVEL, 0);
		const waterUniforms = (water.material as THREE.ShaderMaterial).uniforms;
		// The addon samples normals at worldPos.xz * size and internally
		// divides by ~103, so size=4 gives ~26 m tiles (1.5-8 m ripples):
		// smooth at distance, no aliasing streaks up close.
		waterUniforms.size.value = 4;

		// Outer deep ocean skirt extending past camera.far (6500 m) to the horizon
		const skirtGeo = new THREE.PlaneBufferGeometry(22000, 22000, 1, 1);
		skirtGeo.rotateX(-Math.PI / 2);
		const skirtMat = new THREE.MeshLambertMaterial({
			color: new THREE.Color(0x103452).convertSRGBToLinear(),
			side: THREE.FrontSide,
		});
		const skirt = new THREE.Mesh(skirtGeo, skirtMat);
		skirt.position.set(0, SEA_LEVEL - 2.2, 0);

		// Drive the official addon clock + sun; expose a CPU wave height
		// helper for future buoyancy (boats/player).
		// The addon's onBeforeRender re-renders the whole scene into the mirror
		// target EVERY frame, ignoring the chunk culling. Throttle it: refresh
		// the reflection only every 4th frame (~15 fps reflection is invisible
		// at this world scale) — the water shader still animates every frame.
		const origOnBeforeRender = water.onBeforeRender.bind(water);
		let waterFrame = 0;
		water.onBeforeRender = (renderer, scene, camera) => {
			waterFrame += 1;
			if (waterFrame % 4 !== 0) return;
			origOnBeforeRender(renderer, scene, camera);
		};
		const tmpSun = new THREE.Vector3();
		const getWaveHeightAt = (x: number, z: number, t: number) =>
			SEA_LEVEL +
			Math.sin(x * 0.021 + t * 0.9) * 0.22 +
			Math.sin(z * 0.017 - t * 0.7) * 0.18 +
			Math.sin((x + z) * 0.011 + t * 0.5) * 0.15;
		this.waterUpdater = {
			updateOrder: 12,
			update: (dt: number) => {
				waterUniforms.time.value += dt * 0.45;
				const atmo = (this.world as unknown as { atmosphere?: { getSunDirection?: (o: THREE.Vector3) => THREE.Vector3 } }).atmosphere;
				if (atmo?.getSunDirection) {
					atmo.getSunDirection(tmpSun);
				} else if (this.world.sky?.sunPosition && this.world.sky.sunPosition.lengthSq() > 0) {
					tmpSun.copy(this.world.sky.sunPosition).normalize();
				} else {
					tmpSun.set(0.5, 0.8, 0.3).normalize();
				}
				(waterUniforms.sunDirection.value as THREE.Vector3).copy(tmpSun);
			},
		};
		this.world.registerUpdatable(this.waterUpdater);
		(window as unknown as { getWaveHeightAt?: typeof getWaveHeightAt }).getWaveHeightAt = getWaveHeightAt;

		this.ownedGeometries.push(skirtGeo, baseGeo, waterGeo);
		this.ownedMaterials.push(skirtMat, baseMat, water.material as THREE.Material);
		this.ownedTextures.push(depthTex, waterNormals);
		this.rootGroup.add(skirt, base, water);
	}

	/* ------------------------------------------------------------- 3. Bridges */
	private buildBridges(bridges: BridgeSpan[]): void {
		const deckMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0x3a3e44).convertSRGBToLinear(),
			roughness: 0.9,
			metalness: 0.0,
		});
		const concreteMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0xb8b5ae).convertSRGBToLinear(),
			roughness: 0.88,
			metalness: 0.0,
		});
		const steelMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0x697685).convertSRGBToLinear(),
			roughness: 0.55,
			metalness: 0.45,
		});
		const railLineMat = new THREE.MeshBasicMaterial({
			color: new THREE.Color(0xe6be54).convertSRGBToLinear(),
		});
		if (this.world.sky?.csm) {
			this.world.sky.csm.setupMaterial(deckMat);
			this.world.sky.csm.setupMaterial(concreteMat);
			this.world.sky.csm.setupMaterial(steelMat);
		}
		this.ownedMaterials.push(deckMat, concreteMat, steelMat, railLineMat);

		const bridgeGroup = new THREE.Group();
		bridgeGroup.name = 'ArchipelagoBridges';
		const groundMat = getSharedCannonMaterial('groundMat', 0.45);

		for (const br of bridges) {
			const group = new THREE.Group();
			group.name = br.id;
			const angle = Math.atan2(br.dirX, br.dirZ); // local +Z runs along bridge axis
			const dx = br.end[0] - br.start[0];
			const dz = br.end[2] - br.start[2];
			const spanLen = Math.hypot(dx, dz) || br.length;
			const halfL = spanLen / 2;
			const halfW = br.width / 2;
			const cx = (br.start[0] + br.end[0]) / 2;
			const cz = (br.start[2] + br.end[2]) / 2;
			const deckY = br.deckY;
			const deckThick = 2.6;

			group.position.set(cx, 0, cz);
			group.rotation.y = angle;

			// Main concrete structural slab + dark asphalt road surface (or steel ballast deck)
			const slabGeo = new THREE.BoxBufferGeometry(br.width + 1.2, deckThick, spanLen);
			const slab = new THREE.Mesh(slabGeo, br.kind === 'rail' ? steelMat : concreteMat);
			slab.position.set(0, deckY - deckThick / 2, 0);
			slab.castShadow = true;
			slab.receiveShadow = true;
			group.add(slab);
			this.ownedGeometries.push(slabGeo);

			const topGeo = new THREE.BoxBufferGeometry(br.width - 1.2, 0.25, spanLen);
			const top = new THREE.Mesh(topGeo, br.kind === 'rail' ? concreteMat : deckMat);
			top.position.set(0, deckY + 0.125, 0);
			top.receiveShadow = true;
			group.add(top);
			this.ownedGeometries.push(topGeo);

			// Side guardrails / Jersey parapets
			const railGeo = new THREE.BoxBufferGeometry(0.9, 1.5, spanLen);
			for (const sx of [-1, 1]) {
				const parapet = new THREE.Mesh(railGeo, concreteMat);
				parapet.position.set(sx * (halfW - 0.3), deckY + 0.85, 0);
				group.add(parapet);
			}
			this.ownedGeometries.push(railGeo);

			// Double yellow highway centre marking
			if (br.kind !== 'rail') {
				const lineGeo = new THREE.BoxBufferGeometry(0.35, 0.08, spanLen - 4);
				for (const ox of [-0.32, 0.32]) {
					const ln = new THREE.Mesh(lineGeo, railLineMat);
					ln.position.set(ox, deckY + 0.28, 0);
					group.add(ln);
				}
				this.ownedGeometries.push(lineGeo);
			}

			// Sloped concrete approach ramps connecting both shorelines flush up to deckY (Y >= 35 m)
			const rampLen = 96;
			const buildApproach = (sign: number, shoreY: number) => {
				const dy = deckY - shoreY;
				const slopeLen = Math.hypot(rampLen, dy);
				const pitch = Math.atan2(dy, rampLen);
				const rGeo = new THREE.BoxBufferGeometry(br.width, deckThick, slopeLen);
				const rMesh = new THREE.Mesh(rGeo, br.kind === 'rail' ? steelMat : deckMat);
				rMesh.position.set(0, (deckY + shoreY) / 2 - deckThick * 0.45, sign * (halfL + rampLen / 2 - 4));
				rMesh.rotation.x = sign * pitch;
				rMesh.receiveShadow = true;
				group.add(rMesh);
				this.ownedGeometries.push(rGeo);

				// Matching tilted physics ramp collider
				const rBody = new CANNON.Body({ mass: 0, material: groundMat });
				const rShape = new CANNON.Box(new CANNON.Vec3(halfW, deckThick / 2, slopeLen / 2));
				rShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
				rBody.addShape(rShape);
				const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(sign * pitch, angle, 0, 'YXZ'));
				const worldOff = new THREE.Vector3(0, (deckY + shoreY) / 2 - deckThick * 0.45, sign * (halfL + rampLen / 2 - 4)).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
				rBody.position.set(cx + worldOff.x, worldOff.y, cz + worldOff.z);
				rBody.quaternion.set(q.x, q.y, q.z, q.w);
				this.world.physicsWorld.addBody(rBody);
				this.ownedBodies.push(rBody);
			};
			buildApproach(-1, br.start[1]);
			buildApproach(1, br.end[1]);

			// Concrete piers reaching straight down into the seabed (below y = -26 m)
			const pierCount = Math.max(2, Math.floor(spanLen / 140));
			const pierH = deckY + 40;
			const pierGeo = new THREE.BoxBufferGeometry(3.8, pierH, 5.2);
			const footGeo = new THREE.BoxBufferGeometry(7.6, 3.2, 8.2);
			for (let i = 1; i < pierCount; i += 1) {
				const zPos = -halfL + (spanLen * i) / pierCount;
				for (const sx of [-1, 1]) {
					const px = sx * Math.max(3.6, halfW - 3.6);
					const p = new THREE.Mesh(pierGeo, concreteMat);
					p.position.set(px, deckY - deckThick - pierH / 2 + 1.0, zPos);
					group.add(p);
					const f = new THREE.Mesh(footGeo, concreteMat);
					f.position.set(px, SEA_LEVEL - 1.5, zPos);
					group.add(f);
				}
			}
			this.ownedGeometries.push(pierGeo, footGeo);

			// Iconic northern NW <-> NE Suspension Bridge towers, main catenary cables & hangers!
			if (br.kind === 'suspension') {
				const towerH = 120;
				const towerZPos = [-halfL * 0.42, halfL * 0.42];
				const colGeo = new THREE.BoxBufferGeometry(4.4, towerH + deckY + 40, 5.4);
				const beamGeo = new THREE.BoxBufferGeometry(br.width + 4.4, 4.4, 4.2);

				for (const tz of towerZPos) {
					for (const sx of [-1, 1]) {
						const col = new THREE.Mesh(colGeo, steelMat);
						col.position.set(sx * (halfW + 1.0), (towerH + deckY - 40) / 2, tz);
						col.castShadow = true;
						group.add(col);
					}
					for (const bh of [deckY + 48, deckY + 88, deckY + towerH - 3]) {
						const beam = new THREE.Mesh(beamGeo, steelMat);
						beam.position.set(0, bh, tz);
						group.add(beam);
					}
				}
				this.ownedGeometries.push(colGeo, beamGeo);

				// Main sweeping catenary cables + vertical suspender cables
				const cableSteps = 22;
				const hangerGeo = new THREE.CylinderBufferGeometry(0.3, 0.3, 1, 4);
				const catPtsL: THREE.Vector3[] = [];
				const catPtsR: THREE.Vector3[] = [];
				for (let i = 0; i <= cableSteps; i += 1) {
					const t = i / cableSteps;
					const z = -halfL + spanLen * t;
					const az = Math.abs(z);
					let cy: number;
					if (az <= Math.abs(towerZPos[1])) {
						const u = z / towerZPos[1];
						cy = deckY + 12 + (towerH - 16) * u * u;
					} else {
						const u = (az - Math.abs(towerZPos[1])) / Math.max(1, halfL - Math.abs(towerZPos[1]));
						cy = deckY + towerH - 4 - (towerH - 14) * u;
					}
					catPtsL.push(new THREE.Vector3(-(halfW + 1.0), cy, z));
					catPtsR.push(new THREE.Vector3(halfW + 1.0, cy, z));

					if (i > 0 && i < cableSteps) {
						const hLen = Math.max(1, cy - deckY);
						for (const sx of [-1, 1]) {
							const h = new THREE.Mesh(hangerGeo, steelMat);
							h.scale.set(1, hLen, 1);
							h.position.set(sx * (halfW + 1.0), deckY + hLen / 2, z);
							group.add(h);
						}
					}
				}
				const curveL = new THREE.TubeBufferGeometry(new THREE.CatmullRomCurve3(catPtsL), 36, 0.95, 5, false);
				const curveR = new THREE.TubeBufferGeometry(new THREE.CatmullRomCurve3(catPtsR), 36, 0.95, 5, false);
				group.add(new THREE.Mesh(curveL, steelMat), new THREE.Mesh(curveR, steelMat));
				this.ownedGeometries.push(hangerGeo, curveL, curveR);
			}

			// Main bridge deck physics collider
			const body = new CANNON.Body({ mass: 0, material: groundMat });
			const deckShape = new CANNON.Box(new CANNON.Vec3(halfW + 0.6, deckThick / 2, halfL));
			deckShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
			body.addShape(deckShape);
			body.position.set(cx, deckY - deckThick / 2 + 0.25, cz);
			body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), angle);
			this.world.physicsWorld.addBody(body);
			this.ownedBodies.push(body);

			bridgeGroup.add(group);
		}

		this.rootGroup.add(bridgeGroup);
	}

	/* ----------------------------------------------------- 4. Circular Railway */
	private buildRailNetwork(bp: CrayboxBlueprint): void {
		const samples = bp.railNetwork.segments;
		if (samples.length === 0) return;

		const sleeperGeo = new THREE.BoxBufferGeometry(7.5, 0.5, 1.3);
		const railGeo = new THREE.BoxBufferGeometry(0.48, 0.65, 18.5);

		const sleeperMat = new THREE.MeshLambertMaterial({
			color: new THREE.Color(0x523e2d).convertSRGBToLinear(),
		});
		const railMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0xb8463c).convertSRGBToLinear(),
			roughness: 0.5,
			metalness: 0.55,
		});
		if (this.world.sky?.csm) {
			this.world.sky.csm.setupMaterial(sleeperMat);
			this.world.sky.csm.setupMaterial(railMat);
		}

		// Two InstancedMesh draw calls for the entire island-spanning circular railway!
		const count = samples.length;
		const sleepers = new THREE.InstancedMesh(sleeperGeo, sleeperMat, count);
		const railL = new THREE.InstancedMesh(railGeo, railMat, count);
		const railR = new THREE.InstancedMesh(railGeo, railMat, count);
		// Gravel ballast bed under the sleepers so the track never floats on bare grass
		// (at-grade) or on the steel deck (on bridges).
		const ballastGeo = new THREE.BoxBufferGeometry(11, 0.55, 19);
		const ballastMat = new THREE.MeshStandardMaterial({
			color: new THREE.Color(0x8a8578).convertSRGBToLinear(),
			roughness: 0.98,
			metalness: 0,
		});
		const ballast = new THREE.InstancedMesh(ballastGeo, ballastMat, count);
		ballast.name = 'RailwayBallast';
		sleepers.name = 'RailwaySleepers';
		railL.name = 'RailwayTrackLeft';
		railR.name = 'RailwayTrackRight';

		const dummy = new THREE.Object3D();
		for (let i = 0; i < count; i += 1) {
			const s = samples[i];
			const yaw = Math.atan2(s.dirX, s.dirZ);
			const perpX = Math.cos(yaw);
			const perpZ = -Math.sin(yaw);
			const baseY = s.isBridge ? s.y + 0.35 : s.y + 0.25;

			dummy.position.set(s.x, baseY - 0.28, s.z);
			dummy.rotation.set(0, yaw, 0);
			dummy.scale.set(1, 1, 1);
			dummy.updateMatrix();
			ballast.setMatrixAt(i, dummy.matrix);

			dummy.position.set(s.x, baseY, s.z);
			dummy.rotation.set(0, yaw, 0);
			dummy.scale.set(1, 1, 1);
			dummy.updateMatrix();
			sleepers.setMatrixAt(i, dummy.matrix);

			dummy.position.set(s.x + perpX * 2.2, baseY + 0.35, s.z + perpZ * 2.2);
			dummy.updateMatrix();
			railL.setMatrixAt(i, dummy.matrix);

			dummy.position.set(s.x - perpX * 2.2, baseY + 0.35, s.z - perpZ * 2.2);
			dummy.updateMatrix();
			railR.setMatrixAt(i, dummy.matrix);
		}
		sleepers.instanceMatrix.needsUpdate = true;
		railL.instanceMatrix.needsUpdate = true;
		railR.instanceMatrix.needsUpdate = true;
		ballast.instanceMatrix.needsUpdate = true;
		sleepers.frustumCulled = false;
		railL.frustumCulled = false;
		railR.frustumCulled = false;
		ballast.frustumCulled = false;
		ballast.receiveShadow = true;

		this.ownedGeometries.push(sleeperGeo, railGeo, ballastGeo);
		this.ownedMaterials.push(sleeperMat, railMat, ballastMat);
		this.rootGroup.add(ballast, sleepers, railL, railR);
	}

	/* ---------------------------------------------- 5. Cannon.js Heightfield */
	private buildHeightfieldPhysics(grid: number[][]): void {
		// Positive offset guarantees zero Cannon.js 0.6.2 inverted bottom faceNormals[1] errors
		// across deep ocean seabed and alpine peaks (+420 m).
		let minGridH = 0;
		for (let zi = 0; zi <= GRID_RES; zi += 1) {
			for (let xi = 0; xi <= GRID_RES; xi += 1) {
				const h = grid[zi][xi];
				if (h < minGridH) minGridH = h;
			}
		}
		const HEIGHT_OFFSET = Math.max(50, Math.ceil(-minGridH) + 20);
		const elementSize = WORLD_SIZE / GRID_RES;
		const matrix: number[][] = [];
		for (let xi = 0; xi <= GRID_RES; xi += 1) {
			const column: number[] = [];
			for (let yi = 0; yi <= GRID_RES; yi += 1) {
				// Cannon.js Heightfield rotated -90° around X maps (xi, yi) -> worldZ = HALF - yi * elementSize
				const zi = GRID_RES - yi;
				column.push(grid[zi][xi] + HEIGHT_OFFSET);
			}
			matrix.push(column);
		}

		const hfShape = new CANNON.Heightfield(matrix, { elementSize, minValue: 0 });
		hfShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;

		const terrainBody = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('groundMat', 0.45),
		});
		terrainBody.addShape(hfShape);
		terrainBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
		terrainBody.position.set(-WORLD_HALF, -HEIGHT_OFFSET, WORLD_HALF);
		terrainBody.computeAABB();
		this.world.physicsWorld.addBody(terrainBody);
		this.ownedBodies.push(terrainBody);
	}

	/* --------------------------------------------------------- 6. Actor Spawn */
	private placeActors(loadingManager: LoadingManager): void {
		this.spawnAnchors.forEach((a) => this.world.graphicsWorld.remove(a));
		this.spawnAnchors = [];

		const sp = this.blueprint?.spawn ?? {
			player: [1650, 18.4, 1550] as [number, number, number],
			car: [1640, 17.8, 1562] as [number, number, number],
			helicopter: [1662, 18.0, 1560] as [number, number, number],
			lookAt: [-600, 45, -800] as [number, number, number],
		};

		const playerAnchor = new THREE.Object3D();
		playerAnchor.position.set(sp.player[0], sp.player[1], sp.player[2]);
		this.world.graphicsWorld.add(playerAnchor);
		this.spawnAnchors.push(playerAnchor);
		new CharacterSpawnPoint(playerAnchor).spawn(loadingManager, this.world);

		const carAnchor = new THREE.Object3D();
		carAnchor.position.set(sp.car[0], sp.car[1], sp.car[2]);
		carAnchor.rotation.set(0, -Math.PI * 0.25, 0);
		this.world.graphicsWorld.add(carAnchor);
		this.spawnAnchors.push(carAnchor);
		const carSpawn = new VehicleSpawnPoint(carAnchor);
		carSpawn.type = 'car';
		carSpawn.spawn(loadingManager, this.world);

		const heliAnchor = new THREE.Object3D();
		heliAnchor.position.set(sp.helicopter[0], sp.helicopter[1], sp.helicopter[2]);
		heliAnchor.rotation.set(0, -Math.PI * 0.72, 0);
		this.world.graphicsWorld.add(heliAnchor);
		this.spawnAnchors.push(heliAnchor);
		const heliSpawn = new VehicleSpawnPoint(heliAnchor);
		heliSpawn.type = 'heli';
		heliSpawn.spawn(loadingManager, this.world);

		if (this.world.cameraOperator) {
			const dx = sp.lookAt[0] - sp.player[0];
			const dz = sp.lookAt[2] - sp.player[2];
			this.world.cameraOperator.theta = (Math.atan2(dx, dz) * 180) / Math.PI;
			this.world.cameraOperator.phi = 14;
			this.world.cameraOperator.target.set(sp.player[0], sp.player[1] + 0.8, sp.player[2]);
		}
	}

	/* ------------------------------------------- 7. Export Blueprint JSON UI */
	private mountExportButton(): void {
		if (document.getElementById('cb-export-blueprint-btn')) return;
		const btn = document.createElement('button');
		btn.id = 'cb-export-blueprint-btn';
		btn.type = 'button';
		btn.textContent = 'تصدير المخطط JSON';
		btn.style.cssText =
			'position:fixed;left:12px;top:56px;z-index:25;' +
			'padding:6px 11px;border-radius:8px;border:1px solid rgba(245,158,11,0.55);' +
			'background:rgba(16,18,22,0.82);color:#fbbf24;' +
			'font-family:Cairo,sans-serif;font-size:11px;font-weight:700;' +
			'cursor:pointer;backdrop-filter:blur(6px);transition:opacity 0.2s;';
		btn.addEventListener('click', () => {
			exportCrayboxBlueprint();
		});
		document.body.appendChild(btn);
		this.exportButton = btn;
	}

	public getGroundHeight(x: number, z: number): number {
		return this.getHeightAt(x, z);
	}

	public isWaterAt(x: number, feetY: number, z: number): boolean {
		const seaLevel = this.world.waterLevel;
		if (feetY >= seaLevel - 0.35) return false;
		return this.getHeightAt(x, z) < seaLevel - 0.5;
	}

	public getSpawnPosition(): [number, number, number] | null {
		return this.blueprint?.spawn ? this.blueprint.spawn.player : null;
	}

	public dispose(): void {
		this.disposed = true;
		if ((window as any).getTerrainHeightAt) {
			delete (window as any).getTerrainHeightAt;
		}
		if (this.exportButton) {
			this.exportButton.remove();
			this.exportButton = null;
		}
		if (this.waterUpdater) {
			const idx = this.world.updatables.indexOf(this.waterUpdater);
			if (idx !== -1) this.world.updatables.splice(idx, 1);
			this.waterUpdater = null;
		}
		for (const body of this.ownedBodies) {
			try {
				if (typeof this.world.physicsWorld?.removeBody === 'function') {
					this.world.physicsWorld.removeBody(body);
				} else {
					this.world.physicsWorld?.remove(body);
				}
			} catch { /* safe cleanup */ }
		}
		this.ownedBodies = [];
		for (const anchor of this.spawnAnchors) {
			anchor.parent?.remove(anchor);
		}
		this.spawnAnchors = [];
		this.rootGroup.parent?.remove(this.rootGroup);
		for (const geo of this.ownedGeometries) {
			try { geo.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedGeometries = [];
		for (const mat of this.ownedMaterials) {
			try { mat.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedMaterials = [];
		for (const tex of this.ownedTextures) {
			try { tex.dispose(); } catch { /* safe cleanup */ }
		}
		this.ownedTextures = [];
		if (this.world.graphicsWorld) {
			this.world.graphicsWorld.fog = null;
		}
	}
}
