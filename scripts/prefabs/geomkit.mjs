// Reusable low-poly shape kit. Every function is pure + deterministic and writes
// into a Buf from ./glb.mjs using the locked palette.
import { Buf, hexToRgb, mix } from './glb.mjs';
import { ALBEDO_GAMMA, ALBEDO_GAMMA_OVERRIDES, PALETTE } from './palette.mjs';

const C = Object.fromEntries(
  Object.entries(PALETTE).map(([k, v]) => {
    const gamma = ALBEDO_GAMMA_OVERRIDES[k] ?? ALBEDO_GAMMA;
    return [k, hexToRgb(v).map((c) => Math.pow(c, gamma))];
  })
);

export { C, mix };

const BLACK = [0, 0, 0];
const WHITE = [1, 1, 1];

function faceNormal(a, b, c) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/* ------------------------------------------------------------------ primitives */

export function cylinder(buf, { x = 0, y = 0, z = 0, r0, r1 = r0, h, seg = 8, color, cap = true }) {
  const bottom = [];
  const top = [];
  for (let i = 0; i < seg; i += 1) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    bottom.push([x + ca * r0, y, z + sa * r0]);
    top.push([x + ca * r1, y + h, z + sa * r1]);
  }
  for (let i = 0; i < seg; i += 1) {
    const j = (i + 1) % seg;
    const a = ((i + 0.5) / seg) * Math.PI * 2;
    const n = [Math.cos(a), 0, Math.sin(a)];
    buf.quad(bottom[i], bottom[j], top[j], top[i], color, n);
  }
  if (cap) {
    if (r1 > 0.001) {
      for (let i = 0; i < seg; i += 1) {
        const j = (i + 1) % seg;
        buf.tri([x, y + h, z], top[i], top[j], color, [0, 1, 0]);
      }
    }
    if (r0 > 0.001) {
      for (let i = 0; i < seg; i += 1) {
        const j = (i + 1) % seg;
        buf.tri([x, y, z], bottom[i], bottom[j], color, [0, -1, 0]);
      }
    }
  }
}

export function disc(buf, { x = 0, y = 0, z = 0, r, seg = 24, color }) {
  for (let i = 0; i < seg; i += 1) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    buf.tri(
      [x, y, z],
      [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r],
      [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r],
      color,
      [0, 1, 0]
    );
  }
}

export function annulus(buf, { x = 0, y = 0, z = 0, r0, r1, seg = 24, startAngle = 0, endAngle = Math.PI * 2, color }) {
  const inner = [];
  const outer = [];
  const steps = Math.max(3, seg);
  for (let i = 0; i <= steps; i += 1) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    inner.push([x + Math.cos(a) * r0, y, z + Math.sin(a) * r0]);
    outer.push([x + Math.cos(a) * r1, y, z + Math.sin(a) * r1]);
  }
  for (let i = 0; i < steps; i += 1) {
    buf.quad(inner[i], outer[i], outer[i + 1], inner[i + 1], color, [0, 1, 0]);
  }
}

/** Vertical band between two radii, used for cul-de-sac curbs. */
export function curbBand(buf, { x = 0, z = 0, y0, y1, r, seg = 24, startAngle = 0, endAngle = Math.PI * 2, color, outward = true }) {
  const steps = Math.max(3, seg);
  const lo = [];
  const hi = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = startAngle + ((endAngle - startAngle) * i) / steps;
    lo.push([x + Math.cos(a) * r, y0, z + Math.sin(a) * r]);
    hi.push([x + Math.cos(a) * r, y1, z + Math.sin(a) * r]);
  }
  for (let i = 0; i < steps; i += 1) {
    const a = startAngle + ((endAngle - startAngle) * (i + 0.5)) / steps;
    const n = [Math.cos(a) * (outward ? 1 : -1), 0, Math.sin(a) * (outward ? 1 : -1)];
    buf.quad(lo[i], lo[i + 1], hi[i + 1], hi[i], color, n);
  }
}

/* ---------------------------------------------------------------------- roofs */

