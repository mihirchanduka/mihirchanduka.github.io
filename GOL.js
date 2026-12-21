/**
 * Conway's Game of Life canvas field, adapted from https://pi.dev/roam
 * and tuned to the site's monochrome theme variables and container layout.
 */

const PATTERNS = {
  glider: [".O.", "..O", "OOO"],
  lwss: [".O..O", "O....", "O...O", "OOOO."],
  mwss: ["...O..", ".O...O", "O.....", "O....O", "OOOOO."],
  rPentomino: [".OO", "OO.", ".O."],
  piHeptomino: ["OOO", "O.O", "O.O"],
  bHeptomino: ["O.OO", "OOO.", ".O.."],
  acorn: [".O.....", "...O...", "OO..OOO"],
  thunderbird: ["OOO", "...", ".O.", ".O.", ".O."],
};

const SEED_PATTERNS = [
  "rPentomino",
  "piHeptomino",
  "bHeptomino",
  "acorn",
  "thunderbird",
];

const CLICK_PATTERNS = ["piHeptomino", "rPentomino", "glider", "bHeptomino"];

const CELL_SIZE = 10;
const STEPS_PER_SEC = 8;
const BIRTH_FADE = 1;
const PREWARM_STEPS = 300;
const PREWARM_PER_FRAME = 30;
const ASH_WINDOW = 10;
const ASH_LIMIT = 8;
const USER_LIFE = { full: 7, fade: 4 };
const EDGE_FADE_CELLS = 3;
const SECTOR_SIZE = 14;
const SPAWN_WEIGHT = 0.045;
const SPAWN_CHANCE = 0.06;
const SPAWN_EVERY_GENS = 14;
const BRUSH = { radius: 2.4, spacing: 3, density: 0.4 };
const DRAG_THRESHOLD = 4;
const HOVER = { radius: 2, rate: 30, burst: 10 };
const HOVER_RESET_MS = 700;
const ALPHA_BUCKETS = 32;
const SEED = 790622;

const SHADE_COUNT = 4;

const ASH_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  ASH_LUT[i] = ashFade(i);
}

