import { Interactable } from './ts/world/prefabs/Interactable';

interface PrefabWorldLike {
        prefabManager?: { interactables?: Interactable[] };
}

const ICONS: Record<string, string> = {
        door:
                '<path d="M4 21V4a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v17"/><path d="M4 21h16"/><path d="M14 12h.01"/>',
        garage:
                '<path d="M3 21V8l9-4 9 4v13"/><path d="M7 21v-8h10v8"/><path d="M7 16h10"/><path d="M7 19h10"/>',
        shop:
                '<path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/>',
        dump:
                '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 14h10l1-14"/><path d="M10 11v6"/><path d="M14 11v6"/>',
};

const RADIUS: Record<string, number> = { door: 2.6, garage: 4.5 };

/**
 * STEP 2 (UI) — one contextual Arabic button for every interactable in the district:
 * swing doors (فتح/إغلاق الباب), the garage (فتح/إغلاق الجراج), the clothing store
 * (تصفح الملابس) and the dump lot (تفتيش القمامة). Polls at 8 Hz, never touches the
 * render loop.
 */
export class PromptUI {
        private button: HTMLButtonElement | null = null;
        private label: HTMLSpanElement | null = null;
        private icon: HTMLSpanElement | null = null;
        private host: HTMLElement | null = null;
        private active: Interactable | null = null;
        private timer: number | null = null;
        private lastLabel = '';
        private lastKind = '';
        private visible = false;

        public mount(): void {
                if (document.getElementById('garage-ui')) {
                        this.host = document.getElementById('garage-ui');
                        this.button = document.getElementById('btn-garage') as HTMLButtonElement;
                        this.label = document.getElementById('btn-garage-label') as HTMLSpanElement;
                        this.icon = document.getElementById('btn-garage-icon') as HTMLSpanElement;
                } else {
                        const ui = document.createElement('div');
                        ui.id = 'garage-ui';
                        ui.setAttribute('data-visible', 'false');
                        ui.innerHTML =
                                '<button id="btn-garage" class="garage-touch-btn" type="button" aria-label="تفاعل" data-testid="btn-garage">' +
                                '<span id="btn-garage-icon" class="garage-icon"></span>' +
                                '<span id="btn-garage-label"></span>' +
                                '</button>';
                        document.body.appendChild(ui);
                        this.host = ui;
                        this.button = ui.querySelector('#btn-garage') as HTMLButtonElement;
                        this.label = ui.querySelector('#btn-garage-label') as HTMLSpanElement;
                        this.icon = ui.querySelector('#btn-garage-icon') as HTMLSpanElement;
                }

                this.button?.addEventListener('click', (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        this.active?.activate();
                        this.sync(true);
                });

                this.timer = window.setInterval(() => this.sync(false), 120);
                this.sync(true);
        }

        private getInteractables(): Interactable[] {
                const world = (window as unknown as { world?: PrefabWorldLike }).world;
                return world?.prefabManager?.interactables ?? [];
        }

        private sync(force: boolean): void {
                if (!this.button) return;
                let nearest: Interactable | null = null;
                let nearestDistance = Infinity;
                for (const item of this.getInteractables()) {
                        if (!item.isAvailable()) continue;
                        const distance = item.distanceToActor();
                        const limit = item.promptKind === 'shop' || item.promptKind === 'dump'
                                ? Number.POSITIVE_INFINITY
                                : RADIUS[item.promptKind] ?? 3;
                        if (distance <= limit && distance < nearestDistance) {
                                nearest = item;
                                nearestDistance = distance;
                        }
                }
                this.active = nearest;

                const shouldShow = nearest !== null;
                if (force || shouldShow !== this.visible) {
                        this.visible = shouldShow;
                        this.host?.setAttribute('data-visible', shouldShow ? 'true' : 'false');
                        this.button.tabIndex = shouldShow ? 0 : -1;
                }
                if (!nearest) return;

                if (force || nearest.actionLabel !== this.lastLabel || nearest.promptKind !== this.lastKind) {
                        this.lastLabel = nearest.actionLabel;
                        this.lastKind = nearest.promptKind;
                        if (this.label) this.label.textContent = nearest.actionLabel;
                        if (this.icon) {
                                this.icon.innerHTML =
                                        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
                                        `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[nearest.promptKind] ?? ICONS.door}</svg>`;
                        }
                        this.host?.setAttribute('data-tone', nearest.promptKind);
                }
        }

        public dispose(): void {
                if (this.timer !== null) window.clearInterval(this.timer);
                this.timer = null;
                document.getElementById('garage-ui')?.remove();
        }
}

function bootstrap(): void {
        new PromptUI().mount();
}

if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootstrap);
} else {
        bootstrap();
}
