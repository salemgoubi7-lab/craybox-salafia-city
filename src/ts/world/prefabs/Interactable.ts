// Shared contract for anything the contextual prompt can act on (doors, garages,
// the clothing store, the dump lot). The UI only ever talks to this interface.
import * as THREE from 'three';

export type PromptKind = 'door' | 'garage' | 'shop' | 'dump';

export interface Interactable {
        readonly id: string;
        readonly promptKind: PromptKind;
        /** Arabic label for the contextual button, already in the right state. */
        readonly actionLabel: string;
        /** Distance from the player (or the vehicle they drive) to the interaction point. */
        distanceToActor(): number;
        /** False while an animation is in flight or the action is not allowed right now. */
        isAvailable(): boolean;
        activate(): void;
}

interface ActorSource {
        characters?: { position?: THREE.Vector3; controlledObject?: unknown }[];
}

/**
 * Fixed-point interaction anchor (store counter, rubbish mound). Firing it only emits a
 * DOM event — no shop or loot UI is attached yet, by design.
 */
export class ZoneInteractable implements Interactable {
        public readonly id: string;
        public readonly promptKind: PromptKind;
        public readonly actionLabel: string;
        public readonly radius: number;

        private world: ActorSource;
        private point: THREE.Vector3;

        constructor(world: ActorSource, id: string, kind: PromptKind, label: string, point: THREE.Vector3, radius = 3.5) {
                this.world = world;
                this.id = id;
                this.promptKind = kind;
                this.actionLabel = label;
                this.point = point;
                this.radius = radius;
        }

        public distanceToActor(): number {
                const actor = this.world.characters?.[0];
                if (!actor?.position) return Infinity;
                return Math.hypot(actor.position.x - this.point.x, actor.position.z - this.point.z);
        }

        public isAvailable(): boolean {
                return this.distanceToActor() <= this.radius;
        }

        public activate(): void {
                window.dispatchEvent(
                        new CustomEvent('craybox:interact', {
                                detail: { kind: this.promptKind, id: this.id },
                        })
                );
        }
}
