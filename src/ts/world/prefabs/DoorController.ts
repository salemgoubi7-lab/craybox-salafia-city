import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../../interfaces/IUpdatable';
import { World } from '../../world/World';
import { Interactable } from './Interactable';
import { PrefabDoorLeafDef } from './PrefabTypes';

export type DoorState = 'closed' | 'opening' | 'open' | 'closing';

const DOOR_DURATION = 0.75; // seconds for a full 95-100 degree swing
const INTERACT_RADIUS = 2.6;
/** The player is "in the doorway" inside this radius, which blocks a close command. */
const BLOCK_RADIUS = 0.85;

/**
 * STEP 2 — hinged swing door (house front doors, interior room doors, store entrance).
 * The exported GLB node carries the pivot at the hinge, so opening is a single Y rotation.
 * A dedicated Cannon.js box keeps the doorway solid while closed and is switched off
 * (collisionFilterMask = 0) the moment the door starts to open.
 */
export class DoorController implements IUpdatable, Interactable {
        public updateOrder: number = 5;
        public readonly instanceId: string;
        public readonly id: string;
        public readonly promptKind = 'door' as const;

        private world: World;
        private def: PrefabDoorLeafDef;
        private node: THREE.Object3D;
        private body: CANNON.Body;
        private baseYaw: number;
        private openAngle: number;
        private progress = 0; // 0 = closed, 1 = open
        private target = 0;
        private state: DoorState = 'closed';
        private entrance = new THREE.Vector3();
        private doorCentre = new THREE.Vector3();
        private tmp = new THREE.Vector3();

        constructor(
                world: World,
                instanceId: string,
                def: PrefabDoorLeafDef,
                node: THREE.Object3D,
                body: CANNON.Body,
                entrance: THREE.Vector3,
                doorCentre: THREE.Vector3
        ) {
                this.world = world;
                this.instanceId = instanceId;
                this.id = `${instanceId}:${def.id}`;
                this.def = def;
                this.node = node;
                this.body = body;
                this.baseYaw = THREE.MathUtils.degToRad(def.baseYaw ?? 0);
                this.openAngle = THREE.MathUtils.degToRad(def.openAngle ?? -95);
                this.entrance.copy(entrance);
                this.doorCentre.copy(doorCentre);
                this.node.rotation.y = this.baseYaw;
                this.setColliderEnabled(true);
        }

        public get isOpen(): boolean {
                return this.state === 'open' || this.state === 'opening';
        }

        public get actionLabel(): string {
                return this.isOpen ? 'إغلاق الباب' : 'فتح الباب';
        }

        public getState(): DoorState {
                return this.state;
        }

        public getEntrancePosition(out: THREE.Vector3): THREE.Vector3 {
                return out.copy(this.entrance);
        }

        public distanceToActor(): number {
                const actor = this.getActorPosition();
                if (!actor) return Infinity;
                return actor.distanceTo(this.entrance);
        }

        public isAvailable(): boolean {
                return true;
        }

        public toggle(): void {
                if (this.isOpen) this.close();
                else this.open();
        }

        public activate(): void {
                this.toggle();
        }

        public open(): void {
                if (this.target === 1) return;
                this.target = 1;
                this.state = 'opening';
                this.setColliderEnabled(false);
        }

        public close(): void {
                if (this.target === 0) return;
                // Never shut a door on the player: they would be trapped inside the collider.
                if (this.isActorInDoorway()) return;
                this.target = 0;
                this.state = 'closing';
        }

        public update(_timeStep: number, unscaledTimeStep: number): void {
                if (this.progress === this.target) {
                        if (this.state === 'opening' && this.progress === 1) this.state = 'open';
                        if (this.state === 'closing' && this.progress === 0) this.state = 'closed';
                        return;
                }

                const step = Math.min(1, Math.max(0, unscaledTimeStep)) / DOOR_DURATION;
                this.progress = this.progress < this.target
                        ? Math.min(this.target, this.progress + step)
                        : Math.max(this.target, this.progress - step);

                const eased = this.progress * this.progress * (3 - 2 * this.progress);
                this.node.rotation.y = this.baseYaw + this.openAngle * eased;

                if (this.progress === 0) this.state = 'closed';
                if (this.progress === 1) this.state = 'open';
        }

        private isActorInDoorway(): boolean {
                const actor = this.getActorPosition();
                if (!actor) return false;
                return actor.distanceTo(this.doorCentre) < BLOCK_RADIUS;
        }

        private setColliderEnabled(enabled: boolean): void {
                this.body.collisionFilterMask = enabled ? -1 : 0;
                this.body.collisionFilterGroup = enabled ? 1 : 0;
                this.body.collisionResponse = enabled;
                this.body.aabbNeedsUpdate = true;
        }

        private getActorPosition(): THREE.Vector3 | null {
                const player = this.world.characters?.[0];
                if (!player) return null;
                const vehicle = player.controlledObject as unknown as { position?: THREE.Vector3 } | undefined;
                if (vehicle?.position) return this.tmp.copy(vehicle.position);
                return player.position ? this.tmp.copy(player.position) : null;
        }

        public dispose(): void {
                this.body.collisionFilterMask = 0;
                this.body.collisionFilterGroup = 0;
        }
}
