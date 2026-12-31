// Page, drawing and online play. One player's browser is the host: it runs the rules and sends each player only what they may see.
{
const W = COG, A = ART, $ = id => document.getElementById(id), C = W.CARDS;
const COLORS = ['#ffd24d', '#ff6a52', '#b79bff', '#74e0ee'];
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const rid = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ'[b % 23]).join('');
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const store = { get(s, k) { try { return s.getItem(k); } catch { return null; } }, set(s, k, v) { try { s.setItem(k, v); } catch {} } };
const cid = store.get(sessionStorage, 'hc-id') || rid(12); store.set(sessionStorage, 'hc-id', cid);
const OPTS = [['oSeats', 'seats'], ['oTime', 'time'], ['oHp', 'hp']];
$('defs').innerHTML = A.defs;

// ---------- online ----------
class Net {
  constructor(code, host, onMsg) {
    this.base = 'holycog-1/' + code + '/'; this.seen = new Set(); this.links = [];
    const mine = this.base + (host ? 'host' : 'p/' + cid);
    for (const url of RELAYS) {
      const c = mqtt.connect(url, { reconnectPeriod: 2500, connectTimeout: 8000, clean: true });
      c.on('connect', () => c.subscribe(mine)); c.on('error', () => {});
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
const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 12) || 'Someone';
const seatOf = id => H.G.players.findIndex(p => p.cid === id);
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
function takePlan(i, m) {
  if (H.G.phase !== 'plan' || m.round !== H.G.round || !m.plan || (H.plans[i] && m.plan.n < H.plans[i].n)) return;
  H.plans[i] = { n: +m.plan.n || 0, acts: Array.isArray(m.plan.acts) ? m.plan.acts : [], target: m.plan.target };
  const r = !!m.plan.ready; if (!!H.ready[i] !== r) { H.ready[i] = r; hostPush(); }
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
  const v = W.view(H.G, seatOf(p.cid));
  v.left = H.G.phase === 'plan' && H.until ? Math.max(0, H.until - Date.now()) : null;
  v.ready = H.G.players.map((q, j) => !!(q.bot || q.away || q.hp <= 0 || H.ready[j]));
  return { ...m, v };
}
function hostSend(p) { if (p.cid === cid) onHost(hostView(p)); else if (net) net.to(p.cid, hostView(p)); }
function hostPush() { H.ver++; H.people.forEach(hostSend); }
// A worker keeps the host's clock running when their tab is in the background.
try { const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),200)']))); w.onmessage = hostTick; } catch { setInterval(hostTick, 200); }

// ---------- player ----------
let V = null, ver = 0, plan = blank(), sel = null, showing = false, showId = 0, shown = -1, deadline = 0, heard = 0, autoAt = 0, joinAt = 0, lost = false;
function blank() { return { n: 0, acts: [], target: null, ready: false }; }
const nick = () => cleanName($('nick').value || 'You');
function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }
function sendPlan() { plan.n++; const m = { t: 'plan', round: V.round, plan }; if (isHost) takePlan(seatOf(cid), m); else if (net) net.toHost({ ...m, name: nick() }); }
setInterval(() => {
  if (!net || isHost) return;
  net.toHost({ t: 'ping', name: nick(), round: V?.round, plan: V?.phase === 'plan' ? plan : undefined });
  const l = !!heard && Date.now() - heard > 9000; if (l !== lost) { lost = l; if (V && !showing) draw(); }
  if (!$('home').hidden) $('homeMsg').textContent = !net.up ? 'Connecting...' : Date.now() - joinAt > 8000 ? "Can't find that game. Check the code." : 'Looking for the game...';
}, 2500);

function onHost(m) {
  if (m.t === 'full' || m.t === 'end') { leave(); $('homeMsg').textContent = m.t === 'full' ? 'That game is full.' : 'The host closed the game.'; return; }
  if (m.t !== 'view') return;
  heard = Date.now(); lost = false; if (m.ver < ver) return; ver = m.ver;
  if (m.lobby) { V = null; stopShow(); drawLobby(m); show('lobby'); return; }
  const old = V; V = m.v; show('game');
  if (!old || V.round < old.round) stopShow();
  deadline = V.left != null ? Date.now() + V.left : 0;
  if (!old || old.round !== V.round) { plan = blank(); plan.target = V.players[V.me].target; sel = null; autoAt = 0; }
  if (V.last && V.phase !== 'plan' && shown !== V.last.round) { shown = V.last.round; if (old && !document.hidden) return void playRound(V.last); }
  if (!showing) draw();
  if (!old && !store.get(localStorage, 'hc-help')) { store.set(localStorage, 'hc-help', 1); help(); }
}
function stopShow() { showing = false; showId++; shown = -1; $('fx').innerHTML = ''; }

function drawLobby(m) {
  $('lobbyCode').textContent = m.code;
  $('seats').innerHTML = Array.from({ length: Math.max(m.opts.seats, m.lobby.length) }, (_, i) => `<li class="${m.lobby[i] ? '' : 'bot'}"><svg viewBox="0 0 100 100"><use href="#f-${i}"/></svg>${m.lobby[i] ? esc(m.lobby[i]) + (i === m.you ? ' (you)' : '') : W.BOTS[i] + ' (bot)'}</li>`).join('');
  for (const [id, k] of OPTS) { $(id).value = String(+m.opts[k]); $(id).disabled = !isHost; }
  $('start').hidden = !isHost; $('lobbyMsg').textContent = isHost ? '' : 'Waiting for the host to start.';
}

// ---------- layout ----------
// Everything on the board is measured in m, so the teeth always lock together. The hidden back half of each rival's gear is off the edge.
const BACK = 1.4, DIST = 7.7, OWN = 4.2;
const board = $('board'), stage = $('stage');
let m = 20, mid = { x: 0, y: 0 }, spots = [], size = '';
function layout() {
  const w = $('game').clientWidth, h = $('game').clientHeight, n = V.players.length, sides = n > 2, top = n !== 3;
  const up = top ? DIST + BACK : 5.6, down = DIST + OWN, across = sides ? 2 * (DIST + BACK) : 14, wide = w / h > 1.12, key = [w, h, n].join();
  if (key !== size) {
    size = key; $('game').className = wide ? 'wide' : 'tall'; const st = $('game').style;
    if (wide) {
      m = Math.min((h - 6) / (up + down), w * .62 / across); const sw = Math.round(m * across), pw = w - sw;
      let best = [0, 3]; for (const c of [2, 3]) { const cw = Math.min(290, (pw - 24 - 10 * (c - 1)) / c, (h - 74) / Math.ceil(6 / c) / 1.36); if (cw > best[0]) best = [cw, c]; }
      st.setProperty('--cols', best[1]); st.setProperty('--rows', Math.ceil(6 / best[1])); st.setProperty('--cw', best[0] + 'px'); st.setProperty('--ch', best[0] * 1.36 + 'px');
      stage.style.left = 0; $('panel').style.width = pw + 'px'; stage.style.width = sw + 'px'; stage.style.height = h + 'px'; mid = { x: sw / 2, y: h - 4 - down * m };
    } else {
      const free = h - 62, need = (up + down) * w / across, ch = Math.min(340, w * .45, Math.max(150, free * .3, Math.min(free - need, free * .36)));
      m = Math.min(w / across, (free - ch) / (up + down)); st.setProperty('--ch', ch + 'px'); st.setProperty('--cw', ch / 1.36 + 'px');
      const sw = Math.round(Math.min(w, across * m)); $('panel').style.width = ''; stage.style.left = (w - sw) / 2 + 'px'; stage.style.width = sw + 'px'; stage.style.height = h - ch - 50 + 'px'; mid = { x: sw / 2, y: up * m };
    }
    const b = [stage.style.width, stage.style.height].map(parseFloat); board.setAttribute('viewBox', `0 0 ${b[0]} ${b[1]}`);
  }
  const dirs = { 2: [90, -90], 3: [90, 180, 0], 4: [90, 180, -90, 0] }[n];
  spots = []; for (let k = 0; k < n; k++) { const t = dirs[k] * Math.PI / 180; spots[(V.me + k) % n] = { x: mid.x + Math.cos(t) * DIST * m, y: mid.y + Math.sin(t) * DIST * m, a: t + Math.PI, d: dirs[k] }; }
}
const tooth = (s, pos, r = 3.05) => { const a = s.a - pos * Math.PI / 3; return [s.x + Math.cos(a) * r * m, s.y + Math.sin(a) * r * m]; };

// ---------- board ----------
const mine = () => (V.phase === 'plan' && !showing ? W.applyPlan(V, V.me, plan.acts).me : V.players[V.me]);
const card = () => sel && mine().hand.find(c => c.u === sel);
const fits = (me, k, s) => C[k].cost <= me.energy && (C[k].type === 'upgrade' ? W.canUp(me.gear[s], k) : !me.gear[s]);
const slots = [0, 1, 2, 3, 4, 5];
function aims(gear, i, target) { // who will be hit this turn
  const to = new Set(); gear.forEach((g, s) => { if (g && !g.down && C[g.k].type === 'attack' && (g.fuse ? g.fuse === 1 : !s)) (C[g.k].all ? W.others(V, i) : [target]).forEach(t => to.add(t)); }); return [...to];
}
function token(x, y, g, r, extra = '') {
  const t = g.down ? 'trap' : C[g.k].type, K = A.KIND[t], h = r * .52, up = !g.down && g.ups.length;
  let o = `<rect class="fr" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${r * .26}" fill="${K.c}" stroke="#0c0610" stroke-width="${r * .1}"/><svg x="${x - r * .84}" y="${y - r * .84}" width="${r * 1.68}" height="${r * 1.68}" viewBox="32 12 136 136"><use href="#a-${g.down ? 'back' : g.k}" width="200" height="160"/></svg>${extra}`;
  if (!g.down && g.n != null) {
    const ic = C[g.k].heals ? 'heal' : t, s = `${g.n}`, bw = h * (1.25 + s.length * .52) + (A.ICON[ic] ? h * .55 : 0), bx = x - bw / 2, by = y + r * .62;
    o += `<rect x="${bx}" y="${by}" width="${bw}" height="${h * 1.35}" rx="${h * .4}" fill="${K.lo}" stroke="#0c0610" stroke-width="${r * .08}"/>${A.ICON[ic] ? `<svg x="${bx + h * .25}" y="${by + h * .22}" width="${h * .9}" height="${h * .9}" viewBox="0 0 24 24" fill="#fff" color="#fff">${A.ICON[ic]}</svg>` : ''}<text x="${bx + bw - h * (.32 + s.length * .27)}" y="${by + h * .72}" font-size="${h * 1.25}" fill="${up ? '#8dff9c' : '#fff'}">${s}</text>`;
  }
  if (g.fuse) o += `<circle cx="${x + r * .8}" cy="${y - r * .8}" r="${h * .8}" fill="#fff4e0" stroke="#0c0610" stroke-width="${r * .1}"/><text x="${x + r * .8}" y="${y - r * .76}" font-size="${h * 1.25}" fill="#c0202b">${+g.fuse}</text>`;
  return o;
}
function heart(x, y, r, n) { return `<svg x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" viewBox="0 0 24 24"><path d="M12 22.500C3 16 .4 11.500 .9 7.300C1.700 1.800 8.500 .2 12 5.500C15.500 .2 22.300 1.800 23.100 7.300C23.600 11.500 21 16 12 22.500Z" fill="#0c0610"/><path d="M12 21C4 15 1.600 11 2.100 7.500C2.800 3.200 8.600 1.900 12 7C15.400 1.900 21.200 3.200 21.900 7.500C22.400 11 20 15 12 21Z" fill="#e2383a"/></svg><text x="${x}" y="${y - r * .02}" font-size="${r * 1}" fill="#fff" stroke="#0c0610" stroke-width="${r * .18}" paint-order="stroke" stroke-linejoin="round">${+n}</text>`; }

function drawBoard(o = {}) {
  layout();
  const planning = V.phase === 'plan' && !showing, me = mine(), c = planning && !plan.ready ? card() : null, off = o.off || 0, spin = (V.round - (planning ? 0 : -1)) * -45 + off * 45;
  const G = i => (o.gears ? o.gears[i] : i === V.me ? me.gear : V.players[i].gear), HP = i => (o.hp ? o.hp[i] : V.players[i].hp);
  const W2 = parseFloat(stage.style.width);
  let out = `<path d="${A.gear(mid.x, mid.y, m, { n: 8, a: (22.5 + spin) * Math.PI / 180, root: 3.65, out: 4.95, base: 11.5, tip: 6.5, hole: 2.55 })}" fill="#17101c" stroke="#ffe9c4" stroke-width="2.5" fill-rule="evenodd"/>`;
  V.players.forEach((p, i) => {
    const s = spots[i], hp = HP(i), dead = hp <= 0 && !o.keep, isMe = i === V.me, gear = G(i);
    out += `<g data-g="${i}" ${dead ? 'opacity=".4"' : ''}><path d="${A.gear(s.x, s.y, m, { n: 6, a: s.a - off * Math.PI / 3, root: 2.6, out: 3.95, base: 22, tip: 13, hole: 1.75 })}" fill="${dead ? '#5b4a55' : '#17101c'}" stroke="${COLORS[i]}" stroke-width="3" fill-rule="evenodd"/>`;
    // hub: character and health
    const aimable = planning && !isMe && !dead;
    out += `<g ${aimable ? `data-p="${i}" tabindex="0" role="button"` : ''} aria-label="${esc(p.name)}, ${+hp} health"><clipPath id="hub${i}"><circle cx="${s.x}" cy="${s.y}" r="${1.62 * m}"/></clipPath><circle class="hot" cx="${s.x}" cy="${s.y}" r="${1.72 * m}" fill="${COLORS[i]}" stroke="#0c0610" stroke-width="2"/><g clip-path="url(#hub${i})"><use href="#f-${i}" x="${s.x - 1.62 * m}" y="${s.y - (s.d === -90 ? 1.62 : 1.9) * m}" width="${3.24 * m}" height="${3.24 * m}"/></g>${heart(s.x, s.y + 1.25 * m, 1.05 * m, Math.max(0, hp))}</g>`;
    if (!dead) for (const k of slots) {
      const g = gear[k], pos = k + off, vis = isMe || k < 2 || k === 5; if (!vis) continue;
      const [x, y] = tooth(s, pos), r = 1.12 * m, ok = isMe && c && fits(me, c.k, k), hot = ok ? `<rect class="glow" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${r * .26}" fill="${g ? '#7dff8f33' : 'none'}" stroke="#8dff9c" stroke-width="${Math.max(4, r * .16)}"/>` : '';
      const at = planning ? `data-p="${i}" data-s="${k}" tabindex="0" role="button" aria-label="${isMe ? 'Your' : esc(p.name)} tooth ${k + 1}, ${g ? (g.down ? 'a trap' : C[g.k].name) : 'empty'}"` : '';
      if (g) out += `<g ${at}>${token(x, y, g, r, hot)}</g>`;
      else if (isMe && planning) out += `<g ${at}><rect class="fr" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${r * .26}" fill="${k ? '#ffffff14' : '#ffc93a'}" stroke="${k ? '#ffffff55' : '#0c0610'}" stroke-width="2" ${k ? 'stroke-dasharray="5 5"' : ''}/><text x="${x}" y="${y + 1}" font-size="${Math.max(13, r * (k > 1 ? .8 : .66))}" fill="${k ? '#fff' : '#1a0d14'}">${k === 0 ? 'Now' : k === 1 ? 'Next' : k + 1}</text>${hot}</g>`;
    }
    out += '</g>';
    if (!isMe) { // name, tucked beside the gear
      const st = s.d === -90 ? [s.x - 4.1 * m, Math.max(24, 1.4 * m), 'end'] : s.d === 180 ? [8, s.y - 4.7 * m, 'start'] : [W2 - 8, s.y - 4.7 * m, 'end'];
      out += `<text x="${st[0]}" y="${st[1]}" style="text-anchor:${st[2]}" font-size="${Math.max(17, Math.min(26, m * .8))}" fill="${COLORS[i]}" stroke="#1a0d14" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${esc(p.name)}${p.away ? ' (away)' : planning && V.ready[i] && !p.bot && !dead ? ' ✓' : ''}</text>`;
    }
  });
  if (planning && V.players[V.me].hp > 0) for (const t of aims(me.gear, V.me, plan.target)) { // where your attack is going
    const s = spots[t], a = tooth(spots[V.me], 0, 4.4), d = [s.x - a[0], s.y - a[1]], L = Math.hypot(...d), e = 1 - 2.1 * m / L, b = [a[0] + d[0] * e, a[1] + d[1] * e], u = [d[0] / L, d[1] / L], z = .75 * m;
    out += `<g pointer-events="none"><path class="dash" d="M${a}L${b}" stroke="#0c0610" stroke-width="${m * .52}" stroke-linecap="round"/><path class="dash" d="M${a}L${b}" stroke="#ff4a3d" stroke-width="${m * .3}" stroke-dasharray="14 12" stroke-linecap="round"/><path d="M${b[0] + u[0] * z} ${b[1] + u[1] * z}L${b[0] - u[1] * z} ${b[1] + u[0] * z}L${b[0] + u[1] * z} ${b[1] - u[0] * z}Z" fill="#ff4a3d" stroke="#0c0610" stroke-width="3"/><circle cx="${s.x}" cy="${s.y}" r="${1.8 * m}" fill="none" stroke="#ff4a3d" stroke-width="${m * .24}"/></g>`;
  }
  if (planning && deadline) out += `<text id="clock" x="${mid.x}" y="${mid.y}" font-size="${2.4 * m}" fill="#fff" stroke="#1a0d14" stroke-width="7" paint-order="stroke"></text>`;
  board.innerHTML = out; clock();
}

function draw() {
  if (!V) return;
  drawBoard();
  const planning = V.phase === 'plan' && !showing, me = mine(), dead = V.players[V.me].hp <= 0, shut = !planning || dead || plan.ready;
  const useful = c => slots.some(s => fits(me, c.k, s)), can = !shut && me.hand.some(useful);
  const hand = planning ? V.players[V.me].hand : me.hand, left = new Set(me.hand.map(c => c.u)), x = $('hand').scrollLeft;
  $('hand').innerHTML = Array.from({ length: W.HAND }, (_, i) => { const c = hand[i]; return c && left.has(c.u) ? `<button data-u="${+c.u}" class="${c.u === sel ? 'sel' : ''} ${shut || C[c.k].cost > me.energy ? 'no' : ''}" aria-label="${C[c.k].name}. ${A.KIND[C[c.k].type].name}, costs ${C[c.k].cost}. ${C[c.k].text.join(' ').replace('{n}', C[c.k].n)}">${A.card(c.k)}</button>` : '<div class="gone"></div>'; }).join('');
  $('hand').scrollLeft = x;
  $('orb').textContent = +me.energy; $('orb').className = shut || !me.energy ? 'empty' : '';
  $('ctl').style.visibility = dead || V.phase === 'over' ? 'hidden' : '';
  $('undo').disabled = shut || !plan.acts.length; $('end').disabled = !planning;
  $('end').textContent = plan.ready && planning ? 'Wait, go back' : 'End turn'; $('end').className = 'gold' + (planning && !plan.ready && !can ? ' ready' : '');
  if (planning && !shut && !can && !sel) autoAt = autoAt || Date.now() + 5000; else autoAt = 0;
  hint(planning, me, dead, can);
  if (V.phase === 'over' && !showing) gameOver();
}
function hint(planning, me, dead, can) {
  const c = card(), front = me.gear[0], aim = aims(me.gear, V.me, plan.target), rivals = W.others(V, V.me);
  let t = '';
  if (lost) t = 'Lost the host. Trying to reconnect...';
  else if (V.phase === 'over') t = '';
  else if (dead) t = "You're out! Watch the chaos.";
  else if (!planning) t = 'Cards go off, then the gears turn.';
  else if (plan.ready) t = 'Waiting for ' + (V.players.filter((_, i) => !V.ready[i] && i !== V.me).map(p => p.name).join(', ') || 'the gears') + '...';
  else if (c) t = C[c.k].type === 'upgrade' ? (slots.some(s => fits(me, c.k, s)) ? 'Put it on a green card.' : 'Put another card down first, then upgrade it.') : 'Put it on a tooth. "Now" goes off this turn.';
  else if (aim.length && rivals.length > 1 && !C[front?.k]?.all) t = 'Tap a rival to change who you hit.';
  else t = can ? (plan.acts.length ? 'Play more cards or end your turn.' : 'Pick a card.') : 'End your turn.';
  $('hint').textContent = t;
}
function gameOver() {
  const w = V.winner, t = w < 0 ? 'Draw' : w === V.me ? 'You win!' : V.players[w].name + ' wins';
  $('fx').innerHTML = `<div id="over">${w >= 0 ? `<svg viewBox="0 0 100 100" width="130" style="border-radius:50%;border:6px solid ${COLORS[w]}"><use href="#f-${w}"/></svg>` : ''}<h1>${esc(t)}</h1>${isHost ? '<button class="gold" id="again">Play again</button><button id="rules">Change settings</button>' : '<p>Waiting for the host...</p>'}</div>`;
  if (isHost) { $('again').onclick = hostStart; $('rules').onclick = () => { if (!net) { code = rid(5); net = new Net(code, true, hostMsg); location.hash = code; } H.G = null; hostPush(); }; }
}
function clock() {
  const t = $('clock'); if (!t) return; const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); t.textContent = s; t.setAttribute('fill', s <= 5 ? '#ff4a3d' : '#fff');
}

