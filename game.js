// ================================================================
//  FREECELL — PewPlay (originale PewPlay, revisionato 14/12/2026)
//  Mantenuti: distribuzione numerata ripetibile, regole, mosse
//  multiple secondo celle/colonne libere, carte sicure automatiche,
//  carte disegnate da codice (cards.js), chiavi freecell:stats/muted.
//  Nuovi: guscio pp-start/pp-panel, tema chiaro/scuro, Continue con
//  salvataggio automatico, Daily deal, numero partita, Hint con
//  spiegazione, rilevamento "nessuna mossa", tastiera completa.
// ================================================================
(function () {
  'use strict';
  var C = window.Cards;
  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var startEl = $('start'), overlayEl = $('overlay'), hudEl = $('hud-mode'),
      scoreEl = $('scoreboard'), barEl = $('bar'), msgEl = $('msg'), srEl = $('sr-status'),
      btnPause = $('btn-pause'), btnFs = $('btn-fullscreen');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── salvataggi (prefisso gioco; vecchie chiavi stats/muted intatte) ──
  var store = {
    get: function (k, fb) {
      try { var v = localStorage.getItem('freecell:' + k); return v === null ? fb : JSON.parse(v); }
      catch (e) { return fb; }
    },
    set: function (k, v) { try { localStorage.setItem('freecell:' + k, JSON.stringify(v)); } catch (e) { /* pieno */ } },
    del: function (k) { try { localStorage.removeItem('freecell:' + k); } catch (e) { /* ok */ } }
  };
  var muted = !!store.get('muted', false);

  // ── audio da codice ──
  var ac = null;
  function tone(freq, dur, type, vol, slideTo) {
    if (muted) return;
    try {
      if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
    } catch (e) { /* niente audio */ }
  }
  function winSound() { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { tone(f, 0.22, 'triangle', 0.1); }, i * 120); }); }

  // ── stato ──
  var cols, cells, found, history, moves, time, won, gameNo;
  var state = 'menu'; // menu | playing | paused | over
  var geo = { cw: 60, ch: 84, x0: 8, gap: 6, rowY: 58, top: 160 };
  var W = 0, H = 0;
  var drag = null, flying = [], particles = [];
  var autoT = 999, autoHold = false, suppressSave = false;
  var hintMark = null, msgTimer = 0, stuckTimer = 0;
  var cursor = { pile: 8, idx: 0 }, selection = null, kbActive = false;

  var SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
  var RANKS = ['', 'Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
  var color = function (c) { return C.isRed(c.s) ? 1 : 0; };
  var cardName = function (c) { return RANKS[c.r] + ' of ' + SUITS[c.s]; };
  var fmt = function (s) { return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  // generatore ripetibile per il numero di partita (originale)
  function rng(seed) { var s = seed >>> 0; return function () { s = (s * 1103515245 + 12345) >>> 0; return ((s >>> 16) & 0x7fff) / 0x8000; }; }

  function deal(n) {
    gameNo = n;
    var r = rng(n * 7919 + 17), deck = [], s, k, i, j, tmp;
    for (s = 0; s < 4; s++) for (k = 1; k <= 13; k++) deck.push({ r: k, s: s });
    for (i = deck.length - 1; i > 0; i--) { j = Math.floor(r() * (i + 1)); tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp; }
    cols = [[], [], [], [], [], [], [], []];
    deck.forEach(function (c, idx) { cols[idx % 8].push(c); });
    cells = [null, null, null, null];
    found = [[], [], [], []];
  }

  function freshStart(n, countPlayed) {
    deal(n);
    history = []; moves = 0; time = 0; won = false;
    drag = null; flying = []; particles = []; hintMark = null; selection = null;
    autoT = 0.5; autoHold = false; suppressSave = false;
    if (countPlayed) {
      var st = store.get('stats', { wins: 0, best: 0 });
      st.played = (st.played || 0) + 1; store.set('stats', st);
    }
    enterGame();
    save();
    announce('Game #' + gameNo + ' dealt. Eight columns, four free cells.');
  }

  function enterGame() {
    state = 'playing';
    startEl.classList.add('hidden'); overlayEl.classList.add('hidden');
    hudEl.classList.remove('hidden'); scoreEl.classList.remove('hidden'); btnPause.classList.remove('hidden'); barEl.classList.remove('hidden');
    cursor = { pile: 8, idx: Math.max(0, cols[0].length - 1) };
    layout(); updateHud();
  }

  function save() {
    if (suppressSave || !cols || won) return;
    var pack = function (c) { return c ? [c.r, c.s] : null; };
    store.set('save', {
      gameNo: gameNo, moves: moves, time: Math.floor(time),
      cols: cols.map(function (col) { return col.map(pack); }),
      cells: cells.map(pack),
      found: found.map(function (f) { return f.map(pack); })
    });
  }
  function loadSave() {
    var sv = store.get('save', null);
    if (!sv || !sv.cols || sv.cols.length !== 8) return null;
    return sv;
  }
  function continueGame() {
    var sv = loadSave(); if (!sv) return;
    var un = function (a) { return a ? { r: a[0], s: a[1] } : null; };
    gameNo = sv.gameNo; moves = sv.moves || 0; time = sv.time || 0; won = false;
    cols = sv.cols.map(function (col) { return col.map(un); });
    cells = sv.cells.map(un);
    found = sv.found.map(function (f) { return f.map(un); });
    history = []; drag = null; flying = []; hintMark = null; selection = null;
    autoT = 999; autoHold = true; suppressSave = false;
    enterGame();
    announce('Continued game #' + gameNo + ', ' + moves + ' moves so far.');
  }

  // ── regole (originali) ──
  var top = function (col) { return col[col.length - 1]; };
  var stacksOn = function (a, b) { return !!b && a.r === b.r - 1 && color(a) !== color(b); };
  function runStart(col) { var i = col.length - 1; if (i < 0) return -1; while (i > 0 && stacksOn(col[i], col[i - 1])) i--; return i; }
  function capacity(toEmpty) {
    var fc = cells.filter(function (c) { return !c; }).length;
    var ec = cols.filter(function (c) { return !c.length; }).length - (toEmpty ? 1 : 0);
    return (fc + 1) * Math.pow(2, Math.max(0, ec));
  }
  function canFound(card) { return card.r === found[card.s].length + 1; }
  function safe(card) {
    if (!canFound(card)) return false;
    if (card.r <= 2) return true;
    return [0, 1, 2, 3].filter(function (s) { return C.isRed(s) !== C.isRed(card.s); })
      .every(function (s) { return found[s].length >= card.r - 1; });
  }

  function srcCards(src) {
    return src.t === 'col' ? cols[src.i].slice(src.idx) : (cells[src.i] ? [cells[src.i]] : []);
  }
  // src {t:'col'|'cell',i,idx} dst {t:'col'|'cell'|'found',i}
  function canMove(src, dst) {
    var cards = srcCards(src);
    if (!cards.length) return { ok: false, why: 'Nothing to move there.' };
    var first = cards[0];
    if (dst.t === 'found') {
      if (cards.length !== 1) return { ok: false, why: 'Only one card at a time goes home.' };
      if (!canFound(first)) return { ok: false, why: cardName(first) + ' cannot go home yet: the ' + SUITS[first.s] + ' foundation needs the ' + RANKS[found[first.s].length + 1] + ' first.' };
      return { ok: true };
    }
    if (dst.t === 'cell') {
      if (src.t === 'cell') return { ok: false, why: 'That card is already in a free cell.' };
      if (cards.length !== 1) return { ok: false, why: 'A free cell holds one card, not ' + cards.length + '.' };
      if (cells[dst.i]) return { ok: false, why: 'That free cell is taken.' };
      return { ok: true };
    }
    if (src.t === 'col' && dst.i === src.i) return { ok: false, why: 'That is the same column.' };
    var t = top(cols[dst.i]);
    if (t && !stacksOn(first, t)) return { ok: false, why: cardName(first) + ' does not stack on ' + cardName(t) + ': go down one rank, alternating colors.' };
    var cap = capacity(!t);
    if (cards.length > cap) return { ok: false, why: 'You can move ' + cap + ' card' + (cap === 1 ? '' : 's') + ' at once right now: free a cell or a column to move more.' };
    return { ok: true };
  }

  function snapshot() {
    return { cols: cols.map(function (c) { return c.slice(); }), cells: cells.slice(), found: found.map(function (f) { return f.slice(); }), moves: moves };
  }
  function tryMove(src, dst, quiet) {
    var chk = canMove(src, dst);
    if (!chk.ok) { if (!quiet) { showMsg(chk.why); tone(170, 0.07, 'square', 0.04); } return false; }
    var cards = srcCards(src), first = cards[0];
    history.push(snapshot());
    if (src.t === 'col') cols[src.i].splice(src.idx); else cells[src.i] = null;
    if (dst.t === 'found') found[first.s].push(first);
    else if (dst.t === 'cell') cells[dst.i] = first;
    else cols[dst.i].push.apply(cols[dst.i], cards);
    moves++;
    hintMark = null; selection = null;
    tone(dst.t === 'found' ? 760 : 480, 0.05, 'triangle', 0.09);
    if (!autoHold) autoT = Math.min(autoT, 0.18);
    updateHud(); save();
    if (!checkWin()) scheduleStuckCheck();
    return true;
  }

  function autoMove() {
    var i, c;
    for (i = 0; i < 4; i++) { c = cells[i]; if (c && safe(c)) { flyTo(c, cellPos(i)); tryMove({ t: 'cell', i: i }, { t: 'found' }, true); return true; } }
    for (i = 0; i < 8; i++) { c = top(cols[i]); if (c && safe(c)) { flyTo(c, cardPos(i, cols[i].length - 1)); tryMove({ t: 'col', i: i, idx: cols[i].length - 1 }, { t: 'found' }, true); return true; } }
    return false;
  }
  function flyTo(card, from) {
    if (reduced) return;
    flying.push({ card: card, x: from.x, y: from.y, tx: foundPos(card.s).x, ty: foundPos(card.s).y, t: 0 });
  }

  function undo() {
    var s = history.pop();
    if (!s) { showMsg('Nothing to undo yet.'); return; }
    cols = s.cols; cells = s.cells; found = s.found; moves = s.moves;
    flying = []; hintMark = null; selection = null; won = false;
    autoHold = true; autoT = 999; // non rifare subito la mossa automatica annullata
    tone(420, 0.08, 'sine', 0.09, 300);
    if (state === 'over') { overlayEl.classList.add('hidden'); state = 'playing'; }
    updateHud(); save();
    announce('Move undone. ' + moves + ' moves.');
  }

  // ── hint e stallo ──
  function legalMoves() {
    var out = [], srcs = [], i, idx;
    for (i = 0; i < 4; i++) if (cells[i]) srcs.push({ t: 'cell', i: i });
    for (i = 0; i < 8; i++) for (idx = runStart(cols[i]); idx >= 0 && idx < cols[i].length; idx++) srcs.push({ t: 'col', i: i, idx: idx });
    srcs.forEach(function (src) {
      var cards = srcCards(src), first = cards[0];
      var dsts = [{ t: 'found' }];
      for (i = 0; i < 4; i++) dsts.push({ t: 'cell', i: i });
      for (i = 0; i < 8; i++) dsts.push({ t: 'col', i: i });
      dsts.forEach(function (dst) {
        if (!canMove(src, dst).ok) return;
        // mosse senza senso: intera colonna in una colonna vuota
        if (dst.t === 'col' && !cols[dst.i].length && src.t === 'col' && src.idx === 0) return;
        var score = 0, why = '';
        if (dst.t === 'found') { score = 60; why = 'send ' + cardName(first) + ' home'; }
        else if (dst.t === 'cell') { score = -12; why = 'park ' + cardName(first) + ' in a free cell'; }
        else if (!cols[dst.i].length) {
          score = first.r === 13 ? 38 : 16;
          why = 'move ' + cardName(first) + ' into the empty column';
        } else {
          score = 22 + cards.length * 4;
          why = 'stack ' + cardName(first) + ' on ' + cardName(top(cols[dst.i]));
        }
        if (src.t === 'cell' && dst.t === 'col') { score += 26; why += ' and free a cell'; }
        if (src.t === 'col' && src.idx === 0 && dst.t === 'col' && cols[dst.i].length) { score += 30; why += ', emptying its column'; }
        if (src.t === 'col' && src.idx > runStart(cols[src.i])) score -= 14; // spezza una sequenza
        if (dst.t === 'cell' && cells.filter(function (c) { return !c; }).length === 1) score -= 18; // ultima cella
        out.push({ src: src, dst: dst, score: score, why: why, card: first });
      });
    });
    return out.sort(function (a, b) { return b.score - a.score; });
  }
  function showHint() {
    if (state !== 'playing') return;
    var ms = legalMoves();
    if (!ms.length) { showMsg('No moves left. Undo a few moves or restart the deal.'); return; }
    var m = ms[0];
    hintMark = { src: m.src, dst: m.dst, until: performance.now() + 4500 };
    showMsg('Hint: ' + m.why + '.');
    announce('Hint: ' + m.why + '.');
    tone(880, 0.07, 'sine', 0.06);
  }
  function scheduleStuckCheck() {
    clearTimeout(stuckTimer);
    stuckTimer = setTimeout(function () {
      if (state !== 'playing' || won || drag) return;
      if (autoT < 900) { scheduleStuckCheck(); return; } // aspetta le carte sicure
      if (!legalMoves().length) {
        state = 'over';
        showPanel('No moves left', 'Game #' + gameNo + ' is stuck after ' + moves + ' moves.\nUndo a few moves and try another path, or restart the deal.',
          'Undo a move', undo, 'Restart deal', function () { freshStart(gameNo, false); });
        announce('No moves left. Undo or restart the deal.');
      }
    }, 650);
  }

  function checkWin() {
    if (won || !found.every(function (f) { return f.length === 13; })) return false;
    won = true; state = 'over';
    store.del('save');
    var st = store.get('stats', { wins: 0, best: 0 });
    st.wins++; var rec = !st.best || time < st.best; if (rec) st.best = Math.floor(time);
    store.set('stats', st);
    winSound();
    if (!reduced) for (var i = 0; i < 70; i++) particles.push({
      x: W / 2, y: H / 2, vx: (Math.random() - 0.5) * 520, vy: -Math.random() * 420 - 60,
      life: 1.4 + Math.random(), col: ['#c9a227', '#fff8ea', '#2a8557', '#d2273f'][i % 4]
    });
    setTimeout(function () {
      showPanel(rec ? 'New best time!' : 'You won!',
        'Game #' + gameNo + ' · ' + moves + ' moves · ' + fmt(time) + '\nWins: ' + st.wins + ' · Best time: ' + fmt(st.best),
        'New deal', function () { freshStart(1 + Math.floor(Math.random() * 99999), true); },
        'Same deal', function () { freshStart(gameNo, false); });
    }, reduced ? 60 : 1100);
    announce('You won game #' + gameNo + ' in ' + moves + ' moves, ' + fmt(time) + '.');
    updateHud();
    return true;
  }

  // ── geometria ──
  function layout() {
    /* reserve the HUD row(s) on top and the wooden action bar below:
       the table never slides under either */
    var pad = Math.max(14, Math.min(44, W * 0.035));
    var rowY = W <= 640 ? 148 : (H <= 520 ? 78 : 116);
    var bottom = H <= 520 && W > 640 ? 66 : 88;
    var cw = Math.min((W - pad * 2) / 8.55, (H - rowY - bottom - 16) / (H <= 520 && W > 640 ? 4.65 : 4.05), 100);
    cw = Math.max(28, cw);
    var ch = cw * 1.4;
    var gap = Math.min((W - pad * 2 - cw * 8) / 7, cw * 0.2);
    geo = { cw: cw, ch: ch, gap: gap, x0: (W - cw * 8 - gap * 7) / 2,
            rowY: rowY, top: rowY + ch + 16, bottom: bottom };
  }
  var colX = function (i) { return geo.x0 + i * (geo.cw + geo.gap); };
  var cellPos = function (i) { return { x: colX(i), y: geo.rowY }; };
  var foundPos = function (s) { return { x: colX(4 + s), y: geo.rowY }; };
  function stepFor(col) {
    var avail = H - (geo.bottom || 88) - geo.top - geo.ch;
    return Math.max(6, Math.min(geo.ch * 0.34, avail / Math.max(1, col.length - 1)));
  }
  var cardPos = function (i, k) { return { x: colX(i), y: geo.top + k * stepFor(cols[i]) }; };

  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
  }
  window.addEventListener('resize', resize);

  // ── disegno ──
  function outline(x, y, w, h, col, dash) {
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x - 3, y - 3, w + 6, h + 6, geo.cw * 0.11);
    ctx.lineWidth = 3; ctx.strokeStyle = col;
    if (dash) ctx.setLineDash([7, 5]);
    ctx.stroke(); ctx.restore();
  }
  function pileRect(pile) {
    if (pile < 4) { var p = cellPos(pile); return { x: p.x, y: p.y }; }
    if (pile < 8) { var q = foundPos(pile - 4); return { x: q.x, y: q.y }; }
    var i = pile - 8;
    return cols[i].length ? cardPos(i, clamp(cursor.idx, 0, cols[i].length - 1)) : { x: colX(i), y: geo.top };
  }
  function draw() {
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    /* wooden rail around a green baize table */
    var wood = ctx.createLinearGradient(0, 0, W, H);
    wood.addColorStop(0, '#7a4a26'); wood.addColorStop(0.5, '#5e3819'); wood.addColorStop(1, '#6d421f');
    ctx.fillStyle = wood; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 1.5;
    for (var wl = -H; wl < W; wl += 46) {
      ctx.beginPath(); ctx.moveTo(wl, 0); ctx.lineTo(wl + H * 0.35, H); ctx.stroke();
    }
    var rail = Math.max(10, Math.min(20, W * 0.016));
    var g = ctx.createRadialGradient(W / 2, H * 0.36, 20, W / 2, H / 2, Math.max(W, H) * 0.82);
    if (light) { g.addColorStop(0, '#2a8557'); g.addColorStop(1, '#175c3d'); }
    else { g.addColorStop(0, '#1e6b4a'); g.addColorStop(1, '#0e3d28'); }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.roundRect(rail, rail, W - rail * 2, H - rail * 2, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(201,162,39,.65)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(rail + 5, rail + 5, W - rail * 2 - 10, H - rail * 2 - 10, 10); ctx.stroke();
    /* faint baize weave + a big suit watermark in the middle */
    ctx.strokeStyle = 'rgba(255,255,255,.035)'; ctx.lineWidth = 1;
    for (var wy = rail + 8; wy < H - rail; wy += 7) {
      ctx.beginPath(); ctx.moveTo(rail + 6, wy); ctx.lineTo(W - rail - 6, wy); ctx.stroke();
    }
    C.suit(ctx, 0, W / 2, H * 0.62, Math.min(W, H) * 0.34, 'rgba(255,248,234,.05)');
    if (!cols) return;
    layout();
    var cw = geo.cw, ch = geo.ch, i, s, k;
    for (i = 0; i < 4; i++) {
      var p = cellPos(i);
      if (cells[i] && !(drag && drag.src.t === 'cell' && drag.src.i === i)) C.face(ctx, p.x, p.y, cw, ch, cells[i]);
      else C.slot(ctx, p.x, p.y, cw, ch, 'FREE');
    }
    for (s = 0; s < 4; s++) {
      var fp = foundPos(s), f = found[s];
      var flyingTop = flying.filter(function (x) { return x.card.s === s; }).length;
      var shown = f.length - flyingTop;
      if (shown > 0) C.face(ctx, fp.x, fp.y, cw, ch, f[shown - 1]);
      else C.slot(ctx, fp.x, fp.y, cw, ch, s);
    }
    for (i = 0; i < 8; i++) {
      var col = cols[i];
      if (!col.length) C.slot(ctx, colX(i), geo.top, cw, ch, null);
      for (k = 0; k < col.length; k++) {
        if (drag && drag.src.t === 'col' && drag.src.i === i && k >= drag.src.idx) break;
        var cp = cardPos(i, k);
        C.face(ctx, cp.x, cp.y, cw, ch, col[k]);
      }
    }
    // evidenze: hint, selezione tastiera, cursore, bersaglio drag
    if (hintMark && performance.now() < hintMark.until) {
      var hs = hintMark.src, hd = hintMark.dst;
      var hp = hs.t === 'cell' ? cellPos(hs.i) : cardPos(hs.i, hs.idx);
      outline(hp.x, hp.y, cw, ch, '#2fd47a');
      var dp = hd.t === 'found' ? foundPos(hintMark.cardSuit != null ? hintMark.cardSuit : srcCards(hs)[0].s)
        : hd.t === 'cell' ? cellPos(hd.i)
        : (cols[hd.i].length ? cardPos(hd.i, cols[hd.i].length - 1) : { x: colX(hd.i), y: geo.top });
      outline(dp.x, dp.y, cw, ch, '#ffd54a', true);
    }
    if (selection) {
      var sp = selection.t === 'cell' ? cellPos(selection.i) : cardPos(selection.i, selection.idx);
      outline(sp.x, sp.y, cw, ch, '#ffb400');
    }
    if (kbActive && state === 'playing') {
      var rp = pileRect(cursor.pile);
      outline(rp.x, rp.y, cw, ch, '#ffffff');
    }
    if (drag && drag.moved) {
      var tgt = dropTarget(drag);
      if (tgt) {
        var tp = tgt.t === 'found' ? foundPos(srcCards(drag.src)[0].s)
          : tgt.t === 'cell' ? cellPos(tgt.i)
          : (cols[tgt.i].length ? cardPos(tgt.i, cols[tgt.i].length - 1) : { x: colX(tgt.i), y: geo.top });
        outline(tp.x, tp.y, cw, ch, canMove(drag.src, tgt).ok ? '#2fd47a' : '#ff6b6b', true);
      }
      drag.cards.forEach(function (c, idx) {
        C.face(ctx, drag.x - drag.dx, drag.y - drag.dy + idx * ch * 0.26, cw, ch, c, idx === 0 ? 'sel' : null);
      });
    }
    flying.forEach(function (f) {
      var t = clamp(f.t, 0, 1), e = t * t * (3 - 2 * t);
      C.face(ctx, f.x + (f.tx - f.x) * e, f.y + (f.ty - f.y) * e - Math.sin(e * Math.PI) * 36, cw, ch, f.card);
    });
    particles.forEach(function (pt) {
      ctx.save(); ctx.globalAlpha = clamp(pt.life, 0, 1);
      ctx.fillStyle = pt.col; ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    });
  }

  var lastT = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    var dt = Math.min(0.05, (t - lastT) / 1000 || 0); lastT = t;
    if (state === 'playing' && !won) {
      time += dt;
      if (Math.floor(time) !== loop._sec) { loop._sec = Math.floor(time); updateHud(); if (Math.floor(time) % 5 === 0) save(); }
      if (!drag && !autoHold) {
        autoT -= dt;
        if (autoT <= 0) { autoT = 0.12; if (!autoMove()) { autoT = 999; scheduleStuckCheck(); } }
      }
    }
    flying.forEach(function (f) { f.t += dt * 4; });
    flying = flying.filter(function (f) { return f.t < 1; });
    particles.forEach(function (pt) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 520 * dt; pt.life -= dt; });
    particles = particles.filter(function (pt) { return pt.life > 0; });
    draw();
  }

  // ── input puntatore ──
  var inRect = function (p, x, y, w, h) { return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h; };
  function pick(p) {
    var i, k;
    for (i = 0; i < 4; i++) { var q = cellPos(i); if (cells[i] && inRect(p, q.x, q.y, geo.cw, geo.ch)) return { src: { t: 'cell', i: i }, cards: [cells[i]], pos: q }; }
    for (i = 0; i < 8; i++) {
      var col = cols[i];
      for (k = col.length - 1; k >= 0; k--) {
        var cp = cardPos(i, k), h = k === col.length - 1 ? geo.ch : stepFor(col);
        if (inRect(p, cp.x, cp.y, geo.cw, h)) {
          if (k < runStart(col)) { showMsg(cardName(col[k]) + ' is buried under a broken sequence: move the cards above it first.'); return null; }
          return { src: { t: 'col', i: i, idx: k }, cards: col.slice(k), pos: cp };
        }
      }
    }
    return null;
  }
  function dropTarget(d) {
    var cx = d.x - d.dx + geo.cw / 2, cy = d.y - d.dy + geo.ch / 2;
    if (cy < geo.top - 4) {
      var slot = clamp(Math.floor((cx - geo.x0 + geo.gap / 2) / (geo.cw + geo.gap)), 0, 7);
      return slot >= 4 ? { t: 'found' } : { t: 'cell', i: slot };
    }
    var best = -1, bd = Infinity;
    for (var i = 0; i < 8; i++) { var dd = Math.abs(colX(i) + geo.cw / 2 - cx); if (dd < bd) { bd = dd; best = i; } }
    return bd < geo.cw ? { t: 'col', i: best } : null;
  }
  function tapMove(src) {
    var cards = srcCards(src), i;
    if (cards.length === 1 && tryMove(src, { t: 'found' }, true)) return true;
    // colonna utile: preferisci quella che svuota la colonna di partenza
    var order = [0, 1, 2, 3, 4, 5, 6, 7].sort(function (a, b) { return (cols[b].length ? 1 : 0) - (cols[a].length ? 1 : 0); });
    for (i = 0; i < 8; i++) if (cols[order[i]].length && tryMove(src, { t: 'col', i: order[i] }, true)) return true;
    if (!(src.t === 'col' && src.idx === 0)) {
      for (i = 0; i < 8; i++) if (!cols[i].length && tryMove(src, { t: 'col', i: i }, true)) return true;
    }
    if (cards.length === 1 && src.t === 'col') {
      var fc = cells.indexOf(null);
      if (fc >= 0 && tryMove(src, { t: 'cell', i: fc }, true)) return true;
    }
    return false;
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing' || drag) return;
    kbActive = false;
    var p = { x: e.clientX, y: e.clientY }, h = pick(p);
    if (!h) return;
    drag = { src: h.src, cards: h.cards, pos: h.pos, x: p.x, y: p.y, dx: p.x - h.pos.x, dy: p.y - h.pos.y, sx: p.x, sy: p.y, moved: false, id: e.pointerId };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 8) drag.moved = true;
  });
  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    if (cancelled || state !== 'playing') return;
    autoHold = false;
    if (!d.moved) {
      if (!tapMove(d.src)) {
        tone(170, 0.06, 'square', 0.04);
        showMsg('No move for ' + cardName(d.cards[0]) + ' right now. Drag it somewhere, or tap Hint.');
      }
      return;
    }
    var tgt = dropTarget(d);
    if (!tgt || !tryMove(d.src, tgt)) { if (tgt) { /* messaggio già mostrato */ } else tone(200, 0.05, 'sine', 0.04); }
  }
  canvas.addEventListener('pointerup', function (e) { endDrag(e, false); });
  canvas.addEventListener('pointercancel', function (e) { endDrag(e, true); });

  // ── tastiera ──
  function cursorSrc() {
    if (cursor.pile < 4) return cells[cursor.pile] ? { t: 'cell', i: cursor.pile } : null;
    if (cursor.pile >= 8) {
      var i = cursor.pile - 8;
      if (!cols[i].length) return null;
      return { t: 'col', i: i, idx: clamp(cursor.idx, 0, cols[i].length - 1) };
    }
    return null;
  }
  function describeCursor() {
    var p = cursor.pile;
    if (p < 4) return cells[p] ? cardName(cells[p]) + ' in free cell ' + (p + 1) : 'Empty free cell ' + (p + 1);
    if (p < 8) { var f = found[p - 4]; return SUITS[p - 4] + ' foundation, ' + (f.length ? 'up to the ' + RANKS[f.length] : 'empty'); }
    var i = p - 8;
    if (!cols[i].length) return 'Empty column ' + (i + 1);
    return cardName(cols[i][clamp(cursor.idx, 0, cols[i].length - 1)]) + ', column ' + (i + 1);
  }
  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT') { if (e.code === 'Enter') $('btn-deal').click(); return; }
    if (state === 'menu') return;
    if (e.code === 'KeyM') { toggleSound(); return; }
    if (e.code === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause/resume
    if (state === 'paused') { if (e.code === 'Escape' || e.code === 'KeyP') resume(); return; }
    if (state !== 'playing') return;
    kbActive = true;
    var handled = true;
    if (e.code === 'Escape') { if (selection) { selection = null; announce('Selection cancelled.'); } else pause(); }
    else if (e.code === 'KeyP') pause();
    else if (e.code === 'KeyZ' || e.code === 'Backspace') { autoHold = false; undo(); }
    else if (e.code === 'KeyH') showHint();
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      var d = e.code === 'ArrowLeft' ? -1 : 1;
      var row = cursor.pile < 8 ? 0 : 8;
      cursor.pile = row + ((cursor.pile - row + d + 8) % 8);
      if (cursor.pile >= 8) cursor.idx = Math.max(0, cols[cursor.pile - 8].length - 1);
      announce(describeCursor());
    } else if (e.code === 'ArrowUp') {
      if (cursor.pile >= 8 && cursor.idx > 0) cursor.idx--;
      else if (cursor.pile >= 8) cursor.pile -= 8;
      announce(describeCursor());
    } else if (e.code === 'ArrowDown') {
      if (cursor.pile < 8) { cursor.pile += 8; cursor.idx = Math.max(0, cols[cursor.pile - 8].length - 1); }
      else if (cursor.idx < cols[cursor.pile - 8].length - 1) cursor.idx++;
      announce(describeCursor());
    } else if (e.code === 'Enter' || e.code === 'Space') {
      if (tag === 'BUTTON') { handled = false; }
      else if (!selection) {
        var src = cursorSrc();
        if (!src) showMsg('Nothing to pick up there.');
        else if (src.t === 'col' && src.idx < runStart(cols[src.i])) showMsg(cardName(cols[src.i][src.idx]) + ' is buried under a broken sequence.');
        else { selection = src; announce('Picked up ' + cardName(srcCards(src)[0]) + '. Move to a pile and press Enter.'); tone(620, 0.05, 'triangle', 0.06); }
      } else {
        var dst = cursor.pile < 4 ? { t: 'cell', i: cursor.pile }
          : cursor.pile < 8 ? { t: 'found' } : { t: 'col', i: cursor.pile - 8 };
        autoHold = false;
        if (tryMove(selection, dst)) announce(describeCursor());
      }
    } else handled = false;
    if (handled) e.preventDefault();
  });

  // ── HUD / messaggi / pannelli ──
  function updateHud() {
    if (!cols) return;
    $('hud-game').textContent = 'Game #' + gameNo;
    $('hud-moves').textContent = moves + (moves === 1 ? ' move \u00b7 ' : ' moves \u00b7 ') + fmt(time);
    var home = found.reduce(function (a, f) { return a + f.length; }, 0);
    $('hud-found').textContent = home + '/52';
    $('hud-bar').style.width = (home / 52 * 100) + '%';
    var free = cells.filter(function (c) { return !c; }).length;
    $('hud-cells').textContent = free + (free === 1 ? ' free cell' : ' free cells');
    $('btn-undo').disabled = !history.length;
  }
  function showMsg(text) {
    msgEl.textContent = text; msgEl.classList.remove('hidden');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { msgEl.classList.add('hidden'); }, 3400);
  }
  function announce(text) { srEl.textContent = text; }
  var panelCb = {};
  function showPanel(eyebrow, text, primaryLabel, primaryCb, secondaryLabel, secondaryCb) {
    $('ov-title').textContent = eyebrow;
    $('ov-text').textContent = text;
    var bp = $('ov-primary'), bs = $('ov-secondary');
    bp.textContent = primaryLabel; panelCb.primary = primaryCb;
    if (secondaryLabel) { bs.textContent = secondaryLabel; bs.classList.remove('hidden'); panelCb.secondary = secondaryCb; }
    else bs.classList.add('hidden');
    overlayEl.classList.remove('hidden');
    bp.focus();
  }
  $('ov-primary').addEventListener('click', function () { if (panelCb.primary) panelCb.primary(); });
  $('ov-secondary').addEventListener('click', function () { if (panelCb.secondary) panelCb.secondary(); });
  $('ov-menu').addEventListener('click', toMenu);

  function pause() {
    if (state !== 'playing') return;
    state = 'paused'; save();
    showPanel('Paused', 'Game #' + gameNo + ' · ' + moves + ' moves · ' + fmt(time),
      'Resume', resume, 'Restart deal', function () { freshStart(gameNo, false); });
  }
  function resume() { if (state !== 'paused') return; state = 'playing'; overlayEl.classList.add('hidden'); }
  function toMenu() {
    save();
    state = 'menu';
    overlayEl.classList.add('hidden');
    hudEl.classList.add('hidden'); scoreEl.classList.add('hidden'); btnPause.classList.add('hidden'); barEl.classList.add('hidden'); msgEl.classList.add('hidden');
    refreshStart();
    startEl.classList.remove('hidden');
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden && state === 'playing') pause(); });
  window.addEventListener('blur', function () { if (state === 'playing') pause(); });

  function toggleSound() {
    muted = !muted; store.set('muted', muted); paintSound();
    if (!muted) tone(660, 0.06, 'triangle', 0.07);
  }
  function paintSound() {
    var b = $('btn-sound');
    b.setAttribute('aria-pressed', String(!muted));
    b.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  $('btn-sound').addEventListener('click', function (e) { toggleSound(); e.currentTarget.blur(); });
  $('btn-pause').addEventListener('click', function (e) { pause(); e.currentTarget.blur(); });
  // fullscreen: red button inside the game, also in the menu.
  // iPhone Safari has no element fullscreen: button hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  [btnFs, btnPause, $('btn-sound')].forEach(function (b) {
    b.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  });
  $('btn-undo').addEventListener('click' , function (e) { autoHold = false; undo(); e.currentTarget.blur(); });
  $('btn-hint').addEventListener('click', function (e) { showHint(); e.currentTarget.blur(); });
  $('btn-restart').addEventListener('click', function (e) { freshStart(gameNo, false); e.currentTarget.blur(); });
  $('btn-new').addEventListener('click', function (e) { freshStart(1 + Math.floor(Math.random() * 99999), true); e.currentTarget.blur(); });

  // ── schermata iniziale ──
  function dailyNo() {
    var d = new Date();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  }
  function refreshStart() {
    var sv = loadSave(), st = store.get('stats', { wins: 0, best: 0 });
    if (sv && sv.moves > 0) {
      $('card1-title').textContent = 'Continue game #' + sv.gameNo;
      $('card1-text').textContent = 'Your saved game is waiting: ' + sv.moves + ' moves, ' + fmt(sv.time || 0) + ' on the clock.';
      $('btn-play').textContent = 'Continue';
      $('btn-play-alt').classList.remove('hidden');
    } else {
      $('card1-title').textContent = 'New game';
      $('card1-text').textContent = 'A fresh numbered deal. Drag a card, or tap it to send it to the best place.';
      $('btn-play').textContent = 'Deal the cards';
      $('btn-play-alt').classList.add('hidden');
    }
    $('record').textContent = st.wins
      ? 'Wins: ' + st.wins + (st.played ? ' of ' + st.played + ' deals' : '') + ' · Best time: ' + fmt(st.best)
      : 'Tip: an empty column doubles how many cards you can move at once.';
  }
  $('btn-play').addEventListener('click', function () {
    var sv = loadSave();
    if (sv && sv.moves > 0) continueGame();
    else freshStart(1 + Math.floor(Math.random() * 99999), true);
  });
  $('btn-play-alt').addEventListener('click', function () { freshStart(1 + Math.floor(Math.random() * 99999), true); });
  $('btn-daily').addEventListener('click', function () { freshStart(dailyNo(), true); });
  $('btn-deal').addEventListener('click', function () {
    var v = parseInt($('deal-input').value, 10);
    if (!v || v < 1) { $('deal-input').focus(); $('deal-input').select(); return; }
    freshStart(Math.min(99999999, v), true);
  });

  // ── disposizioni per screenshot e prove ──
  function arrange(n) {
    suppressSave = true;
    if (n === 4 || n === 5) {
      // 4: quasi vittoria (re da mandare a casa) · 5: stallo senza mosse
      deal(881); history = []; moves = n === 4 ? 40 : 99; time = 300; won = false;
      if (n === 4) {
        found = [0, 1, 2, 3].map(function (s) {
          var f = []; for (var r = 1; r <= 12; r++) f.push({ r: r, s: s }); return f;
        });
        cells = [{ r: 13, s: 0 }, { r: 13, s: 1 }, null, null];
        cols = [[{ r: 13, s: 2 }], [{ r: 13, s: 3 }], [], [], [], [], [], []];
      } else {
        found = [[], [], [], []];
        cells = [{ r: 13, s: 0 }, { r: 13, s: 3 }, { r: 12, s: 0 }, { r: 12, s: 3 }];
        cols = [2, 3, 4, 5, 6, 7, 8, 9].map(function (r) { return [{ r: r, s: 1 }]; });
      }
      autoT = 999; autoHold = true;
      enterGame(); updateHud();
      if (n === 5) scheduleStuckCheck();
      return;
    }
    var deals = [0, 1234, 8812, 30210], steps = [0, 14, 26, 6], times = [0, 141, 302, 48];
    deal(deals[n] || 1234);
    history = []; moves = 0; time = times[n] || 0; won = false;
    autoHold = false;
    for (var k = 0; k < (steps[n] || 0); k++) {
      var movedAny = false, i, j;
      for (i = 0; i < 8 && !movedAny; i++) {
        var col = cols[i], rs = runStart(col); if (rs < 0) continue;
        for (j = 0; j < 8 && !movedAny; j++) {
          if (j !== i && cols[j].length && stacksOn(col[rs], top(cols[j]))) movedAny = tryMove({ t: 'col', i: i, idx: rs }, { t: 'col', i: j }, true);
        }
      }
      if (!movedAny) {
        // al massimo due celle occupate: la disposizione resta giocabile
        var fc = cells.indexOf(null), ci = k % 8;
        var used = cells.filter(function (c) { return c; }).length;
        if (fc >= 0 && used < 2 && cols[ci].length) tryMove({ t: 'col', i: ci, idx: cols[ci].length - 1 }, { t: 'cell', i: fc }, true);
        else break;
      }
      var guard = 0;
      while (autoMove() && guard++ < 60) { /* carte sicure a casa */ }
    }
    flying = []; autoT = 999; autoHold = true; hintMark = null;
    enterGame(); updateHud();
    if (n === 3) showHint();
  }
  window.__freecell = {
    arrange: arrange,
    state: function () {
      return {
        state: state, gameNo: gameNo, moves: moves, time: Math.floor(time), won: won,
        cols: cols.map(function (c) { return c.map(function (x) { return [x.r, x.s]; }); }),
        cells: cells.map(function (c) { return c ? [c.r, c.s] : null; }),
        found: found.map(function (f) { return f.length; }),
        legal: legalMoves().length, history: history.length
      };
    },
    geo: function () { return { cw: geo.cw, ch: geo.ch, top: geo.top, rowY: geo.rowY, x0: geo.x0, gap: geo.gap }; },
    cardXY: function (i, k) { var p = cardPos(i, k); return { x: p.x + geo.cw / 2, y: p.y + Math.min(geo.ch / 2, stepFor(cols[i]) / 2 + 4) }; },
    cellXY: function (i) { var p = cellPos(i); return { x: p.x + geo.cw / 2, y: p.y + geo.ch / 2 }; }
  };

  // ── avvio ──
  deal(881); history = []; moves = 0; time = 0; won = false; autoT = 999;
  resize(); paintSound(); refreshStart(); updateHud();
  requestAnimationFrame(loop);
})();
