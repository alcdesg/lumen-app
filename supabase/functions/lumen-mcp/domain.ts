/**
 * domain.ts
 *
 * Financial domain engine and ACID persistence service for lumen-mcp.
 * Strict parity with src/domain/FinancialEngine.js and src/application/LumenApp.js:
 * - Integer centavos arithmetic with safe-integer & magnitude bounds
 * - Strict ISO calendar dates (YYYY-MM-DD) and America/Sao_Paulo local "today"
 * - ACID append-only versioned transactions via service_role Postgres RPC (FOR UPDATE + optimistic locking)
 * - Full pagination (> 1,000 rows, deterministic ID tiebreakers, bounded pages)
 * - Explicit allowed_emails & RBAC enforcement across accounts, transactions and scenario_items
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type ActorContext,
  canAccessAccount,
  DomainError,
  requireAdminPermission,
  requireEditPermission,
} from "./auth.ts";

// ============================================================================
// Types
// ============================================================================

export type MemberName = string;
export type CategoryType = "income" | "expense";
export type TransactionStatus = "planned" | "confirmed";

export interface AccountRow {
  id: string;
  name: string;
  initial_balance: number;
  is_active: boolean;
  allowed_emails: string[];
  created_at: string;
  updated_at: string;
  created_by_user: string | null;
  user_id: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  type: CategoryType;
  is_active: boolean;
  created_by_user: string | null;
  user_id: string;
}

export interface TransactionRow {
  id: string;
  version: number;
  account_id: string;
  category_id: string;
  description: string;
  amount: number;
  date: string;
  status: TransactionStatus;
  is_active: boolean;
  is_deleted: boolean;
  parent_id: string | null;
  import_batch_id: string | null;
  replaced_by_version: number | null;
  member: MemberName;
  created_at: string;
  updated_at: string;
  created_by_user: string | null;
  user_id: string;
}

export interface ScenarioRow {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  created_by_user: string | null;
  user_id: string;
}

export interface ScenarioItemRow {
  id: string;
  scenario_id: string;
  type: CategoryType;
  amount: number;
  description: string;
  date: string;
  category_id: string | null;
  account_id: string | null;
  member: MemberName | null;
  status: "draft" | "materialized";
  materialized_transaction_id: string | null;
  valor_orcado: number | null;
  data_orcada: string | null;
  created_at: string;
  updated_at: string;
  created_by_user: string | null;
  user_id: string;
}

export interface LoadedState {
  accounts: AccountRow[];
  categories: CategoryRow[];
  /** All raw versions whose latest version belongs to an accessible account */
  accessibleTransactionsHistory: TransactionRow[];
  /** Active non-deleted latest versions belonging to ACTIVE & accessible accounts (parity with LumenApp.js) */
  activeTransactions: TransactionRow[];
  /** Active non-deleted latest versions belonging to ANY accessible account (including inactive) */
  allAccessibleActiveTransactions: TransactionRow[];
  /** Soft-deleted latest versions belonging to active & accessible accounts */
  trashedTransactions: TransactionRow[];
  scenarios: ScenarioRow[];
  scenarioItems: ScenarioItemRow[];
}

const MAX_MONETARY_AMOUNT = 1_000_000_000; // R$ 1 bilhão safety cap
const MAX_FETCH_PAGES = 50; // 50,000 rows safety cap

// ============================================================================
// Pure Math, Date & Normalization Helpers (Parity with FinancialEngine.js)
// ============================================================================

export function toCents(value: number | string | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) {
    throw new DomainError("Valor monetário inválido.");
  }
  if (Math.abs(num) > MAX_MONETARY_AMOUNT) {
    throw new DomainError(`Valor excede o limite permitido (R$ ${MAX_MONETARY_AMOUNT.toLocaleString("pt-BR")}).`);
  }
  const cents = Math.round(num * 100);
  if (!Number.isSafeInteger(cents)) {
    throw new DomainError("Valor monetário fora da precisão segura.");
  }
  return cents;
}

export function fromCents(cents: number): number {
  const val = Math.round(cents) / 100;
  return Object.is(val, -0) ? 0 : val;
}

export function normalizeName(str: string | null | undefined): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

