export const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
export const WHITE = 1, BLACK = -1;

const KNIGHT_DIRS = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
const BISHOP_DIRS = [[-1,-1],[-1,1],[1,-1],[1,1]];
const ROOK_DIRS   = [[-1,0],[1,0],[0,-1],[0,1]];
const KING_DIRS   = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];

export function sqIdx(r, c) { return (r << 3) | c; }
export function sqRow(sq) { return sq >> 3; }
export function sqCol(sq) { return sq & 7; }

export class ChessEngine {
  constructor() {
    this.board = new Int8Array(64);
    this.turn = WHITE;
    this.castling = 15;
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.history = [];
    this.reset();
  }

  reset() {
    this.board.fill(0);
    const back = [R, N, B, Q, K, B, N, R];
    for (let c = 0; c < 8; c++) {
      this.board[sqIdx(0, c)] = -back[c];
      this.board[sqIdx(1, c)] = -P;
      this.board[sqIdx(6, c)] = P;
      this.board[sqIdx(7, c)] = back[c];
    }
    this.turn = WHITE;
    this.castling = 15;
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.history = [];
  }

  isSquareAttacked(sq, bySide) {
    const r = sq >> 3, c = sq & 7;
    const b = this.board;
    const pr = r + (bySide === WHITE ? 1 : -1);
    if (pr >= 0 && pr < 8) {
      if (c > 0 && b[(pr << 3) | (c - 1)] === bySide * P) return true;
      if (c < 7 && b[(pr << 3) | (c + 1)] === bySide * P) return true;
    }
    for (let i = 0; i < 8; i++) {
      const nr = r + KNIGHT_DIRS[i][0], nc = c + KNIGHT_DIRS[i][1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && b[(nr << 3) | nc] === bySide * N) return true;
    }
    for (let i = 0; i < 8; i++) {
      const nr = r + KING_DIRS[i][0], nc = c + KING_DIRS[i][1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && b[(nr << 3) | nc] === bySide * K) return true;
    }
    for (let i = 0; i < 4; i++) {
      const dr = BISHOP_DIRS[i][0], dc = BISHOP_DIRS[i][1];
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = b[(nr << 3) | nc];
        if (p !== 0) {
          if (p === bySide * B || p === bySide * Q) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }
    for (let i = 0; i < 4; i++) {
      const dr = ROOK_DIRS[i][0], dc = ROOK_DIRS[i][1];
      let nr = r + dr, nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = b[(nr << 3) | nc];
        if (p !== 0) {
          if (p === bySide * R || p === bySide * Q) return true;
          break;
        }
        nr += dr; nc += dc;
      }
    }
    return false;
  }

  findKing(side) {
    const target = side * K;
    for (let i = 0; i < 64; i++) if (this.board[i] === target) return i;
    return -1;
  }

  inCheck(side = this.turn) {
    const ksq = this.findKing(side);
    return ksq >= 0 && this.isSquareAttacked(ksq, -side);
  }

