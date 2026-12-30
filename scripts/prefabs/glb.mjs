// Deterministic low-poly geometry accumulator + hand-rolled GLB writer.
// Runs offline in Node only: no three.js, no DOM, no random numbers.

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

/** Deterministic tone helper — no randomness, ratio in [0,1]. */
export function mix(a, b, ratio) {
  return [
    a[0] + (b[0] - a[0]) * ratio,
    a[1] + (b[1] - a[1]) * ratio,
    a[2] + (b[2] - a[2]) * ratio,
  ];
}

const IDENTITY = { x: 0, y: 0, z: 0, rotY: 0 };

function compose(parent, child) {
  const c = Math.cos(parent.rotY);
  const s = Math.sin(parent.rotY);
  return {
    x: parent.x + child.x * c + child.z * s,
    y: parent.y + child.y,
    z: parent.z - child.x * s + child.z * c,
    rotY: parent.rotY + child.rotY,
  };
}

export class Buf {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.indices = [];
    this.frame = IDENTITY;
    this.stack = [];
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  get triangleCount() {
    return this.indices.length / 3;
  }

  push(origin = { x: 0, y: 0, z: 0 }, rotY = 0) {
    this.stack.push(this.frame);
    this.frame = compose(this.frame, {
      x: origin.x || 0,
      y: origin.y || 0,
      z: origin.z || 0,
      rotY: rotY || 0,
    });
    return this;
  }

  pop() {
    this.frame = this.stack.pop() || IDENTITY;
    return this;
  }

  tp(p) {
    const f = this.frame;
    const c = Math.cos(f.rotY);
    const s = Math.sin(f.rotY);
    return [f.x + p[0] * c + p[2] * s, f.y + p[1], f.z - p[0] * s + p[2] * c];
  }

  tDir(d) {
    const c = Math.cos(this.frame.rotY);
    const s = Math.sin(this.frame.rotY);
    return [d[0] * c + d[2] * s, d[1], -d[0] * s + d[2] * c];
  }

  vert(p, n, color) {
    if (!Array.isArray(color) || color.length !== 3 || color.some((c) => typeof c !== 'number' || !Number.isFinite(c))) {
      throw new Error(`Buf.vert: invalid colour ${JSON.stringify(color)} at vertex ${this.positions.length / 3}`);
    }
    const wp = this.tp(p);
    const wn = unit3(this.tDir(n));
    const idx = this.positions.length / 3;
    this.positions.push(wp[0], wp[1], wp[2]);
    this.normals.push(wn[0], wn[1], wn[2]);
    this.colors.push(color[0], color[1], color[2]);
    for (let i = 0; i < 3; i++) {
      this.min[i] = Math.min(this.min[i], wp[i]);
      this.max[i] = Math.max(this.max[i], wp[i]);
    }
    return idx;
  }

  tri(p0, p1, p2, color, expectedNormal) {
    let a = p0;
    let b = p1;
    let c = p2;
    const n = faceNormal(a, b, c);
    if (expectedNormal && dot3(n, expectedNormal) < 0) {
      b = p2;
      c = p1;
    }
    const nn = expectedNormal ? expectedNormal : faceNormal(a, b, c);
    const i0 = this.vert(a, nn, color);
    const i1 = this.vert(b, nn, color);
    const i2 = this.vert(c, nn, color);
    this.indices.push(i0, i1, i2);
  }

  /**
   * Quad given as a ring (p0->p1->p2->p3). Winding is resolved from
   * `expectedNormal` when supplied so callers never reason about it.
   */
  quad(p0, p1, p2, p3, color, expectedNormal) {
    let a = p0;
    let b = p1;
    let c = p2;
    let d = p3;
    const n = faceNormal(a, b, c);
    if (expectedNormal && dot3(n, expectedNormal) < 0) {
      b = p3;
      c = p2;
      d = p1;
    }
    const nn = expectedNormal ? expectedNormal : faceNormal(a, b, c);
    const i0 = this.vert(a, nn, color);
    const i1 = this.vert(b, nn, color);
    const i2 = this.vert(c, nn, color);
    const i3 = this.vert(d, nn, color);
    this.indices.push(i0, i1, i2, i0, i2, i3);
  }

  /**
   * Box with a per-face colour map. `colors` may hold any of px/nx/py/ny/pz/nz and
   * falls back to `colors.all`; used to paint interior wall linings without extra geometry.
   */
  boxMinMaxFaces(x0, y0, z0, x1, y1, z1, colors) {
    const pick = (key) => colors[key] || colors.all;
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], pick('px'), [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], pick('nx'), [-1, 0, 0]);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], pick('py'), [0, 1, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], pick('ny'), [0, -1, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], pick('pz'), [0, 0, 1]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], pick('nz'), [0, 0, -1]);
  }

  boxMinMax(x0, y0, z0, x1, y1, z1, color) {
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], color, [1, 0, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, [-1, 0, 0]);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], color, [0, 1, 0]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], color, [0, -1, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, [0, 0, 1]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], color, [0, 0, -1]);
  }

  /** Centre-anchored box: y in [cy - h/2, cy + h/2]. */
  box(cx, cy, cz, w, h, d, color) {
    this.boxMinMax(cx - w / 2, cy - h / 2, cz - d / 2, cx + w / 2, cy + h / 2, cz + d / 2, color);
  }

  /** Ground-anchored box: y in [y0, y0 + h]. */
  slab(cx, y0, cz, w, h, d, color) {
    this.box(cx, y0 + h / 2, cz, w, h, d, color);
  }

  bboxSize() {
    return [this.max[0] - this.min[0], this.max[1] - this.min[1], this.max[2] - this.min[2]];
  }
}

