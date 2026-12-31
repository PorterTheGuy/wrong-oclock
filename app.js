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
const OPTS = [['oSeats', 'seats'], ['oTime', 'time'], ['oLives', 'lives']];
$('defs').innerHTML = A.defs;

// ---------- online ----------
class Net {
  constructor(code, host, onMsg) {
    this.base = 'holycog-2/' + code + '/'; this.seen = new Set(); this.links = [];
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
  H = { G: null, ver: Date.now(), opts: { ...W.DEFAULTS }, people: [{ cid, name: nick(), seen: Infinity }], plans: {}, ready: {}, bots: {}, shown: 0, until: 0 };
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
  if (H.G.phase !== 'shop' || m.round !== H.G.round || !m.plan || (H.plans[i] && m.plan.n <= H.plans[i].n)) return;
  H.plans[i] = { n: +m.plan.n || 0, acts: Array.isArray(m.plan.acts) ? m.plan.acts : [] }; H.ready[i] = !!m.plan.ready; hostPush();
}
function hostStart() {
  const seats = H.people.map(p => ({ name: p.name, cid: p.cid }));
  while (seats.length < H.opts.seats) seats.push({ name: W.BOTS[seats.length], bot: true });
  H.G = W.newGame(seats, H.opts); hostRound();
}
function hostRound() {
  const G = H.G, t = Date.now(); H.plans = {}; H.ready = {}; H.shown = 0; H.started = t; H.until = H.opts.time ? t + (H.opts.time + (G.round === 1 ? 45 : 0)) * 1000 : 0;
  H.bots = Object.fromEntries(G.players.map((p, i) => [i, p.lives > 0 ? W.bot(p, G.round) : []])); hostPush();
}
// Bots shop one move at a time, so everyone can watch them do it.
const botStep = i => Math.max(0, Math.floor((Date.now() - H.started + 300 - i * 450) / 1350));
const actsOf = (i, all) => { const p = H.G.players[i]; return p.bot || (p.away && !H.plans[i]) ? (all ? H.bots[i] : H.bots[i].slice(0, botStep(i))) : H.plans[i]?.acts || []; };
function hostTick() {
  if (!H || !H.G) return;
  const G = H.G, t = Date.now();
  if (G.phase === 'shop') {
    let wait = false;
    G.players.forEach((p, i) => {
      if (!p.cid) return;
      const who = H.people.find(q => q.cid === p.cid), away = !who || t - who.seen > 12000;
      if (away !== !!p.away) { p.away = away; hostPush(); }
      if (!away && p.lives > 0 && !H.ready[i]) wait = true;
    });
    const n = G.players.reduce((q, p, i) => q + (p.bot || p.away ? Math.min(botStep(i), H.bots[i].length) : 0), 0); if (n > H.shown) { H.shown = n; hostPush(); }
    if (!wait || (H.until && t > H.until + 500)) { W.fight(G, G.players.map((p, i) => actsOf(i, true))); H.until = t + W.fightMs(G); hostPush(); }
  } else if (G.phase === 'fight' && t > H.until) { if (G.final) { G.phase = 'over'; hostPush(); } else { W.startRound(G); hostRound(); } }
}
function hostView(p, live) {
  const m = { t: 'view', ver: H.ver, code, opts: H.opts };
  if (!H.G) return { ...m, lobby: H.people.map(q => q.name), you: H.people.indexOf(p) };
  const G = H.G, v = W.view(G, seatOf(p.cid), live || liveGears());
  v.left = G.phase === 'shop' && H.until ? Math.max(0, H.until - Date.now()) : null;
  v.ready = G.players.map((q, j) => !!(q.bot || q.away || q.lives <= 0 || H.ready[j]));
  return { ...m, v };
}
const liveGears = () => (H.G.phase === 'shop' ? H.G.players.map((p, i) => W.applyShop(p, actsOf(i), H.G.round).gear) : null);
function hostSend(p, live) { if (p.cid === cid) onHost(JSON.parse(JSON.stringify(hostView(p, live)))); else if (net) net.to(p.cid, hostView(p, live)); }
function hostPush() { H.ver++; const live = H.G && liveGears(); H.people.forEach(p => hostSend(p, live)); }
// A worker keeps the host's clock running when their tab is in the background.
try { const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),200)']))); w.onmessage = hostTick; } catch { setInterval(hostTick, 200); }

// ---------- player ----------
let V = null, ver = 0, plan = blank(), sel = null, showing = false, showId = 0, shown = 0, deadline = 0, heard = 0, joinAt = 0, lost = false, look = null;
function blank() { return { n: 0, acts: [], ready: false }; }
const nick = () => cleanName($('nick').value || 'You');
function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }
function sendPlan() { plan.n++; const m = { t: 'plan', round: V.round, plan }; if (isHost) takePlan(seatOf(cid), m); else if (net) net.toHost({ ...m, name: nick() }); }
setInterval(() => {
  if (!net || isHost) return;
  net.toHost({ t: 'ping', name: nick(), round: V?.round, plan: V?.phase === 'shop' && plan.n ? plan : undefined });
  const l = !!heard && Date.now() - heard > 9000; if (l !== lost) { lost = l; if (V && !showing) draw(); }
  if (!$('home').hidden) $('homeMsg').textContent = !net.up ? 'Connecting...' : Date.now() - joinAt > 8000 ? "Can't find that game. Check the code." : 'Looking for the game...';
}, 2500);

function onHost(m) {
  if (m.t === 'full' || m.t === 'end') { leave(); $('homeMsg').textContent = m.t === 'full' ? 'That game is full.' : 'The host closed the game.'; return; }
  if (m.t !== 'view') return;
  heard = Date.now(); if (m.ver < ver) return; const wasLost = lost; lost = false; ver = m.ver;
  if (m.lobby) { V = null; stopShow(); drawLobby(m); show('lobby'); return; }
  const old = V; V = m.v; show('game');
  if (!old || V.round < old.round) stopShow();
  deadline = V.left != null ? Date.now() + V.left : 0;
  const fresh = !old || old.round !== V.round; if (fresh) { plan = blank(); sel = null; look = V.next; }
  if (V.phase === 'fight' && shown !== V.round) { shown = V.round; if (old && !document.hidden) return void playFight(V.fight).catch(e => { console.error(e); showing = false; if (V) draw(true); }); }
  if (showing) return;
  if (fresh || wasLost || V.phase !== 'shop') { draw(fresh); if (V.phase === 'shop') snd('card'); }
  else { drawRivals(); hint(); showMoves(old); }
  if (!old && !store.get(localStorage, 'hc-help2')) { store.set(localStorage, 'hc-help2', 1); help(); }
}
function stopShow() { showing = false; showId++; shown = 0; $('fight').hidden = true; $('game').classList.remove('fighting'); $('fx').innerHTML = ''; }

