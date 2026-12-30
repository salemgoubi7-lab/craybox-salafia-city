// @types/cannon describes vanilla cannon.js 0.6.x, while the engine ships the
// Sketchbook fork in src/lib/cannon/cannon.js. This augmentation adds the
// members that fork exposes on top of the upstream API.
import 'cannon';

declare module 'cannon' {
	interface Vec3 {
		length(): number;
	}

	interface World {
		removeBody(body: Body): void;
		raycastClosest(from: Vec3, to: Vec3, options: any, result?: any): boolean;
	}

	interface Body {
		previousPosition: Vec3;
		interpolatedPosition: Vec3;
		previousQuaternion: Quaternion;
		interpolatedQuaternion: Quaternion;
	}

	interface Shape {
		collisionFilterGroup: number;
		collisionFilterMask: number;
	}

	interface RaycastVehicle {
		numWheelsOnGround: number;
		addWheel(options?: IWheelInfoOptions): number;
	}

	interface IRaycastVehicleOptions {
		indexUpAxis?: number;
		indexRightAxis?: number;
		indexForwardAxis?: number;
	}

	interface IWheelInfoOptions {
		worldTransform?: any;
	}
}