// ---------- showing a round ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
function popCard(k, x, y, w, i, g, from) {
  const d = document.createElement('div'); d.className = 'pop'; d.style.cssText = `left:${x}px;top:${y}px;width:${w}px`;
  d.innerHTML = `<div class="who" style="background:${COLORS[i]}">${esc(V.players[i].name)}</div>${A.card(k, g)}`; $('fx').append(d);
  if (!calm) d.animate([{ transform: `translate(calc(-50% + ${from[0] - x}px),calc(-50% + ${from[1] - y}px)) scale(.25)` }, { transform: 'translate(-50%,-50%) scale(1.08)', offset: .8 }, { transform: 'translate(-50%,-50%)' }], { duration: 300, easing: 'ease-out' });
  return d;
}
function float(p, text, col, dy = 0, small) {
  const s = spots[p], d = document.createElement('div'); d.className = 'num' + (small ? ' small' : ''); d.textContent = text; d.style.color = col;
  const w = parseFloat(stage.style.width), h = parseFloat(stage.style.height); d.style.left = Math.max(70, Math.min(w - 70, s.x + Math.cos(s.a) * 1.2 * m)) + 'px'; d.style.top = Math.max(40, Math.min(h - 40, s.y + Math.sin(s.a) * 1.2 * m)) + dy + 'px'; $('fx').append(d);
  d.animate([{ transform: 'translate(-50%,-20%) scale(.4)', opacity: 0 }, { transform: 'translate(-50%,-60%) scale(1.25)', opacity: 1, offset: .15 }, { transform: 'translate(-50%,-60%) scale(1)', offset: .8 }, { transform: 'translate(-50%,-110%)', opacity: 0 }], { duration: 1050, fill: 'both' }).onfinish = () => d.remove();
}
async function shoot(k, a, b) {
  if (calm) return wait(320);
  const r = 1.5 * m, d = document.createElement('div'); d.className = 'fly'; d.style.cssText = `width:${2 * r}px;height:${2 * r}px`; d.innerHTML = `<svg width="100%" height="100%" viewBox="32 12 136 136"><use href="#a-${k}" width="200" height="160"/></svg>`; $('fx').append(d);
  const p = (q, s, t) => `translate(${q[0] - r}px,${q[1] - r}px) scale(${s}) rotate(${t}deg)`;
  await d.animate([{ transform: p(a, .5, 0) }, { transform: p(b, 1.1, 360) }], { duration: 320, easing: 'cubic-bezier(.5,0,1,.6)' }).finished.catch(() => {}); d.remove();
}
function shake(i, hard) { const g = board.querySelector(`[data-g="${i}"]`); if (g && !calm) { const n = hard ? 9 : 4; g.animate([0, 1, -1, .7, -.5, 0].map(q => ({ transform: `translate(${q * n}px,${-q * n * .5}px)` })), { duration: 380 }); } }

