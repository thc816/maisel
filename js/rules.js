// Maisel game rules: tiles, bag, move validation and scoring.
// Pure functions only — no DOM — so every mode (local, online) shares them.

export const COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'];
export const SHAPES = ['circle', 'cross', 'diamond', 'square', 'star', 'clover'];
export const COLOR_NAMES = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'];
export const SHAPE_NAMES = ['Circle', 'Cross star', 'Diamond', 'Square', 'Starburst', 'Clover'];
export const HAND_SIZE = 6;
export const LINE_MAX = 6;
export const SIXFOLD_BONUS = 6;
export const FINISH_BONUS = 6;

// Tile id encodes color, shape and copy: id = copy*36 + color*6 + shape
export const tileColor = id => Math.floor((id % 36) / 6);
export const tileShape = id => id % 6;
export const tileName = id => `${COLOR_NAMES[tileColor(id)]} ${SHAPE_NAMES[tileShape(id)].toLowerCase()}`;

export function newBag() {
  const bag = [];
  for (let i = 0; i < 108; i++) bag.push(i);
  return shuffle(bag);
}

export function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const key = (x, y) => x + ',' + y;

// board: Map "x,y" -> tileId
export function boardFromList(list) {
  const m = new Map();
  for (const [x, y, t] of list || []) m.set(key(x, y), t);
  return m;
}

// Largest set in a hand that could be played together (for who starts)
export function largestSet(hand) {
  let best = hand.length ? 1 : 0;
  for (let c = 0; c < 6; c++) {
    const shapes = new Set(hand.filter(t => tileColor(t) === c).map(tileShape));
    best = Math.max(best, shapes.size);
  }
  for (let s = 0; s < 6; s++) {
    const colors = new Set(hand.filter(t => tileShape(t) === s).map(tileColor));
    best = Math.max(best, colors.size);
  }
  return best;
}

// Is a run of tile ids a legal line?
function lineProblem(ids) {
  if (ids.length <= 1) return null;
  if (ids.length > LINE_MAX) return 'A line can be at most 6 tiles long';
  const cs = ids.map(tileColor), ss = ids.map(tileShape);
  const sameColor = cs.every(c => c === cs[0]);
  const sameShape = ss.every(s => s === ss[0]);
  if (sameColor && sameShape) return 'The same tile can’t appear twice in a line';
  if (sameColor) {
    if (new Set(ss).size !== ss.length) return `That line already has a ${COLOR_NAMES[cs[0]].toLowerCase()} ${SHAPE_NAMES[dupe(ss)].toLowerCase()}`;
    return null;
  }
  if (sameShape) {
    if (new Set(cs).size !== cs.length) return `That line already has a ${COLOR_NAMES[dupe(cs)].toLowerCase()} ${SHAPE_NAMES[ss[0]].toLowerCase()}`;
    return null;
  }
  return 'A line must be all one color or all one shape';
}
function dupe(arr) { const seen = new Set(); for (const v of arr) { if (seen.has(v)) return v; seen.add(v); } return arr[0]; }

// Walk from (x,y) along (dx,dy) collecting the full contiguous line through it
function lineThrough(get, x, y, dx, dy) {
  let sx = x, sy = y;
  while (get(sx - dx, sy - dy) != null) { sx -= dx; sy -= dy; }
  const cells = [];
  let cx = sx, cy = sy;
  while (get(cx, cy) != null) { cells.push([cx, cy, get(cx, cy)]); cx += dx; cy += dy; }
  return cells;
}

/**
 * Check a move and score it.
 * board: Map of existing tiles; placements: [{x,y,t}]
 * Returns {ok, score, reason, lines:[{cells,score,sixfold}], sixfolds}
 */
