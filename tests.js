// QA Test Suite - executed in the browser context

// --- Micro Test Framework (async-aware, isolated per test) ---
const testCases = [];
let activeAssertions = null;

function test(name, fn) {
  testCases.push({ name, fn });
}

const expect = (actual) => {
  const assert = (passed, message) => {
    if (!activeAssertions) {
      throw new Error("expect() chamado fora de um caso de teste ativo.");
    }
    activeAssertions.push({ passed, message });
  };
  return {
    toBe(expected) {
      assert(actual === expected, `Esperava: "${expected}" (Recebido: "${actual}")`);
    },
    toBeCloseTo(expected, decimals = 2) {
      const tolerance = Math.pow(10, -decimals) / 2;
      const passed = typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;
      assert(passed, `Esperava ~${expected} (Recebido: ${actual})`);
    },
    toEqual(expected) {
      const actJson = JSON.stringify(actual);
      const expJson = JSON.stringify(expected);
      assert(actJson === expJson, `Esperava estrutura: ${expJson} (Recebida: ${actJson})`);
    },
    toBeGreaterThan(expected) {
      assert(actual > expected, `Esperava que ${actual} fosse maior que ${expected}`);
    },
    toThrow(expectedSubstring) {
      let threw = false;
      let errMsg = '';
      try {
        actual();
      } catch (e) {
        threw = true;
        errMsg = e && e.message ? e.message : String(e);
      }
      if (!threw) {
        assert(false, "Esperava que a função disparasse um erro, mas ela executou com sucesso.");
      } else if (expectedSubstring && !errMsg.includes(expectedSubstring)) {
        assert(false, `Erro disparado "${errMsg}" não contém "${expectedSubstring}".`);
      } else {
        assert(true, `Disparou erro esperado${expectedSubstring ? ` ("${expectedSubstring}")` : ''}`);
      }
    }
  };
};

// Complete Mock Storage class to isolate tests
class MockStorage {
  constructor() {
    this.db = {
      accounts: [],
      categories: [],
      transactions: [],
      batches: [],
      scenarios: [],
      scenario_items: [],
      budgets: [],
      settings: { couple_names: 'Paula & Alcides', user_roles: {} }
    };
    this.isUsingSupabase = false;
    this.supabase = null;
    this.currentUserEmail = null;
  }
  async init() {}
  async loadData() { return this.db; }
  async saveData(data) { this.db = data; }
  async deleteScenario(id) {
    this.db.scenarios = (this.db.scenarios || []).filter(s => s.id !== id);
    this.db.scenario_items = (this.db.scenario_items || []).filter(i => i.scenario_id !== id);
  }
  async deleteScenarioItem(id) {
    this.db.scenario_items = (this.db.scenario_items || []).filter(i => i.id !== id);
  }
  async deleteBudget(id) {
    this.db.budgets = (this.db.budgets || []).filter(b => b.id !== id);
  }
  isSupabaseConnected() { return false; }
  isOneDriveConnected() { return false; }
}

// --- Test Definitions ---

// 1. Motor Financeiro
test("FinancialEngine.getIntensity - Limites de Intensidade Visual e Normalização de Centavos", () => {
  expect(FinancialEngine.getIntensity(-100)).toBe('negative');
  expect(FinancialEngine.getIntensity(-1e-14)).toBe('critical'); // IEEE-754 zero drift must NOT be negative
  expect(FinancialEngine.getIntensity(0)).toBe('critical');
  expect(FinancialEngine.getIntensity(500)).toBe('critical');
  expect(FinancialEngine.getIntensity(1500)).toBe('critical');
  expect(FinancialEngine.getIntensity(2500)).toBe('warning');
  expect(FinancialEngine.getIntensity(4000)).toBe('warning');
  expect(FinancialEngine.getIntensity(6000)).toBe('comfortable');
  expect(FinancialEngine.getIntensity(10000)).toBe('comfortable');
  expect(FinancialEngine.getIntensity(15000)).toBe('very_comfortable');
});

test("FinancialEngine.formatDate & Centavos Precision - Sem desvio UTC-3 nem erro IEEE-754", () => {
  expect(FinancialEngine.formatDate('2026-07-10')).toBe('2026-07-10');
  expect(FinancialEngine.isValidISODate('2026-02-28')).toBe(true);
  expect(FinancialEngine.isValidISODate('2026-02-29')).toBe(false);
  expect(FinancialEngine.isValidISODate('2028-02-29')).toBe(true);

  const accounts = [new Account({ id: 'a1', name: 'Banco A', initial_balance: 100.10 })];
  const txs = [
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'P1', amount: -33.35, date: '2026-07-10', status: 'confirmed' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c1', description: 'P2', amount: -33.35, date: '2026-07-10', status: 'confirmed' }),
    new Transaction({ id: 't3', account_id: 'a1', category_id: 'c1', description: 'P3', amount: -33.40, date: '2026-07-10', status: 'confirmed' })
  ];
  const daily = FinancialEngine.calculateDailyBalances(accounts, txs, '2026-07-10', '2026-07-10');
  expect(daily['2026-07-10'].balance).toBe(0);
  expect(FinancialEngine.getIntensity(daily['2026-07-10'].balance)).toBe('critical');
});

test("FinancialEngine.calculateDailyBalances - Projeção e Filtragem Defensiva de Inativas", () => {
  const accounts = [
    new Account({ id: 'a1', name: 'Banco A', initial_balance: 1000, is_active: true }),
    new Account({ id: 'a2', name: 'Banco Inativo', initial_balance: 5000, is_active: false })
  ];
  const transactions = [
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Past income', amount: 500, date: '2026-07-01', status: 'confirmed' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Future expense', amount: -200, date: '2026-07-15', status: 'planned' }),
    new Transaction({ id: 't3', account_id: 'a1', category_id: 'c2', description: 'Deleted', amount: -999, date: '2026-07-15', status: 'confirmed', is_deleted: true }),
    new Transaction({ id: 't4', account_id: 'a2', category_id: 'c1', description: 'Inactive Acc Tx', amount: 3000, date: '2026-07-12', status: 'confirmed' })
  ];

  const balances = FinancialEngine.calculateDailyBalances(accounts, transactions, '2026-07-10', '2026-07-20');
  expect(balances['2026-07-10'].balance).toBe(1500);
  expect(balances['2026-07-15'].balance).toBe(1300);
  expect(balances['2026-07-15'].expense).toBe(200);
  expect(balances['2026-07-20'].balance).toBe(1300);
});

test("FinancialEngine.calculateFortnightlyBalances - Fluxo por quinzenas (incluindo pré-2026)", () => {
  const accounts = [new Account({ id: 'a1', name: 'Banco A', initial_balance: 2000 })];
  const transactions = [
    new Transaction({ id: 't0', account_id: 'a1', category_id: 'c1', description: 'Saldo 2025', amount: 500, date: '2025-03-10', status: 'confirmed' }),
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Adiantamento', amount: 1500, date: '2026-08-05', status: 'confirmed' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Aluguel', amount: -1000, date: '2026-08-10', status: 'confirmed' }),
    new Transaction({ id: 't3', account_id: 'a1', category_id: 'c1', description: 'Salario Restante', amount: 2500, date: '2026-08-20', status: 'planned' }),
    new Transaction({ id: 't4', account_id: 'a1', category_id: 'c3', description: 'Cartao Credito', amount: -800, date: '2026-08-25', status: 'planned' })
  ];

  // Verify 2025 works without hardcoded 2026-01-01 bug
  const fortnights2025 = FinancialEngine.calculateFortnightlyBalances(accounts, transactions, 2025);
  const mar2025Q1 = fortnights2025.find(f => f.periodKey === '2025-03-Q1');
  expect(mar2025Q1.endBalance).toBe(2500);

  const fortnights2026 = FinancialEngine.calculateFortnightlyBalances(accounts, transactions, 2026);
  expect(fortnights2026.length).toBe(24);

  const agoQ1 = fortnights2026.find(f => f.periodKey === '2026-08-Q1');
  expect(agoQ1.income).toBe(1500);
  expect(agoQ1.expense).toBe(1000);
  expect(agoQ1.net).toBe(500);
  expect(agoQ1.endBalance).toBe(3000); // 2000 + 500 (2025) + 500 (agoQ1)

  const agoQ2 = fortnights2026.find(f => f.periodKey === '2026-08-Q2');
  expect(agoQ2.income).toBe(2500);
  expect(agoQ2.expense).toBe(800);
  expect(agoQ2.net).toBe(1700);
  expect(agoQ2.endBalance).toBe(4700);
});