  generatePseudoMoves(side = this.turn) {
    const moves = [];
    const b = this.board;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (p === 0 || (side === WHITE ? p < 0 : p > 0)) continue;
      const type = Math.abs(p);
      const r = sq >> 3, c = sq & 7;

      if (type === P) {
        const dir = side === WHITE ? -1 : 1;
        const startRow = side === WHITE ? 6 : 1;
        const promoRow = side === WHITE ? 0 : 7;
        const nr = r + dir;
        if (nr >= 0 && nr < 8) {
          const fwd = (nr << 3) | c;
          if (b[fwd] === 0) {
            if (nr === promoRow) {
              moves.push({ from: sq, to: fwd, promo: Q, capture: 0 });
            } else {
              moves.push({ from: sq, to: fwd, promo: 0, capture: 0 });
              if (r === startRow) {
                const fwd2 = ((r + 2 * dir) << 3) | c;
                if (b[fwd2] === 0) moves.push({ from: sq, to: fwd2, promo: 0, capture: 0, doublePush: true });
              }
            }
          }
          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (nc < 0 || nc >= 8) continue;
            const capSq = (nr << 3) | nc;
            const target = b[capSq];
            if (target !== 0 && (side === WHITE ? target < 0 : target > 0)) {
              moves.push({ from: sq, to: capSq, promo: nr === promoRow ? Q : 0, capture: target, capSq });
            } else if (capSq === this.ep) {
              const epCapSq = (r << 3) | nc;
              moves.push({ from: sq, to: capSq, promo: 0, capture: b[epCapSq], capSq: epCapSq, ep: true });
            }
          }
        }
      } else if (type === N) {
        for (let i = 0; i < 8; i++) {
          const nr = r + KNIGHT_DIRS[i][0], nc = c + KNIGHT_DIRS[i][1];
          if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
          const to = (nr << 3) | nc, t = b[to];
          if (t === 0 || (side === WHITE ? t < 0 : t > 0)) moves.push({ from: sq, to, promo: 0, capture: t, capSq: t ? to : -1 });
        }
      } else if (type === B || type === R || type === Q) {
        const dirs = type === B ? BISHOP_DIRS : type === R ? ROOK_DIRS : KING_DIRS;
        for (let i = 0; i < dirs.length; i++) {
          const dr = dirs[i][0], dc = dirs[i][1];
          let nr = r + dr, nc = c + dc;
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const to = (nr << 3) | nc, t = b[to];
            if (t === 0) {
              moves.push({ from: sq, to, promo: 0, capture: 0, capSq: -1 });
            } else {
              if (side === WHITE ? t < 0 : t > 0) moves.push({ from: sq, to, promo: 0, capture: t, capSq: to });
              break;
            }
            nr += dr; nc += dc;
          }
        }
      } else if (type === K) {
        for (let i = 0; i < 8; i++) {
          const nr = r + KING_DIRS[i][0], nc = c + KING_DIRS[i][1];
          if (nr < 0 || nr >= 8 || nc < 0 || nc >= 8) continue;
          const to = (nr << 3) | nc, t = b[to];
          if (t === 0 || (side === WHITE ? t < 0 : t > 0)) moves.push({ from: sq, to, promo: 0, capture: t, capSq: t ? to : -1 });
        }
        if (!this.isSquareAttacked(sq, -side)) {
          if (side === WHITE && sq === 60) {
            if ((this.castling & 1) && b[61] === 0 && b[62] === 0 && b[63] === R &&
                !this.isSquareAttacked(61, BLACK) && !this.isSquareAttacked(62, BLACK)) {
              moves.push({ from: 60, to: 62, promo: 0, capture: 0, castle: "WK", rookFrom: 63, rookTo: 61 });
            }
            if ((this.castling & 2) && b[59] === 0 && b[58] === 0 && b[57] === 0 && b[56] === R &&
                !this.isSquareAttacked(59, BLACK) && !this.isSquareAttacked(58, BLACK)) {
              moves.push({ from: 60, to: 58, promo: 0, capture: 0, castle: "WQ", rookFrom: 56, rookTo: 59 });
            }
          } else if (side === BLACK && sq === 4) {
            if ((this.castling & 4) && b[5] === 0 && b[6] === 0 && b[7] === -R &&
                !this.isSquareAttacked(5, WHITE) && !this.isSquareAttacked(6, WHITE)) {
              moves.push({ from: 4, to: 6, promo: 0, capture: 0, castle: "BK", rookFrom: 7, rookTo: 5 });
            }
            if ((this.castling & 8) && b[3] === 0 && b[2] === 0 && b[1] === 0 && b[0] === -R &&
                !this.isSquareAttacked(3, WHITE) && !this.isSquareAttacked(2, WHITE)) {
              moves.push({ from: 4, to: 2, promo: 0, capture: 0, castle: "BQ", rookFrom: 0, rookTo: 3 });
            }
          }
        }
      }
    }
    return moves;
  }

  makeMove(mv) {
    const b = this.board;
    const undo = {
      mv,
      piece: b[mv.from],
      captured: mv.ep ? b[mv.capSq] : b[mv.to],
      castling: this.castling,
      ep: this.ep,
      halfmove: this.halfmove,
    };
    const side = this.turn;
    b[mv.to] = mv.promo ? side * mv.promo : undo.piece;
    b[mv.from] = 0;
    if (mv.ep) b[mv.capSq] = 0;
    if (mv.castle) {
      b[mv.rookTo] = b[mv.rookFrom];
      b[mv.rookFrom] = 0;
    }

    if (mv.from === 60 || mv.to === 60) this.castling &= ~3;
    if (mv.from === 4 || mv.to === 4) this.castling &= ~12;
    if (mv.from === 63 || mv.to === 63) this.castling &= ~1;
    if (mv.from === 56 || mv.to === 56) this.castling &= ~2;
    if (mv.from === 7 || mv.to === 7) this.castling &= ~4;
    if (mv.from === 0 || mv.to === 0) this.castling &= ~8;

    this.ep = mv.doublePush ? ((mv.from + mv.to) >> 1) : -1;
    this.halfmove = (Math.abs(undo.piece) === P || undo.captured !== 0) ? 0 : this.halfmove + 1;
    if (side === BLACK) this.fullmove++;
    this.turn = -side;
    return undo;
  }

  undoMove(undo) {
    const mv = undo.mv;
    const b = this.board;
    this.turn = -this.turn;
    if (this.turn === BLACK) this.fullmove--;
    this.castling = undo.castling;
    this.ep = undo.ep;
    this.halfmove = undo.halfmove;

    b[mv.from] = undo.piece;
    if (mv.ep) {
      b[mv.to] = 0;
      b[mv.capSq] = undo.captured;
    } else {
      b[mv.to] = undo.captured;
    }
    if (mv.castle) {
      b[mv.rookFrom] = b[mv.rookTo];
      b[mv.rookTo] = 0;
    }
  }

  generateLegalMoves(side = this.turn) {
    const pseudo = this.generatePseudoMoves(side);
    const legal = [];
    const savedTurn = this.turn;
    this.turn = side;
    for (let i = 0; i < pseudo.length; i++) {
      const mv = pseudo[i];
      const u = this.makeMove(mv);
      if (!this.inCheck(side)) legal.push(mv);
      this.undoMove(u);
    }
    this.turn = savedTurn;
    return legal;
  }

  getGameStatus() {
    const legal = this.generateLegalMoves(this.turn);
    if (legal.length === 0) {
      return this.inCheck(this.turn)
        ? { over: true, reason: "checkmate", winner: -this.turn }
        : { over: true, reason: "stalemate", winner: 0 };
    }
    if (this.halfmove >= 100 || this.fullmove >= 85) {
      return { over: true, reason: "draw", winner: 0 };
    }
    let minor = 0, heavy = 0;
    for (let i = 0; i < 64; i++) {
      const t = Math.abs(this.board[i]);
      if (t === P || t === R || t === Q) { heavy++; break; }
      if (t === B || t === N) minor++;
    }
    if (heavy === 0 && minor <= 1) return { over: true, reason: "draw", winner: 0 };
    return { over: false, reason: null, winner: 0 };
  }
}
