/* ==========================================================
   Pokerbord v2 – klient
   ========================================================== */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const fmt = (n) => Number(n || 0).toLocaleString('da-DK');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const AVATARS = ['🦊', '🐻', '🐼', '🦁', '🐯', '🐸', '🐙', '🦉', '🐺', '🐵', '🦄', '🐲'];
  const AV_BG = [
    ['#ffb27a', '#c4541d'], ['#c89a6e', '#6b4223'], ['#f4f6f7', '#8d989e'], ['#ffd56b', '#b8800f'],
    ['#ffb067', '#b45a16'], ['#9be77f', '#2c8a38'], ['#f08bd0', '#8d2b74'], ['#d6bd96', '#6e5637'],
    ['#b2c3d6', '#4b5f77'], ['#d8b085', '#7b532d'], ['#d9b8ff', '#7448bf'], ['#7fe6c1', '#16795a'],
  ];
  const avBg = (i) => { const [a, b] = AV_BG[i % AV_BG.length]; return `radial-gradient(circle at 35% 30%, ${a}, ${b})`; };
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };

  // Placeringer på bordet i procent (visuel plads 0 = dig, nederst i midten)
  const LAYOUTS = {
    wide: {
      seat: [[50, 90], [11, 74], [11, 28], [50, 8], [89, 28], [89, 74]],
      bet: [[50, 71], [26, 65], [25, 36], [50, 24], [75, 36], [74, 65]],
      dealer: [[41, 74], [21, 57], [20, 45], [58, 23], [80, 45], [79, 57]],
      pot: [50, 60], deck: [50, 45], heroCard: [6.5, -4],
    },
    portrait: {
      seat: [[50, 89], [13, 68], [13, 29], [50, 9], [87, 29], [87, 68]],
      bet: [[50, 75], [31, 62], [31, 37], [50, 22], [69, 37], [69, 62]],
      dealer: [[34, 82], [22, 77], [22, 20], [64, 15], [78, 20], [78, 77]],
      pot: [50, 57.5], deck: [50, 47], heroCard: [17, -3],
    },
  };
  let L = LAYOUTS.wide;
  let SEAT_POS = L.seat, BET_POS = L.bet, DEALER_POS = L.dealer, POT_POS = L.pot, DECK_POS = L.deck;
  const portraitMQ = window.matchMedia('(max-width: 700px) and (orientation: portrait)');
  function applyLayout() {
    L = portraitMQ.matches ? LAYOUTS.portrait : LAYOUTS.wide;
    ({ seat: SEAT_POS, bet: BET_POS, dealer: DEALER_POS, pot: POT_POS, deck: DECK_POS } = L);
    const t = document.getElementById('table');
    if (t) t.classList.toggle('portrait', portraitMQ.matches);
    if (typeof render === 'function' && state) { betEls.forEach((b) => { b._amt = -1; }); render(); }
  }
  portraitMQ.addEventListener ? portraitMQ.addEventListener('change', applyLayout) : portraitMQ.addListener(applyLayout);

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignorer */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignorer */ } },
  };

  // ==========================================================
  // Lyd (laves med Web Audio – ingen lydfiler nødvendige)
  // ==========================================================
  let soundOn = store.get('poker.sound', true);
  const Sound = (() => {
    let ctx = null, master = null, noiseBuf = null;
    function ensure() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.55;
        master.connect(ctx.destination);
        const len = ctx.sampleRate;
        noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function env(g, t, peak, dur) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    function noise(t, dur, freq, q, peak, type = 'bandpass') {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      env(g, t, peak, dur);
      src.connect(f); f.connect(g); g.connect(master);
      src.start(t, Math.random() * 0.5);
      src.stop(t + dur + 0.03);
    }
    function tone(t, freq, dur, peak, type = 'sine', endFreq) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
      const g = ctx.createGain();
      env(g, t, peak, dur);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + dur + 0.03);
    }
    const play = (fn) => { if (!soundOn || document.hidden) return; if (!ensure()) return; fn(ctx.currentTime); };
    return {
      unlock: () => { try { ensure(); } catch (e) { /* ignorer */ } },
      card: (d = 0) => play((t) => { noise(t + d, 0.06, 2600, 0.7, 0.32, 'highpass'); noise(t + d + 0.01, 0.05, 900, 1.2, 0.12); }),
      flip: (d = 0) => play((t) => { noise(t + d, 0.09, 1900, 1.1, 0.28); noise(t + d + 0.05, 0.05, 3800, 1, 0.16); }),
      chips: (n = 3, d = 0) => play((t) => {
        for (let i = 0; i < n; i++) {
          const tt = t + d + i * 0.05 + Math.random() * 0.02;
          tone(tt, 2800 + Math.random() * 1600, 0.07, 0.06, 'triangle');
          tone(tt, 5400 + Math.random() * 1400, 0.05, 0.03);
          noise(tt, 0.03, 6500, 2, 0.05);
        }
      }),
      slide: () => play((t) => { noise(t, 0.35, 2200, 0.5, 0.12); for (let i = 0; i < 5; i++) tone(t + 0.2 + i * 0.04, 3200 + Math.random() * 1500, 0.06, 0.04, 'triangle'); }),
      check: () => play((t) => { tone(t, 170, 0.08, 0.5, 'sine', 80); tone(t + 0.12, 160, 0.08, 0.45, 'sine', 75); }),
      fold: () => play((t) => { noise(t, 0.2, 1300, 0.6, 0.22); }),
      shuffle: () => play((t) => { for (let i = 0; i < 18; i++) noise(t + i * 0.03, 0.028, 2600 + Math.random() * 2000, 0.8, 0.16); }),
      turn: () => play((t) => { tone(t, 784, 0.2, 0.16); tone(t + 0.13, 1175, 0.3, 0.13); }),
      tick: () => play((t) => { tone(t, 1500, 0.035, 0.07, 'square'); }),
      win: () => play((t) => { [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.09, f, 0.4, 0.12, 'triangle')); }),
      allin: () => play((t) => { tone(t, 220, 0.5, 0.15, 'sawtooth', 440); for (let i = 0; i < 8; i++) tone(t + 0.1 + i * 0.03, 3000 + Math.random() * 2000, 0.06, 0.05, 'triangle'); }),
      msg: () => play((t) => { tone(t, 1320, 0.08, 0.06); }),
    };
  })();
  window.addEventListener('pointerdown', () => Sound.unlock(), { once: true });

  // ==========================================================
  // Tilstand
  // ==========================================================
  const socket = io();
  let session = store.get('poker.session', null); // { code, token }
  let profile = store.get('poker.profile', { name: '', avatar: Math.floor(Math.random() * AVATARS.length) });
  let state = null;
  let clockOffset = 0;
  let preAction = null;
  let preKey = '';
  let raiseTo = 0;
  let raiseKey = '';
  let actionSent = false;
  let abSig = '';
  let lastTick = -1;
  let unread = false;
  let dealing = false;

  const serverNow = () => Date.now() + clockOffset;
  const myAvatar = () => profile.avatar;

  // ==========================================================
  // Lobby
  // ==========================================================
  function initLobby() {
    const pick = $('#avatarPick');
    pick.innerHTML = AVATARS.map((a, i) => `<button type="button" class="avatar-opt" data-i="${i}" style="background:${avBg(i)}" aria-label="Avatar ${i + 1}">${a}</button>`).join('');
    const markAv = () => $$('.avatar-opt').forEach((b) => b.classList.toggle('sel', +b.dataset.i === profile.avatar));
    markAv();
    pick.addEventListener('click', (e) => {
      const b = e.target.closest('.avatar-opt');
      if (!b) return;
      profile.avatar = +b.dataset.i;
      store.set('poker.profile', profile);
      markAv();
    });
    $('#nameInput').value = profile.name || '';

    $$('.seg-btn').forEach((b) => b.addEventListener('click', () => {
      $$('.seg-btn').forEach((x) => x.classList.toggle('active', x === b));
      $('#pane-join').hidden = b.dataset.tab !== 'join';
      $('#pane-create').hidden = b.dataset.tab !== 'create';
      $('#lobbyErr').textContent = '';
    }));

    const params = new URLSearchParams(location.search);
    const urlCode = (params.get('bord') || '').toUpperCase();
    if (urlCode) $('#codeInput').value = urlCode;

    $('#codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    $('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
    $('#nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') ($('#pane-join').hidden ? create() : join()); });
    $('#joinBtn').addEventListener('click', join);
    $('#createBtn').addEventListener('click', create);
  }

  function readName() {
    const name = $('#nameInput').value.trim();
    if (!name) { lobbyError('Skriv dit navn først'); $('#nameInput').focus(); return null; }
    profile.name = name;
    store.set('poker.profile', profile);
    return name;
  }
  const lobbyError = (t) => { $('#lobbyErr').textContent = t; };

  function join() {
    const name = readName();
    if (!name) return;
    const code = $('#codeInput').value.trim().toUpperCase();
    if (code.length !== 5) return lobbyError('Bordkoden skal være 5 tegn');
    const token = session && session.code === code ? session.token : null;
    socket.emit('join', { code, name, avatar: myAvatar(), token }, onJoined);
  }

  function create() {
    const name = readName();
    if (!name) return;
    const settings = {
      startChips: $('#setChips').value, startLevel: $('#setLevel').value,
      levelMinutes: $('#setLevelMin').value, turnSeconds: $('#setTurn').value,
    };
    socket.emit('create', { name, avatar: myAvatar(), settings }, onJoined);
  }

  function onJoined(res) {
    if (!res || res.error) return lobbyError(res ? res.error : 'Noget gik galt');
    session = { code: res.code, token: res.token };
    store.set('poker.session', session);
    history.replaceState(null, '', `?bord=${res.code}`);
    showGame();
  }

  function showLobby() {
    $('#game').hidden = true;
    $('#lobby').hidden = false;
    state = null;
  }

  function showGame() {
    $('#lobby').hidden = true;
    $('#game').hidden = false;
    $('#chatLog').innerHTML = '';
    resetTable();
  }

  // ==========================================================
  // Opbygning af bordet
  // ==========================================================
  const seatEls = [];
  const betEls = [];
  const slotEls = [];

  function buildTable() {
    const seats = $('#seats');
    const bets = $('#bets');
    for (let i = 0; i < 6; i++) {
      const s = document.createElement('div');
      s.className = 'seat empty';
      s.innerHTML = `
        <div class="seat-cards"></div>
        <div class="act-tag"></div>
        <div class="bubble"></div>
        <div class="avatar"><div class="ring"></div><span class="emoji"></span></div>
        <div class="plate"><div class="nm"></div><div class="ch"></div></div>`;
      s.q = {
        cards: s.querySelector('.seat-cards'), tag: s.querySelector('.act-tag'), bubble: s.querySelector('.bubble'),
        avatar: s.querySelector('.avatar'), emoji: s.querySelector('.emoji'), ring: s.querySelector('.ring'),
        nm: s.querySelector('.nm'), ch: s.querySelector('.ch'),
      };
      seats.appendChild(s);
      seatEls.push(s);
      const b = document.createElement('div');
      b.className = 'bet-spot';
      bets.appendChild(b);
      betEls.push(b);
    }
    const board = $('#board');
    for (let i = 0; i < 5; i++) {
      const sl = document.createElement('div');
      sl.className = 'slot';
      board.appendChild(sl);
      slotEls.push(sl);
    }
  }

  function resetTable() {
    seatEls.forEach((s) => { s._cardsKey = null; delete s.dataset.dealt; s.q.cards.innerHTML = ''; });
    betEls.forEach((b) => { b._amt = -1; b.innerHTML = ''; });
    slotEls.forEach((s) => { s._c = null; s.innerHTML = ''; });
    $('#fx').innerHTML = '';
    abSig = '';
  }

  const vis = (seat) => (state && state.you && state.you.seat != null ? (seat - state.you.seat + 6) % 6 : seat);

  // ---------- kort og chips ----------
  function cardHTML(c, extra = '') {
    if (!c || c === '??') return `<div class="card back ${extra}"></div>`;
    const r = c[0] === 'T' ? '10' : c[0];
    const s = c[1];
    const red = s === 'h' || s === 'd' ? 'red' : '';
    return `<div class="card face ${red} ${extra}" data-c="${c}"><span class="cr">${r}<i>${SUIT[s]}</i></span><span class="cs">${SUIT[s]}</span><span class="cr br">${r}<i>${SUIT[s]}</i></span></div>`;
  }
  const flipHTML = (c, delay = 0) => `<div class="flip" style="animation-delay:${delay}ms">${cardHTML(c)}<div class="card back"></div></div>`;

  const DENOMS = [1000, 500, 100, 25, 5, 1];
  function chipStack(amount, maxCols = 4) {
    let rest = Math.max(0, Math.round(amount));
    const cols = [];
    for (const d of DENOMS) {
      const n = Math.floor(rest / d);
      if (n > 0) { cols.push([d, n]); rest -= n * d; }
    }
    const shown = cols.slice(0, maxCols);
    const maxH = Math.max(1, ...shown.map(([, n]) => Math.min(n, 10)));
    return `<div class="stack" style="height:calc(${maxH - 1} * var(--u) * .3 + var(--u) * 1.7)">${shown.map(([d, n]) => {
      const k = Math.min(n, 10);
      let chips = '';
      for (let i = 0; i < k; i++) chips += `<i class="chip c${d}" style="--i:${i}"></i>`;
      return `<div class="chip-col" style="height:calc(${k - 1} * var(--u) * .3 + var(--u) * 1.7)">${chips}</div>`;
    }).join('')}</div>`;
  }
  const miniChips = (n = 3, denom = 25) => {
    let s = '';
    for (let i = 0; i < n; i++) s += `<i class="chip c${denom}" style="--i:${i}"></i>`;
    return `<div class="stack"><div class="chip-col" style="height:calc(${n - 1} * var(--u) * .3 + var(--u) * 1.7)">${s}</div></div>`;
  };
  const denomFor = (amt) => DENOMS.find((d) => amt >= d * 2) || 1;

  // ==========================================================
  // Effekter
  // ==========================================================
  const animOK = () => !document.hidden;
  function px(p) {
    const t = $('#table');
    return [t.clientWidth * p[0] / 100, t.clientHeight * p[1] / 100];
  }
  function fly(from, to, html, opts = {}) {
    const { dur = 450, delay = 0, fade = false, rot = 0, scaleTo = 1, easing = 'cubic-bezier(.25,.75,.3,1)' } = opts;
    return new Promise((resolve) => {
      if (!animOK()) return resolve();
      const el = document.createElement('div');
      el.className = 'fly';
      el.innerHTML = html;
      $('#fx').appendChild(el);
      const [x0, y0] = px(from);
      const [x1, y1] = px(to);
      const a = el.animate([
        { transform: `translate(${x0}px, ${y0}px) translate(-50%, -50%) rotate(0deg) scale(1)`, opacity: 1 },
        { transform: `translate(${x1}px, ${y1}px) translate(-50%, -50%) rotate(${rot}deg) scale(${scaleTo})`, opacity: fade ? 0 : 1 },
      ], { duration: dur, delay, easing, fill: 'both' });
      a.onfinish = () => { el.remove(); resolve(); };
      a.oncancel = () => { el.remove(); resolve(); };
    });
  }

  function animateDeal(next) {
    const h = next.hand;
    const order = [];
    for (let i = 1; i <= 6; i++) {
      const s = (h.dealer + i) % 6;
      const st = next.seats[s];
      if (st && st.inHand) order.push(s);
    }
    order.forEach((s) => { seatEls[s].dataset.dealt = '0'; });
    if (!animOK()) { order.forEach((s) => delete seatEls[s].dataset.dealt); return; }
    dealing = true;
    Sound.shuffle();
    const step = 110;
    let k = 0;
    const promises = [];
    for (let r = 0; r < 2; r++) {
      for (const s of order) {
        const delay = 450 + k * step;
        const target = SEAT_POS[vis(s)];
        const isMe = s === next.you.seat;
        const to = isMe ? [target[0] + L.heroCard[0], target[1] + L.heroCard[1]] : [target[0], target[1] - 7];
        const rot = (r === 0 ? -1 : 1) * (8 + Math.random() * 6) + 360;
        setTimeout(() => Sound.card(), delay);
        promises.push(fly(DECK_POS, to, '<div class="card back"></div>', { dur: 380, delay, rot, scaleTo: isMe ? 1.5 : 1 }).then(() => {
          const el = seatEls[s];
          if (!state || !state.hand || state.hand.id !== h.id) return;
          if (r === 0) el.dataset.dealt = '1';
          else delete el.dataset.dealt;
        }));
        k++;
      }
    }
    Promise.all(promises).then(() => { dealing = false; });
  }

  // ==========================================================
  // Modtag tilstand fra serveren
  // ==========================================================
  socket.on('state', (next) => {
    const prev = state;
    clockOffset = next.serverNow - Date.now();
    state = next;
    if ($('#game').hidden) showGame();

    const h = next.hand;
    const ph = prev && prev.hand;
    const sameHand = h && ph && h.id === ph.id;
    const newHand = h && (!ph || ph.id !== h.id);

    if (newHand) {
      resetHandVisuals();
      if (prev) animateDeal(next);
    }
    if (!h && ph) resetHandVisuals();

    // forhånds-handlinger nulstilles ved ny gade
    const pk = h ? `${h.id}-${h.street}` : '';
    if (pk !== preKey) { preKey = pk; if (preAction !== 'callany' || !sameHand) preAction = null; }
    actionSent = false;

    render(prev);
    if (prev && sameHand) animateDiff(prev, next);
    if (sameHand && ph && ph.board.length !== h.board.length) {
      for (let i = ph.board.length; i < h.board.length; i++) Sound.flip((i - ph.board.length) * 0.15);
    }

    // min tur
    if (h && next.actions && (!ph || ph.toAct !== h.toAct || !sameHand)) {
      if (!tryPreAction(next)) {
        Sound.turn();
        if (document.hidden) flashTitle();
      }
    }
  });

  function resetHandVisuals() {
    seatEls.forEach((s) => { s._cardsKey = null; delete s.dataset.dealt; s.classList.remove('winner'); });
    slotEls.forEach((s) => { s._c = null; s.innerHTML = ''; });
    betEls.forEach((b) => { b._amt = -1; b.classList.remove('hide'); });
    $('#banner').classList.remove('show');
  }

  function animateDiff(prev, next) {
    const ph = prev.hand;
    const h = next.hand;
    let collected = false;
    for (let s = 0; s < 6; s++) {
      const a = prev.seats[s];
      const b = next.seats[s];
      if (!a || !b) continue;
      // indsats øget → chips flyver fra spilleren til feltet
      if (b.bet > a.bet) {
        const add = b.bet - a.bet;
        const bet = betEls[s];
        bet.classList.add('hide');
        const p0 = SEAT_POS[vis(s)];
        fly(p0, BET_POS[vis(s)], miniChips(Math.min(5, 2 + Math.floor(Math.log10(add + 1))), denomFor(add)), { dur: 380 })
          .then(() => bet.classList.remove('hide'));
        Sound.chips(Math.min(6, 2 + Math.floor(add / Math.max(1, h.bb))));
        if (b.allIn && !a.allIn) setTimeout(() => Sound.allin(), 120);
      }
      // indsatser samlet i potten
      if (a.bet > 0 && b.bet === 0 && !b.folded) {
        fly(BET_POS[vis(s)], POT_POS, miniChips(3, denomFor(a.bet)), { dur: 420, delay: 60 });
        collected = true;
      } else if (a.bet > 0 && b.bet === 0 && b.folded) {
        fly(BET_POS[vis(s)], POT_POS, miniChips(3, denomFor(a.bet)), { dur: 420, delay: 60 });
        collected = true;
      }
      // fold → kortene smides ind mod midten
      if (b.folded && !a.folded) {
        const p0 = SEAT_POS[vis(s)];
        const from = s === next.you.seat ? [p0[0] + L.heroCard[0], p0[1] + L.heroCard[1]] : [p0[0], p0[1] - 6];
        fly(from, [DECK_POS[0] + (Math.random() * 6 - 3), DECK_POS[1] - 8], '<div class="card back"></div><div class="card back" style="position:absolute;left:calc(var(--u) * .6);top:calc(var(--u) * .2)"></div>', { dur: 450, fade: true, rot: 120 });
        Sound.fold();
      }
      if (b.action && b.action.type === 'check' && (!a.action || a.action.type !== 'check')) Sound.check();
    }
    if (collected) Sound.slide();

    // vindere → potten flyver til dem
    if (h.results && !ph.results) {
      const amt = h.results.winners.reduce((x, w) => x + w.amount, 0);
      h.results.winners.forEach((w, i) => {
        fly(POT_POS, SEAT_POS[vis(w.seat)], chipStack(w.amount, 3), { dur: 650, delay: 500 + i * 250, scaleTo: 0.8 });
      });
      setTimeout(() => {
        Sound.chips(Math.min(9, 3 + Math.floor(amt / Math.max(1, h.bb) / 4)));
        if (h.results.winners.some((w) => w.seat === next.you.seat)) Sound.win();
      }, 750);
    }
  }

  function tryPreAction(next) {
    if (!preAction || !next.actions || actionSent) return false;
    const a = next.actions;
    let act = null;
    if (preAction === 'checkfold') act = a.canCheck ? 'check' : 'fold';
    else if (preAction === 'check') act = a.canCheck ? 'check' : null;
    else if (preAction === 'callany') act = a.canCheck ? 'check' : 'call';
    preAction = null;
    if (!act) return false;
    sendAction(act);
    return true;
  }

  // ==========================================================
  // Tegn bordet
  // ==========================================================
  function render() {
    if (!state) return;
    const h = state.hand;
    $('#codeTxt').textContent = state.code;
    renderBlinds();

    const results = h && h.results;
    const winSeats = new Set(results ? results.winners.map((w) => w.seat) : []);
    const winCards = new Set();
    if (results && results.showdown) results.winners.forEach((w) => (w.cards || []).forEach((c) => winCards.add(c)));

    // ---- pladser ----
    for (let i = 0; i < 6; i++) {
      const el = seatEls[i];
      const st = state.seats[i];
      const v = vis(i);
      const [x, y] = SEAT_POS[v];
      el.style.left = x + '%';
      el.style.top = y + '%';
      el.classList.toggle('hero', !!(st && st.isYou));
      el.classList.toggle('you', !!(st && st.isYou));
      if (!st) {
        el.className = 'seat empty';
        el.q.emoji.textContent = '';
        el.q.avatar.style.background = '';
        el.q.nm.textContent = 'Ledig plads';
        el.q.ch.textContent = '';
        el.q.tag.className = 'act-tag';
        el.q.cards.innerHTML = '';
        el._cardsKey = null;
        betEls[i].innerHTML = ''; betEls[i]._amt = -1;
        continue;
      }
      el.classList.remove('empty');
      el.classList.toggle('folded', st.inHand && st.folded);
      el.classList.toggle('out', !st.inHand && (st.sittingOut || st.chips === 0));
      el.classList.toggle('offline', !st.connected);
      el.classList.toggle('turn', !!(h && h.toAct === i && !results));
      el.classList.toggle('winner', winSeats.has(i));
      el.q.emoji.textContent = AVATARS[st.avatar % AVATARS.length];
      el.q.avatar.style.background = avBg(st.avatar);
      el.q.nm.innerHTML = esc(st.name) + (st.isHost ? '<span class="host" title="Vært">👑</span>' : '');
      el.q.ch.textContent = st.inHand && st.allIn && !results ? 'ALL-IN' : st.chips === 0 && !st.inHand ? 'Ingen chips' : st.sittingOut && !st.inHand ? 'Pause' : fmt(st.chips) + ' kr';

      // tag over avataren
      let tagText = '', tagCls = '';
      const w = results && results.winners.find((x) => x.seat === i);
      if (w) { tagText = `Vinder +${fmt(w.amount)}`; tagCls = 'win'; }
      else if (results && results.showdown && results.handNames && results.handNames[i]) { tagText = results.handNames[i]; tagCls = 'hand'; }
      else if (st.action && h && !results) {
        const a = st.action;
        const L = { fold: 'Fold', check: 'Check', call: `Call ${fmt(a.amount)}`, bet: `Byd ${fmt(a.amount)}`, raise: `Hæv ${fmt(a.amount)}`, allin: 'All-in', sb: 'Small blind', bb: 'Big blind' };
        tagText = L[a.type] || ''; tagCls = a.type;
      }
      el.q.tag.textContent = tagText;
      el.q.tag.className = 'act-tag ' + tagCls + (tagText ? ' show' : '');

      // kort
      const key = st.cards.join(',') + (st.folded ? 'F' : '');
      if (key !== el._cardsKey) {
        const prevCards = el._cardsKey ? el._cardsKey.replace('F', '').split(',') : [];
        el.q.cards.innerHTML = st.cards.map((c, k) => {
          if (c !== '??' && prevCards[k] === '??') return flipHTML(c, k * 120);
          if (c !== '??' && !st.isYou && !prevCards[k]) return flipHTML(c, k * 120);
          return cardHTML(c, st.isYou && !prevCards[k] ? 'pop' : '');
        }).join('');
        if (prevCards.includes('??') && st.cards.some((c) => c !== '??')) Sound.flip();
        el._cardsKey = key;
      }
      el.q.cards.classList.toggle('shown', !st.isYou && st.cards.some((c) => c !== '??'));

      // indsats
      const bet = betEls[i];
      const [bx, by] = BET_POS[v];
      bet.style.left = bx + '%';
      bet.style.top = by + '%';
      if (bet._amt !== st.bet) {
        bet._amt = st.bet;
        bet.innerHTML = st.bet > 0 ? chipStack(st.bet) + `<div class="amt-pill">${fmt(st.bet)}</div>` : '';
      }
    }

    // vinderkort fremhæves
    $$('#table .card.face').forEach((c) => {
      const inWin = winCards.has(c.dataset.c);
      const owner = c.closest('.seat');
      const ownerSeat = owner ? seatEls.indexOf(owner) : -1;
      c.classList.toggle('win', inWin && (ownerSeat < 0 || winSeats.has(ownerSeat)));
      c.classList.toggle('dim', !!(results && results.showdown && ownerSeat < 0 && !inWin));
    });

    // ---- dealer-knap ----
    const db = $('#dealerBtn');
    const dSeat = h ? h.dealer : state.dealerSeat;
    if (dSeat != null && dSeat >= 0 && state.seats[dSeat]) {
      const [dx, dy] = DEALER_POS[vis(dSeat)];
      db.style.left = dx + '%';
      db.style.top = dy + '%';
      db.style.opacity = 1;
    } else db.style.opacity = 0;

    // ---- fælleskort ----
    const board = h ? h.board : [];
    let newIdx = 0;
    for (let i = 0; i < 5; i++) {
      const sl = slotEls[i];
      const c = board[i] || null;
      if (sl._c !== c) {
        sl.innerHTML = c ? flipHTML(c, newIdx++ * 160) : '';
        sl._c = c;
      }
    }
    // fremhæv/dæmp igen efter nye kort
    if (results && results.showdown) {
      $$('#board .card.face').forEach((c) => { c.classList.toggle('win', winCards.has(c.dataset.c)); c.classList.toggle('dim', !winCards.has(c.dataset.c)); });
    }

    // ---- pot ----
    const potEl = $('#pot');
    if (h && !results && h.pot > 0) {
      const pots = h.pots || [];
      let side = '';
      if (pots.length > 1) side = `<div class="side-pots">${pots.map((p, k) => `<span>${k === 0 ? 'Hovedpot' : 'Sidepot ' + k}: ${fmt(p.amount)}</span>`).join('')}</div>`;
      potEl.innerHTML = `<div class="pot-main">${chipStack(h.pot, 5)}</div><div class="amt-pill">Pot: ${fmt(h.pot)} kr</div>${side}`;
    } else if (h && !results) {
      let live = 0;
      state.seats.forEach((s) => { if (s && s.inHand) live += s.bet; });
      potEl.innerHTML = live > 0 ? `<div class="amt-pill">Pot: ${fmt(live)} kr</div>` : '';
    } else potEl.innerHTML = '';

    // ---- banner ----
    const banner = $('#banner');
    if (results) {
      const lines = results.winners.map((w) => {
        const st = state.seats[w.seat];
        const nm = st ? esc(st.name) : '?';
        return `🏆 ${nm} vinder ${fmt(w.amount)} kr${w.handName ? `<small>${esc(w.handName)}</small>` : ''}`;
      });
      banner.innerHTML = lines.join('<div style="height:.4cqw"></div>');
      setTimeout(() => banner.classList.add('show'), 450);
    } else banner.classList.remove('show');

    renderWait();
    renderActionBar();
    if (!$('#side-stats').hidden) renderStats();
  }

  function renderBlinds() {
    const b = state.blinds;
    let txt = `<span class="lvl">Blinds</span><b>${fmt(b.sb)} / ${fmt(b.bb)}</b>`;
    if (state.started && b.nextAt) {
      const ms = Math.max(0, b.nextAt - serverNow());
      const m = Math.floor(ms / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      txt += ` · stiger til ${fmt(b.next.sb)}/${fmt(b.next.bb)} om <b>${m}:${String(s).padStart(2, '0')}</b>`;
    }
    if (state.hand) txt += ` · hånd #${state.hand.id}`;
    $('#blindsInfo').innerHTML = txt;
  }

  function renderWait() {
    const box = $('#waitBox');
    const players = state.seats.filter(Boolean);
    if (!state.started) {
      const host = players.find((p) => p.isHost);
      box.hidden = false;
      box.innerHTML = `
        <h3>${players.length < 2 ? 'Venter på spillere…' : `${players.length} spillere ved bordet`}</h3>
        <p>Send koden til dine venner, så de kan sætte sig:</p>
        <div class="big-code">${state.code}</div>
        ${state.you.isHost
          ? `<button class="btn btn-gold" id="startBtn" ${players.length < 2 ? 'disabled' : ''}>Start spillet</button>`
          : `<p>Venter på at ${esc(host ? host.name : 'værten')} starter spillet</p>`}`;
      const sb = $('#startBtn');
      if (sb) sb.onclick = () => socket.emit('start');
    } else if (!state.hand) {
      box.hidden = false;
      box.innerHTML = `<h3>Venter på flere spillere…</h3><p>Der skal være mindst 2 spillere med chips, der ikke holder pause.</p><div class="big-code">${state.code}</div>`;
    } else box.hidden = true;
  }

  // ==========================================================
  // Handlingsbjælken
  // ==========================================================
  function renderActionBar() {
    const bar = $('#actionBar');
    const h = state.hand;
    const me = state.seats[state.you.seat];
    if (!me) { bar.innerHTML = ''; return; }
    const a = state.actions;
    const inLive = h && !h.results && me.inHand && !me.folded && !me.allIn;
    const toActName = h && h.toAct != null && state.seats[h.toAct] ? state.seats[h.toAct].name : '';
    const sig = JSON.stringify([!!a && !actionSent, a, inLive, preAction, me.chips, me.sittingOut, me.inHand, me.folded, me.allIn, state.started, h && h.id, h && h.street, h && !!h.results, toActName]);
    if (sig === abSig) return;
    abSig = sig;

    if (a && !actionSent) {
      const rk = `${h.id}-${h.street}-${a.currentBet}`;
      if (rk !== raiseKey) { raiseKey = rk; raiseTo = a.minTo; }
      raiseTo = Math.min(Math.max(raiseTo, a.minTo), a.maxTo);
      const callAllIn = a.toCall > 0 && a.toCall >= a.maxTo - a.myBet;
      bar.innerHTML = `
        <div class="ab-main">
          <button class="btn btn-red" data-act="fold">Fold<small>F</small></button>
          ${a.canCheck
            ? '<button class="btn btn-blue" data-act="check">Check<small>C</small></button>'
            : `<button class="btn btn-green" data-act="call">${callAllIn ? 'All-in' : 'Call'} ${fmt(a.toCall)}<small>C</small></button>`}
          ${a.canRaise ? `<button class="btn btn-gold" data-act="raise"><span id="raiseLbl"></span><small>R</small></button>` : ''}
        </div>
        ${a.canRaise ? `
        <div class="raise-box">
          <div class="presets">
            <button data-pre="min">Min</button>
            <button data-pre="0.5">½ pot</button>
            <button data-pre="0.75">¾ pot</button>
            <button data-pre="1">Pot</button>
            <button data-pre="all">All-in</button>
          </div>
          <div class="slider-row">
            <input type="range" id="raiseRange" min="${a.minTo}" max="${a.maxTo}" step="1" value="${raiseTo}">
            <input type="number" id="raiseNum" min="${a.minTo}" max="${a.maxTo}" value="${raiseTo}">
          </div>
        </div>` : ''}`;
      if (a.canRaise) {
        const setRaise = (v, from) => {
          v = Math.round(Number(v) || a.minTo);
          v = Math.min(Math.max(v, a.minTo), a.maxTo);
          raiseTo = v;
          if (from !== 'range') $('#raiseRange').value = v;
          if (from !== 'num') $('#raiseNum').value = v;
          $('#raiseLbl').textContent = v >= a.maxTo ? `All-in ${fmt(v)}` : `${a.isBet ? 'Byd' : 'Hæv til'} ${fmt(v)}`;
        };
        setRaise(raiseTo);
        $('#raiseRange').addEventListener('input', (e) => setRaise(e.target.value, 'range'));
        $('#raiseNum').addEventListener('change', (e) => setRaise(e.target.value, 'num'));
        $('#raiseNum').addEventListener('keydown', (e) => { if (e.key === 'Enter') { setRaise(e.target.value); sendAction('raise'); } });
        bar.querySelectorAll('[data-pre]').forEach((b) => b.addEventListener('click', () => {
          const p = b.dataset.pre;
          if (p === 'min') return setRaise(a.minTo);
          if (p === 'all') return setRaise(a.maxTo);
          const f = parseFloat(p);
          const potAfterCall = a.potTotal + a.toCall;
          let to = a.currentBet + f * potAfterCall;
          const bb = h.bb;
          to = Math.round(to / bb) * bb || to;
          setRaise(to);
        }));
      }
      bar.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => sendAction(b.dataset.act)));
      return;
    }

    // ikke min tur
    const parts = [];
    if (!state.started) {
      parts.push(`<div class="ab-info">${state.you.isHost ? 'Du er vært – tryk <b>Start spillet</b>, når alle er klar.' : 'Venter på at spillet starter…'}</div>`);
    } else if (inLive) {
      parts.push(`<div class="ab-info">${actionSent ? 'Sender…' : toActName ? `Venter på <b>${esc(toActName)}</b>…` : 'Venter…'}</div>`);
      const opt = (k, label) => `<label class="${preAction === k ? 'on' : ''}"><input type="checkbox" data-preact="${k}" ${preAction === k ? 'checked' : ''}> ${label}</label>`;
      parts.push(`<div class="pre">${opt('checkfold', 'Check / Fold')}${opt('check', 'Check')}${opt('callany', 'Call alt')}</div>`);
    } else {
      let info = '';
      if (h && h.results) info = 'Næste hånd starter om lidt…';
      else if (me.inHand && me.allIn && h) info = '<b>Du er all-in</b> – krydser fingre 🤞';
      else if (me.inHand && me.folded) info = 'Du har foldet. Venter på næste hånd…';
      else if (me.chips === 0) info = 'Du er løbet tør for chips.';
      else if (me.sittingOut) info = 'Du holder pause og får ikke kort.';
      else if (h) info = 'Du kommer med i næste hånd.';
      else info = 'Venter…';
      parts.push(`<div class="ab-info">${info}</div>`);
      const btns = [];
      if (me.chips === 0 && !(me.inHand && !me.folded && h && !h.results)) btns.push(`<button class="btn btn-gold" id="rebuyBtn">Køb ind igen (${fmt(state.settings.startChips)} kr)</button>`);
      if (me.chips > 0) btns.push(`<button class="btn btn-ghost btn-small" id="sitBtn">${me.sittingOut ? '▶ Spil med igen' : '⏸ Hold pause'}</button>`);
      if (btns.length) parts.push(`<div class="ab-row">${btns.join('')}</div>`);
    }
    if (state.started && inLive) {
      parts.push(`<div class="ab-row"><button class="btn btn-ghost btn-small" id="sitBtn">${me.sittingOut ? '▶ Spil med igen' : '⏸ Hold pause efter hånden'}</button></div>`);
    }
    bar.innerHTML = parts.join('');
    bar.querySelectorAll('[data-preact]').forEach((cb) => cb.addEventListener('change', () => {
      preAction = cb.checked ? cb.dataset.preact : null;
      abSig = '';
      renderActionBar();
    }));
    const rb = $('#rebuyBtn');
    if (rb) rb.onclick = () => socket.emit('rebuy');
    const sb = $('#sitBtn');
    if (sb) sb.onclick = () => socket.emit('sitout', !me.sittingOut);
  }

  function sendAction(type) {
    if (!state || !state.actions || actionSent) return;
    const a = state.actions;
    if (type === 'raise' && !a.canRaise) return;
    if (type === 'check' && !a.canCheck) type = 'call';
    socket.emit('action', { type, amount: type === 'raise' ? raiseTo : undefined });
    actionSent = true;
    abSig = '';
    renderActionBar();
  }

  document.addEventListener('keydown', (e) => {
    if (!state || !state.actions || actionSent) return;
    if (e.target.matches('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'f') sendAction('fold');
    else if (k === 'c') sendAction(state.actions.canCheck ? 'check' : 'call');
    else if (k === 'r' && state.actions.canRaise) sendAction('raise');
  });

  // ==========================================================
  // Chat og statistik
  // ==========================================================
  function addChat(m) {
    const log = $('#chatLog');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const d = document.createElement('div');
    d.className = 'm ' + m.kind;
    if (m.kind === 'chat') {
      d.innerHTML = `<span class="av" style="background:${avBg(m.avatar)}">${AVATARS[m.avatar % AVATARS.length]}</span><span><b>${esc(m.name)}</b>${esc(m.text)}</span>`;
    } else d.textContent = m.text;
    log.appendChild(d);
    while (log.children.length > 200) log.firstChild.remove();
    if (atBottom || m.kind === 'chat') log.scrollTop = log.scrollHeight;
  }

  socket.on('chatHistory', (list) => { $('#chatLog').innerHTML = ''; list.forEach(addChat); });
  socket.on('chat', (m) => {
    addChat(m);
    if (m.kind === 'chat') {
      // vis en taleboble ved spilleren
      if (state) {
        const i = state.seats.findIndex((s) => s && s.name === m.name);
        if (i >= 0) {
          const b = seatEls[i].q.bubble;
          b.textContent = m.text.length > 60 ? m.text.slice(0, 57) + '…' : m.text;
          b.classList.add('show');
          clearTimeout(b._t);
          b._t = setTimeout(() => b.classList.remove('show'), 4500);
        }
        if (!state.seats[state.you.seat] || state.seats[state.you.seat].name !== m.name) Sound.msg();
      }
      if (!$('#side').classList.contains('open') && getComputedStyle($('#sideBtn')).display !== 'none') {
        unread = true;
        $('#chatDot').hidden = false;
      }
    }
  });
  socket.on('toast', (t) => toast(t));

  $('#chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chatInput');
    const t = inp.value.trim();
    if (!t) return;
    socket.emit('chat', t);
    inp.value = '';
  });
  $('#showLog').addEventListener('change', (e) => $('#chatLog').classList.toggle('nolog', !e.target.checked));

  $$('.side-tab').forEach((b) => b.addEventListener('click', () => {
    $$('.side-tab').forEach((x) => x.classList.toggle('active', x === b));
    $('#side-chat').hidden = b.dataset.side !== 'chat';
    $('#side-stats').hidden = b.dataset.side !== 'stats';
    if (b.dataset.side === 'stats') renderStats();
  }));

  function renderStats() {
    if (!state) return;
    const rows = state.seats.filter(Boolean).sort((a, b) => b.stats.net - a.stats.net);
    const mins = state.started && state.hand ? '' : '';
    $('#statsBox').innerHTML = `
      <div class="stats-meta">
        <div><small>Hænder spillet</small><b>${state.hand ? state.hand.id : 0}</b></div>
        <div><small>Blinds nu</small><b>${fmt(state.blinds.sb)} / ${fmt(state.blinds.bb)}</b></div>
      </div>
      <table class="stats-table">
        <thead><tr><th>Spiller</th><th class="num">Hænder</th><th class="num">Vundet</th><th class="num">Største pot</th><th class="num">+/-</th></tr></thead>
        <tbody>${rows.map((p) => {
          const pct = p.stats.hands ? Math.round((p.stats.won / p.stats.hands) * 100) : 0;
          const net = p.stats.net;
          return `<tr>
            <td>${AVATARS[p.avatar % AVATARS.length]} ${esc(p.name)}${p.isYou ? ' <span style="color:var(--muted)">(dig)</span>' : ''}</td>
            <td class="num">${p.stats.hands}</td>
            <td class="num">${p.stats.won} <span style="color:var(--muted)">(${pct}%)</span></td>
            <td class="num">${fmt(p.stats.biggestPot)}</td>
            <td class="num ${net > 0 ? 'pos' : net < 0 ? 'neg' : ''}">${net > 0 ? '+' : ''}${fmt(net)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
      <p class="stats-note">+/- er dine chips nu minus alt, du har købt ind for${mins}. Det er kun spillepenge 🙂</p>`;
  }

  // ==========================================================
  // Topbjælke og diverse
  // ==========================================================
  function toast(t) {
    const el = $('#toast');
    el.textContent = t;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  $('#codeBtn').addEventListener('click', async () => {
    if (!state) return;
    const link = `${location.origin}${location.pathname}?bord=${state.code}`;
    try { await navigator.clipboard.writeText(link); toast('Link kopieret – send det til dine venner'); }
    catch (e) { toast(`Koden er ${state.code}`); }
  });

  const setSoundIcon = () => { $('#soundBtn').textContent = soundOn ? '🔊' : '🔇'; };
  setSoundIcon();
  $('#soundBtn').addEventListener('click', () => { soundOn = !soundOn; store.set('poker.sound', soundOn); setSoundIcon(); if (soundOn) { Sound.unlock(); Sound.chips(3); } });

  $('#sideBtn').addEventListener('click', () => { $('#side').classList.add('open'); unread = false; $('#chatDot').hidden = true; });
  $('#sideClose').addEventListener('click', () => $('#side').classList.remove('open'));

  $('#leaveBtn').addEventListener('click', () => {
    if (!confirm('Vil du forlade bordet? Dine chips forsvinder.')) return;
    socket.emit('leave');
    store.del('poker.session');
    session = null;
    history.replaceState(null, '', location.pathname);
    showLobby();
  });

  let titleTimer = null;
  function flashTitle() {
    if (titleTimer) return;
    let on = false;
    titleTimer = setInterval(() => { document.title = (on = !on) ? '🔔 Din tur!' : 'Pokerbord'; }, 900);
    const stop = () => { clearInterval(titleTimer); titleTimer = null; document.title = 'Pokerbord'; document.removeEventListener('visibilitychange', stop); };
    document.addEventListener('visibilitychange', stop);
  }

  // timer-ring og nedtælling
  function frame() {
    if (state && state.hand && state.hand.toAct != null && !state.hand.results) {
      const h = state.hand;
      const el = seatEls[h.toAct];
      const total = state.settings.turnSeconds * 1000;
      const left = h.deadline - serverNow();
      const p = Math.max(0, Math.min(1, left / total));
      el.q.ring.style.setProperty('--p', p.toFixed(4));
      el.q.ring.style.setProperty('--rc', p > 0.5 ? '#3ccf7a' : p > 0.22 ? '#f2c14e' : '#e0475b');
      if (state.actions && !actionSent && left < 5500 && left > 0) {
        const sec = Math.ceil(left / 1000);
        if (sec !== lastTick) { lastTick = sec; Sound.tick(); }
      }
    }
    requestAnimationFrame(frame);
  }
  setInterval(() => { if (state && !$('#game').hidden) renderBlinds(); }, 1000);

  // ==========================================================
  // Forbindelse
  // ==========================================================
  socket.on('connect', () => {
    if (session && session.code && session.token) {
      socket.emit('join', { code: session.code, token: session.token, name: profile.name, avatar: profile.avatar }, (res) => {
        if (!res || res.error) {
          store.del('poker.session');
          session = null;
          if (!$('#game').hidden) { showLobby(); lobbyError('Bordet findes ikke længere. Opret et nyt eller deltag med en kode.'); }
          return;
        }
        if ($('#game').hidden) showGame();
      });
    }
  });
  socket.on('disconnect', () => toast('Forbindelsen blev afbrudt – prøver igen…'));

  buildTable();
  applyLayout();
  initLobby();
  requestAnimationFrame(frame);
})();
