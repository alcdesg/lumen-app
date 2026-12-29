// Application Controller - initialized globally via index.html scripts

/**
 * Global HTML escaping utility to prevent XSS across all template renderers.
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
window.escapeHtml = escapeHtml;

class ApplicationController {
  constructor() {
    this.storage = new Storage();
    this.app = new LumenApp(this.storage);
    
    // Shared state between views
    this.state = {
      currentTab: 'panel',
      calendarState: {
        year: new Date().getFullYear(),
        month: new Date().getMonth(),
        viewMode: 'days'
      },
      txFilters: {
        search: '',
        type: 'all',
        account: 'all',
        category: 'all',
        status: 'all',
        member: 'all',
        showTrash: false,
        startDate: '',
        endDate: ''
      },
      importState: {
        status: 'idle',
        filename: '',
        fileText: '',
        errors: [],
        transactions: []
      }
    };

    // Apply saved device theme immediately (re-synced per authenticated email after app.init())
    this.applySavedTheme();
    this.syncTimeout = null;
    this.isSyncing = false;
    this.pendingSync = false;
    this.isQuickAddSubmitting = false;
    this._quickAddStatusManuallySet = false;
  }

  getThemeStorageKey() {
    const email = this.storage && this.storage.currentUserEmail
      ? this.storage.currentUserEmail.toLowerCase().trim()
      : null;
    return email ? `lumen_theme_${email}` : 'lumen_theme';
  }

  applySavedTheme() {
    const userKey = this.getThemeStorageKey();
    const savedTheme = localStorage.getItem(userKey) || localStorage.getItem('lumen_theme') || 'dark';
    localStorage.setItem('lumen_theme', savedTheme);
    if (savedTheme === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
    this.updateThemeUI();
  }

  setTheme(theme) {
    const normalized = theme === 'light' ? 'light' : 'dark';
    const userKey = this.getThemeStorageKey();
    localStorage.setItem(userKey, normalized);
    localStorage.setItem('lumen_theme', normalized);
    if (normalized === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
    this.updateThemeUI();
  }

  resetSessionScopedState() {
    this.state.mcpTokensReqSeq = (this.state.mcpTokensReqSeq || 0) + 1;
    this.state.mcpNewTokenReveal = null;
    this.state.mcpTokens = [];
    this.state.mcpTokensLoaded = false;
    this.state.mcpTokensLoading = false;
    this.state.mcpCurrentUserId = null;
    this.state.mcpTokensError = null;
    this.state.usersListReqSeq = (this.state.usersListReqSeq || 0) + 1;
    this.state.usersList = [];
    this.state.usersListLoaded = false;
    this.state.usersListLoading = false;
    this.state.usersListError = null;
  }

  _handleSessionExpiredIfNeeded(wasConnected) {
    if (wasConnected && !this.storage.isSupabaseConnected()) {
      this.resetSessionScopedState();
      const setupScreen = document.getElementById('setup-screen');
      if (setupScreen) setupScreen.classList.add('active');
      this.updateSyncUI();
      return true;
    }
    return false;
  }

  async start() {
    // 1. Initialize DB / local files
    await this.app.init();

    // 2. Setup setup overlay logic
    await this.initSetupScreen();

    // 3. Update dynamic welcome text & header date
    this.updateWelcomeText();
    this.updateHeaderDate();

    // 4. Setup global DOM event listeners
    this.setupGlobalEvents();

    // 5. Update connection UI indicators
    this.updateSyncUI();

    // 5.5 Update Tasks Badge counter
    this.updateTasksBadge();

    // 5.8 Update Theme Toggle UI
    this.updateThemeUI();

    // 6. Activating Realtime Sync on startup if connected
    this.initializeRealtime();

    // 7. Catch-up sync when returning online or focusing tab
    window.addEventListener('online', () => {
      if (this.storage.isSupabaseConnected()) this.performDatabaseSync(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.storage.isSupabaseConnected()) {
        this.performDatabaseSync(false);
      }
    });

    // 8. Initial Routing
    await this.router();
    window.addEventListener('hashchange', async () => await this.router());
  }

  updateHeaderDate() {
    const dateEl = document.getElementById('header-date');
    if (!dateEl) return;
    const formatted = new Date().toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    dateEl.textContent = formatted.charAt(0).toUpperCase() + formatted.slice(1);
  }

  async initSetupScreen() {
    const setupScreen = document.getElementById('setup-screen');
    const warningBar = document.getElementById('demo-warning-bar');
    if (!setupScreen) return;

    if (this.storage.isSupabaseConnected()) {
      setupScreen.classList.remove('active');
      if (warningBar) warningBar.style.display = 'none';
      this.applySavedTheme();
    } else {
      setupScreen.classList.add('active');
      if (warningBar) warningBar.style.display = 'none';

      // Prefill URL and Key inputs if saved or configured via window config
      const savedUrl = (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) || localStorage.getItem("lumen_supabase_url") || "https://jmxhhxitjqwjymwwzcvo.supabase.co";
      const savedKey = (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_KEY) || localStorage.getItem("lumen_supabase_key") || "";
      const savedEmail = localStorage.getItem("lumen_supabase_email");

      const urlInput = document.getElementById('setup-sb-url');
      const keyInput = document.getElementById('setup-sb-key');
      const emailInput = document.getElementById('setup-sb-email');
      const hiddenApiConfig = document.getElementById('saas-hidden-api-config');

      if (urlInput && savedUrl) urlInput.value = savedUrl;
      if (keyInput && savedKey) keyInput.value = savedKey;
      if (emailInput && savedEmail) emailInput.value = savedEmail;

      // Auto-expand server config on fresh browsers where SUPABASE_KEY isn't configured yet
      if (hiddenApiConfig && !savedKey) {
        hiddenApiConfig.style.display = 'flex';
      }
    }
  }

  updateWelcomeText() {
    const welcomeEl = document.getElementById('header-user-welcome');
    if (welcomeEl) {
      const displayName = this.storage.isSupabaseConnected()
        ? this.app.getDisplayNameForEmail(this.app.currentUserEmail)
        : (this.storage.isOneDriveConnected() ? 'Modo Local' : 'Modo Demo');
      const roleText = this.app.userRole === 'admin' ? 'Administrador' : (this.app.userRole === 'editor' ? 'Editor' : 'Leitor');
      welcomeEl.textContent = `Olá, ${displayName}! (${roleText})`;
    }
  }

  // Helper to check if user is actively editing a form, modal, or CSV reconciliation preview
  isUserInteracting() {
    // 1. Is any modal overlay active?
    if (document.querySelector('.modal-overlay.active')) return true;

    // 2. Is user actively reviewing/checking CSV reconciliation rows, holding unsaved recurring batch edits,
    //    or copying a newly revealed one-time MCP key in Settings?
    if (this.state.currentTab === 'import' && this.state.importState && this.state.importState.status === 'validating') {
      return true;
    }
    if (this.state.currentTab === 'settings' && this.state.mcpNewTokenReveal) {
      return true;
    }
    if (this.state.currentTab === 'recurring' && this.state.recurringState) {
      const rs = this.state.recurringState;
      if (Object.keys(rs.pendingEdits || {}).length > 0 || (rs.pendingNewMonths || []).length > 0) {
        return true;
      }
    }

    // 3. Is any input, select or textarea currently focused?
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT' || activeEl.tagName === 'TEXTAREA')) {
      return true;
    }

    return false;
  }

  flushPendingSyncIfIdle() {
    if (this.pendingSync && !this.isUserInteracting()) {
      this.pendingSync = false;
      this.performDatabaseSync(false);
    }
  }

  // Unified database synchronization handler with concurrency lock and focus shield
  async performDatabaseSync(forceRender = false) {
    // Defer BOTH state replacement and re-render while user is editing a modal/form
    if (!forceRender && this.isUserInteracting()) {
      this.pendingSync = true;
      console.log("Sincronização adiada enquanto o formulário/modal está ativo.");
      return;
    }

    if (this.isSyncing) {
      this.pendingSync = true;
      return;
    }

    this.isSyncing = true;
    const syncBtn = document.getElementById('header-sync-btn');
    let icon = null;
    let originalTitle = "";
    if (syncBtn) {
      icon = syncBtn.querySelector('.sync-icon');
      if (icon) icon.classList.add('spinning');
      syncBtn.setAttribute('disabled', 'true');
      originalTitle = syncBtn.getAttribute('title') || "Sincronizar Banco de Dados";
      syncBtn.setAttribute('title', 'Sincronizando alterações...');
    }

    try {
      console.log("Iniciando sincronização de dados...");
      const wasConnected = this.storage.isSupabaseConnected();
      await this.app.init();
      if (this._handleSessionExpiredIfNeeded(wasConnected)) {
        return;
      }
      this.updateWelcomeText();
      this.updateHeaderDate();
      this.updateSyncUI();
      this.updateTasksBadge();

      if (forceRender || !this.isUserInteracting()) {
        this.renderActivePage();
      } else {
        this.pendingSync = true;
      }
    } catch (err) {
      console.error("Falha ao sincronizar banco de dados:", err);
    } finally {
      this.isSyncing = false;
      if (syncBtn) {
        setTimeout(() => {
          if (icon) icon.classList.remove('spinning');
          syncBtn.removeAttribute('disabled');
          syncBtn.setAttribute('title', originalTitle);
        }, 600);
      }
      if (this.pendingSync && !this.isUserInteracting()) {
        this.pendingSync = false;
        this.performDatabaseSync(false);
      }
    }
  }

  /**
   * Router to match hash paths to UI pages.
   */
  async router() {
    const hash = window.location.hash || '#panel';
    const tabName = hash.substring(1);
    const prevTab = this.state.currentTab;
    this.state.currentTab = tabName;

    // Clear volatile one-time MCP key reveal whenever not on Settings
    if (tabName !== 'settings') {
      this.state.mcpNewTokenReveal = null;
      if (prevTab === 'settings') {
        this.state.mcpTokensLoaded = false;
      }
    }

    // Highlight active sidebar item
    document.querySelectorAll('.menu-item').forEach(el => el.classList.remove('active'));
    const activeMenu = document.getElementById(`nav-${tabName}`);
    if (activeMenu) {
      activeMenu.classList.add('active');
    }

    // "Veracidade imediata dos dados": Busca o estado atualizado do banco em toda navegação de tela
    if (this.storage.isSupabaseConnected()) {
      try {
        await this.app.init();
        if (this._handleSessionExpiredIfNeeded(true)) {
          return;
        }
        this.updateWelcomeText();
      } catch (err) {
        console.warn("Falha ao sincronizar dados na navegação. Usando cache local:", err);
      }
    }

    this.renderActivePage();
  }

  /**
   * Renders the page matching the current route hash and binds its specific event handlers.
   */
  renderActivePage() {
    const contentView = document.getElementById('content-view');
    if (!contentView) return;

    let html = '';
    let pageClass = null;

    switch (this.state.currentTab) {
      case 'panel':
        html = PanelPage.render(this.app, this.state);
        pageClass = PanelPage;
        break;
      case 'tasks':
        html = TasksPage.render(this.app, this.state);
        pageClass = TasksPage;
        break;
      case 'calendar':
        html = CalendarPage.render(this.app, this.state);
        pageClass = CalendarPage;
        break;
      case 'scenarios':
        html = ScenariosPage.render(this.app, this.state);
        pageClass = ScenariosPage;
        break;
      case 'transactions':
        html = TransactionsPage.render(this.app, this.state);
        pageClass = TransactionsPage;
        break;
      case 'recurring':
        html = RecurringPage.render(this.app, this.state);
        pageClass = RecurringPage;
        break;
      case 'budgets':
        html = BudgetsPage.render(this.app, this.state);
        pageClass = BudgetsPage;
        break;
      case 'accounts':
        html = AccountsPage.render(this.app, this.state);
        pageClass = AccountsPage;
        break;
      case 'import':
        html = ImportPage.render(this.app, this.state);
        pageClass = ImportPage;
        break;
      case 'history':
        html = HistoryPage.render(this.app, this.state);
        pageClass = HistoryPage;
        break;
      case 'help':
        html = HelpPage.render(this.app, this.state);
        pageClass = HelpPage;
        break;
      case 'settings':
        html = SettingsPage.render(this.app, this.state);
        pageClass = SettingsPage;
        break;
      default:
        html = `<div class="empty-state">Página não encontrada.</div>`;
    }

    contentView.innerHTML = html;

    // Toggle global add transaction button visibility via hidden attribute (works cleanly on both desktop flex and mobile FAB)
    const addBtn = document.getElementById('global-add-tx-btn');
    if (addBtn) {
      const shouldHide = !this.app.canEdit() || this.state.currentTab === 'scenarios';
      addBtn.hidden = shouldHide;
      addBtn.style.display = '';
    }
    
    // Bind specific events for the active page
    if (pageClass && typeof pageClass.initEvents === 'function') {
      pageClass.initEvents(this.app, this.state, this);
    }

    // Keep sidebar Tasks badge always synchronized with current data
    this.updateTasksBadge();
  }

  /**
   * Updates the synchronization pills and unified session action button in the sidebar.
   */
  updateSyncUI() {
    const odPill = document.getElementById('onedrive-sync-pill');
    const odConnectBtn = document.getElementById('connect-onedrive-btn');
    const odStatusText = odPill ? odPill.querySelector('.pill-text') : null;

    const sbPill = document.getElementById('supabase-sync-pill');
    const sbStatusText = sbPill ? sbPill.querySelector('.pill-text') : null;

    const isSbConnected = this.storage.isSupabaseConnected();
    const isOdConnected = this.storage.isOneDriveConnected();

    if (isSbConnected) {
      if (odPill) odPill.style.display = 'none';
      if (sbPill) {
        sbPill.style.display = 'flex';
        sbPill.classList.remove('disconnected');
        sbPill.classList.add('connected');
        if (sbStatusText) sbStatusText.textContent = 'Nuvem Ativa';
      }
    } else {
      if (sbPill) sbPill.style.display = 'none';
      if (odPill) {
        odPill.style.display = isOdConnected ? 'flex' : 'none';
        if (isOdConnected) {
          odPill.classList.remove('disconnected');
          odPill.classList.add('connected');
          if (odStatusText) odStatusText.textContent = 'OneDrive Ativo';
          if (odConnectBtn) {
            odConnectBtn.textContent = 'Desconectar';
            odConnectBtn.title = 'Desconectar da pasta do OneDrive';
          }
        }
      }
    }

    const logoutBtn = document.getElementById('logout-btn');
    const logoutText = document.getElementById('logout-btn-text');
    const setupScreen = document.getElementById('setup-screen');
    const isSetupActive = setupScreen && setupScreen.classList.contains('active');
    if (logoutBtn) {
      logoutBtn.style.display = isSetupActive ? 'none' : 'flex';
      if (isSbConnected) {
        if (logoutText) logoutText.textContent = 'Sair';
        logoutBtn.style.borderColor = 'var(--color-expense)';
        logoutBtn.style.color = 'var(--color-expense)';
      } else {
        if (logoutText) logoutText.textContent = 'Entrar na Nuvem';
        logoutBtn.style.borderColor = 'var(--accent-primary)';
        logoutBtn.style.color = 'var(--accent-primary)';
      }
    }
  }

  /**
   * Binds global application shell buttons and modal hooks.
   */
  setupGlobalEvents() {
    // Mobile Navigation Drawer triggers
    const menuToggleBtn = document.getElementById('mobile-menu-toggle-btn');
    const sidebar = document.querySelector('.app-sidebar');
    const overlay = document.getElementById('sidebar-overlay');

    if (menuToggleBtn && sidebar && overlay) {
      const toggleMenu = () => {
        sidebar.classList.toggle('active');
        overlay.classList.toggle('active');
      };

      menuToggleBtn.addEventListener('click', toggleMenu);
      overlay.addEventListener('click', toggleMenu);

      // Auto-close menu drawer when selecting page route links on mobile
      document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', () => {
          if (window.innerWidth <= 768) {
            sidebar.classList.remove('active');
            overlay.classList.remove('active');
          }
        });
      });
    }

    // 0. Setup screen triggers
    const setupSkipBtn = document.getElementById('setup-skip-btn');
    const apiToggleBtn = document.getElementById('setup-api-toggle-btn');
    const hiddenApiConfig = document.getElementById('saas-hidden-api-config');

    if (apiToggleBtn && hiddenApiConfig) {
      apiToggleBtn.addEventListener('click', () => {
        const isHidden = hiddenApiConfig.style.display === 'none';
        hiddenApiConfig.style.display = isHidden ? 'flex' : 'none';
      });
    }

    if (setupSkipBtn) {
      setupSkipBtn.addEventListener('click', async () => {
        const setupScreen = document.getElementById('setup-screen');
        if (setupScreen) setupScreen.classList.remove('active');
        const warningBar = document.getElementById('demo-warning-bar');
        if (warningBar) warningBar.style.display = 'block';

        // Always isolate Demo Mode with fresh fictional seed data (never expose stale cloud cache!)
        localStorage.removeItem("lumen_supabase_email");
        this.storage.currentUserEmail = null;
        this.storage.populateDemoSeedData();
        this.resetSessionScopedState();

        await this.app.init();

        // Enforce guest viewer role and re-filter visible data
        this.app.currentUserEmail = null;
        this.app.userRole = 'viewer';
        this.app.filterVisibleData();

        this.applySavedTheme();
        this.updateWelcomeText();
        this.updateSyncUI();
        this.renderActivePage();
      });
    }

    // 0.3 Forgot password link
    const forgotPwdLink = document.getElementById('forgot-password-link');
    if (forgotPwdLink) {
      forgotPwdLink.addEventListener('click', async (e) => {
        e.preventDefault();
        const emailField = document.getElementById('setup-sb-email');
        const defaultEmail = emailField ? emailField.value.trim() : '';
        const email = prompt('Digite o e-mail da sua conta para enviar o link de redefinição de senha:', defaultEmail);
        if (!email || !email.trim()) return;

        const url = (document.getElementById('setup-sb-url')?.value || '').trim() ||
          (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) ||
          localStorage.getItem('lumen_supabase_url') ||
          'https://jmxhhxitjqwjymwwzcvo.supabase.co';
        const key = (document.getElementById('setup-sb-key')?.value || '').trim() ||
          (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_KEY) ||
          localStorage.getItem('lumen_supabase_key') || '';

        if (!key) {
          alert('Informe a Anon Key em "Configurar servidor Supabase" antes de solicitar recuperação de senha, ou peça ao administrador do Lumen.');
          const cfg = document.getElementById('saas-hidden-api-config');
          if (cfg) cfg.style.display = 'flex';
          return;
        }
        try {
          await this.storage.sendPasswordReset(url, key, email);
          alert(`Se existir uma conta para ${email.trim()}, enviamos um link de redefinição para a caixa de entrada (ou peça ao administrador para redefinir).`);
        } catch (err) {
          alert('Não foi possível enviar o e-mail de recuperação: ' + err.message);
        }
      });
    }

    // 0.5 Supabase setup screen events (Unified Login)
    const setupSbForm = document.getElementById('setup-supabase-form');
    if (setupSbForm) {
      setupSbForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        let url = document.getElementById('setup-sb-url').value.trim();
        let key = document.getElementById('setup-sb-key').value.trim();
        const email = document.getElementById('setup-sb-email').value.trim();
        const pass = document.getElementById('setup-sb-pass').value;
        const rememberCheckbox = document.getElementById('setup-sb-remember');
        const remember = rememberCheckbox ? rememberCheckbox.checked : false;

        if (!url) url = (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) || localStorage.getItem("lumen_supabase_url") || "https://jmxhhxitjqwjymwwzcvo.supabase.co";
        if (!key) key = (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_KEY) || localStorage.getItem("lumen_supabase_key") || "";

        if (!key) {
          const cfg = document.getElementById('saas-hidden-api-config');
          if (cfg) cfg.style.display = 'flex';
          alert('Cole a Anon Key do Supabase em "Configurar servidor Supabase" para iniciar sessão neste navegador.');
          document.getElementById('setup-sb-key')?.focus();
          return;
        }

        const submitBtn = setupSbForm.querySelector('button[type="submit"]');
        const originalText = submitBtn.textContent;
        submitBtn.textContent = 'Conectando...';
        submitBtn.setAttribute('disabled', 'true');

        try {
          await this.storage.loginSupabase(url, key, email, pass, remember);
          this.storage.clearLocalFinancialCache();
          this.resetSessionScopedState();

          await this.app.init();
          this.initializeRealtime();

          const setupScreen = document.getElementById('setup-screen');
          if (setupScreen) setupScreen.classList.remove('active');
          const warningBar = document.getElementById('demo-warning-bar');
          if (warningBar) warningBar.style.display = 'none';

          this.applySavedTheme();
          this.updateWelcomeText();
          this.updateSyncUI();
          this.updateTasksBadge();
          this.renderActivePage();
        } catch (err) {
          alert('Erro de conexão com o Supabase: ' + err.message);
        } finally {
          submitBtn.textContent = originalText;
          submitBtn.removeAttribute('disabled');
        }
      });
    }

    // 1. OneDrive Connection Button (Offline mode only)
    const connectBtn = document.getElementById('connect-onedrive-btn');
    if (connectBtn) {
      connectBtn.addEventListener('click', async () => {
        if (this.storage.isOneDriveConnected()) {
          if (confirm('Deseja desconectar a pasta do OneDrive? O aplicativo voltará ao modo local.')) {
            await this.storage.disconnectOneDriveFolder();
            await this.app.init();
            this.updateSyncUI();
            const warningBar = document.getElementById('demo-warning-bar');
            if (warningBar) warningBar.style.display = 'block';
            this.renderActivePage();
          }
        } else {
          try {
            alert('Selecione a pasta do OneDrive configurada em seu computador.');
            const connected = await this.storage.connectOneDriveFolder();
            if (connected) {
              await this.app.init();
              this.updateSyncUI();
              const warningBar = document.getElementById('demo-warning-bar');
              if (warningBar) warningBar.style.display = 'none';
              this.renderActivePage();
            }
          } catch (e) {
            alert('Não foi possível conectar a pasta: ' + e.message);
          }
        }
      });
    }

    // 1.8 Unified Logout / Enter Cloud Button Click Handler
    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        if (!this.storage.isSupabaseConnected()) {
          // In Demo Mode: open Login screen directly
          const setupScreen = document.getElementById('setup-screen');
          if (setupScreen) setupScreen.classList.add('active');
          this.updateSyncUI();
          return;
        }
        if (confirm("Deseja mesmo sair da sua conta?")) {
          this.resetSessionScopedState();
          try {
            await this.storage.logoutSupabase();
            window.location.reload();
          } catch (err) {
            alert("Erro ao deslogar: " + err.message);
          }
        }
      });
    }

    // 1.9 Manual Sincronizar Button Click Handler
    const syncBtn = document.getElementById('header-sync-btn');
    if (syncBtn) {
      syncBtn.addEventListener('click', () => this.performDatabaseSync(true));
    }

    // 2. Quick Add Modal triggers
    const quickAddModal = document.getElementById('quick-add-modal');
    const openQuickAddBtn = document.getElementById('global-add-tx-btn');
    const closeQuickAddBtn = document.getElementById('close-quick-add-btn');
    const cancelQuickAddBtn = document.getElementById('cancel-quick-add-btn');
    const quickAddForm = document.getElementById('quick-add-form');

    openQuickAddBtn.addEventListener('click', () => this.openQuickAddModal());
    const closeQuickAddModal = () => {
      quickAddModal.classList.remove('active');
      this.flushPendingSyncIfIdle();
    };
    closeQuickAddBtn.addEventListener('click', closeQuickAddModal);
    cancelQuickAddBtn.addEventListener('click', closeQuickAddModal);

    // Flush deferred Realtime syncs once inputs blur
    document.addEventListener('focusout', () => {
      setTimeout(() => this.flushPendingSyncIfIdle(), 150);
    });

    // Form validation submit (with double-submit guard & Math.abs sign safety)
    quickAddForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (this.isQuickAddSubmitting) return;
      if (!this.app.canEdit()) {
        alert("Permissão negada: seu perfil é apenas leitura.");
        return;
      }

      const rawAmount = Number(document.getElementById('tx-amount').value);
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
        alert("Informe um valor numérico positivo maior que zero.");
        return;
      }
      const amountInput = Math.round(Math.abs(rawAmount) * 100) / 100;
      const description = document.getElementById('tx-description').value;
      const date = document.getElementById('tx-date').value;
      const status = document.getElementById('tx-status').value;
      const account_id = document.getElementById('tx-account').value;
      const category_id = document.getElementById('tx-category').value;
      const member = document.getElementById('tx-member').value;

      const amount = this.currentQuickAddType === 'income' ? amountInput : -amountInput;
      const submitBtn = quickAddForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : '';

      this.isQuickAddSubmitting = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Salvando...';
      }

      try {
        if (this.currentQuickAddType === 'transfer') {
          const destAccountId = document.getElementById('tx-dest-account').value;
          this.app.addTransfer({
            source_account_id: account_id,
            destination_account_id: destAccountId,
            amount: amountInput,
            date,
            description,
            status,
            member
          });
        } else {
          this.app.addTransaction({
            account_id,
            category_id,
            description,
            amount,
            date,
            status,
            member
          });
        }

        await this.app.save();
        quickAddModal.classList.remove('active');
        this.updateTasksBadge();
        this.renderActivePage();
      } catch (err) {
        alert(err.message);
      } finally {
        this.isQuickAddSubmitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    });

    // Toggle income / expense / transfer inside modal
    const toggleExpense = document.getElementById('toggle-expense');
    const toggleIncome = document.getElementById('toggle-income');
    const toggleTransfer = document.getElementById('toggle-transfer');

    this.currentQuickAddType = 'expense';

    const setQuickAddType = (type) => {
      this.currentQuickAddType = type;
      toggleExpense.classList.toggle('active-expense', type === 'expense');
      toggleIncome.classList.toggle('active-income', type === 'income');
      if (toggleTransfer) toggleTransfer.classList.toggle('active-transfer', type === 'transfer');

      const catRow = document.getElementById('tx-category-row');
      const catSelect = document.getElementById('tx-category');
      const destRow = document.getElementById('tx-dest-account-row');
      const destSelect = document.getElementById('tx-dest-account');
      const accLabel = document.getElementById('tx-account-label');
      const descInput = document.getElementById('tx-description');

      if (type === 'transfer') {
        if (catRow) catRow.style.display = 'none';
        if (catSelect) catSelect.required = false;
        if (destRow) destRow.style.display = 'flex';
        if (destSelect) destSelect.required = true;
        if (accLabel) accLabel.textContent = 'Conta de Origem*';
        if (descInput) {
          descInput.required = false;
          descInput.placeholder = 'Opcional (ex: Reserva Mensal)';
        }
      } else {
        if (catRow) catRow.style.display = 'flex';
        if (catSelect) catSelect.required = true;
        if (destRow) destRow.style.display = 'none';
        if (destSelect) destSelect.required = false;
        if (accLabel) accLabel.textContent = 'Conta*';
        if (descInput) {
          descInput.required = true;
          descInput.placeholder = 'Ex: Supermercado Semanal';
        }
        this.populateQuickAddCategories(type);
      }
    };

    this._setQuickAddType = setQuickAddType;
    toggleExpense.addEventListener('click', () => setQuickAddType('expense'));
    toggleIncome.addEventListener('click', () => setQuickAddType('income'));
    if (toggleTransfer) toggleTransfer.addEventListener('click', () => setQuickAddType('transfer'));

    // Auto-update #tx-status when #tx-date changes (unless user explicitly overrode status)
    const txDateEl = document.getElementById('tx-date');
    const txStatusEl = document.getElementById('tx-status');
    if (txDateEl && txStatusEl) {
      txStatusEl.addEventListener('change', () => {
        this._quickAddStatusManuallySet = true;
      });
      txDateEl.addEventListener('change', () => {
        if (!this._quickAddStatusManuallySet && txDateEl.value) {
          const today = new Date().toLocaleDateString('en-CA');
          txStatusEl.value = txDateEl.value <= today ? 'confirmed' : 'planned';
        }
      });
    }

    // Theme Toggle Click Handler
    const themeToggleBtn = document.getElementById('theme-toggle-btn');
    if (themeToggleBtn) {
      themeToggleBtn.addEventListener('click', () => {
        const isLight = document.body.classList.contains('light-theme');
        this.setTheme(isLight ? 'dark' : 'light');
        if (this.state.currentTab === 'settings') {
          this.renderActivePage();
        }
      });
    }

    // Quick Add Category Click Handler
    const quickAddNewCatBtn = document.getElementById('quick-add-new-cat-btn');
    if (quickAddNewCatBtn) {
      quickAddNewCatBtn.addEventListener('click', async () => {
        const type = this.currentQuickAddType || 'expense';
        const labelType = type === 'income' ? 'Receita' : 'Despesa';
        const name = prompt(`Criar Nova Categoria de ${labelType}:\nDigite o nome da categoria:`);
        if (name && name.trim()) {
          const cleanName = name.trim();
          const norm = normalizeName(cleanName);
          let cat = this.app.categories.find(c => c.is_active && normalizeName(c.name) === norm && c.type === type);
          if (!cat) {
            try {
              cat = this.app.addCategory({ name: cleanName, type });
              await this.app.save();
            } catch (err) {
              alert(err.message);
              return;
            }
          }
          this.populateQuickAddCategories(type);
          const catSelect = document.getElementById('tx-category');
          if (catSelect) {
            catSelect.value = cat.id;
          }
        }
      });
    }

    // Quick Add Account Click Handler
    const quickAddNewAccBtn = document.getElementById('quick-add-new-acc-btn');
    if (quickAddNewAccBtn) {
      quickAddNewAccBtn.addEventListener('click', async () => {
        const name = prompt("Criar Nova Conta:\nDigite o nome da conta:");
        if (name && name.trim()) {
          const cleanName = name.trim();
          const norm = normalizeName(cleanName);
          let acc = this.app.accounts.find(a => a.is_active && normalizeName(a.name) === norm);
          if (!acc) {
            try {
              acc = this.app.addAccount({ name: cleanName, initial_balance: 0 });
              await this.app.save();
            } catch (err) {
              alert(err.message);
              return;
            }
          }
          this.populateQuickAddAccounts();
          const accSelect = document.getElementById('tx-account');
          if (accSelect) {
            accSelect.value = acc.id;
          }
        }
      });
    }

    // 3. Suporte a toque no celular para Tooltips contextuais (.help-hint)
    document.addEventListener('click', (e) => {
      const hint = e.target.closest('.help-hint');
      if (hint) {
        hint.classList.toggle('active');
        // Fecha as outras tooltips ativas
        document.querySelectorAll('.help-hint').forEach(h => {
          if (h !== hint) h.classList.remove('active');
        });
      } else {
        // Clicou fora, fecha todas
        document.querySelectorAll('.help-hint').forEach(h => h.classList.remove('active'));
      }
    });
  }

  /**
   * Opens the Quick Add Modal pre-populating fields.
   * 
   * @param {string} dateStr Optional date format YYYY-MM-DD
   */
  openBalanceReconcileModal(accountId = null) {
    if (typeof BalanceReconcileModal !== 'undefined') {
      BalanceReconcileModal.open(this.app, this, accountId);
    }
  }

  openRecurringSeries(seriesKey = null, mode = 'grid') {
    const seriesList = this.app.getRecurringSeries();
    const rs = RecurringPage._ensureState(this.state, seriesList);
    rs.activeMode = mode;
    if (seriesKey) {
      rs.selectedSeriesKey = seriesKey;
      rs.pendingEdits = {};
      rs.pendingNewMonths = [];
      rs.unlockedTxIds = [];
      rs.searchSeries = '';
      const found = seriesList.find(s => s.key === seriesKey);
      if (found) {
        rs.installmentForm.targetMode = 'existing';
        rs.installmentForm.seriesKey = seriesKey;
        rs.installmentForm.dueDay = found.typicalDay;
      }
    }
    if (window.location.hash === '#recurring') {
      this.renderActivePage();
    } else {
      window.location.hash = '#recurring';
    }
  }

  openTransactionsForBudget({ categoryId, monthKey, member = 'all' }) {
    const [y, m] = String(monthKey || '').split('-').map(Number);
    let startDate = '';
    let endDate = '';
    if (y && m) {
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      startDate = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
      endDate = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
    this.state.txFilters = {
      search: '',
      type: 'expense',
      account: 'all',
      category: categoryId || 'all',
      status: 'all',
      member: member && member !== 'all' ? member : 'all',
      showTrash: false,
      startDate,
      endDate
    };
    if (window.location.hash === '#transactions') {
      this.renderActivePage();
    } else {
      window.location.hash = '#transactions';
    }
  }

  openQuickAddModal(dateStr = '') {
    if (!this.app.canEdit()) {
      alert("Acesso restrito: seu perfil possui apenas permissão de leitura.");
      return;
    }

    const quickAddModal = document.getElementById('quick-add-modal');
    const quickAddForm = document.getElementById('quick-add-form');
    
    // Clear and reset form fields
    quickAddForm.reset();
    this._quickAddStatusManuallySet = false;
    
    // Default values
    const today = new Date().toLocaleDateString('en-CA');
    document.getElementById('tx-date').value = dateStr || today;
    document.getElementById('tx-status').value = (dateStr || today) <= today ? 'confirmed' : 'planned';

    // Populate Account & Member selects
    this.populateQuickAddAccounts();
    this.populateQuickAddMembers();

    // Reset toggle to Expense
    if (typeof this._setQuickAddType === 'function') {
      this._setQuickAddType('expense');
    } else {
      const toggleExpense = document.getElementById('toggle-expense');
      const toggleIncome = document.getElementById('toggle-income');
      this.currentQuickAddType = 'expense';
      toggleExpense.classList.add('active-expense');
      toggleIncome.classList.remove('active-income');
      this.populateQuickAddCategories('expense');
    }

    // Open modal
    quickAddModal.classList.add('active');
    
    // Set focus on amount field
    setTimeout(() => {
      document.getElementById('tx-amount').focus();
    }, 150);
  }

  populateQuickAddMembers() {
    const memSelect = document.getElementById('tx-member');
    if (!memSelect) return;
    const members = this.app.getMemberOptions();
    memSelect.innerHTML = members
      .map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m === 'Casal' ? 'Casal (Compartilhado)' : m)}</option>`)
      .join('');
    memSelect.value = 'Casal';
  }

  populateQuickAddAccounts() {
    const accSelect = document.getElementById('tx-account');
    const destSelect = document.getElementById('tx-dest-account');
    if (!accSelect) return;

    const sortedAccs = [...this.app.accounts]
      .filter(a => a.is_active)
      .sort((a, b) => a.name.localeCompare(b.name));

    if (sortedAccs.length === 0) {
      accSelect.innerHTML = `<option value="">-- Clique em "+" para criar uma conta --</option>`;
      if (destSelect) destSelect.innerHTML = `<option value="">-- Cadastre ao menos 2 contas --</option>`;
      return;
    }

    const optsHtml = sortedAccs
      .map(acc => `<option value="${escapeHtml(acc.id)}">${escapeHtml(acc.name)}</option>`)
      .join('');
    accSelect.innerHTML = optsHtml;
    if (destSelect) {
      destSelect.innerHTML = optsHtml;
      if (sortedAccs.length >= 2) {
        destSelect.value = sortedAccs[1].id;
      }
    }
  }

  populateQuickAddCategories(type) {
    const catSelect = document.getElementById('tx-category');
    if (!catSelect) return;

    const sortedCats = [...this.app.categories]
      .filter(c => c.is_active && c.type === type)
      .sort((a, b) => a.name.localeCompare(b.name));

    if (sortedCats.length === 0) {
      catSelect.innerHTML = `<option value="">-- Clique em "+" para criar uma categoria --</option>`;
      return;
    }

    catSelect.innerHTML = sortedCats
      .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  updateTasksBadge() {
    const today = new Date().toLocaleDateString('en-CA');
    const pendingCount = typeof this.app.getPendingTasksDisplayCount === 'function'
      ? this.app.getPendingTasksDisplayCount(today)
      : this.app.getPendingPlannedTransactions(today).length;
    const badgeEl = document.getElementById("tasks-badge");
    if (badgeEl) {
      if (pendingCount > 0) {
        badgeEl.textContent = pendingCount;
        badgeEl.style.display = "inline-block";
      } else {
        badgeEl.style.display = "none";
      }
    }
  }

  updateThemeUI() {
    const themeIcon = document.getElementById("theme-icon");
    const themeText = document.getElementById("theme-text");
    if (!themeIcon || !themeText) return;

    const isLight = document.body.classList.contains("light-theme");
    
    if (isLight) {
      themeText.textContent = "Modo Escuro";
      // Moon Icon path
      themeIcon.innerHTML = `<path d="M12.3 22h-.1c-5.4 0-10-4.6-10-10 0-4.3 2.9-8.1 7.1-9.2.6-.2 1.3.3 1.2 1-.2 1.4.1 2.9.8 4.1 1.2 2.2 3.4 3.7 5.9 3.9.7.1 1.1.8.8 1.4-1.2 3.8-4.9 6.8-8.8 6.8z" fill="currentColor"/>`;
    } else {
      themeText.textContent = "Modo Claro";
      // Sun Icon path
      themeIcon.innerHTML = `<path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41l-1.06-1.06zm1.06-12.37c-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41zm-12.37 12.37c-.39-.39-1.03-.39-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41z" fill="currentColor"/>`;
    }
  }

  /**
   * Initializes Supabase Realtime DB synchronization and Presence tracking.
   */
  initializeRealtime() {
    if (!this.storage.isSupabaseConnected()) return;

    this.storage.setupRealtimeSync(
      // 1. Mudanças de Banco em Tempo Real (Realtime com filtro por fingerprint de mutação própria)
      async (payload) => {
        if (typeof this.storage.isSelfMutation === 'function' && this.storage.isSelfMutation(payload)) {
          return;
        }

        console.log("App: Alteração externa detectada no Supabase. Agendando sincronização...");
        if (this.syncTimeout) clearTimeout(this.syncTimeout);
        this.syncTimeout = setTimeout(() => {
          this.performDatabaseSync(false);
        }, 300);
      },
      // 2. Mudanças na lista de usuários online (Presence)
      (onlineUsers) => {
        const presenceEl = document.getElementById("header-presence");
        if (!presenceEl) return;

        if (onlineUsers.length > 0) {
          presenceEl.style.display = "inline-flex";
          const names = onlineUsers.map(u => escapeHtml(u.name)).join(", ");
          presenceEl.innerHTML = `
            <span style="display: inline-block; width: 6px; height: 6px; background-color: var(--color-income); border-radius: 50%; align-self: center; margin-right: 4px; box-shadow: 0 0 8px var(--color-income);"></span>
            Online: ${names}
          `;
        } else {
          presenceEl.style.display = "none";
        }
      }
    );
  }
}

// Start Controller
const controller = new ApplicationController();
window.controller = controller;
controller.start();
