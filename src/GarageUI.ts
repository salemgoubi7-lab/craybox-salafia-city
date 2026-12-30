import { GarageController } from './ts/world/prefabs/GarageController';

interface GarageWorldLike {
	prefabManager?: { garages: GarageController[] };
}

const GARAGE_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
	'<path d="M3 21V8l9-4 9 4v13"/><path d="M7 21v-8h10v8"/><path d="M7 16h10"/><path d="M7 19h10"/></svg>';

const STATE_ICON =
	'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
	'<path d="M3 21V8l9-4 9 4v13"/><path d="M7 21v-6h10v6"/><path d="M12 8v7"/></svg>';

/**
 * STEP 3 (UI) — contextual Arabic garage button, same visual language as the
 * "ركوب المروحية" touch button. Appears only when the player or their vehicle is
 * within 4.5 m of a garage doorway.
 */
export class GarageUI {
	private button: HTMLButtonElement | null = null;
	private label: HTMLSpanElement | null = null;
	private icon: HTMLSpanElement | null = null;
	private activeGarage: GarageController | null = null;
	private timer: number | null = null;
	private lastLabel = '';
	private visible = false;

	public mount(): void {
		if (document.getElementById('btn-garage')) {
			this.button = document.getElementById('btn-garage') as HTMLButtonElement;
			this.label = document.getElementById('btn-garage-label') as HTMLSpanElement;
		} else {
			const ui = document.createElement('div');
			ui.id = 'garage-ui';
			ui.setAttribute('data-visible', 'false');
			ui.innerHTML =
				'<button id="btn-garage" class="garage-touch-btn" type="button" aria-label="فتح أو إغلاق الجراج" data-testid="btn-garage">' +
				`<span id="btn-garage-icon" class="garage-icon">${GARAGE_ICON}</span>` +
				'<span id="btn-garage-label">فتح الجراج</span>' +
				'</button>';
			document.body.appendChild(ui);

			this.button = ui.querySelector('#btn-garage') as HTMLButtonElement;
			this.label = ui.querySelector('#btn-garage-label') as HTMLSpanElement;
			this.icon = ui.querySelector('#btn-garage-icon') as HTMLSpanElement;
		}

		this.button.addEventListener('click', (event) => {
			event.preventDefault();
			event.stopPropagation();
			this.activeGarage?.toggle();
			this.sync(true);
		});

		// Keep the prompt fresh without touching the render loop.
		this.timer = window.setInterval(() => this.sync(false), 140);
		this.sync(true);
	}

	private getGarages(): GarageController[] {
		const world = (window as unknown as { world?: GarageWorldLike }).world;
		return world?.prefabManager?.garages ?? [];
	}

	private sync(force: boolean): void {
		if (!this.button) return;
		const garages = this.getGarages();
		let nearest: GarageController | null = null;
		let nearestDistance = Infinity;
		for (const garage of garages) {
			const distance = garage.distanceToActor();
			if (distance <= 4.5 && distance < nearestDistance) {
				nearest = garage;
				nearestDistance = distance;
			}
		}
		this.activeGarage = nearest;

		const shouldShow = nearest !== null;
		if (force || shouldShow !== this.visible) {
			this.visible = shouldShow;
			const ui = document.getElementById('garage-ui');
			ui?.setAttribute('data-visible', shouldShow ? 'true' : 'false');
			this.button.tabIndex = shouldShow ? 0 : -1;
		}
		if (!nearest) return;

		const label = nearest.actionLabel;
		if (force || label !== this.lastLabel) {
			this.lastLabel = label;
			if (this.label) this.label.textContent = label;
			if (this.icon) this.icon.innerHTML = nearest.isOpen ? STATE_ICON : GARAGE_ICON;
		}
	}

	public dispose(): void {
		if (this.timer !== null) window.clearInterval(this.timer);
		this.timer = null;
		document.getElementById('garage-ui')?.remove();
	}
}

function bootstrap(): void {
	const ui = new GarageUI();
	ui.mount();
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', bootstrap);
} else {
	bootstrap();
}
