export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function invertNxN(A, inv, n) {
  const aug = new Float64Array(n * 2 * n);
  const stride = 2 * n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) aug[i * stride + j] = A[i * n + j];
    aug[i * stride + n + i] = 1.0;
  }
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(aug[col * stride + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(aug[r * stride + col]);
      if (v > best) { best = v; piv = r; }
    }
    if (piv !== col) {
      for (let c = 0; c < stride; c++) {
        const tmp = aug[col * stride + c];
        aug[col * stride + c] = aug[piv * stride + c];
        aug[piv * stride + c] = tmp;
      }
    }
    const pivVal = aug[col * stride + col];
    const invD = Math.abs(pivVal) > 1e-12 ? 1.0 / pivVal : 0.0;
    for (let c = 0; c < stride; c++) aug[col * stride + c] *= invD;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r * stride + col];
      if (f === 0.0) continue;
      for (let c = 0; c < stride; c++) aug[r * stride + c] -= f * aug[col * stride + c];
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) inv[i * n + j] = aug[i * stride + n + j];
  }
}

export function rotLog(Rt, Rc, out) {
  const r00 = Rt[0] * Rc[0] + Rt[1] * Rc[1] + Rt[2] * Rc[2];
  const r01 = Rt[0] * Rc[3] + Rt[1] * Rc[4] + Rt[2] * Rc[5];
  const r02 = Rt[0] * Rc[6] + Rt[1] * Rc[7] + Rt[2] * Rc[8];
  const r10 = Rt[3] * Rc[0] + Rt[4] * Rc[1] + Rt[5] * Rc[2];
  const r11 = Rt[3] * Rc[3] + Rt[4] * Rc[4] + Rt[5] * Rc[5];
  const r12 = Rt[3] * Rc[6] + Rt[4] * Rc[7] + Rt[5] * Rc[8];
  const r20 = Rt[6] * Rc[0] + Rt[7] * Rc[1] + Rt[8] * Rc[2];
  const r21 = Rt[6] * Rc[3] + Rt[7] * Rc[4] + Rt[8] * Rc[5];
  const r22 = Rt[6] * Rc[6] + Rt[7] * Rc[7] + Rt[8] * Rc[8];

  const cosA = clamp(0.5 * (r00 + r11 + r22 - 1.0), -1.0, 1.0);
  const angle = Math.acos(cosA);
  const vx = r21 - r12, vy = r02 - r20, vz = r10 - r01;

  if (angle < 1e-6) {
    out[0] = 0.5 * vx; out[1] = 0.5 * vy; out[2] = 0.5 * vz;
    return out;
  }
  if (angle > Math.PI - 1e-4) {
    let ax = Math.sqrt(0.5 * Math.max(0.0, r00 + 1.0));
    let ay = Math.sqrt(0.5 * Math.max(0.0, r11 + 1.0));
    let az = Math.sqrt(0.5 * Math.max(0.0, r22 + 1.0));
    if (vx < 0.0) ax = -ax;
    if (vy < 0.0) ay = -ay;
    if (vz < 0.0) az = -az;
    const n = Math.hypot(ax, ay, az);
    if (n > 1e-8) { out[0] = angle * ax / n; out[1] = angle * ay / n; out[2] = angle * az / n; }
    else { out[0] = angle; out[1] = 0.0; out[2] = 0.0; }
    return out;
  }
  const sc = angle / (2.0 * Math.sin(angle));
  out[0] = sc * vx; out[1] = sc * vy; out[2] = sc * vz;
  return out;
}

export function rotExp(wx, wy, wz, out) {
  const theta = Math.hypot(wx, wy, wz);
  if (theta < 1e-8) {
    out[0] = 1.0; out[1] = -wz; out[2] = wy;
    out[3] = wz;  out[4] = 1.0; out[5] = -wx;
    out[6] = -wy; out[7] = wx;  out[8] = 1.0;
    return out;
  }
  const kx = wx / theta, ky = wy / theta, kz = wz / theta;
  const s = Math.sin(theta), c = Math.cos(theta), v = 1.0 - c;
  out[0] = kx * kx * v + c;      out[1] = kx * ky * v - kz * s; out[2] = kx * kz * v + ky * s;
  out[3] = ky * kx * v + kz * s; out[4] = ky * ky * v + c;      out[5] = ky * kz * v - kx * s;
  out[6] = kz * kx * v - ky * s; out[7] = kz * ky * v + kx * s; out[8] = kz * kz * v + c;
  return out;
}

function mulMat3(A, B, out) {
  for (let r = 0; r < 3; r++) {
    const r3 = r * 3;
    for (let c = 0; c < 3; c++) {
      out[r3 + c] = A[r3] * B[c] + A[r3 + 1] * B[3 + c] + A[r3 + 2] * B[6 + c];
    }
  }
  return out;
}

