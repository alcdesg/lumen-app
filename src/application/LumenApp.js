function normalizeName(str) {
  if (!str) return "";
  return String(str)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}
if (typeof window !== 'undefined') {
  window.normalizeName = normalizeName;
}

class LumenApp {
  /**
   * @param {Storage} storage Storage manager instance
   */
  constructor(storage) {
    this.storage = storage || null;

    // Consolidated raw database lists
    this.allAccounts = [];
    this.allTransactions = [];

    // Filtered / visible in-memory states
    this.accounts = [];
    this.categories = [];
    this.transactions = [];
    this.batches = [];
    this.scenarios = [];
    this.scenarioItems = [];
    this.settings = { couple_names: 'Paula & Alcides', user_roles: {} };

    // User session & RBAC (default 'admin' in offline/test mode, 'viewer' when Supabase connected until resolved)
    this.currentUserEmail = null;
    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    this.userRole = isSb ? 'viewer' : 'admin';
  }

  /**
   * Initializes the application state by loading data from storage.
   */
  async init() {
    if (!this.storage) return;
    await this.storage.init();
    const data = await this.storage.loadData();

    // Consolidated raw data
    this.allAccounts = Array.isArray(data.accounts) ? data.accounts : [];
    this.allTransactions = Array.isArray(data.transactions) ? data.transactions : [];
    this.categories = (data.categories || []).map(c => new Category(c));
    this.batches = Array.isArray(data.batches) ? data.batches : [];
    this.scenarios = (data.scenarios || []).map(s => new Scenario(s));
    this.scenarioItems = (data.scenario_items || []).map(i => new ScenarioItem(i));
    this.settings = data.settings || { couple_names: 'Paula & Alcides', user_roles: {} };

    // Resolve user session & RBAC from verified Supabase session (never spoofable localStorage)
    const isSbConnected = typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    const isOdConnected = typeof this.storage.isOneDriveConnected === 'function' && this.storage.isOneDriveConnected();

    if (isSbConnected) {
      const verifiedEmail = this.storage.currentUserEmail || null;
      this.currentUserEmail = verifiedEmail;
      this.userRole = verifiedEmail ? this.getUserRole(verifiedEmail) : 'viewer';
    } else if (isOdConnected) {
      this.currentUserEmail = null;
      this.userRole = 'admin';
    } else {
      this.currentUserEmail = null;
      // Preserve explicit 'viewer' in Demo Mode; otherwise offline owner/test default
      if (this.userRole !== 'viewer') {
        this.userRole = 'admin';
      }
    }

    this.filterVisibleData();
  }

  /**
   * Filters in-memory active lists accounts/transactions based on current logged user permissions.
   */
  filterVisibleData() {
    const email = this.currentUserEmail ? this.currentUserEmail.toLowerCase().trim() : '';

    // 1. Filter accessible accounts
    const visibleAccounts = (this.allAccounts || []).filter(a => {
      if (!a || !a.is_active) return false;
      if (this.isAdmin()) return true;
      if (!Array.isArray(a.allowed_emails) || a.allowed_emails.length === 0) return true;

      const normalizedAllowed = a.allowed_emails.map(e => String(e).toLowerCase().trim());
      return Boolean(email) && normalizedAllowed.includes(email);
    });

    this.accounts = visibleAccounts.map(a => new Account(a));

    // 2. Filter transactions belonging to accessible accounts
    const visibleAccountIds = new Set(this.accounts.map(a => a.id));
    const visibleTxs = (this.allTransactions || []).filter(t => t && visibleAccountIds.has(t.account_id));

    this.transactions = visibleTxs.map(t => new Transaction(t));
  }

  /**
   * Determines user role based on verified email and settings mapping.
   */
  getUserRole(email) {
    if (!email) return 'viewer';
    const emailLower = String(email).toLowerCase().trim();

    // 1. Master admin check
    const masterAdmins = ['neto_gurgel@hotmail.com', 'alcides@lumen.com.br'];
    if (masterAdmins.includes(emailLower)) {
      return 'admin';
    }

    // 2. Explicit settings role mapping
    const rolesMap = (this.settings && this.settings.user_roles) || {};
    if (rolesMap[emailLower]) {
      return rolesMap[emailLower];
    }

    // 3. Exact default editor check for Paula (no broad substring matching)
    if (emailLower === 'paula@lumen.com.br' || emailLower === 'paula@example.com') {
      return 'editor';
    }

    return 'viewer';
  }

  canEdit() {
    return this.userRole === 'admin' || this.userRole === 'editor';
  }

  isAdmin() {
    return this.userRole === 'admin';
  }

  _requireEdit(actionDesc = 'realizar esta operação') {
    if (!this.canEdit()) {
      throw new Error(`Permissão negada: seu perfil (Leitor) não pode ${actionDesc}.`);
    }
  }

  _requireAdmin(actionDesc = 'realizar esta operação administrativa') {
    if (!this.isAdmin()) {
      throw new Error(`Permissão negada: apenas administradores podem ${actionDesc}.`);
    }
  }

  /**
   * Intercepts critical actions with a UAC password prompt for admins.
   */
  requestAdminAuthorization(actionName, onSuccess) {
    if (!this.isAdmin()) {
      alert(`Acesso negado: A ação "${actionName}" requer permissões de Administrador.`);
      return;
    }

    const uacModal = document.getElementById("uac-modal");
    const uacActionName = document.getElementById("uac-action-name");
    const uacForm = document.getElementById("uac-form");
    const uacPasswordInput = document.getElementById("uac-password");
    const uacCancelBtn = document.getElementById("uac-cancel-btn");

    const runCallbackSafely = async () => {
      try {
        await onSuccess();
      } catch (err) {
        console.error(`Erro ao executar ação UAC "${actionName}":`, err);
        alert("Erro ao executar operação: " + (err && err.message ? err.message : err));
      }
    };

    if (!uacModal) {
      const pass = prompt(`Confirmação de segurança UAC: Digite a senha mestra de administração para autorizar a ação "${actionName}":`);
      const expected = this.settings.admin_master_password || "admin123";
      if (pass === expected) {
        runCallbackSafely();
      } else if (pass !== null) {
        alert("Acesso negado: Senha mestra incorreta.");
      }
      return;
    }

    uacActionName.textContent = actionName;
    uacPasswordInput.value = "";
    uacModal.classList.add("active");
    uacPasswordInput.focus();

    const cleanup = () => {
      uacModal.classList.remove("active");
      uacForm.onsubmit = null;
      uacCancelBtn.onclick = null;
    };

    uacForm.onsubmit = (e) => {
      e.preventDefault();
      const typedPassword = uacPasswordInput.value;
      const expected = this.settings.admin_master_password || "admin123";

      if (typedPassword === expected) {
        cleanup();
        runCallbackSafely();
      } else {
        alert("Senha incorreta. Acesso negado pelo UAC.");
        uacPasswordInput.value = "";
        uacPasswordInput.focus();
      }
    };

    uacCancelBtn.onclick = () => {
      cleanup();
    };
  }

  /**
   * Serializes a Transaction instance cleanly to a plain storage object.
   */
  _serializeTransaction(t, rawExisting = null) {
    return {
      ...(rawExisting || {}),
      id: t.id,
      version: t.version,
      account_id: t.account_id,
      category_id: t.category_id,
      description: t.description,
      amount: t.amount,
      date: t.date,
      status: t.status,
      is_active: t.is_active,
      is_deleted: t.is_deleted,
      parent_id: t.parent_id !== undefined ? t.parent_id : (rawExisting ? rawExisting.parent_id : null),
      import_batch_id: t.import_batch_id !== undefined ? t.import_batch_id : null,
      replaced_by_version: t.replaced_by_version !== undefined ? t.replaced_by_version : null,
      member: t.member,
      created_at: t.created_at,
      updated_at: t.updated_at || (rawExisting ? rawExisting.updated_at : new Date().toISOString()),
      created_by_user: t.created_by_user !== undefined ? t.created_by_user : (rawExisting ? rawExisting.created_by_user : null),
      ...(t.user_id ? { user_id: t.user_id } : {})
    };
  }