/** Hip roof: rectangle eave ring rising to a ridge (or a pyramid when w === d). */
export function hipRoof(buf, { x = 0, z = 0, y, w, d, h, overhang = 0.4, color, ridgeColor, fasciaColor }) {
  const hw = w / 2 + overhang;
  const hd = d / 2 + overhang;
  const ridgeHalf = Math.max(0, (hw - hd) / 2);
  const A = [x - hw, y, z - hd];
  const B = [x + hw, y, z - hd];
  const Cc = [x + hw, y, z + hd];
  const D = [x - hw, y, z + hd];
  const R0 = [x - ridgeHalf, y + h, z];
  const R1 = [x + ridgeHalf, y + h, z];

  buf.quad(A, B, R1, R0, color, [0, 1, -1]);
  buf.quad(D, Cc, R1, R0, color, [0, 1, 1]);
  buf.tri(A, D, R0, color, [-1, 1, 0]);
  buf.tri(B, Cc, R1, color, [1, 1, 0]);
  buf.quad(A, D, Cc, B, fasciaColor || color, [0, -1, 0]);

  if (ridgeColor && ridgeHalf > 0) {
    buf.box(x, y + h, z, ridgeHalf * 2 + 0.1, 0.12, 0.34, ridgeColor);
  }
  if (fasciaColor) {
    buf.box(x, y + 0.07, z - hd, hw * 2, 0.14, 0.1, fasciaColor);
    buf.box(x, y + 0.07, z + hd, hw * 2, 0.14, 0.1, fasciaColor);
    buf.box(x - hw, y + 0.07, z, 0.1, 0.14, hd * 2, fasciaColor);
    buf.box(x + hw, y + 0.07, z, 0.1, 0.14, hd * 2, fasciaColor);
  }
}

/** Gable roof: ridge runs along Z, so the gable triangles face -Z / +Z (street front). */
export function gableRoof(buf, { x = 0, z = 0, y, w, d, h, overhang = 0.4, color, ridgeColor, fasciaColor }) {
  const hw = w / 2 + overhang;
  const hd = d / 2 + overhang;
  const A = [x - hw, y, z - hd];
  const B = [x + hw, y, z - hd];
  const Cc = [x + hw, y, z + hd];
  const D = [x - hw, y, z + hd];
  const R0 = [x, y + h, z - hd];
  const R1 = [x, y + h, z + hd];

  buf.quad(A, R0, R1, D, color, [-1, 1, 0]);
  buf.quad(B, Cc, R1, R0, color, [1, 1, 0]);
  buf.tri(A, B, R0, color, [0, 0, -1]);
  buf.tri(D, R1, Cc, color, [0, 0, 1]);
  buf.quad(A, D, Cc, B, fasciaColor || color, [0, -1, 0]);
  if (ridgeColor) buf.box(x, y + h, z, 0.18, 0.12, d + overhang * 2, ridgeColor);
  if (fasciaColor) {
    for (const [px, pz] of [[A, -1], [B, -1], [D, 1], [Cc, 1]]) {
      buf.box(px[0], y + 0.05, pz < 0 ? z - hd : z + hd, 0.1, 0.16, 0.1, fasciaColor);
    }
  }
}

/**
 * Single-pitch porch roof. `highEdge` names the edge that sits against the house:
 * '-z' (default, eave at +Z) or '+z' (eave at -Z, used by the street-facing porch).
 */
export function shedRoof(buf, { x = 0, z = 0, w, d, yHigh, yLow, thick = 0.14, color, trim, highEdge = '-z' }) {
  const hw = w / 2;
  const hd = d / 2;
  const s = highEdge === '+z' ? 1 : -1;
  const H0 = [x - hw, yHigh, z + s * hd];
  const H1 = [x + hw, yHigh, z + s * hd];
  const L0 = [x + hw, yLow, z - s * hd];
  const L1 = [x - hw, yLow, z - s * hd];
  let n = faceNormal(H0, H1, L0);
  if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
  const H0b = [H0[0], H0[1] - thick, H0[2]];
  const H1b = [H1[0], H1[1] - thick, H1[2]];
  const L0b = [L0[0], L0[1] - thick, L0[2]];
  const L1b = [L1[0], L1[1] - thick, L1[2]];

  buf.quad(H0, H1, L0, L1, color, n);
  buf.quad(H0b, H1b, L0b, L1b, trim || color, [-n[0], -n[1], -n[2]]);
  buf.quad(H0, H1, H1b, H0b, trim || color, [0, 0, s]);
  buf.quad(L1, L0, L0b, L1b, trim || color, [0, 0, -s]);
  buf.quad(H0, L1, L1b, H0b, trim || color, [-1, 0, 0]);
  buf.quad(H1, L0, L0b, H1b, trim || color, [1, 0, 0]);
}

/* ---------------------------------------------------------------------- walls */