export function isValidISODate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  if (y < 1970 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function assertValidISODate(dateStr: string, label = "Data"): void {
  if (!isValidISODate(dateStr)) {
    throw new DomainError(`${label} inválida "${dateStr}". Use uma data de calendário válida no formato AAAA-MM-DD.`);
  }
}

export function parseISODateUTC(dateStr: string): number {
  if (!isValidISODate(dateStr)) return NaN;
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(startDateStr: string, endDateStr: string): number {
  const startMs = parseISODateUTC(startDateStr);
  const endMs = parseISODateUTC(endDateStr);
  if (isNaN(startMs) || isNaN(endMs)) return 0;
  return Math.round((endMs - startMs) / 86400000);
}

export function addDays(dateStr: string, days: number): string {
  const baseMs = parseISODateUTC(dateStr);
  if (isNaN(baseMs)) {
    throw new DomainError(`Data inválida em addDays: "${dateStr}"`);
  }
  const dt = new Date(baseMs + Number(days) * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDaysRange(startDateStr: string, endDateStr: string): string[] {
  const startMs = parseISODateUTC(startDateStr);
  const endMs = parseISODateUTC(endDateStr);
  if (isNaN(startMs) || isNaN(endMs) || startMs > endMs) {
    return [];
  }
  const totalDays = Math.round((endMs - startMs) / 86400000) + 1;
  if (totalDays > 55000) {
    throw new DomainError(`Intervalo de datas excessivo (${totalDays} dias).`);
  }
  const days: string[] = [];
  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(startMs + i * 86400000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    days.push(`${y}-${m}-${d}`);
  }
  return days;
}

export function buildClampedDate(year: number, month1Based: number, day: number): string {
  const y = Number(year);
  const m = Number(month1Based);
  const d = Math.max(1, Math.min(31, Number(day) || 1));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDay);
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function addMonthsToKey(
  monthKey: string,
  offsetMonths: number,
): { year: number; month: number; monthKey: string } {
  const [y, m] = monthKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + Number(offsetMonths), 1));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    monthKey: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`,
  };
}

export function getTodaySaoPaulo(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

export function normalizeMember(member?: string | null): MemberName {
  const clean = String(member || "").replace(/\s+/g, " ").trim();
  if (!clean) return "Casal";
  const norm = normalizeName(clean);
  if (norm === "paula") return "Paula";
  if (norm === "alcides") return "Alcides";
  if (norm === "casal" || norm === "compartilhado") return "Casal";
  if (clean.length > 40) {
    throw new DomainError("Nome do responsável deve ter no máximo 40 caracteres.");
  }
  return clean;
}

function normalizeMemberSafe(member?: string | null): MemberName {
  const clean = String(member || "").replace(/\s+/g, " ").trim();
  if (!clean) return "Casal";
  const norm = normalizeName(clean);
  if (norm === "paula") return "Paula";
  if (norm === "alcides") return "Alcides";
  if (norm === "casal" || norm === "compartilhado") return "Casal";
  return clean.slice(0, 40);
}

function validateAmountMatchesCategory(amount: number, category: CategoryRow): void {
  if (category.type === "income" && amount <= 0) {
    throw new DomainError(
      `A categoria "${category.name}" é de Receita e exige valor positivo (> 0).`,
    );
  }
  if (category.type === "expense" && amount >= 0) {
    throw new DomainError(
      `A categoria "${category.name}" é de Despesa e exige valor negativo (< 0).`,
    );
  }
}

function generatePrefixedId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function formatTransactionCompact(
  tx: TransactionRow,
  extra?: { account_name?: string; category_name?: string },
) {
  return {
    id: tx.id,
    version: tx.version,
    date: tx.date,
    description: tx.description,
    amount: tx.amount,
    status: tx.status,
    member: tx.member,
    account_id: tx.account_id,
    ...(extra?.account_name ? { account_name: extra.account_name } : {}),
    category_id: tx.category_id,
    ...(extra?.category_name ? { category_name: extra.category_name } : {}),
    is_deleted: tx.is_deleted || undefined,
    created_by_user: tx.created_by_user,
  };
}

function formatAccountForActor(acc: AccountRow, actor: ActorContext) {
  const base = {
    id: acc.id,
    name: acc.name,
    initial_balance: acc.initial_balance,
    is_active: acc.is_active,
    is_private: Array.isArray(acc.allowed_emails) && acc.allowed_emails.length > 0,
  };
  if (actor.role === "admin") {
    return { ...base, allowed_emails: acc.allowed_emails || [] };
  }
  return base;
}

function rethrowRpcError(err: { message?: string } | null, context: string): never {
  const msg = err?.message || "Erro desconhecido no banco.";
  if (msg.startsWith("CONFLICT:")) {
    throw new DomainError(msg.replace(/^CONFLICT:\s*/, ""));
  }
  console.error(`[lumen-mcp] ${context}:`, msg);
  throw new Error(`${context}: ${msg}`);
}

// ============================================================================
// Paginated Data Loader (Deterministic, Bounded, Deduplicate-Before-Filter)
// ============================================================================

async function fetchAllRows<T>(
  supabase: SupabaseClient,
  table: string,
  orderBy: Array<{ column: string; ascending?: boolean }> = [],
): Promise<T[]> {
  const pageSize = 1000;
  let from = 0;
  let pages = 0;
  const rows: T[] = [];

  while (pages < MAX_FETCH_PAGES) {
    let query = supabase.from(table).select("*");
    for (const ord of orderBy) {
      query = query.order(ord.column, { ascending: ord.ascending ?? true });
    }
    const { data, error } = await query.range(from, from + pageSize - 1);
    if (error) {
      console.error(`[lumen-mcp] fetchAllRows(${table}) error:`, error.message);
      throw new Error(`Erro ao ler tabela ${table}: ${error.message}`);
    }
    const batch = (data || []) as T[];
    rows.push(...batch);
    pages++;
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

function getLatestVersionMap(transactions: TransactionRow[]): Map<string, TransactionRow> {
  const latestById = new Map<string, TransactionRow>();
  for (const tx of transactions) {
    const existing = latestById.get(tx.id);
    if (!existing || Number(tx.version) > Number(existing.version)) {
      latestById.set(tx.id, tx);
    }
  }
  return latestById;
}

export async function loadState(
  supabase: SupabaseClient,
  actor: ActorContext,
  options: { includeTransactions?: boolean; includeScenarios?: boolean } = {},
): Promise<LoadedState> {
  const includeTransactions = options.includeTransactions !== false;
  const includeScenarios = options.includeScenarios === true;

  const [rawAccounts, rawCategories, rawTransactions] = await Promise.all([
    fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]),
    fetchAllRows<CategoryRow>(supabase, "categories", [{ column: "id" }]),
    includeTransactions
      ? fetchAllRows<TransactionRow>(supabase, "transactions", [
        { column: "id" },
        { column: "version" },
      ])
      : Promise.resolve([] as TransactionRow[]),
  ]);

  const accounts = rawAccounts
    .filter((acc) => canAccessAccount(actor, acc))
    .map((acc) => ({
      ...acc,
      initial_balance: fromCents(toCents(acc.initial_balance)),
      allowed_emails: Array.isArray(acc.allowed_emails) ? acc.allowed_emails : [],
    }));

  const accessibleAccountIds = new Set(accounts.map((a) => a.id));
  const activeAccountIds = new Set(accounts.filter((a) => a.is_active).map((a) => a.id));

  // Normalize ALL transactions and deduplicate to highest version BEFORE checking account visibility
  // so a tx moved to a private account in v2 never leaks stale v1 to non-admins.
  const normalizedAll: TransactionRow[] = rawTransactions.map((tx) => ({
    ...tx,
    version: Number(tx.version),
    amount: fromCents(toCents(tx.amount)),
    member: normalizeMemberSafe(tx.member),
  }));

  const latestById = getLatestVersionMap(normalizedAll);
  const visibleTxIds = new Set<string>();
  const activeTransactions: TransactionRow[] = [];
  const allAccessibleActiveTransactions: TransactionRow[] = [];
  const trashedTransactions: TransactionRow[] = [];

  for (const latest of latestById.values()) {
    if (!accessibleAccountIds.has(latest.account_id)) continue;
    visibleTxIds.add(latest.id);
    if (latest.is_active && !latest.is_deleted) {
      allAccessibleActiveTransactions.push(latest);
      if (activeAccountIds.has(latest.account_id)) {
        activeTransactions.push(latest);
      }
    } else if (latest.is_deleted && activeAccountIds.has(latest.account_id)) {
      trashedTransactions.push(latest);
    }
  }

  const accessibleTransactionsHistory = normalizedAll.filter(
    (tx) => visibleTxIds.has(tx.id) && accessibleAccountIds.has(tx.account_id),
  );

  let scenarios: ScenarioRow[] = [];
  let scenarioItems: ScenarioItemRow[] = [];
  if (includeScenarios) {
    [scenarios, scenarioItems] = await Promise.all([
      fetchAllRows<ScenarioRow>(supabase, "scenarios", [
        { column: "created_at" },
        { column: "id" },
      ]),
      fetchAllRows<ScenarioItemRow>(supabase, "scenario_items", [
        { column: "date" },
        { column: "id" },
      ]),
    ]);
    // Enforce account privacy on scenario_items (parity with tightened RLS)
    scenarioItems = scenarioItems
      .filter((it) => !it.account_id || accessibleAccountIds.has(it.account_id))
      .map((it) => ({
        ...it,
        amount: fromCents(toCents(it.amount)),
        member: it.member ? normalizeMemberSafe(it.member) : "Casal",
        valor_orcado: it.valor_orcado !== null && it.valor_orcado !== undefined
          ? fromCents(toCents(it.valor_orcado))
          : null,
      }));
  }

  return {
    accounts,
    categories: rawCategories,
    accessibleTransactionsHistory,
    activeTransactions,
    allAccessibleActiveTransactions,
    trashedTransactions,
    scenarios,
    scenarioItems,
  };
}

// ============================================================================
// Entity Resolution Helpers (ID or Name with Disambiguation)
// ============================================================================

export function resolveAccount(
  accounts: AccountRow[],
  ref: { account_id?: string; account_name?: string },
  opts: { requireActive?: boolean } = { requireActive: true },
): AccountRow {
  const pool = opts.requireActive ? accounts.filter((a) => a.is_active) : accounts;

  if (ref.account_id) {
    const found = pool.find((a) => a.id === ref.account_id);
    if (!found) {
      throw new DomainError(
        `Conta com ID "${ref.account_id}" não encontrada, inativa ou sem permissão de acesso.`,
      );
    }
    return found;
  }

  if (ref.account_name !== undefined) {
    const target = normalizeName(ref.account_name);
    if (!target) {
      throw new DomainError("Informe um account_name não vazio ou account_id.");
    }
    const exact = pool.filter((a) => normalizeName(a.name) === target);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) {
      throw new DomainError(
        `Múltiplas contas com nome "${ref.account_name}": ${exact.map((a) => `${a.name} (${a.id})`).join(", ")}. Informe o account_id.`,
      );
    }
    const partial = pool.filter((a) => normalizeName(a.name).includes(target));
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) {
      throw new DomainError(
        `Nome de conta ambíguo "${ref.account_name}". Candidatas: ${partial.map((a) => `${a.name} (${a.id})`).join(", ")}.`,
      );
    }
    const available = pool.map((a) => a.name).join(", ") || "nenhuma";
    throw new DomainError(
      `Conta "${ref.account_name}" não encontrada. Contas disponíveis: ${available}.`,
    );
  }

  throw new DomainError("Informe account_id ou account_name.");
}

export function resolveCategory(
  categories: CategoryRow[],
  ref: { category_id?: string; category_name?: string; preferred_type?: CategoryType },
  opts: { requireActive?: boolean } = { requireActive: true },
): CategoryRow {
  const pool = opts.requireActive ? categories.filter((c) => c.is_active) : categories;

  if (ref.category_id) {
    const found = pool.find((c) => c.id === ref.category_id);
    if (!found) {
      throw new DomainError(`Categoria com ID "${ref.category_id}" não encontrada ou inativa.`);
    }
    return found;
  }

  if (ref.category_name !== undefined) {
    const target = normalizeName(ref.category_name);
    if (!target) {
      throw new DomainError("Informe um category_name não vazio ou category_id.");
    }
    const exactAll = pool.filter((c) => normalizeName(c.name) === target);
    const exactTyped = ref.preferred_type
      ? exactAll.filter((c) => c.type === ref.preferred_type)
      : exactAll;

    if (exactTyped.length === 1) return exactTyped[0];
    if (exactAll.length === 1) return exactAll[0];
    if (exactAll.length > 1) {
      throw new DomainError(
        `Categoria "${ref.category_name}" existe em ambos os tipos (${exactAll.map((c) => `${c.name} [${c.type}] (${c.id})`).join(", ")}). Informe category_id ou category_type.`,
      );
    }

    const partial = pool.filter((c) => normalizeName(c.name).includes(target));
    const partialTyped = ref.preferred_type
      ? partial.filter((c) => c.type === ref.preferred_type)
      : partial;

    if (partialTyped.length === 1) return partialTyped[0];
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) {
      throw new DomainError(
        `Nome de categoria ambíguo "${ref.category_name}". Candidatas: ${partial.map((c) => `${c.name} [${c.type}] (${c.id})`).join(", ")}.`,
      );
    }

    const available = pool.map((c) => `${c.name} (${c.type})`).join(", ") || "nenhuma";
    throw new DomainError(
      `Categoria "${ref.category_name}" não encontrada. Categorias disponíveis: ${available}.`,
    );
  }

  throw new DomainError("Informe category_id ou category_name.");
}

// ============================================================================
// ACID Batch Commit RPC Wrapper
// ============================================================================

interface RpcUpdatePayload {
  id: string;
  expected_version: number;
  allow_confirmed?: boolean;
  is_restore?: boolean;
  account_id?: string;
  category_id?: string;
  description?: string;
  amount?: number;
  date?: string;
  status?: TransactionStatus;
  member?: MemberName;
  is_deleted?: boolean;
  is_active?: boolean;
}

interface RpcCreationPayload {
  id: string;
  account_id: string;
  category_id: string;
  description: string;
  amount: number;
  date: string;
  status: TransactionStatus;
  member: MemberName;
}

async function commitTransactionBatchRpc(
  supabase: SupabaseClient,
  actor: ActorContext,
  updates: RpcUpdatePayload[],
  creations: RpcCreationPayload[],
): Promise<{ updated: TransactionRow[]; created: TransactionRow[] }> {
  const { data, error } = await supabase.rpc("mcp_commit_transaction_batch", {
    p_updates: updates,
    p_creations: creations,
    p_actor_label: actor.actorLabel,
    p_user_id: actor.userId,
  });

  if (error) {
    rethrowRpcError(error, "mcp_commit_transaction_batch");
  }

  const parsed = (data || {}) as {
    updated?: TransactionRow[];
    created?: TransactionRow[];
  };
  return {
    updated: (parsed.updated || []).map((t) => ({
      ...t,
      version: Number(t.version),
      amount: fromCents(toCents(t.amount)),
      member: normalizeMemberSafe(t.member),
    })),
    created: (parsed.created || []).map((t) => ({
      ...t,
      version: Number(t.version),
      amount: fromCents(toCents(t.amount)),
      member: normalizeMemberSafe(t.member),
    })),
  };
}

// ============================================================================
// Financial Calculations (Parity with FinancialEngine.js)
// ============================================================================

export function calculateDailyBalances(
  accounts: AccountRow[],
  activeTransactions: TransactionRow[],
  startDateStr: string,
  endDateStr: string,
) {
  const activeAccounts = accounts.filter((a) => a.is_active);
  const activeAccountIds = new Set(activeAccounts.map((a) => a.id));
  const effectiveTxs = activeTransactions.filter(
    (t) => t.is_active && !t.is_deleted && activeAccountIds.has(t.account_id),
  );

  const initialCents = activeAccounts.reduce((sum, acc) => sum + toCents(acc.initial_balance), 0);
  const priorCents = effectiveTxs
    .filter((t) => t.date < startDateStr)
    .reduce((sum, t) => sum + toCents(t.amount), 0);

  let runningCents = initialCents + priorCents;
  const days = getDaysRange(startDateStr, endDateStr);
  const txByDate = new Map<string, TransactionRow[]>();

  for (const t of effectiveTxs) {
    if (t.date >= startDateStr && t.date <= endDateStr) {
      const list = txByDate.get(t.date) || [];
      list.push(t);
      txByDate.set(t.date, list);
    }
  }

  const daily: Record<
    string,
    { date: string; income: number; expense: number; balance: number }
  > = {};

  for (const day of days) {
    const dayTxs = txByDate.get(day) || [];
    let incomeCents = 0;
    let expenseCents = 0;
    let netCents = 0;

    for (const t of dayTxs) {
      const c = toCents(t.amount);
      netCents += c;
      if (c > 0) incomeCents += c;
      else if (c < 0) expenseCents += Math.abs(c);
    }

    runningCents += netCents;
    daily[day] = {
      date: day,
      income: fromCents(incomeCents),
      expense: fromCents(expenseCents),
      balance: fromCents(runningCents),
    };
  }

  return daily;
}

export function computeFinancialSummary(state: LoadedState, refDate?: string) {
  const todayStr = refDate || getTodaySaoPaulo();
  assertValidISODate(todayStr, "Data de referência");

  const endDateStr = addDays(todayStr, 30);
  const dailyBalances = calculateDailyBalances(
    state.accounts,
    state.activeTransactions,
    todayStr,
    endDateStr,
  );

  const todayData = dailyBalances[todayStr] || { balance: 0 };
  const cashToday = fromCents(toCents(todayData.balance));
  const futureDays = getDaysRange(todayStr, endDateStr);

  let cashFuture30d = cashToday;
  let lowestBalance30d = cashToday;
  let lowestBalanceDate = todayStr;

  for (const day of futureDays) {
    const d = dailyBalances[day];
    if (d) {
      const bal = fromCents(toCents(d.balance));
      if (bal < lowestBalance30d) {
        lowestBalance30d = bal;
        lowestBalanceDate = day;
      }
      cashFuture30d = bal;
    }
  }

  const activeAccounts = state.accounts.filter((a) => a.is_active);
  const effectiveTxs = state.activeTransactions;

  const futureIncomes = effectiveTxs
    .filter((t) => t.date > todayStr && t.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const daysToNextIncome = futureIncomes.length > 0
    ? daysBetween(todayStr, futureIncomes[0].date)
    : null;

  let totalConfirmedCents = 0;
  let totalOverduePlannedCents = 0;

  const accountSummaries = activeAccounts.map((acc) => {
    const accTxsUpToToday = effectiveTxs.filter(
      (t) => t.account_id === acc.id && t.date <= todayStr,
    );
    const confirmedCents =
      toCents(acc.initial_balance) +
      accTxsUpToToday
        .filter((t) => t.status === "confirmed")
        .reduce((s, t) => s + toCents(t.amount), 0);
    const plannedOverdueCents = accTxsUpToToday
      .filter((t) => t.status === "planned")
      .reduce((s, t) => s + toCents(t.amount), 0);

    totalConfirmedCents += confirmedCents;
    totalOverduePlannedCents += plannedOverdueCents;

    return {
      id: acc.id,
      name: acc.name,
      confirmed_balance_today: fromCents(confirmedCents),
      overdue_planned_total: fromCents(plannedOverdueCents),
      consolidated_balance_today: fromCents(confirmedCents + plannedOverdueCents),
      is_private: acc.allowed_emails.length > 0,
    };
  });

  const overdueTasksCount = effectiveTxs.filter(
    (t) => t.status === "planned" && t.date <= todayStr,
  ).length;

  return {
    reference_date: todayStr,
    cash_today_confirmed: fromCents(totalConfirmedCents),
    overdue_planned_net_total: fromCents(totalOverduePlannedCents),
    cash_today_consolidated: cashToday,
    cash_projected_30d: cashFuture30d,
    lowest_balance_30d: lowestBalance30d,
    lowest_balance_date: lowestBalanceDate,
    decision_margin: lowestBalance30d,
    days_to_next_income: daysToNextIncome,
    overdue_planned_count: overdueTasksCount,
    accounts: accountSummaries,
  };
}

// ============================================================================
// Recurring Series (Parity with LumenApp.js)
// ============================================================================

export function getRecurringSeriesKey(tx: {
  description: string;
  member?: string | null;
  category_id: string;
  account_id: string;
  amount: number;
}): string {
  const type = Number(tx.amount) >= 0 ? "income" : "expense";
  return [
    normalizeName(tx.description),
    normalizeName(tx.member || "Casal"),
    tx.category_id || "",
    tx.account_id || "",
    type,
  ].join("||");
}

export interface RecurringSeries {
  key: string;
  description: string;
  member: MemberName;
  category_id: string;
  category_name: string;
  account_id: string;
  account_name: string;
  type: CategoryType;
  typical_day: number;
  count: number;
  future_planned_count: number;
  last_amount: number;
  last_date: string | null;
  transactions: TransactionRow[];
}

export function buildRecurringSeries(state: LoadedState): RecurringSeries[] {
  const todayStr = getTodaySaoPaulo();
  const map = new Map<
    string,
    Omit<
      RecurringSeries,
      "typical_day" | "count" | "future_planned_count" | "last_amount" | "last_date"
    >
  >();

  for (const tx of state.activeTransactions) {
    const key = getRecurringSeriesKey(tx);
    if (!map.has(key)) {
      const cat = state.categories.find((c) => c.id === tx.category_id);
      const acc = state.accounts.find((a) => a.id === tx.account_id);
      map.set(key, {
        key,
        description: tx.description,
        member: tx.member || "Casal",
        category_id: tx.category_id,
        category_name: cat ? cat.name : "Sem Categoria",
        account_id: tx.account_id,
        account_name: acc ? acc.name : "Sem Conta",
        type: tx.amount >= 0 ? "income" : "expense",
        transactions: [],
      });
    }
    map.get(key)!.transactions.push(tx);
  }

  const list: RecurringSeries[] = Array.from(map.values()).map((series) => {
    series.transactions.sort(
      (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
    );
    const dayFreq = new Map<number, number>();
    for (const t of series.transactions) {
      const d = parseInt((t.date || "").split("-")[2], 10) || 1;
      dayFreq.set(d, (dayFreq.get(d) || 0) + 1);
    }
    let typicalDay = 1;
    let maxCount = -1;
    for (const [day, count] of dayFreq.entries()) {
      if (count > maxCount || (count === maxCount && day < typicalDay)) {
        maxCount = count;
        typicalDay = day;
      }
    }
    const lastTx = series.transactions[series.transactions.length - 1];
    const futurePlannedCount = series.transactions.filter(
      (t) => t.status === "planned" && t.date >= todayStr,
    ).length;

    return {
      ...series,
      typical_day: typicalDay,
      count: series.transactions.length,
      future_planned_count: futurePlannedCount,
      last_amount: lastTx ? Math.abs(lastTx.amount) : 0,
      last_date: lastTx ? lastTx.date : null,
    };
  });

  list.sort((a, b) => {
    const aCard = normalizeName(a.category_name).includes("cartao") ? 0 : 1;
    const bCard = normalizeName(b.category_name).includes("cartao") ? 0 : 1;
    if (aCard !== bCard) return aCard - bCard;
    if ((b.count > 1) !== (a.count > 1)) return b.count > 1 ? 1 : -1;
    return a.description.localeCompare(b.description) || a.member.localeCompare(b.member);
  });

  return list;
}

// ============================================================================
// Transaction Operations (Create, Update, Confirm, Soft-Delete, History, Restore)
// ============================================================================

export async function createTransactionOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    description: string;
    amount: number;
    date: string;
    account_id?: string;
    account_name?: string;
    category_id?: string;
    category_name?: string;
    category_type?: CategoryType;
    status?: TransactionStatus;
    member?: string;
  },
) {
  requireEditPermission(actor, "criar lançamentos");
  const state = await loadState(supabase, actor, { includeTransactions: false });

  const description = String(input.description || "").trim();
  if (!description) throw new DomainError("A descrição é obrigatória.");
  assertValidISODate(input.date);

  const rawCents = toCents(input.amount);
  if (rawCents === 0) {
    throw new DomainError("O valor deve ser diferente de zero.");
  }

  const account = resolveAccount(state.accounts, {
    account_id: input.account_id,
    account_name: input.account_name,
  });

  const preferredType: CategoryType | undefined =
    input.category_type ?? (input.amount < 0 ? "expense" : undefined);

  const category = resolveCategory(state.categories, {
    category_id: input.category_id,
    category_name: input.category_name,
    preferred_type: preferredType,
  });

  const absCents = Math.abs(rawCents);
  const signedAmount = fromCents(category.type === "income" ? absCents : -absCents);
  validateAmountMatchesCategory(signedAmount, category);

  const member = normalizeMember(input.member);
  const todayStr = getTodaySaoPaulo();
  const status: TransactionStatus = input.status ?? (input.date <= todayStr ? "confirmed" : "planned");

  const { created } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [],
    [
      {
        id: generatePrefixedId("tx"),
        account_id: account.id,
        category_id: category.id,
        description,
        amount: signedAmount,
        date: input.date,
        status,
        member,
      },
    ],
  );

  return {
    transaction: formatTransactionCompact(created[0], {
      account_name: account.name,
      category_name: category.name,
    }),
  };
}

export async function updateTransactionOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    transaction_id: string;
    description?: string;
    amount?: number;
    date?: string;
    account_id?: string;
    account_name?: string;
    category_id?: string;
    category_name?: string;
    category_type?: CategoryType;
    status?: TransactionStatus;
    member?: string;
    allow_confirmed?: boolean;
  },
) {
  requireEditPermission(actor, "editar lançamentos");
  const state = await loadState(supabase, actor);

  const activeTx = state.activeTransactions.find((t) => t.id === input.transaction_id);
  if (!activeTx) {
    throw new DomainError(
      `Lançamento ativo "${input.transaction_id}" não encontrado ou pertence a conta inativa/sem permissão.`,
    );
  }

  if (activeTx.status === "confirmed" && !input.allow_confirmed) {
    throw new DomainError(
      `O lançamento "${activeTx.description}" (${activeTx.date}) já está CONFIRMADO. Confirme com o usuário e envie allow_confirmed: true.`,
    );
  }

  let nextAccountId = activeTx.account_id;
  if (input.account_id || input.account_name) {
    if (input.account_id === activeTx.account_id && !input.account_name) {
      nextAccountId = activeTx.account_id;
    } else {
      const acc = resolveAccount(state.accounts, {
        account_id: input.account_id,
        account_name: input.account_name,
      });
      nextAccountId = acc.id;
    }
  }

  let nextCategory = state.categories.find((c) => c.id === activeTx.category_id);
  let categoryChanged = false;
  if (input.category_id || input.category_name) {
    if (input.category_id === activeTx.category_id && !input.category_name) {
      categoryChanged = false;
    } else {
      const preferredType: CategoryType | undefined =
        input.category_type ?? (input.amount !== undefined && input.amount < 0 ? "expense" : undefined);
      const resolved = resolveCategory(state.categories, {
        category_id: input.category_id,
        category_name: input.category_name,
        preferred_type: preferredType,
      });
      categoryChanged = resolved.id !== activeTx.category_id;
      nextCategory = resolved;
    }
  }

  let nextAmount = activeTx.amount;
  if (input.amount !== undefined) {
    const rawCents = toCents(input.amount);
    if (rawCents === 0) {
      throw new DomainError("O valor informado deve ser diferente de zero.");
    }
    const absCents = Math.abs(rawCents);
    if (categoryChanged && nextCategory) {
      nextAmount = fromCents(nextCategory.type === "income" ? absCents : -absCents);
    } else if (!categoryChanged && nextCategory) {
      // Preserve legacy opposite-sign if unchanged category; otherwise follow category sign
      const isLegacyOpposite =
        (nextCategory.type === "expense" && activeTx.amount > 0) ||
        (nextCategory.type === "income" && activeTx.amount < 0);
      const sign = isLegacyOpposite
        ? Math.sign(activeTx.amount)
        : (nextCategory.type === "income" ? 1 : -1);
      nextAmount = fromCents(sign * absCents);
    } else {
      nextAmount = fromCents(Math.sign(activeTx.amount) * absCents);
    }
  } else if (categoryChanged && nextCategory) {
    const absCents = Math.abs(toCents(activeTx.amount));
    nextAmount = fromCents(nextCategory.type === "income" ? absCents : -absCents);
  }

  if (nextCategory && (categoryChanged || Math.sign(nextAmount) !== Math.sign(activeTx.amount))) {
    validateAmountMatchesCategory(nextAmount, nextCategory);
  }

  const nextDate = input.date !== undefined ? input.date : activeTx.date;
  assertValidISODate(nextDate);

  const nextMember = input.member !== undefined ? normalizeMember(input.member) : activeTx.member;
  const nextDescription = input.description !== undefined
    ? String(input.description).trim()
    : activeTx.description;
  if (!nextDescription) throw new DomainError("A descrição não pode ficar vazia.");
  const nextStatus = input.status ?? activeTx.status;
  const nextCategoryId = nextCategory ? nextCategory.id : activeTx.category_id;

  // Avoid creating a redundant v+1 row when nothing changed
  const isNoOp =
    nextAccountId === activeTx.account_id &&
    nextCategoryId === activeTx.category_id &&
    nextDescription === activeTx.description &&
    toCents(nextAmount) === toCents(activeTx.amount) &&
    nextDate === activeTx.date &&
    nextStatus === activeTx.status &&
    nextMember === activeTx.member;

  if (isNoOp) {
    return {
      unchanged: true,
      transaction: formatTransactionCompact(activeTx),
    };
  }

  const { updated } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [
      {
        id: activeTx.id,
        expected_version: activeTx.version,
        allow_confirmed: Boolean(input.allow_confirmed),
        account_id: nextAccountId,
        category_id: nextCategoryId,
        description: nextDescription,
        amount: nextAmount,
        date: nextDate,
        status: nextStatus,
        member: nextMember,
      },
    ],
    [],
  );

  return {
    previous_version: activeTx.version,
    transaction: formatTransactionCompact(updated[0]),
  };
}

export async function confirmTransactionOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    transaction_id: string;
    final_amount?: number;
    final_date?: string;
    description?: string;
  },
) {
  requireEditPermission(actor, "confirmar lançamentos");
  const state = await loadState(supabase, actor);

  const activeTx = state.activeTransactions.find((t) => t.id === input.transaction_id);
  if (!activeTx) {
    throw new DomainError(`Lançamento ativo "${input.transaction_id}" não encontrado.`);
  }
  if (activeTx.status !== "planned") {
    throw new DomainError(
      `O lançamento "${activeTx.description}" (${activeTx.date}) já está com status "${activeTx.status}".`,
    );
  }

  let nextAmount = activeTx.amount;
  if (input.final_amount !== undefined) {
    const absCents = Math.abs(toCents(input.final_amount));
    if (absCents === 0) throw new DomainError("O valor final não pode ser zero.");
    // Preserve the existing transaction's sign (parity with LumenApp.reconcileTransaction)
    nextAmount = fromCents(Math.sign(activeTx.amount) * absCents);
  }

  const nextDate = input.final_date ?? activeTx.date;
  assertValidISODate(nextDate, "Data final");

  const nextDesc = input.description !== undefined
    ? input.description.trim()
    : activeTx.description;
  if (!nextDesc) throw new DomainError("A descrição não pode ficar vazia.");

  const { updated } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [
      {
        id: activeTx.id,
        expected_version: activeTx.version,
        status: "confirmed",
        amount: nextAmount,
        date: nextDate,
        description: nextDesc,
      },
    ],
    [],
  );

  return { transaction: formatTransactionCompact(updated[0]) };
}

export async function softDeleteTransactionOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: { transaction_id: string; allow_confirmed?: boolean },
) {
  requireEditPermission(actor, "enviar lançamentos para a lixeira");
  const state = await loadState(supabase, actor);

  const activeTx = state.activeTransactions.find((t) => t.id === input.transaction_id);
  if (!activeTx) {
    throw new DomainError(`Lançamento ativo "${input.transaction_id}" não encontrado.`);
  }
  if (activeTx.status === "confirmed" && !input.allow_confirmed) {
    throw new DomainError(
      `O lançamento "${activeTx.description}" (${activeTx.date}) já está CONFIRMADO. Confirme com o usuário e envie allow_confirmed: true.`,
    );
  }

  const { updated } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [
      {
        id: activeTx.id,
        expected_version: activeTx.version,
        allow_confirmed: Boolean(input.allow_confirmed),
        is_deleted: true,
        is_active: false,
      },
    ],
    [],
  );

  return {
    deleted: true,
    recoverable: true,
    transaction: formatTransactionCompact(updated[0]),
  };
}

export async function getTransactionHistoryOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    transaction_id?: string;
    list_trash?: boolean;
    limit?: number;
  },
) {
  const state = await loadState(supabase, actor);
  const accMap = new Map(state.accounts.map((a) => [a.id, a.name]));
  const catMap = new Map(state.categories.map((c) => [c.id, c.name]));

  if (input.transaction_id) {
    const versions = state.accessibleTransactionsHistory
      .filter((t) => t.id === input.transaction_id)
      .sort((a, b) => a.version - b.version);

    if (versions.length === 0) {
      throw new DomainError(`Lançamento "${input.transaction_id}" não encontrado ou sem permissão.`);
    }

    return {
      transaction_id: input.transaction_id,
      versions_count: versions.length,
      versions: versions.map((v) => ({
        version: v.version,
        date: v.date,
        description: v.description,
        amount: v.amount,
        status: v.status,
        member: v.member,
        account_name: accMap.get(v.account_id) || "Sem Conta",
        category_name: catMap.get(v.category_id) || "Sem Categoria",
        is_active: v.is_active,
        is_deleted: v.is_deleted,
        updated_at: v.updated_at,
        created_by_user: v.created_by_user,
      })),
    };
  }

  if (input.list_trash) {
    const cap = Math.max(1, Math.min(50, input.limit ?? 20));
    const sorted = [...state.trashedTransactions].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
    const sliced = sorted.slice(0, cap);
    return {
      total_in_trash: sorted.length,
      returned: sliced.length,
      has_more: sorted.length > sliced.length,
      items: sliced.map((t) =>
        formatTransactionCompact(t, {
          account_name: accMap.get(t.account_id) || "Sem Conta",
          category_name: catMap.get(t.category_id) || "Sem Categoria",
        })
      ),
    };
  }

  throw new DomainError("Informe transaction_id (para ver versões) ou list_trash: true (para listar lixeira).");
}

export async function restoreTransactionOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: { transaction_id: string },
) {
  requireEditPermission(actor, "restaurar lançamentos da lixeira");
  const state = await loadState(supabase, actor);

  const trashed = state.trashedTransactions.find((t) => t.id === input.transaction_id);
  if (!trashed) {
    throw new DomainError(
      `Lançamento "${input.transaction_id}" não encontrado na lixeira (ou conta inativa/sem permissão).`,
    );
  }
  // Parity with LumenApp.restoreTransaction: verify category is still active before restoring
  resolveCategory(state.categories, { category_id: trashed.category_id }, { requireActive: true });

  const { updated } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [
      {
        id: trashed.id,
        expected_version: trashed.version,
        is_restore: true,
        is_deleted: false,
        is_active: true,
      },
    ],
    [],
  );

  return {
    restored: true,
    transaction: formatTransactionCompact(updated[0]),
  };
}

// ============================================================================
// Recurring Batch Updates & Installment Planner Nx (ACID Parity with Phase 2)
// ============================================================================

export async function updateRecurringBatchOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    updates?: Array<{
      transaction_id: string;
      amount?: number;
      date?: string;
      allow_confirmed?: boolean;
    }>;
    creations?: Array<{
      description: string;
      amount: number;
      date: string;
      account_id?: string;
      account_name?: string;
      category_id?: string;
      category_name?: string;
      category_type?: CategoryType;
      status?: TransactionStatus;
      member?: string;
    }>;
  },
  preloadedState?: LoadedState,
) {
  requireEditPermission(actor, "atualizar lançamentos recorrentes em lote");
  const updates = input.updates ?? [];
  const creations = input.creations ?? [];

  if (updates.length === 0 && creations.length === 0) {
    return { updated_count: 0, created_count: 0, updated: [], created: [] };
  }
  if (updates.length + creations.length > 120) {
    throw new DomainError("Limite máximo de 120 operações por chamada em lote.");
  }

  const state = preloadedState ?? (await loadState(supabase, actor));
  const seenUpdateIds = new Set<string>();

  const rpcUpdates: RpcUpdatePayload[] = [];
  for (const upd of updates) {
    if (seenUpdateIds.has(upd.transaction_id)) {
      throw new DomainError(`Transação duplicada no lote: ${upd.transaction_id}.`);
    }
    seenUpdateIds.add(upd.transaction_id);

    const activeTx = state.activeTransactions.find((t) => t.id === upd.transaction_id);
    if (!activeTx) {
      throw new DomainError(`Transação "${upd.transaction_id}" não encontrada ou inativa.`);
    }
    if (activeTx.status === "confirmed" && !upd.allow_confirmed) {
      throw new DomainError(
        `A fatura/lançamento de ${activeTx.date} ("${activeTx.description}") já está confirmada e travada. Envie allow_confirmed: true para alterar.`,
      );
    }

    const cat = state.categories.find((c) => c.id === activeTx.category_id);
    let nextAmount = activeTx.amount;
    if (upd.amount !== undefined) {
      const rawCents = toCents(upd.amount);
      if (rawCents === 0) {
        throw new DomainError(`Valor inválido para "${activeTx.description}" em ${activeTx.date}.`);
      }
      // Preserve existing transaction sign (matching LumenApp.js parity on legacy series)
      const sign = Math.sign(activeTx.amount) || (cat?.type === "income" ? 1 : -1);
      nextAmount = fromCents(sign * Math.abs(rawCents));
    }

    const nextDate = upd.date ?? activeTx.date;
    assertValidISODate(nextDate);

    // Skip no-op row edits
    if (toCents(nextAmount) === toCents(activeTx.amount) && nextDate === activeTx.date) {
      continue;
    }

    rpcUpdates.push({
      id: activeTx.id,
      expected_version: activeTx.version,
      allow_confirmed: Boolean(upd.allow_confirmed),
      amount: nextAmount,
      date: nextDate,
    });
  }

  const todayStr = getTodaySaoPaulo();
  const rpcCreations: RpcCreationPayload[] = [];
  for (const cr of creations) {
    const desc = String(cr.description || "").trim();
    if (!desc) throw new DomainError("Descrição obrigatória ao criar novo mês.");
    assertValidISODate(cr.date);
    const absCents = Math.abs(toCents(cr.amount));
    if (absCents === 0) {
      throw new DomainError(`Valor inválido ao criar mês para "${desc}" em ${cr.date}.`);
    }

    const acc = resolveAccount(state.accounts, {
      account_id: cr.account_id,
      account_name: cr.account_name,
    });
    const preferredType: CategoryType | undefined =
      cr.category_type ?? (cr.amount < 0 ? "expense" : undefined);
    const cat = resolveCategory(state.categories, {
      category_id: cr.category_id,
      category_name: cr.category_name,
      preferred_type: preferredType,
    });
    const signedAmount = fromCents(cat.type === "income" ? absCents : -absCents);
    validateAmountMatchesCategory(signedAmount, cat);

    rpcCreations.push({
      id: generatePrefixedId("tx"),
      account_id: acc.id,
      category_id: cat.id,
      description: desc,
      amount: signedAmount,
      date: cr.date,
      status: cr.status ?? (cr.date <= todayStr ? "confirmed" : "planned"),
      member: normalizeMember(cr.member),
    });
  }

  if (rpcUpdates.length === 0 && rpcCreations.length === 0) {
    return { updated_count: 0, created_count: 0, updated: [], created: [] };
  }

  const { updated, created } = await commitTransactionBatchRpc(
    supabase,
    actor,
    rpcUpdates,
    rpcCreations,
  );

  return {
    updated_count: updated.length,
    created_count: created.length,
    updated: updated.map((t) => ({
      id: t.id,
      version: t.version,
      date: t.date,
      amount: t.amount,
    })),
    created: created.map((t) => ({
      id: t.id,
      date: t.date,
      amount: t.amount,
      status: t.status,
    })),
  };
}

export async function planOrApplyInstallmentsOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    series_key?: string;
    description?: string;
    account_id?: string;
    account_name?: string;
    category_id?: string;
    category_name?: string;
    category_type?: CategoryType;
    member?: string;
    input_mode: "installment" | "total";
    amount: number;
    installments: number;
    start_month: string; // YYYY-MM
    due_day?: number;
    allow_confirmed?: boolean;
    dry_run?: boolean;
  },
) {
  const dryRun = input.dry_run !== false;
  if (!dryRun) {
    requireEditPermission(actor, "lançar compras parceladas");
  }

  const numInstallments = Math.trunc(input.installments);
  if (!Number.isInteger(numInstallments) || numInstallments < 1 || numInstallments > 60) {
    throw new DomainError("O número de parcelas deve ser um inteiro entre 1 e 60.");
  }
  const absInputCents = toCents(input.amount);
  if (absInputCents <= 0) {
    throw new DomainError("Informe um valor positivo (> 0) para o parcelamento.");
  }
  if (!/^\d{4}-\d{2}$/.test(input.start_month)) {
    throw new DomainError('Informe start_month no formato "AAAA-MM" (ex.: "2026-05").');
  }
  const [startYear, startM] = input.start_month.split("-").map(Number);
  if (startYear < 1970 || startYear > 2150 || startM < 1 || startM > 12) {
    throw new DomainError(`Mês inicial inválido: "${input.start_month}".`);
  }

  const state = await loadState(supabase, actor);
  const allSeries = buildRecurringSeries(state);

  let targetMeta: {
    description: string;
    account_id: string;
    account_name: string;
    category_id: string;
    category_name: string;
    member: MemberName;
    type: CategoryType;
    typical_day: number;
  };
  let seriesTxs: TransactionRow[] = [];

  if (input.series_key) {
    const found = allSeries.find((s) => s.key === input.series_key);
    if (!found) {
      throw new DomainError(
        `Série "${input.series_key}" não encontrada. Use list_recurring_series para consultar as séries disponíveis.`,
      );
    }
    const cat = state.categories.find((c) => c.id === found.category_id);
    if (cat && cat.type !== found.type) {
      throw new DomainError(
        `A série "${found.description}" possui sinal incompatível com o tipo da categoria "${cat.name}" (${cat.type}). Corrija a categoria antes de parcelar.`,
      );
    }
    targetMeta = {
      description: found.description,
      account_id: found.account_id,
      account_name: found.account_name,
      category_id: found.category_id,
      category_name: found.category_name,
      member: found.member,
      type: found.type,
      typical_day: found.typical_day,
    };
    seriesTxs = found.transactions;
  } else {
    const desc = String(input.description || "").trim();
    if (!desc) {
      throw new DomainError("Informe series_key ou description + conta + categoria.");
    }
    const acc = resolveAccount(state.accounts, {
      account_id: input.account_id,
      account_name: input.account_name,
    });
    const cat = resolveCategory(state.categories, {
      category_id: input.category_id,
      category_name: input.category_name,
      preferred_type: input.category_type,
    });
    const member = normalizeMember(input.member);
    const syntheticKey = getRecurringSeriesKey({
      description: desc,
      member,
      category_id: cat.id,
      account_id: acc.id,
      amount: cat.type === "income" ? 1 : -1,
    });
    const existing = allSeries.find((s) => s.key === syntheticKey);
    seriesTxs = existing ? existing.transactions : [];
    targetMeta = {
      description: existing ? existing.description : desc,
      account_id: acc.id,
      account_name: acc.name,
      category_id: cat.id,
      category_name: cat.name,
      member,
      type: cat.type,
      typical_day: existing ? existing.typical_day : 1,
    };
  }

  const sign = targetMeta.type === "income" ? 1 : -1;
  const perParcelCents: number[] = [];

  if (input.input_mode === "total") {
    const totalCents = absInputCents;
    const baseCents = Math.floor(totalCents / numInstallments);
    const remainderCents = totalCents - baseCents * numInstallments;
    for (let i = 0; i < numInstallments; i++) {
      const c = i === 0 ? baseCents + remainderCents : baseCents;
      if (c <= 0) {
        throw new DomainError("Valor total muito baixo para dividir nesse número de parcelas.");
      }
      perParcelCents.push(c);
    }
  } else {
    for (let i = 0; i < numInstallments; i++) {
      perParcelCents.push(absInputCents);
    }
  }

  const todayStr = getTodaySaoPaulo();
  const clampedDueDay = Math.max(
    1,
    Math.min(31, Math.trunc(input.due_day ?? targetMeta.typical_day ?? 1)),
  );
  const allowConfirmed = Boolean(input.allow_confirmed);

  const steps: Array<{
    installment: number;
    total_installments: number;
    month: string;
    date: string;
    parcel_amount: number;
    existing_transaction_id: string | null;
    current_amount: number;
    new_amount: number;
    is_confirmed: boolean;
    status: TransactionStatus;
    action: "sum" | "create" | "locked_confirmed";
  }> = [];

  let totalAddedCents = 0;
  let sumCount = 0;
  let createCount = 0;
  let lockedCount = 0;

  for (let i = 0; i < numInstallments; i++) {
    const { year, month, monthKey } = addMonthsToKey(input.start_month, i);
    const parcelCents = perParcelCents[i];
    const targetDate = buildClampedDate(year, month, clampedDueDay);
    assertValidISODate(targetDate, `Data da parcela ${i + 1}`);

    const monthCandidates = seriesTxs.filter((t) => t.date.startsWith(monthKey));
    let matchedTx: TransactionRow | null = null;
    if (monthCandidates.length === 1) {
      matchedTx = monthCandidates[0];
    } else if (monthCandidates.length > 1) {
      matchedTx = [...monthCandidates].sort((a, b) => {
        const dayA = parseInt(a.date.split("-")[2], 10) || 1;
        const dayB = parseInt(b.date.split("-")[2], 10) || 1;
        return Math.abs(dayA - clampedDueDay) - Math.abs(dayB - clampedDueDay);
      })[0];
    }

    if (matchedTx) {
      const currentCents = toCents(matchedTx.amount);
      const newCents = currentCents + sign * parcelCents;
      const isConfirmed = matchedTx.status === "confirmed";
      const isLocked = isConfirmed && !allowConfirmed;
      if (isLocked) {
        lockedCount++;
      } else {
        sumCount++;
        totalAddedCents += parcelCents;
      }
      steps.push({
        installment: i + 1,
        total_installments: numInstallments,
        month: monthKey,
        date: matchedTx.date,
        parcel_amount: fromCents(parcelCents),
        existing_transaction_id: matchedTx.id,
        current_amount: fromCents(currentCents),
        new_amount: fromCents(newCents),
        is_confirmed: isConfirmed,
        status: matchedTx.status,
        action: isLocked ? "locked_confirmed" : "sum",
      });
    } else {
      const signedCents = sign * parcelCents;
      const status: TransactionStatus = targetDate <= todayStr ? "confirmed" : "planned";
      createCount++;
      totalAddedCents += parcelCents;
      steps.push({
        installment: i + 1,
        total_installments: numInstallments,
        month: monthKey,
        date: targetDate,
        parcel_amount: fromCents(parcelCents),
        existing_transaction_id: null,
        current_amount: 0,
        new_amount: fromCents(signedCents),
        is_confirmed: status === "confirmed",
        status,
        action: "create",
      });
    }
  }

  // Validate active account/category up front (both dry_run true and false) if new months will be created
  if (createCount > 0) {
    resolveAccount(state.accounts, { account_id: targetMeta.account_id }, { requireActive: true });
    resolveCategory(state.categories, { category_id: targetMeta.category_id }, { requireActive: true });
  }

  const preview = {
    dry_run: dryRun,
    target: targetMeta,
    total_added: fromCents(totalAddedCents),
    sum_existing_months: sumCount,
    create_new_months: createCount,
    locked_confirmed_months: lockedCount,
    steps,
  };

  if (dryRun) {
    return preview;
  }

  if (lockedCount > 0 && !allowConfirmed) {
    throw new DomainError(
      `Existem ${lockedCount} mês(es) já confirmados (realizados) no período. Altere start_month ou envie allow_confirmed: true após confirmar com o usuário.`,
    );
  }

  const updates = steps
    .filter((s) => s.action === "sum" && s.existing_transaction_id)
    .map((s) => ({
      transaction_id: s.existing_transaction_id!,
      amount: s.new_amount,
      date: s.date,
      allow_confirmed: allowConfirmed,
    }));

  const creations = steps
    .filter((s) => s.action === "create")
    .map((s) => ({
      description: targetMeta.description,
      amount: s.new_amount,
      date: s.date,
      account_id: targetMeta.account_id,
      category_id: targetMeta.category_id,
      status: s.status,
      member: targetMeta.member,
    }));

  const applied = await updateRecurringBatchOp(
    supabase,
    actor,
    { updates, creations },
    state,
  );
  return {
    ...preview,
    applied,
  };
}

// ============================================================================
// Manual Bank Balance Reconciliation (Daily Grain — Parity with Phase 2)
// ============================================================================

export async function reconcileAccountBalanceOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    account_id?: string;
    account_name?: string;
    real_balance: number;
    target_date?: string;
    note?: string;
    member?: string;
    dry_run?: boolean;
  },
) {
  const dryRun = input.dry_run !== false;
  if (!dryRun) {
    requireEditPermission(actor, "conciliar saldo bancário");
  }

  const realCents = toCents(input.real_balance);
  const refDate = input.target_date || getTodaySaoPaulo();
  assertValidISODate(refDate, "Data de referência");

  const state = await loadState(supabase, actor);
  const account = resolveAccount(state.accounts, {
    account_id: input.account_id,
    account_name: input.account_name,
  });

  const accTxs = state.activeTransactions.filter(
    (t) => t.account_id === account.id && t.date <= refDate,
  );
  const confirmedCents =
    toCents(account.initial_balance) +
    accTxs
      .filter((t) => t.status === "confirmed")
      .reduce((s, t) => s + toCents(t.amount), 0);

  const overduePlanned = accTxs.filter((t) => t.status === "planned");
  const overduePlannedCents = overduePlanned.reduce((s, t) => s + toCents(t.amount), 0);

  const diffCents = realCents - confirmedCents;
  const diff = fromCents(diffCents);

  const snapshot = {
    dry_run: dryRun,
    account_id: account.id,
    account_name: account.name,
    target_date: refDate,
    lumen_confirmed_balance: fromCents(confirmedCents),
    lumen_consolidated_balance: fromCents(confirmedCents + overduePlannedCents),
    real_balance: fromCents(realCents),
    difference: diff,
    overdue_planned_count: overduePlanned.length,
    overdue_planned_total: fromCents(overduePlannedCents),
    overdue_planned_truncated: overduePlanned.length > 10,
    overdue_planned_items: overduePlanned.slice(0, 10).map((t) => ({
      id: t.id,
      date: t.date,
      description: t.description,
      amount: t.amount,
    })),
  };

  if (dryRun || diffCents === 0) {
    return {
      ...snapshot,
      adjusted: false,
      message: diffCents === 0
        ? "Saldo já está 100% conciliado — nenhum ajuste necessário."
        : "Prévia calculada. Confirme com o usuário e execute novamente com dry_run: false para lançar o ajuste.",
    };
  }

  const catType: CategoryType = diff > 0 ? "income" : "expense";
  const canonicalName = "Ajuste de Conciliação";
  let cat = state.categories.find(
    (c) =>
      normalizeName(c.name) === normalizeName(canonicalName) &&
      c.type === catType &&
      c.is_active,
  );

  if (!cat) {
    const newCat: CategoryRow = {
      id: generatePrefixedId("cat"),
      name: canonicalName,
      type: catType,
      is_active: true,
      created_by_user: actor.actorLabel,
      user_id: actor.userId,
    };
    const { error: catErr } = await supabase.from("categories").insert(newCat);
    if (catErr) {
      console.error("[lumen-mcp] create reconciliation category error:", catErr.message);
      throw new Error(`Erro ao criar categoria "${canonicalName}": ${catErr.message}`);
    }
    cat = newCat;
  }

  const cleanNote = String(input.note || "").trim();
  const description = cleanNote
    ? `Ajuste de Conciliação — ${cleanNote}`
    : "Ajuste de Conciliação";

  const { created } = await commitTransactionBatchRpc(
    supabase,
    actor,
    [],
    [
      {
        id: generatePrefixedId("tx"),
        account_id: account.id,
        category_id: cat.id,
        description,
        amount: diff,
        date: refDate,
        status: "confirmed",
        member: normalizeMember(input.member),
      },
    ],
  );

  return {
    ...snapshot,
    adjusted: true,
    transaction: formatTransactionCompact(created[0], {
      account_name: account.name,
      category_name: cat.name,
    }),
  };
}

// ============================================================================
// Accounts & Categories Management (Global Referential Integrity Checks)
// ============================================================================

async function countEntityReferencesGlobally(
  supabase: SupabaseClient,
  field: "account_id" | "category_id",
  entityId: string,
): Promise<{ activeTxCount: number; draftScenarioItemCount: number }> {
  // Check across ALL accounts in DB (not only actor-visible) to protect private-account integrity
  const [txRows, scenItemRows] = await Promise.all([
    fetchAllRows<Pick<TransactionRow, "id" | "version" | "is_active" | "is_deleted" | "account_id" | "category_id">>(
      supabase,
      "transactions",
      [{ column: "id" }, { column: "version" }],
    ),
    fetchAllRows<Pick<ScenarioItemRow, "id" | "status" | "account_id" | "category_id">>(
      supabase,
      "scenario_items",
      [{ column: "id" }],
    ),
  ]);

  const latestById = new Map<string, (typeof txRows)[number]>();
  for (const row of txRows) {
    const prev = latestById.get(row.id);
    if (!prev || Number(row.version) > Number(prev.version)) {
      latestById.set(row.id, row);
    }
  }

  let activeTxCount = 0;
  for (const latest of latestById.values()) {
    if (latest.is_active && !latest.is_deleted && latest[field] === entityId) {
      activeTxCount++;
    }
  }

  let draftScenarioItemCount = 0;
  for (const it of scenItemRows) {
    if (it.status === "draft" && it[field] === entityId) {
      draftScenarioItemCount++;
    }
  }

  return { activeTxCount, draftScenarioItemCount };
}

export async function manageAccountOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    action: "create" | "update";
    account_id?: string;
    account_name?: string;
    name?: string;
    initial_balance?: number;
    is_active?: boolean;
    allowed_emails?: string[];
  },
) {
  requireEditPermission(actor, "gerenciar contas");

  if (input.allowed_emails !== undefined) {
    requireAdminPermission(actor, "alterar restrição de privacidade (allowed_emails) de contas");
  }

  const allDbAccounts = await fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]);
  const visibleAccounts = allDbAccounts.filter((a) => canAccessAccount(actor, a));
  const nowIso = new Date().toISOString();

  if (input.action === "create") {
    const cleanName = String(input.name || input.account_name || "").trim();
    if (!cleanName) throw new DomainError("O nome da conta é obrigatório.");

    // Global duplicate check across ALL active accounts (prevents collision with private accounts)
    const dup = allDbAccounts.find(
      (a) => normalizeName(a.name) === normalizeName(cleanName) && a.is_active,
    );
    if (dup) {
      throw new DomainError(`Já existe uma conta ativa com o nome "${cleanName}".`);
    }

    const initBal = input.initial_balance !== undefined
      ? fromCents(toCents(input.initial_balance))
      : 0;
    const allowed = Array.isArray(input.allowed_emails)
      ? input.allowed_emails.map((e) => e.trim().toLowerCase()).filter(Boolean)
      : [];

    const row: AccountRow = {
      id: generatePrefixedId("acc"),
      name: cleanName,
      initial_balance: initBal,
      is_active: true,
      allowed_emails: allowed,
      created_at: nowIso,
      updated_at: nowIso,
      created_by_user: actor.actorLabel,
      user_id: actor.userId,
    };

    const { error } = await supabase.from("accounts").insert(row);
    if (error) {
      console.error("[lumen-mcp] create account error:", error.message);
      throw new Error(`Erro ao criar conta: ${error.message}`);
    }
    return { account: formatAccountForActor(row, actor) };
  }

  const existing = resolveAccount(
    visibleAccounts,
    { account_id: input.account_id, account_name: input.account_name },
    { requireActive: false },
  );

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) throw new DomainError("O nome da conta não pode ficar vazio.");
  const nextActive = input.is_active !== undefined ? Boolean(input.is_active) : existing.is_active;

  // Check duplicate active name on rename or reactivation
  if (nextActive) {
    const dup = allDbAccounts.find(
      (a) =>
        a.id !== existing.id &&
        a.is_active &&
        normalizeName(a.name) === normalizeName(nextName),
    );
    if (dup) {
      throw new DomainError(`Já existe outra conta ativa chamada "${nextName}".`);
    }
  }

  // Block deactivation if account still has active transactions or draft scenario items
  if (existing.is_active && !nextActive) {
    const refs = await countEntityReferencesGlobally(supabase, "account_id", existing.id);
    if (refs.activeTxCount > 0 || refs.draftScenarioItemCount > 0) {
      throw new DomainError(
        `Não é possível desativar a conta "${existing.name}": existem ${refs.activeTxCount} lançamento(s) ativo(s) e ${refs.draftScenarioItemCount} item(ns) de cenário em rascunho vinculados.`,
      );
    }
  }

  const patch: Record<string, unknown> = { updated_at: nowIso };
  if (input.name !== undefined) patch.name = nextName;
  if (input.initial_balance !== undefined) {
    patch.initial_balance = fromCents(toCents(input.initial_balance));
  }
  if (input.is_active !== undefined) patch.is_active = nextActive;
  if (input.allowed_emails !== undefined) {
    patch.allowed_emails = input.allowed_emails
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  }

  const { data, error } = await supabase
    .from("accounts")
    .update(patch)
    .eq("id", existing.id)
    .select()
    .single();

  if (error) {
    console.error("[lumen-mcp] update account error:", error.message);
    throw new Error(`Erro ao atualizar conta: ${error.message}`);
  }
  return { account: formatAccountForActor(data as AccountRow, actor) };
}

export async function manageCategoryOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    action: "create" | "update";
    category_id?: string;
    category_name?: string;
    name?: string;
    type?: CategoryType;
    is_active?: boolean;
  },
) {
  requireEditPermission(actor, "gerenciar categorias");
  const allCategories = await fetchAllRows<CategoryRow>(supabase, "categories", [{ column: "id" }]);

  if (input.action === "create") {
    const cleanName = String(input.name || input.category_name || "").trim();
    if (!cleanName) throw new DomainError("O nome da categoria é obrigatório.");
    if (input.type !== "income" && input.type !== "expense") {
      throw new DomainError('O tipo da categoria deve ser "income" ou "expense".');
    }

    const dup = allCategories.find(
      (c) =>
        normalizeName(c.name) === normalizeName(cleanName) &&
        c.type === input.type &&
        c.is_active,
    );
    if (dup) {
      throw new DomainError(`A categoria "${dup.name}" (${dup.type}) já existe (${dup.id}).`);
    }

    const row: CategoryRow = {
      id: generatePrefixedId("cat"),
      name: cleanName,
      type: input.type,
      is_active: true,
      created_by_user: actor.actorLabel,
      user_id: actor.userId,
    };

    const { error } = await supabase.from("categories").insert(row);
    if (error) {
      console.error("[lumen-mcp] create category error:", error.message);
      throw new Error(`Erro ao criar categoria: ${error.message}`);
    }
    return {
      category: { id: row.id, name: row.name, type: row.type, is_active: row.is_active },
    };
  }

  const existing = resolveCategory(
    allCategories,
    {
      category_id: input.category_id,
      category_name: input.category_name,
      preferred_type: input.type,
    },
    { requireActive: false },
  );

  if (input.type !== undefined && input.type !== existing.type) {
    throw new DomainError(
      `Não é permitido alterar o tipo de uma categoria existente ("${existing.type}" → "${input.type}"). Crie uma nova categoria.`,
    );
  }

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) throw new DomainError("O nome da categoria não pode ficar vazio.");
  const nextActive = input.is_active !== undefined ? Boolean(input.is_active) : existing.is_active;

  if (nextActive) {
    const dup = allCategories.find(
      (c) =>
        c.id !== existing.id &&
        c.is_active &&
        c.type === existing.type &&
        normalizeName(c.name) === normalizeName(nextName),
    );
    if (dup) {
      throw new DomainError(
        `Já existe outra categoria ativa "${nextName}" do tipo "${existing.type}".`,
      );
    }
  }

  if (existing.is_active && !nextActive) {
    const refs = await countEntityReferencesGlobally(supabase, "category_id", existing.id);
    if (refs.activeTxCount > 0 || refs.draftScenarioItemCount > 0) {
      throw new DomainError(
        `Não é possível desativar a categoria "${existing.name}": existem ${refs.activeTxCount} lançamento(s) ativo(s) e ${refs.draftScenarioItemCount} item(ns) de cenário em rascunho vinculados.`,
      );
    }
  }

  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = nextName;
  if (input.is_active !== undefined) patch.is_active = nextActive;
  if (Object.keys(patch).length === 0) {
    return {
      category: {
        id: existing.id,
        name: existing.name,
        type: existing.type,
        is_active: existing.is_active,
      },
    };
  }

  const { data, error } = await supabase
    .from("categories")
    .update(patch)
    .eq("id", existing.id)
    .select()
    .single();

  if (error) {
    console.error("[lumen-mcp] update category error:", error.message);
    throw new Error(`Erro ao atualizar categoria: ${error.message}`);
  }
  const cat = data as CategoryRow;
  return {
    category: { id: cat.id, name: cat.name, type: cat.type, is_active: cat.is_active },
  };
}

// ============================================================================
// Scenarios & Scenario Items (Separated Tools, Privacy & ACID Promotion)
// ============================================================================

export async function manageScenarioOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    action: "create" | "update" | "archive" | "unarchive";
    scenario_id?: string;
    name?: string;
    description?: string;
  },
) {
  requireEditPermission(actor, "gerenciar cenários");
  const state = await loadState(supabase, actor, {
    includeTransactions: false,
    includeScenarios: true,
  });
  const nowIso = new Date().toISOString();

  if (input.action === "create") {
    const cleanName = String(input.name || "").trim();
    if (!cleanName) throw new DomainError("O nome do cenário é obrigatório.");
    const row: ScenarioRow = {
      id: generatePrefixedId("scen"),
      name: cleanName,
      description: String(input.description || "").trim(),
      created_at: nowIso,
      updated_at: nowIso,
      archived_at: null,
      created_by_user: actor.actorLabel,
      user_id: actor.userId,
    };
    const { error } = await supabase.from("scenarios").insert(row);
    if (error) {
      console.error("[lumen-mcp] create scenario error:", error.message);
      throw new Error(`Erro ao criar cenário: ${error.message}`);
    }
    return {
      scenario: {
        id: row.id,
        name: row.name,
        description: row.description,
        archived_at: row.archived_at,
      },
    };
  }

  if (!input.scenario_id) throw new DomainError("Informe scenario_id.");
  const scen = state.scenarios.find((s) => s.id === input.scenario_id);
  if (!scen) throw new DomainError(`Cenário "${input.scenario_id}" não encontrado.`);

  const patch: Record<string, unknown> = { updated_at: nowIso };
  if (input.action === "update") {
    if (input.name !== undefined) {
      const cleanName = input.name.trim();
      if (!cleanName) throw new DomainError("O nome do cenário não pode ficar vazio.");
      patch.name = cleanName;
    }
    if (input.description !== undefined) {
      patch.description = input.description.trim();
    }
  } else if (input.action === "archive") {
    patch.archived_at = nowIso;
  } else {
    patch.archived_at = null;
  }

  const { data, error } = await supabase
    .from("scenarios")
    .update(patch)
    .eq("id", scen.id)
    .select()
    .single();
  if (error) {
    console.error("[lumen-mcp] update scenario error:", error.message);
    throw new Error(`Erro ao atualizar cenário: ${error.message}`);
  }
  const s = data as ScenarioRow;
  return {
    scenario: {
      id: s.id,
      name: s.name,
      description: s.description,
      archived_at: s.archived_at,
    },
  };
}

export async function manageScenarioItemOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    action: "add" | "update" | "delete";
    scenario_id?: string;
    item_id?: string;
    type?: CategoryType;
    amount?: number;
    description?: string;
    date?: string;
    account_id?: string;
    account_name?: string;
    category_id?: string;
    category_name?: string;
    member?: string;
  },
) {
  requireEditPermission(actor, "gerenciar itens de cenário");
  const state = await loadState(supabase, actor, {
    includeTransactions: false,
    includeScenarios: true,
  });
  const nowIso = new Date().toISOString();

  if (input.action === "add") {
    if (!input.scenario_id) throw new DomainError("Informe scenario_id para adicionar item.");
    const scen = state.scenarios.find((s) => s.id === input.scenario_id);
    if (!scen) throw new DomainError(`Cenário "${input.scenario_id}" não encontrado.`);
    if (scen.archived_at) {
      throw new DomainError("Não é possível adicionar itens a um cenário arquivado.");
    }

    const desc = String(input.description || "").trim();
    if (!desc) throw new DomainError("description é obrigatório.");
    if (!input.date) throw new DomainError("date (AAAA-MM-DD) é obrigatório.");
    assertValidISODate(input.date);

    const amtCents = toCents(input.amount);
    if (input.amount === undefined || amtCents <= 0) {
      throw new DomainError("amount deve ser um número positivo (> 0).");
    }

    let accountId: string | null = null;
    if (input.account_id || input.account_name) {
      accountId = resolveAccount(state.accounts, {
        account_id: input.account_id,
        account_name: input.account_name,
      }).id;
    }

    let resolvedCategory: CategoryRow | null = null;
    if (input.category_id || input.category_name) {
      resolvedCategory = resolveCategory(state.categories, {
        category_id: input.category_id,
        category_name: input.category_name,
        preferred_type: input.type,
      });
    }

    // Infer type from category when omitted; otherwise require explicit type (no silent expense default)
    const type: CategoryType | undefined = input.type ?? resolvedCategory?.type;
    if (!type) {
      throw new DomainError(
        'Informe type ("expense" ou "income") ou uma categoria para inferir o tipo.',
      );
    }
    if (resolvedCategory && resolvedCategory.type !== type) {
      throw new DomainError(
        `Categoria "${resolvedCategory.name}" (${resolvedCategory.type}) incompatível com tipo "${type}".`,
      );
    }

    const item: ScenarioItemRow = {
      id: generatePrefixedId("scen-item"),
      scenario_id: scen.id,
      type,
      amount: fromCents(amtCents),
      description: desc,
      date: input.date,
      category_id: resolvedCategory ? resolvedCategory.id : null,
      account_id: accountId,
      member: normalizeMember(input.member),
      status: "draft",
      materialized_transaction_id: null,
      valor_orcado: null,
      data_orcada: null,
      created_at: nowIso,
      updated_at: nowIso,
      created_by_user: actor.actorLabel,
      user_id: actor.userId,
    };

    const { error } = await supabase.from("scenario_items").insert(item);
    if (error) {
      console.error("[lumen-mcp] add scenario item error:", error.message);
      throw new Error(`Erro ao adicionar item ao cenário: ${error.message}`);
    }
    return {
      item: {
        id: item.id,
        scenario_id: item.scenario_id,
        type: item.type,
        amount: item.amount,
        description: item.description,
        date: item.date,
        status: item.status,
        member: item.member,
      },
    };
  }

  // update or delete: look up in privacy-filtered state.scenarioItems
  if (!input.item_id) throw new DomainError("Informe item_id.");
  const existing = state.scenarioItems.find((i) => i.id === input.item_id);
  if (!existing) {
    throw new DomainError(`Item de cenário "${input.item_id}" não encontrado ou sem permissão.`);
  }
  if (input.scenario_id && existing.scenario_id !== input.scenario_id) {
    throw new DomainError(
      `O item "${input.item_id}" não pertence ao cenário "${input.scenario_id}".`,
    );
  }
  const parentScen = state.scenarios.find((s) => s.id === existing.scenario_id);
  if (parentScen?.archived_at) {
    throw new DomainError("Não é possível alterar ou remover itens de um cenário arquivado.");
  }
  if (existing.status === "materialized") {
    throw new DomainError(
      "Itens já materializados no fluxo real não podem ser editados ou removidos no cenário.",
    );
  }

  if (input.action === "update") {
    const nextType: CategoryType = input.type ?? existing.type;
    const patch: Record<string, unknown> = { updated_at: nowIso, type: nextType };

    if (input.description !== undefined) {
      const clean = input.description.trim();
      if (!clean) throw new DomainError("Descrição do item não pode ficar vazia.");
      patch.description = clean;
    }
    if (input.amount !== undefined) {
      const c = toCents(input.amount);
      if (c <= 0) throw new DomainError("Valor do item deve ser positivo (> 0).");
      patch.amount = fromCents(c);
    }
    if (input.date !== undefined) {
      assertValidISODate(input.date);
      patch.date = input.date;
    }
    if (input.account_id || input.account_name) {
      patch.account_id = resolveAccount(state.accounts, {
        account_id: input.account_id,
        account_name: input.account_name,
      }).id;
    }

    let nextCategoryId = existing.category_id;
    if (input.category_id || input.category_name) {
      const cat = resolveCategory(state.categories, {
        category_id: input.category_id,
        category_name: input.category_name,
        preferred_type: nextType,
      });
      if (cat.type !== nextType) {
        throw new DomainError(
          `Categoria "${cat.name}" (${cat.type}) incompatível com tipo "${nextType}".`,
        );
      }
      nextCategoryId = cat.id;
      patch.category_id = cat.id;
    } else if (nextCategoryId && nextType !== existing.type) {
      // Ensure existing category still matches new type
      const existingCat = state.categories.find((c) => c.id === nextCategoryId);
      if (existingCat && existingCat.type !== nextType) {
        throw new DomainError(
          `A categoria atual "${existingCat.name}" (${existingCat.type}) é incompatível com o novo tipo "${nextType}". Informe uma nova categoria.`,
        );
      }
    }

    if (input.member !== undefined) {
      patch.member = normalizeMember(input.member);
    }

    const { data, error } = await supabase
      .from("scenario_items")
      .update(patch)
      .eq("id", existing.id)
      .eq("status", "draft")
      .select();

    if (error) {
      console.error("[lumen-mcp] update scenario item error:", error.message);
      throw new Error(`Erro ao atualizar item de cenário: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new DomainError("Item não pode ser atualizado pois já foi materializado ou removido.");
    }
    const updated = data[0] as ScenarioItemRow;
    return {
      item: {
        id: updated.id,
        scenario_id: updated.scenario_id,
        type: updated.type,
        amount: fromCents(toCents(updated.amount)),
        description: updated.description,
        date: updated.date,
        status: updated.status,
        member: updated.member,
      },
    };
  }

  // action === "delete" (strictly draft-only guard in DB query)
  const { data, error } = await supabase
    .from("scenario_items")
    .delete()
    .eq("id", existing.id)
    .eq("status", "draft")
    .select("id");

  if (error) {
    console.error("[lumen-mcp] delete scenario item error:", error.message);
    throw new Error(`Erro ao remover item rascunho: ${error.message}`);
  }
  if (!data || data.length === 0) {
    throw new DomainError("Item não foi removido pois já foi materializado ou não existe mais.");
  }
  return { deleted_item_id: existing.id };
}

