// STEP 2.4–2.6 — Californian suburban houses + the open/close garage.
// Front facade always faces local -Z (documented convention in the layout header).
import { Buf, mix } from './glb.mjs';
import {
  C,
  doorZ,
  hipRoof,
  railingX,
  railingZ,
  shedRoof,
  stairColliders,
  stairs,
  wallX,
  wallZ,
  windowX,
  windowZ,
} from './geomkit.mjs';

const BLACK = [0, 0, 0];
const T = 0.24; // wall thickness
const BASE = 0.3; // foundation top

function boxCollider(x, y, z, w, h, d, name) {
  return { name, size: [w, h, d], offset: [x, y, z] };
}

function cornerBoards(buf, { W, D, y0, y1, color }) {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      buf.boxMinMax(
        (sx * W) / 2 - (sx * 0.16) / 2 - (sx > 0 ? 0 : 0),
        y0,
        (sz * D) / 2 - (sz * 0.16) / 2,
        (sx * W) / 2 + 0.08,
        y1,
        (sz * D) / 2 + 0.08,
        color
      );
    }
  }
}

function floorTrimBand(buf, { W, D, y, color }) {
  buf.boxMinMax(-W / 2 - 0.06, y, -D / 2 - 0.06, W / 2 + 0.06, y + 0.16, D / 2 + 0.06, color);
}

/* ------------------------------------------------------------------ garage */

export function buildGarage() {
  const body = new Buf();
  const door = new Buf();

  const W = 7;
  const D = 6;
  const H = 3.2;
  const openingW = 5.2;
  const openingH = 2.6;

  // floor + apron
  body.boxMinMax(-W / 2, 0, -D / 2, W / 2, 0.12, D / 2, C.concrete_base);
  body.boxMinMax(-3.1, 0, -D / 2 - 1.6, 3.1, 0.06, -D / 2, C.sidewalk);

  const colliders = [];

  // front wall (door opening left completely free)
  colliders.push(
    ...wallX(body, {
      x0: -W / 2,
      x1: W / 2,
      z0: -D / 2,
      z1: -D / 2 + T,
      y0: 0.12,
      y1: H,
      color: C.house_pink,
      openings: [{ x0: -openingW / 2, x1: openingW / 2, y0: 0, y1: openingH }],
    })
  );
  // back wall + side walls
  colliders.push(
    ...wallX(body, { x0: -W / 2, x1: W / 2, z0: D / 2 - T, z1: D / 2, y0: 0.12, y1: H, color: C.house_pink })
  );
  colliders.push(
    ...wallZ(body, { z0: -D / 2 + T, z1: D / 2 - T, x0: -W / 2, x1: -W / 2 + T, y0: 0.12, y1: H, color: C.house_pink })
  );
  colliders.push(
    ...wallZ(body, { z0: -D / 2 + T, z1: D / 2 - T, x0: W / 2 - T, x1: W / 2, y0: 0.12, y1: H, color: C.house_pink })
  );

  // door surround trim
  for (const sx of [-1, 1]) {
    body.boxMinMax((sx * openingW) / 2 - 0.1, 0, -D / 2 - 0.08, (sx * openingW) / 2 + 0.1, openingH + 0.1, -D / 2 + 0.02, C.trim);
  }
  body.boxMinMax(-openingW / 2 - 0.1, openingH, -D / 2 - 0.08, openingW / 2 + 0.1, openingH + 0.2, -D / 2 + 0.02, C.trim);

  // shed roof, high at the back so rain sheds toward the driveway
  shedRoof(body, {
    z: 0,
    w: W + 0.7,
    d: D + 0.6,
    yHigh: H + 0.45,
    yLow: H + 0.12,
    color: C.roof_grey,
    trim: C.trim,
  });

  // GarageDoor child mesh — pivot at its bottom-centre edge (y = 0 .. openingH)
  const panels = 4;
  for (let i = 0; i < panels; i += 1) {
    const y0 = (i * openingH) / panels + 0.015;
    const y1 = ((i + 1) * openingH) / panels - 0.015;
    const shade = i % 2 === 0 ? C.garage_door : mix(C.garage_door, BLACK, 0.12);
    door.boxMinMax(-openingW / 2 + 0.05, y0, -0.07, openingW / 2 - 0.05, y1, 0.07, shade);
  }
  for (const sx of [-1, 1]) {
    door.boxMinMax((sx * openingW) / 2 - 0.05, 0, -0.07, (sx * openingW) / 2 + 0.05, openingH, 0.07, mix(C.garage_door, BLACK, 0.2));
  }

  return {
    nodes: [
      { name: 'GarageBody', buf: body },
      { name: 'GarageDoor', buf: door, translation: [0, 0, -D / 2 - 0.06] },
    ],
    colliders,
    doorCollider: {
      name: 'GarageDoor',
      size: [openingW + 0.1, openingH, 0.24],
      offset: [0, openingH / 2, -D / 2 - 0.06],
      node: 'GarageDoor',
      openTravel: 0,
      openTiltDegrees: -82,
      clearance: { width: openingW, height: openingH },
      entranceOffset: [0, 1.2, -D / 2 - 1.6],
    },
  };
}