/**
 * Wall running along X, spanning z0..z1 (thickness), y0..y1, with rectangular
 * openings. Returns the solid/lintel boxes so callers can emit box colliders.
 */
export function wallX(buf, { x0, x1, z0, z1, y0, y1, color, innerColor, inner = [0, 0, 1], openings = [], grooveColor, grooveStep = 0, grooveZ }) {
  const boxes = [];
  const key = inner[2] > 0 ? 'pz' : inner[2] < 0 ? 'nz' : inner[0] > 0 ? 'px' : 'nx';
  const push = (a0, a1, b0, b1) => {
    if (a1 - a0 <= 0.001 || b1 - b0 <= 0.001) return;
    if (innerColor) {
      buf.boxMinMaxFaces(a0, b0, z0, a1, b1, z1, { all: color, [key]: innerColor });
    } else {
      buf.boxMinMax(a0, b0, z0, a1, b1, z1, color);
    }
    boxes.push({ x: (a0 + a1) / 2, y: (b0 + b1) / 2, z: (z0 + z1) / 2, w: a1 - a0, h: b1 - b0, d: z1 - z0 });
  };

  const sorted = [...openings].sort((a, b) => a.x0 - b.x0);
  let cursor = x0;
  for (const op of sorted) {
    push(cursor, op.x0, y0, y1);
    if (op.y0 > y0) push(op.x0, op.x1, y0, op.y0);
    if (op.y1 < y1) push(op.x0, op.x1, op.y1, y1);
    cursor = op.x1;
  }
  push(cursor, x1, y0, y1);

  if (grooveColor && grooveStep > 0) {
    for (let gx = x0 + grooveStep; gx < x1 - 0.05; gx += grooveStep) {
      const blocked = sorted.some((op) => gx > op.x0 - 0.05 && gx < op.x1 + 0.05 && op.y1 > y0);
      if (blocked) continue;
      const gz = grooveZ ?? z1;
      buf.boxMinMax(gx - 0.012, y0 + 0.06, gz, gx + 0.012, y1 - 0.06, gz + 0.012, grooveColor);
    }
  }
  return boxes;
}

/** Wall running along Z, spanning x0..x1 (thickness), y0..y1. */
export function wallZ(buf, { z0, z1, x0, x1, y0, y1, color, innerColor, inner = [0, 0, 1], openings = [], grooveColor, grooveStep = 0, grooveX }) {
  const boxes = [];
  const key = inner[2] > 0 ? 'pz' : inner[2] < 0 ? 'nz' : inner[0] > 0 ? 'px' : 'nx';
  const push = (a0, a1, b0, b1) => {
    if (a1 - a0 <= 0.001 || b1 - b0 <= 0.001) return;
    if (innerColor) {
      buf.boxMinMaxFaces(x0, b0, a0, x1, b1, a1, { all: color, [key]: innerColor });
    } else {
      buf.boxMinMax(x0, b0, a0, x1, b1, a1, color);
    }
    boxes.push({ x: (x0 + x1) / 2, y: (b0 + b1) / 2, z: (a0 + a1) / 2, w: x1 - x0, h: b1 - b0, d: a1 - a0 });
  };

  const sorted = [...openings].sort((a, b) => a.z0 - b.z0);
  let cursor = z0;
  for (const op of sorted) {
    push(cursor, op.z0, y0, y1);
    if (op.y0 > y0) push(op.z0, op.z1, y0, op.y0);
    if (op.y1 < y1) push(op.z0, op.z1, op.y1, y1);
    cursor = op.z1;
  }
  push(cursor, z1, y0, y1);

  if (grooveColor && grooveStep > 0) {
    const outward = grooveX ?? x1;
    for (let gz = z0 + grooveStep; gz < z1 - 0.05; gz += grooveStep) {
      const blocked = sorted.some((op) => gz > op.z0 - 0.05 && gz < op.z1 + 0.05 && op.y1 > y0);
      if (blocked) continue;
      buf.boxMinMax(outward, y0 + 0.06, gz - 0.012, outward + 0.012, y1 - 0.06, gz + 0.012, grooveColor);
    }
  }
  return boxes;
}

/* --------------------------------------------------------------- fenestration */

