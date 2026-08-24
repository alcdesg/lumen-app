// QA Test Suite - executed in the browser context

// --- Micro Test Framework ---
const testCases = [];
let currentAssertions = [];

function test(name, fn) {
  testCases.push({ name, fn });
}

const expect = (actual) => {
  const assert = (passed, message) => {
    currentAssertions.push({ passed, message });
  };
  return {
    toBe(expected) {
      assert(actual === expected, `Esperava: "${expected}" (Recebido: "${actual}")`);
    },
    toEqual(expected) {
      const actJson = JSON.stringify(actual);
      const expJson = JSON.stringify(expected);
      assert(actJson === expJson, `Esperava estrutura: ${expJson} (Recebida: ${actJson})`);
    },
    toBeGreaterThan(expected) {
      assert(actual > expected, `Esperava que ${actual} fosse maior que ${expected}`);
    },
    toThrow() {
      let threw = false;
      try {
        actual();
      } catch (e) {
        threw = true;
      }
      assert(threw, "Esperava que a função disparasse um erro, mas ela executou com sucesso.");
    }
  };
};

// Mock Storage class to isolate tests
class MockStorage {
  constructor() {
    this.db = { accounts: [], categories: [], transactions: [], batches: [] };
  }
  async init() {}
  async loadData() { return this.db; }
  async saveData(data) { this.db = data; }
  isOneDriveConnected() { return false; }
}

// --- Test Definitions ---

// 1. Motor Financeiro
test("FinancialEngine.getIntensity - Limites de Intensidade Visual", () => {
  expect(FinancialEngine.getIntensity(-100)).toBe('negative');
  expect(FinancialEngine.getIntensity(500)).toBe('critical');
  expect(FinancialEngine.getIntensity(2500)).toBe('warning');
  expect(FinancialEngine.getIntensity(6000)).toBe('comfortable');
  expect(FinancialEngine.getIntensity(15000)).toBe('very_comfortable');
});

test("FinancialEngine.calculateDailyBalances - Projeção de fluxo de caixa", () => {
  const accounts = [
    new Account({ id: 'a1', name: 'Banco A', initial_balance: 1000 })
  ];
  const transactions = [
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Past income', amount: 500, date: '2026-07-01', status: 'confirmed' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Future expense', amount: -200, date: '2026-07-15', status: 'planned' })
  ];

  // Calculate daily balances from 2026-07-10 to 2026-07-20
  const balances = FinancialEngine.calculateDailyBalances(accounts, transactions, '2026-07-10', '2026-07-20');
  
  // Starting balance on 2026-07-10 should include: initial (1000) + Past income on 2026-07-01 (500) = 1500
  expect(balances['2026-07-10'].balance).toBe(1500);
  
  // Balance on 2026-07-15 should subtract the future expense (-200) = 1300
  expect(balances['2026-07-15'].balance).toBe(1300);
  expect(balances['2026-07-15'].expense).toBe(200);

  // Balance on 2026-07-20 should remain 1300
  expect(balances['2026-07-20'].balance).toBe(1300);
});

test("FinancialEngine.calculateFortnightlyBalances - Fluxo de caixa por quinzenas", () => {
  const accounts = [new Account({ id: 'a1', name: 'Banco A', initial_balance: 2000 })];
  const transactions = [
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Adiantamento', amount: 1500, date: '2026-08-05', status: 'confirmed' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Aluguel', amount: -1000, date: '2026-08-10', status: 'confirmed' }),
    new Transaction({ id: 't3', account_id: 'a1', category_id: 'c1', description: 'Salario Restante', amount: 2500, date: '2026-08-20', status: 'planned' }),
    new Transaction({ id: 't4', account_id: 'a1', category_id: 'c3', description: 'Cartao Credito', amount: -800, date: '2026-08-25', status: 'planned' })
  ];

  const fortnights = FinancialEngine.calculateFortnightlyBalances(accounts, transactions, 2026);
  expect(fortnights.length).toBe(24);

  const agoQ1 = fortnights.find(f => f.periodKey === '2026-08-Q1');
  expect(agoQ1.income).toBe(1500);
  expect(agoQ1.expense).toBe(1000);
  expect(agoQ1.net).toBe(500);
  expect(agoQ1.endBalance).toBe(2500);

  const agoQ2 = fortnights.find(f => f.periodKey === '2026-08-Q2');
  expect(agoQ2.income).toBe(2500);
  expect(agoQ2.expense).toBe(800);
  expect(agoQ2.net).toBe(1700);
  expect(agoQ2.endBalance).toBe(4200);
});

