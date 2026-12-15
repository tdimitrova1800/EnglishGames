/* Hero Flight – game logic. Data lives in theme.json, content.json, ui.json. */
import { getDb } from '../../shared/db.js';
import { APP_VERSION } from '../../shared/config.js';

const [TH, CONTENT, UI] = await Promise.all(['theme', 'content', 'ui'].map(n => fetch(n + '.json', { cache: 'no-cache' }).then(r => r.json())));
const GAME = TH.gameId;
let DB = null;
const LEVELS = CONTENT.levels;
const $app = document.getElementById('app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rnd = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ===================== SPEECH + SOUND ===================== */
let VOICE = null;
function pickVoice(){ const vs = speechSynthesis.getVoices();
  VOICE = vs.find(v => v.lang === 'en-GB' && /Google|Natural|Libby|Sonia|Ryan|Daniel|Serena/i.test(v.name)) || vs.find(v => v.lang === 'en-GB') || vs.find(v => /^en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(t){ if (!('speechSynthesis' in window) || !t) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t.replace(/___/g, 'blank')); u.lang = 'en-GB'; if (VOICE) u.voice = VOICE; u.rate = .92; speechSynthesis.speak(u); }
let AC = null;
function sfx(type){
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain(); o.connect(g); g.connect(AC.destination);
    const t = AC.currentTime, S = { coin:[880,1320,.08,'square',.05], good:[520,1040,.18,'triangle',.12], bad:[220,90,.3,'sawtooth',.1], hit:[160,60,.2,'square',.1], goal:[392,784,.5,'triangle',.15], boost:[600,1500,.3,'sine',.1] }[type];
    if (!S) return;
    o.type = S[3]; o.frequency.setValueAtTime(S[0], t); o.frequency.exponentialRampToValueAtTime(S[1], t + S[2]);
    g.gain.setValueAtTime(S[4], t); g.gain.exponentialRampToValueAtTime(.0001, t + S[2] + .05); o.start(t); o.stop(t + S[2] + .06);
  } catch(e) {}
}

/* ===================== PLAYER ===================== */
let P = null;
// server state -> the shape the game uses (best results keyed by level id: L1, L2 ...)
function applyState(st){
  const best = {};
  Object.entries(st.best || {}).forEach(([n, b]) => { const L = LEVELS[+n - 1]; if (L) best[L.id] = b; });
  P = { nick: st.nick, xp: st.xp, coins: st.coins, owned: st.owned || [], best, speed: st.speed == null ? 1 : st.speed,
        eq: Object.assign({ trail: null, hero: null, ball: null }, st.equipped || {}) };
}
function rankOf(xp){ const st = [0, 300, 800, 1600, 2800, 4500]; let i = 0; st.forEach((s, k) => { if (xp >= s) i = k; }); return TH.ranks[i]; }
let saveStatus = '';
// shop items and speed: saved through the server, which checks every value
async function savePrefs(){
  saveStatus = UI.saving; paintStatus();
  try { applyState(await DB.setPrefs(GAME, P.eq, P.speed)); saveStatus = UI.savedOk; } catch(e) { saveStatus = UI.saveFail; }
  paintStatus();
}
function paintStatus(){ const el = document.getElementById('status'); if (el) el.textContent = saveStatus; }
const heroEmoji = () => (P.eq.hero && (TH.shop.find(s => s.id === P.eq.hero) || {}).icon) || '🦸';
const ballEmoji = () => (P.eq.ball && (TH.shop.find(s => s.id === P.eq.ball) || {}).icon) || '⚽';
const trailColor = () => (P.eq.trail && (TH.shop.find(s => s.id === P.eq.trail) || {}).color) || '#3ad1ff';
const starStr = n => '★'.repeat(n) + '☆'.repeat(3 - n);
function qText(qid){
  const [lid, n] = qid.split('-'); const L = LEVELS.find(x => x.id === lid); const it = L && L.items[+n - 1];
  if (!it) return qid;
  return it.t === 'match' ? it.q : it.t === 'order' ? it.s : (it.t === 'listen' || it.t === 'sound') ? '🔊 ' + it.say : it.q;
}
function fullSay(it){
  if (it.say) return it.say;
  if (it.t === 'mc' && it.q.includes('___')) return it.q.replace('___', it.opts[it.a]);
  if (it.t === 'order') return it.s;
  return it.q || '';
}
function answerText(it){ return it.t === 'tf' ? (it.a ? 'TRUE' : 'FALSE') : it.t === 'order' ? it.s : it.opts[it.a]; }
const qHtml = t => esc(t).replace(/___/g, '<span class="gap">&nbsp;?&nbsp;</span>');


/* ===================== HOME BUTTON (always available) ===================== */
const HB = document.getElementById('homeBtn'); let hbArmed = null;
function setHome(show, inLevel){
  HB.style.display = show ? 'inline-flex' : 'none'; HB.classList.remove('warn'); HB.textContent = '⌂ ' + UI.home; clearTimeout(hbArmed); hbArmed = null;
  HB.onclick = () => {
    if (inLevel && !hbArmed) { HB.classList.add('warn'); HB.textContent = '⌂ ' + UI.homeSure; hbArmed = setTimeout(() => setHome(true, true), 3000); return; }
    goHome();
  };
}
function goHome(){
  if (F) stopFlight();
  window.onresize = null; document.body.style.overflow = '';
  try { speechSynthesis.cancel(); } catch(e) {}
  if (P) screenMap(); else screenLogin();
}

/* ===================== LOGIN / MAP ===================== */
function screenLogin(msg){
  setHome(false);
  $app.innerHTML = `
  <div style="text-align:center;margin-top:20px">
    <div style="font-size:70px">🦸⚡</div>
    <h1>${esc(TH.title)}</h1>
    <div class="mono" style="color:var(--accent2);margin-top:6px">${esc(TH.subtitle)}</div>
  </div>
  <div class="card" style="max-width:460px;margin:20px auto">
    <p style="margin-bottom:14px">${esc(TH.story)}</p>
    <label for="nick">${esc(UI.nick)}</label><input id="nick" maxlength="20" autocomplete="username" autocapitalize="off">
    <label for="code">${esc(UI.code)}</label><input id="code" maxlength="30" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="tiger-1234">
    <div class="err" id="err" role="alert">${esc(msg || '')}</div>
    <button class="btn" id="bIn" style="width:100%">${esc(UI.login)}</button>
    <p class="muted" style="font-size:15px;margin-top:12px">${esc(UI.loginHint)}</p>
    ${DB.mode !== 'live' ? `<p class="mono" style="margin-top:8px;color:var(--hot)">● ${esc(DB.mode === 'demo' ? UI.demoMode : UI.testMode)}</p>` : ''}
  </div>
  <p class="mono muted" style="text-align:center">v${APP_VERSION}</p>`;
  const go = async () => {
    const nick = document.getElementById('nick').value.trim(), code = document.getElementById('code').value.trim(), err = document.getElementById('err');
    if (nick.length < 2 || nick.length > 20) { err.textContent = UI.errNick; return; }
    if (code.length < 4) { err.textContent = UI.errCode; return; }
    err.textContent = '…'; const b = document.getElementById('bIn'); b.disabled = true;
    try { await DB.signInStudent(nick, code); await enter(); }
    catch(e) { err.textContent = e.kind === 'login' ? UI.errWrong : e.kind === 'network' ? UI.errNet : (UI.errOther + ' ' + (e.message || '')); b.disabled = false; }
  };
  document.getElementById('bIn').onclick = go;
  document.getElementById('code').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}
async function enter(){
  try { applyState(await DB.getState(GAME)); }
  catch(e) { await DB.signOut(); screenLogin(e.kind === 'network' ? UI.errNet : UI.errNoAccount); return; }
  screenMap();
}
function hud(){
  return `<div class="hud"><div class="row"><span class="chip">${heroEmoji()} <b>${esc(P.nick)}</b></span><span class="chip">${esc(UI.rank)}: <b>${esc(rankOf(P.xp))}</b></span></div>
    <div class="row"><span class="chip">⚡ <b>${P.xp}</b> XP</span><span class="chip">🪙 <b>${P.coins}</b></span></div></div>`;
}
function screenMap(){
  setHome(false);
  document.body.style.overflow = '';
  const cards = LEVELS.map((L, i) => { const T = TH.levels[i], b = P.best[L.id];
    return `<button class="lvl ${L.boss ? 'boss' : ''}" data-i="${i}">
      <div class="num">${String(i + 1).padStart(2, '0')} · ${T.icon}</div>
      <div class="nm">${esc(T.name)}</div><div class="tp">${esc(L.topic)}</div>
      <div class="st">${b ? starStr(b.stars) : '☆☆☆'}</div><div class="vil" title="${esc(T.villain)}">${T.vemoji}</div></button>`; }).join('');
  $app.innerHTML = `
  <div class="spread" style="margin-bottom:10px">
    <div><div class="mono muted">${esc(TH.subtitle)}</div><h2 style="font-size:38px">${esc(TH.title)}</h2></div>
    <div class="row"><button class="btn ghost small" id="bBoard">🏆 ${esc(UI.board)}</button><button class="btn ghost small" id="bShop">🛒 ${esc(UI.shop)}</button>
      <button class="btn ghost small" id="bOut">${esc(UI.logout)}</button></div>
  </div>
  ${hud()}
  <div class="row" style="margin-top:10px"><span class="mono muted">${esc(UI.speed)}:</span><div class="seg" id="speed">${UI.speeds.map((s, k) => `<button data-k="${k}" class="${P.speed === k ? 'on' : ''}">${esc(s)}</button>`).join('')}</div></div>
  <div class="grid">${cards}</div><div class="status" id="status" style="margin-top:10px"></div>`;
  paintStatus();
  $app.querySelectorAll('.lvl').forEach(b => b.onclick = () => screenIntro(+b.dataset.i));
  $app.querySelectorAll('#speed button').forEach(b => b.onclick = async () => { P.speed = +b.dataset.k; screenMap(); await savePrefs(); });
  document.getElementById('bBoard').onclick = screenBoard; document.getElementById('bShop').onclick = screenShop;
  document.getElementById('bOut').onclick = async () => { await DB.signOut(); P = null; screenLogin(); };
}
function screenIntro(i){
  setHome(true, false);
  const L = LEVELS[i], T = TH.levels[i];
  $app.innerHTML = `${hud()}
  <div class="card" style="text-align:center"><div style="font-size:54px">${T.icon} ✈ ${T.vemoji}</div>
    <div class="mono" style="color:var(--accent2)">LEVEL ${i + 1} · ${esc(L.unit)}</div><h2>${esc(T.name)}</h2>
    <div class="osw" style="color:var(--muted);font-size:18px">${esc(L.topic)}</div>
    <div class="osw" style="color:var(--hot);margin-top:6px">BOSS: ${esc(T.villain)} ${T.vemoji}</div></div>
  <div class="card"><div class="mono muted" style="margin-bottom:6px">${esc(UI.theory)}</div><p>${esc(L.intro)}</p></div>
  <div class="card"><div class="mono muted" style="margin-bottom:6px">${esc(UI.howTo)}</div><p>✈ ${esc(UI.howFlight)}</p><p style="margin-top:6px">⚽ ${esc(UI.howBoss)}</p></div>
  <div class="row"><button class="btn ghost" id="bBack">${esc(UI.back)}</button><button class="btn" id="bGo" style="flex:1;font-size:24px">${esc(UI.start)}</button></div>`;
  document.getElementById('bBack').onclick = screenMap;
  document.getElementById('bGo').onclick = () => startRun(i);
}

/* ===================== RUN (one level) ===================== */
let R = null;
function startRun(i){
  const L = LEVELS[i];
  const items = L.items.map((it, k) => Object.assign({ qid: L.id + '-' + (k + 1) }, it));
  let flight = items.filter(it => ['mc','tf','listen','sound'].includes(it.t));
  if (L.boss) {
    const pool = []; LEVELS.slice(0, i).forEach(LL => LL.items.forEach((it, k) => { if (['mc','tf','listen','sound'].includes(it.t)) pool.push(Object.assign({ qid: LL.id + '-' + (k + 1) }, it)); }));
    flight = flight.concat(shuffle(pool).slice(0, 6));
  }
  R = { i, L, T: TH.levels[i], match: items.filter(it => it.t === 'match'), order: items.filter(it => it.t === 'order'), flight,
        all: items, missedIds: [], wrongItems: [], answers: [], t0: Date.now(), correct: 0, total: 0, coins: 0, xp: 0, supers: 0, goals: 0, shots: 0, bestStreak: 0, crashed: false };
  if (R.match.length) screenPower(0); else startFlight();
}
function mark(it, ok){ if (R.answers.length < 100) R.answers.push({ q: it.qid, ok }); }
function recordMiss(it){ mark(it, false); if (!R.missedIds.includes(it.qid)) { R.missedIds.push(it.qid); R.wrongItems.push(it); } }

/* ---------- 1. POWER-UP (match) ---------- */
function screenPower(mi){
  setHome(true, true);
  const it = R.match[mi]; const left = shuffle(it.pairs.map((p, j) => j)), right = shuffle(it.pairs.map((p, j) => j));
  let sel = null, done = 0, wrong = false;
  $app.innerHTML = `<div class="spread"><h2>⚡ ${esc(UI.powerTitle)}</h2><span class="chip">${R.T.icon} ${esc(R.T.name)}</span></div>
    <p class="muted" style="font-size:15px">${esc(UI.powerHint)}</p>
    <div class="card"><div style="font-size:19px;margin-bottom:8px">${esc(it.q)}</div><div class="meter"><i id="pm"></i></div>
    <div class="match"><div class="col">${left.map(j => `<button class="mt" data-s="L" data-j="${j}">${esc(it.pairs[j][0])}</button>`).join('')}</div>
    <div class="col">${right.map(j => `<button class="mt" data-s="R" data-j="${j}">${esc(it.pairs[j][1])}</button>`).join('')}</div></div></div>`;
  $app.querySelectorAll('.mt').forEach(b => b.onclick = () => {
    if (b.classList.contains('done')) return;
    const j = +b.dataset.j;
    if (b.dataset.s === 'L') { $app.querySelectorAll('.mt[data-s="L"]').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); sel = j; speak(it.pairs[j][0]); return; }
    if (sel == null) return;
    const lb = $app.querySelector(`.mt[data-s="L"][data-j="${sel}"]`);
    if (j === sel) {
      lb.classList.remove('sel'); lb.classList.add('done'); b.classList.add('done'); done++; sfx('coin'); R.coins += 2; R.xp += 5;
      speak(it.pairs[j][0] + ', ' + it.pairs[j][1]); document.getElementById('pm').style.width = (100 * done / it.pairs.length) + '%'; sel = null;
      if (done === it.pairs.length) { R.total++; if (!wrong) { R.correct++; mark(it, true); } setTimeout(() => mi + 1 < R.match.length ? screenPower(mi + 1) : startFlight(), 900); }
    } else { sfx('bad'); b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); if (!wrong) { wrong = true; recordMiss(it); } }
  });
}

