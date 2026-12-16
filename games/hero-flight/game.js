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

/* ===================== SPRITES (Kenney, CC0) ===================== */
// Pictures from assets/kenney. If one does not load, the game draws the old emoji instead.
const KP = '../../assets/kenney/new-platformer-pack/Tiles/';
const SPR = {};
const sprite = (k, file) => { const im = new Image(); im.src = KP + file; SPR[k] = im; };
[['coin', 'coin_gold.png'], ['bomb', 'bomb.png'],
 ['star', 'star.png'], ['heart', 'hud_heart.png'], ['heartEmpty', 'hud_heart_empty.png'], ['hudCoin', 'hud_coin.png']].forEach(a => sprite(...a));
const ready = k => SPR[k] && SPR[k].complete && SPR[k].naturalWidth > 0;
const imgTag = (k, alt, cls = 'ico') => `<img class="${cls}" src="${SPR[k].src}" alt="${alt}">`;
const coinIcon = () => XMAS ? SEASON.currency : imgTag('hudCoin', '🪙');   // at Christmas the coins are presents
const heartsHtml = n => Array.from({ length: 3 }, (_, k) => imgTag(k < n ? 'heart' : 'heartEmpty', k < n ? '❤️' : '🖤', 'ico heart')).join('');

/* ===================== SEASON (Christmas etc.) ===================== */
// A season from theme.json is on between its from and to dates (MM-DD, may wrap the new year).
// ?theme=xmas or ?theme=none in the address overrides the date (for previews and tests).
function pickSeason(){
  const list = TH.seasons || [], q = new URLSearchParams(location.search).get('theme');
  if (q) return list.find(s => s.id === q) || null;
  const d = window.EG_DATE ? new Date(window.EG_DATE) : new Date();
  const md = String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return list.find(s => s.from <= s.to ? md >= s.from && md <= s.to : md >= s.from || md <= s.to) || null;
}
const SEASON = pickSeason();
const CUR = SEASON && SEASON.currency || '🪙';
if (SEASON) { document.body.classList.add('season-' + SEASON.id); if (SEASON.good) TH.good = SEASON.good; }
const XMAS = !!SEASON && SEASON.id === 'xmas';

/* ===================== SPEECH + SOUND ===================== */
let VOICE = null;
function pickVoice(){ const vs = speechSynthesis.getVoices();
  VOICE = vs.find(v => v.lang === 'en-GB' && /Google|Natural|Libby|Sonia|Ryan|Daniel|Serena/i.test(v.name)) || vs.find(v => v.lang === 'en-GB') || vs.find(v => /^en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null; }
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function speak(t){
  if (!('speechSynthesis' in window) || !t) return; speechSynthesis.cancel();
  const bg = /[а-яА-Я]/.test(t), u = new SpeechSynthesisUtterance(t.replace(/___/g, bg ? 'празно' : 'blank'));
  if (bg) { u.lang = 'bg-BG'; const v = speechSynthesis.getVoices().find(v => /^bg/i.test(v.lang)); if (v) u.voice = v; }
  else { u.lang = 'en-GB'; if (VOICE) u.voice = VOICE; }
  u.rate = .92; speechSynthesis.speak(u);
}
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
    <div style="font-size:70px">🦸⚡${SEASON ? SEASON.titleIcon : ''}</div>
    <h1>${esc(TH.title)}</h1>${SEASON ? `<div class="greet" id="greet">${esc(SEASON.greeting)}</div>` : ''}
    <div class="mono" style="color:var(--accent2);margin-top:6px">${esc(TH.subtitle)}</div>
  </div>
  <div class="card" style="max-width:460px;margin:20px auto">
    <p style="margin-bottom:14px">${esc(TH.story)}</p>
    <label for="nick">${esc(UI.nick)}</label><input id="nick" maxlength="20" autocomplete="username" autocapitalize="off">
    <label for="code">${esc(UI.code)}</label><input id="code" maxlength="30" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="tiger-1234">
    <div class="err" id="err" role="alert">${esc(msg || '')}</div>
    <button class="btn" id="bIn" style="width:100%">${esc(UI.login)}</button>
    <p class="muted" style="font-size:15px;margin-top:12px">${esc(UI.loginHint)}</p>
    <p style="font-size:15px;margin-top:6px"><a href="../../parents/" id="parentsLink" style="color:var(--accent2)">${esc(UI.parents)}</a></p>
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
    <div class="row"><span class="chip">⚡ <b>${P.xp}</b> XP</span><span class="chip">${coinIcon()} <b>${P.coins}</b></span></div></div>`;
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
    <div><div class="mono muted">${esc(TH.subtitle)}</div><h2 style="font-size:38px">${esc(TH.title)} ${SEASON ? SEASON.titleIcon : ''}</h2></div>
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
  <div class="card"><div class="qrow"><div class="mono muted">${esc(UI.theory)}</div><div class="qbtns">${spkBtn(L.intro, 'lg')}${trBtn()}</div></div><p>${esc(L.intro)}${trLine(L.intro_tr)}</p></div>
  <div class="card"><div class="mono muted" style="margin-bottom:6px">${esc(UI.howTo)}</div><p>✈ ${esc(UI.howFlight)}</p><p style="margin-top:6px">⚽ ${esc(UI.howBoss)}</p></div>
  <div class="row"><button class="btn ghost" id="bBack">${esc(UI.back)}</button><button class="btn" id="bGo" style="flex:1;font-size:24px">${esc(UI.start)}</button></div>`;
  document.getElementById('bBack').onclick = screenMap;
  document.getElementById('bGo').onclick = () => startRun(i);
  $app.querySelectorAll('[data-tr]').forEach(b => b.onclick = () => { setTr(!TR); screenIntro(i); });
  $app.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
}

