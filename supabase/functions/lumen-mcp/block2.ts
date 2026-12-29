/**
 * block2.ts
 *
 * Block 2 MCP operations for lumen-mcp:
 * - Assisted Onboarding: setup_initial_workspace (idempotent, dry_run default true)
 * - Unified Batch Statement Import: import_transactions (rows / CSV / OFX, dry_run default true)
 * - Import Batch History & ACID Rollback: list_import_batches, rollback_import_batch
 *
 * Maintains strict parity with src/infrastructure/CsvParser.js, src/infrastructure/OfxParser.js,
 * and src/application/LumenApp.js, with fail-closed account visibility & RBAC enforcement.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type ActorContext,
  canAccessAccount,
  DomainError,
  requireEditPermission,
} from "./auth.ts";
import {
  type AccountRow,
  addMonthsToKey,
  buildClampedDate,
  type CategoryRow,
  type CategoryType,
  commitTransactionBatchRpc,
  daysBetween,
  fetchAllRows,
  fromCents,
  generatePrefixedId,
  getTodaySaoPaulo,
  isValidISODate,
  loadState,
  type MemberName,
  normalizeMember,
  normalizeName,
  resolveAccount,
  rethrowRpcError,
  type RpcCreationPayload,
  type RpcUpdatePayload,
  toCents,
  type TransactionRow,
  type TransactionStatus,
} from "./domain.ts";

export const DEFAULT_ONBOARDING_CATEGORIES: ReadonlyArray<{
  name: string;
  type: CategoryType;
}> = [
  { name: "Salário", type: "income" },
  { name: "Renda Extra", type: "income" },
  { name: "Rendimentos", type: "income" },
  { name: "Moradia", type: "expense" },
  { name: "Supermercado", type: "expense" },
  { name: "Cartão de Crédito", type: "expense" },
  { name: "Contas Fixas", type: "expense" },
  { name: "Transporte", type: "expense" },
  { name: "Saúde", type: "expense" },
  { name: "Lazer", type: "expense" },
  { name: "Educação", type: "expense" },
  { name: "Outros", type: "expense" },
];

export interface BatchRow {
  id: string;
  filename: string;
  imported_at: string;
  status: string;
  transaction_ids: string[] | null;
  created_by_user: string | null;
  user_id: string | null;
}

export interface RejectedImportRow {
  row: number;
  field: string;
  code: string;
  message: string;
}

interface ParsedImportRow {
  row: number;
  date: string;
  description: string;
  amount: number;
  category_id?: string;
  category_name?: string;
  account_id?: string;
  account_name?: string;
  member?: string;
  fit_id?: string | null;
  is_intra_file_duplicate?: boolean;
}

interface OfxMeta {
  bank_id: string | null;
  account_id: string | null;
  account_type: string | null;
  currency: string;
  ledger_balance: number | null;
  ledger_date: string | null;
}

const MAX_IMPORT_ROWS = 500;

function isValidMonthKey(monthKey: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return false;
  const [y, m] = monthKey.split("-").map(Number);
  return y >= 1970 && y <= 2150 && m >= 1 && m <= 12;
}

function detectCsvDelimiter(headerLine: string): ";" | "," {
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ";") semicolons++;
      else if (ch === ",") commas++;
    }
  }
  return semicolons > 0 && semicolons >= commas ? ";" : ",";
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"' && currentField.trim() === "") {
        inQuotes = true;
        currentField = "";
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else if (ch === "\n") {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) rows.push(currentRow);
  return rows;
}

function parseFlexibleDate(rawDate: string): string | null {
  const clean = String(rawDate || "").trim();
  let y: number, m: number, d: number;

  const brMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);

  if (brMatch) {
    d = Number(brMatch[1]);
    m = Number(brMatch[2]);
    y = Number(brMatch[3]);
  } else if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else {
    return null;
  }

  if (y < 1970 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseFlexibleAmount(rawAmount: string | number): number | null {
  if (typeof rawAmount === "number") {
    if (!Number.isFinite(rawAmount)) return null;
    const rounded = Math.round(rawAmount * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  }
  let str = String(rawAmount || "").trim();
  if (!str) return null;

  let isNegative = false;
  if (/^\(.*\)$/.test(str)) {
    isNegative = true;
    str = str.slice(1, -1).trim();
  }

  str = str
    .replace(/r\$/gi, "")
    .replace(/\$/g, "")
    .replace(/[\s\u00A0]/g, "")
    .replace(/\u2212/g, "-");

  if (str.endsWith("-") && !str.startsWith("-")) {
    isNegative = true;
    str = str.slice(0, -1);
  }
  if (str.startsWith("-")) {
    isNegative = !isNegative;
    str = str.slice(1);
  } else if (str.startsWith("+")) {
    str = str.slice(1);
  }

  if (!str || !/^[\d.,]+$/.test(str)) return null;

  const hasComma = str.includes(",");
  const hasDot = str.includes(".");

  if (hasComma && hasDot) {
    if (str.lastIndexOf(",") > str.lastIndexOf(".")) {
      str = str.replace(/\./g, "").replace(",", ".");
    } else {
      str = str.replace(/,/g, "");
    }
  } else if (hasComma) {
    const commaCount = (str.match(/,/g) || []).length;
    if (commaCount > 1 && /^\d{1,3}(,\d{3})+$/.test(str)) {
      str = str.replace(/,/g, "");
    } else {
      str = str.replace(",", ".");
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(str)) {
      str = str.replace(/\./g, "");
    }
  }

  const parsed = Number(str);
  if (!Number.isFinite(parsed)) return null;
  const signed = isNegative ? -parsed : parsed;
  const rounded = Math.round(signed * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Strict OFX amount parser matching OfxParser.js:
 * A single dot without comma is ALWAYS a decimal separator (never PT-BR thousands),
 * so OFX 3-decimal amounts like "-1.000" or "10.500" parse as -1 / 10.5.
 */
function parseOfxAmount(raw: string): number | null {
  let clean = String(raw || "").trim().replace(/\s+/g, "");
  if (!clean) return null;
  if (clean.includes(",") && !clean.includes(".")) {
    clean = clean.replace(",", ".");
  } else if (clean.includes(",") && clean.includes(".")) {
    if (clean.lastIndexOf(",") > clean.lastIndexOf(".")) {
      clean = clean.replace(/\./g, "").replace(",", ".");
    } else {
      clean = clean.replace(/,/g, "");
    }
  }
  const num = Number(clean);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function parseCsvServer(csvText: string): {
  rows: ParsedImportRow[];
  parseErrors: RejectedImportRow[];
} {
  const cleaned = String(csvText || "").replace(/^\uFEFF/, "");
  if (!cleaned.trim()) {
    throw new DomainError("O conteúdo CSV está vazio.");
  }

  const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0) || "";
  const delimiter = detectCsvDelimiter(firstLine);
  const rawRows = parseCsvRows(cleaned, delimiter);

  if (rawRows.length < 2) {
    throw new DomainError("O CSV deve conter cabeçalho e pelo menos uma linha de dados.");
  }
  if (rawRows.length - 1 > MAX_IMPORT_ROWS) {
    throw new DomainError(
      `O CSV excede o limite de ${MAX_IMPORT_ROWS} linhas por chamada (${rawRows.length - 1} encontradas). Divida o arquivo em partes menores.`,
    );
  }

  const columns = rawRows[0].map((c) => c.replace(/^\uFEFF/, "").trim().toLowerCase());
  const colMap = {
    date: columns.findIndex((c) => c === "data" || c === "date"),
    description: columns.findIndex((c) =>
      c === "descricao" || c === "descrição" || c === "description"
    ),
    amount: columns.findIndex((c) => c === "valor" || c === "amount" || c === "value"),
    category: columns.findIndex((c) => c === "categoria" || c === "category"),
    account: columns.findIndex((c) => c === "conta" || c === "account"),
    member: columns.findIndex((c) =>
      c === "responsavel" || c === "responsável" || c === "membro" || c === "member"
    ),
  };

  const missingHeaders: string[] = [];
  if (colMap.date === -1) missingHeaders.push("Data");
  if (colMap.description === -1) missingHeaders.push("Descricao");
  if (colMap.amount === -1) missingHeaders.push("Valor");
  if (missingHeaders.length > 0) {
    throw new DomainError(
      `Cabeçalhos obrigatórios ausentes no CSV: ${missingHeaders.join(", ")}. Encontrados: ${columns.join(", ")}.`,
    );
  }

  const rows: ParsedImportRow[] = [];
  const parseErrors: RejectedImportRow[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const values = rawRows[i];
    const rowNum = i + 1;
    const rawDate = values[colMap.date] ?? "";
    const rawDesc = values[colMap.description] ?? "";
    const rawAmount = values[colMap.amount] ?? "";
    const rawCat = colMap.category !== -1 ? (values[colMap.category] ?? "") : "";
    const rawAcc = colMap.account !== -1 ? (values[colMap.account] ?? "") : "";
    const rawMember = colMap.member !== -1 ? (values[colMap.member] ?? "") : "";

    const finalDate = parseFlexibleDate(rawDate);
    if (!finalDate) {
      parseErrors.push({
        row: rowNum,
        field: "date",
        code: "INVALID_DATE",
        message: `Data inválida "${rawDate}". Use DD/MM/AAAA ou AAAA-MM-DD.`,
      });
      continue;
    }

    const description = rawDesc.trim().replace(/\s+/g, " ").slice(0, 200);
    if (!description) {
      parseErrors.push({
        row: rowNum,
        field: "description",
        code: "REQUIRED",
        message: "Descrição vazia.",
      });
      continue;
    }

    const finalAmount = parseFlexibleAmount(rawAmount);
    if (finalAmount === null || finalAmount === 0) {
      parseErrors.push({
        row: rowNum,
        field: "amount",
        code: "INVALID_AMOUNT",
        message: `Valor inválido ou zero "${rawAmount}".`,
      });
      continue;
    }
    try {
      toCents(finalAmount);
    } catch (e) {
      parseErrors.push({
        row: rowNum,
        field: "amount",
        code: "INVALID_AMOUNT",
        message: e instanceof Error ? e.message : "Valor fora do limite permitido.",
      });
      continue;
    }

    rows.push({
      row: rowNum,
      date: finalDate,
      description,
      amount: finalAmount,
      category_name: rawCat.trim().replace(/\s+/g, " ") || undefined,
      account_name: rawAcc.trim().replace(/\s+/g, " ") || undefined,
      member: rawMember.trim() || undefined,
    });
  }

  return { rows, parseErrors };
}

