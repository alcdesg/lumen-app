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
    this.budgets = [];
    this.settings = { user_roles: {} };

    // User session & RBAC (default 'admin' in offline/test mode, 'viewer' when Supabase connected until resolved)
    this.currentUserEmail = null;
    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    this.userRole = isSb ? 'viewer' : 'admin';

    this._resetPendingOps();
  }

  _resetPendingOps() {
    this._pendingOps = {
      txUpdates: [],
      txCreations: [],
      accountIds: new Set(),
      categoryIds: new Set(),
      batchIds: new Set(),
      scenarioIds: new Set(),
      scenarioItemIds: new Set(),
      budgetIds: new Set(),
      settingsKeys: new Set()
    };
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
    this.budgets = typeof Budget !== 'undefined' ? (data.budgets || []).map(b => new Budget(b)) : [];
    this.settings = data.settings || { user_roles: {} };
    this._resetPendingOps();

    // Resolve user session & RBAC authoritatively from Postgres public.get_my_role()
    const isSbConnected = typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    const isOdConnected = typeof this.storage.isOneDriveConnected === 'function' && this.storage.isOneDriveConnected();

    if (isSbConnected) {
      const verifiedEmail = this.storage.currentUserEmail || null;
      this.currentUserEmail = verifiedEmail;
      let resolvedRole = null;
      if (verifiedEmail && typeof this.storage.fetchMyRole === 'function') {
        resolvedRole = await this.storage.fetchMyRole();
      }
      this.userRole = resolvedRole || (verifiedEmail ? this.getUserRole(verifiedEmail) : 'viewer');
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

    // 2. Explicit settings role mapping (allowlist-normalized, exact parity with Postgres/MCP)
    const rolesMap = (this.settings && this.settings.user_roles) || {};
    const mapped = String(rolesMap[emailLower] || '').trim().toLowerCase();
    if (mapped === 'admin' || mapped === 'editor' || mapped === 'viewer') {
      return mapped;
    }

    // 3. Exact default editor check for Paula (exact parity with Postgres private.current_user_role())
    if (emailLower === 'paula@lumen.com.br') {
      return 'editor';
    }

    return 'viewer';
  }

  /**
   * Canonical friendly display name derived from an authenticated user's email.
   */
  getDisplayNameForEmail(email) {
    if (!email) return 'Convidado';
    const lower = String(email).toLowerCase().trim();
    if (lower === 'alcides@lumen.com.br' || lower === 'neto_gurgel@hotmail.com') return 'Alcides';
    if (lower === 'paula@lumen.com.br') return 'Paula';
    const local = lower.split('@')[0] || 'Usuário';
    return local.charAt(0).toUpperCase() + local.slice(1);
  }

  /**
   * Dynamic list of selectable responsible members (Casal, Paula, Alcides + any known users/members).
   */
  getMemberOptions() {
    const seen = new Map();
    const add = (name) => {
      const clean = Transaction.normalizeMember(name);
      const key = normalizeName(clean);
      if (key && !seen.has(key)) seen.set(key, clean);
    };
    add('Casal');
    add('Paula');
    add('Alcides');
    if (this.currentUserEmail) add(this.getDisplayNameForEmail(this.currentUserEmail));
    Object.keys((this.settings && this.settings.user_roles) || {}).forEach(em => {
      add(this.getDisplayNameForEmail(em));
    });
    (this.transactions || []).forEach(t => { if (t && t.member) add(t.member); });
    (this.scenarioItems || []).forEach(i => { if (i && i.member) add(i.member); });
    (this.budgets || []).forEach(b => { if (b && b.member && b.member !== 'all') add(b.member); });
    return Array.from(seen.values());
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
      transfer_group_id: t.transfer_group_id !== undefined ? t.transfer_group_id : (rawExisting ? rawExisting.transfer_group_id : null),
      created_at: t.created_at,
      updated_at: t.updated_at || (rawExisting ? rawExisting.updated_at : new Date().toISOString()),
      created_by_user: t.created_by_user !== undefined ? t.created_by_user : (rawExisting ? rawExisting.created_by_user : null),
      ...(t.user_id ? { user_id: t.user_id } : {})
    };
  }

  /**
   * Saves the current memory state back to persistent storage.
   * In Supabase Cloud mode, executes narrow row-level upserts + ACID web_commit_transaction_batch RPC
   * so concurrent Meta Muse / partner writes are NEVER overwritten or revived.
   */
  async save(options = {}) {
    this._requireEdit('salvar alterações');

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();

    if (isSb && !options.forceFullSave) {
      const ops = this._pendingOps;
      if (options.syncSettings && Array.isArray(options.settingsKeys)) {
        options.settingsKeys.forEach(k => ops.settingsKeys.add(k));
      } else if (options.syncSettings) {
        Object.keys(this.settings || {}).forEach(k => {
          if (k !== 'admin_master_password') ops.settingsKeys.add(k);
        });
      }

      try {
        // 1. Parent entities first (accounts, categories, batches)
        if (ops.accountIds.size > 0) {
          const accMap = new Map(this.accounts.map(a => [a.id, a]));
          const dirtyAccounts = [];
          ops.accountIds.forEach(id => {
            const acc = accMap.get(id) || this.allAccounts.find(a => a.id === id);
            if (acc) {
              dirtyAccounts.push({
                id: acc.id,
                name: acc.name,
                initial_balance: acc.initial_balance,
                is_active: acc.is_active,
                allowed_emails: Array.isArray(acc.allowed_emails) ? acc.allowed_emails : [],
                created_at: acc.created_at,
                updated_at: acc.updated_at,
                created_by_user: acc.created_by_user,
                ...(acc.user_id ? { user_id: acc.user_id } : {})
              });
            }
          });
          if (dirtyAccounts.length > 0) {
            await this.storage.upsertRows("accounts", dirtyAccounts);
          }
        }

        if (ops.categoryIds.size > 0) {
          const dirtyCategories = this.categories
            .filter(c => ops.categoryIds.has(c.id))
            .map(c => ({
              id: c.id,
              name: c.name,
              type: c.type,
              is_active: c.is_active,
              created_by_user: c.created_by_user,
              ...(c.user_id ? { user_id: c.user_id } : {})
            }));
          if (dirtyCategories.length > 0) {
            await this.storage.upsertRows("categories", dirtyCategories);
          }
        }

        // 2. ACID append-only transaction batch via Postgres RPC (FOR UPDATE + expected_version)
        // Executed BEFORE persisting batches so a conflict NEVER leaves an orphaned active CSV batch!
        if (ops.txUpdates.length > 0 || ops.txCreations.length > 0) {
          await this.storage.commitTransactionBatch(ops.txUpdates, ops.txCreations);
        }

        if (ops.batchIds.size > 0) {
          const dirtyBatches = this.batches.filter(b => ops.batchIds.has(b.id));
          if (dirtyBatches.length > 0) {
            await this.storage.upsertRows("batches", dirtyBatches);
          }
        }

        // 3. Scenarios & Scenario Items (narrow dirty rows only)
        if (ops.scenarioIds.size > 0) {
          const dirtyScenarios = this.scenarios
            .filter(s => ops.scenarioIds.has(s.id))
            .map(s => ({
              id: s.id,
              name: s.name,
              description: s.description,
              created_at: s.created_at,
              updated_at: s.updated_at,
              archived_at: s.archived_at,
              created_by_user: s.created_by_user,
              ...(s.user_id ? { user_id: s.user_id } : {})
            }));
          if (dirtyScenarios.length > 0) {
            await this.storage.upsertRows("scenarios", dirtyScenarios, true);
          }
        }

        if (ops.scenarioItemIds.size > 0) {
          const dirtyItems = this.scenarioItems
            .filter(i => ops.scenarioItemIds.has(i.id))
            .map(i => ({
              id: i.id,
              scenario_id: i.scenario_id,
              type: i.type,
              amount: i.amount,
              description: i.description,
              date: i.date,
              category_id: i.category_id,
              account_id: i.account_id,
              member: i.member,
              status: i.status,
              materialized_transaction_id: i.materialized_transaction_id,
              valor_orcado: i.valor_orcado,
              data_orcada: i.data_orcada,
              created_at: i.created_at,
              updated_at: i.updated_at,
              created_by_user: i.created_by_user,
              ...(i.user_id ? { user_id: i.user_id } : {})
            }));
          if (dirtyItems.length > 0) {
            await this.storage.upsertRows("scenario_items", dirtyItems, true);
          }
        }

        // 3.5 Budgets (narrow dirty rows only)
        if (ops.budgetIds.size > 0) {
          const dirtyBudgets = this.budgets
            .filter(b => ops.budgetIds.has(b.id))
            .map(b => ({
              id: b.id,
              category_id: b.category_id,
              member: b.member,
              month_key: b.month_key,
              limit_amount: b.limit_amount,
              alert_threshold: b.alert_threshold,
              is_active: b.is_active,
              created_at: b.created_at,
              updated_at: b.updated_at,
              created_by_user: b.created_by_user,
              ...(b.user_id ? { user_id: b.user_id } : {})
            }));
          if (dirtyBudgets.length > 0) {
            await this.storage.upsertRows("budgets", dirtyBudgets, true);
          }
        }

        // 4. Settings keys
        if (ops.settingsKeys.size > 0) {
          await this.storage.saveSettingsKeys(
            this.settings,
            Array.from(ops.settingsKeys),
            this.isAdmin()
          );
        }

        this._resetPendingOps();
        // Refresh cleanly from Postgres so server timestamps/versions/concurrent edits stay 100% authoritative
        await this.init();
        return;
      } catch (err) {
        // On conflict or any server rejection, roll back optimistic RAM state by reloading from DB
        this._resetPendingOps();
        try {
          await this.init();
        } catch (_) { /* ignore reload failure */ }
        throw err;
      }
    }

    // Offline / OneDrive / Demo / MockStorage mode (or explicit Admin JSON full import)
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

    if (this.storage) {
      await this.storage.saveData({
        accounts: mergedAccounts,
        categories: this.categories,
        transactions: mergedTransactions,
        batches: this.batches,
        scenarios: this.scenarios,
        scenario_items: this.scenarioItems,
        budgets: this.budgets,
        settings: this.settings,
        syncSettings: Boolean(options.syncSettings),
        isAdmin: this.isAdmin()
      });
    }

    this._resetPendingOps();
    this.allAccounts = mergedAccounts;
    this.allTransactions = mergedTransactions;
    this.filterVisibleData();
  }

  // --- Account Management ---

  addAccount({ name, initial_balance, allowed_emails = [] }) {
    this._requireEdit('criar contas');
    const cleanAllowed = Array.isArray(allowed_emails)
      ? allowed_emails.map(e => String(e || '').trim().toLowerCase()).filter(Boolean)
      : [];
    if (cleanAllowed.length > 0 && !this.isAdmin()) {
      throw new Error('Permissão negada: apenas administradores podem restringir a privacidade de contas.');
    }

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
      allowed_emails: cleanAllowed
    });
    account.validate();
    this.accounts.push(account);
    this._pendingOps.accountIds.add(account.id);
    return account;
  }

  updateAccount(id, { name, initial_balance, allowed_emails } = {}) {
    this._requireEdit('editar contas');
    const account = this.accounts.find(a => a.id === id && a.is_active);
    if (!account) throw new Error("Conta ativa não encontrada.");

    if (allowed_emails !== undefined) {
      this._requireAdmin('alterar restrição de privacidade de contas');
    }

    const nextName = name !== undefined ? String(name).trim() : account.name;
    if (!nextName) throw new Error("O nome da conta é obrigatório.");

    const normName = normalizeName(nextName);
    const dup = this.allAccounts.find(a => a.id !== id && a.is_active && normalizeName(a.name) === normName) ||
                this.accounts.find(a => a.id !== id && a.is_active && normalizeName(a.name) === normName);
    if (dup) {
      throw new Error(`Já existe outra conta ativa com o nome "${nextName}".`);
    }

    const nextBalance = initial_balance !== undefined ? Number(initial_balance) : account.initial_balance;
    if (!Number.isFinite(nextBalance)) {
      throw new Error("O saldo inicial deve ser um número válido.");
    }

    account.name = nextName;
    account.initial_balance = Math.round(nextBalance * 100) / 100;
    if (allowed_emails !== undefined) {
      account.allowed_emails = Array.isArray(allowed_emails)
        ? allowed_emails.map(e => String(e || '').trim().toLowerCase()).filter(Boolean)
        : [];
    }
    account.updated_at = new Date().toISOString();
    account.validate();
    this._pendingOps.accountIds.add(account.id);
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
    this._pendingOps.accountIds.add(account.id);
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
    this._pendingOps.categoryIds.add(category.id);
    return category;
  }

  updateCategory(id, { name } = {}) {
    this._requireEdit('editar categorias');
    const category = this.categories.find(c => c.id === id && c.is_active);
    if (!category) throw new Error("Categoria ativa não encontrada.");

    const nextName = name !== undefined ? String(name).trim() : category.name;
    if (!nextName) throw new Error("O nome da categoria é obrigatório.");

    const normName = normalizeName(nextName);
    const dup = this.categories.find(
      c => c.id !== id && c.is_active && c.type === category.type && normalizeName(c.name) === normName
    );
    if (dup) {
      throw new Error(`Já existe outra categoria ativa "${nextName}" do mesmo tipo.`);
    }

    category.name = nextName;
    category.validate();
    this._pendingOps.categoryIds.add(category.id);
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

    // Check active monthly budgets referencing this category
    const activeBudgetRefs = (this.budgets || []).filter(b => b && b.is_active && b.category_id === id);
    if (activeBudgetRefs.length > 0) {
      throw new Error(`Não é possível excluir uma categoria que possui ${activeBudgetRefs.length} orçamento(s) mensal(is) ativo(s). Remova os orçamentos vinculados primeiro.`);
    }

    category.is_active = false;
    this._pendingOps.categoryIds.add(category.id);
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

  // --- Transfer Operations (Linked Append-Only Pair) ---

  /**
   * Returns (or creates) the system Transferência category for the given leg direction ('expense' | 'income').
   */
  getOrCreateTransferCategory(type) {
    const cleanType = type === 'income' ? 'income' : 'expense';
    const existing = this.categories.find(
      c => c.is_active && c.type === cleanType && normalizeName(c.name) === 'transferencia'
    );
    if (existing) return existing;

    const category = new Category({
      name: 'Transferência',
      type: cleanType,
      created_by_user: this.currentUserEmail
    });
    category.validate();
    this.categories.push(category);
    this._pendingOps.categoryIds.add(category.id);
    return category;
  }

  /**
   * Resolves both legs of an active transfer given a transaction object, transaction id, or transfer_group_id.
   * Uses allTransactions to detect hidden legs in private accounts (fail-closed privacy guard).
   */
  getTransferPair(txOrGroupId) {
    let groupId = null;
    if (txOrGroupId && typeof txOrGroupId === 'object') {
      groupId = txOrGroupId.transfer_group_id || null;
    } else if (typeof txOrGroupId === 'string') {
      if (txOrGroupId.startsWith('trf-')) {
        groupId = txOrGroupId;
      } else {
        const tx = this.getActiveTransaction(txOrGroupId);
        groupId = tx ? tx.transfer_group_id : null;
      }
    }
    if (!groupId) return null;

    const visibleLegs = this.getActiveTransactions().filter(t => t.transfer_group_id === groupId);
    const allEffectiveLegs = this._getEffectiveTransactionsFrom(
      this.allTransactions && this.allTransactions.length > 0 ? this.allTransactions : this.transactions
    ).filter(t => t.transfer_group_id === groupId);

    const outgoing = visibleLegs.find(t => Number(t.amount) < 0) || null;
    const incoming = visibleLegs.find(t => Number(t.amount) > 0) || null;
    const hasHiddenLeg = allEffectiveLegs.length > visibleLegs.length ||
      (visibleLegs.length > 0 && (!outgoing || !incoming));
    const isComplete = Boolean(outgoing && incoming && !hasHiddenLeg);

    return {
      groupId,
      outgoing,
      incoming,
      visibleLegs,
      allCount: allEffectiveLegs.length,
      hasHiddenLeg,
      isComplete
    };
  }

  /**
   * Creates an atomic linked transfer between two distinct active accessible accounts.
   */
  addTransfer({ source_account_id, destination_account_id, amount, date, description, status, member }) {
    this._requireEdit('criar transferências');
    if (!source_account_id || !destination_account_id) {
      throw new Error("Selecione a conta de origem e a conta de destino.");
    }
    if (source_account_id === destination_account_id) {
      throw new Error("A conta de origem e a conta de destino devem ser diferentes.");
    }

    const srcAcc = this.accounts.find(a => a.id === source_account_id && a.is_active);
    if (!srcAcc) throw new Error("A conta de origem selecionada é inválida, inativa ou inacessível.");

    const dstAcc = this.accounts.find(a => a.id === destination_account_id && a.is_active);
    if (!dstAcc) throw new Error("A conta de destino selecionada é inválida, inativa ou inacessível.");

    const absAmount = Math.abs(Number(amount));
    if (!Number.isFinite(absAmount) || absAmount <= 0) {
      throw new Error("O valor da transferência deve ser maior que zero.");
    }

    const todayStr = FinancialEngine.formatDate(new Date());
    const cleanDate = typeof date === 'string' ? date.trim() : '';
    const resolvedStatus = status || (cleanDate && cleanDate <= todayStr ? 'confirmed' : 'planned');
    const cleanDesc = (description && String(description).trim())
      ? String(description).trim()
      : `Transferência: ${srcAcc.name} → ${dstAcc.name}`;
    const resolvedMember = Transaction.normalizeMember(member || 'Casal');

    const outCat = this.getOrCreateTransferCategory('expense');
    const inCat = this.getOrCreateTransferCategory('income');
    const groupId = Transaction.generateTransferGroupId();
    const nowIso = new Date().toISOString();

    const outTx = new Transaction({
      account_id: srcAcc.id,
      category_id: outCat.id,
      description: cleanDesc,
      amount: -absAmount,
      date: cleanDate,
      status: resolvedStatus,
      version: 1,
      is_active: true,
      member: resolvedMember,
      transfer_group_id: groupId,
      created_at: nowIso,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });

    const inTx = new Transaction({
      account_id: dstAcc.id,
      category_id: inCat.id,
      description: cleanDesc,
      amount: absAmount,
      date: cleanDate,
      status: resolvedStatus,
      version: 1,
      is_active: true,
      member: resolvedMember,
      transfer_group_id: groupId,
      created_at: nowIso,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });

    outTx.validate();
    inTx.validate();

    this.transactions.push(outTx, inTx);
    [outTx, inTx].forEach(tx => {
      this._pendingOps.txCreations.push({
        id: tx.id,
        account_id: tx.account_id,
        category_id: tx.category_id,
        description: tx.description,
        amount: tx.amount,
        date: tx.date,
        status: tx.status,
        member: tx.member,
        parent_id: tx.parent_id,
        import_batch_id: tx.import_batch_id,
        transfer_group_id: tx.transfer_group_id,
        created_at: tx.created_at
      });
    });

    return { transfer_group_id: groupId, outgoing: outTx, incoming: inTx };
  }

  /**
   * Atomically updates both legs of a linked transfer (creates version N+1 for both).
   */
  updateTransfer(txOrGroupId, updatedFields = {}, options = {}) {
    this._requireEdit('editar transferências');
    const pair = this.getTransferPair(txOrGroupId);
    if (!pair) {
      throw new Error("Transferência ativa não encontrada.");
    }
    if (!pair.isComplete) {
      throw new Error("Não é possível alterar esta transferência porque uma das contas envolvidas é privada ou não está acessível ao seu usuário.");
    }

    const allowConfirmed = Boolean(options.allowConfirmed || updatedFields.allowConfirmed);
    if ((pair.outgoing.status === 'confirmed' || pair.incoming.status === 'confirmed') && !allowConfirmed) {
      throw new Error(
        `A transferência "${pair.outgoing.description}" (${pair.outgoing.date}) já está CONFIRMADA e exige desbloqueio explícito para edição.`
      );
    }

    const nextSrcId = updatedFields.source_account_id !== undefined ? updatedFields.source_account_id : pair.outgoing.account_id;
    const nextDstId = updatedFields.destination_account_id !== undefined ? updatedFields.destination_account_id : pair.incoming.account_id;
    if (nextSrcId === nextDstId) {
      throw new Error("A conta de origem e a conta de destino devem ser diferentes.");
    }

    if (nextSrcId !== pair.outgoing.account_id) {
      const srcAcc = this.accounts.find(a => a.id === nextSrcId && a.is_active);
      if (!srcAcc) throw new Error("A nova conta de origem é inválida ou inativa.");
    }
    if (nextDstId !== pair.incoming.account_id) {
      const dstAcc = this.accounts.find(a => a.id === nextDstId && a.is_active);
      if (!dstAcc) throw new Error("A nova conta de destino é inválida ou inativa.");
    }

    const nextAbsAmount = updatedFields.amount !== undefined
      ? Math.abs(Number(updatedFields.amount))
      : Math.abs(Number(pair.outgoing.amount));
    if (!Number.isFinite(nextAbsAmount) || nextAbsAmount <= 0) {
      throw new Error("O valor da transferência deve ser maior que zero.");
    }

    const nextDate = updatedFields.date !== undefined ? updatedFields.date : pair.outgoing.date;
    const nextStatus = updatedFields.status !== undefined ? updatedFields.status : pair.outgoing.status;
    const nextDesc = updatedFields.description !== undefined ? updatedFields.description : pair.outgoing.description;
    const nextMember = updatedFields.member !== undefined ? updatedFields.member : pair.outgoing.member;

    const nowIso = new Date().toISOString();
    const newOut = pair.outgoing.createNewVersion({
      account_id: nextSrcId,
      amount: -nextAbsAmount,
      date: nextDate,
      status: nextStatus,
      description: nextDesc,
      member: nextMember,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });
    const newIn = pair.incoming.createNewVersion({
      account_id: nextDstId,
      amount: nextAbsAmount,
      date: nextDate,
      status: nextStatus,
      description: nextDesc,
      member: nextMember,
      updated_at: nowIso,
      created_by_user: this.currentUserEmail
    });

    newOut.validate();
    newIn.validate();

    pair.outgoing.is_active = false;
    pair.outgoing.replaced_by_version = newOut.version;
    pair.outgoing.updated_at = nowIso;

    pair.incoming.is_active = false;
    pair.incoming.replaced_by_version = newIn.version;
    pair.incoming.updated_at = nowIso;

    this.transactions.push(newOut, newIn);

    [
      { prev: pair.outgoing, next: newOut },
      { prev: pair.incoming, next: newIn }
    ].forEach(({ prev, next }) => {
      this._pendingOps.txUpdates.push({
        id: prev.id,
        expected_version: prev.version,
        allow_confirmed: allowConfirmed,
        account_id: next.account_id,
        category_id: next.category_id,
        description: next.description,
        amount: next.amount,
        date: next.date,
        status: next.status,
        member: next.member,
        import_batch_id: next.import_batch_id,
        transfer_group_id: next.transfer_group_id
      });
    });

    return { transfer_group_id: pair.groupId, outgoing: newOut, incoming: newIn };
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
    this._pendingOps.txCreations.push({
      id: tx.id,
      account_id: tx.account_id,
      category_id: tx.category_id,
      description: tx.description,
      amount: tx.amount,
      date: tx.date,
      status: tx.status,
      member: tx.member,
      parent_id: tx.parent_id,
      import_batch_id: tx.import_batch_id,
      transfer_group_id: tx.transfer_group_id,
      created_at: tx.created_at
    });
    return tx;
  }

  /**
   * Updates an existing transaction by creating a new version.
   * Mirrors MCP protection: rejects edits to 'confirmed' transactions unless allowConfirmed: true.
   * If the transaction belongs to a linked transfer, delegates atomically to updateTransfer().
   */
  updateTransaction(id, updatedFields, options = {}) {
    this._requireEdit('editar lançamentos');
    const activeTx = this.getActiveTransaction(id);
    if (!activeTx) {
      throw new Error("Transação ativa não encontrada para edição.");
    }

    if (activeTx.transfer_group_id) {
      const transferPatch = {};
      if (updatedFields) {
        if (updatedFields.amount !== undefined) transferPatch.amount = Math.abs(Number(updatedFields.amount));
        if (updatedFields.date !== undefined) transferPatch.date = updatedFields.date;
        if (updatedFields.description !== undefined) transferPatch.description = updatedFields.description;
        if (updatedFields.status !== undefined) transferPatch.status = updatedFields.status;
        if (updatedFields.member !== undefined) transferPatch.member = updatedFields.member;
        if (updatedFields.source_account_id !== undefined) transferPatch.source_account_id = updatedFields.source_account_id;
        if (updatedFields.destination_account_id !== undefined) transferPatch.destination_account_id = updatedFields.destination_account_id;
      }
      const res = this.updateTransfer(activeTx.transfer_group_id, transferPatch, options);
      return Number(activeTx.amount) < 0 ? res.outgoing : res.incoming;
    }

    const allowConfirmed = Boolean(options.allowConfirmed || (updatedFields && updatedFields.allowConfirmed));
    if (activeTx.status === 'confirmed' && !allowConfirmed) {
      throw new Error(
        `O lançamento "${activeTx.description}" (${activeTx.date}) já está CONFIRMADO (realizado) e exige desbloqueio explícito para edição.`
      );
    }

    const cleanFields = { ...(updatedFields || {}) };
    delete cleanFields.allowConfirmed;

    const targetAccountId = cleanFields.account_id !== undefined ? cleanFields.account_id : activeTx.account_id;
    const targetCategoryId = cleanFields.category_id !== undefined ? cleanFields.category_id : activeTx.category_id;

    const accountChanged = cleanFields.account_id !== undefined && cleanFields.account_id !== activeTx.account_id;
    const categoryChanged = cleanFields.category_id !== undefined && cleanFields.category_id !== activeTx.category_id;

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
      ...cleanFields,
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
    this._pendingOps.txUpdates.push({
      id: activeTx.id,
      expected_version: activeTx.version,
      allow_confirmed: allowConfirmed,
      account_id: newVersionTx.account_id,
      category_id: newVersionTx.category_id,
      description: newVersionTx.description,
      amount: newVersionTx.amount,
      date: newVersionTx.date,
      status: newVersionTx.status,
      member: newVersionTx.member,
      import_batch_id: newVersionTx.import_batch_id
    });
    return newVersionTx;
  }

  /**
   * Soft-deletes a transaction, creating a deleted version while deactivating the old one.
   * Mirrors MCP protection: rejects deletion of 'confirmed' transactions unless allowConfirmed: true.
   */
  deleteTransaction(id, options = {}) {
    this._requireEdit('excluir lançamentos');
    const activeTx = this.getActiveTransaction(id);
    if (!activeTx) {
      throw new Error("Transação ativa não encontrada para exclusão.");
    }

    const allowConfirmed = Boolean(options && options.allowConfirmed);

    if (activeTx.transfer_group_id) {
      const pair = this.getTransferPair(activeTx.transfer_group_id);
      if (!pair || !pair.isComplete) {
        throw new Error("Não é possível excluir esta transferência porque uma das contas envolvidas é privada ou não está acessível ao seu usuário.");
      }
      if ((pair.outgoing.status === 'confirmed' || pair.incoming.status === 'confirmed') && !allowConfirmed) {
        throw new Error(
          `A transferência "${pair.outgoing.description}" (${pair.outgoing.date}) já está CONFIRMADA e exige confirmação explícita para enviar à lixeira.`
        );
      }

      const nowIso = new Date().toISOString();
      const deletedLegs = [pair.outgoing, pair.incoming].map(leg => {
        const del = leg.createNewVersion({
          is_deleted: true,
          is_active: false,
          updated_at: nowIso,
          created_by_user: this.currentUserEmail
        });
        leg.is_active = false;
        leg.replaced_by_version = del.version;
        leg.updated_at = nowIso;
        this.transactions.push(del);
        this._pendingOps.txUpdates.push({
          id: leg.id,
          expected_version: leg.version,
          allow_confirmed: allowConfirmed,
          is_deleted: true,
          is_active: false
        });
        return del;
      });
      return deletedLegs.find(d => d.id === activeTx.id) || deletedLegs[0];
    }

    if (activeTx.status === 'confirmed' && !allowConfirmed) {
      throw new Error(
        `O lançamento "${activeTx.description}" (${activeTx.date}) já está CONFIRMADO (realizado) e exige confirmação explícita para enviar à lixeira.`
      );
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
    this._pendingOps.txUpdates.push({
      id: activeTx.id,
      expected_version: activeTx.version,
      allow_confirmed: allowConfirmed,
      is_deleted: true,
      is_active: false
    });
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

    // If this transaction belongs to a transfer pair, restore both legs atomically
    if (deletedTx.transfer_group_id) {
      const groupId = deletedTx.transfer_group_id;
      const latestByTxId = new Map();
      for (const t of this.transactions) {
        if (t.transfer_group_id !== groupId) continue;
        const cur = latestByTxId.get(t.id);
        if (!cur || t.version > cur.version) latestByTxId.set(t.id, t);
      }
      const allLatestByTxId = new Map();
      const fullPool = (this.allTransactions && this.allTransactions.length > 0) ? this.allTransactions : this.transactions;
      for (const t of fullPool) {
        if (t.transfer_group_id !== groupId) continue;
        const cur = allLatestByTxId.get(t.id);
        if (!cur || t.version > cur.version) allLatestByTxId.set(t.id, t);
      }
      if (allLatestByTxId.size > latestByTxId.size) {
        throw new Error("Não é possível restaurar esta transferência porque uma das contas envolvidas é privada ou não está acessível ao seu usuário.");
      }

      const deletedLegs = Array.from(latestByTxId.values()).filter(t => t.is_deleted && t.replaced_by_version === null);
      const hasOut = deletedLegs.some(t => Number(t.amount) < 0);
      const hasIn = deletedLegs.some(t => Number(t.amount) > 0);
      if (deletedLegs.length === 0) {
        throw new Error(`Transferência ${id} não encontrada na lixeira.`);
      }
      if (!hasOut || !hasIn) {
        throw new Error("Não é possível restaurar esta transferência porque uma das contas envolvidas é privada ou não está acessível ao seu usuário.");
      }
      for (const leg of deletedLegs) {
        const acc = this.accounts.find(a => a.id === leg.account_id && a.is_active);
        if (!acc) throw new Error("Não é possível restaurar a transferência: uma das contas associadas foi desativada ou não está acessível.");
        const cat = this.categories.find(c => c.id === leg.category_id && c.is_active);
        if (!cat) throw new Error("Não é possível restaurar a transferência: a categoria associada foi desativada.");
      }

      const nowIso = new Date().toISOString();
      const restoredLegs = deletedLegs.map(leg => {
        const restored = leg.createNewVersion({
          is_deleted: false,
          is_active: true,
          updated_at: nowIso,
          created_by_user: this.currentUserEmail
        });
        leg.replaced_by_version = restored.version;
        leg.updated_at = nowIso;
        this.transactions.push(restored);
        this._pendingOps.txUpdates.push({
          id: leg.id,
          expected_version: leg.version,
          is_restore: true,
          is_deleted: false,
          is_active: true
        });
        return restored;
      });
      return restoredLegs.find(r => r.id === id) || restoredLegs[0];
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
    this._pendingOps.txUpdates.push({
      id: deletedTx.id,
      expected_version: deletedTx.version,
      is_restore: true,
      is_deleted: false,
      is_active: true
    });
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
   * Logical count of overdue planned items (counts each linked transfer pair as 1 task).
   */
  getPendingTasksDisplayCount(today) {
    const pending = this.getPendingPlannedTransactions(today);
    const seenGroups = new Set();
    let count = 0;
    for (const t of pending) {
      if (t.transfer_group_id) {
        if (seenGroups.has(t.transfer_group_id)) continue;
        seenGroups.add(t.transfer_group_id);
      }
      count++;
    }
    return count;
  }

  /**
   * Finds a likely matching planned transaction for a given CSV/OFX row (scoped to accessible accounts).
   * Pass { ignoreCategory: true } for OFX statements that don't include a bank category.
   */
  findMatchingPlannedTransaction(row, alreadyMatchedPlannedIds = [], options = {}) {
    const acc = this.accounts.find(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
    if (!acc) return undefined;

    const ignoreCategory = Boolean(options && options.ignoreCategory);
    let cat = null;
    if (!ignoreCategory) {
      const expectedType = Number(row.amount) > 0 ? 'income' : 'expense';
      cat =
        this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.type === expectedType && c.is_active) ||
        this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.is_active);
      if (!cat) return undefined;
    }

    const rowAmount = Number(row.amount);
    const rowDateStr = row.date;
    const rowMonth = rowDateStr.substring(0, 7);

    const genericStopwords = new Set([
      'conta', 'fatura', 'cartao', 'pagamento', 'parcela', 'mensal', 'compra',
      'debito', 'credito', 'transferencia', 'pix', 'valor', 'saldo', 'despesa', 'receita'
    ]);

    return this.getActiveTransactions().find(t => {
      if (t.status !== 'planned') return false;
      if (t.transfer_group_id) return false;
      if (t.account_id !== acc.id) return false;
      if (!ignoreCategory && cat && t.category_id !== cat.id) return false;
      if (alreadyMatchedPlannedIds.includes(t.id)) return false;
      if (!ignoreCategory && row.member && t.member && normalizeName(row.member) !== normalizeName(t.member)) return false;

      if (rowMonth !== t.date.substring(0, 7)) return false;

      const diffDays = Math.abs(FinancialEngine.daysBetween(rowDateStr, t.date));
      if (diffDays > 5) return false;

      const tAmount = Number(t.amount || 0);
      if (Math.sign(tAmount) !== Math.sign(rowAmount)) return false;

      const tolerance = Math.abs(rowAmount) * (ignoreCategory ? 0.05 : 0.20);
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

  findMatchingDuplicateTransaction(row, todayStr, alreadyMatchedDuplicateIds = [], options = {}) {
    const acc = this.accounts.find(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
    if (!acc) return undefined;

    const ignoreCategory = Boolean(options && options.ignoreCategory);
    let cat = null;
    if (!ignoreCategory) {
      const expectedType = Number(row.amount) > 0 ? 'income' : 'expense';
      cat =
        this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.type === expectedType && c.is_active) ||
        this.categories.find(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.is_active);
      if (!cat) return undefined;
    }

    const rowAmountCents = FinancialEngine.toCents(row.amount);
    const rowDateStr = row.date;
    const rowMonth = rowDateStr.substring(0, 7);
    const rowStatus = row.date <= todayStr ? 'confirmed' : 'planned';

    return this.getActiveTransactions().find(t => {
      if (t.status !== rowStatus) return false;
      if (t.transfer_group_id) return false;
      if (t.account_id !== acc.id) return false;
      if (!ignoreCategory && cat && t.category_id !== cat.id) return false;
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
   * Lightweight smart category suggestion for OFX statement rows:
   * 1) Matched planned tx category
   * 2) Existing Lumen history with similar keywords & same sign
   * 3) Built-in PT-BR bank statement heuristics (matched against existing active categories)
   * 4) Safe fallback ('Outros' / 'Receitas Diversas' or first active category of matching type)
   */
  suggestCategoryForStatementRow(row, { matchedPlanned = null } = {}) {
    const expectedType = Number(row.amount) > 0 ? 'income' : 'expense';
    const activeCatsOfType = this.categories.filter(c => c.is_active && c.type === expectedType);

    if (matchedPlanned) {
      const plannedCat = this.categories.find(c => c.id === matchedPlanned.category_id && c.is_active);
      if (plannedCat && plannedCat.type === expectedType) {
        return { categoryId: plannedCat.id, categoryName: plannedCat.name, reason: 'planned' };
      }
    }

    const stopwords = new Set([
      'compra', 'pagamento', 'debito', 'credito', 'pix', 'enviado', 'recebido',
      'transferencia', 'ted', 'doc', 'conta', 'valor', 'banco', 'cartao', 'ltda', 'eireli', 'brasil'
    ]);
    const extractKeywords = (str) =>
      normalizeName(str)
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 3 && !stopwords.has(w));

    const rowWords = extractKeywords(row.description);

    // 2) Match against existing Lumen active transactions history
    if (rowWords.length > 0) {
      const scoreByCatId = new Map();
      const activeCatIdSet = new Set(activeCatsOfType.map(c => c.id));
      for (const tx of this.getActiveTransactions()) {
        if (tx.transfer_group_id) continue;
        if (Math.sign(tx.amount) !== Math.sign(row.amount)) continue;
        if (!activeCatIdSet.has(tx.category_id)) continue;
        const catObj = activeCatsOfType.find(c => c.id === tx.category_id);
        if (catObj && normalizeName(catObj.name) === 'ajuste de conciliacao') continue;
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
        let bestId = null;
        let bestScore = 0;
        for (const [cid, sc] of scoreByCatId.entries()) {
          if (sc > bestScore) { bestScore = sc; bestId = cid; }
        }
        const bestCat = activeCatsOfType.find(c => c.id === bestId);
        if (bestCat) {
          return { categoryId: bestCat.id, categoryName: bestCat.name, reason: 'history' };
        }
      }
    }

    // 3) Lightweight PT-BR statement heuristics mapped onto existing active categories
    const normDesc = normalizeName(row.description);
    const rules = expectedType === 'expense'
      ? [
        { terms: ['supermercado', 'mercado', 'atacad', 'carrefour', 'assai', 'hortifruti', 'padaria', 'ifood', 'restaurante'], targets: ['supermercado', 'alimentacao', 'mercado'] },
        { terms: ['farmacia', 'drogaria', 'pague menos', 'drogasil', 'raia', 'unimed', 'clinic', 'hospital', 'laboratorio', 'exame'], targets: ['saude', 'farmacia'] },
        { terms: ['uber', '99app', 'posto', 'combustivel', 'gasolina', 'estacionamento', 'pedagio', 'ipva'], targets: ['transporte', 'mobilidade', 'carro'] },
        { terms: ['aluguel', 'condominio', 'iptu', 'imobiliaria'], targets: ['moradia', 'casa', 'aluguel'] },
        { terms: ['energia', 'enel', 'equatorial', 'cpfl', 'agua', 'sabesp', 'cagece', 'internet', 'vivo', 'claro', 'tim'], targets: ['contas fixas', 'moradia', 'utilidades', 'servicos'] },
        { terms: ['netflix', 'spotify', 'disney', 'cinema', 'ingresso', 'prime video', 'steam'], targets: ['lazer', 'assinaturas', 'entretenimento'] },
        { terms: ['escola', 'faculdade', 'curso', 'livro', 'udemy', 'colegio'], targets: ['educacao'] },
        { terms: ['fatura', 'nubank', 'itaucard', 'santander card', 'bradescard'], targets: ['cartao de credito', 'cartao'] }
      ]
      : [
        { terms: ['salario', 'folha', 'pagamento salario', 'provento', 'remuneracao'], targets: ['salario', 'renda'] },
        { terms: ['rendimento', 'juros', 'dividendo', 'cdb', 'tesouro', 'poupanca'], targets: ['rendimentos', 'investimentos'] }
      ];

    for (const rule of rules) {
      if (rule.terms.some(term => normDesc.includes(term))) {
        for (const target of rule.targets) {
          const found = activeCatsOfType.find(c => normalizeName(c.name).includes(target));
          if (found) {
            return { categoryId: found.id, categoryName: found.name, reason: 'keyword' };
          }
        }
      }
    }

    // 4) Fallback
    const fallbackNames = expectedType === 'expense' ? ['outros', 'diversos'] : ['outras receitas', 'renda extra', 'receitas diversas', 'outros'];
    for (const fb of fallbackNames) {
      const found = activeCatsOfType.find(c => normalizeName(c.name) === fb);
      if (found) {
        return { categoryId: found.id, categoryName: found.name, reason: 'fallback' };
      }
    }
    if (activeCatsOfType.length > 0) {
      return { categoryId: activeCatsOfType[0].id, categoryName: activeCatsOfType[0].name, reason: 'fallback' };
    }
    return {
      categoryId: null,
      categoryName: expectedType === 'expense' ? 'Outros' : 'Receitas Diversas',
      reason: 'fallback'
    };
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

    if (activeTx.transfer_group_id) {
      if (import_batch_id) {
        throw new Error("Transferências vinculadas não podem ser conciliadas unilateralmente por lote CSV.");
      }
      const res = this.updateTransfer(activeTx.transfer_group_id, {
        status: status || 'confirmed',
        amount: amount !== undefined ? Math.abs(Number(amount)) : undefined,
        date: date !== undefined ? date : undefined,
        description: description !== undefined ? description : undefined
      });
      return Number(activeTx.amount) < 0 ? res.outgoing : res.incoming;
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

    const targetCat = this.categories.find(c => c.id === activeTx.category_id);
    if (targetCat && Math.sign(newVersionTx.amount) !== Math.sign(activeTx.amount)) {
      this._validateAmountMatchesCategory(newVersionTx.amount, targetCat);
    }

    // Inactivate old version without overwriting original created_by_user
    activeTx.is_active = false;
    activeTx.replaced_by_version = newVersionTx.version;
    activeTx.updated_at = nowIso;

    this.transactions.push(newVersionTx);
    this._pendingOps.txUpdates.push({
      id: activeTx.id,
      expected_version: activeTx.version,
      status: newVersionTx.status,
      amount: newVersionTx.amount,
      date: newVersionTx.date,
      description: newVersionTx.description,
      import_batch_id: newVersionTx.import_batch_id
    });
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

    return await this.importStructuredRows(parsed.transactions, filename, todayStr, reconciliations, ignoredRowNums);
  }

  /**
   * Unified atomic batch importer for both CSV and OFX normalized rows.
   * Creates an auditable batch record supporting 1-click rollback.
   */
  async importStructuredRows(rows, filename, todayStr, reconciliations = {}, ignoredRowNums = []) {
    this._requireEdit('importar extratos');

    const duplicateBatch = this.batches.find(
      b => b.filename.toLowerCase() === filename.toLowerCase() && b.status === 'active'
    );
    if (duplicateBatch) {
      return {
        success: false,
        errors: [`O arquivo "${filename}" já foi importado anteriormente e está ativo. Para importá-lo novamente, reverta o lote anterior na aba Importar Extrato.`]
      };
    }

    const rowsToProcess = (rows || []).filter(row => !ignoredRowNums.includes(row.row));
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
        if (targetTx.transfer_group_id) {
          return {
            success: false,
            errors: [`Linha ${row.row}: transferências entre contas não podem ser conciliadas unilateralmente via CSV/OFX.`]
          };
        }
        if (!Transaction.isValidCalendarDate(row.date)) {
          return {
            success: false,
            errors: [`Linha ${row.row}: data inválida "${row.date}" para conciliação.`]
          };
        }
        const rowAmt = Number(row.amount);
        if (!Number.isFinite(rowAmt) || rowAmt === 0) {
          return {
            success: false,
            errors: [`Linha ${row.row}: valor inválido para conciliação.`]
          };
        }
        const targetCat = this.categories.find(c => c.id === targetTx.category_id);
        if (Math.sign(rowAmt) !== Math.sign(Number(targetTx.amount)) ||
            (targetCat && ((targetCat.type === 'income' && rowAmt <= 0) || (targetCat.type === 'expense' && rowAmt >= 0)))) {
          return {
            success: false,
            errors: [`Linha ${row.row}: o sinal do valor (${rowAmt}) não é compatível com a transação planejada "${targetTx.description}".`]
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
    stagedAccounts.forEach(a => this._pendingOps.accountIds.add(a.id));

    this.categories.push(...stagedCategories);
    stagedCategories.forEach(c => this._pendingOps.categoryIds.add(c.id));

    for (const rec of stagedReconciles) {
      this.reconcileTransaction(rec.id, rec.fields);
    }

    this.transactions.push(...stagedNewTxs);
    stagedNewTxs.forEach(tx => {
      this._pendingOps.txCreations.push({
        id: tx.id,
        account_id: tx.account_id,
        category_id: tx.category_id,
        description: tx.description,
        amount: tx.amount,
        date: tx.date,
        status: tx.status,
        member: tx.member,
        parent_id: tx.parent_id,
        import_batch_id: tx.import_batch_id,
        created_at: tx.created_at
      });
    });

    const batch = {
      id: batchId,
      filename,
      imported_at: new Date().toISOString(),
      status: 'active',
      transaction_ids: txIdsInBatch,
      created_by_user: this.currentUserEmail
    };
    this.batches.push(batch);
    this._pendingOps.batchIds.add(batch.id);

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
    this._pendingOps.scenarioIds.add(scenario.id);
    await this.save();
    return scenario;
  }

  async updateScenario(id, { name, description }) {
    this._requireEdit('editar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    const candidate = new Scenario({
      ...scenario,
      name: name !== undefined ? name : scenario.name,
      description: description !== undefined ? description : scenario.description,
      updated_at: new Date().toISOString()
    });
    candidate.validate();
    Object.assign(scenario, candidate);
    this._pendingOps.scenarioIds.add(scenario.id);
    await this.save();
    return scenario;
  }

  async archiveScenario(id) {
    this._requireEdit('arquivar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    scenario.archived_at = new Date().toISOString();
    scenario.updated_at = new Date().toISOString();
    this._pendingOps.scenarioIds.add(scenario.id);
    await this.save();
    return scenario;
  }

  async unarchiveScenario(id) {
    this._requireEdit('desarquivar cenários');
    const scenario = this.getScenarioById(id);
    if (!scenario) throw new Error("Cenário não encontrado.");
    scenario.archived_at = null;
    scenario.updated_at = new Date().toISOString();
    this._pendingOps.scenarioIds.add(scenario.id);
    await this.save();
    return scenario;
  }

  async deleteScenario(id) {
    this._requireEdit('excluir cenários');
    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (this.storage && typeof this.storage.deleteScenario === 'function') {
      await this.storage.deleteScenario(id);
    }
    this.scenarios = this.scenarios.filter(s => s.id !== id);
    this.scenarioItems = this.scenarioItems.filter(i => i.scenario_id !== id);
    if (!isSb) {
      await this.save();
    }
  }

  _validateScenarioItemRefs(item) {
    if (item.account_id) {
      const acc = this.accounts.find(a => a.id === item.account_id && a.is_active);
      if (!acc) throw new Error("A conta selecionada para o item é inválida ou inativa.");
    }
    if (item.category_id) {
      const cat = this.categories.find(c => c.id === item.category_id && c.is_active);
      if (!cat) throw new Error("A categoria selecionada para o item é inválida ou inativa.");
      if (cat.type !== item.type) {
        throw new Error(`A categoria "${cat.name}" (${cat.type}) é incompatível com o tipo "${item.type}".`);
      }
    }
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
    this._validateScenarioItemRefs(item);
    this.scenarioItems.push(item);
    this._pendingOps.scenarioItemIds.add(item.id);
    await this.save();
    return item;
  }

  async updateScenarioItem(id, fields) {
    this._requireEdit('editar itens de cenário');
    const item = this.scenarioItems.find(i => i.id === id);
    if (!item) throw new Error("Item do cenário não encontrado.");

    const parentScenario = this.getScenarioById(item.scenario_id);
    if (parentScenario && parentScenario.archived_at) {
      throw new Error("Não é possível editar itens de um cenário arquivado.");
    }
    if (item.status === 'materialized') {
      throw new Error("Itens já promovidos ao fluxo real não podem ser alterados.");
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
    this._validateScenarioItemRefs(candidate);

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (isSb && typeof this.storage.updateDraftScenarioItem === 'function') {
      try {
        await this.storage.updateDraftScenarioItem(candidate);
        await this.init();
        return this.scenarioItems.find(i => i.id === id) || candidate;
      } catch (err) {
        try { await this.init(); } catch (_) {}
        throw err;
      }
    }

    Object.assign(item, candidate);
    this._pendingOps.scenarioItemIds.add(item.id);
    await this.save();
    return item;
  }

  async deleteScenarioItem(id) {
    this._requireEdit('excluir itens de cenário');
    const item = this.scenarioItems.find(i => i.id === id);
    if (!item) throw new Error("Item do cenário não encontrado.");
    const parentScenario = this.getScenarioById(item.scenario_id);
    if (parentScenario && parentScenario.archived_at) {
      throw new Error("Não é possível excluir itens de um cenário arquivado.");
    }
    if (item.status === 'materialized') {
      throw new Error("Itens já promovidos ao fluxo real não podem ser excluídos do cenário.");
    }

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (this.storage && typeof this.storage.deleteScenarioItem === 'function') {
      try {
        await this.storage.deleteScenarioItem(id);
      } catch (err) {
        if (isSb) {
          try { await this.init(); } catch (_) {}
        }
        throw err;
      }
    }
    this.scenarioItems = this.scenarioItems.filter(i => i.id !== id);
    if (!isSb) {
      await this.save();
    }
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
   * Ponte 2: Promove um único item de cenário para uma transação operacional real (ACID no Supabase).
   */
  async promoteScenarioItem(itemId, overrides = {}) {
    this._requireEdit('promover itens de cenário');
    const item = this.scenarioItems.find(i => i.id === itemId);
    const todayStr = FinancialEngine.formatDate(new Date());
    const { tx } = this._prepareScenarioPromotion(item, overrides, todayStr);

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (isSb && typeof this.storage.promoteScenarioItemsRpc === 'function') {
      try {
        await this.storage.promoteScenarioItemsRpc(item.scenario_id, [{
          item_id: item.id,
          tx_id: tx.id,
          account_id: tx.account_id,
          category_id: tx.category_id,
          tx_status: tx.status,
          member: tx.member,
          final_amount: Math.abs(tx.amount),
          final_date: tx.date,
          final_description: tx.description
        }]);
        await this.init();
        return {
          transaction: this.getActiveTransaction(tx.id) || tx,
          item: this.scenarioItems.find(i => i.id === item.id) || item
        };
      } catch (err) {
        try { await this.init(); } catch (_) {}
        throw err;
      }
    }

    const nowIso = new Date().toISOString();
    this.transactions.push(tx);

    item.status = 'materialized';
    item.materialized_transaction_id = tx.id;
    item.valor_orcado = item.amount;
    item.data_orcada = item.date;
    item.account_id = tx.account_id;
    item.category_id = tx.category_id;
    item.updated_at = nowIso;

    await this.save();
    return { transaction: tx, item };
  }

  /**
   * Atomically validates and promotes multiple scenario items in batch (ACID RPC in Supabase mode).
   */
  async promoteScenarioItemsBatch(itemPromotions) {
    this._requireEdit('promover itens de cenário em lote');
    const todayStr = FinancialEngine.formatDate(new Date());
    const staged = [];

    // 1. Validate ALL items before mutating any in-memory collection (deduplicated & same scenario)
    const seenItemIds = new Set();
    let batchScenarioId = null;
    for (const promo of itemPromotions) {
      if (!promo || !promo.itemId || seenItemIds.has(promo.itemId)) continue;
      seenItemIds.add(promo.itemId);
      const item = this.scenarioItems.find(i => i.id === promo.itemId);
      if (!item || item.status === 'materialized') continue;
      if (batchScenarioId === null) {
        batchScenarioId = item.scenario_id;
      } else if (item.scenario_id !== batchScenarioId) {
        throw new Error("Todos os itens da promoção em lote devem pertencer ao mesmo cenário.");
      }
      staged.push(this._prepareScenarioPromotion(item, promo, todayStr));
    }

    if (staged.length === 0) return [];

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (isSb && typeof this.storage.promoteScenarioItemsRpc === 'function') {
      const scenarioId = staged[0].item.scenario_id;
      const rpcItems = staged.map(({ item, tx }) => ({
        item_id: item.id,
        tx_id: tx.id,
        account_id: tx.account_id,
        category_id: tx.category_id,
        tx_status: tx.status,
        member: tx.member,
        final_amount: Math.abs(tx.amount),
        final_date: tx.date,
        final_description: tx.description
      }));
      try {
        await this.storage.promoteScenarioItemsRpc(scenarioId, rpcItems);
        await this.init();
        return staged.map(({ item, tx }) => ({
          transaction: this.getActiveTransaction(tx.id) || tx,
          item: this.scenarioItems.find(i => i.id === item.id) || item
        }));
      } catch (err) {
        try { await this.init(); } catch (_) {}
        throw err;
      }
    }

    // 2. Offline / MockStorage commit
    const nowIso = new Date().toISOString();
    const promotedResults = [];
    for (const { item, tx } of staged) {
      this.transactions.push(tx);
      item.status = 'materialized';
      item.materialized_transaction_id = tx.id;
      item.valor_orcado = item.amount;
      item.data_orcada = item.date;
      item.account_id = tx.account_id;
      item.category_id = tx.category_id;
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
      if (tx.transfer_group_id) continue;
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

    // 1. Validate ALL updates before mutating state (rejecting duplicate txIds)
    const seenUpdateIds = new Set();
    const stagedUpdates = [];
    for (const upd of updates) {
      if (seenUpdateIds.has(upd.txId)) {
        throw new Error(`Transação duplicada no lote: ${upd.txId}.`);
      }
      seenUpdateIds.add(upd.txId);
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

      stagedUpdates.push({
        txId: upd.txId,
        amount: nextAmount,
        date: nextDate,
        allowConfirmed: Boolean(upd.allowConfirmed)
      });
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

    // 3. Commit mutations in memory and persist in ONE single ACID save()
    for (const upd of stagedUpdates) {
      this.updateTransaction(upd.txId, { amount: upd.amount, date: upd.date }, { allowConfirmed: upd.allowConfirmed });
    }
    for (const tx of stagedCreations) {
      this.transactions.push(tx);
      this._pendingOps.txCreations.push({
        id: tx.id,
        account_id: tx.account_id,
        category_id: tx.category_id,
        description: tx.description,
        amount: tx.amount,
        date: tx.date,
        status: tx.status,
        member: tx.member,
        parent_id: tx.parent_id,
        import_batch_id: tx.import_batch_id,
        created_at: tx.created_at
      });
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

  // --- Full Backup & Export (JSON + CSV) ---

  /**
   * Builds a complete self-contained JSON backup object (format_version: 2).
   * Admins export the full accessible cloud ledger; non-admins export only accounts/transactions they can access.
   */
  buildBackupExport() {
    const isAdmin = this.isAdmin();
    const accountsToExport = (isAdmin && Array.isArray(this.allAccounts) && this.allAccounts.length > 0)
      ? this.allAccounts
      : this.accounts;
    const txsToExport = (isAdmin && Array.isArray(this.allTransactions) && this.allTransactions.length > 0)
      ? this.allTransactions
      : this.transactions;

    const safeSettings = {};
    Object.entries(this.settings || {}).forEach(([k, v]) => {
      if (k === 'admin_master_password') return;
      if (!isAdmin && k === 'user_roles') return;
      safeSettings[k] = v;
    });

    const plainAccounts = accountsToExport.map(a => ({
      id: a.id,
      name: a.name,
      initial_balance: Number(a.initial_balance || 0),
      is_active: a.is_active !== false,
      allowed_emails: Array.isArray(a.allowed_emails) ? [...a.allowed_emails] : [],
      created_at: a.created_at,
      updated_at: a.updated_at,
      created_by_user: a.created_by_user || null
    }));

    const plainCategories = this.categories.map(c => ({
      id: c.id,
      name: c.name,
      type: c.type,
      is_active: c.is_active !== false,
      created_by_user: c.created_by_user || null
    }));

    const plainTransactions = [...txsToExport]
      .sort((a, b) => String(a.id).localeCompare(String(b.id)) || Number(a.version) - Number(b.version))
      .map(t => ({
        id: t.id,
        version: Number(t.version || 1),
        account_id: t.account_id,
        category_id: t.category_id,
        description: t.description,
        amount: Number(t.amount),
        date: t.date,
        status: t.status,
        is_active: t.is_active !== false && !t.is_deleted,
        is_deleted: t.is_deleted === true,
        parent_id: t.parent_id || null,
        import_batch_id: t.import_batch_id || null,
        replaced_by_version: t.replaced_by_version !== undefined ? t.replaced_by_version : null,
        member: t.member || 'Casal',
        transfer_group_id: t.transfer_group_id || null,
        created_at: t.created_at,
        updated_at: t.updated_at,
        created_by_user: t.created_by_user || null
      }));

    const plainBatches = (this.batches || []).map(b => ({
      id: b.id,
      filename: b.filename,
      imported_at: b.imported_at,
      status: b.status,
      transaction_ids: Array.isArray(b.transaction_ids) ? [...b.transaction_ids] : [],
      created_by_user: b.created_by_user || null
    }));

    const plainScenarios = (this.scenarios || []).map(s => ({
      id: s.id,
      name: s.name,
      description: s.description || '',
      created_at: s.created_at,
      updated_at: s.updated_at,
      archived_at: s.archived_at || null,
      created_by_user: s.created_by_user || null
    }));

    const plainScenarioItems = (this.scenarioItems || []).map(i => ({
      id: i.id,
      scenario_id: i.scenario_id,
      type: i.type,
      amount: Number(i.amount),
      description: i.description,
      date: i.date,
      category_id: i.category_id || null,
      account_id: i.account_id || null,
      member: i.member || 'Casal',
      status: i.status || 'draft',
      materialized_transaction_id: i.materialized_transaction_id || null,
      valor_orcado: i.valor_orcado !== undefined ? i.valor_orcado : null,
      data_orcada: i.data_orcada !== undefined ? i.data_orcada : null,
      created_at: i.created_at,
      updated_at: i.updated_at,
      created_by_user: i.created_by_user || null
    }));

    const plainBudgets = (this.budgets || []).map(b => ({
      id: b.id,
      category_id: b.category_id,
      member: b.member || 'all',
      month_key: b.month_key || '',
      limit_amount: Number(b.limit_amount),
      alert_threshold: Number(b.alert_threshold ?? 80),
      is_active: b.is_active !== false,
      created_at: b.created_at,
      updated_at: b.updated_at,
      created_by_user: b.created_by_user || null
    }));

    return {
      format: 'lumen-backup',
      format_version: 2,
      exported_at: new Date().toISOString(),
      exported_by: this.currentUserEmail || 'local',
      counts: {
        accounts: plainAccounts.length,
        categories: plainCategories.length,
        transactions: plainTransactions.length,
        batches: plainBatches.length,
        scenarios: plainScenarios.length,
        scenario_items: plainScenarioItems.length,
        budgets: plainBudgets.length
      },
      data: {
        accounts: plainAccounts,
        categories: plainCategories,
        transactions: plainTransactions,
        batches: plainBatches,
        scenarios: plainScenarios,
        scenario_items: plainScenarioItems,
        budgets: plainBudgets,
        settings: safeSettings
      }
    };
  }

  /**
   * Builds a PT-BR Excel-ready CSV string (UTF-8 BOM, ';' separator, ',' decimals)
   * of all active accessible transactions, compatible with Lumen's CSV importer.
   */
  buildTransactionsCsvExport({ includeTransfers = true } = {}) {
    const accMap = new Map(this.accounts.map(a => [a.id, a.name]));
    const catMap = new Map(this.categories.map(c => [c.id, c.name]));

    const escapeCsvField = (val) => {
      const s = String(val === null || val === undefined ? '' : val);
      // Neutralize spreadsheet formula injection when opened in Excel (including leading whitespace)
      const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(s) ? `'${s}` : s;
      if (/[;"\n\r]/.test(safe)) {
        return `"${safe.replace(/"/g, '""')}"`;
      }
      return safe;
    };

    const txs = this.getActiveTransactions()
      .filter(t => includeTransfers || !t.transfer_group_id)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

    const header = 'Data;Descricao;Valor;Categoria;Conta;Responsável;Status;Tipo';
    const lines = [header];

    for (const tx of txs) {
      const dateBr = tx.date ? tx.date.split('-').reverse().join('/') : '';
      const amountBr = Number(tx.amount).toFixed(2).replace('.', ',');
      const catName = catMap.get(tx.category_id) || 'Sem Categoria';
      const accName = accMap.get(tx.account_id) || 'Sem Conta';
      const statusLabel = tx.status === 'confirmed' ? 'Confirmado' : 'Planejado';
      const typeLabel = tx.transfer_group_id
        ? 'Transferência'
        : (Number(tx.amount) >= 0 ? 'Receita' : 'Despesa');

      lines.push([
        escapeCsvField(dateBr),
        escapeCsvField(tx.description),
        amountBr,
        escapeCsvField(catName),
        escapeCsvField(accName),
        escapeCsvField(tx.member || 'Casal'),
        escapeCsvField(statusLabel),
        escapeCsvField(typeLabel)
      ].join(';'));
    }

    return '\uFEFF' + lines.join('\r\n');
  }

  /**
   * Restores a unified backup JSON payload (format_version 2) or legacy table map (Admin only).
   */
  async restoreBackupPayload(rawPayload) {
    if (!this.isAdmin()) {
      throw new Error('Permissão negada: apenas administradores podem restaurar backups.');
    }
    const payload = (rawPayload && rawPayload.format === 'lumen-backup' && rawPayload.data)
      ? rawPayload.data
      : rawPayload;

    if (!payload || typeof payload !== 'object') {
      throw new Error('Arquivo de backup inválido.');
    }

    const accounts = Array.isArray(payload.accounts) ? payload.accounts : null;
    const categories = Array.isArray(payload.categories) ? payload.categories : null;
    const transactions = Array.isArray(payload.transactions)
      ? [...payload.transactions].sort((a, b) => Number(a.version || 1) - Number(b.version || 1))
      : null;
    const batches = Array.isArray(payload.batches) ? payload.batches : null;
    const scenarios = Array.isArray(payload.scenarios) ? payload.scenarios : null;
    const scenarioItems = Array.isArray(payload.scenario_items) ? payload.scenario_items : null;
    const budgets = Array.isArray(payload.budgets) ? payload.budgets : null;
    const settings = (payload.settings && typeof payload.settings === 'object') ? payload.settings : null;

    if (!accounts && !categories && !transactions && !batches && !scenarios && !scenarioItems && !budgets) {
      throw new Error('O backup não contém nenhuma coleção reconhecida (accounts, categories, transactions, batches, scenarios, budgets).');
    }

    const mergedAccounts = accounts ? accounts.map(a => new Account(a)) : (this.allAccounts.length > 0 ? this.allAccounts : this.accounts);
    const mergedCategories = categories ? categories.map(c => new Category(c)) : this.categories;
    const mergedTxs = transactions ? transactions.map(t => new Transaction(t)) : (this.allTransactions.length > 0 ? this.allTransactions : this.transactions);
    const mergedBatches = batches !== null ? batches : this.batches;
    const mergedScenarios = scenarios ? scenarios.map(s => new Scenario(s)) : this.scenarios;
    const mergedScenarioItems = scenarioItems ? scenarioItems.map(i => new ScenarioItem(i)) : this.scenarioItems;
    const mergedBudgets = budgets && typeof Budget !== 'undefined' ? budgets.map(b => new Budget(b)) : this.budgets;

    const mergedSettings = { ...(this.settings || {}) };
    if (settings) {
      Object.entries(settings).forEach(([k, v]) => {
        if (k === 'admin_master_password') return;
        // Preserve existing user_roles unless backup explicitly provides non-empty roles
        if (k === 'user_roles' && (!v || typeof v !== 'object' || Object.keys(v).length === 0)) return;
        mergedSettings[k] = v;
      });
    }

    await this.storage.saveData({
      accounts: mergedAccounts,
      categories: mergedCategories,
      transactions: mergedTxs,
      batches: mergedBatches,
      scenarios: mergedScenarios,
      scenario_items: mergedScenarioItems,
      budgets: mergedBudgets,
      settings: mergedSettings,
      syncSettings: true,
      isAdmin: true
    });

    this._resetPendingOps();
    await this.init();

    return {
      accounts: mergedAccounts.length,
      categories: mergedCategories.length,
      transactions: mergedTxs.length,
      batches: mergedBatches.length,
      scenarios: mergedScenarios.length,
      scenario_items: mergedScenarioItems.length,
      budgets: mergedBudgets.length
    };
  }

  // --- Assisted Onboarding Setup (Idempotent Web + Parity with MCP) ---

  static get DEFAULT_ONBOARDING_CATEGORIES() {
    return [
      { name: 'Salário', type: 'income' },
      { name: 'Renda Extra', type: 'income' },
      { name: 'Rendimentos', type: 'income' },
      { name: 'Moradia', type: 'expense' },
      { name: 'Supermercado', type: 'expense' },
      { name: 'Cartão de Crédito', type: 'expense' },
      { name: 'Contas Fixas', type: 'expense' },
      { name: 'Transporte', type: 'expense' },
      { name: 'Saúde', type: 'expense' },
      { name: 'Lazer', type: 'expense' },
      { name: 'Educação', type: 'expense' },
      { name: 'Outros', type: 'expense' }
    ];
  }

  /**
   * Idempotently applies assisted onboarding setup (accounts, categories, optional initial recurring items)
   * in a single atomic save(). Never duplicates already-existing active accounts or categories.
   */
  async applyOnboardingSetup({ accounts = [], categories = [], recurringItems = [] } = {}) {
    this._requireEdit('executar o assistente de configuração');
    const todayStr = FinancialEngine.formatDate(new Date());
    const currentMonthKey = todayStr.substring(0, 7);

    const createdAccounts = [];
    const skippedAccounts = [];
    const createdCategories = [];
    const skippedCategories = [];
    const createdTransactions = [];

    // 1. Accounts (idempotent by normalized active name)
    for (const rawAcc of (accounts || [])) {
      const cleanName = String(rawAcc && rawAcc.name ? rawAcc.name : '').trim();
      if (!cleanName) continue;
      const norm = normalizeName(cleanName);
      const existing = this.accounts.find(a => a.is_active && normalizeName(a.name) === norm);
      if (existing) {
        skippedAccounts.push(existing.name);
        continue;
      }
      const hiddenDup = (this.allAccounts || []).find(a => a.is_active && normalizeName(a.name) === norm);
      if (hiddenDup && !this.isAdmin()) {
        skippedAccounts.push(cleanName);
        continue;
      }
      const initBal = Number(rawAcc.initial_balance || 0);
      const acc = this.addAccount({
        name: cleanName,
        initial_balance: Number.isFinite(initBal) ? initBal : 0
      });
      createdAccounts.push(acc);
    }

    // 2. Categories (idempotent by normalized active name + type)
    for (const rawCat of (categories || [])) {
      const cleanName = String(rawCat && rawCat.name ? rawCat.name : '').trim();
      const catType = rawCat && rawCat.type === 'income' ? 'income' : 'expense';
      if (!cleanName) continue;
      const norm = normalizeName(cleanName);
      const existing = this.categories.find(
        c => c.is_active && c.type === catType && normalizeName(c.name) === norm
      );
      if (existing) {
        skippedCategories.push(`${existing.name} (${existing.type})`);
        continue;
      }
      const cat = this.addCategory({ name: cleanName, type: catType });
      createdCategories.push(cat);
    }

    // 3. Optional initial recurring items (1..12 months)
    for (const rec of (recurringItems || [])) {
      const desc = String(rec && rec.description ? rec.description : '').trim();
      const absAmt = Math.abs(Number(rec && rec.amount ? rec.amount : 0));
      if (!desc || !Number.isFinite(absAmt) || absAmt <= 0) continue;

      const recType = rec.type === 'income' ? 'income' : 'expense';
      const acc = this.accounts.find(
        a => a.is_active && (
          (rec.account_id && a.id === rec.account_id) ||
          (rec.account_name && normalizeName(a.name) === normalizeName(rec.account_name))
        )
      ) || this.accounts.find(a => a.is_active);
      if (!acc) continue;

      let cat = this.categories.find(
        c => c.is_active && c.type === recType && (
          (rec.category_id && c.id === rec.category_id) ||
          (rec.category_name && normalizeName(c.name) === normalizeName(rec.category_name))
        )
      ) || this.categories.find(c => c.is_active && c.type === recType);
      if (!cat) {
        cat = this.addCategory({ name: recType === 'income' ? 'Salário' : 'Contas Fixas', type: recType });
        createdCategories.push(cat);
      }

      const monthsCount = Math.max(1, Math.min(12, Math.trunc(Number(rec.months) || 3)));
      const dueDay = Math.max(1, Math.min(31, Math.trunc(Number(rec.due_day) || 5)));
      const startMonth = (rec.start_month && /^\d{4}-\d{2}$/.test(rec.start_month))
        ? rec.start_month
        : currentMonthKey;
      const member = Transaction.normalizeMember(rec.member || 'Casal');
      const signedAmount = recType === 'income' ? absAmt : -absAmt;

      for (let i = 0; i < monthsCount; i++) {
        const { year, month } = LumenApp.addMonthsToKey(startMonth, i);
        const txDate = LumenApp.buildClampedDate(year, month, dueDay);
        const txStatus = txDate <= todayStr ? 'confirmed' : 'planned';
        const tx = this.addTransaction({
          account_id: acc.id,
          category_id: cat.id,
          description: desc,
          amount: signedAmount,
          date: txDate,
          status: txStatus,
          member
        });
        createdTransactions.push(tx);
      }
    }

    if (createdAccounts.length > 0 || createdCategories.length > 0 || createdTransactions.length > 0) {
      await this.save();
    }

    return {
      createdAccounts,
      skippedAccounts,
      createdCategories,
      skippedCategories,
      createdTransactions
    };
  }

  // --- Monthly Category Budgets (Block 3 — Web + Parity with MCP) ---

  /**
   * Creates or updates an active monthly category budget (default month_key='' or specific month 'YYYY-MM').
   * Enforces expense-only categories (blocks income, Transferência, Ajuste de Conciliação) and unique active scope.
   */
  async upsertBudget({
    id = null,
    category_id,
    member = 'all',
    month_key = '',
    limit_amount,
    alert_threshold = 80
  }) {
    this._requireEdit('gerenciar orçamentos');

    const cat = this.categories.find(c => c.id === category_id && c.is_active);
    if (!cat) {
      throw new Error('Categoria não encontrada ou inativa.');
    }
    if (cat.type !== 'expense') {
      throw new Error(`Orçamentos se aplicam apenas a categorias de Despesa ("${cat.name}" é Receita).`);
    }
    const normCatName = normalizeName(cat.name);
    if (normCatName === 'transferencia' || normCatName === 'ajuste de conciliacao') {
      throw new Error(`Não é permitido criar orçamento para a categoria sistêmica "${cat.name}".`);
    }

    const normMember = Budget.normalizeScopeMember(member);
    const normMonth = Budget.normalizeMonthKey(month_key);
    const nowIso = new Date().toISOString();

    // Locate by explicit ID or by existing active scope (category_id + member + month_key)
    let existing = id ? this.budgets.find(b => b.id === id) : null;
    const scopeConflict = this.budgets.find(
      b =>
        b.is_active &&
        b.category_id === cat.id &&
        normalizeName(b.member) === normalizeName(normMember) &&
        (b.month_key || '') === normMonth
    );

    if (existing && scopeConflict && existing.id !== scopeConflict.id) {
      throw new Error(
        `Já existe um orçamento ativo para "${cat.name}" (${normMember === 'all' ? 'Todos' : normMember}${normMonth ? ` em ${normMonth}` : ' padrão mensal'}).`
      );
    }
    if (!existing && scopeConflict) {
      existing = scopeConflict;
    }

    let target;
    if (existing) {
      const candidate = new Budget({
        ...existing,
        category_id: cat.id,
        member: normMember,
        month_key: normMonth,
        limit_amount,
        alert_threshold,
        is_active: true,
        updated_at: nowIso,
        created_by_user: this.currentUserEmail || existing.created_by_user
      });
      candidate.validate();
      Object.assign(existing, candidate);
      target = existing;
    } else {
      target = new Budget({
        category_id: cat.id,
        member: normMember,
        month_key: normMonth,
        limit_amount,
        alert_threshold,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
        created_by_user: this.currentUserEmail
      });
      target.validate();
      this.budgets.push(target);
    }

    this._pendingOps.budgetIds.add(target.id);
    await this.save();
    return target;
  }

  /**
   * Removes a budget (either a default cap or a specific-month override).
   */
  async deleteBudget(budgetId) {
    this._requireEdit('remover orçamentos');
    const idx = this.budgets.findIndex(b => b.id === budgetId);
    if (idx === -1) {
      throw new Error('Orçamento não encontrado.');
    }

    const isSb = this.storage && typeof this.storage.isSupabaseConnected === 'function' && this.storage.isSupabaseConnected();
    if (isSb && typeof this.storage.deleteBudget === 'function') {
      await this.storage.deleteBudget(budgetId);
      this.budgets = this.budgets.filter(b => b.id !== budgetId);
      await this.init();
    } else {
      const removed = this.budgets[idx];
      this.budgets.splice(idx, 1);
      try {
        await this.save();
      } catch (err) {
        this.budgets.splice(idx, 0, removed);
        throw err;
      }
    }
    return true;
  }

  /**
   * Computes monthly budget consumption for a given monthKey ('YYYY-MM') in exact integer centavos.
   * - Precedence: specific-month override (month_key === monthKey) overrides default (month_key === '')
   *   for the same (category_id, normalized member).
   * - Consumption sums Confirmed + Planned expenses in active accessible accounts,
   *   excluding transfers (transfer_group_id) and 'Ajuste de Conciliação'.
   * - Also returns unbudgeted expense categories with spending in the month and de-duplicated totals.
   */
  computeMonthlyBudgets(monthKey, { memberFilter = 'all' } = {}) {
    const todayStr = FinancialEngine.formatDate(new Date());
    const targetMonth = (monthKey && Budget.isValidMonthKey(monthKey) && monthKey !== '')
      ? monthKey
      : todayStr.substring(0, 7);

    const activeCatById = new Map(
      this.categories
        .filter(c => c.is_active && c.type === 'expense')
        .map(c => [c.id, c])
    );

    // 1. Collect active expense transactions in targetMonth (excluding transfers & reconciliation)
    const monthExpenses = this.getActiveTransactions().filter(t => {
      if (!t || t.transfer_group_id) return false;
      if (Number(t.amount) >= 0) return false;
      if (!t.date || !t.date.startsWith(targetMonth)) return false;
      const cat = activeCatById.get(t.category_id);
      if (!cat) return false;
      const normCat = normalizeName(cat.name);
      if (normCat === 'transferencia' || normCat === 'ajuste de conciliacao') return false;
      return true;
    });

    // Aggregate spending by category_id and by (category_id || normMember)
    const spentByCatAll = new Map();
    const spentByCatMember = new Map();
    for (const tx of monthExpenses) {
      const absCents = Math.abs(FinancialEngine.toCents(tx.amount));
      const isConfirmed = tx.status === 'confirmed';

      const allBucket = spentByCatAll.get(tx.category_id) || { confirmed: 0, planned: 0, count: 0 };
      if (isConfirmed) allBucket.confirmed += absCents;
      else allBucket.planned += absCents;
      allBucket.count++;
      spentByCatAll.set(tx.category_id, allBucket);

      const mKey = `${tx.category_id}||${normalizeName(tx.member || 'Casal')}`;
      const memBucket = spentByCatMember.get(mKey) || { confirmed: 0, planned: 0, count: 0 };
      if (isConfirmed) memBucket.confirmed += absCents;
      else memBucket.planned += absCents;
      memBucket.count++;
      spentByCatMember.set(mKey, memBucket);
    }

    // 2. Resolve effective budgets per (category_id || normMember): override wins over default
    const activeBudgets = (this.budgets || []).filter(b => b && b.is_active && activeCatById.has(b.category_id));
    const defaultsByScope = new Map();
    const overridesByScope = new Map();

    for (const b of activeBudgets) {
      const scopeKey = `${b.category_id}||${normalizeName(b.member || 'all')}`;
      if (!b.month_key) {
        defaultsByScope.set(scopeKey, b);
      } else if (b.month_key === targetMonth) {
        overridesByScope.set(scopeKey, b);
      }
    }

    const allScopes = new Set([...defaultsByScope.keys(), ...overridesByScope.keys()]);
    const normFilter = Budget.normalizeScopeMember(memberFilter);
    const items = [];
    const budgetedCategoryIds = new Set();

    for (const scopeKey of allScopes) {
      const defB = defaultsByScope.get(scopeKey) || null;
      const ovrB = overridesByScope.get(scopeKey) || null;
      const effective = ovrB || defB;
      if (!effective) continue;

      const isAllMembers = normalizeName(effective.member) === 'all';
      const matchesFilter = normFilter === 'all' || normalizeName(effective.member) === normalizeName(normFilter);

      if (normFilter === 'all' || isAllMembers || matchesFilter) {
        budgetedCategoryIds.add(effective.category_id);
      }

      if (!matchesFilter) {
        continue;
      }

      const cat = activeCatById.get(effective.category_id);
      const bucket = isAllMembers
        ? (spentByCatAll.get(effective.category_id) || { confirmed: 0, planned: 0, count: 0 })
        : (spentByCatMember.get(`${effective.category_id}||${normalizeName(effective.member)}`) || { confirmed: 0, planned: 0, count: 0 });

      const limitCents = FinancialEngine.toCents(effective.limit_amount);
      const totalSpentCents = bucket.confirmed + bucket.planned;
      const remainingCents = limitCents - totalSpentCents;
      const percentUsed = limitCents > 0 ? Math.round((totalSpentCents / limitCents) * 1000) / 10 : 0;
      const threshold = Number(effective.alert_threshold || 80);

      let status = 'ok';
      if (totalSpentCents >= limitCents) status = 'exceeded';
      else if (percentUsed >= threshold) status = 'warning';

      items.push({
        budget_id: effective.id,
        category_id: effective.category_id,
        category_name: cat.name,
        member: effective.member,
        is_all_members: isAllMembers,
        month_key: effective.month_key || '',
        is_override: Boolean(ovrB),
        default_budget_id: defB ? defB.id : null,
        default_limit: defB ? FinancialEngine.fromCents(FinancialEngine.toCents(defB.limit_amount)) : null,
        limit_amount: FinancialEngine.fromCents(limitCents),
        alert_threshold: threshold,
        confirmed_spent: FinancialEngine.fromCents(bucket.confirmed),
        planned_spent: FinancialEngine.fromCents(bucket.planned),
        total_spent: FinancialEngine.fromCents(totalSpentCents),
        remaining: FinancialEngine.fromCents(remainingCents),
        percent_used: percentUsed,
        transactions_count: bucket.count,
        status
      });
    }

    // Sort: exceeded -> warning -> ok, then highest % used, then category name
    const statusOrder = { exceeded: 0, warning: 1, ok: 2 };
    items.sort((a, b) =>
      (statusOrder[a.status] - statusOrder[b.status]) ||
      (b.percent_used - a.percent_used) ||
      a.category_name.localeCompare(b.category_name)
    );

    // 3. De-duplicated summary totals (if a category has an 'all' budget, don't double-count member sub-budgets)
    const categoriesWithAllBudget = new Set(items.filter(it => it.is_all_members).map(it => it.category_id));
    let totalBudgetedCents = 0;
    let totalConfirmedCents = 0;
    let totalPlannedCents = 0;
    let okCount = 0;
    let warningCount = 0;
    let exceededCount = 0;

    for (const it of items) {
      if (it.status === 'exceeded') exceededCount++;
      else if (it.status === 'warning') warningCount++;
      else okCount++;

      if (!it.is_all_members && categoriesWithAllBudget.has(it.category_id)) {
        continue;
      }
      totalBudgetedCents += FinancialEngine.toCents(it.limit_amount);
      totalConfirmedCents += FinancialEngine.toCents(it.confirmed_spent);
      totalPlannedCents += FinancialEngine.toCents(it.planned_spent);
    }

    const totalCommittedCents = totalConfirmedCents + totalPlannedCents;
    const totalRemainingCents = totalBudgetedCents - totalCommittedCents;
    const totalPercent = totalBudgetedCents > 0
      ? Math.round((totalCommittedCents / totalBudgetedCents) * 1000) / 10
      : 0;

    // 4. Unbudgeted expense categories with spending in targetMonth
    const unbudgetedExpenses = [];
    for (const [catId, bucket] of spentByCatAll.entries()) {
      if (budgetedCategoryIds.has(catId)) continue;
      const cat = activeCatById.get(catId);
      if (!cat) continue;
      const scopedBucket = normFilter === 'all'
        ? bucket
        : (spentByCatMember.get(`${catId}||${normalizeName(normFilter)}`) || { confirmed: 0, planned: 0, count: 0 });
      const totCents = scopedBucket.confirmed + scopedBucket.planned;
      if (totCents <= 0) continue;
      unbudgetedExpenses.push({
        category_id: catId,
        category_name: cat.name,
        confirmed_spent: FinancialEngine.fromCents(scopedBucket.confirmed),
        planned_spent: FinancialEngine.fromCents(scopedBucket.planned),
        total_spent: FinancialEngine.fromCents(totCents),
        transactions_count: scopedBucket.count
      });
    }
    unbudgetedExpenses.sort((a, b) => b.total_spent - a.total_spent);

    return {
      month: targetMonth,
      member_filter: normFilter,
      summary: {
        budgets_count: items.length,
        total_budgeted: FinancialEngine.fromCents(totalBudgetedCents),
        total_confirmed_spent: FinancialEngine.fromCents(totalConfirmedCents),
        total_planned_spent: FinancialEngine.fromCents(totalPlannedCents),
        total_committed: FinancialEngine.fromCents(totalCommittedCents),
        remaining: FinancialEngine.fromCents(totalRemainingCents),
        percent_used: totalPercent,
        ok_count: okCount,
        warning_count: warningCount,
        exceeded_count: exceededCount,
        at_risk_count: warningCount + exceededCount
      },
      items,
      items_at_risk: items.filter(it => it.status === 'exceeded' || it.status === 'warning'),
      unbudgeted_expenses: unbudgetedExpenses
    };
  }
}