/* ===================== RUN (one level) ===================== */
// A level is one list of steps: match pairs, flight gates, word order and 5 penalties.
// The player can skip forward and go back to any step to answer it again.
// XP and coins for a step are given only the first time it is answered right.
let R = null, F = null;
const FLIGHT_T = ['mc', 'tf', 'listen', 'sound'];
let TR = (() => { try { return localStorage.getItem('eg-tr') === '1'; } catch(e) { return false; } })();
function setTr(on){ TR = on; try { localStorage.setItem('eg-tr', on ? '1' : '0'); } catch(e) {} }

function startRun(i){
  const L = LEVELS[i];
  const items = L.items.map((it, k) => Object.assign({ qid: L.id + '-' + (k + 1) }, it));
  let flight = items.filter(it => FLIGHT_T.includes(it.t));
  if (L.boss) {
    const pool = []; LEVELS.slice(0, i).forEach(LL => LL.items.forEach((it, k) => { if (FLIGHT_T.includes(it.t)) pool.push(Object.assign({ qid: LL.id + '-' + (k + 1) }, it)); }));
    flight = flight.concat(shuffle(pool).slice(0, 6));
  }
  const steps = [
    ...items.filter(it => it.t === 'match').map(it => ({ ph: 'match', it })),
    ...flight.map(it => ({ ph: 'flight', it })),
    ...items.filter(it => it.t === 'order').map(it => ({ ph: 'order', it })),
    ...[0, 1, 2, 3, 4].map(k => ({ ph: 'pen', k })),
  ];
  R = { i, L, T: TH.levels[i], steps, all: items, flight, res: {}, paid: {}, kicks: null, cur: 0, hearts: 3,
        missedIds: [], wrongItems: [], answers: [], t0: Date.now(), coins: 0, xp: 0, supers: 0, bestStreak: 0, crashed: false };
  go(0);
}
function mark(it, ok){ if (R.answers.length < 100) R.answers.push({ q: it.qid, ok }); }
function recordMiss(it){ mark(it, false); if (!R.missedIds.includes(it.qid)) { R.missedIds.push(it.qid); R.wrongItems.push(it); } }
// the latest answer of a step counts; returns true when this is its first right answer
function answer(n, ok, it, xp, coins){
  R.res[n] = ok;
  if (!ok) { recordMiss(it); return false; }
  mark(it, true);
  if (R.paid[n]) return false;
  R.paid[n] = true; R.xp += xp; R.coins += coins; return true;
}
function go(n){
  try { speechSynthesis.cancel(); } catch(e) {}
  if (n < 0) n = 0;
  if (n >= R.steps.length) { if (F) stopFlight(); finishPrompt(); return; }
  R.cur = n;
  const ph = R.steps[n].ph;
  if (ph !== 'flight' && F) stopFlight();
  if (ph === 'match') screenPower(n);
  else if (ph === 'flight') { if (F) flightLoad(n); else startFlight(n); }
  else if (ph === 'order') screenSuper(n);
  else screenPenalties(n);
}
function finishPrompt(){
  const open = R.steps.map((s, n) => n).filter(n => !(n in R.res));
  if (!open.length) { finishRun(false); return; }
  setHome(true, true);
  document.body.style.overflow = '';
  $app.innerHTML = `<div class="card" style="max-width:540px;margin:40px auto;text-align:center" id="skipped">
    <h2>${esc(UI.skippedTitle.replace('{n}', open.length))}</h2><p class="muted" style="margin-top:6px">${esc(UI.skippedText)}</p>
    <div class="row" style="margin-top:16px;justify-content:center"><button class="btn blue" id="bOpen">${esc(UI.skippedGo)}</button><button class="btn" id="bFin">${esc(UI.finish)}</button></div></div>`;
  document.getElementById('bOpen').onclick = () => go(open[0]);
  document.getElementById('bFin').onclick = () => finishRun(false);
}
function finishRun(crashed){
  if (F) stopFlight();
  const pens = R.steps.map((s, n) => n).filter(n => R.steps[n].ph === 'pen');
  R.crashed = !!crashed;
  R.total = R.steps.length;
  R.correct = Object.values(R.res).filter(Boolean).length;
  R.goals = pens.filter(n => R.res[n] === true).length;
  R.shots = pens.length;
  screenResult();
}

