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

		const groundGeo = new THREE.PlaneBufferGeometry(SOUTHEAST_BOX_SIZE, SOUTHEAST_BOX_SIZE, 40, 40);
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
		this.prefabManager.onInstancesReady = () => this.spawnGrassField();

		// 5. Add distant subtle low-poly border tone via scene fog matching sky horizon
		if (!this.world.graphicsWorld.fog) {
			this.world.graphicsWorld.fog = new THREE.Fog(0xd8cfc2, isMobile ? 220 : 280, 920);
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
			this.world.sky.phi = 34;
			this.world.sky.theta = 132;
			if (this.world.params) {
				this.world.params.Sun_Elevation = 34;
				this.world.params.Sun_Rotation = 132;
			}
		}
	}

	/**
	* Deterministic 256 px grass grain: soft mottling only, no lines or grid, so it can
	* repeat across the map without visible tiling or moire.
	*/
	private createGrassTexture(isMobile: boolean): THREE.CanvasTexture {
		const size = 256;
		const canvas = document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			ctx.fillStyle = '#7d9b52';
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
				ctx.fillStyle = next() > 0.55 ? 'rgba(122,152,74,0.55)' : 'rgba(104,133,64,0.5)';
				ctx.beginPath();
				ctx.arc(x, y, r, 0, Math.PI * 2);
				ctx.fill();
			}
			for (let i = 0; i < 260; i += 1) {
				const x = next() * size;
				const y = next() * size;
				ctx.fillStyle = 'rgba(146,176,96,0.4)';
				ctx.fillRect(x, y, 1.4, 1.4);
			}
		}

		const texture = new THREE.CanvasTexture(canvas);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		texture.repeat.set(SOUTHEAST_BOX_SIZE / 16, SOUTHEAST_BOX_SIZE / 16);
		texture.anisotropy = isMobile ? 2 : 4;
		texture.minFilter = THREE.LinearMipMapLinearFilter;
		texture.generateMipmaps = true;
		texture.needsUpdate = true;
		return texture;
	}

	/**
	* Bakes a subtle deterministic green variation into the terrain vertices. The coarser
	* hash uses 250 m cells (the ChunkManager grid) so a chunk border never shows a seam.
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
		for (let i = 0; i < position.count; i += 1) {
			const x = position.getX(i);
			const z = position.getZ(i);
			const coarse = hash(Math.floor((x + 500) / chunkCell), Math.floor((z + 500) / chunkCell), 7);
			const fine = hash(Math.floor((x + 500) / fineCell), Math.floor((z + 500) / fineCell), 23);
			const t = 0.5 + (coarse - 0.5) * 0.55 + (fine - 0.5) * 0.35;
			// blend between a deep and a sunlit grass green
			colors[i * 3] = 0.36 + t * 0.14;
			colors[i * 3 + 1] = 0.48 + t * 0.17;
			colors[i * 3 + 2] = 0.22 + t * 0.10;
		}
		geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	}

	private spawnGrassField(): void {
		if (this.grassField) return;
		this.grassField = new GrassField(this.world);
	}

	private addHelipad(x: number, z: number): void {
		const ringGeo = new THREE.RingBufferGeometry(4.2, 4.7, 32);
		ringGeo.rotateX(-Math.PI / 2);
		const padMat = new THREE.MeshBasicMaterial({
			color: 0xf4f4f5,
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
			color: 0xf59e0b,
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

		// Player spawn on the avenue, framed looking south down the block
		const playerAnchor = new THREE.Object3D();
		playerAnchor.position.set(0, 1.2, -20);
		playerAnchor.rotation.set(0, 0, 0);
		this.world.graphicsWorld.add(playerAnchor);
		this.spawnAnchors.push(playerAnchor);
		new CharacterSpawnPoint(playerAnchor).spawn(loadingManager, this.world);

		// 1 Car nearby for driving test
		const carAnchor = new THREE.Object3D();
		carAnchor.position.set(-5, 0, -30);
		carAnchor.rotation.set(0, Math.PI * 0.5, 0);
		this.world.graphicsWorld.add(carAnchor);
		this.spawnAnchors.push(carAnchor);
		const carSpawn = new VehicleSpawnPoint(carAnchor);
		carSpawn.type = 'car';
		carSpawn.spawn(loadingManager, this.world);

		// 1 Helicopter on the helipad nearby for flight test
		const heliAnchor = new THREE.Object3D();
		heliAnchor.position.set(0, 0.8, -228);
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
			this.world.cameraOperator.target.set(0, 1.2, -20);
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
