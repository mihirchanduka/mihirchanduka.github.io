import loadMujoco from "https://cdn.jsdelivr.net/npm/mujoco-js@0.0.7/dist/mujoco_wasm.js";
import { ChessPhysOSC, PolicyMLP, buildChessPhysObs, computeChessPrior, chooseUprightStage, rotLog, rotExp, clamp } from "./osc_chess_phys.mjs?v=20261211stage";
import { ChessEngine, WHITE, BLACK, sqRow, sqCol } from "./chess_engine.mjs";
import { ChessRLBrain } from "./chess_rl_brain.mjs";

const ASSET_VER = "20261211stage";

let mj = null;
let model = null;
let data = null;
let meta = null;
let osc = null;
let armPolicy = null;
let chessBrain = null;
const chess = new ChessEngine();

const RAIL_X_MIN = 0.285;
const RAIL_X_MAX = 0.705;
const RAIL_Y_MIN = -0.295;
const RAIL_Y_MAX = 0.295;

let pieces = [];
let capCountW = 0;
let capCountB = 0;

let goalQueue = [];
let activeGoal = null;
let visitorGrabId = -1;
let visitorGrabPos = [0.495, 0.0, 0.06];
let humanGlides = [];

let prevAct = new Float32Array(7);
let obsBuf = null;
let nearestObsXY = new Float64Array([0.15, 0.15]);

let simTime = 0.0;
let humanMode = false;
let lastHumanMs = 0;
let thinkWaitSec = 0.35;
let gameOverWaitSec = 0.0;
let lastMove = null;
let settleCooldown = 0.0;
let chessStateVer = 1;
let cachedLegalVer = -1;
let cachedLegalMoves = null;
let cachedInCheckVer = -1;
let cachedInCheck = false;
let cachedStatusVer = -1;
let cachedStatus = null;

function minJerk(u) {
  const t = clamp(u, 0, 1);
  return t * t * t * (10 + t * (-15 + 6 * t));
}

function squareToWorld(sq) {
  const b = meta.board;
  return [b.cx + (sqRow(sq) - 3.5) * b.sq, b.cy + (sqCol(sq) - 3.5) * b.sq, b.z];
}

function captureSlotWorld(capturedColor, slotIdx) {
  const b = meta.board;
  const side = capturedColor === WHITE ? 1 : -1;
  const col = Math.floor(slotIdx / 8);
  const row = slotIdx % 8;
  return [b.cx - b.half + 0.020 + row * 0.036, b.cy + side * (b.half + 0.030 + col * 0.034), b.z];
}

function pieceHomeWorld(p) {
  if (p.captured && p.capSlot >= 0) return captureSlotWorld(p.color, p.capSlot);
  if (p.sq >= 0) return squareToWorld(p.sq);
  const qa = p.qadr;
  return [data.qpos[qa], data.qpos[qa + 1], meta.board.z];
}

function findPieceAtSq(sq) {
  for (let i = 0; i < pieces.length; i++) if (!pieces[i].captured && pieces[i].sq === sq) return pieces[i];
  return null;
}

function findPieceById(id) {
  for (let i = 0; i < pieces.length; i++) if (pieces[i].id === id) return pieces[i];
  return null;
}

function getPiecePose(p) {
  const qa = p.qadr;
  const da = p.dadr;
  const pbOff = p.baseSite * 3;
  const Rp = data.xmat.subarray(p.bodyId * 9, p.bodyId * 9 + 9);
  return {
    x: data.qpos[qa + 0],
    y: data.qpos[qa + 1],
    z: data.qpos[qa + 2],
    bx: data.site_xpos[pbOff + 0],
    by: data.site_xpos[pbOff + 1],
    bz: data.site_xpos[pbOff + 2],
    upZ: Rp[8],
    spd: Math.hypot(data.qvel[da + 0], data.qvel[da + 1], data.qvel[da + 2]),
    angSpd: Math.hypot(data.qvel[da + 3], data.qvel[da + 4], data.qvel[da + 5]),
  };
}

function setPieceMuJoCoPose(p, x, y, z, qw = 1, qx = 0, qy = 0, qz = 0) {
  const qa = p.qadr;
  const da = p.dadr;
  data.qpos[qa + 0] = x;
  data.qpos[qa + 1] = y;
  data.qpos[qa + 2] = z;
  data.qpos[qa + 3] = qw;
  data.qpos[qa + 4] = qx;
  data.qpos[qa + 5] = qy;
  data.qpos[qa + 6] = qz;
  for (let i = 0; i < 6; i++) data.qvel[da + i] = 0.0;
}

function initPiecesFromMeta() {
  pieces = [];
  capCountW = 0;
  capCountB = 0;
  const pMeta = meta.indices.pieces;
  for (let i = 0; i < pMeta.length; i++) {
    const pm = pMeta[i];
    const [x, y, z] = squareToWorld(pm.initSq);
    const p = {
      id: pm.id,
      bodyId: pm.bodyId,
      qadr: pm.qadr,
      dadr: pm.dadr,
      midSite: pm.midSite,
      baseSite: pm.baseSite,
      geoms: pm.geoms,
      h: pm.h || 0.056,
      rBase: pm.rBase || 0.0145,
      rStem: pm.rStem || 0.0108,
      color: pm.color,
      type: pm.type,
      sq: pm.initSq,
      capSlot: -1,
      captured: false,
    };
    pieces.push(p);
    setPieceMuJoCoPose(p, x, y, z + 0.0002, 1, 0, 0, 0);
  }
}

const _PAD_SAMPLE_FRACS = [0.08, 0.22, 0.38, 0.54, 0.72, 0.90];