function drawLobby(m) {
  $('lobbyCode').textContent = m.code;
  $('seats').innerHTML = Array.from({ length: Math.max(m.opts.seats, m.lobby.length) }, (_, i) => `<li class="${m.lobby[i] ? '' : 'bot'}"><svg viewBox="0 0 100 100"><use href="#f-${i}"/></svg>${m.lobby[i] ? esc(m.lobby[i]) + (i === m.you ? ' (you)' : '') : W.BOTS[i] + ' (bot)'}</li>`).join('');
  for (const [id, k] of OPTS) { $(id).value = String(+m.opts[k]); $(id).disabled = !isHost; }
  $('start').hidden = !isHost; $('lobbyMsg').textContent = isHost ? '' : 'Waiting for the host to start.';
}

// ---------- shop layout ----------
// The board is measured in m: a gear is about 9m across, with a card on each tooth.
const board = $('board'), stage = $('stage'), RAD = Math.PI / 180, GEAR = { n: 6, root: 2.6, out: 3.95, base: 22, tip: 13, hole: 1.75 }, MID = { n: 8, root: 3.65, out: 4.95, base: 11.5, tip: 6.5, hole: 2.75 };
let m = 50, size = '', sw = 0, sh = 0;
function layout() {
  const w = $('game').clientWidth, h = $('game').clientHeight, key = w + 'x' + h; if (key === size) return; size = key;
  const wide = w / h > 1.12, st = $('game').style; $('game').classList.toggle('wide', wide); $('game').classList.toggle('tall', !wide);
  if (wide) {
    sw = Math.round(Math.min(w * .46, h * .82)); const tk = Math.min((sw - 40) / 6.9, h * .1), rh = tk + 76, pw = w - sw; sh = h - rh;
    let best = [0, 3]; for (const c of [2, 3]) { const cw = Math.min(290, (pw - 24 - 10 * (c - 1)) / c, (h - 78) / Math.ceil(6 / c) / 1.36); if (cw > best[0]) best = [cw, c]; }
    st.setProperty('--tk', tk + 'px'); st.setProperty('--cols', best[1]); st.setProperty('--rows', Math.ceil(6 / best[1])); st.setProperty('--cw', best[0] + 'px'); st.setProperty('--ch', best[0] * 1.36 + 'px');
    $('panel').style.width = pw + 'px'; $('rivals').style.width = sw + 'px'; $('rivals').style.height = rh + 'px'; stage.style.top = rh + 'px';
  } else {
    sw = w; const tk = Math.min((w - 32) / 6.9, 84, h * .082), rh = tk + 76, ch = Math.min(340, w * .45, Math.max(145, h * .25)); sh = h - rh - ch - 111;
    st.setProperty('--tk', tk + 'px'); st.setProperty('--ch', ch + 'px'); st.setProperty('--cw', ch / 1.36 + 'px');
    $('panel').style.width = ''; $('rivals').style.width = '100%'; $('rivals').style.height = rh + 'px'; stage.style.top = rh + 'px';
  }
  stage.style.width = sw + 'px'; stage.style.height = sh + 'px'; board.setAttribute('viewBox', `0 0 ${sw} ${sh}`); m = Math.min(sw / 9.1, sh / 9.1);
}
const tooth = i => { const a = (-90 - i * 60) * RAD; return [sw / 2 + Math.cos(a) * 3.05 * m, sh / 2 + Math.sin(a) * 3.05 * m]; };
const face = (i, x, y, r, id) => `<clipPath id="${id}"><circle cx="${x}" cy="${y}" r="${r}"/></clipPath><circle cx="${x}" cy="${y}" r="${r * 1.07}" fill="${COLORS[i]}" stroke="#0c0610" stroke-width="2"/><g clip-path="url(#${id})"><use href="#f-${i}" x="${x - r}" y="${y - r * 1.12}" width="${2 * r}" height="${2 * r}"/></g>`;

// ---------- shop ----------
const mine = () => (V.phase === 'shop' ? W.applyShop(V.players[V.me], plan.acts, V.round) : { ...V.players[V.me], shop: [], gold: 0 });
const open = () => V && V.phase === 'shop' && !showing && !plan.ready && V.players[V.me].lives > 0;
const kindOf = me => sel && (sel.t === 'shop' ? me.shop[sel.i] : null);
function fits(me, s) { // can the selected thing go on this tooth?
  if (!sel) return false; if (sel.t === 'gear') return s !== sel.s;
  const k = kindOf(me); return !!k && (C[k].type === 'upgrade' ? !!me.gear[s] : !me.gear[s]);
}
function drawBoard(me = mine()) {
  const cx = sw / 2, cy = sh / 2, my = V.me, can = open(); let out = `<path d="${A.gear(cx, cy, m, { ...GEAR, a: -Math.PI / 2 })}" fill="#17101c" stroke="${COLORS[my]}" stroke-width="4" fill-rule="evenodd"/>${face(my, cx, cy, 1.62 * m, 'hubme')}${A.hpBadge(cx, cy + 1.3 * m, m * .023, Math.max(0, +me.lives))}`;
  me.gear.forEach((u, i) => {
    const [x, y] = tooth(i), r = 1.16 * m, ok = can && fits(me, i), on = sel?.t === 'gear' && sel.s === i;
    out += `<g data-s="${i}" ${can ? 'tabindex="0" role="button"' : ''} aria-label="Tooth ${i + 1}, ${u ? `${C[u.k].name}, ${+u.atk} attack, ${+u.hp} health` : 'empty'}">`;
    if (u) out += `<g class="tk" style="transform-box:fill-box;transform-origin:center"><svg x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" viewBox="0 0 100 100" overflow="visible">${A.token(u, i + 1)}</svg></g>`;
    else out += `<rect class="fr" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${r * .3}" fill="#ffffff14" stroke="#ffffff66" stroke-width="2.5" stroke-dasharray="7 6"/><text class="lbl" x="${x}" y="${y + r * .3}" font-size="${r * .9}" fill="#ffffffb0">${i + 1}</text>`;
    if (ok || on) out += `<rect class="${on ? '' : 'glow'}" pointer-events="none" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" rx="${r * .3}" fill="none" stroke="${on ? '#fff' : '#8dff9c'}" stroke-width="${Math.max(5, r * .13)}"/>`;
    out += '</g>';
  });
  board.innerHTML = out;
  $('fx').innerHTML = ''; if (sel?.t === 'gear' && me.gear[sel.s]) showCard(me.gear[sel.s]);
}
function showCard(u) { $('fx').innerHTML = `<div class="pop" style="left:50%;top:50%;width:${Math.min(3.5 * m, 250)}px">${A.card(u.k, u)}</div>`; }