test("FinancialEngine.calculateKPIs - Margem de Decisão e Próxima Receita", () => {
  const accounts = [new Account({ id: 'a1', name: 'Conta', initial_balance: 1000 })];
  const transactions = [
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Super', amount: -300, date: '2026-07-15', status: 'planned' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Salario', amount: 2000, date: '2026-07-20', status: 'planned' })
  ];

  const today = '2026-07-13';
  const dailyBalances = FinancialEngine.calculateDailyBalances(accounts, transactions, today, '2026-08-15');
  const kpis = FinancialEngine.calculateKPIs(dailyBalances, transactions, today);

  expect(kpis.cashToday).toBe(1000);
  expect(kpis.lowestBalance).toBe(700);
  expect(kpis.lowestBalanceDate).toBe('2026-07-15');
  expect(kpis.decisionMargin).toBe(700);
  expect(kpis.daysToNextIncome).toBe(7);
});

// 2. Validação e Versionamento
test("Transaction - Edição gera nova versão, preserva import_batch_id e impede ramificação", () => {
  const txV1 = new Transaction({
    id: 'tx-test',
    version: 1,
    account_id: 'a1',
    category_id: 'c1',
    description: 'Gasolina',
    amount: -100,
    date: '2026-07-10',
    status: 'confirmed'
  });

  expect(txV1.validate()).toBe(true);

  const txV2 = txV1.createNewVersion({ amount: -120, import_batch_id: 'batch-1' });
  expect(txV2.version).toBe(2);
  expect(txV2.id).toBe('tx-test');
  expect(txV2.amount).toBe(-120);
  expect(txV2.date).toBe('2026-07-10');
  expect(txV2.is_active).toBe(true);
  expect(txV2.import_batch_id).toBe('batch-1');

  // Deleted version must have is_active = false automatically
  const txV3 = txV2.createNewVersion({ is_deleted: true });
  expect(txV3.is_deleted).toBe(true);
  expect(txV3.is_active).toBe(false);

  // Superseded version cannot branch
  txV1.replaced_by_version = 2;
  expect(() => txV1.createNewVersion({ amount: -50 })).toThrow('já substituída');
});

test("Transaction - Validações de campos de domínio (incluindo data impossível e Infinity)", () => {
  const badTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: '', amount: -10, date: '2026-07-10' });
  expect(() => badTx.validate()).toThrow();

  const badValTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: 0, date: '2026-07-10' });
  expect(() => badValTx.validate()).toThrow();

  const infTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: Infinity, date: '2026-07-10' });
  expect(() => infTx.validate()).toThrow();

  const badDateTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: -20, date: '10/07/2026' });
  expect(() => badDateTx.validate()).toThrow();

  const impossibleDateTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: -20, date: '2026-02-29' });
  expect(() => impossibleDateTx.validate()).toThrow();
});

// 3. Aplicação / Casos de Uso
test("LumenApp - Adicionar, Editar, Excluir e Restaurar repetidamente sem colisão de versão", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Corrente', initial_balance: 1000 });
  const cat = app.addCategory({ name: 'Mercado', type: 'expense' });

  // v1 (confirmed) -> editing or deleting without allowConfirmed must throw!
  const tx = app.addTransaction({
    account_id: acc.id,
    category_id: cat.id,
    description: 'Compras',
    amount: -150,
    date: '2026-07-12',
    status: 'confirmed'
  });
  expect(tx.version).toBe(1);
  expect(() => app.updateTransaction(tx.id, { amount: -160 })).toThrow('CONFIRMADO');
  expect(() => app.deleteTransaction(tx.id)).toThrow('CONFIRMADO');

  // v2 (edit with explicit allowConfirmed: true)
  const txV2 = app.updateTransaction(tx.id, { description: 'Supermercado', amount: -180 }, { allowConfirmed: true });
  expect(txV2.version).toBe(2);
  expect(app.getActiveTransactions().length).toBe(1);

  // v3 (delete #1 with allowConfirmed: true)
  app.deleteTransaction(tx.id, { allowConfirmed: true });
  expect(app.getActiveTransactions().length).toBe(0);

  // v4 (restore #1)
  const txV4 = app.restoreTransaction(tx.id);
  expect(txV4.version).toBe(4);
  expect(txV4.amount).toBe(-180);

  // v5 (edit again)
  const txV5 = app.updateTransaction(tx.id, { amount: -210 }, { allowConfirmed: true });
  expect(txV5.version).toBe(5);

  // v6 (delete #2)
  app.deleteTransaction(tx.id, { allowConfirmed: true });
  expect(app.getActiveTransactions().length).toBe(0);

  // v7 (restore #2 - must pick v6, NOT v3!)
  const txV7 = app.restoreTransaction(tx.id);
  expect(txV7.version).toBe(7);
  expect(txV7.amount).toBe(-210);
  expect(app.getTransactionHistory(tx.id).length).toBe(7);
});

test("LumenApp - RBAC bloqueia escrita de Leitor (viewer) e sinal incompatível com categoria", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta', initial_balance: 1000 });
  const catExpense = app.addCategory({ name: 'Lazer', type: 'expense' });

  // Positive amount on expense category must throw
  expect(() => app.addTransaction({
    account_id: acc.id,
    category_id: catExpense.id,
    description: 'Erro de sinal',
    amount: 100,
    date: '2026-07-12',
    status: 'confirmed'
  })).toThrow('Despesa');

  // Viewer cannot mutate
  app.userRole = 'viewer';
  expect(() => app.addAccount({ name: 'Outra', initial_balance: 0 })).toThrow('Permissão negada');
  expect(() => app.addTransaction({
    account_id: acc.id,
    category_id: catExpense.id,
    description: 'Bloqueado',
    amount: -50,
    date: '2026-07-12',
    status: 'confirmed'
  })).toThrow('Permissão negada');
});

// 4. Importação e Reversão
test("CsvParser - RFC-4180 (apóstrofos), formatos numéricos (PT-BR/US) e datas inválidas", () => {
  const csvText = `\uFEFFData;Descrição;Valor;Categoria;Conta\n` +
                  `10/07/2026;McDonald's Centro;R$ -1.250,50;Alimentação;Itaú\n` +
                  `5/7/2026;Aluguel;-1.500;Moradia;Itaú\n` +
                  `2026-07-12;Salário;"1,500.20";Salário;Carteira\n` +
                  `31/02/2026;Data Impossível;-100;Outros;Itaú\n` +
                  `15/07/2026;Infinito;Infinity;Outros;Itaú`;

  const parsed = CsvParser.parse(csvText);
  expect(parsed.transactions.length).toBe(3);
  expect(parsed.errors.length).toBe(2); // 31/02/2026 and Infinity rejected

  expect(parsed.transactions[0].description).toBe("McDonald's Centro");
  expect(parsed.transactions[0].amount).toBe(-1250.5);
  expect(parsed.transactions[0].date).toBe("2026-07-10");

  expect(parsed.transactions[1].date).toBe("2026-07-05");
  expect(parsed.transactions[1].amount).toBe(-1500);

  expect(parsed.transactions[2].amount).toBe(1500.2);
});

test("LumenApp - Lote de Importação CSV e Rollback Local", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const csvText = `Data,Descrição,Valor,Categoria,Conta\n` +
                  `2026-07-10,Jantar Fino,-300.00,Lazer,Itaú\n` +
                  `2026-07-11,Gasolina,-150.00,Transporte,Itaú`;

  const today = '2026-07-13';

  const res = await app.importTransactions(csvText, "fatura.csv", today);
  expect(res.success).toBe(true);
  expect(res.count).toBe(2);
  expect(app.transactions.length).toBe(2);
  expect(app.batches.length).toBe(1);
  expect(app.batches[0].status).toBe('active');

  expect(app.accounts.length).toBe(1);
  expect(app.accounts[0].name).toBe("Itaú");
  expect(app.categories.length).toBe(2);

  await app.rollbackImportBatch(res.batchId);
  expect(app.batches[0].status).toBe('rolled_back');
  expect(app.getActiveTransactions().length).toBe(0);
  expect(app.transactions.length).toBe(4); // 2 originals (v1) + 2 soft-deleted rollbacks (v2)
});

test("Transaction - Propriedade de Responsável Dinâmico (normaliza Paula/Alcides/Casal e aceita novos membros)", () => {
  const tx = new Transaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Gasolina',
    amount: -100,
    date: '2026-07-10',
    member: 'paula'
  });
  expect(tx.member).toBe('Paula');
  expect(tx.validate()).toBe(true);

  const customMemberTx = new Transaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Mesada',
    amount: -100,
    date: '2026-07-10',
    member: 'Lucas'
  });
  expect(customMemberTx.member).toBe('Lucas');
  expect(customMemberTx.validate()).toBe(true);

  const tooLongMemberTx = new Transaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Erro',
    amount: -100,
    date: '2026-07-10',
    member: 'A'.repeat(45)
  });
  expect(() => tooLongMemberTx.validate()).toThrow('40 caracteres');
});

