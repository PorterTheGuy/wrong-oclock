// Page, drawing and online play. One player's browser is the host: it runs the rules and sends each player only what they may see.
{
const W = WOC, $ = id => document.getElementById(id), C = W.CARDS;
const COLORS = ['#ff8a70', '#74d3e8', '#b9a2ff', '#a9d86e'];
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const rid = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ'[b % 23]).join('');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const store = { get(s, k) { try { return s.getItem(k); } catch { return null; } }, set(s, k, v) { try { s.setItem(k, v); } catch {} } };
const cid = store.get(sessionStorage, 'wo-id') || rid(12); store.set(sessionStorage, 'wo-id', cid);

// ---------- online ----------
class Net {
  constructor(code, host, onMsg) {
    this.base = 'wrongoclock-1/' + code + '/'; this.seen = new Set(); this.links = [];
    const mine = this.base + (host ? 'host' : 'p/' + cid);
    for (const url of RELAYS) {
      const c = mqtt.connect(url, { reconnectPeriod: 2500, connectTimeout: 8000, clean: true });
      c.on('connect', () => c.subscribe(mine));
      c.on('error', () => {});
      c.on('message', (t, buf) => { // both relays deliver, so drop repeats
        let m; try { m = JSON.parse(buf.toString()); } catch { return; }
        if (!m || typeof m !== 'object' || this.seen.has(m.id)) return;
        this.seen.add(m.id); if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
        try { onMsg(m); } catch (e) { console.error(e); }
      });
      this.links.push(c);
    }
  }
  get up() { return this.links.some(c => c.connected); }
  send(to, m) { m.id = rid(12); const s = JSON.stringify(m); for (const c of this.links) if (c.connected) c.publish(this.base + to, s); }
  toHost(m) { this.send('host', { ...m, cid }); }
  to(id, m) { this.send('p/' + id, m); }
  close() { this.links.forEach(c => c.end(true)); }
}

// ---------- host ----------
let H = null, net = null, code = '', isHost = false;
function hostNew(online) {
  isHost = true;
  H = { G: null, ver: Date.now(), opts: { ...W.DEFAULTS }, people: [{ cid, name: nick(), seen: Infinity }], plans: {}, ready: {}, until: 0 };
  if (online) { code = rid(5); net = new Net(code, true, hostMsg); location.hash = code; }
}
const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 14) || 'Someone';
function hostMsg(m) {
  if (typeof m.cid !== 'string' || !/^[A-Z]{12}$/.test(m.cid) || m.cid === cid) return;
  let p = H.people.find(p => p.cid === m.cid);
  if (m.t === 'bye') { if (p) { if (H.G) p.seen = 0; else H.people = H.people.filter(x => x !== p); hostPush(); } return; }
  if (!p) {
    if (H.G) { // joining mid-game takes over a bot
      const s = H.G.players.find(q => q.bot && !q.cid);
      if (!s) return net.to(m.cid, { t: 'full' });
      s.cid = m.cid; s.name = cleanName(m.name); s.bot = false;
    } else if (H.people.length >= 4) return net.to(m.cid, { t: 'full' });
    H.people.push(p = { cid: m.cid, name: cleanName(m.name), seen: 0 });
    if (!H.G) H.opts.seats = Math.max(H.opts.seats, H.people.length);
  }
  const back = Date.now() - p.seen > 12000; p.seen = Date.now();
  if (H.G) { const i = seatOf(m.cid); if (i >= 0) { H.G.players[i].away = false; takePlan(i, m); } }
  if (back) hostPush(); else if (m.t === 'ping') hostSend(p);
}
const seatOf = id => H.G.players.findIndex(p => p.cid === id);
function takePlan(i, m) {
  const G = H.G; if (G.phase !== 'plan' || m.round !== G.round) return;
  if (m.t === 'peek') { if (W.peek(G, i, m.u, m.p, H.plans[i]?.acts)) hostPush(); return; }
  if (!m.plan || (H.plans[i] && m.plan.n < H.plans[i].n)) return;
  H.plans[i] = { n: +m.plan.n || 0, acts: Array.isArray(m.plan.acts) ? m.plan.acts : [], target: m.plan.target };
  const r = !!m.plan.ready; if (H.ready[i] !== r) { H.ready[i] = r; hostPush(); }
}
function hostStart() {
  const seats = H.people.map(p => ({ name: p.name, cid: p.cid }));
  while (seats.length < H.opts.seats) seats.push({ name: W.BOTS[seats.length], bot: true });
  H.G = W.newGame(seats, H.opts); hostRound();
}
function hostRound() { H.plans = {}; H.ready = {}; H.until = H.opts.time ? Date.now() + (H.G.round === 1 ? 60 : H.opts.time) * 1000 : 0; hostPush(); }
function hostTick() {
  if (!H || !H.G) return;
  const G = H.G, t = Date.now();
  if (G.phase === 'plan') {
    let wait = false;
    G.players.forEach((p, i) => {
      if (!p.cid) return;
      const who = H.people.find(q => q.cid === p.cid), away = !who || t - who.seen > 12000;
      if (away !== !!p.away) { p.away = away; hostPush(); }
      if (!away && p.hp > 0 && !H.ready[i]) wait = true;
    });
    if (!wait || (H.until && t > H.until + 500)) {
      const L = W.resolve(G, G.players.map((p, i) => (p.bot || p.away ? W.bot(G, i) : H.plans[i] || {})));
      H.until = t + W.showMs(L); hostPush();
    }
  } else if (G.phase === 'show' && t > H.until) { W.startRound(G); hostRound(); }
}
function hostView(p) {
  const m = { t: 'view', ver: H.ver, code, opts: H.opts };
  if (!H.G) return { ...m, lobby: H.people.map(q => q.name), you: H.people.indexOf(p) };
  const i = seatOf(p.cid), v = W.view(H.G, i);
  v.left = H.G.phase === 'plan' && H.until ? Math.max(0, H.until - Date.now()) : null;
  v.ready = H.G.players.map((q, j) => !!(q.bot || q.away || q.hp <= 0 || H.ready[j]));
  return { ...m, v };
}
function hostSend(p) { if (p.cid === cid) onHost(hostView(p)); else if (net) net.to(p.cid, hostView(p)); }
function hostPush() { H.ver++; H.people.forEach(hostSend); }
// A worker keeps the host's clock running when their tab is in the background.
try { const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),200)']))); w.onmessage = hostTick; } catch { setInterval(hostTick, 200); }

