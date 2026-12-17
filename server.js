'use strict';
/*
 * Pokerbord v2 – Texas Hold'em til dig og dine venner (kun spillepenge).
 * Server: Express + Socket.IO. Al spillogik ligger her, så ingen kan snyde fra browseren.
 */
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

// ---------------------------------------------------------------------------
// Konstanter
// ---------------------------------------------------------------------------
const MAX_SEATS = 6;
const BLIND_LEVELS = [
  [5, 10], [10, 20], [15, 30], [20, 40], [25, 50], [50, 100], [75, 150],
  [100, 200], [150, 300], [200, 400], [300, 600], [400, 800], [500, 1000],
  [750, 1500], [1000, 2000], [1500, 3000], [2000, 4000],
];
const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const AVATAR_COUNT = 12;

const RANK_ONE = { 2: 'to', 3: 'tre', 4: 'fire', 5: 'fem', 6: 'seks', 7: 'syv', 8: 'otte', 9: 'ni', 10: 'ti', 11: 'knægt', 12: 'dame', 13: 'konge', 14: 'es' };
const RANK_MANY = { 2: 'toere', 3: 'treere', 4: 'firere', 5: 'femmere', 6: 'seksere', 7: 'syvere', 8: 'ottere', 9: 'niere', 10: 'tiere', 11: 'knægte', 12: 'damer', 13: 'konger', 14: 'esser' };

// ---------------------------------------------------------------------------
// Kort og håndevaluering
// ---------------------------------------------------------------------------
const rankVal = (c) => RANKS.indexOf(c[0]) + 2;

function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Score for præcis 5 kort: [kategori, tiebreakers...] – højere er bedre. */
function eval5(cards) {
  const vals = cards.map(rankVal).sort((a, b) => b - a);
  const flush = cards.every((c) => c[1] === cards[0][1]);
  const uniq = [...new Set(vals)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (vals[0] - vals[4] === 4) straightHigh = vals[0];
    else if (vals[0] === 14 && vals[1] === 5) straightHigh = 5; // A-2-3-4-5
  }
  const counts = {};
  for (const v of vals) counts[v] = (counts[v] || 0) + 1;
  const g = Object.entries(counts).map(([v, c]) => [c, +v]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  if (straightHigh && flush) return [8, straightHigh];
  if (g[0][0] === 4) return [7, g[0][1], g[1][1]];
  if (g[0][0] === 3 && g[1][0] === 2) return [6, g[0][1], g[1][1]];
  if (flush) return [5, ...vals];
  if (straightHigh) return [4, straightHigh];
  if (g[0][0] === 3) return [3, g[0][1], g[1][1], g[2][1]];
  if (g[0][0] === 2 && g[1][0] === 2) return [2, g[0][1], g[1][1], g[2][1]];
  if (g[0][0] === 2) return [1, g[0][1], g[1][1], g[2][1], g[3][1]];
  return [0, ...vals];
}

function cmpScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

function handName(s) {
  switch (s[0]) {
    case 8: return s[1] === 14 ? 'Royal flush' : `Straight flush til ${RANK_ONE[s[1]]}`;
    case 7: return `Fire ens, ${RANK_MANY[s[1]]}`;
    case 6: return `Fuldt hus, ${RANK_MANY[s[1]]} over ${RANK_MANY[s[2]]}`;
    case 5: return `Flush, ${RANK_ONE[s[1]]}-høj`;
    case 4: return `Straight til ${RANK_ONE[s[1]]}`;
    case 3: return `Tre ens, ${RANK_MANY[s[1]]}`;
    case 2: return `To par, ${RANK_MANY[s[1]]} og ${RANK_MANY[s[2]]}`;
    case 1: return `Et par ${RANK_MANY[s[1]]}`;
    default: return `Højeste kort: ${RANK_ONE[s[1]]}`;
  }
}

/** Bedste 5-korts hånd ud af 5–7 kort. */
function bestHand(cards) {
  let best = null;
  let bestCards = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const s = eval5(five);
            if (!best || cmpScore(s, best) > 0) { best = s; bestCards = five; }
          }
  return { score: best, cards: bestCards, name: handName(best) };
}

/** Del indsatser op i hovedpot og sidepotter. entries: [{seat, amount, folded}] */
function buildPots(entries) {
  const levels = [...new Set(entries.map((e) => e.amount).filter((x) => x > 0))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const L of levels) {
    let amount = 0;
    for (const e of entries) amount += Math.min(e.amount, L) - Math.min(e.amount, prev);
    const eligible = entries.filter((e) => !e.folded && e.amount >= L).map((e) => e.seat);
    prev = L;
    if (amount <= 0) continue;
    if (eligible.length === 0) {
      if (pots.length) pots[pots.length - 1].amount += amount;
      else pots.push({ amount, eligible: entries.filter((e) => !e.folded).map((e) => e.seat) });
      continue;
    }
    const last = pots[pots.length - 1];
    if (last && last.eligible.length === eligible.length && last.eligible.every((s) => eligible.includes(s))) last.amount += amount;
    else pots.push({ amount, eligible });
  }
  return pots;
}

