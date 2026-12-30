import * as THREE from 'three';

export interface MemoryFormatResult {
	mb: number;
	label: string;
}

export interface TextureOptimizationStats {
	deduplicatedCount: number;
	downsampledCount: number;
	estimatedSavedBytes: number;
}

/**
 * Pure helper: estimates GPU VRAM bytes for a 2D RGBA8 texture with mipmaps (~4/3 overhead).
 */
export function estimateTextureVRAMBytes(width: number, height: number, includeMipmaps: boolean = true): number {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return 0;
	}
	const base = width * height * 4;
	return includeMipmaps ? Math.round((base * 4) / 3) : base;
}

/**
 * Pure helper: estimates GPU VRAM bytes for CSM shadow maps.
 */
export function estimateShadowMapVRAMBytes(cascades: number, shadowMapSize: number): number {
	if (cascades <= 0 || shadowMapSize <= 0) return 0;
	return cascades * shadowMapSize * shadowMapSize * 4;
}

/**
 * Pure helper: computes downsampled dimensions keeping aspect ratio and power-of-two friendly max size.
 */
export function computeDownsampledSize(width: number, height: number, maxDim: number): { width: number; height: number; changed: boolean } {
	if (width <= 0 || height <= 0 || maxDim <= 0 || (width <= maxDim && height <= maxDim)) {
		return { width, height, changed: false };
	}
	const scale = maxDim / Math.max(width, height);
	const nextW = Math.max(1, Math.round(width * scale));
	const nextH = Math.max(1, Math.round(height * scale));
	return { width: nextW, height: nextH, changed: nextW !== width || nextH !== height };
}

/**
 * Pure helper: formats bytes as MB string with 1 decimal.
 */
export function formatMB(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
	return `${(bytes / 1048576).toFixed(1)} MB`;
}

/**
 * Single source of truth for mobile / touch device detection.
 */