export async function promoteScenarioItemsOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    scenario_id: string;
    item_ids: string[];
    default_account_id?: string;
    default_account_name?: string;
    default_category_id?: string;
    default_category_name?: string;
  },
) {
  requireEditPermission(actor, "promover itens de cenário");
  if (!input.item_ids || input.item_ids.length === 0) {
    throw new DomainError("Informe ao menos um item_id para promover.");
  }

  const state = await loadState(supabase, actor, {
    includeTransactions: false,
    includeScenarios: true,
  });
  const scen = state.scenarios.find((s) => s.id === input.scenario_id);
  if (!scen) throw new DomainError(`Cenário "${input.scenario_id}" não encontrado.`);
  if (scen.archived_at) {
    throw new DomainError("Não é possível promover itens de um cenário arquivado.");
  }

  const defaultAccount = (input.default_account_id || input.default_account_name)
    ? resolveAccount(state.accounts, {
      account_id: input.default_account_id,
      account_name: input.default_account_name,
    })
    : null;

  const uniqueIds = Array.from(new Set(input.item_ids));
  const todayStr = getTodaySaoPaulo();
  const rpcItems: Array<{
    item_id: string;
    tx_id: string;
    account_id: string;
    category_id: string;
    signed_amount: number;
    tx_status: TransactionStatus;
    member: MemberName;
  }> = [];

  for (const itemId of uniqueIds) {
    const item = state.scenarioItems.find(
      (i) => i.id === itemId && i.scenario_id === scen.id,
    );
    if (!item) {
      throw new DomainError(
        `Item "${itemId}" não encontrado no cenário "${scen.name}" (ou vinculado a conta privada sem acesso).`,
      );
    }
    if (item.status === "materialized") {
      throw new DomainError(`Item "${item.description}" já foi materializado anteriormente.`);
    }
    assertValidISODate(item.date, `Data do item "${item.description}"`);

    const absCents = Math.abs(toCents(item.amount));
    if (absCents <= 0) {
      throw new DomainError(`Valor inválido no item "${item.description}".`);
    }

    const account = item.account_id
      ? resolveAccount(state.accounts, { account_id: item.account_id })
      : defaultAccount;
    if (!account) {
      throw new DomainError(
        `Item "${item.description}" não possui conta definida. Informe default_account_id/default_account_name.`,
      );
    }

    const category = item.category_id
      ? resolveCategory(state.categories, { category_id: item.category_id })
      : (input.default_category_id || input.default_category_name)
      ? resolveCategory(state.categories, {
        category_id: input.default_category_id,
        category_name: input.default_category_name,
        preferred_type: item.type,
      })
      : null;

    if (!category) {
      throw new DomainError(
        `Item "${item.description}" não possui categoria definida. Informe default_category_id/default_category_name.`,
      );
    }
    if (category.type !== item.type) {
      throw new DomainError(
        `Item "${item.description}" (${item.type}) incompatível com categoria "${category.name}" (${category.type}).`,
      );
    }

    const signedAmount = fromCents(item.type === "income" ? absCents : -absCents);
    // Exact parity with LumenApp.js: items dated <= today are promoted as 'confirmed'
    const txStatus: TransactionStatus = item.date <= todayStr ? "confirmed" : "planned";

    rpcItems.push({
      item_id: item.id,
      tx_id: generatePrefixedId("tx"),
      account_id: account.id,
      category_id: category.id,
      signed_amount: signedAmount,
      tx_status: txStatus,
      member: normalizeMemberSafe(item.member),
    });
  }

  const { data, error } = await supabase.rpc("mcp_promote_scenario_items", {
    p_scenario_id: scen.id,
    p_items: rpcItems,
    p_actor_label: actor.actorLabel,
    p_user_id: actor.userId,
  });

  if (error) {
    rethrowRpcError(error, "mcp_promote_scenario_items");
  }

  const parsed = (data || {}) as { promoted?: unknown[] };
  return {
    promoted_count: (parsed.promoted || []).length,
    promoted: parsed.promoted || [],
  };
}
