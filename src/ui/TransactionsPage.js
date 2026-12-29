class TransactionsPage {
  static render(app, state) {
    // 1. Defensively initialize filters and sorting in state (guarantees all keys exist)
    state.txFilters = {
      search: '',
      type: 'all',
      account: 'all',
      category: 'all',
      status: 'all',
      member: 'all',
      showTrash: false,
      startDate: '',
      endDate: '',
      ...(state.txFilters || {})
    };
    if (!state.txSort) {
      state.txSort = {
        column: 'date',
        direction: 'desc'
      };
    }
    
    const filters = state.txFilters;
    const sort = state.txSort;

    // 2. Fetch and apply filters to active or deleted transactions list
    const baseTxs = filters.showTrash
      ? app.transactions.filter(t => t.is_deleted && !t.replaced_by_version)
      : app.getActiveTransactions();

    const filteredTxs = baseTxs.filter(t => {
      // Search term match
      if (filters.search && !t.description.toLowerCase().includes(filters.search.toLowerCase())) {
        return false;
      }
      // Type match (income/expense exclude internal transfers; 'transfer' shows only transfers)
      if (filters.type === 'income' && (t.transfer_group_id || t.amount <= 0)) return false;
      if (filters.type === 'expense' && (t.transfer_group_id || t.amount >= 0)) return false;
      if (filters.type === 'transfer' && !t.transfer_group_id) return false;
      
      // Account match
      if (filters.account !== 'all' && t.account_id !== filters.account) return false;

      // Category match
      if (filters.category && filters.category !== 'all' && t.category_id !== filters.category) return false;
      
      // Status match
      if (filters.status !== 'all' && t.status !== filters.status) return false;

      // Member match
      if (filters.member !== 'all' && t.member !== filters.member) return false;

      // Date range match
      if (filters.startDate && t.date < filters.startDate) return false;
      if (filters.endDate && t.date > filters.endDate) return false;

      return true;
    });

    // 3. Apply sorting logic
    filteredTxs.sort((a, b) => {
      let fieldA, fieldB;
      
      switch (sort.column) {
        case 'date':
          fieldA = a.date || '';
          fieldB = b.date || '';
          break;
        case 'description':
          fieldA = (a.description || '').toLowerCase();
          fieldB = (b.description || '').toLowerCase();
          break;
        case 'category':
          const catA = app.categories.find(c => c.id === a.category_id) || { name: '' };
          const catB = app.categories.find(c => c.id === b.category_id) || { name: '' };
          fieldA = catA.name.toLowerCase();
          fieldB = catB.name.toLowerCase();
          break;
        case 'account':
          const accA = app.accounts.find(ac => ac.id === a.account_id) || { name: '' };
          const accB = app.accounts.find(ac => ac.id === b.account_id) || { name: '' };
          fieldA = accA.name.toLowerCase();
          fieldB = accB.name.toLowerCase();
          break;
        case 'member':
          fieldA = (a.member || 'Casal').toLowerCase();
          fieldB = (b.member || 'Casal').toLowerCase();
          break;
        case 'status':
          fieldA = (a.status || '').toLowerCase();
          fieldB = (b.status || '').toLowerCase();
          break;
        case 'amount':
          fieldA = Number(a.amount || 0);
          fieldB = Number(b.amount || 0);
          break;
        default:
          fieldA = a.date || '';
          fieldB = b.date || '';
      }
      
      if (fieldA < fieldB) return sort.direction === 'asc' ? -1 : 1;
      if (fieldA > fieldB) return sort.direction === 'asc' ? 1 : -1;
      return 0;
    });

    // Save filtered list to state for the CSV exporter
    state.lastFilteredTxs = filteredTxs;

    // 4. Generate filters HTML options
    let accountOptions = '<option value="all">Todas as Contas</option>';
    app.accounts.filter(a => a.is_active).forEach(acc => {
      accountOptions += `<option value="${escapeHtml(acc.id)}" ${filters.account === acc.id ? 'selected' : ''}>${escapeHtml(acc.name)}</option>`;
    });

    let categoryFilterOptions = '<option value="all">Todas Categorias</option>';
    [...app.categories]
      .filter(c => c.is_active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(cat => {
        categoryFilterOptions += `<option value="${escapeHtml(cat.id)}" ${filters.category === cat.id ? 'selected' : ''}>${escapeHtml(cat.name)}</option>`;
      });

    const memberOptions = app.getMemberOptions();
    const memberFilterOptionsHtml = '<option value="all">Todos Responsáveis</option>' +
      memberOptions.map(m => `<option value="${escapeHtml(m)}" ${filters.member === m ? 'selected' : ''}>${escapeHtml(m === 'Casal' ? 'Casal (Compartilhado)' : m)}</option>`).join('');
    const editMemberOptionsHtml = memberOptions
      .map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m === 'Casal' ? 'Casal (Compartilhado)' : m)}</option>`).join('');

    // Build recurring series lookup so "Abrir série mensal" only shows on genuine recurring/card series
    const seriesCountByKey = new Map();
    if (!filters.showTrash) {
      app.getRecurringSeries().forEach(s => {
        seriesCountByKey.set(s.key, { count: s.count, isCard: normalizeName(s.categoryName).includes('cartao') });
      });
    }

    // 5. Render Table rows (Smart Transfer View: 1 consolidated row in "Todas as Contas", leg view when filtering by specific account)
    const transferLegsByGroup = new Map();
    filteredTxs.forEach(t => {
      if (!t.transfer_group_id) return;
      if (!transferLegsByGroup.has(t.transfer_group_id)) {
        transferLegsByGroup.set(t.transfer_group_id, { outgoing: null, incoming: null });
      }
      const pairObj = transferLegsByGroup.get(t.transfer_group_id);
      if (Number(t.amount) < 0) pairObj.outgoing = t;
      else pairObj.incoming = t;
    });
    const seenTransferGroups = new Set();

    let tableRows = '';
    if (filteredTxs.length === 0) {
      tableRows = `
        <tr>
          <td colspan="8" class="empty-state">
            <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
            <h4>Nenhuma movimentação encontrada</h4>
            <p>${filters.showTrash ? 'A lixeira está vazia.' : 'Tente ajustar os seus filtros de pesquisa ou registre uma nova movimentação.'}</p>
          </td>
        </tr>
      `;
    } else {
      filteredTxs.forEach(t => {
        const isTransfer = Boolean(t.transfer_group_id);
        const groupPair = isTransfer ? transferLegsByGroup.get(t.transfer_group_id) : null;
        const canConsolidateTransfer = isTransfer && filters.account === 'all' && groupPair && groupPair.outgoing && groupPair.incoming;

        if (canConsolidateTransfer) {
          if (seenTransferGroups.has(t.transfer_group_id)) return;
          seenTransferGroups.add(t.transfer_group_id);
        }

        const primaryTx = canConsolidateTransfer ? groupPair.outgoing : t;
        const cat = app.categories.find(c => c.id === primaryTx.category_id) || { name: 'Sem Categoria' };
        const acc = app.accounts.find(a => a.id === primaryTx.account_id) || { name: 'Sem Conta' };
        const formattedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(primaryTx.amount));
        const formattedDate = primaryTx.date.split('-').reverse().join('/');
        const memberName = primaryTx.member || 'Casal';

        let categoryCellHtml = `<span class="account-tag" style="background-color:var(--bg-base); border: 1px solid var(--border-color);">${escapeHtml(cat.name)}</span>`;
        let accountCellHtml = escapeHtml(acc.name);
        let amountCellHtml = '';

        if (isTransfer) {
          categoryCellHtml = `<span class="badge badge-transfer">⇄ Transferência</span>`;
          if (canConsolidateTransfer) {
            const srcAcc = app.accounts.find(a => a.id === groupPair.outgoing.account_id) || { name: 'Origem' };
            const dstAcc = app.accounts.find(a => a.id === groupPair.incoming.account_id) || { name: 'Destino' };
            accountCellHtml = `<span style="font-weight: 600;">${escapeHtml(srcAcc.name)}</span> <span style="color: var(--accent-secondary);">→</span> <span style="font-weight: 600;">${escapeHtml(dstAcc.name)}</span>`;
            amountCellHtml = `<td style="font-weight: 700; font-family: 'Inter', sans-serif; color: var(--accent-secondary);">⇄ ${formattedAmount}</td>`;
          } else {
            // Single-account filter or one leg belongs to a private account
            const fullPair = !filters.showTrash ? app.getTransferPair(primaryTx.transfer_group_id) : null;
            const counterpartLeg = fullPair
              ? (Number(primaryTx.amount) < 0 ? fullPair.incoming : fullPair.outgoing)
              : null;
            const counterpartAcc = counterpartLeg ? app.accounts.find(a => a.id === counterpartLeg.account_id) : null;
            const dirLabel = Number(primaryTx.amount) < 0 ? 'para' : 'de';
            const subRoute = counterpartAcc
              ? `${dirLabel} ${counterpartAcc.name}`
              : (fullPair && fullPair.hasHiddenLeg ? `${dirLabel} conta privada` : '');
            accountCellHtml = `${escapeHtml(acc.name)}${subRoute ? `<div style="font-size: 10px; color: var(--text-muted);">${escapeHtml(subRoute)}</div>` : ''}`;
            const amountClass = primaryTx.amount > 0 ? 'amount-in' : 'amount-out';
            const sign = primaryTx.amount > 0 ? '+' : '-';
            amountCellHtml = `<td class="${amountClass}" style="font-weight: 700; font-family: 'Inter', sans-serif;">${sign}${formattedAmount}</td>`;
          }
        } else {
          const amountClass = primaryTx.amount > 0 ? 'amount-in' : 'amount-out';
          const sign = primaryTx.amount > 0 ? '+' : '-';
          amountCellHtml = `<td class="${amountClass}" style="font-weight: 700; font-family: 'Inter', sans-serif;">${sign}${formattedAmount}</td>`;
        }

        // Member styling badge (supports any dynamic member name)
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

        let actionButtons = '';
        if (app.canEdit()) {
          if (filters.showTrash) {
            actionButtons = `
              <button class="btn-action-icon restore-tx-btn" title="${isTransfer ? 'Restaurar transferência (ambas as contas)' : 'Restaurar para a lista ativa'}" style="color: var(--color-income); cursor: pointer;">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/></svg>
              </button>
            `;
          } else {
            const seriesKey = !isTransfer ? app.getRecurringSeriesKey(primaryTx) : null;
            const seriesInfo = seriesKey ? seriesCountByKey.get(seriesKey) : null;
            const isReconcileAdj = normalizeName(cat.name) === 'ajuste de conciliacao';
            const showSeriesBtn = !isTransfer && !isReconcileAdj && seriesInfo && (seriesInfo.count >= 2 || seriesInfo.isCard);
            const transferPairFull = isTransfer ? app.getTransferPair(primaryTx.transfer_group_id) : null;
            const canMutateTransfer = !isTransfer || (transferPairFull && transferPairFull.isComplete);
            actionButtons = `
              ${showSeriesBtn ? `
                <button class="btn-action-icon open-series-tx-btn" data-series-key="${escapeHtml(seriesKey)}" title="Abrir série mensal (Faturas & Recorrentes)" style="color: var(--accent-secondary);">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M20 4H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z"/></svg>
                </button>
              ` : ''}
              ${canMutateTransfer ? `
                <button class="btn-action-icon edit-tx-btn" title="${isTransfer ? 'Editar transferência' : 'Editar movimentação'}">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
                </button>
                <button class="btn-action-icon btn-delete delete-tx-btn" title="${isTransfer ? 'Excluir transferência (ambas as contas)' : 'Excluir movimentação'}">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
                </button>
              ` : '<span title="Transferência vinculada a conta privada" style="font-size: 11px; color: var(--text-muted);">🔒</span>'}
            `;
          }
        }

        tableRows += `
          <tr data-tx-id="${escapeHtml(primaryTx.id)}" ${isTransfer ? `data-transfer-group="${escapeHtml(primaryTx.transfer_group_id)}"` : ''} style="${filters.showTrash ? 'opacity: 0.85; background: rgba(var(--color-expense-rgb), 0.02);' : ''}">
            <td style="font-weight: 500;">${formattedDate}</td>
            <td style="font-weight: 600;">${escapeHtml(primaryTx.description)}</td>
            <td>${categoryCellHtml}</td>
            <td>${accountCellHtml}</td>
            <td>${memberBadge}</td>
            <td><span class="badge badge-${primaryTx.status}">${primaryTx.status === 'confirmed' ? 'Realizado' : 'Previsto'}</span></td>
            ${amountCellHtml}
            <td class="row-actions" style="display: flex; gap: 8px; justify-content: flex-end;">
              ${actionButtons}
            </td>
          </tr>
        `;
      });
    }

    // Helper to generate sorted column headers
    const renderHeader = (colKey, label) => {
      const isSorted = sort.column === colKey;
      const arrow = isSorted ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : '';
      const style = `cursor: pointer; user-select: none; transition: color 0.2s;${isSorted ? ' color: var(--accent-secondary); font-weight: 700;' : ''}`;
      return `<th class="sortable-header" data-col="${colKey}" style="${style}">${label}${arrow}</th>`;
    };

    return `
      <div class="table-card transactions-table-card animate-fade-in" style="display:flex; flex-direction:column; gap:16px;">
        
        <!-- Top Toolbar with Actions and Filters -->
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; padding: 4px 0;">
          <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
            <button class="btn btn-secondary" id="tx-export-csv-btn" style="padding: 6px 12px; font-size: 12px; display: flex; align-items: center; gap: 6px;" title="Exportar tabela atual para planilha (Excel)">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 12v7H5v-7H3v7c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2v-7h-2zm-6 .67l2.59-2.58L17 11.5l-5 5-5-5 1.41-1.41L11 12.67V3h2v9.67z"/></svg>
              Exportar CSV
            </button>
            ${app.canEdit() ? `
              <button class="btn btn-secondary" id="tx-open-recurring-btn" style="padding: 6px 12px; font-size: 12px; display: flex; align-items: center; gap: 6px; border-color: var(--accent-primary); color: var(--accent-secondary);" title="Abrir editor de faturas recorrentes e compras parceladas">
                💳 Faturas & Parcelas
              </button>
            ` : ''}
          </div>
          
          <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; padding: 4px 12px; background: rgba(var(--color-expense-rgb), 0.05); border: 1px dashed var(--border-color); border-radius: 6px;">
              <input type="checkbox" id="tx-toggle-trash" ${filters.showTrash ? 'checked' : ''} style="cursor: pointer; width: 14px; height: 14px; accent-color: var(--color-expense);">
              <label for="tx-toggle-trash" style="font-size: 12px; color: var(--text-secondary); cursor: pointer; font-weight: 600; user-select: none;">Exibir Lixeira</label>
            </div>
          </div>
        </div>

        <!-- Filters Row -->
        <div class="table-header-filters" style="display: flex; flex-direction: column; gap: 12px; align-items: stretch;">
          <div style="display: flex; gap: 12px; align-items: center; flex-wrap: wrap;">
            <div class="search-input-wrapper" style="flex: 1; min-width: 200px;">
              <svg class="search-icon" viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
              <input type="text" id="tx-search-input" placeholder="Buscar por descrição..." value="${escapeHtml(filters.search)}" autocomplete="off">
            </div>
            
            <div class="filters-row" style="flex-wrap: wrap; gap: 8px;">
              <select id="tx-filter-type" class="filter-select">
                <option value="all" ${filters.type === 'all' ? 'selected' : ''}>Todos os Tipos</option>
                <option value="income" ${filters.type === 'income' ? 'selected' : ''}>Receitas</option>
                <option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>Despesas</option>
                <option value="transfer" ${filters.type === 'transfer' ? 'selected' : ''}>Transferências</option>
              </select>
              
              <select id="tx-filter-account" class="filter-select">
                ${accountOptions}
              </select>

              <select id="tx-filter-category" class="filter-select">
                ${categoryFilterOptions}
              </select>
              
              <select id="tx-filter-status" class="filter-select">
                <option value="all" ${filters.status === 'all' ? 'selected' : ''}>Todos Status</option>
                <option value="confirmed" ${filters.status === 'confirmed' ? 'selected' : ''}>Realizado</option>
                <option value="planned" ${filters.status === 'planned' ? 'selected' : ''}>Previsto</option>
              </select>

              <select id="tx-filter-member" class="filter-select">
                ${memberFilterOptionsHtml}
              </select>
            </div>
          </div>
          
          <!-- Date Range Filter Row -->
          <div style="display: flex; gap: 12px; align-items: center; justify-content: flex-start; font-size: 12px; color: var(--text-secondary); flex-wrap: wrap; background: rgba(255,255,255,0.02); padding: 8px 12px; border-radius: 6px; border: 1px solid var(--border-color);">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span>Período de:</span>
              <input type="date" id="tx-filter-start-date" style="padding: 4px 8px; font-family: inherit; font-size: 12px; background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px;" value="${filters.startDate || ''}">
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span>até:</span>
              <input type="date" id="tx-filter-end-date" style="padding: 4px 8px; font-family: inherit; font-size: 12px; background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px;" value="${filters.endDate || ''}">
            </div>
            <button type="button" id="tx-filter-clear-dates-btn" class="btn btn-secondary" style="padding: 4px 10px; font-size: 11px; height: 26px;" title="Limpar período de datas">Limpar Datas</button>
            
            <div style="margin-left: auto; display: flex; align-items: center; gap: 6px;">
              <button type="button" class="btn btn-secondary quick-date-btn" data-range="this-month" style="padding: 4px 8px; font-size: 11px; height: 26px;">Este Mês</button>
              <button type="button" class="btn btn-secondary quick-date-btn" data-range="last-30" style="padding: 4px 8px; font-size: 11px; height: 26px;">Últimos 30 Dias</button>
            </div>
          </div>
        </div>

        <!-- Transactions Table -->
        <div class="data-table-wrapper">
          <table class="data-table">
            <thead>
              <tr>
                ${renderHeader('date', 'Data')}
                ${renderHeader('description', 'Descrição')}
                ${renderHeader('category', 'Categoria')}
                ${renderHeader('account', 'Conta')}
                ${renderHeader('member', 'Responsável')}
                ${renderHeader('status', 'Status')}
                ${renderHeader('amount', 'Valor')}
                <th style="width: 90px; text-align: right;">Ações</th>
              </tr>
            </thead>
            <tbody id="transactions-table-body">
              ${tableRows}
            </tbody>
          </table>
        </div>

      </div>

      <!-- Dedicated Edit Modal Overlay (inside the page context) -->
      <div class="modal-overlay" id="edit-tx-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h3 id="edit-tx-modal-title">Editar Movimentação</h3>
            <button class="close-modal-btn" id="close-edit-modal-btn">
              <svg viewBox="0 0 24 24" width="24" height="24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <form id="edit-tx-form" class="modal-form">
            <input type="hidden" id="edit-tx-id">
            <input type="hidden" id="edit-tx-transfer-group">
            
            <div class="form-row flex-toggle" id="edit-tx-toggle-row">
              <button type="button" class="toggle-btn" id="edit-toggle-expense" data-type="expense">Despesa</button>
              <button type="button" class="toggle-btn" id="edit-toggle-income" data-type="income">Receita</button>
            </div>
            
            <div class="form-row">
              <label for="edit-tx-amount">Valor (R$)*</label>
              <input type="number" id="edit-tx-amount" min="0.01" step="0.01" required autocomplete="off">
            </div>

            <div class="form-row">
              <label for="edit-tx-description">Descrição*</label>
              <input type="text" id="edit-tx-description" required autocomplete="off">
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="edit-tx-date">Data*</label>
                <input type="date" id="edit-tx-date" required>
              </div>
              <div class="form-row">
                <label for="edit-tx-status">Status* ${HelpHint.render('Marque \'Confirmado\' se já foi pago/recebido, ou \'Planejado\' para previsões futuras.', 'top')}</label>
                <select id="edit-tx-status">
                  <option value="confirmed">Confirmado (Realizado)</option>
                  <option value="planned">Planejado (Previsto)</option>
                </select>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="edit-tx-account" id="edit-tx-account-label">Conta*</label>
                <select id="edit-tx-account" required></select>
              </div>
              <div class="form-row" id="edit-tx-category-row">
                <label for="edit-tx-category">Categoria*</label>
                <div style="display: flex; gap: 8px;">
                  <select id="edit-tx-category" required style="flex: 1;"></select>
                  <button type="button" id="edit-add-new-cat-btn" class="btn btn-secondary" style="padding: 0 10px; font-weight: bold; font-size: 16px; min-width: 38px; height: 38px; display: flex; align-items: center; justify-content: center;" title="Criar Nova Categoria na hora">+</button>
                </div>
              </div>
              <div class="form-row" id="edit-tx-dest-account-row" style="display: none;">
                <label for="edit-tx-dest-account">Conta de Destino*</label>
                <select id="edit-tx-dest-account"></select>
              </div>
            </div>

            <div class="form-row">
              <label for="edit-tx-member">Membro Responsável* ${HelpHint.render('Quem realizou ou é o responsável por este lançamento.', 'top')}</label>
              <select id="edit-tx-member" style="background: var(--bg-card); border: 1px solid var(--border-color); color: var(--text-main); padding: 8px 12px; border-radius: var(--border-radius-md); font-family: inherit; font-size: 13px;">
                ${editMemberOptionsHtml}
              </select>
            </div>

            <div id="edit-tx-confirmed-guard" style="display: none; padding: 10px 12px; border-radius: 6px; background: var(--color-warning-bg); border: 1px solid var(--color-warning); font-size: 12px; color: var(--color-warning);">
              <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 600;">
                <input type="checkbox" id="edit-tx-allow-confirmed" style="width: 15px; height: 15px; accent-color: var(--color-warning);">
                Este lançamento já está Confirmado (realizado). Confirmo que desejo editá-lo.
              </label>
            </div>

            <div class="form-actions">
              <span class="shortcut-tip">Nota: Cria uma nova versão histórica.</span>
              <button type="button" class="btn btn-secondary" id="cancel-edit-modal-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary">Salvar Alterações</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const searchInput = document.getElementById("tx-search-input");
    const filterType = document.getElementById("tx-filter-type");
    const filterAccount = document.getElementById("tx-filter-account");
    const filterCategory = document.getElementById("tx-filter-category");
    const filterStatus = document.getElementById("tx-filter-status");
    const filterMember = document.getElementById("tx-filter-member");
    const toggleTrash = document.getElementById("tx-toggle-trash");
    const startDateInput = document.getElementById("tx-filter-start-date");
    const endDateInput = document.getElementById("tx-filter-end-date");
    const clearDatesBtn = document.getElementById("tx-filter-clear-dates-btn");
    const quickRangeBtns = document.querySelectorAll(".quick-date-btn");

    // Bind filters changes
    const updateFilters = () => {
      const isSearchFocused = document.activeElement && document.activeElement.id === 'tx-search-input';
      const searchSelStart = searchInput ? searchInput.selectionStart : 0;
      const searchSelEnd = searchInput ? searchInput.selectionEnd : 0;

      state.txFilters = {
        search: searchInput ? searchInput.value : '',
        type: filterType ? filterType.value : 'all',
        account: filterAccount ? filterAccount.value : 'all',
        category: filterCategory ? filterCategory.value : 'all',
        status: filterStatus ? filterStatus.value : 'all',
        member: filterMember ? filterMember.value : 'all',
        showTrash: toggleTrash ? toggleTrash.checked : false,
        startDate: startDateInput ? startDateInput.value : '',
        endDate: endDateInput ? endDateInput.value : ''
      };

      state.txSearchFocus = {
        focused: isSearchFocused,
        start: searchSelStart,
        end: searchSelEnd
      };

      appInstance.renderActivePage(); // Reload table
    };

    if (searchInput) {
      searchInput.addEventListener("input", updateFilters);
      filterType.addEventListener("change", updateFilters);
      filterAccount.addEventListener("change", updateFilters);
      if (filterCategory) filterCategory.addEventListener("change", updateFilters);
      filterStatus.addEventListener("change", updateFilters);
      filterMember.addEventListener("change", updateFilters);
    }
    if (toggleTrash) {
      toggleTrash.addEventListener("change", updateFilters);
    }
    if (startDateInput) {
      startDateInput.addEventListener("change", updateFilters);
    }
    if (endDateInput) {
      endDateInput.addEventListener("change", updateFilters);
    }
    if (clearDatesBtn) {
      clearDatesBtn.addEventListener("click", () => {
        if (startDateInput) startDateInput.value = "";
        if (endDateInput) endDateInput.value = "";
        updateFilters();
      });
    }
    quickRangeBtns.forEach(btn => {
      btn.addEventListener("click", (e) => {
        const range = e.currentTarget.getAttribute("data-range");
        const today = new Date();
        
        if (range === "this-month") {
          const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
          const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
          
          if (startDateInput) startDateInput.value = firstDay.toLocaleDateString('en-CA');
          if (endDateInput) endDateInput.value = lastDay.toLocaleDateString('en-CA');
        } else if (range === "last-30") {
          const past30 = new Date();
          past30.setDate(today.getDate() - 30);
          
          if (startDateInput) startDateInput.value = past30.toLocaleDateString('en-CA');
          if (endDateInput) endDateInput.value = today.toLocaleDateString('en-CA');
        }
        updateFilters();
      });
    });

    // Restore search input focus and cursor selection if it was active
    if (state.txSearchFocus && state.txSearchFocus.focused && searchInput) {
      searchInput.focus();
      try {
        searchInput.setSelectionRange(state.txSearchFocus.start, state.txSearchFocus.end);
      } catch (e) {}
      state.txSearchFocus = null; // Reset state
    }

    // Interactive Sorting Events
    const headers = document.querySelectorAll(".sortable-header");
    headers.forEach(h => {
      h.addEventListener("click", (e) => {
        const col = e.currentTarget.getAttribute("data-col");
        if (!state.txSort) {
          state.txSort = { column: 'date', direction: 'desc' };
        }
        if (state.txSort.column === col) {
          state.txSort.direction = state.txSort.direction === 'asc' ? 'desc' : 'asc';
        } else {
          state.txSort.column = col;
          state.txSort.direction = col === 'amount' || col === 'date' ? 'desc' : 'asc';
        }
        appInstance.renderActivePage();
      });
    });

    // Quick jump to Recurring & Installments page
    const openRecBtn = document.getElementById("tx-open-recurring-btn");
    if (openRecBtn) {
      openRecBtn.addEventListener("click", () => {
        if (typeof appInstance.openRecurringSeries === 'function') {
          appInstance.openRecurringSeries(null, 'grid');
        } else {
          window.location.hash = '#recurring';
        }
      });
    }

    document.querySelectorAll(".open-series-tx-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-series-key");
        if (typeof appInstance.openRecurringSeries === 'function') {
          appInstance.openRecurringSeries(key, 'grid');
        }
      });
    });

    // Delete transaction action (enforces allowConfirmed parity with MCP)
    const deleteBtns = document.querySelectorAll(".delete-tx-btn");
    deleteBtns.forEach(btn => {
      btn.addEventListener("click", async (e) => {
        if (btn.disabled) return;
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);
        if (!tx) return;

        const isConfirmed = tx.status === 'confirmed';
        const transferNote = tx.transfer_group_id ? '\n(Ambas as contas da transferência — origem e destino — serão movidas para a lixeira juntas.)' : '';
        const promptMsg = isConfirmed
          ? `⚠️ ATENÇÃO: "${tx.description}" (${tx.date.split('-').reverse().join('/')}) já está CONFIRMADO (realizado).\n\nDeseja realmente enviar este lançamento realizado para a lixeira?${transferNote}`
          : `Deseja realmente excluir "${tx.description}"?\nIsso moverá a movimentação para a lixeira.${transferNote}`;

        if (confirm(promptMsg)) {
          btn.disabled = true;
          try {
            app.deleteTransaction(txId, { allowConfirmed: isConfirmed });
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
      });
    });

    // Restore transaction action
    const restoreBtns = document.querySelectorAll(".restore-tx-btn");
    restoreBtns.forEach(btn => {
      btn.addEventListener("click", async (e) => {
        if (btn.disabled) return;
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.transactions.find(t => t.id === txId && t.is_deleted && !t.replaced_by_version);

        if (tx) {
          const restoreMsg = tx.transfer_group_id
            ? `Deseja restaurar a transferência "${tx.description}" de R$ ${Math.abs(tx.amount).toFixed(2)} (origem e destino) de volta para a lista ativa?`
            : `Deseja restaurar a movimentação "${tx.description}" de R$ ${Math.abs(tx.amount).toFixed(2)} de volta para a lista ativa?`;
          if (confirm(restoreMsg)) {
            btn.disabled = true;
            try {
              app.restoreTransaction(txId);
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

    // CSV Exporter logic (with spreadsheet formula injection neutralization including leading whitespace)
    const sanitizeCsvCell = (val) => {
      let s = String(val === null || val === undefined ? '' : val);
      if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };

    const exportBtn = document.getElementById("tx-export-csv-btn");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        const txsToExport = state.lastFilteredTxs || [];
        if (txsToExport.length === 0) {
          alert("Não há dados para exportar com os filtros atuais.");
          return;
        }

        const headers = ["Data", "Descricao", "Valor", "Categoria", "Conta", "Responsável", "Status", "Tipo"];
        const rows = txsToExport.map(t => {
          const cat = app.categories.find(c => c.id === t.category_id) || { name: 'Sem Categoria' };
          const acc = app.accounts.find(a => a.id === t.account_id) || { name: 'Sem Conta' };
          const dateBr = t.date ? t.date.split('-').reverse().join('/') : '';
          const amountBr = Number(t.amount).toFixed(2).replace('.', ',');
          const typeLabel = t.transfer_group_id ? 'Transferência' : (Number(t.amount) >= 0 ? 'Receita' : 'Despesa');
          return [
            sanitizeCsvCell(dateBr),
            sanitizeCsvCell(t.description),
            amountBr,
            sanitizeCsvCell(cat.name),
            sanitizeCsvCell(acc.name),
            sanitizeCsvCell(t.member || 'Casal'),
            sanitizeCsvCell(t.status === 'confirmed' ? 'Confirmado' : 'Planejado'),
            sanitizeCsvCell(typeLabel)
          ];
        });

        // Add Byte Order Mark (BOM) + PT-BR Excel ';' separator
        const csvContent = "\uFEFF" + [headers.join(";")].concat(rows.map(r => r.join(";"))).join("\r\n");
        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `lumen_export_${new Date().toLocaleDateString('en-CA')}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }

    // Edit transaction overlay handles
    const editModal = document.getElementById("edit-tx-modal");
    const closeEditBtn = document.getElementById("close-edit-modal-btn");
    const cancelEditBtn = document.getElementById("cancel-edit-modal-btn");
    const editForm = document.getElementById("edit-tx-form");
    
    const editToggleExpense = document.getElementById("edit-toggle-expense");
    const editToggleIncome = document.getElementById("edit-toggle-income");
    
    let currentEditType = 'expense';

    const setEditType = (type) => {
      currentEditType = type;
      if (type === 'expense') {
        editToggleExpense.classList.add("active-expense");
        editToggleIncome.classList.remove("active-income");
      } else {
        editToggleExpense.classList.remove("active-expense");
        editToggleIncome.classList.add("active-income");
      }
      // Reload categories dropdown depending on type (expense / income) - sorted alphabetically
      const catSelect = document.getElementById("edit-tx-category");
      if (!catSelect) return;
      
      let catOptions = '';
      const sortedCats = [...app.categories]
        .filter(c => c.is_active && c.type === type)
        .sort((a, b) => a.name.localeCompare(b.name));

      sortedCats.forEach(c => {
        catOptions += `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`;
      });
      catSelect.innerHTML = catOptions;
    };

    if (editToggleExpense && editToggleIncome) {
      editToggleExpense.addEventListener("click", () => setEditType('expense'));
      editToggleIncome.addEventListener("click", () => setEditType('income'));
    }

    // Quick Add Category inside Edit Modal Click Handler
    const editAddNewCatBtn = document.getElementById('edit-add-new-cat-btn');
    if (editAddNewCatBtn) {
      editAddNewCatBtn.addEventListener('click', async () => {
        const type = currentEditType || 'expense';
        const labelType = type === 'income' ? 'Receita' : 'Despesa';
        const name = prompt(`Criar Nova Categoria de ${labelType}:\nDigite o nome da categoria:`);
        if (name && name.trim()) {
          const cleanName = name.trim();
          const norm = normalizeName(cleanName);
          let cat = app.categories.find(c => c.is_active && normalizeName(c.name) === norm && c.type === type);
          if (!cat) {
            try {
              cat = app.addCategory({ name: cleanName, type });
              await app.save();
            } catch (err) {
              alert(err.message);
              return;
            }
          }
          setEditType(type);
          const catSelect = document.getElementById('edit-tx-category');
          if (catSelect) {
            catSelect.value = cat.id;
          }
        }
      });
    }

    const editBtns = document.querySelectorAll(".edit-tx-btn");
    editBtns.forEach(btn => {
      btn.addEventListener("click", (e) => {
        const row = e.target.closest("tr");
        const txId = row.getAttribute("data-tx-id");
        const tx = app.getActiveTransaction(txId);
        if (!tx) return;

        const isTransfer = Boolean(tx.transfer_group_id);
        const pair = isTransfer ? app.getTransferPair(tx.transfer_group_id) : null;
        if (isTransfer && (!pair || !pair.isComplete)) {
          alert("Não é possível editar esta transferência porque uma das contas envolvidas é privada ou inacessível.");
          return;
        }

        const activeAccounts = app.accounts.filter(a => a.is_active);
        const accSelect = document.getElementById("edit-tx-account");
        const destAccSelect = document.getElementById("edit-tx-dest-account");
        const toggleRow = document.getElementById("edit-tx-toggle-row");
        const catRow = document.getElementById("edit-tx-category-row");
        const destRow = document.getElementById("edit-tx-dest-account-row");
        const accLabel = document.getElementById("edit-tx-account-label");
        const modalTitle = document.getElementById("edit-tx-modal-title");
        const catSelect = document.getElementById("edit-tx-category");

        document.getElementById("edit-tx-id").value = tx.id;
        document.getElementById("edit-tx-transfer-group").value = isTransfer ? tx.transfer_group_id : "";

        if (isTransfer) {
          if (modalTitle) modalTitle.textContent = "Editar Transferência";
          if (toggleRow) toggleRow.style.display = "none";
          if (catRow) catRow.style.display = "none";
          if (catSelect) catSelect.required = false;
          if (destRow) destRow.style.display = "flex";
          if (destAccSelect) destAccSelect.required = true;
          if (accLabel) accLabel.textContent = "Conta de Origem*";

          accSelect.innerHTML = activeAccounts
            .map(a => `<option value="${escapeHtml(a.id)}" ${a.id === pair.outgoing.account_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
            .join('');
          destAccSelect.innerHTML = activeAccounts
            .map(a => `<option value="${escapeHtml(a.id)}" ${a.id === pair.incoming.account_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
            .join('');
        } else {
          if (modalTitle) modalTitle.textContent = "Editar Movimentação";
          if (toggleRow) toggleRow.style.display = "flex";
          if (catRow) catRow.style.display = "flex";
          if (catSelect) catSelect.required = true;
          if (destRow) destRow.style.display = "none";
          if (destAccSelect) destAccSelect.required = false;
          if (accLabel) accLabel.textContent = "Conta*";

          accSelect.innerHTML = activeAccounts
            .map(a => `<option value="${escapeHtml(a.id)}" ${a.id === tx.account_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
            .join('');

          const isInc = tx.amount > 0;
          setEditType(isInc ? 'income' : 'expense');

          if (tx.category_id && !Array.from(catSelect.options).some(o => o.value === tx.category_id)) {
            const legacyCat = app.categories.find(c => c.id === tx.category_id);
            if (legacyCat) {
              catSelect.insertAdjacentHTML(
                'beforeend',
                `<option value="${escapeHtml(legacyCat.id)}">${escapeHtml(legacyCat.name)} (atual)</option>`
              );
            }
          }
          catSelect.value = tx.category_id;
        }

        // Set transaction details
        document.getElementById("edit-tx-amount").value = Math.abs(tx.amount);
        document.getElementById("edit-tx-description").value = tx.description;
        document.getElementById("edit-tx-date").value = tx.date;
        document.getElementById("edit-tx-status").value = tx.status;

        // Select member (add dynamic option if absent)
        const memberSelect = document.getElementById("edit-tx-member");
        if (memberSelect) {
          const memVal = tx.member || 'Casal';
          if (!Array.from(memberSelect.options).some(o => o.value === memVal)) {
            memberSelect.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(memVal)}">${escapeHtml(memVal)}</option>`);
          }
          memberSelect.value = memVal;
        }

        // Show confirmed lock guard when editing an already confirmed transaction
        const confirmedGuard = document.getElementById("edit-tx-confirmed-guard");
        const allowConfirmedCb = document.getElementById("edit-tx-allow-confirmed");
        if (confirmedGuard && allowConfirmedCb) {
          allowConfirmedCb.checked = false;
          confirmedGuard.style.display = tx.status === 'confirmed' ? 'block' : 'none';
        }

        // Open modal
        editModal.classList.add("active");
      });
    });

    const closeEdit = () => {
      editModal.classList.remove("active");
      if (typeof appInstance.flushPendingSyncIfIdle === 'function') {
        appInstance.flushPendingSyncIfIdle();
      }
    };
    if (closeEditBtn) {
      closeEditBtn.addEventListener("click", closeEdit);
      cancelEditBtn.addEventListener("click", closeEdit);
    }

    // Submit edit form (with double-submit guard & positive amount enforcement)
    if (editForm) {
      let submittingEdit = false;
      editForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (submittingEdit) return;

        const txId = document.getElementById("edit-tx-id").value;
        const transferGroupId = document.getElementById("edit-tx-transfer-group").value;
        const rawAmount = Number(document.getElementById("edit-tx-amount").value);
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
          alert("Informe um valor numérico positivo maior que zero.");
          return;
        }
        const amountInput = Math.round(Math.abs(rawAmount) * 100) / 100;
        const description = document.getElementById("edit-tx-description").value;
        const date = document.getElementById("edit-tx-date").value;
        const status = document.getElementById("edit-tx-status").value;
        const account_id = document.getElementById("edit-tx-account").value;
        const category_id = document.getElementById("edit-tx-category").value;
        const member = document.getElementById("edit-tx-member").value;

        const allowConfirmedCb = document.getElementById("edit-tx-allow-confirmed");
        const allowConfirmed = Boolean(allowConfirmedCb && allowConfirmedCb.checked);
        const origTx = app.getActiveTransaction(txId);
        if (origTx && origTx.status === 'confirmed' && !allowConfirmed) {
          alert("Marque a caixa de confirmação de desbloqueio para salvar alterações em um lançamento já Confirmado.");
          return;
        }

        const amount = currentEditType === 'income' ? amountInput : -amountInput;
        const submitBtn = editForm.querySelector('button[type="submit"]');
        submittingEdit = true;
        if (submitBtn) submitBtn.disabled = true;

        try {
          if (transferGroupId) {
            const destAccountId = document.getElementById("edit-tx-dest-account").value;
            app.updateTransfer(transferGroupId, {
              source_account_id: account_id,
              destination_account_id: destAccountId,
              amount: amountInput,
              description,
              date,
              status,
              member
            }, { allowConfirmed });
          } else {
            app.updateTransaction(txId, {
              amount,
              description,
              date,
              status,
              account_id,
              category_id,
              member
            }, { allowConfirmed });
          }
          await app.save();
          closeEdit();

          if (typeof appInstance.updateTasksBadge === 'function') {
            appInstance.updateTasksBadge();
          }
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submittingEdit = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }
}
