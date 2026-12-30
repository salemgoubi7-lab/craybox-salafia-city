import * as THREE from 'three';
import * as CANNON from 'cannon';
import { CollisionGroups } from '../enums/CollisionGroups';

const _rayFrom = new CANNON.Vec3();
const _rayTo = new CANNON.Vec3();
const _rayOptions = {
        collisionFilterMask: CollisionGroups.Default,
        skipBackfaces: true,
};

/**
 * Cheap mobile contact shadow: a soft dark disc parked on whatever surface is under the
 * character (asphalt, sidewalk, grass, house or garage floor). One downward raycast every
 * second frame, no extra shadow map, no transparency overdraw beyond a single 16-triangle
 * quad. The disc is offset 2 cm above the hit point with polygonOffset so it never fights
 * the surface it lies on.
 */
export class ContactShadow {
        public readonly mesh: THREE.Mesh;

        private geometry: THREE.CircleBufferGeometry;
        private material: THREE.MeshBasicMaterial;
        private texture: THREE.CanvasTexture;
        private rayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
        private frame = 0;
        private grounded = false;
        private baseOpacity = 0.34;
        private readonly normal = new THREE.Vector3(0, 1, 0);
        private readonly quat = new THREE.Quaternion();
        private readonly up = new THREE.Vector3(0, 1, 0);

        constructor() {
                this.texture = ContactShadow.createGradient();
                this.geometry = new THREE.CircleBufferGeometry(0.62, 16);
                this.geometry.rotateX(-Math.PI / 2);
                this.material = new THREE.MeshBasicMaterial({
                        map: this.texture,
                        color: 0x10130c,
                        transparent: true,
                        opacity: this.baseOpacity,
                        depthWrite: false,
                        polygonOffset: true,
                        polygonOffsetFactor: -4,
                        polygonOffsetUnits: -4,
                        side: THREE.FrontSide,
                });
                this.material.name = 'cb_contact_shadow';
                this.mesh = new THREE.Mesh(this.geometry, this.material);
                this.mesh.name = 'ContactShadow';
                this.mesh.visible = false;
                this.mesh.renderOrder = 2;
                this.mesh.matrixAutoUpdate = true;
        }

        private static createGradient(): THREE.CanvasTexture {
                const size = 64;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                        const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
                        gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
                        gradient.addColorStop(0.55, 'rgba(255,255,255,0.45)');
                        gradient.addColorStop(1, 'rgba(255,255,255,0)');
                        ctx.fillStyle = gradient;
                        ctx.fillRect(0, 0, size, size);
                }
                const texture = new THREE.CanvasTexture(canvas);
                texture.encoding = THREE.sRGBEncoding;
                texture.minFilter = THREE.LinearMipMapLinearFilter;
                texture.magFilter = THREE.LinearFilter;
                texture.needsUpdate = true;
                return texture;
        }

        /**
         * Probes the surface below (x, y, z) and parks the disc on it. `y` is the character
         * root; the probe starts slightly above it and reaches 2 m down, so jumping still
         * finds the ground while the disc fades out.
         */
        public update(world: any, x: number, y: number, z: number): void {
                this.frame += 1;
                if (this.frame % 2 === 0) return; // half rate: invisible on a soft blob, half the cost

                _rayFrom.set(x, y + 0.35, z);
                _rayTo.set(x, y - 2.0, z);
                const hit = world.physicsWorld.raycastClosest(_rayFrom, _rayTo, _rayOptions, this.rayResult);
                if (!hit) {
                        this.mesh.visible = false;
                        this.grounded = false;
                        return;
                }

                const point = this.rayResult.hitPointWorld;
                const normal = this.rayResult.hitNormalWorld;
                const height = Math.max(0, y - point.y);
                // fade and shrink with height above the surface (0 m => full, 1.2 m => gone)
                const fade = THREE.MathUtils.clamp(1 - height / 1.2, 0, 1);
                if (fade <= 0.02) {
                        this.mesh.visible = false;
                        this.grounded = false;
                        return;
                }

                this.normal.set(normal.x, normal.y, normal.z);
                if (this.normal.lengthSq() < 1e-6) this.normal.set(0, 1, 0);
                this.normal.normalize();
                this.quat.setFromUnitVectors(this.up, this.normal);

                this.mesh.position.set(point.x, point.y + 0.02, point.z);
                this.mesh.quaternion.copy(this.quat);
                const scale = 0.82 + height * 0.35;
                this.mesh.scale.set(scale, 1, scale);
                this.material.opacity = this.baseOpacity * fade;
                this.mesh.visible = true;
                this.grounded = true;
        }

        public get isGrounded(): boolean {
                return this.grounded;
        }

        public dispose(): void {
                this.mesh.parent?.remove(this.mesh);
                this.geometry.dispose();
                this.material.dispose();
                this.texture.dispose();
        }
}
