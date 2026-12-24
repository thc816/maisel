// Maisel — screens, hand, turns, score keeper and online play.
import * as R from './rules.js';
import { THEMES, tileSVG } from './tiles.js';
import { getCloud, gamePath, myIndex, newCode, playerIn, transact } from './store.js';
import { sound, clack, whoosh, ding } from './sound.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ================= settings & theme ================= */
const settings = { handPos: 'bottom', theme: 'classic', table: '', tile: '', hints: true, sounds: true, ...load('sixfold.settings', {}) };
sound.on = settings.sounds;
const saveSettings = () => save('sixfold.settings', settings);
function theme() {
  const t = THEMES.find(x => x.id === settings.theme) || THEMES[0];
  return { tile: settings.tile || t.tile, table: settings.table || t.table };
}
function applySettings() {
  document.documentElement.style.setProperty('--tile', theme().tile);
  $('stage').classList.toggle('hand-top', settings.handPos === 'top');
  if (board) { board.setTheme(theme()); }
  if (app.screen === 'game') refresh();
  renderHero();
}

/* ================= app state ================= */
const app = {
  screen: 'home',
  mode: null,       // 'local' | 'online'
  g: null,          // game state (see rules.js)
  pending: [],      // tiles placed this turn, not yet played: [{x,y,t}]
  order: {},        // player id -> tile ids in the order shown in their hand
  sel: null,        // tile selected by tap
  swap: null,       // Set of tiles chosen to swap
  revealed: false,  // one-device play: current player's tiles are showing
  ev: null,         // evaluation of pending tiles
  busy: false,
  cloud: null, uid: null, code: null, unsub: null,
  score: null,      // score keeper state
  setup: null,      // setup wizard state
  animateNext: false,
};
let board = null;

function snapshotState() {
  return {
    screen: app.screen,
    local: app.mode === 'local' && app.g ? { g: app.g, order: app.order, pending: app.pending } : null,
    score: app.score,
    code: app.mode === 'online' ? app.code : null,
  };
}
function persist() {
  if (app.mode === 'local' && app.g) save('sixfold.local', { g: app.g, order: app.order });
  if (app.score) save('sixfold.score', app.score);
  if (app.mode === 'online' && app.code) save('sixfold.order.' + app.code, app.order);
}

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
  app.screen = id;
  if (id !== 'game') $('bubble').style.display = 'none';
}
function goHome() {
  if (app.unsub) { app.unsub(); app.unsub = null; }
  if (app.mode === 'online') { app.mode = null; app.g = null; }
  closeModal();
  show('home');
  renderResume();
}

let toastTimer;
// A finished line of six is a "Maisel"; two at once is a "Double Maisel".
const maiselWord = n => (n >= 2 ? (n === 2 ? 'Double ' : 'Triple ') : '') + 'Maisel';

