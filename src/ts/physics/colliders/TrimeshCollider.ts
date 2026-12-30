import * as CANNON from 'cannon';
import * as Utils from '../../core/FunctionLibrary';
import { getSharedCannonMaterial } from '../SharedPhysicsMaterials';
import {ICollider} from '../../interfaces/ICollider';
import {Object3D} from 'three';
import { threeToCannon } from '../../../lib/utils/three-to-cannon';

export class TrimeshCollider implements ICollider
{
	public mesh: any;
	public options: any;
	public body: CANNON.Body;
	public debugModel: any;

	constructor(mesh: Object3D, options: any)
	{
		this.mesh = mesh;

		let defaults = {
			mass: 0,
			position: mesh.position,
			rotation: mesh.quaternion,
			friction: 0.3
		};
		options = Utils.setDefaults(options, defaults);
		this.options = options;

		const mat = getSharedCannonMaterial('triMat', options.friction);

		let shape = threeToCannon(mesh, {type: threeToCannon.Type.MESH});

		// Add phys body
		let physBox = new CANNON.Body({
			mass: options.mass,
			position: options.position,
			quaternion: options.rotation,
			shape: shape
		});

		physBox.material = mat;

		this.body = physBox;
		// Release mesh reference after physics shape extraction so scene cleanup cannot leak it
		this.mesh = null;
	}
}