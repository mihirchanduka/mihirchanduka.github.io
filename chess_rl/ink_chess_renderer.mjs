const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm3 = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function mulMat3(A, B) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        A[r * 3 + 0] * B[0 * 3 + c] +
        A[r * 3 + 1] * B[1 * 3 + c] +
        A[r * 3 + 2] * B[2 * 3 + c];
    }
  }
  return out;
}

function mulMat3Vec(M, v) {
  return [
    M[0] * v[0] + M[1] * v[1] + M[2] * v[2],
    M[3] * v[0] + M[4] * v[1] + M[5] * v[2],
    M[6] * v[0] + M[7] * v[1] + M[8] * v[2],
  ];
}

function parseCssHex(str, fallback = [0.87, 0.90, 0.92]) {
  const s = (str || "").trim();
  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16) / 255, parseInt(h[1] + h[1], 16) / 255, parseInt(h[2] + h[2], 16) / 255];
    }
    if (h.length >= 6) {
      return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
    }
  }
  const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
  return fallback;
}

function mix3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function deriveSitePalette() {
  const cs = getComputedStyle(document.documentElement);
  const bg = parseCssHex(cs.getPropertyValue("--background"), [0.87, 0.90, 0.92]);
  const fg = parseCssHex(cs.getPropertyValue("--foreground"), [0.12, 0.19, 0.24]);
  const lum = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2];
  const isDark = lum < 0.35;

  return {
    bg,
    fg,
    isDark,
    inkStrong: fg,
    inkSoft: mix3(bg, fg, isDark ? 0.54 : 0.44),
    plinthFill: mix3(bg, fg, isDark ? 0.13 : 0.12),
    armPrimary: mix3(bg, fg, isDark ? 0.14 : 0.13),
    armSecondary: mix3(bg, fg, isDark ? 0.05 : 0.04),
    standFoot: mix3(bg, fg, isDark ? 0.08 : 0.07),
    gripperDark: mix3(bg, fg, isDark ? 0.28 : 0.26),
    gripperMetal: mix3(bg, fg, isDark ? 0.16 : 0.15),
    boardEdge: mix3(bg, fg, isDark ? 0.09 : 0.09),
    sqLight: isDark ? mix3(bg, fg, 0.16) : mix3(bg, [1, 1, 1], 0.42),
    sqDark: isDark ? mix3(bg, fg, 0.04) : mix3(bg, fg, 0.17),
    boardAccent: fg,
    pieceWhite: isDark ? mix3(bg, fg, 0.86) : mix3(bg, [1, 1, 1], 0.90),
    pieceBlack: isDark ? mix3(bg, fg, 0.12) : mix3(bg, fg, 0.72),
    pieceHover: isDark ? fg : [1, 1, 1],
  };
}

function mergeMeshes(list) {
  let totV = 0, totI = 0;
  for (const m of list) { totV += m.positions.length / 3; totI += m.indices.length; }
  const pos = new Float32Array(totV * 3);
  const nrm = new Float32Array(totV * 3);
  const idx = new Uint32Array(totI);
  let vOff = 0, iOff = 0;
  for (const m of list) {
    pos.set(m.positions, vOff * 3);
    nrm.set(m.normals, vOff * 3);
    for (let k = 0; k < m.indices.length; k++) idx[iOff + k] = m.indices[k] + vOff;
    vOff += m.positions.length / 3;
    iOff += m.indices.length;
  }
  return { positions: pos, normals: nrm, indices: idx };
}

function buildBox(hx, hy, hz, ox = 0, oy = 0, oz = 0) {
  const p = [], n = [], idx = [];
  const faces = [
    [[0, 0, 1], [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]]],
    [[0, 0, -1], [[-hx, hy, -hz], [hx, hy, -hz], [hx, -hy, -hz], [-hx, -hy, -hz]]],
    [[1, 0, 0], [[hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], [hx, -hy, hz]]],
    [[-1, 0, 0], [[-hx, hy, -hz], [-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz]]],
    [[0, 1, 0], [[hx, hy, -hz], [-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz]]],
    [[0, -1, 0], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]]],
  ];
  for (const [norm, verts] of faces) {
    const base = p.length / 3;
    for (const v of verts) {
      p.push(v[0] + ox, v[1] + oy, v[2] + oz);
      n.push(norm[0], norm[1], norm[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: new Float32Array(p), normals: new Float32Array(n), indices: new Uint32Array(idx) };
}

function buildCylinder(radius, halfLen, segs = 32) {
  const p = [], n = [], idx = [];
  const addV = (x, y, z, nx, ny, nz) => { p.push(x, y, z); n.push(nx, ny, nz); return p.length / 3 - 1; };
  for (const [z, nz] of [[halfLen, 1], [-halfLen, -1]]) {
    const c = addV(0, 0, z, 0, 0, nz);
    const start = c + 1;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      addV(Math.cos(a) * radius, Math.sin(a) * radius, z, 0, 0, nz);
    }
    for (let i = 0; i < segs; i++) {
      const a = start + i, b = start + ((i + 1) % segs);
      if (nz > 0) idx.push(c, a, b); else idx.push(c, b, a);
    }
  }
  const s0 = p.length / 3;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    addV(ca * radius, sa * radius, halfLen, ca, sa, 0);
    addV(ca * radius, sa * radius, -halfLen, ca, sa, 0);
  }
  for (let i = 0; i < segs; i++) {
    const k = s0 + i * 2;
    idx.push(k, k + 1, k + 3, k, k + 3, k + 2);
  }
  return { positions: new Float32Array(p), normals: new Float32Array(n), indices: new Uint32Array(idx) };
}

function buildBevelPrism(hx, hy, rad, z0, z1, bevel, cornerSegs = 8) {
  const ring = [];
  const corners = [[hx - rad, hy - rad, 0], [-(hx - rad), hy - rad, 0.5 * Math.PI], [-(hx - rad), -(hy - rad), Math.PI], [hx - rad, -(hy - rad), 1.5 * Math.PI]];
  for (const [cx, cy, a0] of corners) {
    for (let k = 0; k <= cornerSegs; k++) {
      const a = a0 + (k / cornerSegs) * 0.5 * Math.PI;
      ring.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a), Math.cos(a), Math.sin(a)]);
    }
  }
  const n = ring.length;
  const p = [], nr = [], idx = [];
  const addV = (x, y, z, nx, ny, nz) => { p.push(x, y, z); nr.push(nx, ny, nz); return p.length / 3 - 1; };
  const band = (zA, zB, insetA, insetB, nz) => {
    const s0 = p.length / 3;
    const k = Math.SQRT1_2;
    for (const [x, y, nx, ny] of ring) {
      const sA = 1.0, nxy = nz !== 0 ? k : 1.0, nzz = nz !== 0 ? k : 0.0;
      addV(x - nx * insetA * sA, y - ny * insetA * sA, zA, nx * nxy, ny * nxy, nzz);
      addV(x - nx * insetB, y - ny * insetB, zB, nx * nxy, ny * nxy, nzz);
    }
    for (let i = 0; i < n; i++) {
      const a = s0 + 2 * i, b = s0 + 2 * ((i + 1) % n);
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  };
  band(z0, z1 - bevel, 0, 0, 0);
  band(z1 - bevel, z1, 0, bevel, 1);
  for (const [z, inset, nz] of [[z1, bevel, 1], [z0, 0, -1]]) {
    const c = addV(0, 0, z, 0, 0, nz);
    const s0 = p.length / 3;
    for (const [x, y, nx, ny] of ring) addV(x - nx * inset, y - ny * inset, z, 0, 0, nz);
    for (let i = 0; i < n; i++) {
      const a = s0 + i, b = s0 + ((i + 1) % n);
      if (nz > 0) idx.push(c, a, b); else idx.push(c, b, a);
    }
  }
  return { positions: new Float32Array(p), normals: new Float32Array(nr), indices: new Uint32Array(idx) };
}

