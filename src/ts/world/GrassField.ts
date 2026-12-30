import * as THREE from 'three';
import { World } from './World';
import { IUpdatable } from '../interfaces/IUpdatable';

const BLADE_BUDGET = 1200; // one InstancedMesh => one draw call
const CULL_RADIUS = 62; // blades further than this from the player are not submitted
const CULL_RADIUS_SQ = CULL_RADIUS * CULL_RADIUS;
const MOVE_THRESHOLD = 1.5; // only re-pack the instance buffer after the player moved this far
const CULL_INTERVAL = 8; // ... or every N frames at the latest

/** Deterministic integer hash in [0,1). No Math.random anywhere in the district. */
function hash01(x: number, z: number, salt: number): number {
        let h = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(salt | 0, 2246822519)) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Lightweight grass blades: a single InstancedMesh of solid (alpha-free) tapered quads.
 * Placement is fully deterministic and baked once; every frame only the instances within
 * CULL_RADIUS of the player are packed into the buffer, so distant blades cost nothing.
 */
export class GrassField implements IUpdatable {
        public updateOrder: number = 6;

        private world: World;
        private mesh: THREE.InstancedMesh;
        private geometry: THREE.BufferGeometry;
        private material: THREE.MeshLambertMaterial;
        private blades: Float32Array; // x, y, z, rotationY, height, width, lean, tint per blade
        private bladeCount: number;
        private lastX = Number.NaN;
        private lastZ = Number.NaN;
        private framesSinceCull = 0;
        private visibleCount = 0;

        private matrix = new THREE.Matrix4();
        private quat = new THREE.Quaternion();
        private pos = new THREE.Vector3();
        private scale = new THREE.Vector3();
        private up = new THREE.Vector3(0, 1, 0);

        constructor(world: World) {
                this.world = world;
                this.geometry = this.createBladeGeometry();
                this.material = new THREE.MeshLambertMaterial({
                        vertexColors: THREE.VertexColors,
                        side: THREE.FrontSide,
                });
                this.material.name = 'cb_grass_blades';
                if (world.sky && world.sky.csm) world.sky.csm.setupMaterial(this.material);

                const placed = this.placeBlades();
                this.blades = placed.data;
                this.bladeCount = placed.count;

                this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.bladeCount);
                this.mesh.name = 'GrassBlades';
                this.mesh.castShadow = false;
                this.mesh.receiveShadow = false;
                this.mesh.frustumCulled = false; // instances move every pack, the batch is one unit
                this.mesh.count = 0;
                this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
                this.mesh.matrixAutoUpdate = false;
                this.mesh.updateMatrix();

