/**
 * Storage.js
 *
 * Handles relational storage of all data tables across 3 tiers:
 * 1. Supabase Cloud (primary, with automatic pagination & chunked upserts)
 * 2. OneDrive local filesystem folder (HTML5 File System Access API + IndexedDB)
 * 3. Browser LocalStorage (cache & offline/demo fallback)
 */

// Embedded default seed data for immediate wow-factor on demo mode loading
const DEFAULT_ACCOUNTS = [
  {
    "id": "acc-1",
    "name": "Conta Corrente Itaú",
    "initial_balance": 5000,
    "is_active": true,
    "created_at": "2026-07-01T10:00:00.000Z",
    "updated_at": "2026-07-01T10:00:00.000Z"
  },
  {
    "id": "acc-2",
    "name": "Reserva de Emergência",
    "initial_balance": 10000,
    "is_active": true,
    "created_at": "2026-07-01T10:00:00.000Z",
    "updated_at": "2026-07-01T10:00:00.000Z"
  }
];

const DEFAULT_CATEGORIES = [
  { "id": "cat-1", "name": "Salário Ana", "type": "income", "is_active": true },
  { "id": "cat-2", "name": "Salário Bruno", "type": "income", "is_active": true },
  { "id": "cat-3", "name": "Rendimentos", "type": "income", "is_active": true },
  { "id": "cat-4", "name": "Aluguel & Condomínio", "type": "expense", "is_active": true },
  { "id": "cat-5", "name": "Supermercado", "type": "expense", "is_active": true },
  { "id": "cat-6", "name": "Lazer & Restaurantes", "type": "expense", "is_active": true },
  { "id": "cat-7", "name": "Transporte", "type": "expense", "is_active": true },
  { "id": "cat-8", "name": "Saúde", "type": "expense", "is_active": true },
  { "id": "cat-9", "name": "Assinaturas & Serviços", "type": "expense", "is_active": true }
];

const DEFAULT_TRANSACTIONS = [
  {
    "id": "t-1",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-1",
    "description": "Salário Ana",
    "amount": 4500,
    "date": "2026-07-05",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-05T08:00:00.000Z",
    "updated_at": "2026-07-05T08:00:00.000Z"
  },
  {
    "id": "t-2",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-2",
    "description": "Salário Bruno",
    "amount": 5000,
    "date": "2026-07-05",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-05T08:00:00.000Z",
    "updated_at": "2026-07-05T08:00:00.000Z"
  },
  {
    "id": "t-3",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-4",
    "description": "Aluguel & Condomínio",
    "amount": -2500,
    "date": "2026-07-10",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-10T10:00:00.000Z",
    "updated_at": "2026-07-10T10:00:00.000Z"
  },
  {
    "id": "t-4",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-5",
    "description": "Supermercado Semanal",
    "amount": -600,
    "date": "2026-07-08",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-08T15:30:00.000Z",
    "updated_at": "2026-07-08T15:30:00.000Z"
  },
  {
    "id": "t-5",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-9",
    "description": "Netflix",
    "amount": -55,
    "date": "2026-07-08",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-08T09:00:00.000Z",
    "updated_at": "2026-07-08T09:00:00.000Z"
  },
  {
    "id": "t-6",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-6",
    "description": "Jantar Especial de Casal",
    "amount": -250,
    "date": "2026-07-12",
    "status": "confirmed",
    "is_active": true,
    "created_at": "2026-07-12T21:00:00.000Z",
    "updated_at": "2026-07-12T21:00:00.000Z"
  },
  {
    "id": "t-7",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-5",
    "description": "Supermercado Previsto",
    "amount": -400,
    "date": "2026-07-18",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  },
  {
    "id": "t-8",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-8",
    "description": "Farmácia Corrente",
    "amount": -150,
    "date": "2026-07-22",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  },
  {
    "id": "t-9",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-9",
    "description": "Conta de Energia Elétrica",
    "amount": -350,
    "date": "2026-07-25",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  },
  {
    "id": "t-10",
    "version": 1,
    "account_id": "acc-2",
    "category_id": "cat-3",
    "description": "Rendimentos Poupança",
    "amount": 150,
    "date": "2026-07-30",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  },
  {
    "id": "t-11",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-7",
    "description": "Gasolina Semanal",
    "amount": -200,
    "date": "2026-07-14",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  },
  {
    "id": "t-12",
    "version": 1,
    "account_id": "acc-1",
    "category_id": "cat-6",
    "description": "Viagem de Fim de Semana",
    "amount": -1200,
    "date": "2026-07-28",
    "status": "planned",
    "is_active": true,
    "created_at": "2026-07-13T12:00:00.000Z",
    "updated_at": "2026-07-13T12:00:00.000Z"
  }
];

