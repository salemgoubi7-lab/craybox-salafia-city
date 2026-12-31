// STEP 2.1–2.3 — road network prefabs (offline authored, vertex coloured).
import { Buf } from './glb.mjs';
import { C, cylinder, curbBand, disc, annulus, mix } from './geomkit.mjs';

const WHITE = [1, 1, 1];
const BLACK = [0, 0, 0];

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
    // expansion joints every 4 m, aligned to the 4 m grid so tiles stay continuous
    const jointColor = mix(C.sidewalk, C.asphalt, 0.45);
    for (let z = Math.ceil(z0 / 4) * 4; z < z1 - 0.05; z += 4) {
      if (z <= z0 + 0.05) continue;
      paint(buf, a + 0.02, z - 0.035, b - 0.02, z + 0.035, SIDEWALK_TOP + 0.003, jointColor);
    }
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
  // The asphalt sits 2 cm above the grass terrain, so only the raised sidewalk needs a
  // collider: it is what the character step-up climbs and stands on.
  return {
    nodes: [{ name: 'AvenueStraight', buf }],
    colliders: [
      { name: 'sidewalk_west', size: [SIDEWALK, SIDEWALK_TOP, half * 2], offset: [-(ROAD_HALF + SIDEWALK / 2), SIDEWALK_TOP / 2, 0] },
      { name: 'sidewalk_east', size: [SIDEWALK, SIDEWALK_TOP, half * 2], offset: [ROAD_HALF + SIDEWALK / 2, SIDEWALK_TOP / 2, 0] },
    ],
  };
}

/**
 * Dead-end turnaround: a 9 m asphalt bulb with a sidewalk ring, pivot on the road end
 * plane (local z = 0) and the bulb 9 m down local -Z. Rotation puts the mouth against the
 * last straight tile, so an arm can end in a cul-de-sac instead of a raw asphalt cut.
 */
export function buildStreetEnd20() {
  const buf = new Buf();
  const r = 9;
  const cz = -9;
  const seg = 24;
  const mouthHalf = Math.asin(ROAD_HALF / r);

  disc(buf, { y: ASPHALT_TOP, z: cz, r, seg, color: C.asphalt });
  buf.boxMinMax(-ROAD_HALF, -0.24, -2, ROAD_HALF, ASPHALT_TOP, 0.4, C.asphalt);

  const start = Math.PI / 2 + mouthHalf;
  const end = Math.PI / 2 - mouthHalf + Math.PI * 2;
  annulus(buf, { y: SIDEWALK_TOP, z: cz, r0: r, r1: r + SIDEWALK, seg, startAngle: start, endAngle: end, color: C.sidewalk });
  curbBand(buf, { z: cz, y0: ASPHALT_TOP, y1: SIDEWALK_TOP, r, seg, startAngle: start, endAngle: end, color: C.curb_face });
  curbBand(buf, { z: cz, y0: 0, y1: SIDEWALK_TOP, r: r + SIDEWALK, seg, startAngle: start, endAngle: end, color: mix(C.sidewalk, C.asphalt, 0.35) });
  sidewalks(buf, -1.2, 0);

  // 12 boxes are enough to approximate the ring for the character capsule
  const ringSegments = [];
  const ringSeg = 12;
  for (let i = 0; i < ringSeg; i += 1) {
    const a = start + ((end - start) * i) / ringSeg;
    const b = start + ((end - start) * (i + 1)) / ringSeg;
    const mid = (a + b) / 2;
    const chord = 2 * (r + SIDEWALK / 2) * Math.sin((b - a) / 2) + 0.05;
    ringSegments.push({
      name: `ring_${String(i).padStart(2, '0')}`,
      size: [chord, SIDEWALK_TOP, SIDEWALK],
      offset: [(r + SIDEWALK / 2) * Math.cos(mid), SIDEWALK_TOP / 2, cz + (r + SIDEWALK / 2) * Math.sin(mid)],
      rotationY: -mid + Math.PI / 2,
    });
  }
  return { nodes: [{ name: 'StreetEnd', buf }], colliders: ringSegments };
}

/**
 * 16 x 16 four-way junction: the N-S avenue and an E-W street meet here. The asphalt
 * covers the whole tile so both corridors stay seamless, and four corner squares carry
 * the sidewalk across each quadrant where the two sidewalk runs meet.
 */
