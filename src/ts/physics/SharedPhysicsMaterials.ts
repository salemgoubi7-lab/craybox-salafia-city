import * as CANNON from 'cannon';

const cannonMaterialCache = new Map<string, CANNON.Material>();

/**
 * Reuses a single CANNON.Material instance per (prefix, friction) pair instead of
 * creating 376+ duplicate physics materials across static world colliders.
 */
export function getSharedCannonMaterial(prefix: string, friction: number): CANNON.Material {
	const key = `${prefix}:${friction.toFixed(4)}`;
	let mat = cannonMaterialCache.get(key);
	if (!mat) {
		mat = new CANNON.Material(prefix);
		mat.friction = friction;
		cannonMaterialCache.set(key, mat);
	}
	return mat;
}