function decodeOfxEntities(str: string): string {
  if (!str) return "";
  return str
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/&amp;/gi, "&");
}

function extractOfxTag(block: string, tagName: string): string {
  if (!block) return "";
  const xmlRe = new RegExp(`<${tagName}\\s*>([\\s\\S]*?)<\\/${tagName}\\s*>`, "i");
  const xmlMatch = block.match(xmlRe);
  if (xmlMatch) {
    return decodeOfxEntities(xmlMatch[1]).replace(/\s+/g, " ").trim();
  }
  const sgmlRe = new RegExp(`<${tagName}\\s*>([^<\\r\\n]+)`, "i");
  const sgmlMatch = block.match(sgmlRe);
  if (sgmlMatch) {
    return decodeOfxEntities(sgmlMatch[1]).replace(/\s+/g, " ").trim();
  }
  return "";
}

function parseOfxDate(raw: string): string | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  return isValidISODate(iso) ? iso : null;
}

export function parseOfxServer(ofxText: string): {
  rows: ParsedImportRow[];
  parseErrors: RejectedImportRow[];
  meta: OfxMeta;
} {
  const cleaned = String(ofxText || "").replace(/^\uFEFF/, "");
  if (!cleaned.trim()) {
    throw new DomainError("O conteúdo OFX está vazio.");
  }
  if (!/<OFX[\s>]/i.test(cleaned) && !/<STMTTRN[\s>]/i.test(cleaned)) {
    throw new DomainError(
      "Conteúdo não reconhecido como extrato OFX válido (tags <OFX> / <STMTTRN> ausentes).",
    );
  }

  const ledgerBlockMatch = cleaned.match(
    /<LEDGERBAL\s*>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>|$)/i,
  );
  const ledgerBlock = ledgerBlockMatch ? ledgerBlockMatch[1] : "";
  const rawLedgerBal = extractOfxTag(ledgerBlock, "BALAMT");
  const rawLedgerDate = extractOfxTag(ledgerBlock, "DTASOF");

  const meta: OfxMeta = {
    bank_id: extractOfxTag(cleaned, "BANKID") || null,
    account_id: extractOfxTag(cleaned, "ACCTID") || null,
    account_type: extractOfxTag(cleaned, "ACCTTYPE") || null,
    currency: extractOfxTag(cleaned, "CURDEF") || "BRL",
    ledger_balance: rawLedgerBal ? parseOfxAmount(rawLedgerBal) : null,
    ledger_date: rawLedgerDate ? parseOfxDate(rawLedgerDate) : null,
  };

  const blocks: string[] = [];
  const closedRe = /<STMTTRN\s*>([\s\S]*?)<\/STMTTRN\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = closedRe.exec(cleaned)) !== null) {
    blocks.push(m[1]);
  }
  if (blocks.length === 0) {
    const parts = cleaned.split(/<STMTTRN\s*>/i);
    for (let i = 1; i < parts.length; i++) {
      const stopIdx = parts[i].search(/<\/BANKTRANLIST>|<\/STMTRS>|<\/CCSTMTRS>|<LEDGERBAL>/i);
      blocks.push(stopIdx === -1 ? parts[i] : parts[i].slice(0, stopIdx));
    }
  }

  if (blocks.length === 0) {
    throw new DomainError("Nenhuma movimentação (<STMTTRN>) encontrada neste extrato OFX.");
  }
  if (blocks.length > MAX_IMPORT_ROWS) {
    throw new DomainError(
      `O extrato OFX excede o limite de ${MAX_IMPORT_ROWS} movimentações por chamada (${blocks.length} encontradas).`,
    );
  }

  const rows: ParsedImportRow[] = [];
  const parseErrors: RejectedImportRow[] = [];
  const seenFitIds = new Set<string>();

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const rowNum = i + 1;
    const rawDate = extractOfxTag(block, "DTPOSTED");
    const rawAmt = extractOfxTag(block, "TRNAMT");
    const rawName = extractOfxTag(block, "NAME");
    const rawMemo = extractOfxTag(block, "MEMO");
    const rawType = extractOfxTag(block, "TRNTYPE");
    const fitId = extractOfxTag(block, "FITID") || null;

    const date = parseOfxDate(rawDate);
    if (!date) {
      parseErrors.push({
        row: rowNum,
        field: "date",
        code: "INVALID_DATE",
        message: `Data OFX inválida "${rawDate || "vazia"}".`,
      });
      continue;
    }

    const amount = parseOfxAmount(rawAmt);
    if (amount === null || amount === 0) {
      parseErrors.push({
        row: rowNum,
        field: "amount",
        code: "INVALID_AMOUNT",
        message: `Valor OFX inválido ou zero "${rawAmt || "vazio"}".`,
      });
      continue;
    }
    try {
      toCents(amount);
    } catch (e) {
      parseErrors.push({
        row: rowNum,
        field: "amount",
        code: "INVALID_AMOUNT",
        message: e instanceof Error ? e.message : "Valor OFX fora do limite permitido.",
      });
      continue;
    }

    let description = "";
    if (rawName && rawMemo) {
      const nLow = rawName.toLowerCase();
      const mLow = rawMemo.toLowerCase();
      if (mLow.includes(nLow)) description = rawMemo;
      else if (nLow.includes(mLow)) description = rawName;
      else description = `${rawName} — ${rawMemo}`;
    } else {
      description = rawMemo || rawName || rawType || "Movimentação Bancária";
    }
    description = description.trim().replace(/\s+/g, " ").slice(0, 200);

    const isIntraFileDuplicate = Boolean(fitId && seenFitIds.has(fitId));
    if (fitId) seenFitIds.add(fitId);

    rows.push({
      row: rowNum,
      date,
      description,
      amount,
      fit_id: fitId,
      is_intra_file_duplicate: isIntraFileDuplicate,
    });
  }

  return { rows, parseErrors, meta };
}

