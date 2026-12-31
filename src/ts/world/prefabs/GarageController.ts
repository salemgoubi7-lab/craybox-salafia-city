import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../../interfaces/IUpdatable';
import { World } from '../../world/World';
import { PrefabDoorDef } from './PrefabTypes';
import { GarageAudio } from './GarageAudio';
import { Interactable } from './Interactable';

export type GarageState = 'closed' | 'opening' | 'open' | 'closing';

const DOOR_DURATION = 1.2;
const INTERACT_RADIUS = 4.5;

/**
 * STEP 3 — reusable garage door controller.
 * Reads a prefab instance + its manifest door collider, animates the exported
 * "GarageDoor" node (bottom-edge pivot: rises and tilts up into a canopy) and
 * toggles a dedicated Cannon.js Box collider so a car can drive in only when open.
 */
export class GarageController implements IUpdatable, Interactable {
	public updateOrder: number = 4;
	public readonly instanceId: string;

	private world: World;
	private def: PrefabDoorDef;
	private doorNode: THREE.Object3D;
	private doorBody: CANNON.Body;
	private homeY: number;
	private yawQuat: CANNON.Quaternion;
	private basePosition = new CANNON.Vec3();
	private tiltQuat: CANNON.Quaternion = new CANNON.Quaternion();
	private progress = 0; // 0 = closed, 1 = open
	private target = 0;
	private state: GarageState = 'closed';
	private entrance = new THREE.Vector3();
	private forward = new THREE.Vector3();
	private tmp = new THREE.Vector3();
	private tiltRadians: number;
	private travel: number;

	constructor(
		world: World,
		instanceId: string,
		def: PrefabDoorDef,
		doorNode: THREE.Object3D,
		doorBody: CANNON.Body,
		entrance: THREE.Vector3,
		forward: THREE.Vector3,
		yawRadians: number
	) {
		this.world = world;
		this.instanceId = instanceId;
		this.def = def;
		this.doorNode = doorNode;
		this.doorBody = doorBody;
		this.homeY = doorNode.position.y;
		this.entrance.copy(entrance);
		this.forward.copy(forward);
		this.yawQuat = new CANNON.Quaternion();
		this.yawQuat.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yawRadians);
		this.basePosition.copy(doorBody.position);
		this.tiltRadians = THREE.MathUtils.degToRad(Math.abs(def.openTiltDegrees));
		this.travel = def.clearance.height * 0.985;
		this.applyDoor(false);
	}

	public get isOpen(): boolean {
		return this.state === 'open' || this.state === 'opening';
	}

	public get isClosed(): boolean {
		return this.state === 'closed' || this.state === 'closing';
	}

	public get id(): string {

		return `${this.instanceId}:garage`;

	}


	public readonly promptKind = 'garage' as const;


	public get actionLabel(): string {

		return this.isOpen ? 'إغلاق الجراج' : 'فتح الجراج';

	}


	public isAvailable(): boolean {

		return true;

	}


	public activate(): void {

		this.toggle();

	}

	public getState(): GarageState {
		return this.state;
	}

	public getEntrancePosition(out: THREE.Vector3): THREE.Vector3 {
		return out.copy(this.entrance);
	}

	/** Distance from the player (or the vehicle they are driving) to the doorway. */
	public distanceToActor(): number {
		const actor = this.getActorPosition();
		if (!actor) return Infinity;
		return actor.distanceTo(this.entrance);
	}

	public isActorNearby(): boolean {
		return this.distanceToActor() <= INTERACT_RADIUS;
	}

	public toggle(): void {
		if (this.isOpen) {
			this.close();
		} else {
			this.open();
		}
	}

	public open(): void {
		if (this.target === 1) return;
		this.target = 1;
		this.state = 'opening';
		this.setDoorColliderEnabled(false);
		GarageAudio.playOpening();
	}

	public close(): void {
		if (this.target === 0) return;
		this.target = 0;
		this.state = 'closing';
		GarageAudio.playClosing();
	}

	public update(_timeStep: number, unscaledTimeStep: number): void {
		if (this.progress === this.target) {
			if (this.state === 'opening' && this.progress === 1) this.state = 'open';
			if (this.state === 'closing' && this.progress === 0) {
				this.state = 'closed';
				this.setDoorColliderEnabled(true);
			}
			return;
		}

		const step = Math.min(1, Math.max(0, unscaledTimeStep)) / DOOR_DURATION;
		if (this.progress < this.target) {
			this.progress = Math.min(this.target, this.progress + step);
		} else {
			this.progress = Math.max(this.target, this.progress - step);
		}
		this.applyDoor(true);

		if (this.state === 'closing' && this.progress <= 0.02) {
			this.setDoorColliderEnabled(true);
		}
	}

	/** Writes the eased door transform to the mesh and mirrors it on the collider. */
	private applyDoor(updateBody: boolean): void {
		const eased = this.progress * this.progress * (3 - 2 * this.progress);
		this.doorNode.position.y = this.homeY + this.travel * eased;
		this.doorNode.rotation.x = -this.tiltRadians * eased;

		if (updateBody) {
			this.doorBody.position.set(this.basePosition.x, this.basePosition.y + this.travel * eased, this.basePosition.z);
			this.tiltQuat.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -this.tiltRadians * eased);
			this.yawQuat.mult(this.tiltQuat, this.doorBody.quaternion);
			this.doorBody.aabbNeedsUpdate = true;
		}
	}

	private setDoorColliderEnabled(enabled: boolean): void {
		// 0 mask = the doorway is completely permeable while the door is open.
		this.doorBody.collisionFilterMask = enabled ? -1 : 0;
		this.doorBody.collisionFilterGroup = enabled ? 1 : 0;
		this.doorBody.collisionResponse = enabled;
		this.doorBody.aabbNeedsUpdate = true;
	}

	private getActorPosition(): THREE.Vector3 | null {
		const player = this.world.characters?.[0];
		if (!player) return null;
		const vehicle = player.controlledObject as unknown as { position?: THREE.Vector3 } | undefined;
		if (vehicle?.position) return this.tmp.copy(vehicle.position);
		return player.position ? this.tmp.copy(player.position) : null;
	}

	public dispose(): void {
		this.doorBody.collisionFilterMask = 0;
		this.doorBody.collisionFilterGroup = 0;
	}
}