function drawRivals() {
  layout(); const rivals = V.players.map((_, i) => i).filter(i => i !== V.me);
  if (look == null || look === V.me || (V.players[look].lives <= 0 && V.phase === 'shop')) look = V.next ?? rivals.find(i => V.players[i].lives > 0) ?? rivals[0];
  $('rivals').innerHTML = `<div id="chips">${rivals.map(i => { const p = V.players[i], dead = p.lives <= 0; return `<button data-r="${i}" style="--c:${COLORS[i]}" class="${i === look ? 'on' : ''} ${i === V.next ? 'next' : ''} ${dead ? 'out' : ''}" aria-label="${esc(p.name)}, ${+p.lives} lives"><svg class="f" viewBox="0 0 100 100"><use href="#f-${i}"/></svg><span>${esc(p.name)}${p.away ? ' (away)' : V.ready?.[i] && !p.bot && !dead ? ' ✓' : ''}</span><svg class="h" viewBox="-32 -32 64 64">${A.hpBadge(0, 0, 1, +p.lives)}</svg>${i === V.next ? '<em>Next</em>' : ''}</button>`; }).join('')}</div>
<div id="row">${V.players[look].gear.map((u, s) => `<div data-c="${s}">${u ? `<svg viewBox="0 0 100 100">${A.token(u, s + 1)}</svg>` : '<div class="hole" style="width:100%;height:100%"></div>'}</div>`).join('')}</div>`;
}
$('rivals').addEventListener('click', e => {
  const r = e.target.closest('[data-r]'), c = e.target.closest('[data-c]');
  if (r) { look = +r.dataset.r; drawRivals(); } else if (c && V.players[look].gear[+c.dataset.c]) { sel = null; draw(); showCard(V.players[look].gear[+c.dataset.c]); }
});
// Show what each rival just did: the card pops up, then lands on their gear.
function showMoves(old) {
  V.players.forEach((p, i) => {
    if (i === V.me) return; const was = old.players[i].gear, had = new Map(was.filter(Boolean).map(u => [u.u, u]));
    p.gear.forEach((u, s) => {
      if (!u) return; const o = had.get(u.u), k = !o ? u.k : u.ups.length > o.ups.length ? u.ups[u.ups.length - 1] : null; if (!k) return;
      const cell = $('rivals').querySelector(i === look ? `[data-c="${s}"]` : `[data-r="${i}"]`); if (!cell || calm) return; const small = $('game').classList.contains('tall'); if (small && i !== look) { cell.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 300 }); return; }
      const b = cell.getBoundingClientRect(), w = i === look ? Math.max(small ? 92 : 120, b.width * 1.9) : 84, x = Math.max(w / 2 + 4, Math.min(innerWidth - w / 2 - 4, b.left + b.width / 2)), y = b.bottom + w * .75, d = document.createElement('div');
      d.className = 'ghost'; d.style.width = w + 'px'; d.innerHTML = A.card(k); document.body.append(d); if (i === look) snd('place');
      const at = (px, py, z, r) => `translate(${px - w / 2}px,${py - w * .68}px) scale(${z}) rotate(${r}deg)`;
      d.animate([{ transform: at(x, y + 40, .3, -20), opacity: 0 }, { transform: at(x, y, 1.05, 4), opacity: 1, offset: .16 }, { transform: at(x, y, 1, 0), opacity: 1, offset: .72 }, { transform: at(b.left + b.width / 2, b.top + b.height / 2, .25, 0), opacity: .7 }], { duration: 1150, easing: 'ease-out' }).onfinish = () => { d.remove(); $('rivals').querySelector(i === look ? `[data-c="${s}"]` : `[data-r="${i}"]`)?.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 220 }); };
    });
  });
}

function draw(deal) {
  if (!V) return; layout();
  if (V.phase === 'over') return gameOver();
  $('fight').hidden = true; $('game').classList.remove('fighting');
  const me = mine(), can = open(), k = kindOf(me); if (sel?.t === 'shop' && !k) sel = null; if (sel?.t === 'gear' && !me.gear[sel.s]) sel = null;
  drawRivals(); drawBoard(me);
  const x = $('hand').scrollLeft;
  $('hand').innerHTML = Array.from({ length: W.SHOP }, (_, i) => { const k = me.shop[i], D = k && C[k]; return k ? `<button data-i="${i}" class="${sel?.t === 'shop' && sel.i === i ? 'sel' : ''} ${!can || D.cost > me.gold ? 'no' : ''} ${drag?.el && drag.t === 'shop' && drag.i === i ? 'drag' : ''}" aria-label="${D.name}, ${A.KIND[D.type].name}, costs ${D.cost} gold. ${D.atk != null ? `${D.atk} attack, ${D.hp} health. ` : ''}${D.text.join(' ').replace(/\{n\}/g, D.n)}">${A.card(k)}</button>` : '<div class="gone"></div>'; }).join('');
  $('hand').scrollLeft = x; $('hand').classList.remove('deal'); if (deal && !calm) { void $('hand').offsetWidth; $('hand').classList.add('deal'); }
  const selling = sel?.t === 'gear' && can; $('orb').textContent = +me.gold; $('orb').setAttribute('aria-label', me.gold + ' gold');
  $('roll').innerHTML = selling ? `Sell <i class="coin">${W.SELL}</i>` : `New cards <i class="coin">${W.ROLL}</i>`; $('roll').disabled = !can || (!selling && me.gold < W.ROLL);
  $('end').disabled = V.phase !== 'shop' || V.players[V.me].lives <= 0; $('end').textContent = plan.ready ? 'Wait!' : 'Fight!'; $('end').className = 'gold' + (can && me.gear.some(Boolean) && !me.shop.some(k => k && C[k].cost <= me.gold) ? ' ready' : '');
  hint(me);
}
function hint(me = mine()) {
  const can = open(), k = kindOf(me), full = me.gear.every(Boolean), any = me.gear.some(Boolean); let t;
  if (lost) t = 'Lost the host. Trying to reconnect...';
  else if (V.phase !== 'shop') t = 'A fight is on. You join next round.';
  else if (V.players[V.me].lives <= 0) t = "You're out! Watch the chaos.";
  else if (!can) t = 'Waiting for ' + (V.players.filter((_, i) => !V.ready[i] && i !== V.me).map(p => p.name).join(', ') || 'the gears') + '...';
  else if (k) t = C[k].type === 'upgrade' ? (any ? 'Put it on one of your cards.' : 'Buy a card to put it on first.') : full ? 'Your gear is full. Sell a card first.' : 'Put it on your gear. 1 fights first.';
  else if (sel) t = 'Tap a tooth to move it, or sell it.';
  else if (!any) t = 'Buy cards for your gear.';
  else t = me.shop.some(k => k && C[k].cost <= me.gold) ? 'Buy more, or press Fight.' : 'Press Fight when you are ready.';
  $('hint').textContent = t;
}
setInterval(() => { const t = $('time'); if (!V || V.phase !== 'shop' || !deadline || showing) { t.textContent = ''; return; } const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)); if (s <= 5 && s && t.textContent !== s + '') snd('tick'); t.textContent = s; t.classList.toggle('low', s <= 5); }, 200);