// ---------- player ----------
let V = null, ver = 0, plan = blank(), sel = null, showing = false, shown = -1, deadline = 0, heard = 0, noAuto = false, autoAt = 0;
function blank() { return { n: 0, acts: [], target: null, ready: false }; }
const nick = () => cleanName($('nick').value || 'Player');
function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }
function send(m) {
  if (isHost) { if (H.G) takePlan(seatOf(cid), m); } else if (net) net.toHost({ ...m, name: nick() });
}
function sendPlan() { plan.n++; send({ t: 'plan', round: V.round, plan }); }
setInterval(() => {
  if (!net || isHost) return;
  net.toHost({ t: 'ping', name: nick(), round: V?.round, plan: V?.phase === 'plan' ? plan : undefined });
  const lost = heard && Date.now() - heard > 9000;
  if (!$('game').hidden && lost) $('info').innerHTML = '<b>Lost the host.</b> Trying to reconnect. If they closed their tab, the game is over.';
  if (!$('home').hidden) $('homeMsg').textContent = !net.up ? 'Connecting...' : Date.now() - joinAt > 8000 ? "Can't find that game yet. Check the code, and that the host still has it open." : 'Looking for the game...';
}, 2500);
let joinAt = 0;

function onHost(m) {
  if (m.t === 'full') { leave(); $('homeMsg').textContent = 'That game is full.'; return; }
  if (m.t === 'end') { leave(); $('homeMsg').textContent = 'The host closed the game.'; return; }
  if (m.t !== 'view') return;
  heard = Date.now(); if (m.ver < ver) return; ver = m.ver;
  if (m.lobby) { V = null; showId++; shown = -1; showing = false; drawLobby(m); show('lobby'); return; }
  const old = V; V = m.v; show('game');
  if (!old || V.round < old.round) { showing = false; showId++; shown = -1; }
  if (V.left != null) deadline = Date.now() + V.left; else deadline = 0;
  if (!old || old.round !== V.round || (old.phase === 'over' && V.phase === 'plan')) { plan = blank(); plan.target = V.players[V.me].target; sel = null; noAuto = false; autoAt = 0; }
  if (V.last && V.phase !== 'plan' && shown !== V.last.round) { const first = !old; shown = V.last.round; if (!first && !document.hidden) return void playRound(V.last); }
  if (!showing) draw();
}