export function evaluate(board, placements) {
  const res = { ok: false, score: 0, reason: '', lines: [], sixfolds: 0 };
  if (!placements.length) { res.reason = 'Drag tiles onto the board'; return res; }
  const pend = new Map();
  for (const p of placements) {
    const k = key(p.x, p.y);
    if (board.has(k) || pend.has(k)) { res.reason = 'That space is taken'; return res; }
    pend.set(k, p.t);
  }
  const get = (x, y) => { const k = key(x, y); return pend.has(k) ? pend.get(k) : board.has(k) ? board.get(k) : null; };

  const xs = placements.map(p => p.x), ys = placements.map(p => p.y);
  const sameRow = ys.every(y => y === ys[0]);
  const sameCol = xs.every(x => x === xs[0]);
  if (!sameRow && !sameCol) { res.reason = 'All tiles must go in one straight line'; return res; }

  // Tiles played this turn must be in a single line with no gaps
  if (placements.length > 1) {
    if (sameRow) {
      const y = ys[0];
      for (let x = Math.min(...xs); x <= Math.max(...xs); x++) if (get(x, y) == null) { res.reason = 'Tiles in your line can’t have gaps'; return res; }
    } else {
      const x = xs[0];
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++) if (get(x, y) == null) { res.reason = 'Tiles in your line can’t have gaps'; return res; }
    }
  }

  // Must connect to existing tiles (unless the board is empty)
  if (board.size) {
    const touches = placements.some(p => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => board.has(key(p.x + dx, p.y + dy))));
    if (!touches) { res.reason = 'Tiles must touch a tile already on the board'; return res; }
  }

  // Collect every line created or extended
  const seen = new Set();
  const lines = [];
  const addLine = cells => {
    if (cells.length < 2) return;
    const id = cells.map(c => key(c[0], c[1])).join('|');
    if (seen.has(id)) return;
    seen.add(id);
    lines.push(cells);
  };
  for (const p of placements) {
    addLine(lineThrough(get, p.x, p.y, 1, 0));
    addLine(lineThrough(get, p.x, p.y, 0, 1));
  }
  for (const cells of lines) {
    const prob = lineProblem(cells.map(c => c[2]));
    if (prob) { res.reason = prob; res.bad = cells; return res; }
  }

  let score = 0;
  for (const cells of lines) {
    const six = cells.length === LINE_MAX;
    const s = cells.length + (six ? SIXFOLD_BONUS : 0);
    if (six) res.sixfolds++;
    res.lines.push({ cells, score: s, sixfold: six });
    score += s;
  }
  if (!lines.length) score = 1; // a lone first tile
  res.ok = true;
  res.score = score;
  return res;
}

// Empty cells where tile t could legally go, given the current pending placements
export function legalSpots(board, placements, t) {
  const cand = new Set();
  const all = new Map(board);
  for (const p of placements) all.set(key(p.x, p.y), p.t);
  if (!all.size) return [[0, 0]];
  for (const k of all.keys()) {
    const [x, y] = k.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nk = key(x + dx, y + dy);
      if (!all.has(nk)) cand.add(nk);
    }
  }
  const out = [];
  for (const k of cand) {
    const [x, y] = k.split(',').map(Number);
    if (evaluate(board, [...placements, { x, y, t }]).ok) out.push([x, y]);
  }
  return out;
}

// Can this hand make any move at all?
export function hasAnyMove(board, hand) {
  return hand.some(t => legalSpots(board, [], t).length > 0);
}

// What this player should be shown: every move since their own last turn, newest first.
// If nobody has moved since, their own last move. viewer null = just the newest move.
export function recentMoves(s, viewer) {
  const log = s.log || [], out = [];
  for (let i = log.length - 1; i >= 0 && out.length < Math.max(1, s.players.length - 1); i--) {
    if (out.length && (viewer == null || log[i].p === viewer)) break;
    // moves saved by older versions have no cells; the newest one is still in lastMove
    out.push({ ...log[i], cells: log[i].cells || (i === log.length - 1 ? s.lastMove : []) || [] });
    if (log[i].p === viewer) break;
  }
  return out;
}