test("FinancialEngine.calculateKPIs - Margem de Decisão e Próxima Receita", () => {
  const accounts = [new Account({ id: 'a1', name: 'Conta', initial_balance: 1000 })];
  const transactions = [
    // Pre-calculated inputs
    new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Super', amount: -300, date: '2026-07-15', status: 'planned' }),
    new Transaction({ id: 't2', account_id: 'a1', category_id: 'c2', description: 'Salario', amount: 2000, date: '2026-07-20', status: 'planned' })
  ];

  const today = '2026-07-13';
  const dailyBalances = FinancialEngine.calculateDailyBalances(accounts, transactions, today, '2026-08-15');
  const kpis = FinancialEngine.calculateKPIs(dailyBalances, transactions, today);

  expect(kpis.cashToday).toBe(1000); // 1000 (no transactions before today)
  // Lowest point is on 2026-07-15 before salary: 1000 - 300 = 700. Salary on 2026-07-20 raises it.
  expect(kpis.lowestBalance).toBe(700);
  expect(kpis.lowestBalanceDate).toBe('2026-07-15');
  expect(kpis.decisionMargin).toBe(700); // Margem de Decisão R$ 700
  expect(kpis.daysToNextIncome).toBe(7); // from 13 to 20 = 7 days
});

// 2. Validação e Versionamento
test("Transaction - Edição gera nova versão e preserva histórico", () => {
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

  // Edit version
  const txV2 = txV1.createNewVersion({ amount: -120 });
  expect(txV2.version).toBe(2);
  expect(txV2.id).toBe('tx-test'); // Matches original logical ID
  expect(txV2.amount).toBe(-120); // Updated value
  expect(txV2.date).toBe('2026-07-10'); // Cloned value
  expect(txV2.is_active).toBe(true); // Active version
});

test("Transaction - Validações de campos de domínio", () => {
  // Empty description should throw
  const badTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: '', amount: -10, date: '2026-07-10' });
  expect(() => badTx.validate()).toThrow();

  // Value zero should throw
  const badValTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: 0, date: '2026-07-10' });
  expect(() => badValTx.validate()).toThrow();

  // Invalid date format should throw
  const badDateTx = new Transaction({ account_id: 'a1', category_id: 'c1', description: 'Gasolina', amount: -20, date: '10/07/2026' });
  expect(() => badDateTx.validate()).toThrow();
});

// 3. Aplicação / Casos de Uso
test("LumenApp - Adicionar, Editar e Excluir Transação com Histórico de Versões", async () => {
  const app = new LumenApp(new MockStorage());
  
  // Set up accounts and categories
  app.accounts.push(new Account({ id: 'a1', name: 'Conta Corrente', initial_balance: 1000 }));
  app.categories.push(new Category({ id: 'c1', name: 'Mercado', type: 'expense' }));

  // 1. Add Transaction (v1)
  const tx = app.addTransaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Compras',
    amount: -150,
    date: '2026-07-12',
    status: 'confirmed'
  });
  
  expect(tx.version).toBe(1);
  expect(app.transactions.length).toBe(1);
  expect(app.getActiveTransactions().length).toBe(1);

  // 2. Edit Transaction (creates v2, deactivates v1)
  const txV2 = app.updateTransaction(tx.id, { description: 'Supermercado', amount: -180 });
  expect(txV2.version).toBe(2);
  expect(app.transactions.length).toBe(2); // In-memory database keeps both rows
  expect(app.getActiveTransactions().length).toBe(1); // Only one is active
  
  const originalTx = app.transactions.find(t => t.id === tx.id && t.version === 1);
  expect(originalTx.is_active).toBe(false); // Version 1 is deactivated
  expect(originalTx.replaced_by_version).toBe(2);

  // 3. Soft-delete Transaction (creates v3 marked as deleted, deactivates v2)
  app.deleteTransaction(tx.id);
  expect(app.transactions.length).toBe(3); // Maintains all 3 versions for audit
  expect(app.getActiveTransactions().length).toBe(0); // None are active anymore
  
  const finalVer = app.getTransactionHistory(tx.id)[2]; // Get version 3
  expect(finalVer.is_deleted).toBe(true);
  expect(finalVer.is_active).toBe(false);
});

