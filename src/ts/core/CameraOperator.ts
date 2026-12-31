import * as THREE from 'three';
import * as CANNON from 'cannon';
import * as Utils from './FunctionLibrary';
import { CollisionGroups } from '../enums/CollisionGroups';
import { World } from '../world/World';
import { IInputReceiver } from '../interfaces/IInputReceiver';
import { KeyBinding } from './KeyBinding';
import { Character } from '../characters/Character';
import * as _ from 'lodash';
import { IUpdatable } from '../interfaces/IUpdatable';

const _camNewPos = new THREE.Vector3();
const _camDesired = new THREE.Vector3();
const _camRayFrom = new CANNON.Vec3();
const _camRayTo = new CANNON.Vec3();
const _camRayOptions = { collisionFilterMask: CollisionGroups.Default, skipBackfaces: true };
/** Keeps the near plane (0.12 m) out of the wall the camera is pressed against. */
const CAMERA_WALL_MARGIN = 0.25;
/** Camera never dips below the surface under it by less than this. */
const CAMERA_GROUND_MARGIN = 0.55;
/** Lateral sample radius approximating the near-plane half-width on steep slopes. */
const CAMERA_FRUSTUM_SAMPLE = 0.3;

export class CameraOperator implements IInputReceiver, IUpdatable
{
	public updateOrder: number = 4;

	public world: World;
	public camera: THREE.Camera;
	public target: THREE.Vector3;
	public sensitivity: THREE.Vector2;
	public radius: number = 1;
	public theta: number;
	public phi: number;
	public onMouseDownPosition: THREE.Vector2;
	public onMouseDownTheta: any;
	public onMouseDownPhi: any;
	public targetRadius: number = 1;

	public movementSpeed: number;
	public actions: { [action: string]: KeyBinding };

	public upVelocity: number = 0;
	public forwardVelocity: number = 0;
	public rightVelocity: number = 0;

	public followMode: boolean = false;

	public characterCaller: Character;

	/** Last surface height under the camera, refreshed every second frame. */
	private groundY: number = 0;
	private frame: number = 0;
	private rayResult: CANNON.RaycastResult = new CANNON.RaycastResult();

	constructor(world: World, camera: THREE.Camera, sensitivityX: number = 1, sensitivityY: number = sensitivityX * 0.8)
	{
		this.world = world;
		this.camera = camera;
		this.target = new THREE.Vector3();
		this.sensitivity = new THREE.Vector2(sensitivityX, sensitivityY);

		this.movementSpeed = 0.06;
		this.radius = 3;
		this.theta = 0;
		this.phi = 0;

		this.onMouseDownPosition = new THREE.Vector2();
		this.onMouseDownTheta = this.theta;
		this.onMouseDownPhi = this.phi;

		this.actions = {
			'forward': new KeyBinding('KeyW'),
			'back': new KeyBinding('KeyS'),
			'left': new KeyBinding('KeyA'),
			'right': new KeyBinding('KeyD'),
			'up': new KeyBinding('KeyE'),
			'down': new KeyBinding('KeyQ'),
			'fast': new KeyBinding('ShiftLeft'),
		};

		world.registerUpdatable(this);
	}

	public setSensitivity(sensitivityX: number, sensitivityY: number = sensitivityX): void
	{
		this.sensitivity = new THREE.Vector2(sensitivityX, sensitivityY);
	}

	public setRadius(value: number, instantly: boolean = false): void
	{
		this.targetRadius = Math.max(0.001, value);
		if (instantly === true)
		{
			this.radius = value;
		}
	}

	public move(deltaX: number, deltaY: number): void
	{
		this.theta -= deltaX * (this.sensitivity.x / 2);
		this.theta %= 360;
		this.phi += deltaY * (this.sensitivity.y / 2);
		this.phi = Math.min(85, Math.max(-85, this.phi));
	}

	public update(timeScale: number): void
	{
		if (this.followMode === true)
		{
			this.camera.position.y = THREE.MathUtils.clamp(this.camera.position.y, this.target.y, Number.POSITIVE_INFINITY);
			this.camera.lookAt(this.target);
			_camNewPos.subVectors(this.camera.position, this.target).normalize().multiplyScalar(this.targetRadius).add(this.target);
			this.clampAboveGround(_camNewPos);
			this.camera.position.copy(_camNewPos);
		}
		else
		{
			this.radius = THREE.MathUtils.lerp(this.radius, this.targetRadius, 0.1);

			_camDesired.set(
				this.target.x + this.radius * Math.sin(this.theta * Math.PI / 180) * Math.cos(this.phi * Math.PI / 180),
				this.target.y + this.radius * Math.sin(this.phi * Math.PI / 180),
				this.target.z + this.radius * Math.cos(this.theta * Math.PI / 180) * Math.cos(this.phi * Math.PI / 180)
			);

			this.resolveWallCollision(_camDesired);
			this.clampAboveGround(_camDesired);

			this.camera.position.copy(_camDesired);
			this.camera.updateMatrix();
			this.camera.lookAt(this.target);
		}
	}