async function playRound(L) {
  const id = ++showId, live = () => V && id === showId; showing = true; sel = null; $('fx').innerHTML = ''; draw();
  let st = L.pre; const paint = () => drawBoard({ gears: st.gears, hp: st.hp, keep: true }), hub = i => [spots[i].x, spots[i].y];
  paint(); await wait(450);
  let pop = null;
  for (const e of L.ev) {
    if (!live()) return;
    const w = Math.min(($('game').className === 'tall' ? 7 : 8.2) * m, 260);
    if (e.t === 'heal') {
      pop?.remove(); pop = popCard(e.k, mid.x, mid.y, w, e.p, e, tooth(spots[e.p], 0)); snd('card'); await wait(600); if (!live()) return;
      st = e; paint(); float(e.p, '+' + (+e.n), '#8dff9c'); snd('heal'); await wait(700); continue;
    }
    if (!e.nth) { pop?.remove(); pop = popCard(e.k, mid.x, mid.y, w, e.p, e, e.s > 1 && e.s < 5 && e.p !== V.me ? hub(e.p) : tooth(spots[e.p], +e.s)); snd('card'); await wait(750); if (!live()) return; }
    snd('fly'); await shoot(e.k, [mid.x, mid.y], hub(e.to)); if (!live()) return;
    if (e.trap) {
      const s = spots[e.to], tw = Math.min(7 * m, 220), q = [Math.max(tw / 2 + 4, Math.min(parseFloat(stage.style.width) - tw / 2 - 4, s.x + Math.cos(s.a) * 2 * m)), Math.max(tw * .7 + 34, Math.min(parseFloat(stage.style.height) - tw * .7, s.y + Math.sin(s.a) * 2 * m))];
      const t = popCard(e.trap, ...q, tw, e.to, null, hub(e.to)); snd('trap'); await wait(1000); if (!live()) return;
      if (e.back) { snd('fly'); await shoot(e.trap === 'mirror' ? e.k : e.trap, hub(e.to), hub(e.p)); } else await wait(320); if (!live()) return; t.remove();
    }
    st = e; paint();
    if (e.block) { float(e.to, 'Blocked ' + (+e.block), '#8cc8ff', e.hurt ? -44 : 0, true); snd('block'); }
    if (e.hurt) { float(e.to, '-' + (+e.hurt), '#ff5a4a', e.block ? 14 : 0); shake(e.to, e.hurt > 7); snd('hit'); }
    if (e.back) { float(e.p, '-' + (+e.back), '#ff5a4a'); shake(e.p, true); snd('hit'); }
    if (e.lost) float(e.p, C[e.lost].name + ' destroyed', '#d9b3ff', 0, true); else if (e.trap === 'trapdoor') float(e.p, 'Nothing to destroy', '#d9b3ff', 0, true);
    if (e.heal && !e.back) float(e.p, '+' + (+e.heal), '#8dff9c');
    await wait(e.trap ? 1000 : 780);
  }
  if (!live()) return; pop?.remove();
  for (const i of L.out) float(i, 'Out!', '#fff');
  if (L.out.length) await wait(500); if (!live()) return;
  if (V.phase !== 'over') { // every gear turns one tooth
    snd('turn'); const t0 = performance.now(), D = calm ? 1 : 750, gears = V.players.map(p => p.gear), hp = V.players.map(p => p.hp);
    await new Promise(done => { const f = t => { if (!live()) return done(); const k = Math.max(0, Math.min(1, (t - t0) / D)), q = k < 1 ? 1 - Math.pow(2, -9 * k) * Math.cos(k * 11) : 1; drawBoard({ gears, hp, off: 1 - q }); k < 1 ? requestAnimationFrame(f) : done(); }; requestAnimationFrame(f); });
  } else await wait(400);
  if (!live()) return; showing = false; draw(); if (V.phase === 'over') snd('heal');
}