function makeCode(tables) {
  let code;
  do {
    code = '';
    for (let i = 0; i < 5; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  } while (tables.has(code));
  return code;
}

// ---------------------------------------------------------------------------
// Dagens penge: hver person har 5.000 kr, som fyldes op hver 24. time.
// Gemmes i en gratis Upstash-database, hvis UPSTASH_REDIS_REST_URL og
// UPSTASH_REDIS_REST_TOKEN er sat i Render. Ellers huskes de kun, til serveren sover.
// ---------------------------------------------------------------------------
const DAILY = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KV_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const KV_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const wallets = new Map(); // nøgle -> { balance, refillAt }
const walletKey = (name) => 'poker:wallet:' + name.toLowerCase();

async function kv(cmd) {
  if (!KV_URL || !KV_TOKEN) return null;
  const r = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error('Database-fejl ' + r.status);
  return (await r.json()).result;
}

async function loadWallet(name) {
  const key = walletKey(name);
  let w = wallets.get(key);
  if (!w && KV_URL) {
    try {
      const raw = await kv(['GET', key]);
      if (raw) { const d = JSON.parse(raw); w = { balance: Math.max(0, Math.floor(+d.balance || 0)), refillAt: +d.refillAt || 0 }; }
    } catch (e) { console.error('Kunne ikke hente pung:', e.message); }
  }
  if (!w) w = { balance: DAILY, refillAt: Date.now() + DAY_MS };
  w.key = key;
  wallets.set(key, w);
  return w;
}

/** Fyld op til 5.000 kr, hvis der er gået 24 timer. Giver beløbet, der blev lagt til. */
function refillIfDue(w) {
  const now = Date.now();
  if (now < w.refillAt) return 0;
  const before = w.balance;
  if (w.balance < DAILY) w.balance = DAILY;
  w.refillAt = now + DAY_MS;
  return w.balance - before;
}

function saveWallets(list) {
  const ws = list.filter(Boolean);
  if (!ws.length || !KV_URL) return;
  const cmd = ['MSET'];
  for (const w of ws) cmd.push(w.key, JSON.stringify({ balance: w.balance, refillAt: w.refillAt }));
  kv(cmd).catch((e) => console.error('Kunne ikke gemme pung:', e.message));
}

function timeLeft(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} t ${m % 60} min` : `${m} min`;
}

const cleanName = (s) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);

// ---------------------------------------------------------------------------
// Bordet
// ---------------------------------------------------------------------------
class Table {
  constructor(code, io, settings, onEmpty) {
    this.code = code;
    this.io = io;
    this.onEmpty = onEmpty;
    this.seats = new Array(MAX_SEATS).fill(null); // token pr. plads
    this.players = new Map(); // token -> spiller
    this.hostToken = null;
    this.settings = {
      startChips: 500, startLevel: 0, levelMinutes: 10, turnSeconds: 25,
      ...sanitizeSettings(settings),
    };
    this.settings.startChips = DAILY; // pengene kommer fra hver spillers daglige pung
    this.started = false;
    this.gameStartAt = 0;
    this.level = this.settings.startLevel;
    this.hand = null;
    this.handCount = 0;
    this.dealerSeat = -1;
    this.chat = [];
    this.msgId = 0;
    this.timers = { turn: null, step: null, next: null };
    this.emptySince = null;
    this.speed = 1; // bruges kun af testen
  }

  // ----- hjælpere -----
  playerAt(seat) { const t = this.seats[seat]; return t ? this.players.get(t) : null; }
  get blinds() { return BLIND_LEVELS[Math.min(this.level, BLIND_LEVELS.length - 1)]; }

  levelAtTime(t) {
    if (!this.started || !this.settings.levelMinutes) return this.level;
    const lv = this.settings.startLevel + Math.floor((t - this.gameStartAt) / (this.settings.levelMinutes * 60000));
    return Math.min(lv, BLIND_LEVELS.length - 1);
  }

  wait(ms) { return Math.round(ms * this.speed); }

  clearTimers() {
    for (const k of Object.keys(this.timers)) { clearTimeout(this.timers[k]); this.timers[k] = null; }
  }

  system(text, kind = 'log') {
    const m = { id: ++this.msgId, kind, text, t: Date.now() };
    this.chat.push(m);
    if (this.chat.length > 120) this.chat.shift();
    this.io.to(this.code).emit('chat', m);
  }

  nameOf(seat) { const p = this.playerAt(seat); return p ? p.name : '?'; }

  // ----- spillere -----
  addPlayer(token, name, avatar, socketId, wallet) {
    const seat = this.seats.findIndex((s) => s === null);
    if (seat < 0) return null;
    refillIfDue(wallet);
    const p = {
      token, name, avatar: Math.abs(parseInt(avatar, 10) || 0) % AVATAR_COUNT, seat,
      chips: wallet.balance, basis: wallet.balance, wallet, buyins: 1, socketId, connected: true,
      sittingOut: false, left: false, timeouts: 0,
      stats: { hands: 0, won: 0, biggestPot: 0, showdownsWon: 0 },
      joinedAt: Date.now(),
    };
    this.players.set(token, p);
    this.seats[seat] = token;
    if (!this.hostToken) this.hostToken = token;
    this.emptySince = null;
    this.system(`${p.name} satte sig ved bordet`, 'info');
    this.maybeStartNext();
    return p;
  }

  syncWallet(p) {
    if (!p.wallet) return null;
    p.wallet.balance = p.chips;
    return p.wallet;
  }

  saveAll() {
    saveWallets([...this.players.values()].map((p) => this.syncWallet(p)));
  }

  removePlayer(p) {
    saveWallets([this.syncWallet(p)]);
    p.wallet = null;
    if (this.seats[p.seat] === p.token) this.seats[p.seat] = null;
    this.players.delete(p.token);
    if (this.hostToken === p.token) {
      const next = [...this.players.values()].find((x) => !x.left);
      this.hostToken = next ? next.token : null;
      if (next) this.system(`${next.name} er nu vært for bordet`, 'info');
    }
    if (this.players.size === 0) { this.clearTimers(); this.onEmpty(this); }
  }

  leave(p) {
    if (p.left) return;
    p.left = true;
    p.connected = false;
    this.system(`${p.name} forlod bordet`, 'info');
    const h = this.hand;
    const s = h && !h.results ? h.ps[p.seat] : null;
    if (s && !s.folded) {
      s.folded = true;
      s.action = { type: 'fold' };
      if (h.toAct === p.seat) this.afterAction(p.seat);
      else if (this.liveSeats().length === 1) this.winByFold(this.liveSeats()[0]);
    }
    saveWallets([this.syncWallet(p)]);
    p.wallet = null;
    if (!this.hand || this.hand.results || !this.hand.ps[p.seat]) this.removePlayer(p);
    this.broadcast();
  }

  /** Giv dagens penge til dem, hvor der er gået 24 timer. */
  refillSeated() {
    const changed = [];
    for (const p of this.players.values()) {
      if (p.left || !p.wallet) continue;
      this.syncWallet(p);
      const add = refillIfDue(p.wallet);
      if (add > 0 || p.wallet.refillAt > Date.now() + DAY_MS - 5000) changed.push(p.wallet);
      if (add > 0) {
        p.chips = p.wallet.balance;
        p.basis += add;
        this.system(`${p.name} har fået dagens ${DAILY.toLocaleString('da-DK')} kr`, 'info');
      }
    }
    return changed;
  }

  // ----- spilforløb -----
  eligibleSeats() {
    const out = [];
    for (let i = 0; i < MAX_SEATS; i++) {
      const p = this.playerAt(i);
      if (p && !p.left && !p.sittingOut && p.chips > 0) out.push(i);
    }
    return out;
  }

  maybeStartNext() {
    if (!this.started || (this.hand && !this.hand.results) || this.timers.next) return;
    if (this.eligibleSeats().length >= 2) {
      this.timers.next = setTimeout(() => { this.timers.next = null; this.startHand(); }, this.wait(1500));
    }
  }

  startGame() {
    if (this.started) return;
    this.started = true;
    this.gameStartAt = Date.now();
    this.level = this.settings.startLevel;
    const [sb, bb] = this.blinds;
    this.system(`Spillet er startet · blinds ${sb}/${bb}`, 'info');
    this.startHand();
  }

  startHand() {
    clearTimeout(this.timers.next); this.timers.next = null;
    // fjern spillere der er gået
    for (const p of [...this.players.values()]) if (p.left) this.removePlayer(p);
    if (!this.players.size) return;
    saveWallets(this.refillSeated());

    const seats = this.eligibleSeats();
    if (seats.length < 2) {
      this.hand = null;
      this.broadcast();
      return;
    }

    const newLevel = this.levelAtTime(Date.now());
    if (newLevel !== this.level) {
      this.level = newLevel;
      const [s, b] = this.blinds;
      this.system(`Blinds stiger til ${s}/${b}`, 'info');
    }
    const [sb, bb] = this.blinds;

    const nextIn = (from) => {
      for (let i = 1; i <= MAX_SEATS; i++) {
        const s = (from + i) % MAX_SEATS;
        if (seats.includes(s)) return s;
      }
      return -1;
    };
    this.dealerSeat = nextIn(this.dealerSeat < 0 ? crypto.randomInt(MAX_SEATS) : this.dealerSeat);
    const headsUp = seats.length === 2;
    const sbSeat = headsUp ? this.dealerSeat : nextIn(this.dealerSeat);
    const bbSeat = nextIn(sbSeat);

    const h = {
      id: ++this.handCount, deck: newDeck(), board: [], street: 'preflop',
      ps: {}, currentBet: 0, minRaise: bb, toAct: null, deadline: 0, pot: 0,
      sb, bb, dealer: this.dealerSeat, sbSeat, bbSeat, results: null,
      revealed: {}, runout: false, startedAt: Date.now(),
    };
    this.hand = h;
    for (const s of seats) {
      h.ps[s] = { cards: [], bet: 0, committed: 0, folded: false, allIn: false, acted: false, action: null };
      this.playerAt(s).stats.hands++;
    }
    // giv kort: to runder, startende til venstre for dealeren
    const order = [];
    for (let i = 1; i <= MAX_SEATS; i++) { const s = (this.dealerSeat + i) % MAX_SEATS; if (h.ps[s]) order.push(s); }
    for (let r = 0; r < 2; r++) for (const s of order) h.ps[s].cards.push(h.deck.pop());

    this.putIn(sbSeat, Math.min(sb, this.playerAt(sbSeat).chips));
    h.ps[sbSeat].action = { type: 'sb', amount: h.ps[sbSeat].bet };
    this.putIn(bbSeat, Math.min(bb, this.playerAt(bbSeat).chips));
    h.ps[bbSeat].action = { type: 'bb', amount: h.ps[bbSeat].bet };
    h.currentBet = bb;
    h.minRaise = bb;

    this.system(`— Hånd #${h.id} · dealer: ${this.nameOf(this.dealerSeat)} · blinds ${sb}/${bb} —`, 'log');
    const dealDelay = 900 + seats.length * 2 * 110;
    this.proceed(bbSeat, dealDelay);
  }

  putIn(seat, amount) {
    const p = this.playerAt(seat);
    const s = this.hand.ps[seat];
    amount = Math.max(0, Math.min(amount, p.chips));
    p.chips -= amount;
    s.bet += amount;
    s.committed += amount;
    if (p.chips === 0) s.allIn = true;
    return amount;
  }

  liveSeats() { return Object.keys(this.hand.ps).map(Number).filter((s) => !this.hand.ps[s].folded); }
  canActSeats() { return this.liveSeats().filter((s) => !this.hand.ps[s].allIn); }

  needsAction(seat) {
    const h = this.hand;
    const s = h.ps[seat];
    if (!s || s.folded || s.allIn) return false;
    if (!s.acted) {
      const others = this.canActSeats().filter((x) => x !== seat).length;
      if (others === 0 && s.bet >= h.currentBet) return false;
      return true;
    }
    return s.bet < h.currentBet;
  }

  /** Find næste spiller der skal handle efter `fromSeat`, ellers afslut runden. */
  proceed(fromSeat, extraDelay = 0) {
    const h = this.hand;
    if (this.liveSeats().length === 1) return this.winByFold(this.liveSeats()[0]);
    for (let i = 1; i <= MAX_SEATS; i++) {
      const s = (fromSeat + i) % MAX_SEATS;
      if (h.ps[s] && this.needsAction(s)) return this.setTurn(s, extraDelay);
    }
    return this.endRound(extraDelay);
  }

  setTurn(seat, extraDelay = 0) {
    const h = this.hand;
    const p = this.playerAt(seat);
    clearTimeout(this.timers.turn);
    h.toAct = seat;
    let ms = this.settings.turnSeconds * 1000;
    if (!p || p.left) ms = 400;
    else if (!p.connected) ms = Math.min(ms, 8000);
    else if (p.sittingOut && p.timeouts >= 2) ms = Math.min(ms, 4000);
    h.deadline = Date.now() + extraDelay + this.wait(ms);
    const id = h.id;
    this.timers.turn = setTimeout(() => this.onTimeout(id, seat), extraDelay + this.wait(ms));
    this.broadcast();
  }

  onTimeout(handId, seat) {
    const h = this.hand;
    if (!h || h.id !== handId || h.toAct !== seat || h.results) return;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    if (p && !p.left) {
      p.timeouts++;
      if (p.timeouts >= 2 && !p.sittingOut) {
        p.sittingOut = true;
        this.system(`${p.name} er sat over (tiden løb ud)`, 'info');
      }
    }
    this.doAction(seat, s.bet >= h.currentBet ? { type: 'check' } : { type: 'fold' }, true);
  }

  actionInfo(seat) {
    const h = this.hand;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    const toCall = Math.max(0, Math.min(h.currentBet - s.bet, p.chips));
    const others = this.canActSeats().filter((x) => x !== seat).length;
    const maxTo = s.bet + p.chips;
    const canRaise = !s.acted && others > 0 && maxTo > h.currentBet;
    const minTo = Math.min(h.currentBet + h.minRaise, maxTo);
    let potTotal = h.pot;
    for (const k in h.ps) potTotal += h.ps[k].bet;
    return { toCall, canCheck: s.bet >= h.currentBet, canRaise, minTo, maxTo, currentBet: h.currentBet, myBet: s.bet, potTotal, isBet: h.currentBet === 0 };
  }

  doAction(seat, a, auto = false) {
    const h = this.hand;
    if (!h || h.results || h.toAct !== seat) return false;
    const p = this.playerAt(seat);
    const s = h.ps[seat];
    const info = this.actionInfo(seat);
    let type = a && a.type;
    if (!auto && p) p.timeouts = 0;

    if (type === 'check' && !info.canCheck) return false;
    if (type === 'call' && info.toCall === 0) type = 'check';
    if (type === 'allin') {
      if (info.canRaise) { type = 'raise'; a = { amount: info.maxTo }; }
      else if (info.toCall > 0) type = 'call';
      else type = 'check';
    }

    const name = p ? p.name : '?';
    switch (type) {
      case 'fold':
        s.folded = true;
        s.action = { type: 'fold' };
        this.system(`${name} folder`);
        break;
      case 'check':
        s.action = { type: 'check' };
        this.system(`${name} checker`);
        break;
      case 'call': {
        const amt = this.putIn(seat, info.toCall);
        s.action = { type: s.allIn ? 'allin' : 'call', amount: s.bet };
        this.system(`${name} ${s.allIn ? 'går all-in med' : 'synes'} ${amt}`);
        break;
      }
      case 'raise': {
        if (!info.canRaise) return false;
        let to = Math.floor(Number(a.amount) || 0);
        if (to >= info.maxTo) to = info.maxTo;
        if (to < info.minTo) to = info.minTo;
        if (to <= h.currentBet) return false;
        const raiseSize = to - h.currentBet;
        const wasBet = h.currentBet === 0;
        this.putIn(seat, to - s.bet);
        if (raiseSize >= h.minRaise) {
          h.minRaise = raiseSize;
          for (const k in h.ps) if (+k !== seat && !h.ps[k].folded && !h.ps[k].allIn) h.ps[k].acted = false;
        }
        h.currentBet = to;
        s.action = { type: s.allIn ? 'allin' : wasBet ? 'bet' : 'raise', amount: to };
        this.system(s.allIn ? `${name} går all-in med ${to}` : wasBet ? `${name} byder ${to}` : `${name} hæver til ${to}`);
        break;
      }
      default:
        return false;
    }
    s.acted = true;
    this.afterAction(seat);
    return true;
  }

  afterAction(seat) {
    clearTimeout(this.timers.turn);
    this.proceed(seat);
  }

  collectBets() {
    const h = this.hand;
    for (const k in h.ps) {
      const s = h.ps[k];
      h.pot += s.bet;
      s.bet = 0;
      s.acted = false;
      if (s.action && !['fold', 'allin'].includes(s.action.type)) s.action = null;
    }
    h.currentBet = 0;
    h.minRaise = h.bb;
  }

  endRound(extraDelay = 0) {
    const h = this.hand;
    h.toAct = null;
    clearTimeout(this.timers.turn);
    const hadBets = Object.values(h.ps).some((s) => s.bet > 0);
    const goOn = () => {
      this.collectBets();
      this.broadcast();
      const live = this.liveSeats();
      const canAct = this.canActSeats();
      if (h.street === 'river') {
        this.timers.step = setTimeout(() => this.showdown(), this.wait(700));
      } else if (canAct.length <= 1) {
        // alle (undtagen højst én) er all-in: vend kortene og løb bordet ud
        h.runout = true;
        for (const s of live) h.revealed[s] = true;
        this.broadcast();
        const step = () => {
          if (h !== this.hand) return;
          if (h.street === 'river') return this.showdown();
          this.dealStreet();
          this.timers.step = setTimeout(step, this.wait(1500));
        };
        this.timers.step = setTimeout(step, this.wait(1200));
      } else {
        this.timers.step = setTimeout(() => {
          if (h !== this.hand) return;
          this.dealStreet();
          this.proceed(h.dealer, 0);
        }, this.wait(650));
      }
    };
    // lad sidste indsats blive vist et øjeblik, før chipsene samles i potten
    this.broadcast();
    this.timers.step = setTimeout(goOn, extraDelay + this.wait(hadBets ? 700 : 300));
  }

  dealStreet() {
    const h = this.hand;
    h.deck.pop(); // brænd et kort
    if (h.street === 'preflop') { h.board.push(h.deck.pop(), h.deck.pop(), h.deck.pop()); h.street = 'flop'; }
    else if (h.street === 'flop') { h.board.push(h.deck.pop()); h.street = 'turn'; }
    else if (h.street === 'turn') { h.board.push(h.deck.pop()); h.street = 'river'; }
    const label = { flop: 'Flop', turn: 'Turn', river: 'River' }[h.street];
    this.system(`${label}: ${h.board.map(prettyCard).join(' ')}`);
    this.broadcast();
  }

  winByFold(seat) {
    const h = this.hand;
    clearTimeout(this.timers.turn);
    clearTimeout(this.timers.step);
    h.toAct = null;
    const done = () => {
      this.collectBets();
      const p = this.playerAt(seat);
      const amount = h.pot;
      if (p) {
        p.chips += amount;
        p.stats.won++;
        p.stats.biggestPot = Math.max(p.stats.biggestPot, amount);
      }
      h.results = { showdown: false, winners: [{ seat, amount, handName: null, cards: [] }], pots: [{ amount, winners: [seat] }] };
      h.street = 'done';
      this.system(`${this.nameOf(seat)} vinder ${amount}`, 'win');
      this.finishHand(3200);
    };
    this.broadcast();
    this.timers.step = setTimeout(done, this.wait(600));
  }

  showdown() {
    const h = this.hand;
    h.toAct = null;
    const live = this.liveSeats();
    const entries = Object.keys(h.ps).map(Number).map((s) => ({ seat: s, amount: h.ps[s].committed, folded: h.ps[s].folded }));
    const pots = buildPots(entries);
    const evals = {};
    for (const s of live) evals[s] = bestHand([...h.ps[s].cards, ...h.board]);
    for (const s of live) h.revealed[s] = true;

    const won = {};
    const potResults = [];
    const clockwise = (seats) => seats.slice().sort((a, b) => ((a - h.dealer + MAX_SEATS - 1) % MAX_SEATS) - ((b - h.dealer + MAX_SEATS - 1) % MAX_SEATS));
    for (const pot of pots) {
      let winners;
      if (pot.eligible.length === 1) winners = pot.eligible;
      else {
        let best = null;
        winners = [];
        for (const s of pot.eligible) {
          const c = best ? cmpScore(evals[s].score, best) : 1;
          if (c > 0) { best = evals[s].score; winners = [s]; }
          else if (c === 0) winners.push(s);
        }
      }
      winners = clockwise(winners);
      const share = Math.floor(pot.amount / winners.length);
      let rest = pot.amount - share * winners.length;
      for (const w of winners) {
        const amt = share + (rest > 0 ? 1 : 0);
        if (rest > 0) rest--;
        won[w] = (won[w] || 0) + amt;
      }
      potResults.push({ amount: pot.amount, winners, contested: pot.eligible.length > 1 });
    }

    const winners = [];
    for (const s of Object.keys(won).map(Number)) {
      const p = this.playerAt(s);
      if (p) {
        p.chips += won[s];
        // et ubestridt overskud (uncalled bet) tæller ikke som en vundet hånd
        const realWin = potResults.some((pr) => pr.contested && pr.winners.includes(s));
        if (realWin) {
          p.stats.won++;
          p.stats.showdownsWon++;
          p.stats.biggestPot = Math.max(p.stats.biggestPot, won[s]);
        }
      }
      const contested = potResults.some((pr) => pr.contested && pr.winners.includes(s));
      winners.push({ seat: s, amount: won[s], handName: contested && live.length > 1 ? evals[s].name : null, cards: contested ? evals[s].cards : [] });
    }
    winners.sort((a, b) => b.amount - a.amount);
    const handNames = {};
    for (const s of live) handNames[s] = evals[s].name;
    h.pot = 0;
    h.results = { showdown: live.length > 1, winners, pots: potResults, handNames };
    h.street = 'done';
    for (const w of winners) {
      this.system(`${this.nameOf(w.seat)} vinder ${w.amount}${w.handName ? ' med ' + w.handName.toLowerCase() : ''}`, 'win');
    }
    this.finishHand(live.length > 1 ? 6500 : 3500);
  }

  finishHand(delay) {
    const h = this.hand;
    for (const k in h.ps) {
      const p = this.playerAt(+k);
      if (p && p.chips === 0 && !p.left) {
        const w = p.wallet;
        this.system(`${p.name} har brugt dagens penge${w ? ` – nye om ${timeLeft(w.refillAt - Date.now())}` : ''}`, 'info');
      }
    }
    this.saveAll();
    this.broadcast();
    clearTimeout(this.timers.next);
    this.timers.next = setTimeout(() => { this.timers.next = null; this.startHand(); }, this.wait(delay));
  }

  rebuy(p) {
    const h = this.hand;
    const inLiveHand = h && !h.results && h.ps[p.seat] && !h.ps[p.seat].folded;
    if (p.chips > 0 || inLiveHand || !p.wallet) return false;
    this.syncWallet(p);
    const add = refillIfDue(p.wallet);
    if (add <= 0) {
      if (p.socketId) this.io.to(p.socketId).emit('toast', `Du har brugt dagens ${DAILY.toLocaleString('da-DK')} kr. Nye penge om ${timeLeft(p.wallet.refillAt - Date.now())}.`);
      return false;
    }
    p.chips = p.wallet.balance;
    p.basis += add;
    p.sittingOut = false;
    p.timeouts = 0;
    saveWallets([p.wallet]);
    this.system(`${p.name} har fået dagens ${DAILY.toLocaleString('da-DK')} kr`, 'info');
    this.maybeStartNext();
    this.broadcast();
    return true;
  }

  setSitOut(p, value) {
    p.sittingOut = !!value;
    p.timeouts = 0;
    this.system(value ? `${p.name} holder pause` : `${p.name} er tilbage`, 'info');
    if (!value) this.maybeStartNext();
    this.broadcast();
  }

  // ----- visning -----
  displayPots() {
    const h = this.hand;
    if (!h) return [];
    if (h.results) return [];
    const entries = Object.keys(h.ps).map(Number).map((s) => ({ seat: s, amount: h.ps[s].committed - h.ps[s].bet, folded: h.ps[s].folded }));
    return buildPots(entries).map((p) => ({ amount: p.amount, eligible: p.eligible }));
  }

  viewFor(token) {
    const me = this.players.get(token);
    const h = this.hand;
    const now = Date.now();
    const seats = this.seats.map((t, i) => {
      const p = t ? this.players.get(t) : null;
      if (!p) return null;
      const s = h ? h.ps[i] : null;
      let cards = [];
      if (s) {
        if (i === me.seat || h.revealed[i]) cards = s.cards;
        else if (!s.folded) cards = ['??', '??'];
      }
      return {
        seat: i, name: p.name, avatar: p.avatar, chips: p.chips, connected: p.connected,
        sittingOut: p.sittingOut, left: p.left, isHost: t === this.hostToken, isYou: t === token,
        inHand: !!s, folded: s ? s.folded : false, allIn: s ? s.allIn : false,
        bet: s ? s.bet : 0, action: s ? s.action : null, cards,
        stats: { ...p.stats, net: p.chips - (p.basis || 0), buyins: p.buyins },
      };
    });
    const nextLevelAt = this.started && this.settings.levelMinutes
      ? this.gameStartAt + (this.levelAtTime(now) - this.settings.startLevel + 1) * this.settings.levelMinutes * 60000
      : null;
    const upcoming = BLIND_LEVELS[Math.min(this.levelAtTime(now) + 1, BLIND_LEVELS.length - 1)];
    const view = {
      code: this.code, serverNow: now, started: this.started, settings: this.settings,
      you: { seat: me.seat, isHost: token === this.hostToken },
      blinds: { sb: this.blinds[0], bb: this.blinds[1], nextAt: nextLevelAt, next: { sb: upcoming[0], bb: upcoming[1] } },
      dealerSeat: this.dealerSeat, seats, hand: null, actions: null,
    };
    if (h) {
      view.hand = {
        id: h.id, street: h.street, board: h.board, pot: h.pot, pots: this.displayPots(),
        currentBet: h.currentBet, toAct: h.toAct, deadline: h.deadline, dealer: h.dealer,
        sbSeat: h.sbSeat, bbSeat: h.bbSeat, sb: h.sb, bb: h.bb, results: h.results, runout: h.runout,
      };
      if (h.toAct === me.seat && !h.results && h.ps[me.seat]) view.actions = this.actionInfo(me.seat);
    }
    return view;
  }

  broadcast() {
    for (const p of this.players.values()) {
      if (p.connected && p.socketId) this.io.to(p.socketId).emit('state', this.viewFor(p.token));
    }
  }
}

