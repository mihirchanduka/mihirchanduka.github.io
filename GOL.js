/**
@author ertdfgcvb
@title  Recursive Life
@desc   A compact, self-renewing Game of Life study.

*/

const reducedMotion = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
).matches;

export const settings = {
  fps: reducedMotion ? 1 : 18,
  once: reducedMotion,
};

const KONAMI_CODE = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
  "b",
  "a",
];
const EASTER_EGG_MOVE_MS = 1800;
const EASTER_EGG_HOLD_MS = 2200;

const GLYPHS = {
  " ": ["000", "000", "000", "000", "000"],
  A: ["010", "101", "111", "101", "101"],
  B: ["110", "101", "110", "101", "110"],
  C: ["111", "100", "100", "100", "111"],
  D: ["110", "101", "101", "101", "110"],
  E: ["111", "100", "110", "100", "111"],
  F: ["111", "100", "110", "100", "100"],
  G: ["111", "100", "101", "101", "111"],
  H: ["101", "101", "111", "101", "101"],
  I: ["111", "010", "010", "010", "111"],
  J: ["001", "001", "001", "101", "111"],
  K: ["101", "101", "110", "101", "101"],
  L: ["100", "100", "100", "100", "111"],
  M: ["101", "111", "111", "101", "101"],
  N: ["101", "111", "111", "111", "101"],
  O: ["111", "101", "101", "101", "111"],
  P: ["111", "101", "111", "100", "100"],
  Q: ["111", "101", "101", "111", "001"],
  R: ["111", "101", "111", "110", "101"],
  S: ["111", "100", "111", "001", "111"],
  T: ["111", "010", "010", "010", "010"],
  U: ["101", "101", "101", "101", "111"],
  V: ["101", "101", "101", "101", "010"],
  W: ["101", "101", "111", "111", "101"],
  X: ["101", "101", "010", "101", "101"],
  Y: ["101", "101", "010", "010", "010"],
  Z: ["111", "001", "010", "100", "111"],
};

const easterEgg = {
  active: false,
  pending: false,
  keyIndex: 0,
  listenerAttached: false,
  startTime: 0,
  sizeKey: "",
  particles: [],
};

// The reference animation lives in a small island rather than filling the
// whole hero. Dead edges keep that island visually contained.
function set(val, x, y, w, h, buf) {
  if (x < 0 || x >= w || y < 0 || y >= h) return;
  buf[y * w + x] = val;
}

function get(x, y, w, h, buf) {
  if (x < 0 || x >= w || y < 0 || y >= h) return 0;
  return buf[y * w + x];
}

let cols, rows;
const data = [];
let activeGrid = null;
const BLOCK_CHARS = [" ", "▄", "▀", "█"];
const STAGNANT_FRAME_LIMIT = 24;
const recentHashes = new Uint32Array(4);
let hashIdx = 0;
let stagnantFrames = 0;
const NEIGHBOR_OFFSETS = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

function resetStagnation() {
  recentHashes.fill(0);
  hashIdx = 0;
  stagnantFrames = 0;
}

function injectNeighborPixel(buf, w, h, aliveCount) {
  let target = Math.floor(Math.random() * aliveCount);
  let lx = -1;
  let ly = -1;
  for (let y = 0; y < h && lx === -1; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (buf[row + x]) {
        if (target-- === 0) {
          lx = x;
          ly = y;
          break;
        }
      }
    }
  }
  if (lx === -1) return;

  const start = randInt(0, 7);
  for (let k = 0; k < 8; k++) {
    const [dx, dy] = NEIGHBOR_OFFSETS[(start + k) & 7];
    const nx = lx + dx;
    const ny = ly + dy;
    if (nx >= 0 && nx < w && ny >= 0 && ny < h && buf[ny * w + nx] === 0) {
      buf[ny * w + nx] = 1;
      return;
    }
  }
}

