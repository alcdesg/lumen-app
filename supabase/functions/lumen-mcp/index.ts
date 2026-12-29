/**
 * index.ts
 *
 * Remote MCP Server (Streamable HTTP) for Lumen — Personal Financial Controller.
 * Built for Meta Muse IA (App, Web & WhatsApp Custom Connector) and any MCP client.
 *
 * Security & Integrity:
 * - Deployed with verify_jwt = false; per-request constant-time Bearer Token auth
 * - Self-service multi-user personal keys in public.mcp_tokens (SHA-256 hash) + optional legacy fallback
 * - Fail-closed RBAC, explicit allowed_emails isolation, streaming body size limit
 * - ACID Postgres RPCs for append-only transaction versioning & scenario promotion
 * - Compact JSON responses and bounded list tools optimized for WhatsApp/Muse context windows
 */

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { type ActorContext, authenticateRequest, DomainError } from "./auth.ts";
import {
  importTransactionsOp,
  listImportBatchesOp,
  rollbackImportBatchOp,
  setupInitialWorkspaceOp,
} from "./block2.ts";
import {
  type BudgetRow,
  getBudgetsSummaryForFinancialSummary,
  listBudgetsOp,
  manageBudgetOp,
} from "./block3.ts";
import {
  assertValidISODate,
  buildRecurringSeries,
  computeFinancialSummary,
  computePeriodReport,
  confirmTransactionOp,
  createTransactionOp,
  createTransactionsBatchOp,
  createTransferOp,
  decodeTxCursor,
  encodeTxCursor,
  exportDataOp,
  fetchAllRows,
  formatTransactionCompact,
  fromCents,
  getTodaySaoPaulo,
  getTransactionHistoryOp,
  loadState,
  manageAccountOp,
  manageCategoryOp,
  manageScenarioItemOp,
  manageScenarioOp,
  normalizeName,
  planOrApplyInstallmentsOp,
  promoteScenarioItemsOp,
  reconcileAccountBalanceOp,
  restoreTransactionOp,
  softDeleteTransactionOp,
  toCents,
  updateRecurringBatchOp,
  updateTransactionOp,
  withIdempotency,
} from "./domain.ts";

const MAX_BODY_BYTES = 512 * 1024; // 512 KiB hard streaming cap
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (ct.startsWith("text/event-stream") && !headers.has("x-accel-buffering")) {
    headers.set("X-Accel-Buffering", "no");
  }
  const body = NULL_BODY_STATUSES.has(res.status) ? null : res.body;
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return withCors(
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
  );
}

/**
 * Compact JSON (no pretty indentation) to preserve LLM context tokens on Muse / WhatsApp.
 */
function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}

/**
 * Only exposes DomainError messages verbatim; unexpected DB/runtime failures are logged and masked.
 */
function errorResult(err: unknown) {
  if (err instanceof DomainError) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify({ error: err.message }) }],
    };
  }
  const internalMsg = err instanceof Error ? err.message : String(err);
  console.error("[lumen-mcp] unexpected tool error:", internalMsg);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: "Erro interno ao executar a operação no Lumen." }),
      },
    ],
  };
}

/**
 * Reads request body with a strict streaming byte cap so Transfer-Encoding: chunked
 * cannot bypass MAX_BODY_BYTES.
 */
