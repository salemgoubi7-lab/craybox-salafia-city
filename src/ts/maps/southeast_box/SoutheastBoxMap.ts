import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../../world/World';
import { LoadingManager } from '../../core/LoadingManager';
import { CharacterSpawnPoint } from '../../world/CharacterSpawnPoint';
import { VehicleSpawnPoint } from '../../world/VehicleSpawnPoint';
import { CollisionGroups } from '../../enums/CollisionGroups';
import { getSharedCannonMaterial } from '../../physics/SharedPhysicsMaterials';
import { PrefabManager } from '../../world/prefabs/PrefabManager';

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

	constructor(world: World) {
		this.world = world;
		this.rootGroup.name = 'SoutheastBoxMap';
	}

	public build(): void {
		const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

		// 1. Clean flat 1000x1000 low-poly ground surface with crisp procedural grid texture
		const gridTex = this.createGridTexture(isMobile);
		this.ownedTextures.push(gridTex);

		const groundGeo = new THREE.PlaneBufferGeometry(SOUTHEAST_BOX_SIZE, SOUTHEAST_BOX_SIZE, 1, 1);
		groundGeo.rotateX(-Math.PI / 2);
		const groundMat = new THREE.MeshPhongMaterial({
			map: gridTex,
			color: 0xc2bdb2,
			specular: 0x0a0a0a,
			shininess: 4,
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
		const chunkMarkerGeo = new THREE.BoxBufferGeometry(4, 0.08, 4);
		this.ownedGeometries.push(chunkEdgeGeo, chunkMarkerGeo);

		const chunkSize = this.world.chunkManager?.chunkSize ?? 250;
		for (let cx = -2; cx <= 1; cx++) {
			for (let cz = -2; cz <= 1; cz++) {
				const centerX = (cx + 0.5) * chunkSize;
				const centerZ = (cz + 0.5) * chunkSize;
				const tileGroup = new THREE.Group();
				tileGroup.name = `SBChunk_${cx}_${cz}`;

				// Subtle corner bollard/marker showing spatial chunk coordinates
				const marker = new THREE.Mesh(chunkMarkerGeo, curbMat);
				marker.position.set(centerX, 0.04, centerZ);
				marker.receiveShadow = true;
				tileGroup.add(marker);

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

	private createGridTexture(isMobile: boolean): THREE.CanvasTexture {
		const size = 256;
		const canvas = document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d');
		if (ctx) {
			// Warm muted architectural concrete base (inspired by Los Santos sunlit sandbox grid)
			ctx.fillStyle = '#8b867b';
			ctx.fillRect(0, 0, size, size);

			// Subtle inner concrete quadrant lines (2.5m sub-grid)
			ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo(size / 2, 0);
			ctx.lineTo(size / 2, size);
			ctx.moveTo(0, size / 2);
			ctx.lineTo(size, size / 2);
			ctx.stroke();

			// Crisp major border lines (5m tile edge)
			ctx.strokeStyle = 'rgba(30, 33, 39, 0.55)';
			ctx.lineWidth = 4;
			ctx.strokeRect(0, 0, size, size);
		}

		const texture = new THREE.CanvasTexture(canvas);
		texture.wrapS = THREE.RepeatWrapping;
		texture.wrapT = THREE.RepeatWrapping;
		// 1000 / 5 = 200 crisp 5-unit squares in each direction
		texture.repeat.set(200, 200);
		texture.anisotropy = isMobile ? 1 : 4;
		texture.needsUpdate = true;
		return texture;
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