function drawLobby(m) {
  $('lobbyCode').textContent = m.code;
  $('seats').innerHTML = Array.from({ length: Math.max(m.opts.seats, m.lobby.length) }, (_, i) => `<li style="background:${COLORS[i]}">${m.lobby[i] ? esc(m.lobby[i]) + (i === m.you ? ' (you)' : '') : 'Bot, until a friend joins'}</li>`).join('');
  for (const [id, k] of [['oSeats', 'seats'], ['oTime', 'time'], ['oHours', 'hours'], ['oStay', 'stay'], ['oHide', 'hide']]) { $(id).value = String(+m.opts[k]); $(id).disabled = !isHost; }
  $('start').hidden = !isHost; $('lobbyMsg').textContent = isHost ? '' : 'Waiting for the host to start.';
}

// ---------- board ----------
const board = $('board'), stage = $('stage');
let spots = [], mid = { x: 0, y: 0 };
function layout() {
  const w = stage.clientWidth, h = stage.clientHeight, n = V.players.length, riv = V.players.map((_, i) => (V.me + 1 + i) % n).slice(0, n - 1);
  const R = Math.min(w * .2, h * .185, 118), ro = Math.min(w / ((n - 1) * 3.05), h * .125, 82);
  spots = [];
  const oy = ro * 1.42 + 22, my = h - R * 1.4 - 4; mid = { x: w / 2, y: (oy + ro * 1.4 + my - R * 1.4) / 2 };
  spots[V.me] = { x: w / 2, y: my, R, a: -Math.PI / 2 };
  riv.forEach((p, i) => { const x = w * (i + .5) / (n - 1) * (w > 800 && n === 4 ? .8 : 1) + (w > 800 && n === 4 ? w * .1 : 0); spots[p] = { x, y: oy, R: ro, a: Math.atan2(mid.y + h * .1 - oy, (mid.x - x) * .6) }; });
  board.setAttribute('viewBox', `0 0 ${w} ${h}`);
}
const at = (s, pos, k = 1) => { const a = s.a - pos * Math.PI / 3; return [s.x + Math.cos(a) * s.R * k, s.y + Math.sin(a) * s.R * k]; };
const wedge = (s, from, to, r) => { const [x1, y1] = at(s, from, r), [x2, y2] = at(s, to, r); return `M${s.x} ${s.y}L${x1} ${y1}A${s.R * r} ${s.R * r} 0 0 0 ${x2} ${y2}Z`; };

function canUse(p, s) { // is this slot (or clock, when s is null) a legal place for the selected card?
  const c = sel && mine().hand.find(c => c.u === sel); if (!c) return false;
  const T = C[c.k], me = p === V.me;
  if (T.type === 'portal') return me && s != null && !mine().gear[s];
  if (T.type === 'part') return me && s != null && !!mine().gear[s] && mine().gear[s].parts.length < 2;
  if (c.k === 'guilt') return !me && s != null && !!V.players[p].gear[s];
  if (V.players[p].hp <= 0) return false;
  return s == null && (c.k === 'ff' || !me);
}
const mine = () => (V.phase === 'plan' && !showing ? W.applyPlan(V, V.me, plan.acts).me : V.players[V.me]);