                world.graphicsWorld.add(this.mesh);
                world.registerUpdatable(this);
        }

        public get visibleBlades(): number {
                return this.visibleCount;
        }

        public get drawCalls(): number {
                return this.mesh.visible && this.mesh.count > 0 ? 1 : 0;
        }

        public update(): void {
                const player = this.world.characters && this.world.characters[0];
                const x = player ? player.position.x : this.world.camera.position.x;
                const z = player ? player.position.z : this.world.camera.position.z;

                this.framesSinceCull += 1;
                const moved = !(Math.abs(x - this.lastX) < MOVE_THRESHOLD && Math.abs(z - this.lastZ) < MOVE_THRESHOLD);
                if (!moved && this.framesSinceCull < CULL_INTERVAL) return;
                this.lastX = x;
                this.lastZ = z;
                this.framesSinceCull = 0;

                this.packNear(x, z);
        }

        /** Packs every blade inside CULL_RADIUS into the instance buffer (compaction, no sort). */
        private packNear(px: number, pz: number): void {
                const data = this.blades;
                let n = 0;
                for (let i = 0; i < this.bladeCount; i += 1) {
                        const o = i * 8;
                        const dx = data[o] - px;
                        const dz = data[o + 2] - pz;
                        if (dx * dx + dz * dz > CULL_RADIUS_SQ) continue;

                        const height = data[o + 4];
                        const width = data[o + 5];
                        this.pos.set(data[o], data[o + 1], data[o + 2]);
                        this.quat.setFromAxisAngle(this.up, data[o + 3]);
                        // the lean is baked into the geometry's tip, so scale stays non-uniform
                        this.scale.set(width, height, width);
                        this.matrix.compose(this.pos, this.quat, this.scale);
                        this.mesh.setMatrixAt(n, this.matrix);
                        n += 1;
                }
                this.visibleCount = n;
                this.mesh.count = n;
                this.mesh.visible = n > 0;
                if (n > 0) this.mesh.instanceMatrix.needsUpdate = true;
        }

        /**
         * Two crossed quads per blade (front + back winding) so the blade is lit from both
         * sides without DoubleSide normal flipping, which is what made them read as black
         * needles. Normals point up: grass catches the sun like the ground it grows from.
         */
        private createBladeGeometry(): THREE.BufferGeometry {
                const geometry = new THREE.BufferGeometry();
                const base = 0.045;
                const tipY = 1.0;
                const tipLean = 0.18;
                const tip = 0.014;
                const positions = new Float32Array([
                        -base, 0, 0,
                        base, 0, 0,
                        tipLean + tip, tipY, 0,
                        tipLean - tip, tipY, 0,
                        // back face (reversed winding)
                        base, 0, 0,
                        -base, 0, 0,
                        tipLean - tip, tipY, 0,
                        tipLean + tip, tipY, 0,
                ]);
                // #6B9550 base -> #8FB86A tip, baked with the same gamma as the ground
                const colors = new Float32Array([
                        0.180, 0.320, 0.100,
                        0.180, 0.320, 0.100,
                        0.300, 0.480, 0.180,
                        0.300, 0.480, 0.180,
                        0.180, 0.320, 0.100,
                        0.180, 0.320, 0.100,
                        0.300, 0.480, 0.180,
                        0.300, 0.480, 0.180,
                ]);
                const normals = new Float32Array(8 * 3);
                for (let i = 0; i < 8; i += 1) normals[i * 3 + 1] = 1;
                geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
                geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
                geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
                geometry.computeBoundingSphere();
                return geometry;
        }

        /**
         * Deterministic blade placement in small clusters: the avenue verges (between the
         * sidewalk edge and the front fences) plus the plaza rim. Roads, sidewalks, the plaza
         * asphalt and the lots themselves are left clear.
         */
        private placeBlades(): { data: Float32Array; count: number } {
                const layout = this.world.prefabManager?.getLayout?.() ?? null;
                const terrain = (layout as any)?.terrain ?? null;
                const culdesac = (layout as any)?.culdesac ?? null;
                const centreZ = culdesac?.centre ? culdesac.centre[2] : -260;
                const mouthZ = culdesac?.mouthZ ?? -232;
                const plazaOuter = culdesac?.outerRadius ?? 30.5;
                const avenueNorth = (layout as any)?.roadAxis?.fromZ ?? 104;

                const data = new Float32Array(BLADE_BUDGET * 8);
                let count = 0;
                const push = (x: number, z: number, salt: number) => {
                        if (count >= BLADE_BUDGET) return;
                        const r1 = hash01(Math.round(x * 10), Math.round(z * 10), salt);
                        const r2 = hash01(Math.round(x * 10), Math.round(z * 10), salt + 17);
                        const r3 = hash01(Math.round(x * 10), Math.round(z * 10), salt + 31);
                        const r4 = hash01(Math.round(x * 10), Math.round(z * 10), salt + 47);
                        const o = count * 8;
                        data[o] = x;
                        data[o + 1] = terrain?.groundY ?? 0;
                        data[o + 2] = z;
                        data[o + 3] = r3 * Math.PI * 2;
                        data[o + 4] = 0.38 + r4 * 0.34; // height
                        data[o + 5] = 0.7 + r1 * 0.5; // width factor
                        data[o + 6] = 0;
                        data[o + 7] = r2;
                        count += 1;
                };
                const cluster = (x: number, z: number, salt: number) => {
                        push(x, z, salt);
                        push(x + (hash01(Math.round(x * 10), Math.round(z * 10), salt + 71) - 0.5) * 0.55,
                             z + (hash01(Math.round(x * 10), Math.round(z * 10), salt + 83) - 0.5) * 0.55, salt + 7);
                        push(x + (hash01(Math.round(x * 10), Math.round(z * 10), salt + 97) - 0.5) * 0.55,
                             z + (hash01(Math.round(x * 10), Math.round(z * 10), salt + 101) - 0.5) * 0.55, salt + 13);
                };

                // avenue verges: between the sidewalk edge (10.5) and the front fences (13.2)
                const vergeStations = Math.floor((avenueNorth - mouthZ) / 2.2);
                for (const side of [-1, 1]) {
                        for (let i = 0; i < vergeStations; i += 1) {
                                const z = avenueNorth - 1.4 - i * 2.2;
                                cluster(side * (11.1 + hash01(i, side, 3) * 1.7), z, 11 + side * 3);
                        }
                }

                // plaza rim: just outside the sidewalk ring, entrance wedge skipped
                for (let deg = 0; deg < 360; deg += 4) {
                        if (deg > 56 && deg < 124) continue;
                        const r = plazaOuter + 1.2 + hash01(deg, 5, 13) * 3.2;
                        const a = (deg * Math.PI) / 180;
                        cluster(Math.cos(a) * r, centreZ + Math.sin(a) * r, 41 + deg);
                }

                return { data, count };
        }

        public dispose(): void {
                this.mesh.parent?.remove(this.mesh);
                this.geometry.dispose();
                this.material.dispose();
                const updatables = this.world.updatables;
                const index = updatables.indexOf(this);
                if (index !== -1) updatables.splice(index, 1);
        }
}