export function isMobileDevice(): boolean {
	if (typeof window === 'undefined') return false;
	return (
		(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
		(typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0) ||
		Math.min(window.screen.width, window.screen.height) <= 820
	);
}

// --- Shared caches to eliminate duplicate GPU textures, materials, and physics materials ---

const textureByFingerprint = new Map<string, THREE.Texture>();
const imageFingerprintCache = new WeakMap<object, string>();
const materialCache = new Map<string, THREE.MeshPhongMaterial>();

const optimizationStats: TextureOptimizationStats = {
	deduplicatedCount: 0,
	downsampledCount: 0,
	estimatedSavedBytes: 0,
};

export function getTextureOptimizationStats(): TextureOptimizationStats {
	return { ...optimizationStats };
}

function getImageFingerprint(image: any): string | null {
	if (!image || typeof image !== 'object') return null;
	const cached = imageFingerprintCache.get(image);
	if (cached) return cached;

	const w = image.width || image.videoWidth || 0;
	const h = image.height || image.videoHeight || 0;
	if (w <= 0 || h <= 0) return null;

	try {
		if (typeof document === 'undefined') return null;
		const canvas = document.createElement('canvas');
		const sampleSize = 16;
		canvas.width = sampleSize;
		canvas.height = sampleSize;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(image, 0, 0, sampleSize, sampleSize);
		const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

		// FNV-1a 32-bit hash over the downsampled RGBA signature
		let hash = 0x811c9dc5;
		for (let i = 0; i < data.length; i += 2) {
			hash ^= data[i];
			hash = Math.imul(hash, 0x01000193);
		}
		const key = `${w}x${h}:${(hash >>> 0).toString(16)}`;
		imageFingerprintCache.set(image, key);
		return key;
	} catch {
		return null;
	}
}

function downsampleTextureIfNeeded(tex: THREE.Texture, maxDim: number): void {
	const img: any = tex.image;
	if (!img || typeof document === 'undefined') return;
	const w = img.width || 0;
	const h = img.height || 0;
	const target = computeDownsampledSize(w, h, maxDim);
	if (!target.changed) return;

	try {
		const canvas = document.createElement('canvas');
		canvas.width = target.width;
		canvas.height = target.height;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(img, 0, 0, target.width, target.height);

		const saved = estimateTextureVRAMBytes(w, h) - estimateTextureVRAMBytes(target.width, target.height);
		optimizationStats.downsampledCount++;
		optimizationStats.estimatedSavedBytes += Math.max(0, saved);

		tex.image = canvas;
		tex.needsUpdate = true;
	} catch {
		// Leave original texture untouched if canvas draw fails
	}
}

/**
 * Deduplicates identical GLTF texture uploads (e.g. world.glb's 2K Concrete_Polished duplicated 6x)
 * and optionally downsamples oversized textures on mobile devices.
 */
export function optimizeAndDeduplicateTexture(
	tex: THREE.Texture | null | undefined,
	isAoMap: boolean,
	mobile: boolean
): THREE.Texture | null {
	if (!tex) return null;

	const maxDim = mobile ? (isAoMap ? 512 : 1024) : 2048;
	const fingerprint = getImageFingerprint(tex.image);

	if (fingerprint) {
		const cacheKey = `${fingerprint}|${isAoMap ? 'ao' : 'map'}|${tex.wrapS},${tex.wrapT}|${tex.flipY ? 1 : 0}|${maxDim}`;
		const existing = textureByFingerprint.get(cacheKey);
		if (existing) {
			if (existing !== tex) {
				const img: any = tex.image;
				if (img?.width && img?.height) {
					optimizationStats.deduplicatedCount++;
					optimizationStats.estimatedSavedBytes += estimateTextureVRAMBytes(img.width, img.height);
				}
				tex.dispose();
			}
			return existing;
		}

		if (mobile) {
			downsampleTextureIfNeeded(tex, maxDim);
		}
		tex.anisotropy = mobile ? 1 : 4;
		textureByFingerprint.set(cacheKey, tex);
		return tex;
	}

	if (mobile) {
		downsampleTextureIfNeeded(tex, maxDim);
	}
	tex.anisotropy = mobile ? 1 : 4;
	return tex;
}

/**
 * Returns a shared MeshPhongMaterial for identical GLTF material definitions so
 * 306 world meshes reuse ~19 materials instead of allocating 200+ duplicate materials & shader programs.
 */
export function getSharedPhongMaterial(originalMat: any, mobile: boolean): THREE.MeshPhongMaterial {
	const map = optimizeAndDeduplicateTexture(originalMat.map, false, mobile);
	const aoMap = optimizeAndDeduplicateTexture(originalMat.aoMap, true, mobile);

	const key = [
		originalMat.name || '',
		map ? map.uuid : 'nomap',
		aoMap ? aoMap.uuid : 'noao',
		originalMat.transparent ? '1' : '0',
		originalMat.skinning ? '1' : '0',
	].join('|');

	let cached = materialCache.get(key);
	if (!cached) {
		cached = new THREE.MeshPhongMaterial();
		cached.shininess = 0;
		cached.name = originalMat.name;
		cached.map = map;
		cached.aoMap = aoMap;
		cached.transparent = originalMat.transparent;
		cached.skinning = originalMat.skinning;
		materialCache.set(key, cached);
	}
	return cached;
}

/**
 * Checks whether a material/texture/geometry is protected by the shared cache.
 */
export function isSharedCachedMaterial(mat: THREE.Material): boolean {
	return materialCache.size > 0 && Array.from(materialCache.values()).indexOf(mat as THREE.MeshPhongMaterial) !== -1;
}

/**
 * Safely disposes non-shared geometries and materials under an Object3D subtree.
 * Never disposes resources belonging to the shared texture/material cache.
 */
export function disposeUnsharedResources(
	root: THREE.Object3D,
	protectedGeos?: Set<string>,
	protectedMats?: Set<string>
): { disposedGeometries: number; disposedMaterials: number } {
	let disposedGeometries = 0;
	let disposedMaterials = 0;
	const seenGeos = new Set<string>();
	const seenMats = new Set<string>();

	root.traverse((obj: any) => {
		if (!obj.isMesh) return;

		if (obj.geometry && typeof obj.geometry.dispose === 'function') {
			const gid = obj.geometry.uuid;
			if (!seenGeos.has(gid) && (!protectedGeos || !protectedGeos.has(gid))) {
				seenGeos.add(gid);
				obj.geometry.dispose();
				disposedGeometries++;
			}
		}

		if (obj.material) {
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			for (const mat of mats) {
				if (!mat) continue;
				const mid = mat.uuid;
				if (!seenMats.has(mid) && (!protectedMats || !protectedMats.has(mid)) && !isSharedCachedMaterial(mat)) {
					seenMats.add(mid);
					if (mat.map && typeof mat.map.dispose === 'function') mat.map.dispose();
					if (mat.aoMap && typeof mat.aoMap.dispose === 'function') mat.aoMap.dispose();
					if (typeof mat.dispose === 'function') mat.dispose();
					disposedMaterials++;
				}
			}
		}
	});

	return { disposedGeometries, disposedMaterials };
}