function drawBoard(o = {}) {
  layout();
  const planning = V.phase === 'plan' && !showing, me = mine(), selC = planning && sel && me.hand.find(c => c.u === sel);
  let out = '';
  if (planning && V.players[plan.target] && plan.target !== V.me) { // aim line
    const a = at(spots[V.me], 0, 1.45), t = spots[plan.target], d = Math.hypot(t.x - a[0], t.y - a[1]), k = (d - t.R * 1.5) / d;
    out += `<path d="M${a[0]} ${a[1]}L${a[0] + (t.x - a[0]) * k} ${a[1] + (t.y - a[1]) * k}" stroke="#ff6a52" stroke-width="5" stroke-dasharray="4 11" stroke-linecap="round" fill="none"/>`;
  }
  V.players.forEach((p, i) => {
    const s = spots[i], r = s.R * .36, off = (o.off && o.off[i]) || 0, hp = o.hp ? Math.max(0, o.hp[i]) : p.hp, dead = hp <= 0, isMe = i === V.me;
    const gear = o.gears ? o.gears[i] : isMe && planning ? me.gear : p.gear, seen = isMe || !V.opts.hide || (V.peek[V.me + '-' + i] || 0) >= V.round;
    const okClock = planning && canUse(i, null), aimed = planning && plan.target === i;
    out += `<g opacity="${dead ? .45 : 1}">`;
    let teeth = ''; for (let t = 0; t < 12; t++) { const [x1, y1] = at(s, t / 2 + .25 - off, 1.02), [x2, y2] = at(s, t / 2 + .25 - off, 1.13); teeth += `M${x1} ${y1}L${x2} ${y2}`; }
    out += `<path d="${teeth}" stroke="#d99a22" stroke-width="${s.R * .2}"/><circle cx="${s.x}" cy="${s.y}" r="${s.R * 1.04}" fill="#f2bb3f"/><circle cx="${s.x}" cy="${s.y}" r="${s.R * .98}" fill="none" stroke="#c4861a" stroke-width="3"/>`;
    if (V.opts.hide && !dead) out += `<path d="${wedge(s, 1.5, 4.5, 1.13)}" fill="#3d0f26" fill-opacity="${seen ? .3 : 1}"/>`;
    for (let k = 0; k < 6; k++) {
      if (dead) break;
      const g = gear[k], pos = k - off, vis = seen || k < 2 || k === 5; if (!vis && !g) { const [x, y] = at(s, pos, .98); out += `<text x="${x}" y="${y}" font-size="${r}" fill="#a86385">?</text>`; continue; }
      const [x, y] = at(s, pos), ok = planning && canUse(i, k), next = planning && k === 1;
      out += `<g data-act="slot" data-p="${i}" data-s="${k}" ${planning ? 'tabindex="0" role="button"' : ''} aria-label="${esc(p.name)} slot ${k + 1}${g ? ', ' + C[g.k].name + ', push ' + W.push(g) : ', empty'}">`;
      out += `<circle cx="${x}" cy="${y}" r="${r}" fill="${g ? (C[g.k].side === 'hell' ? '#ffb39e' : '#f4fbff') : '#8a5a12'}" stroke="${ok ? '#ff6a52' : next ? '#fff4e4' : g ? COLORS[i] : '#c4861a'}" stroke-width="${ok ? 5 : 3}" ${ok ? 'class="ok"' : ''}/>`;
      if (g) {
        out += `<text x="${x}" y="${y + 1}" font-size="${r * 1.15}">${C[g.k].icon}</text>`;
        const b = Math.max(9, r * .4); out += `<circle cx="${x + r * .75}" cy="${y + r * .7}" r="${b}" fill="${C[g.k].block ? '#2c6e63' : '#b3210c'}"/><text x="${x + r * .75}" y="${y + r * .7 + 1}" font-size="${b * 1.35}" fill="#fff">${W.push(g)}</text>`;
        if (g.parts.length) out += `<text x="${x - r * .7}" y="${y - r * .7}" font-size="${Math.max(12, r * .5)}">${g.parts.map(q => C[q].icon).join('')}</text>`;
      } else if (ok && selC && C[selC.k].type === 'portal') out += `<text x="${x}" y="${y + 1}" font-size="${r * .75}" fill="#fff4e4">${C[selC.k].push(k ? k - 1 : 5)}</text>`;
      else if (isMe && planning) out += `<text x="${x}" y="${y + 1}" font-size="${r * .62}" fill="#f2bb3f">${k === 1 ? 'next' : k || 6}</text>`;
      out += '</g>';
    }
    // clock face
    const f = s.R * .54, a = -Math.PI / 2 + hp / V.opts.hours * Math.PI * 2;
    out += `<g data-act="clock" data-p="${i}" ${planning && !isMe && !dead ? 'tabindex="0" role="button"' : ''} aria-label="${esc(p.name)}, ${+hp} hours left${aimed ? ', your target' : ''}"><circle cx="${s.x}" cy="${s.y}" r="${f}" fill="${COLORS[i]}" stroke="${okClock || aimed ? '#ff3b1f' : '#33101f'}" stroke-width="${okClock || aimed ? 6 : 3}" ${okClock ? 'class="ok"' : ''}/>`;
    const e = f * .32, ey = s.y - f * .42;
    out += dead ? `<text x="${s.x}" y="${ey}" font-size="${f * .5}">👻</text>` : `<circle cx="${s.x - e}" cy="${ey}" r="${f * .2}" fill="#fff"/><circle cx="${s.x + e}" cy="${ey}" r="${f * .2}" fill="#fff"/><circle cx="${s.x - e + Math.cos(a) * f * .08}" cy="${ey + Math.sin(a) * f * .08}" r="${f * .1}" fill="#33101f"/><circle cx="${s.x + e + Math.cos(a) * f * .08}" cy="${ey + Math.sin(a) * f * .08}" r="${f * .1}" fill="#33101f"/>`;
    out += `<text x="${s.x}" y="${s.y + f * .2}" font-size="${f * .72}" fill="#33101f">${+hp}</text><text x="${s.x}" y="${s.y + f * .66}" font-size="${Math.max(9, f * .25)}" fill="#33101f">hours</text></g></g>`;
    if (!isMe) out += `<text x="${s.x}" y="12" font-size="14" fill="${COLORS[i]}">${esc(p.name.length > 12 && V.players.length === 4 && stage.clientWidth < 500 ? p.name.slice(0, 11) + '…' : p.name)}${p.away ? ' 💤' : planning && V.ready[i] ? ' ✓' : ''}</text>`;
  });
  board.innerHTML = out;
}