/* ---------- shared pieces: step navigation, translation, sound ---------- */
function navBar(n){
  const st = n in R.res ? (R.res[n] ? ' ✓' : ' ✘') : '';
  return `<div class="nav"><button class="btn ghost small" data-nav="-1" ${n === 0 ? 'disabled' : ''}>◀ ${esc(UI.prev)}</button>
    <span class="mono muted" id="stepNo">${n + 1}/${R.steps.length}${st}</span>
    <button class="btn ghost small" data-nav="1">${esc(UI.skip)} ▶</button></div>`;
}
const trBtn = () => `<button class="trbtn ${TR ? 'on' : ''}" data-tr aria-pressed="${TR}">🌐 ${esc(TR ? UI.trOff : UI.trOn)}</button>`;
const trLine = t => TR && t ? `<div class="tr">${esc(t)}</div>` : '';
const isBg = t => /[а-яА-Я]/.test(t || '');
const spkBtn = (text, cls = 'sm') => text ? `<span class="spk ${cls}" role="button" tabindex="0" data-say="${esc(text)}" aria-label="🔊">🔊</span>` : '';
function wireCommon(root, n, rerender){
  root.querySelectorAll('[data-nav]').forEach(b => b.onclick = e => { e.stopPropagation(); go(n + +b.dataset.nav); });
  root.querySelectorAll('[data-tr]').forEach(b => b.onclick = e => { e.stopPropagation(); setTr(!TR); rerender(); });
  root.querySelectorAll('[data-say]').forEach(b => b.onclick = e => { e.stopPropagation(); e.preventDefault(); speak(b.dataset.say); });
}
const listenTitle = it => it.t === 'listen' ? UI.listenGate : it.t === 'sound' ? UI.soundGate : it.t === 'tf' ? UI.tf : '';
function questionHtml(it, listenText){
  if (it.t === 'listen') return esc(listenText || UI.listenGate);
  if (it.t === 'sound') return esc(UI.soundGate) + ' <b style="color:var(--accent)">' + esc(it.say) + '</b>';
  if (it.t === 'tf') return '<span class="mono" style="color:var(--accent2)">' + esc(UI.tf) + '</span><br>' + esc(it.q) + trLine(it.q_tr);
  return qHtml(it.q) + trLine(it.q_tr);
}
// what the 🔊 next to a question reads: the question and then every answer
function questionSay(it, opts){
  if (it.t === 'listen' || it.t === 'sound') return it.say;
  return (it.q || '').replace(/___/g, 'blank') + (opts && opts.length ? '. ' + opts.map(o => o.text).join('. ') : '');
}

/* ---------- 1. POWER-UP (match) ---------- */
function screenPower(n){
  setHome(true, true);
  document.body.style.overflow = '';
  const it = R.steps[n].it; const left = shuffle(it.pairs.map((p, j) => j)), right = shuffle(it.pairs.map((p, j) => j));
  const ptr = it.pairs_tr || [];
  let sel = null, done = 0, wrong = false;
  const cell = (side, j) => { const t = it.pairs[j][side === 'L' ? 0 : 1], tt = (ptr[j] || [])[side === 'L' ? 0 : 1];
    return `<button class="mt" data-s="${side}" data-j="${j}"><span class="mtx">${esc(t)}${trLine(tt)}</span>${spkBtn(t)}</button>`; };
  $app.innerHTML = `<div class="spread"><h2>⚡ ${esc(UI.powerTitle)}</h2><span class="chip">${R.T.icon} ${esc(R.T.name)}</span></div>
    ${navBar(n)}
    <p class="muted" style="font-size:15px">${esc(UI.powerHint)}</p>
    <div class="card"><div class="qrow"><div style="font-size:19px;flex:1">${esc(it.q)}${trLine(isBg(it.q) ? it.q_tr : null)}</div>${trBtn()}</div><div class="meter"><i id="pm"></i></div>
    <div class="match"><div class="col">${left.map(j => cell('L', j)).join('')}</div>
    <div class="col">${right.map(j => cell('R', j)).join('')}</div></div></div>`;
  wireCommon($app, n, () => screenPower(n));
  $app.querySelectorAll('.mt').forEach(b => b.onclick = () => {
    if (b.classList.contains('done')) return;
    const j = +b.dataset.j;
    if (b.dataset.s === 'L') { $app.querySelectorAll('.mt[data-s="L"]').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); sel = j; speak(it.pairs[j][0]); return; }
    if (sel == null) return;
    const lb = $app.querySelector(`.mt[data-s="L"][data-j="${sel}"]`);
    if (j === sel) {
      lb.classList.remove('sel'); lb.classList.add('done'); b.classList.add('done'); done++; sfx('coin');
      speak(it.pairs[j][0] + ', ' + it.pairs[j][1]); document.getElementById('pm').style.width = (100 * done / it.pairs.length) + '%'; sel = null;
      if (done === it.pairs.length) { answer(n, !wrong, it, 5 * it.pairs.length, 2 * it.pairs.length); setTimeout(() => { if (R && R.cur === n) go(n + 1); }, 900); }
    } else { sfx('bad'); b.classList.add('shake'); setTimeout(() => b.classList.remove('shake'), 400); wrong = true; recordMiss(it); }
  });
}