const LIFE_SEEDS = {
  acorn: [
    [1, 0], [3, 1], [0, 2], [1, 2], [4, 2], [5, 2], [6, 2],
  ],
  pentomino: [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]],
  diehard: [
    [6, 0], [0, 1], [1, 1], [1, 2], [5, 2], [6, 2], [7, 2],
  ],
  glider: [
    [1, 0], [2, 1], [0, 2], [1, 2], [2, 2],
  ],
};
const SEED_LIST = Object.values(LIFE_SEEDS);

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function transformPattern(pattern) {
  const rot = randInt(0, 3);
  const flip = Math.random() < 0.5;
  return pattern.map(([dx, dy]) => {
    let x = flip ? -dx : dx;
    let y = dy;
    for (let r = 0; r < rot; r++) {
      const nx = -y;
      const ny = x;
      x = nx;
      y = ny;
    }
    return [x, y];
  });
}

function placePattern(buf, pattern, originX, originY, w, h) {
  for (const [px, py] of pattern) {
    set(1, originX + px, originY + py, w, h, buf);
  }
}

function placeRandomSeed(buf, cx, cy, w, h) {
  const pattern = transformPattern(
    SEED_LIST[Math.floor(Math.random() * SEED_LIST.length)],
  );
  const x = Math.max(4, Math.min(w - 5, cx));
  const y = Math.max(4, Math.min(h - 5, cy));
  placePattern(buf, pattern, x, y, w, h);
}

function seedComposition(buf, w, h) {
  buf.fill(0);
  const centerX = Math.floor(w * 0.56) + randInt(-5, 5);
  const centerY = Math.floor(h * 0.46) + randInt(-5, 5);
  const rx = Math.max(10, Math.floor(w * 0.14));
  const ry = Math.max(10, Math.floor(h * 0.18));
  const baseAngle = Math.random() * Math.PI * 2;

  // Place 6 randomly chosen and oriented seeds around the island center
  // with slight angular/radial jitter so they stay balanced and lively.
  for (let i = 0; i < 6; i++) {
    const angle = baseAngle + (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
    const radiusScale = 0.75 + Math.random() * 0.5;
    const x = centerX + Math.round(Math.cos(angle) * rx * radiusScale);
    const y = centerY + Math.round(Math.sin(angle) * ry * radiusScale);
    placeRandomSeed(buf, x, y, w, h);
  }
}

function attachKonamiListener() {
  if (easterEgg.listenerAttached || typeof window === "undefined") return;

  window.addEventListener("keydown", (event) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === KONAMI_CODE[easterEgg.keyIndex]) {
      easterEgg.keyIndex++;
      if (easterEgg.keyIndex === KONAMI_CODE.length) {
        easterEgg.pending = true;
        easterEgg.keyIndex = 0;
      }
      return;
    }
    easterEgg.keyIndex = key === KONAMI_CODE[0] ? 1 : 0;
  });

  easterEgg.listenerAttached = true;
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
}

function collectAliveCells(buf, w, h) {
  const points = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (buf[y * w + x]) points.push({ x, y });
    }
  }
  return points;
}

function getLineWidth(text, spacing, spaceWidth) {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i].toUpperCase();
    const glyph = GLYPHS[ch] || GLYPHS[" "];
    width += ch === " " ? spaceWidth : glyph[0].length;
    if (i < text.length - 1) width += spacing;
  }
  return width;
}

function writeTextTargets(text, w, yOffset, spacing, spaceWidth) {
  const targets = [];
  const lineWidth = getLineWidth(text, spacing, spaceWidth);
  let cursorX = Math.max(0, Math.floor((w - lineWidth) / 2));

  for (const ch of text.toUpperCase()) {
    const glyph = GLYPHS[ch] || GLYPHS[" "];
    if (ch === " ") {
      cursorX += spaceWidth + spacing;
      continue;
    }

    for (let gy = 0; gy < glyph.length; gy++) {
      for (let gx = 0; gx < glyph[gy].length; gx++) {
        if (glyph[gy][gx] === "1") {
          targets.push({ x: cursorX + gx, y: yOffset + gy });
        }
      }
    }
    cursorX += glyph[0].length + spacing;
  }

  return targets;
}

