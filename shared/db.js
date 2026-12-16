// One data layer for every game and for the teacher page.
// Real mode talks to Supabase. Demo mode (window.EG_DB = 'demo') keeps everything
// in this browser and follows the same rules; the automated tests use it.
import { dbConfig } from './config.js';

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';

const hex = s => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('');
// Must match supabase/functions/manage-students/index.ts
export const emailForNick = nick => 'p' + hex(nick.trim().toLowerCase()) + '@players.englishgames.app';

export class DbError extends Error {
  constructor(kind, message) { super(message || kind); this.kind = kind; }
}

function friendly(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/invalid login|invalid_credentials|invalid grant/i.test(m)) return new DbError('login', m);
  if (/too fast/i.test(m)) return new DbError('tooFast', m);
  if (/not enough coins/i.test(m)) return new DbError('coins', m);
  if (/teachers only|not a player|permission|42501|JWT/i.test(m)) return new DbError('denied', m);
  if (/fetch|network|Failed to fetch|timeout/i.test(m)) return new DbError('network', m);
  return new DbError('other', m);
}

/* ------------------------------------------------------------------ real */
async function supabaseDb(cfg) {
  const { createClient } = await import(SUPABASE_JS);
  const sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'eg-auth-' + cfg.name } });
  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw friendly(error); return data; };
  return {
    mode: cfg.name,
    async session() { const { data } = await sb.auth.getSession(); return data.session ? { uid: data.session.user.id } : null; },
    async signInStudent(nick, code) {
      const { data, error } = await sb.auth.signInWithPassword({ email: emailForNick(nick), password: code.trim().toLowerCase() });
      if (error) throw friendly(error); return { uid: data.user.id };
    },
    async signInTeacher(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw friendly(error);
      const isT = await rpc('is_teacher');
      if (!isT) { await sb.auth.signOut(); throw new DbError('denied', 'not a teacher'); }
      return { uid: data.user.id };
    },
    async signOut() { await sb.auth.signOut(); },
    // Teachers only: checks the current password again before setting the new one.
    async changePassword(current, next) {
      const { data: u } = await sb.auth.getUser();
      if (!u || !u.user || !u.user.email) throw new DbError('denied', 'not signed in');
      const { error: e1 } = await sb.auth.signInWithPassword({ email: u.user.email, password: current });
      if (e1) throw new DbError('login', e1.message);
      const { error: e2 } = await sb.auth.updateUser({ password: next });
      if (e2) throw friendly(e2);
    },
    getState: game => rpc('get_state', { p_game: game }),
    finishLevel: (game, r) => rpc('finish_level', { p_game: game, p_level: r.level, p_correct: r.correct, p_total: r.total,
      p_goals: r.goals, p_shots: r.shots, p_crashed: r.crashed, p_xp: r.xp, p_coins: r.coins, p_answers: r.answers, p_duration: r.duration }),
    buy: (game, item) => rpc('buy_item', { p_game: game, p_item: item }),
    setPrefs: (game, equipped, speed) => rpc('set_prefs', { p_game: game, p_equipped: equipped, p_speed: speed }),
    leaderboard: game => rpc('leaderboard', { p_game: game }),
    teacherOverview: game => rpc('teacher_overview', { p_game: game }),
    teacherMaterials: () => rpc('teacher_materials'),
    importMaterial: (source, doc) => rpc('teacher_import_material', { p_source: source, p_doc: doc }),
    async manageStudents(body) {
      const { data, error } = await sb.functions.invoke('manage-students', { body });
      if (error) {
        let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch (e) {}
        throw new DbError(/taken/.test(msg) ? 'taken' : 'other', msg);
      }
      return data;
    },
    async logError(game, message) {
      try { await sb.from('client_errors').insert({ game_id: game, message: String(message).slice(0, 2000), page: location.pathname.slice(0, 300) }); } catch (e) {}
    },
  };
}

