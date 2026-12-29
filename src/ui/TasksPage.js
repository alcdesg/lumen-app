class TasksPage {
  static render(app, state) {
    const today = new Date().toLocaleDateString('en-CA'); // Dynamic local date
    const pendingTxs = app.getPendingPlannedTransactions(today);

    // Sort pending chronologically (oldest first)
    pendingTxs.sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));

    // Deduplicate linked transfer legs so a planned transfer shows as 1 row
    const seenPendingTransfers = new Set();
    const displayPendingTxs = pendingTxs.filter(t => {
      if (!t.transfer_group_id) return true;
      if (seenPendingTransfers.has(t.transfer_group_id)) return false;
      seenPendingTransfers.add(t.transfer_group_id);
      return true;
    });

    // Render pending table rows
    let pendingRows = '';
    if (displayPendingTxs.length === 0) {
      pendingRows = `
        <tr>
          <td colspan="7" class="empty-state" style="padding: 30px 20px; text-align: center;">
            <svg viewBox="0 0 24 24" style="width: 36px; height: 36px; fill: var(--color-income); margin-bottom: 8px; display: inline-block;">
              <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
            </svg>
            <h4 style="margin: 0 0 4px 0; font-size: 14px;">Tudo em dia!</h4>
            <p style="font-size: 11px; color: var(--text-muted); margin: 0;">Nenhuma transação planejada vencida pendente.</p>
          </td>
        </tr>
      `;
    } else {
      displayPendingTxs.forEach(t => {
        const isTransfer = Boolean(t.transfer_group_id);
        const pair = isTransfer ? app.getTransferPair(t.transfer_group_id) : null;
        const cat = app.categories.find(c => c.id === t.category_id) || { name: 'Sem Categoria' };
        const acc = app.accounts.find(a => a.id === t.account_id) || { name: 'Sem Conta' };
        const formattedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(t.amount));
        const amountClass = isTransfer ? '' : (t.amount > 0 ? 'amount-in' : 'amount-out');
        const sign = isTransfer ? '⇄ ' : (t.amount > 0 ? '+' : '-');
        const formattedDate = t.date.split('-').reverse().join('/');
        const routeHtml = (isTransfer && pair && pair.outgoing && pair.incoming)
          ? `${escapeHtml((app.accounts.find(a => a.id === pair.outgoing.account_id) || { name: 'Origem' }).name)} → ${escapeHtml((app.accounts.find(a => a.id === pair.incoming.account_id) || { name: 'Destino' }).name)}`
          : escapeHtml(acc.name);
        const catBadgeHtml = isTransfer
          ? `<span class="badge badge-transfer">⇄ Transferência</span>`
          : `<span class="account-tag" style="background-color:var(--bg-base); border: 1px solid var(--border-color);">${escapeHtml(cat.name)}</span>`;

        const memberName = t.member || 'Casal';
        let memberBadge = '';
        if (memberName === 'Paula') {
          memberBadge = `<span class="badge" style="background-color:hsla(320, 80%, 60%, 0.15); color:hsl(320, 80%, 75%); border:1px solid hsla(320, 80%, 60%, 0.25);">Paula</span>`;
        } else if (memberName === 'Alcides') {
          memberBadge = `<span class="badge" style="background-color:hsla(200, 85%, 55%, 0.15); color:hsl(200, 85%, 70%); border:1px solid hsla(200, 85%, 55%, 0.25);">Alcides</span>`;
        } else if (memberName === 'Casal') {
          memberBadge = `<span class="badge" style="background-color:var(--bg-base); color:var(--text-secondary); border:1px solid var(--border-color);">Casal</span>`;
        } else {
          memberBadge = `<span class="badge" style="background-color:rgba(110, 68, 255, 0.14); color:var(--accent-secondary); border:1px solid rgba(110, 68, 255, 0.28);">${escapeHtml(memberName)}</span>`;
        }

        const canMutateRow = !isTransfer || (pair && pair.isComplete);
        pendingRows += `
          <tr data-tx-id="${escapeHtml(t.id)}">
            <td style="font-weight: 500; color: var(--color-warning);">${formattedDate}</td>
            <td style="font-weight: 600;">${escapeHtml(t.description)}</td>
            <td>${catBadgeHtml}</td>
            <td>${routeHtml}</td>
            <td>${memberBadge}</td>
            <td class="${amountClass}" style="font-weight: 700; font-family: 'Inter', sans-serif;${isTransfer ? ' color: var(--accent-secondary);' : ''}">
              ${sign}${formattedAmount}
            </td>
            <td class="row-actions" style="display: flex; gap: 8px; justify-content: flex-end;">
              ${app.canEdit() ? (canMutateRow ? `
                <button class="btn btn-primary resolve-confirm-btn" style="padding: 4px 8px; font-size: 11px;" title="Confirmar realização">
                  Confirmar
                </button>
                <button class="btn btn-secondary resolve-postpone-btn" style="padding: 4px 8px; font-size: 11px;" title="Adiar vencimento em 7 dias">
                  Adiar 7d
                </button>
                <button class="btn btn-danger resolve-delete-btn" style="padding: 4px 8px; font-size: 11px; background-color: transparent; border-color: transparent; color: var(--color-expense);" title="Descartar previsão">
                  Excluir
                </button>
              ` : '<span title="Transferência vinculada a conta privada" style="color:var(--text-muted); font-size:11px;">🔒 Privada</span>') : '<span style="color:var(--text-muted); font-size:11px;">Leitura</span>'}
            </td>
          </tr>
        `;
      });
    }

    // --- FUTURE PLAN CONTEXT ---
    // Fetch all active planned transactions that reside in the future
    const futureTxs = app.getActiveTransactions().filter(t => t.status === 'planned' && t.date > today);

    // Extract unique months for select drop-down
    const uniqueMonths = [...new Set(futureTxs.map(t => t.date.substring(0, 7)))].sort();
    
    const monthNames = {
      '01': 'Jan', '02': 'Fev', '03': 'Mar', '04': 'Abr', '05': 'Mai', '06': 'Jun',
      '07': 'Jul', '08': 'Ago', '09': 'Set', '10': 'Out', '11': 'Nov', '12': 'Dez'
    };
    function formatMonthKey(key) {
      const [year, month] = key.split('-');
      return `${monthNames[month]}/${year.substring(2)}`;
    }

    // Default month filter initialization if not exists
    if (state.selectedFutureMonthFilter === undefined) {
      state.selectedFutureMonthFilter = "";
    }

    // Filter future list
    const filteredFutureTxs = state.selectedFutureMonthFilter
      ? futureTxs.filter(t => t.date.startsWith(state.selectedFutureMonthFilter))
      : futureTxs;

    // Sort future chronologically (oldest first) and deduplicate linked transfer legs
    filteredFutureTxs.sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));
    const seenFutureTransfers = new Set();
    const displayFutureTxs = filteredFutureTxs.filter(t => {
      if (!t.transfer_group_id) return true;
      if (seenFutureTransfers.has(t.transfer_group_id)) return false;
      seenFutureTransfers.add(t.transfer_group_id);
      return true;
    });

    let futureRows = '';
    if (displayFutureTxs.length === 0) {
      futureRows = `
        <tr>
          <td colspan="7" class="empty-state" style="padding: 30px 20px; text-align: center;">
            <svg viewBox="0 0 24 24" style="width: 36px; height: 36px; fill: var(--text-muted); margin-bottom: 8px; display: inline-block;">
              <path d="M19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11z"/>
            </svg>
            <h4 style="margin: 0 0 4px 0; font-size: 14px; color: var(--text-muted);">Nenhuma previsão</h4>
            <p style="font-size: 11px; color: var(--text-muted); margin: 0;">Nenhum lançamento futuro previsto nesta competência.</p>
          </td>
        </tr>
      `;
    } else {
      displayFutureTxs.forEach(t => {
        const isTransfer = Boolean(t.transfer_group_id);
        const pair = isTransfer ? app.getTransferPair(t.transfer_group_id) : null;
        const cat = app.categories.find(c => c.id === t.category_id) || { name: 'Sem Categoria' };
        const acc = app.accounts.find(a => a.id === t.account_id) || { name: 'Sem Conta' };
        const formattedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(t.amount));
        const amountClass = isTransfer ? '' : (t.amount > 0 ? 'amount-in' : 'amount-out');
        const sign = isTransfer ? '⇄ ' : (t.amount > 0 ? '+' : '-');
        const formattedDate = t.date.split('-').reverse().join('/');
        const routeHtml = (isTransfer && pair && pair.outgoing && pair.incoming)
          ? `${escapeHtml((app.accounts.find(a => a.id === pair.outgoing.account_id) || { name: 'Origem' }).name)} → ${escapeHtml((app.accounts.find(a => a.id === pair.incoming.account_id) || { name: 'Destino' }).name)}`
          : escapeHtml(acc.name);
        const catBadgeHtml = isTransfer
          ? `<span class="badge badge-transfer">⇄ Transferência</span>`
          : `<span class="account-tag" style="background-color:var(--bg-base); border: 1px solid var(--border-color);">${escapeHtml(cat.name)}</span>`;

        const memberName = t.member || 'Casal';
        let memberBadge = '';
        if (memberName === 'Paula') {
          memberBadge = `<span class="badge" style="background-color:hsla(320, 80%, 60%, 0.15); color:hsl(320, 80%, 75%); border:1px solid hsla(320, 80%, 60%, 0.25);">Paula</span>`;
        } else if (memberName === 'Alcides') {
          memberBadge = `<span class="badge" style="background-color:hsla(200, 85%, 55%, 0.15); color:hsl(200, 85%, 70%); border:1px solid hsla(200, 85%, 55%, 0.25);">Alcides</span>`;
        } else if (memberName === 'Casal') {
          memberBadge = `<span class="badge" style="background-color:var(--bg-base); color:var(--text-secondary); border:1px solid var(--border-color);">Casal</span>`;
        } else {
          memberBadge = `<span class="badge" style="background-color:rgba(110, 68, 255, 0.14); color:var(--accent-secondary); border:1px solid rgba(110, 68, 255, 0.28);">${escapeHtml(memberName)}</span>`;
        }

        const canMutateRow = !isTransfer || (pair && pair.isComplete);
        futureRows += `
          <tr data-tx-id="${escapeHtml(t.id)}">
            <td style="font-weight: 500; color: var(--color-income);">${formattedDate}</td>
            <td style="font-weight: 600;">${escapeHtml(t.description)}</td>
            <td>${catBadgeHtml}</td>
            <td>${routeHtml}</td>
            <td>${memberBadge}</td>
            <td class="${amountClass}" style="font-weight: 700; font-family: 'Inter', sans-serif;${isTransfer ? ' color: var(--accent-secondary);' : ''}">
              ${sign}${formattedAmount}
            </td>
            <td class="row-actions" style="display: flex; gap: 8px; justify-content: flex-end;">
              ${app.canEdit() ? (canMutateRow ? `
                <button class="btn btn-primary resolve-confirm-btn" style="padding: 4px 8px; font-size: 11px;" title="Confirmar realização antecipada">
                  Confirmar
                </button>
                <button class="btn btn-secondary future-edit-btn" style="padding: 4px 8px; font-size: 11px;" title="Editar esta previsão">
                  Editar
                </button>
                <button class="btn btn-danger resolve-delete-btn" style="padding: 4px 8px; font-size: 11px; background-color: transparent; border-color: transparent; color: var(--color-expense);" title="Descartar previsão">
                  Excluir
                </button>
              ` : '<span title="Transferência vinculada a conta privada" style="color:var(--text-muted); font-size:11px;">🔒 Privada</span>') : '<span style="color:var(--text-muted); font-size:11px;">Leitura</span>'}
            </td>
          </tr>
        `;
      });
    }

    return `
      <div class="tasks-container animate-fade-in" style="display: flex; flex-direction: column; gap: 24px;">
        
        <div class="section-card">
          <h3>Gestão de Tarefas & Previsões</h3>
          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin-top: 6px;">
            Monitore suas despesas e receitas recorrentes. Confirme os vencidos para atualizar seu caixa real ou navegue nas competências futuras para ajustar valores de planejamento.
          </p>
        </div>

        <!-- Section 1: Ações Pendentes (Vencidas) -->
        <div class="section-card" style="padding: 20px 24px;">
          <h4 style="font-size: 14px; text-transform: uppercase; color: var(--text-secondary); margin-bottom: 12px; font-weight: 700; display:flex; align-items:center; gap:8px;">
            <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background-color:var(--color-expense);"></span>
            Pendências Requerendo Ação ${HelpHint.render('Lançamentos planejados que já venceram. Confirme-os se o dinheiro já saiu/entrou, ou adie para atualizar a projeção.', 'top')}
          </h4>
          <div class="table-card" style="border: none; background: transparent; padding: 0; box-shadow: none;">
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width: 110px;">Vencimento</th>
                    <th>Descrição</th>
                    <th style="width: 130px;">Categoria</th>
                    <th style="width: 130px;">Conta</th>
                    <th style="width: 110px;">Responsável</th>
                    <th style="width: 120px;">Valor Planejado</th>
                    <th style="width: 220px; text-align: right;">Ações</th>
                  </tr>
                </thead>
                <tbody id="tasks-table-body">
                  ${pendingRows}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- Section 2: Planejamento Futuro (Consultas & Edições) -->
        <div class="section-card" style="padding: 20px 24px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 12px;">
            <h4 style="font-size: 14px; text-transform: uppercase; color: var(--text-secondary); font-weight: 700; display:flex; align-items:center; gap:8px; margin: 0;">
              <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background-color:var(--color-income);"></span>
              Previsões de Fluxo Futuro (YTG) ${HelpHint.render('Suas receitas e despesas planejadas para os próximos meses. Ajudam a prever o caixa e calcular a Margem de Decisão do casal.', 'top')}
            </h4>
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              ${app.canEdit() ? `
                <button type="button" id="tasks-open-recurring-btn" class="btn btn-secondary" style="padding: 6px 12px; font-size: 11px; border-color: var(--accent-primary); color: var(--accent-secondary);">
                  💳 Faturas & Parcelas (Tela Única)
                </button>
              ` : ''}
              <label for="future-month-filter" style="font-size: 12px; color: var(--text-secondary); font-weight: 600;">Filtrar Mês:</label>
              <select id="future-month-filter" style="padding: 6px 12px; font-size: 12px; border: 1px solid var(--border-color); background-color: var(--bg-sidebar); color: var(--text-main); border-radius: 6px; cursor: pointer; min-width: 140px;">
                <option value="">Todas Previsões</option>
                ${uniqueMonths.map(m => `<option value="${m}" ${state.selectedFutureMonthFilter === m ? 'selected' : ''}>${formatMonthKey(m)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="table-card" style="border: none; background: transparent; padding: 0; box-shadow: none;">
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width: 110px;">Vencimento</th>
                    <th>Descrição</th>
                    <th style="width: 130px;">Categoria</th>
                    <th style="width: 130px;">Conta</th>
                    <th style="width: 110px;">Responsável</th>
                    <th style="width: 120px;">Valor Previsto</th>
                    <th style="width: 220px; text-align: right;">Ações</th>
                  </tr>
                </thead>
                <tbody id="future-tasks-table-body">
                  ${futureRows}
                </tbody>
              </table>
            </div>
          </div>
        </div>

      </div>

      <!-- Reconcile Modal Overlay -->
      <div class="modal-overlay" id="reconcile-tx-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h3>Confirmar Realização</h3>
            <button class="close-modal-btn" id="close-reconcile-modal-btn">
              <svg viewBox="0 0 24 24" width="24" height="24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <form id="reconcile-tx-form" class="modal-form">
            <input type="hidden" id="reconcile-tx-id">
            
            <div class="form-row">
              <label for="reconcile-tx-description">Descrição*</label>
              <input type="text" id="reconcile-tx-description" required autocomplete="off">
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="reconcile-tx-date">Data da Realização*</label>
                <input type="date" id="reconcile-tx-date" required>
              </div>
              <div class="form-row">
                <label for="reconcile-tx-amount">Valor Realizado (R$)*</label>
                <input type="number" id="reconcile-tx-amount" min="0.01" step="0.01" required autocomplete="off">
              </div>
            </div>

            <div class="form-actions">
              <span class="shortcut-tip">O lançamento passará a constar como Realizado.</span>
              <button type="button" class="btn btn-secondary" id="cancel-reconcile-modal-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary">Confirmar Realização</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Edit Planned Modal Overlay -->
      <div class="modal-overlay" id="edit-planned-tx-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h3>Editar Previsão Futura</h3>
            <button class="close-modal-btn" id="close-edit-planned-btn">
              <svg viewBox="0 0 24 24" width="24" height="24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <form id="edit-planned-tx-form" class="modal-form">
            <input type="hidden" id="edit-planned-tx-id">
            
            <div class="form-row">
              <label for="edit-planned-tx-description">Descrição*</label>
              <input type="text" id="edit-planned-tx-description" required autocomplete="off">
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="edit-planned-tx-date">Data do Vencimento*</label>
                <input type="date" id="edit-planned-tx-date" required>
              </div>
              <div class="form-row">
                <label for="edit-planned-tx-amount">Valor Planejado (R$)*</label>
                <input type="number" id="edit-planned-tx-amount" min="0.01" step="0.01" required autocomplete="off">
              </div>
            </div>

            <div class="form-actions">
              <span class="shortcut-tip">O lançamento continuará como Planejado com os novos valores.</span>
              <button type="button" class="btn btn-secondary" id="cancel-edit-planned-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary">Salvar Alterações</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const today = new Date().toLocaleDateString('en-CA'); // Baseline date

    // 1. Reconcile Modal Elements
    const reconcileModal = document.getElementById("reconcile-tx-modal");
    const closeReconcileBtn = document.getElementById("close-reconcile-modal-btn");
    const cancelReconcileBtn = document.getElementById("cancel-reconcile-modal-btn");
    const reconcileForm = document.getElementById("reconcile-tx-form");

    // Edit Modal Elements
    const editModal = document.getElementById("edit-planned-tx-modal");
    const closeEditBtn = document.getElementById("close-edit-planned-btn");
    const cancelEditBtn = document.getElementById("cancel-edit-planned-btn");
    const editForm = document.getElementById("edit-planned-tx-form");

    // Close modals handle
    const closeModal = () => {
      if (reconcileModal) reconcileModal.classList.remove("active");
      if (typeof appInstance.flushPendingSyncIfIdle === 'function') appInstance.flushPendingSyncIfIdle();
    };
    const closeEditModal = () => {
      if (editModal) editModal.classList.remove("active");
      if (typeof appInstance.flushPendingSyncIfIdle === 'function') appInstance.flushPendingSyncIfIdle();
    };

    if (closeReconcileBtn) {
      closeReconcileBtn.addEventListener("click", closeModal);
      cancelReconcileBtn.addEventListener("click", closeModal);
    }
    if (closeEditBtn) {
      closeEditBtn.addEventListener("click", closeEditModal);
      cancelEditBtn.addEventListener("click", closeEditModal);
    }

    // 2. Click on "Confirmar" (open modal populated)
    const confirmBtns = document.querySelectorAll(".resolve-confirm-btn");
    confirmBtns.forEach(btn => {
      btn.addEventListener("click", (e) => {
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);

        if (tx) {
          document.getElementById("reconcile-tx-id").value = tx.id;
          document.getElementById("reconcile-tx-description").value = tx.description;
          document.getElementById("reconcile-tx-amount").value = Math.abs(tx.amount);
          document.getElementById("reconcile-tx-date").value = today;
          reconcileModal.classList.add("active");
        }
      });
    });

    // 2.5 Click on "Editar" Previsão Futura
    const editBtns = document.querySelectorAll(".future-edit-btn");
    editBtns.forEach(btn => {
      btn.addEventListener("click", (e) => {
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);

        if (tx) {
          document.getElementById("edit-planned-tx-id").value = tx.id;
          document.getElementById("edit-planned-tx-description").value = tx.description;
          document.getElementById("edit-planned-tx-amount").value = Math.abs(tx.amount);
          document.getElementById("edit-planned-tx-date").value = tx.date;
          editModal.classList.add("active");
        }
      });
    });

    // 3. Submit Reconcile Form (with positive amount check & double-submit guard)
    if (reconcileForm) {
      let submittingReconcile = false;
      reconcileForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submittingReconcile) return;

        const txId = document.getElementById("reconcile-tx-id").value;
        const rawAmount = Number(document.getElementById("reconcile-tx-amount").value);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
          alert("Informe um valor numérico positivo maior que zero.");
          return;
        }
        const actualAmountVal = Math.round(Math.abs(rawAmount) * 100) / 100;
        const actualDate = document.getElementById("reconcile-tx-date").value;
        const description = document.getElementById("reconcile-tx-description").value;

        const tx = app.getActiveTransaction(txId);
        if (!tx) return;

        const sign = tx.amount > 0 ? 1 : -1;
        const amount = actualAmountVal * sign;
        const submitBtn = reconcileForm.querySelector('button[type="submit"]');
        submittingReconcile = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
          app.reconcileTransaction(txId, {
            amount,
            date: actualDate,
            description,
            status: 'confirmed'
          });
          await app.save();
          closeModal();

          if (typeof appInstance.updateTasksBadge === 'function') {
            appInstance.updateTasksBadge();
          }
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submittingReconcile = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // 3.5 Submit Edit Planned Form
    if (editForm) {
      let submittingEditPlanned = false;
      editForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submittingEditPlanned) return;

        const txId = document.getElementById("edit-planned-tx-id").value;
        const rawAmount = Number(document.getElementById("edit-planned-tx-amount").value);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
          alert("Informe um valor numérico positivo maior que zero.");
          return;
        }
        const amountVal = Math.round(Math.abs(rawAmount) * 100) / 100;
        const date = document.getElementById("edit-planned-tx-date").value;
        const description = document.getElementById("edit-planned-tx-description").value;

        const tx = app.getActiveTransaction(txId);
        if (!tx) return;

        const sign = tx.amount > 0 ? 1 : -1;
        const amount = amountVal * sign;
        const submitBtn = editForm.querySelector('button[type="submit"]');
        submittingEditPlanned = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
          app.updateTransaction(txId, {
            amount,
            date,
            description
          });
          await app.save();
          closeEditModal();

          if (typeof appInstance.updateTasksBadge === 'function') {
            appInstance.updateTasksBadge();
          }
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submittingEditPlanned = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    // 4. Click on "Adiar 7d"
    const postponeBtns = document.querySelectorAll(".resolve-postpone-btn");
    postponeBtns.forEach(btn => {
      btn.addEventListener("click", async (e) => {
        if (btn.disabled) return;
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);

        if (tx) {
          const baseDate = tx.date > today ? tx.date : today;
          const nextDate = FinancialEngine.addDays(baseDate, 7);
          if (confirm(`Deseja adiar o vencimento de "${tx.description}" para ${nextDate.split('-').reverse().join('/')}?`)) {
            btn.disabled = true;
            try {
              app.updateTransaction(txId, { date: nextDate });
              await app.save();

              if (typeof appInstance.updateTasksBadge === 'function') {
                appInstance.updateTasksBadge();
              }
              appInstance.renderActivePage();
            } catch (err) {
              alert(err.message);
              btn.disabled = false;
            }
          }
        }
      });
    });

    // 5. Click on "Excluir"
    const deleteBtns = document.querySelectorAll(".resolve-delete-btn");
    deleteBtns.forEach(btn => {
      btn.addEventListener("click", async (e) => {
        if (btn.disabled) return;
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);

        if (tx) {
          if (confirm(`Deseja realmente descartar a previsão "${tx.description}" de R$ ${Math.abs(tx.amount).toFixed(2)}?\nEsta previsão não constará no histórico de caixa atual.`)) {
            btn.disabled = true;
            try {
              app.deleteTransaction(txId);
              await app.save();

              if (typeof appInstance.updateTasksBadge === 'function') {
                appInstance.updateTasksBadge();
              }
              appInstance.renderActivePage();
            } catch (err) {
              alert(err.message);
              btn.disabled = false;
            }
          }
        }
      });
    });

    // 6. Handle future month filter change & shortcut to Recurring page
    const tasksOpenRecurringBtn = document.getElementById("tasks-open-recurring-btn");
    if (tasksOpenRecurringBtn) {
      tasksOpenRecurringBtn.addEventListener("click", () => {
        if (typeof appInstance.openRecurringSeries === 'function') {
          appInstance.openRecurringSeries(null, 'grid');
        } else {
          window.location.hash = '#recurring';
        }
      });
    }

    const futureMonthFilter = document.getElementById("future-month-filter");
    if (futureMonthFilter) {
      futureMonthFilter.addEventListener("change", (e) => {
        state.selectedFutureMonthFilter = e.target.value;
        appInstance.renderActivePage();
      });
    }
  }
}