function draw() {
  if (!V) return;
  drawBoard();
  const planning = V.phase === 'plan', me = mine(), dead = me.hp <= 0;
  $('round').textContent = 'Round ' + V.round + (V.round >= W.MIDNIGHT ? ', midnight' : '');
  $('arena').innerHTML = ''; $('game').classList.toggle('showing', showing);
  $('recap').disabled = !V.last;
  const shut = !planning || dead || plan.ready;
  $('hand').innerHTML = planning ? me.hand.map(c => { const T = C[c.k]; return `<button class="card ${T.type} ${T.side || ''} ${c.u === sel ? 'sel' : ''}" data-u="${+c.u}" ${shut || T.cost > me.springs ? 'disabled' : ''}><span class="cost">${T.cost}</span><span class="ic">${T.icon}</span>${esc(T.name)}<small>${T.line}</small></button>`; }).join('') : '';
  const full = V.players[V.me].springs;
  $('springs').innerHTML = planning && !dead ? `${me.springs} spring${me.springs === 1 ? '' : 's'} <i>${'●'.repeat(me.springs)}<s>${'●'.repeat(Math.max(0, full - me.springs))}</s></i>` : '';
  $('undo').disabled = shut || !plan.acts.length; $('undo').hidden = $('end').hidden = V.phase === 'over' ? !isHost || showing : dead;
  $('end').textContent = V.phase === 'over' ? 'Play again' : plan.ready ? 'Keep planning' : 'End turn'; $('undo').textContent = V.phase === 'over' ? 'Change rules' : 'Undo'; if (V.phase === 'over') $('undo').disabled = false;
  $('end').disabled = !planning && V.phase !== 'over';
  info(me, dead);
  const canPlay = me.hand.some(c => C[c.k].cost <= me.springs);
  autoAt = planning && !dead && !plan.ready && !canPlay && !noAuto ? autoAt || Date.now() + 4000 : 0;
}
const describe = k => { const rx = W.REACTIONS.filter(r => r.a === k || r.b === k).map(r => `${C[r.a === k ? r.b : r.a].icon} ${r.name}: ${r.text.toLowerCase()}.`); return `<b>${esc(C[k].name)}</b> ${C[k].text}${rx.length ? ' <span>Meets ' + rx.join(' ') + '</span>' : ''}`; };
let note = '';
function info(me, dead) {
  let t;
  if (V.phase === 'over') t = V.winner < 0 ? '<b>Draw.</b> Everyone ran out of hours at once.' : `<b>${esc(V.players[V.winner].name)} wins</b> with ${+V.players[V.winner].hp} hours left.${isHost ? '' : ' Waiting for the host.'}`;
  else if (dead) t = `<b>You ran out of time.</b> Your ghost takes 3 push from one player each round. Tap a clock to haunt them.`;
  else if (plan.ready) t = 'Waiting for ' + (V.players.filter((_, i) => !V.ready[i] && i !== V.me).map(p => esc(p.name)).join(', ') || 'the clocks') + '.';
  else if (sel) { const c = me.hand.find(c => c.u === sel), T = C[c.k]; t = describe(c.k) + ' ' + (T.type === 'portal' ? '<b>Tap an empty slot.</b> Numbers show how hard it will hit from there.' : T.type === 'part' ? '<b>Tap one of your portals.</b>' : c.k === 'guilt' ? '<b>Tap a rival portal.</b>' : '<b>Tap a clock.</b>'); }
  else if (note) t = note;
  else t = `Aiming at <b>${esc(V.players[plan.target]?.name)}</b>. Tap another clock to change it. Slot <b>next</b> opens this turn.`;
  $('info').innerHTML = t; note = '';
}

