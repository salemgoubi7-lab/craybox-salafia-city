import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../../world/World';
import { LoadingManager } from '../../core/LoadingManager';
import { CharacterSpawnPoint } from '../../world/CharacterSpawnPoint';
import { VehicleSpawnPoint } from '../../world/VehicleSpawnPoint';
import { CollisionGroups } from '../../enums/CollisionGroups';
import { getSharedCannonMaterial } from '../../physics/SharedPhysicsMaterials';
import { PrefabManager } from '../../world/prefabs/PrefabManager';
import { GrassField } from '../../world/GrassField';

export const SOUTHEAST_BOX_SIZE = 1000;
export const SOUTHEAST_BOX_HALF = SOUTHEAST_BOX_SIZE / 2;

export class SoutheastBoxMap {
	private world: World;
	private rootGroup: THREE.Group = new THREE.Group();
	private groundBody: CANNON.Body | null = null;
	private spawnAnchors: THREE.Object3D[] = [];
	private ownedGeometries: THREE.BufferGeometry[] = [];
	private ownedMaterials: THREE.Material[] = [];
	private ownedTextures: THREE.Texture[] = [];
	private prefabManager: PrefabManager | null = null;
	private grassField: GrassField | null = null;

	constructor(world: World) {
		this.world = world;
		this.rootGroup.name = 'SoutheastBoxMap';
	}