test("CsvParser - Importação com coluna de Responsável", () => {
  const csvText = `Data;Descrição;Valor;Categoria;Conta;Responsável\n` +
                  `10/07/2026;Supermercado;R$ -1.250,50;Alimentação;Itaú;Paula\n` +
                  `11/07/2026;Gasolina;-150;Transporte;Itaú;Alcides\n` +
                  `12/07/2026;Aluguel;-2000;Moradia;Itaú;`;

  const parsed = CsvParser.parse(csvText);
  expect(parsed.errors.length).toBe(0);
  expect(parsed.transactions.length).toBe(3);
  expect(parsed.transactions[0].member).toBe('Paula');
  expect(parsed.transactions[1].member).toBe('Alcides');
  expect(parsed.transactions[2].member).toBe('Casal');
});

test("LumenApp - getPendingPlannedTransactions & reconcileTransaction", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();
  const acc = app.addAccount({ name: 'Banco A', initial_balance: 1000 });
  const cat = app.addCategory({ name: 'Luz', type: 'expense' });

  const t1 = app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Luz planejada', amount: -200, date: '2026-07-10', status: 'planned' });
  app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Luz futura', amount: -200, date: '2026-07-20', status: 'planned' });
  app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Luz paga', amount: -180, date: '2026-07-09', status: 'confirmed' });

  const pending = app.getPendingPlannedTransactions('2026-07-13');
  expect(pending.length).toBe(1);
  expect(pending[0].id).toBe(t1.id);

  const reconciled = app.reconcileTransaction(t1.id, { amount: -215.50, date: '2026-07-11', status: 'confirmed' });
  expect(reconciled.version).toBe(2);
  expect(reconciled.status).toBe('confirmed');
  expect(reconciled.amount).toBe(-215.50);
  expect(reconciled.date).toBe('2026-07-11');

  const original = app.transactions.find(t => t.id === t1.id && t.version === 1);
  expect(original.is_active).toBe(false);
  expect(app.getPendingPlannedTransactions('2026-07-13').length).toBe(0);
});

test("LumenApp - findMatchingPlannedTransaction & CSV reconciliation + Append-Only Rollback", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();
  const acc = app.addAccount({ name: 'Itaú', initial_balance: 1000 });
  const cat = app.addCategory({ name: 'Alimentação', type: 'expense' });

  const planned = app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Supermercado Mensal', amount: -500, date: '2026-07-12', status: 'planned' });
  await app.save();

  const csvRowMatch = {
    row: 2,
    date: '2026-07-13',
    description: 'Mercado Pão de Açúcar',
    amount: -510.50,
    categoryName: 'Alimentação',
    accountName: 'Itaú'
  };

  const match = app.findMatchingPlannedTransaction(csvRowMatch);
  expect(match !== undefined).toBe(true);
  expect(match.id).toBe(planned.id);

  const csvText = `Data;Descrição;Valor;Categoria;Conta\n13/07/2026;Mercado Pão de Açúcar;-510,50;Alimentação;Itaú`;
  const reconciliations = { 2: planned.id };

  const res = await app.importTransactions(csvText, "fatura.csv", "2026-07-13", reconciliations);
  expect(res.success).toBe(true);

  const activeTx = app.getActiveTransaction(planned.id);
  expect(activeTx.version).toBe(2);
  expect(activeTx.status).toBe('confirmed');
  expect(activeTx.amount).toBe(-510.5);
  expect(activeTx.import_batch_id).toBe(res.batchId);
  expect(app.getActiveTransactions().length).toBe(1);

  // Roll back the batch -> appends v3 restoring planned state (no v1 reactivation collision!)
  await app.rollbackImportBatch(res.batchId);
  const rolledBackActive = app.getActiveTransaction(planned.id);
  expect(rolledBackActive.version).toBe(3);
  expect(rolledBackActive.status).toBe('planned');
  expect(rolledBackActive.amount).toBe(-500);

  // Subsequent edit after rollback creates v4 cleanly without colliding with v2
  const editedAfterRollback = app.updateTransaction(planned.id, { amount: -520 });
  expect(editedAfterRollback.version).toBe(4);
});

test("LumenApp - findMatchingPlannedTransaction Guardrails (Strict Month & Fuzzy description)", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: "Itaú", initial_balance: 1000 });
  const cat = app.addCategory({ name: "Alimentação", type: "expense" });

  const planAug = app.addTransaction({
    account_id: acc.id,
    category_id: cat.id,
    amount: -100,
    date: "2026-08-10",
    description: "Supermercado Pão de Açúcar",
    status: "planned"
  });

  const csvRowJuly = {
    accountName: "Itaú",
    categoryName: "Alimentação",
    amount: -100,
    date: "2026-07-10",
    description: "Supermercado Pão de Açúcar"
  };

  expect(app.findMatchingPlannedTransaction(csvRowJuly)).toBe(undefined);

  const csvRowAugust = {
    accountName: "Itaú",
    categoryName: "Alimentação",
    amount: -100,
    date: "2026-08-09",
    description: "Supermercado Pão de Açúcar"
  };

  const matchAugust = app.findMatchingPlannedTransaction(csvRowAugust);
  expect(matchAugust !== undefined).toBe(true);
  expect(matchAugust.id).toBe(planAug.id);

  // Fuzzy description matching
  app.updateTransaction(planAug.id, { amount: -300 });
  const matchFuzzy = app.findMatchingPlannedTransaction(csvRowAugust);
  expect(matchFuzzy !== undefined).toBe(true);
  expect(matchFuzzy.id).toBe(planAug.id);

  // Batch deduplication
  expect(app.findMatchingPlannedTransaction(csvRowAugust, [planAug.id])).toBe(undefined);
});

// 6. Feature Cenários (Isolamento, Ponte 1 sem dupla contagem, Ponte 2)
test("Cenários - Criação, Custo Líquido e Isolamento de Caixa", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const sc = await app.addScenario({ name: "Reforma Apartamento", description: "Projeto hipotético sala" });
  expect(sc.name).toBe("Reforma Apartamento");

  await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 5000, description: 'Piso', date: '2026-10-01' });
  await app.addScenarioItem({ scenario_id: sc.id, type: 'income', amount: 2000, description: 'Venda móvel antigo', date: '2026-10-05' });

  const totals = app.calculateScenarioTotal(sc.id);
  expect(totals.netTotal).toBe(-3000);
  expect(totals.incomeTotal).toBe(2000);
  expect(totals.expenseTotal).toBe(5000);
  expect(app.transactions.length).toBe(0);
});

test("Cenários - Ponte 1 e Ponte 2: Sem Dupla Contagem Após Promoção", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Principal', initial_balance: 10000 });
  const cat = app.addCategory({ name: 'Festas', type: 'expense' });
  const catIncome = app.addCategory({ name: 'Salário', type: 'income' });
  app.addTransaction({ account_id: acc.id, category_id: catIncome.id, description: 'Salário', amount: 5000, date: '2026-07-01', status: 'confirmed' });
  await app.save();

  const sc = await app.addScenario({ name: "Cenário Festas" });
  const item1 = await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 2000, description: 'Decoração', date: '2029-11-18', account_id: acc.id, category_id: cat.id });
  await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 3000, description: 'Ceia', date: '2029-12-24', account_id: acc.id, category_id: cat.id });

  // Before promotion: realBalance = 15000, hypothetical = 13000 then 10000
  const juxBefore = app.calculateScenarioJuxtaposition(sc.id);
  expect(juxBefore.timeline[0].realBalance).toBe(15000);
  expect(juxBefore.timeline[0].hypotheticalBalance).toBe(13000);
  expect(juxBefore.timeline[1].realBalance).toBe(15000);
  expect(juxBefore.timeline[1].hypotheticalBalance).toBe(10000);

  // Promote item1 (-2000)
  const result = await app.promoteScenarioItem(item1.id);
  expect(result.transaction.status).toBe('planned');
  expect(result.transaction.amount).toBe(-2000);
  expect(item1.status).toBe('materialized');
  expect(item1.valor_orcado).toBe(2000);
  expect(item1.data_orcada).toBe('2029-11-18');

  // After promotion: realBalance already reflects -2000 (13000); hypothetical must NOT double-count!
  const juxAfter = app.calculateScenarioJuxtaposition(sc.id);
  expect(juxAfter.timeline[0].realBalance).toBe(13000);
  expect(juxAfter.timeline[0].hypotheticalBalance).toBe(13000);
  expect(juxAfter.timeline[1].realBalance).toBe(13000);
  expect(juxAfter.timeline[1].hypotheticalBalance).toBe(10000);
  expect(juxAfter.hypotheticalBalance).toBe(10000);
});

// 7. Fase 2: Faturas & Recorrentes, Parcelamento Nx e Conciliação de Saldo
test("Recorrentes - getRecurringSeries separa cartões de mesmo nome entre membros diferentes", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Corrente', initial_balance: 5000 });
  const catCard = app.addCategory({ name: 'Cartão de Crédito', type: 'expense' });

  app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Nubank', amount: -1200, date: '2026-08-01', status: 'planned', member: 'Casal' });
  app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Nubank', amount: -1100, date: '2026-09-01', status: 'planned', member: 'Casal' });
  app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Nubank', amount: -500, date: '2026-08-25', status: 'planned', member: 'Alcides' });
  await app.save();

  const series = app.getRecurringSeries();
  expect(series.length).toBe(2);

  const casalCard = series.find(s => s.member === 'Casal');
  const alcidesCard = series.find(s => s.member === 'Alcides');
  expect(casalCard.count).toBe(2);
  expect(casalCard.typicalDay).toBe(1);
  expect(alcidesCard.count).toBe(1);
  expect(alcidesCard.typicalDay).toBe(25);
});