/* ------------------------------------------------------------------ demo */
// Same rules as supabase/migrations (stars, caps, shop). Keep the two in step.
function demoDb() {
  const KEY = 'eg-demo-db';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  let S = load() || {
    users: {
      s1: { nick: 'Demo', code: 'tiger-1234', role: 'student' },
      t1: { email: 'teacher@demo.local', password: 'demo-pass', nick: 'Teacher', role: 'teacher' },
    },
    wallets: {}, runs: [], answers: [], session: null,
  };
  S.materials = S.materials || [];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const SHOP = { trail_fire: ['trail', 60], trail_bolt: ['trail', 80], trail_toxic: ['trail', 80], trail_rainbow: ['trail', 150],
    hero_ninja: ['hero', 120], hero_robot: ['hero', 120], hero_mage: ['hero', 120], ball_gold: ['ball', 100], ball_fire: ['ball', 180] };
  const me = () => { if (!S.session || !S.users[S.session]) throw new DbError('denied', 'not a player'); return S.session; };
  const wallet = (uid, game) => { const k = uid + ':' + game; return S.wallets[k] || (S.wallets[k] = { xp: 0, coins: 0, owned: [], equipped: {}, speed: 1 }); };
  const best = (uid, game) => { const b = {};
    S.runs.filter(r => r.uid === uid && r.game === game).forEach(r => { const x = b[r.level] || { pct: 0, stars: 0, att: 0 };
      b[r.level] = { pct: Math.max(x.pct, r.pct), stars: Math.max(x.stars, r.stars), att: x.att + 1, last: r.pct }; });
    return b; };
  const state = game => { const uid = me(), w = wallet(uid, game), u = S.users[uid];
    return { nick: u.nick, role: u.role, xp: w.xp, coins: w.coins, owned: [...w.owned], equipped: { ...w.equipped }, speed: w.speed, best: best(uid, game) }; };
  const words = ['tiger', 'rocket', 'falcon', 'comet', 'dragon'];
  return {
    mode: 'demo',
    async session() { return S.session ? { uid: S.session } : null; },
    async signInStudent(nick, code) {
      const id = Object.keys(S.users).find(k => S.users[k].role === 'student' && S.users[k].nick.toLowerCase() === nick.trim().toLowerCase());
      if (!id || S.users[id].code !== code.trim().toLowerCase()) throw new DbError('login', 'Invalid login credentials');
      S.session = id; save(); return { uid: id };
    },
    async signInTeacher(email, password) {
      const id = Object.keys(S.users).find(k => S.users[k].email === email.trim() && S.users[k].password === password);
      if (!id) throw new DbError('login', 'Invalid login credentials');
      S.session = id; save(); return { uid: id };
    },
    async signOut() { S.session = null; save(); },
    async changePassword(current, next) {
      const u = S.users[me()];
      if (u.role !== 'teacher') throw new DbError('denied', 'teachers only');
      if (u.password !== current) throw new DbError('login', 'Invalid login credentials');
      u.password = next; save();
    },
    async getState(game) { return state(game); },
    async finishLevel(game, r) {
      const uid = me();
      if (r.level < 1 || r.level > 10 || r.total < 1 || r.total > 80 || r.correct < 0 || r.correct > r.total || r.goals > r.shots || r.shots > 5) throw new DbError('other', 'bad score');
      const last = S.runs.filter(x => x.uid === uid).slice(-1)[0];
      if (last && Date.now() - last.at < (window.EG_DEMO_MIN_GAP ?? 20000)) throw new DbError('tooFast', 'too fast');
      const won = !r.crashed && r.goals >= 3, pct = Math.round(100 * r.correct / r.total);
      const stars = !won ? 0 : pct >= 90 ? 3 : pct >= 70 ? 2 : 1;
      const xp = Math.min(r.xp, r.correct * 30) + stars * 20 + (won ? 30 : 0);
      const coins = Math.min(r.coins, 100 + r.total * 40) + stars * 15;
      S.runs.push({ uid, game, level: r.level, pct, stars, at: Date.now() });
      (r.answers || []).forEach(a => S.answers.push({ uid, game, q: a.q, ok: !!a.ok }));
      const w = wallet(uid, game); w.xp += xp; w.coins += coins; save();
      return { stars, pct, won, xp_gained: xp, coins_gained: coins, state: state(game) };
    },
    async buy(game, item) {
      const w = wallet(me(), game), it = SHOP[item];
      if (!it) throw new DbError('other', 'unknown item'); if (w.owned.includes(item)) throw new DbError('other', 'already owned');
      if (w.coins < it[1]) throw new DbError('coins', 'not enough coins');
      w.coins -= it[1]; w.owned.push(item); w.equipped[it[0]] = item; save(); return state(game);
    },
    async setPrefs(game, equipped, speed) {
      const w = wallet(me(), game);
      Object.values(equipped).forEach(v => { if (v != null && !w.owned.includes(v)) throw new DbError('other', 'item not owned'); });
      w.equipped = Object.fromEntries(Object.entries(equipped).filter(e => e[1] != null)); w.speed = speed; save(); return state(game);
    },
    async leaderboard(game) {
      me(); return Object.keys(S.users).filter(k => S.users[k].role === 'student' && S.wallets[k + ':' + game])
        .map(k => ({ nick: S.users[k].nick, xp: S.wallets[k + ':' + game].xp, stars: Object.values(best(k, game)).reduce((s, b) => s + b.stars, 0) }))
        .sort((a, b) => b.xp - a.xp);
    },
    async teacherOverview(game) {
      if (S.users[me()].role !== 'teacher') throw new DbError('denied', 'teachers only');
      return Object.keys(S.users).filter(k => S.users[k].role === 'student').map(k => {
        const w = S.wallets[k + ':' + game] || { xp: 0, coins: 0 }, miss = {};
        S.answers.filter(a => a.uid === k && a.game === game && !a.ok).forEach(a => miss[a.q] = (miss[a.q] || 0) + 1);
        return { id: k, nick: S.users[k].nick, xp: w.xp, coins: w.coins, best: best(k, game),
          last_played: (S.runs.filter(r => r.uid === k).slice(-1)[0] || {}).at || null,
          missed: Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([q, n]) => ({ q, n })) };
      }).sort((a, b) => b.xp - a.xp);
    },
    async teacherMaterials() {
      if (S.users[me()].role !== 'teacher') throw new DbError('denied', 'teachers only');
      return S.materials.map(m => ({ id: m.id, title: m.title, status: m.status, source: m.source, items: m.items }));
    },
    // same rule as teacher_import_material: the same source is imported only once
    async importMaterial(source, doc) {
      if (S.users[me()].role !== 'teacher') throw new DbError('denied', 'teachers only');
      const old = S.materials.find(m => m.source === source); if (old) return old.id;
      const m = { id: 'm' + Date.now(), title: doc.title, status: doc.status || 'draft', source, items: doc.items.length };
      S.materials.push(m); save(); return m.id;
    },
    async manageStudents(body) {
      if (S.users[me()].role !== 'teacher') throw new DbError('denied', 'teachers only');
      const code = () => words[Math.floor(Math.random() * words.length)] + '-' + (1000 + Math.floor(Math.random() * 9000));
      if (body.action === 'create') {
        const nick = (body.nick || '').trim();
        if (nick.length < 2 || nick.length > 20) throw new DbError('other', 'nick: 2-20');
        if (Object.values(S.users).some(u => (u.nick || '').toLowerCase() === nick.toLowerCase())) throw new DbError('taken', 'nick taken');
        const id = 's' + Date.now(), c = code(); S.users[id] = { nick, code: c, role: 'student' }; save(); return { id, nick, code: c };
      }
      const u = S.users[body.id]; if (!u || u.role !== 'student') throw new DbError('other', 'no such student');
      if (body.action === 'reset') { u.code = code(); save(); return { id: body.id, nick: u.nick, code: u.code }; }
      if (body.action === 'delete') { delete S.users[body.id]; save(); return { id: body.id, deleted: true }; }
      throw new DbError('other', 'unknown action');
    },
    async logError() {},
  };
}

let _db = null;
export async function getDb() {
  if (_db) return _db;
  const cfg = dbConfig();
  _db = cfg.name === 'demo' ? demoDb() : await supabaseDb(cfg);
  return _db;
}
