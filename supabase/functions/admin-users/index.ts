// ==========================================================
// Edge Function: staff & password management (back-office only)
// Deploy: supabase functions deploy admin-users
// Uses the service role key server-side. Never expose it to the browser.
//
// Actions (POST JSON):
//   { action: "create",  username, display_name, role, password }
//   { action: "reset",   user_id, password }        -> sets must_change_password
//   { action: "set_active", user_id, active }
//   { action: "set_role", user_id, role }
//
// Rules:
//   admin  : can do anything
//   owner  : can manage staff only; cannot create/modify admins or set role admin
// ==========================================================

import { createClient } from "jsr:@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROLES = ["admin", "owner", "staff"] as const;
type Role = (typeof ROLES)[number];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  // 1) identify the caller from their session token
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return json({ error: "unauthorized" }, 401);

  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return json({ error: "unauthorized" }, 401);

  const { data: caller } = await admin
    .from("profiles").select("role, active").eq("id", userData.user.id).single();
  if (!caller?.active || !["owner", "admin"].includes(caller.role)) {
    return json({ error: "forbidden" }, 403);
  }
  const callerRole = caller.role as Role;

  const body = await req.json().catch(() => null);
  if (!body?.action) return json({ error: "bad request" }, 400);

  // helper: can the caller touch this target?
  const targetRole = async (id: string): Promise<Role | null> => {
    const { data } = await admin.from("profiles").select("role").eq("id", id).single();
    return (data?.role as Role) ?? null;
  };
  const canTouch = (target: Role | null) =>
    callerRole === "admin" || (target !== null && target !== "admin" && target !== "owner");

  // audit: service role has no auth.uid(), so insert with the caller's id directly
  const auditAs = (action: string, detail: Record<string, unknown>) =>
    admin.from("audit_log").insert({ actor_id: userData.user!.id, action, detail });

  try {
    switch (body.action) {
      case "create": {
        const { username, display_name, role, password } = body;
        if (!ROLES.includes(role)) return json({ error: "invalid role" }, 400);
        if (role === "admin" && callerRole !== "admin") return json({ error: "forbidden" }, 403);
        if (typeof password !== "string" || password.length < 10) {
          return json({ error: "password must be at least 10 characters" }, 400);
        }
        if (!/^[a-z0-9_.]{3,30}$/.test(username ?? "")) {
          return json({ error: "invalid username" }, 400);
        }
        const { data: created, error } = await admin.auth.admin.createUser({
          email: `${username}@shop.local`,
          password,
          email_confirm: true,
        });
        if (error) return json({ error: error.message }, 400);
        const { error: pErr } = await admin.from("profiles").insert({
          id: created.user.id, username, display_name, role,
          must_change_password: true,
        });
        if (pErr) return json({ error: pErr.message }, 400);
        await auditAs("create_user", { username, role });
        return json({ ok: true, id: created.user.id });
      }

      case "reset": {
        const { user_id, password } = body;
        if (!canTouch(await targetRole(user_id))) return json({ error: "forbidden" }, 403);
        if (typeof password !== "string" || password.length < 10) {
          return json({ error: "password must be at least 10 characters" }, 400);
        }
        const { error } = await admin.auth.admin.updateUserById(user_id, { password });
        if (error) return json({ error: error.message }, 400);
        await admin.from("profiles").update({ must_change_password: true }).eq("id", user_id);
        await auditAs("reset_password", { user_id });
        return json({ ok: true });
      }

      case "set_active": {
        const { user_id, active } = body;
        if (!canTouch(await targetRole(user_id))) return json({ error: "forbidden" }, 403);
        await admin.from("profiles").update({ active: !!active }).eq("id", user_id);
        await auditAs(active ? "enable_user" : "disable_user", { user_id });
        return json({ ok: true });
      }

      case "set_role": {
        const { user_id, role } = body;
        if (!ROLES.includes(role)) return json({ error: "invalid role" }, 400);
        if (!canTouch(await targetRole(user_id))) return json({ error: "forbidden" }, 403);
        if (role === "admin" && callerRole !== "admin") return json({ error: "forbidden" }, 403);
        await admin.from("profiles").update({ role }).eq("id", user_id);
        await auditAs("set_role", { user_id, role });
        return json({ ok: true });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: "server error" }, 500);
  }
});
