const SEEDS = {
  acorn: [
    [1, 0], [3, 1], [0, 2], [1, 2], [4, 2], [5, 2], [6, 2],
  ],
  rPentomino: [
    [1, 0], [2, 0], [0, 1], [1, 1], [1, 2],
  ],
  gliderSE: [
    [1, 0], [2, 1], [0, 2], [1, 2], [2, 2],
  ],
  diehard: [
    [6, 0], [0, 1], [1, 1], [1, 2], [5, 2], [6, 2], [7, 2],
  ],
};

function readThemeHex() {
  const cs = getComputedStyle(document.documentElement);
  return {
    bg: (cs.getPropertyValue("--background") || "#dee6eb").trim(),
    fg: (cs.getPropertyValue("--foreground") || "#1e303c").trim(),
  };
}

const BAYER4 = [
   0,  8,  2, 10,
  12,  4, 14,  6,
   3, 11,  1,  9,
  15,  7, 13,  5,
];

const BAYER8 = (() => {
  const m = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0, xx = x, yy = y; bit < 3; bit++, xx >>= 1, yy >>= 1) {
        v = (v << 2) | ((((xx & 1) ^ (yy & 1)) << 1) | (yy & 1));
      }
      m[y * 8 + x] = v;
    }
  }
  return m;
})();
const bayer8 = (x, y) => (BAYER8[((y & 7) << 3) | (x & 7)] + 0.5) / 64;

function parseColor(str) {
  const c = document.createElement("canvas").getContext("2d");
  c.fillStyle = "#000";
  c.fillStyle = str;
  const v = c.fillStyle;
  if (v.startsWith("#")) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
  const m = v.match(/[\d.]+/g) || [0, 0, 0];
  return [+m[0], +m[1], +m[2]];
}

function clamp01(t) {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildCrawlPath(sx, sy, tx, ty, w, h, rand) {
  const xs = [sx];
  const ys = [sy];
  let cx = sx;
  let cy = sy;
  let lastAxis = rand() < 0.5 ? 0 : 1;
  let wiggleBudget = Math.min(2, Math.floor((Math.abs(tx - sx) + Math.abs(ty - sy)) / 7));

  const maxSteps = Math.abs(tx - sx) + Math.abs(ty - sy) + 8;
  for (let step = 0; step < maxSteps && (cx !== tx || cy !== ty); step++) {
    const dx = tx - cx;
    const dy = ty - cy;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);

    let nx = cx;
    let ny = cy;

    if (wiggleBudget > 0 && adx + ady > 5 && rand() < 0.09) {
      wiggleBudget--;
      if (adx >= ady) {
        const wy = cy + (rand() < 0.5 ? 1 : -1);
        if (wy >= 1 && wy < h - 1) ny = wy;
        else nx = cx + Math.sign(dx);
      } else {
        const wx = cx + (rand() < 0.5 ? 1 : -1);
        if (wx >= 1 && wx < w - 1) nx = wx;
        else ny = cy + Math.sign(dy);
      }
    } else if (adx > 0 && ady > 0) {
      let pX = adx / (adx + ady);
      pX = lastAxis === 0 ? Math.min(0.86, pX + 0.16) : Math.max(0.14, pX - 0.16);
      if (rand() < pX) {
        nx = cx + Math.sign(dx);
        lastAxis = 0;
      } else {
        ny = cy + Math.sign(dy);
        lastAxis = 1;
      }
    } else if (adx > 0) {
      nx = cx + Math.sign(dx);
      lastAxis = 0;
    } else {
      ny = cy + Math.sign(dy);
      lastAxis = 1;
    }

    cx = nx;
    cy = ny;
    xs.push(cx);
    ys.push(cy);
  }

  while (cx !== tx) {
    cx += Math.sign(tx - cx);
    xs.push(cx);
    ys.push(cy);
  }
  while (cy !== ty) {
    cy += Math.sign(ty - cy);
    xs.push(cx);
    ys.push(cy);
  }

  return { xs: new Int16Array(xs), ys: new Int16Array(ys) };
}

