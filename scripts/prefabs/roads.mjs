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
  const deckW = 12; // local X = deck width (rotated 90° in layout, so it spans world Z)
  const deckL = 30; // local Z = module length (rotated 90° in layout => world X)
  const structY = 0.9;
  const roadY = 1.0;
  const girderHalf = 4.0; // girder / pier column line, under the deck
  const girderW = 1.2;
  const groundY = -6.5; // pivot is the deck underside, so local -6.5 is street level

  // deck slab + wearing course (ends are flush at local z = ±15 => zero-gap tiling)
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

  // two longitudinal girders run the full module so the seam between segments reads as
  // one continuous beam bridge
  for (const sx of [-1, 1]) {
    buf.boxMinMax(
      sx * girderHalf - girderW / 2,
      -0.65,
      -deckL / 2,
      sx * girderHalf + girderW / 2,
      0,
      deckL / 2,
      C.overpass
    );
  }

  // single mid-span pier bent: columns at local x = ±4 keep every pier out of the
  // avenue corridor (world |x| <= 8) once the module is rotated and tiled
  for (const sx of [-1, 1]) {
    const px = sx * girderHalf;
    buf.boxMinMax(px - 0.6, groundY, -0.6, px + 0.6, -1.35, 0.6, C.overpass);
    buf.boxMinMax(px - 1.0, groundY, -0.9, px + 1.0, groundY + 0.4, 0.9, mix(C.overpass, C.asphalt, 0.25));
  }
  // transverse cap beam tying the columns under the girders
  buf.boxMinMax(-4.8, -1.35, -1.1, 4.8, -0.65, 1.1, C.overpass);

  // deck lane markings (bridge runs along local Z before the 90° layout rotation)
  paint(buf, -0.2, -deckL / 2, 0.2, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, -5.1, -deckL / 2, -4.9, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, 4.9, -deckL / 2, 5.1, deckL / 2, roadY + 0.006, C.line_white);

  return {
    nodes: [{ name: 'OverpassBridge', buf }],
    pivot: 'deck_underside_center',
    colliders: [
      { name: 'deck', size: [deckW, 1.0, deckL], offset: [0, 0.5, 0] },
      { name: 'parapet_west', size: [0.4, 1.2, deckL], offset: [-deckW / 2 + 0.2, 1.6, 0] },
      { name: 'parapet_east', size: [0.4, 1.2, deckL], offset: [deckW / 2 - 0.2, 1.6, 0] },
      { name: 'girder_west', size: [girderW, 0.65, deckL], offset: [-girderHalf, -0.325, 0] },
      { name: 'girder_east', size: [girderW, 0.65, deckL], offset: [girderHalf, -0.325, 0] },
      { name: 'pier_cap', size: [9.6, 0.7, 2.2], offset: [0, -1.0, 0] },
      { name: 'pier_col_west', size: [1.2, 5.15, 1.2], offset: [-girderHalf, -3.925, 0] },
      { name: 'pier_col_east', size: [1.2, 5.15, 1.2], offset: [girderHalf, -3.925, 0] },
      { name: 'pier_foot_west', size: [2.0, 0.4, 1.8], offset: [-girderHalf, -6.3, 0] },
      { name: 'pier_foot_east', size: [2.0, 0.4, 1.8], offset: [girderHalf, -6.3, 0] },
    ],
  };
}

/**
 * Grounded bridge abutment: a solid block whose top is flush with the deck driving
 * surface (7.5 m) and whose parapets continue the deck parapets, so a tiled span can
 * terminate on solid ground instead of floating or being cut off.
 * Local +X points outward (away from the span).
 */
export function buildOverpassAbutment() {
  const buf = new Buf();
  const halfL = 3; // local X: -3 (inner, flush with the deck end) .. +3 (outer face)
  const halfW = 6; // local Z: matches the 12 m deck width
  const roadTop = 7.5;
  const parapetTop = roadTop + 1.45;

  // plinth + main mass
  buf.boxMinMax(-halfL - 0.4, 0, -halfW - 0.6, halfL + 0.4, 1.2, halfW + 0.6, mix(C.overpass, C.asphalt, 0.2));
  buf.boxMinMax(-halfL, 1.2, -halfW, halfL, roadTop - 0.1, halfW, C.overpass);
  buf.boxMinMax(-halfL, roadTop - 0.1, -halfW, halfL, roadTop, halfW, C.asphalt);

  // parapets continue the deck profile along both sides
  for (const sz of [-1, 1]) {
    const z0 = sz > 0 ? halfW - 0.4 : -halfW;
    const z1 = sz > 0 ? halfW : -halfW + 0.4;
    buf.boxMinMax(-halfL, roadTop, z0, halfL, roadTop + 0.85, z1, C.barrier);
    buf.boxMinMax(-halfL, roadTop + 0.85, z0 + 0.05, halfL, roadTop + 1.05, z1 - 0.05, C.overpass);
    for (let x = -halfL + 0.6; x <= halfL - 0.6; x += 2.4) {
      buf.boxMinMax(x - 0.15, roadTop + 1.05, z0 + 0.02, x + 0.15, parapetTop, z1 - 0.02, C.barrier);
    }
  }

  // outer end wall closes the landing so nobody can walk off the span
  buf.boxMinMax(halfL - 0.4, roadTop, -halfW + 0.4, halfL, parapetTop, halfW - 0.4, C.barrier);

  return {
    nodes: [{ name: 'OverpassAbutment', buf }],
    pivot: 'bottom_center',
    colliders: [
      { name: 'abutment', size: [halfL * 2, roadTop, halfW * 2], offset: [0, roadTop / 2, 0] },
      { name: 'parapet_north', size: [halfL * 2, 1.2, 0.4], offset: [0, roadTop + 0.6, halfW - 0.2] },
      { name: 'parapet_south', size: [halfL * 2, 1.2, 0.4], offset: [0, roadTop + 0.6, -halfW + 0.2] },
      { name: 'end_wall', size: [0.4, 1.2, halfW * 2 - 0.8], offset: [halfL - 0.2, roadTop + 0.6, 0] },
    ],
  };
}