// 4. Importação e Reversão
test("CsvParser - Importação robusta e conversão decimal", () => {
  const csvText = `Data;Descrição;Valor;Categoria;Conta\n` + 
                  `10/07/2026;Supermercado;R$ -1.250,50;Alimentação;Itaú\n` +
                  `2026-07-12;Salário;3500;Salário;Carteira`;
                  
  const parsed = CsvParser.parse(csvText);
  expect(parsed.errors.length).toBe(0);
  expect(parsed.transactions.length).toBe(2);

  // Check currency normalization (PT-BR format to BRL float)
  expect(parsed.transactions[0].amount).toBe(-1250.5);
  expect(parsed.transactions[0].date).toBe("2026-07-10");
  expect(parsed.transactions[0].categoryName).toBe("Alimentação");
  expect(parsed.transactions[0].accountName).toBe("Itaú");

  // Check standard format parsed correctly
  expect(parsed.transactions[1].amount).toBe(3500);
  expect(parsed.transactions[1].date).toBe("2026-07-12");
});

test("LumenApp - Lote de Importação CSV e Rollback", async () => {
  const app = new LumenApp(new MockStorage());
  const csvText = `Data,Descrição,Valor,Categoria,Conta\n` + 
                  `2026-07-10,Jantar Fino,-300.00,Lazer,Itaú\n` +
                  `2026-07-11,Gasolina,-150.00,Transporte,Itaú`;
  
  const today = '2026-07-13';

  // Import batch
  const res = await app.importTransactions(csvText, "fatura.csv", today);
  expect(res.success).toBe(true);
  expect(app.transactions.length).toBe(2); // 2 transactions imported
  expect(app.batches.length).toBe(1); // 1 batch recorded
  expect(app.batches[0].status).toBe('active');

  // Verify accounts and categories were created on the fly
  expect(app.accounts.length).toBe(1);
  expect(app.accounts[0].name).toBe("Itaú");
  expect(app.categories.length).toBe(2); // Lazer & Transporte

  // Perform Rollback
  await app.rollbackImportBatch(res.batchId);
  expect(app.batches[0].status).toBe('rolled_back');
  
  // All transactions in the batch should now be soft-deleted/inactive
  expect(app.getActiveTransactions().length).toBe(0);
  
  // Version 2 should exist as historical log for rollback
  expect(app.transactions.length).toBe(4); // 2 originals (v1) + 2 rollbacks (v2)
});

test("Transaction - Propriedade de Responsável (Paula / Alcides / Casal)", () => {
  const tx = new Transaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Gasolina',
    amount: -100,
    date: '2026-07-10',
    member: 'Paula'
  });
  expect(tx.member).toBe('Paula');
  expect(tx.validate()).toBe(true);

  // Invalid member validation
  const badMemberTx = new Transaction({
    account_id: 'a1',
    category_id: 'c1',
    description: 'Gasolina',
    amount: -100,
    date: '2026-07-10',
    member: 'Tio Joao'
  });
  expect(() => badMemberTx.validate()).toThrow();
});

test("CsvParser - Importação com coluna de Responsável", () => {
  const csvText = `Data;Descrição;Valor;Categoria;Conta;Responsável\n` + 
                  `10/07/2026;Supermercado;R$ -1.250,50;Alimentação;Itaú;Paula\n` +
                  `11/07/2026;Gasolina;-150;Transporte;Itaú;Alcides\n` +
                  `12/07/2026;Aluguel;-2000;Moradia;Itaú;`; // default Casal
                  
  const parsed = CsvParser.parse(csvText);
  expect(parsed.errors.length).toBe(0);
  expect(parsed.transactions.length).toBe(3);
  expect(parsed.transactions[0].member).toBe('Paula');
  expect(parsed.transactions[1].member).toBe('Alcides');
  expect(parsed.transactions[2].member).toBe('Casal');
});

