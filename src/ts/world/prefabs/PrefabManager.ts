import * as THREE from 'three';
import * as CANNON from 'cannon';
import { World } from '../World';
import { LoadingManager } from '../../core/LoadingManager';
import { getSharedCannonMaterial } from '../../physics/SharedPhysicsMaterials';
import { LayoutInstance, PrefabDef, PrefabManifest, SoutheastLayout } from './PrefabTypes';
import { GarageController } from './GarageController';
import { DoorController } from './DoorController';
import { Interactable, ZoneInteractable } from './Interactable';
import { getChunkCoord, getChunkKey } from '../ChunkManager';

export const PREFAB_MANIFEST_PATH = 'assets/prefabs/prefabs_manifest.json';
export const SOUTHEAST_LAYOUT_PATH = 'maps/southeast_layout.json';

interface PrefabTemplate {
	def: PrefabDef;
	scene: THREE.Object3D;
}

export interface PrefabStats {
	prefabs: number;
	loadedPrefabs: number;
	instances: number;
	instancedMeshes: number;
	groups: number;
	bodies: number;
	garages: number;
	triangles: number;
	prefabBytes: number;
}

/**
 * STEP 4 — loads the deterministic JSON layout, instantiates every .glb prefab
 * exactly once per file (shared geometry + one shared material), batches props
 * into InstancedMesh, registers compound box colliders with the existing
 * ChunkManager (250x250) and hands garages to GarageController.
 */
export class PrefabManager {
	public readonly garages: GarageController[] = [];
	public readonly doors: DoorController[] = [];
	/** Everything the contextual prompt can target: garages, swing doors, fixed zones. */
	public readonly interactables: Interactable[] = [];
	public readonly root: THREE.Group = new THREE.Group();

	private world: World;
	private manifest: PrefabManifest | null = null;
	private layout: SoutheastLayout | null = null;
	private templates: Map<string, PrefabTemplate> = new Map();
	private groups: THREE.Group[] = [];
	private instancedMeshes: THREE.InstancedMesh[] = [];
	private bodies: CANNON.Body[] = [];
	private triangles = 0;
	private disposed = false;
	/** `spawnEntities()` runs again on every restart; these keep the district single-build. */
	private loading = false;
	private instantiated = false;
	private material: THREE.MeshStandardMaterial;
	private instancedMaterial: THREE.MeshStandardMaterial;
	/** One shared transparent glass for every window pane and storefront in the district. */
	private glassMaterial: THREE.MeshStandardMaterial;
	/** Fired once every layout instance and collider is in the world. */
	public onInstancesReady?: () => void;

