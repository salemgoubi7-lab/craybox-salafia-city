import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../interfaces/IUpdatable';
import { World } from './World';
import { disposeUnsharedResources } from '../core/MemoryManager';

export enum ChunkZone {
	Active = 'active',
	LOD = 'lod',
	Unloaded = 'unloaded',
}

export interface ChunkCoord {
	cx: number;
	cz: number;
}

export interface ChunkMeshEntry {
	object: THREE.Object3D;
	isTallOrLandmark: boolean;
}

export interface SpatialChunk {
	cx: number;
	cz: number;
	key: string;
	meshes: ChunkMeshEntry[];
	physicsBodies: CANNON.Body[];
	/** Bodies of meshes that stay visible in the LOD zone (houses, garages, overpass). */
	landmarkBodies: CANNON.Body[];
	zone: ChunkZone;
	physicsAttached: boolean;
	attachedBodyCount: number;
}

export const DEFAULT_CHUNK_SIZE = 250;
export const DEFAULT_UPDATE_INTERVAL = 0.5;
export const TALL_BUILDING_MIN_HEIGHT = 8;
export const LARGE_LANDMARK_MIN_SPAN = 20;

export function getChunkCoord(worldX: number, worldZ: number, chunkSize: number = DEFAULT_CHUNK_SIZE): ChunkCoord {
	return {
		cx: Math.floor(worldX / chunkSize),
		cz: Math.floor(worldZ / chunkSize),
	};
}

export function getChunkKey(cx: number, cz: number): string {
	return `${cx},${cz}`;
}

export function getChunkDistance(a: ChunkCoord, b: ChunkCoord): number {
	return Math.max(Math.abs(a.cx - b.cx), Math.abs(a.cz - b.cz));
}

export function getChunkZone(distance: number): ChunkZone {
	if (distance <= 1) return ChunkZone.Active;
	if (distance <= 3) return ChunkZone.LOD;
	return ChunkZone.Unloaded;
}

export class ChunkManager implements IUpdatable {
	public updateOrder: number = 9;
	public readonly chunkSize: number;
	public readonly updateInterval: number;
	public chunks: Map<string, SpatialChunk> = new Map();

	private world: World;
	private timer: number = 0;
	private lastPlayerKey: string = '';
	private hasInitializedZones: boolean = false;
	private disposedGeometries: number = 0;
	private disposedMaterials: number = 0;
	private tempBox: THREE.Box3 = new THREE.Box3();
	private tempSize: THREE.Vector3 = new THREE.Vector3();
	private tempCenter: THREE.Vector3 = new THREE.Vector3();

	constructor(
		world: World,
		chunkSize: number = DEFAULT_CHUNK_SIZE,
		updateInterval: number = DEFAULT_UPDATE_INTERVAL
	) {
		this.world = world;
		this.chunkSize = chunkSize;
		this.updateInterval = updateInterval;
	}

	/**
	 * Public API for registering future multi-district maps (e.g., Los Santos, San Fierro, Las Venturas).
	 * Coordinates (x, z) are world units mapped automatically onto the 250x250 spatial grid.
	 */
	public registerChunk(
		x: number,
		z: number,
		mesh: THREE.Object3D,
		physicsBodies: CANNON.Body[] = [],
		isTallOrLandmark?: boolean
	): SpatialChunk {
		const { cx, cz } = getChunkCoord(x, z, this.chunkSize);
		const chunk = this.getOrCreateChunk(cx, cz);

		const landmarkFlag =
			isTallOrLandmark !== undefined
				? isTallOrLandmark
				: mesh
					? this.detectTallOrLandmark(mesh)
					: false;
		if (mesh) {
			chunk.meshes.push({
				object: mesh,
				isTallOrLandmark: landmarkFlag,
			});
		}

		for (const body of physicsBodies) {
			if (!body) continue;
			if (chunk.physicsBodies.indexOf(body) === -1) chunk.physicsBodies.push(body);
			if (landmarkFlag && chunk.landmarkBodies.indexOf(body) === -1) chunk.landmarkBodies.push(body);
		}
		this.refreshAttachedCount(chunk);

		return chunk;
	}

	/**
	 * Registers a standalone static physics body (such as a BoxCollider or TrimeshCollider)
	 * into the chunk matching its world position.
	 */
	public registerPhysicsBody(body: CANNON.Body, worldX?: number, worldZ?: number, landmark: boolean = false): void {
		if (!body) return;
		const px = worldX !== undefined ? worldX : body.position.x;
		const pz = worldZ !== undefined ? worldZ : body.position.z;
		const { cx, cz } = getChunkCoord(px, pz, this.chunkSize);
		const chunk = this.getOrCreateChunk(cx, cz);

		if (chunk.physicsBodies.indexOf(body) === -1) chunk.physicsBodies.push(body);
		if (landmark && chunk.landmarkBodies.indexOf(body) === -1) chunk.landmarkBodies.push(body);
		this.refreshAttachedCount(chunk);
	}