test("Recorrentes - applyRecurringBatchUpdates trava meses confirmados e salva lote atomicamente", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Corrente', initial_balance: 5000 });
  const catCard = app.addCategory({ name: 'Cartão de Crédito', type: 'expense' });

  const txConfirmed = app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Santander', amount: -800, date: '2026-07-05', status: 'confirmed', member: 'Paula' });
  const txPlanned = app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Santander', amount: -600, date: '2026-08-05', status: 'planned', member: 'Paula' });
  await app.save();

  // Attempt to edit confirmed tx without allowConfirmed must throw
  let threwOnLocked = false;
  try {
    await app.applyRecurringBatchUpdates([{ txId: txConfirmed.id, amount: -900, allowConfirmed: false }], []);
  } catch (e) {
    threwOnLocked = e.message.includes('travada');
  }
  expect(threwOnLocked).toBe(true);

  // Batch edit planned + create new month in 1 single save
  const res = await app.applyRecurringBatchUpdates(
    [{ txId: txPlanned.id, amount: -750, date: '2026-08-05', allowConfirmed: false }],
    [{ account_id: acc.id, category_id: catCard.id, description: 'Santander', amount: -750, date: '2026-09-05', status: 'planned', member: 'Paula' }]
  );
  expect(res.updatedCount).toBe(1);
  expect(res.createdCount).toBe(1);
  expect(app.getActiveTransaction(txPlanned.id).amount).toBe(-750);
  expect(app.getActiveTransactions().length).toBe(3);
});

test("Parcelamento Nx - Centavos exatos (100/3), soma em existentes, criação de novos e clamp Fevereiro", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Corrente', initial_balance: 5000 });
  const catCard = app.addCategory({ name: 'Cartão de Crédito', type: 'expense' });

  // Only January 2027 exists; Feb and Mar 2027 do NOT exist yet
  const janTx = app.addTransaction({ account_id: acc.id, category_id: catCard.id, description: 'Itaú', amount: -200, date: '2027-01-31', status: 'planned', member: 'Paula' });
  await app.save();

  const seriesKey = app.getRecurringSeriesKey(janTx);

  // Split R$ 100.00 total in 3x starting 2027-01 (day 31 -> 33.34 in Jan, 33.33 in Feb-28, 33.33 in Mar-31)
  const res = await app.applyInstallmentPlan({
    seriesKey,
    inputMode: 'total',
    amount: 100,
    installments: 3,
    startMonth: '2027-01',
    dueDay: 31
  });

  expect(res.updatedCount).toBe(1);
  expect(res.createdCount).toBe(2);
  expect(res.totalAdded).toBe(100);

  const active = app.getActiveTransactions().sort((a, b) => a.date.localeCompare(b.date));
  expect(active.length).toBe(3);
  expect(active[0].date).toBe('2027-01-31');
  expect(active[0].amount).toBe(-233.34); // -200 + (-33.34)
  expect(active[1].date).toBe('2027-02-28'); // Clamped from 31 to Feb 28!
  expect(active[1].amount).toBe(-33.33);
  expect(active[2].date).toBe('2027-03-31');
  expect(active[2].amount).toBe(-33.33);
});

test("Conciliação de Saldo - Compara apenas Confirmados até a data e cria Ajuste de Conciliação", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: 'Conta Corrente', initial_balance: 1000 });
  const cat = app.addCategory({ name: 'Mercado', type: 'expense' });

  app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Compra Confirmada', amount: -200, date: '2026-07-10', status: 'confirmed' });
  app.addTransaction({ account_id: acc.id, category_id: cat.id, description: 'Conta Vencida Não Paga', amount: -150, date: '2026-07-11', status: 'planned' });
  await app.save();

  // Confirmed balance on 2026-07-12 must be 1000 - 200 = 800 (ignoring planned -150), with overduePlannedCount = 1
  const snap = app.getAccountReconciliationSnapshot(acc.id, '2026-07-12');
  expect(snap.confirmedBalance).toBe(800);
  expect(snap.overduePlannedCount).toBe(1);
  expect(snap.overduePlannedTotal).toBe(-150);

  // Real bank balance is 745.50 -> must post -54.50 Adjustment
  const adjRes = await app.reconcileAccountBalance({
    accountId: acc.id,
    targetDate: '2026-07-12',
    realBalance: 745.50,
    note: 'Extrato Itaú'
  });

  expect(adjRes.adjusted).toBe(true);
  expect(adjRes.diff).toBe(-54.5);
  expect(adjRes.transaction.status).toBe('confirmed');
  expect(adjRes.transaction.description).toBe('Ajuste de Conciliação — Extrato Itaú');

  // Re-checking snapshot on 2026-07-12 must now match 745.50 exactly!
  const snapAfter = app.getAccountReconciliationSnapshot(acc.id, '2026-07-12');
  expect(snapAfter.confirmedBalance).toBe(745.5);
});

// 8. Coerência Multi-Usuário, Paridade Web x MCP e Criptografia
test("Storage.sha256Hex - Vetor oficial FIPS 180-4 para chave MCP", async () => {
  const hash = await Storage.sha256Hex("abc");
  expect(hash).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("LumenApp - Paridade de RBAC, Edição de Conta/Categoria e Proteção de Cenário Arquivado/Materializado", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  // RBAC parity with Postgres private.current_user_role()
  expect(app.getUserRole('alcides@lumen.com.br')).toBe('admin');
  expect(app.getUserRole('paula@lumen.com.br')).toBe('editor');
  expect(app.getUserRole('paula@example.com')).toBe('viewer');
  expect(app.getUserRole('convidado@lumen.com.br')).toBe('viewer');

  // Edit account & category with normalized duplicate checks
  const acc1 = app.addAccount({ name: 'Itaú', initial_balance: 500 });
  const acc2 = app.addAccount({ name: 'Nubank', initial_balance: 100 });
  app.updateAccount(acc1.id, { name: 'Itaú Principal', initial_balance: 750.5 });
  expect(acc1.name).toBe('Itaú Principal');
  expect(acc1.initial_balance).toBe(750.5);
  expect(() => app.updateAccount(acc2.id, { name: 'itau principal' })).toThrow('Já existe');

  const cat1 = app.addCategory({ name: 'Mercado', type: 'expense' });
  app.updateCategory(cat1.id, { name: 'Supermercado' });
  expect(cat1.name).toBe('Supermercado');

  // Scenario archived & materialized guards
  const sc = await app.addScenario({ name: 'Viagem' });
  const it = await app.addScenarioItem({
    scenario_id: sc.id,
    type: 'expense',
    amount: 1200,
    description: 'Passagem',
    date: '2029-05-10',
    account_id: acc1.id,
    category_id: cat1.id
  });
  await app.promoteScenarioItem(it.id);

  // Materialized item cannot be deleted
  let threwMatDelete = false;
  try {
    await app.deleteScenarioItem(it.id);
  } catch (e) {
    threwMatDelete = e.message.includes('promovidos');
  }
  expect(threwMatDelete).toBe(true);

  // Archived scenario blocks item edits
  const itDraft = await app.addScenarioItem({
    scenario_id: sc.id,
    type: 'expense',
    amount: 500,
    description: 'Hotel',
    date: '2029-05-11'
  });
  await app.archiveScenario(sc.id);
  let threwArchEdit = false;
  try {
    await app.updateScenarioItem(itDraft.id, { amount: 600 });
  } catch (e) {
    threwArchEdit = e.message.includes('arquivado');
  }
  expect(threwArchEdit).toBe(true);

  // FinancialEngine.calculateKPIs filters inactive accounts for daysToNextIncome
  const activeAcc = new Account({ id: 'a-act', name: 'Ativa', initial_balance: 100, is_active: true });
  const inactiveAcc = new Account({ id: 'a-inact', name: 'Inativa', initial_balance: 100, is_active: false });
  const txsKpi = [
    new Transaction({ id: 'tx-inact-inc', account_id: 'a-inact', category_id: 'c-inc', description: 'Ghost', amount: 1000, date: '2026-07-15', status: 'planned' }),
    new Transaction({ id: 'tx-act-inc', account_id: 'a-act', category_id: 'c-inc', description: 'Real', amount: 1000, date: '2026-07-20', status: 'planned' })
  ];
  const daily = FinancialEngine.calculateDailyBalances([activeAcc, inactiveAcc], txsKpi, '2026-07-10', '2026-08-10');
  const kpis = FinancialEngine.calculateKPIs(daily, txsKpi, '2026-07-10', [activeAcc, inactiveAcc]);
  expect(kpis.daysToNextIncome).toBe(10); // Ignores inactive account's 2026-07-15 income!
});

// 9. Bloco 1: Transferências Nativas entre Contas, Privacidade & Backup/Exportação
test("Bloco 1 - Transferência altera saldos individuais sem distorcer receitas, despesas ou saldo consolidado", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const checking = app.addAccount({ name: "Conta Corrente", initial_balance: 3000 });
  const savings = app.addAccount({ name: "Reserva", initial_balance: 1000 });
  const catSalary = app.addCategory({ name: "Salário", type: "income" });
  const catFood = app.addCategory({ name: "Mercado", type: "expense" });

  app.addTransaction({ account_id: checking.id, category_id: catSalary.id, description: "Salário", amount: 5000, date: "2026-07-01", status: "confirmed" });
  app.addTransaction({ account_id: checking.id, category_id: catFood.id, description: "Mercado", amount: -800, date: "2026-07-05", status: "confirmed" });

  // Create linked transfer R$ 1500 from Conta Corrente -> Reserva
  const trf = app.addTransfer({
    source_account_id: checking.id,
    destination_account_id: savings.id,
    amount: 1500,
    date: "2026-07-10",
    status: "confirmed",
    description: "Aporte Reserva"
  });
  await app.save();

  expect(Boolean(trf.transfer_group_id)).toBe(true);
  expect(trf.outgoing.amount).toBe(-1500);
  expect(trf.incoming.amount).toBe(1500);
  expect(trf.outgoing.transfer_group_id).toBe(trf.incoming.transfer_group_id);

  // Daily balances across ALL accounts: consolidated stays 3000+1000+5000-800 = 8200, income/expense on 2026-07-10 stay 0!
  const dailyAll = FinancialEngine.calculateDailyBalances(app.accounts, app.getActiveTransactions(), "2026-07-01", "2026-07-15");
  expect(dailyAll["2026-07-10"].income).toBe(0);
  expect(dailyAll["2026-07-10"].expense).toBe(0);
  expect(dailyAll["2026-07-10"].balance).toBe(8200);

  // Individual account balances reflect the transfer accurately
  const dailyChecking = FinancialEngine.calculateDailyBalances([checking], app.getActiveTransactions(), "2026-07-01", "2026-07-15");
  const dailySavings = FinancialEngine.calculateDailyBalances([savings], app.getActiveTransactions(), "2026-07-01", "2026-07-15");
  expect(dailyChecking["2026-07-10"].balance).toBe(5700); // 3000 + 5000 - 800 - 1500
  expect(dailySavings["2026-07-10"].balance).toBe(2500);  // 1000 + 1500

  // Transfers never pollute recurring series or daysToNextIncome
  expect(app.getRecurringSeries().some(s => s.description === "Aporte Reserva")).toBe(false);

  const futureTrf = app.addTransfer({
    source_account_id: checking.id,
    destination_account_id: savings.id,
    amount: 400,
    date: "2026-07-14",
    status: "planned"
  });
  const kpis = FinancialEngine.calculateKPIs(
    FinancialEngine.calculateDailyBalances(app.accounts, app.getActiveTransactions(), "2026-07-10", "2026-08-10"),
    app.getActiveTransactions(),
    "2026-07-10",
    app.accounts
  );
  expect(kpis.daysToNextIncome).toBe(null); // Future transfer is NOT counted as next income!
  expect(Boolean(futureTrf.transfer_group_id)).toBe(true);
});

