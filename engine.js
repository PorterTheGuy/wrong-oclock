// Wrong O'Clock rules. No page code in here, so the same file runs in the browser and in Node tests.
// Slot 0 is the front (facing the middle). Slot 1 strikes next. Slots 2, 3 and 4 are hidden from rivals.
(function (root) {
  const CARDS = {
    queue:  { type: 'portal', side: 'heaven', icon: '🎫', name: 'Queue for Heaven', cost: 1, push: () => 3, line: 'Push 3', text: 'Please take a number. Cheap, and it never gets stronger.' },
    cherub: { type: 'portal', side: 'heaven', icon: '👼', name: 'Too Many Cherubs', cost: 2, push: c => 1 + c * (c + 1) / 2, line: 'Push 1, multiplies', text: 'Starts with one. More show up every turn it waits: 1, 2, 4, 7, 11, 16.' },
    demon:  { type: 'portal', side: 'hell', icon: '👹', name: 'The Big Demon', cost: 4, push: c => 3 + 2 * c, line: 'Push 3, +2 a turn', text: 'The big one. Gains 2 push every turn it waits.' },
    freeze: { type: 'portal', side: 'hell', icon: '🥶', name: 'Hell Freezes Over', cost: 3, push: c => 3 + c, line: 'Push 3, +1 a turn', text: 'If it hurts someone, they get 2 fewer springs next round.' },
    holy:   { type: 'portal', side: 'heaven', icon: '💦', name: 'Holy Sprinkler', cost: 3, push: c => 2 + c, line: 'Push 2, +1 a turn', text: 'Hits every other player at once. It ignores your aim.' },
    fiddle: { type: 'portal', side: 'hell', icon: '🎻', name: "Devil's Fiddle", cost: 2, push: c => 3 + c, line: 'Push 3, +1 a turn', text: 'A fiddle duel. Gets +5 against the player you aim at if they are aiming at you too.' },
    cake:   { type: 'portal', side: 'heaven', icon: '🍰', name: 'Angel Cake', cost: 1, push: () => 1, line: 'Push 1, heals', text: 'Gives you back 2 hours when it opens, plus 1 for every turn it waited.' },
    dog:    { type: 'portal', side: 'hell', icon: '🐶', name: 'Hellhound (Good Boy)', cost: 2, block: true, push: () => 7, line: 'Blocks 7', text: 'Does not attack. Blocks 7 from every attack, and stays on your clock until something gets past it.' },
    halo:   { type: 'part', icon: '😇', name: 'Borrowed Halo', cost: 1, line: '+3 push', text: 'Put it on one of your portals for +3 push.' },
    sauce:  { type: 'part', icon: '🌶️', name: "Hell's Hot Sauce", cost: 2, line: '+2 more a turn', text: 'Put it on one of your portals. It gains 2 extra push every turn it waits from now on.' },
    guilt:  { type: 'trick', icon: '🥺', name: 'Guilt Trip', cost: 1, line: 'Rival portal -4', text: 'Pick a rival portal you can see. It loses 4 push.' },
    peek:   { type: 'trick', icon: '👁️', name: 'All-Seeing Eye', cost: 1, line: 'See hidden slots', text: "Shows you one rival's hidden slots right away, for this round and the next. Can't be undone." },
    ff:     { type: 'trick', icon: '✋', name: 'Giant Hand', cost: 3, line: 'Turn a clock twice', text: 'A hand comes down and turns any clock one extra notch, so its next portal skips past the front without opening. Works on yours too.' }
  };
  const DECK = { queue: 3, cherub: 2, demon: 2, freeze: 2, holy: 2, fiddle: 2, cake: 2, dog: 2, halo: 3, sauce: 2, guilt: 2, peek: 1, ff: 1 };

  // What happens when two portals meet. fx returns the new push for [first, second].
  const REACTIONS = [
    { a: 'demon', b: 'freeze', name: 'Hell froze over', text: 'The Big Demon drops to 0', fx: (x, y) => [0, y] },
    { a: 'demon', b: 'queue', name: 'Please take a number', text: 'The Big Demon loses half its push', fx: (x, y) => [Math.floor(x / 2), y] },
    { a: 'holy', b: 'freeze', name: 'Holy ice rink', text: 'Both drop to 0', fx: () => [0, 0] },
    { a: 'cherub', b: 'cake', name: 'Sugar crash', text: 'Cherubs drop to 0', fx: (x, y) => [0, y] },
    { a: 'cherub', b: 'holy', name: 'Pool party', text: 'Cherubs double their push', fx: (x, y) => [x * 2, y] },
    { a: 'holy', b: 'dog', name: 'Bath time', text: 'The Hellhound blocks nothing', fx: (x, y) => [x, 0] }
  ];
  const DEFAULTS = { seats: 4, time: 20, hours: 24, hide: true, stay: false };
  const BOTS = ['Grandfather', 'Sundial Steve', 'Cuckoo Carl', 'Big Ken'];
  const MIDNIGHT = 10, MAX_SPRINGS = 8, MAX_HAND = 8;

  const copy = o => JSON.parse(JSON.stringify(o));
  const push = p => Math.max(0, CARDS[p.k].push(p.c) + p.bonus);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const alive = G => G.players.map((p, i) => i).filter(i => G.players[i].hp > 0);
  const others = (G, i) => alive(G).filter(j => j !== i);
  const pick = a => a[Math.floor(Math.random() * a.length)];

  function newGame(seats, opts) {
    const G = { round: 0, phase: 'plan', opts: Object.assign({}, DEFAULTS, opts), uid: 1, peek: {}, last: null, winner: null, players: [] };
    G.players = seats.map(s => ({ name: s.name, bot: !!s.bot, cid: s.cid || null, hp: G.opts.hours, springs: 0, chill: 0, hand: [], deck: [], gear: Array(6).fill(null), target: null, spent: 0 }));
    G.players.forEach((p, i) => { p.target = (i + 1) % seats.length; draw(G, p, 3); });
    startRound(G);
    return G;
  }
  function draw(G, p, n) {
    while (n-- > 0 && p.hand.length < MAX_HAND) {
      if (!p.deck.length) p.deck = shuffle(Object.entries(DECK).flatMap(([k, c]) => Array(c).fill(k)));
      p.hand.push({ u: G.uid++, k: p.deck.pop() });
    }
  }
  function startRound(G) {
    G.round++; G.phase = 'plan';
    for (const p of G.players) {
      if (G.players[p.target].hp <= 0) p.target = pick(others(G, G.players.indexOf(p)));
      if (p.hp <= 0) continue;
      p.springs = Math.max(0, Math.min(MAX_SPRINGS, G.round + 1) - p.chill); p.chill = 0;
      draw(G, p, 2);
    }
  }

  // Plays a list of moves for player i. Bad moves are ignored, so a client can never cheat the rules.
  // Returns the new player state plus the tricks to apply to everybody.
  function applyPlan(G, i, acts) {
    const me = copy(G.players[i]), tricks = [], ok = [];
    for (const a of Array.isArray(acts) ? acts.slice(0, 20) : []) {
      const h = me.hand.findIndex(c => c.u === a.u);
      if (h < 0) continue;
      const k = me.hand[h].k, C = CARDS[k];
      if (C.cost > me.springs) continue;
      if (C.type === 'portal') {
        if (!(a.s in me.gear) || me.gear[a.s]) continue;
        me.gear[a.s] = { u: a.u, k, c: 0, bonus: 0, ow: 0, parts: [] };
      } else if (C.type === 'part') {
        const p = me.gear[a.s];
        if (!p || p.parts.length >= 2) continue;
        p.parts.push(k);
        if (k === 'halo') p.bonus += 3; else p.ow += 1;
      } else if (k === 'guilt') {
        const r = G.players[a.p];
        if (!r || a.p === i || !canSee(G, i, a.p, a.s) || !r.gear[a.s] || r.gear[a.s].hidden) continue;
        tricks.push({ k, from: i, p: a.p, u: r.gear[a.s].u });
      } else if (k === 'ff') {
        if (!G.players[a.p] || G.players[a.p].hp <= 0) continue;
        tricks.push({ k, from: i, p: a.p });
      } else continue; // peek is played straight away, see peek()
      me.hand.splice(h, 1); me.springs -= C.cost; ok.push(a);
    }
    return { me, tricks, ok };
  }
  const canSee = (G, i, p, s) => i === p || !G.opts.hide || s < 2 || s === 5 || (G.peek[i + '-' + p] || 0) >= G.round;

  function peek(G, i, u, p, acts) {
    const me = G.players[i], left = applyPlan(G, i, acts).me, h = me.hand.findIndex(c => c.u === u && c.k === 'peek');
    if (h < 0 || p === i || !G.players[p] || left.springs < CARDS.peek.cost) return false;
    me.hand.splice(h, 1); me.springs -= CARDS.peek.cost; G.peek[i + '-' + p] = G.round + 1;
    return true;
  }

  // plans[i] = { acts, target, prank }
  function resolve(G, plans) {
    const L = { round: G.round, notes: [], strikes: [], hp0: G.players.map(p => p.hp) }, tricks = [];
    const start = alive(G);
    G.players.forEach((p, i) => {
      const plan = plans[i] || {}, before = p.springs;
      if (p.hp > 0) { const r = applyPlan(G, i, plan.acts); G.players[i] = r.me; r.me.spent = before - r.me.springs; tricks.push(...r.tricks); }
      const t = plan.target;
      if (Number.isInteger(t) && t !== i && G.players[t] && G.players[t].hp > 0) G.players[i].target = t;
    });
    const P = G.players, name = i => P[i].name;
    const turns = P.map(p => (p.hp > 0 ? 1 : 0));
    for (const t of tricks) {
      if (t.k === 'ff') { turns[t.p]++; L.notes.push(`${name(t.from)} sent a Giant Hand to turn ${t.from === t.p ? 'their own' : name(t.p) + "'s"} clock`); }
      if (t.k === 'guilt') { const g = P[t.p].gear.find(g => g && g.u === t.u); if (g) { g.bonus -= 4; L.notes.push(`${name(t.from)} guilt-tripped ${name(t.p)}'s ${CARDS[g.k].name}`); } }
    }
    L.turns = turns; L.pre = P.map(p => copy(p.gear));
    P.forEach((p, i) => { for (let n = 0; n < turns[i]; n++) { p.gear.push(p.gear.shift()); p.gear.forEach((g, s) => { if (g && s) { g.c++; g.bonus += 2 * g.ow; } }); } });
    // Knocked-out players still get one annoying prank a round.
    P.forEach((p, i) => { if (p.hp <= 0 && start.length) { const g = P[p.target] && P[p.target].hp > 0 && P[p.target].gear[0]; if (g) { g.bonus -= 3; L.notes.push(`${name(i)}'s ghost took 3 push from ${name(p.target)}`); } } });
    L.mid = P.map(p => copy(p.gear));

    const front = P.map(p => p.gear[0]), dmg = P.map(() => 0), heal = P.map(() => 0);
    for (const i of start) {
      const f = front[i];
      if (!f || CARDS[f.k].block) continue;
      if (f.k === 'cake') { heal[i] = 2 + f.c; }
      for (const t of f.k === 'holy' ? others(G, i) : [P[i].target]) {
        const d = front[t]; let atk = push(f), def = d ? push(d) : 0, rx = null;
        const duel = P[t].target === i && start.includes(t);
        if (f.k === 'fiddle' && duel) atk += 5;
        if (d && d.k === 'fiddle' && duel) def += 5;
        const base = [atk, def];
        if (d) for (const r of REACTIONS) {
          if (r.a === f.k && r.b === d.k) { [atk, def] = r.fx(atk, def); rx = r; }
          else if (r.b === f.k && r.a === d.k) { [def, atk] = r.fx(def, atk); rx = r; }
        }
        const hit = Math.max(0, atk - def);
        dmg[t] += hit;
        if (hit && f.k === 'freeze') P[t].chill += 2;
        L.strikes.push({ from: i, to: t, a: f.k, d: d ? d.k : null, base, atk, def, hit, rx: rx && rx.name, rxText: rx && rx.text, duel: duel && (f.k === 'fiddle' || (d && d.k === 'fiddle')), heal: f.k === 'cake' ? heal[i] : 0 });
      }
    }
    P.forEach((p, i) => { if (p.hp > 0) p.hp = Math.min(G.opts.hours, p.hp + heal[i]) - dmg[i]; });
    P.forEach((p, i) => { const g = p.gear[0]; if (!g || !start.includes(i)) return; if (dmg[i] > 0 || !(CARDS[g.k].block || G.opts.stay)) p.gear[0] = null; else { g.c = 0; if (g.bonus < 0) g.bonus = 0; } });
    if (G.round >= MIDNIGHT) { const n = G.round - MIDNIGHT + 1; L.midnight = n; for (const i of start) P[i].hp -= n; }
    L.out = start.filter(i => P[i].hp <= 0);
    for (const i of L.out) { P[i].gear = Array(6).fill(null); P[i].hand = []; }
    const left = alive(G);
    if (left.length <= 1) {
      const best = left.length ? left[0] : start.reduce((a, b) => (P[b].hp > P[a].hp ? b : a));
      const tie = !left.length && start.filter(i => P[i].hp === P[best].hp).length > 1;
      G.winner = tie ? -1 : best; G.phase = 'over';
    } else G.phase = 'show';
    P.forEach(p => { p.hp = Math.max(0, p.hp); });
    L.hp1 = P.map(p => p.hp); G.last = L;
    return L;
  }

  const strikeMs = (s, n) => (s.rx || s.duel ? 2600 : n > 5 ? 1300 : 1800);
  const showMs = L => 500 + 1100 + L.strikes.reduce((t, s) => t + strikeMs(s, L.strikes.length), 0) + (L.midnight ? 1300 : 0) + 700;

  // What player i is allowed to know.
  function view(G, i) {
    const hideGear = (gear, j) => gear.map((g, s) => (g && !canSee(G, i, j, s) ? null : g));
    const V = { round: G.round, phase: G.phase, opts: G.opts, winner: G.winner, me: i, peek: {}, last: null };
    V.players = G.players.map((p, j) => ({ name: p.name, bot: p.bot, away: !!p.away, hp: p.hp, spent: p.spent, hand: j === i ? p.hand : [], cards: p.hand.length, springs: j === i ? p.springs : 0, chill: p.chill, target: j === i || G.phase === 'over' ? p.target : null, gear: hideGear(p.gear, j) }));
    G.players.forEach((p, j) => { if ((G.peek[i + '-' + j] || 0) >= G.round) { V.peek[i + '-' + j] = G.peek[i + '-' + j]; } });
    if (G.last) V.last = Object.assign({}, G.last, { pre: G.last.pre.map(hideGear), mid: G.last.mid.map(hideGear) });
    return V;
  }

  // Bots only look at their own view, so they can't see hidden slots either.
  function bot(G, i) {
    const V = view(G, i), me = V.players[i], rivals = others(V, i), acts = [];
    if (!rivals.length) return { acts, target: me.target };
    if (me.hp <= 0) return { acts, target: rivals.reduce((a, b) => (V.players[b].hp > V.players[a].hp ? b : a)) };
    const now = () => applyPlan(V, i, acts).me;
    const has = (m, k) => m.hand.find(c => c.k === k && CARDS[k].cost <= m.springs);
    const next = j => V.players[j].gear[1];
    const power = j => (next(j) ? push(next(j)) : 0);
    let m = now(), scary = rivals.reduce((a, b) => (power(b) > power(a) ? b : a)), c;
    if (power(scary) >= 11 && (c = has(m, 'ff'))) { acts.push({ u: c.u, p: scary }); m = now(); }
    else if (power(scary) >= 6 && Math.random() < .7 && (c = has(m, 'guilt'))) { acts.push({ u: c.u, p: scary, s: 1 }); m = now(); }
    if (!m.gear[1]) { // fill the slot about to strike, with a counter if there is one
      const k = next(scary) && next(scary).k;
      const want = k === 'demon' ? ['freeze', 'queue', 'dog'] : k === 'cherub' ? ['cake', 'dog', 'fiddle'] : power(scary) > 4 ? ['dog', 'fiddle', 'queue'] : ['queue', 'fiddle', 'cake', 'dog'];
      const w = want.find(k => has(m, k));
      if (w) { acts.push({ u: has(m, w).u, s: 1 }); m = now(); }
    }
    for (let n = 0; n < 8; n++) { // spend what is left on slow, strong things
      const free = [3, 4, 2, 5, 0].filter(s => !m.gear[s]);
      const slow = ['demon', 'cherub', 'freeze', 'holy', 'dog', 'fiddle', 'cake', 'queue'].filter(k => has(m, k));
      const grown = [1, 2, 3, 4].filter(s => m.gear[s] && m.gear[s].k !== 'cake' && m.gear[s].parts.length < 2);
      const part = grown.length && (has(m, 'halo') || has(m, 'sauce'));
      if (part && (Math.random() < .45 || !slow.length || !free.length)) acts.push({ u: part.u, s: pick(grown) });
      else if (slow.length && free.length) acts.push({ u: has(m, Math.random() < .7 ? slow[0] : pick(slow)).u, s: free[0] });
      else break;
      const before = m.springs; m = now(); if (m.springs === before) break;
    }
    const mine = m.gear[1] ? push(m.gear[1]) : 0;
    const score = j => Math.max(0, mine - power(j)) + (V.players[j].hp <= mine ? 3 : 0) + Math.random() * 3;
    const s = rivals.map(j => [score(j), j]).sort((a, b) => b[0] - a[0]);
    return { acts, target: s[0][1] };
  }

  const api = { CARDS, DECK, REACTIONS, DEFAULTS, BOTS, MIDNIGHT, push, newGame, startRound, applyPlan, canSee, peek, resolve, showMs, strikeMs, view, bot, alive, others };
  if (typeof module !== 'undefined') module.exports = api; else root.WOC = api;
})(this);