function smoothstep(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function ashFade(d) {
  return 1 - smoothstep(Math.min(1, d / ASH_LIMIT));
}

function userLifeAlpha(age) {
  return 1 - smoothstep((age - USER_LIFE.full) / USER_LIFE.fade);
}

function patternSize(name) {
  const rows = PATTERNS[name];
  return { w: rows[0].length, h: rows.length };
}

function hash2(a, b) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 1831565813) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class LifeField {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.generation = 0;
    this.newbornMade = 0;
    const len = cols * rows;

    this.cells = new Uint8Array(len);
    this.prev = new Uint8Array(len);
    this.next = new Uint8Array(len);
    this.shade = new Uint8Array(len);
    this.history = new Uint16Array(len);
    this.ash = new Uint8Array(len);
    this.made = new Float32Array(len);
    this.rowPop = new Int32Array(rows);
    this.nextPop = new Int32Array(rows);
    this.quietFor = new Uint16Array(rows);
    this.colSum = new Uint8Array(cols + 2);
  }

  resizeRows(nextRows) {
    if (nextRows === this.rows) return;
    const len = this.cols * nextRows;
    const copy = (arr) => {
      const out = new arr.constructor(len);
      out.set(arr.subarray(0, Math.min(arr.length, len)));
      return out;
    };

    this.cells = copy(this.cells);
    this.prev = copy(this.prev);
    this.next = new Uint8Array(len);
    this.shade = copy(this.shade);
    this.history = copy(this.history);
    this.ash = copy(this.ash);
    this.made = copy(this.made);
    this.rows = nextRows;
    this.rowPop = new Int32Array(nextRows);
    this.nextPop = new Int32Array(nextRows);
    this.quietFor = new Uint16Array(nextRows);
    this.countRows();
  }

  countRows() {
    const { cols, rows, cells, rowPop } = this;
    for (let y = 0; y < rows; y++) {
      let pop = 0;
      const start = y * cols;
      for (let x = start; x < start + cols; x++) {
        pop += cells[x];
      }
      rowPop[y] = pop;
    }
  }

  isEdge(x, y) {
    return x < 0 || y < 0 || x >= this.cols || y >= this.rows;
  }

  set(x, y, shade, madeTime = 0) {
    if (this.isEdge(x, y)) return false;
    const idx = y * this.cols + x;
    if (this.cells[idx]) return false;

    this.cells[idx] = 1;
    this.shade[idx] = shade;
    this.made[idx] = madeTime;
    this.history[idx] |= 1;
    this.ash[idx] = 0;
    this.rowPop[y]++;
    return true;
  }

  stamp(name, originX, originY, shade, orientation = 0, madeTime = 0) {
    const pattern = PATTERNS[name];
    const h = pattern.length;
    const w = pattern[0].length;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        if (pattern[py][px] !== "O") continue;
        let dx = orientation & 1 ? w - 1 - px : px;
        let dy = orientation & 2 ? h - 1 - py : py;
        if (orientation & 4) {
          [dx, dy] = [dy, dx];
        }
        this.set(originX + dx, originY + dy, shade, madeTime);
      }
    }
  }

  isClear(x, y, w, h, pad) {
    for (let gy = y - pad; gy < y + h + pad; gy++) {
      for (let gx = x - pad; gx < x + w + pad; gx++) {
        if (this.isEdge(gx, gy)) return false;
        if (this.cells[gy * this.cols + gx]) return false;
      }
    }
    return true;
  }

  parentShade(x, y) {
    const { cols, rows, cells, shade, made } = this;
    let a = -1;
    let b = -1;
    let c = -1;
    let userCount = 0;
    let latestMade = 0;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= cols) continue;
        const idx = ny * cols + nx;
        if (!cells[idx]) continue;

        const s = shade[idx];
        if (a < 0) a = s;
        else if (b < 0) b = s;
        else c = s;

        if (made[idx]) {
          userCount++;
          if (made[idx] > latestMade) latestMade = made[idx];
        }
      }
    }

    this.newbornMade = userCount >= 2 ? latestMade : 0;
    if (a === b || a === c) return a;
    if (b === c) return b;
    return 6 - a - b - c;
  }

  step(nowSec = 0) {
    const {
      cols,
      rows,
      cells,
      next,
      shade,
      made,
      history,
      ash,
      rowPop,
      quietFor,
      colSum,
    } = this;
    const nextPop = this.nextPop;

    for (let y = 0; y < rows; y++) {
      const rowOffset = y * cols;
      const isQuiet =
        !rowPop[y] &&
        (y === 0 || !rowPop[y - 1]) &&
        (y === rows - 1 || !rowPop[y + 1]);

      if (isQuiet) {
        nextPop[y] = 0;
        if (quietFor[y] > 40) continue;
        quietFor[y]++;
        next.fill(0, rowOffset, rowOffset + cols);
        for (let idx = rowOffset; idx < rowOffset + cols; idx++) {
          if (history[idx]) history[idx] <<= 1;
        }
        continue;
      }

      quietFor[y] = 0;
      let pop = 0;
      const prevRow = y > 0 ? rowOffset - cols : -1;
      const nextRow = y < rows - 1 ? rowOffset + cols : -1;

      for (let x = 0; x < cols; x++) {
        colSum[x + 1] =
          cells[rowOffset + x] +
          (prevRow >= 0 ? cells[prevRow + x] : 0) +
          (nextRow >= 0 ? cells[nextRow + x] : 0);
      }

      for (let x = 0; x < cols; x++) {
        const idx = rowOffset + x;
        const alive = cells[idx];
        const neighbors = colSum[x] + colSum[x + 1] + colSum[x + 2] - alive;
        let nextAlive = neighbors === 3 || (neighbors === 2 && alive === 1) ? 1 : 0;

        if (!nextAlive && !alive) {
          if (history[idx]) history[idx] <<= 1;
          next[idx] = 0;
          continue;
        }

        if (nextAlive && !alive) {
          shade[idx] = this.parentShade(x, y);
          made[idx] = this.newbornMade;
        }

        if (made[idx]) {
          const age = nowSec - made[idx];
          const life = userLifeAlpha(age);
          if (
            nextAlive &&
            age > USER_LIFE.full &&
            hash2(idx, this.generation) < 0.4 * Math.sqrt(1 - life) + (life <= 0 ? 1 : 0)
          ) {
            nextAlive = 0;
          }
        }

        const hist = ((history[idx] << 1) | nextAlive) & 0xffff;
        history[idx] = hist;
        const repeating =
          ((hist ^ (hist >> 3)) & ((1 << (ASH_WINDOW - 3)) - 1)) === 0 ||
          ((hist ^ (hist >> 4)) & ((1 << (ASH_WINDOW - 4)) - 1)) === 0;

        ash[idx] = repeating ? Math.min(255, ash[idx] + 1) : 0;
        if (nextAlive && ash[idx] >= ASH_LIMIT) {
          nextAlive = 0;
        }

        next[idx] = nextAlive;
        pop += nextAlive;
      }

      nextPop[y] = pop;
    }

    this.nextPop = rowPop;
    this.rowPop = nextPop;

    const oldPrev = this.prev;
    this.prev = this.cells;
    this.cells = this.next;
    this.next = oldPrev;
    this.generation++;
  }

  expire(nowSec) {
    const { cells, prev, made, rowPop, cols } = this;
    let remaining = 0;
    for (let i = 0; i < cells.length; i++) {
      if (!made[i] || !cells[i]) continue;
      if (userLifeAlpha(nowSec - made[i]) > 0) {
        remaining++;
      } else {
        cells[i] = 0;
        prev[i] = 0;
        made[i] = 0;
        rowPop[Math.floor(i / cols)]--;
      }
    }
    return remaining;
  }
}