// Big celebration card over everything, for a Maisel. Tap to dismiss.
let cheerTimer;
function cheer(title, sub) {
  const el = $('cheer');
  const c = Math.floor(Math.random() * 6);
  el.innerHTML = `<div class="cheer-card"><div class="cheer-row">${[0, 1, 2, 3, 4, 5].map(sh => `<div class="ctile" style="animation-delay:${sh * 70}ms">${tileSVG(c * 6 + sh, theme().tile)}</div>`).join('')}</div>
    <h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  clearTimeout(cheerTimer);
  cheerTimer = setTimeout(() => el.classList.remove('on'), 4200);
  el.onclick = () => { clearTimeout(cheerTimer); el.classList.remove('on'); };
}

function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

/* ================= modal ================= */
function openModal(html, onBind) {
  $('sheet').innerHTML = html;
  $('modal').classList.add('on');
  onBind?.($('sheet'));
}
let onModalClose = null; // clean-up for a dialog that is waiting on something
function closeModal() { $('modal').classList.remove('on'); const f = onModalClose; onModalClose = null; f?.(); }
const head = title => `<div class="sheet-head"><h2>${title}</h2><button class="icon-btn" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;

/* ================= home ================= */
function renderHero() {
  const spots = [[4, 30, -16, 5], [22, 6, 10, 20], [44, 22, -5, 27], [66, 4, 14, 10], [84, 28, -10, 33], [12, 64, 8, 15], [36, 60, -12, 2], [60, 56, 6, 22], [80, 70, -6, 8]];
  $('hero').innerHTML = spots.map(([l, t, r, id], i) =>
    `<div class="htile" style="left:${l}%;top:${t}%;transform:translate(-20%,0) rotateX(30deg) rotate(${r}deg);animation-delay:${-i * 0.7}s">${tileSVG(id, theme().tile)}</div>`).join('');
}
function renderResume() {
  const saved = load('sixfold.local', null);
  const sc = load('sixfold.score', null);
  const b = $('resumeBtn');
  if (saved?.g?.status === 'playing') {
    b.hidden = false;
    $('resumeSub').textContent = 'One device · ' + saved.g.players.map(p => p.name).join(', ');
    b.onclick = () => resumeLocal(saved);
  } else if (sc && !sc.over && sc.turns?.length) {
    b.hidden = false;
    $('resumeSub').textContent = 'Score keeper · ' + sc.players.join(', ');
    b.onclick = () => { app.score = sc; show('score'); renderScore(); };
  } else b.hidden = true;
}

/* ================= setup wizard ================= */
function openSetup(kind) {
  const last = load('sixfold.lastPlayers', { n: 2, names: [] });
  app.setup = { kind, step: 0, n: last.n || 2, names: [0, 1, 2, 3].map(i => last.names[i] || ''), order: null, official: true };
  $('setupTitle').textContent = kind === 'score' ? 'Score keeper' : 'Play on one device';
  show('setup');
  renderSetup();
}
function renderSetup() {
  const s = app.setup, b = $('setupBody');
  const steps = `<div class="steps">${[0, 1, 2].map(i => `<i class="${i <= s.step ? 'on' : ''}"></i>`).join('')}</div>`;
  if (s.step === 0) {
    b.innerHTML = steps + `<h2>How many players?</h2><p class="muted">Two to four people.</p>
      <div class="seg" id="nSeg" style="margin-top:12px">${[2, 3, 4].map(n => `<button class="${n === s.n ? 'on' : ''}" data-n="${n}" style="min-height:64px;font-size:26px;font-family:var(--head)">${n}</button>`).join('')}</div>
      <div class="foot-actions"><button class="btn primary" id="next">Next</button></div>`;
    b.querySelectorAll('[data-n]').forEach(x => x.onclick = () => { s.n = +x.dataset.n; renderSetup(); });
  } else if (s.step === 1) {
    b.innerHTML = steps + `<h2>Who’s playing?</h2><p class="muted">Enter each player’s name.</p><div style="margin-top:12px">
      ${Array.from({ length: s.n }, (_, i) => `<div class="field"><label for="nm${i}">Player ${i + 1}</label><input id="nm${i}" maxlength="16" autocomplete="off" value="${esc(s.names[i])}" placeholder="Player ${i + 1}"></div>`).join('')}</div>
      <div class="foot-actions"><button class="btn" id="back">Back</button><button class="btn primary" id="next">Next</button></div>`;
    b.querySelectorAll('input').forEach((inp, i) => inp.oninput = () => { s.names[i] = inp.value; });
    b.querySelector('input')?.focus();
  } else {
    if (!s.order) s.order = Array.from({ length: s.n }, (_, i) => s.names[i].trim() || `Player ${i + 1}`);
    b.innerHTML = steps + `<h2>Order of play</h2><p class="muted">Move players up or down. Play goes from top to bottom, then repeats.</p>
      <div class="order-list">${s.order.map((nm, i) => `<div class="order-row"><b>${i + 1}</b><span>${esc(nm)}</span>
        <button class="icon-btn" data-up="${i}" aria-label="Move ${esc(nm)} up" ${i ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg></button>
        <button class="icon-btn" data-down="${i}" aria-label="Move ${esc(nm)} down" ${i < s.order.length - 1 ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button></div>`).join('')}</div>
      <button class="btn ghost" id="mix">Mix up the order</button>
      ${s.kind === 'local' ? `<div class="sect">Who goes first?</div>
        <label class="option"><input type="radio" name="first" value="1" ${s.official ? 'checked' : ''}><span><b>Biggest set goes first</b><br><span class="muted">After dealing, whoever can play the most tiles at once starts. Play then follows this order.</span></span></label>
        <label class="option"><input type="radio" name="first" value="0" ${s.official ? '' : 'checked'}><span><b>Top of the list goes first</b></span></label>` : ''}
      <div class="foot-actions"><button class="btn" id="back">Back</button><button class="btn primary" id="next">${s.kind === 'score' ? 'Start scoring' : 'Deal tiles'}</button></div>`;
    b.querySelectorAll('[data-up]').forEach(x => x.onclick = () => { const i = +x.dataset.up; [s.order[i - 1], s.order[i]] = [s.order[i], s.order[i - 1]]; renderSetup(); });
    b.querySelectorAll('[data-down]').forEach(x => x.onclick = () => { const i = +x.dataset.down; [s.order[i + 1], s.order[i]] = [s.order[i], s.order[i + 1]]; renderSetup(); });
    b.querySelector('#mix').onclick = () => { R.shuffle(s.order); renderSetup(); };
    b.querySelectorAll('[name=first]').forEach(x => x.onchange = () => { s.official = x.value === '1'; });
  }
  const back = b.querySelector('#back');
  if (back) back.onclick = () => { s.step--; if (s.step < 2) s.order = null; renderSetup(); };
  b.querySelector('#next').onclick = () => {
    if (s.step < 2) { s.step++; renderSetup(); return; }
    save('sixfold.lastPlayers', { n: s.n, names: s.names });
    if (s.kind === 'score') {
      app.score = { players: s.order.slice(), turns: [], over: false, wentOut: null, input: '', edit: null };
      show('score'); renderScore(); persist();
    } else {
      const players = s.order.map((name, i) => ({ id: 'p' + i, name }));
      startLocal(R.startGame(players, { officialStart: s.official }));
    }
  };
}

/* ================= score keeper ================= */
function scoreTotals(sc) {
  const n = sc.players.length;
  return sc.players.map((_, p) => sc.turns.reduce((a, t, i) => a + (i % n === p ? t.pts : 0), 0) + (sc.wentOut === p ? R.FINISH_BONUS : 0));
}
function renderScore() {
  const sc = app.score, n = sc.players.length;
  const tot = scoreTotals(sc);
  const max = Math.max(...tot);
  const cur = sc.edit != null ? sc.edit % n : sc.turns.length % n;
  const typed = sc.input !== '' ? +sc.input : null;
  $('totals').innerHTML = sc.players.map((nm, p) => `<div class="tot ${!sc.over && p === cur ? 'turn' : ''}">
      <div class="nm">${esc(nm)}</div><div class="sc">${tot[p]}</div>
      <div class="lead">${!sc.over && p === cur && typed != null && sc.edit == null ? '+' + typed : max > 0 && tot[p] === max ? (sc.over ? 'Winner' : 'Leading') : ''}</div></div>`).join('');
  const rounds = Math.max(1, Math.ceil((sc.turns.length + (sc.over ? 0 : 1)) / n));
  let rows = '';
  for (let r = 0; r < rounds; r++) {
    rows += `<tr><td class="rn">${r + 1}</td>`;
    for (let p = 0; p < n; p++) {
      const i = r * n + p, t = sc.turns[i];
      if (t) rows += `<td><button data-i="${i}" class="${t.swap ? 'sw' : ''}" style="${sc.edit === i ? 'outline:2px solid var(--accent)' : ''}" aria-label="Edit ${esc(sc.players[p])} round ${r + 1}">${t.swap ? 'Swap' : t.pts}</button></td>`;
      else if (i === sc.turns.length && !sc.over) rows += `<td><button class="cur" disabled>${typed != null && sc.edit == null ? typed : '…'}</button></td>`;
      else rows += '<td></td>';
    }
    rows += '</tr>';
  }
  if (sc.wentOut != null) rows += `<tr><td class="rn">+</td>${sc.players.map((_, p) => `<td class="muted" style="font-size:13px">${p === sc.wentOut ? '+6 out first' : ''}</td>`).join('')}</tr>`;
  $('sheetGrid').innerHTML = `<table><thead><tr><th>#</th>${sc.players.map(nm => `<th>${esc(nm)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  $('sheetGrid').querySelectorAll('[data-i]').forEach(bn => bn.onclick = () => { if (sc.over) return; sc.edit = sc.edit === +bn.dataset.i ? null : +bn.dataset.i; sc.input = ''; renderScore(); });
  const g = $('sheetGrid'); if (sc.edit == null) g.scrollTop = g.scrollHeight;

  const pad = $('pad');
  if (sc.over) {
    const best = sc.players.filter((_, p) => tot[p] === max);
    pad.innerHTML = `<div class="pad-top"><div class="who">${best.length > 1 ? 'Tie: ' + best.map(esc).join(' & ') : esc(best[0]) + ' wins!'}</div></div>
      <div class="actions"><button class="btn" id="unfinish">Reopen scores</button><button class="btn primary" id="again">New game</button></div>`;
    pad.querySelector('#unfinish').onclick = () => { sc.over = false; sc.wentOut = null; renderScore(); persist(); };
    pad.querySelector('#again').onclick = () => openSetup('score');
    persist();
    return;
  }
  const editing = sc.edit != null;
  pad.innerHTML = `<div class="pad-top"><div class="who">${editing ? `Change ${esc(sc.players[cur])}, round ${Math.floor(sc.edit / n) + 1}` : esc(sc.players[cur]) + '’s turn'}</div>
      <div class="disp">${sc.input || '0'}</div></div>
    <div class="keys">
      ${[1, 2, 3].map(k => `<button class="btn" data-k="${k}">${k}</button>`).join('')}<button class="btn sm" data-k="del" aria-label="Delete digit">⌫</button>
      ${[4, 5, 6].map(k => `<button class="btn" data-k="${k}">${k}</button>`).join('')}<button class="btn sm" data-k="swap" style="color:#8fc8ff">Swap</button>
      ${[7, 8, 9].map(k => `<button class="btn" data-k="${k}">${k}</button>`).join('')}<button class="btn sm" data-k="undo">${editing ? 'Cancel' : 'Undo'}</button>
      <button class="btn" data-k="0">0</button><button class="btn sm" data-k="fin">Finish</button><button class="btn primary wide" data-k="ok">${editing ? 'Save' : 'Enter'}</button>
    </div>`;
  pad.querySelectorAll('[data-k]').forEach(bn => bn.onclick = () => scoreKey(bn.dataset.k));
  persist();
}
function scoreKey(k) {
  const sc = app.score;
  if (/^\d$/.test(k)) { if (sc.input.length < 3) sc.input = (sc.input + k).replace(/^0+(?=\d)/, ''); }
  else if (k === 'del') sc.input = sc.input.slice(0, -1);
  else if (k === 'ok' || k === 'swap') {
    const entry = k === 'swap' ? { pts: 0, swap: true } : { pts: +(sc.input || 0), swap: false };
    if (sc.edit != null) { sc.turns[sc.edit] = entry; sc.edit = null; } else sc.turns.push(entry);
    sc.input = '';
  } else if (k === 'undo') {
    if (sc.edit != null) sc.edit = null;
    else if (sc.input) sc.input = '';
    else if (sc.turns.length) { const t = sc.turns.pop(); toast(`Removed ${sc.players[sc.turns.length % sc.players.length]}’s ${t.swap ? 'swap' : t.pts}`); }
  } else if (k === 'fin') {
    openModal(head('Finish the game') + `<p>Who used up all their tiles first? They get ${R.FINISH_BONUS} bonus points.</p>
      <div class="agree-list">${sc.players.map((nm, p) => `<button class="btn" data-p="${p}">${esc(nm)}</button>`).join('')}<button class="btn ghost" data-p="-1">Nobody — just finish</button></div>`, el => {
      el.querySelectorAll('[data-p]').forEach(bn => bn.onclick = () => { const p = +bn.dataset.p; sc.wentOut = p >= 0 ? p : null; sc.over = true; sc.input = ''; sc.edit = null; closeModal(); renderScore(); });
    });
    return;
  }
  renderScore();
}

/* ================= one-device play ================= */
function startLocal(g) {
  app.mode = 'local'; app.g = g; app.order = {}; app.pending = []; app.sel = null; app.swap = null; app.revealed = false;
  for (const p of g.players) app.order[p.id] = g.hands[p.id].slice();
  openGame().then(() => { board.fit(); showCover(g.starterNote || ''); });
  persist();
}
function resumeLocal(saved) {
  app.mode = 'local'; app.g = saved.g; app.order = saved.order || {}; app.pending = saved.pending || []; app.sel = null; app.swap = null; app.revealed = false;
  openGame().then(() => { board.fit(); showCover('Welcome back.'); });
}
function showCover(msg) {
  const name = R.currentPlayer(app.g).name;
  const c = $('cover');
  c.innerHTML = `<div class="card">${msg ? `<p class="muted">${esc(msg)}</p>` : ''}<h2>Pass to ${esc(name)}</h2>
    <p>Only ${esc(name)} should look at the tiles.</p>
    <button class="btn primary" id="reveal">I’m ${esc(name)} — show my tiles</button></div>`;
  c.classList.add('on');
  $('bubble').style.display = 'none';
  c.querySelector('#reveal').onclick = () => { app.revealed = true; c.classList.remove('on'); refresh(); };
}
function afterLocalTurn(msg) {
  persist();
  if (app.g.status === 'over') { app.revealed = false; refresh(); showGameOver(); return; }
  app.revealed = false;
  refresh();
  showCover(msg);
  ding(0.35);
}

/* ================= game screen ================= */
async function openGame() {
  show('game');
  applySettings();
  $('cover').classList.remove('on');
  if (!board) {
    const el = $('board');
    const note = document.createElement('p');
    note.className = 'muted'; note.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;margin:0';
    note.textContent = 'Setting up the table…';
    el.append(note);
    try {
      const { Board3D } = await import('./board3d.js');
      board = new Board3D(el);
      board.setTheme(theme());
      board.onCellTap = onCellTap;
      board.onPendingDrag = onPendingDown;
      board.onFrame = positionBubble;
      note.remove();
    } catch (e) {
      note.textContent = 'The 3D table could not load. Check your connection and reload.';
      throw e;
    }
  }
  app.animateNext = false;
  refresh();
}

const viewerId = () => {
  if (!app.g) return null;
  if (app.mode === 'online') return app.uid;
  return app.revealed ? R.currentPlayer(app.g).id : null;
};
const isMyTurn = () => app.g?.status === 'playing' && !!viewerId() && R.currentPlayer(app.g).id === viewerId();
const bmap = () => R.boardFromList(app.g.board);
function handOrder(pid) {
  const hand = app.g.hands?.[pid] || [];
  const o = (app.order[pid] || []).filter(t => hand.includes(t));
  for (const t of hand) if (!o.includes(t)) o.push(t);
  app.order[pid] = o;
  return o;
}
const handTiles = pid => handOrder(pid).filter(t => !app.pending.some(p => p.t === t));
const cellFree = (x, y, m = bmap()) => !m.has(R.key(x, y)) && !app.pending.some(p => p.x === x && p.y === y);

function refresh() {
  if (!app.g || app.screen !== 'game' || !board) return;
  app.ev = app.pending.length ? R.evaluate(bmap(), app.pending) : null;
  renderChips();
  renderHand();
  renderActions();
  const recent = R.recentMoves(app.g, viewerId());
  board.setBoard(app.g.board, recent.flatMap(m => m.cells), app.animateNext);
  renderRecent(recent);
  app.animateNext = false;
  board.setPending(app.pending, !app.ev ? 'neutral' : app.ev.ok ? 'good' : 'bad');
  const hintTile = app.sel;
  board.setHints(settings.hints && hintTile != null && viewerId() ? R.legalSpots(bmap(), app.pending, hintTile) : []);
  renderBanner();
  persist();
}

// "Lily played 3 tiles · +7", with a key to the pink frames. Tap to slide the table there.
function moveText(l) {
  const who = app.mode === 'online' && l.p === app.uid ? 'You' : app.g.players.find(p => p.id === l.p)?.name || 'Someone';
  if (l.kind === 'swap') return `${who} swapped ${plural(l.tiles, 'tile')}`;
  if (l.kind === 'pass') return `${who} passed`;
  return `${who} played ${plural(l.tiles, 'tile')} · +${l.score + (l.bonus || 0)}`;
}
function renderRecent(moves) {
  const el = $('recent');
  el.innerHTML = moves.map((m, i) => `<button data-i="${i}" class="${m.cells.length ? '' : 'none'}"><i></i><span>${esc(moveText(m))}</span></button>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => board.focus(moves[+b.dataset.i].cells));
}

function renderChips() {
  const g = app.g, cur = R.currentPlayer(g);
  $('chips').innerHTML = g.order.map(i => g.players[i]).map(p => `<div class="chip ${g.status === 'playing' && p.id === cur.id ? 'turn' : ''}">
    <span class="dot"></span><div><div class="nm">${esc(p.name)}${app.mode === 'online' && p.id === app.uid ? ' (you)' : ''}</div><div class="cnt">${plural(g.hands[p.id]?.length ?? 0, 'tile')}</div></div>
    <span class="sc">${g.scores[p.id]}</span></div>`).join('');
  $('bagCount').textContent = g.bag.length;
}

function renderHand() {
  const el = $('hand');
  const pid = viewerId();
  if (!pid) {
    el.innerHTML = Array.from({ length: R.HAND_SIZE }, () => '<div class="htile back"></div>').join('');
    return;
  }
  el.innerHTML = handTiles(pid).map(t => `<div class="htile ${app.sel === t ? 'sel' : ''} ${app.swap?.has(t) ? 'swap' : ''}" data-t="${t}" role="button" tabindex="0" aria-label="${R.tileName(t)}">${tileSVG(t, theme().tile)}</div>`).join('');
}

function setStatus(text, cls = '') { const s = $('status'); s.textContent = text; s.className = 'status ' + cls; }

function renderActions() {
  const g = app.g, a = $('actions');
  const mine = isMyTurn();
  const cur = R.currentPlayer(g);
  $('shuffleBtn').disabled = !viewerId();
  $('recallBtn').disabled = !app.pending.length;
  if (g.status === 'over') {
    setStatus('Game over');
    a.innerHTML = `<button class="btn primary" id="resultsBtn">See results</button>`;
    a.querySelector('#resultsBtn').onclick = showGameOver;
    return;
  }
  if (app.swap) {
    setStatus(`Tap the tiles to trade in (${g.bag.length} left in the bag)`);
    a.innerHTML = `<button class="btn" id="cancelSwap">Cancel</button><button class="btn primary" id="doSwap" ${app.swap.size && !app.busy ? '' : 'disabled'}>Swap ${plural(app.swap.size, 'tile')}</button>`;
    a.querySelector('#cancelSwap').onclick = () => { app.swap = null; refresh(); };
    a.querySelector('#doSwap').onclick = doSwap;
    return;
  }
  const ev = app.ev;
  if (!viewerId()) setStatus(`${cur.name}’s turn`);
  else if (ev && !ev.ok) setStatus(ev.reason, 'bad');
  else if (ev && ev.ok) setStatus(`This move scores ${ev.score}${ev.sixfolds ? ` — ${maiselWord(ev.sixfolds)}!` : ''}${mine ? '' : ' (when it’s your turn)'}`, 'good');
  else if (!mine) setStatus(`Waiting for ${cur.name}… you can plan your move meanwhile`);
  else if (!g.board.length) setStatus(g.starterNote ? `${g.starterNote} Drag tiles onto the table.` : 'Drag tiles onto the table to start.');
  else setStatus(`${app.mode === 'online' ? 'Your' : cur.name + ', your'} turn — drag tiles to the board, or tap a tile then a spot`);

  const bagEmpty = !g.bag.length;
  a.innerHTML = `<button class="btn" id="swapBtn" ${mine && !app.busy ? '' : 'disabled'}>${bagEmpty ? 'Pass' : 'Swap'}</button>
    <button class="btn good" id="playBtn" ${mine && ev?.ok && !app.busy ? '' : 'disabled'}>${ev?.ok ? `Play +${ev.score}` : 'Play'}</button>`;
  a.querySelector('#swapBtn').onclick = bagEmpty ? doPass : () => { app.pending = []; app.sel = null; app.swap = new Set(); refresh(); };
  a.querySelector('#playBtn').onclick = doPlay;
}

function positionBubble() {
  const b = $('bubble');
  if (app.screen !== 'game' || $('cover').classList.contains('on') || $('modal').classList.contains('on')) { b.style.display = 'none'; return; }
  let cell, ev;
  if (drag?.cell) { cell = drag.cell; ev = drag.ev; }
  else if (app.pending.length && app.ev && !drag) { cell = app.pending[app.pending.length - 1]; ev = app.ev; }
  if (!cell || !ev) { b.style.display = 'none'; return; }
  const p = board.toScreen(cell.x, cell.y);
  const r = $('board').getBoundingClientRect();
  if (p.behind || p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom + 40) { b.style.display = 'none'; return; }
  b.style.display = 'block';
  b.style.left = p.x + 'px';
  b.style.top = (p.y - 6) + 'px';
  const txt = ev.ok ? `+${ev.score}${ev.sixfolds ? ` ${maiselWord(ev.sixfolds)}!` : ''}` : 'Not allowed';
  if (b.textContent !== txt) b.textContent = txt;
  b.className = 'bubble' + (ev.ok ? (ev.sixfolds ? ' big' : '') : ' bad');
}

/* ---------- tapping and dragging tiles ---------- */
let drag = null;

function onHandDown(e) {
  const tEl = e.target.closest('.htile');
  if (!tEl || tEl.classList.contains('back') || app.busy || drag) return;
  const t = +tEl.dataset.t;
  if (app.swap) { app.swap.has(t) ? app.swap.delete(t) : app.swap.add(t); renderHand(); renderActions(); return; }
  e.preventDefault();
  waitForDrag(e, ev => startDrag(t, ev, tEl), () => { app.sel = app.sel === t ? null : t; refresh(); });
}
function onPendingDown(i, e) {
  if (app.busy || app.swap || drag) return;
  const p = app.pending[i];
  waitForDrag(e, ev => { app.pending.splice(app.pending.indexOf(p), 1); refresh(); startDrag(p.t, ev, null); },
    () => { app.pending.splice(app.pending.indexOf(p), 1); whoosh(); refresh(); });
}
// Distinguish a tap from a drag: run onDrag once the pointer moves 6px, else onTap.
function waitForDrag(e, onDrag, onTap) {
  const sx = e.clientX, sy = e.clientY, id = e.pointerId;
  const move = ev => { if (ev.pointerId === id && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) { done(); onDrag(ev); } };
  const up = ev => { if (ev.pointerId === id) { done(); onTap(); } };
  const done = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', done); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', done);
}

function startDrag(t, e, srcEl) {
  const pid = viewerId();
  if (!pid || drag) return;
  const fromBoard = !srcEl;
  app.sel = null;
  const ghost = document.createElement('div');
  ghost.className = 'htile drag-ghost';
  ghost.innerHTML = tileSVG(t, theme().tile);
  ghost.style.setProperty('--ts', $('hand').querySelector('.htile')?.offsetWidth + 'px');
  document.body.append(ghost);
  if (!srcEl) { // coming from the board: give it a slot in the hand while dragging
    renderHand();
    srcEl = $('hand').querySelector(`[data-t="${t}"]`);
  }
  srcEl?.classList.add('dragging');
  drag = { t, srcEl, ghost, cell: null, ev: null, overHand: false, id: e.pointerId };
  const size = ghost.offsetWidth;
  const m = bmap();
  if (settings.hints) board.setHints(R.legalSpots(m, app.pending, t));
  const moveTo = (x, y) => { ghost.style.transform = `translate(${x - size / 2}px,${y - size / 2}px) scale(1.12)`; };
  moveTo(e.clientX, e.clientY);

  const move = ev => {
    if (ev.pointerId !== drag.id) return;
    moveTo(ev.clientX, ev.clientY);
    const dock = $('dock').getBoundingClientRect();
    drag.overHand = ev.clientY >= dock.top && ev.clientY <= dock.bottom;
    $('hand').classList.toggle('drop', drag.overHand);
    if (drag.overHand) {
      drag.cell = null; drag.ev = null;
      board.setGhost(null);
      ghost.classList.remove('over-board');
      if (srcEl) { // live reorder inside the hand
        const hand = $('hand');
        const others = [...hand.children].filter(c => c !== srcEl);
        const before = others.find(c => { const r = c.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
        if (before) { if (srcEl.nextSibling !== before) hand.insertBefore(srcEl, before); } else if (hand.lastChild !== srcEl) hand.append(srcEl);
      }
      return;
    }
    const cell = board.cellAt(ev.clientX, ev.clientY);
    if (cell && cellFree(cell.x, cell.y, m)) {
      if (!drag.cell || drag.cell.x !== cell.x || drag.cell.y !== cell.y) {
        drag.cell = cell;
        drag.ev = R.evaluate(m, [...app.pending, { x: cell.x, y: cell.y, t }]);
        board.setGhost(cell, t);
      }
      ghost.classList.add('over-board');
    } else {
      drag.cell = null; drag.ev = null;
      board.setGhost(null);
      ghost.classList.remove('over-board');
    }
  };
  const up = ev => {
    if (ev.pointerId !== drag.id) return;
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    ghost.remove();
    board.setGhost(null);
    $('hand').classList.remove('drop');
    if (drag.cell) { app.pending.push({ x: drag.cell.x, y: drag.cell.y, t }); clack(); }
    else if (fromBoard) whoosh();
    if (drag.cell) { /* placed */ } else if (drag.overHand) {
      const o = handOrder(pid);
      const shown = [...$('hand').children].map(c => +c.dataset.t);
      app.order[pid] = shown.concat(o.filter(x => !shown.includes(x)));
    }
    drag = null;
    refresh();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}

function onCellTap(cell) {
  if (app.sel == null || !viewerId() || app.swap) return;
  if (!cellFree(cell.x, cell.y)) return;
  app.pending.push({ x: cell.x, y: cell.y, t: app.sel });
  clack();
  app.sel = null;
  refresh();
}

/* ---------- turn actions ---------- */
async function doPlay() {
  if (!app.ev?.ok || !isMyTurn()) return;
  const pending = app.pending.map(p => ({ ...p }));
  if (app.mode === 'local') {
    const name = R.currentPlayer(app.g).name;
    const res = R.applyPlay(app.g, pending);
    if (!res.ok) { toast(res.reason); return; }
    app.pending = []; app.sel = null;
    afterLocalTurn(`${name} scored ${res.eval.score}${res.eval.sixfolds ? ` with ${res.eval.sixfolds > 1 ? 'a ' + maiselWord(res.eval.sixfolds) : 'a Maisel'}` : ''}${res.bonus ? ` plus ${res.bonus} for going out first` : ''}.`);
    if (res.eval.sixfolds) cheer(`${name} made ${res.eval.sixfolds > 1 ? 'a ' + maiselWord(res.eval.sixfolds) : 'a Maisel'}!`, `+${res.eval.score} points`);
  } else {
    const score = app.ev.score;
    await onlineAct(doc => R.applyPlay(doc, pending).ok, `You scored ${score}!`);
  }
}
async function doSwap() {
  const tiles = [...(app.swap || [])];
  if (!tiles.length) return;
  if (app.mode === 'local') {
    const name = R.currentPlayer(app.g).name;
    const r = R.applySwap(app.g, tiles);
    if (!r.ok) { toast(r.reason); return; }
    app.swap = null;
    afterLocalTurn(`${name} swapped ${plural(tiles.length, 'tile')}.`);
  } else {
    await onlineAct(doc => R.applySwap(doc, tiles).ok, `Swapped ${plural(tiles.length, 'tile')}`);
  }
}
function doPass() {
  openModal(head('Pass your turn?') + `<p>The bag is empty, so you can’t swap. If every player passes in a row, the game ends.</p>
    <div class="foot-actions"><button class="btn" data-close>Keep playing</button><button class="btn primary" id="passOk">Pass</button></div>`, el => {
    el.querySelector('#passOk').onclick = async () => {
      closeModal();
      app.pending = [];
      if (app.mode === 'local') { const name = R.currentPlayer(app.g).name; R.applyPass(app.g); afterLocalTurn(`${name} passed.`); }
      else await onlineAct(doc => R.applyPass(doc).ok, 'You passed');
    };
  });
}

function renderBanner() {
  const b = $('banner'), g = app.g;
  const pr = app.mode === 'online' ? g.proposal : null;
  $('stage').classList.toggle('has-banner', !!pr);
  if (!pr) { b.classList.remove('on'); return; }
  const by = g.players.find(p => p.id === pr.by)?.name || 'Someone';
  const what = pr.action === 'restart' ? 'restart the game' : 'end the game now';
  const agreed = pr.agreed.includes(app.uid);
  const waiting = g.players.filter(p => !pr.agreed.includes(p.id)).map(p => p.name).join(', ');
  b.innerHTML = agreed
    ? `<p>Waiting for ${esc(waiting)} to agree to ${what}.</p><button class="btn" id="prNo">Cancel</button>`
    : `<p>${esc(by)} wants to ${what}. Everyone has to agree.</p><button class="btn" id="prNo">No thanks</button><button class="btn primary" id="prYes">Agree</button>`;
  b.classList.add('on');
  b.querySelector('#prNo').onclick = () => onlineMeta(doc => { doc.proposal = null; });
  b.querySelector('#prYes')?.addEventListener('click', () => onlineMeta(doc => {
    if (!doc.proposal) return false;
    if (!doc.proposal.agreed.includes(app.uid)) doc.proposal.agreed.push(app.uid);
    if (doc.players.every(p => doc.proposal.agreed.includes(p.id))) carryOut(doc, doc.proposal.action);
  }));
}
function carryOut(g, action) {
  if (action === 'restart') {
    const v = g.version || 0;
    const fresh = R.startGame(g.players, { officialStart: true });
    for (const k of Object.keys(fresh)) g[k] = fresh[k];
    g.version = v + 1; // keep versions moving forward for other devices
    g.endNote = null;
  } else R.endGame(g, 'The game was ended early — everyone agreed.');
  g.proposal = null;
}

/* ---------- game over ---------- */
function showGameOver() {
  const g = app.g;
  const ranked = g.players.slice().sort((a, b) => g.scores[b.id] - g.scores[a.id]);
  const win = g.winner || [];
  const names = g.players.filter(p => win.includes(p.id)).map(p => p.name);
  openModal(head(names.length > 1 ? 'It’s a tie!' : `${esc(names[0] || '')} wins!`) +
    `${g.endNote ? `<p class="muted">${esc(g.endNote)}</p>` : ''}
    <div class="rank">${ranked.map(p => `<div class="${win.includes(p.id) ? 'win' : ''}"><span>${esc(p.name)}</span><b>${g.scores[p.id]}</b></div>`).join('')}</div>
    <div class="foot-actions"><button class="btn" id="goHomeBtn">Home</button><button class="btn primary" id="againBtn">Play again</button></div>`, el => {
    el.querySelector('#goHomeBtn').onclick = goHome;
    el.querySelector('#againBtn').onclick = () => {
      closeModal();
      if (app.mode === 'local') startLocal(R.startGame(g.players, { officialStart: true }));
      else onlineMeta(doc => { if (doc.status === 'over') carryOut(doc, 'restart'); });
    };
  });
}

function showLog() {
  const g = app.g;
  const nm = id => g.players.find(p => p.id === id)?.name || '?';
  const rows = g.log.slice().reverse().map(l => {
    const what = l.kind === 'play' ? `played ${plural(l.tiles, 'tile')}${l.sixfolds ? ` · ${maiselWord(l.sixfolds)}!` : ''}${l.bonus ? ' · went out first' : ''}` : l.kind === 'swap' ? `swapped ${plural(l.tiles, 'tile')}` : 'passed';
    const when = new Date(l.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `<div><span><b>${esc(nm(l.p))}</b> ${what}<br><small class="muted">${when}</small></span><b>${l.kind === 'play' ? '+' + (l.score + (l.bonus || 0)) : '0'}</b></div>`;
  }).join('');
  openModal(head('History') + `<div class="log">${rows || '<p class="muted">No moves yet.</p>'}</div>`);
}

/* ================= settings ================= */
function openSettings() {
  const inGame = (app.screen === 'game' && app.g) || (app.screen === 'score' && app.score);
  const th = theme();
  openModal(head('Settings') + `
    <div class="sect">Your tiles go at the</div>
    <div class="seg" id="posSeg"><button data-pos="bottom" class="${settings.handPos === 'bottom' ? 'on' : ''}">Bottom</button><button data-pos="top" class="${settings.handPos === 'top' ? 'on' : ''}">Top</button></div>
    <div class="sect">Board colors</div>
    <div class="swatches">${THEMES.map(t => `<button class="swatch ${settings.theme === t.id && !settings.table && !settings.tile ? 'on' : ''}" data-th="${t.id}">
      <div class="mini" style="background:${t.table}">${[0, 13, 26].map(id => `<div class="htile" style="background:${t.tile}">${tileSVG(id, t.tile)}</div>`).join('')}</div>${t.name}</button>`).join('')}</div>
    <div class="sect">Or pick your own</div>
    <div class="row" style="margin-bottom:8px"><label for="cTable">Table</label><input type="color" id="cTable" value="${th.table}"></div>
    <div class="row"><label for="cTile">Tiles</label><input type="color" id="cTile" value="${th.tile}"></div>
    <div class="sect">Help</div>
    <label class="toggle"><span>Highlight spots where a selected tile fits</span><input type="checkbox" id="hintsT" ${settings.hints ? 'checked' : ''}></label>
    <label class="toggle"><span>Sounds</span><input type="checkbox" id="soundsT" ${settings.sounds ? 'checked' : ''}></label>
    <p class="muted" style="font-size:14px">Moving the board: drag with one finger to slide it, pinch to zoom, and twist or slide two fingers to turn and tilt it. The buttons on the board zoom, rotate, tilt and fit everything in view. With a mouse: drag to slide, right-drag to turn, scroll to zoom.</p>
    ${inGame ? `<div class="sect">This game</div><button class="btn danger" id="endBtn" style="width:100%">End or restart the game…</button>` : ''}`, el => {
    el.querySelectorAll('[data-pos]').forEach(b => b.onclick = () => { settings.handPos = b.dataset.pos; saveSettings(); applySettings(); openSettings(); });
    el.querySelectorAll('[data-th]').forEach(b => b.onclick = () => { settings.theme = b.dataset.th; settings.table = ''; settings.tile = ''; saveSettings(); applySettings(); openSettings(); });
    el.querySelector('#cTable').oninput = e => { settings.table = e.target.value; saveSettings(); applySettings(); };
    el.querySelector('#cTile').oninput = e => { settings.tile = e.target.value; saveSettings(); applySettings(); };
    el.querySelector('#hintsT').onchange = e => { settings.hints = e.target.checked; saveSettings(); refresh(); };
    el.querySelector('#soundsT').onchange = e => { settings.sounds = sound.on = e.target.checked; saveSettings(); clack(); };
    el.querySelector('#endBtn')?.addEventListener('click', chooseEnd);
  });
}

function chooseEnd() {
  openModal(head('End or restart?') + `<p>Everyone in the game has to agree.</p>
    <div class="agree-list"><button class="btn" data-a="restart">Restart with the same players</button><button class="btn danger" data-a="end">End the game now</button></div>`, el => {
    el.querySelectorAll('[data-a]').forEach(b => b.onclick = () => askAgreement(b.dataset.a));
  });
}
function askAgreement(action) {
  if (app.mode === 'online' && app.screen === 'game') {
    closeModal();
    onlineMeta(doc => { doc.proposal = { action, by: app.uid, agreed: [app.uid] }; if (doc.players.length === 1) carryOut(doc, action); });
    toast('Asked the other players');
    return;
  }
  const names = app.screen === 'score' ? app.score.players : app.g.players.map(p => p.name);
  const agreed = new Set();
  const what = action === 'restart' ? 'restart the game' : 'end the game';
  const draw = () => openModal(head(action === 'restart' ? 'Restart the game?' : 'End the game?') +
    `<p>Each player taps Agree to ${what}.</p><div class="agree-list">${names.map((n, i) => `<div class="agree-row"><span>${esc(n)}</span>${agreed.has(i) ? '<span class="ok">Agreed</span>' : `<button class="btn" data-i="${i}">Agree</button>`}</div>`).join('')}</div>
    <button class="btn ghost" data-close style="width:100%">Never mind</button>`, el => {
    el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
      agreed.add(+b.dataset.i);
      if (agreed.size < names.length) return draw();
      closeModal();
      if (app.screen === 'score') {
        const sc = app.score;
        if (action === 'restart') { app.score = { players: sc.players, turns: [], over: false, wentOut: null, input: '', edit: null }; }
        else { sc.over = true; sc.input = ''; sc.edit = null; }
        renderScore();
      } else if (action === 'restart') startLocal(R.startGame(app.g.players, { officialStart: true }));
      else { R.endGame(app.g, 'The game was ended early — everyone agreed.'); app.pending = []; persist(); refresh(); showGameOver(); }
    });
  });
  draw();
}

/* ================= rules ================= */
function showRules() {
  openModal(head('How to play') + `<div class="rules">
    <p>There are 108 tiles: six colors × six shapes, three of each. Everyone starts with six tiles. Score the most points to win.</p>
    <h3>On your turn, do one of these</h3>
    <ul><li><b>Play tiles</b> in one straight line. Every line on the board must be all one color or all one shape, with no repeats — so a line is never longer than six.</li>
    <li><b>Swap</b> some or all of your tiles for new ones from the bag. You score nothing that turn.</li></ul>
    <p>Tiles you play must touch the tiles already on the table, and must all sit in one row or column (they can join up with tiles already there).</p>
    <h3>Scoring</h3>
    <p>Score one point for every tile in each line you make or add to — including tiles that were already there. A tile can count twice if it’s part of two lines.</p>
    <p>Finishing a line of all six is a <b>Maisel</b>: 6 points for the line plus 6 bonus points. Everyone gets told when someone makes one.</p>
    <h3>Ending</h3>
    <p>When the bag runs out, keep playing without drawing. The first player to use up all their tiles gets 6 bonus points and the game ends.</p>
    <h3>Starting</h3>
    <p>The player who can play the most tiles at once goes first.</p>
    <h3>In this app</h3>
    <p>Drag tiles from your hand onto the table, or tap a tile and then a spot. The score for your move shows as you go, and illegal moves turn red with the reason. Tap a tile on the table to take it back. Drag tiles within your hand to rearrange them.</p></div>`);
}

/* ================= online play ================= */
async function openFriends(prefill = '') {
  show('friends');
  $('friendsTitle').textContent = 'Play with friends';
  const body = $('friendsBody');
  body.innerHTML = '<p class="muted">Connecting…</p>';
  const cloud = await getCloud();
  if (app.screen !== 'friends') return;
  if (!cloud) {
    body.innerHTML = `<h2>Can’t connect yet</h2><p>Playing with friends keeps the game online so everyone can take turns from their own device.</p>
      <p class="muted">${window.claude ? 'It works on this game’s shared link when you’re signed in to Claude. Everyone who plays needs to be invited to the link as an Editor so they can make moves.' : 'Check your internet connection and try again.'}</p>
      <button class="btn" data-home style="width:100%;margin-top:12px">Back</button>`;
    return;
  }
  app.cloud = cloud; app.uid = cloud.uid;
  const name = load('sixfold.myName', '');
  body.innerHTML = `
    <div class="field"><label for="fName">Your name</label><input id="fName" maxlength="16" value="${esc(name)}" placeholder="Your name" autocomplete="nickname"></div>
    <div class="sect">Start a new game</div>
    <div class="seg" id="seatSeg">${[2, 3, 4].map(n => `<button data-s="${n}" class="${n === 2 ? 'on' : ''}">${n} players</button>`).join('')}</div>
    <button class="btn primary" id="createBtn" style="width:100%;margin-top:10px">Create game</button>
    <div class="sect">Join a friend’s game</div>
    <div class="row"><input id="fCode" maxlength="5" placeholder="Game code" value="${esc(prefill)}" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800" autocomplete="off"><button class="btn" id="joinBtn">Join</button></div>
    <div class="sect">Your games</div><div id="myGames" class="log"><p class="muted">Loading…</p></div>
    <div class="sect">Change devices</div>
    <div class="agree-list" style="margin-top:0"><button class="btn" id="getGames">Bring my games to this device</button><button class="btn" id="sendGames">Send my games to another device</button></div>
    ${cloud.real ? '' : '<p class="muted" style="font-size:13px;margin-top:16px">Test mode: each browser tab acts as a separate device.</p>'}
    ${cloud.kind === 'firebase' && isIOS && !standalone ? '<p class="muted" style="font-size:13px;margin-top:16px">Tip: add this game to your Home Screen first and play from there. Games you join here in Safari stay in Safari.</p>' : ''}`;
  let seats = 2;
  body.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { seats = +b.dataset.s; body.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === b)); });
  const getName = () => { const n = $('fName').value.trim(); if (!n) { toast('Enter your name first'); $('fName').focus(); return null; } save('sixfold.myName', n); return n; };
  $('createBtn').onclick = async () => {
    const nm = getName(); if (!nm) return;
    try {
      let code;
      for (let i = 0; i < 5; i++) { code = newCode(); if (!(await cloud.db.doc(gamePath(code)).get()).exists) break; }
      await cloud.db.doc(gamePath(code)).set({ code, host: cloud.uid, seats, status: 'lobby', players: [{ id: cloud.uid, name: nm }], version: 0, createdAt: Date.now(), updatedAt: Date.now() });
      await cloud.db.doc(myIndex(cloud.uid) + '/' + code).set({ code, at: Date.now() });
      openOnline(code);
    } catch (e) { toast(errText(e)); }
  };
  $('joinBtn').onclick = async () => {
    const nm = getName(); if (!nm) return;
    const code = $('fCode').value.trim().toUpperCase();
    if (code.length !== 5) { toast('Game codes have 5 letters'); return; }
    try {
      await transact(cloud, code, doc => {
        if (doc.players.some(p => p.id === playerIn(doc, cloud.uid))) return true;
        if (doc.kind === 'link') throw new Error('That code is for moving games between devices.');
        if (doc.status !== 'lobby') throw new Error('That game has already started.');
        if (doc.players.length >= doc.seats) throw new Error('That game is full.');
        doc.players.push({ id: cloud.uid, name: nm });
      });
      await cloud.db.doc(myIndex(cloud.uid) + '/' + code).set({ code, at: Date.now() });
      openOnline(code);
    } catch (e) { toast(e.message === 'That game no longer exists.' ? 'No game with that code' : errText(e)); }
  };
  $('getGames').onclick = bringGames;
  $('sendGames').onclick = sendGames;
  listMyGames();
}
const errText = e => {
  if (e?.code === 'permission-denied') return 'That change isn’t allowed.';
  if (e?.code === 'unavailable') return 'Can’t reach the game — check your connection.';
  if (e?.code === 'invalid_argument') return 'You don’t have permission to save — ask the owner to invite you as an Editor.';
  return e?.message || 'Something went wrong. Try again.';
};

/* ---------- carrying games over to another device ----------
   The new device posts a short code. The device that already has the games enters it,
   which adds the new device to each game as the same player. Both can then play. */
async function bringGames() {
  const cloud = app.cloud, code = newCode(6), ref = cloud.db.doc(gamePath(code));
  try {
    await ref.set({ code, kind: 'link', status: 'lobby', players: [{ id: cloud.uid }], createdAt: Date.now() });
  } catch (e) { toast(errText(e)); return; }
  openModal(head('Bring your games here') + `<p>On the device you’ve been playing on, open <b>Play with friends</b>, tap <b>Send my games to another device</b> and enter this code:</p>
    <div style="font-family:var(--head);font-size:46px;font-weight:700;letter-spacing:.1em;text-align:center;color:var(--accent)">${code}</div>
    <p class="muted" style="text-align:center">Keep this open. Waiting for the other device…</p>`);
  let finished = false;
  const stop = ref.onSnapshot(async snap => {
    const d = snap.exists ? snap.data() : null;
    if (!d?.games || finished) return;
    finished = true;
    try {
      for (const c of d.games) await cloud.db.doc(myIndex(cloud.uid) + '/' + c).set({ code: c, at: Date.now() });
      if (d.name && !load('sixfold.myName', '')) save('sixfold.myName', d.name);
      closeModal();
      toast(`${plural(d.games.length, 'game')} ready on this device`);
      if (app.screen === 'friends') openFriends();
    } catch (e) { toast(errText(e)); }
  }, e => toast(errText(e)));
  onModalClose = () => { stop(); ref.delete().catch(() => {}); };
}
function sendGames() {
  openModal(head('Send your games') + `<p>On the other device, open <b>Play with friends</b> and tap <b>Bring my games to this device</b>. Enter the code it shows:</p>
    <div class="row"><input id="linkCode" maxlength="6" placeholder="6-letter code" aria-label="Code from the other device" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800" autocomplete="off"><button class="btn primary" id="linkGo">Send</button></div>
    <p class="muted" style="font-size:14px">Only use a code from your own device. It will be able to see your tiles and play your turns.</p>`, el => {
    el.querySelector('#linkGo').onclick = async e => {
      const btn = e.currentTarget, cloud = app.cloud, code = el.querySelector('#linkCode').value.trim().toUpperCase();
      if (code.length !== 6) { toast('The code has 6 letters'); return; }
      btn.disabled = true;
      try {
        const link = await cloud.db.doc(gamePath(code)).get();
        const to = link.exists && link.data().kind === 'link' ? link.data().players[0].id : null;
        if (!to) throw new Error('No device is showing that code');
        if (to === cloud.uid) throw new Error('That code is from this same device');
        const idx = await cloud.db.collection(myIndex(cloud.uid)).get();
        const sent = [];
        for (const { code: c } of idx.docs.map(d => d.data())) {
          const snap = await cloud.db.doc(gamePath(c)).get();
          if (!snap.exists || snap.data().status === 'over') continue;
          const r = await transact(cloud, c, doc => {
            const me = playerIn(doc, cloud.uid);
            if (!doc.players.some(p => p.id === me) || doc.players.some(p => p.id === to)) return false;
            (doc.devices ??= {})[to] = me;
          });
          if (r.ok) sent.push(c);
        }
        if (!sent.length) throw new Error('No games in progress to send');
        await transact(cloud, code, doc => { doc.players.push({ id: cloud.uid }); doc.games = sent; doc.name = load('sixfold.myName', ''); });
        closeModal();
        toast(`Sent ${plural(sent.length, 'game')}. You can play on either device.`, 4000);
      } catch (err) { toast(errText(err)); btn.disabled = false; }
    };
  });
}

async function listMyGames() {
  const box = $('myGames'), cloud = app.cloud;
  try {
    const idx = await cloud.db.collection(myIndex(cloud.uid)).get();
    const entries = idx.docs.map(d => d.data()).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, 20);
    if (!entries.length) { box.innerHTML = '<p class="muted">No games yet.</p>'; return; }
    const snaps = await Promise.all(entries.map(e => cloud.db.doc(gamePath(e.code)).get().catch(() => null)));
    if (app.screen !== 'friends') return;
    box.innerHTML = '';
    snaps.forEach((s, i) => {
      const code = entries[i].code;
      const g = s?.exists ? s.data() : null;
      const row = document.createElement('div');
      let st = 'Not found';
      if (g) {
        if (g.status === 'lobby') st = `Waiting to start · ${g.players.length}/${g.seats}`;
        else if (g.status === 'over') st = 'Finished';
        else { const c = g.players[g.order[g.turn]]; st = c.id === playerIn(g, cloud.uid) ? 'Your turn!' : `${c.name}’s turn`; }
      }
      row.innerHTML = `<span><b></b><br><small class="muted"></small></span>`;
      row.querySelector('b').textContent = g ? g.players.map(p => p.name).join(', ') : code;
      row.querySelector('small').textContent = `${code} · ${st}`;
      const open = document.createElement('button'); open.className = 'btn'; open.textContent = g ? 'Open' : 'Remove';
      open.onclick = () => g ? openOnline(code) : cloud.db.doc(myIndex(cloud.uid) + '/' + code).delete().then(listMyGames);
      row.append(open);
      box.append(row);
    });
  } catch (e) { box.innerHTML = '<p class="muted">Couldn’t load your games.</p>'; }
}

function openOnline(code) {
  if (app.unsub) app.unsub();
  app.mode = 'online'; app.code = code; app.g = null; app.pending = []; app.sel = null; app.swap = null;
  app.order = load('sixfold.order.' + code, {});
  const db = app.cloud.db;
  let first = true;
  const timer = setTimeout(() => toast('Can’t reach the game yet — still trying…', 4000), 10000);
  app.unsub = db.doc(gamePath(code)).onSnapshot(snap => {
    if (!snap.metadata.fromCache) clearTimeout(timer);
    if (!snap.exists) { if (!snap.metadata.fromCache) { toast('That game no longer exists.'); goHome(); } return; }
    onGameDoc(structuredClone(snap.data()), first);
    first = false;
  }, err => { clearTimeout(timer); toast('Lost connection to the game.'); console.warn(err); });
}

async function onGameDoc(doc, first) {
  const prev = app.g;
  if (prev && (doc.version ?? 0) < (prev.version ?? 0) && doc.status === prev.status) return; // stale
  app.g = doc;
  app.uid = playerIn(doc, app.cloud.uid);
  if (doc.status === 'lobby') { renderLobby(doc); return; }
  const fresh = newLogEntries(doc);
  if (app.screen !== 'game') { await openGame(); board.fit(); }
  const mine = doc.hands?.[app.uid] || [];
  const m = R.boardFromList(doc.board);
  if (prev && prev.version !== doc.version) {
    app.pending = app.pending.filter(p => mine.includes(p.t) && !m.has(R.key(p.x, p.y)));
    if (app.sel != null && !mine.includes(app.sel)) app.sel = null;
    const last = doc.log?.[doc.log.length - 1];
    if (last && last.p !== app.uid) {
      app.animateNext = true;
      if (last.kind === 'play') for (let i = 0; i < last.tiles; i++) clack(0.2 + i * 0.09);
    }
    if (doc.status === 'playing' && R.currentPlayer(doc).id === app.uid && !(prev.status === 'playing' && R.currentPlayer(prev).id === app.uid)) {
      toast(last && last.kind !== 'play' && last.p !== app.uid ? `${moveText(last)}. Your turn!` : 'Your turn!');
      ding(last?.kind === 'play' ? 0.9 : 0);
    }
  }
  if (doc.status === 'over' && (!prev || prev.status !== 'over') && !first) showGameOver();
  refresh();
  const big = fresh.filter(e => e.sixfolds).pop();
  if (big) {
    const who = big.p === app.uid ? 'You' : (doc.players.find(p => p.id === big.p)?.name || 'Someone');
    cheer(`${who} made ${big.sixfolds > 1 ? 'a ' + maiselWord(big.sixfolds) : 'a Maisel'}!`, `+${big.score} points`);
  }
}

// Moves this device hasn't shown yet (remembered per game, so a Maisel made
// while you were away is announced the next time you open the game).
function newLogEntries(doc) {
  const k = 'sixfold.seen.' + doc.code, log = doc.log || [];
  const seen = load(k, null);
  save(k, log.length);
  if (seen == null) return [];
  return log.slice(seen > log.length ? 0 : seen); // shorter log = the game was restarted
}

function renderLobby(g) {
  if (app.screen !== 'friends') show('friends');
  $('friendsTitle').textContent = 'Game ' + g.code;
  const host = g.host === app.uid;
  const hostName = g.players.find(p => p.id === g.host)?.name || 'the host';
  $('friendsBody').innerHTML = `
    <p class="muted" style="text-align:center;margin:0">Share this code with the other players</p>
    <div style="font-family:var(--head);font-size:64px;font-weight:700;letter-spacing:.12em;text-align:center;color:var(--accent)">${esc(g.code)}</div>
    <button class="btn" id="copyCode" style="width:100%">${canInviteLink && navigator.share ? 'Send invite' : 'Copy invite'}</button>
    <div class="sect">Players (${g.players.length} of ${g.seats})</div>
    <div class="agree-list">${g.players.map(p => `<div class="agree-row"><span>${esc(p.name)}${p.id === app.uid ? ' (you)' : ''}</span>${p.id === g.host ? '<span class="muted">Host</span>' : ''}</div>`).join('')}
      ${Array.from({ length: g.seats - g.players.length }, () => '<div class="agree-row"><span class="muted">Waiting for a player…</span></div>').join('')}</div>
    ${host ? `<button class="btn primary" id="startOnline" style="width:100%" ${g.players.length >= 2 ? '' : 'disabled'}>Start game${g.players.length < g.seats && g.players.length >= 2 ? ` with ${g.players.length}` : ''}</button>`
      : `<p class="muted" style="text-align:center">Waiting for ${esc(hostName)} to start the game.</p>`}
    <button class="btn ghost" id="leaveLobby" style="width:100%;margin-top:8px">${host ? 'Cancel game' : 'Leave game'}</button>`;
  $('copyCode').onclick = async () => {
    const text = `Join my Maisel game! Code: ${g.code}`;
    const url = canInviteLink ? location.origin + location.pathname + '#join-' + g.code : '';
    if (url && navigator.share) { try { await navigator.share({ title: 'Maisel', text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url ? text + '\n' + url : text); toast('Copied'); } catch { toast('Code: ' + g.code); }
  };
  $('startOnline')?.addEventListener('click', () => onlineMeta(doc => {
    if (doc.status !== 'lobby') return false;
    Object.assign(doc, R.startGame(doc.players, { officialStart: true }), { status: 'playing' });
  }));
  $('leaveLobby').onclick = async () => {
    if (app.unsub) { app.unsub(); app.unsub = null; } // don't report our own cancel as "no longer exists"
    try {
      if (host) await app.cloud.db.doc(gamePath(g.code)).delete();
      else await transact(app.cloud, g.code, doc => { doc.players = doc.players.filter(p => p.id !== app.uid); for (const d in doc.devices || {}) if (doc.devices[d] === app.uid) delete doc.devices[d]; });
      await app.cloud.db.doc(myIndex(app.cloud.uid) + '/' + g.code).delete();
    } catch (e) { toast(errText(e)); }
    goHome();
  };
}

// A turn: only on your turn and only if nobody changed the game since you looked.
async function onlineAct(fn, okMsg) {
  app.busy = true; renderActions();
  const seen = app.g.version;
  try {
    const r = await transact(app.cloud, app.code, doc => {
      if (doc.version !== seen) throw new Error('The game changed — take another look.');
      if (doc.status !== 'playing' || R.currentPlayer(doc).id !== app.uid) throw new Error('It’s not your turn.');
      return fn(doc);
    });
    if (r.ok) { app.pending = []; app.sel = null; app.swap = null; app.busy = false; await onGameDoc(r.doc); if (okMsg) toast(okMsg); }
    else toast('That move isn’t allowed.');
  } catch (e) { toast(errText(e)); }
  app.busy = false;
  if (app.screen === 'game') refresh();
}
// Changes that anyone may make (start, agreement votes, rematch)
async function onlineMeta(fn) {
  try { const r = await transact(app.cloud, app.code, fn); if (r.ok) await onGameDoc(r.doc); }
  catch (e) { toast(errText(e)); }
}

/* ================= home-screen app ================= */
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const canInviteLink = !window.claude && location.protocol === 'https:';

function setupInstall() {
  if (window.claude) return;
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('offline cache', e));
  }
  const tip = $('installTip');
  if (tip && isIOS && !standalone && location.protocol === 'https:' && !load('sixfold.installTipDone', false)) {
    tip.hidden = false;
    tip.querySelector('button').onclick = () => { tip.hidden = true; save('sixfold.installTipDone', true); };
  }
}

/* ================= boot ================= */
function bind() {
  document.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) closeModal();
    if (e.target.closest('[data-home]')) goHome();
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (go === 'local') openSetup('local');
    if (go === 'score') openSetup('score');
    if (go === 'friends') openFriends();
    const v = e.target.closest('[data-view]')?.dataset.view;
    if (v && board) ({ in: () => board.zoom(0.75), out: () => board.zoom(1.33), left: () => board.rotate(-90), right: () => board.rotate(90), tilt: () => board.tilt(), fit: () => board.fit() })[v]();
  });
  $('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  $('rulesBtn').onclick = showRules;
  $('homeSettings').onclick = openSettings;
  $('gameSettings').onclick = openSettings;
  $('scoreMenu').onclick = openSettings;
  $('logBtn').onclick = showLog;
  $('hand').addEventListener('pointerdown', onHandDown);
  $('hand').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.t) { e.preventDefault(); const t = +e.target.dataset.t; if (app.swap) { app.swap.has(t) ? app.swap.delete(t) : app.swap.add(t); renderHand(); renderActions(); } else { app.sel = app.sel === t ? null : t; refresh(); } } });
  $('shuffleBtn').onclick = () => { const pid = viewerId(); if (!pid) return; app.order[pid] = R.shuffle(handOrder(pid).slice()); refresh(); };
  $('recallBtn').onclick = () => { if (app.pending.length) whoosh(); app.pending = []; refresh(); };
  addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  // Turning a phone can leave the page scrolled slightly, which shifts where taps land
  const settle = () => { scrollTo(0, 0); setTimeout(() => scrollTo(0, 0), 350); };
  addEventListener('orientationchange', settle);
  addEventListener('resize', settle);
}

function start(data = {}) {
  bind();
  setupInstall();
  applySettings();
  renderResume();
  const local = data.local;
  if (data.screen === 'game' && local?.g) resumeLocal(local);
  else if (data.screen === 'score' && data.score) { app.score = data.score; show('score'); renderScore(); }
  else if (data.code) getCloud().then(c => { if (c) { app.cloud = c; app.uid = c.uid; openOnline(data.code); } });
  else if (/^#join-[A-Z0-9]{5}$/i.test(location.hash)) openFriends(location.hash.slice(6).toUpperCase());
}

const hot = window.claude?.hot;
hot?.snapshot?.(snapshotState);
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