/* ---------- 2. FLIGHT (canvas runner) ---------- */
let F = null;
function startFlight(){
  setHome(true, true);
  if (!R.flight.length) { afterFlight(); return; }
  document.body.style.overflow = 'hidden';
  $app.innerHTML = `<div id="game"><canvas id="cv"></canvas>
    <div id="qpanel"><div class="top"><span>${R.T.icon} ${esc(R.T.name)} · <span id="qn"></span></span><span class="boostTag" id="boost"></span>
      <span>🪙 <b id="qc">0</b></span><span class="hearts" id="hearts"></span></div>
      <div id="qtext"><div class="t" id="qt"></div><button class="spk" id="qspk">🔊</button></div></div>
    <button class="btn ghost small" id="pauseBtn" style="background:rgba(10,16,40,.88)">❚❚</button><div id="modal"><div class="box" id="mbox"></div></div></div>`;
  const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
  F = { cv, ctx, W: 0, H: 0, dpr: 1, lane: 1, heroX: 0, hearts: 3, streak: 0, qi: -1, gate: null, objs: [], parts: [], bg: [], stars: [],
        speed: 240, paused: false, running: true, last: 0, spawnT: 1, shake: 0, flash: 0, t: 0, waitGate: 0, shield: false };
  function resize(){
    F.dpr = Math.min(window.devicePixelRatio || 1, 2); F.W = cv.clientWidth; F.H = cv.clientHeight;
    cv.width = F.W * F.dpr; cv.height = F.H * F.dpr; ctx.setTransform(F.dpr, 0, 0, F.dpr, 0, 0);
    F.colW = Math.min(F.W, 680); F.colX = (F.W - F.colW) / 2; F.laneW = F.colW / 3; F.heroY = F.H * .82;
    F.heroX = laneX(F.lane);
  }
  F.resize = resize; resize(); window.addEventListener('resize', resize);
  for (let k = 0; k < 70; k++) F.stars.push({ x: Math.random(), y: Math.random(), z: .2 + Math.random() * .8 });
  for (let k = 0; k < 14; k++) F.bg.push(newBuilding(Math.random() * F.H));
  // controls
  const toLane = x => clamp(Math.floor((x - F.colX) / F.laneW), 0, 2);
  let dragX = null;
  cv.addEventListener('pointerdown', e => { if (F.paused) return; dragX = e.clientX; F.lane = toLane(e.clientX); });
  cv.addEventListener('pointermove', e => { if (F.paused || dragX == null) return; F.lane = toLane(e.clientX); });
  window.addEventListener('pointerup', () => dragX = null);
  F.key = e => { if (!F || F.paused) return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') F.lane = Math.max(0, F.lane - 1);
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') F.lane = Math.min(2, F.lane + 1);
    if (e.key === '1' || e.key === '2' || e.key === '3') F.lane = +e.key - 1; };
  window.addEventListener('keydown', F.key);
  document.getElementById('pauseBtn').onclick = () => pauseMenu();
  document.getElementById('qspk').onclick = () => { const it = R.flight[F.qi]; if (it) speak(it.t === 'listen' || it.t === 'sound' ? it.say : it.q); };
  paintHud(); nextQuestion(); F.last = performance.now(); requestAnimationFrame(loop);
}
const laneX = l => F.colX + F.laneW * (l + .5);
function newBuilding(y){ const side = Math.random() < .5; const w = 40 + Math.random() * 90;
  return { x: side ? Math.random() * .22 : .78 + Math.random() * .22, y, w, h: 50 + Math.random() * 140, hue: 220 + Math.random() * 40, z: .4 + Math.random() * .5 }; }