function padBoxHitsPiece(padBodyId, pbx, pby, pbz, ux, uy, uz, h, rBase, rStem) {
  const pOff = padBodyId * 3;
  const px = data.xpos[pOff], py = data.xpos[pOff + 1], pz = data.xpos[pOff + 2];
  const mOff = padBodyId * 9;
  const r00 = data.xmat[mOff + 0], r01 = data.xmat[mOff + 1], r02 = data.xmat[mOff + 2];
  const r10 = data.xmat[mOff + 3], r11 = data.xmat[mOff + 4], r12 = data.xmat[mOff + 5];
  const r20 = data.xmat[mOff + 6], r21 = data.xmat[mOff + 7], r22 = data.xmat[mOff + 8];
  for (let i = 0; i < 6; i++) {
    const s = _PAD_SAMPLE_FRACS[i] * h;
    const wx = pbx + s * ux - px;
    const wy = pby + s * uy - py;
    const wz = pbz + s * uz - pz;
    const vx = r00 * wx + r10 * wy + r20 * wz;
    const vy = r01 * wx + r11 * wy + r21 * wz;
    const vz = r02 * wx + r12 * wy + r22 * wz;
    const cx = vx < -0.011 ? -0.011 : vx > 0.011 ? 0.011 : vx;
    const cy = vy < -0.0066 ? -0.0066 : vy > 0.0014 ? 0.0014 : vy;
    const cz = vz < 0.0 ? 0.0 : vz > 0.0375 ? 0.0375 : vz;
    const dx = vx - cx, dy = vy - cy, dz = vz - cz;
    const rad = (s < 0.012 ? rBase : rStem) + 0.0016;
    if (dx * dx + dy * dy + dz * dz <= rad * rad) return true;
  }
  return false;
}

function isPieceGrasped(p) {
  const idx = meta.indices;
  const gq = idx.grip_qadrs;
  const gripPos = clamp(0.5 * (data.qpos[gq[0]] + data.qpos[gq[1]]) / meta.grip_driver_max, 0.0, 1.0);
  if (gripPos < 0.50) return false;
  const pbOff = p.baseSite * 3;
  const pbx = data.site_xpos[pbOff], pby = data.site_xpos[pbOff + 1], pbz = data.site_xpos[pbOff + 2];
  const mOff = p.bodyId * 9;
  const ux = data.xmat[mOff + 2], uy = data.xmat[mOff + 5], uz = data.xmat[mOff + 8];
  const h = p.h || 0.056, rBase = p.rBase || 0.0145, rStem = p.rStem || 0.0108;
  return (
    padBoxHitsPiece(idx.left_pad_body, pbx, pby, pbz, ux, uy, uz, h, rBase, rStem) &&
    padBoxHitsPiece(idx.right_pad_body, pbx, pby, pbz, ux, uy, uz, h, rBase, rStem)
  );
}

function updateNearestObsVec(activePiece) {
  const pmOff = activePiece.midSite * 3;
  const px = data.site_xpos[pmOff], py = data.site_xpos[pmOff + 1];
  const nearby = [];
  let minD2 = 1e9;
  for (let i = 0; i < pieces.length; i++) {
    const q = pieces[i];
    if (q.id === activePiece.id || q.id === visitorGrabId) continue;
    const qbOff = q.baseSite * 3;
    const qmOff = q.midSite * 3;
    const dxB = data.site_xpos[qbOff] - px;
    const dyB = data.site_xpos[qbOff + 1] - py;
    const d2B = dxB * dxB + dyB * dyB;
    const dxM = data.site_xpos[qmOff] - px;
    const dyM = data.site_xpos[qmOff + 1] - py;
    const d2M = dxM * dxM + dyM * dyM;
    const d2 = Math.min(d2B, d2M);
    if (d2 > 1e-4 && d2 < minD2) minD2 = d2;
    if (d2 > 1e-4 && d2 < 0.11 * 0.11) {
      const qUp = data.xmat[q.bodyId * 9 + 8];
      const wt = qUp > 0.85 ? (q.h || 0.052) / 0.048 : 0.55;
      nearby.push({ dxB, dyB, dxM, dyM, wt });
    }
  }
  if (nearby.length === 0 || minD2 > 0.095 * 0.095) {
    nearestObsXY[0] = 0.15;
    nearestObsXY[1] = 0.15;
    return;
  }

  const eeOff = meta.indices.ee_site * 3;
  const eeZ = data.site_xpos[eeOff + 2];
  const eeRot = data.site_xmat.subarray(meta.indices.ee_site * 9, meta.indices.ee_site * 9 + 9);
  const curJx = eeRot[1], curJy = eeRot[4];
  const curJn = Math.hypot(curJx, curJy) || 1.0;
  const prefAng = activeGoal && activeGoal.lockedJawAngle != null
    ? activeGoal.lockedJawAngle
    : Math.atan2(curJy / curJn, curJx / curJn);
  const retryBias = activeGoal ? (activeGoal.retryOffsetAngle || 0) : 0;

  let bestAng = prefAng;
  let bestCost = 1e9;
  for (let k = 0; k < 16; k++) {
    const ang = (k * Math.PI) / 16 + retryBias;
    const jx = Math.cos(ang), jy = Math.sin(ang);
    let cost = 0.0;
    for (let i = 0; i < nearby.length; i++) {
      const nb = nearby[i];
      for (let m = 0; m < 2; m++) {
        const dx = m === 0 ? nb.dxB : nb.dxM;
        const dy = m === 0 ? nb.dyB : nb.dyM;
        const along = Math.abs(dx * jx + dy * jy);
        const perp = Math.abs(-dx * jy + dy * jx);
        if (along < 0.074 && perp < 0.036) {
          const fa = (0.074 - along) / 0.074;
          const fp = (0.036 - perp) / 0.036;
          cost += nb.wt * (fa * fa) * (0.4 + 0.6 * fp);
        }
      }
    }
    const dAng = Math.abs(Math.sin(ang - prefAng));
    cost += (eeZ < 0.10 ? 0.35 : 0.06) * dAng;
    if (cost < bestCost) {
      bestCost = cost;
      bestAng = ang;
    }
  }
  if (activeGoal) activeGoal.lockedJawAngle = bestAng;

  const dEff = clamp(Math.sqrt(minD2), 0.038, 0.082);
  nearestObsXY[0] = clamp(Math.sin(bestAng) * dEff, -0.15, 0.15);
  nearestObsXY[1] = clamp(-Math.cos(bestAng) * dEff, -0.15, 0.15);
}