  /**
   * Saves the current memory state back to persistent storage.
   * Preserves original updated_at timestamps on untouched records and commits
   * allAccounts/allTransactions only after persistence succeeds.
   */
  async save(options = {}) {
    this._requireEdit('salvar alterações');

    // 1. Stage merged accounts (preserving updated_at)
    const activeAccMap = new Map(this.accounts.map(a => [a.id, a]));
    const mergedAccounts = (this.allAccounts || []).map(rawA => {
      if (activeAccMap.has(rawA.id)) {
        const accObj = activeAccMap.get(rawA.id);
        return {
          ...rawA,
          name: accObj.name,
          initial_balance: accObj.initial_balance,
          is_active: accObj.is_active,
          allowed_emails: accObj.allowed_emails,
          updated_at: accObj.updated_at || rawA.updated_at
        };
      }
      return rawA;
    });

    const existingRawAccIds = new Set((this.allAccounts || []).map(a => a.id));
    this.accounts.forEach(acc => {
      if (!existingRawAccIds.has(acc.id)) {
        mergedAccounts.push({
          id: acc.id,
          name: acc.name,
          initial_balance: acc.initial_balance,
          is_active: acc.is_active,
          allowed_emails: acc.allowed_emails,
          created_at: acc.created_at,
          updated_at: acc.updated_at,
          created_by_user: acc.created_by_user
        });
      }
    });

    // 2. Stage merged transactions (preserving original updated_at timestamps!)
    const activeTxMap = new Map(this.transactions.map(t => [`${t.id}-${t.version}`, t]));
    const mergedTransactions = (this.allTransactions || []).map(rawT => {
      const key = `${rawT.id}-${rawT.version}`;
      if (activeTxMap.has(key)) {
        return this._serializeTransaction(activeTxMap.get(key), rawT);
      }
      return rawT;
    });

    const existingRawTxKeys = new Set((this.allTransactions || []).map(t => `${t.id}-${t.version}`));
    this.transactions.forEach(t => {
      const key = `${t.id}-${t.version}`;
      if (!existingRawTxKeys.has(key)) {
        mergedTransactions.push(this._serializeTransaction(t));
      }
    });

    // Persist FIRST before committing merged arrays in memory
    if (this.storage) {
      await this.storage.saveData({
        accounts: mergedAccounts,
        categories: this.categories,
        transactions: mergedTransactions,
        batches: this.batches,
        scenarios: this.scenarios,
        scenario_items: this.scenarioItems,
        settings: this.settings,
        syncSettings: Boolean(options.syncSettings),
        isAdmin: this.isAdmin()
      });
    }

    this.allAccounts = mergedAccounts;
    this.allTransactions = mergedTransactions;
    this.filterVisibleData();
  }

  /**
   * Updates the couple names in settings
   */
  async updateCoupleNames(names) {
    this._requireEdit('alterar o nome do casal');
    this.settings.couple_names = names ? names.trim() : "Paula & Alcides";
    await this.save({ syncSettings: true });
  }

  // --- Account Management ---

  addAccount({ name, initial_balance, allowed_emails = [] }) {
    this._requireEdit('criar contas');
    const normName = normalizeName(name);
    const existing = this.allAccounts.find(a => normalizeName(a.name) === normName && a.is_active) ||
                     this.accounts.find(a => normalizeName(a.name) === normName && a.is_active);
    if (existing) {
      throw new Error(`Uma conta ativa com o nome "${name}" já existe.`);
    }

    const account = new Account({
      name,
      initial_balance,
      created_by_user: this.currentUserEmail,
      allowed_emails
    });
    account.validate();
    this.accounts.push(account);
    return account;
  }

  deleteAccount(id) {
    this._requireEdit('excluir contas');
    const account = this.accounts.find(a => a.id === id);
    if (!account) throw new Error("Conta não encontrada.");

    // Check active transactions across full database (including hidden/unfiltered)
    const activeTxsVisible = this.getActiveTransactions().filter(t => t.account_id === id);
    const activeTxsAll = this._getEffectiveTransactionsFrom(this.allTransactions).filter(t => t.account_id === id);
    if (activeTxsVisible.length > 0 || activeTxsAll.length > 0) {
      throw new Error("Não é possível excluir uma conta que possui transações ativas associadas.");
    }

    // Check draft scenario items referencing this account
    const draftScenarioRefs = this.scenarioItems.filter(i => i.status === 'draft' && i.account_id === id);
    if (draftScenarioRefs.length > 0) {
      throw new Error("Não é possível excluir uma conta referenciada por itens em rascunho nos Cenários.");
    }

    account.is_active = false;
    account.updated_at = new Date().toISOString();
  }

  // --- Category Management ---

  addCategory({ name, type }) {
    this._requireEdit('criar categorias');
    const normName = normalizeName(name);
    const existing = this.categories.find(
      c => normalizeName(c.name) === normName && c.type === type && c.is_active
    );
    if (existing) {
      throw new Error(`Uma categoria ativa com o nome "${name}" e mesmo tipo já existe.`);
    }

    const category = new Category({ name, type, created_by_user: this.currentUserEmail });
    category.validate();
    this.categories.push(category);
    return category;
  }

  deleteCategory(id) {
    this._requireEdit('excluir categorias');
    const category = this.categories.find(c => c.id === id);
    if (!category) throw new Error("Categoria não encontrada.");

    // Check active transactions across full database (including hidden accounts)
    const activeTxsVisible = this.getActiveTransactions().filter(t => t.category_id === id);
    const activeTxsAll = this._getEffectiveTransactionsFrom(this.allTransactions).filter(t => t.category_id === id);
    if (activeTxsVisible.length > 0 || activeTxsAll.length > 0) {
      throw new Error("Não é possível excluir uma categoria que possui transações ativas associadas.");
    }

    // Check draft scenario items referencing this category
    const draftScenarioRefs = this.scenarioItems.filter(i => i.status === 'draft' && i.category_id === id);
    if (draftScenarioRefs.length > 0) {
      throw new Error("Não é possível excluir uma categoria referenciada por itens em rascunho nos Cenários.");
    }

    category.is_active = false;
  }

  // --- Transaction Operations (Versioned) ---

  _validateAmountMatchesCategory(amount, category) {
    if (!category) return;
    if (category.type === 'income' && amount < 0) {
      throw new Error(`A categoria "${category.name}" é de Receita e exige valor positivo.`);
    }
    if (category.type === 'expense' && amount > 0) {
      throw new Error(`A categoria "${category.name}" é de Despesa e exige valor negativo.`);
    }
  }

  /**
   * Adds a new transaction (Version 1).
   */
  addTransaction({ account_id, category_id, description, amount, date, status, member }) {
    this._requireEdit('criar lançamentos');
    const acc = this.accounts.find(a => a.id === account_id && a.is_active);
    if (!acc) throw new Error("A conta selecionada é inválida ou inativa.");

    const cat = this.categories.find(c => c.id === category_id && c.is_active);
    if (!cat) throw new Error("A categoria selecionada é inválida ou inativa.");

    const tx = new Transaction({
      account_id,
      category_id,
      description,
      amount,
      date,
      status,
      version: 1,
      is_active: true,
      member: member || 'Casal',
      created_by_user: this.currentUserEmail
    });

    tx.validate();
    this._validateAmountMatchesCategory(tx.amount, cat);

    this.transactions.push(tx);
    return tx;
  }

