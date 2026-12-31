import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const browser = await puppeteer.launch({executablePath:'/usr/bin/chromium', headless:true, args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl','--ignore-gpu-blocklist','--window-size=1280,720'], protocolTimeout:900000});
const page = await browser.newPage();
await page.setViewport({width:1280,height:720});
const logs=[]; page.on('console',m=>logs.push(m.text())); page.on('pageerror',e=>logs.push('ERR '+e.message));
await page.goto('http://127.0.0.1:12000/',{waitUntil:'domcontentloaded',timeout:120000});
await page.waitForFunction('typeof window.crayBox!=="undefined"',{timeout:60000});
await page.evaluate('window.crayBox.enterSoutheastBox()');
await page.waitForFunction('!!window.SALAFIA_ROAD_NETWORK && !!window.getTerrainHeightAt && !!window.CRAYBOX_BLUEPRINT',{timeout:300000,polling:500});
await new Promise(r=>setTimeout(r,2000));
const data = await page.evaluate(()=>{
  const net = window.SALAFIA_ROAD_NETWORK;
  const bp = window.CRAYBOX_BLUEPRINT;
  const roads = net.roads.map(r=>({id:r.id,kind:r.kind,elevated:r.elevated,halfWidth:r.halfWidth,length:Math.round(r.length),stations:r.stations.map(s=>[Math.round(s.x),Math.round(s.y*10)/10,Math.round(s.z)])}));
  const bridges = (bp.bridges||[]).map(b=>({id:b.id,kind:b.kind,length:Math.round(b.length),width:b.width,deckY:b.deckY,start:b.start,end:b.end,center:b.center,pixelCount:b.pixelCount,dirX:b.dirX,dirZ:b.dirZ}));
  const railSegs = (bp.railNetwork?.segments||[]).map(s=>({x:Math.round(s.x),y:s.y,z:Math.round(s.z),dirX:s.dirX,dirZ:s.dirZ,isBridge:s.isBridge}));
  const lenOf = c => { let t=0; const p=c.points; for(let i=1;i<p.length;i++) t+=Math.hypot(p[i].x-p[i-1].x,p[i].z-p[i-1].z); return Math.round(t); };
  return {roads, bridges, railSegs, stats: net.stats, biomes: bp.biomes, spawn: bp.spawn,
    planRoadsLen: (bp.planRoads||[]).reduce((a,c)=>a+lenOf(c),0), planRoadsOW:(bp.planRoads||[]).filter(c=>c.overWater).length,
    planRailsLen: (bp.planRails||[]).reduce((a,c)=>a+lenOf(c),0), planRailsOW:(bp.planRails||[]).filter(c=>c.overWater).length,
    planRailsCount:(bp.planRails||[]).length, planRoadsCount:(bp.planRoads||[]).length};
});
fs.writeFileSync('/tmp/roads2.json', JSON.stringify(data));
console.log('roads:', data.roads.length, 'bridges:', data.bridges.length, 'railSegs:', data.railSegs.length);
console.log('stats:', JSON.stringify(data.stats));
console.log('planRoads', data.planRoadsCount, data.planRoadsLen, 'OW', data.planRoadsOW);
console.log('planRails', data.planRailsCount, data.planRailsLen, 'OW', data.planRailsOW);
data.bridges.forEach(b=>console.log(`BRIDGE ${b.id} kind=${b.kind} len=${b.length} w=${b.width} deckY=${b.deckY} px=${b.pixelCount} start=${JSON.stringify(b.start)} end=${JSON.stringify(b.end)} center=${JSON.stringify(b.center)}`));
await browser.close();