function buildLathe(profile, segs = 28) {
  const pos = [], nrm = [], idx = [];
  const rings = profile.length;
  for (let i = 0; i < rings; i++) {
    const [z, r] = profile[i];
    const prev = profile[Math.max(0, i - 1)];
    const next = profile[Math.min(rings - 1, i + 1)];
    const dz = next[0] - prev[0];
    const dr = next[1] - prev[1];
    const nl = Math.hypot(dz, dr) || 1;
    const nr = dz / nl, nz = -dr / nl;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(r * ca, r * sa, z);
      nrm.push(nr * ca, nr * sa, nz);
    }
  }
  const stride = segs + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = i * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  const bCenter = pos.length / 3;
  pos.push(0, 0, profile[0][0]); nrm.push(0, 0, -1);
  for (let s = 0; s < segs; s++) {
    const a = s, b = s + 1;
    idx.push(bCenter, b, a);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx) };
}

function buildHardLathe(profile, segs = 64) {
  const pts = [];
  profile.forEach((pt, i) => {
    pts.push(pt);
    if (i > 0 && i < profile.length - 1) pts.push(pt);
  });
  const pos = [], nrm = [], idx = [];
  const stride = segs + 1;
  for (let i = 0; i < pts.length; i++) {
    const a = i % 2 === 0 ? pts[i] : pts[i - 1];
    const b = i % 2 === 0 ? (pts[i + 1] || pts[i]) : pts[i];
    const dz = b[0] - a[0], dr = b[1] - a[1];
    const nl = Math.hypot(dz, dr) || 1;
    const nr = dz / nl, nz = -dr / nl;
    const [z, r] = pts[i];
    for (let k = 0; k <= segs; k++) {
      const ang = (k / segs) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      pos.push(r * ca, r * sa, z);
      nrm.push(nr * ca, nr * sa, nz);
    }
  }
  for (let i = 0; i < pts.length - 1; i += 2) {
    for (let k = 0; k < segs; k++) {
      const a0 = i * stride + k, b0 = a0 + 1, c0 = a0 + stride, d0 = c0 + 1;
      idx.push(a0, d0, b0, a0, c0, d0);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx) };
}