	/**
	 * One cheap ray from the character to the desired camera spot. A hit pulls the camera to
	 * 25 cm in front of the wall so it never enters a facade, roof or the overpass deck.
	 */
	private resolveWallCollision(desired: THREE.Vector3): void
	{
		const dx = desired.x - this.target.x;
		const dy = desired.y - this.target.y;
		const dz = desired.z - this.target.z;
		const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
		if (distance < 1e-3) return;

		_camRayFrom.set(this.target.x, this.target.y, this.target.z);
		_camRayTo.set(desired.x, desired.y, desired.z);
		if (!this.world.physicsWorld.raycastClosest(_camRayFrom, _camRayTo, _camRayOptions, this.rayResult)) return;

		const hit = this.rayResult.hitPointWorld;
		const hx = hit.x - this.target.x;
		const hy = hit.y - this.target.y;
		const hz = hit.z - this.target.z;
		const hitDist = Math.sqrt(hx * hx + hy * hy + hz * hz);
		const safeDist = Math.max(0.15, hitDist - CAMERA_WALL_MARGIN);
		const invDist = 1 / distance;
		desired.set(
			this.target.x + dx * invDist * safeDist,
			this.target.y + dy * invDist * safeDist,
			this.target.z + dz * invDist * safeDist
		);
	}

	/**
	 * Every-frame terrain + physics floor clamp so the camera can never clip under
	 * steep mountain slopes, floors, or bridge decks.
	 */
	private clampAboveGround(desired: THREE.Vector3): void
	{
		let floorY = -Infinity;

		// Analytic terrain clamp (with lateral frustum samples for steep slopes)
		if (typeof this.world.getTerrainHeightAt === 'function')
		{
			const c = this.world.getTerrainHeightAt(desired.x, desired.z);
			const px = this.world.getTerrainHeightAt(desired.x + CAMERA_FRUSTUM_SAMPLE, desired.z);
			const nx = this.world.getTerrainHeightAt(desired.x - CAMERA_FRUSTUM_SAMPLE, desired.z);
			const pz = this.world.getTerrainHeightAt(desired.x, desired.z + CAMERA_FRUSTUM_SAMPLE);
			const nz = this.world.getTerrainHeightAt(desired.x, desired.z - CAMERA_FRUSTUM_SAMPLE);
			floorY = Math.max(c, px, nx, pz, nz);
		}

		// Downward physics raycast every frame catches bridges, ramps, and solid props.
		// Start just above desired.y so cameras tucked beneath a bridge stay underneath it.
		_camRayFrom.set(desired.x, desired.y + 0.8, desired.z);
		_camRayTo.set(desired.x, desired.y - 6, desired.z);
		if (this.world.physicsWorld.raycastClosest(_camRayFrom, _camRayTo, _camRayOptions, this.rayResult))
		{
			if (this.rayResult.hitPointWorld.y > floorY)
			{
				floorY = this.rayResult.hitPointWorld.y;
			}
		}

		this.groundY = floorY > -Infinity ? floorY : this.groundY;
		if (desired.y < this.groundY + CAMERA_GROUND_MARGIN)
		{
			desired.y = this.groundY + CAMERA_GROUND_MARGIN;
		}
	}

	public handleKeyboardEvent(event: KeyboardEvent, code: string, pressed: boolean): void
	{
		// Free camera
		if (code === 'KeyC' && pressed === true && event.shiftKey === true)
		{
			if (this.characterCaller !== undefined)
			{
				this.world.inputManager.setInputReceiver(this.characterCaller);
				this.characterCaller = undefined;
			}
		}
		else
		{
			for (const action in this.actions) {
				if (this.actions.hasOwnProperty(action)) {
					const binding = this.actions[action];
	
					if (_.includes(binding.eventCodes, code))
					{
						binding.isPressed = pressed;
					}
				}
			}
		}
	}

	public handleMouseWheel(event: WheelEvent, value: number): void
	{
		this.world.scrollTheTimeScale(value);
	}

	public handleMouseButton(event: MouseEvent, code: string, pressed: boolean): void
	{
		for (const action in this.actions) {
			if (this.actions.hasOwnProperty(action)) {
				const binding = this.actions[action];

				if (_.includes(binding.eventCodes, code))
				{
					binding.isPressed = pressed;
				}
			}
		}
	}

	public handleMouseMove(event: MouseEvent, deltaX: number, deltaY: number): void
	{
		this.move(deltaX, deltaY);
	}

	public inputReceiverInit(): void
	{
		this.target.copy(this.camera.position);
		this.setRadius(0, true);
		// this.world.dirLight.target = this.world.camera;

		this.world.updateControls([
			{
				keys: ['W', 'S', 'A', 'D'],
				desc: 'Move around'
			},
			{
				keys: ['E', 'Q'],
				desc: 'Move up / down'
			},
			{
				keys: ['Shift'],
				desc: 'Speed up'
			},
			{
				keys: ['Shift', '+', 'C'],
				desc: 'Exit free camera mode'
			},
		]);
	}

	public inputReceiverUpdate(timeStep: number): void
	{
		// Set fly speed
		let speed = this.movementSpeed * (this.actions.fast.isPressed ? timeStep * 600 : timeStep * 60);

		const up = Utils.getUp(this.camera);
		const right = Utils.getRight(this.camera);
		const forward = Utils.getBack(this.camera);

		this.upVelocity = THREE.MathUtils.lerp(this.upVelocity, +this.actions.up.isPressed - +this.actions.down.isPressed, 0.3);
		this.forwardVelocity = THREE.MathUtils.lerp(this.forwardVelocity, +this.actions.forward.isPressed - +this.actions.back.isPressed, 0.3);
		this.rightVelocity = THREE.MathUtils.lerp(this.rightVelocity, +this.actions.right.isPressed - +this.actions.left.isPressed, 0.3);

		this.target.add(up.multiplyScalar(speed * this.upVelocity));
		this.target.add(forward.multiplyScalar(speed * this.forwardVelocity));
		this.target.add(right.multiplyScalar(speed * this.rightVelocity));
	}
}