// ---------- showing a round ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
let showId = 0;
async function playRound(L) {
  showing = true; sel = null; const id = ++showId, live = () => V && id === showId, hp = [...L.hp0];
  draw(); $('info').innerHTML = [...L.notes.map(esc), ...V.players.map((p, i) => (i !== V.me && L.hp0[i] > 0 ? `${esc(p.name)} spent ${+p.spent}` : '')).filter(Boolean)].join('. ') + '.';
  drawBoard({ gears: L.pre, hp }); await wait(500);
  const t0 = performance.now(), D = calm ? 1 : 1000;
  await new Promise(done => { const f = t => { if (!live()) return done(); const k = Math.min(1, (t - t0) / D), e = 1 - (1 - k) ** 3 * Math.cos(k * 9); drawBoard({ gears: L.pre, hp, off: L.turns.map(n => n * e) }); k < 1 ? requestAnimationFrame(f) : done(); }; requestAnimationFrame(f); });
  if (!live()) return; drawBoard({ gears: L.mid, hp }); await wait(100);
  for (const s of L.strikes) {
    if (!live()) return;
    const ms = W.strikeMs(s, L.strikes.length), n = i => esc(V.players[i].name), changed = s.rx || s.duel;
    $('arena').innerHTML = `<div class="clash"><div class="row"><div><div class="who">${n(s.from)}</div><div class="ic">${C[s.a].icon}</div><div class="fat n">${+(changed ? s.base[0] : s.atk)}</div></div><div class="fat">meets</div><div><div class="who">${n(s.to)}</div><div class="ic">${s.d ? C[s.d].icon : '🕳️'}</div><div class="fat n">${s.d ? +(changed ? s.base[1] : s.def) : 'empty'}</div></div></div><div class="more"></div></div>`;
    if (!calm) fly(s);
    await wait(ms * .4); if (!live()) return;
    hp[s.to] -= s.hit; if (s.heal) hp[s.from] = Math.min(V.opts.hours, hp[s.from] + s.heal);
    const more = $('arena').querySelector('.more');
    if (more) more.innerHTML = (s.rx ? `<span class="rx fat">${esc(s.rx)}</span><small>${esc(s.rxText)}: ${+s.atk} against ${+s.def}</small>` : s.duel ? `<span class="rx fat">Duel!</span><small>Devil's Fiddle +5: ${+s.atk} against ${+s.def}</small>` : '') + `<div class="fat res ${s.hit ? 'hurt' : ''}">${s.hit ? `${n(s.to)} loses ${+s.hit} hour${s.hit > 1 ? 's' : ''}` : 'Nothing gets through'}${s.heal ? `, ${n(s.from)} heals ${+s.heal}` : ''}</div>`;
    drawBoard({ gears: L.mid, hp }); await wait(ms * .6);
  }
  if (L.midnight && live()) { $('arena').innerHTML = `<div class="clash"><span class="rx fat">Midnight is near</span><div class="res fat hurt">Everyone loses ${+L.midnight} hour${L.midnight > 1 ? 's' : ''}</div></div>`; await wait(1300); }
  if (!live()) return; showing = false; draw();
}
function fly(s) {
  const a = at(spots[s.from], 0), b = spots[s.to];
  for (let i = 0; i < 6; i++) {
    const d = document.createElement('div'); d.className = 'fly'; d.textContent = C[s.a].icon; stage.append(d);
    const j = () => (Math.random() - .5) * 50, m = [(a[0] + b.x) / 2 + j() * 3, (a[1] + b.y) / 2 - 60 + j()];
    const p = (x, y, k, r) => `translate(${x - 14}px,${y - 18}px) scale(${k}) rotate(${r}deg)`;
    d.animate([{ transform: p(a[0], a[1], .3, 0) }, { transform: p(m[0], m[1], 1.3, 160) }, { transform: p(b.x + j(), b.y + j(), .6, 340) }], { duration: 620, delay: i * 55, fill: 'both', easing: 'ease-in' }).onfinish = () => d.remove();
  }
}

