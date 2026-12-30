interface SketchbookNamespace {
  World: new (mapName?: string) => {
    destroy?(): void;
  };
}

interface CrayBoxAPI {
  enterSoutheastBox(): Promise<void>;
  returnToLauncher(): void;
  isPlaying(): boolean;
}

declare global {
  interface Window {
    Sketchbook?: SketchbookNamespace;
    crayBox?: CrayBoxAPI;
  }
}

const ENGINE_SCRIPT_URL = 'build/sketchbook.min.js';
const COVER_IMAGE_URL = 'assets/southeast_box_cover.jpg';

const LOGO_SVG =
  '<svg class="cb-logo-mark" viewBox="0 0 36 36" fill="none" aria-hidden="true">' +
  '<rect x="2" y="2" width="32" height="32" rx="9" fill="#f59e0b"/>' +
  '<path d="M18 8.5 27 13.7v8.6L18 27.5 9 22.3v-8.6L18 8.5Z" fill="#121316"/>' +
  '<path d="M18 8.5 27 13.7 18 18.8 9 13.7 18 8.5Z" fill="#2a241b"/>' +
  '<path d="M18 18.8 27 13.7v8.6L18 27.5v-8.7Z" fill="#1c1917"/>' +
  '<path d="M18 18.8 9 13.7v8.6L18 27.5v-8.7Z" fill="#f59e0b" fill-opacity="0.22"/>' +
  '</svg>';

const PLAY_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.8-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/>' +
  '</svg>';

const LOCK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="5" y="11" width="14" height="10" rx="2.5"/>' +
  '<path d="M8 11V7a4 4 0 0 1 8 0v4"/>' +
  '</svg>';

class CrayBoxLauncher {
  private root: HTMLElement | null = null;
  private playBtn: HTMLButtonElement | null = null;
  private errorEl: HTMLElement | null = null;
  private scriptPromise: Promise<void> | null = null;
  private launching = false;
  private playing = false;

  public mount(): void {
    if (document.getElementById('cray-launcher')) return;

    const el = document.createElement('div');
    el.id = 'cray-launcher';
    el.setAttribute('data-hidden', 'false');
    el.setAttribute('dir', 'rtl');
    el.innerHTML =
      '<header class="cb-header">' +
        '<div class="cb-header-inner">' +
          '<div class="cb-brand" aria-label="CRAY BOX">' +
            LOGO_SVG +
            '<span class="cb-brand-name">CRAY <span>BOX</span></span>' +
          '</div>' +
          '<span class="cb-header-note">منصة العوالم المفتوحة</span>' +
        '</div>' +
      '</header>' +
      '<main class="cb-main">' +
        '<article class="cb-featured-card" data-testid="card-southeast-box">' +
          '<div class="cb-featured-media">' +
            `<img src="${COVER_IMAGE_URL}" alt="Southeast BOX" loading="eager" decoding="async" />` +
          '</div>' +
          '<div class="cb-featured-body">' +
            '<span class="cb-eyebrow">الماب الرسمي الأول</span>' +
            '<h1 class="cb-map-title">Southeast BOX</h1>' +
            '<p class="cb-map-desc">عالم مفتوح مستوحى من لوس سانتوس - قيد التطوير</p>' +
            '<div class="cb-meta-line">' +
              '<span>1000 × 1000</span>' +
              '<span class="cb-meta-sep">·</span>' +
              '<span>سيارة ومروحية</span>' +
              '<span class="cb-meta-sep">·</span>' +
              '<span>أرض بناء نظيفة</span>' +
            '</div>' +
            '<div class="cb-actions">' +
              '<button id="cb-play-btn" class="cb-play-btn" type="button" data-testid="btn-enter-map">' +
                PLAY_SVG +
                '<span>دخول الماب</span>' +
              '</button>' +
            '</div>' +
            '<p id="cb-error-msg" class="cb-error-msg" role="alert" aria-live="polite"></p>' +
          '</div>' +
        '</article>' +
        '<section class="cb-locked-grid" aria-label="مابات قادمة">' +
          '<article class="cb-locked-card" aria-disabled="true" data-testid="card-locked-1">' +
            `<div class="cb-lock-icon">${LOCK_SVG}</div>` +
            '<div class="cb-locked-copy">' +
              '<h2 class="cb-locked-title">قريباً - مابات المجتمع</h2>' +
              '<p class="cb-locked-sub">عوالم وخرائط من صنع اللاعبين</p>' +
            '</div>' +
          '</article>' +
          '<article class="cb-locked-card" aria-disabled="true" data-testid="card-locked-2">' +
            `<div class="cb-lock-icon">${LOCK_SVG}</div>` +
            '<div class="cb-locked-copy">' +
              '<h2 class="cb-locked-title">قريباً - مابات المجتمع</h2>' +
              '<p class="cb-locked-sub">سباقات وتحديات جماعية قادمة</p>' +
            '</div>' +
          '</article>' +
        '</section>' +
      '</main>';

    // Graceful CSS-grid fallback if cover image fails to load
    const coverImg = el.querySelector('img');
    coverImg?.addEventListener('error', () => {
      coverImg.style.display = 'none';
    });

    document.body.appendChild(el);
    this.root = el;
    this.playBtn = el.querySelector('#cb-play-btn');
    this.errorEl = el.querySelector('#cb-error-msg');

    this.playBtn?.addEventListener('click', () => {
      void this.enterSoutheastBox();
    });

    document.body.setAttribute('data-launcher-open', 'true');
  }