function suggestCategoryForRow(
  row: { description: string; amount: number },
  activeCategories: CategoryRow[],
  activeTransactions: TransactionRow[],
  matchedPlanned: TransactionRow | null,
): { category: CategoryRow | null; fallbackName: string; reason: string } {
  const expectedType: CategoryType = row.amount > 0 ? "income" : "expense";
  const pool = activeCategories.filter((c) => c.is_active && c.type === expectedType);

  if (matchedPlanned) {
    const plannedCat = pool.find((c) => c.id === matchedPlanned.category_id);
    if (plannedCat) {
      return { category: plannedCat, fallbackName: plannedCat.name, reason: "planned" };
    }
  }

  const stopwords = new Set([
    "compra", "pagamento", "debito", "credito", "pix", "enviado", "recebido",
    "transferencia", "ted", "doc", "conta", "valor", "banco", "cartao", "ltda", "eireli", "brasil",
  ]);
  const extractKeywords = (str: string) =>
    normalizeName(str)
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !stopwords.has(w));

  const rowWords = extractKeywords(row.description);

  if (rowWords.length > 0) {
    const scoreByCatId = new Map<string, number>();
    const catById = new Map(pool.map((c) => [c.id, c]));
    for (const tx of activeTransactions) {
      if (tx.transfer_group_id) continue;
      if (Math.sign(tx.amount) !== Math.sign(row.amount)) continue;
      const catObj = catById.get(tx.category_id);
      if (!catObj) continue;
      if (normalizeName(catObj.name) === "ajuste de conciliacao") continue;
      const txWords = extractKeywords(tx.description);
      let hits = 0;
      for (const w of rowWords) {
        if (txWords.includes(w)) hits++;
      }
      if (hits > 0) {
        scoreByCatId.set(tx.category_id, (scoreByCatId.get(tx.category_id) || 0) + hits);
      }
    }
    if (scoreByCatId.size > 0) {
      let bestId: string | null = null;
      let bestScore = 0;
      for (const [cid, sc] of scoreByCatId.entries()) {
        if (sc > bestScore) {
          bestScore = sc;
          bestId = cid;
        }
      }
      if (bestId) {
        const bestCat = catById.get(bestId) || null;
        if (bestCat) return { category: bestCat, fallbackName: bestCat.name, reason: "history" };
      }
    }
  }

  const normDesc = normalizeName(row.description);
  const rules = expectedType === "expense"
    ? [
      {
        terms: ["supermercado", "mercado", "atacad", "carrefour", "assai", "hortifruti", "padaria", "ifood", "restaurante"],
        targets: ["supermercado", "alimentacao", "mercado"],
      },
      {
        terms: ["farmacia", "drogaria", "pague menos", "drogasil", "raia", "unimed", "clinic", "hospital", "laboratorio", "exame"],
        targets: ["saude", "farmacia"],
      },
      {
        terms: ["uber", "99app", "posto", "combustivel", "gasolina", "estacionamento", "pedagio", "ipva"],
        targets: ["transporte", "mobilidade", "carro"],
      },
      {
        terms: ["aluguel", "condominio", "iptu", "imobiliaria"],
        targets: ["moradia", "casa", "aluguel"],
      },
      {
        terms: ["energia", "enel", "equatorial", "cpfl", "agua", "sabesp", "cagece", "internet", "vivo", "claro", "tim"],
        targets: ["contas fixas", "moradia", "utilidades", "servicos"],
      },
      {
        terms: ["netflix", "spotify", "disney", "cinema", "ingresso", "prime video", "steam"],
        targets: ["lazer", "assinaturas", "entretenimento"],
      },
      {
        terms: ["escola", "faculdade", "curso", "livro", "udemy", "colegio"],
        targets: ["educacao"],
      },
      {
        terms: ["fatura", "nubank", "itaucard", "santander card", "bradescard"],
        targets: ["cartao de credito", "cartao"],
      },
    ]
    : [
      {
        terms: ["salario", "folha", "pagamento salario", "provento", "remuneracao"],
        targets: ["salario", "renda"],
      },
      {
        terms: ["rendimento", "juros", "dividendo", "cdb", "tesouro", "poupanca"],
        targets: ["rendimentos", "investimentos"],
      },
    ];

  for (const rule of rules) {
    if (rule.terms.some((term) => normDesc.includes(term))) {
      for (const target of rule.targets) {
        const found = pool.find((c) => normalizeName(c.name).includes(target));
        if (found) return { category: found, fallbackName: found.name, reason: "keyword" };
      }
    }
  }

  const fallbackNames = expectedType === "expense"
    ? ["outros", "diversos"]
    : ["outras receitas", "renda extra", "receitas diversas", "outros"];
  for (const fb of fallbackNames) {
    const found = pool.find((c) => normalizeName(c.name) === fb);
    if (found) return { category: found, fallbackName: found.name, reason: "fallback" };
  }
  if (pool.length > 0) {
    return { category: pool[0], fallbackName: pool[0].name, reason: "fallback" };
  }
  return {
    category: null,
    fallbackName: expectedType === "expense" ? "Outros" : "Receitas Diversas",
    reason: "fallback",
  };
}

function findPlannedMatchServer(
  row: { date: string; description: string; amount: number; member?: string },
  accountId: string,
  categoryId: string | null,
  activeTransactions: TransactionRow[],
  alreadyMatchedIds: Set<string>,
  ignoreCategory: boolean,
): TransactionRow | null {
  const rowMonth = row.date.slice(0, 7);
  const genericStopwords = new Set([
    "conta", "fatura", "cartao", "pagamento", "parcela", "mensal", "compra",
    "debito", "credito", "transferencia", "pix", "valor", "saldo", "despesa", "receita",
  ]);
  const cleanWords = (str: string) =>
    normalizeName(str)
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !genericStopwords.has(w));
  const rowWords = cleanWords(row.description);

  for (const t of activeTransactions) {
    if (t.status !== "planned") continue;
    if (t.transfer_group_id) continue;
    if (t.account_id !== accountId) continue;
    if (!ignoreCategory && categoryId && t.category_id !== categoryId) continue;
    if (alreadyMatchedIds.has(t.id)) continue;
    if (!ignoreCategory && row.member && t.member && normalizeName(row.member) !== normalizeName(t.member)) {
      continue;
    }
    if (t.date.slice(0, 7) !== rowMonth) continue;
    if (Math.abs(daysBetween(row.date, t.date)) > 5) continue;
    if (Math.sign(t.amount) !== Math.sign(row.amount)) continue;

    const tolerance = Math.abs(row.amount) * (ignoreCategory ? 0.05 : 0.20);
    if (Math.abs(t.amount - row.amount) <= tolerance) return t;

    const tWords = cleanWords(t.description);
    if (rowWords.some((w) => tWords.includes(w))) return t;
  }
  return null;
}

function findDuplicateMatchServer(
  row: { date: string; description: string; amount: number },
  accountId: string,
  categoryId: string | null,
  todayStr: string,
  activeTransactions: TransactionRow[],
  alreadyMatchedIds: Set<string>,
  ignoreCategory: boolean,
): TransactionRow | null {
  const rowCents = toCents(row.amount);
  const rowMonth = row.date.slice(0, 7);
  const rowStatus: TransactionStatus = row.date <= todayStr ? "confirmed" : "planned";
  const rowDesc = normalizeName(row.description);

  for (const t of activeTransactions) {
    if (t.status !== rowStatus) continue;
    if (t.transfer_group_id) continue;
    if (t.account_id !== accountId) continue;
    if (!ignoreCategory && categoryId && t.category_id !== categoryId) continue;
    if (alreadyMatchedIds.has(t.id)) continue;
    if (t.date.slice(0, 7) !== rowMonth) continue;
    if (Math.abs(daysBetween(row.date, t.date)) > 3) continue;
    if (toCents(t.amount) !== rowCents) continue;

    const tDesc = normalizeName(t.description);
    if (rowDesc === tDesc || rowDesc.includes(tDesc) || tDesc.includes(rowDesc)) {
      return t;
    }
  }
  return null;
}

/**
 * Shared fail-closed batch visibility helper:
 * - Admin sees all batches.
 * - Non-admin can access a batch ONLY if all linked transactions exist and belong to accessible accounts
 *   (or, for empty/unresolved batches, only if created by the actor themselves).
 */