test("Bloco 1 - Transferência sincroniza edição, trava confirmados, exclusão e restauração nas duas contas", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const a1 = app.addAccount({ name: "Banco A", initial_balance: 2000 });
  const a2 = app.addAccount({ name: "Banco B", initial_balance: 500 });

  const trf = app.addTransfer({
    source_account_id: a1.id,
    destination_account_id: a2.id,
    amount: 300,
    date: "2026-07-12",
    status: "confirmed"
  });
  await app.save();

  // Editing confirmed transfer without allowConfirmed must throw
  let threwLocked = false;
  try {
    app.updateTransaction(trf.outgoing.id, { amount: 450 });
  } catch (e) {
    threwLocked = e.message.includes("CONFIRMADA");
  }
  expect(threwLocked).toBe(true);

  // Editing with allowConfirmed updates BOTH legs atomically
  app.updateTransfer(trf.transfer_group_id, { amount: 450, description: "Reserva Ajustada" }, { allowConfirmed: true });
  await app.save();
  expect(app.getActiveTransaction(trf.outgoing.id).amount).toBe(-450);
  expect(app.getActiveTransaction(trf.incoming.id).amount).toBe(450);
  expect(app.getActiveTransaction(trf.incoming.id).description).toBe("Reserva Ajustada");

  // Deleting one leg moves BOTH legs to trash
  app.deleteTransaction(trf.outgoing.id, { allowConfirmed: true });
  await app.save();
  expect(app.getActiveTransactions().length).toBe(0);

  // Restoring one leg restores BOTH legs cleanly
  app.restoreTransaction(trf.outgoing.id);
  await app.save();
  expect(app.getActiveTransactions().length).toBe(2);
  expect(app.getActiveTransaction(trf.outgoing.id).amount).toBe(-450);
  expect(app.getActiveTransaction(trf.incoming.id).amount).toBe(450);

  // Reconciling a planned transfer from TasksPage syncs BOTH legs to confirmed
  const plannedTrf = app.addTransfer({
    source_account_id: a1.id,
    destination_account_id: a2.id,
    amount: 200,
    date: "2026-07-01",
    status: "planned"
  });
  await app.save();
  expect(app.getPendingTasksDisplayCount("2026-07-10")).toBe(1);
  app.reconcileTransaction(plannedTrf.outgoing.id, { amount: 220, date: "2026-07-02", status: "confirmed" });
  await app.save();
  expect(app.getActiveTransaction(plannedTrf.outgoing.id).status).toBe("confirmed");
  expect(app.getActiveTransaction(plannedTrf.incoming.id).status).toBe("confirmed");
  expect(app.getActiveTransaction(plannedTrf.outgoing.id).amount).toBe(-220);
  expect(app.getActiveTransaction(plannedTrf.incoming.id).amount).toBe(220);
});

test("Bloco 1 - Transferência respeita guarda fail-closed quando uma das contas é privada", async () => {
  const storage = new MockStorage();
  const appAdmin = new LumenApp(storage);
  await appAdmin.init();
  appAdmin.currentUserEmail = "alcides@lumen.com.br";
  appAdmin.userRole = "admin";

  const shared = appAdmin.addAccount({ name: "Compartilhada", initial_balance: 2000, allowed_emails: [] });
  const priv = appAdmin.addAccount({ name: "Privada Alcides", initial_balance: 500, allowed_emails: ["alcides@lumen.com.br"] });
  const trf = appAdmin.addTransfer({
    source_account_id: shared.id,
    destination_account_id: priv.id,
    amount: 250,
    date: "2026-07-15",
    status: "planned"
  });
  await appAdmin.save();

  // Paula (editor) only sees the shared account leg, so pair.isComplete must be false and edits/deletes must fail-closed
  storage.currentUserEmail = "paula@lumen.com.br";
  const appPaula = new LumenApp(storage);
  await appPaula.init();
  appPaula.currentUserEmail = "paula@lumen.com.br";
  appPaula.userRole = "editor";
  appPaula.filterVisibleData();

  const pairForPaula = appPaula.getTransferPair(trf.transfer_group_id);
  expect(pairForPaula.hasHiddenLeg).toBe(true);
  expect(pairForPaula.isComplete).toBe(false);

  let threwEdit = false;
  try {
    appPaula.updateTransaction(trf.outgoing.id, { amount: 999 });
  } catch (e) {
    threwEdit = e.message.includes("privada");
  }
  expect(threwEdit).toBe(true);

  let threwDel = false;
  try {
    appPaula.deleteTransaction(trf.outgoing.id);
  } catch (e) {
    threwDel = e.message.includes("privada");
  }
  expect(threwDel).toBe(true);
});