// Windows on a wall facing -Z or +Z. `z` is the exterior wall face.
export function windowZ(buf, { x, y, z, w = 1.3, h = 1.5, facing = -1, trim = C.trim, glass = C.glass, bars = true }) {
  const t = 0.1;
  const f = facing;
  // glazed pane is a thin slab, not a single quad: it reads from the interior too
  const g0 = z + f * 0.01;
  const g1 = z + f * 0.06;
  buf.boxMinMax(x - w / 2, y, Math.min(g0, g1), x + w / 2, y + h, Math.max(g0, g1), glass);
  buf.box(x, y + h + t / 2, z + f * 0.05, w + 0.3, t, 0.12, trim);
  buf.box(x, y - t / 2, z + f * 0.05, w + 0.3, t, 0.16, trim);
  buf.box(x - w / 2 - t / 2, y + h / 2, z + f * 0.05, t, h, 0.12, trim);
  buf.box(x + w / 2 + t / 2, y + h / 2, z + f * 0.05, t, h, 0.12, trim);
  if (bars) {
    buf.box(x, y + h / 2, z + f * 0.02, 0.07, h, 0.06, trim);
    buf.box(x, y + h * 0.55, z + f * 0.02, w, 0.07, 0.06, trim);
  }
}

export function windowX(buf, { z, y, x, w = 1.3, h = 1.5, facing = 1, trim = C.trim, glass = C.glass, bars = true }) {
  const t = 0.1;
  const f = facing;
  const g0 = x + f * 0.01;
  const g1 = x + f * 0.06;
  buf.boxMinMax(Math.min(g0, g1), y, z - w / 2, Math.max(g0, g1), y + h, z + w / 2, glass);
  buf.box(x + f * 0.05, y + h + t / 2, z, 0.12, t, w + 0.3, trim);
  buf.box(x + f * 0.05, y - t / 2, z, 0.16, t, w + 0.3, trim);
  buf.box(x + f * 0.05, y + h / 2, z - w / 2 - t / 2, 0.12, h, t, trim);
  buf.box(x + f * 0.05, y + h / 2, z + w / 2 + t / 2, 0.12, h, t, trim);
  if (bars) {
    buf.box(x + f * 0.02, y + h / 2, z, 0.06, h, 0.07, trim);
    buf.box(x + f * 0.02, y + h * 0.55, z, 0.06, 0.07, w, trim);
  }
}

export function doorZ(buf, { x, y, z, w = 1.0, h = 2.1, facing = -1, trim = C.trim, panel = C.door_wood }) {
  const f = facing;
  // A real 6 cm panel (not a one-sided quad) so the doorway never reads as a black hole
  // from the interior, plus two recessed panels for depth at zero extra draw cost.
  const d0 = z + f * 0.01;
  const d1 = z + f * 0.07;
  buf.boxMinMax(x - w / 2, y, Math.min(d0, d1), x + w / 2, y + h, Math.max(d0, d1), panel);
  for (const [py0, py1] of [
    [y + 0.18, y + h * 0.48],
    [y + h * 0.56, y + h - 0.16],
  ]) {
    const inset = f * 0.075;
    buf.boxMinMax(x - w / 2 + 0.16, py0, z + inset, x + w / 2 - 0.16, py1, z + inset + 0.012, mix(panel, BLACK, 0.22));
  }
  buf.box(x - w / 2 - 0.07, y + h / 2, z + f * 0.06, 0.14, h + 0.1, 0.14, trim);
  buf.box(x + w / 2 + 0.07, y + h / 2, z + f * 0.06, 0.14, h + 0.1, 0.14, trim);
  buf.box(x, y + h + 0.06, z + f * 0.06, w + 0.4, 0.14, 0.14, trim);
  buf.box(x + w * 0.28, y + h * 0.52, z + f * 0.09, 0.07, 0.07, 0.1, C.metal);
}

/* --------------------------------------------------------------------- details */

export function railingX(buf, { x0, x1, y, z, h = 1.0, color = C.trim }) {
  buf.box((x0 + x1) / 2, y + h, z, x1 - x0, 0.1, 0.14, color);
  buf.box((x0 + x1) / 2, y + 0.12, z, x1 - x0, 0.08, 0.1, color);
  const count = Math.max(2, Math.round((x1 - x0) / 0.3));
  for (let i = 0; i <= count; i += 1) {
    const bx = x0 + ((x1 - x0) * i) / count;
    buf.box(bx, y + h / 2, z, 0.06, h, 0.06, color);
  }
}

