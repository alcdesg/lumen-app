class AccountsPage {
  static _getKnownUserEmails(app, state, extraEmails = []) {
    const emailSet = new Set(['alcides@lumen.com.br', 'paula@lumen.com.br']);
    Object.keys((app.settings && app.settings.user_roles) || {}).forEach(e => {
      if (e) emailSet.add(String(e).toLowerCase().trim());
    });
    ((state && state.usersList) || []).forEach(u => {
      if (u && u.email) emailSet.add(String(u.email).toLowerCase().trim());
    });
    (extraEmails || []).forEach(e => {
      if (e) emailSet.add(String(e).toLowerCase().trim());
    });
    if (app.currentUserEmail) {
      emailSet.add(String(app.currentUserEmail).toLowerCase().trim());
    }
    return Array.from(emailSet).sort();
  }

  static _renderPermissionCheckboxes(app, state, cssClass, selectedAllowedEmails = null) {
    const emails = this._getKnownUserEmails(app, state, selectedAllowedEmails || []);
    const isSharedAll = !Array.isArray(selectedAllowedEmails) || selectedAllowedEmails.length === 0;
    const normalizedSelected = new Set((selectedAllowedEmails || []).map(e => String(e).toLowerCase().trim()));

    return emails.map(email => {
      const friendlyName = app.getDisplayNameForEmail(email);
      const isChecked = isSharedAll || normalizedSelected.has(email);
      return `
        <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer; font-size: 13px;">
          <input type="checkbox" class="${cssClass}" value="${escapeHtml(email)}" ${isChecked ? 'checked' : ''} style="width: auto; height: auto;">
          <span>${escapeHtml(friendlyName)}</span>
          <span style="font-size: 10px; color: var(--text-muted); font-family: monospace;">(${escapeHtml(email)})</span>
        </label>
      `;
    }).join('');
  }

  static render(app, state) {
    const canEdit = app.canEdit();
    const isAdmin = app.isAdmin();

    // 1. Render Accounts List
    let accountsRowsHtml = '';
    const activeAccounts = app.accounts.filter(a => a.is_active);

    if (activeAccounts.length === 0) {
      accountsRowsHtml = `<div class="empty-state">Nenhuma conta cadastrada. Cadastre sua primeira conta abaixo para começar.</div>`;
    } else {
      activeAccounts.forEach(acc => {
        const formattedInitial = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(acc.initial_balance);
        const isPrivate = Array.isArray(acc.allowed_emails) && acc.allowed_emails.length > 0;
        accountsRowsHtml += `
          <div class="acc-row-item" style="border-bottom: 1px solid var(--border-color); padding: 12px 0; gap: 8px;">
            <div>
              <div style="font-weight: 600; font-size:14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span>${escapeHtml(acc.name)}</span>
                ${isPrivate ? `<span class="badge" style="font-size: 10px; background: var(--color-warning-bg); color: var(--color-warning);">🔒 Restrita</span>` : ''}
              </div>
              <div style="font-size: 11px; color: var(--text-muted); margin-top:2px;">Saldo Inicial: ${formattedInitial}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
              ${canEdit ? `
                <button type="button" class="btn btn-secondary reconcile-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Conciliar saldo real do banco" style="padding: 4px 10px; font-size: 11px; height: auto;">
                  ⚖️ Conciliar
                </button>
                <button type="button" class="btn-action-icon edit-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Editar conta">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
                </button>
              ` : ''}
              ${isAdmin ? `
                <button type="button" class="btn-action-icon btn-delete delete-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Desativar conta">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
                </button>
              ` : ''}
            </div>
          </div>
        `;
      });
    }

    // 2. Render Categories Lists (Grouped by type)
    const activeCategories = app.categories.filter(c => c.is_active);
    const incomes = activeCategories.filter(c => c.type === 'income').sort((a, b) => a.name.localeCompare(b.name));
    const expenses = activeCategories.filter(c => c.type === 'expense').sort((a, b) => a.name.localeCompare(b.name));

    const renderCategoryList = (list, emptyLabel) => {
      if (list.length === 0) {
        return `<div style="font-size: 12px; color: var(--text-muted); padding: 6px 0;">${emptyLabel}</div>`;
      }
      return list.map(c => `
        <div class="acc-row-item" style="border-bottom: 1px dashed var(--border-color); padding: 8px 0;">
          <span style="font-weight: 500; font-size: 13px;">${escapeHtml(c.name)}</span>
          <div style="display: flex; align-items: center; gap: 4px;">
            ${canEdit ? `
              <button type="button" class="btn-action-icon edit-cat-btn" data-cat-id="${escapeHtml(c.id)}" title="Renomear categoria">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
              </button>
            ` : ''}
            ${isAdmin ? `
              <button type="button" class="btn-action-icon btn-delete delete-cat-btn" data-cat-id="${escapeHtml(c.id)}" title="Desativar categoria">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
              </button>
            ` : ''}
          </div>
        </div>
      `).join('');
    };

    const incomesHtml = renderCategoryList(incomes, 'Nenhuma categoria de receita.');
    const expensesHtml = renderCategoryList(expenses, 'Nenhuma categoria de despesa.');

    return `
      ${canEdit ? `
        <div class="section-card animate-fade-in" style="margin-bottom: 18px; padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; border-left: 3px solid var(--accent-primary);">
          <div>
            <strong style="font-size: 13px; color: var(--text-main);">Quer configurar contas, categorias do casal e contas fixas de uma só vez?</strong>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">O assistente guiado cria apenas o que ainda não existe, sem duplicar nada.</div>
          </div>
          <button type="button" id="accounts-launch-onboarding-btn" class="btn btn-primary" style="padding: 8px 14px; font-size: 12px;">✨ Assistente de Configuração</button>
        </div>
      ` : ''}
      <div class="double-split animate-fade-in">

        <!-- Left Column: Accounts -->
        <div class="section-card">
          <h3 class="card-title-btn">
            Contas de Origem
            <span class="badge badge-confirmed">${activeAccounts.length} Contas</span>
          </h3>
          <div class="acc-list" style="margin-bottom: 24px;">
            ${accountsRowsHtml}
          </div>

          ${canEdit ? `
            <h4 style="font-size:13px; margin-bottom:12px; text-transform:uppercase; color:var(--text-secondary);">Cadastrar Nova Conta</h4>
            <form id="add-account-form" class="modal-form">
              <div class="form-row">
                <label for="acc-new-name">Nome da Conta*</label>
                <input type="text" id="acc-new-name" placeholder="Ex: Conta Corrente Itaú, Reserva..." required autocomplete="off">
              </div>
              <div class="form-row">
                <label for="acc-new-balance">Saldo Inicial (R$)*</label>
                <input type="number" id="acc-new-balance" placeholder="0,00" step="0.01" value="0" required autocomplete="off">
              </div>
              ${isAdmin ? `
                <div class="form-row">
                  <label>Quem pode visualizar e editar esta conta? ${HelpHint.render('Marque todos para manter compartilhada, ou deixe apenas os e-mails autorizados para tornar a conta restrita.', 'top')}</label>
                  <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;">
                    ${this._renderPermissionCheckboxes(app, state, 'acc-perm-checkbox', null)}
                  </div>
                </div>
              ` : ''}
              <button type="submit" class="btn btn-primary" style="margin-top: 8px;">Adicionar Conta</button>
            </form>
          ` : `<p style="font-size: 12px; color: var(--text-muted);">Modo somente leitura (perfil Leitor).</p>`}
        </div>

        <!-- Right Column: Categories -->
        <div class="section-card">
          <h3 class="card-title-btn">
            Categorias Financeiras
            <span class="badge badge-planned">${activeCategories.length} Categorias</span>
          </h3>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 20px; margin-bottom: 24px;">
            <div>
              <h4 style="font-size:11px; text-transform:uppercase; color:var(--color-income); margin-bottom: 8px;">Receitas (Entradas)</h4>
              <div class="acc-list">
                ${incomesHtml}
              </div>
            </div>
            <div>
              <h4 style="font-size:11px; text-transform:uppercase; color:var(--color-expense); margin-bottom: 8px;">Despesas (Saídas)</h4>
              <div class="acc-list">
                ${expensesHtml}
              </div>
            </div>
          </div>

          ${canEdit ? `
            <h4 style="font-size:13px; margin-bottom:12px; text-transform:uppercase; color:var(--text-secondary);">Cadastrar Nova Categoria</h4>
            <form id="add-category-form" class="modal-form">
              <div class="form-row">
                <label for="cat-new-name">Nome da Categoria*</label>
                <input type="text" id="cat-new-name" placeholder="Ex: Cartão de Crédito, Supermercado, Salário..." required autocomplete="off">
              </div>
              <div class="form-row">
                <label for="cat-new-type">Tipo de Categoria*</label>
                <select id="cat-new-type">
                  <option value="expense">Despesa (Saída)</option>
                  <option value="income">Receita (Entrada)</option>
                </select>
              </div>
              <button type="submit" class="btn btn-primary" style="margin-top: 8px;">Adicionar Categoria</button>
            </form>
          ` : ''}
        </div>

      </div>

      <!-- Edit Account Modal (Parity with MCP manage_account) -->
      <div class="modal-overlay" id="edit-account-modal">
        <div class="modal-card" style="max-width: 460px;">
          <div class="modal-header">
            <h3>Editar Conta</h3>
            <button type="button" class="close-modal-btn" id="close-edit-acc-modal-btn">
              <svg viewBox="0 0 24 24" width="24" height="24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <form id="edit-account-form" class="modal-form">
            <input type="hidden" id="edit-acc-id">
            <div class="form-row">
              <label for="edit-acc-name">Nome da Conta*</label>
              <input type="text" id="edit-acc-name" required autocomplete="off">
            </div>
            <div class="form-row">
              <label for="edit-acc-balance">Saldo Inicial (R$)*</label>
              <input type="number" id="edit-acc-balance" step="0.01" required autocomplete="off">
            </div>
            ${isAdmin ? `
              <div class="form-row">
                <label>Permissões de Acesso (Admin)</label>
                <div id="edit-acc-perms-container" style="display: flex; flex-direction: column; gap: 8px; margin-top: 6px;"></div>
              </div>
            ` : ''}
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" id="cancel-edit-acc-modal-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary">Salvar Alterações</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const accForm = document.getElementById("add-account-form");
    const catForm = document.getElementById("add-category-form");

    // Lazy-load usersList for Admin (sequence + interaction guarded so open forms/modals never reset)
    if (app.isAdmin() && app.storage.isSupabaseConnected() && !state.usersListLoaded && !state.usersListLoading) {
      const reqSeq = (state.usersListReqSeq || 0) + 1;
      state.usersListReqSeq = reqSeq;
      state.usersListLoading = true;
      app.storage.getUsersList().then(users => {
        if (state.usersListReqSeq !== reqSeq || !app.storage.isSupabaseConnected()) return;
        state.usersList = users;
        state.usersListLoaded = true;
        state.usersListLoading = false;
        if (state.currentTab === 'accounts' && !appInstance.isUserInteracting()) {
          appInstance.renderActivePage();
        }
      }).catch(() => {
        if (state.usersListReqSeq !== reqSeq) return;
        state.usersListLoading = false;
      });
    }

    const collectAllowedEmails = (selector) => {
      const checkboxes = Array.from(document.querySelectorAll(selector));
      if (checkboxes.length === 0) return { valid: true, emails: [] };
      const checkedEmails = checkboxes
        .filter(cb => cb.checked)
        .map(cb => cb.value.toLowerCase().trim())
        .filter(Boolean);
      if (checkedEmails.length === 0) {
        return { valid: false, emails: [] };
      }
      const allChecked = checkboxes.every(cb => cb.checked);
      return { valid: true, emails: allChecked ? [] : checkedEmails };
    };

    const btnLaunchOnboarding = document.getElementById("accounts-launch-onboarding-btn");
    if (btnLaunchOnboarding && typeof OnboardingWizard !== "undefined") {
      btnLaunchOnboarding.addEventListener("click", () => {
        OnboardingWizard.open(app, appInstance);
      });
    }

    if (accForm) {
      let submitting = false;
      accForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submitting) return;
        const submitBtn = accForm.querySelector('button[type="submit"]');
        const name = document.getElementById("acc-new-name").value;
        const initial_balance = Number(document.getElementById("acc-new-balance").value);
        let finalAllowed = [];
        if (app.isAdmin()) {
          const permRes = collectAllowedEmails(".acc-perm-checkbox");
          if (!permRes.valid) {
            alert("Selecione pelo menos um usuário autorizado (marque todos para manter a conta compartilhada).");
            return;
          }
          finalAllowed = permRes.emails;
        }

        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          app.addAccount({ name, initial_balance, allowed_emails: finalAllowed });
          await app.save();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // Edit Account Modal handlers
    const editAccModal = document.getElementById("edit-account-modal");
    const editAccForm = document.getElementById("edit-account-form");
    const closeEditAcc = () => {
      if (editAccModal) editAccModal.classList.remove("active");
      if (typeof appInstance.flushPendingSyncIfIdle === 'function') appInstance.flushPendingSyncIfIdle();
    };
    const closeEditAccBtn = document.getElementById("close-edit-acc-modal-btn");
    const cancelEditAccBtn = document.getElementById("cancel-edit-acc-modal-btn");
    if (closeEditAccBtn) closeEditAccBtn.addEventListener("click", closeEditAcc);
    if (cancelEditAccBtn) cancelEditAccBtn.addEventListener("click", closeEditAcc);

    document.querySelectorAll(".edit-acc-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-acc-id");
        const acc = app.accounts.find(a => a.id === id && a.is_active);
        if (!acc || !editAccModal) return;

        document.getElementById("edit-acc-id").value = acc.id;
        document.getElementById("edit-acc-name").value = acc.name;
        document.getElementById("edit-acc-balance").value = acc.initial_balance;

        const permsContainer = document.getElementById("edit-acc-perms-container");
        if (permsContainer && app.isAdmin()) {
          permsContainer.innerHTML = AccountsPage._renderPermissionCheckboxes(
            app, state, 'edit-acc-perm-checkbox', acc.allowed_emails || []
          );
        }
        editAccModal.classList.add("active");
      });
    });

    if (editAccForm) {
      let submittingEdit = false;
      editAccForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submittingEdit) return;
        const id = document.getElementById("edit-acc-id").value;
        const name = document.getElementById("edit-acc-name").value;
        const initial_balance = Number(document.getElementById("edit-acc-balance").value);
        const submitBtn = editAccForm.querySelector('button[type="submit"]');

        const payload = { name, initial_balance };
        if (app.isAdmin()) {
          const permRes = collectAllowedEmails(".edit-acc-perm-checkbox");
          if (!permRes.valid) {
            alert("Selecione pelo menos um usuário autorizado (marque todos para manter a conta compartilhada).");
            return;
          }
          payload.allowed_emails = permRes.emails;
        }

        submittingEdit = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          app.updateAccount(id, payload);
          await app.save();
          closeEditAcc();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submittingEdit = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    if (catForm) {
      let submitting = false;
      catForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submitting) return;
        const submitBtn = catForm.querySelector('button[type="submit"]');
        const name = document.getElementById("cat-new-name").value;
        const type = document.getElementById("cat-new-type").value;

        submitting = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          app.addCategory({ name, type });
          await app.save();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submitting = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // Rename Category handler
    document.querySelectorAll(".edit-cat-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-cat-id");
        const cat = app.categories.find(c => c.id === id && c.is_active);
        if (!cat) return;
        const nextName = prompt(`Renomear categoria (${cat.type === 'income' ? 'Receita' : 'Despesa'}):`, cat.name);
        if (!nextName || !nextName.trim() || nextName.trim() === cat.name) return;
        try {
          app.updateCategory(id, { name: nextName.trim() });
          await app.save();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    document.querySelectorAll(".reconcile-acc-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-acc-id");
        if (appInstance && typeof appInstance.openBalanceReconcileModal === 'function') {
          appInstance.openBalanceReconcileModal(id);
        }
      });
    });

    document.querySelectorAll(".delete-acc-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const id = btn.getAttribute("data-acc-id");
        const acc = app.accounts.find(a => a.id === id);
        if (!acc) return;

        if (!confirm(`Deseja desativar a conta "${acc.name}"?`)) return;
        try {
          app.deleteAccount(id);
          await app.save();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    document.querySelectorAll(".delete-cat-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const id = btn.getAttribute("data-cat-id");
        const cat = app.categories.find(c => c.id === id);
        if (!cat) return;

        if (!confirm(`Deseja desativar a categoria "${cat.name}"?`)) return;
        try {
          app.deleteCategory(id);
          await app.save();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  }
}