/* ------------------------------------------------------- single-storey houses */

export function buildBungalow({ wallColor, roofColor, withAttachedGarage = false, variant = 0 }) {
  const buf = new Buf();
  const colliders = [];

  const W = 9.6;
  const D = 8.6;
  const wallH = 3.05;
  const top = BASE + wallH;
  const roofH = 2.15;
  const frontZ = -D / 2;
  const backZ = D / 2;
  const leftX = -W / 2;
  const rightX = W / 2;
  const floorY = BASE;

  // foundation + slabs (the district grass terrain replaces the old per-lot lawn slab)
  buf.boxMinMax(leftX - 0.25, 0, frontZ - 0.25, rightX + 0.25, BASE, backZ + 0.25, C.concrete_base);
  buf.boxMinMax(leftX, BASE - 0.02, frontZ, rightX, BASE, backZ, mix(C.trim, C.wood_dark, 0.55));

  // front door + windows
  const doorX = variant === 1 ? -2.0 : -2.2;
  const frontWindows = variant === 2 ? [{ x: 1.4, w: 1.7 }, { x: 3.4, w: 1.2 }] : [{ x: 1.5, w: 1.8 }];
  const winSill = BASE + 1.0;
  const winH = 1.45;

  const frontOpenings = [
    { x0: doorX - 0.55, x1: doorX + 0.55, y0: 0, y1: BASE + 2.15 },
    ...frontWindows.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: winSill, y1: winSill + winH })),
  ];

  colliders.push(
    ...wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: frontZ,
      z1: frontZ + T,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: frontOpenings,
      grooveColor: mix(wallColor, BLACK, 0.1),
      grooveStep: 0.56,
    })
  );

  // back windows
  const backWindows = variant === 1 ? [{ x: -2.2, w: 1.5 }, { x: 2.0, w: 1.5 }] : [{ x: 1.9, w: 1.6 }];
  colliders.push(
    ...wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: backZ - T,
      z1: backZ,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: backWindows.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: winSill, y1: winSill + winH })),
      grooveColor: mix(wallColor, BLACK, 0.1),
      grooveStep: 0.56,
      grooveZ: backZ,
    })
  );

  // side walls
  const sideA = [{ z: -1.8, w: 1.3 }];
  const sideB = variant === 0 ? [{ z: -1.6, w: 1.3 }, { z: 1.9, w: 1.1 }] : [{ z: 1.2, w: 1.3 }];
  colliders.push(
    ...wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: leftX,
      x1: leftX + T,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: sideA.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: winSill, y1: winSill + winH })),
      grooveColor: mix(wallColor, BLACK, 0.1),
      grooveStep: 0.56,
      grooveX: leftX,
    })
  );
  colliders.push(
    ...wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: rightX - T,
      x1: rightX,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: sideB.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: winSill, y1: winSill + winH })),
      grooveColor: mix(wallColor, BLACK, 0.1),
      grooveStep: 0.56,
      grooveX: rightX,
    })
  );

  floorTrimBand(buf, { W, D, y: BASE - 0.02, color: C.trim });
  cornerBoards(buf, { W, D, y0: BASE, y1: top, color: C.trim });

  // windows + front door
  for (const w of frontWindows) {
    windowZ(buf, { x: w.x, y: winSill, z: frontZ, w: w.w, h: winH, facing: -1, trim: C.trim, glass: C.glass });
  }
  for (const w of backWindows) {
    windowZ(buf, { x: w.x, y: winSill, z: backZ, w: w.w, h: winH, facing: 1, trim: C.trim, glass: C.glass });
  }
  for (const w of sideA) {
    windowX(buf, { z: w.z, y: winSill, x: leftX, w: w.w, h: winH, facing: -1, trim: C.trim, glass: C.glass });
  }
  for (const w of sideB) {
    windowX(buf, { z: w.z, y: winSill, x: rightX, w: w.w, h: winH, facing: 1, trim: C.trim, glass: C.glass });
  }
  doorZ(buf, { x: doorX, y: BASE, z: frontZ, w: 1.05, h: 2.15, facing: -1, trim: C.trim, panel: C.door_wood });

  // hip roof
  hipRoof(buf, {
    y: top,
    w: W,
    d: D,
    h: roofH,
    overhang: 0.45,
    color: roofColor,
    ridgeColor: mix(roofColor, BLACK, 0.3),
    fasciaColor: C.trim,
  });

  // vent stack on the roof
  buf.box(2.4, top + roofH * 0.55, 1.4, 0.55, 1.5, 0.55, mix(C.trim, C.roof_grey, 0.35));

  // porch
  const porchX0 = -4.9;
  const porchX1 = 0.2;
  const porchDepth = 2.5;
  const porchFloorY = 0.38;
  const porchZ = frontZ - porchDepth;
  buf.boxMinMax(porchX0, 0, porchZ, porchX1, porchFloorY, frontZ, C.sidewalk);
  colliders.push(boxCollider((porchX0 + porchX1) / 2, porchFloorY / 2, porchZ + porchDepth / 2, porchX1 - porchX0, porchFloorY, porchDepth, 'porch_floor'));
  for (const px of [porchX0 + 0.22, porchX1 - 0.22]) {
    buf.boxMinMax(px - 0.12, porchFloorY, porchZ + 0.18, px + 0.12, top - 0.2, porchZ + 0.42, C.trim);
  }
  railingX(buf, { x0: porchX0 + 0.2, x1: doorX - 1.0, y: porchFloorY, z: porchZ + 0.3, h: 0.95, color: C.trim });
  railingX(buf, { x0: doorX + 1.0, x1: porchX1 - 0.2, y: porchFloorY, z: porchZ + 0.3, h: 0.95, color: C.trim });
  railingZ(buf, { z0: porchZ + 0.3, z1: frontZ - 0.1, y: porchFloorY, x: porchX0 + 0.22, h: 0.95, color: C.trim });
  // porch roof
  shedRoof(buf, {
    x: (porchX0 + porchX1) / 2,
    z: porchZ + porchDepth / 2,
    w: porchX1 - porchX0 + 0.35,
    d: porchDepth + 0.45,
    yHigh: top - 0.15,
    yLow: top - 0.55,
    color: roofColor,
    trim: C.trim,
  });
  // entry steps
  stairs(buf, { x: doorX, z: porchZ, y0: porchFloorY, w: 1.7, steps: 2, rise: 0.19, run: 0.34, color: C.sidewalk, facing: -1 });
  colliders.push(...stairColliders({ x: doorX, z: porchZ, y0: porchFloorY, w: 1.7, steps: 2, rise: 0.19, run: 0.34, facing: -1 }));

  // walkway from the porch steps to the kerb
  buf.boxMinMax(doorX - 0.8, 0, -14.5, doorX + 0.8, 0.05, porchZ - 0.68, C.sidewalk);

  let garageInfo = null;
  if (withAttachedGarage) {
    const gx0 = rightX;
    const gx1 = rightX + 4.6;
    const gz0 = -2.9;
    const gz1 = 2.9;
    const gTop = BASE + 2.75;
    buf.boxMinMax(gx0, 0, gz0, gx1, BASE, gz1, C.concrete_base);
    buf.boxMinMax(gx0, 0, gz0, gx1, 0.08, gz1, C.sidewalk);
    colliders.push(
      ...wallX(buf, {
        x0: gx0,
        x1: gx1,
        z0: gz0,
        z1: gz0 + T,
        y0: BASE,
        y1: gTop,
        color: wallColor,
        openings: [{ x0: gx0 + 1.2, x1: gx1 - 1.2, y0: 0, y1: BASE + 2.3 }],
        grooveColor: mix(wallColor, BLACK, 0.12),
        grooveStep: 0.56,
      })
    );
    colliders.push(...wallX(buf, { x0: gx0, x1: gx1, z0: gz1 - T, z1: gz1, y0: BASE, y1: gTop, color: wallColor }));
    colliders.push(
      ...wallZ(buf, { z0: gz0 + T, z1: gz1 - T, x0: gx1 - T, x1: gx1, y0: BASE, y1: gTop, color: wallColor, grooveColor: mix(wallColor, BLACK, 0.12), grooveStep: 0.56, grooveX: gx1 })
    );
    // closed garage panel
    const gdColor = mix(C.garage_door, C.house_pink, 0.18);
    for (let i = 0; i < 4; i += 1) {
      const y0 = BASE + (i * 2.3) / 4 + 0.02;
      const y1 = BASE + ((i + 1) * 2.3) / 4 - 0.02;
      buf.boxMinMax(gx0 + 1.22, y0, gz0 - 0.06, gx1 - 1.22, y1, gz0 + 0.02, i % 2 === 0 ? gdColor : mix(gdColor, BLACK, 0.12));
    }
    shedRoof(buf, {
      x: (gx0 + gx1) / 2,
      z: (gz0 + gz1) / 2,
      w: gx1 - gx0 + 0.55,
      d: gz1 - gz0 + 0.55,
      yHigh: gTop + 0.5,
      yLow: gTop + 0.16,
      color: roofColor,
      trim: C.trim,
    });
    // driveway
    buf.boxMinMax(gx0 + 0.4, 0, -14.5, gx1 - 0.4, 0.06, gz0 - 0.1, C.sidewalk);
    garageInfo = { x0: gx0, x1: gx1, z0: gz0, z1: gz1, height: gTop };
  } else {
    // side driveway for the car
    buf.boxMinMax(1.6, 0, -14.5, 5.8, 0.06, frontZ - 0.2, C.sidewalk);
  }

  return { nodes: [{ name: 'HouseBody', buf }], colliders, garageInfo };
}

