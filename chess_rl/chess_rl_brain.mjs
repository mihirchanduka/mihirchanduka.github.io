import { BLACK } from "./chess_engine.mjs";

const IN_DIM = 773;
const H1 = 96;
const H2 = 48;

const PIECE_ORD = [0, 1, 3, 3, 5, 9, 20];

function moveOrderScore(board, mv) {
  let s = 0;
  if (mv.capture) {
    const victim = Math.abs(board[mv.to] || 1);
    const attacker = Math.abs(board[mv.from] || 1);
    s += 100 + PIECE_ORD[victim] * 10 - PIECE_ORD[attacker];
  }
  if (mv.promo) s += 80 + PIECE_ORD[mv.promo] * 5;
  if (mv.castle) s += 20;
  const r = mv.to >> 3, c = mv.to & 7;
  if (r >= 2 && r <= 5 && c >= 2 && c <= 5) s += 4;
  return s;
}

export class ChessRLBrain {
  constructor(weightsF32) {
    let off = 0;
    this.w1 = weightsF32.subarray(off, off + IN_DIM * H1); off += IN_DIM * H1;
    this.b1 = weightsF32.subarray(off, off + H1); off += H1;
    this.w2 = weightsF32.subarray(off, off + H1 * H2); off += H1 * H2;
    this.b2 = weightsF32.subarray(off, off + H2); off += H2;
    this.w3 = weightsF32.subarray(off, off + H2); off += H2;
    this.b3 = weightsF32[off];
    this._h1 = new Float32Array(H1);
    this._h2 = new Float32Array(H2);
  }

  evalBoard(board, turn, castling) {
    const h1 = this._h1;
    const b1 = this.b1;
    const w1 = this.w1;
    for (let j = 0; j < H1; j++) h1[j] = b1[j];

    const flip = turn === BLACK;
    for (let sq = 0; sq < 64; sq++) {
      const v = board[sq];
      if (v === 0) continue;
      const isOwn = (v > 0) === !flip;
      const pType = (v > 0 ? v : -v) - 1;
      const plane = isOwn ? pType : pType + 6;
      const r = sq >> 3, c = sq & 7;
      const msq = flip ? (((7 - r) << 3) | c) : sq;
      const row = (plane * 64 + msq) * H1;
      for (let j = 0; j < H1; j++) h1[j] += w1[row + j];
    }

    const cBits = flip
      ? [(castling >> 2) & 1, (castling >> 3) & 1, castling & 1, (castling >> 1) & 1]
      : [castling & 1, (castling >> 1) & 1, (castling >> 2) & 1, (castling >> 3) & 1];
    for (let k = 0; k < 4; k++) {
      if (cBits[k]) {
        const row = (768 + k) * H1;
        for (let j = 0; j < H1; j++) h1[j] += w1[row + j];
      }
    }
    const rowC = 772 * H1;
    for (let j = 0; j < H1; j++) {
      const val = h1[j] + w1[rowC + j];
      h1[j] = val > 0 ? val : 0;
    }

    const h2 = this._h2;
    const w2 = this.w2, b2 = this.b2;
    for (let o = 0; o < H2; o++) {
      let s = b2[o];
      const row = o * H1;
      for (let i = 0; i < H1; i++) s += w2[row + i] * h1[i];
      h2[o] = s > 0 ? s : 0;
    }

    let out = this.b3;
    const w3 = this.w3;
    for (let i = 0; i < H2; i++) out += w3[i] * h2[i];
    return Math.tanh(out);
  }

  _search(chess, depth, alpha, beta) {
    if (depth === 0) {
      return this.evalBoard(chess.board, chess.turn, chess.castling);
    }
    const moves = chess.generateLegalMoves();
    if (moves.length === 0) {
      return chess.inCheck(chess.turn) ? (-1.5 - depth * 0.05) : 0.0;
    }
    const b = chess.board;
    if (moves.length > 1) {
      moves.sort((m1, m2) => moveOrderScore(b, m2) - moveOrderScore(b, m1));
    }

    let best = -2.0;
    for (let i = 0; i < moves.length; i++) {
      const undo = chess.makeMove(moves[i]);
      const score = -this._search(chess, depth - 1, -beta, -alpha);
      chess.undoMove(undo);
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  chooseMove(chess, depth = 3, noiseAmp = 0.015) {
    const moves = chess.generateLegalMoves();
    if (moves.length === 0) return null;
    if (moves.length === 1) return moves[0];

    const b = chess.board;
    moves.sort((m1, m2) => moveOrderScore(b, m2) - moveOrderScore(b, m1));

    let bestMove = moves[0];
    let bestScore = -99.0;
    let alpha = -2.0;
    const beta = 2.0;
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      const undo = chess.makeMove(mv);
      const val = -this._search(chess, depth - 1, -beta, -Math.max(-2.0, alpha - noiseAmp - 0.02));
      chess.undoMove(undo);
      const jitter = noiseAmp > 0 ? (Math.random() - 0.5) * noiseAmp : 0.0;
      const s = val + jitter;
      if (s > bestScore) {
        bestScore = s;
        bestMove = mv;
      }
      if (val > alpha) alpha = val;
    }
    return bestMove;
  }
}
