class AccountsPage {
  static render(app, state) {
    const canEdit = app.canEdit();
    const isAdmin = app.isAdmin();

    // 1. Render Accounts List
    let accountsRowsHtml = '';
    const activeAccounts = app.accounts.filter(a => a.is_active);

    if (activeAccounts.length === 0) {
      accountsRowsHtml = `<div class="empty-state">Nenhuma conta cadastrada.</div>`;
    } else {
      activeAccounts.forEach(acc => {
        const formattedInitial = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(acc.initial_balance);
        accountsRowsHtml += `
          <div class="acc-row-item" style="border-bottom: 1px solid var(--border-color); padding: 12px 0;">
            <div>
              <div style="font-weight: 600; font-size:14px;">${escapeHtml(acc.name)}</div>
              <div style="font-size: 11px; color: var(--text-muted); margin-top:2px;">Saldo Inicial: ${formattedInitial}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              ${canEdit ? `
                <button type="button" class="btn btn-secondary reconcile-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Conciliar saldo real do banco" style="padding: 4px 10px; font-size: 11px; height: auto;">
                  ⚖️ Conciliar
                </button>
              ` : ''}
              ${isAdmin ? `
                <button class="btn-action-icon btn-delete delete-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Excluir conta">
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
    const incomes = activeCategories.filter(c => c.type === 'income');
    const expenses = activeCategories.filter(c => c.type === 'expense');

    let incomesHtml = '';
    if (incomes.length === 0) {
      incomesHtml = `<div style="font-size: 12px; color: var(--text-muted); padding: 6px 0;">Nenhuma categoria de receita.</div>`;
    } else {
      incomes.forEach(c => {
        incomesHtml += `
          <div class="acc-row-item" style="border-bottom: 1px dashed var(--border-color); padding: 8px 0;">
            <span style="font-weight: 500; font-size: 13px;">${escapeHtml(c.name)}</span>
            ${isAdmin ? `
              <button class="btn-action-icon btn-delete delete-cat-btn" data-cat-id="${escapeHtml(c.id)}" title="Excluir categoria">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
              </button>
            ` : ''}
          </div>
        `;
      });
    }

    let expensesHtml = '';
    if (expenses.length === 0) {
      expensesHtml = `<div style="font-size: 12px; color: var(--text-muted); padding: 6px 0;">Nenhuma categoria de despesa.</div>`;
    } else {
      expenses.forEach(c => {
        expensesHtml += `
          <div class="acc-row-item" style="border-bottom: 1px dashed var(--border-color); padding: 8px 0;">
            <span style="font-weight: 500; font-size: 13px;">${escapeHtml(c.name)}</span>
            ${isAdmin ? `
              <button class="btn-action-icon btn-delete delete-cat-btn" data-cat-id="${escapeHtml(c.id)}" title="Excluir categoria">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
              </button>
            ` : ''}
          </div>
        `;
      });
    }

    const renderPermissionCheckboxes = () => {
      const registeredEmails = Object.keys((app.settings && app.settings.user_roles) || {});
      const activeEmail = app.currentUserEmail || "";
      if (activeEmail && !registeredEmails.includes(activeEmail)) {
        registeredEmails.push(activeEmail);
      }

      if (registeredEmails.length > 0) {
        return registeredEmails.map(email => {
          let friendlyName = email.split('@')[0];
          friendlyName = friendlyName.charAt(0).toUpperCase() + friendlyName.slice(1);
          if (friendlyName.toLowerCase() === 'neto_gurgel') friendlyName = 'Alcides';
          return `
            <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer; font-size: 13px;">
              <input type="checkbox" class="acc-perm-checkbox" value="${escapeHtml(email)}" checked style="width: auto; height: auto;"> ${escapeHtml(friendlyName)}
            </label>
          `;
        }).join('');
      }
      return `
        <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer; font-size: 13px;">
          <input type="checkbox" class="acc-perm-checkbox" value="paula@lumen.com.br" checked style="width: auto; height: auto;"> Paula
        </label>
        <label style="display: flex; align-items: center; gap: 6px; font-weight: normal; cursor: pointer; font-size: 13px;">
          <input type="checkbox" class="acc-perm-checkbox" value="alcides@lumen.com.br" checked style="width: auto; height: auto;"> Alcides
        </label>
      `;
    };

    return `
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
                <input type="text" id="acc-new-name" placeholder="Ex: Carteira Dinheiro, Conta Caixa..." required autocomplete="off">
              </div>
              <div class="form-row">
                <label for="acc-new-balance">Saldo Inicial (R$)*</label>
                <input type="number" id="acc-new-balance" placeholder="0,00" step="0.01" required autocomplete="off">
              </div>
              <div class="form-row">
                <label>Quem pode visualizar e editar esta conta? ${HelpHint.render('Marque os usuários permitidos. Contas sem nenhum e-mail marcado são compartilhadas automaticamente com ambos.', 'top')}</label>
                <div style="display: flex; flex-wrap: wrap; gap: 16px; margin-top: 6px;">
                  ${renderPermissionCheckboxes()}
                </div>
              </div>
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
          
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px;">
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
                <input type="text" id="cat-new-name" placeholder="Ex: Combustível, Salão de Beleza..." required autocomplete="off">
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

      ${isAdmin ? `
        <div class="section-card animate-fade-in" style="margin-top: 24px;">
          <h3 style="border-bottom: 1px solid var(--border-color); padding-bottom: 12px; margin-bottom: 16px;">
            ⚙️ Personalização do Lumen
          </h3>
          <div style="max-width: 450px;">
            <div>
              <h4 style="font-size:13px; margin-bottom:12px; text-transform:uppercase; color:var(--text-secondary);">Renomear Casal</h4>
              <form id="settings-couple-form" class="modal-form">
                <div class="form-row">
                  <label for="settings-couple-names">Nomes do Casal*</label>
                  <input type="text" id="settings-couple-names" value="${escapeHtml((app.settings && app.settings.couple_names) || 'Paula & Alcides')}" required autocomplete="off">
                </div>
                <button type="submit" class="btn btn-primary" style="margin-top: 8px;">Salvar Alterações</button>
              </form>
            </div>
          </div>
        </div>
      ` : ''}
    `;
  }

  static initEvents(app, state, appInstance) {
    const accForm = document.getElementById("add-account-form");
    const catForm = document.getElementById("add-category-form");
    const coupleForm = document.getElementById("settings-couple-form");

    if (accForm) {
      let submitting = false;
      accForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submitting) return;
        const submitBtn = accForm.querySelector('button[type="submit"]');
        const name = document.getElementById("acc-new-name").value;
        const initial_balance = Number(document.getElementById("acc-new-balance").value);

        const checkboxes = document.querySelectorAll(".acc-perm-checkbox");
        const allowed_emails = [];
        checkboxes.forEach(cb => {
          if (cb.checked) {
            let val = cb.value.toLowerCase().trim();
            if (!val.includes('@')) {
              const roles = Object.keys((app.settings && app.settings.user_roles) || {});
              const matched = roles.find(email => email.toLowerCase().startsWith(val + '@'));
              if (matched) val = matched;
              else if (val === 'paula') val = 'paula@lumen.com.br';
              else if (val === 'alcides') val = 'alcides@lumen.com.br';
            }
            allowed_emails.push(val);
          }
        });

        const allChecked = Array.from(checkboxes).every(cb => cb.checked);
        const finalAllowed = allChecked ? [] : allowed_emails;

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

    document.querySelectorAll(".reconcile-acc-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-acc-id");
        if (appInstance && typeof appInstance.openBalanceReconcileModal === 'function') {
          appInstance.openBalanceReconcileModal(id);
        }
      });
    });