const _occBuf = new Float64Array(2 * 96);
function pickStage(g, p, pose) {
  let n = 0;
  for (let i = 0; i < pieces.length; i++) {
    const q = pieces[i];
    if (q.id === p.id || q.id === visitorGrabId) continue;
    const qb = q.baseSite * 3;
    _occBuf[2 * n] = data.site_xpos[qb]; _occBuf[2 * n + 1] = data.site_xpos[qb + 1]; n++;
    if (data.xmat[q.bodyId * 9 + 8] < 0.85) {
      const qm = q.midSite * 3;
      _occBuf[2 * n] = data.site_xpos[qm]; _occBuf[2 * n + 1] = data.site_xpos[qm + 1]; n++;
    }
  }
  for (const b of g.stageBlocked) {
    if (n >= 96) break;
    _occBuf[2 * n] = b[0]; _occBuf[2 * n + 1] = b[1]; n++;
  }
  g.stageBestProg = -1e9;
  g.stageStall = 0;
  const q6 = data.qpos[meta.indices.arm_qadrs[6]];
  return chooseUprightStage(pose.mx, pose.my, pose.ux, pose.uy, g.destWorld[0], g.destWorld[1], _occBuf, n, q6, meta.stage_cfg);
}

const RAIL_IN = { xLo: 0.275, xHi: 0.715, y: 0.302 };
const RAIL_NUDGE_WAIT = 2.5;
const RAIL_NUDGE_SPEED = 0.06;
function railNudge(dtSec) {
  const held = activeGoal && activeGoal.graspLatched && activeGoal.heldTicks >= 5 ? activeGoal.pieceId : -1;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.id === visitorGrabId || p.id === held || p.captured) { p.railSec = 0; continue; }
    const m = p.midSite * 3;
    const mx = data.site_xpos[m], my = data.site_xpos[m + 1];
    const m2 = 0.004;
    let vx = 0, vy = 0;
    if (mx > RAIL_IN.xHi - m2) vx = -1; else if (mx < RAIL_IN.xLo + m2) vx = 1;
    if (my > RAIL_IN.y - m2) vy = -1; else if (my < -RAIL_IN.y + m2) vy = 1;
    if ((vx === 0 && vy === 0) || data.xmat[p.bodyId * 9 + 8] > 0.9) { p.railSec = 0; continue; }
    p.railSec = (p.railSec || 0) + dtSec;
    if (p.railSec < RAIL_NUDGE_WAIT) continue;
    const n = Math.hypot(vx, vy), da = p.dadr;
    data.qvel[da] = RAIL_NUDGE_SPEED * vx / n;
    data.qvel[da + 1] = RAIL_NUDGE_SPEED * vy / n;
  }
}

function stagePose(p) {
  const pm = p.midSite * 3, pb = p.baseSite * 3, r = p.bodyId * 9;
  return {
    mx: data.site_xpos[pm], my: data.site_xpos[pm + 1],
    ux: data.xmat[r + 2], uy: data.xmat[r + 5], upZ: data.xmat[r + 8],
    bz: data.site_xpos[pb + 2],
  };
}

function updateStage(g, p, grasped) {
  const sc = meta.stage_cfg;
  const gq = meta.indices.grip_qadrs;
  const gripPos = clamp(0.5 * (data.qpos[gq[0]] + data.qpos[gq[1]]) / meta.grip_driver_max, 0.0, 1.0);
  if (!g.stageBlocked) {
    g.stage = null; g.graspLatched = false; g.unheldTicks = 0; g.stageBlocked = [];
    g.stageBestProg = -1e9; g.stageStall = 0; g.bestUpHeld = 1.0; g.heldTicks = 0;
  }
  if (grasped && gripPos > sc.held_min_grip) {
    g.unheldTicks = 0;
    g.heldTicks++;
    const pose = stagePose(p);
    if (!g.graspLatched) {
      g.graspLatched = true;
      if (pose.upZ < 0.85) {
        g.stage = pickStage(g, p, pose);
        g.bestUpHeld = pose.upZ;
      }
    } else if (g.stage) {
      g.bestUpHeld = Math.max(g.bestUpHeld, pose.upZ);
      const prog = 2.0 * pose.upZ - 3.0 * Math.hypot(pose.mx - g.stage[0], pose.my - g.stage[1]) - 2.0 * pose.bz;
      if (prog > g.stageBestProg + 0.01) {
        g.stageBestProg = prog;
        g.stageStall = 0;
      } else if (++g.stageStall >= sc.stall_ticks) {
        g.stageBlocked.push([g.stage[0], g.stage[1]]);
        g.stage = pickStage(g, p, pose);
      }
    }
  } else if (++g.unheldTicks >= 3) {
    if (g.stage && g.bestUpHeld < 0.6 && g.heldTicks >= 5) p.graspFails = (p.graspFails || 0) + 1;
    g.heldTicks = 0;
    g.stage = null;
    g.graspLatched = false;
  }
}

function anyPieceMovingFast() {
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.id === visitorGrabId) continue;
    if (activeGoal && activeGoal.pieceId === p.id) continue;
    const da = p.dadr;
    const spd = Math.hypot(data.qvel[da], data.qvel[da + 1], data.qvel[da + 2]);
    if (spd > 0.08) return true;
  }
  return false;
}