export function buildAvenueCross16() {
  const buf = new Buf();
  const half = 8;
  buf.boxMinMax(-ROAD_HALF, -0.24, -half, ROAD_HALF, ASPHALT_TOP, half, C.asphalt);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x0 = sx > 0 ? ROAD_HALF : -ROAD_HALF - SIDEWALK;
      const x1 = sx > 0 ? ROAD_HALF + SIDEWALK : -ROAD_HALF;
      const z0 = sz > 0 ? half : -half - SIDEWALK;
      const z1 = sz > 0 ? half + SIDEWALK : -half;
      buf.boxMinMax(x0, 0, z0, x1, SIDEWALK_TOP, z1, C.sidewalk);
      // curb faces on the two edges that look at the roadway
      const cx0 = sx > 0 ? ROAD_HALF : -ROAD_HALF - 0.2;
      const cx1 = sx > 0 ? ROAD_HALF + 0.2 : -ROAD_HALF;
      buf.boxMinMax(cx0, 0, z0, cx1, SIDEWALK_TOP + 0.008, z1, C.curb_face);
      const cz0 = sz > 0 ? half : -half - 0.2;
      const cz1 = sz > 0 ? half + 0.2 : -half;
      buf.boxMinMax(x0, 0, cz0, x1, SIDEWALK_TOP + 0.008, cz1, C.curb_face);
    }
  }

  // stop lines: one per approach, on the right-hand half of that approach
  paint(buf, -7.4, 6.9, -0.4, 7.1, PAINT_Y, C.line_white);
  paint(buf, 0.4, -7.1, 7.4, -6.9, PAINT_Y, C.line_white);
  paint(buf, 6.9, 0.4, 7.1, 7.4, PAINT_Y, C.line_white);
  paint(buf, -7.1, -7.4, -6.9, -0.4, PAINT_Y, C.line_white);

  const corners = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      corners.push({
        name: `corner_${sx > 0 ? 'e' : 'w'}${sz > 0 ? 'n' : 's'}`,
        size: [SIDEWALK, SIDEWALK_TOP, SIDEWALK],
        offset: [sx * (ROAD_HALF + SIDEWALK / 2), SIDEWALK_TOP / 2, sz * (half + SIDEWALK / 2)],
      });
    }
  }
  return { nodes: [{ name: 'AvenueCross', buf }], colliders: corners };
}

/**
 * 60 m drift / event plaza. Pivot sits on the avenue mouth plane (local z = 0); the bulb
 * centre is 28 m south of it, so a layout instance at (0, 0, -232) puts the centre at
 * (0, -260) and the 56 m asphalt disc stays tangent to the avenue throat.
 */
export function buildAvenueCulDeSac60() {
  const buf = new Buf();
  const r = 28; // asphalt bulb radius (56 m diameter)
  const cz = -28; // bulb centre in prefab space
  const seg = 56; // 3.2 m facets: smooth enough for a 28 m circle, cheap on mobile
  const mouthHalf = Math.asin(ROAD_HALF / r); // half angle of the 16 m avenue mouth
  const start = Math.PI / 2 + mouthHalf;
  const end = Math.PI / 2 - mouthHalf + Math.PI * 2;

  // bulb + throat. Both use C.asphalt at the same Y, so the coplanar overlap is invisible
  // and there is no pinch where the 16 m avenue widens into the disc.
  disc(buf, { y: ASPHALT_TOP, z: cz, r, seg, color: C.asphalt });
  buf.boxMinMax(-ROAD_HALF, -0.24, -3, ROAD_HALF, ASPHALT_TOP, 0.4, C.asphalt);

  // raised sidewalk ring wraps the bulb, leaving the avenue mouth open
  annulus(buf, { y: SIDEWALK_TOP, z: cz, r0: r, r1: r + SIDEWALK, seg, startAngle: start, endAngle: end, color: C.sidewalk });
  curbBand(buf, { z: cz, y0: ASPHALT_TOP, y1: SIDEWALK_TOP, r, seg, startAngle: start, endAngle: end, color: C.curb_face });
  curbBand(buf, { z: cz, y0: 0, y1: SIDEWALK_TOP, r: r + SIDEWALK, seg, startAngle: start, endAngle: end, color: mix(C.sidewalk, C.asphalt, 0.35) });

  // sidewalk corners that meet the avenue tiles
  sidewalks(buf, -1.2, 0);
  // centre line runs into the bulb
  paint(buf, -0.29, -3, -0.11, 0, PAINT_Y, C.line_yellow);
  paint(buf, 0.11, -3, 0.29, 0, PAINT_Y, C.line_yellow);

  // subtle dashed drift rings (deterministic, no per-frame work)
  for (const ringR of [12, 20]) {
    const dashes = 24;
    const half = (Math.PI * 2) / dashes / 3;
    for (let i = 0; i < dashes; i += 1) {
      const a = (i / dashes) * Math.PI * 2;
      const r0 = ringR - 0.3;
      const r1 = ringR + 0.3;
      const p0 = [Math.cos(a - half) * r0, PAINT_Y, cz + Math.sin(a - half) * r0];
      const p1 = [Math.cos(a - half) * r1, PAINT_Y, cz + Math.sin(a - half) * r1];
      const p2 = [Math.cos(a + half) * r1, PAINT_Y, cz + Math.sin(a + half) * r1];
      const p3 = [Math.cos(a + half) * r0, PAINT_Y, cz + Math.sin(a + half) * r0];
      buf.quad(p0, p1, p2, p3, C.line_white, [0, 1, 0]);
    }
  }

  // Sidewalk colliders: 18 tangential boxes follow the ring so the step-up can climb it.
  const colliders = [];
  const steps = 18;
  const arc = end - start;
  const ringMid = r + SIDEWALK / 2;
  const chord = 2 * ringMid * Math.sin(arc / steps / 2) * 1.12;
  for (let i = 0; i < steps; i += 1) {
    const a = start + ((i + 0.5) / steps) * arc;
    colliders.push({
      name: `ring_${String(i).padStart(2, '0')}`,
      size: [SIDEWALK, SIDEWALK_TOP, chord],
      offset: [Math.cos(a) * ringMid, SIDEWALK_TOP / 2, cz + Math.sin(a) * ringMid],
      rotationY: (-a * 180) / Math.PI,
    });
  }
  for (const side of [-1, 1]) {
    colliders.push({
      name: side > 0 ? 'mouth_east' : 'mouth_west',
      size: [SIDEWALK, SIDEWALK_TOP, 1.2],
      offset: [side * (ROAD_HALF + SIDEWALK / 2), SIDEWALK_TOP / 2, -0.6],
    });
  }

  return {
    nodes: [{ name: 'AvenueCulDeSac60', buf }],
    colliders,
  };
}

