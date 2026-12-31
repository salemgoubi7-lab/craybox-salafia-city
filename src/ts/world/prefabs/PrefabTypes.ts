// Shared types for the JSON-driven prefab district system.

export interface PrefabColliderDef {
	name: string;
	shape: 'box';
	size: [number, number, number];
	offset: [number, number, number];
	/** Optional yaw (degrees) of the box inside the prefab, used by the circular plaza ring. */
	rotationY?: number;
}

export interface PrefabDoorDef {
	name: string;
	size: [number, number, number];
	offset: [number, number, number];
	node: string;
	openTiltDegrees: number;
	clearance: { width: number; height: number };
	entranceOffset: [number, number, number];
}

export interface PrefabDoorLeafDef {
        id: string;
        node: string;
        hinge: [number, number, number];
        size: [number, number, number];
        /** Yaw baked into the exported node (degrees). The swing is added on top. */
        baseYaw: number;
        /** Signed swing in degrees; negative and positive open to opposite sides. */
        openAngle: number;
        collider: { name: string; size: [number, number, number]; offset: [number, number, number] };
        /** Local point in front of the door used for the prompt distance. */
        entrance: [number, number, number];
}

export interface PrefabFurnitureSlot {
        id: string;
        type: string;
        floor: number;
        position: [number, number, number];
        rotationY: number;
}

export interface PrefabDef {
	id: string;
	file: string;
	category: string;
	pivot: string;
	bbox: [number, number, number];
	bboxMin: [number, number, number];
	bboxMax: [number, number, number];
	nodes: string[];
	triangles: number;
	vertices: number;
	bytes: number;
	material: string;
	colliders: PrefabColliderDef[];
	doorCollider?: PrefabDoorDef;
	notes?: string;
}

export interface PrefabManifest {
	version: number;
	project: string;
	unit: string;
	up: string;
	totals: { prefabs: number; bytes: number; triangles: number; vertices: number };
	prefabs: PrefabDef[];
}

export interface LayoutInstance {
	id: string;
	prefab: string;
	position: [number, number, number];
	rotationY: number;
	category: string;
	instanced?: boolean;
	scale?: number;
	shadow?: boolean;
	tags?: string[];
	meta?: Record<string, number | string>;
}

export interface SoutheastLayout {
	version: number;
	map: string;
	district: string;
	unit: string;
	chunkSize: number;
	bounds: [number, number];
	rotationConvention: string;
	preservedAnchors: Record<string, [number, number, number]>;
	instances: LayoutInstance[];
	stats: Record<string, number>;
}