// ---------- sound ----------
let ac = null, mute = store.get(localStorage, 'hc-mute') === '1';
function snd(n) {
  if (mute) return;
  try {
    ac ||= new AudioContext(); if (ac.state === 'suspended') ac.resume(); const t = ac.currentTime;
    const tone = (f, to, d, type = 'triangle', v = .16, at = 0) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); o.frequency.exponentialRampToValueAtTime(to, t + at + d); g.gain.setValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(.001, t + at + d); o.connect(g).connect(ac.destination); o.start(t + at); o.stop(t + at + d); };
    const noise = (d, f, v = .25, at = 0) => { const b = ac.createBuffer(1, ac.sampleRate * d, ac.sampleRate), q = b.getChannelData(0); for (let i = 0; i < q.length; i++) q[i] = (Math.random() * 2 - 1) * (1 - i / q.length) ** 2; const s = ac.createBufferSource(), l = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; l.type = 'lowpass'; l.frequency.value = f; g.gain.value = v; s.connect(l).connect(g).connect(ac.destination); s.start(t + at); };
    ({ place: () => { tone(320, 160, .09); noise(.05, 2500, .2); }, card: () => noise(.12, 3500, .16), fly: () => tone(220, 620, .3, 'sawtooth', .04), hit: () => { tone(160, 40, .28, 'square', .14); noise(.25, 900, .5); }, block: () => { tone(900, 700, .25, 'triangle', .14); tone(1350, 1200, .3, 'sine', .08); }, heal: () => [523, 659, 784].forEach((f, i) => tone(f, f, .22, 'sine', .12, i * .08)), trap: () => { tone(300, 90, .5, 'sawtooth', .09); tone(212, 64, .5, 'sawtooth', .09); }, turn: () => [0, .16, .3].forEach((a, i) => { noise(.09, 700 - i * 120, .5, a); tone(95, 50, .1, 'square', .1, a); }) })[n]?.();
  } catch {}
}
function sndIcon() { $('snd').innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff4e0" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z" fill="#fff4e0"/>${mute ? '<path d="M17 9l5 6M22 9l-5 6"/>' : '<path d="M17 9q2 3 0 6M20 6.500q4 5.500 0 11"/>'}</svg>`; $('snd').setAttribute('aria-pressed', !mute); }
$('snd').onclick = () => { mute = !mute; store.set(localStorage, 'hc-mute', mute ? '1' : '0'); sndIcon(); }; sndIcon();

// ---------- input ----------
const open = () => V && V.phase === 'plan' && !showing && !plan.ready && V.players[V.me].hp > 0;
function place(u, s) {
  const me = mine(), c = me.hand.find(c => c.u === u); if (!c || !fits(me, c.k, s)) return false;
  plan.acts.push({ u, s }); sel = null; autoAt = 0; snd('place'); sendPlan(); draw(); return true;
}
function tap(p, s) {
  if (!V || V.phase !== 'plan' || showing) return;
  const g = s != null && (p === V.me ? mine() : V.players[p]).gear[s];
  if (open() && sel && p === V.me && s != null) { if (!place(sel, s)) { sel = null; draw(); } return; }
  if (g) return peekCard(g, p);
  if (open() && p !== V.me && V.players[p].hp > 0) { plan.target = p; autoAt = 0; sendPlan(); draw(); }
}
function peekCard(g, p) { // tap a card on any gear to read it
  $('fx').innerHTML = ''; const d = document.createElement('div'); d.className = 'pop'; d.style.cssText = `left:${mid.x}px;top:${mid.y}px;width:${Math.min(8.4 * m, 270)}px`; d.innerHTML = g.down ? A.cardBack() : A.card(g.k, g); $('fx').append(d);
  setTimeout(() => addEventListener('pointerdown', () => d.remove(), { once: true, capture: true }), 0);
}
const hit = e => { const g = e.target.closest?.('[data-p]'); if (g) tap(+g.dataset.p, g.dataset.s == null ? null : +g.dataset.s); };
board.addEventListener('click', hit);
board.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hit(e); } });
let drag = null;
$('hand').addEventListener('pointerdown', e => { const b = e.target.closest('[data-u]'); if (b && open() && !b.classList.contains('no') && !e.button) drag = { u: +b.dataset.u, x: e.clientX, y: e.clientY, b, el: null }; });
addEventListener('pointermove', e => {
  if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.el) {
    if (Math.hypot(dx, dy) < 10) return; if (e.pointerType === 'touch' && $('game').className === 'tall' && Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
    sel = drag.u; draw(); drag.el = document.createElement('div'); drag.el.className = 'ghost'; drag.el.style.width = Math.max(90, 4 * m) + 'px'; drag.el.innerHTML = A.card(card().k); document.body.append(drag.el); $('hand').querySelector(`[data-u="${drag.u}"]`)?.classList.add('drag');
  }
  drag.el.style.transform = `translate(calc(${e.clientX}px - 50%),calc(${e.clientY}px - 60%)) rotate(${Math.max(-12, Math.min(12, e.movementX))}deg)`;
});
function drop(e) {
  const d = drag; drag = null; if (!d) return;
  if (!d.el) return; d.el.remove(); d.done = true; justDragged = Date.now();
  const g = e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-s]');
  if (!(g && +g.dataset.p === V?.me && open() && place(d.u, +g.dataset.s))) { sel = null; if (V && !showing) draw(); }
}
let justDragged = 0;
addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
$('hand').addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (!b || !open() || b.classList.contains('no') || Date.now() - justDragged < 250) return; sel = sel === +b.dataset.u ? null : +b.dataset.u; draw(); });
$('undo').onclick = () => { plan.acts.pop(); sel = null; sendPlan(); draw(); };
$('end').onclick = () => { plan.ready = !plan.ready; autoAt = plan.ready ? 0 : Date.now() + 15000; sel = null; sendPlan(); if (V.phase === 'plan') draw(); };
addEventListener('pointerdown', () => { if (autoAt) autoAt = Math.max(autoAt, Date.now() + 5000); });
setInterval(() => {
  clock(); if (!autoAt || !open() || $('dlg').open) return;
  const k = Math.ceil((autoAt - Date.now()) / 1000); if (k <= 3) $('end').textContent = `End turn (${Math.max(0, k)})`;
  if (k <= 0) { autoAt = 0; plan.ready = true; sendPlan(); draw(); }
}, 200);

function help() {
  const k = (id, t) => `<div>${A.card(id)}${t}</div>`;
  $('dlgBody').innerHTML = `<h2>How to play</h2><ol><li>Put cards on your gear. You get ${W.ENERGY} energy every turn.</li><li>End your turn. The card touching the middle gets used.</li><li>Then every gear turns one tooth, and you get ${W.HAND} new cards.</li></ol><p>Rivals can't see the bottom half of your gear, so hide big attacks there. Last one alive wins.</p><br><div class="kinds">${k('hellfire', 'Hurts the rival you aim at')}${k('wings', 'Protects you this turn')}${k('halo', 'Goes on a card to make it stronger')}${k('hound', 'Goes off if you get attacked')}</div><br><h2>All cards</h2><div class="all">${Object.keys(C).map(c => A.card(c)).join('')}</div>`;
  $('dlg').showModal(); $('dlg').scrollTop = 0;
}
$('help').onclick = help;