test("LumenApp - getPendingPlannedTransactions & reconcileTransaction", () => {
  const app = new LumenApp(new MockStorage());
  app.accounts.push(new Account({ id: 'a1', name: 'Banco A', initial_balance: 1000 }));
  app.categories.push(new Category({ id: 'c1', name: 'Luz', type: 'expense' }));

  // Add 1 past planned, 1 future planned, 1 past confirmed
  app.transactions.push(new Transaction({ id: 't1', account_id: 'a1', category_id: 'c1', description: 'Luz planejada', amount: -200, date: '2026-07-10', status: 'planned' }));
  app.transactions.push(new Transaction({ id: 't2', account_id: 'a1', category_id: 'c1', description: 'Luz futura', amount: -200, date: '2026-07-20', status: 'planned' }));
  app.transactions.push(new Transaction({ id: 't3', account_id: 'a1', category_id: 'c1', description: 'Luz paga', amount: -180, date: '2026-07-09', status: 'confirmed' }));

  const pending = app.getPendingPlannedTransactions('2026-07-13');
  expect(pending.length).toBe(1);
  expect(pending[0].id).toBe('t1');

  // Reconcile pending
  const reconciled = app.reconcileTransaction('t1', { amount: -215.50, date: '2026-07-11', status: 'confirmed' });
  expect(reconciled.version).toBe(2);
  expect(reconciled.status).toBe('confirmed');
  expect(reconciled.amount).toBe(-215.50);
  expect(reconciled.date).toBe('2026-07-11');
  
  // The original version should be inactive
  const original = app.transactions.find(t => t.id === 't1' && t.version === 1);
  expect(original.is_active).toBe(false);
  
  // The active transaction list should not have t1 as planned anymore
  expect(app.getPendingPlannedTransactions('2026-07-13').length).toBe(0);
});

test("LumenApp - findMatchingPlannedTransaction & CSV reconciliation flow", async () => {
  const app = new LumenApp(new MockStorage());
  app.accounts.push(new Account({ id: 'a1', name: 'Itaú', initial_balance: 1000 }));
  app.categories.push(new Category({ id: 'c1', name: 'Alimentação', type: 'expense' }));

  // Pre-existing planned expense
  app.transactions.push(new Transaction({ id: 't-planned', account_id: 'a1', category_id: 'c1', description: 'Supermercado Mensal', amount: -500, date: '2026-07-12', status: 'planned' }));

  const csvRowMatch = {
    row: 2,
    date: '2026-07-13', // +1 day (within +/- 5 days)
    description: 'Mercado Pão de Açúcar',
    amount: -510.50, // within 20% of -500
    categoryName: 'Alimentação',
    accountName: 'Itaú'
  };

  const match = app.findMatchingPlannedTransaction(csvRowMatch);
  expect(match !== null).toBe(true);
  expect(match.id).toBe('t-planned');

  // Import with reconciliation
  const csvText = `Data;Descrição;Valor;Categoria;Conta\n13/07/2026;Mercado Pão de Açúcar;-510,50;Alimentação;Itaú`;
  const reconciliations = { 2: 't-planned' };

  const res = await app.importTransactions(csvText, "fatura.csv", "2026-07-13", reconciliations);
  expect(res.success).toBe(true);

  // Check that the planned transaction was updated to version 2 (confirmed)
  const activeTx = app.getActiveTransaction('t-planned');
  expect(activeTx.version).toBe(2);
  expect(activeTx.status).toBe('confirmed');
  expect(activeTx.amount).toBe(-510.5);

  // Check that no duplicate was created
  expect(app.getActiveTransactions().length).toBe(1);

  // Roll back the batch
  await app.rollbackImportBatch(res.batchId);
  // Reconciled transaction should revert back to planned version 1!
  const rolledBackActive = app.getActiveTransaction('t-planned');
  expect(rolledBackActive.version).toBe(1);
  expect(rolledBackActive.status).toBe('planned');
  expect(rolledBackActive.amount).toBe(-500);
});

