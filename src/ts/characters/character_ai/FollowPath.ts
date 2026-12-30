import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as Utils from '../../core/FunctionLibrary';

import { FollowTarget } from './FollowTarget';
import { ICharacterAI } from '../../interfaces/ICharacterAI';
import { PathNode } from '../../world/PathNode';
import { Vehicle } from '../../vehicles/Vehicle';

const _fpSource = new THREE.Vector3();
const _fpTarget = new THREE.Vector3();
const _fpView = new THREE.Vector3();
const _fpNext = new THREE.Vector3();
const _fpViewNorm = new THREE.Vector3();
const _fpWorldPos = new THREE.Vector3();

export class FollowPath extends FollowTarget implements ICharacterAI
{
	public nodeRadius: number;
	public reverse: boolean = false;

	private staleTimer: number = 0;
	private targetNode: PathNode;

	constructor(firstNode: PathNode, nodeRadius: number)
	{
		super(firstNode.object, 0);
		this.nodeRadius = nodeRadius;
		this.targetNode = firstNode;
	}

	public update(timeStep: number): void
	{
		super.update(timeStep);

		this.character.getWorldPosition(_fpSource);
		this.target.getWorldPosition(_fpTarget);
		_fpView.subVectors(_fpTarget, _fpSource);
		_fpView.y = 0;

		_fpNext.subVectors(this.targetNode.nextNode.object.position, this.targetNode.object.position);
		_fpNext.y = 0;
		_fpNext.normalize();
		_fpViewNorm.copy(_fpView).normalize();
		let slowDownAngle = _fpViewNorm.dot(_fpNext);
		let speed = (this.character.controlledObject as unknown as Vehicle).collision.velocity.length();

		// console.log(slowDownAngle, _fpView.length(), speed);
		if ((slowDownAngle < 0.7 && _fpView.length() < 50 && speed > 10))
		{
			this.character.controlledObject.triggerAction('reverse', true);
			this.character.controlledObject.triggerAction('throttle', false);
		}

		if (speed < 1 || (this.character.controlledObject as unknown as Vehicle).rayCastVehicle.numWheelsOnGround === 0) this.staleTimer += timeStep;
		else this.staleTimer = 0;
		if (this.staleTimer > 5)
		{
			this.targetNode.object.getWorldPosition(_fpWorldPos);
			_fpWorldPos.y += 3;
			const veh = this.character.controlledObject as unknown as Vehicle;
			veh.collision.position.set(_fpWorldPos.x, _fpWorldPos.y, _fpWorldPos.z);
			veh.collision.interpolatedPosition.set(_fpWorldPos.x, _fpWorldPos.y, _fpWorldPos.z);
			veh.collision.angularVelocity.setZero();
			veh.collision.quaternion.copy(veh.collision.initQuaternion);
			this.staleTimer = 0;
		}

		if (_fpView.length() < this.nodeRadius) 
		{
			if (this.reverse)
			{
				super.setTarget(this.targetNode.previousNode.object);
				this.targetNode = this.targetNode.previousNode;
			}
			else
			{
				super.setTarget(this.targetNode.nextNode.object);
				this.targetNode = this.targetNode.nextNode;
			}
		}
	}
}