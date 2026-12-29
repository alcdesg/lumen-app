/**
 * block3.ts
 *
 * Block 3 MCP operations for lumen-mcp:
 * - Monthly Category Budgets: list_budgets, manage_budget (upsert / delete)
 * - Compact budgets_summary enrichment for get_financial_summary
 *
 * Strict parity with src/domain/Budget.js and src/application/LumenApp.js:
 * - Integer centavos arithmetic
 * - Confirmed + Planned expenses in active accessible accounts
 * - Excludes transfers (transfer_group_id) and 'Ajuste de Conciliação'
 * - Precedence: specific-month override (month_key='YYYY-MM') > default cap (month_key='')
 * - De-duplicated summary totals when both 'all' and member-specific budgets exist
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type ActorContext,
  DomainError,
  requireEditPermission,
} from "./auth.ts";
import {
  fetchAllRows,
  fromCents,
  generatePrefixedId,
  getTodaySaoPaulo,
  type LoadedState,
  loadState,
  normalizeName,
  resolveCategory,
  toCents,
} from "./domain.ts";

export interface BudgetRow {
  id: string;
  category_id: string;
  member: string;
  month_key: string;
  limit_amount: number;
  alert_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by_user: string | null;
  user_id: string | null;
}

export interface ComputedBudgetItem {
  budget_id: string;
  category_id: string;
  category_name: string;
  member: string;
  scope: string;
  month_key: string;
  is_override: boolean;
  default_limit: number | null;
  limit_amount: number;
  alert_threshold: number;
  confirmed_spent: number;
  planned_spent: number;
  total_spent: number;
  remaining: number;
  percent_used: number;
  transactions_count: number;
  status: "ok" | "warning" | "exceeded";
}

export interface UnbudgetedExpenseItem {
  category_id: string;
  category_name: string;
  confirmed_spent: number;
  planned_spent: number;
  total_spent: number;
  transactions_count: number;
}

export interface MonthlyBudgetsResult {
  month: string;
  member_filter: string;
  summary: {
    budgets_count: number;
    total_budgeted: number;
    total_confirmed_spent: number;
    total_planned_spent: number;
    total_committed: number;
    remaining: number;
    percent_used: number;
    ok_count: number;
    warning_count: number;
    exceeded_count: number;
    at_risk_count: number;
  };
  budgets: ComputedBudgetItem[];
  items_at_risk: ComputedBudgetItem[];
  unbudgeted_expenses: UnbudgetedExpenseItem[];
}

export function normalizeBudgetMember(raw?: string | null): string {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "all";
  const norm = normalizeName(clean);
  if (norm === "all" || norm === "todos" || norm === "todas" || norm === "geral") return "all";
  if (norm === "paula") return "Paula";
  if (norm === "alcides") return "Alcides";
  if (norm === "casal" || norm === "compartilhado") return "Casal";
  if (clean.length > 40) {
    throw new DomainError("Responsável do orçamento deve ter no máximo 40 caracteres.");
  }
  return clean;
}

export function normalizeBudgetMonthKey(raw?: string | null): string {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  if (!/^\d{4}-\d{2}$/.test(clean)) {
    throw new DomainError(`Mês inválido "${clean}". Use o formato "AAAA-MM" (ex.: "2026-12") ou deixe vazio para padrão mensal.`);
  }
  const [y, m] = clean.split("-").map(Number);
  if (y < 1970 || y > 2150 || m < 1 || m > 12) {
    throw new DomainError(`Mês fora do intervalo permitido: "${clean}".`);
  }
  return clean;
}

export function computeMonthlyBudgetsServer(
  state: LoadedState,
  rawBudgets: BudgetRow[],
  monthKey?: string,
  options: { memberFilter?: string; onlyAtRisk?: boolean } = {},
): MonthlyBudgetsResult {
  const todayStr = getTodaySaoPaulo();
  const targetMonth = monthKey && monthKey.trim()
    ? normalizeBudgetMonthKey(monthKey)
    : todayStr.slice(0, 7);

  const activeCatById = new Map(
    state.categories
      .filter((c) => c.is_active && c.type === "expense")
      .map((c) => [c.id, c]),
  );

  // 1. Collect active expense transactions in targetMonth (excluding transfers & reconciliation)
  const spentByCatAll = new Map<string, { confirmed: number; planned: number; count: number }>();
  const spentByCatMember = new Map<string, { confirmed: number; planned: number; count: number }>();

  for (const tx of state.activeTransactions) {
    if (tx.transfer_group_id) continue;
    if (tx.amount >= 0) continue;
    if (!tx.date || !tx.date.startsWith(targetMonth)) continue;
    const cat = activeCatById.get(tx.category_id);
    if (!cat) continue;
    const normCat = normalizeName(cat.name);
    if (normCat === "transferencia" || normCat === "ajuste de conciliacao") continue;

    const absCents = Math.abs(toCents(tx.amount));
    const isConfirmed = tx.status === "confirmed";

    const allBucket = spentByCatAll.get(tx.category_id) || { confirmed: 0, planned: 0, count: 0 };
    if (isConfirmed) allBucket.confirmed += absCents;
    else allBucket.planned += absCents;
    allBucket.count++;
    spentByCatAll.set(tx.category_id, allBucket);

    const mKey = `${tx.category_id}||${normalizeName(tx.member || "Casal")}`;
    const memBucket = spentByCatMember.get(mKey) || { confirmed: 0, planned: 0, count: 0 };
    if (isConfirmed) memBucket.confirmed += absCents;
    else memBucket.planned += absCents;
    memBucket.count++;
    spentByCatMember.set(mKey, memBucket);
  }

  // 2. Resolve effective budgets per (category_id || normMember): override wins over default
  const defaultsByScope = new Map<string, BudgetRow>();
  const overridesByScope = new Map<string, BudgetRow>();

  for (const b of rawBudgets) {
    if (!b || !b.is_active || !activeCatById.has(b.category_id)) continue;
    const normBMem = normalizeBudgetMember(b.member);
    const scopeKey = `${b.category_id}||${normalizeName(normBMem)}`;
    const mk = String(b.month_key || "").trim();
    if (!mk) {
      defaultsByScope.set(scopeKey, b);
    } else if (mk === targetMonth) {
      overridesByScope.set(scopeKey, b);
    }
  }

  const allScopes = new Set([...defaultsByScope.keys(), ...overridesByScope.keys()]);
  const normFilter = normalizeBudgetMember(options.memberFilter);
  const items: ComputedBudgetItem[] = [];
  const budgetedCategoryIds = new Set<string>();

  for (const scopeKey of allScopes) {
    const defB = defaultsByScope.get(scopeKey) || null;
    const ovrB = overridesByScope.get(scopeKey) || null;
    const effective = ovrB || defB;
    if (!effective) continue;

    const effMember = normalizeBudgetMember(effective.member);
    const isAllMembers = normalizeName(effMember) === "all";
    const matchesFilter = normFilter === "all" || normalizeName(effMember) === normalizeName(normFilter);

    if (normFilter === "all" || isAllMembers || matchesFilter) {
      budgetedCategoryIds.add(effective.category_id);
    }

    if (!matchesFilter) {
      continue;
    }

    const cat = activeCatById.get(effective.category_id)!;
    const bucket = isAllMembers
      ? (spentByCatAll.get(effective.category_id) || { confirmed: 0, planned: 0, count: 0 })
      : (spentByCatMember.get(`${effective.category_id}||${normalizeName(effMember)}`) ||
        { confirmed: 0, planned: 0, count: 0 });

    const limitCents = toCents(effective.limit_amount);
    const totalSpentCents = bucket.confirmed + bucket.planned;
    const remainingCents = limitCents - totalSpentCents;
    const percentUsed = limitCents > 0 ? Math.round((totalSpentCents / limitCents) * 1000) / 10 : 0;
    const threshold = Math.max(1, Math.min(100, Math.trunc(Number(effective.alert_threshold || 80))));

    let status: "ok" | "warning" | "exceeded" = "ok";
    if (totalSpentCents >= limitCents) status = "exceeded";
    else if (percentUsed >= threshold) status = "warning";

    items.push({
      budget_id: effective.id,
      category_id: effective.category_id,
      category_name: cat.name,
      member: effMember,
      scope: isAllMembers ? "all" : effMember,
      month_key: String(effective.month_key || ""),
      is_override: Boolean(ovrB),
      default_limit: defB ? fromCents(toCents(defB.limit_amount)) : null,
      limit_amount: fromCents(limitCents),
      alert_threshold: threshold,
      confirmed_spent: fromCents(bucket.confirmed),
      planned_spent: fromCents(bucket.planned),
      total_spent: fromCents(totalSpentCents),
      remaining: fromCents(remainingCents),
      percent_used: percentUsed,
      transactions_count: bucket.count,
      status,
    });
  }

  const statusOrder: Record<"exceeded" | "warning" | "ok", number> = {
    exceeded: 0,
    warning: 1,
    ok: 2,
  };
  items.sort((a, b) =>
    (statusOrder[a.status] - statusOrder[b.status]) ||
    (b.percent_used - a.percent_used) ||
    a.category_name.localeCompare(b.category_name)
  );

  // 3. De-duplicated summary totals (don't double-count member sub-budgets if 'all' exists)
  const categoriesWithAllBudget = new Set(
    items.filter((it) => it.scope === "all").map((it) => it.category_id),
  );
  let totalBudgetedCents = 0;
  let totalConfirmedCents = 0;
  let totalPlannedCents = 0;
  let okCount = 0;
  let warningCount = 0;
  let exceededCount = 0;

  for (const it of items) {
    if (it.status === "exceeded") exceededCount++;
    else if (it.status === "warning") warningCount++;
    else okCount++;

    if (it.scope !== "all" && categoriesWithAllBudget.has(it.category_id)) {
      continue;
    }
    totalBudgetedCents += toCents(it.limit_amount);
    totalConfirmedCents += toCents(it.confirmed_spent);
    totalPlannedCents += toCents(it.planned_spent);
  }

  const totalCommittedCents = totalConfirmedCents + totalPlannedCents;
  const totalRemainingCents = totalBudgetedCents - totalCommittedCents;
  const totalPercent = totalBudgetedCents > 0
    ? Math.round((totalCommittedCents / totalBudgetedCents) * 1000) / 10
    : 0;

  // 4. Unbudgeted expense categories with spending in targetMonth
  const unbudgetedExpenses: UnbudgetedExpenseItem[] = [];
  for (const [catId, bucket] of spentByCatAll.entries()) {
    if (budgetedCategoryIds.has(catId)) continue;
    const cat = activeCatById.get(catId);
    if (!cat) continue;
    const scopedBucket = normFilter === "all"
      ? bucket
      : (spentByCatMember.get(`${catId}||${normalizeName(normFilter)}`) ||
        { confirmed: 0, planned: 0, count: 0 });
    const totCents = scopedBucket.confirmed + scopedBucket.planned;
    if (totCents <= 0) continue;
    unbudgetedExpenses.push({
      category_id: catId,
      category_name: cat.name,
      confirmed_spent: fromCents(scopedBucket.confirmed),
      planned_spent: fromCents(scopedBucket.planned),
      total_spent: fromCents(totCents),
      transactions_count: scopedBucket.count,
    });
  }
  unbudgetedExpenses.sort((a, b) => b.total_spent - a.total_spent);

  const itemsAtRisk = items.filter((it) => it.status === "exceeded" || it.status === "warning");
  const returnedBudgets = options.onlyAtRisk === true ? itemsAtRisk : items;

  return {
    month: targetMonth,
    member_filter: normFilter,
    summary: {
      budgets_count: items.length,
      total_budgeted: fromCents(totalBudgetedCents),
      total_confirmed_spent: fromCents(totalConfirmedCents),
      total_planned_spent: fromCents(totalPlannedCents),
      total_committed: fromCents(totalCommittedCents),
      remaining: fromCents(totalRemainingCents),
      percent_used: totalPercent,
      ok_count: okCount,
      warning_count: warningCount,
      exceeded_count: exceededCount,
      at_risk_count: warningCount + exceededCount,
    },
    budgets: returnedBudgets,
    items_at_risk: itemsAtRisk,
    unbudgeted_expenses: options.onlyAtRisk === true ? [] : unbudgetedExpenses.slice(0, 20),
  };
}

export async function getBudgetsSummaryForFinancialSummary(
  supabase: SupabaseClient,
  state: LoadedState,
  refDate?: string,
  preloadedBudgets?: BudgetRow[],
) {
  const rawBudgets = preloadedBudgets ??
    (await fetchAllRows<BudgetRow>(supabase, "budgets", [{ column: "id" }]));
  const monthKey = (refDate || getTodaySaoPaulo()).slice(0, 7);
  const res = computeMonthlyBudgetsServer(state, rawBudgets, monthKey);
  return {
    month: res.month,
    budgets_count: res.summary.budgets_count,
    total_budgeted: res.summary.total_budgeted,
    total_confirmed_spent: res.summary.total_confirmed_spent,
    total_planned_spent: res.summary.total_planned_spent,
    total_committed: res.summary.total_committed,
    remaining: res.summary.remaining,
    percent_used: res.summary.percent_used,
    at_risk_count: res.summary.at_risk_count,
    exceeded_count: res.summary.exceeded_count,
    items_at_risk: res.items_at_risk.slice(0, 10).map((it) => ({
      budget_id: it.budget_id,
      category_name: it.category_name,
      member: it.member,
      limit_amount: it.limit_amount,
      total_spent: it.total_spent,
      remaining: it.remaining,
      percent_used: it.percent_used,
      status: it.status,
    })),
  };
}

export async function listBudgetsOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    month?: string;
    member?: string;
    only_at_risk?: boolean;
  },
) {
  const monthKey = input.month !== undefined && input.month !== ""
    ? normalizeBudgetMonthKey(input.month)
    : undefined;

  const [state, rawBudgets] = await Promise.all([
    loadState(supabase, actor),
    fetchAllRows<BudgetRow>(supabase, "budgets", [{ column: "id" }]),
  ]);

  const computed = computeMonthlyBudgetsServer(state, rawBudgets, monthKey, {
    memberFilter: input.member,
    onlyAtRisk: input.only_at_risk === true,
  });

  return {
    month: computed.month,
    member_filter: computed.member_filter,
    only_at_risk: input.only_at_risk === true,
    summary: computed.summary,
    budgets: computed.budgets,
    unbudgeted_expenses: computed.unbudgeted_expenses,
  };
}

export async function manageBudgetOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    action: "upsert" | "delete";
    budget_id?: string;
    category_id?: string;
    category_name?: string;
    member?: string;
    month?: string;
    limit_amount?: number;
    alert_threshold?: number;
  },
) {
  requireEditPermission(actor, "gerenciar orçamentos");

  const [state, rawBudgets] = await Promise.all([
    loadState(supabase, actor, { includeTransactions: false }),
    fetchAllRows<BudgetRow>(supabase, "budgets", [{ column: "id" }]),
  ]);

  if (input.action === "delete") {
    let target: BudgetRow | undefined;

    if (input.budget_id) {
      target = rawBudgets.find((b) => b.id === input.budget_id);
      if (!target) {
        throw new DomainError(`Orçamento com ID "${input.budget_id}" não encontrado.`);
      }
    } else {
      if (!input.category_id && !input.category_name) {
        throw new DomainError("Para remover um orçamento, informe budget_id ou category_id / category_name.");
      }
      let cat;
      try {
        cat = resolveCategory(
          state.categories,
          {
            category_id: input.category_id,
            category_name: input.category_name,
            preferred_type: "expense",
          },
          { requireActive: true },
        );
      } catch {
        cat = resolveCategory(
          state.categories,
          {
            category_id: input.category_id,
            category_name: input.category_name,
            preferred_type: "expense",
          },
          { requireActive: false },
        );
      }
      const normMember = normalizeBudgetMember(input.member);
      const normMonth = normalizeBudgetMonthKey(input.month);
      target = rawBudgets.find(
        (b) =>
          b.is_active &&
          b.category_id === cat.id &&
          normalizeName(normalizeBudgetMember(b.member)) === normalizeName(normMember) &&
          String(b.month_key || "") === normMonth,
      );
      if (!target) {
        throw new DomainError(
          `Nenhum orçamento ativo encontrado para "${cat.name}" (${normMember === "all" ? "Todos" : normMember}${normMonth ? ` em ${normMonth}` : " padrão mensal"}).`,
        );
      }
    }

    const { data: deletedRows, error } = await supabase
      .from("budgets")
      .delete()
      .eq("id", target.id)
      .select("id");
    if (error) {
      throw new Error(`Erro ao remover orçamento: ${error.message}`);
    }
    if (!deletedRows || deletedRows.length === 0) {
      throw new DomainError(`Orçamento "${target.id}" já foi removido anteriormente.`);
    }

    const catName = state.categories.find((c) => c.id === target!.category_id)?.name || "Categoria";
    const wasOverride = Boolean(target.month_key);
    const defaultBudget = wasOverride
      ? rawBudgets.find(
        (b) =>
          b.is_active &&
          b.id !== target!.id &&
          b.category_id === target!.category_id &&
          normalizeName(b.member || "all") === normalizeName(target!.member || "all") &&
          !b.month_key,
      )
      : null;

    return {
      action: "deleted",
      deleted_budget_id: target.id,
      category_id: target.category_id,
      category_name: catName,
      member: normalizeBudgetMember(target.member),
      month_key: target.month_key || "",
      was_override: wasOverride,
      restored_default_limit: defaultBudget ? fromCents(toCents(defaultBudget.limit_amount)) : null,
    };
  }

  // Upsert path
  if (input.limit_amount === undefined || !Number.isFinite(Number(input.limit_amount)) || Number(input.limit_amount) <= 0) {
    throw new DomainError("Informe um limit_amount válido e maior que zero (> 0).");
  }
  const limitAmount = fromCents(toCents(input.limit_amount));
  if (limitAmount <= 0) {
    throw new DomainError("O limite mensal do orçamento deve ser maior que zero.");
  }

  let existingById: BudgetRow | undefined;
  if (input.budget_id) {
    existingById = rawBudgets.find((b) => b.id === input.budget_id);
    if (!existingById) {
      throw new DomainError(`Orçamento com ID "${input.budget_id}" não encontrado.`);
    }
  }

  const resolvedCategoryIdArg = input.category_id
    ? input.category_id
    : (input.category_name ? undefined : existingById?.category_id);

  const cat = resolveCategory(
    state.categories,
    {
      category_id: resolvedCategoryIdArg,
      category_name: input.category_name,
      preferred_type: "expense",
    },
    { requireActive: true },
  );

  if (cat.type !== "expense") {
    throw new DomainError(`Orçamentos se aplicam apenas a categorias de Despesa ("${cat.name}" é Receita).`);
  }
  const normCat = normalizeName(cat.name);
  if (normCat === "transferencia" || normCat === "ajuste de conciliacao") {
    throw new DomainError(`Não é permitido criar orçamento para a categoria sistêmica "${cat.name}".`);
  }

  const normMember = normalizeBudgetMember(
    input.member !== undefined ? input.member : existingById?.member,
  );
  const normMonth = normalizeBudgetMonthKey(
    input.month !== undefined ? input.month : existingById?.month_key,
  );

  const scopeConflict = rawBudgets.find(
    (b) =>
      b.is_active &&
      b.category_id === cat.id &&
      normalizeName(b.member || "all") === normalizeName(normMember) &&
      String(b.month_key || "") === normMonth,
  );

  if (existingById && scopeConflict && existingById.id !== scopeConflict.id) {
    throw new DomainError(
      `Já existe outro orçamento ativo (${scopeConflict.id}) para "${cat.name}" (${normMember === "all" ? "Todos" : normMember}${normMonth ? ` em ${normMonth}` : " padrão mensal"}).`,
    );
  }

  const targetRow = existingById || scopeConflict || null;
  const alertThreshold = input.alert_threshold !== undefined
    ? Math.trunc(Number(input.alert_threshold))
    : (targetRow ? Math.trunc(Number(targetRow.alert_threshold || 80)) : 80);
  if (!Number.isInteger(alertThreshold) || alertThreshold < 1 || alertThreshold > 100) {
    throw new DomainError("alert_threshold deve ser um número inteiro entre 1 e 100.");
  }
  const nowIso = new Date().toISOString();

  if (targetRow) {
    const updatePayload = {
      category_id: cat.id,
      member: normMember,
      month_key: normMonth,
      limit_amount: limitAmount,
      alert_threshold: alertThreshold,
      is_active: true,
      updated_at: nowIso,
      created_by_user: actor.actorLabel,
    };
    const { data, error } = await supabase
      .from("budgets")
      .update(updatePayload)
      .eq("id", targetRow.id)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new DomainError(
          `Conflito de concorrência: já existe orçamento ativo para "${cat.name}" neste escopo. Tente novamente.`,
        );
      }
      throw new Error(`Erro ao atualizar orçamento: ${error.message}`);
    }

    return {
      action: "updated",
      category_name: cat.name,
      budget: {
        budget_id: data.id,
        category_id: data.category_id,
        category_name: cat.name,
        member: data.member,
        month_key: data.month_key,
        is_override: Boolean(data.month_key),
        limit_amount: fromCents(toCents(data.limit_amount)),
        alert_threshold: Number(data.alert_threshold),
      },
    };
  }

  const newRow = {
    id: generatePrefixedId("bdg"),
    category_id: cat.id,
    member: normMember,
    month_key: normMonth,
    limit_amount: limitAmount,
    alert_threshold: alertThreshold,
    is_active: true,
    created_at: nowIso,
    updated_at: nowIso,
    created_by_user: actor.actorLabel,
    user_id: actor.userId,
  };

  const { data, error } = await supabase
    .from("budgets")
    .insert(newRow)
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new DomainError(
        `Já existe orçamento ativo para "${cat.name}" (${normMember === "all" ? "Todos" : normMember}${normMonth ? ` em ${normMonth}` : " padrão mensal"}).`,
      );
    }
    throw new Error(`Erro ao criar orçamento: ${error.message}`);
  }

  return {
    action: "created",
    category_name: cat.name,
    budget: {
      budget_id: data.id,
      category_id: data.category_id,
      category_name: cat.name,
      member: data.member,
      month_key: data.month_key,
      is_override: Boolean(data.month_key),
      limit_amount: fromCents(toCents(data.limit_amount)),
      alert_threshold: Number(data.alert_threshold),
    },
  };
}