// IndexedDB wrapper with proper handle cleanup
const dbHelper = {
  open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("lumen_db_store", 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("handles")) {
          db.createObjectStore("handles");
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  },
  async get(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readonly");
      const req = tx.objectStore("handles").get(key);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
      tx.onerror = () => db.close();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async set(key, val) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      const req = tx.objectStore("handles").put(val, key);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
      tx.onerror = () => db.close();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  },
  async delete(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      const req = tx.objectStore("handles").delete(key);
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
      tx.onerror = () => db.close();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }
};

function safeParseLocalStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === undefined || raw === "") return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`Cache local corrompido para "${key}", usando fallback seguro:`, err);
    return fallback;
  }
}

class Storage {
  constructor() {
    this.directoryHandle = null;
    this.isUsingFileSystem = false;
    this.supabase = null;
    this.isUsingSupabase = false;
    this.currentUserEmail = null;

    // Client memoization keys to make init() idempotent (no orphaned Realtime/GoTrue instances)
    this._clientUrl = null;
    this._clientKey = null;
    this._clientRemember = null;

    this.realtimeChannel = null;
    this.presenceChannel = null;
    this.tabSessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Sequential write mutex to avoid concurrent Supabase writes
    this.writeQueue = Promise.resolve();
    this.lastSaveTime = 0;
  }

  /**
   * Idempotent storage initialization: reuses existing Supabase client if already connected.
   */
  async init() {
    let savedUrl = localStorage.getItem("lumen_supabase_url");
    let savedKey = localStorage.getItem("lumen_supabase_key");
    let isConnected = localStorage.getItem("lumen_supabase_connected") === "true";

    if (!savedUrl && window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) {
      savedUrl = window.LUMEN_CONFIG.SUPABASE_URL;
    }
    if (!savedKey && window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_KEY) {
      savedKey = window.LUMEN_CONFIG.SUPABASE_KEY;
    }

    if (!isConnected && savedUrl && savedKey) {
      isConnected = true;
    }

    if (savedUrl && savedKey && isConnected && window.supabase) {
      try {
        let cleanUrl = savedUrl.trim().replace(/\/$/, "");
        if (cleanUrl.endsWith("/rest/v1")) {
          cleanUrl = cleanUrl.slice(0, -8).replace(/\/$/, "");
        }
        const remember = localStorage.getItem("lumen_supabase_remember") === "true";

        // Reuse existing Supabase client if config hasn't changed
        let client = this.supabase;
        if (
          !client ||
          this._clientUrl !== cleanUrl ||
          this._clientKey !== savedKey ||
          this._clientRemember !== remember
        ) {
          this.disconnectRealtime();
          client = window.supabase.createClient(cleanUrl, savedKey, {
            auth: {
              persistSession: true,
              storage: remember ? localStorage : sessionStorage
            }
          });
          this._clientUrl = cleanUrl;
          this._clientKey = savedKey;
          this._clientRemember = remember;
        }

        const { data: { session } } = await client.auth.getSession();
        if (session && session.user) {
          this.supabase = client;
          this.isUsingSupabase = true;
          this.currentUserEmail = session.user.email || null;
          if (this.currentUserEmail) {
            try {
              localStorage.setItem("lumen_supabase_email", this.currentUserEmail);
            } catch (_) { /* ignore storage quota */ }
          }
        } else {
          console.warn("Sessão do Supabase expirada. Necessário fazer login novamente.");
          this.isUsingSupabase = false;
          this.currentUserEmail = null;
        }
      } catch (err) {
        console.error("Erro ao restabelecer conexão com o Supabase:", err);
        this.isUsingSupabase = false;
        this.currentUserEmail = null;
      }
    } else {
      this.isUsingSupabase = false;
      this.currentUserEmail = null;
    }

    // Fallback to OneDrive if not using Supabase
    if (!this.isUsingSupabase) {
      try {
        const savedHandle = await dbHelper.get("onedrive_dir_handle");
        if (savedHandle) {
          const opts = { mode: "readwrite" };
          if ((await savedHandle.queryPermission(opts)) === "granted") {
            this.directoryHandle = savedHandle;
            this.isUsingFileSystem = true;
          }
        }
      } catch (e) {
        console.warn("IndexedDB indisponível ou erro na inicialização do OneDrive:", e);
      }
    }
  }

