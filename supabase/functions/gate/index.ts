// Konten anlegen und anmelden (Benutzername + Passwort).
// Neue Konten nur mit Einladungscode – hier steht nur dessen SHA-256, nicht der Code selbst.
//
// Brute-Force-Schutz: Die Anmeldung läuft nur über diese Funktion.
// - Fehlversuche werden pro Benutzername in der Tabelle „login_attempts“ gezählt
//   (auch für Namen, die es nicht gibt – so verrät die Antwort nicht, ob ein Konto existiert).
// - Nach 5 Fehlversuchen ist der Name 15 Min. gesperrt, jede weitere Sperre doppelt so lang (max. 24 Std.).
// - Supabase Auth speichert nicht das Passwort selbst, sondern HMAC(Pepper, Passwort). Der Pepper liegt
//   nur im Vault der Datenbank. Wer direkt an /auth/v1/token rät, kommt damit nicht weiter.
// - Ältere Konten (noch mit dem Klartext-Passwort angelegt) werden bei der ersten Anmeldung umgestellt.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const INVITE_SHA256 = "3e6c51ace7ca3855078f0f5c88b48b2b8d405038b8beb0051263b067ebf92100";
const DOMAIN = "konto.invalid";
const USER_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const WRONG = "Benutzername oder Passwort falsch";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? SERVICE;
const admin = { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" };

async function sha256(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpc(fn: string, args: Record<string, unknown>) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: admin, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn}: ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

let pepperKey: CryptoKey | null = null;
async function authPass(user: string, pass: string) {
  if (!pepperKey) {
    const pepper = await rpc("login_pepper", {});
    if (!pepper) throw new Error("Pepper fehlt");
    pepperKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  }
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", pepperKey, new TextEncoder().encode(`stv-login|${user}|${pass}`)));
  return "Stv1!" + btoa(String.fromCharCode(...sig));
}

function token(user: string, password: string) {
  return fetch(SB_URL + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${user}@${DOMAIN}`, password }),
  });
}

const locked = (secs: number) => json({ error: "locked", retry_after: secs }, 429);

async function login(user: string, pass: string) {
  if (!USER_RE.test(user) || !pass) { await sleep(800); return json({ error: WRONG }, 400); }

  const wait = await rpc("login_lock_status", { u: user });
  if (wait > 0) return locked(wait);

  const derived = await authPass(user, pass);
  let r = await token(user, derived);
  if (r.ok) { await rpc("login_reset", { u: user }); return json(await r.json()); }
  if (r.status === 429) return json({ error: "Zu viele Anfragen – bitte kurz warten" }, 503);

  // Altes Konto (Klartext-Passwort)? Dann einmalig auf den abgeleiteten Wert umstellen.
  if (r.status === 400) {
    const legacy = await token(user, pass);
    if (legacy.ok) {
      const j = await legacy.json();
      const u = await fetch(`${SB_URL}/auth/v1/admin/users/${j.user?.id}`, {
        method: "PUT", headers: admin, body: JSON.stringify({ password: derived }),
      });
      if (u.ok) { r = await token(user, derived); if (r.ok) { await rpc("login_reset", { u: user }); return json(await r.json()); } }
      await rpc("login_reset", { u: user });
      return json(j); // Umstellung klappte nicht – Anmeldung trotzdem erlauben, beim nächsten Mal neuer Versuch
    }
  } else if (!r.ok && r.status >= 500) {
    return json({ error: "Anmeldung fehlgeschlagen (" + r.status + ")" }, 502);
  }

  const secs = await rpc("login_register_fail", { u: user });
  await sleep(800);
  return secs > 0 ? locked(secs) : json({ error: WRONG }, 400);
}

async function register(b: Record<string, unknown>) {
  const user = String(b.user ?? "").trim().toLowerCase();
  const pass = String(b.pass ?? "");
  const code = String(b.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!USER_RE.test(user)) return json({ error: "Benutzername: 3–32 Zeichen, nur a–z, 0–9, . _ -" }, 400);
  if (pass.length < 8) return json({ error: "Passwort: mindestens 8 Zeichen" }, 400);
  if (await sha256(code) !== INVITE_SHA256) { await sleep(1500); return json({ error: "Einladungscode falsch" }, 403); }

  const r = await fetch(SB_URL + "/auth/v1/admin/users", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ email: `${user}@${DOMAIN}`, password: await authPass(user, pass), email_confirm: true, user_metadata: { username: user } }),
  });
  if (r.ok) return json({ ok: true });
  const t = await r.text();
  if (r.status === 422 && /already|exists|registered/i.test(t)) return json({ error: "Benutzername ist schon vergeben" }, 409);
  return json({ error: "Konto konnte nicht angelegt werden (" + r.status + ")" }, 502);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST erwartet" }, 405);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* leer */ }
  try {
    if (b.action === "login") return await login(String(b.user ?? "").trim().toLowerCase(), String(b.pass ?? ""));
    if (b.action === "register") return await register(b);
    return json({ error: "Unbekannte Aktion" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Anmeldung gerade nicht möglich" }, 500);
  }
});