export function railingZ(buf, { z0, z1, y, x, h = 1.0, color = C.trim }) {
  buf.box(x, y + h, (z0 + z1) / 2, 0.14, 0.1, z1 - z0, color);
  buf.box(x, y + 0.12, (z0 + z1) / 2, 0.1, 0.08, z1 - z0, color);
  const count = Math.max(2, Math.round((z1 - z0) / 0.3));
  for (let i = 0; i <= count; i += 1) {
    const bz = z0 + ((z1 - z0) * i) / count;
    buf.box(x, y + h / 2, bz, 0.06, h, 0.06, color);
  }
}

export function stairs(buf, { x, z, y0, w, steps = 3, rise = 0.18, run = 0.32, color = C.sidewalk, facing = 1 }) {
  for (let i = 0; i < steps; i += 1) {
    const y = y0 - (i + 1) * rise;
    const zc = z + facing * (i * run + run / 2);
    buf.slab(x, y, zc, w, rise, run, color);
  }
}

/** Box colliders for a staircase built with `stairs()` so the character step-up can climb it. */
export function stairColliders({ x, z, y0, w, steps = 3, rise = 0.18, run = 0.32, facing = 1 }) {
  const out = [];
  for (let i = 0; i < steps; i += 1) {
    const bottom = y0 - (i + 1) * rise;
    const zc = z + facing * (i * run + run / 2);
    out.push({ name: `stair_${i}`, size: [w, rise, run], offset: [x, bottom + rise / 2, zc] });
  }
  return out;
}

export function bush(buf, { x = 0, y = 0, z = 0, r = 0.9, color = C.palm_leaf, dark = mix(C.palm_leaf, BLACK, 0.28) }) {
  starBlob(buf, x, y + r * 0.55, z, r, r * 0.72, r, color, dark);
}

// Cheap faceted blob: two stacked rings + apex, deterministic faceting.
function starBlob(buf, x, y, z, rx, ry, rz, color, dark) {
  const seg = 6;
  const ringY = [y - ry, y + ry * 0.15];
  const ringR = [0.62, 1.0];
  const rings = ringY.map((yy, i) => {
    const pts = [];
    for (let s = 0; s < seg; s += 1) {
      const a = (s / seg) * Math.PI * 2 + (i === 1 ? Math.PI / seg : 0);
      pts.push([x + Math.cos(a) * rx * ringR[i], yy, z + Math.sin(a) * rz * ringR[i]]);
    }
    return pts;
  });
  const top = [x, y + ry, z];
  const bottom = [x, y - ry * 1.05, z];
  for (let s = 0; s < seg; s += 1) {
    const n = (s + 1) % seg;
    const c = s % 2 === 0 ? color : dark;
    buf.tri(top, rings[1][s], rings[1][n], c, [0, 1, 0]);
    buf.quad(rings[1][s], rings[0][s], rings[0][n], rings[1][n], c, [Math.cos((s / seg) * Math.PI * 2), 0, Math.sin((s / seg) * Math.PI * 2)]);
    buf.tri(bottom, rings[0][n], rings[0][s], dark, [0, -1, 0]);
  }
}

/* ------------------------------------------------------------------ vegetation */

export function palmTree(buf, { x = 0, z = 0, height = 8.4, scale = 1, frondCount = 9 }) {
  buf.push({ x, y: 0, z });
  const segs = 7;
  const segH = height / segs;
  for (let i = 0; i < segs; i += 1) {
    const r0 = 0.26 - i * 0.016;
    const r1 = 0.26 - (i + 1) * 0.016;
    cylinder(buf, { y: i * segH, r0: r0 * scale, r1: r1 * scale, h: segH, seg: 7, color: C.palm_trunk, cap: false });
    cylinder(buf, {
      y: i * segH - 0.05,
      r0: (r0 + 0.045) * scale,
      r1: (r0 + 0.045) * scale,
      h: 0.1,
      seg: 7,
      color: mix(C.palm_trunk, BLACK, 0.16),
      cap: false,
    });
  }
  // fibrous crown base
  cylinder(buf, {
    y: height - 0.75,
    r0: 0.42 * scale,
    r1: 0.2 * scale,
    h: 0.85,
    seg: 7,
    color: mix(C.palm_trunk, C.leaf_shadow, 0.45),
    cap: false,
  });

  const stations = [
    { y: 0.0, z: 0.15, hw: 0.2 },
    { y: 0.34, z: 1.05, hw: 0.32 },
    { y: 0.4, z: 2.0, hw: 0.24 },
    { y: 0.02, z: 2.85, hw: 0.02 },
  ];

  for (let f = 0; f < frondCount; f += 1) {
    const yaw = (f / frondCount) * Math.PI * 2;
    const pitch = f % 2 === 0 ? 0 : 0.22;
    buf.push({ x: 0, y: height - 0.25 - pitch, z: 0 }, yaw);
    const shade = mix(C.palm_leaf, C.leaf_shadow, f % 3 === 0 ? 0.35 : 0.1);
    for (let s = 0; s < stations.length - 1; s += 1) {
      const a = stations[s];
      const b = stations[s + 1];
      buf.quad(
        [-a.hw * scale, a.y * scale, a.z * scale],
        [a.hw * scale, a.y * scale, a.z * scale],
        [b.hw * scale, b.y * scale, b.z * scale],
        [-b.hw * scale, b.y * scale, b.z * scale],
        shade,
        [0, 1, 0.2]
      );
    }
    buf.pop();
  }
  // short inner fronds
  for (let f = 0; f < 4; f += 1) {
    const yaw = (f / 4) * Math.PI * 2 + 0.4;
    buf.push({ x: 0, y: height + 0.05, z: 0 }, yaw);
    buf.quad([0, 0, 0], [0.16, 0.42, 0.55], [0, 0.95, 1.35], [-0.16, 0.42, 0.55], mix(C.palm_leaf, WHITE, 0.08), [0, 1, 0.4]);
    buf.pop();
  }
  buf.pop();
}