function executeRobotChessMove(mv) {
  const capSq = mv.capture ? (mv.ep ? mv.capSq : mv.to) : -1;
  const capPiece = capSq >= 0 ? findPieceAtSq(capSq) : null;
  const mover = findPieceAtSq(mv.from);
  const rook = mv.castle ? findPieceAtSq(mv.rookFrom) : null;

  if (capPiece) {
    const slotIdx = capPiece.color === WHITE ? capCountW++ : capCountB++;
    capPiece.sq = -1;
    capPiece.captured = true;
    capPiece.capSlot = slotIdx;
    goalQueue.push({
      pieceId: capPiece.id,
      destWorld: captureSlotWorld(capPiece.color, slotIdx),
      isCleanup: false,
    });
  }
  if (mover) {
    mover.sq = mv.to;
    if (mv.promo) mover.type = mv.promo;
    goalQueue.push({
      pieceId: mover.id,
      destWorld: squareToWorld(mv.to),
      isCleanup: false,
    });
  }
  if (rook) {
    rook.sq = mv.rookTo;
    goalQueue.push({
      pieceId: rook.id,
      destWorld: squareToWorld(mv.rookTo),
      isCleanup: false,
    });
  }
  chess.makeMove(mv);
  chessStateVer++;
  lastMove = { from: mv.from, to: mv.to };
}

function executeHumanChessMove(mv, dropFromPos = null) {
  const capSq = mv.capture ? (mv.ep ? mv.capSq : mv.to) : -1;
  const capPiece = capSq >= 0 ? findPieceAtSq(capSq) : null;
  const mover = findPieceAtSq(mv.from);
  const rook = mv.castle ? findPieceAtSq(mv.rookFrom) : null;

  if (capPiece) {
    const slotIdx = capPiece.color === WHITE ? capCountW++ : capCountB++;
    const slotPos = captureSlotWorld(capPiece.color, slotIdx);
    const pose = getPiecePose(capPiece);
    capPiece.sq = -1;
    capPiece.capSlot = slotIdx;
    capPiece.captured = true;
    humanGlides.push({ pieceId: capPiece.id, p0: [pose.x, pose.y, pose.z], p1: slotPos, arcH: 0.065, t: 0, dur: 0.28 });
  }
  if (mover) {
    const dst = squareToWorld(mv.to);
    const pose = getPiecePose(mover);
    mover.sq = mv.to;
    if (mv.promo) mover.type = mv.promo;
    if (dropFromPos) {
      const fx = clamp(dropFromPos[0], dst[0] - 0.010, dst[0] + 0.010);
      const fy = clamp(dropFromPos[1], dst[1] - 0.010, dst[1] + 0.010);
      setPieceMuJoCoPose(mover, fx, fy, meta.board.z + 0.001, 1, 0, 0, 0);
      mj.mj_forward(model, data);
    } else {
      humanGlides.push({ pieceId: mover.id, p0: [pose.x, pose.y, pose.z], p1: dst, arcH: 0.060, t: 0, dur: 0.24 });
    }
  }
  if (rook) {
    const pose = getPiecePose(rook);
    rook.sq = mv.rookTo;
    humanGlides.push({ pieceId: rook.id, p0: [pose.x, pose.y, pose.z], p1: squareToWorld(mv.rookTo), arcH: 0.055, t: 0, dur: 0.26 });
  }
  chess.makeMove(mv);
  chessStateVer++;
  lastMove = { from: mv.from, to: mv.to };
  thinkWaitSec = 0.25;
}