function leave() {
  if (net) { if (isHost) H.people.forEach(p => p.cid !== cid && net.to(p.cid, { t: 'end' })); else net.toHost({ t: 'bye' }); const n = net; setTimeout(() => n.close(), 400); }
  net = H = V = null; isHost = false; ver = heard = 0; lost = false; stopShow(); $('homeMsg').textContent = ''; $('joinLink').hidden = true; $('quick').classList.add('gold');
  history.replaceState(null, '', location.pathname + location.search); show('home');
}
$('quit').onclick = $('leave').onclick = leave;
const saveNick = () => store.set(localStorage, 'hc-nick', $('nick').value);
function join(c) {
  c = c.toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 5) { $('homeMsg').textContent = 'Game codes are 5 letters.'; return; }
  saveNick(); if (net) net.close(); isHost = false; H = null; ver = heard = 0; joinAt = Date.now(); code = c; location.hash = c; net = new Net(c, false, onHost); $('homeMsg').textContent = 'Connecting...'; setTimeout(() => net && !isHost && net.toHost({ t: 'ping', name: nick() }), 1500);
}
$('joinForm').onsubmit = e => { e.preventDefault(); join($('code').value); };
$('joinLink').onclick = () => join(location.hash.slice(1));
$('quick').onclick = () => { saveNick(); if (net) net.close(); net = null; hostNew(false); H.opts.time = 0; hostStart(); };
$('make').onclick = () => { saveNick(); if (net) net.close(); hostNew(true); hostPush(); };
$('start').onclick = hostStart;
$('copy').onclick = async () => { const u = location.origin + location.pathname + '#' + code; try { await navigator.clipboard.writeText(u); $('copy').textContent = 'Copied!'; } catch { $('lobbyMsg').textContent = u; } setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500); };
for (const [id, k] of OPTS) $(id).onchange = e => { H.opts[k] = k === 'seats' ? Math.max(+e.target.value, H.people.length) : +e.target.value; hostPush(); };
addEventListener('beforeunload', e => { if (net && isHost && H.people.length > 1) e.preventDefault(); });
addEventListener('pagehide', () => { if (net && !isHost) net.toHost({ t: 'bye' }); });
new ResizeObserver(() => { if (V && !showing) draw(); }).observe($('game'));

