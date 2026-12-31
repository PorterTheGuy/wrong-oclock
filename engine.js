// Holy Cog rules. No page code in here, so the same file runs in the browser and in Node tests.
// Slot 0 is the top tooth: whatever is on it gets used when the turn ends, then every gear turns one tooth.
// Rivals can see slots 0, 1 and 5. Slots 2, 3 and 4 are the hidden back half.
(function (root) {
  // Change card numbers here. {n} is the card's number, the thing upgrades change.
  const CARDS = {
    smite:     { type: 'attack', cost: 1, n: 5, name: 'Smite', text: ['Deal {n} damage.'] },
    hellfire:  { type: 'attack', cost: 2, n: 9, name: 'Hellfire', text: ['Deal {n} damage.'] },
    brimstone: { type: 'attack', cost: 2, n: 4, all: true, name: 'Brimstone', text: ['Deal {n} damage', 'to every rival.'] },
    bomb:      { type: 'attack', cost: 2, n: 10, fuse: 3, name: 'Soul Bomb', text: ['Blows up in', '3 turns.', 'Deal {n} damage.'] },
    drain:     { type: 'attack', cost: 2, n: 5, heal: 5, name: 'Soul Smoothie', text: ['Deal {n} damage.', 'Heal 5.'] },
    wings:     { type: 'defend', cost: 1, n: 6, name: 'Angel Wings', text: ['Block {n} damage.'] },
    gates:     { type: 'defend', cost: 2, n: 12, name: 'Pearly Gates', text: ['Block {n} damage.'] },
    blessing:  { type: 'defend', cost: 1, n: 4, heals: true, name: 'Blessing', text: ['Heal {n}.'] },
    halo:      { type: 'upgrade', cost: 1, name: 'Stolen Halo', text: ['+3 to one', 'of your cards.'], fx: x => x + 3 },
    deal:      { type: 'upgrade', cost: 2, name: "Devil's Deal", text: ['Double one', 'of your cards.'], fx: x => x * 2 },
    hound:     { type: 'trap', cost: 1, n: 7, name: 'Hellhound', text: ['If attacked,', 'deal {n} back.'] },
    mirror:    { type: 'trap', cost: 2, name: "Devil's Mirror", text: ['If attacked, the', 'attacker gets hit', 'instead.'] },
    trapdoor:  { type: 'trap', cost: 1, name: 'Trapdoor', text: ['If attacked, destroy', "the attacker's", 'next card.'] }
  };
  const DECK = { smite: 5, hellfire: 4, brimstone: 2, bomb: 2, drain: 2, wings: 3, gates: 2, blessing: 2, halo: 4, deal: 2, hound: 2, mirror: 1, trapdoor: 1 };
  const DEFAULTS = { seats: 4, time: 20, hp: 40 };
  const BOTS = ['Gabe', 'Lou', 'Mort', 'Boo'];
  const ENERGY = 3, HAND = 5, MAX_UPS = 2;

  const copy = o => JSON.parse(JSON.stringify(o));
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const alive = G => G.players.map((p, i) => i).filter(i => G.players[i].hp > 0);
  const others = (G, i) => alive(G).filter(j => j !== i);
  const canUp = (g, k) => !!g && !g.down && g.n != null && g.ups.length < MAX_UPS && !(k === 'deal' && g.ups.includes(k)); // one Double per card, or one hit could end a full-health player
  const isShield = g => !!g && CARDS[g.k].type === 'defend' && !CARDS[g.k].heals;

  function newGame(seats, opts) {
    const G = { round: 0, phase: 'plan', opts: Object.assign({}, DEFAULTS, opts), uid: 1, last: null, winner: null, players: [] };
    G.players = seats.map(s => ({ name: s.name, bot: !!s.bot, cid: s.cid || null, hp: G.opts.hp, energy: 0, hand: [], deck: [], gear: Array(6).fill(null), target: 0 }));
    G.players.forEach((p, i) => {
      p.target = (i + 1) % seats.length;
      do { p.hand = []; p.deck = []; draw(G, p); } while (!p.hand.some(c => CARDS[c.k].type === 'attack') || !p.hand.some(c => CARDS[c.k].type === 'defend'));
    });
    startRound(G);
    return G;
  }
  function draw(G, p) {
    while (p.hand.length < HAND) {
      if (!p.deck.length) p.deck = shuffle(Object.entries(DECK).flatMap(([k, c]) => Array(c).fill(k)));
      p.hand.push({ u: G.uid++, k: p.deck.pop() });
    }
  }
  function startRound(G) {
    G.round++; G.phase = 'plan';
    G.players.forEach((p, i) => {
      if (p.hp <= 0) return;
      p.energy = ENERGY; if (G.round > 1) { p.hand = []; draw(G, p); }
      if (G.players[p.target].hp <= 0) p.target = pick(others(G, i));
    });
  }

  // Plays a list of { u: card, s: slot } for player i. Illegal moves are skipped, so nobody can cheat the rules.
  function applyPlan(G, i, acts) {
    const me = copy(G.players[i]), ok = [];
    for (const a of Array.isArray(acts) ? acts.slice(0, 12) : []) {
      const h = a ? me.hand.findIndex(c => c.u === a.u) : -1;
      if (h < 0 || !Number.isInteger(a.s) || a.s < 0 || a.s > 5) continue;
      const k = me.hand[h].k, C = CARDS[k], g = me.gear[a.s];
      if (C.cost > me.energy) continue;
      if (C.type === 'upgrade') {
        if (!canUp(g, k)) continue;
        g.n = C.fx(g.n); g.ups.push(k);
      } else {
        if (g) continue;
        me.gear[a.s] = { u: a.u, k, ups: [], ...(C.n != null && { n: C.n }), ...(C.fuse && { fuse: C.fuse }) };
      }
      me.hand.splice(h, 1); me.energy -= C.cost; ok.push(a);
    }
    return { me, ok };
  }

  // plans[i] = { acts, target }. Records every step in G.last so the page can show it.
  function resolve(G, plans) {
    const start = alive(G), n = G.players.length, max = G.opts.hp;
    G.players.forEach((p, i) => {
      const plan = plans[i] || {}, t = plan.target;
      if (p.hp > 0) G.players[i] = applyPlan(G, i, plan.acts).me;
      if (Number.isInteger(t) && t !== i && G.players[t] && G.players[t].hp > 0) G.players[i].target = t;
    });
    const P = G.players, L = { round: G.round, ev: [] };
    const snap = () => ({ gears: P.map(p => copy(p.gear)), hp: P.map(p => Math.max(0, p.hp)) });
    const add = e => L.ev.push(Object.assign(e, snap()));
    L.pre = snap();
    const order = start.map((_, k) => start[(k + G.round) % start.length]);
    const heal = (i, x) => { P[i].hp = Math.min(max, P[i].hp + x); };

    for (const i of order) { const g = P[i].gear[0]; if (g && CARDS[g.k].heals) { P[i].gear[0] = null; heal(i, g.n); add({ t: 'heal', p: i, k: g.k, n: g.n }); } }
    const shots = [];
    for (const i of order) P[i].gear.forEach((g, s) => {
      if (!g || CARDS[g.k].type !== 'attack') return;
      if (g.fuse) { if (--g.fuse > 0) return; } else if (s) return;
      shots.push({ i, s, g });
    });
    for (const { i, s, g } of shots) {
      const C = CARDS[g.k]; P[i].gear[s] = P[i].gear[s] && P[i].gear[s].u === g.u ? null : P[i].gear[s];
      (C.all ? order.filter(j => j !== i) : [P[i].target]).forEach((to, nth) => {
        const e = { t: 'atk', p: i, to, k: g.k, n: g.n, s, nth, block: 0, hurt: g.n, back: 0, trap: null, lost: null, heal: 0 }, f = P[to].gear[0];
        if (isShield(f)) { e.block = Math.min(f.n, e.hurt); e.hurt -= e.block; f.n -= e.block; if (!f.n) P[to].gear[0] = null; }
        else if (f && CARDS[f.k].type === 'trap') {
          e.trap = f.k;
          if (f.k === 'hound') e.back = f.n;
          if (f.k === 'mirror') { e.back = e.hurt; e.hurt = 0; }
          if (f.k === 'trapdoor') { const q = [1, 2, 3, 4, 5].find(x => P[i].gear[x]); if (q) { e.lost = P[i].gear[q].k; P[i].gear[q] = null; } }
        }
        P[to].hp -= e.hurt; P[i].hp -= e.back;
        if (C.heal && !nth) { e.heal = C.heal; heal(i, C.heal); }
        add(e);
      });
    }
    for (const p of P) if (p.gear[0] && !p.gear[0].fuse) p.gear[0] = null; // the top card is used up either way (a lit bomb keeps ticking)
    L.out = start.filter(i => P[i].hp <= 0);
    const left = alive(G);
    if (left.length <= 1) {
      const best = left.length ? left[0] : start.reduce((a, b) => (P[b].hp > P[a].hp ? b : a));
      G.winner = !left.length && start.filter(i => P[i].hp === P[best].hp).length > 1 ? -1 : best;
      G.phase = 'over';
    } else G.phase = 'show';
    for (const i of L.out) { P[i].hp = 0; P[i].gear = Array(6).fill(null); P[i].hand = []; }
    L.end = snap(); // before the gears turn
    for (const p of P) p.gear.push(p.gear.shift());
    G.last = L;
    return L;
  }

  const evMs = e => (e.t === 'heal' ? 1300 : (e.nth ? 1100 : 1900) + (e.trap ? 1700 : 0));
  const showMs = L => 450 + L.ev.reduce((t, e) => t + evMs(e), 0) + 1300;

  // What player i is allowed to know. A rival's back half is blank and their traps are face down.
  const mask = i => (gear, j) => (i === j ? gear : gear.map((g, s) => (!g || (s > 1 && s < 5) ? null : CARDS[g.k].type === 'trap' ? { down: true } : g)));
  function view(G, i) {
    const m = mask(i), S = s => ({ hp: s.hp, gears: s.gears.map(m) });
    const V = { round: G.round, phase: G.phase, opts: G.opts, winner: G.winner, me: i, last: null };
    V.players = G.players.map((p, j) => ({ name: p.name, bot: p.bot, away: !!p.away, hp: p.hp, hand: j === i ? p.hand : [], energy: j === i ? p.energy : 0, target: j === i ? p.target : null, gear: m(p.gear, j) }));
    if (G.last) V.last = { round: G.last.round, out: G.last.out, pre: S(G.last.pre), end: S(G.last.end), ev: G.last.ev.map(e => Object.assign({}, e, S(e))) };
    return V;
  }

  // Bots only look at their own view, so they can't see hidden teeth or face-down traps either.
  function bot(G, i) {
    const V = view(G, i), me = V.players[i], rivals = others(V, i), acts = [];
    if (me.hp <= 0 || !rivals.length) return { acts, target: me.target };
    let m = me;
    const front = j => V.players[j].gear[0], num = g => (g && !g.down ? g.n || 0 : 0);
    const threat = Math.max(0, ...rivals.map(j => (front(j) && !front(j).down && CARDS[front(j).k].type === 'attack' ? num(front(j)) : 0)));
    const cards = f => m.hand.filter(c => CARDS[c.k].cost <= m.energy && f(CARDS[c.k], c.k));
    const play = (c, s) => { if (!c) return false; acts.push({ u: c.u, s }); const b = m.energy; m = applyPlan(V, i, acts).me; return m.energy < b; };
    const big = l => l.sort((a, b) => (CARDS[b.k].n || 0) - (CARDS[a.k].n || 0))[0];
    if (!m.gear[0]) {
      const guard = cards(C => (C.type === 'defend' && !C.heals) || C.type === 'trap'), hit = cards(C => C.type === 'attack' && !C.fuse), heal = cards(C => C.heals);
      if (threat >= 6 && guard.length && Math.random() < .6) play(pick(guard), 0);
      else if (heal.length && me.hp < V.opts.hp * .5 && Math.random() < .4) play(heal[0], 0);
      else play(big(hit) || heal[0] || pick(guard), 0);
    }
    for (let k = 0; k < 6; k++) {
      const up = cards(C => C.type === 'upgrade'), spots = [0, 1, 2, 3].filter(s => canUp(m.gear[s]) && CARDS[m.gear[s].k].type !== 'trap').sort((a, b) => m.gear[b].n - m.gear[a].n);
      const free = [1, 2, 3, 4, 5].filter(s => !m.gear[s]), rest = cards(C => C.type !== 'upgrade');
      if (up.length && spots.length && (Math.random() < .6 || !rest.length || !free.length)) { if (!play(up.find(c => canUp(m.gear[spots[0]], c.k)), spots[0])) break; }
      else if (rest.length && free.length) { if (!play(Math.random() < .6 ? big(rest) : pick(rest), free[0])) break; }
      else break;
    }
    const mine = num(m.gear[0]);
    const score = j => { const f = front(j); return (f && f.down ? -4 : 0) - (f && !f.down && isShield(f) ? Math.min(f.n, mine) : 0) + (V.players[j].hp <= mine ? 6 : 0) - V.players[j].hp * .08 + Math.random() * 5; };
    return { acts, target: rivals.map(j => [score(j), j]).sort((a, b) => b[0] - a[0])[0][1] };
  }

  const api = { CARDS, DECK, DEFAULTS, BOTS, ENERGY, HAND, MAX_UPS, newGame, startRound, applyPlan, canUp, isShield, resolve, showMs, evMs, view, bot, alive, others };
  if (typeof module !== 'undefined') module.exports = api; else root.COG = api;
})(this);
