import { GradientSkyShader } from '../../lib/shaders/GradientSkyShader';
import * as THREE from 'three';
import { World } from './World';
import { EntityType } from '../enums/EntityType';
import { IUpdatable } from '../interfaces/IUpdatable';
import { default as CSM } from 'three-csm';
import { isMobileDevice } from '../core/MemoryManager';

/** Half-size of the single sun shadow box that follows the player (56 x 56 m). */
export const SUN_SHADOW_HALF = 28;
const SUN_SHADOW_DISTANCE = 120;

export class Sky extends THREE.Object3D implements IUpdatable
{
	public updateOrder: number = 5;

	public sunPosition: THREE.Vector3 = new THREE.Vector3();
	public csm: any;

	set theta(value: number) {
		this._theta = value;
		this.refreshSunPosition();
	}

	set phi(value: number) {
		this._phi = value;
		this.refreshSunPosition();
		this.refreshHemiIntensity();
	}

	private _phi: number = 45;
	private _theta: number = 145;

	private hemiLight: THREE.HemisphereLight;
	private ambientLight: THREE.AmbientLight;
	private maxHemiIntensity: number = 0.55;
	private minHemiIntensity: number = 0.55;

	private skyMesh: THREE.Mesh;
	private skyMaterial: THREE.ShaderMaterial;

	private world: World;

	constructor(world: World)
	{
		super();

		this.world = world;
		
		// Sky material: authored gradient dome (#8FBCE0 zenith -> #DCE8F0 horizon)
		this.skyMaterial = new THREE.ShaderMaterial({
			uniforms: THREE.UniformsUtils.clone(GradientSkyShader.uniforms),
			fragmentShader: GradientSkyShader.fragmentShader,
			vertexShader: GradientSkyShader.vertexShader,
			side: THREE.BackSide,
			depthWrite: false,
			fog: false
		});

		// Mesh
		this.skyMesh = new THREE.Mesh(
			new THREE.SphereBufferGeometry(1000, 24, 12),
			this.skyMaterial
		);
		this.attach(this.skyMesh);

		// Ambient light: cool sky bounce over warm grass bounce
		this.hemiLight = new THREE.HemisphereLight( 0xa8c8e8, 0x8f9a78, 1.0 );
		this.refreshHemiIntensity();
		this.hemiLight.color.setHex( 0xa8c8e8 ).convertSRGBToLinear();
		this.hemiLight.groundColor.setHex( 0x8f9a78 ).convertSRGBToLinear();
		this.hemiLight.position.set( 0, 50, 0 );
		this.world.graphicsWorld.add( this.hemiLight );

		// Constant warm fill. It is what keeps closed interiors readable: the hemisphere alone
		// paints ceilings with the grass bounce (olive) and walls with the sky tint (blue).
		this.ambientLight = new THREE.AmbientLight( 0xffe9cf, 0.42 );
		this.ambientLight.color.convertSRGBToLinear();
		this.world.graphicsWorld.add( this.ambientLight );

		// CSM in single-cascade mode: one 56 x 56 m sun shadow box that follows the player,
		// which is what mobile GPUs can afford and what keeps facade/interior shadows crisp.
		let splitsCallback = (amount, near, far) =>
		{
			const arr = [];
			for (let i = amount - 1; i >= 0; i--)
			{
				arr.push(Math.pow(1 / 4, i));
			}
			return arr;
		};

		const isMobile = isMobileDevice();

		this.csm = new CSM({
			fov: 80,
			far: SUN_SHADOW_HALF * 2,
			lightIntensity: 0.85,
			cascades: 1,
			shadowMapSize: isMobile ? 1024 : 2048,
			camera: world.camera,
			parent: world.graphicsWorld,
			mode: 'custom',
			customSplitsCallback: splitsCallback
		});
		this.csm.fade = true;

		// Warm afternoon sun. PCFSoft + a 3 cm normal bias kills acne on walls and roofs without
		// detaching contact shadows; the box is tight, so the effective texel size is ~3-5 cm.
		for (const light of this.csm.lights)
		{
			light.color.setHex(0xfff4e0).convertSRGBToLinear();
			light.shadow.bias = -0.0005;
			light.shadow.normalBias = 0.03;
			light.shadow.radius = 2;
			light.shadow.camera.near = 1;
			light.shadow.camera.far = SUN_SHADOW_DISTANCE * 2;
		}

		this.refreshSunPosition();
		
		world.graphicsWorld.add(this);
		world.registerUpdatable(this);
	}