	constructor(world: World) {
		this.world = world;
		this.root.name = 'SoutheastPrefabs';
		// One material for the entire district; vertex colours carry the palette.
		this.material = new THREE.MeshStandardMaterial({
			name: 'cb_lowpoly',
			vertexColors: true as any,
			metalness: 0.0,
			roughness: 0.92,
			side: THREE.FrontSide,
		});
		// three r113 keeps one compiled program per material and returns early when the
		// shaderID matches, so a material first compiled for a regular Mesh never gets
		// USE_INSTANCING. Instanced batches therefore own a private clone.
		this.instancedMaterial = this.material.clone() as THREE.MeshStandardMaterial;
		this.instancedMaterial.name = 'cb_lowpoly_instanced';
		// Panes and storefront glazing share one transparent material. It stays out of the
		// shadow map so glass never darkens the interior it is meant to light.
		this.glassMaterial = new THREE.MeshStandardMaterial({
			name: 'cb_glass',
			color: 0x88bbdd,
			transparent: true,
			opacity: 0.35,
			roughness: 0.1,
			metalness: 0.0,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		this.glassMaterial.renderOrder = 2;
		// CSM only rewrites materials it owns; without this the cascade lights sum and the
		// whole district renders ~2x too bright.
		if (world.sky && world.sky.csm) {
			world.sky.csm.setupMaterial(this.material);
			world.sky.csm.setupMaterial(this.instancedMaterial);
		}
	}

	public load(loadingManager: LoadingManager): void {
		const tracker = loadingManager.addLoadingEntry('prefabs:southeast');
		// Restarting the scenario re-runs spawnEntities(), which calls load() again on this same
		// manager. The district, its bodies, doors and garages are already in the world, so a
		// second pass would stack a duplicate copy on top of everything.
		if (this.disposed || this.loading || this.instantiated) {
			loadingManager.doneLoading(tracker);
			return;
		}
		this.loading = true;
		Promise.all([this.fetchJson<PrefabManifest>(PREFAB_MANIFEST_PATH), this.fetchJson<SoutheastLayout>(SOUTHEAST_LAYOUT_PATH)])
			.then(([manifest, layout]) => {
				if (this.disposed) return;
				this.manifest = manifest;
				this.layout = layout;
				this.loadPrefabs(loadingManager, tracker);
			})
			.catch((error) => {
				console.error('[PrefabManager] failed to load layout/manifest', error);
				loadingManager.doneLoading(tracker);
			});
	}

	public getStats(): PrefabStats {
		return {
			prefabs: this.manifest?.prefabs.length ?? 0,
			loadedPrefabs: this.templates.size,
			instances: this.layout?.instances.length ?? 0,
			instancedMeshes: this.instancedMeshes.length,
			groups: this.groups.length,
			bodies: this.bodies.length,
			garages: this.garages.length,
			triangles: this.triangles,
			prefabBytes: this.manifest?.totals.bytes ?? 0,
		};
	}

	public getManifest(): PrefabManifest | null {
		return this.manifest;
	}

	public getLayout(): SoutheastLayout | null {
		return this.layout;
	}

	/* ------------------------------------------------------------------ load */

	private async fetchJson<T>(relativePath: string): Promise<T> {
		const url = new URL(relativePath, document.baseURI).href;
		const response = await fetch(url);
		if (!response.ok) throw new Error(`${response.status} ${url}`);
		return (await response.json()) as T;
	}

	private loadPrefabs(loadingManager: LoadingManager, tracker: any): void {
		const used = new Set((this.layout?.instances ?? []).map((i) => i.prefab));
		const defs = (this.manifest?.prefabs ?? []).filter((p) => used.has(p.id));
		if (defs.length === 0) {
			loadingManager.doneLoading(tracker);
			return;
		}

		let pending = defs.length;
		const finish = () => {
			pending -= 1;
			if (pending > 0) return;
			if (!this.disposed) this.instantiateAll();
			loadingManager.doneLoading(tracker);
		};

		for (const def of defs) {
			loadingManager.loadGLTF(`assets/prefabs/${def.file}`, (gltf: any) => {
				if (this.disposed) return finish();
				const scene = gltf.scene as THREE.Object3D;
				scene.traverse((child: any) => {
					if (child.isMesh) {
						// GlassPanes nodes take the shared transparent material, everything else
						// stays on the single vertex-coloured district material.
						const isGlass = child.name.startsWith('Glass');
						child.material = isGlass ? this.glassMaterial : this.material;
						child.castShadow = false;
						child.receiveShadow = !isGlass;
					}
				});
				this.templates.set(def.id, { def, scene });
				finish();
			});
		}
	}

	/* ------------------------------------------------------------- instantiate */

	private instantiateAll(): void {
		const layout = this.layout;
		if (!layout) return;
		this.instantiated = true;

		const instancedBuckets = new Map<string, LayoutInstance[]>();
		for (const instance of layout.instances) {
			if (instance.instanced) {
				const bucket = instancedBuckets.get(instance.prefab) ?? [];
				bucket.push(instance);
				instancedBuckets.set(instance.prefab, bucket);
				continue;
			}
			this.spawnInstance(instance);
		}

		for (const [prefabId, instances] of instancedBuckets) {
			this.spawnInstanced(prefabId, instances);
		}

		if (this.root.children.length > 0) {
			this.world.graphicsWorld.add(this.root);
		}

		if (this.onInstancesReady) this.onInstancesReady();

		// Attach the freshly created static bodies to the chunks the player is in.
		this.world.chunkManager?.refreshZones(true);
	}

	private spawnInstance(instance: LayoutInstance): void {
		const template = this.templates.get(instance.prefab);
		if (!template) return;
		const { def } = template;

		const object = template.scene.clone(true);
		object.name = instance.id;
		object.position.set(instance.position[0], instance.position[1], instance.position[2]);
		object.rotation.y = (instance.rotationY * Math.PI) / 180;
		const scale = instance.scale ?? 1;
		object.scale.setScalar(scale);

		const group = new THREE.Group();
		group.name = `prefab_${instance.id}`;
		group.add(object);

		const castShadow = instance.shadow === true || def.category === 'house' || def.category === 'garage';
		object.traverse((child: any) => {
			if (!child.isMesh) return;
			child.castShadow = castShadow;
			child.receiveShadow = true;
			if (child.geometry) {
				const index = child.geometry.getIndex();
				const position = child.geometry.getAttribute('position');
				if (position) this.triangles += (index ? index.count : position.count) / 3;
			}
		});

		this.world.graphicsWorld.add(group);
		this.groups.push(group);

		const bodies: CANNON.Body[] = [];
		const body = this.createBody(instance, def.colliders);
		if (body) bodies.push(body);

		this.registerWithChunk(instance, group, bodies);
		this.spawnGarage(instance, def, object);
		this.spawnDoors(instance, def, object);
		this.spawnInteractZone(instance);
	}

	/**
	 * Builds InstancedMesh batches per prefab node, bucketed by the 250x250 chunk that
	 * owns each instance so prop visibility and prop colliders stream together.
	 */
	private spawnInstanced(prefabId: string, instances: LayoutInstance[]): void {
		const template = this.templates.get(prefabId);
		if (!template) return;
		const { def, scene } = template;

		const meshes: THREE.Mesh[] = [];
		scene.traverse((child: any) => {
			if (child.isMesh && child.geometry) meshes.push(child);
		});
		if (meshes.length === 0) return;

		const chunkSize = this.world.chunkManager?.chunkSize ?? 250;
		const buckets = new Map<string, { x: number; z: number; instances: LayoutInstance[] }>();
		for (const instance of instances) {
			const { cx, cz } = getChunkCoord(instance.position[0], instance.position[2], chunkSize);
			const key = getChunkKey(cx, cz);
			let bucket = buckets.get(key);
			if (!bucket) {
				bucket = { x: (cx + 0.5) * chunkSize, z: (cz + 0.5) * chunkSize, instances: [] };
				buckets.set(key, bucket);
			}
			bucket.instances.push(instance);
		}

		const matrix = new THREE.Matrix4();
		const quaternion = new THREE.Quaternion();
		const position = new THREE.Vector3();
		const scaleVec = new THREE.Vector3();
		const up = new THREE.Vector3(0, 1, 0);
		const chunkManager = this.world.chunkManager;

		for (const bucket of buckets.values()) {
			const bodies: CANNON.Body[] = [];
			if (def.colliders.length > 0) {
				for (const instance of bucket.instances) {
					const body = this.createBody(instance, def.colliders);
					if (body) bodies.push(body);
				}
			}

			const batchMeshes: THREE.InstancedMesh[] = [];
			for (const mesh of meshes) {
				const batchGeometry = this.createBatchGeometry(mesh.geometry as THREE.BufferGeometry, bucket.instances);
				const instancedMesh = new THREE.InstancedMesh(batchGeometry, this.instancedMaterial, bucket.instances.length);
				instancedMesh.name = `instanced_${prefabId}_${mesh.name}`;
				instancedMesh.castShadow = false;
				instancedMesh.receiveShadow = true;
				instancedMesh.frustumCulled = true;

				bucket.instances.forEach((instance, index) => {
					position.set(instance.position[0], instance.position[1], instance.position[2]);
					quaternion.setFromAxisAngle(up, (instance.rotationY * Math.PI) / 180);
					const s = instance.scale ?? 1;
					scaleVec.set(s, s, s);
					matrix.compose(position, quaternion, scaleVec);
					instancedMesh.setMatrixAt(index, matrix);
				});
				instancedMesh.instanceMatrix.needsUpdate = true;
				this.root.add(instancedMesh);
				this.instancedMeshes.push(instancedMesh);
				batchMeshes.push(instancedMesh);

				const geometry = mesh.geometry as THREE.BufferGeometry;
				const positionAttr = geometry.getAttribute ? geometry.getAttribute('position') : null;
				const indexAttr = geometry.getIndex ? geometry.getIndex() : null;
				if (positionAttr) {
					this.triangles += ((indexAttr ? indexAttr.count : positionAttr.count) / 3) * bucket.instances.length;
				}
			}

			if (!chunkManager) continue;
			for (const batchMesh of batchMeshes) {
				chunkManager.registerChunk(bucket.x, bucket.z, batchMesh, bodies, true);
			}
		}
	}

	/**
	 * Wraps a shared prefab geometry with a batch-specific bounding sphere. Attributes are reused
	 * (same GPU buffers), so this costs one JS object per batch and no extra VRAM.
	 */
	private createBatchGeometry(base: THREE.BufferGeometry, instances: LayoutInstance[]): THREE.BufferGeometry {
		if (!base.boundingSphere) base.computeBoundingSphere();
		const geometry = new THREE.BufferGeometry();
		if (base.index) geometry.setIndex(base.index);
		for (const name of Object.keys(base.attributes)) {
			geometry.setAttribute(name, (base.attributes as any)[name]);
		}
		const radius = base.boundingSphere ? base.boundingSphere.radius : 1;
		const min = new THREE.Vector3(Infinity, Infinity, Infinity);
		const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
		for (const instance of instances) {
			const s = (instance.scale ?? 1) * radius;
			min.x = Math.min(min.x, instance.position[0] - s);
			min.y = Math.min(min.y, instance.position[1] - s);
			min.z = Math.min(min.z, instance.position[2] - s);
			max.x = Math.max(max.x, instance.position[0] + s);
			max.y = Math.max(max.y, instance.position[1] + s);
			max.z = Math.max(max.z, instance.position[2] + s);
		}
		geometry.boundingBox = new THREE.Box3(min, max);
		geometry.boundingSphere = new THREE.Sphere();
		geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);
		return geometry;
	}

	/**
	 * Per-chunk visual/physics sync audit used by the browser QA pass: a visible batch must own
	 * at least one attached body (when it has colliders) and a hidden batch must own none.
	 */
	public getChunkSyncAudit(): { chunks: number; visibleWithoutBodies: number; hiddenWithBodies: number } {
		const chunkManager = this.world.chunkManager;
		if (!chunkManager) return { chunks: 0, visibleWithoutBodies: 0, hiddenWithBodies: 0 };
		const bodies = this.world.physicsWorld.bodies;
		let visibleWithoutBodies = 0;
		let hiddenWithBodies = 0;
		for (const chunk of chunkManager.chunks.values()) {
			const visible = chunk.meshes.some((entry) => entry.object.visible);
			const attached = chunk.physicsBodies.filter((body) => bodies.indexOf(body) !== -1).length;
			if (visible && chunk.physicsBodies.length > 0 && attached === 0) visibleWithoutBodies += 1;
			if (!visible && attached > 0) hiddenWithBodies += 1;
		}
		return { chunks: chunkManager.chunks.size, visibleWithoutBodies, hiddenWithBodies };
	}

	/** Per-prefab runtime report (draw mode, material, colliders) for the QA pass. */
	public getPropReport(): any[] {
		const rows: any[] = [];
		const layout = this.layout;
		if (!layout) return rows;
		const counts = new Map<string, number>();
		for (const instance of layout.instances) {
			counts.set(instance.prefab, (counts.get(instance.prefab) ?? 0) + 1);
		}
		for (const [prefabId, count] of counts) {
			const def = this.manifest?.prefabs.find((p) => p.id === prefabId);
			const template = this.templates.get(prefabId);
			const instanced = layout.instances.some((i) => i.prefab === prefabId && i.instanced);
			let meshes = 0;
			const materials: string[] = [];
			template?.scene.traverse((child: any) => {
				if (!child.isMesh) return;
				meshes += 1;
				materials.push(child.material?.name ?? 'none');
			});
			rows.push({
				prefab: prefabId,
				count,
				mode: instanced ? 'instanced' : 'group',
				meshes,
				materials: [...new Set(materials)],
				colliders: def ? def.colliders.length : 0,
				csm: !!(this.material.defines && this.material.defines.USE_CSM),
			});
		}
		return rows;
	}

	private createBody(instance: LayoutInstance, colliders: PrefabDef['colliders']): CANNON.Body | null {
		if (colliders.length === 0) return null;
		const scale = instance.scale ?? 1;
		const body = new CANNON.Body({
			mass: 0,
			material: getSharedCannonMaterial('prefabMat', 0.45),
		});
		body.position.set(instance.position[0], instance.position[1], instance.position[2]);
		body.quaternion.setFromAxisAngle(
			new CANNON.Vec3(0, 1, 0),
			(instance.rotationY * Math.PI) / 180
		);

		for (const collider of colliders) {
			const half = new CANNON.Vec3(
				(collider.size[0] * scale) / 2,
				(collider.size[1] * scale) / 2,
				(collider.size[2] * scale) / 2
			);
			const offset = new CANNON.Vec3(
				collider.offset[0] * scale,
				collider.offset[1] * scale,
				collider.offset[2] * scale
			);
			if (collider.rotationY) {
				// tangential boxes of the circular plaza ring
				const shapeQuat = new CANNON.Quaternion();
				shapeQuat.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), (collider.rotationY * Math.PI) / 180);
				body.addShape(new CANNON.Box(half), offset, shapeQuat);
			} else {
				body.addShape(new CANNON.Box(half), offset);
			}
		}
		// Stair treads are tagged so Character can smooth the vertical lerp on a flight.
		if (colliders.some((c) => c.stair)) (body as any).isStair = true;
		body.computeAABB();
		this.world.physicsWorld.addBody(body);
		this.bodies.push(body);
		return body;
	}

	private registerWithChunk(instance: LayoutInstance, group: THREE.Group, bodies: CANNON.Body[]): void {
		const chunkManager = this.world.chunkManager;
		if (!chunkManager) return;
		// Everything in the district stays visible through the LOD zone: a 250 m chunk border
		// must never pop a palm, road tile or hill out of view while its collider stays behind.
		chunkManager.registerChunk(instance.position[0], instance.position[2], group, bodies, true);
	}

	/* ----------------------------------------------------------------- garage */

	private spawnGarage(instance: LayoutInstance, def: PrefabDef, object: THREE.Object3D): void {
		const doorDef = def.doorCollider;
		if (!doorDef) return;

		let doorNode: THREE.Object3D | null = null;
		object.traverse((child: THREE.Object3D) => {
			if (!doorNode && child.name === doorDef.node) doorNode = child;
		});
		if (!doorNode) {
			console.warn(`[PrefabManager] ${instance.id}: node "${doorDef.node}" not found`);
			return;
		}

		const yaw = (instance.rotationY * Math.PI) / 180;
		const cos = Math.cos(yaw);
		const sin = Math.sin(yaw);
		const toWorld = (offset: [number, number, number]) => {
			const [ox, oy, oz] = offset;
			return new THREE.Vector3(
				instance.position[0] + ox * cos + oz * sin,
				instance.position[1] + oy,
				instance.position[2] - ox * sin + oz * cos
			);
		};

		const doorWorld = toWorld(doorDef.offset);
		const body = new CANNON.Body({ mass: 0, material: getSharedCannonMaterial('prefabMat', 0.4) });
		body.addShape(new CANNON.Box(new CANNON.Vec3(doorDef.size[0] / 2, doorDef.size[1] / 2, doorDef.size[2] / 2)));
		body.position.set(doorWorld.x, doorWorld.y, doorWorld.z);
		body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
		body.computeAABB();
		this.world.physicsWorld.addBody(body);
		this.bodies.push(body);
		// Garage doors live inside a landmark house, so keep their body streamed with it.
		this.world.chunkManager?.registerPhysicsBody(body, doorWorld.x, doorWorld.z, true);

		const entrance = toWorld(doorDef.entranceOffset);
		const forward = new THREE.Vector3(-sin, 0, -cos);
		const controller = new GarageController(
			this.world,
			instance.id,
			doorDef,
			doorNode,
			body,
			entrance,
			forward,
			yaw
		);
		this.garages.push(controller);
		this.interactables.push(controller);
		this.world.registerUpdatable(controller);
	}

	/* ------------------------------------------------------------------ dispose */

	/* --------------------------------------------------------------- swing doors */

	/**
	 * Hinged doors: one Cannon.js box per leaf (solid while closed, collision mask 0 while
	 * open) plus a DoorController that rotates the exported GLB node around its hinge.
	 */
	private spawnDoors(instance: LayoutInstance, def: PrefabDef, object: THREE.Object3D): void {
		const doorDefs = def.doors;
		if (!doorDefs || doorDefs.length === 0) return;

		const yaw = (instance.rotationY * Math.PI) / 180;
		const cos = Math.cos(yaw);
		const sin = Math.sin(yaw);
		const toWorld = (offset: [number, number, number]) =>
			new THREE.Vector3(
				instance.position[0] + offset[0] * cos + offset[2] * sin,
				instance.position[1] + offset[1],
				instance.position[2] - offset[0] * sin + offset[2] * cos
			);

		for (const doorDef of doorDefs) {
			let node: THREE.Object3D | null = null;
			object.traverse((child: THREE.Object3D) => {
				if (!node && child.name === doorDef.node) node = child;
			});
			if (!node) {
				console.warn(`[PrefabManager] ${instance.id}: door node "${doorDef.node}" not found`);
				continue;
			}

			const centre = toWorld(doorDef.collider.offset);
			const body = new CANNON.Body({ mass: 0, material: getSharedCannonMaterial('prefabMat', 0.4) });
			body.addShape(
				new CANNON.Box(
					new CANNON.Vec3(doorDef.collider.size[0] / 2, doorDef.collider.size[1] / 2, doorDef.collider.size[2] / 2)
				)
			);
			body.position.set(centre.x, centre.y, centre.z);
			body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
			body.computeAABB();
			this.world.physicsWorld.addBody(body);
			this.bodies.push(body);
			this.world.chunkManager?.registerPhysicsBody(body, centre.x, centre.z, true);

			const controller = new DoorController(this.world, instance.id, doorDef, node, body, toWorld(doorDef.entrance), centre);
			this.doors.push(controller);
			this.interactables.push(controller);
			this.world.registerUpdatable(controller);
		}
	}

	/* -------------------------------------------------- fixed interaction zones */

	/** Store counter / rubbish mound anchors declared in the layout with `meta.interact`. */
	private spawnInteractZone(instance: LayoutInstance): void {
		const meta = (instance as any).meta as Record<string, unknown> | undefined;
		if (!meta || typeof meta.interact !== 'string') return;
		const kind = meta.interact === 'dump' ? 'dump' : 'shop';
		const label = typeof meta.label === 'string' ? meta.label : 'تفاعل';
		const radius = typeof meta.radius === 'number' ? meta.radius : 3.5;
		const offset = Array.isArray(meta.interactOffset) ? (meta.interactOffset as number[]) : [0, 0, 0];

		const yaw = (instance.rotationY * Math.PI) / 180;
		const cos = Math.cos(yaw);
		const sin = Math.sin(yaw);
		const point = new THREE.Vector3(
			instance.position[0] + offset[0] * cos + offset[2] * sin,
			instance.position[1] + (offset[1] ?? 0),
			instance.position[2] - offset[0] * sin + offset[2] * cos
		);
		this.interactables.push(new ZoneInteractable(this.world as any, instance.id, kind, label, point, radius));
	}

	public dispose(): void {
		this.disposed = true;
		for (const controller of this.garages) {
			controller.dispose();
			this.world.unregisterUpdatable(controller);
		}
		this.garages.length = 0;
		for (const door of this.doors) {
			door.dispose();
			this.world.unregisterUpdatable(door);
		}
		this.doors.length = 0;
		this.interactables.length = 0;

		for (const body of this.bodies) {
			if (typeof this.world.physicsWorld.removeBody === 'function') {
				this.world.physicsWorld.removeBody(body);
			} else {
				this.world.physicsWorld.remove(body);
			}
		}
		this.bodies.length = 0;

		for (const group of this.groups) group.parent?.remove(group);
		this.groups.length = 0;

		for (const mesh of this.instancedMeshes) {
			mesh.parent?.remove(mesh);
			(mesh as any).dispose?.();
		}
		this.instancedMeshes.length = 0;

		this.root.parent?.remove(this.root);

		for (const template of this.templates.values()) {
			template.scene.traverse((child: any) => {
				if (child.isMesh && child.geometry) child.geometry.dispose();
			});
		}
		this.templates.clear();
		this.material.dispose();
		this.instancedMaterial.dispose();
		this.glassMaterial.dispose();
	}
}