    document.querySelectorAll(".delete-acc-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-acc-id");
        const acc = app.accounts.find(a => a.id === id);
        if (!acc) return;

        app.requestAdminAuthorization("Excluir Conta Bancária", async () => {
          if (confirm(`Deseja mesmo excluir a conta "${acc.name}"?`)) {
            try {
              app.deleteAccount(id);
              await app.save();
              appInstance.renderActivePage();
            } catch (err) {
              alert(err.message);
            }
          }
        });
      });
    });

    document.querySelectorAll(".delete-cat-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-cat-id");
        const cat = app.categories.find(c => c.id === id);
        if (!cat) return;

        app.requestAdminAuthorization("Excluir Categoria Financeira", async () => {
          if (confirm(`Deseja mesmo excluir a categoria "${cat.name}"?`)) {
            try {
              app.deleteCategory(id);
              await app.save();
              appInstance.renderActivePage();
            } catch (err) {
              alert(err.message);
            }
          }
        });
      });
    });

    if (coupleForm) {
      coupleForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const names = document.getElementById("settings-couple-names").value;
        app.requestAdminAuthorization("Renomear Casal", async () => {
          try {
            await app.updateCoupleNames(names);
            appInstance.updateWelcomeText();
            alert("Nome do casal atualizado com sucesso!");
            appInstance.renderActivePage();
          } catch (err) {
            alert(err.message);
          }
        });
      });
    }
  }
}