/* ---------- Game state (shared by pass-and-play and online) ----------
 state = {
   players:[{id,name}], order:[playerIndex...] (turn order), turn: index into order,
   bag:[ids], hands:{[playerId]:[ids]}, board:[[x,y,t]], scores:{[playerId]:n},
   log:[{p,kind,score,tiles,sixfolds,bonus,cells,at}], lastMove:[[x,y]], passes:0,
   status:'playing'|'over', winner:[ids], version
 }
*/
export function startGame(players, { officialStart = true } = {}) {
  const bag = newBag();
  const hands = {}, scores = {};
  for (const p of players) { hands[p.id] = bag.splice(0, HAND_SIZE); scores[p.id] = 0; }
  let order = players.map((_, i) => i);
  let starterNote = '';
  if (officialStart) {
    let best = -1, bi = 0;
    order.forEach((pi, i) => { const n = largestSet(hands[players[pi].id]); if (n > best) { best = n; bi = i; } });
    order = order.slice(bi).concat(order.slice(0, bi));
    starterNote = `${players[order[0]].name} has the biggest set (${best} tiles) and goes first.`;
  }
  return {
    players, order, turn: 0, bag, hands, board: [], scores,
    log: [], lastMove: [], passes: 0, status: 'playing', winner: [], version: 1, starterNote,
  };
}

export const currentPlayer = s => s.players[s.order[s.turn]];

function endTurn(s) {
  s.turn = (s.turn + 1) % s.order.length;
  s.version++;
}

function finish(s) {
  s.status = 'over';
  const max = Math.max(...s.players.map(p => s.scores[p.id]));
  s.winner = s.players.filter(p => s.scores[p.id] === max).map(p => p.id);
}

// Returns {ok, reason, eval}
export function applyPlay(s, placements) {
  const p = currentPlayer(s);
  const hand = s.hands[p.id];
  const board = boardFromList(s.board);
  for (const pl of placements) if (!hand.includes(pl.t)) return { ok: false, reason: 'Tile not in hand' };
  const ev = evaluate(board, placements);
  if (!ev.ok) return { ok: false, reason: ev.reason, eval: ev };
  for (const pl of placements) {
    hand.splice(hand.indexOf(pl.t), 1);
    s.board.push([pl.x, pl.y, pl.t]);
  }
  let bonus = 0;
  while (hand.length < HAND_SIZE && s.bag.length) hand.push(s.bag.pop());
  if (!hand.length && !s.bag.length) bonus = FINISH_BONUS;
  s.scores[p.id] += ev.score + bonus;
  s.lastMove = placements.map(pl => [pl.x, pl.y]);
  s.passes = 0;
  s.log.push({ p: p.id, kind: 'play', score: ev.score, tiles: placements.length, sixfolds: ev.sixfolds, bonus, cells: s.lastMove, at: Date.now() });
  if (s.log.length > 200) s.log.splice(0, s.log.length - 200);
  if (bonus) { finish(s); s.version++; } else endTurn(s);
  return { ok: true, eval: ev, bonus };
}

export function applySwap(s, tiles) {
  const p = currentPlayer(s);
  const hand = s.hands[p.id];
  if (!tiles.length) return { ok: false, reason: 'Pick tiles to swap' };
  if (tiles.length > s.bag.length) return { ok: false, reason: `Only ${s.bag.length} tiles left in the bag` };
  for (const t of tiles) hand.splice(hand.indexOf(t), 1);
  for (let i = 0; i < tiles.length; i++) hand.push(s.bag.pop());
  s.bag.push(...tiles);
  shuffle(s.bag);
  s.passes = 0;
  s.lastMove = [];
  s.log.push({ p: p.id, kind: 'swap', score: 0, tiles: tiles.length, at: Date.now() });
  endTurn(s);
  return { ok: true };
}

// Only allowed when the bag is empty and you can't (or won't) play
export function applyPass(s) {
  const p = currentPlayer(s);
  s.passes++;
  s.lastMove = [];
  s.log.push({ p: p.id, kind: 'pass', score: 0, at: Date.now() });
  if (s.passes >= s.order.length) { finish(s); s.version++; s.endNote = 'Nobody could move, so the game is over.'; }
  else endTurn(s);
  return { ok: true };
}

// End a game early (everyone agreed, or nobody could move)
export function endGame(s, note) {
  finish(s);
  s.endNote = note;
  s.version++;
}
