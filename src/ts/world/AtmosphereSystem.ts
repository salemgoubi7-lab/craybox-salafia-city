import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky';
import { IUpdatable } from '../interfaces/IUpdatable';
import { EngineSky } from './Sky';

/**
 * Cinematic atmosphere built ONLY on official three.js addons:
 *
 * - Sky addon (Preetham physical sky shader): sun disc + Rayleigh/Mie
 *   scattering, driven by a 0..24 h time-of-day clock. At night the Sky
 *   shader itself goes dark; a separate star dome + moon sprite take over.
 * - The engine's existing Sky (CSM sun light + hemisphere/ambient) is driven
 *   by the same clock: sun colour/intensity follow elevation, at night the
 *   CSM light becomes faint blue moonlight.
 * - FogExp2 colour locked to the horizon colour each time the clock changes.
 * - Quick presets on keys 1-4: dawn / noon / golden hour / night.
 * - Debug/QA API on window.ATMOSPHERE: setTimeOfDay, getTimeOfDay,
 *   setTimeScale, jumpToPreset, getSunDirection.
 *
 * No hand-written sky/water shaders in this file — the official addons do
 * the rendering; this class only integrates and animates their parameters.
 */

const DAY_START = 6.0;
const DAY_END = 18.4;

const PRESETS: Record<string, number> = {
	dawn: 6.4,
	noon: 12.5,
	golden: 18.05,
	night: 21.5,
};

function clamp01(v: number): number {
	return Math.max(0, Math.min(1, v));
}

function smoothstep(a: number, b: number, x: number): number {
	const t = clamp01((x - a) / (b - a));
	return t * t * (3 - 2 * t);
}

function track(keys: [number, number][], hour: number): number {
	const h = ((hour % 24) + 24) % 24;
	for (let i = 0; i < keys.length; i += 1) {
		const [h0, v0] = keys[i];
		const [h1, v1] = keys[(i + 1) % keys.length];
		const end = h1 <= h0 ? h1 + 24 : h1;
		const hh = h < h0 ? h + 24 : h;
		if (hh >= h0 && hh <= end) {
			const t = end === h0 ? 0 : (hh - h0) / (end - h0);
			return v0 + (v1 - v0) * t;
		}
	}
	return keys[0][1];
}

function trackColor(keys: [number, THREE.Color][], hour: number, out: THREE.Color): THREE.Color {
	const h = ((hour % 24) + 24) % 24;
	for (let i = 0; i < keys.length; i += 1) {
		const [h0, c0] = keys[i];
		const [h1, c1] = keys[(i + 1) % keys.length];
		const end = h1 <= h0 ? h1 + 24 : h1;
		const hh = h < h0 ? h + 24 : h;
		if (hh >= h0 && hh <= end) {
			const t = end === h0 ? 0 : (hh - h0) / (end - h0);
			out.copy(c0).lerp(c1, t);
			return out;
		}
	}
	out.copy(keys[0][1]);
	return out;
}

const C = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();

/* Star dome: official Points cloud on a far sphere, faded in at night. */
function makeStarDome(): THREE.Points {
	const COUNT = 2500;
	const positions = new Float32Array(COUNT * 3);
	let seed = 1234567;
	const rand = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
		return ((seed >>> 8) & 0xffffff) / 16777216;
	};
	for (let i = 0; i < COUNT; i += 1) {
		const u = rand() * 2 - 1;
		const a = rand() * Math.PI * 2;
		const r = Math.sqrt(1 - u * u);
		const y = Math.abs(u) * 0.98 + 0.02; // upper hemisphere bias
		const s = Math.sqrt(Math.max(0, 1 - y * y));
		positions[i * 3] = Math.cos(a) * s * 5900;
		positions[i * 3 + 1] = y * 5900;
		positions[i * 3 + 2] = Math.sin(a) * s * 5900;
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
	const mat = new THREE.PointsMaterial({
		color: 0xdfeaff,
		size: 2.2,
		sizeAttenuation: false,
		transparent: true,
		opacity: 0,
		depthWrite: false,
		fog: false,
	});
	const points = new THREE.Points(geo, mat);
	points.name = 'AtmosphereStars';
	points.frustumCulled = false;
	points.renderOrder = -9;
	return points;
}