  /**
   * Logs into Supabase database, persisting connection parameters cleanly.
   */
  async loginSupabase(url, anonKey, email, password, remember = false) {
    if (!window.supabase) {
      throw new Error("A biblioteca do Supabase não foi carregada no navegador.");
    }

    let cleanUrl = url.trim().replace(/\/$/, "");
    if (cleanUrl.endsWith("/rest/v1")) {
      cleanUrl = cleanUrl.slice(0, -8).replace(/\/$/, "");
    }

    this.disconnectRealtime();

    const client = window.supabase.createClient(cleanUrl, anonKey, {
      auth: {
        persistSession: true,
        storage: remember ? localStorage : sessionStorage
      }
    });
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      throw new Error(error.message);
    }

    this.supabase = client;
    this._clientUrl = cleanUrl;
    this._clientKey = anonKey;
    this._clientRemember = remember;
    this.isUsingSupabase = true;
    this.currentUserEmail = (data && data.user && data.user.email) ? data.user.email : email;

    localStorage.setItem("lumen_supabase_url", cleanUrl);
    localStorage.setItem("lumen_supabase_key", anonKey);
    localStorage.setItem("lumen_supabase_connected", "true");
    localStorage.setItem("lumen_supabase_remember", remember ? "true" : "false");
    if (this.currentUserEmail) {
      localStorage.setItem("lumen_supabase_email", this.currentUserEmail);
    }

    // Disable OneDrive if active to prevent dual synchronization
    this.directoryHandle = null;
    this.isUsingFileSystem = false;
    await dbHelper.delete("onedrive_dir_handle");