/* ---------- 2. FLIGHT (canvas runner) ---------- */
function startFlight(n){
  setHome(true, true);
  document.body.style.overflow = 'hidden';
  $app.innerHTML = `<div id="game"><canvas id="cv"></canvas>
    <div id="qpanel"><div class="top"><span>${R.T.icon} ${esc(R.T.name)}</span><span class="boostTag" id="boost"></span>
      <span>${coinIcon()} <b id="qc">0</b></span><span class="hearts" id="hearts"></span></div>
      <div id="qtext"><div class="t" id="qt"></div><div class="qbtns"><span id="qspkWrap"></span><span id="qtrWrap"></span></div></div>
      <div id="qnav"></div></div>
    <button class="btn ghost small" id="pauseBtn" style="background:rgba(10,16,40,.88)">❚❚</button><div id="modal"><div class="box" id="mbox"></div></div></div>`;
  const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
  F = { cv, ctx, W: 0, H: 0, dpr: 1, lane: 1, heroX: 0, streak: 0, step: n, gate: null, objs: [], parts: [], bg: [], stars: [],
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
  paintHud(); flightLoad(n); F.last = performance.now(); requestAnimationFrame(loop);
}
const laneX = l => F.colX + F.laneW * (l + .5);
function flightLoad(n){
  R.cur = n; F.step = n; F.gate = null; F.pending = null;
  const it = R.steps[n].it;
  // answers for the gates (max 3), with translations
  let opts;
  if (it.t === 'tf') opts = [{ text: 'TRUE', tr: 'ВЯРНО', ok: it.a === true }, { text: 'FALSE', tr: 'НЕВЯРНО', ok: it.a === false }];
  else { const wrong = shuffle(it.opts.map((o, j) => j).filter(j => j !== it.a)).slice(0, 2); opts = shuffle([it.a, ...wrong]).map(j => ({ text: it.opts[j], tr: (it.opts_tr || [])[j], ok: j === it.a })); }
  opts = shuffle(opts);
  const paint = () => {
    document.getElementById('qt').innerHTML = questionHtml(it);
    document.getElementById('qspkWrap').innerHTML = spkBtn(questionSay(it, it.t === 'listen' ? null : opts), 'lg');
    document.getElementById('qtrWrap').innerHTML = trBtn();
    document.getElementById('qnav').innerHTML = navBar(n);
    wireCommon(document.getElementById('qpanel'), n, paint);
  };
  paint();
  if (it.t === 'listen' || it.t === 'sound') setTimeout(() => speak(it.say), 250);
  const lanes = opts.length === 3 ? [0, 1, 2] : [0, 2];
  const cells = opts.map((o, k) => Object.assign({ lane: lanes[k] }, o));
  if (opts.length === 2) cells.push({ lane: 1, wall: true });
  const words = (it.q || '').split(/\s+/).length + opts.reduce((s, o) => s + o.text.split(/\s+/).length, 0);
  const T = clamp(3.2 + words * .26, 4.5, 11) * [1.4, 1, .72][P.speed == null ? 1 : P.speed] * (TR ? 1.25 : 1);
  F.waitGate = .7; F.pending = { it, cells, T };
}
function resolveGate(){
  const g = F.gate; F.gate = null;
  const cell = g.cells.find(c => c.lane === F.lane);
  const it = g.it, n = F.step;
  if (cell && cell.ok) {
    F.streak++; R.bestStreak = Math.max(R.bestStreak, F.streak);
    const m = mult(), xp = 10 * m;
    const first = answer(n, true, it, xp, 3 * m);
    if (F.streak === 3 || F.streak === 6) { sfx('boost'); toast('BOOST ×' + mult() + '!'); } else { sfx('good'); toast(rnd(TH.good) + (first ? ' +' + xp : '')); }
    if (F.streak === 5) { F.shield = true; toast('🛡️ SHIELD!'); }
    burst(laneX(F.lane), F.heroY - 20, '#3dff9a', 26); starBurst(laneX(F.lane), F.heroY - 20);
    setTimeout(() => speak(fullSay(it)), 120);
    paintHud();
    const nextIsFlight = R.steps[n + 1] && R.steps[n + 1].ph === 'flight';
    if (nextIsFlight) go(n + 1); else { F.pending = null; setTimeout(() => { if (F && F.step === n) go(n + 1); }, 900); }
  } else {
    F.streak = 0; R.hearts--; F.shake = .5; F.flash = .4; sfx('bad'); answer(n, false, it);
    burst(F.heroX, F.heroY, '#ff4d6d', 30); paintHud();
    F.paused = true;
    const box = document.getElementById('mbox'); box.className = 'box';
    box.innerHTML = `<div class="spread"><h2 style="color:var(--hot)">✘ ${esc(cell && !cell.wall ? UI.wrong : UI.missed)}</h2><button class="spk" id="mspk">🔊</button></div>
      <p style="margin-top:6px"><span class="muted">${esc(UI.rightAnswer)}</span> <b style="color:var(--good);font-size:22px">${esc(answerText(it))}</b></p>
      ${it.t !== 'listen' && it.t !== 'sound' ? `<p style="margin-top:6px"><i>${esc(fullSay(it))}</i></p>` : ''}
      <p style="margin-top:8px">${esc(it.ex)}</p>
      <div class="row" style="justify-content:flex-end;margin-top:14px">${R.hearts > 0 ? `<button class="btn ghost" id="mretry">↺ ${esc(UI.tryAgain)}</button>` : ''}<button class="btn" id="mgo">${esc(R.hearts > 0 ? UI.next : UI.crash)}</button></div>`;
    document.getElementById('modal').style.display = 'flex';
    document.getElementById('mspk').onclick = () => speak(fullSay(it));
    setTimeout(() => speak(fullSay(it)), 200);
    const close = () => { document.getElementById('modal').style.display = 'none'; box.innerHTML = ''; };
    document.getElementById('mgo').onclick = () => { close(); if (R.hearts <= 0) { finishRun(true); return; } F.paused = false; F.last = performance.now(); go(n + 1); };
    const mr = document.getElementById('mretry');
    if (mr) mr.onclick = () => { close(); F.paused = false; F.last = performance.now(); flightLoad(n); };
  }
}
function newBuilding(y){ const side = Math.random() < .5; const w = 40 + Math.random() * 90;
  return { x: side ? Math.random() * .22 : .78 + Math.random() * .22, y, w, h: 50 + Math.random() * 140, hue: 220 + Math.random() * 40, z: .4 + Math.random() * .5 }; }
function paintHud(){
  document.getElementById('hearts').innerHTML = heartsHtml(R.hearts);
  document.getElementById('qc').textContent = R.coins;
  const m = mult(); document.getElementById('boost').textContent = (F.shield ? '🛡️ ' : '') + (m > 1 ? 'BOOST ×' + m : (F.streak ? '🔥 ' + F.streak : ''));
}
const mult = () => F.streak >= 6 ? 3 : F.streak >= 3 ? 2 : 1;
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
function burst(x, y, color, n){ for (let k = 0; k < n; k++) { const a = Math.random() * Math.PI * 2, s = 80 + Math.random() * 260; F.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: .6, max: .6, color, r: 3 + Math.random() * 4 }); } }
// a few spinning stars fly out of a right answer
function starBurst(x, y){ for (let k = 0; k < 7; k++) { const a = -Math.PI / 2 + (k - 3) * .38, s = 220 + Math.random() * 120;
  F.parts.push({ star: true, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: .8, max: .8, rot: Math.random() * 6, r: 14 + Math.random() * 8 }); } }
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
  const grd = ctx.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, XMAS ? '#0b1a3e' : '#0a1238'); grd.addColorStop(1, XMAS ? '#102347' : '#1a0b2e'); ctx.fillStyle = grd; ctx.fillRect(-20, -20, W + 40, H + 40);
  if (XMAS) { ctx.fillStyle = '#eaf6ff'; F.stars.forEach(s => { ctx.globalAlpha = .45 + s.z * .5; ctx.beginPath(); ctx.arc(s.x * W + Math.sin(F.t * 1.3 + s.z * 9) * 10, s.y * H, 1 + s.z * 2.6, 0, 7); ctx.fill(); }); }
  else { ctx.fillStyle = '#fff'; F.stars.forEach(s => { ctx.globalAlpha = s.z * .7; ctx.fillRect(s.x * W, s.y * H, s.z * 2, s.z * 2); }); }
  ctx.globalAlpha = 1;
  // buildings (rooftops)
  F.bg.forEach(b => { const x = b.x * W - b.w / 2; ctx.fillStyle = `hsla(${b.hue},45%,${12 + b.z * 10}%,1)`; ctx.fillRect(x, b.y - b.h, b.w, b.h);
    ctx.fillStyle = 'rgba(255,220,120,.35)'; for (let wy = b.y - b.h + 10; wy < b.y - 10; wy += 18) for (let wx = x + 8; wx < x + b.w - 8; wx += 16) if ((wx * 7 + wy * 3) % 5 < 2) ctx.fillRect(wx, wy, 6, 8);
    if (XMAS) drawRoofXmas(ctx, x, b.y - b.h, b.w); });
  // lanes
  ctx.strokeStyle = 'rgba(58,209,255,.12)'; ctx.lineWidth = 2; ctx.setLineDash([18, 22]); ctx.lineDashOffset = -F.t * F.speed;
  for (let l = 1; l < 3; l++) { const x = F.colX + F.laneW * l; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  ctx.setLineDash([]);
  // speed lines
  ctx.strokeStyle = 'rgba(255,255,255,.07)'; for (let k = 0; k < 6; k++) { const x = F.colX + ((k * 97 + 13) % F.colW); const y = ((F.t * F.speed * 2 + k * 173) % (H + 200)) - 100; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 60); ctx.stroke(); }
  // objects
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  F.objs.forEach(o => { const x = laneX(o.lane) + (o.k === 'bomb' ? Math.sin(F.t * 4 + o.wob) * 8 : 0);
    if (o.k === 'coin') {
      // the coin spins: its width follows a cosine, the side view shows when it is edge-on
      if (XMAS) { ctx.font = '30px serif'; ctx.fillText(SEASON.collect, x, o.y); }
      else if (ready('coin')) { const w = 62 * (.45 + .55 * Math.abs(Math.cos(F.t * 2.2 + o.y * .01))); ctx.drawImage(SPR.coin, x - w / 2, o.y - 31, w, 62); /* the coin fills ~60% of its 64 px tile */ }
      else { ctx.font = '26px serif'; ctx.fillText('🪙', x, o.y); }
    } else if (ready('bomb')) {
      // a red pulse behind the bomb says "danger" at a glance
      const pulse = .55 + .45 * Math.sin(F.t * 7 + o.wob), gl = ctx.createRadialGradient(x, o.y, 6, x, o.y, 40);
      gl.addColorStop(0, `rgba(255,77,109,${.55 * pulse})`); gl.addColorStop(1, 'rgba(255,77,109,0)');
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, o.y, 40, 0, 7); ctx.fill();
      ctx.drawImage(SPR.bomb, x - 26, o.y - 26, 52, 52);
    }
    else { ctx.font = '38px serif'; ctx.fillText('💣', x, o.y); } });
  // gate
  if (F.gate) drawGate(F.gate);
  // particles
  F.parts.forEach(p => { ctx.globalAlpha = Math.max(0, p.life / p.max);
    if (p.star) { if (ready('star')) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot + F.t * 5); ctx.drawImage(SPR.star, -p.r, -p.r, p.r * 2, p.r * 2); ctx.restore(); } return; }
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }); ctx.globalAlpha = 1;
  // hero
  const hx = F.heroX, hy = F.heroY + Math.sin(F.t * 6) * 4;
  const glow = ctx.createRadialGradient(hx, hy, 4, hx, hy, 48); glow.addColorStop(0, F.shield ? 'rgba(58,209,255,.6)' : 'rgba(255,207,58,.45)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(hx, hy, 48, 0, 7); ctx.fill();
  if (F.shield) { ctx.strokeStyle = 'rgba(58,209,255,.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(hx, hy, 38, 0, 7); ctx.stroke(); }
  ctx.font = '52px serif'; ctx.fillText(heroEmoji(), hx, hy);
  if (F.flash > 0) { ctx.fillStyle = `rgba(255,77,109,${F.flash * .6})`; ctx.fillRect(-20, -20, W + 40, H + 40); }
  ctx.restore();
}
// snow cap on the roof and a string of blinking coloured lights under it
const LIGHTS = ['#ff4d5e', '#2ee59d', '#ffcf3a', '#3ad1ff'];
function drawRoofXmas(ctx, x, top, w){
  ctx.fillStyle = '#eaf6ff'; rr(ctx, x - 3, top - 7, w + 6, 10, 5); ctx.fill();
  for (let k = 0, lx = x + 6; lx < x + w - 2; k++, lx += 12) {
    const on = Math.floor(F.t * 2.5 + k) % 2 === 0, c = LIGHTS[k % 4], ly = top + 6 + Math.sin(k * 1.7) * 2;
    ctx.globalAlpha = on ? 1 : .35; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(lx, ly, 2.6, 0, 7); ctx.fill();
    if (on) { ctx.globalAlpha = .25; ctx.beginPath(); ctx.arc(lx, ly, 7, 0, 7); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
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
    const gc = XMAS ? '#ffcf3a' : '#3ad1ff';   // one colour for every gate: red/green would hint the answer
    ctx.shadowColor = gc; ctx.shadowBlur = 16 * pulse; ctx.strokeStyle = gc; ctx.lineWidth = 3; ctx.stroke(); ctx.shadowBlur = 0;
    if (XMAS) { ctx.fillStyle = '#eaf6ff'; rr(ctx, x + 6, y - 5, w - 12, 9, 4); ctx.fill(); }
    // English answer, and its Bulgarian translation underneath when translation is on
    const tr = TR && c.tr ? c.tr : null;
    let fs = clamp(F.laneW / 7.5, 13, 22), lines, tl = [];
    for (let k = 0; k < 8; k++) {
      ctx.font = `600 ${fs}px Newsreader, Georgia, serif`; lines = wrapLines(ctx, c.text, w - 14);
      if (tr) { ctx.font = `italic ${fs * .78}px Newsreader, Georgia, serif`; tl = wrapLines(ctx, tr, w - 14); }
      if (lines.length * fs * 1.15 + tl.length * fs * .9 <= h - 10) break; fs -= 2;
    }
    const total = lines.length * fs * 1.15 + tl.length * fs * .9;
    let yy = y + h / 2 - total / 2 + fs * .55;
    ctx.fillStyle = '#fff'; ctx.font = `600 ${fs}px Newsreader, Georgia, serif`;
    lines.forEach(ln => { ctx.fillText(ln, x + w / 2, yy); yy += fs * 1.15; });
    if (tl.length) { ctx.fillStyle = '#9fd8ff'; ctx.font = `italic ${fs * .78}px Newsreader, Georgia, serif`; tl.forEach(ln => { ctx.fillText(ln, x + w / 2, yy - fs * .15); yy += fs * .9; }); }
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

/* ---------- 3. SUPER SHOT (order) ---------- */
function screenSuper(n){
  setHome(true, true);
  document.body.style.overflow = '';
  const it = R.steps[n].it;
  const toks = shuffle(it.s.split(' ').map((w, j) => ({ w, j }))); let built = [], answered = false;
  $app.innerHTML = `<div class="spread"><h2>⚡ ${esc(UI.superTitle)}</h2><span class="chip">⚡ × <b id="sc">${R.supers}</b></span></div>
    ${navBar(n)}
    <p class="muted" style="font-size:15px">${esc(UI.superHint)}</p>
    <div class="card"><div class="qrow"><div style="font-size:19px;flex:1">${esc(it.q)}${trLine(isBg(it.q) ? it.q_tr : null)}</div>${trBtn()}</div><div class="built" id="built"></div>
    <div class="toks">${toks.map((t, k) => `<button class="tok" data-n="${k}">${esc(t.w)}</button>`).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn ghost small" id="br">${esc(UI.reset)}</button><button class="btn" id="bc" style="flex:1">${esc(UI.check)}</button></div><div id="sfb"></div></div>`;
  wireCommon($app, n, () => screenSuper(n));
  const paint = () => {
    document.getElementById('built').innerHTML = built.map((k, p) => `<button class="tok" data-p="${p}">${esc(toks[k].w)}</button>`).join('');
    $app.querySelectorAll('.toks .tok').forEach(t => t.classList.toggle('used', built.includes(+t.dataset.n)));
    $app.querySelectorAll('#built .tok').forEach(t => t.onclick = () => { if (answered) return; built.splice(+t.dataset.p, 1); paint(); });
  };
  $app.querySelectorAll('.toks .tok').forEach(t => t.onclick = () => { if (answered) return; const k = +t.dataset.n; speak(toks[k].w); if (!built.includes(k)) { built.push(k); paint(); } });
  document.getElementById('br').onclick = () => { if (!answered) { built = []; paint(); } };
  document.getElementById('bc').onclick = () => {
    if (answered || built.length !== toks.length) return; answered = true;
    const ok = built.map(k => toks[k].w).join(' ') === it.s;
    const first = answer(n, ok, it, 15, 5);
    if (ok && first) R.supers++;
    sfx(ok ? 'boost' : 'bad');
    document.getElementById('sc').textContent = R.supers;
    document.getElementById('sfb').innerHTML = `<div class="card" style="border:2px solid ${ok ? 'var(--good)' : 'var(--hot)'}"><h3 style="color:${ok ? 'var(--good)' : 'var(--hot)'}">${ok ? (first ? '⚡ +1 SUPER SHOT!' : '✓') : '✘'}</h3>
      <p><i>${esc(it.s)}</i> ${spkBtn(it.s)}</p><p class="muted">${esc(it.ex)}</p>
      <div class="row" style="justify-content:flex-end;margin-top:10px">${ok ? '' : `<button class="btn ghost" id="bAgain2">↺ ${esc(UI.tryAgain)}</button>`}<button class="btn" id="bn">${esc(UI.next)}</button></div></div>`;
    wireCommon(document.getElementById('sfb'), n, () => {});
    speak(it.s);
    document.getElementById('bn').onclick = () => go(n + 1);
    const ba = document.getElementById('bAgain2'); if (ba) ba.onclick = () => screenSuper(n);
  };
}

/* ---------- 4. PENALTY BOSS ---------- */
// The goal is at the top, the hero and the ball under it, the answers at the bottom.
// Right answer: the hero scores. Wrong answer: the goalkeeper saves.
function penKicks(){
  if (R.kicks) return R.kicks;
  const pool = R.all.concat(R.flight).filter((it, k, a) => FLIGHT_T.includes(it.t) && a.findIndex(x => x.qid === it.qid) === k);
  const missed = shuffle(pool.filter(it => R.missedIds.includes(it.qid)));
  const rest = shuffle(pool.filter(it => !R.missedIds.includes(it.qid)));
  return (R.kicks = missed.concat(rest).slice(0, 5).map(it => {
    let opts;
    if (it.t === 'tf') opts = [{ text: 'TRUE', tr: 'ВЯРНО', ok: it.a === true }, { text: 'FALSE', tr: 'НЕВЯРНО', ok: it.a === false }];
    else { const wrong = shuffle(it.opts.map((o, j) => j).filter(j => j !== it.a)).slice(0, 3); opts = shuffle([it.a, ...wrong]).map(j => ({ text: it.opts[j], tr: (it.opts_tr || [])[j], ok: j === it.a })); }
    return { it, opts };
  }));
}
function screenPenalties(n){
  setHome(true, true);
  document.body.style.overflow = 'hidden';
  const pens = R.steps.map((s, k) => k).filter(k => R.steps[k].ph === 'pen');
  const kick = penKicks()[R.steps[n].k], it = kick.it, opts = kick.opts;
  let busy = false, dead = [];
  const render = () => {
    $app.innerHTML = `<div id="pen"><div class="stadium"></div>
      <div class="ptop"><div class="spread mono"><span>BOSS: ${esc(R.T.villain)}</span><span class="dots" id="dots">${pens.map(k => `<span class="${R.res[k] === true ? 'g' : R.res[k] === false ? 's' : ''} ${k === n ? 'cur' : ''}"></span>`).join('')}</span><span>⚡ <b id="psup">${R.supers}</b></span></div>
        <div id="qtext" style="margin-top:6px"><div class="t" id="pq">${questionHtml(it, UI.listenShot)}</div><div class="qbtns">${spkBtn(questionSay(it, it.t === 'listen' ? null : opts), 'lg')}${trBtn()}</div></div>
        ${navBar(n)}</div>
      <div id="goalwrap"><div id="goalbox"></div><div id="keeper" aria-hidden="true">🧤</div></div>
      <div id="kickzone"><div id="shooter" aria-hidden="true">${heroEmoji()}</div><div id="ball">${ballEmoji()}</div></div>
      <div class="popts ${opts.length === 2 ? 'two' : ''}" id="popts">${opts.map((o, j) => `<button class="popt ${dead.includes(j) ? 'dead' : ''}" data-ok="${o.ok ? 1 : 0}" data-j="${j}"><span class="ptx">${esc(o.text)}${trLine(o.tr)}</span>${it.t === 'listen' ? '' : spkBtn(o.text)}</button>`).join('')}</div>
      <div id="penBottom"><button class="btn blue" id="bSuper" ${R.supers <= 0 || opts.length <= 2 || dead.length ? 'disabled' : ''}>${esc(UI.useSuper)}</button></div>
      <div id="penBig"></div></div>`;
    wireCommon($app, n, render);
    $app.querySelectorAll('.popt').forEach(b => b.onclick = () => shoot(b));
    document.getElementById('bSuper').onclick = () => {
      if (busy || R.supers <= 0 || dead.length) return;
      dead = shuffle(opts.map((o, j) => j).filter(j => !opts[j].ok)).slice(0, 2);
      R.supers--; sfx('boost'); render(); toast('⚡ SUPER SHOT!');
    };
  };
  render();
  if (it.t === 'listen' || it.t === 'sound') setTimeout(() => speak(it.say), 300);
  function shoot(btn){
    if (busy || btn.classList.contains('dead')) return; busy = true;
    const ok = btn.dataset.ok === '1';
    $app.querySelectorAll('.popt').forEach(b => b.disabled = true);
    const goal = document.getElementById('goalbox'), keeper = document.getElementById('keeper'), ball = document.getElementById('ball'), shooter = document.getElementById('shooter');
    const gb = goal.getBoundingClientRect(), b0 = ball.getBoundingClientRect();
    // where the ball goes: a corner of the net for a goal, the goalkeeper's glove for a save
    const sideX = Math.random() < .5 ? -1 : 1, high = Math.random() < .6;
    const tx = ok ? gb.left + gb.width * (.5 + sideX * .36) : gb.left + gb.width * (.5 - sideX * .12);
    const ty = ok ? gb.top + gb.height * (high ? .3 : .72) : gb.top + gb.height * .7;
    shooter.classList.add('kick');
    ball.style.position = 'fixed'; ball.style.left = b0.left + 'px'; ball.style.top = b0.top + 'px'; ball.style.margin = '0';
    setTimeout(() => {
      ball.style.transition = 'left .5s cubic-bezier(.25,.8,.35,1), top .5s cubic-bezier(.25,.8,.35,1), transform .5s';
      ball.style.left = (tx - b0.width * .3) + 'px'; ball.style.top = (ty - b0.height * .3) + 'px'; ball.style.transform = 'scale(.6) rotate(540deg)';
      keeper.style.transform = ok ? `translateX(calc(-50% + ${-sideX * gb.width * .3}px)) rotate(${-sideX * 60}deg)` : `translateX(calc(-50% + ${-sideX * gb.width * .12}px)) translateY(-10px)`;
    }, 160);
    setTimeout(() => {
      if (ok) { const r = document.createElement('span'); r.className = 'ripple'; r.style.left = (tx - gb.left - goal.clientLeft) + 'px'; r.style.top = (ty - gb.top - goal.clientTop) + 'px'; goal.appendChild(r); }
      btn.classList.add(ok ? 'ok' : 'no'); if (!ok) $app.querySelector('.popt[data-ok="1"]').classList.add('ok');
      answer(n, ok, it, 15, 10);
      document.getElementById('dots').innerHTML = pens.map(k => `<span class="${R.res[k] === true ? 'g' : R.res[k] === false ? 's' : ''} ${k === n ? 'cur' : ''}"></span>`).join('');
      if (ok) { sfx('goal'); speak(fullSay(it)); } else sfx('bad');
      const big = document.getElementById('penBig'); big.textContent = ok ? UI.goal : UI.saved; big.style.color = ok ? 'var(--accent)' : 'var(--hot)';
      big.classList.remove('show'); void big.offsetWidth; big.classList.add('show');
      if (!ok) {
        const mb = document.createElement('div'); mb.id = 'modal'; mb.style.display = 'flex';
        mb.innerHTML = `<div class="box"><div class="spread"><h2 style="color:var(--hot)">${esc(UI.saved)}</h2><button class="spk" id="mspk">🔊</button></div>
          <p><span class="muted">${esc(UI.rightAnswer)}</span> <b style="color:var(--good);font-size:22px">${esc(answerText(it))}</b></p>
          ${it.t !== 'listen' && it.t !== 'sound' ? `<p style="margin-top:6px"><i>${esc(fullSay(it))}</i></p>` : ''}<p style="margin-top:8px">${esc(it.ex)}</p>
          <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn ghost" id="mretry">↺ ${esc(UI.tryAgain)}</button><button class="btn" id="mgo">${esc(UI.next)}</button></div></div>`;
        setTimeout(() => { const pen = document.getElementById('pen'); if (!pen) return; pen.appendChild(mb); document.getElementById('mspk').onclick = () => speak(fullSay(it)); speak(fullSay(it));
          document.getElementById('mgo').onclick = () => go(n + 1);
          document.getElementById('mretry').onclick = () => go(n); }, 900);
      } else setTimeout(() => { if (R && R.cur === n && document.getElementById('pen')) go(n + 1); }, 1500);
    }, 700);
  }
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
    document.getElementById('resGain').innerHTML = ` · ⚡ +${res.xp_gained} XP · ${coinIcon()} +${res.coins_gained}`;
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
      <div class="mono" style="margin:6px 0">${coinIcon()} ${s.price}</div>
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
if (XMAS) document.body.insertAdjacentHTML('afterbegin', '<div class="garland" aria-hidden="true"></div><div class="snow" aria-hidden="true">' +
  Array.from({ length: 46 }, () => { const r = 2 + Math.random() * 4;
    return `<i style="left:${(Math.random() * 100).toFixed(1)}%;width:${r.toFixed(1)}px;height:${r.toFixed(1)}px;opacity:${(.4 + Math.random() * .5).toFixed(2)};--dx:${Math.round(Math.random() * 80 - 40)}px;animation-duration:${(8 + Math.random() * 10).toFixed(1)}s;animation-delay:-${(Math.random() * 18).toFixed(1)}s"></i>`; }).join('') + '</div>');
// read-only view of the running level for the automated tests
if (window.EG_DB === 'demo') window.EG_TEST_HOOK = { get F(){ return F; }, get R(){ return R; }, get P(){ return P; }, SEASON }; 
window.addEventListener('error', e => { if (DB) DB.logError(GAME, (e.message || 'error') + ' @' + (e.lineno || '')); });
window.addEventListener('unhandledrejection', e => { if (DB) DB.logError(GAME, 'promise: ' + ((e.reason && e.reason.message) || e.reason)); });
try {
  DB = await getDb();
  if (await DB.session()) await enter(); else screenLogin();
} catch(e) {
  $app.innerHTML = `<div class="card" style="max-width:460px;margin:40px auto"><h2>⚠</h2><p>${esc(UI.errNet)}</p><button class="btn" onclick="location.reload()">↻</button></div>`;
}