export class PolicyMLP {
  constructor(floatBuf, rlMeta) {
    this.obsDim = rlMeta.obsDim;
    this.actDim = rlMeta.actDim;
    this.obsEps = rlMeta.obsEps;
    this.obsClip = rlMeta.obsClip;
    const dims = rlMeta.layerDims;

    let off = 0;
    this.obsMean = floatBuf.subarray(off, off + this.obsDim);
    off += this.obsDim;
    this.obsStd = floatBuf.subarray(off, off + this.obsDim);
    off += this.obsDim;

    this.layers = [];
    for (let i = 0; i < dims.length - 1; i++) {
      const inD = dims[i], outD = dims[i + 1];
      const w = floatBuf.subarray(off, off + outD * inD);
      off += outD * inD;
      const b = floatBuf.subarray(off, off + outD);
      off += outD;
      this.layers.push({ inD, outD, w, b });
    }

    const maxD = Math.max(...dims);
    this._a = new Float32Array(maxD);
    this._b = new Float32Array(maxD);
    this._out = new Float32Array(this.actDim);
  }

  act(rawObs) {
    let cur = this._a, nxt = this._b;
    const mean = this.obsMean, std = this.obsStd, eps = this.obsEps, clip = this.obsClip;
    for (let i = 0; i < this.obsDim; i++) {
      const v = (rawObs[i] - mean[i]) / (std[i] + eps);
      cur[i] = v < -clip ? -clip : v > clip ? clip : v;
    }
    const nL = this.layers.length;
    for (let l = 0; l < nL; l++) {
      const { inD, outD, w, b } = this.layers[l];
      const isLast = l === nL - 1;
      for (let o = 0; o < outD; o++) {
        let s = b[o];
        const row = o * inD;
        for (let i = 0; i < inD; i++) s += w[row + i] * cur[i];
        nxt[o] = isLast ? (s < -1 ? -1 : s > 1 ? 1 : s) : (s > 0 ? s : Math.exp(s) - 1.0);
      }
      const tmp = cur; cur = nxt; nxt = tmp;
    }
    for (let i = 0; i < this.actDim; i++) this._out[i] = cur[i];
    return this._out;
  }
}

export class ChessPhysOSC {
  constructor(meta) {
    this.meta = meta;
    this.idx = meta.indices;
    this.jids = this.idx.arm_jids;
    this.qadrs = this.idx.arm_qadrs;
    this.dadrs = this.idx.arm_dadrs;
    this.qLo = Float64Array.from(this.idx.q_lo);
    this.qHi = Float64Array.from(this.idx.q_hi);
    this.homeQ = Float64Array.from(meta.home_q);
    this.torqueLimits = Float64Array.from(meta.torque_limits);
    this.oscDt = meta.sim_dt * meta.osc_every;

    this.dofToIdx = new Map();
    for (let i = 0; i < 7; i++) this.dofToIdx.set(this.dadrs[i], i);

    this.posTgt = Float64Array.from(meta.home_ee_pos);
    this.rotTgt = Float64Array.from(meta.home_ee_mat);
    this.gripTgt = 0.0;
    this.gripCmd = 0.0;

    this._M7 = new Float64Array(49);
    this._M7reg = new Float64Array(49);
    this._M7inv = new Float64Array(49);
    this._J = new Float64Array(42);
    this._JMinv = new Float64Array(42);
    this._LamInv = new Float64Array(36);
    this._Lam = new Float64Array(36);
    this._Jbar = new Float64Array(42);
    this._ddx = new Float64Array(6);
    this._fTask = new Float64Array(6);
    this._ddqN = new Float64Array(7);
    this._mDdq = new Float64Array(7);
    this._jtm = new Float64Array(6);
    this._tau = new Float64Array(7);
    this._eOri = new Float64Array(3);
    this._tmpR1 = new Float64Array(9);
    this._tmpR2 = new Float64Array(9);
  }

  reset(data) {
    const sId = this.idx.ee_site;
    const sOff = sId * 3;
    const mOff = sId * 9;
    this.posTgt[0] = data.site_xpos[sOff];
    this.posTgt[1] = data.site_xpos[sOff + 1];
    this.posTgt[2] = data.site_xpos[sOff + 2];
    for (let i = 0; i < 9; i++) this.rotTgt[i] = data.site_xmat[mOff + i];
    this.gripTgt = 0.0;
    this.gripCmd = 0.0;
  }