function paintHud(){
  document.getElementById('hearts').textContent = '❤️'.repeat(F.hearts) + '🖤'.repeat(3 - F.hearts);
  document.getElementById('qc').textContent = R.coins;
  const m = mult(); document.getElementById('boost').textContent = (F.shield ? '🛡️ ' : '') + (m > 1 ? 'BOOST ×' + m : (F.streak ? '🔥 ' + F.streak : ''));
}
const mult = () => F.streak >= 6 ? 3 : F.streak >= 3 ? 2 : 1;
function nextQuestion(){
  F.qi++;
  if (F.qi >= R.flight.length) { F.waitEnd = 1.2; return; }
  const it = R.flight[F.qi];
  document.getElementById('qn').textContent = (F.qi + 1) + '/' + R.flight.length;
  const qt = document.getElementById('qt');
  if (it.t === 'listen') qt.innerHTML = esc(UI.listenGate);
  else if (it.t === 'sound') qt.innerHTML = esc(UI.soundGate) + ' <b style="color:var(--accent)">' + esc(it.say) + '</b>';
  else if (it.t === 'tf') qt.innerHTML = '<span class="mono" style="color:var(--accent2)">' + esc(UI.tf) + '</span><br>' + esc(it.q);
  else qt.innerHTML = qHtml(it.q);
  if (it.t === 'listen' || it.t === 'sound') setTimeout(() => speak(it.say), 250);
  // build options (max 3 gates)
  let opts;
  if (it.t === 'tf') opts = [{ text: 'TRUE', ok: it.a === true }, { text: 'FALSE', ok: it.a === false }];
  else { const wrong = shuffle(it.opts.map((o, j) => j).filter(j => j !== it.a)).slice(0, 2); opts = shuffle([it.a, ...wrong]).map(j => ({ text: it.opts[j], ok: j === it.a })); }
  opts = shuffle(opts);
  const lanes = opts.length === 3 ? [0, 1, 2] : [0, 2];
  const cells = opts.map((o, k) => Object.assign({ lane: lanes[k] }, o));
  if (opts.length === 2) cells.push({ lane: 1, wall: true });
  const words = (it.q || '').split(/\s+/).length + opts.reduce((s, o) => s + o.text.split(/\s+/).length, 0);
  const T = clamp(3.2 + words * .26, 4.5, 11) * [1.4, 1, .72][P.speed == null ? 1 : P.speed];
  F.waitGate = .7; F.pending = { it, cells, T };
}
function spawnGate(){
  const { it, cells, T } = F.pending; F.pending = null;
  const gh = clamp(F.H * .13, 80, 120);
  F.gate = { it, cells, y: -gh, h: gh };
  F.speed = (F.heroY + gh / 2 + gh) / T;
}
function loop(now){
  if (!F || !F.running) return;
  const ts = window.EG_TIME_SCALE || 1; // automated tests run the game faster
  const dt = Math.min(.05 * ts, (now - F.last) / 1000 * ts); F.last = now;
  if (!F.paused) update(dt);
  if (!F || !F.running) return;
  draw(); requestAnimationFrame(loop);
}
function update(dt){
  F.t += dt;
  const sp = F.speed;
  F.heroX += (laneX(F.lane) - F.heroX) * Math.min(1, dt * 14);
  F.stars.forEach(s => { s.y += dt * s.z * .25; if (s.y > 1) { s.y = 0; s.x = Math.random(); } });
  F.bg.forEach((b, k) => { b.y += sp * b.z * dt; if (b.y - b.h > F.H) F.bg[k] = newBuilding(-160); });
  if (F.pending) { F.waitGate -= dt; if (F.waitGate <= 0) spawnGate(); }
  if (F.waitEnd != null) { F.waitEnd -= dt; if (F.waitEnd <= 0) { F.waitEnd = null; endFlight(); return; } }
  // gate
  const g = F.gate;
  if (g) {
    g.y += sp * dt;
    if (g.y + g.h / 2 >= F.heroY) resolveGate();
  }
  // spawns
  F.spawnT -= dt;
  if (F.spawnT <= 0) {
    F.spawnT = .9 + Math.random() * 1.1;
    const lane = Math.floor(Math.random() * 3);
    const safe = !F.gate || F.gate.y > 200;
    if (Math.random() < .35 && safe && F.gate) F.objs.push({ k: 'bomb', lane, y: -40, wob: Math.random() * 6 });
    else for (let c = 0; c < 4; c++) F.objs.push({ k: 'coin', lane, y: -40 - c * 46 });
  }
  F.objs.forEach(o => o.y += sp * dt);
  F.objs = F.objs.filter(o => {
    if (o.y > F.H + 60) return false;
    if (Math.abs(o.y - F.heroY) < 34 && Math.abs(laneX(o.lane) - F.heroX) < F.laneW * .35) {
      if (o.k === 'coin') { R.coins++; sfx('coin'); burst(laneX(o.lane), o.y, '#ffcf3a', 5); paintHud(); return false; }
      if (o.k === 'bomb') {
        if (F.shield) { F.shield = false; burst(F.heroX, F.heroY, '#3ad1ff', 18); sfx('boost'); toast('🛡️ BLOCK!'); }
        else { R.coins = Math.max(0, R.coins - 5); F.shake = .4; F.flash = .25; sfx('hit'); burst(F.heroX, F.heroY, '#ff4d6d', 16); toast('💥 -5'); }
        paintHud(); return false;
      }
    }
    return true;
  });
  F.parts.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; });
  F.parts = F.parts.filter(p => p.life > 0);
  // trail
  const c = trailColor();
  F.parts.push({ x: F.heroX + (Math.random() - .5) * 14, y: F.heroY + 26, vx: (Math.random() - .5) * 30, vy: 120 + Math.random() * 60, life: .45, max: .45, color: c === 'rainbow' ? 'hsl(' + ((F.t * 300) % 360) + ',100%,60%)' : c, r: 5 });
  F.shake = Math.max(0, F.shake - dt); F.flash = Math.max(0, F.flash - dt);
}
function resolveGate(){
  const g = F.gate; F.gate = null;
  const cell = g.cells.find(c => c.lane === F.lane);
  const it = g.it; R.total++;
  if (cell && cell.ok) {
    F.streak++; R.correct++; mark(it, true); R.bestStreak = Math.max(R.bestStreak, F.streak);
    const m = mult(); const xp = 10 * m; R.xp += xp; R.coins += 3 * m;
    if (F.streak === 3 || F.streak === 6) { sfx('boost'); toast('BOOST ×' + mult() + '!'); } else { sfx('good'); toast(rnd(TH.good) + ' +' + xp); }
    if (F.streak === 5) { F.shield = true; toast('🛡️ SHIELD!'); }
    burst(laneX(F.lane), F.heroY - 20, '#3dff9a', 26);
    setTimeout(() => speak(fullSay(it)), 120);
    paintHud(); nextQuestion();
  } else {
    F.streak = 0; F.hearts--; F.shake = .5; F.flash = .4; sfx('bad'); recordMiss(it);
    burst(F.heroX, F.heroY, '#ff4d6d', 30); paintHud();
    F.paused = true;
    const box = document.getElementById('mbox'); box.className = 'box';
    box.innerHTML = `<div class="spread"><h2 style="color:var(--hot)">✘ ${esc(cell && !cell.wall ? UI.wrong : UI.missed)}</h2><button class="spk" id="mspk">🔊</button></div>
      <p style="margin-top:6px"><span class="muted">${esc(UI.rightAnswer)}</span> <b style="color:var(--good);font-size:22px">${esc(answerText(it))}</b></p>
      ${it.t !== 'listen' && it.t !== 'sound' ? `<p style="margin-top:6px"><i>${esc(fullSay(it))}</i></p>` : ''}
      <p style="margin-top:8px">${esc(it.ex)}</p>
      <div style="text-align:right;margin-top:14px"><button class="btn" id="mgo">${esc(F.hearts > 0 ? UI.next : UI.crash)}</button></div>`;
    document.getElementById('modal').style.display = 'flex';
    document.getElementById('mspk').onclick = () => speak(fullSay(it));
    setTimeout(() => speak(fullSay(it)), 200);
    document.getElementById('mgo').onclick = () => {
      document.getElementById('modal').style.display = 'none'; box.innerHTML = '';
      if (F.hearts <= 0) { R.crashed = true; stopFlight(); screenResult(); return; }
      F.paused = false; F.last = performance.now(); nextQuestion();
    };
  }
}
function burst(x, y, color, n){ for (let k = 0; k < n; k++) { const a = Math.random() * Math.PI * 2, s = 80 + Math.random() * 260; F.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: .6, max: .6, color, r: 3 + Math.random() * 4 }); } }
function toast(t){ const g = document.getElementById('game') || document.getElementById('pen'); if (!g) return; const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; g.appendChild(d); setTimeout(() => d.remove(), 1000); }
function rr(ctx, x, y, w, h, r){ ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function wrapLines(ctx, text, maxW){
  const words = text.split(' '); const lines = []; let cur = '';
  words.forEach(w => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur); return lines;
}
function draw(){
  const { ctx, W, H } = F;
  ctx.save();
  if (F.shake > 0) ctx.translate((Math.random() - .5) * 14 * F.shake, (Math.random() - .5) * 14 * F.shake);
  const grd = ctx.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#0a1238'); grd.addColorStop(1, '#1a0b2e'); ctx.fillStyle = grd; ctx.fillRect(-20, -20, W + 40, H + 40);
  ctx.fillStyle = '#fff'; F.stars.forEach(s => { ctx.globalAlpha = s.z * .7; ctx.fillRect(s.x * W, s.y * H, s.z * 2, s.z * 2); }); ctx.globalAlpha = 1;
  // buildings (rooftops)
  F.bg.forEach(b => { const x = b.x * W - b.w / 2; ctx.fillStyle = `hsla(${b.hue},45%,${12 + b.z * 10}%,1)`; ctx.fillRect(x, b.y - b.h, b.w, b.h);
    ctx.fillStyle = 'rgba(255,220,120,.35)'; for (let wy = b.y - b.h + 10; wy < b.y - 10; wy += 18) for (let wx = x + 8; wx < x + b.w - 8; wx += 16) if ((wx * 7 + wy * 3) % 5 < 2) ctx.fillRect(wx, wy, 6, 8); });
  // lanes
  ctx.strokeStyle = 'rgba(58,209,255,.12)'; ctx.lineWidth = 2; ctx.setLineDash([18, 22]); ctx.lineDashOffset = -F.t * F.speed;
  for (let l = 1; l < 3; l++) { const x = F.colX + F.laneW * l; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  ctx.setLineDash([]);
  // speed lines
  ctx.strokeStyle = 'rgba(255,255,255,.07)'; for (let k = 0; k < 6; k++) { const x = F.colX + ((k * 97 + 13) % F.colW); const y = ((F.t * F.speed * 2 + k * 173) % (H + 200)) - 100; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 60); ctx.stroke(); }
  // objects
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  F.objs.forEach(o => { const x = laneX(o.lane) + (o.k === 'bomb' ? Math.sin(F.t * 4 + o.wob) * 8 : 0);
    if (o.k === 'coin') { ctx.font = '26px serif'; ctx.fillText('🪙', x, o.y); }
    else { ctx.font = '38px serif'; ctx.fillText('💣', x, o.y); } });
  // gate
  if (F.gate) drawGate(F.gate);
  // particles
  F.parts.forEach(p => { ctx.globalAlpha = Math.max(0, p.life / p.max); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }); ctx.globalAlpha = 1;
  // hero
  const hx = F.heroX, hy = F.heroY + Math.sin(F.t * 6) * 4;
  const glow = ctx.createRadialGradient(hx, hy, 4, hx, hy, 48); glow.addColorStop(0, F.shield ? 'rgba(58,209,255,.6)' : 'rgba(255,207,58,.45)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(hx, hy, 48, 0, 7); ctx.fill();
  if (F.shield) { ctx.strokeStyle = 'rgba(58,209,255,.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(hx, hy, 38, 0, 7); ctx.stroke(); }
  ctx.font = '52px serif'; ctx.fillText(heroEmoji(), hx, hy);
  if (F.flash > 0) { ctx.fillStyle = `rgba(255,77,109,${F.flash * .6})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
  ctx.restore();
}
function drawGate(g){
  const ctx = F.ctx, pad = 6;
  g.cells.forEach(c => {
    const x = F.colX + F.laneW * c.lane + pad, w = F.laneW - pad * 2, y = g.y, h = g.h;
    if (c.wall) {
      ctx.fillStyle = 'rgba(40,10,20,.85)'; rr(ctx, x, y, w, h, 12); ctx.fill(); ctx.strokeStyle = '#ff4d6d'; ctx.lineWidth = 3; ctx.stroke();
      ctx.font = '34px serif'; ctx.fillStyle = '#fff'; ctx.fillText('⛔', x + w / 2, y + h / 2); return;
    }
    const pulse = .6 + Math.sin(F.t * 5) * .2;
    ctx.fillStyle = 'rgba(14,30,70,.88)'; rr(ctx, x, y, w, h, 14); ctx.fill();
    ctx.shadowColor = '#3ad1ff'; ctx.shadowBlur = 16 * pulse; ctx.strokeStyle = '#3ad1ff'; ctx.lineWidth = 3; ctx.stroke(); ctx.shadowBlur = 0;
    let fs = clamp(F.laneW / 7.5, 13, 22), lines;
    for (let k = 0; k < 6; k++) { ctx.font = `600 ${fs}px Newsreader, Georgia, serif`; lines = wrapLines(ctx, c.text, w - 14); if (lines.length * fs * 1.15 <= h - 12) break; fs -= 2; }
    ctx.fillStyle = '#fff'; const top = y + h / 2 - (lines.length - 1) * fs * 1.15 / 2;
    lines.forEach((ln, k) => ctx.fillText(ln, x + w / 2, top + k * fs * 1.15));
  });
}
function pauseMenu(){
  if (F.paused) return; F.paused = true;
  const box = document.getElementById('mbox'); box.className = 'box ok';
  box.innerHTML = `<h2>⏸ ${esc(UI.pause)}</h2><div class="row" style="margin-top:14px"><button class="btn ghost" id="mq">${esc(UI.quit)}</button><button class="btn" id="mr" style="flex:1">${esc(UI.resume)}</button></div>`;
  document.getElementById('modal').style.display = 'flex';
  document.getElementById('mr').onclick = () => { document.getElementById('modal').style.display = 'none'; box.innerHTML = ''; F.paused = false; F.last = performance.now(); };
  document.getElementById('mq').onclick = () => { stopFlight(); screenMap(); };
}
function stopFlight(){ if (!F) return; F.running = false; window.removeEventListener('resize', F.resize); window.removeEventListener('keydown', F.key); F = null; document.body.style.overflow = ''; }
function endFlight(){ stopFlight(); afterFlight(); }
function afterFlight(){ if (R.order.length) screenSuper(0); else screenPenalties(); }

/* ---------- 3. SUPER SHOT (order) ---------- */
function screenSuper(oi){
  setHome(true, true);
  const it = R.order[oi];
  const toks = shuffle(it.s.split(' ').map((w, j) => ({ w, j }))); let built = [], answered = false;
  $app.innerHTML = `<div class="spread"><h2>⚡ ${esc(UI.superTitle)} ${oi + 1}/${R.order.length}</h2><span class="chip">⚡ × <b id="sc">${R.supers}</b></span></div>
    <p class="muted" style="font-size:15px">${esc(UI.superHint)}</p>
    <div class="card"><div style="font-size:19px;margin-bottom:10px">${esc(it.q)}</div><div class="built" id="built"></div>
    <div class="toks">${toks.map((t, n) => `<button class="tok" data-n="${n}">${esc(t.w)}</button>`).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn ghost small" id="br">${esc(UI.reset)}</button><button class="btn" id="bc" style="flex:1">${esc(UI.check)}</button></div><div id="sfb"></div></div>`;
  const paint = () => {
    document.getElementById('built').innerHTML = built.map((n, p) => `<button class="tok" data-p="${p}">${esc(toks[n].w)}</button>`).join('');
    $app.querySelectorAll('.toks .tok').forEach(t => t.classList.toggle('used', built.includes(+t.dataset.n)));
    $app.querySelectorAll('#built .tok').forEach(t => t.onclick = () => { if (answered) return; built.splice(+t.dataset.p, 1); paint(); });
  };
  $app.querySelectorAll('.toks .tok').forEach(t => t.onclick = () => { if (answered) return; const n = +t.dataset.n; if (!built.includes(n)) { built.push(n); paint(); } });
  document.getElementById('br').onclick = () => { if (!answered) { built = []; paint(); } };
  document.getElementById('bc').onclick = () => {
    if (answered || built.length !== toks.length) return; answered = true;
    const ok = built.map(n => toks[n].w).join(' ') === it.s; R.total++;
    if (ok) { R.correct++; mark(it, true); R.supers++; R.xp += 15; R.coins += 5; sfx('boost'); } else { sfx('bad'); recordMiss(it); }
    document.getElementById('sc').textContent = R.supers;
    document.getElementById('sfb').innerHTML = `<div class="card" style="border:2px solid ${ok ? 'var(--good)' : 'var(--hot)'}"><h3 style="color:${ok ? 'var(--good)' : 'var(--hot)'}">${ok ? '⚡ +1 SUPER SHOT!' : '✘'}</h3>
      <p><i>${esc(it.s)}</i></p><p class="muted">${esc(it.ex)}</p><div style="text-align:right;margin-top:10px"><button class="btn" id="bn">${esc(UI.next)}</button></div></div>`;
    speak(it.s);
    document.getElementById('bn').onclick = () => oi + 1 < R.order.length ? screenSuper(oi + 1) : screenPenalties();
  };
}

/* ---------- 4. PENALTY BOSS ---------- */
function screenPenalties(){
  setHome(true, true);
  const pool = R.all.concat(R.flight).filter((it, k, a) => ['mc','tf','listen','sound'].includes(it.t) && a.findIndex(x => x.qid === it.qid) === k);
  const missed = shuffle(pool.filter(it => R.missedIds.includes(it.qid)));
  const rest = shuffle(pool.filter(it => !R.missedIds.includes(it.qid)));
  const kicks = missed.concat(rest).slice(0, 5);
  let k = 0, busy = false; R.goals = 0; R.shots = kicks.length; const res = [];
  document.body.style.overflow = 'hidden';
  $app.innerHTML = `<div id="pen"><div class="stadium"></div>
    <div class="ptop"><div class="spread mono"><span>${R.T.vemoji} BOSS: ${esc(R.T.villain)}</span><span class="dots" id="dots"></span><span>⚡ <b id="psup">${R.supers}</b></span></div>
    <div id="qtext" style="margin-top:6px"><div class="t" id="pq"></div><button class="spk" id="pspk">🔊</button></div></div>
    <div id="goalbox"></div><div id="keeper" aria-hidden="true">🧤</div><div id="shooter" aria-hidden="true">${heroEmoji()}</div><div id="ball">${ballEmoji()}</div><div id="penBig"></div>
    <div id="penBottom"><button class="btn blue" id="bSuper">${esc(UI.useSuper)}</button></div></div>`;
  const goal = document.getElementById('goalbox'), keeper = document.getElementById('keeper'), ball = document.getElementById('ball'), shooter = document.getElementById('shooter');
  function layout(){
    const pt = document.querySelector('#pen .ptop').getBoundingClientRect();
    goal.style.top = (pt.bottom + 14) + 'px';
    const gb = goal.getBoundingClientRect();
    keeper.style.top = (gb.bottom - keeper.offsetHeight * .9) + 'px'; keeper.style.bottom = 'auto';
    const by = Math.min(window.innerHeight - 140, gb.bottom + (window.innerHeight - gb.bottom) * .45);
    ball.dataset.y = by; shooter.style.left = '50%'; shooter.style.top = by + 'px';
    if (!busy) { ball.style.transition = 'none'; ball.style.left = '50%'; ball.style.top = by + 'px'; ball.style.transform = 'translate(-50%,0) scale(1)'; }
  }
  window.onresize = layout;
  const dots = () => { document.getElementById('dots').innerHTML = kicks.map((_, j) => `<span class="${res[j] === true ? 'g' : res[j] === false ? 's' : ''}"></span>`).join(''); };
  function setup(){
    busy = false; const it = kicks[k];
    let opts;
    if (it.t === 'tf') opts = [{ text: 'TRUE', ok: it.a === true }, { text: 'FALSE', ok: it.a === false }];
    else { const wrong = shuffle(it.opts.map((o, j) => j).filter(j => j !== it.a)).slice(0, 3); opts = shuffle([it.a, ...wrong]).map(j => ({ text: it.opts[j], ok: j === it.a })); }
    const two = opts.length === 2; const pos = two ? [0, 1] : opts.length === 3 ? shuffle([0, 1, 2, 3]).slice(0, 3) : [0, 1, 2, 3];
    goal.innerHTML = opts.map((o, j) => `<button class="corner c${pos[j]} ${two ? 'two' : ''}" data-ok="${o.ok ? 1 : 0}" data-c="${pos[j]}"><span class="lbl">${esc(o.text)}</span></button>`).join('');
    const pq = document.getElementById('pq');
    pq.innerHTML = it.t === 'listen' ? esc(UI.listenShot) : it.t === 'sound' ? esc(UI.soundGate) + ' <b style="color:var(--accent)">' + esc(it.say) + '</b>' : it.t === 'tf' ? esc(it.q) + ' <span class="mono" style="color:var(--accent2)">TRUE / FALSE?</span>' : qHtml(it.q);
    document.getElementById('pspk').onclick = () => speak(it.t === 'listen' || it.t === 'sound' ? it.say : it.q);
    if (it.t === 'listen' || it.t === 'sound') setTimeout(() => speak(it.say), 300);
    keeper.style.transform = 'translateX(-50%)'; shooter.classList.remove('kick');
    document.getElementById('bSuper').disabled = R.supers <= 0 || opts.length <= 2;
    dots(); layout();
    goal.querySelectorAll('.corner').forEach(b => b.onclick = () => shoot(b, it));
  }
  document.getElementById('bSuper').onclick = () => {
    if (busy || R.supers <= 0) return;
    const wrongs = shuffle(Array.from(goal.querySelectorAll('.corner[data-ok="0"]:not(.dead)')));
    if (wrongs.length < 2) return;
    wrongs.slice(0, 2).forEach(b => b.classList.add('dead'));
    R.supers--; document.getElementById('psup').textContent = R.supers; document.getElementById('bSuper').disabled = true; sfx('boost'); toast('⚡ SUPER SHOT!');
  };
  function shoot(btn, it){
    if (busy) return; busy = true;
    const ok = btn.dataset.ok === '1', c = +btn.dataset.c;
    // the hero kicks, and the ball flies to the exact spot of the chosen answer
    const gb = goal.getBoundingClientRect(), bb = (btn.querySelector('.lbl') || btn).getBoundingClientRect();
    const tx = bb.left + bb.width / 2, ty = bb.top + bb.height / 2;
    shooter.classList.add('kick');
    setTimeout(() => {
      const bs = ball.getBoundingClientRect().height * .55;
      ball.style.transition = 'all .5s cubic-bezier(.25,.8,.35,1)'; ball.style.left = tx + 'px'; ball.style.top = (ty - bs / 2) + 'px'; ball.style.transform = 'translate(-50%,0) scale(.55) rotate(540deg)';
    }, 150);
    setTimeout(() => { const r = document.createElement('span'); r.className = 'ripple'; r.style.left = (tx - gb.left - goal.clientLeft) + 'px'; r.style.top = (ty - gb.top - goal.clientTop) + 'px'; goal.appendChild(r); setTimeout(() => r.remove(), 800); }, 640);
    const side = c % 2 === 0 ? -1 : 1, high = c < 2;
    const diveSide = ok ? -side : side;
    setTimeout(() => { keeper.style.transform = `translateX(calc(-50% + ${diveSide * gb.width * .3}px)) translateY(${high ? -gb.height * .35 : 0}px) rotate(${diveSide * 70}deg)`; }, 120);
    setTimeout(() => {
      btn.classList.add(ok ? 'ok' : 'no'); if (!ok) goal.querySelector('.corner[data-ok="1"]').classList.add('ok');
      res[k] = ok; R.total++;
      if (ok) { R.goals++; R.correct++; mark(it, true); R.xp += 15; R.coins += 10; sfx('goal'); speak(fullSay(it)); }
      else { sfx('bad'); recordMiss(it); }
      const big = document.getElementById('penBig'); big.textContent = ok ? UI.goal : UI.saved; big.style.color = ok ? 'var(--accent)' : 'var(--hot)';
      big.classList.remove('show'); void big.offsetWidth; big.classList.add('show'); dots();
      if (!ok) {
        const mb = document.createElement('div'); mb.id = 'modal'; mb.style.display = 'flex';
        mb.innerHTML = `<div class="box"><div class="spread"><h2 style="color:var(--hot)">${esc(UI.saved)}</h2><button class="spk" id="mspk">🔊</button></div>
          <p><span class="muted">${esc(UI.rightAnswer)}</span> <b style="color:var(--good);font-size:22px">${esc(answerText(it))}</b></p>
          ${it.t !== 'listen' && it.t !== 'sound' ? `<p style="margin-top:6px"><i>${esc(fullSay(it))}</i></p>` : ''}<p style="margin-top:8px">${esc(it.ex)}</p>
          <div style="text-align:right;margin-top:12px"><button class="btn" id="mgo">${esc(UI.next)}</button></div></div>`;
        setTimeout(() => { document.getElementById('pen').appendChild(mb); document.getElementById('mspk').onclick = () => speak(fullSay(it)); speak(fullSay(it));
          document.getElementById('mgo').onclick = () => { mb.remove(); advance(); }; }, 900);
      } else setTimeout(advance, 1500);
    }, 680);
  }
  function advance(){ k++; if (k < kicks.length) setup(); else { window.onresize = null; document.body.style.overflow = ''; screenResult(); } }
  setup();
}

/* ---------- RESULT ---------- */
// The result shows at once; saving runs in the background. The server decides the
// final stars, XP and coins, and the screen is updated when its answer arrives.
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { kind: 'network' })), ms))]);
function screenResult(){
  setHome(true, false);
  document.body.style.overflow = '';
  const run = { level: R.i + 1, correct: R.correct, total: Math.max(1, R.total), goals: R.goals, shots: R.shots,
    crashed: R.crashed, xp: R.xp, coins: R.coins, answers: R.answers, duration: Math.round((Date.now() - R.t0) / 1000) };
  const pct = Math.round(100 * run.correct / run.total), won = !R.crashed && R.goals >= 3;
  const stars = !won ? 0 : pct >= 90 ? 3 : pct >= 70 ? 2 : 1;   // same rule as the server
  const title = R.crashed ? UI.crash : won ? UI.win : UI.lose;
  const rev = R.wrongItems.map(it => `<li><b>${esc(it.t === 'order' ? '' : (it.t === 'listen' || it.t === 'sound' ? '🔊 ' + it.say : it.q))}</b> → <span style="color:var(--good)">${esc(answerText(it))}</span><br><span class="muted" style="font-size:15px">${esc(it.ex)}</span></li>`).join('');
  $app.innerHTML = `<div id="resHud">${hud()}</div>
  <div class="card" style="text-align:center">
    <div style="font-size:64px">${R.crashed ? '💥' : won ? '🏆' : '⚽'}</div>
    <h1 style="font-size:clamp(40px,9vw,64px)">${esc(title)}</h1>
    ${R.crashed ? `<p>${esc(UI.crashText)}</p>` : !won ? `<p>${esc(UI.loseText)}</p>` : ''}
    <div class="big-stars" id="resStars">${starStr(stars)}</div>
    <p class="mono" style="margin-top:8px">${esc(UI.goals)}: ${R.goals}/${R.shots || 5} · ${R.correct}/${R.total} (${pct}%) · 🔥 ${R.bestStreak}<span id="resGain"></span></p>
    <div id="saveBox" class="mono muted" style="min-height:24px;margin-top:6px">${esc(UI.saving)}</div>
  </div>
  ${rev ? `<div class="card"><div class="mono muted">${esc(UI.review)}</div><ul class="rev" style="padding-left:20px;margin-top:6px">${rev}</ul></div>` : ''}
  <div class="row"><button class="btn ghost" id="bMap">${esc(UI.back)}</button><button class="btn blue" id="bAgain" style="flex:1">${esc(UI.retry)}</button>
  ${R.i + 1 < LEVELS.length ? `<button class="btn" id="bNext" style="flex:1">LEVEL ${R.i + 2} ▶</button>` : ''}</div>`;
  document.getElementById('bMap').onclick = screenMap;
  document.getElementById('bAgain').onclick = () => startRun(R.i);
  const bn = document.getElementById('bNext'); if (bn) bn.onclick = () => screenIntro(R.i + 1);
  saveRun(run);
}
async function saveRun(run){
  const box = () => document.getElementById('saveBox');
  try {
    const res = await withTimeout(DB.finishLevel(GAME, run), 15000);
    applyState(res.state);
    if (!box()) return;                     // the player already left this screen
    document.getElementById('resStars').textContent = starStr(res.stars);
    document.getElementById('resGain').textContent = ` · ⚡ +${res.xp_gained} XP · 🪙 +${res.coins_gained}`;
    document.getElementById('resHud').innerHTML = hud();
    box().innerHTML = `<span style="color:var(--good)" id="savedOk">${esc(UI.savedOk)}</span>`;
  } catch(e) {
    if (!box()) return;
    const msg = e.kind === 'tooFast' ? UI.errTooFast : e.kind === 'network' ? UI.errNet : UI.saveFail;
    box().innerHTML = `<span class="err" id="saveErr">${esc(msg)}</span> ${e.kind === 'tooFast' ? '' : `<button class="btn small blue" id="bRetrySave">${esc(UI.retrySave)}</button>`}`;
    const br = document.getElementById('bRetrySave'); if (br) br.onclick = () => { box().textContent = UI.saving; saveRun(run); };
  }
}