	/**
	 * Returns true if the mesh spans too wide to belong to a single 250x250 chunk
	 * (such as an ocean plane or continuous horizon ground mesh).
	 */
	public isPersistentGlobalMesh(obj: THREE.Object3D): boolean {
		obj.updateMatrixWorld(true);
		this.tempBox.setFromObject(obj);
		if (this.tempBox.isEmpty()) return false;
		this.tempBox.getSize(this.tempSize);
		const maxSpan = this.chunkSize * 1.5;
		return this.tempSize.x > maxSpan || this.tempSize.z > maxSpan;
	}

	public getObjectWorldCenter(obj: THREE.Object3D): THREE.Vector3 {
		obj.updateMatrixWorld(true);
		this.tempBox.setFromObject(obj);
		if (!this.tempBox.isEmpty()) {
			this.tempBox.getCenter(this.tempCenter);
			return this.tempCenter.clone();
		}
		const pos = new THREE.Vector3();
		obj.getWorldPosition(pos);
		return pos;
	}

	public getStats(): {
		totalChunks: number;
		activeChunks: number;
		lodChunks: number;
		unloadedChunks: number;
		attachedBodies: number;
		totalBodies: number;
	} {
		let activeChunks = 0;
		let lodChunks = 0;
		let unloadedChunks = 0;
		let attachedBodies = 0;
		let totalBodies = 0;

		this.chunks.forEach((chunk) => {
			if (chunk.zone === ChunkZone.Active) activeChunks++;
			else if (chunk.zone === ChunkZone.LOD) lodChunks++;
			else unloadedChunks++;

			totalBodies += chunk.physicsBodies.length;
			attachedBodies += chunk.attachedBodyCount;
		});

		return {
			totalChunks: this.chunks.size,
			activeChunks,
			lodChunks,
			unloadedChunks,
			attachedBodies,
			totalBodies,
		};
	}

	/**
	 * Safely unloads a dynamically added chunk, detaching its physics bodies, removing its meshes
	 * from the scene graph, and disposing non-shared GPU geometries/materials.
	 * (Protected shared textures/materials cached by MemoryManager are preserved.)
	 */
	public unloadChunk(key: string): boolean {
		const chunk = this.chunks.get(key);
		if (!chunk) return false;

		this.setChunkPhysicsAttached(chunk, false);

		for (const entry of chunk.meshes) {
			const res = disposeUnsharedResources(entry.object);
			this.disposedGeometries += res.disposedGeometries;
			this.disposedMaterials += res.disposedMaterials;
			if (entry.object.parent) {
				entry.object.parent.remove(entry.object);
			}
		}

		chunk.meshes.length = 0;
		chunk.physicsBodies.length = 0;
		chunk.landmarkBodies.length = 0;
		chunk.attachedBodyCount = 0;
		this.chunks.delete(key);
		return true;
	}

	public getMemoryStats(): {
		disposedGeometries: number;
		disposedMaterials: number;
		activeChunks: number;
		unloadedChunks: number;
		attachedBodies: number;
		totalBodies: number;
	} {
		const s = this.getStats();
		return {
			disposedGeometries: this.disposedGeometries,
			disposedMaterials: this.disposedMaterials,
			activeChunks: s.activeChunks,
			unloadedChunks: s.unloadedChunks,
			attachedBodies: s.attachedBodies,
			totalBodies: s.totalBodies,
		};
	}

	public clear(): void {
		this.chunks.forEach((chunk) => {
			this.setChunkPhysicsAttached(chunk, false);
			chunk.meshes.length = 0;
			chunk.physicsBodies.length = 0;
			chunk.landmarkBodies.length = 0;
			chunk.attachedBodyCount = 0;
		});
		this.chunks.clear();
		this.lastPlayerKey = '';
		this.hasInitializedZones = false;
		this.timer = 0;
	}

	public update(_timeStep: number, unscaledTimeStep: number): void {
		if (this.chunks.size === 0) return;

		this.timer += unscaledTimeStep;
		if (this.hasInitializedZones && this.timer < this.updateInterval) {
			return;
		}
		this.timer = 0;
		this.refreshZones(false);
	}