export function initGOL(container) {
  if (!container) return { destroy() {} };

  let canvas = container.querySelector("canvas");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.className = "gol-canvas";
    canvas.setAttribute("aria-hidden", "true");
    container.appendChild(canvas);
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return { destroy() {} };

  const reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  let rng = createRng(SEED);
  let field = null;
  let edgeFade = new Float32Array(0);
  let pixelSize = 1;
  let cellCss = CELL_SIZE;
  let prewarmLeft = 0;
  let shadeCursor = 0;
  let rafId = 0;
  let lastTime = 0;
  let phase = 0;
  let needsRender = true;
  let fgColor = "#111111";

  const buckets = Array.from(
    { length: ALPHA_BUCKETS },
    () => new Int32Array(64),
  );
  const bucketCounts = new Int32Array(ALPHA_BUCKETS);

  function readThemeColor() {
    const sample =
      document.querySelector(".content-row p, .content-row h1") || container;
    const nextColor =
      getComputedStyle(sample).color ||
      getComputedStyle(container).color ||
      getComputedStyle(document.documentElement)
        .getPropertyValue("--foreground")
        .trim() ||
      "#111111";
    if (nextColor !== fgColor) {
      fgColor = nextColor;
      needsRender = true;
    }
  }

  function nextShade() {
    const value = (shadeCursor + (rng() < 0.3 ? 1 : 0)) % SHADE_COUNT;
    shadeCursor = value + 1;
    return value;
  }

  function buildEdgeFade(cols, rows) {
    edgeFade = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) {
      const distY = Math.min(y + 1, rows - y);
      for (let x = 0; x < cols; x++) {
        const distX = Math.min(x + 1, cols - x);
        const dist = Math.min(distX, distY);
        edgeFade[y * cols + x] = smoothstep(dist / EDGE_FADE_CELLS);
      }
    }
  }

  function findOpenSpot(x0, y0, x1, y1, w, h) {
    const maxW = Math.max(1, x1 - x0 - w);
    const maxH = Math.max(1, y1 - y0 - h);
    for (let attempt = 0; attempt < 30; attempt++) {
      const sx = x0 + Math.floor(rng() * maxW);
      const sy = y0 + Math.floor(rng() * maxH);
      if (field.isClear(sx, sy, w, h, 2)) {
        return { x: sx, y: sy };
      }
    }
    return null;
  }

  function spawnSparse(chance) {
    if (!field) return;
    const { cols, rows } = field;
    const sectorCols = Math.ceil(cols / SECTOR_SIZE);
    const sectorRows = Math.ceil(rows / SECTOR_SIZE);
    const counts = new Uint16Array(sectorCols * sectorRows);

    for (let y = 0; y < rows; y++) {
      if (!field.rowPop[y]) continue;
      const sy = Math.floor(y / SECTOR_SIZE) * sectorCols;
      const rowOffset = y * cols;
      for (let x = 0; x < cols; x++) {
        if (field.cells[rowOffset + x]) {
          counts[sy + Math.floor(x / SECTOR_SIZE)]++;
        }
      }
    }

    for (let sy = 0; sy < sectorRows; sy++) {
      const y0 = sy * SECTOR_SIZE;
      const y1 = Math.min(rows, y0 + SECTOR_SIZE);
      for (let sx = 0; sx < sectorCols; sx++) {
        const x0 = sx * SECTOR_SIZE;
        const x1 = Math.min(cols, x0 + SECTOR_SIZE);
        const area = (x1 - x0) * (y1 - y0);
        const target = area * SPAWN_WEIGHT;
        if (target < 3) continue;
        if (counts[sy * sectorCols + sx] > target * 0.5 || rng() > chance) {
          continue;
        }

        if (rng() < 0.85) {
          const name = SEED_PATTERNS[Math.floor(rng() * SEED_PATTERNS.length)];
          const orient = Math.floor(rng() * 8);
          const { w, h } = patternSize(name);
          const spot = findOpenSpot(
            x0,
            y0,
            x1,
            y1,
            orient & 4 ? h : w,
            orient & 4 ? w : h,
          );
          if (spot) {
            field.stamp(name, spot.x, spot.y, nextShade(), orient);
          }
        } else {
          const spot = findOpenSpot(x0, y0, x1, y1, 5, 5);
          if (!spot) continue;
          const shade = nextShade();
          for (let dy = 0; dy < 5; dy++) {
            for (let dx = 0; dx < 5; dx++) {
              if (rng() < 0.4) {
                field.set(spot.x + dx, spot.y + dy, shade);
              }
            }
          }
        }
      }
    }
  }

  function resize() {
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextPixelSize = Math.max(1, Math.round(CELL_SIZE * dpr));
    const nextCellCss = nextPixelSize / dpr;
    const cols = Math.max(1, Math.floor(rect.width / nextCellCss));
    const rows = Math.max(1, Math.floor(rect.height / nextCellCss));

    if (!field || field.cols !== cols || nextPixelSize !== pixelSize) {
      field = new LifeField(cols, rows);
      rng = createRng(SEED);
      prewarmLeft = PREWARM_STEPS;
      phase = 0;
      buildEdgeFade(cols, rows);
      spawnSparse(1);
    } else if (field.rows !== rows) {
      field.resizeRows(rows);
      buildEdgeFade(cols, rows);
    }

    pixelSize = nextPixelSize;
    cellCss = nextCellCss;

    const widthPx = cols * pixelSize;
    const heightPx = rows * pixelSize;
    if (canvas.width !== widthPx || canvas.height !== heightPx) {
      canvas.width = widthPx;
      canvas.height = heightPx;
      canvas.style.width = `${widthPx / dpr}px`;
      canvas.style.height = `${heightPx / dpr}px`;
    }

    needsRender = true;
    schedule();
  }

  function pushCell(idx, alpha) {
    const bucket = Math.round(alpha * edgeFade[idx] * (ALPHA_BUCKETS - 1));
    if (bucket <= 0) return;

    let list = buckets[bucket];
    const count = bucketCounts[bucket];
    if (count === list.length) {
      const grown = new Int32Array(count * 2);
      grown.set(list);
      buckets[bucket] = list = grown;
    }
    list[count] = idx;
    bucketCounts[bucket] = count + 1;
  }

  function render(blend) {
    if (!field || !canvas.width || !canvas.height) return;

    const { cols, rows, cells, prev, ash, made } = field;
    const birthAlpha = smoothstep(blend / BIRTH_FADE);
    const deathAlpha = 1 - birthAlpha;
    const nowSec = performance.now() / 1000;

    bucketCounts.fill(0);

    for (let y = 0; y < rows; y++) {
      if (
        !field.rowPop[y] &&
        (y === 0 || !field.rowPop[y - 1]) &&
        (y === rows - 1 || !field.rowPop[y + 1])
      ) {
        let hasPrev = false;
        const start = y * cols;
        for (let idx = start; idx < start + cols; idx++) {
          if (prev[idx]) {
            hasPrev = true;
            break;
          }
        }
        if (!hasPrev) continue;
      }

      const start = y * cols;
      for (let idx = start; idx < start + cols; idx++) {
        const alive = cells[idx];
        const wasAlive = prev[idx];
        if (!alive && !wasAlive) continue;

        if (alive && wasAlive) {
          const ashLevel = ash[idx];
          const nextAsh = ashLevel < 255 ? ashLevel + 1 : ashLevel;
          const baseAlpha = ASH_LUT[ashLevel] + (ASH_LUT[nextAsh] - ASH_LUT[ashLevel]) * blend;
          const alpha = made[idx] ? baseAlpha * userLifeAlpha(nowSec - made[idx]) : baseAlpha;
          pushCell(idx, alpha);
        } else if (alive) {
          const alpha = made[idx] ? birthAlpha * userLifeAlpha(nowSec - made[idx]) : birthAlpha;
          pushCell(idx, alpha);
        } else {
          // Symmetric single-step cross-fade prevents brightness dips / strobing
          const prevAsh = ash[idx] > 0 ? ASH_LUT[ash[idx] - 1] : 1;
          const alpha = made[idx]
            ? prevAsh * deathAlpha * userLifeAlpha(nowSec - made[idx])
            : prevAsh * deathAlpha;
          pushCell(idx, alpha);
        }
      }
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = fgColor;

    for (let b = 1; b < ALPHA_BUCKETS; b++) {
      const count = bucketCounts[b];
      if (!count) continue;
      const list = buckets[b];
      ctx.globalAlpha = b / (ALPHA_BUCKETS - 1);
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const idx = list[i];
        ctx.rect((idx % cols) * pixelSize, Math.floor(idx / cols) * pixelSize, pixelSize, pixelSize);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function tick(time) {
    rafId = 0;
    if (!field) return;

    if (prewarmLeft > 0) {
      const batch = Math.min(prewarmLeft, PREWARM_PER_FRAME);
      for (let i = 0; i < batch; i++) {
        field.step();
        if (field.generation % 4 === 0) spawnSparse(SPAWN_CHANCE);
      }
      prewarmLeft -= batch;
      if (prewarmLeft === 0) {
        render(1);
        canvas.dataset.ready = "";
      }
      rafId = requestAnimationFrame(tick);
      return;
    }

    if (reducedMotion || document.hidden) {
      const activeUser = field.expire(performance.now() / 1000);
      if (needsRender || activeUser) render(1);
      needsRender = false;
      if (activeUser && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      }
      return;
    }

    const dt = Math.min(0.1, (time - (lastTime || time)) / 1000);
    lastTime = time;
    phase += dt * STEPS_PER_SEC;

    if (phase >= 1) {
      readThemeColor();
      field.step(performance.now() / 1000);
      if (field.generation % SPAWN_EVERY_GENS === 0) spawnSparse(SPAWN_CHANCE);
      phase = Math.min(phase - 1, 0.5);
    }

    render(phase);
    needsRender = false;
    rafId = requestAnimationFrame(tick);
  }

  function schedule() {
    needsRender = true;
    if (!rafId) {
      lastTime = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  // Pointer interaction (hover trail, click/tap pattern stamp, click-drag brush)
  let activePointerId = -1;
  let dragShade = 0;
  let dragTime = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragDist = 0;
  let lastCellX = 0;
  let lastCellY = 0;
  let strokeCount = 0;
  let clickIndex = 0;
  let touchStart = null;
  let hoverShade = 0;
  let hoverTime = 0;
  let hoverLastStamp = 0;
  let hoverX = -1;
  let hoverY = -1;
  let hoverBurst = HOVER.burst;

  function toCell(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.floor((event.clientX - rect.left) / cellCss),
      y: Math.floor((event.clientY - rect.top) / cellCss),
    };
  }

  function inBounds(x, y) {
    return field && x >= 0 && y >= 0 && x < field.cols && y < field.rows;
  }

  function paintCell(x, y, shadeIdx, madeTime) {
    if (!inBounds(x, y)) return;
    const idx = y * field.cols + x;
    if (field.set(x, y, shadeIdx, madeTime)) {
      field.prev[idx] = 1;
    }
  }

  function stampBrush(cx, cy) {
    const r = Math.ceil(BRUSH.radius);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > BRUSH.radius * BRUSH.radius) continue;
        if (rng() <= BRUSH.density) {
          paintCell(cx + dx, cy + dy, dragShade, dragTime);
        }
      }
    }
  }

  function stampClickPattern(cx, cy) {
    const name = CLICK_PATTERNS[clickIndex++ % CLICK_PATTERNS.length];
    const orient = Math.floor(rng() * 8);
    const { w, h } = patternSize(name);
    const pw = orient & 4 ? h : w;
    const ph = orient & 4 ? w : h;
    const originX = cx - (pw >> 1);
    const originY = cy - (ph >> 1);

    field.stamp(name, originX, originY, nextShade(), orient, performance.now() / 1000);
    if (reducedMotion) render(1);
    schedule();
  }

  function handleHover(event, x, y) {
    if (reducedMotion || !inBounds(x, y)) {
      hoverX = -1;
      return;
    }

    const dt = event.timeStamp - hoverLastStamp;
    hoverLastStamp = event.timeStamp;
    if (dt > HOVER_RESET_MS || hoverX < 0) {
      hoverShade = nextShade();
      hoverTime = performance.now() / 1000;
      hoverX = x;
      hoverY = y;
    }

    hoverBurst = Math.min(HOVER.burst, hoverBurst + (Math.min(dt, 1000) / 1000) * HOVER.rate);
    const steps = Math.max(Math.abs(x - hoverX), Math.abs(y - hoverY));

    for (let s = 1; s <= steps; s++) {
      const mx = Math.round(hoverX + ((x - hoverX) * s) / steps);
      const my = Math.round(hoverY + ((y - hoverY) * s) / steps);
      const r = HOVER.radius;

      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r + 1) continue;
          const nx = mx + dx;
          const ny = my + dy;
          if (!inBounds(nx, ny)) continue;
          const idx = ny * field.cols + nx;
          if (field.cells[idx]) {
            field.shade[idx] = hoverShade;
          }
        }
      }

      if (hoverBurst >= 1 && inBounds(mx, my)) {
        if (field.set(mx, my, hoverShade, hoverTime)) {
          hoverBurst--;
        }
      }
    }

    hoverX = x;
    hoverY = y;
  }

  function onPointerDown(event) {
    if (!field || prewarmLeft > 0 || event.button !== 0) return;
    const { x, y } = toCell(event);
    if (!inBounds(x, y)) return;

    if (event.pointerType === "touch") {
      touchStart = { x: event.clientX, y: event.clientY, t: event.timeStamp };
      return;
    }

    event.preventDefault();
    getSelection()?.removeAllRanges();
    container.setPointerCapture(event.pointerId);
    activePointerId = event.pointerId;
    dragShade = nextShade();
    dragTime = performance.now() / 1000;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragDist = 0;
    lastCellX = x;
    lastCellY = y;
    strokeCount = 0;
  }

  function onPointerMove(event) {
    if (!field || prewarmLeft > 0) return;
    const { x, y } = toCell(event);

    if (activePointerId !== event.pointerId) {
      if (event.pointerType === "mouse") {
        handleHover(event, x, y);
      }
      return;
    }

    dragDist = Math.max(
      dragDist,
      Math.hypot(event.clientX - dragStartX, event.clientY - dragStartY),
    );
    if (dragDist < DRAG_THRESHOLD) return;

    const steps = Math.max(Math.abs(x - lastCellX), Math.abs(y - lastCellY));
    for (let s = 0; s <= steps; s++) {
      if (strokeCount++ % BRUSH.spacing === 0) {
        const bx = Math.round(lastCellX + (steps ? ((x - lastCellX) * s) / steps : 0));
        const by = Math.round(lastCellY + (steps ? ((y - lastCellY) * s) / steps : 0));
        stampBrush(bx, by);
      }
    }

    lastCellX = x;
    lastCellY = y;
    if (reducedMotion) render(1);
    schedule();
  }

  function onPointerUp(event) {
    if (touchStart && event.pointerType === "touch") {
      const isTap =
        Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) < 10 &&
        event.timeStamp - touchStart.t < 500;
      touchStart = null;
      if (isTap) {
        const { x, y } = toCell(event);
        if (inBounds(x, y)) stampClickPattern(x, y);
      }
      return;
    }

    if (activePointerId === event.pointerId) {
      activePointerId = -1;
      if (container.hasPointerCapture(event.pointerId)) {
        container.releasePointerCapture(event.pointerId);
      }
      if (dragDist < DRAG_THRESHOLD) {
        const { x, y } = toCell(event);
        if (inBounds(x, y)) stampClickPattern(x, y);
      }
    }
  }

  function onPointerLeave() {
    hoverX = -1;
  }

  function onVisibilityChange() {
    schedule();
  }

  let resizeRaf = 0;
  function queueResize() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(resize);
  }

  const resizeObserver = new ResizeObserver(queueResize);
  resizeObserver.observe(container);

  const themeObserver = new MutationObserver(() => {
    readThemeColor();
    schedule();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      "data-theme",
      "data-darkreader-mode",
      "data-darkreader-scheme",
      "class",
      "style",
    ],
  });
  themeObserver.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  document.addEventListener("visibilitychange", onVisibilityChange);
  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("pointermove", onPointerMove);
  container.addEventListener("pointerup", onPointerUp);
  container.addEventListener("pointercancel", onPointerUp);
  container.addEventListener("pointerleave", onPointerLeave);

  readThemeColor();
  resize();

  return {
    destroy() {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRaf);
      resizeObserver.disconnect();
      themeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      container.removeEventListener("pointerleave", onPointerLeave);
    },
  };
}