	public update(timeScale: number): void
	{
		this.position.copy(this.world.camera.position);
		this.refreshSunPosition();

		this.csm.update(this.world.camera.matrix);
		if (!this.csm.lightDirection)
		{
			this.csm.lightDirection = new THREE.Vector3();
		}
		this.csm.lightDirection.set(-this.sunPosition.x, -this.sunPosition.y, -this.sunPosition.z).normalize();

		this.focusSunShadow();
	}

	/**
	 * Re-centres the single cascade on the player and pins its ortho box to SUN_SHADOW_HALF,
	 * so the 56 m map is not wasted on the far half of the view frustum.
	 */
	private focusSunShadow(): void
	{
		const player = this.world.characters && this.world.characters[0];
		const focus = player ? player.position : this.world.camera.position;
		const dir = this.csm.lightDirection;

		for (const light of this.csm.lights)
		{
			light.position.set(
				focus.x - dir.x * SUN_SHADOW_DISTANCE,
				focus.y - dir.y * SUN_SHADOW_DISTANCE,
				focus.z - dir.z * SUN_SHADOW_DISTANCE
			);
			light.target.position.copy(focus);
			light.target.updateMatrixWorld();

			const camera = light.shadow.camera;
			camera.left = -SUN_SHADOW_HALF;
			camera.right = SUN_SHADOW_HALF;
			camera.top = SUN_SHADOW_HALF;
			camera.bottom = -SUN_SHADOW_HALF;
			camera.near = 1;
			camera.far = SUN_SHADOW_DISTANCE * 2;
			camera.updateProjectionMatrix();
			camera.updateMatrixWorld();
			light.updateMatrixWorld();
		}
	}

	public refreshSunPosition(): void
	{
		const sunDistance = 10;

		this.sunPosition.x = sunDistance * Math.sin(this._theta * Math.PI / 180) * Math.cos(this._phi * Math.PI / 180);
		this.sunPosition.y = sunDistance * Math.sin(this._phi * Math.PI / 180);
		this.sunPosition.z = sunDistance * Math.cos(this._theta * Math.PI / 180) * Math.cos(this._phi * Math.PI / 180);

		this.skyMaterial.uniforms.sunPosition.value.copy(this.sunPosition);
		this.skyMaterial.uniforms.cameraPos.value.copy(this.world.camera.position);
	}

	public refreshHemiIntensity(): void
	{
		this.hemiLight.intensity = this.minHemiIntensity + Math.pow(1 - (Math.abs(this._phi - 90) / 90), 0.25) * (this.maxHemiIntensity - this.minHemiIntensity);
	}

	public dispose(): void
	{
		if (this.skyMesh)
		{
			this.skyMesh.geometry?.dispose();
			this.skyMesh.parent?.remove(this.skyMesh);
		}
		this.skyMaterial?.dispose();
		if (this.hemiLight)
		{
			this.hemiLight.parent?.remove(this.hemiLight);
		}
		if (this.ambientLight)
		{
			this.ambientLight.parent?.remove(this.ambientLight);
		}
		if (this.csm)
		{
			if (Array.isArray(this.csm.lights))
			{
				for (const light of this.csm.lights)
				{
					if (light.shadow?.map)
					{
						light.shadow.map.dispose();
						light.shadow.map = null;
					}
					light.target?.parent?.remove(light.target);
					light.parent?.remove(light);
				}
			}
			if (typeof this.csm.remove === 'function')
			{
				try { this.csm.remove(); } catch { /* safe cleanup */ }
			}
			if (typeof this.csm.dispose === 'function')
			{
				try { this.csm.dispose(); } catch { /* safe cleanup */ }
			}
		}
		this.parent?.remove(this);
	}
}