function stepHighLevelCoordinator(dt) {
  simTime += dt;
  if (settleCooldown > 0) settleCooldown = Math.max(0, settleCooldown - dt);

  for (let i = humanGlides.length - 1; i >= 0; i--) {
    const g = humanGlides[i];
    g.t += dt;
    const u = minJerk(g.t / g.dur);
    const p = findPieceById(g.pieceId);
    if (p) {
      const x = g.p0[0] + (g.p1[0] - g.p0[0]) * u;
      const y = g.p0[1] + (g.p1[1] - g.p0[1]) * u;
      const z = g.p0[2] + (g.p1[2] - g.p0[2]) * u + g.arcH * Math.sin(Math.PI * clamp(g.t / g.dur, 0, 1));
      setPieceMuJoCoPose(p, x, y, Math.max(meta.board.z + 0.0005, z), 1, 0, 0, 0);
    }
    if (g.t >= g.dur) {
      if (p) setPieceMuJoCoPose(p, g.p1[0], g.p1[1], meta.board.z + 0.0005, 1, 0, 0, 0);
      humanGlides.splice(i, 1);
      mj.mj_forward(model, data);
    }
  }

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.id === visitorGrabId) continue;
    const qa = p.qadr;
    const px = data.qpos[qa], py = data.qpos[qa + 1], pz = data.qpos[qa + 2];
    if (px < 0.25 || px > 0.74 || py < -0.34 || py > 0.34 || pz < -0.05) {
      const cx = clamp(px, RAIL_X_MIN + 0.02, RAIL_X_MAX - 0.02);
      const cy = clamp(py, RAIL_Y_MIN + 0.02, RAIL_Y_MAX - 0.02);
      setPieceMuJoCoPose(p, cx, cy, meta.board.z + 0.02, data.qpos[qa + 3], data.qpos[qa + 4], data.qpos[qa + 5], data.qpos[qa + 6]);
    }
  }

  if (activeGoal) {
    activeGoal.elapsedSec += dt;
    return;
  }

  if (visitorGrabId >= 0 || humanGlides.length > 0) return;

  if (anyPieceMovingFast() || settleCooldown > 0) return;

  const sOff = meta.indices.ee_site * 3;
  const ex = data.site_xpos[sOff], ey = data.site_xpos[sOff + 1];
  const messy = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.id === visitorGrabId) continue;
    const pose = getPiecePose(p);
    const home = pieceHomeWorld(p);
    const dHome = Math.hypot(pose.bx - home[0], pose.by - home[1]);
    const isFallen = pose.upZ < 0.92;
    const isDisplaced = dHome > 0.024;
    if (isFallen || isDisplaced) {
      messy.push({ p, pose, home, dHome, isFallen, dEE: Math.hypot(pose.x - ex, pose.y - ey) });
    }
  }
  if (messy.length > 0) {
    messy.sort((a, b) => {
      const aBlocked = pieces.some((q) => {
        if (q.id === a.p.id) return false;
        const qp = getPiecePose(q);
        return Math.hypot(qp.bx - a.home[0], qp.by - a.home[1]) < 0.028;
      }) ? 1 : 0;
      const bBlocked = pieces.some((q) => {
        if (q.id === b.p.id) return false;
        const qp = getPiecePose(q);
        return Math.hypot(qp.bx - b.home[0], qp.by - b.home[1]) < 0.028;
      }) ? 1 : 0;
      if (aBlocked !== bBlocked) return aBlocked - bBlocked;
      const aRecent = a.p.lastFailT !== undefined && simTime - a.p.lastFailT < 60 ? 1 : 0;
      const bRecent = b.p.lastFailT !== undefined && simTime - b.p.lastFailT < 60 ? 1 : 0;
      if (aRecent !== bRecent) return aRecent - bRecent;
      return a.dEE - b.dEE;
    });
    const pick = messy[0];
    activeGoal = {
      pieceId: pick.p.id,
      destWorld: pick.home,
      isCleanup: true,
      elapsedSec: 0,
      doneStreak: 0,
    };
    prevAct.fill(0.0);
    return;
  }

  if (goalQueue.length > 0) {
    const g = goalQueue.shift();
    g.elapsedSec = 0;
    g.doneStreak = 0;
    activeGoal = g;
    prevAct.fill(0.0);
    return;
  }

  const status = cachedStatus || chess.getGameStatus();
  if (status.over) {
    gameOverWaitSec += dt;
    if (gameOverWaitSec >= (humanMode ? 8.0 : 3.0)) resetGame(humanMode);
    return;
  }

  if (humanMode && chess.turn === WHITE && performance.now() - lastHumanMs > 60000) {
    humanMode = false;
  }

  const shouldRobotPlay = !humanMode || chess.turn === BLACK;
  if (shouldRobotPlay) {
    thinkWaitSec -= dt;
    if (thinkWaitSec <= 0) {
      const mv = chessBrain.chooseMove(chess, 3, humanMode ? 0.010 : 0.024);
      if (mv) executeRobotChessMove(mv);
      thinkWaitSec = chess.turn === BLACK ? 0.15 : (humanMode ? 0.15 : 0.40);
    }
  }
}

