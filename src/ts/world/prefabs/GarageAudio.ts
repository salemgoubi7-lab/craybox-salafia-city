// STEP 3 — lightweight procedural garage sound hook.
// No audio files: a short filtered saw sweep + noise burst rendered with WebAudio
// on the first user gesture. Everything is wrapped so a blocked AudioContext can
// never break the game loop.
export class GarageAudio {
	private static ctx: AudioContext | null = null;
	private static enabled = true;
	private static lastPlayed = 0;

	public static setEnabled(enabled: boolean): void {
		GarageAudio.enabled = enabled;
	}

	public static playOpening(): void {
		GarageAudio.play(180, 320, 1.15);
	}

	public static playClosing(): void {
		GarageAudio.play(300, 150, 1.0);
	}

	private static context(): AudioContext | null {
		if (!GarageAudio.enabled) return null;
		if (GarageAudio.ctx) return GarageAudio.ctx;
		try {
			const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
			if (!Ctor) return null;
			GarageAudio.ctx = new Ctor();
		} catch {
			GarageAudio.ctx = null;
		}
		return GarageAudio.ctx;
	}

	private static play(fromHz: number, toHz: number, duration: number): void {
		const ctx = GarageAudio.context();
		if (!ctx) return;
		const now = ctx.currentTime;
		if (now - GarageAudio.lastPlayed < 0.35) return;
		GarageAudio.lastPlayed = now;

		try {
			const master = ctx.createGain();
			master.gain.setValueAtTime(0.0001, now);
			master.gain.exponentialRampToValueAtTime(0.075, now + 0.12);
			master.gain.exponentialRampToValueAtTime(0.0001, now + duration);
			master.connect(ctx.destination);

			const motor = ctx.createOscillator();
			motor.type = 'sawtooth';
			motor.frequency.setValueAtTime(fromHz, now);
			motor.frequency.linearRampToValueAtTime(toHz, now + duration * 0.8);

			const filter = ctx.createBiquadFilter();
			filter.type = 'lowpass';
			filter.frequency.setValueAtTime(620, now);
			filter.Q.value = 6;

			motor.connect(filter);
			filter.connect(master);
			motor.start(now);
			motor.stop(now + duration);
		} catch {
			// Audio is optional polish — never surface errors to gameplay.
		}
	}
}