function buildTextTargets(w, h) {
  let lines = ["TOUCH GRASS"];
  let spacing = 1;
  let spaceWidth = 2;

  let maxWidth = getLineWidth(lines[0], spacing, spaceWidth);
  if (maxWidth > w - 2) {
    lines = ["TOUCH", "GRASS"];
    spacing = 0;
    spaceWidth = 1;
    maxWidth = Math.max(
      getLineWidth(lines[0], spacing, spaceWidth),
      getLineWidth(lines[1], spacing, spaceWidth),
    );
  }

  const lineHeight = 5;
  const lineGap = lines.length > 1 ? 2 : 0;
  const totalHeight = lineHeight * lines.length + lineGap;
  const startY = Math.max(0, Math.floor((h - totalHeight) / 2));

  const targets = [];
  for (let i = 0; i < lines.length; i++) {
    const y = startY + i * (lineHeight + lineGap);
    const lineTargets = writeTextTargets(lines[i], w, y, spacing, spaceWidth);
    for (const point of lineTargets) {
      if (point.x >= 0 && point.x < w && point.y >= 0 && point.y < h) {
        targets.push(point);
      }
    }
  }

  if (maxWidth <= 0 || targets.length === 0) {
    return [{ x: Math.floor(w / 2), y: Math.floor(h / 2) }];
  }
  return targets;
}

function prepareEasterEgg(prev, context, w, h) {
  const targets = buildTextTargets(w, h);
  const alive = collectAliveCells(prev, w, h);
  const particles =
    alive.length > 0 ? alive : [{ x: Math.floor(w / 2), y: Math.floor(h / 2) }];

  shuffle(particles);
  shuffle(targets);

  const MAX_PARTICLES = 4000;
  const capped = particles.slice(0, MAX_PARTICLES);
  easterEgg.particles = capped.map((source, i) => ({
    source,
    target: targets[i % targets.length],
  }));
  easterEgg.startTime = context.time;
  easterEgg.sizeKey = `${w}x${h}`;
  easterEgg.active = true;
}

function stampBrush(buf, cx, cy, radius, w, h, chance = 0.5) {
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      if (Math.random() < chance) {
        set(1, x, y, w, h, buf);
      }
    }
  }
}