function stepPolicy10Hz() {
  if (activeGoal) {
    const p = findPieceById(activeGoal.pieceId);
    if (!p || p.id === visitorGrabId) return;

    const eeOff = meta.indices.ee_site * 3;
    const eeX = data.site_xpos[eeOff], eeY = data.site_xpos[eeOff + 1], eeZ = data.site_xpos[eeOff + 2];

    if (activeGoal.retractTicks > 0) {
      activeGoal.retractTicks--;
      osc.posTgt[0] = eeX;
      osc.posTgt[1] = eeY;
      osc.posTgt[2] = clamp(Math.max(osc.posTgt[2], eeZ) + 0.028, 0.08, 0.165);
      osc.gripTgt = 0.0;
      prevAct.fill(0.0);
      return;
    }

    updateNearestObsVec(p);
    const grasped = isPieceGrasped(p);
    buildChessPhysObs(data, osc, activeGoal.destWorld, nearestObsXY, prevAct, grasped, obsBuf, p, activeGoal.stage || null);
    const outAct = armPolicy.act(obsBuf);
    if (meta.pure_e2e) {
      for (let i = 0; i < 7; i++) prevAct[i] = outAct[i];
      osc.applyAction(data, outAct);
    } else {
      updateStage(activeGoal, p, grasped);
      const shifts = meta.stage_cfg.grasp_shifts;
      const prior = computeChessPrior(data, osc, grasped, activeGoal.destWorld, nearestObsXY, p, activeGoal.stage || null,
        shifts[(p.graspFails || 0) % shifts.length]);
      const rScale = meta.res_scale ?? 0.42;
      const totalAct = new Float64Array(7);
      for (let i = 0; i < 7; i++) {
        totalAct[i] = clamp(prior[i] + rScale * outAct[i], -1.0, 1.0);
        prevAct[i] = outAct[i];
      }
      osc.applyAction(data, totalAct);
    }

    if (!grasped && eeZ > 0.052 && eeZ < 0.105) {
      const zLag = eeZ - osc.posTgt[2];
      const eeSpd = activeGoal.prevEePos
        ? Math.hypot(eeX - activeGoal.prevEePos[0], eeY - activeGoal.prevEePos[1], eeZ - activeGoal.prevEePos[2]) * 10.0
        : 1.0;
      if (zLag > 0.022 && eeSpd < 0.015) {
        activeGoal.stuckTicks = (activeGoal.stuckTicks || 0) + 1;
        if (activeGoal.stuckTicks >= 22) {
          activeGoal.stuckTicks = 0;
          activeGoal.retractTicks = 8;
          activeGoal.retryOffsetAngle = ((activeGoal.retryOffsetAngle || 0) + Math.PI * 0.25) % Math.PI;
          activeGoal.lockedJawAngle = null;
          osc.gripTgt = 0.0;
          prevAct.fill(0.0);
          return;
        }
      } else {
        activeGoal.stuckTicks = Math.max(0, (activeGoal.stuckTicks || 0) - 1);
      }
    } else {
      activeGoal.stuckTicks = 0;
    }
    activeGoal.prevEePos = [eeX, eeY, eeZ];

    const pose = getPiecePose(p);
    const distXY = Math.hypot(activeGoal.destWorld[0] - pose.bx, activeGoal.destWorld[1] - pose.by);
    const gq = meta.indices.grip_qadrs;
    const gripPos = clamp(0.5 * (data.qpos[gq[0]] + data.qpos[gq[1]]) / meta.grip_driver_max, 0.0, 1.0);

    const placedUpright = pose.upZ > 0.93 && pose.bz < 0.018 && distXY < 0.024 && pose.spd < 0.14;

    if (grasped) {
      const gProg = pose.upZ - 4.0 * distXY - 2.0 * Math.max(0.0, pose.bz);
      if (gProg > (activeGoal.heldBest ?? -1e9) + 0.01) {
        activeGoal.heldBest = gProg;
        activeGoal.heldStall = 0;
      } else if ((activeGoal.heldStall = (activeGoal.heldStall || 0) + 1) >= 60) {
        activeGoal.elapsedSec = Math.max(activeGoal.elapsedSec, 20.0);
      }
    } else {
      activeGoal.heldBest = -1e9;
      activeGoal.heldStall = 0;
    }
    const released = !grasped && gripPos < 0.30;
    if (placedUpright && released && eeZ > 0.125) {
      activeGoal.doneStreak++;
    } else {
      activeGoal.doneStreak = 0;
    }

    if (activeGoal.doneStreak >= 3) {
      const dp = findPieceById(activeGoal.pieceId);
      if (dp) dp.cleanupFails = 0;
    }
    if (activeGoal.doneStreak >= 3 || activeGoal.elapsedSec >= 20.0) {
      if (activeGoal.elapsedSec >= 20.0) {
        osc.gripTgt = 0.0;
        settleCooldown = 0.45;
        const fp = findPieceById(activeGoal.pieceId);
        if (fp && activeGoal.isCleanup) {
          fp.lastFailT = simTime;
          fp.cleanupFails = (fp.cleanupFails || 0) + 1;
          if (fp.cleanupFails >= 3 && !humanGlides.some((g) => g.pieceId === fp.id)) {
            const pose = getPiecePose(fp);
            humanGlides.push({ pieceId: fp.id, p0: [pose.x, pose.y, pose.z], p1: pieceHomeWorld(fp), arcH: 0.06, t: 0, dur: 0.6 });
            fp.cleanupFails = 0;
            fp.lastFailT = undefined;
          }
        }
      }
      activeGoal = null;
      prevAct.fill(0.0);
    }
  } else {
    const h = meta.home_ee_pos;
    const tx = h[0] + 0.010 * Math.sin(simTime * 0.8);
    const ty = h[1] + 0.018 * Math.sin(simTime * 0.5);
    const tz = h[2] + 0.008 * Math.cos(simTime * 1.0);
    osc.posTgt[0] += 0.18 * (tx - osc.posTgt[0]);
    osc.posTgt[1] += 0.18 * (ty - osc.posTgt[1]);
    osc.posTgt[2] += 0.18 * (tz - osc.posTgt[2]);
    rotLog(meta.home_ee_mat, osc.rotTgt, _homeW);
    const wn = Math.hypot(_homeW[0], _homeW[1], _homeW[2]);
    const k = wn > 0.10 ? 0.10 / wn : 1.0;
    rotExp(_homeW[0] * k, _homeW[1] * k, _homeW[2] * k, _homeE);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        _homeR[r * 3 + c] = _homeE[r * 3] * osc.rotTgt[c] + _homeE[r * 3 + 1] * osc.rotTgt[3 + c] + _homeE[r * 3 + 2] * osc.rotTgt[6 + c];
      }
    }
    for (let i = 0; i < 9; i++) osc.rotTgt[i] = _homeR[i];
    osc.gripTgt = 0.0;
    prevAct.fill(0.0);
  }
}

const _homeW = new Float64Array(3), _homeE = new Float64Array(9), _homeR = new Float64Array(9);

let physTick = 0;

function advancePhysics(steps) {
  const idx = meta.indices;
  const substeps = meta.substeps || 50;
  const oscEvery = meta.osc_every || 2;
  const dt = meta.sim_dt || 0.002;

  for (let k = 0; k < steps; k++) {
    if (physTick % 10 === 0) {
      stepHighLevelCoordinator(dt * 10);
    }
    if (visitorGrabId >= 0) {
      const gp = findPieceById(visitorGrabId);
      if (gp) {
        setPieceMuJoCoPose(gp, visitorGrabPos[0], visitorGrabPos[1], visitorGrabPos[2], 1, 0, 0, 0);
      }
    }
    if (physTick % substeps === 0) {
      stepPolicy10Hz();
    }
    mj.mj_step1(model, data);
    if (physTick % oscEvery === 0) {
      const { tau, gripCtrl } = osc.computeTorques(model, data);
      for (let j = 0; j < 7; j++) data.ctrl[idx.arm_act_ids[j]] = tau[j];
      data.ctrl[idx.grip_act_id] = gripCtrl;
    }
    mj.mj_step2(model, data);
    if (physTick % 5 === 0) railNudge(dt * 5);
    if (physTick % 5 === 0) {
      let needForward = false;
      if (!Number.isFinite(data.qpos[idx.arm_qadrs[0]]) || !Number.isFinite(data.qvel[idx.arm_dadrs[0]])) {
        for (let j = 0; j < 7; j++) {
          data.qpos[idx.arm_qadrs[j]] = meta.home_q[j];
          data.qvel[idx.arm_dadrs[j]] = 0.0;
          data.ctrl[idx.arm_act_ids[j]] = 0.0;
        }
        data.ctrl[idx.grip_act_id] = 0.0;
        needForward = true;
        activeGoal = null;
        prevAct.fill(0.0);
      }
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const qa = p.qadr, da = p.dadr;
        const px = data.qpos[qa], py = data.qpos[qa + 1], pz = data.qpos[qa + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) || pz > 0.60) {
          const home = pieceHomeWorld(p);
          setPieceMuJoCoPose(p, home[0], home[1], meta.board.z + 0.002, 1, 0, 0, 0);
          needForward = true;
        } else {
          const vx = data.qvel[da], vy = data.qvel[da + 1], vz = data.qvel[da + 2];
          const v2 = vx * vx + vy * vy + vz * vz;
          if (!Number.isFinite(v2) || v2 > 12.25) {
            const sc = Number.isFinite(v2) && v2 > 1e-6 ? 3.5 / Math.sqrt(v2) : 0.0;
            data.qvel[da] = vx * sc;
            data.qvel[da + 1] = vy * sc;
            data.qvel[da + 2] = vz * sc;
          }
        }
      }
      if (needForward) {
        mj.mj_forward(model, data);
        osc.reset(data);
      }
    }
    physTick++;
  }
}

