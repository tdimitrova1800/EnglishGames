// manage-students: the only way to create, reset or delete student accounts.
// Only a signed-in teacher may call it. The service key stays inside Supabase.
import { createClient } from "npm:@supabase/supabase-js@2.120.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Short English words a child can remember and type.
const WORDS = [
  "tiger", "rocket", "falcon", "comet", "dragon", "eagle", "storm", "flash", "shark", "wolf",
  "panda", "lion", "cobra", "hawk", "blaze", "frost", "thunder", "laser", "turbo", "ninja",
  "robot", "pixel", "orbit", "planet", "meteor", "jet", "spark", "shield", "hero", "goal",
  "striker", "keeper", "captain", "rider", "pilot", "racer", "titan", "atlas", "nova", "zebra",
  "rhino", "bison", "otter", "fox", "lynx", "puma", "viper", "raven", "phoenix", "galaxy",
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const hex = (s: string) => Array.from(new TextEncoder().encode(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
const emailFor = (nick: string) => `p${hex(nick.trim().toLowerCase())}@players.englishgames.app`;

function newCode(): string {
  const r = new Uint32Array(2);
  crypto.getRandomValues(r);
  return `${WORDS[r[0] % WORDS.length]}-${String(1000 + (r[1] % 9000))}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // who is calling?
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who?.user) return json({ error: "not signed in" }, 401);
  const { data: me } = await admin.from("profiles").select("role").eq("id", who.user.id).maybeSingle();
  if (me?.role !== "teacher") return json({ error: "teachers only" }, 403);

  let body: { action?: string; nick?: string; id?: string };
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const studentById = async (id?: string) => {
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await admin.from("profiles").select("id, nick, role").eq("id", id).maybeSingle();
    return data && data.role === "student" ? data : null;
  };

  if (body.action === "create") {
    const nick = (body.nick || "").trim();
    if (!/^[\p{L}\p{N} _.-]{2,20}$/u.test(nick)) return json({ error: "nick: 2-20 letters, digits, space, _ . -" }, 400);
    const { data: taken } = await admin.from("profiles").select("id").ilike("nick", nick.replace(/[%_\\]/g, "\\$&")).maybeSingle();
    if (taken) return json({ error: "nick taken" }, 409);
    const code = newCode();
    const { data: u, error } = await admin.auth.admin.createUser({ email: emailFor(nick), password: code, email_confirm: true });
    if (error || !u?.user) return json({ error: error?.message || "create failed" }, 500);
    const { error: pErr } = await admin.from("profiles").insert({ id: u.user.id, nick, role: "student" });
    if (pErr) { await admin.auth.admin.deleteUser(u.user.id); return json({ error: pErr.message }, 500); }
    return json({ id: u.user.id, nick, code });
  }

  if (body.action === "reset") {
    const s = await studentById(body.id);
    if (!s) return json({ error: "no such student" }, 404);
    const code = newCode();
    const { error } = await admin.auth.admin.updateUserById(s.id, { password: code });
    if (error) return json({ error: error.message }, 500);
    return json({ id: s.id, nick: s.nick, code });
  }

  if (body.action === "delete") {
    const s = await studentById(body.id);
    if (!s) return json({ error: "no such student" }, 404);
    const { error } = await admin.auth.admin.deleteUser(s.id);
    if (error) return json({ error: error.message }, 500);
    return json({ id: s.id, deleted: true });
  }

  return json({ error: "unknown action" }, 400);
});
