import { GradientSkyShader } from '../../lib/shaders/GradientSkyShader';
import * as THREE from 'three';
import { World } from './World';
import { EntityType } from '../enums/EntityType';
import { IUpdatable } from '../interfaces/IUpdatable';
import { default as CSM } from 'three-csm';
import { isMobileDevice } from '../core/MemoryManager';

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
		this.hemiLight.color.setHex( 0xa8c8e8 );
		this.hemiLight.groundColor.setHex( 0x8f9a78 );
		this.hemiLight.position.set( 0, 50, 0 );
		this.world.graphicsWorld.add( this.hemiLight );

		// CSM
		// New version
		// let splitsCallback = (amount, near, far, target) =>
		// {
		// 	for (let i = amount - 1; i >= 0; i--)
		// 	{
		// 		target.push(Math.pow(1 / 3, i));
		// 	}
		// };

		// Legacy
		let splitsCallback = (amount, near, far) =>
		{
			let arr = [];

			for (let i = amount - 1; i >= 0; i--)
			{
				arr.push(Math.pow(1 / 4, i));
			}

			return arr;
		};

		const isMobile = isMobileDevice();

		this.csm = new CSM({
			fov: 80,
			far: isMobile ? 180 : 250,	// maxFar
			lightIntensity: 0.85,
			cascades: isMobile ? 2 : 3,
			shadowMapSize: isMobile ? 1024 : 2048,
			camera: world.camera,
			parent: world.graphicsWorld,
			mode: 'custom',
			customSplitsCallback: splitsCallback
		});
		this.csm.fade = true;
		
		// Warm afternoon sun, soft PCF filtering, one shadow map per cascade. The bias pair is
		// tuned against the low-poly walls: enough to kill acne, small enough to keep contact.
		for (const light of this.csm.lights)
		{
			light.color.setHex(0xfff4e0);
			light.shadow.bias = -0.0005;
			light.shadow.normalBias = 0.02;
			light.shadow.radius = 4;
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