	public refreshZones(force: boolean = false): void {
		if (this.chunks.size === 0) return;

		const anchor = this.getAnchorPosition();
		const playerCoord = getChunkCoord(anchor.x, anchor.z, this.chunkSize);
		const playerKey = getChunkKey(playerCoord.cx, playerCoord.cz);

		if (!force && this.hasInitializedZones && playerKey === this.lastPlayerKey) {
			return;
		}

		this.lastPlayerKey = playerKey;
		this.hasInitializedZones = true;

		this.chunks.forEach((chunk) => {
			const distance = getChunkDistance(playerCoord, chunk);
			const nextZone = getChunkZone(distance);
			if (force || nextZone !== chunk.zone) {
				this.applyZone(chunk, nextZone);
			}
		});
	}

	private getOrCreateChunk(cx: number, cz: number): SpatialChunk {
		const key = getChunkKey(cx, cz);
		let chunk = this.chunks.get(key);
		if (!chunk) {
			chunk = {
				cx,
				cz,
				key,
				meshes: [],
				physicsBodies: [],
				landmarkBodies: [],
				zone: ChunkZone.Active,
				physicsAttached: true,
				attachedBodyCount: 0,
			};
			this.chunks.set(key, chunk);
		}
		return chunk;
	}

	private detectTallOrLandmark(obj: THREE.Object3D): boolean {
		obj.updateMatrixWorld(true);
		this.tempBox.setFromObject(obj);
		if (this.tempBox.isEmpty()) return false;
		this.tempBox.getSize(this.tempSize);
		return (
			this.tempSize.y >= TALL_BUILDING_MIN_HEIGHT ||
			this.tempSize.x >= LARGE_LANDMARK_MIN_SPAN ||
			this.tempSize.z >= LARGE_LANDMARK_MIN_SPAN
		);
	}

	private getAnchorPosition(): THREE.Vector3 {
		const player = this.world.characters?.[0];
		if (player) {
			const vehicle = player.controlledObject as unknown as { position?: THREE.Vector3 } | undefined;
			if (vehicle?.position) {
				return vehicle.position;
			}
			return player.position;
		}
		return this.world.camera.position;
	}

	private applyZone(chunk: SpatialChunk, zone: ChunkZone): void {
		chunk.zone = zone;

		if (zone === ChunkZone.Active) {
			// Full detail meshes + full physics simulation
			for (const entry of chunk.meshes) {
				entry.object.visible = true;
			}
			this.setChunkPhysicsAttached(chunk, true);
		} else if (zone === ChunkZone.LOD) {
			// Landmarks stay visible, so only their own bodies stay attached: a visible
			// house or overpass must never lose its collider (and hidden props must not
			// keep one).
			for (const entry of chunk.meshes) {
				entry.object.visible = entry.isTallOrLandmark;
			}
			this.setBodiesAttached(chunk, chunk.physicsBodies, false);
			this.setBodiesAttached(chunk, chunk.landmarkBodies, true);
			chunk.physicsAttached = false;
		} else {
			// Unloaded zone: hide everything and detach every body, landmarks included,
			// so no collider ever survives a hidden mesh.
			for (const entry of chunk.meshes) {
				entry.object.visible = false;
			}
			this.setBodiesAttached(chunk, chunk.physicsBodies, false);
			chunk.physicsAttached = false;
		}
	}

	private setChunkPhysicsAttached(chunk: SpatialChunk, attached: boolean): void {
		if (chunk.physicsAttached === attached) return;
		chunk.physicsAttached = attached;
		this.setBodiesAttached(chunk, chunk.physicsBodies, attached);
	}

	private setBodiesAttached(chunk: SpatialChunk, bodies: CANNON.Body[], attached: boolean): void {
		const physicsWorld = this.world.physicsWorld;
		if (!physicsWorld) return;

		for (const body of bodies) {
			const present = physicsWorld.bodies.indexOf(body) !== -1;
			if (attached) {
				if (!present) physicsWorld.addBody(body);
			} else if (present) {
				if (typeof physicsWorld.removeBody === 'function') {
					physicsWorld.removeBody(body);
				} else {
					physicsWorld.remove(body);
				}
			}
		}

		this.refreshAttachedCount(chunk);
	}

	private refreshAttachedCount(chunk: SpatialChunk): void {
		const physicsWorld = this.world.physicsWorld;
		if (!physicsWorld) {
			chunk.attachedBodyCount = 0;
			return;
		}

		let attachedCount = 0;
		for (const body of chunk.physicsBodies) {
			if (physicsWorld.bodies.indexOf(body) !== -1) attachedCount += 1;
		}
		chunk.attachedBodyCount = attachedCount;
	}
}