// ---------- input ----------
function act(p, s) {
  if (!V || V.phase !== 'plan' || showing) return;
  const c = sel && mine().hand.find(c => c.u === sel);
  if (c) {
    if (c.k === 'peek' || c.k === 'ff') s = null;
    if (!canUse(p, s)) { sel = null; return draw(); }
    if (c.k === 'peek') { sel = null; send({ t: 'peek', round: V.round, u: c.u, p }); return draw(); }
    plan.acts.push(p === V.me && s != null ? { u: c.u, s } : { u: c.u, p, s }); sel = null; sendPlan(); return draw();
  }
  const g = s != null && (p === V.me ? mine() : V.players[p]).gear[s];
  if (g) { note = describe(g.k) + ` <b>Push ${W.push(g)} right now.</b>`; return draw(); }
  if (p !== V.me && V.players[p].hp > 0) { plan.target = p; sendPlan(); draw(); }
}
const hit = e => { const g = e.target.closest?.('[data-act]'); if (g) act(+g.dataset.p, g.dataset.act === 'slot' ? +g.dataset.s : null); };
board.addEventListener('click', hit);
board.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hit(e); } });
$('hand').addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b) { const x = $('hand').scrollLeft; sel = sel === +b.dataset.u ? null : +b.dataset.u; draw(); $('hand').scrollLeft = x; } });
$('undo').onclick = () => { if (V.phase === 'over') { H.G = null; hostPush(); return; } plan.acts.pop(); sel = null; sendPlan(); draw(); };
$('end').onclick = () => { if (V.phase === 'over') return hostStart(); if (plan.ready) noAuto = true; plan.ready = !plan.ready; sel = null; sendPlan(); draw(); };
setInterval(() => {
  const t = $('timer'); if (!V || V.phase !== 'plan' || showing) { t.textContent = ''; return; }
  const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  t.textContent = deadline ? s + 's' : ''; t.classList.toggle('low', !!deadline && s <= 5);
  if (autoAt && !sel) { const k = Math.ceil((autoAt - Date.now()) / 1000); $('end').textContent = `End turn (${Math.max(0, k)})`; if (k <= 0) { autoAt = 0; plan.ready = true; sendPlan(); draw(); } }
}, 200);

