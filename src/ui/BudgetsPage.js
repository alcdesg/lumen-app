/**
 * BudgetsPage.js
 *
 * Dedicated Monthly Category Budgets view (#budgets):
 * - Month navigator + Member scope filter
 * - Summary KPIs (Total Budgeted, Committed Confirmed+Planned, Status Health)
 * - 2-layer progress bars (Confirmed solid + Planned translucent striped + Alert threshold tick)
 * - Quick actions: View transactions, Adjust only this month (override), Edit, Delete
 * - Unbudgeted expenses section with 1-click "+ Definir teto"
 */
class BudgetsPage {
  static _ensureState(state) {
    const todayMonth = new Date().toLocaleDateString('en-CA').substring(0, 7);
    if (!state.budgetsState) {
      state.budgetsState = {
        monthKey: todayMonth,
        memberFilter: 'all'
      };
    }
    if (!state.budgetsState.monthKey || !Budget.isValidMonthKey(state.budgetsState.monthKey)) {
      state.budgetsState.monthKey = todayMonth;
    }
    return state.budgetsState;
  }

  static _formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, 15));
    const formatted = dt.toLocaleDateString('pt-BR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    });
    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  }

  static _fmtBRL(val) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val || 0));
  }

  static render(app, state) {
    const bs = this._ensureState(state);
    const todayMonth = new Date().toLocaleDateString('en-CA').substring(0, 7);
    const canEdit = app.canEdit();
    const report = app.computeMonthlyBudgets(bs.monthKey, { memberFilter: bs.memberFilter });
    const monthLabel = this._formatMonthLabel(report.month);
    const members = app.getMemberOptions();

    const expenseCategories = app.categories
      .filter(c => {
        if (!c.is_active || c.type !== 'expense') return false;
        const n = normalizeName(c.name);
        return n !== 'transferencia' && n !== 'ajuste de conciliacao';
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const summary = report.summary;
    const overallStatusClass = summary.exceeded_count > 0
      ? 'status-exceeded'
      : (summary.warning_count > 0 ? 'status-warning' : 'status-ok');

    // Render Budget Cards
    let cardsHtml = '';
    if (report.items.length === 0) {
      cardsHtml = `
        <div class="section-card" style="text-align: center; padding: 36px 20px;">
          <h4 style="margin-bottom: 8px; color: var(--text-main);">Nenhum orçamento configurado${bs.memberFilter !== 'all' ? ` para ${escapeHtml(bs.memberFilter)}` : ''}</h4>
          <p style="font-size: 13px; color: var(--text-secondary); max-width: 480px; margin: 0 auto 16px;">
            Defina tetos mensais para suas principais categorias (ex.: Supermercado, Lazer, Transporte) para acompanhar quanto já foi confirmado, quanto está previsto e receber alertas em 80% e 100%.
          </p>
          ${canEdit && expenseCategories.length > 0 ? `
            <button type="button" class="btn btn-primary" id="budgets-empty-create-btn">+ Criar Primeiro Orçamento</button>
          ` : (canEdit && expenseCategories.length === 0
            ? `<a href="#accounts" class="btn btn-secondary" style="text-decoration:none; display:inline-flex;">Cadastre categorias de despesa primeiro →</a>`
            : '')}
        </div>
      `;
    } else {
      cardsHtml = `<div class="budgets-grid">`;
      report.items.forEach(item => {
        const limitVal = Math.max(0.01, item.limit_amount);
        const confPctRaw = (item.confirmed_spent / limitVal) * 100;
        const planPctRaw = (item.planned_spent / limitVal) * 100;
        const confWidth = Math.min(100, Math.max(0, confPctRaw));
        const planWidth = Math.min(100 - confWidth, Math.max(0, planPctRaw));
        const tickPos = Math.min(98, Math.max(2, item.alert_threshold));

        const statusLabel = item.status === 'exceeded'
          ? `Estourado (${item.percent_used.toFixed(1).replace('.', ',')}%)`
          : (item.status === 'warning'
            ? `Atenção (${item.percent_used.toFixed(1).replace('.', ',')}%)`
            : `${item.percent_used.toFixed(1).replace('.', ',')}% usado`);

        const remainingHtml = item.remaining > 0
          ? `<span style="color: var(--color-income); font-weight: 600;">Restam ${this._fmtBRL(item.remaining)}</span>`
          : (item.remaining === 0
            ? `<span style="color: var(--color-warning); font-weight: 700;">No limite (${this._fmtBRL(0)})</span>`
            : `<span style="color: var(--color-expense); font-weight: 700;">Excedido em ${this._fmtBRL(Math.abs(item.remaining))}</span>`);

        const scopeBadge = item.is_override
          ? `<span class="badge" style="background: rgba(110, 68, 255, 0.16); color: var(--accent-secondary); border: 1px solid rgba(110, 68, 255, 0.32);" title="${item.default_limit !== null ? `Teto padrão: ${this._fmtBRL(item.default_limit)}` : 'Orçamento exclusivo deste mês'}">Ajuste de ${escapeHtml(monthLabel)}</span>`
          : `<span class="badge" style="background: var(--bg-sidebar); color: var(--text-muted); border: 1px solid var(--border-color);">Padrão Mensal</span>`;

        const memberBadge = item.is_all_members
          ? `<span class="badge" style="background: var(--bg-base); color: var(--text-secondary); border: 1px solid var(--border-color);">Todos</span>`
          : `<span class="badge" style="background: hsla(200, 85%, 55%, 0.15); color: hsl(200, 85%, 70%); border: 1px solid hsla(200, 85%, 55%, 0.25);">${escapeHtml(item.member)}</span>`;

        cardsHtml += `
          <div class="section-card budget-card budget-card-${item.status}">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap;">
              <div>
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <h4 style="font-size: 15px; font-weight: 700; color: var(--text-main); margin: 0;">${escapeHtml(item.category_name)}</h4>
                  ${memberBadge}
                  ${scopeBadge}
                </div>
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
                  Teto: <strong style="color: var(--text-main);">${this._fmtBRL(item.limit_amount)}</strong>
                  ${item.is_override && item.default_limit !== null ? `<span style="color: var(--text-muted); font-size: 11px;"> (padrão: ${this._fmtBRL(item.default_limit)})</span>` : ''}
                  • Alerta em ${item.alert_threshold}%
                </div>
              </div>
              <span class="budget-status-pill budget-status-${item.status}">${statusLabel}</span>
            </div>

            <!-- 2-Layer Progress Bar (Confirmed Solid + Planned Translucent Striped + Alert Tick) -->
            <div class="budget-bar-track" title="Confirmado: ${this._fmtBRL(item.confirmed_spent)} | Previsto: ${this._fmtBRL(item.planned_spent)} | Teto: ${this._fmtBRL(item.limit_amount)}">
              <div class="budget-bar-confirmed budget-fill-${item.status}" style="width: ${confWidth}%;"></div>
              <div class="budget-bar-planned budget-fill-${item.status}" style="left: ${confWidth}%; width: ${planWidth}%;"></div>
              <div class="budget-threshold-tick" style="left: ${tickPos}%;" title="Alerta em ${item.alert_threshold}%"></div>
            </div>

            <!-- Breakdown Numbers -->
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--text-secondary);">
              <div style="display: flex; gap: 12px; flex-wrap: wrap;">
                <span><span class="budget-legend-dot budget-fill-${item.status}"></span> Confirmado: <strong style="color: var(--text-main);">${this._fmtBRL(item.confirmed_spent)}</strong></span>
                <span><span class="budget-legend-dot budget-legend-planned budget-fill-${item.status}"></span> Previsto: <strong style="color: var(--text-main);">${this._fmtBRL(item.planned_spent)}</strong></span>
              </div>
              <div>${remainingHtml}</div>
            </div>

            <!-- Actions -->
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 10px; border-top: 1px solid var(--border-color); margin-top: 2px;">
              <button type="button" class="btn btn-secondary budget-view-txs-btn" data-cat-id="${escapeHtml(item.category_id)}" data-member="${escapeHtml(item.member)}" style="padding: 4px 10px; font-size: 11px;">
                🔍 Ver lançamentos (${item.transactions_count})
              </button>
              ${canEdit ? `
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  ${!item.is_override ? `
                    <button type="button" class="btn btn-secondary budget-override-btn"
                      data-cat-id="${escapeHtml(item.category_id)}"
                      data-member="${escapeHtml(item.member)}"
                      data-limit="${item.limit_amount}"
                      data-threshold="${item.alert_threshold}"
                      style="padding: 4px 10px; font-size: 11px;" title="Definir valor diferente apenas para ${escapeHtml(monthLabel)}">
                      📅 Ajustar só este mês
                    </button>
                  ` : ''}
                  <button type="button" class="btn btn-secondary budget-edit-btn"
                    data-budget-id="${escapeHtml(item.budget_id)}"
                    data-cat-id="${escapeHtml(item.category_id)}"
                    data-member="${escapeHtml(item.member)}"
                    data-month-key="${escapeHtml(item.month_key)}"
                    data-limit="${item.limit_amount}"
                    data-threshold="${item.alert_threshold}"
                    style="padding: 4px 10px; font-size: 11px;">
                    Editar
                  </button>
                  <button type="button" class="btn btn-danger budget-delete-btn"
                    data-budget-id="${escapeHtml(item.budget_id)}"
                    data-cat-name="${escapeHtml(item.category_name)}"
                    data-is-override="${item.is_override ? '1' : '0'}"
                    style="padding: 4px 10px; font-size: 11px;">
                    ${item.is_override ? 'Restaurar Padrão' : 'Remover'}
                  </button>
                </div>
              ` : ''}
            </div>
          </div>
        `;
      });
      cardsHtml += `</div>`;
    }

    // Unbudgeted Expenses Section
    let unbudgetedHtml = '';
    if (report.unbudgeted_expenses.length > 0) {
      unbudgetedHtml = `
        <div class="section-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px;">
            <div>
              <h3 style="margin: 0;">Gastos sem Orçamento em ${escapeHtml(monthLabel)}</h3>
              <p style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">Categorias que tiveram despesas neste mês mas ainda não possuem teto mensal definido.</p>
            </div>
          </div>
          <div class="data-table-wrapper">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Categoria</th>
                  <th>Confirmado</th>
                  <th>Previsto</th>
                  <th>Total no Mês</th>
                  <th style="text-align: right;">Ação</th>
                </tr>
              </thead>
              <tbody>
                ${report.unbudgeted_expenses.map(u => {
                  const suggestedCap = Math.max(100, Math.ceil(u.total_spent / 50) * 50);
                  return `
                    <tr>
                      <td style="font-weight: 600;">${escapeHtml(u.category_name)}</td>
                      <td>${this._fmtBRL(u.confirmed_spent)}</td>
                      <td style="color: var(--text-secondary);">${this._fmtBRL(u.planned_spent)}</td>
                      <td class="amount-out" style="font-weight: 700;">-${this._fmtBRL(u.total_spent)}</td>
                      <td style="text-align: right;">
                        ${canEdit ? `
                          <button type="button" class="btn btn-secondary budget-quick-create-btn"
                            data-cat-id="${escapeHtml(u.category_id)}"
                            data-suggested="${suggestedCap}"
                            style="padding: 4px 10px; font-size: 11px;">
                            + Definir teto
                          </button>
                        ` : `<button type="button" class="btn btn-secondary budget-view-txs-btn" data-cat-id="${escapeHtml(u.category_id)}" data-member="${escapeHtml(bs.memberFilter)}" style="padding: 4px 10px; font-size: 11px;">Ver gastos</button>`}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    return `
      <div class="budgets-page animate-fade-in" style="display: flex; flex-direction: column; gap: 20px; padding-bottom: 32px;">

        <!-- Top Toolbar -->
        <div class="section-card" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; padding: 16px 20px;">
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <button type="button" class="btn btn-secondary" id="budget-prev-month-btn" style="padding: 6px 10px; font-size: 13px;" title="Mês anterior">◀</button>
            <h2 style="font-size: 18px; font-weight: 700; min-width: 170px; text-align: center; margin: 0;">${escapeHtml(monthLabel)}</h2>
            <button type="button" class="btn btn-secondary" id="budget-next-month-btn" style="padding: 6px 10px; font-size: 13px;" title="Próximo mês">▶</button>
            ${bs.monthKey !== todayMonth ? `
              <button type="button" class="btn btn-secondary" id="budget-today-month-btn" style="padding: 6px 10px; font-size: 11px;">Mês Atual</button>
            ` : ''}
          </div>

          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <select id="budget-member-filter" class="filter-select" title="Filtrar orçamentos por escopo de responsável">
              <option value="all" ${bs.memberFilter === 'all' ? 'selected' : ''}>Todos os Orçamentos</option>
              ${members.map(m => `<option value="${escapeHtml(m)}" ${bs.memberFilter === m ? 'selected' : ''}>Escopo: ${escapeHtml(m)}</option>`).join('')}
            </select>
            ${canEdit ? `
              <button type="button" class="btn btn-primary" id="budget-open-create-btn" ${expenseCategories.length === 0 ? 'disabled' : ''}>
                + Novo Orçamento
              </button>
            ` : ''}
          </div>
        </div>

        <!-- KPIs Row -->
        <div class="kpis-row" style="grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));">
          <div class="kpi-card">
            <div class="kpi-label">Total Orçado (${escapeHtml(monthLabel)}) ${HelpHint.render('Soma dos tetos ativos deste mês (sem contar duas vezes quando há teto geral e individual na mesma categoria).', 'right')}</div>
            <div class="kpi-value">${this._fmtBRL(summary.total_budgeted)}</div>
            <div class="kpi-subtext">${summary.budgets_count} orçamento(s) ativo(s)</div>
          </div>

          <div class="kpi-card">
            <div class="kpi-label">Comprometido no Mês ${HelpHint.render('Soma das despesas Confirmadas + Previstas nas categorias orçadas (exclui transferências e ajustes de conciliação).', 'top')}</div>
            <div class="kpi-value ${summary.remaining < 0 ? 'amount-out' : ''}">${this._fmtBRL(summary.total_committed)}</div>
            <div class="kpi-subtext">
              ${summary.total_budgeted > 0
                ? `${summary.percent_used.toFixed(1).replace('.', ',')}% do teto • ${summary.remaining >= 0 ? `Restam ${this._fmtBRL(summary.remaining)}` : `Excedido em ${this._fmtBRL(Math.abs(summary.remaining))}`}`
                : 'Configure tetos para acompanhar o consumo'}
            </div>
          </div>

          <div class="kpi-card ${overallStatusClass}">
            <div class="kpi-label">Saúde dos Tetos</div>
            <div class="kpi-value" style="font-size: 20px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
              <span style="color: var(--color-income);">${summary.ok_count} OK</span>
              <span style="color: var(--color-warning);">${summary.warning_count} Alerta</span>
              <span style="color: var(--color-expense);">${summary.exceeded_count} Estourado</span>
            </div>
            <div class="kpi-subtext">Sólido = Confirmado • Translúcido = Previsto</div>
          </div>
        </div>

        <!-- Budget Cards List -->
        ${cardsHtml}

        <!-- Unbudgeted Expenses -->
        ${unbudgetedHtml}

      </div>

      <!-- Create / Edit Budget Modal -->
      <div class="modal-overlay" id="budget-form-modal">
        <div class="modal-card" style="max-width: 480px;">
          <div class="modal-header">
            <h3 id="budget-modal-title">Novo Orçamento Mensal</h3>
            <button type="button" class="close-modal-btn" id="close-budget-modal-btn">
              <svg viewBox="0 0 24 24" width="22" height="22"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <form id="budget-form" class="modal-form">
            <input type="hidden" id="budget-form-id">

            <div class="form-row">
              <label for="budget-form-category">Categoria de Despesa*</label>
              <select id="budget-form-category" required>
                ${expenseCategories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
              </select>
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="budget-form-limit">Teto Mensal (R$)*</label>
                <input type="number" id="budget-form-limit" min="0.01" step="0.01" placeholder="Ex: 1500,00" required autocomplete="off">
              </div>
              <div class="form-row">
                <label for="budget-form-threshold">Alerta em (%)*</label>
                <input type="number" id="budget-form-threshold" min="1" max="100" step="1" value="80" required>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-row">
                <label for="budget-form-member">Responsável</label>
                <select id="budget-form-member">
                  <option value="all">Todos (Categoria inteira)</option>
                  ${members.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m === 'Casal' ? 'Casal (Compartilhado)' : m)}</option>`).join('')}
                </select>
              </div>
              <div class="form-row">
                <label for="budget-form-scope">Vigência</label>
                <select id="budget-form-scope">
                  <option value="default">Padrão (todos os meses)</option>
                  <option value="month">Apenas ${escapeHtml(monthLabel)}</option>
                </select>
              </div>
            </div>

            <div style="font-size: 11px; color: var(--text-muted); background: var(--bg-sidebar); padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border-color);">
              💡 O <strong>Padrão</strong> vale automaticamente para todos os meses. Escolhendo <strong>Apenas ${escapeHtml(monthLabel)}</strong>, você ajusta o teto só desse mês sem mexer nos demais.
            </div>

            <div class="form-actions">
              <button type="button" class="btn btn-secondary" id="cancel-budget-modal-btn">Cancelar</button>
              <button type="submit" class="btn btn-primary" id="save-budget-btn">Salvar Orçamento</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const bs = this._ensureState(state);
    const todayMonth = new Date().toLocaleDateString('en-CA').substring(0, 7);

    const prevBtn = document.getElementById('budget-prev-month-btn');
    const nextBtn = document.getElementById('budget-next-month-btn');
    const todayBtn = document.getElementById('budget-today-month-btn');
    const memSelect = document.getElementById('budget-member-filter');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        bs.monthKey = LumenApp.addMonthsToKey(bs.monthKey, -1).monthKey;
        appInstance.renderActivePage();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        bs.monthKey = LumenApp.addMonthsToKey(bs.monthKey, 1).monthKey;
        appInstance.renderActivePage();
      });
    }
    if (todayBtn) {
      todayBtn.addEventListener('click', () => {
        bs.monthKey = todayMonth;
        appInstance.renderActivePage();
      });
    }
    if (memSelect) {
      memSelect.addEventListener('change', () => {
        bs.memberFilter = memSelect.value;
        appInstance.renderActivePage();
      });
    }

    // View Transactions shortcut
    document.querySelectorAll('.budget-view-txs-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const catId = btn.getAttribute('data-cat-id');
        const mem = btn.getAttribute('data-member') || 'all';
        if (appInstance && typeof appInstance.openTransactionsForBudget === 'function') {
          appInstance.openTransactionsForBudget({
            categoryId: catId,
            monthKey: bs.monthKey,
            member: mem
          });
        }
      });
    });

    // Modal wiring
    const modal = document.getElementById('budget-form-modal');
    const form = document.getElementById('budget-form');
    const titleEl = document.getElementById('budget-modal-title');
    const idInput = document.getElementById('budget-form-id');
    const catInput = document.getElementById('budget-form-category');
    const limitInput = document.getElementById('budget-form-limit');
    const thresholdInput = document.getElementById('budget-form-threshold');
    const memberInput = document.getElementById('budget-form-member');
    const scopeInput = document.getElementById('budget-form-scope');

    const closeModal = () => {
      if (modal) modal.classList.remove('active');
      if (appInstance && typeof appInstance.flushPendingSyncIfIdle === 'function') {
        appInstance.flushPendingSyncIfIdle();
      }
    };

    const openModal = ({
      title = 'Novo Orçamento Mensal',
      id = '',
      categoryId = '',
      member = 'all',
      scope = 'default',
      limit = '',
      threshold = 80
    } = {}) => {
      if (!modal || !app.canEdit()) return;
      if (titleEl) titleEl.textContent = title;
      if (idInput) idInput.value = id;
      if (catInput && categoryId) catInput.value = categoryId;
      if (memberInput) memberInput.value = member || 'all';
      if (scopeInput) scopeInput.value = scope;
      if (limitInput) limitInput.value = limit !== '' ? Number(limit).toFixed(2) : '';
      if (thresholdInput) thresholdInput.value = String(threshold || 80);
      modal.classList.add('active');
      setTimeout(() => { if (limitInput) limitInput.focus(); }, 100);
    };

    const openCreateBtn = document.getElementById('budget-open-create-btn');
    const emptyCreateBtn = document.getElementById('budgets-empty-create-btn');
    const closeBtn = document.getElementById('close-budget-modal-btn');
    const cancelBtn = document.getElementById('cancel-budget-modal-btn');

    if (openCreateBtn) openCreateBtn.addEventListener('click', () => openModal({ member: bs.memberFilter }));
    if (emptyCreateBtn) emptyCreateBtn.addEventListener('click', () => openModal({ member: bs.memberFilter }));
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
      });
    }

    document.querySelectorAll('.budget-quick-create-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        openModal({
          title: 'Definir Teto Mensal',
          categoryId: btn.getAttribute('data-cat-id'),
          member: bs.memberFilter,
          scope: 'default',
          limit: Number(btn.getAttribute('data-suggested') || 0),
          threshold: 80
        });
      });
    });

    document.querySelectorAll('.budget-override-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        openModal({
          title: `Ajustar Teto só em ${this._formatMonthLabel(bs.monthKey)}`,
          id: '',
          categoryId: btn.getAttribute('data-cat-id'),
          member: btn.getAttribute('data-member') || 'all',
          scope: 'month',
          limit: Number(btn.getAttribute('data-limit') || 0),
          threshold: Number(btn.getAttribute('data-threshold') || 80)
        });
      });
    });

    document.querySelectorAll('.budget-edit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mKey = btn.getAttribute('data-month-key') || '';
        openModal({
          title: mKey ? `Editar Ajuste de ${this._formatMonthLabel(mKey)}` : 'Editar Teto Padrão',
          id: btn.getAttribute('data-budget-id') || '',
          categoryId: btn.getAttribute('data-cat-id'),
          member: btn.getAttribute('data-member') || 'all',
          scope: mKey ? 'month' : 'default',
          limit: Number(btn.getAttribute('data-limit') || 0),
          threshold: Number(btn.getAttribute('data-threshold') || 80)
        });
      });
    });

    document.querySelectorAll('.budget-delete-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const bId = btn.getAttribute('data-budget-id');
        const cName = btn.getAttribute('data-cat-name') || 'esta categoria';
        const isOvr = btn.getAttribute('data-is-override') === '1';
        const msg = isOvr
          ? `Remover o ajuste pontual de "${cName}" neste mês e voltar ao teto padrão?`
          : `Remover o orçamento mensal de "${cName}"?`;
        if (!confirm(msg)) return;
        try {
          btn.disabled = true;
          await app.deleteBudget(bId);
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
          btn.disabled = false;
        }
      });
    });

    if (form) {
      let submitting = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        const saveBtn = document.getElementById('save-budget-btn');
        submitting = true;
        if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Salvando...'; }

        try {
          await app.upsertBudget({
            id: idInput && idInput.value ? idInput.value : null,
            category_id: catInput ? catInput.value : '',
            member: memberInput ? memberInput.value : 'all',
            month_key: scopeInput && scopeInput.value === 'month' ? bs.monthKey : '',
            limit_amount: parseFloat(limitInput ? limitInput.value : '0'),
            alert_threshold: parseInt(thresholdInput ? thresholdInput.value : '80', 10)
          });
          closeModal();
          appInstance.renderActivePage();
        } catch (err) {
          alert(err.message);
        } finally {
          submitting = false;
          if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Salvar Orçamento'; }
        }
      });
    }
  }
}
