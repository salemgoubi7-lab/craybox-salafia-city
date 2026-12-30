import * as THREE from 'three';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import * as Utils from '../../core/FunctionLibrary';
import { Vehicle } from '../../vehicles/Vehicle';
import { Character } from '../Character';
import { Car } from '../../vehicles/Car';
import { EntityType } from '../../enums/EntityType';

const _ftSource = new THREE.Vector3();
const _ftTarget = new THREE.Vector3();
const _ftView = new THREE.Vector3();
const _ftForward = new THREE.Vector3();
const _ftVel = new THREE.Vector3();

export class FollowTarget implements ICharacterAI
{
	public character: Character;
	public isTargetReached: boolean;

	public target: THREE.Object3D;
	private stopDistance: number;

	constructor(target: THREE.Object3D, stopDistance: number = 1.3)
	{
		this.target = target;
		this.stopDistance = stopDistance;
	}

	public setTarget(target: THREE.Object3D): void
	{
		this.target = target;
	}

	public update(timeStep: number): void
	{
		if (this.character.controlledObject !== undefined)
		{
			this.character.getWorldPosition(_ftSource);
			this.target.getWorldPosition(_ftTarget);

			_ftView.subVectors(_ftTarget, _ftSource);

			// Follow character
			if (_ftView.length() > this.stopDistance)
			{
				this.isTargetReached = false;
			}
			else
			{
				this.isTargetReached = true;
			}

			_ftForward.set(0, 0, 1).applyQuaternion((this.character.controlledObject as unknown as THREE.Object3D).quaternion);
			_ftView.y = 0;
			_ftView.normalize();
			let angle = Utils.getSignedAngleBetweenVectors(_ftForward, _ftView);

			const vehBody = (this.character.controlledObject as unknown as Vehicle).collision;
			_ftVel.set(vehBody.velocity.x, vehBody.velocity.y, vehBody.velocity.z);
			let goingForward = _ftForward.dot(_ftVel) > 0;
			let speed = vehBody.velocity.length();

			if (_ftForward.dot(_ftView) < 0.0)
			{
				this.character.controlledObject.triggerAction('reverse', true);
				this.character.controlledObject.triggerAction('throttle', false);
			}
			else
			{
				this.character.controlledObject.triggerAction('throttle', true);
				this.character.controlledObject.triggerAction('reverse', false);
			}

			if (Math.abs(angle) > 0.15)
			{
				if (_ftForward.dot(_ftView) > 0 || goingForward)
				{
					if (angle > 0)
					{
						this.character.controlledObject.triggerAction('left', true);
						this.character.controlledObject.triggerAction('right', false);
					}
					else
					{
						this.character.controlledObject.triggerAction('right', true);
						this.character.controlledObject.triggerAction('left', false);
					}
				}
				else
				{
					if (angle > 0)
					{
						this.character.controlledObject.triggerAction('right', true);
						this.character.controlledObject.triggerAction('left', false);
					}
					else
					{
						this.character.controlledObject.triggerAction('left', true);
						this.character.controlledObject.triggerAction('right', false);
					}
				}
			}
			else
			{
				this.character.controlledObject.triggerAction('left', false);
				this.character.controlledObject.triggerAction('right', false);
			}
		}
		else
		{
			_ftView.subVectors(this.target.position, this.character.position);
			this.character.setViewVector(_ftView);

			// Follow character
			if (_ftView.length() > this.stopDistance)
			{
				this.isTargetReached = false;
				this.character.triggerAction('up', true);
			}
			// Stand still
			else
			{
				this.isTargetReached = true;
				this.character.triggerAction('up', false);
	
				// Look at character
				this.character.setOrientation(_ftView);
			}
		}
	}
}