export function buildOverpassBridge() {
  const buf = new Buf();
  const deckW = 12; // local X = deck width (rotated 90 deg in layout, so it spans world Z)
  const deckL = 30; // local Z = module length (rotated 90 deg in layout => world X)
  const structY = 0.9;
  const roadY = 1.0;
  const girderHalf = 4.0; // girder / pier column line, under the deck
  const girderW = 1.3;
  const groundY = -6.5; // pivot is the deck underside, so local -6.5 is street level
  const parapetT = 0.45;
  const parapetH = 0.95;
  const copingT = 0.14;
  const postH = 0.42;
  const coping = mix(C.overpass, WHITE, 0.18);
  const soffit = mix(C.overpass, C.asphalt, 0.22);

  // deck slab (soffit tone) + dark asphalt wearing course; ends flush at z = +-15
  buf.boxMinMax(-deckW / 2, 0, -deckL / 2, deckW / 2, structY, deckL / 2, soffit);
  buf.boxMinMax(-deckW / 2, structY, -deckL / 2, deckW / 2, roadY, deckL / 2, C.asphalt);
  buf.boxMinMax(-deckW / 2 - 0.12, structY - 0.12, -deckL / 2, deckW / 2 + 0.12, structY, deckL / 2, C.overpass);

  // thick concrete parapets: solid wall + coping + rail posts
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? deckW / 2 - parapetT : -deckW / 2;
    const x1 = sx > 0 ? deckW / 2 : -deckW / 2 + parapetT;
    buf.boxMinMax(x0, roadY, -deckL / 2, x1, roadY + parapetH, deckL / 2, C.overpass);
    const c0 = sx > 0 ? x0 - 0.05 : x0;
    const c1 = sx > 0 ? x1 : x1 + 0.05;
    buf.boxMinMax(c0, roadY + parapetH, -deckL / 2, c1, roadY + parapetH + copingT, deckL / 2, coping);
    for (let z = -deckL / 2 + 1; z <= deckL / 2 - 1; z += 2.5) {
      buf.boxMinMax(c0 + 0.08, roadY + parapetH + copingT, z - 0.15, c1 - 0.08, roadY + parapetH + copingT + postH, z + 0.15, mix(C.overpass, BLACK, 0.12));
    }
  }

  // two longitudinal girders run the full module so the seam between segments reads as
  // one continuous beam bridge
  for (const sx of [-1, 1]) {
    buf.boxMinMax(sx * girderHalf - girderW / 2, -0.65, -deckL / 2, sx * girderHalf + girderW / 2, 0, deckL / 2, C.overpass);
  }

  // single mid-span pier bent: 1.5 m square columns on 2.2 m footings, at local x = +-4 so
  // every pier stays outside the avenue corridor (world |x| <= 8) once rotated and tiled
  for (const sx of [-1, 1]) {
    const px = sx * girderHalf;
    buf.boxMinMax(px - 1.1, groundY, -1.1, px + 1.1, groundY + 0.45, 1.1, mix(C.overpass, C.asphalt, 0.3));
    buf.boxMinMax(px - 0.75, groundY + 0.45, -0.75, px + 0.75, -1.35, 0.75, C.overpass);
    // clean pier cap under the girders
    buf.boxMinMax(px - 0.95, -1.45, -0.95, px + 0.95, -1.3, 0.95, mix(C.overpass, WHITE, 0.12));
  }
  // transverse cap beam tying the columns under the girders
  buf.boxMinMax(-5.2, -1.3, -1.15, 5.2, -0.65, 1.15, C.overpass);

  // deck lane markings (bridge runs along local Z before the 90 deg layout rotation)
  paint(buf, -0.2, -deckL / 2, 0.2, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, -5.1, -deckL / 2, -4.9, deckL / 2, roadY + 0.006, C.line_white);
  paint(buf, 4.9, -deckL / 2, 5.1, deckL / 2, roadY + 0.006, C.line_white);

  return {
    nodes: [{ name: 'OverpassBridge', buf }],
    pivot: 'deck_underside_center',
    colliders: [
      { name: 'deck', size: [deckW, 1.0, deckL], offset: [0, 0.5, 0] },
      { name: 'parapet_west', size: [parapetT, parapetH + copingT + postH, deckL], offset: [-deckW / 2 + parapetT / 2, roadY + (parapetH + copingT + postH) / 2, 0] },
      { name: 'parapet_east', size: [parapetT, parapetH + copingT + postH, deckL], offset: [deckW / 2 - parapetT / 2, roadY + (parapetH + copingT + postH) / 2, 0] },
      { name: 'girder_west', size: [girderW, 0.65, deckL], offset: [-girderHalf, -0.325, 0] },
      { name: 'girder_east', size: [girderW, 0.65, deckL], offset: [girderHalf, -0.325, 0] },
      { name: 'pier_cap', size: [10.4, 0.65, 2.3], offset: [0, -0.975, 0] },
      { name: 'pier_col_west', size: [1.5, 5.15, 1.5], offset: [-girderHalf, -3.925, 0] },
      { name: 'pier_col_east', size: [1.5, 5.15, 1.5], offset: [girderHalf, -3.925, 0] },
      { name: 'pier_foot_west', size: [2.2, 0.45, 2.2], offset: [-girderHalf, -6.275, 0] },
      { name: 'pier_foot_east', size: [2.2, 0.45, 2.2], offset: [girderHalf, -6.275, 0] },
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
    buf.boxMinMax(-halfL, roadTop, z0, halfL, roadTop + 0.95, z1, C.overpass);
    buf.boxMinMax(-halfL, roadTop + 0.95, z0 + 0.05, halfL, roadTop + 1.09, z1 - 0.05, mix(C.overpass, WHITE, 0.18));
    for (let x = -halfL + 0.6; x <= halfL - 0.6; x += 2.4) {
      buf.boxMinMax(x - 0.15, roadTop + 1.09, z0 + 0.07, x + 0.15, parapetTop, z1 - 0.07, mix(C.overpass, BLACK, 0.12));
    }
  }

  // outer end wall closes the landing so nobody can walk off the span
  buf.boxMinMax(halfL - 0.4, roadTop, -halfW + 0.4, halfL, parapetTop, halfW - 0.4, C.overpass);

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

/**
 * Frontage paving for one house lot, authored in the house's local frame: the driveway
 * runs from the garage side of the facade to the kerb, the walkway links the porch steps.
 * Pivot = house origin, front facade at -Z, so the pad lines up with every house prefab.
 */
export function buildDrivewayPad() {
  const buf = new Buf();
  // driveway: 9.6 m from the facade line to the kerb
  buf.boxMinMax(1.4, 0, -14.4, 5.8, 0.02, -4.8, C.driveway);
  // kerb apron so the pad reads as a dropped crossing
  buf.boxMinMax(1.5, 0, -14.4, 5.7, 0.03, -13.9, mix(C.driveway, C.sidewalk, 0.35));
  // walkway from the porch steps to the kerb
  buf.boxMinMax(-2.8, 0, -14.4, -1.2, 0.02, -8.1, C.sidewalk);
  return { nodes: [{ name: 'DrivewayPad', buf }], colliders: [] };
}
