/**
 * auth.ts
 *
 * Constant-time Bearer token authentication, dynamic user_id & fail-closed RBAC resolution,
 * banned/deleted user verification, and account visibility (allowed_emails) enforcement.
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
const USER_CACHE_TTL_MS = 60 * 1000; // 60s short TTL + getUserById ban check

interface CachedUser {
  id: string;
  email: string;
  expiresAt: number;
}

const userCache = new Map<string, CachedUser>();

/**
 * Constant-time string comparison using SHA-256 digests so comparison timing
 * leaks neither prefix matches nor token length.
 */
async function timingSafeTokenEqual(provided: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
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
 * Resolves an active (non-banned, non-deleted) auth.users UUID by email.
 * Verifies ban/existence via getUserById on cache hit so revocations take effect immediately.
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
 * Authenticates the incoming request against configured per-user Edge Function secrets.
 * Always evaluates all configured tokens and fails closed if duplicate secrets exist.
 */
export async function authenticateRequest(
  req: Request,
  supabase: SupabaseClient,
): Promise<ActorContext | null> {
  const providedToken = extractBearerToken(req);
  if (!providedToken || providedToken.length < MIN_TOKEN_LENGTH) {
    return null;
  }

  const candidates: Array<{ envKey: string; email: string }> = [
    { envKey: "LUMEN_MCP_TOKEN_ALCIDES", email: "alcides@lumen.com.br" },
    { envKey: "LUMEN_MCP_TOKEN_PAULA", email: "paula@lumen.com.br" },
  ];

  let matchedEmail: string | null = null;
  let matchCount = 0;

  for (const candidate of candidates) {
    const expected = (Deno.env.get(candidate.envKey) || "").trim();
    if (expected.length < MIN_TOKEN_LENGTH) {
      continue;
    }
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

  if (!matchedEmail) {
    return null;
  }

  const userId = await resolveActiveUserIdByEmail(supabase, matchedEmail);
  if (!userId) {
    return null;
  }

  const role = await resolveUserRole(supabase, matchedEmail);
  return {
    userId,
    email: matchedEmail,
    role,
    actorLabel: `${matchedEmail} (via Muse)`,
  };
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