/* ------------------------------------------------------- two-storey blue house */

export function buildBlueTwoStory() {
  const buf = new Buf();
  const colliders = [];

  const W = 9.6;
  const D = 9.0;
  const wallH = 3.0;
  const floors = 2;
  const top = BASE + wallH * floors; // 6.3
  const roofH = 2.35;
  const frontZ = -D / 2;
  const backZ = D / 2;
  const leftX = -W / 2;
  const rightX = W / 2;
  const wallColor = C.house_blue;
  const roofColor = C.roof_grey;
  const groove = mix(wallColor, BLACK, 0.14);

  // foundation + interior floor (the district grass terrain replaces the old lot slab)
  buf.boxMinMax(leftX - 0.3, 0, frontZ - 0.3, rightX + 0.3, BASE, backZ + 0.3, C.concrete_base);
  buf.boxMinMax(leftX, BASE - 0.02, frontZ, rightX, BASE, backZ, mix(C.trim, C.wood_dark, 0.5));

  // ---------------------------------------------------------------- openings
  const doorX = -1.75;
  const groundSill = BASE + 0.95;
  const upperSill = BASE + wallH + 0.85;
  const winH = 1.5;

  const frontGround = [{ x: 1.6, w: 1.55 }];
  const frontUpper = [{ x: -2.5, w: 1.3 }, { x: 1.1, w: 1.5 }];
  const leftSide = [{ z: -2.1, w: 1.3 }, { z: 1.9, w: 1.3 }];
  const rightSide = [{ z: -2.2, w: 1.2 }, { z: 0.2, w: 1.2 }, { z: 2.3, w: 1.1 }];
  const backBoth = [{ x: -2.4, w: 1.4 }, { x: 2.2, w: 1.4 }];

  const frontOpenings = [
    { x0: doorX - 0.57, x1: doorX + 0.57, y0: 0, y1: BASE + 2.2 },
    ...frontGround.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: groundSill, y1: groundSill + winH })),
    ...frontUpper.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: upperSill, y1: upperSill + winH })),
  ];

  colliders.push(
    ...wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: frontZ,
      z1: frontZ + T,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: frontOpenings,
      grooveColor: groove,
      grooveStep: 0.5,
    })
  );

  const backOpenings = [
    ...backBoth.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: groundSill, y1: groundSill + winH })),
    ...backBoth.map((w) => ({ x0: w.x - w.w / 2, x1: w.x + w.w / 2, y0: upperSill, y1: upperSill + winH })),
  ];
  colliders.push(
    ...wallX(buf, {
      x0: leftX,
      x1: rightX,
      z0: backZ - T,
      z1: backZ,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: backOpenings,
      grooveColor: groove,
      grooveStep: 0.5,
      grooveZ: backZ,
    })
  );

  const sideOpenings = (list) => [
    ...list.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: groundSill, y1: groundSill + winH })),
    ...list.map((w) => ({ z0: w.z - w.w / 2, z1: w.z + w.w / 2, y0: upperSill, y1: upperSill + winH })),
  ];
  colliders.push(
    ...wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: leftX,
      x1: leftX + T,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: sideOpenings(leftSide),
      grooveColor: groove,
      grooveStep: 0.5,
      grooveX: leftX,
    })
  );
  colliders.push(
    ...wallZ(buf, {
      z0: frontZ + T,
      z1: backZ - T,
      x0: rightX - T,
      x1: rightX,
      y0: BASE,
      y1: top,
      color: wallColor,
      openings: sideOpenings(rightSide),
      grooveColor: groove,
      grooveStep: 0.5,
      grooveX: rightX,
    })
  );

  // trim + corner boards + floor band
  floorTrimBand(buf, { W, D, y: BASE - 0.02, color: C.trim });
  floorTrimBand(buf, { W, D, y: BASE + wallH - 0.08, color: C.trim });
  cornerBoards(buf, { W, D, y0: BASE, y1: top, color: C.trim });

  // ---------------------------------------------------------------- glazing
  for (const w of frontGround) windowZ(buf, { x: w.x, y: groundSill, z: frontZ, w: w.w, h: winH, facing: -1 });
  for (const w of frontUpper) windowZ(buf, { x: w.x, y: upperSill, z: frontZ, w: w.w, h: winH, facing: -1 });
  for (const w of backBoth) {
    windowZ(buf, { x: w.x, y: groundSill, z: backZ, w: w.w, h: winH, facing: 1 });
    windowZ(buf, { x: w.x, y: upperSill, z: backZ, w: w.w, h: winH, facing: 1 });
  }
  for (const w of leftSide) {
    windowX(buf, { z: w.z, y: groundSill, x: leftX, w: w.w, h: winH, facing: -1 });
    windowX(buf, { z: w.z, y: upperSill, x: leftX, w: w.w, h: winH, facing: -1 });
  }
  for (const w of rightSide) {
    windowX(buf, { z: w.z, y: groundSill, x: rightX, w: w.w, h: winH, facing: 1 });
    windowX(buf, { z: w.z, y: upperSill, x: rightX, w: w.w, h: winH, facing: 1 });
  }
  doorZ(buf, { x: doorX, y: BASE, z: frontZ, w: 1.1, h: 2.2, facing: -1, trim: C.trim, panel: C.trim_dark });

  // ---------------------------------------------------------------- roof
  hipRoof(buf, {
    y: top,
    w: W,
    d: D,
    h: roofH,
    overhang: 0.55,
    color: roofColor,
    ridgeColor: mix(roofColor, BLACK, 0.35),
    fasciaColor: C.trim,
  });

  // dormer window on the front slope
  buf.boxMinMax(-3.0, top + 0.25, frontZ + 0.2, -1.2, top + 1.55, frontZ + 1.9, wallColor);
  windowZ(buf, { x: -2.1, y: top + 0.55, z: frontZ + 0.2, w: 1.1, h: 0.95, facing: -1, trim: C.trim });
  shedRoof(buf, {
    x: -2.1,
    z: frontZ + 1.05,
    w: 2.1,
    d: 2.1,
    yHigh: top + 1.95,
    yLow: top + 1.6,
    color: roofColor,
    trim: C.trim,
  });

  // chimney
  buf.boxMinMax(2.1, top + 0.4, 0.6, 2.9, top + roofH + 1.1, 1.4, mix(C.house_pink, C.trim, 0.35));
  buf.boxMinMax(2.0, top + roofH + 1.1, 0.5, 3.0, top + roofH + 1.24, 1.5, C.trim_dark);

  // ---------------------------------------------------------------- L-shaped porch
  const porchFloorY = 0.42;
  const porchDepth = 2.6;
  const frontX0 = -5.0;
  const frontX1 = 0.3;
  const pz = frontZ - porchDepth;

  buf.boxMinMax(frontX0, 0, pz, frontX1, porchFloorY, frontZ, C.sidewalk);
  colliders.push(boxCollider((frontX0 + frontX1) / 2, porchFloorY / 2, pz + porchDepth / 2, frontX1 - frontX0, porchFloorY, porchDepth, 'porch_front'));

  const westX0 = -7.4;
  const westX1 = -4.85;
  const westZ0 = pz + 0.1;
  const westZ1 = -0.6;
  buf.boxMinMax(westX0, 0, westZ0, westX1, porchFloorY, westZ1, C.sidewalk);
  colliders.push(boxCollider((westX0 + westX1) / 2, porchFloorY / 2, (westZ0 + westZ1) / 2, westX1 - westX0, porchFloorY, westZ1 - westZ0, 'porch_west'));

  // columns
  const columnTops = BASE + wallH - 0.15;
  for (const px of [frontX0 + 0.2, -2.35, frontX1 - 0.2]) {
    buf.boxMinMax(px - 0.13, porchFloorY, pz + 0.16, px + 0.13, columnTops, pz + 0.42, C.trim);
  }
  for (const pzz of [-6.9, -3.6, -1.0]) {
    buf.boxMinMax(westX0 + 0.18, porchFloorY, pzz - 0.13, westX0 + 0.44, columnTops, pzz + 0.13, C.trim);
  }

  // railings
  railingX(buf, { x0: frontX0 + 0.25, x1: doorX - 1.05, y: porchFloorY, z: pz + 0.3, h: 1.0 });
  railingX(buf, { x0: doorX + 1.05, x1: frontX1 - 0.2, y: porchFloorY, z: pz + 0.3, h: 1.0 });
  railingZ(buf, { z0: pz + 1.4, z1: westZ1 - 0.15, y: porchFloorY, x: westX0 + 0.3, h: 1.0 });
  railingX(buf, { x0: westX0 + 0.25, x1: westX1 - 0.1, y: porchFloorY, z: westZ1 - 0.15, h: 1.0 });

  // porch roofs
  shedRoof(buf, {
    x: (frontX0 + frontX1) / 2,
    z: pz + porchDepth / 2,
    w: frontX1 - frontX0 + 0.4,
    d: porchDepth + 0.5,
    yHigh: columnTops + 0.55,
    yLow: columnTops + 0.18,
    color: roofColor,
    trim: C.trim,
  });
  buf.push({ x: 0, y: 0, z: 0 }, -Math.PI / 2);
  shedRoof(buf, {
    x: (westZ0 + westZ1) / 2,
    z: -(westX0 + westX1) / 2,
    w: westZ1 - westZ0 + 0.3,
    d: westX1 - westX0 + 0.5,
    yHigh: columnTops + 0.55,
    yLow: columnTops + 0.18,
    color: roofColor,
    trim: C.trim,
  });
  buf.pop();

  // steps + walkway
  stairs(buf, { x: doorX, z: pz, y0: porchFloorY, w: 1.8, steps: 2, rise: 0.21, run: 0.34, color: C.sidewalk, facing: -1 });
  colliders.push(...stairColliders({ x: doorX, z: pz, y0: porchFloorY, w: 1.8, steps: 2, rise: 0.21, run: 0.34, facing: -1 }));
  buf.boxMinMax(doorX - 0.85, 0, -14.5, doorX + 0.85, 0.05, pz - 0.7, C.sidewalk);
  // driveway on the east side
  buf.boxMinMax(1.8, 0, -14.5, 5.9, 0.06, frontZ - 0.15, C.sidewalk);

  return { nodes: [{ name: 'HouseBlue2Story', buf }], colliders };
}