// ---------- the fight ----------
const wait = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
let F = null; // side 0 or 1 is the gear in the log. F.v[side] is where it stands: 0 = your place (left or bottom), 1 = across from you.
function fightLayout() {
  if (!F) return; const w = $('game').clientWidth, h = $('game').clientHeight, wide = w > h, f = F.m = wide ? Math.min(w / 24.8, (h - 16) / 9.8) : Math.min((h - 16) / 24.8, w / 9.3);
  F.wide = wide; F.c = [w / 2, h / 2 + (wide ? Math.max(0, Math.min(h * .05, h / 2 - 4.7 * f)) : 0)]; F.r = 1.16 * f;
  F.P = F.v.map(v => { const t = (wide ? (v ? 0 : 180) : v ? -90 : 90) * RAD; return { x: F.c[0] + Math.cos(t) * 7.7 * f, y: F.c[1] + Math.sin(t) * 7.7 * f, a: t + Math.PI, d: [Math.cos(t), Math.sin(t)] }; });
  $('ring').setAttribute('viewBox', `0 0 ${w} ${h}`);
  $('ring').innerHTML = `<path id="gm" d="${A.gear(0, 0, f, { ...MID, a: 22.5 * RAD })}" fill="#17101c" stroke="#ffe9c4" stroke-width="4" fill-rule="evenodd"/>` + F.P.map((p, s) => `<g id="gs${s}"><path id="g${s}" d="${A.gear(0, 0, f, { ...GEAR, a: p.a })}" fill="#17101c" stroke="${COLORS[F.who[s]]}" stroke-width="4" fill-rule="evenodd"/>${face(F.who[s], 0, 0, 1.62 * f, 'fh' + s)}<g id="fl${s}">${A.hpBadge(0, 1.3 * f, f * .024, F.lives[s])}</g></g>`).join('');
  for (const s of [0, 1]) for (const u of F.el[s]) if (u) u.style.width = u.style.height = 2 * F.r + 'px';
  place();
}
function place(slide = 0) {
  const t = (id, x, y, r) => $(id).setAttribute('transform', `translate(${x} ${y})${r != null ? ` rotate(${r})` : ''}`); t('gm', ...F.c, F.spin);
  for (const s of [0, 1]) {
    const p = F.P[s], ox = p.d[0] * slide * 9 * F.m, oy = p.d[1] * slide * 9 * F.m; t('gs' + s, p.x + ox, p.y + oy); $('g' + s).setAttribute('transform', `rotate(${(F.rot[s] - F.rot0[s]) * 60})`);
    F.el[s].forEach((e, i) => { if (!e) return; const [x, y] = spot(s, i); e.style.transform = `translate(${x + ox - F.r}px,${y + oy - F.r}px)`; e.classList.toggle('front', ((i - F.rot[s]) % 6 + 6) % 6 < .01); });
  }
}
const spot = (s, i) => { const p = F.P[s], a = p.a - (i - F.rot[s]) * 60 * RAD; return [p.x + Math.cos(a) * 3.05 * F.m, p.y + Math.sin(a) * 3.05 * F.m]; };
const ringSpot = s => [F.c[0] + F.P[s].d[0] * 1.3 * F.m, F.c[1] + F.P[s].d[1] * 1.3 * F.m];
const where = (s, i) => (F.in && F.in[s] === i ? ringSpot(s) : spot(s, i));
function addUnit(s, i, u) {
  const e = document.createElement('div'); e.className = 'unit'; e.style.width = e.style.height = 2 * F.r + 'px'; e.innerHTML = `<div class="in"><div class="sp"><svg viewBox="0 0 100 100">${A.token(u)}</svg></div></div>`; $('units').append(e); F.el[s][i] = e; F.S[s][i] = u; return e;
}
const paint = (s, i) => { const e = F.el[s][i]; if (e) e.querySelector('svg').innerHTML = A.token(F.S[s][i]); };
function num(x, y, text, col, small, ms = 950) {
  const d = document.createElement('div'); d.className = 'num' + (small ? ' small' : ''); d.textContent = text; d.style.cssText = `color:${col};left:${Math.max(60, Math.min($('game').clientWidth - 60, x))}px;top:${Math.max(40, y)}px`; $('ffx').append(d);
  d.animate([{ transform: 'translate(-50%,-10%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-70%) scale(1.35)', opacity: 1, offset: .14 }, { transform: 'translate(-50%,-70%) scale(1)', opacity: 1, offset: .7 }, { transform: 'translate(-50%,-150%)', opacity: 0 }], { duration: ms, fill: 'both' }).onfinish = () => d.remove();
}
function burst(x, y, z, col = '#ffe76b') {
  if (calm) return; const n = 11, r = i => (i % 2 ? 20 : 50) + (i * 37 % 11), pts = Array.from({ length: n * 2 }, (_, i) => [Math.cos(i * Math.PI / n) * r(i), Math.sin(i * Math.PI / n) * r(i)].map(q => q.toFixed(0))).join(' ');
  const d = document.createElement('div'); d.className = 'burst'; d.style.cssText = `left:${x}px;top:${y}px;width:${z}px;height:${z}px`; d.innerHTML = `<svg viewBox="-60 -60 120 120" width="100%" height="100%" overflow="visible"><polygon points="${pts}" fill="${col}" stroke="#1a0d14" stroke-width="5" stroke-linejoin="round"/><polygon points="${pts}" fill="#fff" transform="scale(.55) rotate(12)"/></svg>`; $('ffx').append(d);
  d.animate([{ transform: 'translate(-50%,-50%) scale(.2)' }, { transform: 'translate(-50%,-50%) scale(1.15) rotate(12deg)', offset: .4 }, { transform: 'translate(-50%,-50%) scale(1.3) rotate(18deg)', opacity: 0 }], { duration: 330, fill: 'both' }).onfinish = () => d.remove();
}
function shake(n) { if (!calm) $('fight').animate([0, 1, -1, .7, -.6, .3, 0].map((q, i) => ({ transform: `translate(${q * n}px,${(i % 2 ? -q : q) * n * .6}px)` })), { duration: 340 }); }
function apply(hits) {
  let top = 0, blocked = false, healed = false;
  for (const h of hits) {
    const u = F.S[h.s][h.i]; if (!u) continue; u.hp = h.hp; paint(h.s, h.i); const [x, y] = where(h.s, h.i);
    if (h.b) { num(x, y, h.b === 'block' ? 'Blocked!' : C.mirror.say, h.b === 'block' ? '#8cc8ff' : '#d9b3ff', true); blocked = true; }
    else if (h.h) { num(x, y, '+' + (+h.h), '#8dff9c'); healed = true; }
    else { num(x, y, '-' + (+h.n), '#ff5a4a'); top = Math.max(top, h.n); if (!calm) F.el[h.s][h.i]?.querySelector('.sp').animate([{ filter: 'brightness(3) saturate(0)' }, { filter: 'none' }], { duration: 200 }); }
  }
  if (top) { shake(Math.min(20, 4 + top)); snd('hit'); } else if (blocked) snd('block'); if (healed) snd('heal');
}
const STEP = {
  async clash(e, ms) { // both front cards jump into the ring and smash into each other
    F.in = e.f; const end = [0, 1].map(s => e.hits.filter(h => h.s === s && h.i === e.f[s]).reduce((_, h) => h.hp, F.S[s][e.f[s]].hp));
    for (const s of [0, 1]) {
      const i = e.f[s], el = F.el[s][i], a = spot(s, i), r = ringSpot(s), d = F.P[s].d, q = F.m, g = (k, z, t = 0, up = 0) => `translate(${r[0] - a[0] + d[0] * k * q}px,${r[1] - a[1] + d[1] * k * q - up * q}px) scale(${z}) rotate(${t}deg)`, w = F.v[s] ? 1 : -1;
      if (calm) continue; el.style.zIndex = 4;
      const an = el.querySelector('.in').animate([{ transform: 'none', easing: 'ease-out' }, { transform: g(0, 1.2, 0, .5), offset: .15 }, { transform: g(.75, 1.12, 12 * w), offset: .33, easing: 'cubic-bezier(.7,0,1,.6)' }, { transform: g(-.55, 1.28, -10 * w), offset: .44, easing: 'ease-out' }, { transform: g(.3, 1.1, 6 * w), offset: .6 }, ...(end[s] > 0 ? [{ transform: g(0, 1.05), offset: .72 }, { transform: 'none' }] : [{ transform: g(.4, 1, 14 * w), offset: .75 }, { transform: g(.4, 1, 14 * w) }])], { duration: ms, fill: 'forwards' });
      if (end[s] > 0) an.onfinish = () => { an.cancel(); el.style.zIndex = ''; };
    }
    snd('fly'); await wait(ms * .43); burst(...F.c, 5 * F.m); apply(e.hits); await wait(ms * .5);
    F.in = [0, 1].map(s => (end[s] > 0 ? -1 : e.f[s]));
  },
  async use(e, ms) { // an ability: its card flips up in the ring, then hits its targets
    const [x, y] = where(e.s, e.i), w = Math.max(3.6 * F.m, 120), d = document.createElement('div'), D = C[e.k]; d.className = 'pop'; d.style.cssText = `left:${F.c[0]}px;top:${F.c[1]}px;width:${w}px`; d.innerHTML = A.card(e.k); $('ffx').append(d);
    const sh = document.createElement('div'); sh.className = 'shout'; sh.textContent = D.say; sh.style.cssText = `left:${F.c[0]}px;top:${F.c[1] - w * .86}px;color:${COLORS[F.who[e.s]]}`; $('ffx').append(sh);
    if (!calm) { d.animate([{ transform: `translate(calc(-50% + ${x - F.c[0]}px),calc(-50% + ${y - F.c[1]}px)) scale(.3)` }, { transform: 'translate(-50%,-50%) scale(1.12)', offset: .7 }, { transform: 'translate(-50%,-50%)' }], { duration: 220, easing: 'ease-out' }); sh.animate([{ transform: 'translate(-50%,-50%) scale(0) rotate(12deg)' }, { transform: 'translate(-50%,-50%) scale(1.2) rotate(-7deg)', offset: .7 }, { transform: 'translate(-50%,-50%) rotate(-5deg)' }], { duration: 260 }); F.el[e.s][e.i]?.querySelector('.sp').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 300 }); }
    const heal = e.hits.every(h => h.h); snd(e.k === 'bomb' ? 'trap' : D.type === 'trap' ? 'trap' : 'card'); await wait(ms * .46);
    const r = .95 * F.m, fly = ms * .18; if (!calm) for (const h of e.hits) { if (h.b && e.hits.length > 1 && h.s === e.s) continue; const [tx, ty] = where(h.s, h.i), p = document.createElement('div'); p.className = 'fly'; p.style.cssText = `width:${2 * r}px;height:${2 * r}px`; p.innerHTML = `<svg viewBox="32 12 136 136"><use href="#a-${e.k}" width="200" height="160"/></svg>`; $('ffx').append(p); p.animate([{ transform: `translate(${F.c[0] - r}px,${F.c[1] - r}px) scale(.4)` }, { transform: `translate(${tx - r}px,${ty - r}px) scale(1) rotate(300deg)` }], { duration: fly, easing: 'ease-in' }).onfinish = () => { p.remove(); if (!heal) burst(tx, ty, 2.6 * F.m, D.type === 'trap' ? '#c79bff' : '#ff9a3c'); }; }
    snd('fly'); await wait(fly); if (e.k === 'bomb') { snd('boom'); burst(...F.c, 16 * F.m, '#ff7a2a'); if (F.S[e.s][e.i]) { F.S[e.s][e.i].hp = 0; paint(e.s, e.i); } } apply(e.hits); if (e.k === 'bomb') shake(26);
    await wait(ms * .32); d.remove(); sh.remove();
  },
  async die(e, ms) {
    snd('die');
    for (const { s, i } of e.l) { const el = F.el[s][i]; if (!el) continue; const w = F.v[s] ? 1 : -1; F.el[s][i] = F.S[s][i] = null; el.style.zIndex = 5; if (calm) { el.remove(); continue; } el.querySelector('.sp').animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${w * 1.5 * F.m}px,${-2.6 * F.m}px) rotate(${w * 200}deg) scale(1.1)`, opacity: 1, offset: .45 }, { transform: `translate(${w * 3 * F.m}px,${1.5 * F.m}px) rotate(${w * 520}deg) scale(.3)`, opacity: 0 }], { duration: 620, fill: 'forwards' }).onfinish = () => el.remove(); }
    F.in = null; await wait(ms * .95);
  },
  async spawn(e, ms) { const el = addUnit(e.s, e.i, { ...e.u }), [x, y] = spot(e.s, e.i); place(); snd('trap'); num(x, y, C.coffin.say, '#d9b3ff', true); if (!calm) el.querySelector('.in').animate([{ transform: 'scale(0) rotate(-40deg)' }, { transform: 'scale(1.35)', offset: .6 }, { transform: 'none' }], { duration: ms * .7 }); await wait(ms * .95); },
  async turn(e, ms) {
    snd('turn'); const from = F.rot.slice(), sp = F.spin, id = showId, t0 = performance.now(), to = from.map((r, s) => r + e.d[s]), max = Math.max(...e.d);
    if (!calm) await new Promise(done => { const f = t => { if (id !== showId || !F) return done(); const k = Math.max(0, Math.min(1, (t - t0) / (ms * .92))), q = k < 1 ? 1 - Math.pow(2, -8 * k) * Math.cos(k * 9) : 1; F.rot = from.map((r, s) => r + e.d[s] * q); F.spin = sp - 45 * max * q; place(); k < 1 ? requestAnimationFrame(f) : done(); }; requestAnimationFrame(f); });
    if (id !== showId) return; F.rot = to; F.spin = sp - 45 * max; place();
  }
};
async function playFight(f) {
  const id = ++showId, live = () => V && F && id === showId, T = W.timing(f), t0 = performance.now(), until = t => wait(t0 + t - performance.now()); showing = true; sel = null; if (drag) { drag.el?.remove(); drag = null; $('panel').classList.remove('selling'); }
  const mineAt = f.a === V.me ? 0 : f.b === V.me && !f.ghost ? 1 : 0, who = [f.a, f.b], round = V.round, results = V.results, before = V.before || V.players.map(p => p.lives), names = who.map((p, s) => V.players[p].name + (s && f.ghost ? "'s copy" : ''));
  $('fight').hidden = false; $('game').classList.add('fighting'); $('units').innerHTML = $('ffx').innerHTML = ''; layout();
  F = { v: mineAt ? [1, 0] : [0, 1], who, lives: who.map(p => before[p]), rot: f.first.slice(), rot0: f.first.slice(), spin: 0, S: [[], []], el: [[], []], in: null }; fightLayout();
  f.teams.forEach((g, s) => g.forEach((u, i) => { if (u) addUnit(s, i, { ...u }).style.opacity = 0; else F.el[s][i] = F.S[s][i] = null; })); place(calm ? 0 : 1);
  // the gears roll in and lock together
  if (!calm) await new Promise(done => { const s0 = performance.now(), g = t => { if (!live()) return done(); const k = Math.max(0, Math.min(1, (t - s0) / 480)); F.spin = (1 - k * k) * 90; place(1 - k * k); k < 1 ? requestAnimationFrame(g) : done(); }; requestAnimationFrame(g); });
  if (!live()) return; place(); snd('turn'); shake(10);
  for (const s of [0, 1]) { const p = F.P[s], d = document.createElement('div'); d.className = 'who'; d.textContent = names[s]; d.style.cssText = `color:${COLORS[who[s]]};${F.wide ? `left:${p.x}px;top:${Math.max(30, p.y - 5.1 * F.m)}px` : `left:10px;top:${F.c[1] + p.d[1] * 4.5 * F.m}px;transform:translateY(-50%);font-size:22px`}`; $('ffx').append(d); }
  // then each side's cards drop onto their teeth
  for (const v of [0, 1]) { const s = F.v.indexOf(v); for (let i = 0; i < 6; i++) { const e = F.el[s][i]; if (!e) continue; e.style.opacity = 1; if (!calm) e.querySelector('.in').animate([{ transform: `translateY(${-3 * F.m}px) scale(1.7)`, opacity: 0 }, { transform: 'scale(.9)', opacity: 1, offset: .75 }, { transform: 'none' }], { duration: 200, easing: 'ease-in' }); snd('place'); await wait(85); if (!live()) return; } await wait(80); }
  await until(W.MS.intro - 620); if (!live()) return; const go = document.createElement('div'); go.className = 'shout'; go.textContent = 'Fight!'; go.style.cssText = `left:${F.c[0]}px;top:${F.c[1]}px;color:#ffc93a`; $('ffx').append(go); if (!calm) go.animate([{ transform: 'translate(-50%,-50%) scale(3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1) rotate(-5deg)', opacity: 1, offset: .4 }, { transform: 'translate(-50%,-50%) scale(1.05) rotate(-5deg)', opacity: 1 }], { duration: 420 }); snd('trap');
  for (let n = 0; n < f.ev.length; n++) { await until(T.at[n].at); if (!live()) return; go.remove(); await STEP[f.ev[n].t](f.ev[n], T.at[n].ms); if (!live()) return; }
  await until(T.end); if (!live()) return; go.remove();
  // result
  const me = [f.a, f.ghost ? -1 : f.b].indexOf(V.me), won = f.win, d = document.createElement('div'); d.className = 'result';
  const title = won < 0 ? 'Draw!' : me < 0 ? names[won] + ' wins!' : won === me ? 'You win!' : 'You lose!', loser = won < 0 ? -1 : 1 - won, lostN = +f.lost;
  if (loser >= 0) { F.lives[loser] -= lostN; if (F.S[won]) F.el[won].forEach((e, i) => e && !calm && e.querySelector('.in').animate([{ transform: 'none' }, { transform: `translateY(${-.6 * F.m}px)` }, { transform: 'none' }], { duration: 380, iterations: 5, delay: i * 60 })); }
  d.innerHTML = `<h1 style="color:${won < 0 ? '#fff4e0' : COLORS[who[won]]}">${esc(title)}</h1><p>${lostN ? `${me === loser ? 'You lose' : esc(names[loser]) + ' loses'} ${lostN} ${lostN > 1 ? 'lives' : 'life'}` : 'Nobody loses a life'}</p>${lostN ? `<svg class="h" viewBox="-34 -34 68 68">${A.hpBadge(0, 0, 1, F.lives[loser])}</svg>` : ''}${results.filter(r => !(r.a === f.a && r.b === f.b)).map(r => `<p>${r.win < 0 ? `${esc(V.players[r.a].name)} and ${esc(V.players[r.b].name)} drew` : `${esc(V.players[r.win ? r.b : r.a].name)}${r.ghost && r.win ? "'s copy" : ''} beat ${esc(V.players[r.win ? r.a : r.b].name)}${r.ghost && !r.win ? "'s copy" : ''}`}</p>`).join('')}`;
  $('ffx').append(d); if (!calm) d.querySelector('h1').animate([{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 260, easing: 'ease-in' }); snd(me < 0 || won === me ? 'win' : won < 0 ? 'block' : 'lose');
  await until(T.total - 150); if (!live()) return; showing = false; if (V.round !== round || V.phase !== 'fight') { draw(true); if (V.phase === 'shop') snd('card'); }
}
function gameOver() {
  const w = V.winner; $('fight').hidden = false; $('game').classList.add('fighting'); $('ffx').querySelectorAll('.result').forEach(e => e.remove());
  const d = document.createElement('div'); d.className = 'result end'; d.innerHTML = `<svg viewBox="0 0 100 100" width="150" style="border-radius:50%;border:7px solid ${COLORS[w]}"><use href="#f-${w}"/></svg><h1>${w === V.me ? 'You won it all!' : esc(V.players[w].name) + ' wins it all!'}</h1>${isHost ? '<button class="gold" id="again">Play again</button><button id="rules">Change settings</button>' : '<p>Waiting for the host...</p>'}`; $('ffx').append(d); snd('win');
  if (isHost) { $('again').onclick = hostStart; $('rules').onclick = () => { if (!net) { code = rid(5); net = new Net(code, true, hostMsg); location.hash = code; } H.G = null; hostPush(); }; }
}

// ---------- sound ----------
let ac = null, mute = store.get(localStorage, 'hc-mute') === '1';
function snd(n) {
  if (mute) return;
  try {
    ac ||= new AudioContext(); if (ac.state === 'suspended') ac.resume(); const t = ac.currentTime;
    const tone = (f, to, d, type = 'triangle', v = .16, at = 0) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); o.frequency.exponentialRampToValueAtTime(to, t + at + d); g.gain.setValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(.001, t + at + d); o.connect(g).connect(ac.destination); o.start(t + at); o.stop(t + at + d); };
    const noise = (d, f, v = .25, at = 0) => { const b = ac.createBuffer(1, ac.sampleRate * d, ac.sampleRate), q = b.getChannelData(0); for (let i = 0; i < q.length; i++) q[i] = (Math.random() * 2 - 1) * (1 - i / q.length) ** 2; const s = ac.createBufferSource(), l = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; l.type = 'lowpass'; l.frequency.value = f; g.gain.value = v; s.connect(l).connect(g).connect(ac.destination); s.start(t + at); };
    ({ tick: () => tone(1200, 1100, .05, 'square', .05), place: () => { tone(320, 160, .09); noise(.05, 2500, .2); }, card: () => noise(.12, 3500, .16), fly: () => tone(220, 620, .3, 'sawtooth', .04), hit: () => { tone(160, 40, .28, 'square', .14); noise(.25, 900, .5); }, block: () => { tone(900, 700, .25, 'triangle', .14); tone(1350, 1200, .3, 'sine', .08); }, heal: () => [523, 659, 784].forEach((f, i) => tone(f, f, .22, 'sine', .12, i * .08)), coin: () => { tone(988, 988, .07, 'square', .05); tone(1319, 1319, .22, 'square', .05, .07); }, roll: () => [0, .05, .1, .15].forEach(a => noise(.06, 4200, .16, a)), boom: () => { tone(110, 28, .6, 'square', .2); noise(.6, 700, .9); }, die: () => tone(520, 70, .32, 'sawtooth', .07), win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, f, .3, 'triangle', .15, i * .11)), lose: () => [392, 330, 262].forEach((f, i) => tone(f, f * .96, .34, 'triangle', .14, i * .17)), trap: () => { tone(300, 90, .5, 'sawtooth', .09); tone(212, 64, .5, 'sawtooth', .09); }, turn: () => [0, .16, .3].forEach((a, i) => { noise(.09, 700 - i * 120, .5, a); tone(95, 50, .1, 'square', .1, a); }) })[n]?.();
  } catch {}
}
function sndIcon() { $('snd').innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="#fff4e0" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z" fill="#fff4e0"/>${mute ? '<path d="M17 9l5 6M22 9l-5 6"/>' : '<path d="M17 9q2 3 0 6M20 6.500q4 5.500 0 11"/>'}</svg>`; $('snd').setAttribute('aria-pressed', !mute); }
$('snd').onclick = () => { mute = !mute; store.set(localStorage, 'hc-mute', mute ? '1' : '0'); sndIcon(); }; sndIcon();

// ---------- input ----------
let drag = null, justDragged = 0;
function act(a) { // do a shop move, if it's allowed
  const n = plan.acts.length + 1; if (!open() || W.applyShop(V.players[V.me], [...plan.acts, a], V.round).ok < n) return false;
  plan.acts.push(a); sel = null; sendPlan(); draw(a.a === 'roll'); snd(a.a === 'sell' ? 'coin' : a.a === 'roll' ? 'roll' : 'place');
  const s = a.a === 'buy' ? a.s : a.a === 'move' ? a.to : -1; if (s >= 0 && !calm) board.querySelector(`[data-s="${s}"] .tk`)?.animate([{ transform: 'scale(1.4)' }, { transform: 'scale(.92)', offset: .6 }, { transform: 'scale(1)' }], { duration: 260 });
  return true;
}
function tapTooth(s) {
  const me = mine(), u = me.gear[s]; if (!open()) { if (u) { drawBoard(me); showCard(u); } return; }
  if (sel?.t === 'shop' && act({ a: 'buy', i: sel.i, s })) return;
  if (sel?.t === 'gear' && sel.s !== s) return void act({ a: 'move', s: sel.s, to: s });
  sel = u && !(sel?.t === 'gear') ? { t: 'gear', s } : null; draw();
}
const toothAt = e => { const g = e.target.closest?.('[data-s]'); return g ? +g.dataset.s : null; };
board.addEventListener('click', e => { if (Date.now() - justDragged < 250) return; const s = toothAt(e); if (s != null) tapTooth(s); else if (sel) { sel = null; draw(); } else $('fx').innerHTML = ''; });
board.addEventListener('keydown', e => { const s = toothAt(e); if (s != null && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tapTooth(s); } });
$('hand').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b || !open() || b.classList.contains('no') || Date.now() - justDragged < 250) return; const i = +b.dataset.i; sel = sel?.t === 'shop' && sel.i === i ? null : { t: 'shop', i }; draw(); });
$('hand').addEventListener('pointerdown', e => { const b = e.target.closest('[data-i]'); if (b && open() && !b.classList.contains('no') && !e.button) drag = { t: 'shop', i: +b.dataset.i, x: e.clientX, y: e.clientY }; });
board.addEventListener('pointerdown', e => { const s = toothAt(e); if (s != null && open() && !e.button && mine().gear[s]) drag = { t: 'gear', s, x: e.clientX, y: e.clientY }; });
addEventListener('pointermove', e => {
  if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.el) {
    if (Math.hypot(dx, dy) < 9) return; if (drag.t === 'shop' && e.pointerType === 'touch' && $('game').classList.contains('tall') && Math.abs(dx) > Math.abs(dy)) { drag = null; return; }
    const me = mine(), g = drag.t === 'gear'; sel = g ? { t: 'gear', s: drag.s } : { t: 'shop', i: drag.i }; drag.el = document.createElement('div'); drag.el.className = 'ghost'; drag.w = g ? 2.3 * m : Math.max(100, 2.6 * m); drag.el.style.width = drag.w + 'px';
    drag.el.innerHTML = g ? `<svg viewBox="0 0 100 100">${A.token(me.gear[drag.s])}</svg>` : A.card(me.shop[drag.i]); document.body.append(drag.el); draw(); $('fx').innerHTML = ''; if (g) { $('panel').classList.add('selling'); const t = board.querySelector(`[data-s="${drag.s}"] .tk`); if (t) t.style.opacity = .25; }
  }
  drag.el.style.transform = `translate(calc(${e.clientX}px - 50%),calc(${e.clientY}px - ${drag.t === 'gear' ? 50 : 60}%)) rotate(${Math.max(-12, Math.min(12, e.movementX || 0))}deg)`;
});
function drop(e) {
  const d = drag; drag = null; if (!d?.el) return; d.el.remove(); $('panel').classList.remove('selling'); justDragged = Date.now(); const to = e.type === 'pointerup' && document.elementFromPoint(e.clientX, e.clientY), g = to && to.closest?.('#board [data-s]');
  const ok = g ? act(d.t === 'shop' ? { a: 'buy', i: d.i, s: +g.dataset.s } : { a: 'move', s: d.s, to: +g.dataset.s }) : d.t === 'gear' && to && to.closest?.('#panel') && act({ a: 'sell', s: d.s });
  if (!ok) { sel = null; if (V && !showing) draw(); }
}
addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
$('roll').onclick = () => act(sel?.t === 'gear' ? { a: 'sell', s: sel.s } : { a: 'roll' });
$('end').onclick = () => { if (V.phase !== 'shop') return; plan.ready = !plan.ready; sel = null; sendPlan(); if (V && V.phase === 'shop' && !showing) draw(); };