async function loadModelXml(assetsBase) {
  try { mj.FS.mkdir("/working"); } catch (_) {}
  try { mj.FS.mount(mj.MEMFS, { root: "." }, "/working"); } catch (_) {}
  try { mj.FS.mkdir("/working/meshes"); } catch (_) {}
  const manifest = await fetch(`${assetsBase}/scene_manifest.json?v=${ASSET_VER}`).then((r) => r.json());
  await Promise.all(
    manifest.meshes.map(async (fname) => {
      const buf = await fetch(`${assetsBase}/meshes/${fname}`).then((r) => r.arrayBuffer());
      mj.FS.writeFile(`/working/meshes/${fname}`, new Uint8Array(buf));
    })
  );
  const xmlText = await fetch(`${assetsBase}/${manifest.xml}?v=${ASSET_VER}`).then((r) => r.text());
  mj.FS.writeFile("/working/scene.xml", xmlText);
  return typeof mj.MjModel?.loadFromXML === "function"
    ? mj.MjModel.loadFromXML("/working/scene.xml")
    : mj.MjModel.mj_loadXML("/working/scene.xml");
}

function resetGame(keepHuman = false) {
  mj.mj_resetData(model, data);
  const idx = meta.indices;
  for (let i = 0; i < 7; i++) data.qpos[idx.arm_qadrs[i]] = meta.home_q[i];

  chess.reset();
  chessStateVer++;
  initPiecesFromMeta();
  mj.mj_forward(model, data);
  osc.reset(data);

  goalQueue = [];
  activeGoal = null;
  humanGlides = [];
  visitorGrabId = -1;
  lastMove = null;
  prevAct.fill(0.0);
  physTick = 0;
  settleCooldown = 0.0;

  humanMode = keepHuman;
  thinkWaitSec = 0.35;
  gameOverWaitSec = 0.0;
}

function packFrame() {
  const nb = model.nbody;
  const pose = new Float32Array(nb * 7);
  for (let b = 0; b < nb; b++) {
    pose[b * 7 + 0] = data.xpos[b * 3 + 0];
    pose[b * 7 + 1] = data.xpos[b * 3 + 1];
    pose[b * 7 + 2] = data.xpos[b * 3 + 2];
    pose[b * 7 + 3] = data.xquat[b * 4 + 0];
    pose[b * 7 + 4] = data.xquat[b * 4 + 1];
    pose[b * 7 + 5] = data.xquat[b * 4 + 2];
    pose[b * 7 + 6] = data.xquat[b * 4 + 3];
  }

  const pieceBuf = new Float32Array(pieces.length * 12);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const qa = p.qadr;
    const o = i * 12;
    pieceBuf[o + 0] = p.id;
    pieceBuf[o + 1] = p.color;
    pieceBuf[o + 2] = p.type;
    pieceBuf[o + 3] = p.sq;
    pieceBuf[o + 4] = data.qpos[qa + 0];
    pieceBuf[o + 5] = data.qpos[qa + 1];
    pieceBuf[o + 6] = data.qpos[qa + 2];
    pieceBuf[o + 7] = p.captured ? 1 : 0;
    pieceBuf[o + 8] = data.qpos[qa + 3];
    pieceBuf[o + 9] = data.qpos[qa + 4];
    pieceBuf[o + 10] = data.qpos[qa + 5];
    pieceBuf[o + 11] = data.qpos[qa + 6];
  }

  const moving = anyPieceMovingFast();
  const whitePlayable =
    chess.turn === WHITE &&
    !activeGoal &&
    goalQueue.length === 0 &&
    humanGlides.length === 0 &&
    !moving;
  let legalMoves = null;
  if (whitePlayable) {
    if (cachedLegalVer !== chessStateVer) {
      cachedLegalMoves = chess.generateLegalMoves(WHITE).map((m) => [m.from, m.to]);
      cachedLegalVer = chessStateVer;
    }
    legalMoves = cachedLegalMoves;
  }
  if (cachedInCheckVer !== chessStateVer) {
    cachedInCheck = chess.inCheck(chess.turn);
    cachedInCheckVer = chessStateVer;
  }
  if (cachedStatusVer !== chessStateVer) {
    cachedStatus = chess.getGameStatus();
    cachedStatusVer = chessStateVer;
  }

  return {
    type: "frame",
    pose,
    pieces: pieceBuf,
    pieceCount: pieces.length,
    turn: chess.turn,
    busy: !whitePlayable,
    human: humanMode,
    inCheck: cachedInCheck,
    over: cachedStatus.over,
    reason: cachedStatus.reason,
    winner: cachedStatus.winner,
    lastMove,
    legalMoves,
  };
}