test("AiPage - formatMarkdown & escapeHtml", () => {
  const rawText = "Olá **Paula** e **Alcides**!\n* Dica 1\n- Dica 2\n\nFim.";
  const formatted = AiPage.formatMarkdown(rawText);
  
  // Checks bold substitution
  expect(formatted.includes("<strong>Paula</strong>")).toBe(true);
  expect(formatted.includes("<strong>Alcides</strong>")).toBe(true);
  
  // Checks lists formatting
  expect(formatted.includes('<li style="margin-left: 20px; margin-bottom: 4px;">Dica 1</li>')).toBe(true);
  expect(formatted.includes('<li style="margin-left: 20px; margin-bottom: 4px;">Dica 2</li>')).toBe(true);
  
  // Checks paragraph break
  expect(formatted.includes("<br><br>")).toBe(true);
});

test("LumenApp - findMatchingPlannedTransaction Guardrails (Strict Month & Fuzzy description)", async () => {
  const app = new LumenApp();
  
  // Set up mock categories and accounts
  const acc = app.addAccount({ name: "Itaú", initial_balance: 1000 });
  const cat = app.addCategory({ name: "Alimentação", type: "expense" });

  // 1. Strict month guardrail check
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

  const matchJuly = app.findMatchingPlannedTransaction(csvRowJuly);
  expect(matchJuly).toBe(undefined);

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

  // 2. Fuzzy description matching
  app.updateTransaction(planAug.id, { amount: -300 }); // value discrepancy
  const matchFuzzy = app.findMatchingPlannedTransaction(csvRowAugust);
  expect(matchFuzzy !== undefined).toBe(true);
  expect(matchFuzzy.id).toBe(planAug.id);

  // 3. Batch deduplication
  const matchDeduplicated = app.findMatchingPlannedTransaction(csvRowAugust, [planAug.id]);
  expect(matchDeduplicated).toBe(undefined);
});

test("LumenApp - soft-delete and restoreTransaction logic", async () => {
  const app = new LumenApp();
  const acc = app.addAccount({ name: "Bradesco", initial_balance: 500 });
  const cat = app.addCategory({ name: "Lazer", type: "expense" });

  const tx = app.addTransaction({
    account_id: acc.id,
    category_id: cat.id,
    amount: -50,
    date: "2026-07-17",
    description: "Cinema Fim de Semana",
    status: "confirmed"
  });

  // Verify it exists in active list
  expect(app.getActiveTransactions().some(t => t.id === tx.id)).toBe(true);

  // Soft delete it
  app.deleteTransaction(tx.id);

  // Should no longer be active
  expect(app.getActiveTransactions().some(t => t.id === tx.id)).toBe(false);

  // Find the latest deleted version in database
  const deleted = app.transactions.find(t => t.id === tx.id && t.is_deleted && !t.replaced_by_version);
  expect(deleted !== undefined).toBe(true);
  expect(deleted.is_active).toBe(false);

  // Restore it
  app.restoreTransaction(tx.id);

  // Should be active again
  expect(app.getActiveTransactions().some(t => t.id === tx.id)).toBe(true);
  const restored = app.getActiveTransaction(tx.id);
  expect(restored.is_deleted).toBe(false);
  expect(restored.version).toBe(3); // v1 (created) -> v2 (deleted) -> v3 (restored)
});

// 6. Feature Cenários (Isolamento, Ponte 1 e Ponte 2)
test("Cenários - Criação, Custo Líquido e Isolamento de Caixa", async () => {
  const mockStorage = new MockStorage();
  const app = new LumenApp(mockStorage);
  await app.init();
  app.userRole = 'admin';

  // 1. Criar cenário
  const sc = await app.addScenario({ name: "Reforma Apartamento", description: "Projeto hipotético sala" });
  expect(sc.name).toBe("Reforma Apartamento");

  // 2. Adicionar 1 receita e 1 despesa
  const item1 = await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 5000, description: 'Piso', date: '2026-10-01' });
  const item2 = await app.addScenarioItem({ scenario_id: sc.id, type: 'income', amount: 2000, description: 'Venda móvel antigo', date: '2026-10-05' });

  // 3. Resultado Líquido = Receita (2000) - Despesa (5000) = -3000
  const totals = app.calculateScenarioTotal(sc.id);
  expect(totals.netTotal).toBe(-3000);
  expect(totals.incomeTotal).toBe(2000);
  expect(totals.expenseTotal).toBe(5000);

  // 4. Regra de Ouro: transações operacionais do app devem permanecer 0
  expect(app.transactions.length).toBe(0);
});