function evaluateBatchVisibility(
  batch: BatchRow,
  actor: ActorContext,
  accessibleAccountIds: Set<string>,
  accountsByTxId: Map<string, Set<string>>,
  txIdsByBatchId: Map<string, Set<string>>,
): { visible: boolean; canRollback: boolean; txCount: number } {
  const allTxIds = new Set<string>([
    ...(Array.isArray(batch.transaction_ids) ? batch.transaction_ids : []),
    ...(txIdsByBatchId.get(batch.id) || []),
  ]);

  if (actor.role === "admin") {
    return {
      visible: true,
      canRollback: batch.status === "active",
      txCount: allTxIds.size,
    };
  }

  let hasAccessibleTx = false;
  let hasInaccessibleTx = false;
  let hasUnresolvedTx = false;

  for (const txId of allTxIds) {
    const accs = accountsByTxId.get(txId);
    if (!accs || accs.size === 0) {
      hasUnresolvedTx = true;
      continue;
    }
    for (const accId of accs) {
      if (accessibleAccountIds.has(accId)) hasAccessibleTx = true;
      else hasInaccessibleTx = true;
    }
  }

  // Fail-closed: any private/inaccessible tx hides the batch from non-admins completely
  if (hasInaccessibleTx) {
    return { visible: false, canRollback: false, txCount: 0 };
  }

  // Empty or unresolved batch: only visible to its own creator
  if (allTxIds.size === 0 || hasUnresolvedTx || !hasAccessibleTx) {
    const isOwn = Boolean(batch.user_id && batch.user_id === actor.userId);
    return {
      visible: isOwn,
      canRollback: isOwn && actor.role === "editor" && batch.status === "active",
      txCount: isOwn ? allTxIds.size : 0,
    };
  }

  return {
    visible: true,
    canRollback: actor.role === "editor" && batch.status === "active",
    txCount: allTxIds.size,
  };
}

export async function setupInitialWorkspaceOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    accounts?: Array<{ name: string; initial_balance?: number }>;
    use_default_categories?: boolean;
    categories?: Array<{ name: string; type: CategoryType }>;
    recurring_items?: Array<{
      description: string;
      amount: number;
      type?: CategoryType;
      category_name?: string;
      account_name?: string;
      due_day?: number;
      months?: number;
      start_month?: string;
      member?: string;
    }>;
    dry_run?: boolean;
  },
) {
  requireEditPermission(actor, "executar o assistente de configuração inicial");

  const dryRun = input.dry_run !== false;
  const todayStr = getTodaySaoPaulo();
  const currentMonthKey = todayStr.slice(0, 7);
  const hasRecurringInput = Array.isArray(input.recurring_items) && input.recurring_items.length > 0;

  const [state, rawAllAccounts] = await Promise.all([
    loadState(supabase, actor, { includeTransactions: hasRecurringInput }),
    fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]),
  ]);

  const existingActiveAccounts = state.accounts.filter((a) => a.is_active);
  const accessibleActiveAccountNorms = new Set(
    existingActiveAccounts.map((a) => normalizeName(a.name)),
  );
  const hiddenActiveAccountNorms = new Set(
    rawAllAccounts
      .filter((a) => a.is_active && !canAccessAccount(actor, a))
      .map((a) => normalizeName(a.name)),
  );
  const existingActiveCategories = state.categories.filter((c) => c.is_active);

  const validationErrors: Array<{ field: string; message: string }> = [];

  const accountsToCreate: Array<{ id: string; name: string; initial_balance: number }> = [];
  const accountsSkipped: string[] = [];
  const plannedAccNorms = new Set<string>();

  for (const rawAcc of input.accounts || []) {
    const cleanName = String(rawAcc.name || "").replace(/\s+/g, " ").trim();
    if (!cleanName) continue;
    if (cleanName.length > 120) {
      validationErrors.push({ field: "accounts", message: `Nome de conta "${cleanName}" excede 120 caracteres.` });
      continue;
    }
    const norm = normalizeName(cleanName);
    if (accessibleActiveAccountNorms.has(norm) || plannedAccNorms.has(norm)) {
      accountsSkipped.push(cleanName);
      continue;
    }
    if (hiddenActiveAccountNorms.has(norm)) {
      validationErrors.push({
        field: "accounts",
        message: `Nome de conta "${cleanName}" indisponível. Escolha outro nome.`,
      });
      continue;
    }
    let initBal = 0;
    try {
      initBal = fromCents(toCents(rawAcc.initial_balance ?? 0));
    } catch (e) {
      validationErrors.push({
        field: "accounts",
        message: `Saldo inicial inválido para "${cleanName}": ${e instanceof Error ? e.message : "valor inválido"}.`,
      });
      continue;
    }
    plannedAccNorms.add(norm);
    accountsToCreate.push({
      id: generatePrefixedId("acc"),
      name: cleanName,
      initial_balance: initBal,
    });
  }

  const requestedCats: Array<{ name: string; type: CategoryType }> = [];
  if (input.use_default_categories === true) {
    requestedCats.push(...DEFAULT_ONBOARDING_CATEGORIES);
  }
  if (Array.isArray(input.categories)) {
    requestedCats.push(...input.categories);
  }

  const categoriesToCreate: Array<{ id: string; name: string; type: CategoryType }> = [];
  const categoriesSkipped: string[] = [];
  const existingCatKeys = new Set(
    existingActiveCategories.map((c) => `${c.type}::${normalizeName(c.name)}`),
  );
  const plannedCatKeys = new Set<string>();

  for (const rawCat of requestedCats) {
    const cleanName = String(rawCat.name || "").replace(/\s+/g, " ").trim();
    const catType: CategoryType = rawCat.type === "income" ? "income" : "expense";
    if (!cleanName) continue;
    if (cleanName.length > 120) {
      validationErrors.push({ field: "categories", message: `Categoria "${cleanName}" excede 120 caracteres.` });
      continue;
    }
    const key = `${catType}::${normalizeName(cleanName)}`;
    if (existingCatKeys.has(key) || plannedCatKeys.has(key)) {
      categoriesSkipped.push(`${cleanName} (${catType})`);
      continue;
    }
    plannedCatKeys.add(key);
    categoriesToCreate.push({
      id: generatePrefixedId("cat"),
      name: cleanName,
      type: catType,
    });
  }

  const virtualAccounts: Array<{ id: string; name: string }> = [
    ...existingActiveAccounts.map((a) => ({ id: a.id, name: a.name })),
    ...accountsToCreate.map((a) => ({ id: a.id, name: a.name })),
  ];
  const virtualCategories: Array<{ id: string; name: string; type: CategoryType }> = [
    ...existingActiveCategories.map((c) => ({ id: c.id, name: c.name, type: c.type })),
    ...categoriesToCreate.map((c) => ({ id: c.id, name: c.name, type: c.type })),
  ];

  // Existing active transaction fingerprints for idempotent recurring creation
  const existingTxFingerprints = new Set<string>();
  for (const tx of state.activeTransactions) {
    if (tx.transfer_group_id) continue;
    existingTxFingerprints.add(
      `${tx.account_id}|${tx.category_id}|${normalizeName(tx.description)}|${tx.date}|${toCents(tx.amount)}`,
    );
  }

  const stagedRecurringCreations: RpcCreationPayload[] = [];
  let skippedRecurringTxsCount = 0;
  const recurringSummary: Array<{
    description: string;
    account_name: string;
    category_name: string;
    amount: number;
    months: number;
    start_month: string;
    due_day: number;
    to_create_count: number;
    skipped_existing_count: number;
  }> = [];

  for (let i = 0; i < (input.recurring_items || []).length; i++) {
    const rec = input.recurring_items![i];
    const desc = String(rec.description || "").replace(/\s+/g, " ").trim();
    if (!desc) {
      validationErrors.push({ field: `recurring_items[${i}]`, message: "Descrição obrigatória." });
      continue;
    }
    let absCents = 0;
    try {
      absCents = Math.abs(toCents(rec.amount));
    } catch (e) {
      validationErrors.push({
        field: `recurring_items[${i}]`,
        message: e instanceof Error ? e.message : "Valor inválido.",
      });
      continue;
    }
    if (absCents <= 0) {
      validationErrors.push({ field: `recurring_items[${i}]`, message: "Valor deve ser maior que zero." });
      continue;
    }

    if (rec.start_month !== undefined && !isValidMonthKey(rec.start_month)) {
      validationErrors.push({
        field: `recurring_items[${i}].start_month`,
        message: `Mês inicial inválido "${rec.start_month}". Use "AAAA-MM" com mês entre 01 e 12.`,
      });
      continue;
    }

    const recType: CategoryType = rec.type === "income" ? "income" : "expense";
    const normAccNeedle = normalizeName(rec.account_name);
    const acc = normAccNeedle
      ? virtualAccounts.find((a) => normalizeName(a.name) === normAccNeedle) ||
        virtualAccounts.find((a) => normalizeName(a.name).includes(normAccNeedle))
      : virtualAccounts[0];

    if (!acc) {
      validationErrors.push({
        field: `recurring_items[${i}].account_name`,
        message: normAccNeedle
          ? `Conta "${rec.account_name}" não encontrada nem sendo criada neste setup.`
          : "Nenhuma conta ativa disponível para lançar a recorrente. Informe ao menos uma conta.",
      });
      continue;
    }

    const normCatNeedle = normalizeName(rec.category_name);
    let cat = normCatNeedle
      ? virtualCategories.find(
        (c) => c.type === recType && normalizeName(c.name) === normCatNeedle,
      ) ||
        virtualCategories.find(
          (c) => c.type === recType && normalizeName(c.name).includes(normCatNeedle),
        )
      : virtualCategories.find((c) => c.type === recType);

    if (!cat) {
      const autoName = (rec.category_name || "").replace(/\s+/g, " ").trim() ||
        (recType === "income" ? "Salário" : "Contas Fixas");
      const autoKey = `${recType}::${normalizeName(autoName)}`;
      if (!existingCatKeys.has(autoKey) && !plannedCatKeys.has(autoKey)) {
        const newCat = { id: generatePrefixedId("cat"), name: autoName, type: recType };
        plannedCatKeys.add(autoKey);
        categoriesToCreate.push(newCat);
        virtualCategories.push(newCat);
        cat = newCat;
      } else {
        cat = virtualCategories.find(
          (c) => c.type === recType && normalizeName(c.name) === normalizeName(autoName),
        );
      }
    }
    if (!cat) {
      validationErrors.push({
        field: `recurring_items[${i}].category_name`,
        message: `Não foi possível resolver uma categoria de ${recType} para "${desc}".`,
      });
      continue;
    }

    let member: MemberName;
    try {
      member = normalizeMember(rec.member);
    } catch (e) {
      validationErrors.push({
        field: `recurring_items[${i}].member`,
        message: e instanceof Error ? e.message : "Responsável inválido.",
      });
      continue;
    }

    const monthsCount = Math.max(1, Math.min(12, Math.trunc(Number(rec.months ?? 3))));
    const dueDay = Math.max(1, Math.min(31, Math.trunc(Number(rec.due_day ?? 5))));
    const startMonth = rec.start_month || currentMonthKey;
    const signedCents = recType === "income" ? absCents : -absCents;
    const signedAmount = fromCents(signedCents);

    let seriesCreateCount = 0;
    let seriesSkippedCount = 0;

    for (let m = 0; m < monthsCount; m++) {
      const { year, month } = addMonthsToKey(startMonth, m);
      const txDate = buildClampedDate(year, month, dueDay);
      const fp = `${acc.id}|${cat.id}|${normalizeName(desc)}|${txDate}|${signedCents}`;
      if (existingTxFingerprints.has(fp)) {
        seriesSkippedCount++;
        skippedRecurringTxsCount++;
        continue;
      }
      existingTxFingerprints.add(fp);
      seriesCreateCount++;
      const txStatus: TransactionStatus = txDate <= todayStr ? "confirmed" : "planned";
      stagedRecurringCreations.push({
        id: generatePrefixedId("tx"),
        account_id: acc.id,
        category_id: cat.id,
        description: desc,
        amount: signedAmount,
        date: txDate,
        status: txStatus,
        member,
      });
    }

    recurringSummary.push({
      description: desc,
      account_name: acc.name,
      category_name: cat.name,
      amount: signedAmount,
      months: monthsCount,
      start_month: startMonth,
      due_day: dueDay,
      to_create_count: seriesCreateCount,
      skipped_existing_count: seriesSkippedCount,
    });
  }

  if (stagedRecurringCreations.length > 120) {
    validationErrors.push({
      field: "recurring_items",
      message: `O setup gera ${stagedRecurringCreations.length} lançamentos recorrentes (limite: 120 por chamada).`,
    });
  }

  if (validationErrors.length > 0) {
    return {
      ok: false,
      dry_run: dryRun,
      committed: false,
      errors: validationErrors,
      message: "Nenhum dado foi gravado porque há erros de validação no setup.",
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      committed: false,
      accounts_to_create: accountsToCreate.map((a) => ({
        name: a.name,
        initial_balance: a.initial_balance,
      })),
      accounts_skipped_existing: accountsSkipped,
      categories_to_create: categoriesToCreate.map((c) => ({
        name: c.name,
        type: c.type,
      })),
      categories_skipped_existing: categoriesSkipped,
      recurring_series_to_create: recurringSummary,
      recurring_transactions_count: stagedRecurringCreations.length,
      recurring_transactions_skipped_existing: skippedRecurringTxsCount,
    };
  }

  const nowIso = new Date().toISOString();

  if (accountsToCreate.length > 0) {
    const { error } = await supabase.from("accounts").insert(
      accountsToCreate.map((a) => ({
        id: a.id,
        name: a.name,
        initial_balance: a.initial_balance,
        is_active: true,
        allowed_emails: [],
        created_at: nowIso,
        updated_at: nowIso,
        created_by_user: actor.actorLabel,
        user_id: actor.userId,
      })),
    );
    if (error) {
      if (error.code === "23505") {
        throw new DomainError("Uma das contas informadas já está cadastrada no Lumen.");
      }
      throw new Error(`Erro ao criar contas do setup: ${error.message}`);
    }
  }

  if (categoriesToCreate.length > 0) {
    const { error } = await supabase.from("categories").insert(
      categoriesToCreate.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        is_active: true,
        created_by_user: actor.actorLabel,
        user_id: actor.userId,
      })),
    );
    if (error) {
      if (error.code === "23505") {
        throw new DomainError("Uma das categorias informadas já existe ativa no Lumen.");
      }
      throw new Error(`Erro ao criar categorias do setup: ${error.message}`);
    }
  }

  let createdTxsCount = 0;
  if (stagedRecurringCreations.length > 0) {
    const res = await commitTransactionBatchRpc(supabase, actor, [], stagedRecurringCreations);
    createdTxsCount = res.created.length;
  }

  return {
    ok: true,
    dry_run: false,
    committed: true,
    created_accounts: accountsToCreate.map((a) => ({
      id: a.id,
      name: a.name,
      initial_balance: a.initial_balance,
    })),
    skipped_accounts: accountsSkipped,
    created_categories: categoriesToCreate.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
    })),
    skipped_categories: categoriesSkipped,
    created_transactions_count: createdTxsCount,
    skipped_recurring_transactions_count: skippedRecurringTxsCount,
    recurring_series_created: recurringSummary,
  };
}