if (self.__CHESS_DEBUG__) {
  self.__chessDebug = () => {
    const ee = meta ? [0, 1, 2].map((k) => data.site_xpos[meta.indices.ee_site * 3 + k]) : null;
    return { activeGoal, ee, gripTgt: osc ? osc.gripTgt : null, settleCooldown, goalQueue: goalQueue.length,
      qpos: data ? Array.from(data.qpos) : null };
  };
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === "init") {
      const assetsBase = msg.assetsBase;
      const [mjMod, metaJson, armBuf, brainBuf] = await Promise.all([
        loadMujoco(),
        fetch(`${assetsBase}/chess_meta.json?v=${ASSET_VER}`).then((r) => r.json()),
        fetch(`${assetsBase}/arm_policy.bin?v=${ASSET_VER}`).then((r) => r.arrayBuffer()),
        fetch(`${assetsBase}/chess_brain.bin`).then((r) => r.arrayBuffer()),
      ]);
      mj = mjMod;
      meta = metaJson;
      model = await loadModelXml(assetsBase);
      data = new mj.MjData(model);
      osc = new ChessPhysOSC(meta);
      armPolicy = new PolicyMLP(new Float32Array(armBuf), meta.rl);
      chessBrain = new ChessRLBrain(new Float32Array(brainBuf));
      obsBuf = new Float32Array(meta.rl.obsDim);

      resetGame(false);
      advancePhysics(50);
      const first = packFrame();
      self.postMessage({ type: "ready", meta, first }, [first.pose.buffer, first.pieces.buffer]);
    } else if (msg.type === "step") {
      advancePhysics(msg.steps || 10);
      const frame = packFrame();
      self.postMessage(frame, [frame.pose.buffer, frame.pieces.buffer]);
    } else if (msg.type === "grabPiece") {
      const p = findPieceById(msg.pieceId);
      if (p) {
        visitorGrabId = p.id;
        visitorGrabPos = [
          clamp(msg.pos[0], RAIL_X_MIN + 0.015, RAIL_X_MAX - 0.015),
          clamp(msg.pos[1], RAIL_Y_MIN + 0.015, RAIL_Y_MAX - 0.015),
          Math.max(meta.board.z + 0.035, msg.pos[2]),
        ];
        setPieceMuJoCoPose(p, visitorGrabPos[0], visitorGrabPos[1], visitorGrabPos[2], 1, 0, 0, 0);
        mj.mj_forward(model, data);
      }
    } else if (msg.type === "dragPiece") {
      if (visitorGrabId === msg.pieceId) {
        visitorGrabPos = [
          clamp(msg.pos[0], RAIL_X_MIN + 0.015, RAIL_X_MAX - 0.015),
          clamp(msg.pos[1], RAIL_Y_MIN + 0.015, RAIL_Y_MAX - 0.015),
          Math.max(meta.board.z + 0.035, msg.pos[2]),
        ];
        const p = findPieceById(visitorGrabId);
        if (p) {
          setPieceMuJoCoPose(p, visitorGrabPos[0], visitorGrabPos[1], visitorGrabPos[2], 1, 0, 0, 0);
          mj.mj_forward(model, data);
        }
      }
    } else if (msg.type === "cancelGrab") {
      if (visitorGrabId >= 0) {
        visitorGrabId = -1;
        settleCooldown = 0.25;
      }
    } else if (msg.type === "humanMove") {
      visitorGrabId = -1;
      if (chess.turn === WHITE && !activeGoal && goalQueue.length === 0 && !anyPieceMovingFast()) {
        const legal = chess.generateLegalMoves(WHITE);
        const match = legal.find((m) => m.from === msg.from && m.to === msg.to);
        if (match) {
          humanMode = true;
          lastHumanMs = performance.now();
          executeHumanChessMove(match, msg.dropPos || null);
        }
      }
    } else if (msg.type === "throwPiece") {
      const p = findPieceById(msg.pieceId);
      if (visitorGrabId === msg.pieceId) visitorGrabId = -1;
      if (p) {
        const x = clamp(msg.pos[0], RAIL_X_MIN + 0.015, RAIL_X_MAX - 0.015);
        const y = clamp(msg.pos[1], RAIL_Y_MIN + 0.015, RAIL_Y_MAX - 0.015);
        const z = Math.max(meta.board.z + 0.02, msg.pos[2]);
        const vx = clamp(msg.vel[0], -2.0, 2.0);
        const vy = clamp(msg.vel[1], -2.0, 2.0);
        const vz = clamp(msg.vel[2], 0.05, 1.15);
        const wx = -vy * 4.5, wy = vx * 4.5, wz = (Math.random() - 0.5) * 1.4;
        const qa = p.qadr, da = p.dadr;
        data.qpos[qa + 0] = x;
        data.qpos[qa + 1] = y;
        data.qpos[qa + 2] = z;
        data.qvel[da + 0] = vx;
        data.qvel[da + 1] = vy;
        data.qvel[da + 2] = vz;
        data.qvel[da + 3] = wx;
        data.qvel[da + 4] = wy;
        data.qvel[da + 5] = wz;
        mj.mj_forward(model, data);
        if (activeGoal && activeGoal.pieceId === p.id) {
          activeGoal.elapsedSec = 0;
          activeGoal.doneStreak = 0;
        }
        settleCooldown = 0.55;
        thinkWaitSec = Math.max(thinkWaitSec, 0.8);
      }
    } else if (msg.type === "humanInteract") {
      humanMode = true;
      lastHumanMs = performance.now();
    } else if (msg.type === "setHumanMode") {
      humanMode = Boolean(msg.enabled);
      if (humanMode) { gameOverWaitSec = 0.0; lastHumanMs = performance.now(); }
      thinkWaitSec = Math.min(thinkWaitSec, 0.25);
    } else if (msg.type === "reset") {
      resetGame(Boolean(msg.keepHuman));
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err?.stack || err) });
  }
};
