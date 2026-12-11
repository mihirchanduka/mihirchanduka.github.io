import { InkChessRenderer } from "./ink_chess_renderer.mjs?v=20261211iso3";
import { GolMorphOverlay } from "./gol_morph.mjs?v=20261211iso1";

const WORKER_VERSION = "20261211stage";

export function mountMotomanChessRLHero({
  root,
  assetsBase = "./chess_rl/assets",
  workerUrl = `./chess_rl/w.mjs?v=${WORKER_VERSION}`,
} = {}) {
  if (!root) throw new Error("mountMotomanChessRLHero: missing root element");

  const canvas = root.querySelector(".sim-canvas") || document.createElement("canvas");
  canvas.className = "sim-canvas";
  if (!canvas.parentNode) root.appendChild(canvas);

  const golCanvas = root.querySelector(".gol-morph-canvas") || document.createElement("canvas");
  golCanvas.className = "gol-morph-canvas";
  if (!golCanvas.parentNode) root.appendChild(golCanvas);

  const loadStartMs = performance.now();
  const gol = new GolMorphOverlay(golCanvas);

  let renderer;
  try {
    renderer = new InkChessRenderer(canvas);
    renderer.resize();
  } catch {
    canvas.remove();
    return mountLifeOnly(gol);
  }
  gol.addSeedsAt([[0, 0, 0.25], [0, 0, 0.55], [0.12, 0, 0.82], [0.30, 0, 0.86], [0.42, 0, 0.62], [0.48, 0, 0.36]]
    .map((pt) => renderer.projectWorld(pt)));

  let meta = null;
  let latestFrame = null;
  let workerReady = false;
  let meshesReady = false;
  let morphTriggered = false;
  let simRunning = false;
  let inFlight = false;
  let lastFrameMs = 0;
  let accumMs = 0;
  let rafId = null;
  let destroyed = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  let selectedSq = -1;
  let selectedTargets = [];
  let grabbedPiece = null;

  const themeObs = new MutationObserver(() => {
    if (destroyed) return;
    renderer.refreshPalette();
    gol.refreshTheme();
    if (latestFrame && meta) renderer.render(latestFrame, meta);
  });
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });

  const worker = new Worker(new URL(workerUrl, window.location.href), { type: "module" });
  worker.onerror = (err) => {
    if (destroyed) return;
    inFlight = false;
    console.error("[MotomanChess worker error]", err);
    gol.destroy();
  };

  function maybeStartMorph() {
    if (destroyed || morphTriggered || !workerReady || !meshesReady || !latestFrame || !meta) return;
    morphTriggered = true;

    renderer.render(latestFrame, meta);
    requestAnimationFrame(() => {
      if (destroyed) return;
      const sil = renderer.captureSilhouetteGrid(gol.cols, gol.rows);
      const [dw, dh] = gol.developSize();
      gol.prepareMorph(sil, renderer.captureSceneSmall(dw, dh));

      const minLifeMs = 3500;
      const waitMs = Math.max(0, minLifeMs - (performance.now() - loadStartMs));
      setTimeout(() => {
        if (destroyed) return;
        const startSim = () => { simRunning = true; };
        gol.startMorph(startSim, startSim);
      }, waitMs);
    });
  }

  function clearSelection() {
    selectedSq = -1;
    selectedTargets = [];
    renderer.dragPiece = null;
    renderer.hoverPieceId = null;
    renderer.setSelection(-1, null, null);
  }

  function getPieceStride(frame) {
    if (!frame || !frame.pieces || !frame.pieceCount) return 12;
    return Math.round(frame.pieces.length / frame.pieceCount);
  }

  function getBlackOccupiedSet(frame) {
    const s = new Set();
    if (!frame || !frame.pieces) return s;
    const stride = getPieceStride(frame);
    for (let i = 0; i < frame.pieceCount; i++) {
      const o = i * stride;
      if (frame.pieces[o + 7] < 0.5 && frame.pieces[o + 1] < 0) {
        s.add(Math.round(frame.pieces[o + 3]));
      }
    }
    return s;
  }

  worker.onmessage = (e) => {
    if (destroyed) return;
    const msg = e.data;
    if (msg.type === "ready") {
      meta = msg.meta;
      latestFrame = msg.first;
      workerReady = true;
      maybeStartMorph();
    } else if (msg.type === "frame") {
      inFlight = false;
      latestFrame = msg;
      if (msg.busy || msg.turn !== 1) {
        if (selectedSq !== -1 && !grabbedPiece) clearSelection();
      }
      renderer.render(latestFrame, meta);
    } else if (msg.type === "error") {
      inFlight = false;
      console.error("[MotomanChess worker error]", msg.message);
      gol.destroy();
    }
  };

  const resolvedAssets = new URL(assetsBase, window.location.href).href.replace(/\/$/, "");
  renderer
    .loadRobotMeshes(resolvedAssets)
    .then(() => {
      meshesReady = true;
      maybeStartMorph();
    })
    .catch((err) => {
      console.error("[MotomanChess mesh load error]", err);
      gol.destroy();
    });

  worker.postMessage({ type: "init", assetsBase: resolvedAssets });

  let pointerDown = false;
  let draggingOrbit = false;
  let downX = 0, downY = 0;
  let lastOrbX = 0, lastOrbY = 0;

  function isInteractiveUi(target) {
    if (!target || !target.closest) return false;
    return Boolean(target.closest("a, button, input, select, textarea, .content-container"));
  }

  function legalFromSq(sq) {
    if (!latestFrame || !latestFrame.legalMoves) return [];
    const out = [];
    for (const [f, t] of latestFrame.legalMoves) {
      if (f === sq) out.push(t);
    }
    return out;
  }

  function pickAnyPiece(clientX, clientY) {
    if (!latestFrame || !meta || !latestFrame.pieces) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    let best = null;
    let bestDist = 30;
    const pBuf = latestFrame.pieces;
    const stride = getPieceStride(latestFrame);
    for (let i = 0; i < latestFrame.pieceCount; i++) {
      const o = i * stride;
      const pid = Math.round(pBuf[o + 0]);
      const color = pBuf[o + 1];
      const sq = Math.round(pBuf[o + 3]);
      const captured = pBuf[o + 7] > 0.5;
      const px = pBuf[o + 4], py = pBuf[o + 5], pz = pBuf[o + 6];
      let cx = px, cy = py, cz = pz + 0.024;
      if (stride >= 12) {
        const qw = pBuf[o + 8], qx = pBuf[o + 9], qy = pBuf[o + 10], qz = pBuf[o + 11];
        const ux = 2 * (qx * qz + qw * qy);
        const uy = 2 * (qy * qz - qw * qx);
        const uz = 1 - 2 * (qx * qx + qy * qy);
        cx = px + ux * 0.022;
        cy = py + uy * 0.022;
        cz = pz + uz * 0.022;
      }
      const [sx, sy] = renderer.projectWorld([cx, cy, cz]);
      const d = Math.hypot(mx - sx, my - sy);
      if (d < bestDist) {
        bestDist = d;
        best = { pieceId: pid, color, sq, captured, x: px, y: py, z: pz };
      }
    }
    return best;
  }

  window.addEventListener("pointermove", (e) => {
    if (destroyed) return;
    if (grabbedPiece && meta && latestFrame) {
      if (!grabbedPiece.moved && Math.hypot(e.clientX - grabbedPiece.startX, e.clientY - grabbedPiece.startY) > 5) {
        grabbedPiece.moved = true;
        worker.postMessage({ type: "grabPiece", pieceId: grabbedPiece.pieceId, pos: grabbedPiece.curPos });
      }
      if (!grabbedPiece.moved) return;
      const pt = renderer.pickBoardPoint(e.clientX, e.clientY, meta.board);
      if (pt) {
        const bm = meta.board;
        const fx = Math.max(0.285, Math.min(0.705, pt.x));
        const fy = Math.max(-0.295, Math.min(0.295, pt.y));
        const fz = bm.z + 0.068;
        const now = performance.now();
        grabbedPiece.curPos = [fx, fy, fz];
        grabbedPiece.trail.push({ x: fx, y: fy, t: now });
        if (grabbedPiece.trail.length > 6) grabbedPiece.trail.shift();
        renderer.dragPiece = { pieceId: grabbedPiece.pieceId, fromSq: grabbedPiece.fromSq, x: fx, y: fy, z: fz };
        renderer.hoverSq = pt.sq;
        worker.postMessage({ type: "dragPiece", pieceId: grabbedPiece.pieceId, pos: [fx, fy, fz] });
        if (!inFlight) renderer.render(latestFrame, meta);
      }
      return;
    }

    if (pointerDown) {
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (!draggingOrbit && dist > 6) {
        draggingOrbit = true;
        canvas.style.cursor = "grabbing";
      }
      if (draggingOrbit) {
        const dx = e.clientX - lastOrbX;
        const dy = e.clientY - lastOrbY;
        lastOrbX = e.clientX;
        lastOrbY = e.clientY;
        renderer.camera.azimuth -= dx * 0.0065;
        renderer.camera.elevation = Math.max(0.08, Math.min(1.38, renderer.camera.elevation + dy * 0.0055));
        if (latestFrame && meta) renderer.render(latestFrame, meta);
      }
      return;
    }

    if (!simRunning || !meta || !latestFrame || isInteractiveUi(e.target)) {
      renderer.hoverSq = -1;
      renderer.hoverPieceId = null;
      canvas.style.cursor = "default";
      return;
    }

    const sq = renderer.pickBoardSquare(e.clientX, e.clientY, meta.board);
    renderer.hoverSq = sq;
    if (sq >= 0 && selectedSq >= 0 && selectedTargets.includes(sq)) {
      renderer.hoverPieceId = null;
      canvas.style.cursor = "pointer";
      return;
    }

    const hit = pickAnyPiece(e.clientX, e.clientY);
    if (hit) {
      renderer.hoverPieceId = hit.pieceId;
      canvas.style.cursor = "grab";
    } else {
      renderer.hoverPieceId = null;
      canvas.style.cursor = "default";
    }
  }, { passive: true, signal });

  window.addEventListener("pointerdown", (e) => {
    if (destroyed || e.button !== 0 || isInteractiveUi(e.target)) return;

    if (simRunning && meta && latestFrame) {
      const pt = renderer.pickBoardPoint(e.clientX, e.clientY, meta.board);

      if (!latestFrame.busy && latestFrame.turn === 1 && pt && pt.sq >= 0 && selectedSq >= 0 && selectedTargets.includes(pt.sq)) {
        const from = selectedSq;
        clearSelection();
        worker.postMessage({ type: "humanMove", from, to: pt.sq });
        renderer.render(latestFrame, meta);
        return;
      }

      const hit = pickAnyPiece(e.clientX, e.clientY);
      if (hit) {
        const ownPiece = hit.color > 0 && !hit.captured;
        if (ownPiece) worker.postMessage({ type: "humanInteract" });

        const canPlayMove = !latestFrame.busy && latestFrame.turn === 1 && ownPiece && hit.sq >= 0;
        const targets = canPlayMove ? legalFromSq(hit.sq) : [];
        if (targets.length > 0) {
          selectedSq = hit.sq;
          selectedTargets = targets;
          renderer.setSelection(selectedSq, targets, getBlackOccupiedSet(latestFrame));
        } else {
          clearSelection();
        }

        const startPos = [hit.x, hit.y, meta.board.z + 0.068];
        grabbedPiece = {
          pieceId: hit.pieceId,
          color: hit.color,
          fromSq: hit.sq,
          targets,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          curPos: startPos,
          trail: [{ x: startPos[0], y: startPos[1], t: performance.now() }],
        };
        canvas.style.cursor = "grabbing";
        renderer.render(latestFrame, meta);
        return;
      }
    }

    pointerDown = true;
    draggingOrbit = false;
    downX = lastOrbX = e.clientX;
    downY = lastOrbY = e.clientY;
  }, { signal });

  window.addEventListener("pointerup", (e) => {
    if (destroyed) return;
    if (grabbedPiece) {
      const gp = grabbedPiece;
      grabbedPiece = null;
      renderer.dragPiece = null;
      canvas.style.cursor = "";

      if (meta && latestFrame) {
        let vx = 0, vy = 0;
        if (gp.trail.length >= 2) {
          const a = gp.trail[0];
          const b = gp.trail[gp.trail.length - 1];
          const dtSec = Math.max(0.016, (b.t - a.t) / 1000);
          vx = (b.x - a.x) / dtSec;
          vy = (b.y - a.y) / dtSec;
        }
        const throwSpd = Math.hypot(vx, vy);
        const pt = renderer.pickBoardPoint(e.clientX, e.clientY, meta.board);

        if (pt && pt.sq >= 0 && gp.targets.includes(pt.sq) && throwSpd < 0.70) {
          clearSelection();
          worker.postMessage({ type: "humanMove", from: gp.fromSq, to: pt.sq, dropPos: gp.curPos });
          renderer.render(latestFrame, meta);
          return;
        }

        if (gp.moved) {
          clearSelection();
          const vz = Math.min(1.25, 0.22 + throwSpd * 0.44);
          worker.postMessage({
            type: "throwPiece",
            pieceId: gp.pieceId,
            pos: gp.curPos,
            vel: [vx * 0.82, vy * 0.82, vz],
          });
        } else {
          worker.postMessage({ type: "cancelGrab", pieceId: gp.pieceId });
        }
        renderer.render(latestFrame, meta);
      }
      return;
    }

    if (!pointerDown) return;
    const wasOrbit = draggingOrbit;
    pointerDown = false;
    draggingOrbit = false;
    canvas.style.cursor = "";

    if (!wasOrbit && selectedSq !== -1 && latestFrame && meta) {
      clearSelection();
      renderer.render(latestFrame, meta);
    }
  }, { signal });

  function releaseAbandonedGrab() {
    if (destroyed) return;
    if (grabbedPiece) {
      const pid = grabbedPiece.pieceId;
      grabbedPiece = null;
      renderer.dragPiece = null;
      canvas.style.cursor = "";
      worker.postMessage({ type: "cancelGrab", pieceId: pid });
    }
    pointerDown = false;
    draggingOrbit = false;
  }
  window.addEventListener("pointercancel", releaseAbandonedGrab, { signal });
  window.addEventListener("blur", releaseAbandonedGrab, { signal });

  window.addEventListener("dblclick", (e) => {
    if (destroyed || isInteractiveUi(e.target)) return;
    if (meta && renderer.pickBoardSquare(e.clientX, e.clientY, meta.board) >= 0) return;
    renderer.resetCamera();
    if (latestFrame && meta) renderer.render(latestFrame, meta);
  }, { signal });

  window.addEventListener("wheel", (e) => {
    if (destroyed || isInteractiveUi(e.target)) return;
    const zoom = Math.exp(e.deltaY * 0.0011);
    renderer.camera.scale = Math.max(0.55, Math.min(2.6, renderer.camera.scale * zoom));
    if (latestFrame && meta) renderer.render(latestFrame, meta);
  }, { passive: true, signal });

  window.addEventListener("resize", () => {
    if (destroyed) return;
    renderer.resize();
    if (latestFrame && meta) renderer.render(latestFrame, meta);
  }, { signal });

  function tick(now) {
    if (destroyed) return;
    rafId = requestAnimationFrame(tick);
    if (!simRunning || !workerReady || document.hidden) {
      lastFrameMs = now;
      return;
    }
    if (!lastFrameMs) lastFrameMs = now;
    const dtMs = Math.min(40, now - lastFrameMs);
    lastFrameMs = now;
    accumMs = Math.min(36, accumMs + dtMs);

    if (accumMs >= 14 && !inFlight) {
      const steps = Math.max(4, Math.min(14, Math.round(accumMs / 2)));
      accumMs = Math.max(0, accumMs - steps * 2);
      inFlight = true;
      worker.postMessage({ type: "step", steps });
    }
  }
  rafId = requestAnimationFrame(tick);

  return {
    destroy() {
      destroyed = true;
      listeners.abort();
      if (rafId) cancelAnimationFrame(rafId);
      themeObs.disconnect();
      gol.destroy();
      worker.terminate();
      renderer.gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

function mountLifeOnly(gol) {
  const listeners = new AbortController();
  const themeObs = new MutationObserver(() => gol.refreshTheme());
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => gol.restart(), 150);
  }, { signal: listeners.signal });

  return {
    destroy() {
      listeners.abort();
      clearTimeout(resizeTimer);
      themeObs.disconnect();
      gol.destroy();
    },
  };
}