export class AtmosphereSystem implements IUpdatable {
	public updateOrder = 4; // before engine Sky (5)

	private engineSky: EngineSky;
	private scene: THREE.Scene;
	private fog: THREE.FogExp2;

	private skyAddon: Sky;
	private starDome: THREE.Points;
	private starMat: THREE.PointsMaterial;
	private legacyDome: THREE.Mesh | null = null;
	private moonSprite: THREE.Sprite;
	private moonMat: THREE.SpriteMaterial;

	private _timeOfDay = 10.5;
	private _timeScale = 0; // paused by default; presets/QA drive the clock
	private _elapsed = 0;

	private readonly tmpColor = new THREE.Color();
	private readonly tmpColor2 = new THREE.Color();
	private readonly sunDir = new THREE.Vector3(0, 1, 0);

	private readonly sunColorKeys: [number, THREE.Color][] = [
		[0, C(0x8fb4e8)], [6.2, C(0xff9a3c)], [8, C(0xfff1d8)],
		[16, C(0xffeec9)], [18.4, C(0xff7a2e)], [19.5, C(0x8fb4e8)], [24, C(0x8fb4e8)],
	];
	private readonly horizonKeys: [number, THREE.Color][] = [
		[0, C(0x0b1220)], [5.2, C(0x141c30)], [6.2, C(0xf2a65a)],
		[8, C(0xbfe0f2)], [12, C(0xcfe8f5)], [17, C(0xa8cfe8)],
		[18.6, C(0xf28a4a)], [19.6, C(0x2a3049)], [21, C(0x0d1424)], [24, C(0x0b1220)],
	];
	private readonly sunIntensityKeys: [number, number][] = [
		[0, 0.0], [5.8, 0.0], [7, 0.85], [9, 1.15], [15, 1.15], [17.4, 0.8], [18.6, 0.0], [24, 0.0],
	];
	private readonly hemiKeys: [number, number][] = [
		[0, 0.14], [5.8, 0.16], [7, 0.5], [10, 0.62], [16, 0.62], [18.2, 0.45], [19.4, 0.18], [24, 0.14],
	];
	private readonly ambientKeys: [number, number][] = [
		[0, 0.1], [6, 0.12], [8, 0.3], [16, 0.3], [18.6, 0.14], [24, 0.1],
	];
	private readonly fogDensityKeys: [number, number][] = [
		[0, 0.00034], [6.2, 0.0003], [10, 0.0002], [16, 0.0002], [18.6, 0.0003], [24, 0.00034],
	];
	private readonly exposureKeys: [number, number][] = [
		[0, 0.85], [6.2, 0.95], [10, 1.0], [16, 1.0], [18.6, 0.95], [24, 0.85],
	];
	private readonly turbidityKeys: [number, number][] = [
		[0, 2], [6.2, 2], [9, 2], [16, 2], [18.4, 2], [19.5, 2], [24, 2],
	];
	private readonly rayleighKeys: [number, number][] = [
		[0, 1], [6.2, 1], [9, 1], [16, 1], [18.4, 1], [19.5, 1], [24, 1],
	];