function help() {
  const k = (id, t) => `<div>${A.card(id)}${t}</div>`;
  $('dlgBody').innerHTML = `<h2>How to play</h2><ol><li>Buy cards and put them on your gear. You get ${W.GOLD} gold every round.</li><li>Press Fight. Your gear fights a rival's gear by itself.</li><li>Card 1 fights first. Both cards hit each other, then the gears turn to the next cards.</li></ol><p>Lose the fight and you lose a life. Last one alive wins.</p><br><div class="kinds">${k('hellfire', 'Attack cards hit hard')}${k('gates', 'Defend cards are tough')}${k('hound', 'Trap cards get revenge')}${k('halo', 'Upgrades go on your other cards')}</div><br><h2>All cards</h2><div class="all">${[...W.UNITS, ...W.UPS].map(c => A.card(c)).join('')}</div>`;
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
new ResizeObserver(() => { if (!V) return; if (showing) fightLayout(); else draw(); }).observe($('game'));

// Heaven on top, Hell at the bottom
$('scene').innerHTML = `<svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><linearGradient id="sky" x2="0" y2="1"><stop offset="0" stop-color="#6cc0f5"/><stop offset=".26" stop-color="#cfeaff"/><stop offset=".42" stop-color="#ffe0a0"/><stop offset=".58" stop-color="#ff8a3c"/><stop offset=".78" stop-color="#b3222a"/><stop offset="1" stop-color="#3d0a18"/></linearGradient><rect width="1600" height="1000" fill="url(#sky)"/><g fill="#fff" opacity=".28">${Array.from({ length: 9 }, (_, i) => `<path d="M800-60L${i * 200 - 60} 620H${i * 200 + 50}Z"/>`).join('')}</g>${[[130, 120, 2.6], [420, 60, 1.8], [1210, 70, 2.1], [1490, 170, 2.7], [640, 180, 1.3], [980, 190, 1.4], [260, 300, 1.7], [1370, 330, 1.6]].map(([x, y, s]) => A.cloud(x, y, s, '#fff', '#cfe0f4')).join('')}<path d="M0 1000V610L70 560L130 640L210 590L270 720L360 690L430 800L560 780L700 860L900 850L1040 790L1170 800L1230 700L1330 720L1400 600L1480 640L1550 550L1600 600V1000Z" fill="#6b1420"/><path d="M0 1000V730L90 700L170 800L300 780L420 880L640 900L980 905L1180 870L1290 790L1420 810L1500 700L1600 730V1000Z" fill="#33091a"/>${[60, 200, 350, 520, 690, 860, 1030, 1200, 1370, 1520].map((x, i) => A.flame(x, 960 - (i % 3) * 22, 1.5 + (i % 2) * .7, .9)).join('')}</svg>`;
$('fan').innerHTML = ['bomb', 'wings', 'halo', 'hound'].map((k, i) => A.card(k).replace('class="cardsvg"', `class="cardsvg" style="transform:translateX(-50%) rotate(${(i - 1.5) * 11}deg)"`)).join('');
$('nick').value = store.get(localStorage, 'hc-nick') || '';
if (/^#[A-Z]{5}$/i.test(location.hash)) { $('joinLink').hidden = false; $('joinLink').textContent = 'Join game ' + location.hash.slice(1).toUpperCase(); $('quick').classList.remove('gold'); }
}