test("Cenários - Ponte 2: Promoção com Regra de Data e Snapshot Congelado", async () => {
  const mockStorage = new MockStorage();
  const app = new LumenApp(mockStorage);
  await app.init();
  app.userRole = 'admin';

  // Criar conta e categoria operacionais
  app.accounts.push(new Account({ id: 'acc-1', name: 'Conta Corrente', initial_balance: 10000 }));
  app.categories.push(new Category({ id: 'cat-1', name: 'Reformas', type: 'expense' }));

  const sc = await app.addScenario({ name: "Projeto Viagem" });
  const futureItem = await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 1500, description: 'Passagem Aérea', date: '2029-12-01', account_id: 'acc-1', category_id: 'cat-1' });

  // Promover item futuro -> deve criar transação 'planned' (Previsto)
  const result = await app.promoteScenarioItem(futureItem.id);
  expect(result.transaction.status).toBe('planned');
  expect(result.transaction.amount).toBe(-1500);
  expect(futureItem.status).toBe('materialized');
  expect(futureItem.valor_orcado).toBe(1500);
  expect(futureItem.data_orcada).toBe('2029-12-01');

  // Alterar transação operacional promovida não deve afetar o valor congelado do item de cenário
  result.transaction.amount = -2000;
  expect(futureItem.valor_orcado).toBe(1500);
});

test("Cenários - Ponte 1: Linha do Tempo e Alinhamento com Calendário (2026-01-01)", async () => {
  const mockStorage = new MockStorage();
  const app = new LumenApp(mockStorage);
  await app.init();
  app.userRole = 'admin';

  app.accounts.push(new Account({ id: 'acc-1', name: 'Conta Principal', initial_balance: 10000 }));
  app.transactions.push(new Transaction({ id: 't-1', account_id: 'acc-1', category_id: 'c-1', description: 'Salário', amount: 5000, date: '2026-07-01', status: 'confirmed' }));

  const sc = await app.addScenario({ name: "Cenário Festas" });
  await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 2000, description: 'Decoração', date: '2026-11-18' });
  await app.addScenarioItem({ scenario_id: sc.id, type: 'expense', amount: 3000, description: 'Ceia', date: '2026-12-24' });

  const jux = app.calculateScenarioJuxtaposition(sc.id);
  expect(jux.hasItems).toBe(true);
  expect(jux.timeline.length).toBe(2);
  
  // Real balance on 2026-11-18 should be 10000 + 5000 = 15000
  expect(jux.timeline[0].realBalance).toBe(15000);
  expect(jux.timeline[0].hypotheticalBalance).toBe(13000); // 15000 - 2000

  // Real balance on 2026-12-24 should be 15000
  expect(jux.timeline[1].realBalance).toBe(15000);
  expect(jux.timeline[1].hypotheticalBalance).toBe(10000); // 15000 - 5000
});


// --- Execution Logic ---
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
    currentAssertions = [];
    
    let errorMsg = null;
    try {
      tCase.fn();
    } catch (err) {
      errorMsg = err.message;
      currentAssertions.push({ passed: false, message: `Erro fatal no teste: ${errorMsg}` });
    }

    const testFailed = currentAssertions.some(a => !a.passed);
    if (testFailed) {
      failedTestsCount++;
    } else {
      passedTestsCount++;
    }

    // Render Test Case Card in HTML DOM
    const caseId = `case-${i}`;
    const testCaseDiv = document.createElement("div");
    testCaseDiv.className = `test-case`;
    testCaseDiv.id = caseId;

    let assertionsHtml = '';
    currentAssertions.forEach(a => {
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

    // Collapsible toggle
    testCaseDiv.querySelector(".test-case-header").addEventListener("click", () => {
      testCaseDiv.classList.toggle("expanded");
    });

    testListBody.appendChild(testCaseDiv);

    // Update progress bar
    const progress = ((i + 1) / testCases.length) * 100;
    progressBar.style.width = `${progress}%`;
    if (failedTestsCount > 0) {
      progressBar.classList.add("has-failed");
    }

    // Update real-time counters
    totalValEl.textContent = i + 1;
    passValEl.textContent = passedTestsCount;
    failValEl.textContent = failedTestsCount;
  }
}

// Start testing immediately on DOM ready
document.addEventListener("DOMContentLoaded", runTests);
