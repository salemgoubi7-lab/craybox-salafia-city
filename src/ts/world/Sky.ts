import { GradientSkyShader } from '../../lib/shaders/GradientSkyShader';
import * as THREE from 'three';
import { World } from './World';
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

	private _phi: number = 42;
	private _theta: number = 132;

	private hemiLight: THREE.HemisphereLight;
	private ambientLight: THREE.AmbientLight;
	private maxHemiIntensity: number = 0.58;
	private minHemiIntensity: number = 0.58;

	private skyMesh: THREE.Mesh;
	private skyMaterial: THREE.ShaderMaterial;

	private world: World;

	constructor(world: World)
	{
		super();

		this.world = world;

		// Sky material: crisp sunlit blue zenith (#5D9EE0) -> soft horizon haze (#DCE8F0)
		this.skyMaterial = new THREE.ShaderMaterial({
			uniforms: THREE.UniformsUtils.clone(GradientSkyShader.uniforms),
			fragmentShader: GradientSkyShader.fragmentShader,
			vertexShader: GradientSkyShader.vertexShader,
			side: THREE.BackSide,
			depthWrite: false,
			fog: false
		});
		// Ensure shader uniforms are linearised to match sRGB output pipeline
		this.skyMaterial.uniforms.topColor.value.setHex(0x5d9ee0).convertSRGBToLinear();
		this.skyMaterial.uniforms.midColor.value.setHex(0x9bc7ea).convertSRGBToLinear();
		this.skyMaterial.uniforms.horizonColor.value.setHex(0xdce8f0).convertSRGBToLinear();
		this.skyMaterial.uniforms.sunColor.value.setHex(0xfff4e0).convertSRGBToLinear();

		// Sky dome enclosing the scene while staying safely inside camera.far (6500 m)
		this.skyMesh = new THREE.Mesh(
			new THREE.SphereBufferGeometry(5800, 28, 16),
			this.skyMaterial
		);
		this.attach(this.skyMesh);

		// Ambient bounce: crisp coastal blue sky over warm sunlit olive/sand ground
		this.hemiLight = new THREE.HemisphereLight( 0x9ec8f0, 0x929b76, 1.0 );
		this.refreshHemiIntensity();
		this.hemiLight.color.setHex( 0x9ec8f0 ).convertSRGBToLinear();
		this.hemiLight.groundColor.setHex( 0x929b76 ).convertSRGBToLinear();
		this.hemiLight.position.set( 0, 60, 0 );
		this.world.graphicsWorld.add( this.hemiLight );

		// Constant warm fill keeps closed interiors readable and balanced
		this.ambientLight = new THREE.AmbientLight( 0xffe9cf, 0.42 );
		this.ambientLight.color.convertSRGBToLinear();
		this.world.graphicsWorld.add( this.ambientLight );

		// Single-cascade CSM sun shadow box following the player (mobile-friendly 56 x 56 m)
		const splitsCallback = (amount: number) =>
		{
			const arr: number[] = [];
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
			lightIntensity: 0.92,
			cascades: 1,
			shadowMapSize: isMobile ? 1024 : 2048,
			camera: world.camera,
			parent: world.graphicsWorld,
			mode: 'custom',
			customSplitsCallback: splitsCallback
		});
		this.csm.fade = true;

		// Golden afternoon sun with tuned PCFSoft shadow biases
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

	public update(_timeScale: number): void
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
	 * so the 56 m map delivers crisp contact shadows around facades and vehicles.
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