	public build(): void {
		const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

		// 1. One unified grass terrain covering the whole 1000x1000 district. The vertex
		//    grid is aligned to the 250 m ChunkManager cells so the deterministic tint
		//    reads the same on both sides of every chunk border; a 256 px noise texture
		//    (mipmapped + anisotropic) supplies the fine grain without moire.
		const grassTex = this.createGrassTexture(isMobile);
		this.ownedTextures.push(grassTex);

		const groundGeo = new THREE.PlaneBufferGeometry(SOUTHEAST_BOX_SIZE, SOUTHEAST_BOX_SIZE, 56, 56);
		groundGeo.rotateX(-Math.PI / 2);
		this.paintGrassTint(groundGeo);
		const groundMat = new THREE.MeshLambertMaterial({
			map: grassTex,
			vertexColors: THREE.VertexColors,
			side: THREE.FrontSide,
		});
		const groundMesh = new THREE.Mesh(groundGeo, groundMat);
		groundMesh.name = 'SoutheastBoxGround';
		groundMesh.receiveShadow = true;
		groundMesh.castShadow = false;
		groundMesh.position.set(0, 0, 0);

		if (this.world.sky?.csm) {
			this.world.sky.csm.setupMaterial(groundMat);
		}

		this.ownedGeometries.push(groundGeo);
		this.ownedMaterials.push(groundMat);
		this.rootGroup.add(groundMesh);

		// 3. Subtle center spawn apron + helipad landing circle (minimal draw calls & triangles)
		this.addHelipad(9, 11);
		this.addSpawnMarker(0, 0);

		// 4. Register 4x4 spatial chunk tiles (250x250 each) covering -500..500 so ChunkManager streams cleanly
		const curbMat = new THREE.MeshPhongMaterial({
			color: 0x52565c,
			shininess: 10,
			side: THREE.FrontSide,
		});
		this.ownedMaterials.push(curbMat);
		if (this.world.sky?.csm) {
			this.world.sky.csm.setupMaterial(curbMat);
		}

		const chunkEdgeGeo = new THREE.BoxBufferGeometry(250, 0.04, 0.6);
		this.ownedGeometries.push(chunkEdgeGeo);

		const chunkSize = this.world.chunkManager?.chunkSize ?? 250;
		for (let cx = -2; cx <= 1; cx++) {
			for (let cz = -2; cz <= 1; cz++) {
				const centerX = (cx + 0.5) * chunkSize;
				const centerZ = (cz + 0.5) * chunkSize;
				const tileGroup = new THREE.Group();
				tileGroup.name = `SBChunk_${cx}_${cz}`;

				// Perimeter curb along map outer boundary edges
				if (cz === -2) {
					const curb = new THREE.Mesh(chunkEdgeGeo, curbMat);
					curb.position.set(centerX, 0.35, -SOUTHEAST_BOX_HALF);
					curb.scale.set(1, 18, 2);
					tileGroup.add(curb);
				}
				if (cz === 1) {
					const curb = new THREE.Mesh(chunkEdgeGeo, curbMat);
					curb.position.set(centerX, 0.35, SOUTHEAST_BOX_HALF);
					curb.scale.set(1, 18, 2);
					tileGroup.add(curb);
				}
				if (cx === -2) {
					const curb = new THREE.Mesh(chunkEdgeGeo, curbMat);
					curb.position.set(-SOUTHEAST_BOX_HALF, 0.35, centerZ);
					curb.rotation.y = Math.PI / 2;
					curb.scale.set(1, 18, 2);
					tileGroup.add(curb);
				}
				if (cx === 1) {
					const curb = new THREE.Mesh(chunkEdgeGeo, curbMat);
					curb.position.set(SOUTHEAST_BOX_HALF, 0.35, centerZ);
					curb.rotation.y = Math.PI / 2;
					curb.scale.set(1, 18, 2);
					tileGroup.add(curb);
				}

				this.rootGroup.add(tileGroup);
				const isOuterBoundary = cx === -2 || cx === 1 || cz === -2 || cz === 1;
				this.world.chunkManager?.registerChunk(centerX, centerZ, tileGroup, [], isOuterBoundary);
			}
		}

		// 4b. Deterministic .glb prefab district (roads, houses, garage, street props).
		//     Loading is async and tracked by the LoadingManager, so the loading
		//     screen stays up until every prefab instance is in place.
		this.prefabManager = new PrefabManager(this.world);
		this.world.prefabManager = this.prefabManager;
		this.prefabManager.onInstancesReady = () => {
			this.spawnGrassField();
			this.spawnYardDirt();
		};

		// 5. Add distant subtle low-poly border tone via scene fog matching sky horizon
		// Horizon-matched fog (#DCE8F0): the terrain edge and the background hills dissolve
		// into the sky instead of ending on a hard line.
		if (!this.world.graphicsWorld.fog) {
			// sRGB output: linearise the authored horizon colour so the fogged edge still meets the sky
			const fog = new THREE.Fog(0xdce8f0, 150, 600);
			fog.color.convertSRGBToLinear();
			this.world.graphicsWorld.fog = fog;
		}

		// 6. Add visual root group to scene
		this.world.graphicsWorld.add(this.rootGroup);

		// 7. Infinite Cannon.js physics plane at y = 0. Analytic plane contacts are
		//    cheaper than a 1000x1000 box slab and cannot be missed by raycasts.
		const floorBody = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('groundMat', 0.4),
		});
		const floorShape = new CANNON.Plane();
		floorShape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
		floorBody.addShape(floorShape);
		floorBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
		floorBody.position.set(0, 0, 0);
		floorBody.computeAABB();
		this.groundBody = floorBody;
		this.world.physicsWorld.addBody(floorBody);

		// Warm golden-hour sun angle inspired by Los Santos coast
		if (this.world.sky) {
			this.world.sky.phi = 45;
			this.world.sky.theta = 132;
			if (this.world.params) {
				this.world.params.Sun_Elevation = 45;
				this.world.params.Sun_Rotation = 132;
			}
		}
	}

	/**
	* Deterministic 256 px neutral grain. The green itself lives in the vertex colours, so one
	* texture can carry grass, dirt and edge zoning without a second map.
	*/
	private createGrassTexture(isMobile: boolean): THREE.CanvasTexture {
		const size = 256;
		const canvas = document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, size, size);

			// deterministic mottling (integer hash, no Math.random)
			let seed = 0x9e3779b9;
			const next = (): number => {
				seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
				return (seed >>> 8) / 16777216;
			};
			for (let i = 0; i < 2600; i += 1) {
				const x = next() * size;
				const y = next() * size;
				const r = 0.6 + next() * 2.4;
				ctx.fillStyle = next() > 0.55 ? 'rgba(232,238,226,0.55)' : 'rgba(196,206,186,0.5)';
				ctx.beginPath();
				ctx.arc(x, y, r, 0, Math.PI * 2);
				ctx.fill();
			}
			for (let i = 0; i < 260; i += 1) {
				const x = next() * size;
				const y = next() * size;
				ctx.fillStyle = 'rgba(255,255,255,0.4)';
				ctx.fillRect(x, y, 1.4, 1.4);
			}
		}

		const texture = new THREE.CanvasTexture(canvas);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		texture.repeat.set(SOUTHEAST_BOX_SIZE / 16, SOUTHEAST_BOX_SIZE / 16);
		texture.anisotropy = 4;
		texture.minFilter = THREE.LinearMipMapLinearFilter;
		texture.generateMipmaps = true;
		texture.needsUpdate = true;
		return texture;
	}

	/**
	* Bakes the deterministic grass zoning into the terrain vertices: #7BA55C base swinging
	* between #6B9550 and #8FB86A, plus a dirt (#C4B08A) skirt along the map perimeter. The
	* coarse hash uses 250 m cells (the ChunkManager grid) so a chunk border never seams.
	*/
	private paintGrassTint(geometry: THREE.BufferGeometry): void {
		const position = geometry.getAttribute('position');
		const colors = new Float32Array(position.count * 3);
		const hash = (x: number, z: number, salt: number): number => {
			let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(salt, 2246822519)) | 0;
			h = Math.imul(h ^ (h >>> 13), 1274126177);
			return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
		};
		const chunkCell = 250;
		const fineCell = 31.25;
		// same partial gamma as the prefab palette so grass and asphalt read as authored
		const gamma = (hex: number): number => Math.pow(hex / 255, 2.2);
		const dark = [gamma(0x6b), gamma(0x95), gamma(0x50)];
		const light = [gamma(0x8f), gamma(0xb8), gamma(0x6a)];
		const dirt = [gamma(0xc4), gamma(0xb0), gamma(0x8a)];
		const grainComp = 1 / 0.93; // the grain texture averages ~0.93 grey
		const smooth = (a: number, b: number, v: number): number => {
			const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
			return t * t * (3 - 2 * t);
		};
		for (let i = 0; i < position.count; i += 1) {
			const x = position.getX(i);
			const z = position.getZ(i);
			const coarse = hash(Math.floor((x + 500) / chunkCell), Math.floor((z + 500) / chunkCell), 7);
			const fine = hash(Math.floor((x + 500) / fineCell), Math.floor((z + 500) / fineCell), 23);
			const t = Math.min(1, Math.max(0, 0.5 + (coarse - 0.5) * 0.55 + (fine - 0.5) * 0.35));
			// dirt skirt: only the outer band of the 1000 m plate, wobbled by the fine hash
			const edge = Math.max(Math.abs(x), Math.abs(z)) + (fine - 0.5) * 60;
			const dirtT = smooth(415, 480, edge);
			for (let c = 0; c < 3; c += 1) {
				const grass = dark[c] + (light[c] - dark[c]) * t;
				colors[i * 3 + c] = (grass + (dirt[c] - grass) * dirtT) * grainComp;
			}
		}
		geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	}

	/**
	* Dirt beds under every house. One merged, vertex-coloured mesh (single draw call) built
	* from the layout plus the manifest collider extents, so a pad always matches its house.
	*/
	private spawnYardDirt(): void {
		const layout = this.prefabManager?.getLayout();
		const manifest = this.prefabManager?.getManifest();
		if (!layout || !manifest) return;

		const footprints = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();
		for (const def of manifest.prefabs) {
			let minX = Infinity;
			let maxX = -Infinity;
			let minZ = Infinity;
			let maxZ = -Infinity;
			for (const collider of def.colliders) {
				minX = Math.min(minX, collider.offset[0] - collider.size[0] / 2);
				maxX = Math.max(maxX, collider.offset[0] + collider.size[0] / 2);
				minZ = Math.min(minZ, collider.offset[2] - collider.size[2] / 2);
				maxZ = Math.max(maxZ, collider.offset[2] + collider.size[2] / 2);
			}
			if (Number.isFinite(minX)) footprints.set(def.id, { minX, maxX, minZ, maxZ });
		}

		const positions: number[] = [];
		const colors: number[] = [];
		const indices: number[] = [];
		const margin = 2.2;
		const y = 0.012;
		const shade = (x: number, z: number, salt: number): number => {
			let h = (Math.imul(Math.round(x * 10) | 0, 374761393) + Math.imul(Math.round(z * 10) | 0, 668265263) + Math.imul(salt, 2246822519)) | 0;
			h = Math.imul(h ^ (h >>> 13), 1274126177);
			return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
		};

		for (const instance of layout.instances) {
			if (instance.category !== 'house') continue;
			const foot = footprints.get(instance.prefab);
			if (!foot) continue;
			const scale = instance.scale ?? 1;
			const rad = (instance.rotationY * Math.PI) / 180;
			const cos = Math.cos(rad);
			const sin = Math.sin(rad);
			const x0 = foot.minX * scale - margin;
			const x1 = foot.maxX * scale + margin;
			const z0 = foot.minZ * scale - margin;
			const z1 = foot.maxZ * scale + margin;
			const base = positions.length / 3;
			const corners: [number, number][] = [
				[x0, z0],
				[x1, z0],
				[x1, z1],
				[x0, z1],
			];
			for (const [lx, lz] of corners) {
				const wx = instance.position[0] + lx * cos + lz * sin;
				const wz = instance.position[2] - lx * sin + lz * cos;
				positions.push(wx, y, wz);
				const v = 0.86 + shade(wx, wz, 41) * 0.2;
				colors.push(Math.pow(0xc4 / 255, 2.2) * v, Math.pow(0xb0 / 255, 2.2) * v, Math.pow(0x8a / 255, 2.2) * v);
			}
			indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
		}
		if (positions.length === 0) return;

		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
		geometry.setIndex(indices);
		const normals = new Float32Array(positions.length);
		for (let i = 0; i < normals.length; i += 3) normals[i + 1] = 1;
		geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
		geometry.computeBoundingSphere();

		const material = new THREE.MeshLambertMaterial({ vertexColors: THREE.VertexColors, side: THREE.FrontSide });
		if (this.world.sky?.csm) this.world.sky.csm.setupMaterial(material);
		const mesh = new THREE.Mesh(geometry, material);
		mesh.name = 'YardDirt';
		mesh.receiveShadow = true;
		mesh.castShadow = false;
		this.ownedGeometries.push(geometry);
		this.ownedMaterials.push(material);
		this.rootGroup.add(mesh);
	}

	private spawnGrassField(): void {
		if (this.grassField) return;
		this.grassField = new GrassField(this.world);
	}

	private addHelipad(x: number, z: number): void {
		const ringGeo = new THREE.RingBufferGeometry(4.2, 4.7, 32);
		ringGeo.rotateX(-Math.PI / 2);
		const padMat = new THREE.MeshBasicMaterial({
			color: new THREE.Color(0xf4f4f5).convertSRGBToLinear(),
			transparent: true,
			opacity: 0.72,
			side: THREE.FrontSide,
		});
		const ring = new THREE.Mesh(ringGeo, padMat);
		ring.position.set(x, 0.035, z);
		this.rootGroup.add(ring);

		const barVGeo = new THREE.PlaneBufferGeometry(0.55, 4.2);
		barVGeo.rotateX(-Math.PI / 2);
		const barHGeo = new THREE.PlaneBufferGeometry(2.6, 0.55);
		barHGeo.rotateX(-Math.PI / 2);

		const hLeft = new THREE.Mesh(barVGeo, padMat);
		hLeft.position.set(x - 1.25, 0.036, z);
		const hRight = new THREE.Mesh(barVGeo, padMat);
		hRight.position.set(x + 1.25, 0.036, z);
		const hMid = new THREE.Mesh(barHGeo, padMat);
		hMid.position.set(x, 0.036, z);

		this.rootGroup.add(hLeft, hRight, hMid);
		this.ownedGeometries.push(ringGeo, barVGeo, barHGeo);
		this.ownedMaterials.push(padMat);
	}

	private addSpawnMarker(x: number, z: number): void {
		const ringGeo = new THREE.RingBufferGeometry(1.15, 1.32, 24);
		ringGeo.rotateX(-Math.PI / 2);
		const markerMat = new THREE.MeshBasicMaterial({
			color: new THREE.Color(0xf59e0b).convertSRGBToLinear(),
			transparent: true,
			opacity: 0.65,
			side: THREE.FrontSide,
		});
		const ring = new THREE.Mesh(ringGeo, markerMat);
		ring.position.set(x, 0.035, z);
		this.rootGroup.add(ring);
		this.ownedGeometries.push(ringGeo);
		this.ownedMaterials.push(markerMat);
	}

	public spawnEntities(loadingManager: LoadingManager): void {
		this.spawnAnchors.forEach((a) => this.world.graphicsWorld.remove(a));
		this.spawnAnchors = [];

		// Preserved anchors (see layout.preservedAnchors): player on the avenue centre line,
		// car beside the spawn apron and the helicopter on its helipad.
		const playerAnchor = new THREE.Object3D();
		playerAnchor.position.set(0, 1.2, 0);
		playerAnchor.rotation.set(0, 0, 0);
		this.world.graphicsWorld.add(playerAnchor);
		this.spawnAnchors.push(playerAnchor);
		new CharacterSpawnPoint(playerAnchor).spawn(loadingManager, this.world);

		// 1 Car nearby for driving test
		const carAnchor = new THREE.Object3D();
		carAnchor.position.set(-4.5, 0.5, 8.5);
		carAnchor.rotation.set(0, Math.PI * 0.5, 0);
		this.world.graphicsWorld.add(carAnchor);
		this.spawnAnchors.push(carAnchor);
		const carSpawn = new VehicleSpawnPoint(carAnchor);
		carSpawn.type = 'car';
		carSpawn.spawn(loadingManager, this.world);

		// 1 Helicopter on the helipad nearby for flight test
		const heliAnchor = new THREE.Object3D();
		heliAnchor.position.set(9, 0.8, 11);
		heliAnchor.rotation.set(0, 0, 0);
		this.world.graphicsWorld.add(heliAnchor);
		this.spawnAnchors.push(heliAnchor);
		const heliSpawn = new VehicleSpawnPoint(heliAnchor);
		heliSpawn.type = 'heli';
		heliSpawn.spawn(loadingManager, this.world);

		// Prefabs load in parallel with player/vehicles and gate the loading screen.
		this.prefabManager?.load(loadingManager);

		// Frame the player against the avenue, houses and overpass
		if (this.world.cameraOperator) {
			this.world.cameraOperator.theta = 0;
			this.world.cameraOperator.phi = 12;
			this.world.cameraOperator.target.set(0, 1.2, 0);
		}

		// Sync spatial chunk streaming immediately
		this.world.chunkManager?.refreshZones(true);
	}

	public dispose(): void {
		if (this.grassField) {
			this.grassField.dispose();
			this.grassField = null;
		}

		if (this.prefabManager) {
			this.prefabManager.dispose();
			this.prefabManager = null;
			this.world.prefabManager = null;
		}

		if (this.groundBody && this.world.physicsWorld) {
			try {
				if (typeof this.world.physicsWorld.removeBody === 'function') {
					this.world.physicsWorld.removeBody(this.groundBody);
				} else {
					this.world.physicsWorld.remove(this.groundBody);
				}
			} catch {
				// Already removed
			}
			this.groundBody = null;
		}

		for (const anchor of this.spawnAnchors) {
			anchor.parent?.remove(anchor);
		}
		this.spawnAnchors = [];

		this.rootGroup.parent?.remove(this.rootGroup);

		for (const geo of this.ownedGeometries) {
			try {
				geo.dispose();
			} catch {
				// Safe cleanup
			}
		}
		this.ownedGeometries = [];

		for (const mat of this.ownedMaterials) {
			try {
				mat.dispose();
			} catch {
				// Safe cleanup
			}
		}
		this.ownedMaterials = [];

		for (const tex of this.ownedTextures) {
			try {
				tex.dispose();
			} catch {
				// Safe cleanup
			}
		}
		this.ownedTextures = [];

		if (this.world.graphicsWorld) {
			this.world.graphicsWorld.fog = null;
		}
	}
}