    return data;
  }

  /**
   * Logs out from Supabase and clears all cached financial data.
   */
  async logoutSupabase() {
    this.disconnectRealtime();
    if (this.supabase) {
      await this.supabase.auth.signOut();
    }
    this.supabase = null;
    this._clientUrl = null;
    this._clientKey = null;
    this._clientRemember = null;
    this.isUsingSupabase = false;
    this.currentUserEmail = null;

    localStorage.removeItem("lumen_supabase_connected");
    localStorage.removeItem("lumen_supabase_url");
    localStorage.removeItem("lumen_supabase_key");
    localStorage.removeItem("lumen_supabase_email");
    localStorage.removeItem("lumen_supabase_remember");
    sessionStorage.removeItem("lumen_active_user");

    // Clear all financial data caches to prevent leaks across sessions
    localStorage.removeItem("lumen_accounts");
    localStorage.removeItem("lumen_categories");
    localStorage.removeItem("lumen_transactions");
    localStorage.removeItem("lumen_batches");
    localStorage.removeItem("lumen_scenarios");
    localStorage.removeItem("lumen_scenario_items");
    localStorage.removeItem("lumen_settings");
    localStorage.removeItem("lumen_chat_history");
    localStorage.removeItem("lumen_gemini_key");
  }

  async signUpUser(email, password) {
    if (!this.supabase) {
      throw new Error("Supabase não está conectado.");
    }
    const { data, error } = await this.supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: null }
    });
    if (error) {
      throw new Error(error.message);
    }
    return data;
  }

  async getUsersList() {
    if (!this.supabase) {
      throw new Error("Supabase não está conectado.");
    }
    const { data, error } = await this.supabase.rpc("get_users_list");
    if (error) {
      throw new Error("Erro ao carregar lista de usuários: " + error.message);
    }
    return data || [];
  }

  async deleteUser(userId) {
    if (!this.supabase) {
      throw new Error("Supabase não está conectado.");
    }
    const { error } = await this.supabase.rpc("delete_user_by_id", { target_user_id: userId });
    if (error) {
      throw new Error("Erro ao excluir usuário: " + error.message);
    }
  }

  isSupabaseConnected() {
    return this.isUsingSupabase && this.supabase !== null;
  }

  /**
   * Clears financial tables in remote storage FIRST, then clears local cache only upon success.
   */
  async clearDatabase() {
    if (this.isUsingSupabase && this.supabase) {
      try {
        console.log("Limpando banco de dados financeiro no Supabase Cloud...");
        this.lastSaveTime = Date.now();
        // Delete child/dependent tables first
        const tablesById = ["transactions", "batches", "scenario_items", "scenarios", "accounts", "categories"];
        for (const tbl of tablesById) {
          const { error } = await this.supabase.from(tbl).delete().neq("id", "_non_existent_");
          if (error && error.code !== '42P01') throw error;
        }
        const { error: errSet } = await this.supabase.from("settings").delete().neq("key", "_non_existent_");
        if (errSet && errSet.code !== '42P01') throw errSet;
      } catch (e) {
        console.error("Falha ao limpar banco de dados no Supabase:", e);
        throw new Error("Falha ao redefinir banco na nuvem: " + e.message);
      }
    }

    const emptyPayload = {
      accounts: [],
      categories: [],
      transactions: [],
      batches: [],
      scenarios: [],
      scenario_items: [],
      settings: { couple_names: "Paula & Alcides" }
    };

    if (this.isUsingFileSystem && this.directoryHandle) {
      await this.saveToFileSystem(emptyPayload);
    }

    this.saveToLocalStorage(emptyPayload);
  }

  /**
   * Connects OneDrive folder without overwriting existing files if data is already present.
   */
  async connectOneDriveFolder() {
    if (!window.showDirectoryPicker) {
      throw new Error("A File System Access API não é suportada neste navegador. Use Chrome, Edge ou Opera.");
    }
    try {
      const savedHandle = await dbHelper.get("onedrive_dir_handle");
      if (savedHandle) {
        const opts = { mode: "readwrite" };
        const perm = await savedHandle.requestPermission(opts);
        if (perm === "granted") {
          this.directoryHandle = savedHandle;
          this.isUsingFileSystem = true;
          return true;
        }
      }

      const handle = await window.showDirectoryPicker();
      this.directoryHandle = handle;
      this.isUsingFileSystem = true;
      await dbHelper.set("onedrive_dir_handle", handle);

      // Check if OneDrive folder already contains financial files before writing
      const existingAccounts = await this.readJsonFile("accounts.json");
      const existingTxs = await this.readJsonFile("transactions.json");
      const folderHasData =
        (Array.isArray(existingAccounts) && existingAccounts.length > 0) ||
        (Array.isArray(existingTxs) && existingTxs.length > 0);

      if (!folderHasData) {
        const localData = this.loadFromLocalStorage();
        await this.saveToFileSystem(localData);
      } else {
        console.log("Pasta OneDrive já contém dados financeiros; preservando arquivos existentes.");
      }

      return true;
    } catch (e) {
      console.error("Falha ao conectar pasta:", e);
      throw e;
    }
  }

  async disconnectOneDriveFolder() {
    this.directoryHandle = null;
    this.isUsingFileSystem = false;
    await dbHelper.delete("onedrive_dir_handle");
  }

  isOneDriveConnected() {
    return this.isUsingFileSystem && this.directoryHandle !== null;
  }

  async hasSavedFolder() {
    try {
      const savedHandle = await dbHelper.get("onedrive_dir_handle");
      return savedHandle !== undefined && savedHandle !== null;
    } catch (e) {
      return false;
    }
  }

  /**
   * Fetches all rows from a Supabase table using deterministic pagination (1,000 rows per page).
   * Eliminates PostgREST's default 1,000-row silent truncation.
   */
  async fetchAllRows(table, orderCols = ["id"], ignoreMissing = false) {
    const pageSize = 1000;
    const allRows = [];
    let from = 0;

    while (true) {
      let query = this.supabase.from(table).select("*");
      for (const col of orderCols) {
        query = query.order(col, { ascending: true });
      }
      query = query.range(from, from + pageSize - 1);

      const { data, error } = await query;
      if (error) {
        if (ignoreMissing && error.code === '42P01') {
          return [];
        }
        throw error;
      }

      const batch = data || [];
      allRows.push(...batch);

      if (batch.length < pageSize) {
        break;
      }
      from += pageSize;
    }

    return allRows;
  }

  /**
   * Upserts rows into Supabase in safe chunks to avoid payload limits.
   */
  async upsertInChunks(table, rows, chunkSize = 500, ignoreMissing = false) {
    if (!rows || rows.length === 0) return;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const { error } = await this.supabase.from(table).upsert(chunk);
      if (error) {
        if (ignoreMissing && error.code === '42P01') return;
        throw error;
      }
    }
  }

  /**
   * Loads all relational data tables.
   */
  async loadData() {
    if (this.isUsingSupabase && this.supabase) {
      try {
        console.log("Lendo dados paginados do Supabase Cloud...");
        const [accounts, categories, transactions, batches, scenarios, scenarioItems, settings] = await Promise.all([
          this.fetchAllRows("accounts", ["id"]),
          this.fetchAllRows("categories", ["id"]),
          this.fetchAllRows("transactions", ["id", "version"]),
          this.fetchAllRows("batches", ["id"]),
          this.fetchAllRows("scenarios", ["id"], true),
          this.fetchAllRows("scenario_items", ["id"], true),
          this.fetchAllRows("settings", ["key"])
        ]);

        let settingsObj = { couple_names: "Paula & Alcides" };
        if (settings && settings.length > 0) {
          settings.forEach(s => {
            settingsObj[s.key] = s.value;
          });
        }

        const data = {
          accounts,
          categories,
          transactions,
          batches,
          scenarios,
          scenario_items: scenarioItems,
          settings: settingsObj
        };

        // Only overwrite local cache if cloud actually has data or local cache is empty
        // (prevents wiping local offline data before a fresh-DB login migration prompt)
        const hasCloudData = accounts.length > 0 || transactions.length > 0 || categories.length > 0;
        if (hasCloudData) {
          this.saveToLocalStorage(data);
        }
        return data;
      } catch (e) {
        console.error("Falha ao carregar do Supabase Cloud:", e);
        throw new Error("Erro ao carregar do Supabase: " + e.message);
      }
    }

    if (this.isUsingFileSystem && this.directoryHandle) {
      try {
        const accounts = await this.readJsonFile("accounts.json");
        const categories = await this.readJsonFile("categories.json");
        const transactions = await this.readJsonFile("transactions.json");
        const batches = await this.readJsonFile("batches.json");
        const scenarios = (await this.readJsonFile("scenarios.json")) || [];
        const scenario_items = (await this.readJsonFile("scenario_items.json")) || [];
        let settings = await this.readJsonFile("settings.json");

        if (!settings) {
          settings = { couple_names: "Paula & Alcides" };
        }

        if (accounts && categories && transactions && batches) {
          const data = { accounts, categories, transactions, batches, scenarios, scenario_items, settings };
          this.saveToLocalStorage(data);
          return data;
        } else {
          console.warn("Arquivos ausentes no OneDrive, usando dados locais.");
        }
      } catch (e) {
        console.error("Erro ao ler arquivos do OneDrive:", e);
        throw new Error("Erro ao ler arquivos da pasta OneDrive: " + e.message);
      }
    }
    return this.loadFromLocalStorage();
  }

  /**
   * Saves all relational data tables through the sequential write mutex.
   */
  async saveData({
    accounts,
    categories,
    transactions,
    batches,
    scenarios = [],
    scenario_items = [],
    settings,
    syncSettings = true,
    isAdmin = false
  }) {
    const data = { accounts, categories, transactions, batches, scenarios, scenario_items, settings };

    return new Promise((resolve, reject) => {
      this.writeQueue = this.writeQueue.then(async () => {
        try {
          this.lastSaveTime = Date.now();

          if (this.isUsingSupabase && this.supabase) {
            console.log("Gravando dados no Supabase Cloud...");
            const { data: { user } } = await this.supabase.auth.getUser();
            if (!user) {
              throw new Error("Usuário não autenticado no Supabase.");
            }

            // Preserve existing user_id when present to avoid hijacking ownership across couple members
            const accountsWithUser = (accounts || []).map(a => ({ ...a, user_id: a.user_id || user.id }));
            const categoriesWithUser = (categories || []).map(c => ({ ...c, user_id: c.user_id || user.id }));
            const batchesWithUser = (batches || []).map(b => ({ ...b, user_id: b.user_id || user.id }));
            const txsWithUser = (transactions || []).map(t => ({ ...t, user_id: t.user_id || user.id }));
            const scenariosWithUser = (scenarios || []).map(s => ({ ...s, user_id: s.user_id || user.id }));
            const itemsWithUser = (scenario_items || []).map(i => ({ ...i, user_id: i.user_id || user.id }));

            // Upsert parent tables before dependent tables
            await this.upsertInChunks("accounts", accountsWithUser);
            await this.upsertInChunks("categories", categoriesWithUser);
            await this.upsertInChunks("batches", batchesWithUser);
            await this.upsertInChunks("transactions", txsWithUser);
            await this.upsertInChunks("scenarios", scenariosWithUser, 500, true);
            await this.upsertInChunks("scenario_items", itemsWithUser, 500, true);

            if (syncSettings && settings) {
              const restrictedKeys = new Set(["admin_master_password", "user_roles"]);
              const settingsRows = Object.entries(settings)
                .filter(([key, val]) => val !== undefined && (isAdmin || !restrictedKeys.has(key)))
                .map(([key, val]) => ({
                  key,
                  value: val,
                  user_id: user.id
                }));
              if (settingsRows.length > 0) {
                await this.upsertInChunks("settings", settingsRows);
              }
            }

            this.lastSaveTime = Date.now();
            this.saveToLocalStorage(data);
            resolve();
            return;
          }

          // Local / OneDrive mode
          this.saveToLocalStorage(data);

          if (this.isUsingFileSystem && this.directoryHandle) {
            try {
              await this.saveToFileSystem(data);
            } catch (e) {
              console.error("Falha ao salvar no OneDrive, mantendo cópia em LocalStorage:", e);
              throw new Error("Erro de sincronização com o OneDrive. Suas alterações foram salvas localmente no navegador.");
            }
          }
          resolve();
        } catch (e) {
          console.error("Falha ao salvar dados:", e);
          reject(new Error("Falha ao salvar dados: " + e.message));
        }
      });
    });
  }

  /**
   * Explicitly deletes a scenario row from Supabase (cascades scenario_items via FK).
   */
  async deleteScenario(scenarioId) {
    if (!this.isUsingSupabase || !this.supabase) return;
    return new Promise((resolve, reject) => {
      this.writeQueue = this.writeQueue.then(async () => {
        try {
          this.lastSaveTime = Date.now();
          const { error } = await this.supabase.from("scenarios").delete().eq("id", scenarioId);
          if (error && error.code !== '42P01') throw error;
          this.lastSaveTime = Date.now();
          resolve();
        } catch (e) {
          reject(new Error("Falha ao excluir cenário no Supabase: " + e.message));
        }
      });
    });
  }

  /**
   * Explicitly deletes a scenario_item row from Supabase.
   */
  async deleteScenarioItem(itemId) {
    if (!this.isUsingSupabase || !this.supabase) return;
    return new Promise((resolve, reject) => {
      this.writeQueue = this.writeQueue.then(async () => {
        try {
          this.lastSaveTime = Date.now();
          const { error } = await this.supabase.from("scenario_items").delete().eq("id", itemId);
          if (error && error.code !== '42P01') throw error;
          this.lastSaveTime = Date.now();
          resolve();
        } catch (e) {
          reject(new Error("Falha ao excluir item de cenário no Supabase: " + e.message));
        }
      });
    });
  }

  /**
   * Pushes local storage snapshot to Supabase Cloud.
   */
  async migrateLocalDataToSupabase(snapshotData = null, isAdmin = true) {
    if (!this.isUsingSupabase || !this.supabase) {
      throw new Error("Supabase não está conectado.");
    }
    const localData = snapshotData || this.loadFromLocalStorage();
    await this.saveData({ ...localData, syncSettings: true, isAdmin });
  }

  // --- File System Helpers ---

  async readJsonFile(filename) {
    try {
      const fileHandle = await this.directoryHandle.getFileHandle(filename);
      const file = await fileHandle.getFile();
      const text = await file.text();
      return JSON.parse(text);
    } catch (e) {
      if (e && (e.name === "NotFoundError" || e.code === 8)) {
        return null;
      }
      throw e;
    }
  }

  async writeJsonFile(filename, data) {
    const fileHandle = await this.directoryHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(data, null, 2));
    await writable.close();
  }

  async saveToFileSystem({ accounts, categories, transactions, batches, scenarios = [], scenario_items = [], settings }) {
    await this.writeJsonFile("accounts.json", accounts);
    await this.writeJsonFile("categories.json", categories);
    await this.writeJsonFile("transactions.json", transactions);
    await this.writeJsonFile("batches.json", batches);
    await this.writeJsonFile("scenarios.json", scenarios);
    await this.writeJsonFile("scenario_items.json", scenario_items);
    if (settings) {
      await this.writeJsonFile("settings.json", settings);
    }
  }

  // --- LocalStorage Helpers ---

  loadFromLocalStorage() {
    return {
      accounts: safeParseLocalStorage("lumen_accounts", []),
      categories: safeParseLocalStorage("lumen_categories", []),
      transactions: safeParseLocalStorage("lumen_transactions", []),
      batches: safeParseLocalStorage("lumen_batches", []),
      scenarios: safeParseLocalStorage("lumen_scenarios", []),
      scenario_items: safeParseLocalStorage("lumen_scenario_items", []),
      settings: safeParseLocalStorage("lumen_settings", { couple_names: "Paula & Alcides" })
    };
  }

  saveToLocalStorage({ accounts, categories, transactions, batches, scenarios = [], scenario_items = [], settings }) {
    try {
      localStorage.setItem("lumen_accounts", JSON.stringify(accounts || []));
      localStorage.setItem("lumen_categories", JSON.stringify(categories || []));
      localStorage.setItem("lumen_transactions", JSON.stringify(transactions || []));
      localStorage.setItem("lumen_batches", JSON.stringify(batches || []));
      localStorage.setItem("lumen_scenarios", JSON.stringify(scenarios || []));
      localStorage.setItem("lumen_scenario_items", JSON.stringify(scenario_items || []));
      if (settings) {
        localStorage.setItem("lumen_settings", JSON.stringify(settings));
      }
    } catch (err) {
      // Never fail a confirmed cloud commit just because browser cache hit quota
      console.warn("Aviso: não foi possível atualizar cache local (LocalStorage):", err);
    }
  }

  populateDemoSeedData() {
    this.saveToLocalStorage({
      accounts: DEFAULT_ACCOUNTS,
      categories: DEFAULT_CATEGORIES,
      transactions: DEFAULT_TRANSACTIONS,
      batches: [],
      scenarios: [],
      scenario_items: [],
      settings: { couple_names: "Paula & Alcides" }
    });
  }

  /**
   * Subscribes to Supabase Postgres Realtime changes and Presence tracking.
   */
  setupRealtimeSync(onDbChange, onPresenceChange) {
    if (!this.supabase || !this.isUsingSupabase) return;

    this.disconnectRealtime();

    const email = this.currentUserEmail || localStorage.getItem("lumen_supabase_email") || "Convidado";
    let friendlyName = email.split('@')[0];
    friendlyName = friendlyName.charAt(0).toUpperCase() + friendlyName.slice(1);
    if (friendlyName.toLowerCase() === 'neto_gurgel') friendlyName = 'Alcides';

    this.realtimeChannel = this.supabase
      .channel("lumen-db-changes")
      .on("postgres_changes", { event: "*", schema: "public" }, (payload) => {
        onDbChange(payload);
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("Supabase Realtime status:", status);
        }
      });

    this.presenceChannel = this.supabase.channel("lumen-online-users", {
      config: { presence: { key: `${email}#${this.tabSessionId}` } }
    });

    this.presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = this.presenceChannel.presenceState();
        const byEmail = new Map();
        Object.entries(state).forEach(([key, presences]) => {
          const userMeta = presences[0] || {};
          const cleanEmail = userMeta.email || key.split('#')[0];
          if (!byEmail.has(cleanEmail)) {
            byEmail.set(cleanEmail, {
              email: cleanEmail,
              name: userMeta.name || cleanEmail.split('@')[0],
              online_at: userMeta.online_at
            });
          }
        });
        onPresenceChange(Array.from(byEmail.values()));
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await this.presenceChannel.track({
            email,
            name: friendlyName,
            online_at: new Date().toISOString()
          });
        }
      });
  }

  disconnectRealtime() {
    if (this.supabase) {
      if (this.realtimeChannel) {
        this.supabase.removeChannel(this.realtimeChannel);
        this.realtimeChannel = null;
      }
      if (this.presenceChannel) {
        this.supabase.removeChannel(this.presenceChannel);
        this.presenceChannel = null;
      }
    }
  }

  /**
   * Triggers atomic rollback of a CSV import batch via Postgres RPC.
   */
  async rollbackImportBatch(batchId, email) {
    if (!this.supabase || !this.isUsingSupabase) return;

    return new Promise((resolve, reject) => {
      this.writeQueue = this.writeQueue.then(async () => {
        try {
          this.lastSaveTime = Date.now();
          const { error } = await this.supabase.rpc("rollback_import_batch", {
            target_batch_id: batchId,
            active_user_email: email || this.currentUserEmail || ""
          });
          if (error) {
            console.error("Erro na RPC de reversão:", error);
            throw error;
          }
          this.lastSaveTime = Date.now();
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  // --- Self-Service Personal MCP Keys (Meta Muse IA / MCP Clients) ---

  /**
   * Computes standard FIPS 180-4 SHA-256 hex digest (uses WebCrypto when available,
   * with pure-JS fallback so file:// protocol in local desktop usage works seamlessly).
   */
  static async sha256Hex(text) {
    const data = new TextEncoder().encode(String(text));

    if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
      const hashBuffer = await crypto.subtle.digest("SHA-256", data);
      const bytes = new Uint8Array(hashBuffer);
      let hex = "";
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
      }
      return hex;
    }

    // Pure-JS FIPS 180-4 SHA-256 fallback (for non-secure file:// origins)
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);

    const bitLen = data.length * 8;
    const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(data);
    padded[data.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map(n => n.toString(16).padStart(8, "0"))
      .join("");
  }

  /**
   * Generates a 256-bit cryptographically random personal MCP token (lmn_<43 base64url chars>).
   */
  static generatePersonalMcpToken() {
    if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
      throw new Error("Gerador criptográfico indisponível neste navegador.");
    }
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64url = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `lmn_${base64url}`;
  }

  /**
   * Returns the Remote MCP Server endpoint URL derived from the active Supabase project URL.
   */
  getMcpEndpointUrl() {
    const raw =
      this._clientUrl ||
      localStorage.getItem("lumen_supabase_url") ||
      (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) ||
      "";
    const clean = raw.trim().replace(/\/$/, "").replace(/\/rest\/v1$/, "");
    return clean ? `${clean}/functions/v1/lumen-mcp` : "";
  }

  /**
   * Lists personal MCP keys (and all family keys when authenticated user is admin).
   * Selects ONLY non-sensitive metadata columns (token_hash is inaccessible via column-level grants).
   */
  async listMcpTokens() {
    if (!this.supabase || !this.isUsingSupabase) {
      return { currentUserId: null, tokens: [] };
    }
    const { data: authData, error: authErr } = await this.supabase.auth.getUser();
    if (authErr || !authData?.user) {
      throw new Error("Sessão Supabase não autenticada. Faça login novamente.");
    }
    const { data, error } = await this.supabase
      .from("mcp_tokens")
      .select("id, user_id, user_email, label, token_prefix, created_at, last_used_at, revoked_at")
      .is("revoked_at", null)
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Erro ao listar chaves de integração: ${error.message}`);
    }
    return {
      currentUserId: authData.user.id,
      tokens: data || []
    };
  }

  /**
   * Generates a new personal MCP key for the currently authenticated user, stores only its SHA-256 hash,
   * and returns the plaintext token once for volatile display.
   */
  async createMcpToken(label) {
    if (!this.supabase || !this.isUsingSupabase) {
      throw new Error("Conecte-se ao Supabase Cloud para gerar chaves do Muse IA.");
    }
    const cleanLabel = String(label || "").trim();
    if (cleanLabel.length < 1 || cleanLabel.length > 80) {
      throw new Error("Informe um apelido entre 1 e 80 caracteres (ex.: WhatsApp Alcides).");
    }

    const { data: authData, error: authErr } = await this.supabase.auth.getUser();
    if (authErr || !authData?.user || !authData.user.email) {
      throw new Error("Sessão expirada ou inválida. Faça login novamente no Supabase.");
    }

    const rawToken = Storage.generatePersonalMcpToken();
    const tokenHash = await Storage.sha256Hex(rawToken);
    const tokenPrefix = rawToken.slice(0, 12);

    const { data, error } = await this.supabase
      .from("mcp_tokens")
      .insert({
        user_id: authData.user.id,
        user_email: authData.user.email.trim().toLowerCase(),
        label: cleanLabel,
        token_prefix: tokenPrefix,
        token_hash: tokenHash
      })
      .select("id, user_id, user_email, label, token_prefix, created_at, last_used_at, revoked_at")
      .single();

    if (error) {
      throw new Error(error.message || "Falha ao salvar chave de integração.");
    }

    return {
      token: rawToken,
      record: data
    };
  }

  /**
   * Revokes an active personal MCP key immediately (own key, or any key for admin emergency revocation).
   */
  async revokeMcpToken(tokenId) {
    if (!this.supabase || !this.isUsingSupabase) {
      throw new Error("Conecte-se ao Supabase Cloud para revogar chaves.");
    }
    const { data, error } = await this.supabase
      .from("mcp_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", tokenId)
      .is("revoked_at", null)
      .select("id, revoked_at");

    if (error) {
      throw new Error(`Erro ao revogar chave: ${error.message}`);
    }
    if (!data || data.length === 0) {
      throw new Error("Chave não encontrada, já revogada ou sem permissão.");
    }
    return data[0];
  }
}