/* --------------------------------------------------------------------- fences */

export function woodFence(buf, { length = 4, height = 1.8, color = C.fence_wood }) {
  const dark = mix(C.fence_wood, BLACK, 0.22);
  buf.slab(0, 0, 0, 0.16, height, 0.18, dark);
  buf.slab(length, 0, 0, 0.16, height, 0.18, dark);
  buf.box(length / 2, height * 0.28, 0, length, 0.12, 0.08, dark);
  buf.box(length / 2, height * 0.78, 0, length, 0.12, 0.08, dark);
  const pickets = 9;
  for (let i = 0; i < pickets; i += 1) {
    const px = 0.24 + (i * (length - 0.48)) / (pickets - 1);
    buf.slab(px, 0, 0.03, 0.14, height - 0.12, 0.05, color);
    buf.slab(px, height - 0.12, 0.03, 0.14, 0.12, 0.05, dark);
  }
}

export function chainFence(buf, { length = 4, height = 2.0, color = C.fence_chain }) {
  const dark = mix(C.fence_chain, BLACK, 0.25);
  cylinder(buf, { x: 0, r0: 0.055, h: height + 0.1, seg: 6, color: dark });
  cylinder(buf, { x: length, r0: 0.055, h: height + 0.1, seg: 6, color: dark });
  buf.box(length / 2, height, 0, length, 0.06, 0.06, dark);
  buf.box(length / 2, 0.08, 0, length, 0.05, 0.05, dark);
  const wires = Math.round(length / 0.34);
  for (let i = 1; i < wires; i += 1) {
    const wx = (i * length) / wires;
    buf.box(wx, height / 2, 0, 0.018, height, 0.018, color);
  }
  buf.box(length / 2, height * 0.55, 0, length, 0.016, 0.016, color);
}

/* ----------------------------------------------------------------------- props */

export function streetLamp(buf, { x = 0, z = 0, height = 7.2, rotY = 0, color = C.metal }) {
  buf.push({ x, y: 0, z }, rotY);
  buf.slab(0, 0, 0, 0.44, 0.42, 0.44, C.concrete_base);
  cylinder(buf, { y: 0.42, r0: 0.11, r1: 0.075, h: height - 0.42, seg: 6, color });
  buf.box(0, height, 0, 0.12, 0.12, 0.86, color);
  buf.box(0, height - 0.06, -0.42, 0.3, 0.16, 0.62, color);
  buf.box(0, height - 0.16, -0.42, 0.34, 0.06, 0.5, mix(C.trim, WHITE, 0.35));
  buf.pop();
}

export function fireHydrant(buf, { x = 0, z = 0, color = C.hydrant }) {
  buf.push({ x, y: 0, z });
  cylinder(buf, { y: 0.05, r0: 0.19, r1: 0.17, h: 0.12, seg: 8, color: mix(C.hydrant, BLACK, 0.2) });
  cylinder(buf, { y: 0.17, r0: 0.14, r1: 0.13, h: 0.52, seg: 8, color });
  cylinder(buf, { y: 0.69, r0: 0.16, r1: 0.09, h: 0.14, seg: 8, color });
  cylinder(buf, { y: 0.83, r0: 0.06, r1: 0.05, h: 0.07, seg: 6, color: mix(color, WHITE, 0.25) });
  buf.box(0, 0.5, 0, 0.44, 0.11, 0.14, mix(color, WHITE, 0.18));
  buf.box(0, 0.5, 0, 0.14, 0.11, 0.44, mix(color, WHITE, 0.18));
  buf.pop();
}