test("Bloco 1 - Backup Completo JSON (format_version 2), CSV Excel e Restauração integral", async () => {
  const storage1 = new MockStorage();
  const app1 = new LumenApp(storage1);
  await app1.init();

  const a1 = app1.addAccount({ name: "Nubank", initial_balance: 1500 });
  const a2 = app1.addAccount({ name: "Poupança", initial_balance: 500 });
  const cExp = app1.addCategory({ name: "Alimentação", type: "expense" });
  app1.addTransaction({ account_id: a1.id, category_id: cExp.id, description: "=SUM(A1) Café", amount: -25.5, date: "2026-07-10", status: "confirmed", member: "Paula" });
  app1.addTransfer({ source_account_id: a1.id, destination_account_id: a2.id, amount: 400, date: "2026-07-11", status: "confirmed" });
  const sc = await app1.addScenario({ name: "Viagem" });
  await app1.addScenarioItem({ scenario_id: sc.id, type: "expense", amount: 3000, description: "Passagem", date: "2026-12-01" });
  await app1.save();

  // Export unified JSON backup & PT-BR CSV
  const backup = app1.buildBackupExport();
  expect(backup.format).toBe("lumen-backup");
  expect(backup.format_version).toBe(2);
  expect(backup.counts.accounts).toBe(2);
  expect(backup.counts.scenarios).toBe(1);
  expect(backup.counts.scenario_items).toBe(1);

  const csv = app1.buildTransactionsCsvExport();
  expect(csv.startsWith("\uFEFFData;Descricao;Valor;Categoria;Conta;Responsável;Status;Tipo")).toBe(true);
  expect(csv.includes("'=SUM(A1) Café")).toBe(true); // Formula injection neutralized!
  expect(csv.includes("Confirmado;Transferência")).toBe(true);

  // Restore into a completely fresh empty environment and verify identical balances & transfers
  const storage2 = new MockStorage();
  const app2 = new LumenApp(storage2);
  await app2.init();
  await app2.restoreBackupPayload(backup);

  expect(app2.accounts.length).toBe(2);
  expect(app2.scenarios.length).toBe(1);
  expect(app2.scenarioItems.length).toBe(1);
  expect(app2.getActiveTransactions().filter(t => Boolean(t.transfer_group_id)).length).toBe(2);

  const daily1 = FinancialEngine.calculateDailyBalances(app1.accounts, app1.getActiveTransactions(), "2026-07-01", "2026-07-20");
  const daily2 = FinancialEngine.calculateDailyBalances(app2.accounts, app2.getActiveTransactions(), "2026-07-01", "2026-07-20");
  expect(daily2["2026-07-20"].balance).toBe(daily1["2026-07-20"].balance);
});

