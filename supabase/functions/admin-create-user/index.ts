/**
 * admin-create-user/index.ts
 *
 * Admin-only server-side user provisioning for Lumen.
 * Replaces client-side supabase.auth.signUp() so creating a new family member
 * never hijacks or overwrites the admin's active browser session.
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};

function jsonRes(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonRes({ error: "Método não permitido. Use POST." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error("[admin-create-user] Missing Supabase env vars.");
    return jsonRes({ error: "Configuração interna indisponível." }, 500);
  }

  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authHeader)) {
    return jsonRes({ error: "Não autenticado." }, 401);
  }

  // 1. Verify caller identity & admin role via caller's own JWT + RLS/RPC
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
  if (callerErr || !callerAuth?.user) {
    return jsonRes({ error: "Sessão inválida ou expirada." }, 401);
  }

  const { data: roleData, error: roleErr } = await callerClient.rpc("get_my_role");
  if (roleErr || roleData !== "admin") {
    return jsonRes(
      { error: "Permissão negada: apenas administradores podem cadastrar novos usuários." },
      403,
    );
  }

  // 2. Parse and validate request payload
  let body: { email?: unknown; password?: unknown; role?: unknown };
  try {
    body = await req.json();
  } catch {
    return jsonRes({ error: "Corpo JSON inválido." }, 400);
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const role = typeof body.role === "string" ? body.role.trim().toLowerCase() : "editor";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonRes({ error: "Informe um e-mail válido." }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return jsonRes({ error: "A senha provisória deve ter entre 6 e 128 caracteres." }, 400);
  }
  if (role !== "admin" && role !== "editor" && role !== "viewer") {
    return jsonRes({ error: 'Nível de acesso inválido. Use "admin", "editor" ou "viewer".' }, 400);
  }

  // 3. Provision user with Admin API (email_confirm: true so internal family emails work immediately)
  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (createErr || !created?.user) {
    const rawMsg = createErr?.message || "Falha ao criar usuário.";
    const friendly = /already|registered|exists/i.test(rawMsg)
      ? `O e-mail ${email} já está cadastrado no Supabase.`
      : rawMsg;
    return jsonRes({ error: friendly }, 400);
  }

  // 4. Persist role in public.settings.user_roles (abort on SELECT error to avoid wiping existing roles)
  const { data: existingSettings, error: selectErr } = await adminClient
    .from("settings")
    .select("value")
    .eq("key", "user_roles")
    .maybeSingle();

  if (selectErr) {
    console.error("[admin-create-user] settings select failed:", selectErr.message);
    return jsonRes(
      {
        error: "Usuário criado, mas falhou a leitura de user_roles para salvar o perfil. Ajuste o perfil na seção de papéis.",
        user: { id: created.user.id, email, role },
      },
      500,
    );
  }

  const currentRoles: Record<string, string> =
    existingSettings?.value && typeof existingSettings.value === "object" && !Array.isArray(existingSettings.value)
      ? { ...(existingSettings.value as Record<string, string>) }
      : {};
  currentRoles[email] = role;

  const { error: settingsErr } = await adminClient.from("settings").upsert({
    key: "user_roles",
    value: currentRoles,
    user_id: callerAuth.user.id,
  });

  if (settingsErr) {
    console.error("[admin-create-user] settings upsert failed:", settingsErr.message);
    return jsonRes(
      {
        error: "Usuário criado, mas houve falha ao salvar o perfil de acesso. Ajuste o perfil na seção de papéis.",
        user: { id: created.user.id, email, role },
      },
      500,
    );
  }

  return jsonRes({
    user: {
      id: created.user.id,
      email,
      role,
    },
  }, 201);
});