// Heaven on top, Hell at the bottom
$('scene').innerHTML = `<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><linearGradient id="sky" x2="0" y2="1"><stop offset="0" stop-color="#6cc0f5"/><stop offset=".26" stop-color="#cfeaff"/><stop offset=".42" stop-color="#ffe0a0"/><stop offset=".58" stop-color="#ff8a3c"/><stop offset=".78" stop-color="#b3222a"/><stop offset="1" stop-color="#3d0a18"/></linearGradient><rect width="1600" height="1000" fill="url(#sky)"/><g fill="#fff" opacity=".28">${Array.from({ length: 9 }, (_, i) => `<path d="M800-60L${i * 200 - 60} 620H${i * 200 + 50}Z"/>`).join('')}</g>${[[130, 120, 2.6], [420, 60, 1.8], [1210, 70, 2.1], [1490, 170, 2.7], [640, 180, 1.3], [980, 190, 1.4], [260, 300, 1.7], [1370, 330, 1.6]].map(([x, y, s]) => A.cloud(x, y, s, '#fff', '#cfe0f4')).join('')}<path d="M0 1000V610L70 560L130 640L210 590L270 720L360 690L430 800L560 780L700 860L900 850L1040 790L1170 800L1230 700L1330 720L1400 600L1480 640L1550 550L1600 600V1000Z" fill="#6b1420"/><path d="M0 1000V730L90 700L170 800L300 780L420 880L640 900L980 905L1180 870L1290 790L1420 810L1500 700L1600 730V1000Z" fill="#33091a"/>${[60, 200, 350, 520, 690, 860, 1030, 1200, 1370, 1520].map((x, i) => A.flame(x, 960 - (i % 3) * 22, 1.5 + (i % 2) * .7, .9)).join('')}</svg>`;
$('fan').innerHTML = ['bomb', 'wings', 'halo', 'hound'].map((k, i) => A.card(k).replace('class="cardsvg"', `class="cardsvg" style="transform:translateX(-50%) rotate(${(i - 1.5) * 11}deg)"`)).join('');
$('nick').value = store.get(localStorage, 'hc-nick') || '';
if (/^#[A-Z]{5}$/i.test(location.hash)) { $('joinLink').hidden = false; $('joinLink').textContent = 'Join game ' + location.hash.slice(1).toUpperCase(); $('quick').classList.remove('gold'); }
}