async function readBoundedRequest(req: Request): Promise<Request | Response> {
  const rawCl = req.headers.get("content-length");
  if (rawCl !== null) {
    if (!/^\d+$/.test(rawCl.trim())) {
      return jsonResponse({ error: "Header Content-Length inválido." }, 400);
    }
    const parsedCl = Number(rawCl.trim());
    if (parsedCl > MAX_BODY_BYTES) {
      return jsonResponse({ error: "Payload excede o limite permitido (512 KiB)." }, 413);
    }
  }

  if (req.method === "GET" || req.method === "HEAD" || !req.body) {
    return req;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel();
          return jsonResponse({ error: "Payload excede o limite permitido (512 KiB)." }, 413);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const headers = new Headers(req.headers);
  headers.delete("transfer-encoding");
  headers.set("content-length", String(total));

  return new Request(req.url, {
    method: req.method,
    headers,
    body: merged,
  });
}

function getServiceSupabaseClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Variáveis SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY indisponíveis no runtime.");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Pure JSON-Schema-safe Zod v4 schemas (no .refine(), no .default() on input schemas)
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use data no formato AAAA-MM-DD.");

const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use mês no formato "AAAA-MM" (ex.: "2026-05").');

const memberSchema = z.string().min(1).max(40);
const statusSchema = z.enum(["planned", "confirmed"]);
const categoryTypeSchema = z.enum(["income", "expense"]);
const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(128)
  .describe("Opcional: chave única por operação (ex.: UUID) para evitar duplicação em caso de retry após timeout.");

const LUMEN_MCP_INSTRUCTIONS = [
  "Você está conectado ao Lumen — Controlador Financeiro Pessoal (fluxo de caixa diário + horizonte de 30 dias).",
  "REGRAS DE OURO PARA ORGANIZAR OS DADOS:",
  "0. Primeiro uso / conta vazia: se whoami indicar 0 contas ativas, ofereça montar o ambiente em segundos usando setup_initial_workspace (primeiro com dry_run: true para o usuário confirmar contas, categorias sugeridas e recorrentes).",
  "1. Antes de criar contas/categorias ou lançar, consulte list_accounts_and_categories para reutilizar os nomes já cadastrados sem duplicar.",
  "2. Movimentações entre contas próprias (ex.: Conta Corrente → Reserva, Banco A → Banco B): use SEMPRE create_transfer (nunca lance despesa + receita separadas), para não distorcer receitas/despesas.",
  "3. Vários lançamentos de uma vez, foto de nota fiscal/extrato ou áudio com múltiplos gastos: extraia os itens, chame create_transactions_batch (até 50 itens) OU import_transactions (até 500 linhas / CSV / extrato OFX, com conciliação automática de planejados e rollback em lote) com dry_run: true, apresente o resumo e só grave com dry_run: false + idempotency_key após confirmação explícita do usuário.",
  "4. Cartões de crédito e contas fixas funcionam como séries recorrentes mensais agrupadas por (descrição, responsável, categoria, conta, tipo). Sempre chame list_recurring_series primeiro para obter o series_key exato.",
  "5. Compras parceladas (Nx): use plan_or_apply_installments primeiro com dry_run: true, mostre o resumo mês a mês ao usuário e só chame com dry_run: false após confirmação.",
  "6. Conciliação bancária: sempre chame reconcile_account_balance com dry_run: true primeiro. Se houver pendências vencidas (overdue_planned_items), avise o usuário antes de aplicar o Ajuste de Conciliação (dry_run: false).",
  "7. Proteção de histórico e retries: nunca passe allow_confirmed: true sem confirmação explícita; sempre confirme antes de chamar soft_delete_transaction, rollback_import_batch ou manage_budget(action='delete'); envie idempotency_key nas escritas para evitar duplicação em retries.",
  "8. Análises históricas, comparativos mensais e totais de período longo: use get_period_report (que agrega tudo em centavos exatos sem limite de 100 linhas). Para listar itens individuais além de 100, use search_transactions com cursor.",
  "9. Orçamentos mensais por categoria: para responder 'quanto ainda posso gastar em X este mês?' ou checar categorias perto de estourar, use list_budgets (ou o bloco budgets_summary já incluso em get_financial_summary). Para criar/ajustar tetos mensais recorrentes (month vazio) ou exceções de um mês específico (month='AAAA-MM'), use manage_budget.",
  "10. Em dúvida sobre metodologia ou fluxos do Lumen, consulte a tool get_lumen_guide.",
].join("\n");

const LUMEN_PLAYBOOK_GUIDE = {
  methodology: {
    decision_margin: "Menor saldo consolidado projetado nos próximos 30 dias. Se positivo, é a folga segura para gastar/poupar hoje; se negativo, indica estouro futuro.",
    status_rules: "Use 'planned' para previsões futuras (salários, faturas, boletos) e 'confirmed' quando efetivado no banco. Lançamentos novos <= hoje nascem 'confirmed'; futuros nascem 'planned'.",
    transfers_rule: "Use create_transfer para transferir entre contas próprias. As duas pernas ficam vinculadas por transfer_group_id: atualizam saldos individuais, anulam-se no consolidado e ficam fora dos gráficos de receitas e despesas.",
    append_only_audit: "Nenhuma edição ou exclusão apaga histórico: tudo cria versão N+1 auditável e restaurável via restore_transaction ou rollback_import_batch.",
  },
  workflows: {
    assisted_onboarding: [
      "Quando whoami retornar accessible_active_accounts === 0 (ou quando o usuário pedir para configurar do zero), pergunte quais contas e saldos iniciais deseja cadastrar e se quer o pacote padrão de categorias do casal.",
      "Chame setup_initial_workspace(..., dry_run: true) para mostrar exatamente o que será criado sem duplicar nada.",
      "Após aprovação do usuário, chame setup_initial_workspace(..., dry_run: false, idempotency_key: '<chave-unica>').",
    ],
    statement_import_and_rollback: [
      "Para importar extratos bancários (OFX, CSV ou lista de até 500 linhas), chame import_transactions(..., dry_run: true) primeiro.",
      "A prévia mostra separadamente lançamentos novos, planejados conciliados automaticamente, duplicados ignorados, categorias sugeridas e eventuais linhas rejeitadas com motivo claro.",
      "Após confirmação, chame import_transactions(..., dry_run: false, idempotency_key: '<chave-unica>') para gravar tudo atomicamente com um batch_id auditável.",
      "Para consultar lotes importados use list_import_batches; se algo precisar ser desfeito, confirme com o usuário e chame rollback_import_batch(batch_id).",
    ],
    receipt_photo_and_voice_batch: [
      "Quando o usuário enviar foto de recibo/cupom/extrato ou áudio descrevendo vários gastos, extraia data, descrição, valor, conta e categoria de cada item.",
      "Consulte list_accounts_and_categories para mapear para as contas e categorias existentes.",
      "Chame create_transactions_batch(..., dry_run: true) para validar todos os itens e detectar possíveis duplicados sem gravar nada.",
      "Mostre o resumo organizado ao usuário e, somente após o 'ok', chame create_transactions_batch(..., dry_run: false, idempotency_key: '<chave-unica>').",
    ],
    transfers: [
      "Para mover saldo entre duas contas do Lumen (ex.: Conta Corrente → Reserva), chame create_transfer(source_account_name, destination_account_name, amount, date).",
      "Editar, confirmar, excluir ou restaurar qualquer perna via update_transaction / confirm_transaction / soft_delete_transaction / restore_transaction sincroniza automaticamente as duas contas.",
    ],
    credit_cards_and_installments: [
      "Mantenha 1 série mensal por cartão + responsável (ex.: 'Nubank' Casal, 'Santander' Paula) na categoria 'Cartão de Crédito'.",
      "Chame list_recurring_series(query='nome do cartão') para obter o series_key.",
      "Para compra parcelada em Nx, rode plan_or_apply_installments(..., dry_run: true), apresente o resumo mês a mês e só grave com dry_run: false após aprovação.",
      "Para reajustar vários meses de uma fatura, use update_recurring_batch.",
    ],
    bank_reconciliation: [
      "Quando o saldo do Lumen divergir do aplicativo do banco, chame reconcile_account_balance(account_name, real_balance, dry_run: true).",
      "Verifique overdue_planned_items: muitas vezes a diferença é apenas uma conta vencida ainda 'planned' que deve ser confirmada com confirm_transaction.",
      "Se ainda restar diferença real, peça confirmação e chame dry_run: false para criar um 'Ajuste de Conciliação' confirmado (isolado dos gráficos de gastos).",
    ],
    reports_and_export: [
      "Use get_period_report para comparativos de 3/6/12 meses, evolução mês a mês, maiores variações de categoria e divisão por responsável (sem truncar em 100 lançamentos).",
      "Use export_data(format='csv' | 'json') para gerar exportação pronta para planilha Excel ou JSON paginado.",
    ],
    monthly_budgets: [
      "Use list_budgets(month?, member?, only_at_risk?) para responder quanto resta gastar em cada categoria de despesa (soma Confirmado + Planejado, excluindo transferências e ajustes de conciliação).",
      "Use manage_budget(action='upsert', category_name, limit_amount, member?, month?, alert_threshold?) para definir um teto mensal padrão (omitindo month) ou uma exceção apenas para um mês específico (ex.: month='2026-12').",
      "Use manage_budget(action='delete', budget_id ou category_name + member + month) para remover um orçamento ou exceção mensal (restaurando o teto padrão naquele mês).",
    ],
    scenarios: [
      "Use cenários para simular projetos/compras grandes (ex.: viagem, troca de carro) sem sujar o fluxo real.",
      "Somente quando decidido, promova itens rascunho com promote_scenario_items.",
    ],
  },
  safety_rules: [
    "Sempre informe valores positivos em reais nas tools de escrita — o sinal (+/-) é aplicado automaticamente conforme o tipo da categoria.",
    "Sempre envie idempotency_key em chamadas de escrita (dry_run: false) para proteger contra duplicações em caso de retry por timeout.",
    "Respeite a trava de itens 'confirmed': só envie allow_confirmed: true após aprovação explícita do usuário.",
    "Usuários 'viewer' têm acesso somente leitura; contas privadas (allowed_emails) são filtradas automaticamente.",
  ],
};

const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

const DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};