function faceNormal(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// Callers pass hand-written normals such as [0, 1, -1] for sloped roof planes;
// glTF requires unit length, so normalise once here instead of per call site.
function unit3(n) {
  const len = Math.hypot(n[0], n[1], n[2]);
  if (!len) throw new Error('Buf: zero-length normal');
  return [n[0] / len, n[1] / len, n[2] / len];
}

function align4(n) {
  return (n + 3) & ~3;
}

/**
 * Writes a binary glTF 2.0 (GLB) file.
 * nodes: [{ name, buf }] — one node + one mesh per entry, all sharing a single
 * vertex-coloured PBR material.
 */
export function writeGLB(nodes, materialDef = {}) {
  const gltfNodes = [];
  const meshes = [];
  const accessors = [];
  const bufferViews = [];
  const chunks = [];
  let binaryLength = 0;

  const appendBuffer = (typedArray) => {
    const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const offset = binaryLength;
    chunks.push(bytes);
    binaryLength += bytes.byteLength;
    const pad = align4(binaryLength) - binaryLength;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad));
      binaryLength += pad;
    }
    return { offset, length: bytes.byteLength };
  };

  for (const node of nodes) {
    const { buf } = node;
    const vertexCount = buf.vertexCount;

    const pos = new Float32Array(buf.positions);
    const nrm = new Float32Array(buf.normals);
    const col = new Uint8Array(vertexCount * 4);
    for (let i = 0; i < vertexCount; i += 1) {
      col[i * 4 + 0] = Math.round(Math.min(1, Math.max(0, buf.colors[i * 3 + 0])) * 255);
      col[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, buf.colors[i * 3 + 1])) * 255);
      col[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, buf.colors[i * 3 + 2])) * 255);
      col[i * 4 + 3] = 255;
    }
    const useUint32 = vertexCount > 65535;
    const idx = useUint32 ? new Uint32Array(buf.indices) : new Uint16Array(buf.indices);

    const posView = appendBuffer(pos);
    const nrmView = appendBuffer(nrm);
    const colView = appendBuffer(col);
    const idxView = appendBuffer(idx);

    const positionAccessor = accessors.length;
    bufferViews.push({ buffer: 0, byteOffset: posView.offset, byteLength: posView.length, target: 34962 });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
      min: [buf.min[0], buf.min[1], buf.min[2]],
      max: [buf.max[0], buf.max[1], buf.max[2]],
    });

    const normalAccessor = accessors.length;
    bufferViews.push({ buffer: 0, byteOffset: nrmView.offset, byteLength: nrmView.length, target: 34962 });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
    });

    const colorAccessor = accessors.length;
    bufferViews.push({ buffer: 0, byteOffset: colView.offset, byteLength: colView.length, target: 34962 });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: 5121,
      normalized: true,
      count: vertexCount,
      type: 'VEC4',
    });

    const indexAccessor = accessors.length;
    bufferViews.push({ buffer: 0, byteOffset: idxView.offset, byteLength: idxView.length, target: 34963 });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: useUint32 ? 5125 : 5123,
      count: buf.indices.length,
      type: 'SCALAR',
    });

    meshes.push({
      name: node.name,
      primitives: [
        {
          attributes: { POSITION: positionAccessor, NORMAL: normalAccessor, COLOR_0: colorAccessor },
          indices: indexAccessor,
          material: 0,
          mode: 4,
        },
      ],
    });
    const gltfNode = { name: node.name, mesh: meshes.length - 1 };
    if (node.translation) gltfNode.translation = node.translation;
    if (node.rotation) gltfNode.rotation = node.rotation;
    gltfNodes.push(gltfNode);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'CRAY BOX prefab builder (deterministic)' },
    scene: 0,
    scenes: [{ name: 'prefab', nodes: gltfNodes.map((_, i) => i) }],
    nodes: gltfNodes,
    meshes,
    materials: [
      {
        name: materialDef.name || 'cb_lowpoly',
        doubleSided: false,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: materialDef.metallicFactor ?? 0,
          roughnessFactor: materialDef.roughnessFactor ?? 0.92,
        },
      },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binaryLength }],
  };

  const jsonBuffer = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadding = align4(jsonBuffer.byteLength) - jsonBuffer.byteLength;
  const jsonChunk = Buffer.concat([jsonBuffer, Buffer.alloc(jsonPadding, 0x20)]);
  const binChunk = Buffer.concat(chunks);

  const total = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength;
  const glb = Buffer.alloc(total);
  let o = 0;
  glb.writeUInt32LE(0x46546c67, o); o += 4;
  glb.writeUInt32LE(2, o); o += 4;
  glb.writeUInt32LE(total, o); o += 4;
  glb.writeUInt32LE(jsonChunk.byteLength, o); o += 4;
  glb.writeUInt32LE(0x4e4f534a, o); o += 4;
  jsonChunk.copy(glb, o); o += jsonChunk.byteLength;
  glb.writeUInt32LE(binChunk.byteLength, o); o += 4;
  glb.writeUInt32LE(0x004e4942, o); o += 4;
  binChunk.copy(glb, o);

  return glb;
}
