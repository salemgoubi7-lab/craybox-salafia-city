import * as THREE from 'three';

import { World } from './World';
import { WaterShader } from '../../lib/shaders/WaterShader';
import { IUpdatable } from '../interfaces/IUpdatable';
import { isMobileDevice } from '../core/MemoryManager';

const _oceanLightDir = new THREE.Vector3();

export class Ocean implements IUpdatable
{
	public updateOrder: number = 10;
	public material: THREE.ShaderMaterial;

	private world: World;

	constructor(object: any, world: World)
	{
		this.world = world;

		let uniforms = THREE.UniformsUtils.clone(WaterShader.uniforms);
		uniforms.iResolution.value.x = window.innerWidth;
		uniforms.iResolution.value.y = window.innerHeight;

		let fragmentShader = WaterShader.fragmentShader;
		if (isMobileDevice())
		{
			// Cut mobile per-pixel procedural noise evaluations by >60% while preserving wave look
			fragmentShader = fragmentShader
				.replace('const int NUM_STEPS = 8;', 'const int NUM_STEPS = 5;')
				.replace('const int ITER_GEOMETRY = 3;', 'const int ITER_GEOMETRY = 2;')
				.replace('const int ITER_FRAGMENT = 5;', 'const int ITER_FRAGMENT = 3;');
		}

		this.material = new THREE.ShaderMaterial({
			uniforms: uniforms,
			fragmentShader,
			vertexShader: WaterShader.vertexShader,
		});

		object.material = this.material;
		object.material.transparent = true;
	}

	public update(timeStep: number): void
	{
		this.material.uniforms.cameraPos.value.copy(this.world.camera.position);
		_oceanLightDir.copy(this.world.sky.sunPosition).normalize();
		this.material.uniforms.lightDir.value.copy(_oceanLightDir);
		this.material.uniforms.iGlobalTime.value += timeStep;
	}

	public resize(width: number, height: number): void
	{
		if (this.material?.uniforms?.iResolution?.value)
		{
			this.material.uniforms.iResolution.value.x = width;
			this.material.uniforms.iResolution.value.y = height;
		}
	}
}