  private loadEngineScript(): Promise<void> {
    if (window.Sketchbook?.World) {
      return Promise.resolve();
    }
    if (this.scriptPromise) {
      return this.scriptPromise;
    }

    this.scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = ENGINE_SCRIPT_URL;
      script.async = true;
      script.onload = () => {
        if (window.Sketchbook?.World) {
          resolve();
        } else {
          this.scriptPromise = null;
          reject(new Error('Engine namespace missing after load.'));
        }
      };
      script.onerror = () => {
        script.remove();
        this.scriptPromise = null;
        reject(new Error('Failed to load 3D engine script.'));
      };
      document.head.appendChild(script);
    });

    return this.scriptPromise;
  }

  private setButtonLoading(loading: boolean): void {
    if (!this.playBtn) return;
    this.playBtn.disabled = loading;
    if (loading) {
      this.playBtn.innerHTML = '<span class="cb-spinner" aria-hidden="true"></span><span>جاري التحميل...</span>';
    } else {
      this.playBtn.innerHTML = `${PLAY_SVG}<span>دخول الماب</span>`;
    }
  }

  public async enterSoutheastBox(): Promise<void> {
    if (this.launching || this.playing) return;
    this.launching = true;
    if (this.errorEl) this.errorEl.textContent = '';
    this.setButtonLoading(true);

    try {
      await this.loadEngineScript();

      // Clean any stale world just in case
      if (window.world && typeof window.world.destroy === 'function') {
        window.world.destroy();
        window.world = undefined;
      }

      if (this.root) this.root.setAttribute('data-hidden', 'true');
      document.body.setAttribute('data-launcher-open', 'false');

      window.mobileControls?.prepareForGame?.();

      const world = new window.Sketchbook!.World('southeast-box');
      window.world = world as unknown as Window['world'];
      this.playing = true;
    } catch (err) {
      if (this.root) this.root.setAttribute('data-hidden', 'false');
      document.body.setAttribute('data-launcher-open', 'true');
      if (this.errorEl) {
        this.errorEl.textContent = 'تعذّر تشغيل المحرك ثلاثي الأبعاد. حاول مرة أخرى.';
      }
      console.error(err);
    } finally {
      this.launching = false;
      this.setButtonLoading(false);
    }
  }

  public returnToLauncher(): void {
    window.mobileControls?.resetForLauncher?.();

    const activeWorld = window.world as ({ destroy?: () => void } | undefined);
    if (activeWorld && typeof activeWorld.destroy === 'function') {
      activeWorld.destroy();
    }
    window.world = undefined;

    this.playing = false;
    this.launching = false;
    this.setButtonLoading(false);
    if (this.errorEl) this.errorEl.textContent = '';

    if (this.root) {
      this.root.setAttribute('data-hidden', 'false');
    }
    document.body.setAttribute('data-launcher-open', 'true');
    document.body.setAttribute('data-hud-visible', 'false');
    document.body.setAttribute('data-menu-open', 'false');
  }

  public isPlaying(): boolean {
    return this.playing;
  }
}

function bootstrapLauncher(): void {
  const launcher = new CrayBoxLauncher();
  launcher.mount();
  window.crayBox = {
    enterSoutheastBox: () => launcher.enterSoutheastBox(),
    returnToLauncher: () => launcher.returnToLauncher(),
    isPlaying: () => launcher.isPlaying(),
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapLauncher);
} else {
  bootstrapLauncher();
}