	constructor(scene: THREE.Scene, engineSky: EngineSky, fog: THREE.FogExp2) {
		this.scene = scene;
		this.engineSky = engineSky;
		this.fog = fog;

		// Official Sky addon (Preetham). Scale so its box sits inside camera.far.
		this.skyAddon = new Sky();
		this.skyAddon.scale.setScalar(10000);
		this.skyAddon.name = 'AtmosphereSkyAddon';
		this.skyAddon.frustumCulled = false;
		scene.add(this.skyAddon);

		const uniforms = (this.skyAddon.material as THREE.ShaderMaterial).uniforms;
		uniforms.turbidity.value = 2;
		uniforms.rayleigh.value = 1;
		uniforms.mieCoefficient.value = 0.005;
		uniforms.mieDirectionalG.value = 0.8;

		// Night stars (fade in with darkness).
		this.starDome = makeStarDome();
		this.starMat = this.starDome.material as THREE.PointsMaterial;
		scene.add(this.starDome);

		// Moon disc opposite the sun arc, visible at night.
		this.moonMat = new THREE.SpriteMaterial({ color: 0xe8eefc, transparent: true, opacity: 0, fog: false, depthWrite: false });
		this.moonSprite = new THREE.Sprite(this.moonMat);
		this.moonSprite.scale.setScalar(420);
		this.moonSprite.name = 'AtmosphereMoon';
		this.moonSprite.renderOrder = -8;
		scene.add(this.moonSprite);

		// Hide the legacy gradient dome (kept intact for instant rollback).
		// TS private fields are runtime-accessible; hide it now and on every
		// frame (Sky.update re-shows nothing, but belt-and-suspenders keeps the
		// official Sky addon as the only visible dome).
		const legacy = (engineSky as unknown as { skyMesh?: THREE.Mesh }).skyMesh;
		if (legacy) legacy.visible = false;
		this.legacyDome = legacy ?? null;

		this.applyTimeOfDay(this._timeOfDay);
		this.installHotkeys();
		this.exposeDebugApi();
	}

	/* ----------------------------------------------------------- public */

	public get timeOfDay(): number {
		return this._timeOfDay;
	}

	public setTimeOfDay(hour: number): void {
		this.applyTimeOfDay(((hour % 24) + 24) % 24);
	}

	public setTimeScale(scale: number): void {
		this._timeScale = Math.max(0, scale);
	}

	public getTimeScale(): number {
		return this._timeScale;
	}

	public jumpToPreset(name: keyof typeof PRESETS): void {
		this.setTimeOfDay(PRESETS[name]);
	}

	/** Current sky-sun direction (unit). Water sunDirection reads this. */
	public getSunDirection(out: THREE.Vector3): THREE.Vector3 {
		return out.copy(this.sunDir);
	}

	public update(dt: number): void {
		this._elapsed += dt;
		if (this._timeScale > 0) {
			this.applyTimeOfDay(this._timeOfDay + (dt * this._timeScale) / 3600);
		}
		// Sky + stars follow the camera.
		const cam = (this.engineSky as unknown as { world?: { camera?: THREE.Camera } }).world?.camera;
		if (cam) {
			this.skyAddon.position.copy(cam.position);
			this.starDome.position.copy(cam.position);
			this.moonSprite.position.copy(cam.position).addScaledVector(this.sunDir, -5600);
			this.moonSprite.position.y = Math.max(this.moonSprite.position.y, cam.position.y + 900);
		}
		if (this.legacyDome) this.legacyDome.visible = false;
	}

	public dispose(): void {
		this.skyAddon.geometry.dispose();
		(this.skyAddon.material as THREE.Material).dispose();
		this.skyAddon.parent?.remove(this.skyAddon);
		this.starDome.geometry.dispose();
		this.starMat.dispose();
		this.starDome.parent?.remove(this.starDome);
		this.moonMat.dispose();
		this.moonSprite.parent?.remove(this.moonSprite);
		window.removeEventListener('keydown', this.onKeyDown);
	}

	/* ---------------------------------------------------------- internal */

	private onKeyDown = (e: KeyboardEvent): void => {
		if (e.repeat) return;
		switch (e.key) {
			case '1': this.jumpToPreset('dawn'); break;
			case '2': this.jumpToPreset('noon'); break;
			case '3': this.jumpToPreset('golden'); break;
			case '4': this.jumpToPreset('night'); break;
			default: return;
		}
	};

	private installHotkeys(): void {
		window.addEventListener('keydown', this.onKeyDown);
	}

	private exposeDebugApi(): void {
		const w = window as unknown as { ATMOSPHERE?: unknown };
		w.ATMOSPHERE = {
			setTimeOfDay: (h: number) => this.setTimeOfDay(h),
			getTimeOfDay: () => this.timeOfDay,
			setTimeScale: (x: number) => this.setTimeScale(x),
			jumpToPreset: (n: keyof typeof PRESETS) => this.jumpToPreset(n),
			getSunDirection: () => this.getSunDirection(new THREE.Vector3()).toArray(),
		};
	}

