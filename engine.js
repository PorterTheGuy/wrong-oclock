// Holy Cog rules: shop, then gears fight by themselves. No page code in here, so the same file runs in the browser and in Node tests.
// A gear has 6 teeth. Tooth 0 fights first, then 1, 2 and so on, round and round, skipping empty teeth.
(function (root) {
  // Change balance here. {n} in the text is the card's own number.
  const CARDS = {
    smite:     { type: 'attack', cost: 3, atk: 3, hp: 3, n: 3, name: 'Smite', text: ['Fight start:', 'zap a random', 'enemy for {n}.'], say: 'Zap!' },
    hellfire:  { type: 'attack', cost: 4, atk: 4, hp: 4, n: 2, name: 'Hellfire', text: ['Each hit burns', 'the next enemy', 'for {n}.'], say: 'Burn!' },
    brimstone: { type: 'attack', cost: 4, atk: 2, hp: 3, n: 1, name: 'Brimstone', text: ['Fight start:', '{n} damage to', 'every enemy.'], say: 'Incoming!' },
    bomb:      { type: 'attack', cost: 3, atk: 2, hp: 3, n: 2, fuse: 3, name: 'Soul Bomb', text: ['Blows up after', '3 clashes: {n} to', 'every enemy.'], say: 'KABOOM!' },
    drain:     { type: 'attack', cost: 3, atk: 3, hp: 4, n: 2, name: 'Soul Smoothie', text: ['Heals {n}', 'after each hit.'], say: 'Slurp!' },
    wings:     { type: 'defend', cost: 3, atk: 2, hp: 5, n: 1, name: 'Angel Wings', text: ['Cards next to it', 'block {n} damage.'], say: 'Guarded!' },
    gates:     { type: 'defend', cost: 4, atk: 3, hp: 6, name: 'Pearly Gates', text: ['Blocks the', 'first hit.'], say: 'Blocked!' },
    blessing:  { type: 'defend', cost: 3, atk: 2, hp: 6, n: 3, name: 'Blessing', text: ['After it fights,', 'heals the cards', 'next to it for {n}.'], say: 'Bless you!' },
    hound:     { type: 'trap', cost: 3, atk: 3, hp: 3, n: 4, name: 'Hellhound', text: ['When it dies,', 'bites back for {n}.'], say: 'CHOMP!' },
    mirror:    { type: 'trap', cost: 4, atk: 3, hp: 4, name: "Devil's Mirror", text: ['The first hit', 'bounces back.'], say: 'No, you!' },
    trapdoor:  { type: 'trap', cost: 3, atk: 4, hp: 3, name: 'Trapdoor', text: ['When it dies, the', 'enemy loses half', 'its health.'], say: 'Whoops!' },
    coffin:    { type: 'trap', cost: 3, atk: 2, hp: 2, n: 3, name: 'Coffin', text: ['When it dies,', 'a {n}/{n} ghost', 'takes over.'], say: 'Boo!' },
    halo:      { type: 'upgrade', cost: 3, name: 'Stolen Halo', text: ['+2 attack', '+2 health'], fx: u => { u.atk += 2; u.hp += 2; } },
    fork:      { type: 'upgrade', cost: 2, name: 'Pitchfork', text: ['+3 attack'], fx: u => { u.atk += 3; } },
    water:     { type: 'upgrade', cost: 2, name: 'Holy Water', text: ['+3 health'], fx: u => { u.hp += 3; } },
    deal:      { type: 'upgrade', cost: 3, name: "Devil's Deal", text: ['+6 attack.', 'Lose half', 'its health.'], fx: u => { u.atk += 6; u.hp = Math.ceil(u.hp / 2); } },
    ghost:     { type: 'trap', token: true, cost: 0, atk: 3, hp: 3, name: 'Ghost', text: ['Boo.'] }
  };
  const UNITS = Object.keys(CARDS).filter(k => CARDS[k].type !== 'upgrade' && !CARDS[k].token), UPS = Object.keys(CARDS).filter(k => CARDS[k].type === 'upgrade');
  const DEFAULTS = { seats: 4, time: 45, lives: 4 };
  const BOTS = ['Gabe', 'Lou', 'Mort', 'Boo'];
  const GOLD = 10, SHOP = 5, ROLL = 1, SELL = 1, TEETH = 6;

  const copy = o => JSON.parse(JSON.stringify(o));
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const alive = G => G.players.map((p, i) => i).filter(i => G.players[i].lives > 0);

  function newGame(seats, opts) {
    const G = { round: 0, phase: 'shop', opts: Object.assign({}, DEFAULTS, opts), players: [], fights: [], winner: null };
    G.players = seats.map(s => ({ name: s.name, bot: !!s.bot, cid: s.cid || null, lives: G.opts.lives, gold: GOLD, gear: Array(TEETH).fill(null), rolls: [] }));
    startRound(G);
    return G;
  }
  // Every reroll for the round is dealt up front, so buying feels instant even when you play online.
  const rollShop = round => { const ups = round === 1 ? 0 : round === 2 ? 1 : 2; return Array.from({ length: SHOP }, (_, i) => pick(i < SHOP - ups ? UNITS : UPS)); };
  function startRound(G) {
    G.round++; G.phase = 'shop'; G.fights = [];
    for (const p of G.players) { p.gold = GOLD; p.rolls = p.lives > 0 ? Array.from({ length: GOLD + TEETH + 1 }, () => rollShop(G.round)) : []; }
  }

  // Shop moves: buy { a:'buy', i: shop spot, s: tooth }, { a:'roll' }, { a:'sell', s }, { a:'move', s, to }. Illegal moves are skipped.
  function applyShop(p, acts, round) {
    const me = copy(p), tooth = s => Number.isInteger(s) && s >= 0 && s < TEETH; let r = 0, ok = 0;
    me.shop = (me.rolls[0] || []).slice();
    for (const a of Array.isArray(acts) ? acts.slice(0, 80) : []) {
      if (!a) continue;
      if (a.a === 'buy') {
        const k = Number.isInteger(a.i) ? me.shop[a.i] : null, C = k && CARDS[k]; if (!C || !tooth(a.s) || C.cost > me.gold) continue;
        const u = me.gear[a.s];
        if (C.type === 'upgrade') { if (!u) continue; C.fx(u); u.ups.push(k); }
        else { if (u) continue; me.gear[a.s] = { u: [round, r, a.i].join('-'), k, atk: C.atk, hp: C.hp, ups: [] }; }
        me.gold -= C.cost; me.shop[a.i] = null;
      } else if (a.a === 'roll') { if (me.gold < ROLL || !me.rolls[r + 1]) continue; me.gold -= ROLL; me.shop = me.rolls[++r].slice(); }
      else if (a.a === 'sell') { if (!tooth(a.s) || !me.gear[a.s]) continue; me.gear[a.s] = null; me.gold += SELL; }
      else if (a.a === 'move') { if (!tooth(a.s) || !tooth(a.to) || a.s === a.to || !me.gear[a.s]) continue; [me.gear[a.s], me.gear[a.to]] = [me.gear[a.to], me.gear[a.s]]; }
      else continue;
      ok++;
    }
    me.ok = ok; return me;
  }

  // Two gears fight. Every step is written to ev, so the page can play it back exactly.
  function battle(A, B) {
    const S = [A, B].map(g => g.map(u => u && { k: u.k, atk: u.atk, hp: u.hp, max: u.hp, ups: u.ups.slice(), shield: u.k === 'gates' || u.k === 'mirror' }));
    const teams = copy(S), ev = [], front = [0, 0]; let clash = 0;
    const has = s => S[s].some(u => u), all = s => S[s].map((u, i) => i).filter(i => S[s][i] && S[s][i].hp > 0);
    const from = (s, i) => { for (let d = 0; d < TEETH; d++) { const j = (i + d) % TEETH; if (S[s][j]) return j; } return i; };
    const near = i => [(i + 1) % TEETH, (i + TEETH - 1) % TEETH];
    function hurt(s, i, n, src, raw) { // returns what happened, for the replay
      const u = S[s][i]; if (!u || u.hp <= 0) return [];
      if (u.shield && !raw) {
        u.shield = false;
        if (u.k === 'gates') return [{ s, i, n: 0, hp: u.hp, b: 'block' }];
        return [{ s, i, n: 0, hp: u.hp, b: 'bounce' }, ...(src ? hurt(src[0], src[1], n, null, true) : [])];
      }
      if (!raw) { const w = near(i).filter(j => S[s][j] && S[s][j].hp > 0 && S[s][j].k === 'wings').length; if (w) n = Math.max(1, n - w * CARDS.wings.n); }
      u.hp -= n; return [{ s, i, n, hp: u.hp }];
    }
    const heal = (s, i, n) => { const u = S[s][i]; if (!u || u.hp <= 0) return []; const h = Math.min(n, u.max - u.hp); if (h <= 0) return []; u.hp += h; return [{ s, i, h, hp: u.hp }]; };
    const use = (s, i, k, hits) => { if (hits.length) ev.push({ t: 'use', s, i, k, hits }); };
    function deaths() {
      for (;;) {
        const dead = []; S.forEach((g, s) => g.forEach((u, i) => { if (u && u.hp <= 0) dead.push([s, i, u]); }));
        if (!dead.length) return;
        for (const [s, i] of dead) S[s][i] = null;
        ev.push({ t: 'die', l: dead.map(([s, i]) => ({ s, i })) });
        for (const [s, i, u] of dead) {
          const e = 1 - s, C = CARDS[u.k], f = from(e, front[e]), foe = S[e][f];
          if (u.k === 'hound' && foe) use(s, i, 'hound', hurt(e, f, C.n, null));
          if (u.k === 'trapdoor' && foe && foe.hp > 1) use(s, i, 'trapdoor', hurt(e, f, Math.floor(foe.hp / 2), null, true));
          if (u.k === 'coffin') { const g = { k: 'ghost', atk: C.n, hp: C.n, max: C.n, ups: [] }; S[s][i] = g; ev.push({ t: 'spawn', s, i, u: copy(g) }); }
        }
      }
    }
    front[0] = from(0, 0); front[1] = from(1, 0); const first = front.slice();
    if (has(0) && has(1)) {
      for (const k of ['smite', 'brimstone']) for (const s of [0, 1]) S[s].forEach((u, i) => {
        if (!u || u.k !== k) return; const t = all(1 - s); if (!t.length) return;
        use(s, i, k, (k === 'smite' ? [pick(t)] : t).flatMap(j => hurt(1 - s, j, CARDS[k].n, [s, i])));
      });
      deaths();
    }
    while (has(0) && has(1) && clash < 40) {
      const f = [from(0, front[0]), from(1, front[1])], d = [0, 1].map(s => (f[s] - front[s] + TEETH) % TEETH);
      if (d[0] || d[1]) ev.push({ t: 'turn', d }); front[0] = f[0]; front[1] = f[1];
      const [a, b] = [S[0][f[0]], S[1][f[1]]], atk = [a.atk, b.atk]; clash++;
      ev.push({ t: 'clash', f: f.slice(), hits: [...hurt(1, f[1], atk[0], [0, f[0]]), ...hurt(0, f[0], atk[1], [1, f[1]])] });
      for (const s of [0, 1]) {
        const u = S[s][f[s]], e = 1 - s, C = CARDS[u.k];
        if (u.k === 'hellfire') { const j = [1, 2, 3, 4, 5].map(x => (f[e] + x) % TEETH).find(x => S[e][x] && S[e][x].hp > 0); if (j != null) use(s, f[s], u.k, hurt(e, j, C.n, [s, f[s]])); }
        if (u.k === 'drain') use(s, f[s], u.k, heal(s, f[s], C.n));
        if (u.k === 'blessing' && u.hp > 0) use(s, f[s], u.k, near(f[s]).flatMap(j => heal(s, j, C.n)));
      }
      if (clash === CARDS.bomb.fuse) for (const s of [0, 1]) S[s].forEach((u, i) => { if (u && u.k === 'bomb' && u.hp > 0) { use(s, i, 'bomb', all(1 - s).flatMap(j => hurt(1 - s, j, CARDS.bomb.n, [s, i]))); u.hp = 0; } });
      deaths();
      if (has(0) && has(1)) { const d2 = [0, 1].map(s => { const n = from(s, (front[s] + 1) % TEETH), x = (n - front[s] + TEETH) % TEETH || TEETH; front[s] = n; return x; }); ev.push({ t: 'turn', d: d2 }); }
    }
    const win = has(0) === has(1) ? -1 : has(0) ? 0 : 1;
    return { teams, first, ev, win };
  }

  const cost = r => (r >= 5 ? 2 : 1); // lives lost for losing a fight
  function pairs(G) { // [player, rival, isCopy]
    const l = alive(G), r = G.round;
    if (l.length === 4) { const j = 1 + (r - 1) % 3, rest = [1, 2, 3].filter(x => x !== j); return [[l[0], l[j]], [l[rest[0]], l[rest[1]]]]; }
    if (l.length === 3) { const o = l[r % 3], rest = l.filter(x => x !== o); return [rest, [o, rest[r % 2], true]]; }
    return [l];
  }
  // acts[i] is player i's list of shop moves
  function fight(G, acts) {
    for (const i of alive(G)) G.players[i].gear = applyShop(G.players[i], acts[i], G.round).gear;
    const start = alive(G), before = G.players.map(p => p.lives);
    G.fights = pairs(G).map(([a, b, ghost]) => ({ a, b, ghost: !!ghost, ...battle(G.players[a].gear, G.players[b].gear) }));
    for (const f of G.fights) { const loser = f.win < 0 ? -1 : f.win ? f.a : f.ghost ? -1 : f.b; f.lost = loser < 0 ? 0 : Math.min(cost(G.round), G.players[loser].lives); if (loser >= 0) G.players[loser].lives -= f.lost; }
    G.before = before; const l = alive(G); G.phase = 'fight'; G.final = l.length <= 1;
    if (G.final) G.winner = l.length ? l[0] : start.reduce((x, y) => (before[y] > before[x] ? y : x));
  }

  // How long each step is shown. Long fights speed up.
  const MS = { intro: 2300, turn: 420, clash: 980, use: 1050, die: 360, spawn: 480, end: 3000 };
  function timing(f) { let t = MS.intro, c = 0; const at = f.ev.map(e => { if (e.t === 'clash') c++; const ms = Math.round(MS[e.t] * (c > 6 ? .6 : 1)), x = { at: t, ms }; t += ms; return x; }); return { at, end: t, total: t + MS.end }; }
  const fightMs = G => Math.max(...G.fights.map(f => timing(f).total));

  // live[i] is what everyone may see of player i's gear while they shop
  function view(G, i, live) {
    const V = { round: G.round, phase: G.phase, opts: G.opts, me: i, winner: G.winner, final: !!G.final, before: G.before || null };
    V.players = G.players.map((p, j) => ({ name: p.name, bot: p.bot, away: !!p.away, lives: p.lives, gear: G.phase === 'shop' && j !== i && live ? live[j] : p.gear, ...(j === i && { gold: p.gold, rolls: p.rolls }) }));
    if (G.phase === 'shop') { const f = pairs(G).find(f => f[0] === i || (f[1] === i && !f[2])); V.next = f ? (f[0] === i ? f[1] : f[0]) : null; }
    else { V.results = G.fights.map(f => ({ a: f.a, b: f.b, ghost: f.ghost, win: f.win, lost: f.lost })); V.fight = G.fights.find(f => f.a === i || (f.b === i && !f.ghost)) || G.fights[0]; }
    return V;
  }

  const worth = u => u.atk + u.hp + (u.k === 'ghost' ? 0 : 1);
  function bot(p, round) {
    const acts = []; let me = applyShop(p, acts, round), rolls = 0;
    const go = a => { acts.push(a); const n = applyShop(p, acts, round); if (n.ok < acts.length) { acts.pop(); return false; } me = n; return true; };
    for (let n = 0; n < 30; n++) {
      const free = me.gear.map((u, i) => i).filter(i => !me.gear[i]), full = me.gear.map((u, i) => i).filter(i => me.gear[i]);
      const can = me.shop.map((k, i) => ({ k, i })).filter(c => c.k && CARDS[c.k].cost <= me.gold), units = can.filter(c => CARDS[c.k].type !== 'upgrade'), ups = can.filter(c => CARDS[c.k].type === 'upgrade');
      if (units.length && free.length) { const c = Math.random() < .5 ? units.sort((a, b) => CARDS[b.k].cost - CARDS[a.k].cost)[0] : pick(units); if (go({ a: 'buy', i: c.i, s: free[0] })) continue; }
      if (ups.length && full.length) { const c = pick(ups), s = full.sort((a, b) => worth(me.gear[b]) - worth(me.gear[a]))[Math.floor(Math.random() * Math.min(3, full.length))]; if (go({ a: 'buy', i: c.i, s })) continue; }
      if (me.gold >= 3 && rolls++ < 5 && go({ a: 'roll' })) continue;
      break;
    }
    if (Math.random() < .5) { const f = me.gear.map((u, i) => i).filter(i => me.gear[i]); if (f.length > 1) go({ a: 'move', s: pick(f), to: pick(f) }); }
    return acts;
  }

  const api = { CARDS, UNITS, UPS, DEFAULTS, BOTS, GOLD, SHOP, ROLL, SELL, TEETH, MS, newGame, startRound, applyShop, battle, fight, timing, fightMs, view, bot, alive, cost };
  if (typeof module !== 'undefined') module.exports = api; else root.COG = api;
})(this);