// 10. Bloco 2: OFX Parser, Sugestão de Categorias, Onboarding Idempotente & Importação/Rollback OFX
test("Bloco 2 - OfxParser analisa OFX 1.x SGML, OFX 2.x XML, Windows-1252, LEDGERBAL e FITID duplicado", () => {
  // OFX 1.x SGML (unclosed tags, typical Itaú/BB/Bradesco format) + duplicate FITID + LEDGERBAL
  const sgmlOfx = [
    "OFXHEADER:100",
    "<OFX>",
    "<BANKMSGSRSV1><STMTTRNRS><STMTRS>",
    "<CURDEF>BRL",
    "<BANKACCTFROM><BANKID>341<ACCTID>12345-6<ACCTTYPE>CHECKING</BANKACCTFROM>",
    "<BANKTRANLIST>",
    "<STMTTRN>",
    "<TRNTYPE>DEBIT",
    "<DTPOSTED>20260710120000[-3:BRT]",
    "<TRNAMT>-189.45",
    "<FITID>FIT-001",
    "<MEMO>SUPERMERCADO ASSAI &amp; CIA",
    "</STMTTRN>",
    "<STMTTRN>",
    "<TRNTYPE>DEBIT",
    "<DTPOSTED>20260710120000[-3:BRT]",
    "<TRNAMT>-189.45",
    "<FITID>FIT-001",
    "<MEMO>SUPERMERCADO ASSAI &amp; CIA",
    "</STMTTRN>",
    "<STMTTRN>",
    "<TRNTYPE>CREDIT",
    "<DTPOSTED>20260705",
    "<TRNAMT>5500,00",
    "<FITID>FIT-002",
    "<NAME>SALARIO",
    "<MEMO>FOLHA PAGAMENTO",
    "</STMTTRN>",
    "</BANKTRANLIST>",
    "<LEDGERBAL><BALAMT>4321.55<DTASOF>20260715</LEDGERBAL>",
    "</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>"
  ].join("\n");

  const parsed1 = OfxParser.parse(sgmlOfx, { accountName: "Itaú", member: "Casal" });
  expect(parsed1.errors.length).toBe(0);
  expect(parsed1.transactions.length).toBe(3);
  expect(parsed1.transactions[0].date).toBe("2026-07-10");
  expect(parsed1.transactions[0].amount).toBe(-189.45);
  expect(parsed1.transactions[0].description).toBe("SUPERMERCADO ASSAI & CIA");
  expect(parsed1.transactions[0].isIntraFileDuplicate).toBe(false);
  expect(parsed1.transactions[1].isIntraFileDuplicate).toBe(true);
  expect(parsed1.transactions[2].amount).toBe(5500);
  expect(parsed1.transactions[2].description).toBe("SALARIO — FOLHA PAGAMENTO");
  expect(parsed1.meta.bankId).toBe("341");
  expect(parsed1.meta.ledgerBalance).toBe(4321.55);
  expect(parsed1.meta.ledgerDate).toBe("2026-07-15");

  // OFX 2.x XML (Nubank/Inter style)
  const xmlOfx = `<?xml version="1.0" encoding="UTF-8"?>
    <OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
      <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260712</DTPOSTED><TRNAMT>-42.90</TRNAMT><FITID>NUB-1</FITID><MEMO>UBER TRIP</MEMO></STMTTRN>
    </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const parsed2 = OfxParser.parse(xmlOfx, { accountName: "Nubank" });
  expect(parsed2.errors.length).toBe(0);
  expect(parsed2.transactions.length).toBe(1);
  expect(parsed2.transactions[0].date).toBe("2026-07-12");
  expect(parsed2.transactions[0].amount).toBe(-42.9);

  // Windows-1252 decoding fallback ("Farmácia" -> 0x46 0x61 0x72 0x6D 0xE1 0x63 0x69 0x61)
  const win1252Bytes = new Uint8Array([0x46, 0x61, 0x72, 0x6D, 0xE1, 0x63, 0x69, 0x61]);
  const decoded = OfxParser.decodeBuffer(win1252Bytes.buffer);
  expect(decoded).toBe("Farmácia");
});

test("Bloco 2 - Sugestão inteligente de categoria (Planejado -> Histórico -> Dicionário PT-BR -> Fallback)", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: "Conta Principal", initial_balance: 1000 });
  const catMarket = app.addCategory({ name: "Supermercado", type: "expense" });
  const catHealth = app.addCategory({ name: "Saúde", type: "expense" });
  const catPet = app.addCategory({ name: "Pets", type: "expense" });
  const catOther = app.addCategory({ name: "Outros", type: "expense" });
  const catSalary = app.addCategory({ name: "Salário", type: "income" });

  // Historical transaction to train history matching
  app.addTransaction({
    account_id: acc.id,
    category_id: catPet.id,
    description: "Cobasi Ração Golden",
    amount: -180,
    date: "2026-06-10",
    status: "confirmed"
  });
  // Planned tx for tier-1 matching
  const plannedMarket = app.addTransaction({
    account_id: acc.id,
    category_id: catMarket.id,
    description: "Compras do Mês",
    amount: -650,
    date: "2026-07-10",
    status: "planned"
  });
  await app.save();

  // Tier 1: Matched planned tx wins
  const s1 = app.suggestCategoryForStatementRow(
    { description: "PAGAMENTO GENERICO", amount: -650 },
    { matchedPlanned: plannedMarket }
  );
  expect(s1.categoryId).toBe(catMarket.id);
  expect(s1.reason).toBe("planned");

  // Tier 2: Lumen history keywords ("Cobasi")
  const s2 = app.suggestCategoryForStatementRow({ description: "COMPRA DEB COBASI LOJA 04", amount: -145 });
  expect(s2.categoryId).toBe(catPet.id);
  expect(s2.reason).toBe("history");

  // Tier 3: PT-BR bank keywords ("Pague Menos" -> Saúde, "Salário" -> Salário)
  const s3 = app.suggestCategoryForStatementRow({ description: "FARMACIA PAGUE MENOS", amount: -68.5 });
  expect(s3.categoryId).toBe(catHealth.id);
  expect(s3.reason).toBe("keyword");

  const s4 = app.suggestCategoryForStatementRow({ description: "CREDITO FOLHA SALARIO", amount: 7200 });
  expect(s4.categoryId).toBe(catSalary.id);
  expect(s4.reason).toBe("keyword");

  // Tier 4: Fallback -> Outros
  const s5 = app.suggestCategoryForStatementRow({ description: "XYZ DESCONHECIDO 998", amount: -33 });
  expect(s5.categoryId).toBe(catOther.id);
  expect(s5.reason).toBe("fallback");
});

test("Bloco 2 - Onboarding Assistido idempotente (não duplica contas/categorias e gera recorrentes)", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  // Pre-existing account and category should be skipped cleanly
  app.addAccount({ name: "Conta Corrente", initial_balance: 500 });
  app.addCategory({ name: "Moradia", type: "expense" });
  await app.save();

  const res1 = await app.applyOnboardingSetup({
    accounts: [
      { name: "conta corrente", initial_balance: 9999 }, // duplicate (case-insensitive) -> skipped!
      { name: "Reserva", initial_balance: 2000 }
    ],
    categories: [
      { name: "Moradia", type: "expense" }, // duplicate -> skipped!
      { name: "Salário", type: "income" },
      { name: "Supermercado", type: "expense" }
    ],
    recurringItems: [
      {
        description: "Aluguel",
        amount: 2500,
        type: "expense",
        category_name: "Moradia",
        account_name: "Conta Corrente",
        due_day: 10,
        months: 3,
        start_month: "2026-08",
        member: "Casal"
      }
    ]
  });

  expect(res1.createdAccounts.length).toBe(1);
  expect(res1.skippedAccounts.length).toBe(1);
  expect(res1.createdCategories.length).toBe(2);
  expect(res1.skippedCategories.length).toBe(1);
  expect(res1.createdTransactions.length).toBe(3);
  expect(app.accounts.filter(a => a.is_active).length).toBe(2);
  // Original Conta Corrente balance untouched
  expect(app.accounts.find(a => a.name === "Conta Corrente").initial_balance).toBe(500);

  // Re-running onboarding with the same accounts/categories creates zero duplicates
  const res2 = await app.applyOnboardingSetup({
    accounts: [{ name: "Reserva", initial_balance: 0 }],
    categories: [{ name: "Salário", type: "income" }],
    recurringItems: []
  });
  expect(res2.createdAccounts.length).toBe(0);
  expect(res2.skippedAccounts.length).toBe(1);
  expect(res2.createdCategories.length).toBe(0);
  expect(res2.skippedCategories.length).toBe(1);
});

test("Bloco 2 - Importação OFX unificada com conciliação de planejado e Rollback completo de lote", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: "Nubank", initial_balance: 1000 });
  const catCard = app.addCategory({ name: "Cartão de Crédito", type: "expense" });
  const catTrans = app.addCategory({ name: "Transporte", type: "expense" });

  // Planned tx to be reconciled by OFX row 1
  const planned = app.addTransaction({
    account_id: acc.id,
    category_id: catCard.id,
    description: "Fatura Nubank",
    amount: -1200,
    date: "2026-07-10",
    status: "planned"
  });
  await app.save();

  const ofxSample = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
    <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260710</DTPOSTED><TRNAMT>-1210.00</TRNAMT><FITID>F1</FITID><MEMO>PAGAMENTO FATURA NUBANK</MEMO></STMTTRN>
    <STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20260712</DTPOSTED><TRNAMT>-35.00</TRNAMT><FITID>F2</FITID><MEMO>UBER TRIP</MEMO></STMTTRN>
  </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  const parsed = OfxParser.parse(ofxSample, { accountName: "Nubank", member: "Casal" });
  expect(parsed.transactions.length).toBe(2);

  // Match planned without requiring pre-existing category on OFX row
  const match = app.findMatchingPlannedTransaction(parsed.transactions[0], [], { ignoreCategory: true });
  expect(match && match.id).toBe(planned.id);

  // Apply suggested categories before committing
  parsed.transactions[0].categoryName = app.suggestCategoryForStatementRow(parsed.transactions[0], { matchedPlanned: match }).categoryName;
  parsed.transactions[1].categoryName = app.suggestCategoryForStatementRow(parsed.transactions[1]).categoryName;
  expect(parsed.transactions[1].categoryName).toBe("Transporte");

  const impRes = await app.importStructuredRows(
    parsed.transactions,
    "nubank-jul-2026.ofx",
    "2026-07-15",
    { [parsed.transactions[0].row]: planned.id },
    []
  );
  expect(impRes.success).toBe(true);
  expect(Boolean(impRes.batchId)).toBe(true);

  // Planned tx was reconciled to v2 confirmed (-1210), and Uber tx created as v1 confirmed (-35)
  const reconciled = app.getActiveTransaction(planned.id);
  expect(reconciled.status).toBe("confirmed");
  expect(reconciled.amount).toBe(-1210);
  expect(reconciled.version).toBe(2);
  expect(app.getActiveTransactions().length).toBe(2);

  // Rollback the OFX batch -> planned restored to v3 planned (-1200), Uber soft-deleted
  await app.rollbackImportBatch(impRes.batchId);
  const restoredPlanned = app.getActiveTransaction(planned.id);
  expect(restoredPlanned.status).toBe("planned");
  expect(restoredPlanned.amount).toBe(-1200);
  expect(restoredPlanned.version).toBe(3);
  expect(app.getActiveTransactions().length).toBe(1);
});

test("Bloco 3 - Cálculo de Orçamento Mensal (Confirmado + Planejado em centavos, exclusão de transferências/conciliação e alertas 80%/100%)", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const accA = app.addAccount({ name: "Conta Corrente", initial_balance: 5000 });
  const accB = app.addAccount({ name: "Reserva", initial_balance: 1000 });
  const catMarket = app.addCategory({ name: "Supermercado", type: "expense" });
  const catLeisure = app.addCategory({ name: "Lazer", type: "expense" });
  const catHealth = app.addCategory({ name: "Saúde", type: "expense" });
  const catReconcile = app.addCategory({ name: "Ajuste de Conciliação", type: "expense" });
  await app.save();

  await app.upsertBudget({ category_id: catMarket.id, limit_amount: 1000, alert_threshold: 80 });
  await app.upsertBudget({ category_id: catLeisure.id, limit_amount: 500, alert_threshold: 80 });
  await app.upsertBudget({ category_id: catHealth.id, limit_amount: 400, alert_threshold: 80 });

  // Supermercado: 500.35 confirmed + 300.65 planned = 801.00 -> 80.1% -> warning
  app.addTransaction({ account_id: accA.id, category_id: catMarket.id, description: "Assaí", amount: -500.35, date: "2026-07-05", status: "confirmed" });
  app.addTransaction({ account_id: accA.id, category_id: catMarket.id, description: "Compra Fim do Mês", amount: -300.65, date: "2026-07-25", status: "planned" });
  // Lazer: 550.00 confirmed -> 110% -> exceeded (remaining -50)
  app.addTransaction({ account_id: accA.id, category_id: catLeisure.id, description: "Restaurante", amount: -550, date: "2026-07-10", status: "confirmed" });
  // Saúde: 100.00 confirmed -> 25% -> ok
  app.addTransaction({ account_id: accA.id, category_id: catHealth.id, description: "Farmácia", amount: -100, date: "2026-07-12", status: "confirmed" });
  // Out-of-month expense must be ignored
  app.addTransaction({ account_id: accA.id, category_id: catHealth.id, description: "Exame Agosto", amount: -900, date: "2026-08-02", status: "planned" });
  // Reconciliation adjustment and internal transfer must be excluded from budgets & unbudgeted
  app.addTransaction({ account_id: accA.id, category_id: catReconcile.id, description: "Ajuste", amount: -250, date: "2026-07-15", status: "confirmed" });
  app.addTransfer({ source_account_id: accA.id, destination_account_id: accB.id, amount: 800, date: "2026-07-16", status: "confirmed" });
  await app.save();

  const report = app.computeMonthlyBudgets("2026-07");
  expect(report.month).toBe("2026-07");
  expect(report.summary.budgets_count).toBe(3);
  expect(report.summary.total_budgeted).toBe(1900);
  expect(report.summary.total_confirmed_spent).toBe(1150.35);
  expect(report.summary.total_planned_spent).toBe(300.65);
  expect(report.summary.total_committed).toBe(1451);
  expect(report.summary.exceeded_count).toBe(1);
  expect(report.summary.warning_count).toBe(1);
  expect(report.summary.ok_count).toBe(1);
  expect(report.items_at_risk.length).toBe(2);
  expect(report.unbudgeted_expenses.length).toBe(0);

  // Ordered by severity: exceeded (Lazer) -> warning (Supermercado) -> ok (Saúde)
  expect(report.items[0].category_name).toBe("Lazer");
  expect(report.items[0].status).toBe("exceeded");
  expect(report.items[0].remaining).toBe(-50);
  expect(report.items[1].category_name).toBe("Supermercado");
  expect(report.items[1].status).toBe("warning");
  expect(report.items[1].percent_used).toBe(80.1);
  expect(report.items[1].remaining).toBe(199);
  expect(report.items[2].category_name).toBe("Saúde");
  expect(report.items[2].status).toBe("ok");
});

test("Bloco 3 - Vigência Padrão vs Exceção de Mês Específico (override) e restauração ao excluir", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: "Conta Principal", initial_balance: 5000 });
  const catMarket = app.addCategory({ name: "Supermercado", type: "expense" });
  await app.save();

  // Default monthly cap: R$ 1.800
  const defBudget = await app.upsertBudget({ category_id: catMarket.id, limit_amount: 1800 });
  // Specific-month override for December: R$ 2.500
  const decOverride = await app.upsertBudget({ category_id: catMarket.id, month_key: "2026-12", limit_amount: 2500 });

  app.addTransaction({ account_id: acc.id, category_id: catMarket.id, description: "Ceia Natal", amount: -2000, date: "2026-12-20", status: "planned" });
  await app.save();

  // November uses default (1800)
  const nov = app.computeMonthlyBudgets("2026-11");
  expect(nov.items.length).toBe(1);
  expect(nov.items[0].budget_id).toBe(defBudget.id);
  expect(nov.items[0].limit_amount).toBe(1800);
  expect(nov.items[0].is_override).toBe(false);

  // December uses override (2500) -> 2000/2500 = 80% warning (not exceeded)
  const dec = app.computeMonthlyBudgets("2026-12");
  expect(dec.items.length).toBe(1);
  expect(dec.items[0].budget_id).toBe(decOverride.id);
  expect(dec.items[0].limit_amount).toBe(2500);
  expect(dec.items[0].is_override).toBe(true);
  expect(dec.items[0].default_limit).toBe(1800);
  expect(dec.items[0].status).toBe("warning");

  // Deleting December override automatically restores default (1800 -> 2000/1800 exceeded!)
  await app.deleteBudget(decOverride.id);
  const decRestored = app.computeMonthlyBudgets("2026-12");
  expect(decRestored.items.length).toBe(1);
  expect(decRestored.items[0].budget_id).toBe(defBudget.id);
  expect(decRestored.items[0].limit_amount).toBe(1800);
  expect(decRestored.items[0].is_override).toBe(false);
  expect(decRestored.items[0].status).toBe("exceeded");
});

test("Bloco 3 - Escopo por Responsável, totais sem dupla contagem, gastos sem orçamento e validações", async () => {
  const app = new LumenApp(new MockStorage());
  await app.init();

  const acc = app.addAccount({ name: "Conta Principal", initial_balance: 5000 });
  const catMarket = app.addCategory({ name: "Supermercado", type: "expense" });
  const catTrans = app.addCategory({ name: "Transporte", type: "expense" });
  const catSalary = app.addCategory({ name: "Salário", type: "income" });
  const catTransfer = app.addCategory({ name: "Transferência", type: "expense" });
  await app.save();

  // Rejects income category and systemic categories
  let errIncome = "";
  try { await app.upsertBudget({ category_id: catSalary.id, limit_amount: 1000 }); } catch (e) { errIncome = e.message; }
  expect(errIncome.includes("Despesa")).toBe(true);

  let errSystemic = "";
  try { await app.upsertBudget({ category_id: catTransfer.id, limit_amount: 500 }); } catch (e) { errSystemic = e.message; }
  expect(errSystemic.includes("sistêmica")).toBe(true);

  let errSubCent = "";
  try { await app.upsertBudget({ category_id: catMarket.id, limit_amount: 0.001 }); } catch (e) { errSubCent = e.message; }
  expect(errSubCent.includes("positivo")).toBe(true);

  // Both 'all' cap (1800) AND Paula sub-budget (600) on Supermercado
  await app.upsertBudget({ category_id: catMarket.id, member: "all", limit_amount: 1800 });
  await app.upsertBudget({ category_id: catMarket.id, member: "Paula", limit_amount: 600 });

  // Category with active budget cannot be soft-deleted
  expect(() => app.deleteCategory(catMarket.id)).toThrow("orçamento");

  app.addTransaction({ account_id: acc.id, category_id: catMarket.id, description: "Mercado Paula", amount: -400, date: "2026-07-05", status: "confirmed", member: "Paula" });
  app.addTransaction({ account_id: acc.id, category_id: catMarket.id, description: "Mercado Casal", amount: -500, date: "2026-07-10", status: "confirmed", member: "Casal" });
  // Unbudgeted expense in Transporte
  app.addTransaction({ account_id: acc.id, category_id: catTrans.id, description: "Uber", amount: -120, date: "2026-07-11", status: "confirmed", member: "Paula" });
  await app.save();

  // Unfiltered view: both cards shown, but summary does NOT double-count Supermercado!
  const allView = app.computeMonthlyBudgets("2026-07");
  expect(allView.items.length).toBe(2);
  expect(allView.summary.total_budgeted).toBe(1800);
  expect(allView.summary.total_committed).toBe(900);
  expect(allView.unbudgeted_expenses.length).toBe(1);
  expect(allView.unbudgeted_expenses[0].category_name).toBe("Transporte");
  expect(allView.unbudgeted_expenses[0].total_spent).toBe(120);

  // Member-filtered view ('Paula'): shows only Paula's sub-budget with Paula's spending (400 / 600)
  const paulaView = app.computeMonthlyBudgets("2026-07", { memberFilter: "Paula" });
  expect(paulaView.items.length).toBe(1);
  expect(paulaView.items[0].member).toBe("Paula");
  expect(paulaView.items[0].total_spent).toBe(400);
  expect(paulaView.items[0].remaining).toBe(200);
});

test("Bloco 3 - Backup/Restore unificado preserva Orçamentos (e aceita backups antigos sem budgets)", async () => {
  const app1 = new LumenApp(new MockStorage());
  await app1.init();

  app1.addAccount({ name: "Conta Corrente", initial_balance: 1000 });
  const cat = app1.addCategory({ name: "Supermercado", type: "expense" });
  await app1.save();

  await app1.upsertBudget({ category_id: cat.id, member: "all", month_key: "", limit_amount: 1500, alert_threshold: 75 });
  await app1.upsertBudget({ category_id: cat.id, member: "all", month_key: "2026-12", limit_amount: 2200, alert_threshold: 85 });

  const backup = app1.buildBackupExport();
  expect(backup.counts.budgets).toBe(2);
  expect(backup.data.budgets.length).toBe(2);

  // Restore into a fresh app
  const app2 = new LumenApp(new MockStorage());
  await app2.init();
  const res = await app2.restoreBackupPayload(backup);
  expect(res.budgets).toBe(2);
  expect(app2.budgets.length).toBe(2);
  expect(app2.computeMonthlyBudgets("2026-12").items[0].limit_amount).toBe(2200);
  expect(app2.computeMonthlyBudgets("2026-07").items[0].limit_amount).toBe(1500);

  // Legacy backup without budgets array must restore cleanly with 0 budgets
  const legacyBackup = JSON.parse(JSON.stringify(backup));
  delete legacyBackup.data.budgets;
  const app3 = new LumenApp(new MockStorage());
  await app3.init();
  const resLegacy = await app3.restoreBackupPayload(legacyBackup);
  expect(resLegacy.budgets).toBe(0);
  expect(app3.budgets.length).toBe(0);
});


// --- Execution Logic (properly awaits async tests & fails on 0 assertions) ---
async function runTests() {
  const testListBody = document.getElementById("test-list-body");
  const totalValEl = document.getElementById("total-val");
  const passValEl = document.getElementById("pass-val");
  const failValEl = document.getElementById("fail-val");
  const progressBar = document.getElementById("progress-bar");

  if (!testListBody) return;
  testListBody.innerHTML = "";

  let passedTestsCount = 0;
  let failedTestsCount = 0;

  for (let i = 0; i < testCases.length; i++) {
    const tCase = testCases[i];
    const assertions = [];
    activeAssertions = assertions;

    try {
      await tCase.fn();
      if (assertions.length === 0) {
        assertions.push({ passed: false, message: "Nenhuma asserção executada neste teste." });
      }
    } catch (err) {
      const errorMsg = err && err.message ? err.message : String(err);
      assertions.push({ passed: false, message: `Erro fatal no teste: ${errorMsg}` });
    } finally {
      activeAssertions = null;
    }

    const testFailed = assertions.some(a => !a.passed);
    if (testFailed) {
      failedTestsCount++;
    } else {
      passedTestsCount++;
    }

    const caseId = `case-${i}`;
    const testCaseDiv = document.createElement("div");
    testCaseDiv.className = `test-case`;
    testCaseDiv.id = caseId;

    let assertionsHtml = '';
    assertions.forEach(a => {
      assertionsHtml += `
        <div class="assertion-line ${a.passed ? 'pass' : 'fail'}">
          <span class="assertion-dot ${a.passed ? 'dot-pass' : 'dot-fail'}"></span>
          <span>${a.message}</span>
        </div>
      `;
    });

    testCaseDiv.innerHTML = `
      <div class="test-case-header">
        <span>${tCase.name}</span>
        <span class="test-status-pill ${testFailed ? 'pill-fail' : 'pill-pass'}">${testFailed ? 'Falhou' : 'Passou'}</span>
      </div>
      <div class="test-case-details">
        ${assertionsHtml}
      </div>
    `;

    testCaseDiv.querySelector(".test-case-header").addEventListener("click", () => {
      testCaseDiv.classList.toggle("expanded");
    });

    testListBody.appendChild(testCaseDiv);

    const progress = ((i + 1) / testCases.length) * 100;
    progressBar.style.width = `${progress}%`;
    if (failedTestsCount > 0) {
      progressBar.classList.add("has-failed");
    }

    totalValEl.textContent = i + 1;
    passValEl.textContent = passedTestsCount;
    failValEl.textContent = failedTestsCount;
  }
}

document.addEventListener("DOMContentLoaded", runTests);