	private sunElevationDeg(hour: number): number {
		const t = (hour - DAY_START) / (DAY_END - DAY_START);
		// Peak ~55 deg and a gentle descent past 18:00 so the sun disc is
		// still visible at the 18.05 golden-hour preset.
		const base = Math.sin(t * Math.PI) * 55;
		return hour <= 18 ? base : base - (hour - 18) * 4;
	}

	private applyTimeOfDay(hour: number): void {
		this._timeOfDay = hour;
		const elev = this.sunElevationDeg(hour);
		const elevRad = (elev * Math.PI) / 180;
		const dayT = (hour - DAY_START) / (DAY_END - DAY_START);
		const azimuth = Math.PI * (dayT - 0.5);
		this.sunDir.set(
			Math.sin(azimuth) * Math.cos(elevRad),
			Math.sin(elevRad),
			-Math.cos(azimuth) * Math.cos(elevRad) * 0.85 - 0.25
		).normalize();

		const dayAmount = smoothstep(-2, 6, elev);
		const nightAmount = 1 - dayAmount;

		// Official Sky addon uniforms.
		const uniforms = (this.skyAddon.material as THREE.ShaderMaterial).uniforms;
		uniforms.sunPosition.value.copy(this.sunDir);
		uniforms.turbidity.value = track(this.turbidityKeys, hour);
		uniforms.rayleigh.value = track(this.rayleighKeys, hour);
		// Low mie at sunset: high mie + low sun makes the official shader
		// paint a dark vertical band opposite the sun.
		uniforms.mieCoefficient.value = 0.005;
		uniforms.mieDirectionalG.value = 0.8;

		// Stars fade in with darkness.
		this.starMat.opacity = nightAmount * 0.95;
		this.starDome.visible = nightAmount > 0.02;
		this.moonMat.opacity = nightAmount * 0.95;
		this.moonSprite.visible = nightAmount > 0.02;

		// Drive the engine Sky (CSM sun + hemi/ambient + water sun direction).
		const skyAny = this.engineSky as unknown as {
			sunPosition: THREE.Vector3;
			theta: number;
			phi: number;
			refreshSunPosition: () => void;
			hemiLight?: THREE.HemisphereLight;
			ambientLight?: THREE.AmbientLight;
			csm?: { lights?: THREE.DirectionalLight[] };
		};
		skyAny.sunPosition.copy(this.sunDir).multiplyScalar(10);
		skyAny.theta = THREE.MathUtils.radToDeg(Math.atan2(this.sunDir.x, this.sunDir.z));
		skyAny.phi = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(this.sunDir.y, -1, 1)));
		skyAny.refreshSunPosition();

		const sunIntensity = track(this.sunIntensityKeys, hour);
		const sunCol = trackColor(this.sunColorKeys, hour, this.tmpColor2);
		const moonlight = elev <= 0.5;
		for (const light of skyAny.csm?.lights ?? []) {
			if (moonlight) {
				light.intensity = 0.22;
				light.color.setHex(0x8fb4e8).convertSRGBToLinear();
			} else {
				light.intensity = sunIntensity * 0.92;
				light.color.copy(sunCol);
			}
		}
		if (skyAny.hemiLight) {
			skyAny.hemiLight.intensity = track(this.hemiKeys, hour);
			skyAny.hemiLight.color.copy(C(0x9ec8f0)).lerp(this.tmpColor.setRGB(0.16, 0.22, 0.38), nightAmount);
			skyAny.hemiLight.groundColor.copy(C(0x929b76)).lerp(this.tmpColor.setRGB(0.05, 0.06, 0.08), nightAmount);
		}
		if (skyAny.ambientLight) {
			skyAny.ambientLight.intensity = track(this.ambientKeys, hour);
		}

		// Fog locked to horizon colour + keyframed density.
		trackColor(this.horizonKeys, hour, this.tmpColor);
		this.fog.color.copy(this.tmpColor);
		this.fog.density = track(this.fogDensityKeys, hour);

		// Cinematic exposure easing.
		const renderer = (this.engineSky as unknown as { world?: { renderer?: THREE.WebGLRenderer } }).world?.renderer;
		if (renderer) renderer.toneMappingExposure = track(this.exposureKeys, hour);
	}
}
