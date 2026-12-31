import { launch, enterWorld, shot } from './browser.mjs';
const { browser, page, logs } = await launch();
try {
  await enterWorld(page);
  const info = await page.evaluate(() => ({
    stats: window.SALAFIA_ROAD_NETWORK.stats,
    roads: window.SALAFIA_ROAD_NETWORK.roads.map((r) => [r.id, r.kind, r.stations.length, Math.round(r.length)]),
    islands: window.SALAFIA_ROAD_NETWORK.island.length,
    cam: [window.CRAYBOX_CAMERA.position.x, window.CRAYBOX_CAMERA.position.y, window.CRAYBOX_CAMERA.position.z],
  }));
  console.log(JSON.stringify(info, null, 1).slice(0, 3000));
  console.log(await shot(page, 'smoke/overview'));
} finally { await browser.close(); }
console.log(logs.filter((l) => /Salafia|error|Error/.test(l)).slice(0, 25).join('\n'));
