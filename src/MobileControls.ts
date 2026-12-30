import {
  clampJoystickOffset,
  clampUnscaledDelta,
  computeJoystickDirections,
  computePortraitFov,
  createKeyRefCounter,
  findNearestVehicle,
  pruneTouchIds,
  type VehicleLike,
  type Vec3Like,
} from './mobile/controlsLogic';

interface SyntheticKeyboardEvent {
  code: string;
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface InputManagerLike {
  pointerLock?: boolean;
  inputReceiver?: {
    controlledObject?: VehicleLike | null;
    occupyingSeat?: unknown;
    position?: Vec3Like;
  };
  setPointerLock?(enabled: boolean): void;
  onKeyDown(event: SyntheticKeyboardEvent): void;
  onKeyUp(event: SyntheticKeyboardEvent): void;
}

interface CameraOperatorLike {
  theta: number;
  phi: number;
  move(deltaX: number, deltaY: number): void;
}

interface PlayerLike {
  position?: Vec3Like;
  controlledObject?: VehicleLike | null;
  occupyingSeat?: unknown;
  leaveSeat?(): void;
  setState?(state: unknown): void;
}

interface VehicleRuntimeLike extends VehicleLike {
  collision?: unknown;
}

interface SketchbookWorldLike {
  inputManager?: InputManagerLike;
  cameraOperator?: CameraOperatorLike;
  camera?: {
    fov: number;
    aspect: number;
    updateProjectionMatrix(): void;
  };
  renderer?: {
    domElement: HTMLCanvasElement;
    getPixelRatio(): number;
    setPixelRatio(value: number): void;
    setSize(width: number, height: number): void;
    info?: {
      memory: { geometries: number; textures: number };
      render: { calls: number; triangles: number };
      programs?: unknown[];
    };
  };
  composer?: {
    setSize(width: number, height: number): void;
  };
  chunkManager?: {
    getStats(): {
      totalChunks: number;
      activeChunks: number;
      lodChunks: number;
      unloadedChunks: number;
      attachedBodies: number;
      totalBodies: number;
    };
  };
  physicsWorld?: {
    bodies?: unknown[];
    removeBody?(body: unknown): void;
    remove?(body: unknown): void;
  };
  characters?: PlayerLike[];
  vehicles?: VehicleRuntimeLike[];
  params?: {
    Pointer_Lock?: boolean;
    Mouse_Sensitivity?: number;
    FXAA?: boolean;
    Time_Scale?: number;
  };
  gui?: {
    closed: boolean;
    close?(): void;
    open?(): void;
  };
  update?(timeStep: number, unscaledTimeStep: number): void;
  clearEntities?(): void;
  destroy?(): void;
  __mobilePatched?: boolean;
}

declare global {
  interface Window {
    world?: SketchbookWorldLike;
    mobileControls?: MobileControls;
  }
}

const JOYSTICK_DEADZONE = 0.22;
const VEHICLE_ENTER_DISTANCE = 10.5;
const CAMERA_SENSITIVITY_X = 1.05;
const CAMERA_SENSITIVITY_Y = 0.85;
const LOADING_TIMEOUT_MS = 25000;

// Matches src/ts/enums/EntityType.ts
const ENTITY_AIRPLANE = 1;
const ENTITY_HELI = 3;

const ICONS = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
  exitFullscreen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>',
  respawn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  jump: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m6 11 6-6 6 6"/></svg>',
  brake: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M9 12h6"/><path d="M12 9v6"/></svg>',
  sprint: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  car: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17h14v-5l-2-5H7l-2 5z"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/></svg>',
  plane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.2-1.1.7l-.3.8 5.2 3.1L6 13.4l-2.6-.7-.9.9 2.9 2 2 2.9.9-.9-.7-2.6 2.6-2.6 3.1 5.2.8-.3c.5-.2.8-.6.7-1.1z"/></svg>',
  heli: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M12 6v4"/><path d="M7 10h10l2 4H6z"/><path d="M6 17h12"/></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  gas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
  reverse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6h6v6"/></svg>',
} as const;

function findTouchById(touches: TouchList, id: number): Touch | null {
  for (let i = 0; i < touches.length; i++) {
    const t = touches.item(i);
    if (t && t.identifier === id) return t;
  }
  return null;
}

function getLiveTouchIds(touches: TouchList): number[] {
  const ids: number[] = [];
  for (let i = 0; i < touches.length; i++) {
    const t = touches.item(i);
    if (t) ids.push(t.identifier);
  }
  return ids;
}

function isTouchDevice(): boolean {
  return (
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    (navigator.maxTouchPoints ?? 0) > 0 ||
    Math.min(window.screen.width, window.screen.height) <= 820
  );
}

function patchDocumentExitPointerLock(): void {
  const origExit = document.exitPointerLock;
  if (typeof origExit !== 'function') return;
  const wrapped = origExit as (() => void) & { __mobileSafe?: boolean };
  if (wrapped.__mobileSafe) return;

  const safeExit = function (this: Document): void {
    try {
      if (document.pointerLockElement) {
        origExit.call(this);
      }
    } catch {
      // iOS Safari / restricted WebViews throw when pointer lock is unsupported or inactive
    }
  };
  (safeExit as unknown as { __mobileSafe: boolean }).__mobileSafe = true;
  document.exitPointerLock = safeExit;
}