  /**
   * Updates an existing transaction by creating a new version.
   */
  updateTransaction(id, updatedFields) {
    this._requireEdit('editar lançamentos');
    const activeTx = this.getActiveTransaction(id);
    if (!activeTx) {
      throw new Error("Transação ativa não encontrada para edição.");
    }

    const targetAccountId = updatedFields.account_id !== undefined ? updatedFields.account_id : activeTx.account_id;
    const targetCategoryId = updatedFields.category_id !== undefined ? updatedFields.category_id : activeTx.category_id;

    const accountChanged = updatedFields.account_id !== undefined && updatedFields.account_id !== activeTx.account_id;
    const categoryChanged = updatedFields.category_id !== undefined && updatedFields.category_id !== activeTx.category_id;

    if (accountChanged) {
      const acc = this.accounts.find(a => a.id === targetAccountId && a.is_active);
      if (!acc) throw new Error("A nova conta selecionada é inválida ou inativa.");
    }

    const targetCat = this.categories.find(c => c.id === targetCategoryId);
    if (categoryChanged) {
      if (!targetCat || !targetCat.is_active) throw new Error("A nova categoria selecionada é inválida ou inativa.");
    }

    const nowIso = new Date().toISOString();
    const newVersionTx = activeTx.createNewVersion({
      ...updatedFields,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });
    newVersionTx.validate();

    const signChanged = Math.sign(newVersionTx.amount) !== Math.sign(activeTx.amount);
    if (targetCat && (categoryChanged || signChanged)) {
      this._validateAmountMatchesCategory(newVersionTx.amount, targetCat);
    }

    // Inactivate old version with timestamp <= newVersionTx.updated_at
    activeTx.is_active = false;
    activeTx.replaced_by_version = newVersionTx.version;
    activeTx.updated_at = nowIso;

    this.transactions.push(newVersionTx);
    return newVersionTx;
  }

  /**
   * Soft-deletes a transaction, creating a deleted version while deactivating the old one.
   */
  deleteTransaction(id) {
    this._requireEdit('excluir lançamentos');
    const activeTx = this.getActiveTransaction(id);
    if (!activeTx) {
      throw new Error("Transação ativa não encontrada para exclusão.");
    }

    const nowIso = new Date().toISOString();
    const deletedTx = activeTx.createNewVersion({
      is_deleted: true,
      is_active: false,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });

    activeTx.is_active = false;
    activeTx.replaced_by_version = deletedTx.version;
    activeTx.updated_at = nowIso;

    this.transactions.push(deletedTx);
    return deletedTx;
  }

  /**
   * Restores the latest soft-deleted version of a transaction from the trash bin.
   */
  restoreTransaction(id) {
    this._requireEdit('restaurar lançamentos');
    if (this.getActiveTransaction(id)) {
      throw new Error(`Transação ${id} já possui uma versão ativa.`);
    }

    // Always pick the highest version of this logical transaction
    const versions = this.transactions
      .filter(t => t.id === id)
      .sort((a, b) => b.version - a.version);
    const deletedTx = versions[0];

    if (!deletedTx || !deletedTx.is_deleted || deletedTx.replaced_by_version !== null) {
      throw new Error(`Transação ${id} não encontrada na lixeira.`);
    }

    const acc = this.accounts.find(a => a.id === deletedTx.account_id && a.is_active);
    if (!acc) {
      throw new Error("Não é possível restaurar: a conta associada foi desativada ou não está acessível.");
    }
    const cat = this.categories.find(c => c.id === deletedTx.category_id && c.is_active);
    if (!cat) {
      throw new Error("Não é possível restaurar: a categoria associada foi desativada.");
    }

    const nowIso = new Date().toISOString();
    const restoredTx = deletedTx.createNewVersion({
      is_deleted: false,
      is_active: true,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });

    deletedTx.replaced_by_version = restoredTx.version;
    deletedTx.updated_at = nowIso;

    this.transactions.push(restoredTx);
    return restoredTx;
  }

  /**
   * Resolves the single highest-version active, non-deleted record per logical transaction ID.
   * Prevents double-counting even if corrupted data ever has two rows with is_active=true.
   */
  _getEffectiveTransactionsFrom(txList) {
    const latestById = new Map();
    for (const t of (txList || [])) {
      if (!t || !t.id) continue;
      const existing = latestById.get(t.id);
      if (!existing || t.version > existing.version) {
        latestById.set(t.id, t);
      }
    }
    const result = [];
    for (const tx of latestById.values()) {
      if (tx.is_active && !tx.is_deleted) {
        result.push(tx);
      }
    }
    return result;
  }

  getActiveTransactions() {
    return this._getEffectiveTransactionsFrom(this.transactions);
  }

  getActiveTransaction(id) {
    const versions = this.transactions
      .filter(t => t.id === id)
      .sort((a, b) => b.version - a.version);
    const latest = versions[0];
    if (latest && latest.is_active && !latest.is_deleted) {
      return latest;
    }
    return undefined;
  }

  getTransactionHistory(id) {
    return this.transactions
      .filter(t => t.id === id)
      .sort((a, b) => a.version - b.version);
  }

  getPendingPlannedTransactions(today) {
    return this.getActiveTransactions().filter(t => t.status === 'planned' && t.date <= today);
  }

  /**
   * Finds a likely matching planned transaction for a given CSV row (scoped to accessible accounts).
   */
  findMatchingPlannedTransaction(row, alreadyMatchedPlannedIds = []) {
    const acc = this.accounts.find(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
    if (!acc) return undefined;

    const expectedType = Number(row.amount) > 0 ? 'income' : 'expense';
    const cat =
      this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.type === expectedType && c.is_active) ||
      this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.is_active);
    if (!cat) return undefined;

    const rowAmount = Number(row.amount);
    const rowDateStr = row.date;
    const rowMonth = rowDateStr.substring(0, 7);

    const genericStopwords = new Set([
      'conta', 'fatura', 'cartao', 'pagamento', 'parcela', 'mensal', 'compra',
      'debito', 'credito', 'transferencia', 'pix', 'valor', 'saldo', 'despesa', 'receita'
    ]);