export class GolMorphOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.cellSize = 10;
    this.cols = 1;
    this.rows = 1;
    this.bufA = null;
    this.bufB = null;
    this.cur = 0;

    this.state = "life";
    this.startTime = performance.now();
    this.lastLifeTick = 0;
    this.crawlStart = 0;
    this.crawlers = [];
    this.assembledTargets = [];
    this.dev = null;
    this.revealFired = false;
    this.theme = readThemeHex();
    this.rafId = null;
    this.onDone = null;
    this.onReveal = null;

    this._resize();
    this._seedLife();
    this._drawLife();
    this._loop(performance.now());
  }

  restart() {
    if (this.state !== "life") return;
    this._resize();
    this._seedLife();
    this._drawLife();
  }

  refreshTheme() {
    this.theme = readThemeHex();
    if (this.state === "life") this._drawLife();
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.max(320, rect.width || window.innerWidth);
    const cssH = Math.max(240, rect.height || window.innerHeight);

    this.cellSize = cssW < 760 ? 8 : 10;
    this.cols = Math.max(32, Math.floor(cssW / this.cellSize));
    this.rows = Math.max(24, Math.floor(cssH / this.cellSize));

    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cssW = cssW;
    this.cssH = cssH;

    this.bufA = new Uint8Array(this.cols * this.rows);
    this.bufB = new Uint8Array(this.cols * this.rows);
    this.cur = 0;
  }

  _setCell(buf, x, y, v) {
    if (x >= 1 && x < this.cols - 1 && y >= 1 && y < this.rows - 1) {
      buf[y * this.cols + x] = v;
    }
  }

  _stamp(buf, pattern, ox, oy) {
    for (const [dx, dy] of pattern) this._setCell(buf, ox + dx, oy + dy, 1);
  }

  _seedLife() {
    const buf = this.cur === 0 ? this.bufA : this.bufB;
    buf.fill(0);
    const cx = Math.floor(this.cols * (this.cssW >= 860 ? 0.60 : 0.50));
    const cy = Math.floor(this.rows * 0.48);

    this._stamp(buf, SEEDS.acorn, cx - 5, cy - 2);
    this._stamp(buf, SEEDS.rPentomino, cx + 4, cy + 2);
    this._stamp(buf, SEEDS.rPentomino, cx - 10, cy + 5);
    this._stamp(buf, SEEDS.diehard, cx + 6, cy - 6);
    this._stamp(buf, SEEDS.gliderSE, cx - 12, cy - 7);

    for (let g = 0; g < 16; g++) this._stepLife();
  }

  addSeedsAt(points) {
    if (this.state !== "life") return;
    const buf = this.cur === 0 ? this.bufA : this.bufB;
    const kinds = [SEEDS.rPentomino, SEEDS.acorn, SEEDS.rPentomino, SEEDS.diehard, SEEDS.gliderSE, SEEDS.acorn];
    points.forEach(([px, py], i) => {
      const gx = Math.round(px / this.cellSize), gy = Math.round(py / this.cellSize);
      this._stamp(buf, kinds[i % kinds.length], gx - 2, gy - 1);
    });
  }

  _stepLife() {
    const src = this.cur === 0 ? this.bufA : this.bufB;
    const dst = this.cur === 0 ? this.bufB : this.bufA;
    const w = this.cols, h = this.rows;
    dst.fill(0);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const n =
          src[i - w - 1] + src[i - w] + src[i - w + 1] +
          src[i - 1]                  + src[i + 1] +
          src[i + w - 1] + src[i + w] + src[i + w + 1];
        dst[i] = src[i] ? (n === 2 || n === 3 ? 1 : 0) : (n === 3 ? 1 : 0);
      }
    }
    this.cur = 1 - this.cur;
  }

  developSize() {
    return [Math.ceil(this.cssW / 2), Math.ceil(this.cssH / 2)];
  }

  prepareMorph(silGrid, sceneImage = null) {
    if (this.state !== "life") return;
    this._prep = null;
    this._prepIter = this._prepareSteps(silGrid, sceneImage);
  }

  _pumpPrep(budgetMs) {
    if (!this._prepIter) return;
    const t0 = performance.now();
    do {
      if (this._prepIter.next().done) { this._prepIter = null; return; }
    } while (performance.now() - t0 < budgetMs);
  }

  *_prepareSteps(silGrid, sceneImage) {
    const w = this.cols, h = this.rows;
    const rand = mulberry32(0x7a9e11 ^ (w * 131 + h * 7));
    const targets = [];
    let tSumX = 0, tSumY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = silGrid[y * w + x];
        if (v === 2 || (v === 1 && ((x + y) & 1) === 0)) {
          targets.push({ x, y, isEdge: v === 2, fadeSeed: rand() });
          tSumX += x;
          tSumY += y;
        }
      }
    }
    const tcx = targets.length ? tSumX / targets.length : w / 2;
    const tcy = targets.length ? tSumY / targets.length : h / 2;
    this.assembledTargets = targets;
    yield;
    this.dev = null;
    if (targets.length && sceneImage) yield* this._buildDevelop(sceneImage, tcx, tcy);
    this._prep = { targets, tcx, tcy };
  }

  startMorph(onDone, onReveal = null) {
    if (this.state !== "life") return;
    if (this._prepIter) this._pumpPrep(Infinity);
    if (!this._prep) { this.destroy(); onReveal?.(); onDone?.(); return; }
    this.onDone = onDone;
    this.onReveal = onReveal;
    this.revealFired = false;

    const w = this.cols, h = this.rows;
    const curBuf = this.cur === 0 ? this.bufA : this.bufB;
    const rand = mulberry32(0x51f15e ^ (w * 997 + h * 31));

    const sources = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (curBuf[y * w + x]) sources.push({ x, y });
      }
    }
    if (sources.length < 24) {
      const cx = Math.floor(w * (this.cssW >= 860 ? 0.60 : 0.50));
      const cy = Math.floor(h * 0.48);
      for (let i = 0; i < 80; i++) {
        const a = (i / 80) * Math.PI * 2;
        const r = 3 + (i % 10);
        sources.push({
          x: Math.max(1, Math.min(w - 2, Math.round(cx + Math.cos(a) * r))),
          y: Math.max(1, Math.min(h - 2, Math.round(cy + Math.sin(a) * r))),
        });
      }
    }

    const { targets, tcx, tcy } = this._prep;
    if (targets.length === 0) {
      this.state = "done";
      this._cleanup();
      onReveal?.();
      onDone?.();
      return;
    }

    const sortKey = (p) => Math.atan2(p.y - tcy, p.x - tcx) * 1000 + Math.hypot(p.x - tcx, p.y - tcy) * 0.45;
    sources.sort((a, b) => sortKey(a) - sortKey(b));
    targets.sort((a, b) => sortKey(a) - sortKey(b));

    const maxCount = Math.max(sources.length, targets.length);
    const crawlers = [];
    const CRAWL_END_MS = 1520;

    let prevSrcIdx = -1;
    let budIdx = 0;
    for (let i = 0; i < maxCount; i++) {
      const srcIdx = Math.floor((i * sources.length) / maxCount);
      const s = sources[srcIdx];
      const t = targets[Math.floor((i * targets.length) / maxCount)];
      if (srcIdx === prevSrcIdx) budIdx++;
      else {
        prevSrcIdx = srcIdx;
        budIdx = 0;
      }

      const path = buildCrawlPath(s.x, s.y, t.x, t.y, w, h, rand);
      const nSteps = Math.max(0, path.xs.length - 1);

      const baseDelay = Math.min(340, budIdx * 72 + rand() * 90);
      const availMs = Math.max(240, CRAWL_END_MS - baseDelay - rand() * 110);
      const stepMs = nSteps > 0 ? Math.min(54, availMs / nSteps) : 40;

      crawlers.push({
        xs: path.xs,
        ys: path.ys,
        nSteps,
        delay: baseDelay,
        stepMs,
        arriveMs: baseDelay + nSteps * stepMs,
        isEdge: t.isEdge,
        fadeSeed: t.fadeSeed,
      });
    }

    this.crawlers = crawlers;
    this.assembledTargets = targets;
    this.crawlStart = performance.now();
    this.state = "crawl";
  }

  *_buildDevelop(sceneImage, tcx, tcy) {
    const [W, H] = this.developSize();
    if (sceneImage.width !== W || sceneImage.height !== H) return;
    const N = W * H;
    const px = sceneImage.data;

    const bg = parseColor(this.theme.bg), fg = parseColor(this.theme.fg);
    const ax = fg[0] - bg[0], ay = fg[1] - bg[1], az = fg[2] - bg[2];
    const inv = 1 / Math.max(1, ax * ax + ay * ay + az * az);
    const dens = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if ((i & 32767) === 0) yield;
      const o = i * 4;
      const t = ((px[o] - bg[0]) * ax + (px[o + 1] - bg[1]) * ay + (px[o + 2] - bg[2]) * az) * inv;
      const a = t < 0 ? Math.min(1, -t * 2.2) : t;
      dens[i] = a >= 1 ? 1 : Math.pow(a, 0.62) * 1.12;
    }

    const levels = [null];
    for (const cell of [Math.max(2, Math.round(this.cellSize / 2)), 2, 1]) {
      const out = new Uint8Array(N);
      for (let cy = 0; cy * cell < H; cy++) {
        if (cy % Math.max(1, Math.round(24 / cell)) === 0) yield;
        for (let cx = 0; cx * cell < W; cx++) {
          let sum = 0, n = 0;
          const x1 = Math.min(W, (cx + 1) * cell), y1 = Math.min(H, (cy + 1) * cell);
          for (let y = cy * cell; y < y1; y++) for (let x = cx * cell; x < x1; x++) { sum += dens[y * W + x]; n++; }
          const on = sum / n > bayer8(cx, cy) ? 1 : 0;
          if (!on) continue;
          for (let y = cy * cell; y < y1; y++) out.fill(1, y * W + cx * cell, y * W + x1);
        }
      }
      levels.push(out);
    }
    const half = Math.max(2, Math.round(this.cellSize / 2));

    const sil = new Uint8Array(N);
    for (const t of this.assembledTargets) {
      for (let y = t.y * half; y < Math.min(H, (t.y + 1) * half); y++) sil.fill(1, y * W + t.x * half, y * W + Math.min(W, (t.x + 1) * half));
    }
    levels[0] = sil;

    const ox = (tcx + 0.5) * half, oy = (tcy + 0.5) * half;
    const rMax = Math.max(Math.hypot(ox, oy), Math.hypot(W - ox, oy), Math.hypot(ox, H - oy), Math.hypot(W - ox, H - oy));
    const start = new Float32Array(N), fine = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      if ((y & 31) === 0) yield;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        start[i] = 0.78 * Math.min(1, Math.hypot(x - ox, y - oy) / (rMax * 0.62)) + 0.22 * bayer8(x >> 3, y >> 3);
        fine[i] = bayer8(x, y);
      }
    }

    const can = document.createElement("canvas");
    can.width = W; can.height = H;
    const cctx = can.getContext("2d");
    const img = cctx.createImageData(W, H);
    const pack = (c) => (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
    this.dev = { W, H, levels, start, fine, can, cctx, img, out: new Uint32Array(img.data.buffer), fgPx: pack(fg), bgPx: pack(bg) };
  }

  _drawDevelop(p) {
    const d = this.dev;
    const { W, H, levels, start, fine, out, fgPx, bgPx } = d;
    const [L0, L1, L2, L3] = levels;
    const N = W * H;
    for (let i = 0; i < N; i++) {
      let q = (p - 0.5 * start[i]) * 2.0;
      q = q < 0 ? 0 : q > 1 ? 1 : q;
      const stage = (q * 4 + fine[i]) | 0;
      let on;
      if (stage === 0) on = L0[i];
      else if (stage === 1) on = L1[i];
      else if (stage === 2) on = L2[i];
      else if (stage === 3) on = L3[i];
      else { out[i] = 0; continue; }
      out[i] = on ? fgPx : bgPx;
    }
    d.cctx.putImageData(d.img, 0, 0);
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(d.can, 0, 0, W * 2, H * 2);
  }

  _drawLife() {
    const ctx = this.ctx;
    const cs = this.cellSize;
    ctx.fillStyle = this.theme.bg;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    ctx.fillStyle = this.theme.fg;
    const buf = this.cur === 0 ? this.bufA : this.bufB;
    const w = this.cols, h = this.rows;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const py = y * cs;
      for (let x = 0; x < w; x++) {
        if (buf[row + x]) {
          ctx.fillRect(x * cs, py, cs, cs);
        }
      }
    }
  }

  _drawCrawl(now) {
    const ctx = this.ctx;
    const cs = this.cellSize;
    const elapsed = now - this.crawlStart;

    const CRAWL_END = 1520;
    const HOLD_END = 1900;
    const RESOLVE_DUR = this.dev ? 2600 : 1160;
    const TOTAL_MS = HOLD_END + RESOLVE_DUR;

    if (elapsed >= TOTAL_MS) {
      this.state = "done";
      this._cleanup();
      if (!this.revealFired) {
        this.revealFired = true;
        this.onReveal?.();
      }
      this.onDone?.();
      return;
    }

    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.globalAlpha = 1.0;

    if (elapsed < HOLD_END) {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, this.cssW, this.cssH);

      ctx.fillStyle = this.theme.fg;
      const w = this.cols;
      const drawn = this.bufA;
      drawn.fill(0);

      for (let i = 0; i < this.crawlers.length; i++) {
        const c = this.crawlers[i];
        let stepIdx = 0;
        let inchTail = false;

        if (elapsed >= c.delay && c.nSteps > 0) {
          const prog = (elapsed - c.delay) / c.stepMs;
          if (prog >= c.nSteps) {
            stepIdx = c.nSteps;
          } else {
            stepIdx = Math.floor(prog);
            inchTail = (prog - stepIdx) < 0.48 && stepIdx > 0;
          }
        }

        const gx = c.xs[stepIdx];
        const gy = c.ys[stepIdx];
        const idx = gy * w + gx;
        if (!drawn[idx]) {
          drawn[idx] = 1;
          ctx.fillRect(gx * cs, gy * cs, cs, cs);
        }

        if (inchTail && elapsed < CRAWL_END) {
          const px = c.xs[stepIdx - 1];
          const py = c.ys[stepIdx - 1];
          const pidx = py * w + px;
          if (!drawn[pidx]) {
            drawn[pidx] = 1;
            ctx.fillRect(px * cs, py * cs, cs, cs);
          }
        }
      }
      return;
    }

    const p = clamp01((elapsed - HOLD_END) / RESOLVE_DUR);
    if (!this.revealFired && p >= 0.62) {
      this.revealFired = true;
      this.onReveal?.();
    }
    if (this.dev) {
      this._drawDevelop(p);
    } else {
      ctx.globalAlpha = 1.0 - clamp01((p - 0.84) / 0.16);
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, this.cssW, this.cssH);
      ctx.fillStyle = this.theme.fg;
      const sub = p < 0.33 ? 1 : p < 0.66 ? 2 : 4;
      const subSz = cs / sub;
      for (let i = 0; i < this.assembledTargets.length; i++) {
        const t = this.assembledTargets[i];
        const bx0 = t.x * cs, by0 = t.y * cs;
        for (let sy = 0; sy < sub; sy++) {
          const bRow = (((t.y * sub + sy) & 3) << 2);
          for (let sx = 0; sx < sub; sx++) {
            const bVal = BAYER4[bRow | ((t.x * sub + sx) & 3)] / 16;
            if (p * 1.18 > bVal) continue;
            ctx.fillRect(bx0 + sx * subSz, by0 + sy * subSz, subSz, subSz);
          }
        }
      }
      ctx.globalAlpha = 1.0;
    }
  }

  _loop(now) {
    if (this.state === "done") return;
    if (this.state === "life") {
      this._pumpPrep(5);
      if (now - this.lastLifeTick >= 68) {
        this.lastLifeTick = now;
        this._stepLife();
        this._drawLife();
      }
    } else if (this.state === "crawl") {
      this._drawCrawl(now);
    }
    this.rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _cleanup() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ctx.clearRect(0, 0, this.cssW, this.cssH);
    this.canvas.style.display = "none";
  }

  destroy() {
    this.state = "done";
    this._cleanup();
  }
}