  applyAction(data, act) {
    const m = this.meta;
    const sId = this.idx.ee_site;
    const sOff = sId * 3;
    const mOff = sId * 9;
    const ex = data.site_xpos[sOff], ey = data.site_xpos[sOff + 1], ez = data.site_xpos[sOff + 2];
    const Rcur = data.site_xmat.subarray(mOff, mOff + 9);

    const a0 = clamp(act[0], -1, 1), a1 = clamp(act[1], -1, 1), a2 = clamp(act[2], -1, 1);
    let px = this.posTgt[0] + a0 * m.pos_delta_scale;
    let py = this.posTgt[1] + a1 * m.pos_delta_scale;
    let pz = this.posTgt[2] + a2 * m.pos_delta_scale;
    const dx = px - ex, dy = py - ey, dz = pz - ez;
    const dn = Math.hypot(dx, dy, dz);
    if (dn > m.max_pos_lead) {
      const sc = m.max_pos_lead / dn;
      px = ex + dx * sc; py = ey + dy * sc; pz = ez + dz * sc;
    }
    this.posTgt[0] = clamp(px, m.ee_bounds_lo[0], m.ee_bounds_hi[0]);
    this.posTgt[1] = clamp(py, m.ee_bounds_lo[1], m.ee_bounds_hi[1]);
    this.posTgt[2] = clamp(pz, m.ee_bounds_lo[2], m.ee_bounds_hi[2]);

    const a3 = clamp(act[3], -1, 1), a4 = clamp(act[4], -1, 1), a5 = clamp(act[5], -1, 1);
    rotExp(a3 * m.ori_delta_scale, a4 * m.ori_delta_scale, a5 * m.ori_delta_scale, this._tmpR1);
    mulMat3(this._tmpR1, this.rotTgt, this._tmpR2);

    rotLog(this._tmpR2, Rcur, this._eOri);
    const ang = Math.hypot(this._eOri[0], this._eOri[1], this._eOri[2]);
    if (ang <= m.max_ori_lead) {
      for (let i = 0; i < 9; i++) this.rotTgt[i] = this._tmpR2[i];
    } else {
      const sc = m.max_ori_lead / ang;
      rotExp(this._eOri[0] * sc, this._eOri[1] * sc, this._eOri[2] * sc, this._tmpR1);
      mulMat3(this._tmpR1, Rcur, this.rotTgt);
    }

    this.gripTgt = clamp(0.5 * (clamp(act[6], -1, 1) + 1.0), 0.0, 1.0);
  }

  computeTorques(model, data) {
    const m = this.meta;
    const maxStep = m.grip_rate_limit * this.oscDt;
    const dg = clamp(this.gripTgt - this.gripCmd, -maxStep, maxStep);
    this.gripCmd = clamp(this.gripCmd + dg, 0.0, 1.0);
    const gripCtrl = this.gripCmd * m.grip_ctrl_max;

    const M7 = this._M7, M7reg = this._M7reg;
    M7.fill(0.0);
    const qM = data.qM, madr = model.dof_Madr, parent = model.dof_parentid;
    for (let i = 0; i < 7; i++) {
      const row = this.dadrs[i];
      let adr = madr[row];
      let col = row;
      while (col >= 0) {
        const j = this.dofToIdx.get(col);
        if (j !== undefined) {
          const val = qM[adr];
          M7[i * 7 + j] = val;
          M7[j * 7 + i] = val;
        }
        adr++;
        col = parent[col];
      }
    }
    for (let i = 0; i < 49; i++) M7reg[i] = M7[i];
    for (let i = 0; i < 7; i++) M7reg[i * 7 + i] += 1e-6;
    invertNxN(M7reg, this._M7inv, 7);
    const Minv = this._M7inv;

    const sId = this.idx.ee_site;
    const sOff = sId * 3;
    const sx = data.site_xpos[sOff], sy = data.site_xpos[sOff + 1], sz = data.site_xpos[sOff + 2];
    const Rcur = data.site_xmat.subarray(sId * 9, sId * 9 + 9);

    const J = this._J;
    for (let k = 0; k < 7; k++) {
      const jOff = this.jids[k] * 3;
      const ax = data.xaxis[jOff], ay = data.xaxis[jOff + 1], az = data.xaxis[jOff + 2];
      const rx = sx - data.xanchor[jOff], ry = sy - data.xanchor[jOff + 1], rz = sz - data.xanchor[jOff + 2];
      J[0 * 7 + k] = ay * rz - az * ry;
      J[1 * 7 + k] = az * rx - ax * rz;
      J[2 * 7 + k] = ax * ry - ay * rx;
      J[3 * 7 + k] = ax;
      J[4 * 7 + k] = ay;
      J[5 * 7 + k] = az;
    }

    let vx = 0, vy = 0, vz = 0, wx = 0, wy = 0, wz = 0;
    for (let k = 0; k < 7; k++) {
      const qdk = data.qvel[this.dadrs[k]];
      vx += J[0 * 7 + k] * qdk; vy += J[1 * 7 + k] * qdk; vz += J[2 * 7 + k] * qdk;
      wx += J[3 * 7 + k] * qdk; wy += J[4 * 7 + k] * qdk; wz += J[5 * 7 + k] * qdk;
    }

    rotLog(this.rotTgt, Rcur, this._eOri);
    const ddx = this._ddx;
    ddx[0] = m.osc_kp_pos * (this.posTgt[0] - sx) - m.osc_kd_pos * vx;
    ddx[1] = m.osc_kp_pos * (this.posTgt[1] - sy) - m.osc_kd_pos * vy;
    ddx[2] = m.osc_kp_pos * (this.posTgt[2] - sz) - m.osc_kd_pos * vz;
    ddx[3] = m.osc_kp_ori * this._eOri[0] - m.osc_kd_ori * wx;
    ddx[4] = m.osc_kp_ori * this._eOri[1] - m.osc_kd_ori * wy;
    ddx[5] = m.osc_kp_ori * this._eOri[2] - m.osc_kd_ori * wz;

    const JMinv = this._JMinv;
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 7; c++) {
        let s = 0;
        for (let k = 0; k < 7; k++) s += J[r * 7 + k] * Minv[k * 7 + c];
        JMinv[r * 7 + c] = s;
      }
    }

    const q5n = data.qpos[this.qadrs[5]] / 0.35;
    const lamOri = m.osc_damping + 0.14 * Math.exp(-q5n * q5n);
    const LamInv = this._LamInv;
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        let s = r === c ? (r >= 3 ? lamOri : m.osc_damping) : 0.0;
        for (let k = 0; k < 7; k++) s += JMinv[r * 7 + k] * J[c * 7 + k];
        LamInv[r * 6 + c] = s;
      }
    }
    invertNxN(LamInv, this._Lam, 6);
    const Lam = this._Lam;

    const fTask = this._fTask;
    for (let r = 0; r < 6; r++) {
      let s = 0;
      for (let c = 0; c < 6; c++) s += Lam[r * 6 + c] * ddx[c];
      fTask[r] = s;
    }

    const Jbar = this._Jbar;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 6; c++) {
        let s = 0;
        for (let k = 0; k < 6; k++) s += JMinv[k * 7 + r] * Lam[k * 6 + c];
        Jbar[r * 6 + c] = s;
      }
    }

    const ddqN = this._ddqN;
    for (let k = 0; k < 7; k++) {
      const qk = data.qpos[this.qadrs[k]];
      const qdk = data.qvel[this.dadrs[k]];
      let a = m.osc_kp_null * (this.homeQ[k] - qk) - m.osc_kd_null * qdk;
      const dl = (this.qLo[k] + m.osc_limit_margin) - qk;
      const du = qk - (this.qHi[k] - m.osc_limit_margin);
      if (dl > 0.0) a += m.osc_limit_gain * dl;
      if (du > 0.0) a -= m.osc_limit_gain * du;
      ddqN[k] = a;
    }
    const mDdq = this._mDdq;
    for (let r = 0; r < 7; r++) {
      let s = 0;
      for (let c = 0; c < 7; c++) s += M7[r * 7 + c] * ddqN[c];
      mDdq[r] = s;
    }
    const jtm = this._jtm;
    for (let c = 0; c < 6; c++) {
      let s = 0;
      for (let r = 0; r < 7; r++) s += Jbar[r * 6 + c] * mDdq[r];
      jtm[c] = s;
    }

    const tau = this._tau;
    for (let k = 0; k < 7; k++) {
      let tTask = 0, proj = 0;
      for (let r = 0; r < 6; r++) {
        tTask += J[r * 7 + k] * fTask[r];
        proj += J[r * 7 + k] * jtm[r];
      }
      let raw = tTask + (mDdq[k] - proj) + data.qfrc_bias[this.dadrs[k]];
      const qdk = data.qvel[this.dadrs[k]];
      if (qdk > 2.8) raw -= 10.0 * (qdk - 2.8);
      else if (qdk < -2.8) raw -= 10.0 * (qdk + 2.8);
      const lim = this.torqueLimits[k];
      tau[k] = clamp(raw, -lim, lim);
    }
    return { tau, gripCtrl };
  }
}