export function trashBin(buf, { x = 0, z = 0, rotY = 0, color = mix(C.fence_chain, BLACK, 0.35) }) {
  buf.push({ x, y: 0, z }, rotY);
  buf.slab(0, 0, 0, 0.62, 0.95, 0.62, color);
  buf.slab(0, 0.95, 0, 0.68, 0.1, 0.68, mix(color, BLACK, 0.2));
  buf.box(0, 1.03, 0, 0.3, 0.06, 0.08, C.metal);
  buf.pop();
}

/* ------------------------------------------------- short light palm (2026 pass) */

/**
 * Short light palm: slim curved trunk (6 sides) leaning out of the ground plus 6 solid
 * low-poly fronds. No alpha, no billboards, ~150 triangles, single vertex-coloured mesh.
 * Height is measured to the crown hub; fronds reach a little higher and ~2.1 m outward.
 */
export function shortPalm(buf, { x = 0, z = 0, height = 5.0, rotY = 0, lean = 0.55, scale = 1 }) {
  buf.push({ x, y: 0, z }, rotY);
  const sides = 6;
  const segs = 4;
  const rBase = 0.19 * scale;
  const rTop = 0.12 * scale;
  const trunk = C.palm_trunk;
  const trunkDark = mix(C.palm_trunk, BLACK, 0.22);
  const ringAt = (t) => ({
    y: height * t * scale,
    dx: lean * scale * t * t,
    r: (rBase + (rTop - rBase) * t),
  });
  const ringPoint = (ring, ang) => [ring.dx + Math.cos(ang) * ring.r, ring.y, Math.sin(ang) * ring.r];

  for (let i = 0; i < segs; i += 1) {
    const a = ringAt(i / segs);
    const b = ringAt((i + 1) / segs);
    for (let s = 0; s < sides; s += 1) {
      const a0 = (s / sides) * Math.PI * 2;
      const a1 = ((s + 1) / sides) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      buf.quad(
        ringPoint(a, a0),
        ringPoint(a, a1),
        ringPoint(b, a1),
        ringPoint(b, a0),
        i === 0 ? trunkDark : trunk,
        [Math.cos(mid), 0, Math.sin(mid)]
      );
    }
  }
  // base skirt + crown hub
  const base = ringAt(0);
  for (let s = 0; s < sides; s += 1) {
    const a0 = (s / sides) * Math.PI * 2;
    const a1 = ((s + 1) / sides) * Math.PI * 2;
    buf.tri([base.dx, 0, 0], ringPoint(base, a0), ringPoint(base, a1), trunkDark, [0, -1, 0]);
  }
  const crown = ringAt(1);
  cylinder(buf, { x: crown.dx, y: crown.y - 0.12 * scale, r0: 0.2 * scale, r1: 0.13 * scale, h: 0.3 * scale, seg: sides, color: mix(trunk, C.palm_leaf, 0.35), cap: false });
  cylinder(buf, { x: crown.dx, y: crown.y + 0.16 * scale, r0: 0.13 * scale, r1: 0.02, h: 0.16 * scale, seg: sides, color: mix(trunk, C.palm_leaf, 0.5), cap: false });

  // solid fronds: 4 stations, doubled winding so they read from below as well
  const stations = [
    { z: 0.16, y: 0.02, hw: 0.1 },
    { z: 0.78, y: 0.3, hw: 0.31 },
    { z: 1.45, y: 0.26, hw: 0.27 },
    { z: 1.95, y: -0.05, hw: 0.12 },
    { z: 2.15, y: -0.34, hw: 0.015 },
  ];
  const frondCount = 6;
  for (let f = 0; f < frondCount; f += 1) {
    const yaw = (f / frondCount) * Math.PI * 2 + 0.26;
    const tilt = f % 2 === 0 ? 0.0 : 0.18;
    buf.push({ x: crown.dx, y: crown.y + 0.1 * scale - tilt, z: 0 }, yaw);
    const color = f % 2 === 0 ? C.palm_leaf : C.palm_leaf_light;
    const underside = mix(color, BLACK, 0.18);
    for (let s = 0; s < stations.length - 1; s += 1) {
      const a = stations[s];
      const b = stations[s + 1];
      const p0 = [-a.hw * scale, a.y * scale, a.z * scale];
      const p1 = [a.hw * scale, a.y * scale, a.z * scale];
      const p2 = [b.hw * scale, b.y * scale, b.z * scale];
      const p3 = [-b.hw * scale, b.y * scale, b.z * scale];
      buf.quad(p0, p1, p2, p3, color, [0, 1, 0.15]);
      buf.quad(p3, p2, p1, p0, underside, [0, -1, 0.15]);
    }
    buf.pop();
  }
  // short upright inner fronds fill the crown
  for (let f = 0; f < 3; f += 1) {
    const yaw = (f / 3) * Math.PI * 2 + 0.7;
    buf.push({ x: crown.dx, y: crown.y + 0.16 * scale, z: 0 }, yaw);
    buf.quad([-0.1, 0, 0.1], [0.1, 0, 0.1], [0.05, 0.62, 0.72], [-0.05, 0.62, 0.72], C.palm_leaf_light, [0, 1, 0.3]);
    buf.quad([-0.05, 0.62, 0.72], [0.05, 0.62, 0.72], [0.1, 0, 0.1], [-0.1, 0, 0.1], mix(C.palm_leaf_light, BLACK, 0.2), [0, -1, 0.3]);
    buf.pop();
  }
  buf.pop();
}

