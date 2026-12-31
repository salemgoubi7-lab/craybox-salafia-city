// Headless Chromium harness for the Salafia City road QA pipeline.
// Boots the launcher, enters Southeast BOX, waits for the road network and exposes
// camera / screenshot helpers used by the meter-by-meter audit and the visual sweep.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '../..');
export const OUT_DIR = path.resolve(ROOT, 'tools/qa-output');

const CHROME_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

export function chromiumPath() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('No Chromium binary found; set CHROMIUM_PATH');
}

export function outPath(...parts) {
  const dir = path.join(OUT_DIR, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function launch({ width = 1280, height = 720, url = 'http://127.0.0.1:12000/' } = {}) {
  const browser = await puppeteer.launch({
    executablePath: chromiumPath(),
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `--window-size=${width},${height}`,
    ],
    protocolTimeout: 900000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  return { browser, page, logs };
}

/** Enters the district and waits until the road network + terrain query are live. */
export async function enterWorld(page, { timeout = 300000 } = {}) {
  await page.waitForFunction('typeof window.crayBox !== "undefined"', { timeout: 60000 });
  await page.evaluate('window.crayBox.enterSoutheastBox()');
  await page.waitForFunction('!!window.SALAFIA_ROAD_NETWORK && !!window.getTerrainHeightAt', { timeout, polling: 500 });
  // Let the first frames render and the chunk streamer settle.
  await new Promise((resolve) => setTimeout(resolve, 4000));
}

/** Injects the audit bundle built by scripts/build-road-audit.mjs. */
export async function loadAuditBundle(page) {
  const bundle = path.join(ROOT, 'public/build/road-audit.min.js');
  if (!fs.existsSync(bundle)) throw new Error('Missing public/build/road-audit.min.js — run npm run build:audit');
  await page.addScriptTag({ url: 'build/road-audit.min.js' });
  await page.waitForFunction('!!window.SALAFIA_ROAD_AUDIT', { timeout: 30000 });
}

/** Free camera: place the world camera at an explicit pose (x, y, z) looking at a target. */
export async function setCamera(page, from, target, { fov = 55 } = {}) {
  await page.evaluate(
    (f, t, fovValue) => {
      const cam = window.CRAYBOX_CAMERA;
      if (!cam) throw new Error('window.CRAYBOX_CAMERA is not exposed');
      const world = window.CRAYBOX_WORLD;
      if (world && world.cameraOperator && !world.__qaFreeCam) {
        // QA sweep owns the camera: stop the player-follow operator from snapping it back.
        world.cameraOperator.update = () => {};
        world.__qaFreeCam = true;
      }
      cam.position.set(f[0], f[1], f[2]);
      cam.up.set(0, 1, 0);
      cam.lookAt(t[0], t[1], t[2]);
      cam.fov = fovValue;
      cam.far = 12000;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
    },
    from,
    target,
    fov
  );
  await new Promise((resolve) => setTimeout(resolve, 350));
}

export async function shot(page, name) {
  const rel = name.endsWith('.png') ? name : name + '.png';
  const file = path.join(outPath(), 'screens', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  return file;
}

export async function hideHud(page) {
  await page.evaluate(() => {
    for (const child of Array.from(document.body.children)) {
      if (child.tagName === 'CANVAS' || child.tagName === 'SCRIPT') continue;
      child.style.setProperty('display', 'none', 'important');
    }
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';
  });
}

/** Clears atmospheric haze so aerial inspection shots read the geometry, not the fog. */
export async function clearFog(page) {
  await page.evaluate(() => {
    const world = window.CRAYBOX_WORLD;
    const fog = world && world.graphicsWorld && world.graphicsWorld.fog;
    if (fog) fog.density = 0.000012;
  });
}

export async function close(browser) {
  await browser.close();
}
