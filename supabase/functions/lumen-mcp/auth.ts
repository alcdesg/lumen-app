/**
 * auth.ts
 *
 * Multi-user Bearer token authentication for lumen-mcp:
 * 1. Primary: Self-service personal keys stored as SHA-256 hashes in public.mcp_tokens
 *    (works for ANY Supabase Auth user: admin, editor, or viewer — zero manual secrets required)
 * 2. Optional legacy fallback: env secrets LUMEN_MCP_TOKEN_ALCIDES / LUMEN_MCP_TOKEN_PAULA
 * 3. Extensible for future OAuth 2.1 JWT verification (Abordagem C)
 *
 * Security invariants:
 * - Constant-time SHA-256 comparison
 * - Live auth.users verification (rejects deleted or banned users immediately)
 * - Fail-closed RBAC resolution with exact parity to private.current_user_role()
 * - Explicit account visibility (allowed_emails) enforcement
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type UserRole = "admin" | "editor" | "viewer";

export interface ActorContext {
  userId: string;
  email: string;
  role: UserRole;
  actorLabel: string;
}

export interface AccountVisibilityTarget {
  allowed_emails?: string[] | null;
}

/**
 * Safe user-facing validation / permission / conflict error.
 * Only DomainError messages are returned verbatim to MCP callers;
 * unexpected runtime/DB errors are logged server-side and masked.
 */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainError";
  }
}

const MIN_TOKEN_LENGTH = 24;
const USER_CACHE_TTL_MS = 60 * 1000;
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

interface CachedUser {
  id: string;
  email: string;
  expiresAt: number;
}

const userCache = new Map<string, CachedUser>();

async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return new Uint8Array(digest);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = await sha256Bytes(input);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function timingSafeStringEqualFixed(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Constant-time string comparison using SHA-256 digests so comparison timing
 * leaks neither prefix matches nor token length.
 */
async function timingSafeTokenEqual(provided: string, expected: string): Promise<boolean> {
  const [bytesA, bytesB] = await Promise.all([
    sha256Bytes(provided),
    sha256Bytes(expected),
  ]);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") || req.headers.get("Authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function isUserBanned(user: { banned_until?: string | null }): boolean {
  if (!user.banned_until) return false;
  const ts = Date.parse(user.banned_until);
  return Number.isFinite(ts) && ts > Date.now();
}

/**
 * Resolves effective role with exact fail-closed parity to private.current_user_role() in Postgres.
 */
async function resolveUserRole(
  supabase: SupabaseClient,
  email: string,
): Promise<UserRole> {
  const normalized = email.trim().toLowerCase();
  if (
    normalized === "alcides@lumen.com.br" ||
    normalized === "neto_gurgel@hotmail.com"
  ) {
    return "admin";
  }

  const { data, error } = await supabase
    .from("settings")
    .select("value")
    .eq("key", "user_roles")
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao consultar papéis de usuário (fail-closed): ${error.message}`);
  }

  const rolesObj = data?.value;
  if (rolesObj && typeof rolesObj === "object" && !Array.isArray(rolesObj)) {
    const mapped = String((rolesObj as Record<string, unknown>)[normalized] || "")
      .trim()
      .toLowerCase();
    if (mapped === "admin" || mapped === "editor" || mapped === "viewer") {
      return mapped;
    }
  }

  if (normalized === "paula@lumen.com.br") {
    return "editor";
  }

  return "viewer";
}

/**
 * Primary auth path: validates a personal self-service token against public.mcp_tokens (SHA-256 hash),
 * verifies live user existence and ban status in auth.users, and resolves current RBAC role.
 */
async function authenticateViaPersonalToken(
  providedToken: string,
  supabase: SupabaseClient,
): Promise<ActorContext | null> {
  const providedHash = await sha256Hex(providedToken);

  const { data: row, error } = await supabase
    .from("mcp_tokens")
    .select("id, user_id, token_hash, last_used_at, revoked_at")
    .eq("token_hash", providedHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (error) {
    throw new Error(`Falha ao consultar mcp_tokens: ${error.message}`);
  }
  if (!row || !row.token_hash || !timingSafeStringEqualFixed(String(row.token_hash), providedHash)) {
    return null;
  }

  const { data: userRes, error: userErr } = await supabase.auth.admin.getUserById(row.user_id);
  if (userErr || !userRes?.user) {
    return null;
  }
  if (isUserBanned(userRes.user)) {
    return null;
  }

  const liveEmail = (userRes.user.email || "").trim().toLowerCase();
  if (!liveEmail) {
    return null;
  }

  const role = await resolveUserRole(supabase, liveEmail);

  // Throttled non-blocking last_used_at touch (every 5 min) registered with EdgeRuntime.waitUntil
  const lastUsedMs = row.last_used_at ? Date.parse(String(row.last_used_at)) : 0;
  if (!lastUsedMs || Date.now() - lastUsedMs > LAST_USED_THROTTLE_MS) {
    const nowIso = new Date().toISOString();
    const touchPromise = Promise.resolve(
      supabase
        .from("mcp_tokens")
        .update({ last_used_at: nowIso })
        .eq("id", row.id)
        .is("revoked_at", null),
    )
      .then(({ error: touchErr }) => {
        if (touchErr) {
          console.warn("[lumen-mcp] last_used_at touch skipped:", touchErr.message);
        }
      })
      .catch((e: unknown) => console.warn("[lumen-mcp] last_used_at touch skipped:", e));

    const rt = (
      globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }
    ).EdgeRuntime;
    if (rt?.waitUntil) {
      rt.waitUntil(touchPromise);
    }
  }

  return {
    userId: userRes.user.id,
    email: liveEmail,
    role,
    actorLabel: `${liveEmail} (via Muse)`,
  };
}

/**
 * Legacy helper: resolves an active auth.users UUID by email (used only when legacy env secrets exist).
 */
async function resolveActiveUserIdByEmail(
  supabase: SupabaseClient,
  targetEmail: string,
): Promise<string | null> {
  const normalized = targetEmail.trim().toLowerCase();
  const cached = userCache.get(normalized);

  if (cached && cached.expiresAt > Date.now()) {
    const { data, error } = await supabase.auth.admin.getUserById(cached.id);
    if (!error && data?.user) {
      const liveEmail = (data.user.email || "").trim().toLowerCase();
      if (liveEmail === normalized && !isUserBanned(data.user)) {
        return data.user.id;
      }
      userCache.delete(normalized);
      return null;
    }
    userCache.delete(normalized);
  }

  let page = 1;
  const perPage = 200;
  while (page <= 10) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Falha ao consultar usuário autenticado: ${error.message}`);
    }
    const users = data?.users ?? [];
    for (const u of users) {
      const email = (u.email || "").trim().toLowerCase();
      if (email && !isUserBanned(u)) {
        userCache.set(email, {
          id: u.id,
          email,
          expiresAt: Date.now() + USER_CACHE_TTL_MS,
        });
      }
      if (email === normalized) {
        if (isUserBanned(u)) return null;
        return u.id;
      }
    }
    if (users.length < perPage) break;
    page++;
  }

  return null;
}