export function pre(context, cursor, buffer) {
  attachKonamiListener();

  // Init or Resize
  if (cols != context.cols || rows != context.rows) {
    cols = context.cols;
    rows = context.rows;
    const len = context.cols * context.rows * 2;

    data[0] = new Uint8Array(len);
    data[1] = new Uint8Array(len);

    seedComposition(data[0], context.cols, context.rows * 2);
    data[1].set(data[0]);
    resetStagnation();
  }

  const prev = data[context.frame % 2];
  const curr = data[(context.frame + 1) % 2];
  const w = cols;
  const h = rows * 2;

  if (easterEgg.pending) {
    easterEgg.pending = false;
    prepareEasterEgg(prev, context, w, h);
  }

  if (easterEgg.active) {
    const sizeKey = `${w}x${h}`;
    if (sizeKey !== easterEgg.sizeKey) {
      prepareEasterEgg(prev, context, w, h);
    }

    const elapsed = context.time - easterEgg.startTime;
    const totalDuration = EASTER_EGG_MOVE_MS + EASTER_EGG_HOLD_MS;
    if (elapsed >= totalDuration) {
      easterEgg.active = false;
      prev.set(curr);
      resetStagnation();
    } else {
      curr.fill(0);
      const t = Math.min(1, elapsed / EASTER_EGG_MOVE_MS);
      const ease = 1 - Math.pow(1 - t, 3);

      for (const particle of easterEgg.particles) {
        const x = Math.round(
          particle.source.x + (particle.target.x - particle.source.x) * ease,
        );
        const y = Math.round(
          particle.source.y + (particle.target.y - particle.source.y) * ease,
        );
        set(1, x, y, w, h, curr);
      }

      activeGrid = curr;
      return;
    }
  }

  // Begin another generation before the pattern disperses across the hero.
  // The overlap makes the loop feel reproductive rather than like a hard cut.
  if (context.frame > 0 && context.frame % 260 === 0) {
    const originX = Math.floor(w * 0.58) + randInt(-10, 10);
    const originY = Math.floor(h * 0.48) + randInt(-10, 10);
    placeRandomSeed(prev, originX, originY, w, h);
    placeRandomSeed(prev, originX + randInt(6, 12), originY + randInt(-4, 6), w, h);
  }

  // --- MOUSE INTERACTION ---
  // Hover creates a subtle trail, click-drag creates a stronger burst.
  const cx = Math.floor(cursor.x);
  const cy = Math.floor(cursor.y * 2);
  const px = Math.floor(cursor.p.x);
  const py = Math.floor(cursor.p.y * 2);

  const moved = cx !== px || cy !== py;
  if (moved) {
    const dx = cx - px;
    const dy = cy - py;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);

    for (let i = 0; i <= steps; i++) {
      const tStep = i / steps;
      const mx = Math.floor(px + dx * tStep);
      const my = Math.floor(py + dy * tStep);
      stampBrush(prev, mx, my, 1, w, h, 0.3);
    }
  }

  if (cursor.pressed) {
    stampBrush(prev, cx, cy, 3, w, h, 0.7);
  }
  if (moved || cursor.pressed) {
    resetStagnation();
  }

  // --- SIMULATION LOOP ---
  let aliveCount = 0;
  let hash = 2166136261;

  // Fast direct-indexing pass for interior cells (avoids 9 bounds-checked calls/cell)
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const neighbors =
        prev[idx - w - 1] + prev[idx - w] + prev[idx - w + 1] +
        prev[idx - 1]                     + prev[idx + 1] +
        prev[idx + w - 1] + prev[idx + w] + prev[idx + w + 1];
      const next = prev[idx]
        ? neighbors === 2 || neighbors === 3 ? 1 : 0
        : neighbors === 3 ? 1 : 0;
      curr[idx] = next;
      if (next) {
        aliveCount++;
        hash = Math.imul(hash ^ idx, 16777619);
      }
    }
  }

  // Exact dead-edge boundary pass for the 1-cell border ring
  for (let x = 0; x < w; x++) {
    for (const y of h > 1 ? [0, h - 1] : [0]) {
      const neighbors =
        get(x - 1, y - 1, w, h, prev) +
        get(x, y - 1, w, h, prev) +
        get(x + 1, y - 1, w, h, prev) +
        get(x - 1, y, w, h, prev) +
        get(x + 1, y, w, h, prev) +
        get(x - 1, y + 1, w, h, prev) +
        get(x, y + 1, w, h, prev) +
        get(x + 1, y + 1, w, h, prev);
      const idx = y * w + x;
      const next = prev[idx]
        ? neighbors === 2 || neighbors === 3 ? 1 : 0
        : neighbors === 3 ? 1 : 0;
      curr[idx] = next;
      if (next) {
        aliveCount++;
        hash = Math.imul(hash ^ idx, 16777619);
      }
    }
  }
  for (let y = 1; y < h - 1; y++) {
    for (const x of w > 1 ? [0, w - 1] : [0]) {
      const neighbors =
        get(x - 1, y - 1, w, h, prev) +
        get(x, y - 1, w, h, prev) +
        get(x + 1, y - 1, w, h, prev) +
        get(x - 1, y, w, h, prev) +
        get(x + 1, y, w, h, prev) +
        get(x - 1, y + 1, w, h, prev) +
        get(x, y + 1, w, h, prev) +
        get(x + 1, y + 1, w, h, prev);
      const idx = y * w + x;
      const next = prev[idx]
        ? neighbors === 2 || neighbors === 3 ? 1 : 0
        : neighbors === 3 ? 1 : 0;
      curr[idx] = next;
      if (next) {
        aliveCount++;
        hash = Math.imul(hash ^ idx, 16777619);
      }
    }
  }

  // Gently nudge stagnant states (still lifes, short oscillators, or empty)
  hash >>>= 0;
  const isRepeating =
    hash === recentHashes[0] ||
    hash === recentHashes[1] ||
    hash === recentHashes[2] ||
    hash === recentHashes[3];
  recentHashes[hashIdx] = hash;
  hashIdx = (hashIdx + 1) & 3;

  if (isRepeating) {
    stagnantFrames++;
    if (stagnantFrames >= STAGNANT_FRAME_LIMIT) {
      if (aliveCount === 0) {
        placeRandomSeed(
          curr,
          Math.floor(w * 0.56) + randInt(-6, 6),
          Math.floor(h * 0.46) + randInt(-6, 6),
          w,
          h,
        );
      } else {
        injectNeighborPixel(curr, w, h, aliveCount);
      }
      resetStagnation();
    }
  } else {
    stagnantFrames = 0;
  }

  activeGrid = curr;
}

export function main(coord) {
  const idx = coord.x + coord.y * 2 * cols;
  return BLOCK_CHARS[(activeGrid[idx] << 1) | activeGrid[idx + cols]];
}