function prettyCard(c) {
  const sym = { s: '♠', h: '♥', d: '♦', c: '♣' }[c[1]];
  return (c[0] === 'T' ? '10' : c[0]) + sym;
}

function sanitizeSettings(s) {
  s = s || {};
  const out = {};
  const chips = parseInt(s.startChips, 10);
  if ([500, 1000, 2000, 5000].includes(chips)) out.startChips = chips;
  const lvl = parseInt(s.startLevel, 10);
  if (lvl >= 0 && lvl <= 6) out.startLevel = lvl;
  const lm = parseInt(s.levelMinutes, 10);
  if ([0, 5, 10, 15, 20, 30].includes(lm)) out.levelMinutes = lm;
  const ts = parseInt(s.turnSeconds, 10);
  if ([15, 25, 40, 60].includes(ts)) out.turnSeconds = ts;
  return out;
}

// ---------------------------------------------------------------------------
// Server og sockets
// ---------------------------------------------------------------------------
function createServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });
  const tables = new Map();

  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/health', (_req, res) => res.send('ok'));

  const onEmpty = (t) => tables.delete(t.code);

  // ryd op i borde uden forbundne spillere
  setInterval(() => {
    const now = Date.now();
    for (const t of tables.values()) {
      const anyOnline = [...t.players.values()].some((p) => p.connected);
      if (anyOnline) { t.emptySince = null; continue; }
      if (!t.emptySince) t.emptySince = now;
      if (now - t.emptySince > 30 * 60000) { t.clearTimers(); tables.delete(t.code); }
    }
  }, 60000).unref();

  io.on('connection', (socket) => {
    const ctx = () => {
      const t = tables.get(socket.data.code);
      const p = t && t.players.get(socket.data.token);
      return p && !p.left ? { t, p } : null;
    };
    let lastChat = 0;

    const attach = (t, p) => {
      socket.data.code = t.code;
      socket.data.token = p.token;
      socket.join(t.code);
      p.socketId = socket.id;
      p.connected = true;
      socket.emit('chatHistory', t.chat.slice(-60));
      t.broadcast();
    };

    const seatedElsewhere = (name) => {
      const n = name.toLowerCase();
      for (const t of tables.values()) for (const p of t.players.values()) if (!p.left && p.name.toLowerCase() === n) return t;
      return null;
    };
    const walletToast = (p) => {
      const w = p.wallet;
      if (!w) return;
      const left = timeLeft(w.refillAt - Date.now());
      socket.emit('toast', p.chips <= 0
        ? `Du har brugt dagens penge · nye om ${left}`
        : p.chips < DAILY
          ? `Din pung: ${p.chips.toLocaleString('da-DK')} kr · fyldes op til ${DAILY.toLocaleString('da-DK')} kr om ${left}`
          : `Din pung: ${p.chips.toLocaleString('da-DK')} kr`);
    };

    socket.on('create', async (data, cb) => {
      if (typeof cb !== 'function') return;
      const name = cleanName(data && data.name);
      if (!name) return cb({ error: 'Skriv dit navn' });
      if (seatedElsewhere(name)) return cb({ error: 'Du sidder allerede ved et andet bord med det navn' });
      const wallet = await loadWallet(name);
      if (seatedElsewhere(name)) return cb({ error: 'Du sidder allerede ved et andet bord med det navn' });
      const code = makeCode(tables);
      const t = new Table(code, io, data && data.settings, onEmpty);
      tables.set(code, t);
      const token = crypto.randomBytes(16).toString('hex');
      const p = t.addPlayer(token, name, data.avatar, socket.id, wallet);
      saveWallets([wallet]);
      cb({ ok: true, code, token });
      attach(t, p);
      walletToast(p);
    });

    socket.on('join', async (data, cb) => {
      if (typeof cb !== 'function') return;
      const code = String((data && data.code) || '').toUpperCase().trim();
      const t = tables.get(code);
      if (!t) return cb({ error: 'Bordet findes ikke (måske er det lukket). Tjek koden.' });
      const existing = data.token && t.players.get(String(data.token));
      if (existing && !existing.left) {
        cb({ ok: true, code, token: existing.token });
        return attach(t, existing);
      }
      const name = cleanName(data.name);
      if (!name) return cb({ error: 'Skriv dit navn' });
      const check = () => {
        if (tables.get(code) !== t) return 'Bordet er lukket';
        if ([...t.players.values()].some((p) => !p.left && p.name.toLowerCase() === name.toLowerCase())) return 'Der sidder allerede en med det navn ved bordet';
        if (seatedElsewhere(name)) return 'Du sidder allerede ved et andet bord med det navn';
        if (!t.seats.includes(null)) return 'Bordet er fuldt (6 spillere)';
        return null;
      };
      let err = check();
      if (err) return cb({ error: err });
      const wallet = await loadWallet(name);
      err = check();
      if (err) return cb({ error: err });
      const token = crypto.randomBytes(16).toString('hex');
      const p = t.addPlayer(token, name, data.avatar, socket.id, wallet);
      if (!p) return cb({ error: 'Bordet er fuldt (6 spillere)' });
      saveWallets([wallet]);
      cb({ ok: true, code, token });
      attach(t, p);
      walletToast(p);
    });

    socket.on('start', () => {
      const c = ctx();
      if (!c || c.t.hostToken !== c.p.token) return;
      if (c.t.eligibleSeats().length < 2) return socket.emit('toast', 'Der skal være mindst 2 spillere');
      c.t.startGame();
    });

    socket.on('action', (a) => {
      const c = ctx();
      if (!c || !a) return;
      c.t.doAction(c.p.seat, { type: String(a.type), amount: a.amount });
    });

    socket.on('rebuy', () => { const c = ctx(); if (c) c.t.rebuy(c.p); });
    socket.on('sitout', (v) => { const c = ctx(); if (c) c.t.setSitOut(c.p, !!v); });

    socket.on('chat', (text) => {
      const c = ctx();
      if (!c) return;
      const now = Date.now();
      if (now - lastChat < 400) return;
      lastChat = now;
      const msg = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!msg) return;
      const m = { id: ++c.t.msgId, kind: 'chat', name: c.p.name, avatar: c.p.avatar, text: msg, t: now };
      c.t.chat.push(m);
      if (c.t.chat.length > 120) c.t.chat.shift();
      io.to(c.t.code).emit('chat', m);
    });

    socket.on('leave', () => {
      const c = ctx();
      if (!c) return;
      socket.leave(c.t.code);
      c.t.leave(c.p);
      socket.data.code = null;
    });

    socket.on('disconnect', () => {
      const t = tables.get(socket.data.code);
      const p = t && t.players.get(socket.data.token);
      if (!p || p.socketId !== socket.id) return;
      p.connected = false;
      const h = t.hand;
      if (h && h.toAct === p.seat && !h.results) {
        const left = h.deadline - Date.now();
        if (left > 8000) t.setTurn(p.seat, 0);
      }
      t.broadcast();
    });
  });

  return { app, server, io, tables };
}

if (require.main === module) {
  const { server } = createServer();
  const PORT = process.env.PORT || 3000;
  server.listen(PORT, () => console.log(`Pokerbord kører på http://localhost:${PORT}`));
}

module.exports = { createServer, bestHand, buildPots, eval5, cmpScore, Table };