function buildLumenMcpServer(actor: ActorContext, supabase: SupabaseClient): McpServer {
  const server = new McpServer(
    {
      name: "lumen-financial-controller",
      version: "1.6.0",
    },
    {
      instructions: LUMEN_MCP_INSTRUCTIONS,
    },
  );

  // --------------------------------------------------------------------------
  // 1. Identity & Playbook (2 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "get_lumen_guide",
    {
      title: "Guia de uso e boas práticas do Lumen",
      description:
        "Retorna o playbook operacional completo do Lumen (metodologia de margem de decisão, organização de cartões/parcelamentos Nx, conciliação bancária, cenários e regras de segurança).",
      inputSchema: z.object({}),
      annotations: READ_ANNOTATIONS,
    },
    () => okResult(LUMEN_PLAYBOOK_GUIDE),
  );
  server.registerTool(
    "whoami",
    {
      title: "Quem está autenticado",
      description:
        "Retorna o usuário autenticado no Lumen, seu papel (admin/editor/viewer), a data atual no fuso de Brasília e contagem de contas e categorias ativas.",
      inputSchema: z.object({}),
      annotations: READ_ANNOTATIONS,
    },
    async () => {
      try {
        const state = await loadState(supabase, actor, { includeTransactions: false });
        return okResult({
          authenticated: true,
          email: actor.email,
          role: actor.role,
          audit_signature: actor.actorLabel,
          today_brasilia: getTodaySaoPaulo(),
          accessible_active_accounts: state.accounts.filter((a) => a.is_active).length,
          active_categories: state.categories.filter((c) => c.is_active).length,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 2. Read & Diagnostics (7 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "get_financial_summary",
    {
      title: "Resumo financeiro e projeção 30 dias",
      description:
        "Calcula saldo confirmado hoje, saldo consolidado hoje, saldo projetado em 30 dias, menor saldo futuro (margem de decisão), dias até próxima receita, pendências vencidas, saldo por conta acessível e resumo dos orçamentos mensais em atenção/estourados (budgets_summary).",
      inputSchema: z.object({
        reference_date: isoDateSchema
          .optional()
          .describe("Data de referência AAAA-MM-DD. Padrão: hoje em Brasília."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async ({ reference_date }) => {
      try {
        const [state, rawBudgets] = await Promise.all([
          loadState(supabase, actor),
          fetchAllRows<BudgetRow>(supabase, "budgets", [{ column: "id" }]),
        ]);
        const summary = computeFinancialSummary(state, reference_date);
        const budgets_summary = await getBudgetsSummaryForFinancialSummary(
          supabase,
          state,
          reference_date,
          rawBudgets,
        );
        return okResult({ ...summary, budgets_summary });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_accounts_and_categories",
    {
      title: "Listar contas e categorias",
      description:
        "Lista todas as contas acessíveis ao usuário (com saldo confirmado e consolidado hoje) e categorias cadastradas.",
      inputSchema: z.object({
        include_inactive: z
          .boolean()
          .optional()
          .describe("Se true, inclui contas e categorias inativas. Padrão: false."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async ({ include_inactive }) => {
      try {
        const showInactive = include_inactive === true;
        const state = await loadState(supabase, actor);
        const todayStr = getTodaySaoPaulo();
        const txPool = showInactive
          ? state.allAccessibleActiveTransactions
          : state.activeTransactions;

        const accounts = state.accounts
          .filter((a) => showInactive || a.is_active)
          .map((acc) => {
            const accTxs = txPool.filter(
              (t) => t.account_id === acc.id && t.date <= todayStr,
            );
            const confirmedCents =
              toCents(acc.initial_balance) +
              accTxs
                .filter((t) => t.status === "confirmed")
                .reduce((s, t) => s + toCents(t.amount), 0);
            const plannedCents = accTxs
              .filter((t) => t.status === "planned")
              .reduce((s, t) => s + toCents(t.amount), 0);
            return {
              id: acc.id,
              name: acc.name,
              is_active: acc.is_active,
              initial_balance: acc.initial_balance,
              confirmed_balance_today: fromCents(confirmedCents),
              consolidated_balance_today: fromCents(confirmedCents + plannedCents),
              is_private: acc.allowed_emails.length > 0,
            };
          });

        const categories = state.categories
          .filter((c) => showInactive || c.is_active)
          .map((c) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            is_active: c.is_active,
          }));

        return okResult({ today: todayStr, accounts, categories });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "search_transactions",
    {
      title: "Buscar lançamentos com totais e paginação por cursor",
      description:
        "Busca lançamentos ativos (contas ativas e acessíveis) com filtros de período, conta, categoria, tipo (income/expense/transfer), status, membro e texto. Retorna total de receitas, despesas (sem distorção por transferências), saldo líquido, resumo por categoria e paginação por cursor (next_cursor).",
      inputSchema: z.object({
        start_date: isoDateSchema.optional().describe("Data inicial inclusive (AAAA-MM-DD)."),
        end_date: isoDateSchema.optional().describe("Data final inclusive (AAAA-MM-DD)."),
        account_id: z.string().optional().describe("Filtrar por ID da conta."),
        account_name: z.string().optional().describe("Filtrar por nome parcial da conta."),
        category_id: z.string().optional().describe("Filtrar por ID da categoria."),
        category_name: z.string().optional().describe("Filtrar por nome parcial da categoria."),
        type: z
          .enum(["income", "expense", "transfer"])
          .optional()
          .describe("Filtrar por 'income' (receitas), 'expense' (despesas) ou 'transfer' (transferências)."),
        status: statusSchema.optional().describe("Filtrar por 'planned' ou 'confirmed'."),
        member: memberSchema.optional().describe("Filtrar por responsável (ex.: 'Casal', 'Paula', 'Alcides')."),
        query: z.string().optional().describe("Texto parcial na descrição."),
        include_transfers: z
          .boolean()
          .optional()
          .describe("Padrão: true. Defina false para ocultar transferências entre contas."),
        cursor: z
          .string()
          .optional()
          .describe("Cursor retornado em next_cursor para avançar além da página atual."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Máximo de lançamentos por página (1 a 100). Padrão: 25."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        if (args.start_date) assertValidISODate(args.start_date, "start_date");
        if (args.end_date) assertValidISODate(args.end_date, "end_date");

        const state = await loadState(supabase, actor);
        const accMap = new Map(state.accounts.map((a) => [a.id, a.name]));
        const catMap = new Map(state.categories.map((c) => [c.id, c]));

        let txs = [...state.activeTransactions];
        if (args.include_transfers === false) {
          txs = txs.filter((t) => !t.transfer_group_id);
        }
        if (args.start_date) txs = txs.filter((t) => t.date >= args.start_date!);
        if (args.end_date) txs = txs.filter((t) => t.date <= args.end_date!);
        if (args.account_id) txs = txs.filter((t) => t.account_id === args.account_id);
        if (args.account_name) {
          const needle = normalizeName(args.account_name);
          txs = txs.filter((t) => normalizeName(accMap.get(t.account_id) || "").includes(needle));
        }
        if (args.category_id) txs = txs.filter((t) => t.category_id === args.category_id);
        if (args.category_name) {
          const needle = normalizeName(args.category_name);
          txs = txs.filter((t) =>
            normalizeName(catMap.get(t.category_id)?.name || "").includes(needle)
          );
        }
        if (args.type === "income") txs = txs.filter((t) => !t.transfer_group_id && t.amount > 0);
        if (args.type === "expense") txs = txs.filter((t) => !t.transfer_group_id && t.amount < 0);
        if (args.type === "transfer") txs = txs.filter((t) => Boolean(t.transfer_group_id));
        if (args.status) txs = txs.filter((t) => t.status === args.status);
        if (args.member) {
          const needleMember = normalizeName(args.member);
          txs = txs.filter((t) => normalizeName(t.member) === needleMember);
        }
        if (args.query) {
          const needle = normalizeName(args.query);
          txs = txs.filter((t) => normalizeName(t.description).includes(needle));
        }

        // Strict UTF-16 code-point descending sort matching cursor '<' comparison exactly
        txs.sort((a, b) =>
          b.date > a.date ? 1 : b.date < a.date ? -1 : (b.id > a.id ? 1 : b.id < a.id ? -1 : 0)
        );

        let incomeCents = 0;
        let expenseCents = 0;
        let transfersMovedCents = 0;
        const seenTransferGroups = new Set<string>();
        const catTotals = new Map<string, { category_name: string; count: number; cents: number }>();

        for (const t of txs) {
          const c = toCents(t.amount);
          if (t.transfer_group_id) {
            if (!seenTransferGroups.has(t.transfer_group_id)) {
              seenTransferGroups.add(t.transfer_group_id);
              transfersMovedCents += Math.abs(c);
            }
            continue;
          }
          if (c > 0) incomeCents += c;
          else if (c < 0) expenseCents += Math.abs(c);

          const catName = catMap.get(t.category_id)?.name || "Sem Categoria";
          const entry = catTotals.get(t.category_id) || {
            category_name: catName,
            count: 0,
            cents: 0,
          };
          entry.count++;
          entry.cents += c;
          catTotals.set(t.category_id, entry);
        }

        const byCategory = Array.from(catTotals.values())
          .map((e) => ({
            category_name: e.category_name,
            count: e.count,
            total: fromCents(e.cents),
          }))
          .sort((a, b) => Math.abs(b.total) - Math.abs(a.total))
          .slice(0, 20);

        let afterCursor = txs;
        if (args.cursor) {
          const c = decodeTxCursor(args.cursor);
          afterCursor = txs.filter(
            (t) => t.date < c.date || (t.date === c.date && t.id < c.id),
          );
        }

        const cap = args.limit ?? 25;
        const sliced = afterCursor.slice(0, cap);
        const hasMore = afterCursor.length > sliced.length;
        const nextCursor = hasMore && sliced.length > 0
          ? encodeTxCursor(sliced[sliced.length - 1].date, sliced[sliced.length - 1].id)
          : null;

        return okResult({
          total_matched: txs.length,
          returned: sliced.length,
          has_more: hasMore,
          next_cursor: nextCursor,
          total_income: fromCents(incomeCents),
          total_expense: fromCents(expenseCents),
          net_total: fromCents(incomeCents - expenseCents),
          transfers_moved: fromCents(transfersMovedCents),
          by_category: byCategory,
          transactions: sliced.map((t) =>
            formatTransactionCompact(t, {
              account_name: accMap.get(t.account_id) || "Sem Conta",
              category_name: catMap.get(t.category_id)?.name || "Sem Categoria",
            })
          ),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_period_report",
    {
      title: "Relatório agregado por período (mês a mês e categorias)",
      description:
        "Calcula relatório financeiro completo de qualquer período (sem truncar em 100 lançamentos): totais de receitas/despesas, evolução mês a mês com variação %, ranking de categorias, divisão por responsável e maiores variações entre os dois últimos meses. Isola transferências e ajustes de conciliação.",
      inputSchema: z.object({
        start_date: isoDateSchema.optional().describe("Data inicial AAAA-MM-DD (padrão: 6 meses atrás)."),
        end_date: isoDateSchema.optional().describe("Data final AAAA-MM-DD (padrão: fim do mês atual)."),
        status: z
          .enum(["all", "confirmed", "planned"])
          .optional()
          .describe("Filtrar por status: 'all' (padrão), 'confirmed' ou 'planned'."),
        account_id: z.string().optional(),
        account_name: z.string().optional(),
        category_id: z.string().optional(),
        category_name: z.string().optional(),
        member: memberSchema.optional(),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await computePeriodReport(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "export_data",
    {
      title: "Exportar movimentações e backup (CSV ou JSON)",
      description:
        "Exporta movimentações ativas acessíveis em CSV (formato Excel PT-BR com ';') ou JSON (com opção de incluir metadados de contas, categorias e cenários), com paginação segura por cursor.",
      inputSchema: z.object({
        format: z.enum(["csv", "json"]).optional().describe("'csv' (padrão) ou 'json'."),
        start_date: isoDateSchema.optional(),
        end_date: isoDateSchema.optional(),
        account_id: z.string().optional(),
        account_name: z.string().optional(),
        category_id: z.string().optional(),
        category_name: z.string().optional(),
        member: memberSchema.optional(),
        status: statusSchema.optional(),
        include_transfers: z.boolean().optional().describe("Padrão: true."),
        include_metadata: z
          .boolean()
          .optional()
          .describe("Para format='json': inclui listas de contas, categorias e cenários."),
        cursor: z.string().optional().describe("Cursor retornado em next_cursor para exportar páginas seguintes."),
        limit: z.number().int().min(1).max(200).optional().describe("Máximo de linhas por página (CSV até 200; JSON até 100)."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await exportDataOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_pending_tasks",
    {
      title: "Listar pendências para confirmar",
      description:
        "Retorna lançamentos 'planned' vencidos até hoje (ou data informada) aguardando confirmação no Lumen.",
      inputSchema: z.object({
        up_to_date: isoDateSchema
          .optional()
          .describe("Data limite AAAA-MM-DD. Padrão: hoje em Brasília."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Máximo de pendências retornadas (1 a 100). Padrão: 30."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async ({ up_to_date, limit }) => {
      try {
        const refDate = up_to_date || getTodaySaoPaulo();
        assertValidISODate(refDate, "up_to_date");

        const state = await loadState(supabase, actor);
        const accMap = new Map(state.accounts.map((a) => [a.id, a.name]));
        const catMap = new Map(state.categories.map((c) => [c.id, c.name]));

        const pending = state.activeTransactions
          .filter((t) => t.status === "planned" && t.date <= refDate)
          .sort((a, b) => a.date.localeCompare(b.date));

        const cap = limit ?? 30;
        const sliced = pending.slice(0, cap);

        return okResult({
          reference_date: refDate,
          total_count: pending.length,
          returned: sliced.length,
          has_more: pending.length > sliced.length,
          net_total: fromCents(pending.reduce((s, t) => s + toCents(t.amount), 0)),
          items: sliced.map((t) => ({
            id: t.id,
            date: t.date,
            description: t.description,
            amount: t.amount,
            member: t.member,
            account_name: accMap.get(t.account_id) || "Sem Conta",
            category_name: catMap.get(t.category_id) || "Sem Categoria",
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_recurring_series",
    {
      title: "Listar faturas de cartão e séries recorrentes",
      description:
        "Lista faturas de cartão de crédito e lançamentos recorrentes agrupados pela chave canônica (series_key). Por padrão retorna apenas séries recorrentes (2+ meses ou categoria Cartão) sem expandir todos os meses; passe query e include_transactions: true para ver os meses de uma fatura específica.",
      inputSchema: z.object({
        query: z
          .string()
          .optional()
          .describe("Filtro por nome da fatura/cartão, membro, categoria ou conta."),
        only_recurring: z
          .boolean()
          .optional()
          .describe("Se true (padrão), mostra apenas séries com 2+ meses ou categoria de cartão."),
        include_transactions: z
          .boolean()
          .optional()
          .describe("Se true, inclui os lançamentos mensais (limitados por transactions_limit). Padrão: false."),
        transactions_limit: z
          .number()
          .int()
          .min(1)
          .max(36)
          .optional()
          .describe("Máximo de meses por série quando include_transactions=true. Padrão: 12."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Máximo de séries retornadas (1 a 50). Padrão: 20."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async ({ query, only_recurring, include_transactions, transactions_limit, limit }) => {
      try {
        const state = await loadState(supabase, actor);
        let series = buildRecurringSeries(state);

        if (only_recurring !== false) {
          series = series.filter(
            (s) => s.count >= 2 || normalizeName(s.category_name).includes("cartao"),
          );
        }
        if (query) {
          const needle = normalizeName(query);
          series = series.filter(
            (s) =>
              normalizeName(s.description).includes(needle) ||
              normalizeName(s.member).includes(needle) ||
              normalizeName(s.category_name).includes(needle) ||
              normalizeName(s.account_name).includes(needle),
          );
        }

        const cap = limit ?? 20;
        const txCap = transactions_limit ?? 12;
        const showTxs = include_transactions === true;
        const todayMonth = getTodaySaoPaulo().slice(0, 7);
        const sliced = series.slice(0, cap);

        return okResult({
          total_matched: series.length,
          returned: sliced.length,
          has_more: series.length > sliced.length,
          series: sliced.map((s) => {
            let selectedTxs = s.transactions;
            if (showTxs && selectedTxs.length > txCap) {
              // Prioritize recent past (last 2 months) + upcoming months
              const upcomingIdx = selectedTxs.findIndex((t) => t.date.slice(0, 7) >= todayMonth);
              const startIdx = upcomingIdx === -1
                ? Math.max(0, selectedTxs.length - txCap)
                : Math.max(0, upcomingIdx - 2);
              selectedTxs = selectedTxs.slice(startIdx, startIdx + txCap);
            }
            return {
              series_key: s.key,
              description: s.description,
              member: s.member,
              category_id: s.category_id,
              category_name: s.category_name,
              account_id: s.account_id,
              account_name: s.account_name,
              type: s.type,
              typical_day: s.typical_day,
              months_count: s.count,
              future_planned_count: s.future_planned_count,
              last_amount: s.last_amount,
              last_date: s.last_date,
              ...(showTxs
                ? {
                  transactions_truncated: s.transactions.length > selectedTxs.length,
                  transactions: selectedTxs.map((t) => ({
                    id: t.id,
                    date: t.date,
                    amount: t.amount,
                    status: t.status,
                  })),
                }
                : {}),
            };
          }),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_scenarios",
    {
      title: "Listar cenários de simulação",
      description:
        "Lista os cenários financeiros cadastrados e seus itens (respeitando privacidade de contas) com impacto líquido estimado.",
      inputSchema: z.object({
        scenario_id: z
          .string()
          .optional()
          .describe("Opcional: ID de um cenário específico para ver detalhes completos."),
        include_archived: z
          .boolean()
          .optional()
          .describe("Se true, inclui cenários arquivados. Padrão: false."),
        include_items: z
          .boolean()
          .optional()
          .describe("Se true, inclui lista de itens de cada cenário. Padrão: true se scenario_id informado, senão false."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Máximo de cenários retornados. Padrão: 20."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async ({ scenario_id, include_archived, include_items, limit }) => {
      try {
        const state = await loadState(supabase, actor, {
          includeTransactions: false,
          includeScenarios: true,
        });
        const showArchived = include_archived === true;
        const showItems = include_items ?? Boolean(scenario_id);

        let scenarios = state.scenarios.filter((s) => showArchived || !s.archived_at);
        if (scenario_id) {
          scenarios = scenarios.filter((s) => s.id === scenario_id);
        }

        const cap = limit ?? 20;
        const sliced = scenarios.slice(0, cap);

        return okResult({
          total_matched: scenarios.length,
          returned: sliced.length,
          has_more: scenarios.length > sliced.length,
          scenarios: sliced.map((scen) => {
            const items = state.scenarioItems.filter((i) => i.scenario_id === scen.id);
            const draftNetCents = items
              .filter((i) => i.status === "draft")
              .reduce(
                (sum, i) => sum + (i.type === "income" ? toCents(i.amount) : -toCents(i.amount)),
                0,
              );
            const totalNetCents = items.reduce(
              (sum, i) => sum + (i.type === "income" ? toCents(i.amount) : -toCents(i.amount)),
              0,
            );
            const maxItems = scenario_id ? 100 : 25;
            return {
              id: scen.id,
              name: scen.name,
              description: scen.description,
              archived_at: scen.archived_at,
              items_count: items.length,
              draft_net_impact: fromCents(draftNetCents),
              total_net_impact: fromCents(totalNetCents),
              ...(showItems
                ? {
                  items_truncated: items.length > maxItems,
                  items: items.slice(0, maxItems).map((it) => ({
                    id: it.id,
                    type: it.type,
                    amount: it.amount,
                    description: it.description,
                    date: it.date,
                    status: it.status,
                    member: it.member,
                    account_id: it.account_id,
                    category_id: it.category_id,
                    materialized_transaction_id: it.materialized_transaction_id,
                  })),
                }
                : {}),
            };
          }),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_transaction_history",
    {
      title: "Consultar histórico de versões ou lixeira",
      description:
        "Mostra toda a trilha de auditoria versionada (v1..vN) de um lançamento específico (via transaction_id) OU lista lançamentos na Lixeira (via list_trash: true) prontos para restaurar.",
      inputSchema: z.object({
        transaction_id: z
          .string()
          .optional()
          .describe("ID do lançamento para consultar histórico de versões."),
        list_trash: z
          .boolean()
          .optional()
          .describe("Se true, lista os lançamentos recentemente enviados para a Lixeira."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Limite de itens ao listar a lixeira (1 a 50). Padrão: 20."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await getTransactionHistoryOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 3. Write — Transactions (5 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "create_transaction",
    {
      title: "Criar lançamento",
      description:
        "Cria um novo lançamento (v1) no Lumen. Aceita conta e categoria por ID ou nome. Informe o valor positivo em reais; o sinal (+ receita / - despesa) é aplicado automaticamente conforme o tipo da categoria.",
      inputSchema: z.object({
        description: z.string().min(1).max(200).describe("Descrição do lançamento."),
        amount: z
          .number()
          .describe("Valor em reais (informe positivo; o sinal +/- é aplicado automaticamente conforme a categoria)."),
        date: isoDateSchema.describe("Data AAAA-MM-DD."),
        account_id: z.string().optional().describe("ID da conta (opcional se informar account_name)."),
        account_name: z.string().optional().describe("Nome da conta (opcional se informar account_id)."),
        category_id: z.string().optional().describe("ID da categoria (opcional se informar category_name)."),
        category_name: z.string().optional().describe("Nome da categoria (opcional se informar category_id)."),
        category_type: categoryTypeSchema
          .optional()
          .describe("Opcional: 'income' ou 'expense' para desambiguar categorias homônimas."),
        status: statusSchema
          .optional()
          .describe("Opcional: 'planned' ou 'confirmed'. Padrão: confirmed se <= hoje, senão planned."),
        member: memberSchema.optional().describe("Responsável (ex.: 'Casal', 'Paula', 'Alcides'). Padrão: 'Casal'."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "create_transaction",
            idempotency_key,
            payload,
            () => createTransactionOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "create_transactions_batch",
    {
      title: "Criar múltiplos lançamentos em lote (ACID + prévia)",
      description:
        "Cria de 1 a 50 lançamentos numa única transação atômica ACID (ideal para lista de compras, fotos de recibos ou extratos). Usa dry_run: true por padrão para validar tudo, apontar erros estruturados por linha e alertar sobre duplicados antes de gravar (dry_run: false + idempotency_key).",
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              description: z.string().min(1).max(200),
              amount: z.number().describe("Valor em reais (positivo; sinal +/- aplicado pela categoria)."),
              date: isoDateSchema,
              account_id: z.string().optional(),
              account_name: z.string().optional(),
              category_id: z.string().optional(),
              category_name: z.string().optional(),
              category_type: categoryTypeSchema.optional(),
              status: statusSchema.optional(),
              member: memberSchema.optional(),
            }),
          )
          .min(1)
          .max(50)
          .describe("Lista de 1 a 50 lançamentos."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Padrão: true (valida e mostra prévia + possíveis duplicados). Envie false após confirmação."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        if (payload.dry_run !== false) {
          return okResult(await createTransactionsBatchOp(supabase, actor, payload));
        }
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "create_transactions_batch",
            idempotency_key,
            payload,
            () => createTransactionsBatchOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "create_transfer",
    {
      title: "Transferir saldo entre contas próprias",
      description:
        "Cria uma transferência vinculada (par atômico origem → destino) que ajusta o saldo de cada conta sem distorcer receitas, despesas ou saldo consolidado.",
      inputSchema: z.object({
        source_account_id: z.string().optional().describe("ID da conta de origem."),
        source_account_name: z.string().optional().describe("Nome da conta de origem."),
        destination_account_id: z.string().optional().describe("ID da conta de destino."),
        destination_account_name: z.string().optional().describe("Nome da conta de destino."),
        amount: z.number().positive("Informe um valor positivo (> 0).").describe("Valor em reais a transferir."),
        date: isoDateSchema.describe("Data AAAA-MM-DD."),
        description: z.string().max(200).optional().describe("Descrição opcional (padrão: 'Transferência: Origem → Destino')."),
        status: statusSchema.optional().describe("Padrão: 'confirmed' se <= hoje, senão 'planned'."),
        member: memberSchema.optional().describe("Responsável. Padrão: 'Casal'."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "create_transfer",
            idempotency_key,
            payload,
            () => createTransferOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "update_transaction",
    {
      title: "Editar lançamento (versionado)",
      description:
        "Edita um lançamento ativo criando nova versão append-only (100% auditável e atômica). Bloqueia lançamentos 'confirmed' a menos que allow_confirmed: true seja enviado explicitamente.",
      inputSchema: z.object({
        transaction_id: z.string().min(1).describe("ID do lançamento a editar."),
        description: z.string().min(1).max(200).optional().describe("Nova descrição."),
        amount: z
          .number()
          .optional()
          .describe("Novo valor em reais (informe positivo; sinal +/- segue a categoria)."),
        date: isoDateSchema.optional().describe("Nova data AAAA-MM-DD."),
        account_id: z.string().optional().describe("Novo ID da conta."),
        account_name: z.string().optional().describe("Novo nome da conta."),
        source_account_id: z.string().optional().describe("Para transferências: novo ID da conta de origem."),
        source_account_name: z.string().optional().describe("Para transferências: novo nome da conta de origem."),
        destination_account_id: z.string().optional().describe("Para transferências: novo ID da conta de destino."),
        destination_account_name: z.string().optional().describe("Para transferências: novo nome da conta de destino."),
        category_id: z.string().optional().describe("Novo ID da categoria."),
        category_name: z.string().optional().describe("Novo nome da categoria."),
        category_type: categoryTypeSchema
          .optional()
          .describe("Opcional para desambiguar categorias homônimas."),
        status: statusSchema.optional().describe("Novo status ('planned' ou 'confirmed')."),
        member: memberSchema.optional().describe("Novo responsável (ex.: 'Casal', 'Paula', 'Alcides')."),
        allow_confirmed: z
          .boolean()
          .optional()
          .describe("Padrão: false. Defina true somente após o usuário confirmar edição em item já realizado."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await updateTransactionOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "confirm_transaction",
    {
      title: "Confirmar lançamento planejado",
      description:
        "Muda um lançamento 'planned' para 'confirmed', permitindo ajustar valor final e data real, criando nova versão no histórico.",
      inputSchema: z.object({
        transaction_id: z.string().min(1).describe("ID do lançamento planejado."),
        final_amount: z
          .number()
          .optional()
          .describe("Valor final opcional em reais (informe positivo; preserva o sinal do lançamento)."),
        final_date: isoDateSchema.optional().describe("Data real de efetivação (AAAA-MM-DD)."),
        description: z.string().min(1).max(200).optional().describe("Nova descrição opcional."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await confirmTransactionOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "soft_delete_transaction",
    {
      title: "Enviar lançamento para lixeira",
      description:
        "Envia um lançamento para a Lixeira do Lumen (soft-delete append-only, restaurável via restore_transaction ou no app). Nunca faz exclusão física. Bloqueia itens 'confirmed' sem allow_confirmed: true.",
      inputSchema: z.object({
        transaction_id: z.string().min(1).describe("ID do lançamento a mover para a lixeira."),
        allow_confirmed: z
          .boolean()
          .optional()
          .describe("Padrão: false. Exige confirmação explícita do usuário para itens já realizados."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await softDeleteTransactionOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "restore_transaction",
    {
      title: "Restaurar lançamento da lixeira",
      description:
        "Restaura um lançamento que foi enviado para a Lixeira criando nova versão ativa no histórico.",
      inputSchema: z.object({
        transaction_id: z.string().min(1).describe("ID do lançamento na lixeira (consulte com get_transaction_history list_trash: true)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await restoreTransactionOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 4. Write — Recurring Batch & Installments Nx (2 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "update_recurring_batch",
    {
      title: "Atualizar faturas/recorrentes em lote (ACID)",
      description:
        "Atualiza múltiplos meses de uma fatura/recorrente e/ou cria meses faltantes numa única transação atômica ACID. Respeita a trava de meses confirmados.",
      inputSchema: z.object({
        updates: z
          .array(
            z.object({
              transaction_id: z.string().min(1).describe("ID do lançamento mensal existente."),
              amount: z
                .number()
                .optional()
                .describe("Novo valor em reais (positivo; preserva o sinal da série)."),
              date: isoDateSchema.optional().describe("Nova data AAAA-MM-DD."),
              allow_confirmed: z.boolean().optional().describe("Padrão: false."),
            }),
          )
          .optional()
          .describe("Lista de meses existentes a atualizar."),
        creations: z
          .array(
            z.object({
              description: z.string().min(1).max(200).describe("Descrição da fatura/recorrente."),
              amount: z
                .number()
                .describe("Valor em reais (positivo; sinal +/- aplicado pela categoria)."),
              date: isoDateSchema.describe("Data AAAA-MM-DD."),
              account_id: z.string().optional(),
              account_name: z.string().optional(),
              category_id: z.string().optional(),
              category_name: z.string().optional(),
              category_type: categoryTypeSchema.optional(),
              status: statusSchema.optional().describe("Padrão: 'confirmed' se <= hoje, senão 'planned'."),
              member: memberSchema.optional().describe("Padrão: 'Casal'."),
            }),
          )
          .optional()
          .describe("Lista de novos meses faltantes a criar."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "update_recurring_batch",
            idempotency_key,
            payload,
            () => updateRecurringBatchOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "plan_or_apply_installments",
    {
      title: "Simular ou lançar compra parcelada em Nx",
      description:
        "Soma parcelas de uma compra em Nx nas faturas mensais existentes de um cartão/série e cria meses futuros faltantes atomicamente (meses novos com data <= hoje nascem 'confirmed'; futuros nascem 'planned'). Usa dry_run: true por padrão para mostrar a prévia mês a mês antes de gravar (dry_run: false).",
      inputSchema: z.object({
        series_key: z
          .string()
          .optional()
          .describe("Chave retornada por list_recurring_series (recomendado para cartões existentes)."),
        description: z.string().optional().describe("Descrição do cartão/série (usado se não passar series_key)."),
        account_id: z.string().optional().describe("ID da conta (se não usar series_key)."),
        account_name: z.string().optional().describe("Nome da conta (se não usar series_key)."),
        category_id: z.string().optional().describe("ID da categoria (se não usar series_key)."),
        category_name: z.string().optional().describe("Nome da categoria (se não usar series_key)."),
        category_type: categoryTypeSchema.optional().describe("Opcional para desambiguar categorias homônimas."),
        member: memberSchema.optional().describe("Responsável. Padrão: 'Casal'."),
        input_mode: z
          .enum(["installment", "total"])
          .describe("'installment' = valor de cada parcela; 'total' = valor total dividido em Nx em centavos exatos."),
        amount: z.number().positive("Informe um valor positivo (> 0).").describe("Valor positivo em reais."),
        installments: z.number().int().min(1).max(60).describe("Número de parcelas (1 a 60)."),
        start_month: monthSchema.describe('Mês da 1ª parcela no formato "AAAA-MM" (ex.: "2026-05").'),
        due_day: z
          .number()
          .int()
          .min(1)
          .max(31)
          .optional()
          .describe("Dia de vencimento (1 a 31). Padrão: dia típico da série."),
        allow_confirmed: z
          .boolean()
          .optional()
          .describe("Padrão: false. Permite somar em meses já confirmados após confirmação do usuário."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Padrão: true (apenas simula mês a mês). Envie false após confirmação para gravar."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        if (payload.dry_run !== false) {
          return okResult(await planOrApplyInstallmentsOp(supabase, actor, payload));
        }
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "plan_or_apply_installments",
            idempotency_key,
            payload,
            () => planOrApplyInstallmentsOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 5. Write — Bank Balance Reconciliation (1 tool)
  // --------------------------------------------------------------------------
  server.registerTool(
    "reconcile_account_balance",
    {
      title: "Conciliar saldo bancário (grão diário)",
      description:
        "Compara o saldo real informado no banco com o saldo confirmado no Lumen até a data alvo. Com dry_run: true (padrão) exibe a diferença exata e pendências vencidas; com dry_run: false grava um lançamento 'Ajuste de Conciliação' confirmado.",
      inputSchema: z.object({
        account_id: z.string().optional().describe("ID da conta."),
        account_name: z.string().optional().describe("Nome da conta."),
        real_balance: z.number().describe("Saldo real atual da conta bancária (em reais)."),
        target_date: isoDateSchema
          .optional()
          .describe("Data de referência AAAA-MM-DD. Padrão: hoje em Brasília."),
        note: z.string().max(140).optional().describe("Observação opcional para a descrição do ajuste."),
        member: memberSchema.optional().describe("Responsável do ajuste. Padrão: 'Casal'."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Padrão: true (prévia sem gravar). Envie false após confirmação para aplicar."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        if (payload.dry_run !== false) {
          return okResult(await reconcileAccountBalanceOp(supabase, actor, payload));
        }
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "reconcile_account_balance",
            idempotency_key,
            payload,
            () => reconcileAccountBalanceOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 6. Write — Accounts, Categories & Scenarios (5 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "manage_account",
    {
      title: "Criar ou editar conta",
      description:
        "Cria uma nova conta ou edita nome, saldo inicial ou status ativo (bloqueia desativação se houver lançamentos ativos). Alteração de privacidade (allowed_emails) é restrita a administradores.",
      inputSchema: z.object({
        action: z.enum(["create", "update"]).describe("'create' para nova conta ou 'update' para editar."),
        account_id: z.string().optional().describe("Para update: ID da conta a editar."),
        account_name: z.string().optional().describe("Para update: nome atual da conta a localizar."),
        name: z.string().min(1).max(120).optional().describe("Nome da conta a criar ou novo nome no update."),
        initial_balance: z.number().optional().describe("Saldo inicial em reais."),
        is_active: z.boolean().optional().describe("Para update: ativa/desativa a conta."),
        allowed_emails: z
          .array(z.email())
          .optional()
          .describe("Restrito a admin: lista de e-mails autorizados (vazio = compartilhada)."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await manageAccountOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "manage_category",
    {
      title: "Criar ou editar categoria",
      description:
        "Cria uma categoria ('income' ou 'expense') ou atualiza nome/status ativo (bloqueia desativação se em uso; não altera tipo de categoria existente).",
      inputSchema: z.object({
        action: z.enum(["create", "update"]).describe("'create' ou 'update'."),
        category_id: z.string().optional().describe("Para update: ID da categoria."),
        category_name: z.string().optional().describe("Para update: nome atual da categoria a localizar."),
        name: z.string().min(1).max(120).optional().describe("Nome da categoria a criar ou novo nome no update."),
        type: categoryTypeSchema.optional().describe("Obrigatório em create ('income' ou 'expense'); opcional em update para desambiguar."),
        is_active: z.boolean().optional().describe("Para update: ativa/desativa a categoria."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await manageCategoryOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "manage_scenario",
    {
      title: "Criar, editar ou arquivar cenário",
      description: "Cria, edita nome/descrição, arquiva ou desarquiva um cenário de simulação financeira.",
      inputSchema: z.object({
        action: z
          .enum(["create", "update", "archive", "unarchive"])
          .describe("Ação sobre o cenário."),
        scenario_id: z.string().optional().describe("Obrigatório para update, archive e unarchive."),
        name: z.string().min(1).max(120).optional().describe("Nome do cenário."),
        description: z.string().max(400).optional().describe("Descrição opcional do cenário."),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await manageScenarioOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "manage_scenario_item",
    {
      title: "Adicionar, editar ou remover item de cenário",
      description:
        "Adiciona, edita ou remove (ação destrutiva) itens em rascunho ('draft') dentro de um cenário ativo. Itens já materializados não podem ser alterados ou removidos.",
      inputSchema: z.object({
        action: z.enum(["add", "update", "delete"]).describe("'add', 'update' ou 'delete' (remove rascunho)."),
        scenario_id: z.string().optional().describe("Obrigatório em 'add'; recomendado em 'update'/'delete'."),
        item_id: z.string().optional().describe("Obrigatório em 'update' e 'delete'."),
        type: categoryTypeSchema
          .optional()
          .describe("'expense' ou 'income' (inferido da categoria se omitido em 'add')."),
        amount: z.number().positive().optional().describe("Valor positivo em reais (> 0)."),
        description: z.string().min(1).max(200).optional().describe("Descrição do item simulado."),
        date: isoDateSchema.optional().describe("Data prevista AAAA-MM-DD."),
        account_id: z.string().optional(),
        account_name: z.string().optional(),
        category_id: z.string().optional(),
        category_name: z.string().optional(),
        member: memberSchema.optional().describe("Responsável. Padrão: 'Casal'."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await manageScenarioItemOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "promote_scenario_items",
    {
      title: "Materializar itens de cenário no fluxo real (ACID)",
      description:
        "Promove itens em rascunho ('draft') de um cenário ativo para lançamentos reais no fluxo de caixa (itens <= hoje nascem 'confirmed'; futuros nascem 'planned'), preservando valor_orcado e data_orcada em transação atômica ACID.",
      inputSchema: z.object({
        scenario_id: z.string().min(1).describe("ID do cenário ativo."),
        item_ids: z.array(z.string().min(1)).min(1).max(100).describe("IDs dos itens rascunho a materializar."),
        default_account_id: z.string().optional().describe("Conta padrão para itens sem conta."),
        default_account_name: z.string().optional(),
        default_category_id: z.string().optional().describe("Categoria padrão para itens sem categoria."),
        default_category_name: z.string().optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await promoteScenarioItemsOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 7. Block 2 — Assisted Onboarding, Statement Import & Batch Rollback (4 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "setup_initial_workspace",
    {
      title: "Assistente de configuração inicial (idempotente)",
      description:
        "Monta contas iniciais, pacote sugerido de categorias do casal e lançamentos recorrentes iniciais (até 12 meses cada) de forma idempotente sem duplicar entidades já existentes. Usa dry_run: true por padrão para prévia segura antes de gravar.",
      inputSchema: z.object({
        accounts: z
          .array(
            z.object({
              name: z.string().min(1).max(120).describe("Nome da conta (ex.: 'Conta Corrente', 'Reserva')."),
              initial_balance: z.number().optional().describe("Saldo inicial em reais. Padrão: 0."),
            }),
          )
          .max(20)
          .optional()
          .describe("Contas a criar (contas já existentes são puladas sem erro)."),
        use_default_categories: z
          .boolean()
          .optional()
          .describe("Se true, inclui o pacote padrão de 12 categorias do casal (Salário, Moradia, Supermercado, Cartão de Crédito, etc.) pulando as já existentes."),
        categories: z
          .array(
            z.object({
              name: z.string().min(1).max(120),
              type: categoryTypeSchema,
            }),
          )
          .max(40)
          .optional()
          .describe("Categorias personalizadas adicionais."),
        recurring_items: z
          .array(
            z.object({
              description: z.string().min(1).max(200),
              amount: z.number().positive("Informe valor positivo (> 0)."),
              type: categoryTypeSchema.optional().describe("'income' ou 'expense' (padrão: 'expense')."),
              category_name: z.string().max(120).optional(),
              account_name: z.string().max(120).optional(),
              due_day: z.number().int().min(1).max(31).optional().describe("Dia de vencimento (1..31). Padrão: 5."),
              months: z.number().int().min(1).max(12).optional().describe("Quantos meses gerar (1..12). Padrão: 3."),
              start_month: monthSchema.optional().describe("Mês inicial 'AAAA-MM'. Padrão: mês atual."),
              member: memberSchema.optional().describe("Responsável. Padrão: 'Casal'."),
            }),
          )
          .max(20)
          .optional()
          .describe("Opcional: receitas/despesas recorrentes ou faturas iniciais."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Padrão: true (mostra o que será criado vs pulado). Envie false após confirmação."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        if (payload.dry_run !== false) {
          return okResult(await setupInitialWorkspaceOp(supabase, actor, payload));
        }
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "setup_initial_workspace",
            idempotency_key,
            payload,
            () => setupInitialWorkspaceOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "import_transactions",
    {
      title: "Importar extrato em lote (JSON, CSV ou OFX + prévia)",
      description:
        "Importa até 500 lançamentos de um extrato (format='rows', 'csv' ou 'ofx') com sugestão inteligente de categorias, conciliação automática de planejados, filtro de duplicados, linhas rejeitadas detalhadas sem derrubar o lote inteiro e registro de batch_id auditável para rollback em 1 passo. Usa dry_run: true por padrão.",
      inputSchema: z.object({
        filename: z.string().min(1).max(180).describe("Nome identificador único do arquivo/lote (ex.: 'extrato-itau-2026-04.ofx')."),
        format: z.enum(["rows", "csv", "ofx"]).describe("Formato da entrada: 'rows' (lista JSON), 'csv' (texto CSV) ou 'ofx' (texto OFX/QFX)."),
        rows: z
          .array(
            z.object({
              row: z.number().int().min(1).optional(),
              date: z.string().min(8).max(20).describe("Data AAAA-MM-DD ou DD/MM/AAAA."),
              description: z.string().min(1).max(200),
              amount: z.number().describe("Valor com sinal (+ receita / - despesa)."),
              category_id: z.string().optional(),
              category_name: z.string().optional(),
              account_id: z.string().optional(),
              account_name: z.string().optional(),
              member: memberSchema.optional(),
            }),
          )
          .max(500)
          .optional()
          .describe("Obrigatório quando format='rows' (até 500 linhas)."),
        raw_content: z
          .string()
          .max(450_000)
          .optional()
          .describe("Obrigatório quando format='csv' ou 'ofx': conteúdo textual do extrato."),
        default_account_id: z.string().optional().describe("Conta padrão (obrigatória para OFX ou linhas sem conta)."),
        default_account_name: z.string().optional().describe("Nome da conta padrão."),
        default_member: memberSchema.optional().describe("Responsável padrão. Padrão: 'Casal'."),
        reconcile_planned: z
          .boolean()
          .optional()
          .describe("Padrão: true. Concilia automaticamente lançamentos 'planned' compatíveis na mesma conta/mês."),
        skip_duplicates: z
          .boolean()
          .optional()
          .describe("Padrão: true. Ignora duplicados já lançados no Lumen ou FITIDs repetidos no mesmo OFX."),
        allow_create_missing: z
          .boolean()
          .optional()
          .describe("Padrão: false. Se true, cria automaticamente contas/categorias ausentes ao gravar."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Padrão: true (prévia completa sem gravar). Envie false após confirmação do usuário."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        if (payload.dry_run !== false) {
          return okResult(await importTransactionsOp(supabase, actor, payload));
        }
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "import_transactions",
            idempotency_key,
            payload,
            () => importTransactionsOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_import_batches",
    {
      title: "Listar lotes de importação (CSV/OFX)",
      description:
        "Lista os lotes de importação registrados no Lumen (ativos e revertidos) acessíveis ao usuário, com batch_id, arquivo, data, contagem de lançamentos e indicação se podem ser revertidos.",
      inputSchema: z.object({
        status: z
          .enum(["all", "active", "rolled_back"])
          .optional()
          .describe("Filtro de status: 'all' (padrão), 'active' ou 'rolled_back'."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Máximo de lotes retornados (1 a 50). Padrão: 20."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await listImportBatchesOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "rollback_import_batch",
    {
      title: "Reverter lote de importação (ACID)",
      description:
        "Desfaz atomicamente um lote importado (CSV/OFX/MCP): restaura transações planejadas que foram conciliadas pelo lote e move lançamentos novos do lote para a Lixeira (append-only). Sempre peça confirmação explícita antes de executar.",
      inputSchema: z.object({
        batch_id: z.string().min(1).describe("ID do lote (consulte via list_import_batches)."),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await rollbackImportBatchOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  // --------------------------------------------------------------------------
  // 8. Monthly Category Budgets — Block 3 (2 tools)
  // --------------------------------------------------------------------------
  server.registerTool(
    "list_budgets",
    {
      title: "Listar orçamentos mensais por categoria",
      description:
        "Retorna os tetos de despesa mensais ativos para o mês selecionado, com gasto confirmado, gasto previsto, total comprometido, saldo restante, % usado, status ('ok' / 'warning' >= alerta / 'exceeded' >= 100%) e lista de categorias com gasto sem orçamento definido.",
      inputSchema: z.object({
        month: monthSchema
          .optional()
          .describe('Mês de análise "AAAA-MM". Padrão: mês atual em Brasília.'),
        member: memberSchema
          .optional()
          .describe('Opcional: filtrar por responsável ("all", "Casal", "Paula", "Alcides", etc.).'),
        only_at_risk: z
          .boolean()
          .optional()
          .describe("Se true, retorna apenas categorias em alerta (>= alert_threshold%) ou estouradas (>= 100%)."),
      }),
      annotations: READ_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okResult(await listBudgetsOp(supabase, actor, args));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "manage_budget",
    {
      title: "Criar, atualizar ou remover orçamento mensal",
      description:
        "Cria/atualiza ('upsert') ou remove ('delete') um teto mensal de despesa por categoria. Omita 'month' (ou passe '') para teto mensal padrão; informe month='AAAA-MM' para ajuste/exceção válida apenas naquele mês. Rejeita receitas, 'Transferência' e 'Ajuste de Conciliação'.",
      inputSchema: z.object({
        action: z.enum(["upsert", "delete"]).describe("'upsert' para criar/atualizar ou 'delete' para remover."),
        budget_id: z.string().optional().describe("ID do orçamento (opcional no upsert; recomendado no delete)."),
        category_id: z.string().optional().describe("ID da categoria de despesa."),
        category_name: z.string().optional().describe("Nome da categoria de despesa (ex.: 'Supermercado')."),
        member: memberSchema
          .optional()
          .describe('Escopo de responsável: "all" (todos — padrão) ou nome específico ("Casal", "Paula", "Alcides", etc.).'),
        month: z
          .string()
          .regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/, 'Use "" para padrão mensal ou "AAAA-MM" para exceção de um mês.')
          .optional()
          .describe('Vigência: omita ou "" para teto padrão todo mês; "AAAA-MM" para exceção apenas daquele mês.'),
        limit_amount: z
          .number()
          .positive("Informe um limite mensal maior que zero.")
          .optional()
          .describe("Obrigatório em action='upsert': valor máximo mensal em reais (> 0)."),
        alert_threshold: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Percentual para alerta amarelo (1 a 100). Padrão: 80."),
        idempotency_key: idempotencyKeySchema.optional(),
      }),
      annotations: DESTRUCTIVE_ANNOTATIONS,
    },
    async (args) => {
      try {
        const { idempotency_key, ...payload } = args;
        return okResult(
          await withIdempotency(
            supabase,
            actor,
            "manage_budget",
            idempotency_key,
            payload,
            () => manageBudgetOp(supabase, actor, payload),
          ),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}

Deno.serve(async (req: Request): Promise<Response> => {
  // 1. CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // 2. Authenticate Bearer token BEFORE buffering body or exposing MCP capabilities
  let supabase: SupabaseClient;
  let actor: ActorContext | null;
  try {
    supabase = getServiceSupabaseClient();
    actor = await authenticateRequest(req, supabase);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erro interno de autenticação.";
    console.error("[lumen-mcp] auth error:", msg);
    return jsonResponse({ error: "Erro interno ao validar credenciais." }, 500);
  }

  if (!actor) {
    return withCors(
      new Response(
        JSON.stringify({
          error: "Unauthorized",
          message: "Informe um Bearer Token válido no header Authorization.",
        }),
        {
          status: 401,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "WWW-Authenticate": 'Bearer realm="lumen-mcp"',
          },
        },
      ),
    );
  }

  // 3. Enforce streaming payload size cap (handles both Content-Length and chunked encoding)
  let bounded: Request | Response;
  try {
    bounded = await readBoundedRequest(req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[lumen-mcp] body read error:", msg);
    return jsonResponse({ error: "Falha ao ler o corpo da requisição." }, 400);
  }
  if (bounded instanceof Response) {
    return bounded;
  }

  // 4. Stateless per-request MCP Streamable HTTP handler
  try {
    const handler = createMcpHandler(
      () => buildLumenMcpServer(actor!, supabase),
      {
        onerror: (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.error("[lumen-mcp] MCP handler error:", msg);
        },
      },
    );
    const response = await handler.fetch(bounded);
    return withCors(response);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[lumen-mcp] unhandled MCP error:", msg);
    return jsonResponse({ error: "Erro interno no servidor MCP." }, 500);
  }
});