/* ===================== SHOP / BOARD ===================== */
function screenShop(){
  setHome(true, false);
  const items = TH.shop.map(s => { const own = P.owned.includes(s.id), eq = P.eq[s.kind] === s.id;
    return `<div class="item ${eq ? 'eq' : ''}"><div class="ic">${s.icon}</div><div class="osw" style="font-size:16px">${esc(s.name)}</div>
      <div class="mono" style="margin:6px 0">🪙 ${s.price}</div>
      ${own ? `<button class="btn small ${eq ? 'ghost' : 'blue'}" data-eq="${s.id}">${esc(eq ? UI.equipped : UI.equip)}</button>` : `<button class="btn small" data-buy="${s.id}" ${P.coins < s.price ? 'disabled' : ''}>${esc(UI.buy)}</button>`}</div>`; }).join('');
  $app.innerHTML = `${hud()}<div class="card"><h2>🛒 ${esc(UI.shop)}</h2><p class="muted" style="margin:6px 0 12px">${esc(UI.noMoney)}</p><div class="shopgrid">${items}</div></div>
    <button class="btn ghost" id="bMap">${esc(UI.back)}</button><div class="status" id="status"></div>`;
  paintStatus();
  $app.querySelectorAll('[data-buy]').forEach(b => b.onclick = async () => { const s = TH.shop.find(x => x.id === b.dataset.buy);
    if (!s || P.coins < s.price) return; b.disabled = true;
    try { applyState(await DB.buy(GAME, s.id)); sfx('boost'); saveStatus = UI.savedOk; } catch(e) { saveStatus = UI.saveFail; }
    screenShop(); });
  $app.querySelectorAll('[data-eq]').forEach(b => b.onclick = async () => { const s = TH.shop.find(x => x.id === b.dataset.eq);
    P.eq[s.kind] = P.eq[s.kind] === s.id ? null : s.id; screenShop(); await savePrefs(); });
  document.getElementById('bMap').onclick = screenMap;
}
async function screenBoard(){
  setHome(true, false);
  $app.innerHTML = `${hud()}<div class="card"><h2>🏆 ${esc(UI.board)}</h2><p class="muted">…</p></div>`;
  let list = []; try { list = await DB.leaderboard(GAME); } catch(e) { list = [{ nick: P.nick, xp: P.xp, stars: 0 }]; }
  const rows = list.slice(0, 50).map((x, i) => `<tr class="${(x.nick || '').toLowerCase() === P.nick.toLowerCase() ? 'me' : ''}"><td>${['🥇','🥈','🥉'][i] || i + 1}</td><td>${esc(x.nick)}</td><td>${esc(rankOf(x.xp || 0))}</td><td>${x.xp || 0}</td><td>★ ${x.stars || 0}</td></tr>`).join('');
  $app.innerHTML = `${hud()}<div class="card"><h2>🏆 ${esc(UI.board)}</h2><table><tr><th>#</th><th>Nick</th><th>${esc(UI.rank)}</th><th>XP</th><th>★</th></tr>${rows}</table></div>
    <button class="btn ghost" id="bMap">${esc(UI.back)}</button>`;
  document.getElementById('bMap').onclick = screenMap;
}

/* ===================== BOOT ===================== */
// read-only view of the running level for the automated tests
if (window.EG_DB === 'demo') window.EG_TEST_HOOK = { get F(){ return F; }, get R(){ return R; }, get P(){ return P; } };
window.addEventListener('error', e => { if (DB) DB.logError(GAME, (e.message || 'error') + ' @' + (e.lineno || '')); });
window.addEventListener('unhandledrejection', e => { if (DB) DB.logError(GAME, 'promise: ' + ((e.reason && e.reason.message) || e.reason)); });
try {
  DB = await getDb();
  if (await DB.session()) await enter(); else screenLogin();
} catch(e) {
  $app.innerHTML = `<div class="card" style="max-width:460px;margin:40px auto"><h2>⚠</h2><p>${esc(UI.errNet)}</p><button class="btn" onclick="location.reload()">↻</button></div>`;
}