const STAND_DESIGNS = {
  stepped: () => [
    [buildBevelPrism(0.150, 0.150, 0.030, -0.030, -0.006, 0.006), 0, "standFoot", 2],
    [buildBevelPrism(0.112, 0.112, 0.026, -0.006, 0.186, 0.010), 0, "plinthFill", 6],
    [buildCylinder(0.094, 0.0145, 48), 0.2005, "armPrimary", 7],
  ],
  drum: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.140], [-0.012, 0.140], [-0.006, 0.134], [-0.006, 0]]), 0, "standFoot", 2],
    [buildHardLathe([[-0.006, 0], [-0.006, 0.108], [0.178, 0.108], [0.186, 0.100], [0.186, 0]]), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  turned: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.146], [-0.016, 0.146], [-0.012, 0.142], [-0.012, 0]]), 0, "standFoot", 2],
    [buildLathe([
      ...Array.from({ length: 13 }, (_, i) => {
        const a = (i / 12) * Math.PI * 0.5;
        return [-0.012 + 0.036 * (1 - Math.cos(a)), 0.106 + 0.036 * (1 - Math.sin(a))];
      }),
      [0.166, 0.106],
      ...Array.from({ length: 9 }, (_, i) => {
        const a = -Math.PI * 0.5 + (i / 8) * Math.PI;
        return [0.174 + 0.008 * Math.sin(a), 0.106 + 0.008 * Math.cos(a)];
      }),
      [0.186, 0.100], [0.186, 0],
    ], 64), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  tiered: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.146], [0.052, 0.146], [0.060, 0.138], [0.060, 0]]), 0, "standFoot", 2],
    [buildHardLathe([[0.060, 0], [0.060, 0.106], [0.180, 0.106], [0.186, 0.100], [0.186, 0]]), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  reveal: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.140], [-0.012, 0.140], [-0.006, 0.134], [-0.006, 0]]), 0, "standFoot", 2],
    [buildHardLathe([[-0.006, 0], [-0.006, 0.108], [0.118, 0.108], [0.118, 0.090], [0.134, 0.090], [0.134, 0]]), 0, "plinthFill", 6],
    [buildHardLathe([[0.134, 0], [0.134, 0.108], [0.180, 0.108], [0.186, 0.100], [0.186, 0]]), 0, "plinthFill", 8],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  ribbed: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.140], [-0.012, 0.140], [-0.006, 0.134], [-0.006, 0]]), 0, "standFoot", 2],
    [buildHardLathe([
      [-0.006, 0], [-0.006, 0.108],
      ...[0.050, 0.092, 0.134].flatMap((z) => [[z, 0.108], [z, 0.101], [z + 0.008, 0.101], [z + 0.008, 0.108]]),
      [0.178, 0.108], [0.186, 0.100], [0.186, 0],
    ]), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  "ribbed float": () => [
    [buildHardLathe([
      [-0.006, 0], [-0.006, 0.100], [0.002, 0.108],
      ...[0.050, 0.092, 0.134].flatMap((z) => [[z, 0.108], [z, 0.101], [z + 0.008, 0.101], [z + 0.008, 0.108]]),
      [0.178, 0.108], [0.186, 0.100], [0.186, 0],
    ]), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  puck: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.160], [-0.008, 0.160], [-0.004, 0.156], [-0.004, 0]]), 0, "standFoot", 2],
    [buildHardLathe([[-0.004, 0], [-0.004, 0.098], [0.215, 0.098], [0.215, 0]]), 0, "plinthFill", 6],
  ],
  float: () => [],
  "float cap": () => [
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  riser: () => [
    [buildBevelPrism(0.170, 0.170, 0.020, -0.030, -0.008, 0.008), 0, "standFoot", 2],
    [buildHardLathe([[-0.008, 0], [-0.008, 0.088], [0.004, 0.088], [0.004, 0.066], [0.176, 0.066], [0.176, 0]]), 0, "plinthFill", 6],
    [buildHardLathe([[0.176, 0], [0.176, 0.104], [0.196, 0.104], [0.196, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  tapered: () => [
    [buildHardLathe([[-0.030, 0], [-0.030, 0.150], [-0.018, 0.150], [0.186, 0.100], [0.186, 0]]), 0, "plinthFill", 6],
    [buildHardLathe([[0.186, 0], [0.186, 0.094], [0.215, 0.094], [0.215, 0]]), 0, "armPrimary", 7],
  ],
  plinth: () => [
    [buildBevelPrism(0.165, 0.165, 0.010, -0.030, 0.215, 0.004), 0, "plinthFill", 6],
  ],
  column: () => [
    [buildCylinder(0.098, 0.1225, 48), 0.0925, "plinthFill", 6],
  ],
  "torso →": () => [],
  "torso ↗": () => [],
  "torso ↑": () => [],
};
const TORSO_YAW = { "torso →": 0.0, "torso ↗": Math.PI / 4, "torso ↑": Math.PI / 2 };
export const STAND_STYLES = Object.keys(STAND_DESIGNS);

function buildBauhausChessPieces() {
  const pawn = buildLathe([
    [0.000, 0.0145], [0.004, 0.0145], [0.007, 0.0115], [0.011, 0.0085],
    [0.021, 0.0062], [0.024, 0.0092], [0.025, 0.0065],
    [0.027, 0.0088], [0.031, 0.0092], [0.035, 0.0060], [0.037, 0.0001],
  ]);

  const knightBase = buildLathe([
    [0.000, 0.0160], [0.005, 0.0160], [0.009, 0.0125], [0.014, 0.0105], [0.018, 0.0095], [0.0185, 0.0001],
  ]);
  const knightNeck = buildBox(0.0075, 0.0075, 0.0145, -0.001, 0, 0.031);
  const knightHead = buildBox(0.0125, 0.0068, 0.0072, 0.0045, 0, 0.041);
  const knightEar = buildBox(0.0040, 0.0055, 0.0050, -0.0045, 0, 0.048);
  const knight = mergeMeshes([knightBase, knightNeck, knightHead, knightEar]);

  const bishop = buildLathe([
    [0.000, 0.0160], [0.005, 0.0160], [0.009, 0.0122], [0.015, 0.0088],
    [0.030, 0.0065], [0.033, 0.0108], [0.035, 0.0082],
    [0.040, 0.0110], [0.046, 0.0082], [0.050, 0.0032],
    [0.052, 0.0042], [0.055, 0.0001],
  ]);

  const rookBody = buildLathe([
    [0.000, 0.0162], [0.005, 0.0162], [0.009, 0.0128], [0.014, 0.0102],
    [0.033, 0.0088], [0.036, 0.0126], [0.042, 0.0126], [0.042, 0.0001],
  ]);
  const rookCap1 = buildBox(0.0115, 0.0035, 0.0030, 0, 0.0085, 0.0445);
  const rookCap2 = buildBox(0.0115, 0.0035, 0.0030, 0, -0.0085, 0.0445);
  const rookCap3 = buildBox(0.0035, 0.0115, 0.0030, 0.0085, 0, 0.0445);
  const rookCap4 = buildBox(0.0035, 0.0115, 0.0030, -0.0085, 0, 0.0445);
  const rook = mergeMeshes([rookBody, rookCap1, rookCap2, rookCap3, rookCap4]);

  const queen = buildLathe([
    [0.000, 0.0172], [0.005, 0.0172], [0.010, 0.0132], [0.016, 0.0095],
    [0.038, 0.0072], [0.042, 0.0125], [0.045, 0.0095],
    [0.052, 0.0135], [0.055, 0.0085], [0.057, 0.0042],
    [0.060, 0.0052], [0.063, 0.0001],
  ]);

  const kingBody = buildLathe([
    [0.000, 0.0178], [0.005, 0.0178], [0.010, 0.0138], [0.017, 0.0102],
    [0.042, 0.0078], [0.046, 0.0135], [0.049, 0.0105],
    [0.057, 0.0132], [0.060, 0.0068], [0.061, 0.0001],
  ]);
  const crossV = buildBox(0.0024, 0.0024, 0.0055, 0, 0, 0.0655);
  const crossH = buildBox(0.0024, 0.0062, 0.0022, 0, 0, 0.0670);
  const king = mergeMeshes([kingBody, crossV, crossH]);

  return { 1: pawn, 2: knight, 3: bishop, 4: rook, 5: queen, 6: king };
}

const VS_SCENE = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat3 rotation;
uniform vec3 origin, focus, right, up, eye;
uniform vec2 clipScale, clipOffset;
out vec3 localPos, worldNormal, localNormal, worldPos;
void main() {
  localPos = position;
  localNormal = normal;
  worldPos = origin + rotation * position;
  worldNormal = rotation * normal;
  vec3 d = worldPos - focus;
  gl_Position = vec4(
    dot(d, right) * clipScale.x + clipOffset.x,
    dot(d, up) * clipScale.y + clipOffset.y,
    -dot(d, eye) * 0.42,
    1.0
  );
}`;

const FS_SCENE = `#version 300 es
precision highp float;
in vec3 localPos, worldNormal, localNormal, worldPos;
uniform vec3 color, sqLight, sqDark, boardAccent;
uniform float cutZ;
uniform int shadeMode;
uniform float selectedSq, lastFromSq, lastToSq;
uniform int legalFlags[64];
uniform int shadowCount;
uniform vec4 shadowA[34];
uniform vec4 shadowB[34];
uniform int objectId, kind;
layout(location=0) out vec4 paint;

float shadeF(float ndl, float lo, float hi) {
  if (shadeMode == 3) return 0.5 * (lo + hi) + 0.02;
  if (shadeMode == 1) {
    float mid = 0.5 * (lo + hi);
    return mix(mid - 0.35 * (mid - lo), mid + 0.35 * (hi - mid), ndl);
  }
  if (shadeMode == 2) {
    float w = fwidth(ndl) * 1.2 + 0.002;
    float b = mix(lo + 0.05, mix(lo, hi, 0.55), smoothstep(0.28 - w, 0.28 + w, ndl));
    return mix(b, hi - 0.02, smoothstep(0.70 - w, 0.70 + w, ndl));
  }
  return mix(lo, hi, ndl);
}

void main() {
  vec3 n = normalize(worldNormal);
  vec3 paper = color;

  if (kind == 4) {
    if (worldPos.z < cutZ) discard;
    if (!gl_FrontFacing) {
      float h = mod(gl_FragCoord.x + gl_FragCoord.y, 7.0);
      paper *= h < 1.5 ? 0.62 : 0.86;
    } else {
      float ndl = clamp(dot(n, normalize(vec3(0.45, -0.35, 0.82))), 0.0, 1.0);
      float rim = 1.0 - abs(dot(n, normalize(vec3(-0.5, -0.6, 0.62))));
      paper *= shadeF(ndl, 0.84, 1.08) * (shadeMode == 0 ? 1.0 - 0.06 * rim : 1.0);
    }
  } else if (kind == 0) {
    float ndl = clamp(dot(n, normalize(vec3(0.45, -0.35, 0.82))), 0.0, 1.0);
    float rim = 1.0 - abs(dot(n, normalize(vec3(-0.5, -0.6, 0.62))));
    paper *= shadeF(ndl, 0.84, 1.08) * (shadeMode == 0 ? 1.0 - 0.06 * rim : 1.0);
  } else if (kind == 3) {
    float ndl = clamp(dot(n, normalize(vec3(0.48, -0.38, 0.79))), 0.0, 1.0);
    float fill = clamp(dot(n, normalize(vec3(-0.55, 0.45, 0.35))), 0.0, 1.0);
    paper *= shadeF(ndl * 0.86 + fill * 0.14, 0.82, 1.10);
  }
  else if (kind == 2 && localNormal.z > 0.95) {
    vec2 p = localPos.xy;
    float fp = max(0.00025, max(fwidth(p.x), fwidth(p.y)));
    float absMax = max(abs(p.x), abs(p.y));

    if (absMax <= 0.2082) {
      vec2 grid = (p + vec2(0.208, 0.208)) / 0.052;
      vec2 cell = clamp(floor(grid), vec2(0.0), vec2(7.0));
      vec2 f = fract(grid) - vec2(0.5);
      int r = int(cell.x);
      int c = int(cell.y);
      int sq = r * 8 + c;

      bool isLight = ((r + c) & 1) == 0;
      paper = isLight ? sqLight : sqDark;

      float edgeDist = min(0.5 - abs(f.x), 0.5 - abs(f.y)) * 0.052;
      float lineMask = 1.0 - smoothstep(0.0005, 0.0005 + fp, edgeDist);
      paper = mix(paper, boardAccent, lineMask * 0.16);

      if (float(sq) == lastFromSq || float(sq) == lastToSq) {
        float box = 1.0 - smoothstep(0.0014, 0.0014 + fp, abs(edgeDist - 0.0036));
        paper = mix(paper, boardAccent, box * 0.35);
      }

      if (float(sq) == selectedSq) {
        float box = 1.0 - smoothstep(0.0018, 0.0018 + fp, abs(edgeDist - 0.0036));
        paper = mix(paper, boardAccent, box * 0.90);
      }

      int lf = legalFlags[sq];
      if (lf == 1) {
        float d = length(f) * 0.052;
        float dotM = 1.0 - smoothstep(0.0058, 0.0058 + fp, d);
        paper = mix(paper, boardAccent, dotM * 0.72);
      } else if (lf == 2) {
        float d = length(f) * 0.052;
        float ringM = 1.0 - smoothstep(0.0020, 0.0020 + fp, abs(d - 0.0195));
        paper = mix(paper, boardAccent, ringM * 0.80);
      }
    } else {
      float borderLine = 1.0 - smoothstep(0.0009, 0.0009 + fp, abs(absMax - 0.2098));
      paper = mix(color, boardAccent, borderLine * 0.65);

      float ay = abs(p.y);
      float ax = abs(p.x);
      if (ay >= 0.220 && ay <= 0.295 && ax <= 0.208) {
        paper = mix(color, sqDark, 0.36);
        float td = min(min(ay - 0.220, 0.295 - ay), 0.208 - ax);
        float trayEdge = 1.0 - smoothstep(0.0008, 0.0008 + fp, td);
        paper = mix(paper, boardAccent, trayEdge * 0.36);
      }
    }

    float totShad = 0.0;
    for (int i = 0; i < 34; i++) {
      if (i >= shadowCount) break;
      vec4 sa = shadowA[i];
      vec4 sb = shadowB[i];
      vec2 rel = p - sa.xy;
      float maxR = sa.z * 1.50 + sb.z;
      if (dot(rel, rel) > maxR * maxR) continue;
      float proj = clamp(dot(rel, sb.xy), -sb.z, sb.z);
      float d = length(rel - sb.xy * proj);
      float s = (1.0 - smoothstep(sa.z * 0.42, sa.z * 1.48, d)) * sa.w;
      totShad = max(totShad, s);
    }
    paper = mix(paper, boardAccent, totShad);
  }

  paint = vec4(paper, float(objectId) / 255.0);
}`;

const VS_QUAD = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FS_INK = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D paints;
uniform vec2 cssPixel;
uniform vec3 bgColor, inkStrong, inkSoft;
uniform int lineWeights, groupLines;
uniform float hoverId;

const vec2 dirs[8] = vec2[8](
  vec2(1,0), vec2(-1,0), vec2(0,1), vec2(0,-1),
  vec2(0.707107,0.707107), vec2(-0.707107,0.707107),
  vec2(0.707107,-0.707107), vec2(-0.707107,-0.707107)
);

float region(float id) {
  if (groupLines == 1) {
    if (id >= 83.0 && id <= 97.0) return 83.0;
    if (id >= 60.0 && id <= 79.0) return 60.0;
  }
  return id;
}

float idAt(vec2 p) { return floor(texture(paints, p).a * 255.0 + 0.5); }

float family(float id) {
  if (id == 0.0) return 0.0;
  if (id >= 100.0) return id;
  if (id == 3.0 || id == 4.0 || id == 5.0) return 2.0;
  return 1.0;
}

void main() {
  vec4 here = texture(paints, uv);
  float rawId = floor(here.a * 255.0 + 0.5);
  float id = region(rawId);
  float hits = 0.0, contour = 0.0;
  for (int i = 0; i < 8; i++) {
    float other = region(idAt(uv + 1.15 * cssPixel * dirs[i]));
    if (other != id) {
      hits += 1.0;
      if (family(other) != family(id)) contour += 1.0;
    }
  }
  vec3 base = (id == 0.0) ? bgColor : here.rgb;
  float cov = smoothstep(0.04, 0.42, hits / 8.0);
  vec3 ink = (lineWeights == 1 && contour == 0.0) ? inkSoft : inkStrong;
  vec3 c = mix(base, ink, cov);

  if (hoverId > 0.0 && rawId != hoverId) {
    float near = 0.0;
    for (int i = 0; i < 8; i++) {
      if (idAt(uv + 1.9 * cssPixel * dirs[i]) == hoverId) near += 1.0;
      if (idAt(uv + 2.8 * cssPixel * dirs[i]) == hoverId) near += 0.5;
    }
    c = mix(c, inkStrong, smoothstep(0.0, 3.0, near));
  }
  color = vec4(c, 1.0);
}`;

const FS_AA = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D drawing;
uniform vec2 cssPixel, srcTexel;
uniform float ratio;
void main() {
  if (ratio > 1.01) {
    int n = ratio > 3.5 ? 6 : 4;
    vec3 sum = vec3(0.0);
    for (int j = 0; j < n; j++) for (int i = 0; i < n; i++) {
      vec2 o = (vec2(float(i), float(j)) + 0.5) / float(n) - 0.5;
      sum += texture(drawing, uv + o * ratio * srcTexel).rgb;
    }
    color = vec4(sum / float(n * n), 1.0);
    return;
  }
  vec2 s = cssPixel * 0.42;
  vec3 sum =
    texture(drawing, uv + vec2( s.x,  s.y)).rgb +
    texture(drawing, uv + vec2(-s.x,  s.y)).rgb +
    texture(drawing, uv + vec2( s.x, -s.y)).rgb +
    texture(drawing, uv + vec2(-s.x, -s.y)).rgb;
  color = vec4(sum * 0.25, 1.0);
}`;

export class InkChessRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 is required");
    this.gl = gl;

    this.palette = deriveSitePalette();
    const CAMERA_DEFAULT = {
      azimuth: Math.PI / 4,
      elevation: (25 * Math.PI) / 180,
      scale: 1.1576,
      focus: [0.495, 0.0, 0.02],
      offset: [0.3333, -0.3333],
      offsetNarrow: [-0.26, -0.30],
    };
    this.cameraDefault = CAMERA_DEFAULT;
    this.standStyle = "ribbed float";
    this.fx = { supersample: true, lineWeights: true, groupLines: true, shading: 1, hover: false, armShadow: false };
    this.torsoCutZ = -0.030;
    this.camera = {};
    this.resetCamera();

    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.cssRect = { left: 0, top: 0, width: 1, height: 1 };
    this.fbo = null;
    this._tmpPos = new Float32Array(3);
    this._tmpRot = new Float32Array(9);
    this._tmpRot2 = new Float32Array(9);
    this._I3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    this._Rz180 = new Float32Array([-1, 0, 0, 0, -1, 0, 0, 0, 1]);

    this.selectedSq = -1;
    this.hoverSq = -1;
    this.legalFlags = new Int32Array(64);
    this.shadowA = new Float32Array(34 * 4);
    this.shadowB = new Float32Array(34 * 4);
    this.dragPiece = null;

    this._initPrograms();
    this._initProceduralMeshes();
    this.meshes = [];
    this.robotParts = [];
    this.gripperMeshes = null;
  }

  refreshPalette() {
    this.palette = deriveSitePalette();
  }

  setSelection(selectedSq, legalTargets, occupiedBlackSet) {
    this.selectedSq = selectedSq;
    this.legalFlags.fill(0);
    if (legalTargets) {
      for (const sq of legalTargets) {
        this.legalFlags[sq] = occupiedBlackSet?.has(sq) ? 2 : 1;
      }
    }
  }

  _compile(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || "Shader compile error");
    }
    return sh;
  }

  _link(vsSrc, fsSrc) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, this._compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, this._compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) || "Program link error");
    }
    return p;
  }

  _initPrograms() {
    const gl = this.gl;
    this.sceneProg = this._link(VS_SCENE, FS_SCENE);
    this.inkProg = this._link(VS_QUAD, FS_INK);
    this.aaProg = this._link(VS_QUAD, FS_AA);
    this.quadVao = gl.createVertexArray();

    this.uScene = {};
    for (const k of [
      "rotation", "origin", "focus", "right", "up", "eye", "clipScale", "clipOffset",
      "color", "sqLight", "sqDark", "boardAccent", "selectedSq", "lastFromSq", "lastToSq",
      "legalFlags", "shadowCount", "shadowA", "shadowB", "objectId", "kind", "cutZ", "shadeMode",
    ]) {
      this.uScene[k] = gl.getUniformLocation(this.sceneProg, k);
    }
    this.uInk = {};
    for (const k of ["paints", "cssPixel", "bgColor", "inkStrong", "inkSoft", "lineWeights", "groupLines", "hoverId"]) {
      this.uInk[k] = gl.getUniformLocation(this.inkProg, k);
    }
    this.uAA = {
      drawing: gl.getUniformLocation(this.aaProg, "drawing"),
      cssPixel: gl.getUniformLocation(this.aaProg, "cssPixel"),
      srcTexel: gl.getUniformLocation(this.aaProg, "srcTexel"),
      ratio: gl.getUniformLocation(this.aaProg, "ratio"),
    };
  }

  _uploadMesh(positions, normals, indices) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nb);
    gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    return { vao, count: indices.length };
  }

  _initProceduralMeshes() {
    const railX1 = buildBox(0.0024, 0.310, 0.0024, -0.2256, 0, 0.0024);
    const railX2 = buildBox(0.0024, 0.310, 0.0024,  0.2256, 0, 0.0024);
    const railY1 = buildBox(0.2232, 0.0024, 0.0024, 0, -0.3076, 0.0024);
    const railY2 = buildBox(0.2232, 0.0024, 0.0024, 0,  0.3076, 0.0024);
    const rails = mergeMeshes([railX1, railX2, railY1, railY2]);

    this.prim = {
      boardSlab: this._uploadMesh(...Object.values(buildBox(0.228, 0.310, 0.011))),
      stands: Object.fromEntries(Object.entries(STAND_DESIGNS).map(([name, build]) => [
        name,
        build().map(([m, z, colorKey, inkId]) => ({ mesh: this._uploadMesh(m.positions, m.normals, m.indices), z, colorKey, inkId })),
      ])),
      boardTrim: this._uploadMesh(...Object.values(buildBox(0.214, 0.296, 0.006))),
      boardRails: this._uploadMesh(rails.positions, rails.normals, rails.indices),
    };
    const rawPieces = buildBauhausChessPieces();
    this.pieceMeshes = {};
    for (const [k, m] of Object.entries(rawPieces)) {
      this.pieceMeshes[k] = this._uploadMesh(m.positions, m.normals, m.indices);
    }
  }

  async loadRobotMeshes(assetsBase) {
    const v = "20261211stage";
    const [metaJson, binBuf, pieceMeta, pieceBin] = await Promise.all([
      fetch(`${assetsBase}/render_meshes.json?v=${v}`).then((r) => r.json()),
      fetch(`${assetsBase}/render_meshes.bin?v=${v}`).then((r) => r.arrayBuffer()),
      fetch(`${assetsBase}/chess_pieces.json?v=${v}`).then((r) => r.json()).catch(() => null),
      fetch(`${assetsBase}/chess_pieces.bin?v=${v}`).then((r) => r.arrayBuffer()).catch(() => null),
    ]);
    this.assetsBase = assetsBase;
    if (this.standStyle in TORSO_YAW) this._loadTorso();
    const totalFloats = metaJson.totalFloats;
    const posAll = new Float32Array(binBuf, 0, totalFloats);
    const nrmAll = new Float32Array(binBuf, totalFloats * 4, totalFloats);
    const idxAll = new Uint32Array(binBuf, totalFloats * 8, metaJson.totalIndices);

    if (metaJson.meshes) {
      this.meshes = metaJson.meshes.map((mm) =>
        this._uploadMesh(
          posAll.subarray(mm.vertOffset, mm.vertOffset + mm.vertCount * 3),
          nrmAll.subarray(mm.vertOffset, mm.vertOffset + mm.vertCount * 3),
          idxAll.subarray(mm.indexOffset, mm.indexOffset + mm.indexCount)
        )
      );
      this.robotParts = metaJson.parts;
      this.gripperMeshes = metaJson.gripperMeshes;
    } else {
      this.meshes = metaJson.parts.map((pt) =>
        this._uploadMesh(
          posAll.subarray(pt.vertOffset, pt.vertOffset + pt.vertCount * 3),
          nrmAll.subarray(pt.vertOffset, pt.vertOffset + pt.vertCount * 3),
          idxAll.subarray(pt.indexOffset, pt.indexOffset + pt.indexCount)
        )
      );
      this.robotParts = metaJson.parts.map((pt, i) => ({ ...pt, meshIdx: i }));
      this.gripperMeshes = null;
    }

    if (pieceMeta && pieceBin) {
      const pFloats = pieceMeta.totalFloats;
      const pPos = new Float32Array(pieceBin, 0, pFloats);
      const pNrm = new Float32Array(pieceBin, pFloats * 4, pFloats);
      const pIdx = new Uint32Array(pieceBin, pFloats * 8, pieceMeta.totalIndices);
      for (const [k, pm] of Object.entries(pieceMeta.pieces)) {
        this.pieceMeshes[Number(k)] = this._uploadMesh(
          pPos.subarray(pm.vertOffset, pm.vertOffset + pm.vertCount * 3),
          pNrm.subarray(pm.vertOffset, pm.vertOffset + pm.vertCount * 3),
          pIdx.subarray(pm.indexOffset, pm.indexOffset + pm.indexCount)
        );
      }
    }
  }

  _createTex(w, h) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.cssRect = { left: rect.left, top: rect.top, width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    const rawDpr = window.devicePixelRatio || 1;
    const maxDpr = rect.width * rect.height > 1100000 ? 1.5 : 2;
    const dpr = Math.min(rawDpr, maxDpr);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    let ss = dpr;
    if (this.fx.supersample) {
      ss = Math.max(dpr, Math.min(3, 4096 / Math.max(rect.width, rect.height), Math.sqrt(4.8e6 / Math.max(1, rect.width * rect.height))));
    }
    const iw = Math.max(1, Math.round(rect.width * ss));
    const ih = Math.max(1, Math.round(rect.height * ss));
    if (w === this.width && h === this.height && iw === this.iw && ih === this.ih && this.fbo) return;

    this.width = w; this.height = h; this.dpr = dpr;
    this.iw = iw; this.ih = ih;
    this.canvas.width = w; this.canvas.height = h;

    const gl = this.gl;
    if (this.fbo) {
      gl.deleteFramebuffer(this.fbo.scene);
      gl.deleteFramebuffer(this.fbo.ink);
      gl.deleteTexture(this.fbo.paintTex);
      gl.deleteTexture(this.fbo.inkTex);
      gl.deleteRenderbuffer(this.fbo.depthRb);
    }

    const paintTex = this._createTex(iw, ih);
    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, iw, ih);

    const sceneFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, paintTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);

    const inkTex = this._createTex(iw, ih);
    const inkFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, inkFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, inkTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.fbo = { scene: sceneFb, ink: inkFb, paintTex, inkTex, depthRb };
  }

  _drawTorsoStand(yaw, pal) {
    if (!this.torso) return;
    const gl = this.gl;
    const [w, x, y, z] = this.torso.pose.quat;
    const R = [
      1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
      2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
      2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
    ];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const Rz = [c, -s, 0, s, c, 0, 0, 0, 1];
    const rot = new Float32Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      rot[i * 3 + j] = Rz[i * 3] * R[j] + Rz[i * 3 + 1] * R[3 + j] + Rz[i * 3 + 2] * R[6 + j];
    }
    const p = this.torso.pose.pos;
    const pos = [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]];
    gl.uniform1f(this.uScene.cutZ, this.torsoCutZ);
    if (this.torso.meshes.base) this._drawMesh(this.torso.meshes.base, pos, rot, pal.plinthFill, 13, 4);
    if (this.torso.meshes.torso) this._drawMesh(this.torso.meshes.torso, pos, rot, pal.armPrimary, 12, 4);
  }

  setFx(key, value) {
    this.fx[key] = value;
    if (key === "supersample") this.resize();
  }

  setStandStyle(name) {
    if (!STAND_DESIGNS[name]) return;
    this.standStyle = name;
    if (name in TORSO_YAW) this._loadTorso();
  }

  _loadTorso() {
    if (this._torsoLoading || !this.assetsBase) return;
    this._torsoLoading = true;
    const v = "20261211stage";
    Promise.all([
      fetch(`${this.assetsBase}/torso_render.json?v=${v}`).then((r) => r.json()),
      fetch(`${this.assetsBase}/torso_render.bin?v=${v}`).then((r) => r.arrayBuffer()),
    ]).then(([tm, tb]) => {
      this.torso = { pose: tm.torso, meshes: {} };
      for (const mm of tm.meshes) {
        const n3 = mm.vertexCount * 3;
        this.torso.meshes[mm.name] = this._uploadMesh(
          new Float32Array(tb, mm.byteOffset, n3),
          new Float32Array(tb, mm.byteOffset + n3 * 4, n3),
          new Uint32Array(tb, mm.byteOffset + n3 * 8, mm.indexCount)
        );
      }
    }).catch(() => { this.torso = null; });
  }

  resetCamera() {
    const d = this.cameraDefault;
    Object.assign(this.camera, {
      azimuth: d.azimuth,
      elevation: d.elevation,
      scale: d.scale,
      focus: d.focus.slice(),
      offset: d.offset.slice(),
      offsetNarrow: d.offsetNarrow.slice(),
      defaultAzimuth: d.azimuth,
      defaultElevation: d.elevation,
      defaultScale: d.scale,
    });
  }

  getCameraBasis() {
    const az = this.camera.azimuth, el = this.camera.elevation;
    const eye = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const right = norm3(cross3([0, 0, 1], eye));
    const up = cross3(eye, right);

    const cssW = this.width / this.dpr;
    const cssH = this.height / this.dpr;
    const aspect = cssW / Math.max(1, cssH);
    const halfH = this.camera.scale * 0.5;
    const halfW = halfH * aspect;
    const clipScale = [1 / halfW, 1 / halfH];
    const clipOffset = cssW >= 860 ? this.camera.offset : this.camera.offsetNarrow;
    return { focus: this.camera.focus, right, up, eye, clipScale, clipOffset };
  }

  screenToRay(clientX, clientY) {
    const rect = this.cssRect;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
    const cam = this.getCameraBasis();
    const rx = (ndcX - cam.clipOffset[0]) / cam.clipScale[0];
    const ry = (ndcY - cam.clipOffset[1]) / cam.clipScale[1];
    const origin = add3(cam.focus, add3(scale3(cam.right, rx), scale3(cam.up, ry)));
    return { origin, dir: scale3(cam.eye, -1) };
  }

  projectWorld(pt) {
    const cam = this.getCameraBasis();
    const d = sub3(pt, cam.focus);
    const ndcX = dot3(d, cam.right) * cam.clipScale[0] + cam.clipOffset[0];
    const ndcY = dot3(d, cam.up) * cam.clipScale[1] + cam.clipOffset[1];
    const rect = this.cssRect;
    return [(ndcX * 0.5 + 0.5) * rect.width, (0.5 - ndcY * 0.5) * rect.height];
  }

  pickBoardPoint(clientX, clientY, boardMeta) {
    const { origin, dir } = this.screenToRay(clientX, clientY);
    if (Math.abs(dir[2]) < 1e-4) return null;
    const t = (boardMeta.z - origin[2]) / dir[2];
    const wx = origin[0] + dir[0] * t;
    const wy = origin[1] + dir[1] * t;
    const lx = wx - boardMeta.cx;
    const ly = wy - boardMeta.cy;
    let sq = -1;
    if (Math.abs(lx) <= boardMeta.half && Math.abs(ly) <= boardMeta.half) {
      const r = Math.min(7, Math.max(0, Math.floor((lx + boardMeta.half) / boardMeta.sq)));
      const c = Math.min(7, Math.max(0, Math.floor((ly + boardMeta.half) / boardMeta.sq)));
      sq = r * 8 + c;
    }
    return { sq, x: wx, y: wy, z: boardMeta.z };
  }

  pickBoardSquare(clientX, clientY, boardMeta) {
    const pt = this.pickBoardPoint(clientX, clientY, boardMeta);
    return pt ? pt.sq : -1;
  }

  _drawMesh(mesh, origin, rotMat3, color, objectId, kind = 0) {
    const gl = this.gl;
    const u = this.uScene;
    gl.uniform3fv(u.origin, origin);
    gl.uniformMatrix3fv(u.rotation, true, rotMat3);
    gl.uniform3fv(u.color, color);
    gl.uniform1i(u.objectId, objectId);
    gl.uniform1i(u.kind, kind);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
  }

  _drawRobotiq2F85(wrist, gripOpen, baseId, pal) {
    const gm = this.gripperMeshes;
    if (!gm) return;
    const mesh = (k) => this.meshes[gm[k]];
    const xform = (parent, lPos, lRot) => ({
      pos: add3(parent.pos, mulMat3Vec(parent.rot, lPos)),
      rot: mulMat3(parent.rot, lRot),
    });
    const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
    const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const RzM90 = [0, 1, 0, -1, 0, 0, 0, 0, 1];
    const Rz180 = [-1, 0, 0, 0, -1, 0, 0, 0, 1];

    const bm = xform(wrist, [0, 0, 0.007], I3);
    this._drawMesh(mesh("base_mount"), bm.pos, bm.rot, pal.gripperDark, baseId, 0);
    const base = xform(bm, [0, 0, 0.0038], RzM90);
    this._drawMesh(mesh("base"), base.pos, base.rot, pal.gripperDark, baseId + 1, 0);

    const g = clamp(gripOpen, 0, 1);
    const qd = 0.785 * (1 - g);
    const qf = -0.96 * qd;
    const RxD = rotX(qd);
    const RxF = rotX(qf);
    const pj = [0, -0.018, 0.0065];
    const rPj = mulMat3Vec(RxF, pj);
    const folPos = [0.0, 0.055 + pj[1] - rPj[1], 0.0375 + pj[2] - rPj[2]];

    for (const [sign, flip, offId] of [[1, I3, 2], [-1, Rz180, 6]]) {
      const drv = xform(base, [0, 0.0306011 * sign, 0.054904], mulMat3(flip, RxD));
      this._drawMesh(mesh("driver"), drv.pos, drv.rot, pal.gripperMetal, baseId + offId, 0);
      const cpl = xform(drv, [0, 0.0315, -0.0041], I3);
      this._drawMesh(mesh("coupler"), cpl.pos, cpl.rot, pal.gripperDark, baseId + offId + 1, 0);
      const spr = xform(base, [0, 0.0132 * sign, 0.0609], mulMat3(flip, RxD));
      this._drawMesh(mesh("spring_link"), spr.pos, spr.rot, pal.gripperDark, baseId + offId + 2, 0);
      const fol = xform(spr, folPos, RxF);
      this._drawMesh(mesh("follower"), fol.pos, fol.rot, pal.gripperDark, baseId + offId + 2, 0);
      const pad = xform(fol, [0, -0.0189, 0.01352], I3);
      this._drawMesh(mesh("pad"), pad.pos, pad.rot, pal.gripperMetal, baseId + offId + 3, 0);
      this._drawMesh(mesh("silicone_pad"), pad.pos, pad.rot, pal.gripperDark, baseId + offId + 3, 0);
    }
  }

  render(frame, meta) {
    if (!this.fbo) this.resize();
    const gl = this.gl;
    const pal = this.palette;
    const cam = this.getCameraBasis();
    const idx = meta.indices;
    const pose = frame.pose;
    const tPos = this._tmpPos;
    const tRot = this._tmpRot;
    const tRot2 = this._tmpRot2;

    const fillQuatMat3 = (qw, qx, qy, qz, out) => {
      const xx = qx * qx, yy = qy * qy, zz = qz * qz;
      const xy = qx * qy, xz = qx * qz, yz = qy * qz;
      const wx = qw * qx, wy = qw * qy, wz = qw * qz;
      out[0] = 1 - 2 * (yy + zz); out[1] = 2 * (xy - wz);     out[2] = 2 * (xz + wy);
      out[3] = 2 * (xy + wz);     out[4] = 1 - 2 * (xx + zz); out[5] = 2 * (yz - wx);
      out[6] = 2 * (xz - wy);     out[7] = 2 * (yz + wx);     out[8] = 1 - 2 * (xx + yy);
      return out;
    };

    const getBody = (b) => {
      const o = b * 7;
      tPos[0] = pose[o]; tPos[1] = pose[o + 1]; tPos[2] = pose[o + 2];
      fillQuatMat3(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6], tRot);
      return { pos: tPos, rot: tRot };
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.scene);
    gl.viewport(0, 0, this.iw, this.ih);
    gl.clearColor(pal.bg[0], pal.bg[1], pal.bg[2], 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.BLEND);

    gl.useProgram(this.sceneProg);
    const u = this.uScene;
    gl.uniform3fv(u.focus, cam.focus);
    gl.uniform3fv(u.right, cam.right);
    gl.uniform3fv(u.up, cam.up);
    gl.uniform3fv(u.eye, cam.eye);
    gl.uniform2fv(u.clipScale, cam.clipScale);
    gl.uniform2fv(u.clipOffset, cam.clipOffset);
    gl.uniform3fv(u.sqLight, pal.sqLight);
    gl.uniform1i(u.shadeMode, this.fx.shading);
    gl.uniform3fv(u.sqDark, pal.sqDark);
    gl.uniform3fv(u.boardAccent, pal.boardAccent);
    gl.uniform1f(u.selectedSq, this.selectedSq);
    gl.uniform1f(u.lastFromSq, frame.lastMove ? frame.lastMove.from : -1);
    gl.uniform1f(u.lastToSq, frame.lastMove ? frame.lastMove.to : -1);
    gl.uniform1iv(u.legalFlags, this.legalFlags);

    const I3 = this._I3;
    const Rz180 = this._Rz180;
    const bm = meta.board;
    const pBuf = frame.pieces;
    const pCount = frame.pieceCount || 0;
    const pStride = pCount > 0 && pBuf ? Math.round(pBuf.length / pCount) : 12;

    const PIECE_RAD = [0.013, 0.0115, 0.0140, 0.0142, 0.0141, 0.0142, 0.0140];
    const PIECE_H = [0.045, 0.040, 0.054, 0.056, 0.046, 0.064, 0.072];
    let sCount = 0;
    for (let i = 0; i < pCount && sCount < 32; i++) {
      const o = i * pStride;
      const pid = Math.round(pBuf[o + 0]);
      const type = Math.round(pBuf[o + 2]);
      let px = pBuf[o + 4], py = pBuf[o + 5], pz = pBuf[o + 6];
      let qw = 1, qx = 0, qy = 0, qz = 0;
      if (pStride >= 12) {
        qw = pBuf[o + 8]; qx = pBuf[o + 9]; qy = pBuf[o + 10]; qz = pBuf[o + 11];
      }
      const isDragged = this.dragPiece && pid === this.dragPiece.pieceId;
      if (isDragged) {
        px = this.dragPiece.x; py = this.dragPiece.y; pz = this.dragPiece.z;
      }
      const h = PIECE_H[type] || 0.045;
      const rad = PIECE_RAD[type] || 0.015;
      const ux = 2 * (qx * qz + qw * qy);
      const uy = 2 * (qy * qz - qw * qx);
      const uz = 1 - 2 * (qx * qx + qy * qy);
      const mx = px + ux * (h * 0.45);
      const my = py + uy * (h * 0.45);
      const mz = pz + uz * (h * 0.45);
      const elev = Math.max(0.0, mz - bm.z - rad);
      const lx = (mx - bm.cx) - elev * 0.34;
      const ly = (my - bm.cy) + elev * 0.26;
      const horizLen = Math.hypot(ux, uy);
      const halfLen = horizLen * (h * 0.44);
      const dirX = horizLen > 1e-4 ? ux / horizLen : 1.0;
      const dirY = horizLen > 1e-4 ? uy / horizLen : 0.0;
      const sRad = rad * (0.95 + Math.min(0.85, elev * 5.2));
      const baseStrength = pal.isDark ? 0.52 : 0.34;
      const alpha = baseStrength / (1.0 + elev * 10.5);

      const so = sCount * 4;
      this.shadowA[so + 0] = lx;
      this.shadowA[so + 1] = ly;
      this.shadowA[so + 2] = sRad;
      this.shadowA[so + 3] = alpha;
      this.shadowB[so + 0] = dirX;
      this.shadowB[so + 1] = dirY;
      this.shadowB[so + 2] = halfLen;
      this.shadowB[so + 3] = 0.0;
      sCount++;
    }
    if (this.fx.armShadow && idx.left_pad_body != null && idx.right_pad_body != null) {
      const a = idx.left_pad_body * 7, b = idx.right_pad_body * 7;
      const gx = 0.5 * (pose[a] + pose[b]), gy = 0.5 * (pose[a + 1] + pose[b + 1]), gz = 0.5 * (pose[a + 2] + pose[b + 2]);
      const elev = Math.max(0.0, gz - bm.z - 0.01);
      if (elev < 0.30) {
        const so = sCount * 4;
        this.shadowA[so + 0] = (gx - bm.cx) - elev * 0.34;
        this.shadowA[so + 1] = (gy - bm.cy) + elev * 0.26;
        this.shadowA[so + 2] = 0.020 + elev * 0.11;
        this.shadowA[so + 3] = (pal.isDark ? 0.46 : 0.30) / (1.0 + elev * 9.0);
        this.shadowB[so + 0] = 1.0; this.shadowB[so + 1] = 0.0; this.shadowB[so + 2] = 0.004; this.shadowB[so + 3] = 0.0;
        sCount++;
      }
    }
    gl.uniform1i(u.shadowCount, sCount);
    gl.uniform4fv(u.shadowA, this.shadowA);
    gl.uniform4fv(u.shadowB, this.shadowB);

    if (this.standStyle in TORSO_YAW) {
      this._drawTorsoStand(TORSO_YAW[this.standStyle], pal);
    } else {
      for (const part of this.prim.stands[this.standStyle] || this.prim.stands.stepped) {
        this._drawMesh(part.mesh, [0, 0, part.z], I3, pal[part.colorKey], part.inkId, 0);
      }
    }

    this._drawMesh(this.prim.boardSlab, [bm.cx, bm.cy, bm.z - 0.011], I3, pal.boardEdge, 3, 2);
    this._drawMesh(this.prim.boardTrim, [bm.cx, bm.cy, bm.z - 0.025], I3, pal.plinthFill, 4, 0);
    this._drawMesh(this.prim.boardRails, [bm.cx, bm.cy, bm.z], I3, pal.plinthFill, 5, 0);

    for (const pt of this.robotParts) {
      const mesh = this.meshes[pt.meshIdx];
      if (!mesh) continue;
      const b = getBody(pt.bodyId);
      const col =
        pt.tone === 1 ? pal.armPrimary :
        pt.tone === 2 ? pal.gripperDark :
        pt.tone === 3 ? pal.gripperMetal :
        pal.armPrimary;
      this._drawMesh(mesh, b.pos, b.rot, col, pt.inkId, 0);
    }
    if (this.gripperMeshes && idx.wrist_body != null) {
      this._drawRobotiq2F85(getBody(idx.wrist_body), frame.gripOpen ?? 0.5, 60, pal);
    }

    for (let i = 0; i < pCount; i++) {
      const o = i * pStride;
      const id = pBuf[o + 0];
      const color = pBuf[o + 1];
      const type = pBuf[o + 2];
      let px = pBuf[o + 4], py = pBuf[o + 5], pz = pBuf[o + 6];
      let qw = 1, qx = 0, qy = 0, qz = 0;
      if (pStride >= 12) {
        qw = pBuf[o + 8]; qx = pBuf[o + 9]; qy = pBuf[o + 10]; qz = pBuf[o + 11];
      }
      const mesh = this.pieceMeshes[type];
      if (!mesh) continue;

      const pid = Math.round(id);
      const isDragged = this.dragPiece && pid === this.dragPiece.pieceId;
      if (isDragged) {
        px = this.dragPiece.x;
        py = this.dragPiece.y;
        pz = this.dragPiece.z;
      }

      let col = color > 0 ? pal.pieceWhite : pal.pieceBlack;
      if (isDragged || (this.hoverPieceId != null && pid === this.hoverPieceId)) {
        col = pal.pieceHover;
      }
      fillQuatMat3(qw, qx, qy, qz, tRot);
      let rot = tRot;
      if (type === 2 && color > 0) {
        tRot2[0] = -tRot[0]; tRot2[1] = -tRot[1]; tRot2[2] = tRot[2];
        tRot2[3] = -tRot[3]; tRot2[4] = -tRot[4]; tRot2[5] = tRot[5];
        tRot2[6] = -tRot[6]; tRot2[7] = -tRot[7]; tRot2[8] = tRot[8];
        rot = tRot2;
      }
      tPos[0] = px; tPos[1] = py; tPos[2] = pz;
      this._drawMesh(mesh, tPos, rot, col, 100 + id, 3);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.ink);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.inkProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.paintTex);
    gl.uniform1i(this.uInk.paints, 0);
    gl.uniform2f(this.uInk.cssPixel, this.dpr / this.width, this.dpr / this.height);
    gl.uniform3fv(this.uInk.bgColor, pal.bg);
    gl.uniform3fv(this.uInk.inkStrong, pal.inkStrong);
    gl.uniform3fv(this.uInk.inkSoft, pal.inkSoft);
    gl.uniform1i(this.uInk.lineWeights, this.fx.lineWeights ? 1 : 0);
    gl.uniform1i(this.uInk.groupLines, this.fx.groupLines ? 1 : 0);
    gl.uniform1f(this.uInk.hoverId, this.fx.hover && this.hoverPieceId != null ? 100 + this.hoverPieceId : -1);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.aaProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.inkTex);
    gl.uniform1i(this.uAA.drawing, 0);
    gl.uniform2f(this.uAA.cssPixel, this.dpr / this.width, this.dpr / this.height);
    gl.uniform2f(this.uAA.srcTexel, 1 / this.iw, 1 / this.ih);
    gl.uniform1f(this.uAA.ratio, this.iw / this.width);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _readSmall(fb, w, h) {
    const gl = this.gl;
    const raw = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    const out = new Uint8ClampedArray(w * h * 4);
    const row = w * 4;
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return out;
  }

  _smallTarget(w, h) {
    const gl = this.gl;
    const tex = this._createTex(w, h);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, free: () => { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); } };
  }

  captureSilhouetteGrid(cols, rows) {
    const gl = this.gl;
    if (!this.fbo) return new Uint8Array(cols * rows);
    const t = this._smallTarget(cols, rows);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.fbo.scene);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb);
    gl.blitFramebuffer(0, 0, this.iw, this.ih, 0, 0, cols, rows, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    const px = this._readSmall(t.fb, cols, rows);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    t.free();

    const grid = new Uint8Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const id = px[(gy * cols + gx) * 4 + 3];
        if (id === 0) continue;
        const idR = px[(gy * cols + Math.min(cols - 1, gx + 1)) * 4 + 3];
        const idD = px[(Math.min(rows - 1, gy + 1) * cols + gx) * 4 + 3];
        grid[gy * cols + gx] = idR !== id || idD !== id ? 2 : 1;
      }
    }
    return grid;
  }

  captureSceneSmall(w, h) {
    const gl = this.gl;
    if (!this.fbo || !this.fbo.ink) return null;
    const t = this._smallTarget(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.aaProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.inkTex);
    gl.uniform1i(this.uAA.drawing, 0);
    gl.uniform2f(this.uAA.cssPixel, 1 / w, 1 / h);
    gl.uniform2f(this.uAA.srcTexel, 1 / this.iw, 1 / this.ih);
    gl.uniform1f(this.uAA.ratio, Math.max(1.02, this.iw / w));
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const data = this._readSmall(t.fb, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    t.free();
    return { width: w, height: h, data };
  }
}
