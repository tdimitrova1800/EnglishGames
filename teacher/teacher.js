// Teacher panel: sign in, create student accounts, see progress and most missed questions.
import { getDb } from '../shared/db.js';
import { APP_VERSION } from '../shared/config.js';
import { contentToMaterial } from '../shared/materials.js';

const GAMES = [{ id: 'heroflight', name: 'Hero Flight – Unit 3', path: '../games/hero-flight/',
  material: { source: 'games/hero-flight/content.json', title: 'Unit 3 – My future job' } }];
const $app = document.getElementById('app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const starStr = n => '★'.repeat(n) + '☆'.repeat(3 - n);
const fmtDate = d => d ? new Date(d).toLocaleString('bg-BG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';

let DB = null, game = GAMES[0], content = null, lastCreated = null;

function badge() { return `<span class="badge ${DB.mode}" id="dbBadge">${DB.mode === 'live' ? 'ИСТИНСКА БАЗА' : DB.mode === 'test' ? 'ТЕСТОВА БАЗА' : 'ДЕМО'}</span>`; }

function screenLogin(msg) {
  $app.innerHTML = `
    <div class="card" style="max-width:420px;margin:40px auto">
      <div class="spread"><h1>🎓 Учител</h1>${badge()}</div>
      <label for="email">Имейл</label><input id="email" type="email" autocomplete="username">
      <label for="pw">Парола</label><input id="pw" type="password" autocomplete="current-password">
      <div class="err" id="err" role="alert">${esc(msg || '')}</div>
      <button id="bIn" style="width:100%">ВХОД</button>
      <p class="muted" style="font-size:14px">Само за учители. Учениците влизат от страницата на играта.</p>
    </div>
    <p class="mono muted" style="text-align:center">v${APP_VERSION}</p>`;
  const go = async () => {
    const err = document.getElementById('err'), b = document.getElementById('bIn');
    err.textContent = '…'; b.disabled = true;
    try { await DB.signInTeacher(document.getElementById('email').value, document.getElementById('pw').value); await screenMain(); }
    catch (e) { err.textContent = e.kind === 'denied' ? 'Този акаунт няма учителски права.' : e.kind === 'login' ? 'Грешен имейл или парола.' : 'Няма връзка. Опитай пак.'; b.disabled = false; }
  };
  document.getElementById('bIn').onclick = go;
  document.getElementById('pw').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}

function questionText(qid) {
  const [lid, n] = String(qid).split('-'); const L = content && content.levels.find(x => x.id === lid); const it = L && L.items[+n - 1];
  if (!it) return qid;
  return it.t === 'order' ? it.s : (it.t === 'listen' || it.t === 'sound') ? '🔊 ' + it.say : it.q;
}

async function screenMain() {
  if (!content) content = await fetch(game.path + 'content.json', { cache: 'no-cache' }).then(r => r.json());
  $app.innerHTML = `<div class="spread"><h1>🎓 ${esc(game.name)}</h1><div class="row">${badge()}<button class="ghost small" id="bOut">Изход</button></div></div><p class="muted">Зареждане…</p>`;
  let list;
  try { list = await DB.teacherOverview(game.id); }
  catch (e) { await DB.signOut(); screenLogin(e.kind === 'denied' ? 'Този акаунт няма учителски права.' : 'Няма връзка. Опитай пак.'); return; }
  const levels = content.levels;
  const materials = await ensureMaterials();
  const created = lastCreated ? `
    <div class="card" id="newCode" style="border:2px solid var(--good)">
      <h2>✅ ${esc(lastCreated.nick)} – ${lastCreated.reset ? 'нов код' : 'акаунтът е създаден'}</h2>
      <p>Дай на ученика тези данни. <b>Кодът се показва само сега</b> – ако се загуби, натисни „Нов код“.</p>
      <p>Ник: <span class="code" id="cNick">${esc(lastCreated.nick)}</span> &nbsp; Код: <span class="code" id="cCode">${esc(lastCreated.code)}</span></p>
      <button class="small" id="bCopy">Копирай съобщение за ученика</button> <span class="ok" id="copied"></span>
    </div>` : '';
  const rows = list.map(s => {
    const cells = levels.map((L, i) => { const b = (s.best || {})[i + 1];
      return `<td title="${esc(L.topic)}">${b ? `<span class="st">${starStr(b.stars)}</span><br><span class="mono muted">${b.pct}% · ${b.att}×</span>` : '–'}</td>`; }).join('');
    const missed = (s.missed || []).map(m => `<li>${esc(questionText(m.q))} <span class="mono" style="color:var(--hot)">×${m.n}</span></li>`).join('');
    return `<div class="card student" data-nick="${esc(s.nick)}">
      <div class="spread"><h2>${esc(s.nick)}</h2>
        <div class="row"><span class="mono">⚡ ${s.xp} XP · 🪙 ${s.coins} · последно: ${fmtDate(s.last_played)}</span>
          <button class="ghost small" data-reset="${esc(s.id)}">Нов код</button>
          <button class="ghost small" data-del="${esc(s.id)}" data-name="${esc(s.nick)}">Изтрий</button></div></div>
      <div style="overflow-x:auto"><table><tr>${levels.map((L, i) => `<th>${i + 1}</th>`).join('')}</tr><tr>${cells}</tr></table></div>
      <div class="muted" style="margin-top:10px;font-size:14px">Най-чести грешки</div>
      ${missed ? `<ol>${missed}</ol>` : '<p class="muted">Още няма грешки.</p>'}
    </div>`; }).join('');
  $app.innerHTML = `
    <div class="spread"><h1>🎓 ${esc(game.name)}</h1><div class="row">${badge()}<button class="ghost small" id="bPw">🔑 Смени паролата</button><button class="ghost small" id="bOut">Изход</button></div></div>
    ${created}
    <div class="card"><h2>➕ Нов ученик</h2>
      <div class="row"><input id="nick" maxlength="20" placeholder="Ник, напр. Niki (без истинско име)" style="flex:1;min-width:200px"><button id="bAdd">Създай</button></div>
      <div class="err" id="addErr" role="alert"></div>
      <p class="muted" style="font-size:14px">Ползвай прякор, не истинско име. Системата генерира таен код, който даваш на ученика.</p></div>
    <div class="card" id="materials"><h2>📚 Материали</h2>${materials.length
      ? `<ul>${materials.map(m => `<li>${esc(m.title)} <span class="mono muted">· ${m.items} въпроса · ${m.status === 'published' ? 'публикуван' : m.status === 'draft' ? 'чернова' : 'архив'}</span></li>`).join('')}</ul>`
      : '<p class="muted">Още няма материали.</p>'}<p class="muted" style="font-size:13px">Редакторът и задаването идват в следващата версия.</p></div>
    <h2 style="margin-top:20px">Ученици: ${list.length}</h2>
    <p class="muted" style="font-size:13px">${levels.map((L, i) => (i + 1) + ' = ' + esc(L.topic)).join(' · ')}</p>
    ${rows || '<p class="muted">Още няма ученици.</p>'}
    <p class="mono muted" style="text-align:center;margin-top:30px">v${APP_VERSION}</p>`;
  document.getElementById('bOut').onclick = async () => { await DB.signOut(); lastCreated = null; screenLogin(); };
  document.getElementById('bPw').onclick = screenPassword;
  const add = async () => {
    const err = document.getElementById('addErr'), b = document.getElementById('bAdd'), nick = document.getElementById('nick').value.trim();
    if (nick.length < 2) { err.textContent = 'Никът трябва да е поне 2 знака.'; return; }
    err.textContent = '…'; b.disabled = true;
    try { lastCreated = await DB.manageStudents({ action: 'create', nick }); await screenMain(); }
    catch (e) { err.textContent = e.kind === 'taken' ? 'Този ник вече е зает.' : 'Не успях: ' + e.message; b.disabled = false; }
  };
  document.getElementById('bAdd').onclick = add;
  document.getElementById('nick').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  $app.querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { lastCreated = Object.assign(await DB.manageStudents({ action: 'reset', id: b.dataset.reset }), { reset: true }); await screenMain(); }
    catch (e) { b.disabled = false; b.textContent = 'Грешка'; }
  });
  $app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!b.classList.contains('danger')) { b.classList.add('danger'); b.textContent = 'Сигурна ли си? Натисни пак'; setTimeout(() => { b.classList.remove('danger'); b.textContent = 'Изтрий'; }, 4000); return; }
    b.disabled = true;
    try { await DB.manageStudents({ action: 'delete', id: b.dataset.del }); lastCreated = null; await screenMain(); }
    catch (e) { b.disabled = false; b.textContent = 'Грешка'; }
  });
  const bc = document.getElementById('bCopy');
  if (bc) bc.onclick = async () => {
    const url = new URL(game.path, location.href).href;
    const msg = `Здравей! Ето твоя вход за играта ${game.name}:\n${url}\nНик: ${lastCreated.nick}\nКод: ${lastCreated.code}\nПази кода само за себе си.`;
    try { await navigator.clipboard.writeText(msg); document.getElementById('copied').textContent = 'Копирано ✓'; }
    catch (e) { document.getElementById('copied').textContent = 'Копирай ръчно от горе.'; }
  };
}

