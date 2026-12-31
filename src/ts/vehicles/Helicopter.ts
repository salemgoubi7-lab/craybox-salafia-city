import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as Utils from '../core/FunctionLibrary';

import { Vehicle } from './Vehicle';
import { IControllable } from '../interfaces/IControllable';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { KeyBinding } from '../core/KeyBinding';
import { World } from '../world/World';
import { EntityType } from '../enums/EntityType';

const _heliQuat = new THREE.Quaternion();
const _heliRight = new THREE.Vector3();
const _heliGlobalUp = new THREE.Vector3(0, 1, 0);
const _heliUp = new THREE.Vector3();
const _heliForward = new THREE.Vector3();
const _heliVertDamping = new THREE.Vector3();
const _heliVertStab = new THREE.Vector3();
const _heliRotStabQuat = new THREE.Quaternion();
const _heliRotStabEuler = new THREE.Euler();

export class Helicopter extends Vehicle implements IControllable, IWorldEntity
{
	public entityType: EntityType = EntityType.Helicopter;
	public rotors: THREE.Object3D[] = [];
	private enginePower: number = 0;

	constructor(gltf: any)
	{
		super(gltf);

		this.readHelicopterData(gltf);

		this.collision.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };

		this.actions = {
			'ascend': new KeyBinding('ShiftLeft'),
			'descend': new KeyBinding('Space'),
			'pitchUp': new KeyBinding('KeyS'),
			'pitchDown': new KeyBinding('KeyW'),
			'yawLeft': new KeyBinding('KeyQ'),
			'yawRight': new KeyBinding('KeyE'),
			'rollLeft': new KeyBinding('KeyA'),
			'rollRight': new KeyBinding('KeyD'),
			'exitVehicle': new KeyBinding('KeyF'),
			'seat_switch': new KeyBinding('KeyX'),
			'view': new KeyBinding('KeyV'),
		};
	}

	public noDirectionPressed(): boolean
	{
		let result = 
		!this.actions.ascend.isPressed &&
		!this.actions.descend.isPressed;

		return result;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);
		
		// Rotors visuals
		if (this.controllingCharacter !== undefined)
		{
			if (this.enginePower < 1) this.enginePower += timeStep * 0.2;
			if (this.enginePower > 1) this.enginePower = 1;
		}
		else
		{
			if (this.enginePower > 0) this.enginePower -= timeStep * 0.06;
			if (this.enginePower < 0) this.enginePower = 0;
		}

		this.rotors.forEach((rotor) =>
		{
			rotor.rotateX(this.enginePower * timeStep * 30);
		});
	}

	public onInputChange(): void
	{
		super.onInputChange();

		if (this.actions.exitVehicle.justPressed && this.controllingCharacter !== undefined)
		{
			this.forceCharacterOut();
		}
		if (this.actions.view.justPressed)
		{
			this.toggleFirstPersonView();
		}
	}

	public physicsPreStep(body: CANNON.Body, heli: Helicopter): void
	{
		_heliQuat.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
		_heliRight.set(1, 0, 0).applyQuaternion(_heliQuat);
		_heliUp.set(0, 1, 0).applyQuaternion(_heliQuat);
		_heliForward.set(0, 0, 1).applyQuaternion(_heliQuat);

		const right = _heliRight;
		const up = _heliUp;
		const forward = _heliForward;
		
		// Throttle
		if (heli.actions.ascend.isPressed)
		{
			body.velocity.x += up.x * 0.15 * this.enginePower;
			body.velocity.y += up.y * 0.15 * this.enginePower;
			body.velocity.z += up.z * 0.15 * this.enginePower;
		}
		if (heli.actions.descend.isPressed)
		{
			body.velocity.x -= up.x * 0.15 * this.enginePower;
			body.velocity.y -= up.y * 0.15 * this.enginePower;
			body.velocity.z -= up.z * 0.15 * this.enginePower;
		}

		// Vertical stabilization
		let gravity = heli.world.physicsWorld.gravity;
		let gravityCompensation = Math.sqrt(gravity.x * gravity.x + gravity.y * gravity.y + gravity.z * gravity.z);
		gravityCompensation *= heli.world.physicsFrameTime;
		gravityCompensation *= 0.98;
		let dot = _heliGlobalUp.dot(up);
		gravityCompensation *= Math.sqrt(THREE.MathUtils.clamp(dot, 0, 1));

		_heliVertDamping.set(0, body.velocity.y * -0.01, 0);
		_heliVertStab.copy(up).multiplyScalar(gravityCompensation).add(_heliVertDamping).multiplyScalar(heli.enginePower);

		body.velocity.x += _heliVertStab.x;
		body.velocity.y += _heliVertStab.y;
		body.velocity.z += _heliVertStab.z;

		// Positional damping
		body.velocity.x *= THREE.MathUtils.lerp(1, 0.995, this.enginePower);
		body.velocity.z *= THREE.MathUtils.lerp(1, 0.995, this.enginePower);

		// Rotation stabilization
		if (this.controllingCharacter !== undefined)
		{
			_heliRotStabQuat.setFromUnitVectors(up, _heliGlobalUp);
			_heliRotStabQuat.x *= 0.3;
			_heliRotStabQuat.y *= 0.3;
			_heliRotStabQuat.z *= 0.3;
			_heliRotStabQuat.w *= 0.3;
			_heliRotStabEuler.setFromQuaternion(_heliRotStabQuat);
			
			body.angularVelocity.x += _heliRotStabEuler.x * this.enginePower;
			body.angularVelocity.y += _heliRotStabEuler.y * this.enginePower;
			body.angularVelocity.z += _heliRotStabEuler.z * this.enginePower;
		}

		// Pitch
		if (heli.actions.pitchUp.isPressed)
		{
			body.angularVelocity.x -= right.x * 0.07 * this.enginePower;
			body.angularVelocity.y -= right.y * 0.07 * this.enginePower;
			body.angularVelocity.z -= right.z * 0.07 * this.enginePower;
		}
		if (heli.actions.pitchDown.isPressed)
		{
			body.angularVelocity.x += right.x * 0.07 * this.enginePower;
			body.angularVelocity.y += right.y * 0.07 * this.enginePower;
			body.angularVelocity.z += right.z * 0.07 * this.enginePower;
		}

		// Yaw
		if (heli.actions.yawLeft.isPressed)
		{
			body.angularVelocity.x += up.x * 0.07 * this.enginePower;
			body.angularVelocity.y += up.y * 0.07 * this.enginePower;
			body.angularVelocity.z += up.z * 0.07 * this.enginePower;
		}
		if (heli.actions.yawRight.isPressed)
		{
			body.angularVelocity.x -= up.x * 0.07 * this.enginePower;
			body.angularVelocity.y -= up.y * 0.07 * this.enginePower;
			body.angularVelocity.z -= up.z * 0.07 * this.enginePower;
		}

		// Roll
		if (heli.actions.rollLeft.isPressed)
		{
			body.angularVelocity.x -= forward.x * 0.07 * this.enginePower;
			body.angularVelocity.y -= forward.y * 0.07 * this.enginePower;
			body.angularVelocity.z -= forward.z * 0.07 * this.enginePower;
		}
		if (heli.actions.rollRight.isPressed)
		{
			body.angularVelocity.x += forward.x * 0.07 * this.enginePower;
			body.angularVelocity.y += forward.y * 0.07 * this.enginePower;
			body.angularVelocity.z += forward.z * 0.07 * this.enginePower;
		}

		// Angular damping
		body.angularVelocity.x *= 0.97;
		body.angularVelocity.y *= 0.97;
		body.angularVelocity.z *= 0.97;

		// Clamp minimum landing altitude to actual terrain height (and sea level) so the helicopter never sinks
		const terrainY = heli.world && typeof heli.world.getTerrainHeightAt === 'function'
			? heli.world.getTerrainHeightAt(body.position.x, body.position.z)
			: 0;
		const waterY = heli.world && typeof heli.world.waterLevel === 'number'
			? heli.world.waterLevel
			: 0;
		const minFloorY = Math.max(terrainY, waterY) + 1.6;
		if (body.position.y < minFloorY)
		{
			body.position.y = minFloorY;
			if (body.velocity.y < 0) body.velocity.y = 0;
			body.velocity.x *= 0.9;
			body.velocity.z *= 0.9;
		}
	}

	public readHelicopterData(gltf: any): void
	{
		gltf.scene.traverse((child) => {
			if (child.hasOwnProperty('userData'))
			{
				if (child.userData.hasOwnProperty('data'))
				{
					if (child.userData.data === 'rotor')
					{
						this.rotors.push(child);
					}
				}
			}
		});
	}

	public inputReceiverInit(): void
	{
		super.inputReceiverInit();

		this.world.updateControls([
			{
				keys: ['Shift'],
				desc: 'Ascend'
			},
			{
				keys: ['Space'],
				desc: 'Descend'
			},
			{
				keys: ['W', 'S'],
				desc: 'Pitch'
			},
			{
				keys: ['Q', 'E'],
				desc: 'Yaw'
			},
			{
				keys: ['A', 'D'],
				desc: 'Roll'
			},
			{
				keys: ['V'],
				desc: 'View select'
			},
			{
				keys: ['F'],
				desc: 'Exit vehicle'
			},
			{
				keys: ['Shift', '+', 'R'],
				desc: 'Respawn'
			},
			{
				keys: ['Shift', '+', 'C'],
				desc: 'Free camera'
			},
		]);
	}
}