/**
 * Optional backward-compatible fallback for static env secrets (if ever configured).
 */
async function authenticateViaLegacyEnvSecrets(
  providedToken: string,
  supabase: SupabaseClient,
): Promise<ActorContext | null> {
  const candidates: Array<{ envKey: string; email: string }> = [
    { envKey: "LUMEN_MCP_TOKEN_ALCIDES", email: "alcides@lumen.com.br" },
    { envKey: "LUMEN_MCP_TOKEN_PAULA", email: "paula@lumen.com.br" },
  ];

  let matchedEmail: string | null = null;
  let matchCount = 0;

  for (const candidate of candidates) {
    const expected = (Deno.env.get(candidate.envKey) || "").trim();
    if (expected.length < MIN_TOKEN_LENGTH) continue;
    const isMatch = await timingSafeTokenEqual(providedToken, expected);
    if (isMatch) {
      matchCount++;
      matchedEmail = candidate.email;
    }
  }

  if (matchCount > 1) {
    throw new Error(
      "Configuração insegura: LUMEN_MCP_TOKEN_ALCIDES e LUMEN_MCP_TOKEN_PAULA não podem ter o mesmo valor.",
    );
  }
  if (!matchedEmail) return null;

  const userId = await resolveActiveUserIdByEmail(supabase, matchedEmail);
  if (!userId) return null;

  const role = await resolveUserRole(supabase, matchedEmail);
  return {
    userId,
    email: matchedEmail,
    role,
    actorLabel: `${matchedEmail} (via Muse)`,
  };
}

/**
 * Authenticates the incoming MCP request:
 * 1) Personal self-service keys from public.mcp_tokens (any user)
 * 2) Optional legacy env secrets fallback
 */
export async function authenticateRequest(
  req: Request,
  supabase: SupabaseClient,
): Promise<ActorContext | null> {
  const providedToken = extractBearerToken(req);
  if (!providedToken || providedToken.length < MIN_TOKEN_LENGTH) {
    return null;
  }

  const personalActor = await authenticateViaPersonalToken(providedToken, supabase);
  if (personalActor) {
    return personalActor;
  }

  return await authenticateViaLegacyEnvSecrets(providedToken, supabase);
}

/**
 * Checks whether the authenticated actor can view/transact on an account.
 * Mirrors accounts_select_authenticated RLS policy in Postgres.
 */
export function canAccessAccount(
  actor: ActorContext,
  account: AccountVisibilityTarget | null | undefined,
): boolean {
  if (!account) return false;
  if (actor.role === "admin") return true;
  const allowed = account.allowed_emails;
  if (!Array.isArray(allowed) || allowed.length === 0) {
    return true;
  }
  const actorEmail = actor.email.trim().toLowerCase();
  return allowed.some((e) => String(e || "").trim().toLowerCase() === actorEmail);
}

export function requireEditPermission(actor: ActorContext, actionLabel: string): void {
  if (actor.role !== "admin" && actor.role !== "editor") {
    throw new DomainError(
      `Permissão negada: seu perfil (${actor.role}) não pode ${actionLabel}.`,
    );
  }
}

export function requireAdminPermission(actor: ActorContext, actionLabel: string): void {
  if (actor.role !== "admin") {
    throw new DomainError(`Permissão negada: apenas administradores podem ${actionLabel}.`);
  }
}