export async function importTransactionsOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    filename: string;
    format: "rows" | "csv" | "ofx";
    rows?: Array<{
      row?: number;
      date: string;
      description: string;
      amount: number;
      category_id?: string;
      category_name?: string;
      account_id?: string;
      account_name?: string;
      member?: string;
    }>;
    raw_content?: string;
    default_account_id?: string;
    default_account_name?: string;
    default_member?: string;
    reconcile_planned?: boolean;
    skip_duplicates?: boolean;
    allow_create_missing?: boolean;
    dry_run?: boolean;
  },
) {
  requireEditPermission(actor, "importar extratos em lote");

  const cleanFilename = String(input.filename || "").replace(/\s+/g, " ").trim();
  if (!cleanFilename) {
    throw new DomainError("Informe um filename não vazio (ex.: 'extrato-nubank-2026-04.ofx').");
  }
  if (cleanFilename.length > 180) {
    throw new DomainError("filename excede o limite de 180 caracteres.");
  }

  const dryRun = input.dry_run !== false;
  const reconcilePlanned = input.reconcile_planned !== false;
  const skipDuplicates = input.skip_duplicates !== false;
  const allowCreateMissing = input.allow_create_missing === true;
  const defaultMember = normalizeMember(input.default_member || "Casal");
  const todayStr = getTodaySaoPaulo();

  const [state, rawAllAccounts, existingBatches] = await Promise.all([
    loadState(supabase, actor),
    fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]),
    fetchAllRows<BatchRow>(supabase, "batches", [{ column: "imported_at", ascending: false }]),
  ]);

  const duplicateActiveBatch = existingBatches.find(
    (b) => b.status === "active" && b.filename.toLowerCase() === cleanFilename.toLowerCase(),
  );
  if (duplicateActiveBatch) {
    // Only reveal batch_id if the batch is visible to this actor (no cross-user private batch oracle)
    const accessibleAccountIds = new Set(state.accounts.map((a) => a.id));
    const txByIdAcc = new Map<string, Set<string>>();
    const txByBatch = new Map<string, Set<string>>();
    for (const tx of state.accessibleTransactionsHistory) {
      let s = txByIdAcc.get(tx.id);
      if (!s) {
        s = new Set<string>();
        txByIdAcc.set(tx.id, s);
      }
      s.add(tx.account_id);
      if (tx.import_batch_id) {
        let bs = txByBatch.get(tx.import_batch_id);
        if (!bs) {
          bs = new Set<string>();
          txByBatch.set(tx.import_batch_id, bs);
        }
        bs.add(tx.id);
      }
    }
    const vis = evaluateBatchVisibility(
      duplicateActiveBatch,
      actor,
      accessibleAccountIds,
      txByIdAcc,
      txByBatch,
    );
    if (vis.visible) {
      throw new DomainError(
        `O arquivo "${cleanFilename}" já foi importado e está ativo (lote ${duplicateActiveBatch.id}). Reverta o lote anterior via rollback_import_batch ou use um filename diferente.`,
      );
    }
    throw new DomainError(
      `Já existe um lote ativo com o nome de arquivo "${cleanFilename}". Escolha um filename diferente.`,
    );
  }

  let defaultAccount: AccountRow | null = null;
  if (input.default_account_id || input.default_account_name) {
    defaultAccount = resolveAccount(state.accounts, {
      account_id: input.default_account_id,
      account_name: input.default_account_name,
    });
  }

  let parsedRows: ParsedImportRow[] = [];
  const rejectedRows: RejectedImportRow[] = [];
  let ofxMeta: OfxMeta | null = null;

  if (input.format === "rows") {
    const rawItems = input.rows || [];
    if (rawItems.length === 0) {
      throw new DomainError("Para format='rows', informe ao menos 1 item em 'rows'.");
    }
    if (rawItems.length > MAX_IMPORT_ROWS) {
      throw new DomainError(`Limite máximo de ${MAX_IMPORT_ROWS} linhas por importação.`);
    }
    for (let i = 0; i < rawItems.length; i++) {
      const r = rawItems[i];
      const rowNum = r.row ?? (i + 1);
      const date = parseFlexibleDate(r.date);
      if (!date) {
        rejectedRows.push({
          row: rowNum,
          field: "date",
          code: "INVALID_DATE",
          message: `Data inválida "${r.date}". Use AAAA-MM-DD ou DD/MM/AAAA.`,
        });
        continue;
      }
      const desc = String(r.description || "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!desc) {
        rejectedRows.push({
          row: rowNum,
          field: "description",
          code: "REQUIRED",
          message: "Descrição vazia.",
        });
        continue;
      }
      let amtCents = 0;
      try {
        amtCents = toCents(r.amount);
      } catch (e) {
        rejectedRows.push({
          row: rowNum,
          field: "amount",
          code: "INVALID_AMOUNT",
          message: e instanceof Error ? e.message : "Valor inválido.",
        });
        continue;
      }
      if (amtCents === 0) {
        rejectedRows.push({
          row: rowNum,
          field: "amount",
          code: "ZERO_AMOUNT",
          message: "Valor deve ser diferente de zero.",
        });
        continue;
      }
      parsedRows.push({
        row: rowNum,
        date,
        description: desc,
        amount: fromCents(amtCents),
        category_id: r.category_id,
        category_name: r.category_name?.replace(/\s+/g, " ").trim() || undefined,
        account_id: r.account_id,
        account_name: r.account_name?.replace(/\s+/g, " ").trim() || undefined,
        member: r.member?.trim() || undefined,
      });
    }
  } else if (input.format === "csv") {
    if (!input.raw_content || !input.raw_content.trim()) {
      throw new DomainError("Para format='csv', informe o texto em 'raw_content'.");
    }
    const res = parseCsvServer(input.raw_content);
    parsedRows = res.rows;
    rejectedRows.push(...res.parseErrors);
  } else if (input.format === "ofx") {
    if (!input.raw_content || !input.raw_content.trim()) {
      throw new DomainError("Para format='ofx', informe o texto do extrato em 'raw_content'.");
    }
    const res = parseOfxServer(input.raw_content);
    parsedRows = res.rows;
    rejectedRows.push(...res.parseErrors);
    ofxMeta = res.meta;
  } else {
    throw new DomainError("Formato inválido. Use 'rows', 'csv' ou 'ofx'.");
  }

  const initialParseErrorCount = rejectedRows.length;
  const activeAccounts = state.accounts.filter((a) => a.is_active);
  const activeCategories = state.categories.filter((c) => c.is_active);
  const hiddenActiveAccountNorms = new Set(
    rawAllAccounts
      .filter((a) => a.is_active && !canAccessAccount(actor, a))
      .map((a) => normalizeName(a.name)),
  );

  const stagedAccounts = new Map<string, { id: string; name: string }>();
  const stagedCategories = new Map<string, { id: string; name: string; type: CategoryType }>();

  const matchedPlannedIds = new Set<string>();
  const matchedDuplicateIds = new Set<string>();
  const batchId = `batch-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;

  const rpcUpdates: RpcUpdatePayload[] = [];
  const rpcCreations: RpcCreationPayload[] = [];
  const txIdsInBatch: string[] = [];

  const skippedDuplicates: Array<{
    row: number;
    date: string;
    description: string;
    amount: number;
    reason: string;
    existing_transaction_id?: string;
  }> = [];

  const previewItems: Array<{
    row: number;
    action: "create" | "reconcile_planned";
    date: string;
    description: string;
    amount: number;
    status: TransactionStatus;
    account_name: string;
    category_name: string;
    category_source: string;
    member: string;
    reconciled_transaction_id?: string;
  }> = [];

  const impactByAccount = new Map<
    string,
    { account_name: string; count: number; net_cents: number }
  >();

  for (const row of parsedRows) {
    if (skipDuplicates && row.is_intra_file_duplicate) {
      skippedDuplicates.push({
        row: row.row,
        date: row.date,
        description: row.description,
        amount: row.amount,
        reason: "intra_file_fitid",
      });
      continue;
    }

    let member: MemberName;
    try {
      member = normalizeMember(row.member || defaultMember);
    } catch (e) {
      rejectedRows.push({
        row: row.row,
        field: "member",
        code: "INVALID_MEMBER",
        message: e instanceof Error ? e.message : "Responsável inválido.",
      });
      continue;
    }

    let resolvedAccount: { id: string; name: string; isExisting: boolean } | null = null;
    if (row.account_id) {
      const found = activeAccounts.find((a) => a.id === row.account_id);
      if (!found) {
        rejectedRows.push({
          row: row.row,
          field: "account_id",
          code: "ACCOUNT_NOT_FOUND",
          message: `Conta "${row.account_id}" não encontrada, inativa ou sem permissão.`,
        });
        continue;
      }
      resolvedAccount = { id: found.id, name: found.name, isExisting: true };
    } else if (row.account_name) {
      const cleanAccName = row.account_name.replace(/\s+/g, " ").trim();
      const norm = normalizeName(cleanAccName);
      const found = activeAccounts.find((a) => normalizeName(a.name) === norm);
      if (found) {
        resolvedAccount = { id: found.id, name: found.name, isExisting: true };
      } else if (hiddenActiveAccountNorms.has(norm)) {
        // Avoid leaking whether a hidden private account exists
        if (allowCreateMissing) {
          rejectedRows.push({
            row: row.row,
            field: "account_name",
            code: "ACCOUNT_UNAVAILABLE",
            message: `Nome de conta "${cleanAccName}" indisponível. Escolha outro nome.`,
          });
        } else {
          rejectedRows.push({
            row: row.row,
            field: "account_name",
            code: "ACCOUNT_NOT_FOUND",
            message: `Conta "${cleanAccName}" não existe. Informe default_account_name ou allow_create_missing: true.`,
          });
        }
        continue;
      } else if (allowCreateMissing) {
        if (cleanAccName.length > 120) {
          rejectedRows.push({
            row: row.row,
            field: "account_name",
            code: "INVALID_ACCOUNT_NAME",
            message: `Nome de conta "${cleanAccName.slice(0, 40)}..." excede 120 caracteres.`,
          });
          continue;
        }
        let staged = stagedAccounts.get(norm);
        if (!staged) {
          staged = { id: generatePrefixedId("acc"), name: cleanAccName };
          stagedAccounts.set(norm, staged);
        }
        resolvedAccount = { id: staged.id, name: staged.name, isExisting: false };
      } else {
        rejectedRows.push({
          row: row.row,
          field: "account_name",
          code: "ACCOUNT_NOT_FOUND",
          message: `Conta "${cleanAccName}" não existe. Informe default_account_name ou allow_create_missing: true.`,
        });
        continue;
      }
    } else if (defaultAccount) {
      resolvedAccount = { id: defaultAccount.id, name: defaultAccount.name, isExisting: true };
    } else {
      rejectedRows.push({
        row: row.row,
        field: "account",
        code: "ACCOUNT_REQUIRED",
        message: "Conta não informada na linha nem em default_account_id/default_account_name.",
      });
      continue;
    }

    const expectedType: CategoryType = row.amount > 0 ? "income" : "expense";
    const cleanCatName = row.category_name ? row.category_name.replace(/\s+/g, " ").trim() : "";
    const hasExplicitCategory = Boolean(row.category_id || cleanCatName);

    let explicitCategory: CategoryRow | null = null;
    if (row.category_id) {
      const found = activeCategories.find((c) => c.id === row.category_id);
      if (!found) {
        rejectedRows.push({
          row: row.row,
          field: "category_id",
          code: "CATEGORY_NOT_FOUND",
          message: `Categoria "${row.category_id}" não encontrada ou inativa.`,
        });
        continue;
      }
      if (found.type !== expectedType) {
        rejectedRows.push({
          row: row.row,
          field: "category_id",
          code: "CATEGORY_TYPE_MISMATCH",
          message: `Categoria "${found.name}" (${found.type}) não combina com o sinal do valor (${row.amount}).`,
        });
        continue;
      }
      explicitCategory = found;
    } else if (cleanCatName) {
      const normCat = normalizeName(cleanCatName);
      const exactTyped = activeCategories.find(
        (c) => normalizeName(c.name) === normCat && c.type === expectedType,
      );
      if (exactTyped) {
        explicitCategory = exactTyped;
      } else {
        const wrongType = activeCategories.find((c) => normalizeName(c.name) === normCat);
        if (wrongType && !allowCreateMissing) {
          rejectedRows.push({
            row: row.row,
            field: "category_name",
            code: "CATEGORY_TYPE_MISMATCH",
            message: `Categoria "${wrongType.name}" existe apenas como ${wrongType.type}, incompatível com valor ${row.amount}.`,
          });
          continue;
        }
      }
    }

    const ignoreCatForMatch = input.format === "ofx" || !hasExplicitCategory;

    let matchedPlanned: TransactionRow | null = null;
    if (reconcilePlanned && resolvedAccount.isExisting) {
      if (ignoreCatForMatch || explicitCategory) {
        matchedPlanned = findPlannedMatchServer(
          { ...row, member },
          resolvedAccount.id,
          explicitCategory ? explicitCategory.id : null,
          state.activeTransactions,
          matchedPlannedIds,
          ignoreCatForMatch,
        );
      }
    }

    if (!matchedPlanned && skipDuplicates && resolvedAccount.isExisting) {
      if (ignoreCatForMatch || explicitCategory) {
        const dup = findDuplicateMatchServer(
          row,
          resolvedAccount.id,
          explicitCategory ? explicitCategory.id : null,
          todayStr,
          state.activeTransactions,
          matchedDuplicateIds,
          ignoreCatForMatch,
        );
        if (dup) {
          matchedDuplicateIds.add(dup.id);
          skippedDuplicates.push({
            row: row.row,
            date: row.date,
            description: row.description,
            amount: row.amount,
            reason: "existing_transaction_match",
            existing_transaction_id: dup.id,
          });
          continue;
        }
      }
    }

    const status: TransactionStatus = row.date <= todayStr ? "confirmed" : "planned";

    if (matchedPlanned) {
      matchedPlannedIds.add(matchedPlanned.id);
      const plannedCat = activeCategories.find((c) => c.id === matchedPlanned!.category_id);
      rpcUpdates.push({
        id: matchedPlanned.id,
        expected_version: matchedPlanned.version,
        status,
        amount: row.amount,
        date: row.date,
        description: row.description,
        import_batch_id: batchId,
      });
      txIdsInBatch.push(matchedPlanned.id);
      previewItems.push({
        row: row.row,
        action: "reconcile_planned",
        date: row.date,
        description: row.description,
        amount: row.amount,
        status,
        account_name: resolvedAccount.name,
        category_name: plannedCat?.name || "Sem Categoria",
        category_source: "planned",
        member: matchedPlanned.member,
        reconciled_transaction_id: matchedPlanned.id,
      });
    } else {
      let resolvedCat: { id: string; name: string; source: string } | null = null;
      if (explicitCategory) {
        resolvedCat = { id: explicitCategory.id, name: explicitCategory.name, source: "explicit" };
      } else if (cleanCatName) {
        if (allowCreateMissing) {
          if (cleanCatName.length > 120) {
            rejectedRows.push({
              row: row.row,
              field: "category_name",
              code: "INVALID_CATEGORY_NAME",
              message: `Categoria "${cleanCatName.slice(0, 40)}..." excede 120 caracteres.`,
            });
            continue;
          }
          const catKey = `${expectedType}::${normalizeName(cleanCatName)}`;
          let staged = stagedCategories.get(catKey);
          if (!staged) {
            staged = {
              id: generatePrefixedId("cat"),
              name: cleanCatName,
              type: expectedType,
            };
            stagedCategories.set(catKey, staged);
          }
          resolvedCat = { id: staged.id, name: staged.name, source: "will_create" };
        } else {
          rejectedRows.push({
            row: row.row,
            field: "category_name",
            code: "CATEGORY_NOT_FOUND",
            message: `Categoria "${cleanCatName}" (${expectedType}) não existe. Cadastre antes ou envie allow_create_missing: true.`,
          });
          continue;
        }
      } else {
        const suggestion = suggestCategoryForRow(
          row,
          activeCategories,
          state.activeTransactions,
          null,
        );
        if (suggestion.category) {
          resolvedCat = {
            id: suggestion.category.id,
            name: suggestion.category.name,
            source: suggestion.reason,
          };
        } else if (allowCreateMissing) {
          const catKey = `${expectedType}::${normalizeName(suggestion.fallbackName)}`;
          let staged = stagedCategories.get(catKey);
          if (!staged) {
            staged = {
              id: generatePrefixedId("cat"),
              name: suggestion.fallbackName,
              type: expectedType,
            };
            stagedCategories.set(catKey, staged);
          }
          resolvedCat = { id: staged.id, name: staged.name, source: "will_create_fallback" };
        } else {
          rejectedRows.push({
            row: row.row,
            field: "category",
            code: "CATEGORY_NOT_FOUND",
            message: `Nenhuma categoria ativa de ${expectedType} encontrada para sugerir. Cadastre categorias ou envie allow_create_missing: true.`,
          });
          continue;
        }
      }

      const newId = generatePrefixedId("tx");
      rpcCreations.push({
        id: newId,
        account_id: resolvedAccount.id,
        category_id: resolvedCat.id,
        description: row.description,
        amount: row.amount,
        date: row.date,
        status,
        member,
        import_batch_id: batchId,
      });
      txIdsInBatch.push(newId);
      previewItems.push({
        row: row.row,
        action: "create",
        date: row.date,
        description: row.description,
        amount: row.amount,
        status,
        account_name: resolvedAccount.name,
        category_name: resolvedCat.name,
        category_source: resolvedCat.source,
        member,
      });
    }

    const imp = impactByAccount.get(resolvedAccount.id) || {
      account_name: resolvedAccount.name,
      count: 0,
      net_cents: 0,
    };
    imp.count++;
    imp.net_cents += toCents(row.amount);
    impactByAccount.set(resolvedAccount.id, imp);
  }

  const impactSummary = Array.from(impactByAccount.values()).map((a) => ({
    account_name: a.account_name,
    count: a.count,
    net_impact: fromCents(a.net_cents),
  }));

  if (dryRun) {
    return {
      ok: rejectedRows.length === 0,
      dry_run: true,
      committed: false,
      filename: cleanFilename,
      format: input.format,
      ...(ofxMeta ? { ofx_meta: ofxMeta } : {}),
      total_parsed_rows: parsedRows.length + initialParseErrorCount,
      new_count: rpcCreations.length,
      reconciled_planned_count: rpcUpdates.length,
      skipped_duplicates_count: skippedDuplicates.length,
      rejected_count: rejectedRows.length,
      missing_accounts_to_create: Array.from(stagedAccounts.values()).map((a) => a.name),
      missing_categories_to_create: Array.from(stagedCategories.values()).map((c) => ({
        name: c.name,
        type: c.type,
      })),
      impact_by_account: impactSummary,
      rejected_rows: rejectedRows.slice(0, 50),
      skipped_duplicates: skippedDuplicates.slice(0, 20),
      preview: previewItems.slice(0, 30),
      preview_truncated: previewItems.length > 30,
    };
  }

  if (rpcCreations.length === 0 && rpcUpdates.length === 0) {
    return {
      ok: false,
      dry_run: false,
      committed: false,
      filename: cleanFilename,
      format: input.format,
      new_count: 0,
      reconciled_planned_count: 0,
      skipped_duplicates_count: skippedDuplicates.length,
      rejected_count: rejectedRows.length,
      rejected_rows: rejectedRows.slice(0, 50),
      message: "Nenhum lançamento válido restou para gravar (todas as linhas foram rejeitadas ou ignoradas como duplicadas).",
    };
  }

  const nowIso = new Date().toISOString();

  const createdAccountsList = Array.from(stagedAccounts.values());
  if (createdAccountsList.length > 0) {
    const { error } = await supabase.from("accounts").insert(
      createdAccountsList.map((a) => ({
        id: a.id,
        name: a.name,
        initial_balance: 0,
        is_active: true,
        allowed_emails: [],
        created_at: nowIso,
        updated_at: nowIso,
        created_by_user: actor.actorLabel,
        user_id: actor.userId,
      })),
    );
    if (error) {
      if (error.code === "23505") {
        throw new DomainError("Conflito ao criar conta ausente: nome de conta indisponível.");
      }
      throw new Error(`Erro ao criar contas da importação: ${error.message}`);
    }
  }

  const createdCategoriesList = Array.from(stagedCategories.values());
  if (createdCategoriesList.length > 0) {
    const { error } = await supabase.from("categories").insert(
      createdCategoriesList.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        is_active: true,
        created_by_user: actor.actorLabel,
        user_id: actor.userId,
      })),
    );
    if (error) {
      if (error.code === "23505") {
        throw new DomainError("Conflito ao criar categoria ausente: já existe categoria ativa com esse nome e tipo.");
      }
      throw new Error(`Erro ao criar categorias da importação: ${error.message}`);
    }
  }

  const { updated, created } = await commitTransactionBatchRpc(
    supabase,
    actor,
    rpcUpdates,
    rpcCreations,
  );

  const { error: batchErr } = await supabase.from("batches").insert({
    id: batchId,
    filename: cleanFilename,
    imported_at: nowIso,
    status: "active",
    transaction_ids: txIdsInBatch,
    created_by_user: actor.actorLabel,
    user_id: actor.userId,
  });

  if (batchErr) {
    console.error("[lumen-mcp] batches insert failed after tx commit:", batchErr.message);
    throw new Error(`Lançamentos gravados, mas falhou ao registrar o lote ${batchId}: ${batchErr.message}`);
  }

  return {
    ok: true,
    dry_run: false,
    committed: true,
    batch_id: batchId,
    filename: cleanFilename,
    format: input.format,
    ...(ofxMeta ? { ofx_meta: ofxMeta } : {}),
    created_count: created.length,
    reconciled_planned_count: updated.length,
    skipped_duplicates_count: skippedDuplicates.length,
    rejected_count: rejectedRows.length,
    rejected_rows: rejectedRows.slice(0, 50),
    created_accounts: createdAccountsList.map((a) => ({ id: a.id, name: a.name })),
    created_categories: createdCategoriesList.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
    })),
    impact_by_account: impactSummary,
  };
}

export async function listImportBatchesOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: {
    status?: "all" | "active" | "rolled_back";
    limit?: number;
  },
) {
  const statusFilter = input.status || "all";
  const cap = Math.max(1, Math.min(50, input.limit ?? 20));

  const [rawAccounts, rawBatches, rawTxs] = await Promise.all([
    fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]),
    fetchAllRows<BatchRow>(supabase, "batches", [
      { column: "imported_at", ascending: false },
      { column: "id" },
    ]),
    fetchAllRows<TransactionRow>(supabase, "transactions", [
      { column: "id" },
      { column: "version" },
    ]),
  ]);

  const accessibleAccountIds = new Set(
    rawAccounts.filter((a) => canAccessAccount(actor, a)).map((a) => a.id),
  );

  const accountsByTxId = new Map<string, Set<string>>();
  const txIdsByBatchId = new Map<string, Set<string>>();

  for (const tx of rawTxs) {
    let accSet = accountsByTxId.get(tx.id);
    if (!accSet) {
      accSet = new Set<string>();
      accountsByTxId.set(tx.id, accSet);
    }
    accSet.add(tx.account_id);

    if (tx.import_batch_id) {
      let bSet = txIdsByBatchId.get(tx.import_batch_id);
      if (!bSet) {
        bSet = new Set<string>();
        txIdsByBatchId.set(tx.import_batch_id, bSet);
      }
      bSet.add(tx.id);
    }
  }

  const visibleBatches: Array<{
    batch_id: string;
    filename: string;
    imported_at: string;
    status: string;
    transactions_count: number;
    created_by_user: string | null;
    can_rollback: boolean;
  }> = [];

  for (const b of rawBatches) {
    if (statusFilter !== "all" && b.status !== statusFilter) continue;

    const vis = evaluateBatchVisibility(
      b,
      actor,
      accessibleAccountIds,
      accountsByTxId,
      txIdsByBatchId,
    );
    if (!vis.visible) continue;

    visibleBatches.push({
      batch_id: b.id,
      filename: b.filename,
      imported_at: b.imported_at,
      status: b.status,
      transactions_count: vis.txCount,
      created_by_user: b.created_by_user,
      can_rollback: vis.canRollback,
    });
  }

  const sliced = visibleBatches.slice(0, cap);
  return {
    total_matched: visibleBatches.length,
    returned: sliced.length,
    has_more: visibleBatches.length > sliced.length,
    batches: sliced,
  };
}

export async function rollbackImportBatchOp(
  supabase: SupabaseClient,
  actor: ActorContext,
  input: { batch_id: string },
) {
  requireEditPermission(actor, "reverter lotes de importação");

  const batchId = String(input.batch_id || "").trim();
  if (!batchId) {
    throw new DomainError("Informe um batch_id válido.");
  }

  const { data: batch, error: batchErr } = await supabase
    .from("batches")
    .select("*")
    .eq("id", batchId)
    .maybeSingle();

  if (batchErr) {
    throw new Error(`Erro ao consultar lote ${batchId}: ${batchErr.message}`);
  }
  if (!batch) {
    throw new DomainError(`Lote "${batchId}" não encontrado ou sem permissão.`);
  }

  // Run fail-closed privacy guard BEFORE checking batch.status (eliminates status oracle)
  if (actor.role !== "admin") {
    const [rawAccounts, rawTxs] = await Promise.all([
      fetchAllRows<AccountRow>(supabase, "accounts", [{ column: "id" }]),
      fetchAllRows<TransactionRow>(supabase, "transactions", [
        { column: "id" },
        { column: "version" },
      ]),
    ]);
    const accessibleAccountIds = new Set(
      rawAccounts.filter((a) => canAccessAccount(actor, a)).map((a) => a.id),
    );
    const accountsByTxId = new Map<string, Set<string>>();
    const txIdsByBatchId = new Map<string, Set<string>>();
    for (const tx of rawTxs) {
      let s = accountsByTxId.get(tx.id);
      if (!s) {
        s = new Set<string>();
        accountsByTxId.set(tx.id, s);
      }
      s.add(tx.account_id);
      if (tx.import_batch_id === batchId) {
        let bs = txIdsByBatchId.get(batchId);
        if (!bs) {
          bs = new Set<string>();
          txIdsByBatchId.set(batchId, bs);
        }
        bs.add(tx.id);
      }
    }

    const vis = evaluateBatchVisibility(
      batch as BatchRow,
      actor,
      accessibleAccountIds,
      accountsByTxId,
      txIdsByBatchId,
    );
    if (!vis.visible) {
      throw new DomainError(`Lote "${batchId}" não encontrado ou sem permissão.`);
    }
  }

  if (batch.status === "rolled_back") {
    throw new DomainError(`O lote "${batchId}" já foi revertido anteriormente.`);
  }

  const { data, error } = await supabase.rpc("mcp_rollback_import_batch", {
    target_batch_id: batchId,
    p_actor_label: actor.actorLabel,
    p_user_id: actor.userId,
  });

  if (error) {
    rethrowRpcError(error, "mcp_rollback_import_batch");
  }

  return {
    ok: true,
    ...(data as Record<string, unknown>),
  };
}
