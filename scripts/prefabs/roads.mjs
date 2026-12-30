// STEP 2.1–2.3 — road network prefabs (offline authored, vertex coloured).
import { Buf } from './glb.mjs';
import { C, cylinder, curbBand, disc, annulus, mix } from './geomkit.mjs';

const ROAD_HALF = 8; // 16 m asphalt (4 lanes @ 4 m)
const SIDEWALK = 2.5;
const SIDEWALK_TOP = 0.18;
const ASPHALT_TOP = 0.02;
const PAINT_Y = 0.026;

function paint(buf, x0, z0, x1, z1, y, color) {
  buf.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], color, [0, 1, 0]);
}

function sidewalks(buf, z0, z1) {
  for (const side of [-1, 1]) {
    const inner = side * ROAD_HALF;
    const outer = side * (ROAD_HALF + SIDEWALK);
    const a = Math.min(inner, outer);
    const b = Math.max(inner, outer);
    buf.boxMinMax(a, 0, z0, b, SIDEWALK_TOP, z1, C.sidewalk);
    // curb face (slightly darker lip that reads at street level)
    const ca = side > 0 ? inner : inner - 0.2;
    const cb = side > 0 ? inner + 0.2 : inner;
    buf.boxMinMax(ca, 0, z0, cb, SIDEWALK_TOP + 0.008, z1, C.curb_face);
  }
}

function avenueMarkings(buf, z0, z1) {
  // double yellow centre line
  paint(buf, -0.29, z0, -0.11, z1, PAINT_Y, C.line_yellow);
  paint(buf, 0.11, z0, 0.29, z1, PAINT_Y, C.line_yellow);
  // solid white edge lines
  paint(buf, -7.55, z0, -7.35, z1, PAINT_Y, C.line_white);
  paint(buf, 7.35, z0, 7.55, z1, PAINT_Y, C.line_white);
  // dashed lane separators, 4 m dash / 4 m gap (period 8 m keeps tiles seamless)
  for (const x of [-4, 4]) {
    for (let z = z0; z < z1 - 0.01; z += 8) {
      paint(buf, x - 0.09, z, x + 0.09, Math.min(z + 4, z1), PAINT_Y, C.line_white);
    }
  }
}

export function buildAvenueStraight() {
  const buf = new Buf();
  const half = 8;
  buf.boxMinMax(-ROAD_HALF, -0.24, -half, ROAD_HALF, ASPHALT_TOP, half, C.asphalt);
  sidewalks(buf, -half, half);
  avenueMarkings(buf, -half, half);
  // Visual only: the 1000x1000 map ground slab already provides the drivable surface.
  return { nodes: [{ name: 'AvenueStraight', buf }], colliders: [] };
}

export function buildAvenueCulDeSac() {
  const buf = new Buf();
  const r = 12;
  const cz = -12;
  const neckEnd = -3.1;

  disc(buf, { y: ASPHALT_TOP, z: cz, r, seg: 28, color: C.asphalt });
  buf.boxMinMax(-ROAD_HALF, -0.24, neckEnd, ROAD_HALF, ASPHALT_TOP, 0, C.asphalt);

  // raised sidewalk ring wraps the bulb, leaving the avenue mouth open
  const mouthHalf = Math.asin(ROAD_HALF / r);
  const start = Math.PI / 2 + mouthHalf;
  const end = Math.PI / 2 - mouthHalf + Math.PI * 2;
  annulus(buf, { y: SIDEWALK_TOP, z: cz, r0: r, r1: r + SIDEWALK, seg: 28, startAngle: start, endAngle: end, color: C.sidewalk });
  curbBand(buf, { z: cz, y0: ASPHALT_TOP, y1: SIDEWALK_TOP, r, seg: 28, startAngle: start, endAngle: end, color: C.curb_face });
  curbBand(buf, { z: cz, y0: 0, y1: SIDEWALK_TOP, r: r + SIDEWALK, seg: 28, startAngle: start, endAngle: end, color: mix(C.sidewalk, C.asphalt, 0.35) });

  // sidewalk mouths that meet the avenue tiles
  sidewalks(buf, neckEnd, 0);
  // centre line runs into the bulb
  paint(buf, -0.29, neckEnd, -0.11, 0, PAINT_Y, C.line_yellow);
  paint(buf, 0.11, neckEnd, 0.29, 0, PAINT_Y, C.line_yellow);

  return { nodes: [{ name: 'AvenueCulDeSac', buf }], colliders: [] };
}

export function buildOverpassBridge() {
  const buf = new Buf();
  const deckW = 12; // spans the avenue + sidewalks with clearance
  const deckL = 30;
  const structY = 0.9;
  const roadY = 1.0;

  // deck (pivot sits on the deck underside, so local y = 0 is 6.5 m above the street)
  buf.boxMinMax(-deckW / 2, 0, -deckL / 2, deckW / 2, structY, deckL / 2, C.overpass);
  buf.boxMinMax(-deckW / 2, structY, -deckL / 2, deckW / 2, roadY, deckL / 2, C.asphalt);

  // concrete parapets + rail posts
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? deckW / 2 - 0.4 : -deckW / 2;
    const x1 = sx > 0 ? deckW / 2 : -deckW / 2 + 0.4;
    buf.boxMinMax(x0, roadY, -deckL / 2, x1, roadY + 0.85, deckL / 2, C.barrier);
    buf.boxMinMax(x0 + 0.05, roadY + 0.85, -deckL / 2, x1 - 0.05, roadY + 1.05, deckL / 2, C.overpass);
    for (let z = -deckL / 2 + 1; z <= deckL / 2 - 1; z += 2.5) {
      buf.boxMinMax(x0 + 0.02, roadY + 1.05, z - 0.15, x1 - 0.02, roadY + 1.45, z + 0.15, C.barrier);
    }
  }

  // piers (extend from ground level up to the deck underside)
  for (const sz of [-1, 1]) {
    const pz = sz * 12;
    buf.boxMinMax(-1.6, -6.5, pz - 0.9, 1.6, 0, pz + 0.9, C.overpass);
    buf.boxMinMax(-2.2, -0.55, pz - 1.1, 2.2, 0, pz + 1.1, C.overpass);
    // pier footing
    buf.boxMinMax(-2.4, -6.5, pz - 1.25, 2.4, -6.1, pz + 1.25, mix(C.overpass, C.asphalt, 0.25));
  }

  // deck lane markings (bridge runs along local Z before the 90° layout rotation)
  paint(buf, -0.2, -deckL / 2, 0.2, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, -5.1, -deckL / 2, -4.9, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, 4.9, -deckL / 2, 5.1, deckL / 2, roadY + 0.006, C.line_white);

  return {
    nodes: [{ name: 'OverpassBridge', buf }],
    pivot: 'deck_underside_center',
    colliders: [
      { name: 'deck', size: [deckW, 1.0, deckL], offset: [0, 0.5, 0] },
      { name: 'parapet_west', size: [0.4, 1.45, deckL], offset: [-deckW / 2 + 0.2, 0.72, 0] },
      { name: 'parapet_east', size: [0.4, 1.45, deckL], offset: [deckW / 2 - 0.2, 0.72, 0] },
      { name: 'pier_north', size: [3.2, 6.5, 1.8], offset: [0, -3.25, 12] },
      { name: 'pier_south', size: [3.2, 6.5, 1.8], offset: [0, -3.25, -12] },
    ],
  };
}