/* ------------------------------------------------------- background hills */

/**
 * Low-poly background hill: two overlapping faceted cones (earth base + olive slope +
 * lighter crown) with a flat, walkable-looking top. Purely visual, no colliders.
 */
export function hill(buf, { x = 0, z = 0, radius = 90, height = 12, seg = 12, seed = 1, rotY = 0 }) {
  buf.push({ x, y: 0, z }, rotY);
  const wobble = (i, k) => 1 + ((((i * 37 + k * 53 + seed * 17) % 11) - 5) / 11) * 0.22;
  const build = (ox, oz, r, h, shade, k) => {
    const topR = r * 0.18;
    for (let s = 0; s < seg; s += 1) {
      const a0 = (s / seg) * Math.PI * 2;
      const a1 = ((s + 1) / seg) * Math.PI * 2;
      const r0 = r * wobble(s, k);
      const r1 = r * wobble(s + 1, k);
      const mid = (a0 + a1) / 2;
      const n = [Math.cos(mid), 0.45, Math.sin(mid)];
      // lower band (earth) then upper band (olive) so the silhouette reads as a hill
      buf.quad(
        [ox + Math.cos(a0) * r0, 0, oz + Math.sin(a0) * r0],
        [ox + Math.cos(a1) * r1, 0, oz + Math.sin(a1) * r1],
        [ox + Math.cos(a1) * (r1 * 0.62), h * 0.55, oz + Math.sin(a1) * (r1 * 0.62)],
        [ox + Math.cos(a0) * (r0 * 0.62), h * 0.55, oz + Math.sin(a0) * (r0 * 0.62)],
        k === 0 ? C.hill_earth : mix(C.hill_earth, C.hill_olive, 0.5),
        n
      );
      buf.quad(
        [ox + Math.cos(a0) * (r0 * 0.62), h * 0.55, oz + Math.sin(a0) * (r0 * 0.62)],
        [ox + Math.cos(a1) * (r1 * 0.62), h * 0.55, oz + Math.sin(a1) * (r1 * 0.62)],
        [ox + Math.cos(a1) * topR, h, oz + Math.sin(a1) * topR],
        [ox + Math.cos(a0) * topR, h, oz + Math.sin(a0) * topR],
        shade,
        n
      );
    }
    // flat crown
    for (let s = 0; s < seg; s += 1) {
      const a0 = (s / seg) * Math.PI * 2;
      const a1 = ((s + 1) / seg) * Math.PI * 2;
      buf.tri(
        [ox, h, oz],
        [ox + Math.cos(a0) * topR, h, oz + Math.sin(a0) * topR],
        [ox + Math.cos(a1) * topR, h, oz + Math.sin(a1) * topR],
        C.hill_light,
        [0, 1, 0]
      );
    }
  };
  build(0, 0, radius, height, C.hill_olive, 0);
  build(radius * 0.75, radius * 0.35, radius * 0.62, height * 0.72, C.hill_light, 1);
  buf.pop();
}

export { Buf };