    return this.getActiveTransactions().find(t => {
      if (t.status !== 'planned') return false;
      if (t.account_id !== acc.id) return false;
      if (t.category_id !== cat.id) return false;
      if (alreadyMatchedPlannedIds.includes(t.id)) return false;

      if (rowMonth !== t.date.substring(0, 7)) return false;

      const diffDays = Math.abs(FinancialEngine.daysBetween(rowDateStr, t.date));
      if (diffDays > 5) return false;

      const tAmount = Number(t.amount || 0);
      if (Math.sign(tAmount) !== Math.sign(rowAmount)) return false;

      const tolerance = Math.abs(rowAmount) * 0.20;
      if (Math.abs(tAmount - rowAmount) <= tolerance) return true;

      // Fuzzy description match excluding generic financial stopwords
      const cleanWords = (str) =>
        normalizeName(str)
          .replace(/[^a-z0-9\s]/g, "")
          .split(/\s+/)
          .filter(word => word.length > 3 && !genericStopwords.has(word));

      const rowWords = cleanWords(row.description);
      const tWords = cleanWords(t.description);
      return rowWords.some(w => tWords.includes(w));
    });
  }

  findMatchingDuplicateTransaction(row, todayStr, alreadyMatchedDuplicateIds = []) {
    const acc = this.accounts.find(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
    if (!acc) return undefined;

    const expectedType = Number(row.amount) > 0 ? 'income' : 'expense';
    const cat =
      this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.type === expectedType && c.is_active) ||
      this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.is_active);
    if (!cat) return undefined;

    const rowAmountCents = FinancialEngine.toCents(row.amount);
    const rowDateStr = row.date;
    const rowMonth = rowDateStr.substring(0, 7);
    const rowStatus = row.date <= todayStr ? 'confirmed' : 'planned';

    return this.getActiveTransactions().find(t => {
      if (t.status !== rowStatus) return false;
      if (t.account_id !== acc.id) return false;
      if (t.category_id !== cat.id) return false;
      if (alreadyMatchedDuplicateIds.includes(t.id)) return false;

      if (rowMonth !== t.date.substring(0, 7)) return false;

      const diffDays = Math.abs(FinancialEngine.daysBetween(rowDateStr, t.date));
      if (diffDays > 3) return false;

      if (FinancialEngine.toCents(t.amount) !== rowAmountCents) return false;

      const rowDesc = normalizeName(row.description);
      const tDesc = normalizeName(t.description);
      return rowDesc === tDesc || rowDesc.includes(tDesc) || tDesc.includes(rowDesc);
    });
  }

  /**
   * Reconciles a planned transaction by updating it to confirmed and setting final values.
   */
  reconcileTransaction(id, { amount, date, description, status, import_batch_id }) {
    this._requireEdit('conciliar lançamentos');
    const activeTx = this.getActiveTransaction(id);
    if (!activeTx) {
      throw new Error("Transação planejada ativa não encontrada para conciliação.");
    }
    if (activeTx.status !== 'planned') {
      throw new Error("Apenas transações com status 'Planejado' podem ser reconciliadas.");
    }

    const nowIso = new Date().toISOString();
    const updatedFields = {
      status: status || 'confirmed',
      amount: amount !== undefined ? amount : activeTx.amount,
      date: date !== undefined ? date : activeTx.date,
      description: description !== undefined ? description : activeTx.description,
      import_batch_id: import_batch_id !== undefined ? import_batch_id : activeTx.import_batch_id,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    };

    const newVersionTx = activeTx.createNewVersion(updatedFields);
    newVersionTx.validate();

    // Inactivate old version without overwriting original created_by_user
    activeTx.is_active = false;
    activeTx.replaced_by_version = newVersionTx.version;
    activeTx.updated_at = nowIso;

    this.transactions.push(newVersionTx);
    return newVersionTx;
  }

  // --- CSV Batch Import and Rollback ---

  /**
   * Atomically imports a CSV batch: validates all rows before mutating in-memory collections.
   */
  async importTransactions(csvText, filename, todayStr, reconciliations = {}, ignoredRowNums = []) {
    this._requireEdit('importar extratos CSV');

    const parsed = CsvParser.parse(csvText);
    if (parsed.errors.length > 0) {
      return { success: false, errors: parsed.errors };
    }

    const duplicateBatch = this.batches.find(
      b => b.filename.toLowerCase() === filename.toLowerCase() && b.status === 'active'
    );
    if (duplicateBatch) {
      return {
        success: false,
        errors: [`O arquivo "${filename}" já foi importado anteriormente e está ativo. Para importá-lo novamente, reverta o lote anterior na aba de auditoria.`]
      };
    }

    const rowsToProcess = parsed.transactions.filter(row => !ignoredRowNums.includes(row.row));
    if (rowsToProcess.length === 0) {
      return {
        success: false,
        errors: ['Nenhuma linha selecionada para importação.']
      };
    }

    // Pre-validate reconciliation targets (no duplicate reconciliation target within the same batch)
    const usedReconcileTargets = new Set();
    for (const row of rowsToProcess) {
      const targetId = reconciliations[row.row];
      if (targetId) {
        if (usedReconcileTargets.has(targetId)) {
          return {
            success: false,
            errors: [`Linha ${row.row}: a transação planejada selecionada já está sendo conciliada por outra linha deste CSV.`]
          };
        }
        const targetTx = this.getActiveTransaction(targetId);
        if (!targetTx || targetTx.status !== 'planned') {
          return {
            success: false,
            errors: [`Linha ${row.row}: a transação planejada selecionada para conciliação não está mais ativa/planejada.`]
          };
        }
        usedReconcileTargets.add(targetId);
      }
    }

    const batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const stagedAccounts = [];
    const stagedCategories = [];
    const stagedNewTxs = [];
    const stagedReconciles = [];
    const txIdsInBatch = [];

    const resolveOrStageAccount = (name) => {
      const normName = normalizeName(name);
      // Scope strictly to accessible accounts (+ newly staged accounts)
      let acc =
        this.accounts.find(a => normalizeName(a.name) === normName && a.is_active) ||
        stagedAccounts.find(a => normalizeName(a.name) === normName && a.is_active);
      if (!acc) {
        // Prevent silent collision with a hidden restricted account
        const hiddenCollision = this.allAccounts.find(a => normalizeName(a.name) === normName && a.is_active);
        if (hiddenCollision && !this.isAdmin()) {
          throw new Error(`A conta "${name}" não está acessível para o seu perfil.`);
        }
        acc = new Account({
          name,
          initial_balance: 0,
          created_by_user: this.currentUserEmail
        });
        acc.validate();
        stagedAccounts.push(acc);
      }
      return acc.id;
    };

    const resolveOrStageCategory = (name, amount) => {
      const normName = normalizeName(name);
      const expectedType = amount > 0 ? 'income' : 'expense';
      let cat =
        this.categories.find(c => normalizeName(c.name) === normName && c.type === expectedType && c.is_active) ||
        stagedCategories.find(c => normalizeName(c.name) === normName && c.type === expectedType && c.is_active);
      if (!cat) {
        cat = new Category({
          name,
          type: expectedType,
          created_by_user: this.currentUserEmail
        });
        cat.validate();
        stagedCategories.push(cat);
      }
      return cat.id;
    };

    // Stage and validate every row BEFORE mutating live arrays
    try {
      for (const row of rowsToProcess) {
        const status = row.date <= todayStr ? 'confirmed' : 'planned';
        const reconciledTxId = reconciliations[row.row];

        if (reconciledTxId) {
          stagedReconciles.push({
            id: reconciledTxId,
            fields: {
              amount: row.amount,
              date: row.date,
              description: row.description,
              status,
              import_batch_id: batchId
            }
          });
          txIdsInBatch.push(reconciledTxId);
        } else {
          const account_id = resolveOrStageAccount(row.accountName);
          const category_id = resolveOrStageCategory(row.categoryName, row.amount);
          const tx = new Transaction({
            account_id,
            category_id,
            description: row.description,
            amount: row.amount,
            date: row.date,
            status,
            version: 1,
            is_active: true,
            import_batch_id: batchId,
            member: row.member || 'Casal',
            created_by_user: this.currentUserEmail
          });
          tx.validate();
          stagedNewTxs.push(tx);
          txIdsInBatch.push(tx.id);
        }
      }
    } catch (err) {
      return { success: false, errors: [err.message] };
    }

    // Commit staged entities atomically
    this.accounts.push(...stagedAccounts);
    this.categories.push(...stagedCategories);
    for (const rec of stagedReconciles) {
      this.reconcileTransaction(rec.id, rec.fields);
    }
    this.transactions.push(...stagedNewTxs);

    const batch = {
      id: batchId,
      filename,
      imported_at: new Date().toISOString(),
      status: 'active',
      transaction_ids: txIdsInBatch,
      created_by_user: this.currentUserEmail
    };
    this.batches.push(batch);

    await this.save();

    return {
      success: true,
      batchId,
      count: txIdsInBatch.length
    };
  }

  /**
   * Rolls back a CSV batch import using append-only versioning (no version collisions,
   * explicit state reload in Supabase mode, and visible-data sync in offline mode).
   */
  async rollbackImportBatch(batchId) {
    this._requireEdit('reverter lotes de importação');
    const batch = this.batches.find(b => b.id === batchId);
    if (!batch) throw new Error("Lote de importação não encontrado.");
    if (batch.status === 'rolled_back') throw new Error("Este lote de importação já foi revertido.");

    // 1. Supabase Cloud mode: execute atomic RPC and explicitly reload fresh state
    if (this.storage && this.storage.isUsingSupabase && this.storage.supabase) {
      await this.storage.rollbackImportBatch(batchId, this.currentUserEmail);
      await this.init();
      return;
    }

    // 2. Offline / Local / OneDrive mode (append-only versioning, zero in-place v1 reactivation)
    const nowIso = new Date().toISOString();
    const txIdSet = new Set(batch.transaction_ids || []);
    // Also include any transaction carrying import_batch_id === batchId
    for (const t of this.allTransactions) {
      if (t.import_batch_id === batchId) txIdSet.add(t.id);
    }

    for (const txId of txIdSet) {
      const versions = this.allTransactions
        .filter(t => t.id === txId)
        .sort((a, b) => b.version - a.version);
      const latest = versions[0];
      if (!latest || latest.is_deleted) continue;

      const nextVersion = latest.version + 1;

      // Find latest version strictly prior to this batch (reconciled planned transaction)
      const preBatchVersion = versions.find(
        v => v.version < latest.version && (v.import_batch_id || '') !== batchId
      );

      // Deactivate latest version
      latest.is_active = false;
      latest.replaced_by_version = nextVersion;
      latest.updated_at = nowIso;

      if (preBatchVersion) {
        // Append new active version restoring pre-batch planned state (no v1 collision!)
        this.allTransactions.push({
          ...preBatchVersion,
          version: nextVersion,
          is_active: true,
          is_deleted: false,
          replaced_by_version: null,
          updated_at: nowIso,
          created_by_user: this.currentUserEmail
        });
      } else {
        // Append new soft-deleted version
        this.allTransactions.push({
          ...latest,
          version: nextVersion,
          is_active: false,
          is_deleted: true,
          replaced_by_version: null,
          updated_at: nowIso,
          created_by_user: this.currentUserEmail
        });
      }
    }

    batch.status = 'rolled_back';
    batch.created_by_user = this.currentUserEmail;

    // Synchronize this.transactions with updated this.allTransactions BEFORE save()
    this.filterVisibleData();
    await this.save();
  }

  // --- Scenarios Management (Projetos Hipotéticos) ---

  getScenarios(includeArchived = false) {
    if (includeArchived) return this.scenarios;
    return this.scenarios.filter(s => !s.archived_at);
  }

  getScenarioById(id) {
    return this.scenarios.find(s => s.id === id) || null;
  }

  getScenarioItems(scenarioId) {
    return this.scenarioItems.filter(i => i.scenario_id === scenarioId);
  }

  calculateScenarioTotal(scenarioId) {
    const items = this.getScenarioItems(scenarioId);
    let incomeCents = 0;
    let expenseCents = 0;
    let draftNetCents = 0;
    let materializedNetCents = 0;
    let draftCount = 0;
    let materializedCount = 0;

    items.forEach(item => {
      const c = FinancialEngine.toCents(item.amount);
      const signedCents = item.type === 'income' ? c : -c;
      if (item.type === 'income') incomeCents += c;
      else expenseCents += c;

      if (item.status === 'materialized') {
        materializedCount++;
        materializedNetCents += signedCents;
      } else {
        draftCount++;
        draftNetCents += signedCents;
      }
    });

    return {
      netTotal: FinancialEngine.fromCents(incomeCents - expenseCents),
      incomeTotal: FinancialEngine.fromCents(incomeCents),
      expenseTotal: FinancialEngine.fromCents(expenseCents),
      draftNetTotal: FinancialEngine.fromCents(draftNetCents),
      materializedNetTotal: FinancialEngine.fromCents(materializedNetCents),
      draftCount,
      materializedCount,
      totalItems: items.length
    };
  }

  /**
   * Ponte 1: Justaposição com o caixa projetado operacional (leitura pura).
   * Soma apenas itens em rascunho ('draft') sobre o caixa real (que já inclui itens promovidos),
   * eliminando dupla contagem de itens materializados e removendo limite fixo "2026-01-01".
   */
  calculateScenarioJuxtaposition(scenarioId) {
    const scenario = this.getScenarioById(scenarioId);
    if (!scenario) return null;

    const items = this.getScenarioItems(scenarioId);
    if (items.length === 0) {
      return {
        hasItems: false,
        scenarioNetTotal: 0,
        draftNetTotal: 0,
        materializedNetTotal: 0,
        targetDate: null,
        projectedCashOnTargetDate: 0,
        hypotheticalBalance: 0,
        timeline: []
      };
    }

    const totals = this.calculateScenarioTotal(scenarioId);
    const uniqueDates = Array.from(new Set(items.map(i => i.date).filter(Boolean))).sort();
    const startCalcDate = uniqueDates[0] || FinancialEngine.formatDate(new Date());
    const targetDate = uniqueDates[uniqueDates.length - 1] || startCalcDate;

    const activeTxs = this.getActiveTransactions();
    const dailyBalances = FinancialEngine.calculateDailyBalances(
      this.accounts,
      activeTxs,
      startCalcDate,
      targetDate
    );

    let cumulativeDraftCents = 0;
    const timeline = uniqueDates.map(date => {
      const dayItems = items.filter(i => i.date === date);
      const dayDraftItems = dayItems.filter(i => i.status !== 'materialized');

      let dayIncomeCents = 0;
      let dayExpenseCents = 0;
      dayDraftItems.forEach(i => {
        const c = FinancialEngine.toCents(i.amount);
        if (i.type === 'income') dayIncomeCents += c;
        else dayExpenseCents += c;
      });

      const dayNetCents = dayIncomeCents - dayExpenseCents;
      cumulativeDraftCents += dayNetCents;

      const realBalanceCents = dailyBalances[date] ? FinancialEngine.toCents(dailyBalances[date].balance) : 0;
      const hypotheticalBalanceCents = realBalanceCents + cumulativeDraftCents;

      return {
        date,
        items: dayItems,
        dayIncome: FinancialEngine.fromCents(dayIncomeCents),
        dayExpense: FinancialEngine.fromCents(dayExpenseCents),
        dayNet: FinancialEngine.fromCents(dayNetCents),
        cumulativeNet: FinancialEngine.fromCents(cumulativeDraftCents),
        realBalance: FinancialEngine.fromCents(realBalanceCents),
        hypotheticalBalance: FinancialEngine.fromCents(hypotheticalBalanceCents),
        isAlert: hypotheticalBalanceCents < 0
      };
    });

    const projectedCashCents = dailyBalances[targetDate] ? FinancialEngine.toCents(dailyBalances[targetDate].balance) : 0;
    const hypotheticalBalanceCents = projectedCashCents + FinancialEngine.toCents(totals.draftNetTotal);

    return {
      hasItems: true,
      scenarioNetTotal: totals.netTotal,
      draftNetTotal: totals.draftNetTotal,
      materializedNetTotal: totals.materializedNetTotal,
      incomeTotal: totals.incomeTotal,
      expenseTotal: totals.expenseTotal,
      targetDate,
      projectedCashOnTargetDate: FinancialEngine.fromCents(projectedCashCents),
      hypotheticalBalance: FinancialEngine.fromCents(hypotheticalBalanceCents),
      timeline
    };
  }

  async addScenario({ name, description }) {
    this._requireEdit('criar cenários');
    const scenario = new Scenario({
      name,
      description,
      created_by_user: this.currentUserEmail
    });
    scenario.validate();
    this.scenarios.push(scenario);
    await this.save();
    return scenario;
  }

  async updateScenario(id, { name, description }) {
    this._requireEdit('editar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    if (name !== undefined) scenario.name = name.trim();
    if (description !== undefined) scenario.description = description.trim();
    scenario.updated_at = new Date().toISOString();
    scenario.validate();
    await this.save();
    return scenario;
  }

  async archiveScenario(id) {
    this._requireEdit('arquivar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    scenario.archived_at = new Date().toISOString();
    scenario.updated_at = new Date().toISOString();
    await this.save();
    return scenario;
  }

  async unarchiveScenario(id) {
    this._requireEdit('desarquivar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    scenario.archived_at = null;
    scenario.updated_at = new Date().toISOString();
    await this.save();
    return scenario;
  }

  async deleteScenario(id) {
    this._requireEdit('excluir cenários');
    if (this.storage && typeof this.storage.deleteScenario === 'function') {
      await this.storage.deleteScenario(id);
    }
    this.scenarios = this.scenarios.filter(s => s.id !== id);
    this.scenarioItems = this.scenarioItems.filter(i => i.scenario_id !== id);
    await this.save();
  }

  async addScenarioItem(itemData) {
    this._requireEdit('adicionar itens de cenário');
    const scenario = this.getScenarioById(itemData.scenario_id);
    if (!scenario) throw new Error("Cenário associado não encontrado.");
    if (scenario.archived_at) throw new Error("Não é possível adicionar itens a um cenário arquivado.");

    const item = new ScenarioItem({
      ...itemData,
      created_by_user: this.currentUserEmail
    });
    item.validate();
    this.scenarioItems.push(item);
    await this.save();
    return item;
  }

  async updateScenarioItem(id, fields) {
    this._requireEdit('editar itens de cenário');
    const item = this.scenarioItems.find(i => i.id === id);
    if (!item) throw new Error("Item do cenário não encontrado.");

    if (item.status === 'materialized') {
      throw new Error("Itens promovidos (materialized) não podem ter seus valores/datas alterados.");
    }

    const candidate = new ScenarioItem({
      ...item,
      ...(fields.description !== undefined ? { description: fields.description } : {}),
      ...(fields.amount !== undefined ? { amount: fields.amount } : {}),
      ...(fields.type !== undefined ? { type: fields.type } : {}),
      ...(fields.date !== undefined ? { date: fields.date } : {}),
      ...(fields.category_id !== undefined ? { category_id: fields.category_id } : {}),
      ...(fields.account_id !== undefined ? { account_id: fields.account_id } : {}),
      ...(fields.member !== undefined ? { member: fields.member } : {}),
      updated_at: new Date().toISOString()
    });
    candidate.validate();

    Object.assign(item, candidate);
    await this.save();
    return item;
  }

  async deleteScenarioItem(id) {
    this._requireEdit('excluir itens de cenário');
    if (this.storage && typeof this.storage.deleteScenarioItem === 'function') {
      await this.storage.deleteScenarioItem(id);
    }
    this.scenarioItems = this.scenarioItems.filter(i => i.id !== id);
    await this.save();
  }

  /**
   * Validates and builds a promoted operational transaction for a scenario item without mutating state.
   */
  _prepareScenarioPromotion(item, { account_id, category_id, member, date, amount, description } = {}, todayStr) {
    if (!item) throw new Error("Item de cenário não encontrado.");
    if (item.status === 'materialized') {
      throw new Error(`O item "${item.description}" já foi promovido para o fluxo operacional.`);
    }

    const scenario = this.getScenarioById(item.scenario_id);
    if (scenario && scenario.archived_at) {
      throw new Error("Não é possível promover itens de um cenário arquivado.");
    }

    const finalAccountId = account_id || item.account_id;
    const finalCategoryId = category_id || item.category_id;
    const finalMember = member || item.member || 'Casal';
    const finalDate = date || item.date;
    const finalAmount = amount !== undefined ? Number(amount) : item.amount;
    const finalDescription = description ? description.trim() : item.description;

    if (!finalAccountId) throw new Error(`O item "${item.description}" precisa de uma Conta operacional.`);
    if (!finalCategoryId) throw new Error(`O item "${item.description}" precisa de uma Categoria operacional.`);

    const acc = this.accounts.find(a => a.id === finalAccountId && a.is_active);
    if (!acc) throw new Error(`A conta selecionada para "${item.description}" é inválida ou inativa.`);

    const cat = this.categories.find(c => c.id === finalCategoryId && c.is_active);
    if (!cat) throw new Error(`A categoria selecionada para "${item.description}" é inválida ou inativa.`);

    if (cat.type !== item.type) {
      throw new Error(`A categoria "${cat.name}" (${cat.type}) é incompatível com o tipo do item "${item.description}" (${item.type}).`);
    }

    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      throw new Error(`O valor para promoção de "${item.description}" deve ser maior que zero.`);
    }

    // Unified today boundary across all entry points: <= today is 'confirmed', > today is 'planned'
    const txStatus = finalDate <= todayStr ? 'confirmed' : 'planned';
    const signedAmount = item.type === 'expense' ? -Math.abs(finalAmount) : Math.abs(finalAmount);

    const tx = new Transaction({
      account_id: finalAccountId,
      category_id: finalCategoryId,
      description: finalDescription,
      amount: signedAmount,
      date: finalDate,
      status: txStatus,
      member: finalMember,
      created_by_user: this.currentUserEmail
    });
    tx.validate();

    return { item, tx };
  }

  /**
   * Ponte 2: Promove um único item de cenário para uma transação operacional real.
   */
  async promoteScenarioItem(itemId, overrides = {}) {
    this._requireEdit('promover itens de cenário');
    const item = this.scenarioItems.find(i => i.id === itemId);
    const todayStr = FinancialEngine.formatDate(new Date());
    const { tx } = this._prepareScenarioPromotion(item, overrides, todayStr);

    const nowIso = new Date().toISOString();
    this.transactions.push(tx);

    item.status = 'materialized';
    item.materialized_transaction_id = tx.id;
    item.valor_orcado = item.amount;
    item.data_orcada = item.date;
    item.updated_at = nowIso;

    await this.save();
    return { transaction: tx, item };
  }

  /**
   * Atomically validates and promotes multiple scenario items in batch.
   */
  async promoteScenarioItemsBatch(itemPromotions) {
    this._requireEdit('promover itens de cenário em lote');
    const todayStr = FinancialEngine.formatDate(new Date());
    const staged = [];

    // 1. Validate ALL items before mutating any in-memory collection
    for (const promo of itemPromotions) {
      const item = this.scenarioItems.find(i => i.id === promo.itemId);
      if (!item || item.status === 'materialized') continue;
      staged.push(this._prepareScenarioPromotion(item, promo, todayStr));
    }

    if (staged.length === 0) return [];

    // 2. Commit all validated items together
    const nowIso = new Date().toISOString();
    const promotedResults = [];
    for (const { item, tx } of staged) {
      this.transactions.push(tx);
      item.status = 'materialized';
      item.materialized_transaction_id = tx.id;
      item.valor_orcado = item.amount;
      item.data_orcada = item.date;
      item.updated_at = nowIso;
      promotedResults.push({ transaction: tx, item });
    }

    await this.save();
    return promotedResults;
  }

  // --- Recurring Series, Batch Monthly Editor & Installment Planner (Phase 2) ---

  /**
   * Builds a valid YYYY-MM-DD clamping day to the last calendar day of the target month
   * (e.g., day 31 in Feb 2026 -> 2026-02-28; Feb 2028 -> 2028-02-29).
   */
  static buildClampedDate(year, month1Based, day) {
    const y = Number(year);
    const m = Number(month1Based);
    const d = Math.max(1, Math.min(31, Number(day) || 1));
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const clampedDay = Math.min(d, lastDay);
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  /**
   * Advances a YYYY-MM string by offsetMonths (can be positive or negative).
   */
  static addMonthsToKey(monthKey, offsetMonths) {
    const [y, m] = monthKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m - 1) + Number(offsetMonths), 1));
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      monthKey: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
    };
  }

  /**
   * Computes canonical series key separating cards/bills by (description, member, category, account, type).
   */
  getRecurringSeriesKey(tx) {
    const type = Number(tx.amount) >= 0 ? 'income' : 'expense';
    return [
      normalizeName(tx.description),
      normalizeName(tx.member || 'Casal'),
      tx.category_id || '',
      tx.account_id || '',
      type
    ].join('||');
  }

  /**
   * Groups active transactions into logical recurring series (credit cards, bills, salaries).
   */
  getRecurringSeries() {
    const activeTxs = this.getActiveTransactions();
    const todayStr = FinancialEngine.formatDate(new Date());
    const map = new Map();

    for (const tx of activeTxs) {
      const key = this.getRecurringSeriesKey(tx);
      if (!map.has(key)) {
        const cat = this.categories.find(c => c.id === tx.category_id);
        const acc = this.accounts.find(a => a.id === tx.account_id);
        map.set(key, {
          key,
          description: tx.description,
          member: tx.member || 'Casal',
          category_id: tx.category_id,
          categoryName: cat ? cat.name : 'Sem Categoria',
          account_id: tx.account_id,
          accountName: acc ? acc.name : 'Sem Conta',
          type: tx.amount >= 0 ? 'income' : 'expense',
          transactions: []
        });
      }
      map.get(key).transactions.push(tx);
    }

    const seriesList = Array.from(map.values()).map(series => {
      series.transactions.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

      // Compute modal (most frequent) due day
      const dayFreq = new Map();
      series.transactions.forEach(t => {
        const d = parseInt((t.date || '').split('-')[2], 10) || 1;
        dayFreq.set(d, (dayFreq.get(d) || 0) + 1);
      });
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
        t => t.status === 'planned' && t.date >= todayStr
      ).length;

      return {
        ...series,
        typicalDay,
        count: series.transactions.length,
        futurePlannedCount,
        lastAmount: lastTx ? Math.abs(lastTx.amount) : 0,
        lastDate: lastTx ? lastTx.date : null
      };
    });

    // Sort: Credit cards first, then series with multiple months, then alphabetically
    seriesList.sort((a, b) => {
      const aIsCard = normalizeName(a.categoryName).includes('cartao') ? 0 : 1;
      const bIsCard = normalizeName(b.categoryName).includes('cartao') ? 0 : 1;
      if (aIsCard !== bIsCard) return aIsCard - bIsCard;
      if ((b.count > 1) !== (a.count > 1)) return b.count > 1 ? 1 : -1;
      return a.description.localeCompare(b.description) || a.member.localeCompare(b.member);
    });

    return seriesList;
  }

  /**
   * Atomically validates and saves batch edits + new monthly creations from the Single-Screen Monthly Grid.
   * Rejects edits to 'confirmed' transactions unless explicitly unlocked via allowConfirmed: true.
   */
  async applyRecurringBatchUpdates(updates = [], creations = []) {
    this._requireEdit('atualizar lançamentos recorrentes em lote');

    if (updates.length === 0 && creations.length === 0) {
      return { updatedCount: 0, createdCount: 0 };
    }

    // 1. Validate ALL updates before mutating state
    const stagedUpdates = [];
    for (const upd of updates) {
      const activeTx = this.getActiveTransaction(upd.txId);
      if (!activeTx) {
        throw new Error(`Transação ${upd.txId} não encontrada ou inativa.`);
      }
      if (activeTx.status === 'confirmed' && !upd.allowConfirmed) {
        throw new Error(`A fatura de ${activeTx.date} ("${activeTx.description}") já está confirmada e travada. Destrave-a explicitamente para alterar.`);
      }

      const nextAmount = upd.amount !== undefined ? Number(upd.amount) : activeTx.amount;
      const nextDate = upd.date !== undefined ? upd.date : activeTx.date;
      if (!Number.isFinite(nextAmount) || nextAmount === 0) {
        throw new Error(`Valor inválido para "${activeTx.description}" em ${nextDate}.`);
      }
      if (!Transaction.isValidCalendarDate(nextDate)) {
        throw new Error(`Data inválida "${nextDate}" para "${activeTx.description}".`);
      }

      const cat = this.categories.find(c => c.id === activeTx.category_id);
      if (cat && Math.sign(nextAmount) !== Math.sign(activeTx.amount)) {
        this._validateAmountMatchesCategory(nextAmount, cat);
      }

      stagedUpdates.push({ txId: upd.txId, amount: nextAmount, date: nextDate });
    }

    // 2. Validate ALL new creations before mutating state
    const stagedCreations = [];
    for (const cr of creations) {
      const acc = this.accounts.find(a => a.id === cr.account_id && a.is_active);
      if (!acc) throw new Error('Conta inválida ou inativa ao criar novo mês.');
      const cat = this.categories.find(c => c.id === cr.category_id && c.is_active);
      if (!cat) throw new Error('Categoria inválida ou inativa ao criar novo mês.');

      const candidate = new Transaction({
        account_id: cr.account_id,
        category_id: cr.category_id,
        description: cr.description,
        amount: Number(cr.amount),
        date: cr.date,
        status: cr.status || 'planned',
        member: cr.member || 'Casal',
        version: 1,
        is_active: true,
        created_by_user: this.currentUserEmail
      });
      candidate.validate();
      this._validateAmountMatchesCategory(candidate.amount, cat);
      stagedCreations.push(candidate);
    }

    // 3. Commit mutations in memory and persist in ONE single save()
    for (const upd of stagedUpdates) {
      this.updateTransaction(upd.txId, { amount: upd.amount, date: upd.date });
    }
    for (const tx of stagedCreations) {
      this.transactions.push(tx);
    }

    await this.save();
    return {
      updatedCount: stagedUpdates.length,
      createdCount: stagedCreations.length
    };
  }

  /**
   * Computes a pure read-only preview of an installment plan (Nx) month by month.
   * Splits total amounts in integer centavos (remainder cents placed on installment #1).
   */
  previewInstallmentPlan({
    seriesKey = null,
    description,
    account_id,
    category_id,
    member = 'Casal',
    type = 'expense',
    inputMode = 'installment', // 'installment' | 'total'
    amount,
    installments,
    startMonth, // 'YYYY-MM'
    dueDay = 1,
    allowConfirmed = false
  }) {
    const numInstallments = parseInt(installments, 10);
    if (!Number.isInteger(numInstallments) || numInstallments < 1 || numInstallments > 60) {
      throw new Error('O número de parcelas deve ser um inteiro entre 1 e 60.');
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('O valor informado deve ser maior que zero.');
    }

    if (!startMonth || !/^\d{4}-\d{2}$/.test(startMonth)) {
      throw new Error('Informe o mês inicial no formato AAAA-MM.');
    }

    // Resolve target metadata from existing series (if selected) or explicit fields
    let targetMeta = { description, account_id, category_id, member, type };
    let seriesTxs = [];

    if (seriesKey) {
      const series = this.getRecurringSeries().find(s => s.key === seriesKey);
      if (!series) {
        throw new Error('A série selecionada não foi encontrada.');
      }
      targetMeta = {
        description: series.description,
        account_id: series.account_id,
        category_id: series.category_id,
        member: series.member,
        type: series.type
      };
      seriesTxs = series.transactions;
    } else {
      if (!description || !String(description).trim()) {
        throw new Error('Informe a descrição do cartão ou lançamento.');
      }
      if (!account_id) throw new Error('Selecione a conta.');
      if (!category_id) throw new Error('Selecione a categoria.');
      // Also match any existing active transactions with the same canonical key
      const syntheticKey = this.getRecurringSeriesKey({
        description,
        member,
        category_id,
        account_id,
        amount: type === 'income' ? 1 : -1
      });
      const existingSeries = this.getRecurringSeries().find(s => s.key === syntheticKey);
      if (existingSeries) {
        seriesTxs = existingSeries.transactions;
      }
    }

    // Exact centavos split
    const sign = targetMeta.type === 'income' ? 1 : -1;
    const perParcelCents = [];
    if (inputMode === 'total') {
      const totalCents = FinancialEngine.toCents(Math.abs(numericAmount));
      const baseCents = Math.floor(totalCents / numInstallments);
      const remainderCents = totalCents - baseCents * numInstallments;
      for (let i = 0; i < numInstallments; i++) {
        const cents = i === 0 ? baseCents + remainderCents : baseCents;
        if (cents <= 0) {
          throw new Error('O valor total é muito baixo para dividir nesse número de parcelas.');
        }
        perParcelCents.push(cents);
      }
    } else {
      const parcelCents = FinancialEngine.toCents(Math.abs(numericAmount));
      for (let i = 0; i < numInstallments; i++) {
        perParcelCents.push(parcelCents);
      }
    }

    const todayStr = FinancialEngine.formatDate(new Date());
    const clampedDueDay = Math.max(1, Math.min(31, parseInt(dueDay, 10) || 1));

    const steps = [];
    let totalAddedCents = 0;
    let sumCount = 0;
    let createCount = 0;
    let lockedCount = 0;

    for (let i = 0; i < numInstallments; i++) {
      const { year, month, monthKey } = LumenApp.addMonthsToKey(startMonth, i);
      const parcelCents = perParcelCents[i];
      const targetDate = LumenApp.buildClampedDate(year, month, clampedDueDay);

      // Find matching transactions in this calendar month
      const monthCandidates = seriesTxs.filter(t => (t.date || '').startsWith(monthKey));
      let matchedTx = null;
      if (monthCandidates.length === 1) {
        matchedTx = monthCandidates[0];
      } else if (monthCandidates.length > 1) {
        // Pick the transaction whose day of month is closest to clampedDueDay
        matchedTx = [...monthCandidates].sort((a, b) => {
          const dayA = parseInt(a.date.split('-')[2], 10) || 1;
          const dayB = parseInt(b.date.split('-')[2], 10) || 1;
          return Math.abs(dayA - clampedDueDay) - Math.abs(dayB - clampedDueDay);
        })[0];
      }

      if (matchedTx) {
        const currentCents = FinancialEngine.toCents(matchedTx.amount);
        const signedParcelCents = sign * parcelCents;
        const newCents = currentCents + signedParcelCents;
        const isConfirmed = matchedTx.status === 'confirmed';
        const isLocked = isConfirmed && !allowConfirmed;

        if (isLocked) lockedCount++;
        else {
          sumCount++;
          totalAddedCents += parcelCents;
        }

        steps.push({
          installmentNum: i + 1,
          totalInstallments: numInstallments,
          monthKey,
          date: matchedTx.date,
          parcelAmount: FinancialEngine.fromCents(parcelCents),
          signedParcelAmount: FinancialEngine.fromCents(signedParcelCents),
          existingTxId: matchedTx.id,
          currentAmount: FinancialEngine.fromCents(currentCents),
          newAmount: FinancialEngine.fromCents(newCents),
          isConfirmed,
          action: isLocked ? 'locked_confirmed' : 'sum'
        });
      } else {
        const signedParcelCents = sign * parcelCents;
        const status = targetDate <= todayStr ? 'confirmed' : 'planned';
        createCount++;
        totalAddedCents += parcelCents;

        steps.push({
          installmentNum: i + 1,
          totalInstallments: numInstallments,
          monthKey,
          date: targetDate,
          parcelAmount: FinancialEngine.fromCents(parcelCents),
          signedParcelAmount: FinancialEngine.fromCents(signedParcelCents),
          existingTxId: null,
          currentAmount: 0,
          newAmount: FinancialEngine.fromCents(signedParcelCents),
          status,
          isConfirmed: false,
          action: 'create'
        });
      }
    }

    return {
      targetMeta,
      steps,
      totalAdded: FinancialEngine.fromCents(totalAddedCents),
      sumCount,
      createCount,
      lockedCount
    };
  }

  /**
   * Executes an installment plan atomically: sums onto existing monthly invoices
   * and creates planned transactions for future months that don't exist yet (1 single save).
   */
  async applyInstallmentPlan(plan) {
    this._requireEdit('lançar compras parceladas');
    const preview = this.previewInstallmentPlan(plan);

    if (preview.lockedCount > 0 && !plan.allowConfirmed) {
      throw new Error(
        `Existem ${preview.lockedCount} mês(es) já Realizados (confirmados) no período. ` +
        `Altere o mês inicial ou marque a opção para destravar meses realizados.`
      );
    }

    const updates = [];
    const creations = [];

    for (const step of preview.steps) {
      if (step.action === 'sum' && step.existingTxId) {
        updates.push({
          txId: step.existingTxId,
          amount: step.newAmount,
          date: step.date,
          allowConfirmed: Boolean(plan.allowConfirmed)
        });
      } else if (step.action === 'create') {
        creations.push({
          account_id: preview.targetMeta.account_id,
          category_id: preview.targetMeta.category_id,
          description: preview.targetMeta.description,
          amount: step.newAmount,
          date: step.date,
          status: step.status || 'planned',
          member: preview.targetMeta.member || 'Casal'
        });
      }
    }

    const result = await this.applyRecurringBatchUpdates(updates, creations);
    return {
      ...result,
      totalAdded: preview.totalAdded,
      stepsCount: preview.steps.length
    };
  }

  // --- Manual Bank Balance Reconciliation (Daily Grain) ---

  /**
   * Returns confirmed balance up to targetDate + any overdue planned items up to targetDate.
   */
  getAccountReconciliationSnapshot(accountId, targetDate) {
    const acc = this.accounts.find(a => a.id === accountId && a.is_active);
    if (!acc) throw new Error('Conta não encontrada ou inativa.');

    const refDate = targetDate || FinancialEngine.formatDate(new Date());
    if (!Transaction.isValidCalendarDate(refDate)) {
      throw new Error('Data de referência inválida.');
    }

    const activeTxs = this.getActiveTransactions().filter(
      t => t.account_id === accountId && t.date <= refDate
    );

    const confirmedCents =
      FinancialEngine.toCents(acc.initial_balance) +
      activeTxs
        .filter(t => t.status === 'confirmed')
        .reduce((sum, t) => sum + FinancialEngine.toCents(t.amount), 0);

    const overduePlanned = activeTxs.filter(t => t.status === 'planned');
    const overduePlannedCents = overduePlanned.reduce(
      (sum, t) => sum + FinancialEngine.toCents(t.amount),
      0
    );

    return {
      account: acc,
      targetDate: refDate,
      confirmedBalance: FinancialEngine.fromCents(confirmedCents),
      overduePlannedCount: overduePlanned.length,
      overduePlannedTotal: FinancialEngine.fromCents(overduePlannedCents),
      consolidatedBalance: FinancialEngine.fromCents(confirmedCents + overduePlannedCents)
    };
  }

  /**
   * Manually reconciles an account's balance on targetDate by posting a single
   * confirmed 'Ajuste de Conciliação' transaction for the exact difference.
   */
  async reconcileAccountBalance({ accountId, targetDate, realBalance, note = '' }) {
    this._requireEdit('conciliar saldo bancário');

    const parsedReal = Number(realBalance);
    if (!Number.isFinite(parsedReal)) {
      throw new Error('Informe um saldo real numérico válido.');
    }

    const snapshot = this.getAccountReconciliationSnapshot(accountId, targetDate);
    const diffCents = FinancialEngine.toCents(parsedReal) - FinancialEngine.toCents(snapshot.confirmedBalance);
    const diff = FinancialEngine.fromCents(diffCents);

    if (diffCents === 0) {
      return { adjusted: false, diff: 0, transaction: null };
    }

    const catType = diff > 0 ? 'income' : 'expense';
    const canonicalCatName = 'Ajuste de Conciliação';
    let cat = this.categories.find(
      c => normalizeName(c.name) === normalizeName(canonicalCatName) && c.type === catType && c.is_active
    );
    if (!cat) {
      cat = this.addCategory({ name: canonicalCatName, type: catType });
    }

    const cleanNote = typeof note === 'string' ? note.trim() : '';
    const description = cleanNote
      ? `Ajuste de Conciliação — ${cleanNote}`
      : 'Ajuste de Conciliação';

    const tx = this.addTransaction({
      account_id: accountId,
      category_id: cat.id,
      description,
      amount: diff,
      date: snapshot.targetDate,
      status: 'confirmed',
      member: 'Casal'
    });

    await this.save();
    return { adjusted: true, diff, transaction: tx };
  }
}