function openDlg(h) { $('dlgBody').innerHTML = h; $('dlg').showModal(); $('dlg').scrollTop = 0; }
const help = () => openDlg(`<h2>How to play</h2><p>Be the last clock with hours left.</p><ol>
<li>Spend <b>springs</b> to put portals to Heaven and Hell on your clock. You get more springs each round.</li>
<li>Every round all clocks turn one notch. Whatever sits in <b>next</b> moves to the front and opens.</li>
<li>Your portal pours into the player you aim at. Their front portal pushes back, and only the difference hurts.</li>
<li>Portals placed further back get stronger while they wait. Rivals can't see your three back slots, but they get one turn of warning before a portal opens.</li>
<li>From round ${W.MIDNIGHT}, everyone loses hours each round until somebody wins.</li></ol>
<h3>When these portals meet</h3><ul>${W.REACTIONS.map(r => `<li>${C[r.a].icon}${C[r.b].icon} <b>${r.name}</b>: ${r.text.toLowerCase()}</li>`).join('')}</ul>
<h3>All cards</h3><ul>${Object.values(C).map(c => `<li>${c.icon} <b>${c.name}</b> (${c.cost}): ${c.text}</li>`).join('')}</ul>`);
$('help0').onclick = $('help1').onclick = help;
$('recap').onclick = () => { const L = V?.last, n = i => esc(V.players[i].name); if (L) openDlg(`<h2>Round ${+L.round}</h2><ul>${[...L.notes.map(esc), ...L.strikes.map(s => `${n(s.from)} ${C[s.a].icon} ${+s.atk} against ${n(s.to)} ${s.d ? C[s.d].icon + ' ' + +s.def : 'empty'}${s.rx ? ` (${esc(s.rx)})` : ''}: ${s.hit ? 'lost ' + +s.hit : 'nothing got through'}`), ...(L.midnight ? [`Midnight took ${+L.midnight} from everyone`] : []), ...L.out.map(i => n(i) + ' ran out of time')].map(t => `<li>${t}</li>`).join('') || '<li>Nothing happened.</li>'}</ul>`); };

function leave() {
  if (net) { if (isHost) H.people.forEach(p => p.cid !== cid && net.to(p.cid, { t: 'end' })); else net.toHost({ t: 'bye' }); const n = net; setTimeout(() => n.close(), 400); }
  net = H = V = null; showId++; isHost = false; ver = heard = 0; showing = false; shown = -1; $('homeMsg').textContent = ''; $('joinLink').hidden = true;
  history.replaceState(null, '', location.pathname + location.search); show('home');
}
$('quit').onclick = $('leave').onclick = leave;
function saveNick() { store.set(localStorage, 'wo-nick', $('nick').value); }
function join(c) { c = c.toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 5) { $('homeMsg').textContent = 'Game codes are 5 letters.'; return; } saveNick(); if (net) net.close(); isHost = false; H = null; ver = heard = 0; joinAt = Date.now(); code = c; location.hash = c; net = new Net(c, false, onHost); $('homeMsg').textContent = 'Connecting...'; setTimeout(() => net && !isHost && net.toHost({ t: 'ping', name: nick() }), 1500); }
$('joinForm').onsubmit = e => { e.preventDefault(); join($('code').value); };
$('joinLink').onclick = () => join(location.hash.slice(1));
$('quick').onclick = () => { saveNick(); if (net) net.close(); net = null; hostNew(false); H.opts.time = 0; hostStart(); };
$('make').onclick = () => { saveNick(); if (net) net.close(); hostNew(true); hostPush(); };
$('start').onclick = () => hostStart();
$('copy').onclick = async () => { const u = location.origin + location.pathname + '#' + code; try { await navigator.clipboard.writeText(u); $('copy').textContent = 'Copied'; } catch { $('lobbyMsg').textContent = u; } setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500); };
for (const [id, k] of [['oSeats', 'seats'], ['oTime', 'time'], ['oHours', 'hours'], ['oStay', 'stay'], ['oHide', 'hide']]) $(id).onchange = e => { const v = +e.target.value; H.opts[k] = k === 'stay' || k === 'hide' ? !!v : k === 'seats' ? Math.max(v, H.people.length) : v; hostPush(); };
addEventListener('beforeunload', e => { if (net && isHost && H.people.length > 1) e.preventDefault(); });
addEventListener('pagehide', () => { if (net && !isHost) net.toHost({ t: 'bye' }); });
new ResizeObserver(() => { if (V && !showing) draw(); }).observe(stage);

$('nick').value = store.get(localStorage, 'wo-nick') || '';
if (/^#[A-Z]{5}$/i.test(location.hash)) { $('joinLink').hidden = false; $('joinLink').textContent = 'Join game ' + location.hash.slice(1).toUpperCase(); $('quick').classList.remove('main'); }
}