const _eOriObs = new Float64Array(3);

export function buildChessPhysObs(data, osc, goalPos, nearestObsXY, prevAct, grasped, out, pieceRef = null, stage = null) {
  const m = osc.meta;
  const idx = osc.idx;
  const sId = idx.ee_site;
  const sOff = sId * 3;
  const ex = data.site_xpos[sOff], ey = data.site_xpos[sOff + 1], ez = data.site_xpos[sOff + 2];
  const Ree = data.site_xmat.subarray(sId * 9, sId * 9 + 9);

  let vx = 0, vy = 0, vz = 0, wx = 0, wy = 0, wz = 0;
  for (let k = 0; k < 7; k++) {
    const jOff = osc.jids[k] * 3;
    const ax = data.xaxis[jOff], ay = data.xaxis[jOff + 1], az = data.xaxis[jOff + 2];
    const rx = ex - data.xanchor[jOff], ry = ey - data.xanchor[jOff + 1], rz = ez - data.xanchor[jOff + 2];
    const qdk = data.qvel[osc.dadrs[k]];
    vx += (ay * rz - az * ry) * qdk;
    vy += (az * rx - ax * rz) * qdk;
    vz += (ax * ry - ay * rx) * qdk;
    wx += ax * qdk;
    wy += ay * qdk;
    wz += az * qdk;
  }

  const bcx = m.board.cx, bcy = m.board.cy, bcz = m.board.z;
  out[0] = ex - bcx; out[1] = ey - bcy; out[2] = ez - bcz;
  out[3] = Ree[0]; out[4] = Ree[3]; out[5] = Ree[6];
  out[6] = Ree[1]; out[7] = Ree[4]; out[8] = Ree[7];
  out[9]  = clamp(vx, -5, 5); out[10] = clamp(vy, -5, 5); out[11] = clamp(vz, -5, 5);
  out[12] = clamp(wx, -5, 5); out[13] = clamp(wy, -5, 5); out[14] = clamp(wz, -5, 5);
  out[15] = osc.posTgt[0] - ex;
  out[16] = osc.posTgt[1] - ey;
  out[17] = osc.posTgt[2] - ez;
  rotLog(osc.rotTgt, Ree, _eOriObs);
  out[18] = _eOriObs[0]; out[19] = _eOriObs[1]; out[20] = _eOriObs[2];

  const gq = idx.grip_qadrs;
  const gripPos = clamp(0.5 * (data.qpos[gq[0]] + data.qpos[gq[1]]) / m.grip_driver_max, 0.0, 1.0);
  out[21] = gripPos;
  out[22] = osc.gripTgt;

  const midSiteId = pieceRef ? pieceRef.midSite : idx.piece_mid_site;
  const baseSiteId = pieceRef ? pieceRef.baseSite : idx.piece_base_site;
  const bodyId = pieceRef ? pieceRef.bodyId : idx.piece_body;
  const pd = pieceRef ? pieceRef.dadr : idx.piece_dadr;

  const pmOff = midSiteId * 3;
  const pbOff = baseSiteId * 3;
  const pmx = data.site_xpos[pmOff], pmy = data.site_xpos[pmOff + 1], pmz = data.site_xpos[pmOff + 2];
  const pbx = data.site_xpos[pbOff], pby = data.site_xpos[pbOff + 1], pbz = data.site_xpos[pbOff + 2];
  const Rp = data.xmat.subarray(bodyId * 9, bodyId * 9 + 9);

  const dx = pmx - ex, dy = pmy - ey, dz = pmz - ez;
  out[23] = Ree[0] * dx + Ree[3] * dy + Ree[6] * dz;
  out[24] = Ree[1] * dx + Ree[4] * dy + Ree[7] * dz;
  out[25] = Ree[2] * dx + Ree[5] * dy + Ree[8] * dz;

  out[26] = Ree[0] * Rp[0] + Ree[3] * Rp[3] + Ree[6] * Rp[6];
  out[27] = Ree[1] * Rp[0] + Ree[4] * Rp[3] + Ree[7] * Rp[6];
  out[28] = Ree[2] * Rp[0] + Ree[5] * Rp[3] + Ree[8] * Rp[6];
  out[29] = Ree[0] * Rp[1] + Ree[3] * Rp[4] + Ree[6] * Rp[7];
  out[30] = Ree[1] * Rp[1] + Ree[4] * Rp[4] + Ree[7] * Rp[7];
  out[31] = Ree[2] * Rp[1] + Ree[5] * Rp[4] + Ree[8] * Rp[7];

  out[32] = Rp[2];
  out[33] = Rp[5];
  out[34] = Rp[8];
  out[35] = pmx - bcx; out[36] = pmy - bcy; out[37] = pmz - bcz;

  out[38] = clamp(data.qvel[pd + 0], -5, 5);
  out[39] = clamp(data.qvel[pd + 1], -5, 5);
  out[40] = clamp(data.qvel[pd + 2], -5, 5);
  out[41] = clamp(data.qvel[pd + 3], -5, 5);
  out[42] = clamp(data.qvel[pd + 4], -5, 5);
  out[43] = clamp(data.qvel[pd + 5], -5, 5);

  out[44] = goalPos[0] - pbx;
  out[45] = goalPos[1] - pby;
  out[46] = goalPos[2] - pbz;
  out[47] = goalPos[0] - bcx;
  out[48] = goalPos[1] - bcy;
  out[49] = goalPos[2] - bcz;
  out[50] = clamp(nearestObsXY[0], -0.15, 0.15);
  out[51] = clamp(nearestObsXY[1], -0.15, 0.15);

  for (let k = 0; k < 7; k++) {
    const qMid = 0.5 * (osc.qLo[k] + osc.qHi[k]);
    const qHalf = 0.5 * (osc.qHi[k] - osc.qLo[k]);
    out[52 + k] = (data.qpos[osc.qadrs[k]] - qMid) / qHalf;
  }
  for (let k = 0; k < 7; k++) out[59 + k] = prevAct[k];
  out[66] = grasped ? 1.0 : 0.0;
  if (stage) {
    out[67] = stage[0] - pmx;
    out[68] = stage[1] - pmy;
    out[69] = Math.cos(stage[2]);
    out[70] = Math.sin(stage[2]);
    out[71] = 1.0;
  } else {
    out[67] = 0.0; out[68] = 0.0; out[69] = 0.0; out[70] = 0.0; out[71] = 0.0;
  }
  return out;
}