// The games' content files are imported into the database once, as materials (Stage 1).
// Importing the same file again changes nothing, so this is safe on every login.
async function ensureMaterials() {
  try {
    let list = await DB.teacherMaterials();
    for (const g of GAMES) {
      if (!g.material || list.some(m => m.source === g.material.source)) continue;
      const c = await fetch(g.path + 'content.json', { cache: 'no-cache' }).then(r => r.json());
      await DB.importMaterial(g.material.source, contentToMaterial(c, g.material.title));
      list = await DB.teacherMaterials();
    }
    return list;
  } catch (e) { return []; }
}

function screenPassword() {
  $app.innerHTML = `
    <div class="card" style="max-width:440px;margin:40px auto">
      <h1>🔑 Смяна на паролата</h1>
      <label for="pwOld">Сегашна парола</label><input id="pwOld" type="password" autocomplete="current-password">
      <label for="pwNew">Нова парола (поне 12 знака)</label><input id="pwNew" type="password" autocomplete="new-password">
      <label for="pwNew2">Повтори новата парола</label><input id="pwNew2" type="password" autocomplete="new-password">
      <div class="err" id="pwErr" role="alert"></div>
      <div class="row"><button class="ghost" id="pwBack">Назад</button><button id="pwSave" style="flex:1">Запази</button></div>
      <p class="muted" style="font-size:14px">Избери парола, която не ползваш никъде другаде. Никой друг не трябва да я знае.</p>
    </div>`;
  document.getElementById('pwBack').onclick = screenMain;
  document.getElementById('pwSave').onclick = async () => {
    const o = document.getElementById('pwOld').value, n = document.getElementById('pwNew').value, n2 = document.getElementById('pwNew2').value;
    const err = document.getElementById('pwErr'), b = document.getElementById('pwSave');
    if (n.length < 12) { err.textContent = 'Новата парола трябва да е поне 12 знака.'; return; }
    if (n !== n2) { err.textContent = 'Двете нови пароли не съвпадат.'; return; }
    if (n === o) { err.textContent = 'Новата парола трябва да е различна от сегашната.'; return; }
    err.textContent = '…'; b.disabled = true;
    try {
      await DB.changePassword(o, n);
      $app.innerHTML = `<div class="card" style="max-width:440px;margin:40px auto"><h1 class="ok" id="pwDone">✅ Паролата е сменена</h1>
        <p>От следващия вход ползвай новата парола.</p><button id="pwOk">Към учениците</button></div>`;
      document.getElementById('pwOk').onclick = screenMain;
    } catch (e) { err.textContent = e.kind === 'login' ? 'Сегашната парола е грешна.' : 'Не успях: ' + e.message; b.disabled = false; }
  };
}

try {
  DB = await getDb();
  if (await DB.session()) await screenMain(); else screenLogin();
} catch (e) {
  $app.innerHTML = '<div class="card"><p>Няма връзка със сървъра.</p><button onclick="location.reload()">Опитай пак</button></div>';
}