export class MobileControls {
  private readonly keys: ReturnType<typeof createKeyRefCounter>;
  private readonly abort = new AbortController();
  private readonly resetCallbacks: Array<() => void> = [];
  private lastInVehicle: boolean | null = null;
  private lastNearKey = '';
  private syncTimer: number | null = null;
  private loadingCheckTimer: number | null = null;
  private loadingStartMs: number | null = null;
  private respawnTimer: number | null = null;
  private resizeTimer: number | null = null;
  private contextLostOverlay: HTMLElement | null = null;
  private loadingRetryShown = false;
  private perfTimer: number | null = null;
  private perfFrameCount = 0;
  private perfLastSampleMs = 0;
  private perfExpanded = false;

  constructor() {
    this.keys = createKeyRefCounter((code, pressed) => this.dispatchKey(code, pressed));
  }

  public mount(): void {
    if (document.getElementById('mobile-hud')) return;

    patchDocumentExitPointerLock();
    this.buildDOM();
    this.bindTopToolbar();
    this.bindJoystick();
    this.bindCameraTouchZone();
    this.bindHoldButton('btn-jump', 'Space', 'btn-jump');
    this.bindHoldButton('btn-sprint', 'ShiftLeft', 'btn-sprint');
    this.bindHoldButton('btn-gas', 'KeyW', 'btn-gas');
    this.bindHoldButton('btn-reverse', 'KeyS', 'btn-reverse');
    this.bindTapButton('btn-vehicle', 'KeyF', false);

    const signal = this.abort.signal;
    const resetAllInputs = () => this.resetAllInputs();

    window.addEventListener('blur', resetAllInputs, { signal });
    window.addEventListener('pagehide', resetAllInputs, { signal });
    window.addEventListener(
      'orientationchange',
      () => {
        resetAllInputs();
        if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => this.syncViewportAndFov(), 140);
      },
      { signal }
    );
    window.addEventListener(
      'resize',
      () => {
        if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => this.syncViewportAndFov(), 80);
      },
      { signal }
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) resetAllInputs();
      },
      { signal }
    );
    document.addEventListener('fullscreenchange', () => this.updateFullscreenIcon(), { signal });
    document.addEventListener('webkitfullscreenchange', () => this.updateFullscreenIcon(), { signal });

    // Auto-collapse dat.GUI drawer after picking a scenario
    document.addEventListener(
      'click',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('.dg.ac .cr.function')) {
          this.resetAllInputs();
          window.setTimeout(() => this.setMenuOpen(false), 120);
        }
      },
      { signal }
    );

    this.syncState();
    this.startTimersIfActive();
  }

  private startTimers(): void {
    if (this.syncTimer === null) {
      this.syncTimer = window.setInterval(() => this.syncState(), 120);
    }
    if (this.loadingCheckTimer === null) {
      this.loadingCheckTimer = window.setInterval(() => this.monitorLoadingTimeout(), 1000);
    }
    if (this.perfTimer === null) {
      this.perfLastSampleMs = performance.now();
      this.perfTimer = window.setInterval(() => this.updatePerfMonitor(), 500);
    }
  }

  private stopTimers(): void {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.loadingCheckTimer !== null) {
      window.clearInterval(this.loadingCheckTimer);
      this.loadingCheckTimer = null;
    }
    if (this.perfTimer !== null) {
      window.clearInterval(this.perfTimer);
      this.perfTimer = null;
    }
  }

  private startTimersIfActive(): void {
    if (document.body.getAttribute('data-launcher-open') === 'true') {
      this.stopTimers();
      return;
    }
    this.startTimers();
  }

  public prepareForGame(): void {
    this.resetAllInputs();
    this.lastInVehicle = null;
    this.lastNearKey = '';
    this.loadingStartMs = null;
    this.loadingRetryShown = false;
    this.perfFrameCount = 0;
    this.perfLastSampleMs = performance.now();
    this.setMenuOpen(false);
    this.startTimers();
  }

  public resetForLauncher(): void {
    this.stopTimers();
    this.resetAllInputs();
    this.lastInVehicle = null;
    this.lastNearKey = '';
    this.loadingStartMs = null;
    this.loadingRetryShown = false;
    this.perfFrameCount = 0;
    this.setMenuOpen(false);
    const hud = document.getElementById('mobile-hud');
    if (hud) {
      hud.setAttribute('data-visible', 'false');
      hud.setAttribute('data-in-vehicle', 'false');
      hud.setAttribute('data-near-vehicle', 'false');
    }
    document.body.setAttribute('data-hud-visible', 'false');
    if (this.contextLostOverlay) {
      this.contextLostOverlay.style.display = 'none';
    }
    if (this.respawnTimer !== null) {
      window.clearTimeout(this.respawnTimer);
      this.respawnTimer = null;
    }
  }

  public destroy(): void {
    this.abort.abort();
    this.stopTimers();
    if (this.respawnTimer !== null) {
      window.clearTimeout(this.respawnTimer);
      this.respawnTimer = null;
    }
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    this.resetAllInputs();
  }

  private getWorld(): SketchbookWorldLike | null {
    return window.world ?? null;
  }

  private resetAllInputs(): void {
    for (const cb of this.resetCallbacks) {
      cb();
    }
    this.releaseAllKeys();
  }

  private createSyntheticKeyEvent(code: string, forceShift = false): SyntheticKeyboardEvent {
    const keyName =
      code === 'Space' ? ' ' : code === 'ShiftLeft' ? 'Shift' : code.replace('Key', '').toLowerCase();
    return {
      code,
      key: keyName,
      shiftKey: forceShift || this.keys.isPressed('ShiftLeft'),
      preventDefault() {},
      stopPropagation() {},
    };
  }

  private dispatchKey(code: string, pressed: boolean, forceShift = false): void {
    const world = this.getWorld();
    if (!world?.inputManager) return;
    const evt = this.createSyntheticKeyEvent(code, forceShift);
    if (pressed) {
      world.inputManager.onKeyDown(evt);
    } else {
      world.inputManager.onKeyUp(evt);
    }
  }

  private triggerRespawn(): void {
    this.resetAllInputs();
    if (this.respawnTimer !== null) {
      window.clearTimeout(this.respawnTimer);
    }
    // Sends Shift+R directly through InputManager (works on foot & inside vehicles)
    this.dispatchKey('KeyR', true, true);
    this.respawnTimer = window.setTimeout(() => {
      this.dispatchKey('KeyR', false, false);
      this.respawnTimer = null;
    }, 80);
  }

  private releaseAllKeys(): void {
    const sources = ['joystick', 'btn-jump', 'btn-sprint', 'btn-gas', 'btn-reverse', 'btn-vehicle'];
    for (const s of sources) {
      this.keys.releaseSource(s);
    }
  }

  private patchEngineForMobile(world: SketchbookWorldLike): void {
    if (world.__mobilePatched) return;
    world.__mobilePatched = true;

    this.disablePointerLock(world);

    // 1. Reduce GPU memory & fill-rate on high-DPR touch devices (fixes iOS Safari / Android OOM crashes)
    if (isTouchDevice() && world.renderer) {
      const safeDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      world.renderer.setPixelRatio(safeDpr);
      world.renderer.setSize(window.innerWidth, window.innerHeight);
      world.composer?.setSize(window.innerWidth * safeDpr, window.innerHeight * safeDpr);
      if (world.params && typeof world.params.FXAA === 'boolean') {
        world.params.FXAA = false;
      }
    }

    // 2. Clamp unscaledTimeStep, count frames for 2Hz perf monitor, & pause while hidden
    if (typeof world.update === 'function') {
      const origUpdate = world.update.bind(world);
      world.update = (timeStep: number, unscaledTimeStep: number) => {
        if (document.hidden) return;
        this.perfFrameCount++;
        const safeTimeStep = clampUnscaledDelta(timeStep, 1 / 30);
        const safeUnscaled = clampUnscaledDelta(unscaledTimeStep, 1 / 20);
        origUpdate(safeTimeStep, safeUnscaled);
      };
    }

    // 3. Fix ghost vehicle physics body leak (Vehicle.ts:359 had world.physicsWorld.remove(this.collision) commented out)
    if (typeof world.clearEntities === 'function') {
      const origClear = world.clearEntities.bind(world);
      world.clearEntities = () => {
        const physicsWorld = world.physicsWorld;
        const vehicleBodies: unknown[] = [];
        if (Array.isArray(world.vehicles)) {
          for (const v of world.vehicles) {
            if (v?.collision) vehicleBodies.push(v.collision);
          }
        }
        origClear();
        if (physicsWorld && vehicleBodies.length > 0) {
          for (const body of vehicleBodies) {
            try {
              if (typeof physicsWorld.removeBody === 'function') {
                physicsWorld.removeBody(body);
              } else if (typeof physicsWorld.remove === 'function') {
                physicsWorld.remove(body);
              }
            } catch {
              // Ignore if already detached
            }
          }
        }
      };
    }

    // 4. WebGL context loss / restoration guard (prevents permanent black screen after phone call / lock)
    const canvas = world.renderer?.domElement ?? (document.getElementById('canvas') as HTMLCanvasElement | null);
    if (canvas) {
      const signal = this.abort.signal;
      canvas.addEventListener(
        'webglcontextlost',
        (e) => {
          e.preventDefault();
          this.resetAllInputs();
          this.showContextLostOverlay(true);
        },
        { signal }
      );
      canvas.addEventListener(
        'webglcontextrestored',
        () => {
          this.showContextLostOverlay(false);
          this.syncViewportAndFov();
        },
        { signal }
      );
    }

    this.syncViewportAndFov();
  }

  private showContextLostOverlay(show: boolean): void {
    if (show) {
      if (!this.contextLostOverlay) {
        const el = document.createElement('div');
        el.id = 'mobile-recovery-overlay';
        el.innerHTML =
          '<div class="recovery-card">' +
          '<h2>انقطع الاتصال بالرسوميات</h2>' +
          '<p>أوقف النظام مؤقتاً عرض اللعبة لتوفير الذاكرة. يمكنك المتابعة أو إعادة التحميل.</p>' +
          '<button id="recovery-reload-btn" type="button">إعادة تحميل اللعبة</button>' +
          '</div>';
        document.body.appendChild(el);
        el.querySelector('#recovery-reload-btn')?.addEventListener('click', () => {
          window.location.reload();
        });
        this.contextLostOverlay = el;
      }
      this.contextLostOverlay.style.display = 'flex';
    } else if (this.contextLostOverlay) {
      this.contextLostOverlay.style.display = 'none';
    }
  }

  private monitorLoadingTimeout(): void {
    const loadingScreen = document.getElementById('loading-screen');
    const isLoading = loadingScreen && window.getComputedStyle(loadingScreen).display !== 'none';
    if (!isLoading) {
      this.loadingStartMs = null;
      return;
    }
    if (this.loadingStartMs === null) {
      this.loadingStartMs = Date.now();
      return;
    }
    if (!this.loadingRetryShown && Date.now() - this.loadingStartMs >= LOADING_TIMEOUT_MS) {
      this.loadingRetryShown = true;
      const box = document.createElement('div');
      box.id = 'loading-timeout-banner';
      box.innerHTML =
        '<span>يستغرق تجهيز الماب وقتاً أطول من المعتاد</span>' +
        '<button type="button" id="loading-retry-btn">إعادة المحاولة</button>';
      loadingScreen.appendChild(box);
      box.querySelector('#loading-retry-btn')?.addEventListener('click', () => {
        window.location.reload();
      });
    }
  }

  private syncViewportAndFov(): void {
    const world = this.getWorld();
    if (!world?.camera) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (width <= 0 || height <= 0) return;

    const targetFov = computePortraitFov(width, height, 80);
    if (world.camera.fov !== targetFov) {
      world.camera.fov = targetFov;
      world.camera.aspect = width / height;
      world.camera.updateProjectionMatrix();
    }

    if (world.renderer) {
      const dpr = world.renderer.getPixelRatio();
      world.renderer.setSize(width, height);
      world.composer?.setSize(width * dpr, height * dpr);
    }
  }

  private disablePointerLock(world: SketchbookWorldLike): void {
    try {
      if (world.params) {
        world.params.Pointer_Lock = false;
      }
      if (world.inputManager) {
        world.inputManager.setPointerLock?.(false);
        world.inputManager.pointerLock = false;
      }
      const canvas = document.getElementById('canvas') as (HTMLCanvasElement & { __mobileLockPatched?: boolean }) | null;
      if (canvas && !canvas.__mobileLockPatched) {
        canvas.__mobileLockPatched = true;
        canvas.requestPointerLock = () => Promise.resolve();
      }
    } catch {
      // Safe no-op while engine finishes booting
    }
  }

  private buildDOM(): void {
    const hud = document.createElement('div');
    hud.id = 'mobile-hud';
    hud.setAttribute('data-visible', 'false');
    hud.setAttribute('data-in-vehicle', 'false');
    hud.setAttribute('data-near-vehicle', 'false');

    hud.innerHTML =
      '<div id="camera-touch-zone" aria-label="تحريك الكاميرا" data-testid="camera-touch-zone"></div>' +

      '<div id="mobile-joystick-zone" data-testid="virtual-joystick" aria-label="عصا التحكم في الحركة">' +
        '<div class="joystick-base">' +
          '<span class="joystick-dir up" data-dir="up">▲</span>' +
          '<span class="joystick-dir down" data-dir="down">▼</span>' +
          '<span class="joystick-dir left" data-dir="left">◄</span>' +
          '<span class="joystick-dir right" data-dir="right">►</span>' +
          '<div class="joystick-knob" id="joystick-knob"></div>' +
        '</div>' +
      '</div>' +

      '<div id="mobile-actions">' +
        '<button id="btn-vehicle" class="touch-btn" type="button" aria-label="ركوب أو نزول من المركبة" data-testid="btn-vehicle">' +
          ICONS.car +
          '<span id="btn-vehicle-label">ركوب</span>' +
        '</button>' +
        '<div class="drive-pedals-row">' +
          '<button id="btn-reverse" class="touch-btn pedal" type="button" aria-label="رجوع للخلف" data-testid="btn-reverse">' +
            ICONS.reverse +
            '<span>رجوع</span>' +
          '</button>' +
          '<button id="btn-gas" class="touch-btn pedal" type="button" aria-label="تسارع" data-testid="btn-gas">' +
            ICONS.gas +
            '<span>تسارع</span>' +
          '</button>' +
        '</div>' +
        '<div class="action-row">' +
          '<button id="btn-sprint" class="touch-btn" type="button" aria-label="ركض سريع أو تيربو" data-testid="btn-sprint">' +
            ICONS.sprint +
            '<span id="btn-sprint-label">ركض</span>' +
          '</button>' +
          '<button id="btn-jump" class="touch-btn" type="button" aria-label="قفز أو فرامل يد" data-testid="btn-jump">' +
            '<span id="btn-jump-icon">' + ICONS.jump + '</span>' +
            '<span id="btn-jump-label">قفز</span>' +
          '</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(hud);

    const toolbar = document.createElement('div');
    toolbar.id = 'mobile-top-toolbar';
    toolbar.innerHTML =
      '<button id="mobile-launcher-btn" class="top-icon-btn launcher-btn" type="button" aria-label="العودة للمنصة" title="العودة للمنصة" data-testid="btn-return-launcher">' +
        ICONS.home +
        '<span>العودة للمنصة</span>' +
      '</button>' +
      '<button id="mobile-respawn-btn" class="top-icon-btn" type="button" aria-label="إعادة الظهور" title="إعادة الظهور (Shift+R)" data-testid="btn-respawn">' +
        ICONS.respawn +
        '<span>إعادة</span>' +
      '</button>' +
      '<button id="mobile-fullscreen-btn" class="top-icon-btn" type="button" aria-label="شاشة كاملة ووضع أفقي" title="شاشة كاملة" data-testid="btn-fullscreen">' +
        ICONS.fullscreen +
      '</button>' +
      '<button id="mobile-menu-toggle" class="top-icon-btn" type="button" aria-label="القائمة" aria-expanded="false" data-testid="btn-menu">' +
        ICONS.menu +
        '<span>القائمة</span>' +
      '</button>';
    document.body.appendChild(toolbar);

    const perf = document.createElement('button');
    perf.id = 'mobile-perf-monitor';
    perf.type = 'button';
    perf.setAttribute('aria-label', 'مراقب الأداء والذاكرة');
    perf.setAttribute('data-testid', 'perf-monitor');
    perf.setAttribute('data-expanded', 'false');
    perf.innerHTML =
      '<div class="perf-row">' +
        '<span class="perf-fps" id="perf-fps">-- FPS</span>' +
        '<span class="perf-sep">·</span>' +
        '<span class="perf-mem" id="perf-mem">-- MB</span>' +
      '</div>' +
      '<div class="perf-detail" id="perf-detail">G:-- T:-- C:-- B:--</div>';
    perf.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.perfExpanded = !this.perfExpanded;
        perf.setAttribute('data-expanded', this.perfExpanded ? 'true' : 'false');
        this.updatePerfMonitor();
      },
      { signal: this.abort.signal }
    );
    document.body.appendChild(perf);

    document.body.setAttribute('data-menu-open', 'false');
    document.body.setAttribute('data-hud-visible', 'false');
  }

  private updatePerfMonitor(): void {
    const fpsEl = document.getElementById('perf-fps');
    const memEl = document.getElementById('perf-mem');
    const detailEl = document.getElementById('perf-detail');
    if (!fpsEl || !memEl || !detailEl) return;

    const now = performance.now();
    const dtSec = Math.max(0.05, (now - this.perfLastSampleMs) / 1000);
    const fps = Math.round(this.perfFrameCount / dtSec);
    this.perfFrameCount = 0;
    this.perfLastSampleMs = now;

    fpsEl.textContent = `${fps} FPS`;
    fpsEl.classList.toggle('perf-good', fps >= 45);
    fpsEl.classList.toggle('perf-warn', fps >= 25 && fps < 45);
    fpsEl.classList.toggle('perf-bad', fps < 25);

    const world = this.getWorld();
    const perfWithMem = performance as Performance & {
      memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
    };
    const info = world?.renderer?.info;
    const geos = info?.memory?.geometries ?? 0;
    const tex = info?.memory?.textures ?? 0;
    const calls = info?.render?.calls ?? 0;

    if (perfWithMem.memory?.usedJSHeapSize) {
      const usedMB = (perfWithMem.memory.usedJSHeapSize / 1048576).toFixed(1);
      memEl.textContent = `${usedMB} MB`;
    } else {
      memEl.textContent = `G${geos}/T${tex}`;
    }

    if (this.perfExpanded) {
      const bodies = world?.physicsWorld?.bodies?.length ?? 0;
      const chunkStats = world?.chunkManager?.getStats();
      const chText = chunkStats ? `${chunkStats.activeChunks}/${chunkStats.totalChunks}` : '--';
      detailEl.textContent = `G:${geos} T:${tex} DC:${calls} B:${bodies} CH:${chText}`;
    }
  }

  private bindTopToolbar(): void {
    const signal = this.abort.signal;

    const launcherBtn = document.getElementById('mobile-launcher-btn');
    launcherBtn?.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (window.crayBox?.returnToLauncher) {
          window.crayBox.returnToLauncher();
        }
      },
      { signal }
    );

    const respawnBtn = document.getElementById('mobile-respawn-btn');
    respawnBtn?.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        respawnBtn.classList.add('flash');
        this.triggerRespawn();
        window.setTimeout(() => respawnBtn.classList.remove('flash'), 220);
      },
      { signal }
    );

    const fsBtn = document.getElementById('mobile-fullscreen-btn');
    fsBtn?.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.toggleFullscreenAndLandscape();
      },
      { signal }
    );

    const menuBtn = document.getElementById('mobile-menu-toggle');
    menuBtn?.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const open = document.body.getAttribute('data-menu-open') === 'true';
        if (!open) this.resetAllInputs();
        this.setMenuOpen(!open);
      },
      { signal }
    );
  }

  private toggleFullscreenAndLandscape(): void {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    const isFull = !!(doc.fullscreenElement || doc.webkitFullscreenElement);

    if (isFull) {
      try {
        if (doc.exitFullscreen) {
          doc.exitFullscreen().catch(() => {});
        } else if (doc.webkitExitFullscreen) {
          doc.webkitExitFullscreen();
        }
      } catch {
        // Silent fallback on restricted browsers
      }
      return;
    }

    const lockLandscape = () => {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        orientation.lock('landscape').catch(() => {});
      }
    };

    const request = root.requestFullscreen
      ? root.requestFullscreen()
      : root.webkitRequestFullscreen
        ? Promise.resolve(root.webkitRequestFullscreen())
        : Promise.reject(new Error('Fullscreen unsupported'));

    request.then(lockLandscape).catch(lockLandscape);
  }

  private updateFullscreenIcon(): void {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const isFull = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
    const fsBtn = document.getElementById('mobile-fullscreen-btn');
    if (fsBtn) {
      fsBtn.innerHTML = isFull ? ICONS.exitFullscreen : ICONS.fullscreen;
      fsBtn.setAttribute('aria-pressed', isFull ? 'true' : 'false');
    }
  }

  private setMenuOpen(open: boolean): void {
    const btn = document.getElementById('mobile-menu-toggle');
    document.body.setAttribute('data-menu-open', open ? 'true' : 'false');
    if (btn) {
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.innerHTML = (open ? ICONS.close : ICONS.menu) + '<span>' + (open ? 'إغلاق' : 'القائمة') + '</span>';
    }
    const dgList = document.querySelector('.dg.ac .dg.main.a > ul');
    if (dgList) {
      dgList.classList.toggle('closed', !open);
    }
    const world = this.getWorld();
    if (world?.gui) {
      world.gui.closed = !open;
    }
  }

  private bindJoystick(): void {
    const zone = document.getElementById('mobile-joystick-zone');
    const knob = document.getElementById('joystick-knob');
    if (!zone || !knob) return;

    const signal = this.abort.signal;
    const dirUp = zone.querySelector('.joystick-dir.up');
    const dirDown = zone.querySelector('.joystick-dir.down');
    const dirLeft = zone.querySelector('.joystick-dir.left');
    const dirRight = zone.querySelector('.joystick-dir.right');

    let activeTouchId: number | null = null;
    let mouseDragging = false;
    let centerX = 0;
    let centerY = 0;
    let maxRadius = 38;

    const setCenter = () => {
      const rect = zone.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      centerY = rect.top + rect.height / 2;
      maxRadius = Math.max(30, rect.width * 0.30);
    };

    const applyPosition = (clientX: number, clientY: number) => {
      const clamped = clampJoystickOffset(clientX - centerX, clientY - centerY, maxRadius);
      const dirs = computeJoystickDirections(clamped.nx, clamped.ny, JOYSTICK_DEADZONE);
      knob.style.transform = `translate3d(${clamped.dx}px, ${clamped.dy}px, 0)`;
      dirUp?.classList.toggle('active', dirs.up);
      dirDown?.classList.toggle('active', dirs.down);
      dirLeft?.classList.toggle('active', dirs.left);
      dirRight?.classList.toggle('active', dirs.right);

      this.keys.setKeySource('KeyW', 'joystick', dirs.up);
      this.keys.setKeySource('KeyS', 'joystick', dirs.down);
      this.keys.setKeySource('KeyA', 'joystick', dirs.left);
      this.keys.setKeySource('KeyD', 'joystick', dirs.right);
    };

    const reset = () => {
      activeTouchId = null;
      mouseDragging = false;
      zone.classList.remove('dragging');
      knob.style.transform = 'translate3d(0, 0, 0)';
      dirUp?.classList.remove('active');
      dirDown?.classList.remove('active');
      dirLeft?.classList.remove('active');
      dirRight?.classList.remove('active');
      this.keys.releaseSource('joystick');
    };
    this.resetCallbacks.push(reset);

    zone.addEventListener(
      'touchstart',
      (e) => {
        // Recover automatically if OS dropped a previous touch without firing touchend
        if (activeTouchId !== null && !findTouchById(e.touches, activeTouchId)) {
          reset();
        }
        if (activeTouchId !== null || e.changedTouches.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        activeTouchId = t.identifier;
        setCenter();
        zone.classList.add('dragging');
        applyPosition(t.clientX, t.clientY);
      },
      { passive: false, signal }
    );

    zone.addEventListener(
      'touchmove',
      (e) => {
        if (activeTouchId === null) return;
        const t = findTouchById(e.touches, activeTouchId);
        if (!t) {
          reset();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        applyPosition(t.clientX, t.clientY);
      },
      { passive: false, signal }
    );

    const endTouch = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      if (findTouchById(e.changedTouches, activeTouchId) || !findTouchById(e.touches, activeTouchId)) {
        e.preventDefault();
        reset();
      }
    };
    zone.addEventListener('touchend', endTouch, { passive: false, signal });
    zone.addEventListener('touchcancel', endTouch, { passive: false, signal });

    zone.addEventListener(
      'mousedown',
      (e) => {
        if (activeTouchId !== null || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        mouseDragging = true;
        setCenter();
        zone.classList.add('dragging');
        applyPosition(e.clientX, e.clientY);
      },
      { signal }
    );

    window.addEventListener(
      'mousemove',
      (e) => {
        if (!mouseDragging) return;
        applyPosition(e.clientX, e.clientY);
      },
      { signal }
    );

    window.addEventListener(
      'mouseup',
      () => {
        if (!mouseDragging) return;
        reset();
      },
      { signal }
    );
  }

  private bindCameraTouchZone(): void {
    const zone = document.getElementById('camera-touch-zone');
    if (!zone) return;

    const signal = this.abort.signal;
    let activeTouchId: number | null = null;
    let mouseDragging = false;
    let lastX = 0;
    let lastY = 0;

    const reset = () => {
      activeTouchId = null;
      mouseDragging = false;
    };
    this.resetCallbacks.push(reset);

    const rotate = (dx: number, dy: number) => {
      const world = this.getWorld();
      if (!world?.cameraOperator) return;
      let scale = 1;
      if (world.params && typeof world.params.Mouse_Sensitivity === 'number') {
        scale = Math.max(0.7, 0.45 / Math.max(0.1, world.params.Mouse_Sensitivity));
      }
      world.cameraOperator.move(dx * CAMERA_SENSITIVITY_X * scale, dy * CAMERA_SENSITIVITY_Y * scale);
    };

    zone.addEventListener(
      'touchstart',
      (e) => {
        if (document.body.getAttribute('data-hud-visible') !== 'true') return;
        if (activeTouchId !== null && !findTouchById(e.touches, activeTouchId)) {
          reset();
        }
        if (activeTouchId !== null || e.changedTouches.length === 0) return;
        e.preventDefault();
        const t = e.changedTouches[0];
        activeTouchId = t.identifier;
        lastX = t.clientX;
        lastY = t.clientY;
      },
      { passive: false, signal }
    );

    zone.addEventListener(
      'touchmove',
      (e) => {
        if (activeTouchId === null) return;
        const t = findTouchById(e.touches, activeTouchId);
        if (!t) {
          reset();
          return;
        }
        e.preventDefault();
        const dx = t.clientX - lastX;
        const dy = t.clientY - lastY;
        lastX = t.clientX;
        lastY = t.clientY;
        rotate(dx, dy);
      },
      { passive: false, signal }
    );

    const endTouch = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      if (findTouchById(e.changedTouches, activeTouchId) || !findTouchById(e.touches, activeTouchId)) {
        reset();
      }
    };
    zone.addEventListener('touchend', endTouch, { passive: false, signal });
    zone.addEventListener('touchcancel', endTouch, { passive: false, signal });

    zone.addEventListener(
      'mousedown',
      (e) => {
        if (document.body.getAttribute('data-hud-visible') !== 'true') return;
        if (activeTouchId !== null || e.button !== 0) return;
        e.preventDefault();
        mouseDragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
      },
      { signal }
    );

    window.addEventListener(
      'mousemove',
      (e) => {
        if (!mouseDragging) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        rotate(dx, dy);
      },
      { signal }
    );

    window.addEventListener(
      'mouseup',
      () => {
        mouseDragging = false;
      },
      { signal }
    );
  }

  private bindHoldButton(id: string, keyCode: string, sourceId: string): void {
    const btn = document.getElementById(id);
    if (!btn) return;

    const signal = this.abort.signal;
    const activeTouchIds = new Set<number>();
    let mouseDown = false;

    const update = () => {
      const pressed = activeTouchIds.size > 0 || mouseDown;
      btn.classList.toggle('active', pressed);
      this.keys.setKeySource(keyCode, sourceId, pressed);
    };

    const reset = () => {
      activeTouchIds.clear();
      mouseDown = false;
      update();
    };
    this.resetCallbacks.push(reset);

    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        pruneTouchIds(activeTouchIds, getLiveTouchIds(e.touches));
        for (let i = 0; i < e.changedTouches.length; i++) {
          activeTouchIds.add(e.changedTouches[i].identifier);
        }
        update();
      },
      { passive: false, signal }
    );

    const endTouch = (e: TouchEvent) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        activeTouchIds.delete(e.changedTouches[i].identifier);
      }
      pruneTouchIds(activeTouchIds, getLiveTouchIds(e.touches));
      update();
    };
    btn.addEventListener('touchend', endTouch, { passive: false, signal });
    btn.addEventListener('touchcancel', endTouch, { passive: false, signal });

    btn.addEventListener(
      'mousedown',
      (e) => {
        if (activeTouchIds.size > 0 || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        mouseDown = true;
        update();
      },
      { signal }
    );

    window.addEventListener(
      'mouseup',
      () => {
        if (!mouseDown) return;
        mouseDown = false;
        update();
      },
      { signal }
    );
  }

  private bindTapButton(id: string, keyCode: string, forceShift: boolean): void {
    const btn = document.getElementById(id);
    if (!btn) return;

    const signal = this.abort.signal;
    let releaseTimer: number | null = null;

    const trigger = () => {
      if (releaseTimer !== null) {
        window.clearTimeout(releaseTimer);
      }
      btn.classList.add('active');
      this.dispatchKey(keyCode, true, forceShift);
      releaseTimer = window.setTimeout(() => {
        this.dispatchKey(keyCode, false, false);
        btn.classList.remove('active');
        releaseTimer = null;
      }, 130);
    };

    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        trigger();
      },
      { passive: false, signal }
    );

    btn.addEventListener(
      'touchend',
      (e) => {
        e.preventDefault();
      },
      { passive: false, signal }
    );

    btn.addEventListener(
      'mousedown',
      (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        trigger();
      },
      { signal }
    );
  }

  private getActivePlayer(world: SketchbookWorldLike): PlayerLike | null {
    const receiver = world.inputManager?.inputReceiver;
    if (receiver && receiver.controlledObject !== undefined) {
      return receiver;
    }
    if (world.characters && world.characters.length > 0) {
      for (const ch of world.characters) {
        if (ch === receiver) return ch;
      }
      return world.characters[0];
    }
    return null;
  }

  private getVehicleIcon(vehicle: VehicleLike): string {
    if (vehicle.entityType === ENTITY_AIRPLANE) return ICONS.plane;
    if (vehicle.entityType === ENTITY_HELI) return ICONS.heli;
    return ICONS.car;
  }

  private getVehicleEnterLabel(vehicle: VehicleLike): string {
    if (vehicle.entityType === ENTITY_AIRPLANE) return 'ركوب الطائرة';
    if (vehicle.entityType === ENTITY_HELI) return 'ركوب المروحية';
    return 'ركوب السيارة';
  }

  private syncState(): void {
    const hud = document.getElementById('mobile-hud');
    if (!hud) return;

    const uiContainer = document.getElementById('ui-container');
    const loadingScreen = document.getElementById('loading-screen');
    const swalOpen = !!document.querySelector('.swal2-container');
    const uiVisible =
      !!uiContainer &&
      window.getComputedStyle(uiContainer).display !== 'none' &&
      (!loadingScreen || window.getComputedStyle(loadingScreen).display === 'none') &&
      !swalOpen;

    hud.setAttribute('data-visible', uiVisible ? 'true' : 'false');
    document.body.setAttribute('data-hud-visible', uiVisible ? 'true' : 'false');

    const world = this.getWorld();
    if (!world) return;

    this.patchEngineForMobile(world);

    // Collapse dat.GUI once detected
    const dgList = document.querySelector('.dg.ac .dg.main.a > ul') as (HTMLUListElement & { __mobileInit?: boolean }) | null;
    if (dgList && !dgList.__mobileInit) {
      dgList.__mobileInit = true;
      this.setMenuOpen(false);
    }

    const player = this.getActivePlayer(world);
    const controlled = player?.controlledObject ?? null;
    // Use controlledObject (not occupyingSeat) so drive pedals vanish & release W/S immediately on exit
    const inVehicle = !!controlled;
    const nearestVehicle = !inVehicle && !player?.occupyingSeat
      ? findNearestVehicle(player?.position, world.vehicles, VEHICLE_ENTER_DISTANCE)
      : null;

    hud.setAttribute('data-in-vehicle', inVehicle ? 'true' : 'false');
    hud.setAttribute('data-near-vehicle', nearestVehicle ? 'true' : 'false');

    if (inVehicle !== this.lastInVehicle) {
      // Prevent stuck Gas/Reverse/Jump/Sprint when pedals appear/hide during enter/exit transition
      if (this.lastInVehicle !== null) {
        this.keys.releaseSource('btn-gas');
        this.keys.releaseSource('btn-reverse');
        this.keys.releaseSource('btn-jump');
        this.keys.releaseSource('btn-sprint');
        document.getElementById('btn-gas')?.classList.remove('active');
        document.getElementById('btn-reverse')?.classList.remove('active');
        document.getElementById('btn-jump')?.classList.remove('active');
        document.getElementById('btn-sprint')?.classList.remove('active');
      }
      this.lastInVehicle = inVehicle;
      const jumpLabel = document.getElementById('btn-jump-label');
      const jumpIcon = document.getElementById('btn-jump-icon');
      const sprintLabel = document.getElementById('btn-sprint-label');
      if (jumpLabel && jumpIcon && sprintLabel) {
        if (inVehicle) {
          jumpLabel.textContent = controlled?.entityType === ENTITY_HELI ? 'هبوط' : 'فرامل';
          jumpIcon.innerHTML = ICONS.brake;
          sprintLabel.textContent = controlled?.entityType === ENTITY_HELI ? 'صعود' : 'تيربو';
        } else {
          jumpLabel.textContent = 'قفز';
          jumpIcon.innerHTML = ICONS.jump;
          sprintLabel.textContent = 'ركض';
        }
      }
    }

    const vehicleBtn = document.getElementById('btn-vehicle');
    if (vehicleBtn) {
      const nearKey = inVehicle ? 'exit' : nearestVehicle ? `enter-${nearestVehicle.entityType}` : 'none';
      if (nearKey !== this.lastNearKey) {
        this.lastNearKey = nearKey;
        if (inVehicle) {
          vehicleBtn.innerHTML = `${ICONS.exit}<span id="btn-vehicle-label">نزول</span>`;
        } else if (nearestVehicle) {
          vehicleBtn.innerHTML = `${this.getVehicleIcon(nearestVehicle)}<span id="btn-vehicle-label">${this.getVehicleEnterLabel(nearestVehicle)}</span>`;
        }
      }
    }
  }
}

function bootstrap(): void {
  const controls = new MobileControls();
  window.mobileControls = controls;
  controls.mount();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