function wrapPi(a) {
  while (a > Math.PI) a -= 2.0 * Math.PI;
  while (a < -Math.PI) a += 2.0 * Math.PI;
  return a;
}

export function stageYawDelta(heading, psi, q6) {
  const d1 = wrapPi(psi - heading);
  const d2 = d1 < 0.0 ? d1 + 2.0 * Math.PI : d1 - 2.0 * Math.PI;
  return Math.abs(q6 - d2) < Math.abs(q6 - d1) ? d2 : d1;
}

function segClearance(ax, ay, bx, by, occ, nOcc) {
  const vx = bx - ax, vy = by - ay;
  const l2 = Math.max(vx * vx + vy * vy, 1e-12);
  let best = Infinity;
  for (let k = 0; k < nOcc; k++) {
    const ox = occ[2 * k], oy = occ[2 * k + 1];
    let t = ((ox - ax) * vx + (oy - ay) * vy) / l2;
    t = t < 0.0 ? 0.0 : t > 1.0 ? 1.0 : t;
    const qx = ax + t * vx - ox, qy = ay + t * vy - oy;
    const d2 = qx * qx + qy * qy;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

export function chooseUprightStage(pmx, pmy, ux, uy, goalX, goalY, occ, nOcc, q6, sc) {
  const heading = Math.atan2(uy, ux);
  const nx = Math.round((sc.x_hi - sc.x_lo) / sc.grid) + 1;
  const ny = Math.round((2.0 * sc.y_abs) / sc.grid) + 1;
  const n = nx * ny;
  const sx = new Float64Array(n), sy = new Float64Array(n), base = new Float64Array(n), footOk = new Uint8Array(n);
  const rSpot = new Float64Array(n);
  for (let ix = 0; ix < nx; ix++) {
    const x = sc.x_lo + sc.grid * ix;
    for (let iy = 0; iy < ny; iy++) {
      const y = -sc.y_abs + sc.grid * iy;
      const i = ix * ny + iy;
      sx[i] = x; sy[i] = y;
      let dFoot = 1.0;
      if (nOcc > 0) {
        let m2 = Infinity;
        for (let k = 0; k < nOcc; k++) {
          const dx = x - occ[2 * k], dy = y - occ[2 * k + 1];
          const d2 = dx * dx + dy * dy;
          if (d2 < m2) m2 = d2;
        }
        dFoot = Math.sqrt(m2);
      }
      footOk[i] = dFoot >= sc.foot_clr ? 1 : 0;
      base[i] = Math.hypot(x - pmx, y - pmy) + sc.w_goal * Math.hypot(goalX - x, goalY - y) - sc.w_clr * Math.min(dFoot, 0.08);
      rSpot[i] = Math.hypot(x, y);
    }
  }
  let bestCost = Infinity, bestX = pmx, bestY = pmy, bestPsi = heading;
  for (let kp = 0; kp <= 12; kp++) {
    const psi = kp < 12 ? kp * (Math.PI / 6.0) : heading;
    const cx = Math.cos(psi), cy = Math.sin(psi);
    const dyaw = stageYawDelta(heading, psi, q6);
    const q6End = q6 - dyaw;
    const cPsi = sc.w_yaw * Math.abs(dyaw) + sc.w_q6 * Math.max(0.0, Math.abs(q6End) - 1.6);
    let iBest = -1, cBest = Infinity;
    for (let i = 0; i < n; i++) {
      if (!footOk[i]) continue;
      const x = sx[i], y = sy[i];
      if ((cx * x + cy * y) / Math.max(rSpot[i], 1e-6) < -0.25) continue;
      const ax = x - sc.wrist_a * cx, ay = y - sc.wrist_a * cy;
      const bx = x - sc.wrist_b * cx, by = y - sc.wrist_b * cy;
      const wr = Math.hypot(bx, by);
      if (wr < sc.wrist_r_min || wr > sc.wrist_r_max) continue;
      if (nOcc > 0) {
        if (segClearance(ax, ay, bx, by, occ, nOcc) < sc.wrist_clr) continue;
        const wx = x - sc.wrist_bend * cx, wy = y - sc.wrist_bend * cy;
        const wn = Math.max(Math.hypot(wx, wy), 1e-6);
        const ex2 = wx - sc.link6_len * wx / wn, ey2 = wy - sc.link6_len * wy / wn;
        if (segClearance(wx, wy, ex2, ey2, occ, nOcc) < sc.wrist_clr) continue;
      }
      const c = base[i] + cPsi;
      if (c < cBest) { cBest = c; iBest = i; }
    }
    if (iBest >= 0 && cBest < bestCost) {
      bestCost = cBest; bestX = sx[iBest]; bestY = sy[iBest]; bestPsi = psi;
    }
  }
  return [bestX, bestY, bestPsi];
}

const _pExp = new Float64Array(9);
const _pRot = new Float64Array(9);
const _pDr  = new Float64Array(3);
const _pOut = new Float64Array(7);

export function computeChessPrior(data, osc, graspedIn, goalPos, nearestObsXY, pieceRef = null, stage = null, graspShift = null) {
  const m = osc.meta;
  const sc = m.stage_cfg;
  const shift = graspShift === null ? sc.fallen_grasp_head_offset : graspShift;
  const idx = osc.idx;
  const sOff = idx.ee_site * 3;
  const ex = data.site_xpos[sOff], ey = data.site_xpos[sOff + 1], ez = data.site_xpos[sOff + 2];
  const eeRot = data.site_xmat.subarray(idx.ee_site * 9, idx.ee_site * 9 + 9);

  const midSiteId = pieceRef ? pieceRef.midSite : idx.piece_mid_site;
  const baseSiteId = pieceRef ? pieceRef.baseSite : idx.piece_base_site;
  const bodyId = pieceRef ? pieceRef.bodyId : idx.piece_body;
  const pmOff = midSiteId * 3;
  const pbOff = baseSiteId * 3;
  const pmx = data.site_xpos[pmOff], pmy = data.site_xpos[pmOff + 1], pmz = data.site_xpos[pmOff + 2];
  const pbx = data.site_xpos[pbOff], pby = data.site_xpos[pbOff + 1], pbz = data.site_xpos[pbOff + 2];
  const Rp = data.xmat.subarray(bodyId * 9, bodyId * 9 + 9);
  const ux = Rp[2], uy = Rp[5], uz = Rp[8];

  const upright = uz;
  const baseZ = pbz;
  const gq = idx.grip_qadrs;
  const gripPos = clamp(0.5 * (data.qpos[gq[0]] + data.qpos[gq[1]]) / m.grip_driver_max, 0.0, 1.0);
  const grasped = !!graspedIn && gripPos > sc.held_min_grip;
  const distXYGoal = Math.hypot(goalPos[0] - pbx, goalPos[1] - pby);
  const nObsD = Math.hypot(nearestObsXY[0], nearestObsXY[1]);
  const eeTilt = Math.acos(clamp(-eeRot[8], -1.0, 1.0));
  const q6 = data.qpos[osc.qadrs[6]];

  let tx = ex, ty = ey, tz = ez;
  let tgtRot = eeRot;
  let grip = -1.0;

  const setDownRot = (jyxIn, jyyIn) => {
    const jn = Math.hypot(jyxIn, jyyIn) || 1.0;
    let jyx = jyxIn / jn, jyy = jyyIn / jn;
    const eyx = eeRot[1], eyy = eeRot[4];
    if (jyx * eyx + jyy * eyy < 0.0) {
      jyx = -jyx; jyy = -jyy;
    }
    const dz1 = Math.atan2(eyx * jyy - eyy * jyx, eyx * jyx + eyy * jyy);
    const dz2 = dz1 >= 0.0 ? dz1 - Math.PI : dz1 + Math.PI;
    const c1 = Math.abs(dz1) + 1.5 * Math.max(0.0, Math.abs(q6 - dz1) - 1.2);
    const c2 = Math.abs(dz2) + 1.5 * Math.max(0.0, Math.abs(q6 - dz2) - 1.2);
    if (c2 + 0.25 < c1) {
      jyx = -jyx; jyy = -jyy;
    }
    _pRot[0] = -jyy; _pRot[1] = jyx; _pRot[2] = 0.0;
    _pRot[3] =  jyx; _pRot[4] = jyy; _pRot[5] = 0.0;
    _pRot[6] =  0.0; _pRot[7] = 0.0; _pRot[8] = -1.0;
    return _pRot;
  };

  const placedOk = upright > 0.93 && baseZ < 0.016 && distXYGoal < 0.022;
  if (placedOk) {
    if (!grasped && gripPos < 0.30) {
      tx = pbx; ty = pby; tz = 0.185;
      tgtRot = eeRot;
    } else {
      tx = ex; ty = ey; tz = ez + 0.014;
      tgtRot = eeRot;
    }
    grip = -1.0;
  } else if (!grasped) {
    let px = pmx, py = pmy;
    let jyx, jyy, graspZ, openCmd, clearZ;
    if (upright < 0.85) {
      px += shift * ux;
      py += shift * uy;
      px = clamp(px, m.ee_bounds_lo[0] + 0.015, m.ee_bounds_hi[0] - 0.015);
      py = clamp(py, m.ee_bounds_lo[1] + 0.015, m.ee_bounds_hi[1] - 0.015);
      const hLen = Math.hypot(ux, uy) || 1.0;
      jyx = -uy / hLen; jyy = ux / hLen;
      openCmd = -0.18;
      graspZ = Math.max(0.021, pmz + 0.003);
      clearZ = 0.148;
    } else {
      if (nObsD < 0.090) {
        jyx = -nearestObsXY[1] / nObsD;
        jyy = nearestObsXY[0] / nObsD;
      } else {
        const az = Math.atan2(py, Math.max(0.15, px));
        jyx = Math.cos(az); jyy = Math.sin(az);
      }
      graspZ = Math.max(0.020, pmz + sc.stand_grasp_up);
      openCmd = 0.08;
      clearZ = 0.142;
    }

    if (eeTilt > 0.35) {
      if (ez < 0.095) {
        tx = ex; ty = ey; tz = 0.140;
        tgtRot = eeRot;
      } else {
        tx = px; ty = py; tz = 0.140;
        tgtRot = setDownRot(jyx, jyy);
      }
      grip = -1.0;
    } else {
      const dXYee = Math.hypot(px - ex, py - ey);
      tgtRot = setDownRot(jyx, jyy);
      const uArc = clamp((dXYee - 0.014) / 0.050, 0.0, 1.0);
      const arcZ = graspZ + (clearZ - graspZ) * (uArc * uArc * (3.0 - 2.0 * uArc));
      tx = px; ty = py; tz = arcZ;
      let readyClose = false;
      if (upright < 0.85) {
        readyClose = dXYee < 0.019 && Math.abs(graspZ - ez) < 0.015;
      } else {
        const dzAbove = ez - graspZ;
        readyClose = dXYee < 0.016 && dzAbove > -0.016 && dzAbove < 0.011;
      }
      grip = readyClose ? 1.0 : openCmd;
    }
  } else {
    const kNorm = Math.hypot(ux, uy);
    const ang = kNorm > 1e-4 ? Math.acos(clamp(upright, -1.0, 1.0)) : 0.0;
    const uprightRot = (maxStep) => {
      if (kNorm > 1e-4) {
        const stepAng = Math.min(ang, maxStep);
        rotExp((uy / kNorm) * stepAng, (-ux / kNorm) * stepAng, 0.0, _pExp);
        mulMat3(_pExp, eeRot, _pRot);
        return _pRot;
      }
      return eeRot;
    };

    let stX, stY, psi;
    if (stage) {
      stX = stage[0]; stY = stage[1]; psi = stage[2];
    } else {
      stX = pmx; stY = pmy; psi = Math.atan2(uy, ux);
    }
    const atStage = Math.hypot(pmx - stX, pmy - stY) < sc.at_tol;
    const stEx = stX + ex - pmx;
    const stEy = stY + ey - pmy;

    if (stage && upright < 0.88) {
      const hLen = Math.hypot(ux, uy);
      const curYaw = Math.atan2(uy, ux);
      const dyaw = stageYawDelta(curYaw, psi, q6);
      const needYaw = hLen > 0.25 && Math.abs(dyaw) > 0.30;
      let yawRot = eeRot;
      if (needYaw) {
        const yawStep = clamp(dyaw, -0.52, 0.52);
        rotExp(0.0, 0.0, yawStep, _pExp);
        mulMat3(_pExp, eeRot, _pRot);
        yawRot = _pRot;
      }
      if (!atStage) {
        if (baseZ < 0.070) {
          tx = ex; ty = ey; tz = 0.155;
          tgtRot = baseZ > 0.032 ? yawRot : eeRot;
        } else {
          tx = stEx; ty = stEy; tz = 0.155;
          tgtRot = yawRot;
        }
      } else {
        tgtRot = needYaw ? yawRot : uprightRot(0.55);
        tx = stEx; ty = stEy; tz = 0.138;
      }
      grip = 1.0;
    } else if (!stage && upright < 0.60) {
      const low = Math.min(baseZ, 2.0 * pmz - baseZ) - 0.0125 * Math.sqrt(Math.max(0.0, 1.0 - upright * upright));
      tx = ex; ty = ey; tz = Math.max(0.030, ez - (low - 0.004));
      tgtRot = eeRot;
      grip = (low < 0.012 || ez < 0.036) ? -1.0 : 1.0;
    } else if (eeTilt > 0.55 && distXYGoal > 0.042) {
      tgtRot = uprightRot(0.55);
      if (!atStage) {
        if (baseZ < 0.070) {
          tx = ex; ty = ey; tz = 0.155;
        } else {
          tx = stEx; ty = stEy; tz = 0.155;
        }
        grip = 1.0;
      } else {
        tx = stEx; ty = stEy; tz = Math.max(sc.upright_min_ee_z, ez - baseZ + 0.004);
        const atFloor = ez < sc.upright_min_ee_z + 0.006 || (ez - osc.posTgt[2] > 0.0065);
        const canDrop = upright > 0.94 && (baseZ < sc.upright_release_base_z || (atFloor && baseZ < 0.050));
        grip = canDrop ? -1.0 : 1.0;
      }
    } else {
      tgtRot = uprightRot(0.45);
      const eeOffX = ex - pbx, eeOffY = ey - pby, eeOffZ = ez - pbz;
      const gx = goalPos[0] + eeOffX;
      const gy = goalPos[1] + eeOffY;
      const uArc = clamp((distXYGoal - 0.012) / 0.055, 0.0, 1.0);
      const desBaseZ = (eeTilt > 0.55 ? 0.026 : 0.001) + 0.095 * (uArc * uArc * (3.0 - 2.0 * uArc));
      const minEeZ = eeTilt > 0.55 ? 0.068 : 0.024;
      const gz = clamp(desBaseZ + eeOffZ, minEeZ, 0.215);
      if (baseZ < sc.lift_clear_base_z && distXYGoal > 0.042) {
        tx = ex; ty = ey; tz = Math.min(0.145, ez + sc.lift_step);
      } else {
        tx = gx; ty = gy; tz = gz;
      }
      const relZ = eeTilt > 0.55 ? 0.050 : 0.012;
      grip = (distXYGoal < 0.018 && baseZ < relZ) ? -1.0 : 1.0;
    }
  }

  rotLog(tgtRot, osc.rotTgt, _pDr);
  _pOut[0] = clamp((tx - osc.posTgt[0]) / m.pos_delta_scale, -1.0, 1.0);
  _pOut[1] = clamp((ty - osc.posTgt[1]) / m.pos_delta_scale, -1.0, 1.0);
  _pOut[2] = clamp((tz - osc.posTgt[2]) / m.pos_delta_scale, -1.0, 1.0);
  _pOut[3] = clamp(_pDr[0] / m.ori_delta_scale, -1.0, 1.0);
  _pOut[4] = clamp(_pDr[1] / m.ori_delta_scale, -1.0, 1.0);
  _pOut[5] = clamp(_pDr[2] / m.ori_delta_scale, -1.0, 1.0);
  _pOut[6] = clamp(grip, -1.0, 1.0);
  return _pOut;
}
