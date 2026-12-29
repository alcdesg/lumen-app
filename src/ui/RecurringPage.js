/**
 * RecurringPage.js
 *
 * Dedicated full-width workspace (#recurring) for frictionless updates of:
 * 1. Single-Screen Monthly Grid (edit all monthly invoices/bills of a recurring series at once,
 *    with live in-place DOM summary updates so 1-click Save/Replicate never loses clicks)
 * 2. Installment Planner Nx (split total or per-parcel amount across N months with live preview,
 *    summing onto existing monthly invoices and auto-creating planned entries for missing months)
 */
class RecurringPage {
  static _ensureState(state, seriesList) {
    if (!state.recurringState) {
      const todayMonth = new Date().toLocaleDateString('en-CA').substring(0, 7);
      state.recurringState = {
        activeMode: 'grid', // 'grid' | 'installment'
        selectedSeriesKey: seriesList.length > 0 ? seriesList[0].key : '',
        showConfirmed: false,
        searchSeries: '',
        unlockedTxIds: [],
        pendingEdits: {}, // txId -> { amountStr, date }
        pendingNewMonths: [], // [{ tempId, date, amountStr }]
        installmentForm: {
          targetMode: seriesList.length > 0 ? 'existing' : 'new', // 'existing' | 'new'
          seriesKey: seriesList.length > 0 ? seriesList[0].key : '',
          description: '',
          account_id: '',
          category_id: '',
          member: 'Casal',
          type: 'expense',
          inputMode: 'installment', // 'installment' | 'total'
          amount: '',
          installments: 12,
          startMonth: todayMonth,
          dueDay: seriesList.length > 0 ? seriesList[0].typicalDay : 10,
          allowConfirmed: false
        }
      };
    }

    const rs = state.recurringState;
    if (seriesList.length > 0 && !seriesList.some(s => s.key === rs.selectedSeriesKey)) {
      rs.selectedSeriesKey = seriesList[0].key;
    }
    if (
      seriesList.length > 0 &&
      rs.installmentForm.targetMode === 'existing' &&
      !seriesList.some(s => s.key === rs.installmentForm.seriesKey)
    ) {
      rs.installmentForm.seriesKey = seriesList[0].key;
      rs.installmentForm.dueDay = seriesList[0].typicalDay;
    }
    return rs;
  }

  static _filterSeries(seriesList, searchQuery = '') {
    const q = normalizeName(searchQuery);
    if (!q) return seriesList;
    return seriesList.filter(s =>
      normalizeName(s.description).includes(q) ||
      normalizeName(s.categoryName).includes(q) ||
      normalizeName(s.member).includes(q)
    );
  }

  static _formatMonthLabel(dateStr) {
    const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    if (!dateStr) return '';
    const [y, m] = dateStr.split('-');
    const idx = parseInt(m, 10) - 1;
    return `${months[idx] || m}/${y}`;
  }

  static _formatBRL(val) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
  }

  static render(app, state) {
    const canEdit = app.canEdit();
    const seriesList = app.getRecurringSeries();
    const rs = this._ensureState(state, seriesList);

    const activeTabStyle = 'background: var(--accent-primary); color: white; border-color: var(--accent-primary);';
    const inactiveTabStyle = 'background: var(--bg-sidebar); color: var(--text-secondary); border-color: var(--border-color);';

    return `
      <div class="recurring-workspace animate-fade-in" style="display: flex; flex-direction: column; gap: 20px;">
        <!-- Header & Mode Switcher -->
        <div class="section-card" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;">
          <div>
            <h3 style="margin: 0; border: none; padding: 0;">Faturas, Recorrentes & Parcelamentos</h3>
            <p style="font-size: 12px; color: var(--text-secondary); margin-top: 6px;">
              Atualize todos os meses de um cartão ou conta fixa numa tela única, ou lance uma compra parcelada (Nx) somando automaticamente nos meses seguintes.
            </p>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button type="button" class="btn recurring-mode-btn" data-mode="grid" style="padding: 8px 16px; font-size: 12px; font-weight: 600; border: 1px solid; ${rs.activeMode === 'grid' ? activeTabStyle : inactiveTabStyle}">
              📋 Grade Mensal (Tela Única)
            </button>
            <button type="button" class="btn recurring-mode-btn" data-mode="installment" style="padding: 8px 16px; font-size: 12px; font-weight: 600; border: 1px solid; ${rs.activeMode === 'installment' ? activeTabStyle : inactiveTabStyle}">
              💳 Lançar Compra Parcelada (Nx)
            </button>
          </div>
        </div>

        ${!canEdit ? `
          <div class="section-card" style="border-color: hsla(38, 100%, 50%, 0.3); background: hsla(38, 100%, 50%, 0.05); font-size: 12px; color: #f59e0b;">
            Modo somente leitura (perfil Leitor): você pode visualizar as séries mensais, mas não salvar alterações ou lançar parcelamentos.
          </div>
        ` : ''}

        ${rs.activeMode === 'grid'
          ? this.renderMonthlyGridMode(app, rs, seriesList, canEdit)
          : this.renderInstallmentMode(app, rs, seriesList, canEdit)}
      </div>
    `;
  }

  static _renderSeriesOptions(filteredSeries, selectedKey) {
    if (filteredSeries.length === 0) {
      return `<option value="">Nenhuma série encontrada</option>`;
    }

    const groups = new Map();
    filteredSeries.forEach(s => {
      const catGroup = s.categoryName || 'Outras';
      if (!groups.has(catGroup)) groups.set(catGroup, []);
      groups.get(catGroup).push(s);
    });

    let html = '';
    for (const [groupName, items] of groups.entries()) {
      html += `<optgroup label="${escapeHtml(groupName)}">`;
      items.forEach(s => {
        const label = `${s.description} • ${s.member} (dia ~${String(s.typicalDay).padStart(2, '0')} • ${s.count} mês${s.count > 1 ? 'es' : ''})`;
        html += `<option value="${escapeHtml(s.key)}" ${s.key === selectedKey ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      });
      html += `</optgroup>`;
    }
    return html;
  }

  static _computeGridSummary(activeSeries, rs) {
    let modifiedCount = 0;
    let deltaCents = 0;
    const sign = activeSeries.type === 'income' ? 1 : -1;
    const pendingEdits = rs.pendingEdits || {};

    for (const [txId, edit] of Object.entries(pendingEdits)) {
      const origTx = activeSeries.transactions.find(t => t.id === txId);
      if (!origTx) continue;
      const origAbs = Math.abs(origTx.amount);
      const nextAbs = edit.amountStr !== undefined ? Number(edit.amountStr) : origAbs;
      const nextDate = edit.date !== undefined ? edit.date : origTx.date;

      const valChanged = Number.isFinite(nextAbs) && FinancialEngine.toCents(nextAbs) !== FinancialEngine.toCents(origAbs);
      const dateChanged = nextDate !== origTx.date;
      if (valChanged || dateChanged) {
        modifiedCount++;
        if (valChanged) {
          deltaCents += sign * (FinancialEngine.toCents(nextAbs) - FinancialEngine.toCents(origAbs));
        }
      }
    }

    for (const nm of (rs.pendingNewMonths || [])) {
      modifiedCount++;
      const parsedNew = Number(nm.amountStr);
      if (Number.isFinite(parsedNew) && parsedNew > 0) {
        deltaCents += sign * FinancialEngine.toCents(parsedNew);
      }
    }

    return { modifiedCount, deltaVal: FinancialEngine.fromCents(deltaCents) };
  }

  static renderMonthlyGridMode(app, rs, seriesList, canEdit) {
    if (seriesList.length === 0) {
      return `
        <div class="section-card" style="text-align: center; padding: 48px 24px;">
          <h4 style="margin-bottom: 8px;">Nenhuma série recorrente encontrada ainda</h4>
          <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 20px;">
            Você pode começar criando uma compra parcelada ou série mensal agora mesmo na aba <strong>Lançar Compra Parcelada (Nx)</strong>.
          </p>
          ${canEdit ? `<button type="button" class="btn btn-primary recurring-mode-btn" data-mode="installment">💳 Criar Série / Compra Parcelada</button>` : ''}
        </div>
      `;
    }

    const filteredSeries = this._filterSeries(seriesList, rs.searchSeries);
    const hasPending = Object.keys(rs.pendingEdits || {}).length > 0 || (rs.pendingNewMonths || []).length > 0;

    // Keep <select> and displayed grid synchronized when filtering by search
    if (filteredSeries.length > 0 && !filteredSeries.some(s => s.key === rs.selectedSeriesKey) && !hasPending) {
      rs.selectedSeriesKey = filteredSeries[0].key;
    }

    const activeSeries =
      filteredSeries.find(s => s.key === rs.selectedSeriesKey) ||
      seriesList.find(s => s.key === rs.selectedSeriesKey) ||
      seriesList[0];

    const unlockedSet = new Set(rs.unlockedTxIds || []);
    const pendingEdits = rs.pendingEdits || {};
    const pendingNewMonths = rs.pendingNewMonths || [];

    const visibleTxs = activeSeries.transactions.filter(tx => {
      if (rs.showConfirmed) return true;
      return tx.status === 'planned' || unlockedSet.has(tx.id) || pendingEdits[tx.id];
    });

    const hiddenConfirmedCount = activeSeries.transactions.length - visibleTxs.length;
    const { modifiedCount, deltaVal } = this._computeGridSummary(activeSeries, rs);

    let rowsHtml = '';

    if (visibleTxs.length === 0 && pendingNewMonths.length === 0) {
      rowsHtml = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 28px; color: var(--text-muted); font-size: 13px;">
            Não há meses previstos pendentes para esta série.
            ${hiddenConfirmedCount > 0 ? `Marque <strong>"Mostrar realizados (${hiddenConfirmedCount})"</strong> acima ou adicione um próximo mês abaixo.` : ''}
          </td>
        </tr>
      `;
    } else {
      visibleTxs.forEach((tx) => {
        const isConfirmed = tx.status === 'confirmed';
        const isUnlocked = !isConfirmed || unlockedSet.has(tx.id);
        const origAbs = Math.abs(tx.amount);
        const edit = pendingEdits[tx.id];
        const currentValStr = edit && edit.amountStr !== undefined ? edit.amountStr : origAbs.toFixed(2);
        const currentDate = edit && edit.date !== undefined ? edit.date : tx.date;

        const parsedNew = Number(currentValStr);
        const valChanged = Number.isFinite(parsedNew) && FinancialEngine.toCents(parsedNew) !== FinancialEngine.toCents(origAbs);
        const dateChanged = currentDate !== tx.date;
        const isDirty = valChanged || dateChanged;

        const rowBg = isDirty
          ? 'background: rgba(110, 68, 255, 0.08);'
          : (isConfirmed ? 'opacity: 0.78;' : '');

        rowsHtml += `
          <tr data-tx-id="${escapeHtml(tx.id)}" style="${rowBg}">
            <td class="grid-month-label" style="font-weight: 600; white-space: nowrap;">
              ${escapeHtml(this._formatMonthLabel(currentDate))}
            </td>
            <td>
              <input
                type="date"
                class="grid-date-input"
                data-tx-id="${escapeHtml(tx.id)}"
                value="${escapeHtml(currentDate)}"
                ${(!canEdit || !isUnlocked) ? 'disabled' : ''}
                style="padding: 6px 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid ${dateChanged ? 'var(--accent-primary)' : 'var(--border-color)'}; color: var(--text-main); border-radius: 6px; font-family: inherit;"
              >
            </td>
            <td>
              ${isConfirmed
                ? `<span class="badge badge-confirmed">${isUnlocked ? '🔓 Realizado (destravado)' : '🔒 Realizado'}</span>`
                : `<span class="badge badge-planned">Previsto</span>`}
            </td>
            <td>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span style="font-size: 12px; color: var(--text-muted);">R$</span>
                <input
                  type="number"
                  class="grid-amount-input"
                  data-tx-id="${escapeHtml(tx.id)}"
                  min="0.01"
                  step="0.01"
                  value="${escapeHtml(currentValStr)}"
                  ${(!canEdit || !isUnlocked) ? 'disabled' : ''}
                  style="width: 130px; padding: 6px 10px; font-size: 13px; font-weight: 700; font-family: 'Inter', sans-serif; background: var(--bg-sidebar); border: 1px solid ${valChanged ? 'var(--accent-primary)' : 'var(--border-color)'}; color: var(--text-main); border-radius: 6px;"
                >
              </div>
              <div class="grid-diff-badge" data-tx-id="${escapeHtml(tx.id)}" style="font-size: 10px; color: var(--accent-secondary); margin-top: 2px; ${valChanged ? '' : 'display: none;'}">
                era ${this._formatBRL(origAbs)}
              </div>
            </td>
            <td style="text-align: right; white-space: nowrap;">
              ${canEdit ? (
                isConfirmed && !isUnlocked
                  ? `<button type="button" class="btn btn-secondary grid-unlock-btn" data-tx-id="${escapeHtml(tx.id)}" style="padding: 4px 10px; font-size: 11px;">🔓 Destravar</button>`
                  : `<button type="button" class="btn btn-secondary grid-replicate-btn" data-tx-id="${escapeHtml(tx.id)}" title="Copiar este valor para todos os meses previstos abaixo" style="padding: 4px 10px; font-size: 11px;">↓ Replicar adiante</button>`
              ) : '<span style="font-size:11px; color:var(--text-muted);">Leitura</span>'}
            </td>
          </tr>
        `;
      });

      pendingNewMonths.forEach((nm) => {
        rowsHtml += `
          <tr data-new-id="${escapeHtml(nm.tempId)}" style="background: rgba(16, 185, 129, 0.08);">
            <td class="grid-new-month-label" style="font-weight: 600; white-space: nowrap;">
              ${escapeHtml(this._formatMonthLabel(nm.date))}
              <span class="badge badge-confirmed" style="margin-left: 6px; font-size: 9px;">Novo</span>
            </td>
            <td>
              <input
                type="date"
                class="grid-new-date-input"
                data-new-id="${escapeHtml(nm.tempId)}"
                value="${escapeHtml(nm.date)}"
                style="padding: 6px 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--color-income); color: var(--text-main); border-radius: 6px; font-family: inherit;"
              >
            </td>
            <td><span class="badge badge-planned">Novo Previsto</span></td>
            <td>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span style="font-size: 12px; color: var(--text-muted);">R$</span>
                <input
                  type="number"
                  class="grid-new-amount-input"
                  data-new-id="${escapeHtml(nm.tempId)}"
                  min="0.01"
                  step="0.01"
                  value="${escapeHtml(nm.amountStr)}"
                  style="width: 130px; padding: 6px 10px; font-size: 13px; font-weight: 700; font-family: 'Inter', sans-serif; background: var(--bg-sidebar); border: 1px solid var(--color-income); color: var(--text-main); border-radius: 6px;"
                >
              </div>
            </td>
            <td style="text-align: right;">
              <button type="button" class="btn btn-secondary grid-remove-new-btn" data-new-id="${escapeHtml(nm.tempId)}" style="padding: 4px 10px; font-size: 11px; color: var(--color-expense); border-color: var(--color-expense);">Remover</button>
            </td>
          </tr>
        `;
      });
    }

    const deltaSign = deltaVal > 0 ? '+' : '';
    const deltaColor = deltaVal >= 0 ? 'var(--color-income)' : 'var(--color-expense)';

    return `
      <!-- Series Picker & Controls -->
      <div class="section-card" style="display: flex; flex-direction: column; gap: 14px;">
        <div class="recurring-picker-grid">
          <div class="form-row" style="margin: 0;">
            <label for="recurring-series-search" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Filtrar Série</label>
            <input type="text" id="recurring-series-search" value="${escapeHtml(rs.searchSeries || '')}" placeholder="Ex: Nubank, Santander, Aluguel..." autocomplete="off" style="padding: 8px 10px; font-size: 12px;">
          </div>

          <div class="form-row" style="margin: 0;">
            <label for="recurring-series-select" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Série / Cartão Selecionado</label>
            <select id="recurring-series-select" style="padding: 8px 10px; font-size: 13px; font-weight: 600;">
              ${this._renderSeriesOptions(filteredSeries, activeSeries.key)}
            </select>
          </div>

          <div style="display: flex; align-items: center; gap: 10px; padding-bottom: 6px;">
            <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary); cursor: pointer; user-select: none;">
              <input type="checkbox" id="recurring-show-confirmed" ${rs.showConfirmed ? 'checked' : ''} style="width: 14px; height: 14px; accent-color: var(--accent-primary);">
              Mostrar realizados ${hiddenConfirmedCount > 0 ? `(${hiddenConfirmedCount})` : ''}
            </label>
          </div>
        </div>

        <!-- Selected Series Metadata Pill Bar -->
        <div style="display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 10px 14px; border-radius: 8px; background: var(--bg-sidebar); border: 1px solid var(--border-color); font-size: 12px;">
          <span><strong>${escapeHtml(activeSeries.description)}</strong></span>
          <span class="account-tag">${escapeHtml(activeSeries.categoryName)}</span>
          <span class="account-tag">${escapeHtml(activeSeries.accountName)}</span>
          <span class="badge" style="background: rgba(110, 68, 255, 0.15); color: var(--accent-secondary);">${escapeHtml(activeSeries.member)}</span>
          <span style="color: var(--text-muted);">Dia típico: <strong>${String(activeSeries.typicalDay).padStart(2, '0')}</strong></span>
          <span style="color: var(--text-muted);">Tipo: <strong style="color: ${activeSeries.type === 'income' ? 'var(--color-income)' : 'var(--color-expense)'};">${activeSeries.type === 'income' ? 'Receita' : 'Despesa'}</strong></span>
          ${canEdit ? `
            <button type="button" id="recurring-jump-installment-btn" class="btn btn-secondary" style="margin-left: auto; padding: 5px 12px; font-size: 11px;">
              💳 Lançar Parcelamento neste Cartão/Série
            </button>
          ` : ''}
        </div>
      </div>

      <!-- Editable Monthly Grid -->
      <div class="table-card" style="display: flex; flex-direction: column; gap: 16px;">
        <div class="data-table-wrapper">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width: 140px;">Competência</th>
                <th style="width: 170px;">Vencimento</th>
                <th style="width: 170px;">Status</th>
                <th style="width: 190px;">Valor (R$)</th>
                <th style="text-align: right;">Ações Rápidas</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>

        <!-- Grid Footer Toolbar -->
        ${canEdit ? `
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; padding-top: 12px; border-top: 1px solid var(--border-color);">
            <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
              <button type="button" id="grid-add-next-month-btn" class="btn btn-secondary" style="padding: 8px 14px; font-size: 12px;">
                + Adicionar Próximo Mês
              </button>
              <button type="button" id="grid-discard-edits-btn" class="btn btn-secondary" style="padding: 8px 12px; font-size: 12px; color: var(--text-muted); ${modifiedCount > 0 ? '' : 'display: none;'}">
                Descartar alterações
              </button>
            </div>

            <div style="display: flex; align-items: center; gap: 16px; flex-wrap: wrap;">
              <div id="grid-summary-text" style="font-size: 12px; color: var(--text-secondary);">
                ${modifiedCount > 0
                  ? `<strong>${modifiedCount}</strong> mês(es) pendente(s) • Impacto no caixa: <strong style="color: ${deltaColor};">${deltaSign}${this._formatBRL(deltaVal)}</strong>`
                  : 'Nenhuma alteração pendente'}
              </div>
              <button type="button" id="grid-save-batch-btn" class="btn btn-primary" ${modifiedCount === 0 ? 'disabled' : ''} style="padding: 10px 20px; font-size: 13px; font-weight: 600;">
                Salvar Todas as Alterações ${modifiedCount > 0 ? `(${modifiedCount})` : ''}
              </button>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  static _buildInstallmentPreviewMarkup(app, form, seriesList) {
    const isExisting = form.targetMode === 'existing' && seriesList.length > 0;
    const amountNum = Number(form.amount);

    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      return {
        canSubmit: false,
        html: `
          <div style="padding: 20px; text-align: center; color: var(--text-muted); font-size: 12px; border: 1px dashed var(--border-color); border-radius: 8px;">
            Preencha o valor e o número de parcelas acima para ver a pré-visualização mês a mês (antes → depois).
          </div>
        `
      };
    }

    let previewData;
    try {
      previewData = app.previewInstallmentPlan({
        seriesKey: isExisting ? form.seriesKey : null,
        description: form.description,
        account_id: form.account_id,
        category_id: form.category_id,
        member: form.member,
        type: form.type,
        inputMode: form.inputMode,
        amount: amountNum,
        installments: form.installments,
        startMonth: form.startMonth,
        dueDay: form.dueDay,
        allowConfirmed: form.allowConfirmed
      });
    } catch (err) {
      return {
        canSubmit: false,
        html: `
          <div style="padding: 12px 14px; border-radius: 8px; background: var(--color-expense-bg); color: var(--color-expense); font-size: 12px;">
            ⚠️ ${escapeHtml(err.message)}
          </div>
        `
      };
    }

    const confirmedStepsCount = previewData.steps.filter(s => s.isConfirmed).length;

    const stepsRows = previewData.steps.map(step => {
      const curAbs = Math.abs(step.currentAmount);
      const newAbs = Math.abs(step.newAmount);
      let actionBadge = '';
      if (step.action === 'sum') {
        actionBadge = step.isConfirmed
          ? `<span class="badge badge-planned" style="background: hsla(38, 100%, 50%, 0.15); color: #f59e0b;">🔓 Somar em mês realizado</span>`
          : `<span class="badge badge-planned" style="background: rgba(110,68,255,0.15); color: var(--accent-secondary);">+ Somar na fatura</span>`;
      } else if (step.action === 'create') {
        actionBadge = `<span class="badge badge-confirmed">+ Criar fatura prevista</span>`;
      } else {
        actionBadge = `<span class="badge" style="background: var(--color-expense-bg); color: var(--color-expense);">🔒 Mês Realizado (travado)</span>`;
      }

      return `
        <tr style="${step.action === 'locked_confirmed' ? 'background: rgba(239, 68, 68, 0.08);' : (step.isConfirmed ? 'background: hsla(38, 100%, 50%, 0.06);' : '')}">
          <td style="font-weight: 600;">${step.installmentNum}/${step.totalInstallments}</td>
          <td>${escapeHtml(this._formatMonthLabel(step.date))}</td>
          <td style="font-family: monospace; font-size: 12px;">${escapeHtml(step.date.split('-').reverse().join('/'))}</td>
          <td style="color: var(--text-muted);">${step.existingTxId ? this._formatBRL(curAbs) : '—'}</td>
          <td style="color: var(--accent-secondary); font-weight: 600;">+${this._formatBRL(step.parcelAmount)}</td>
          <td style="font-weight: 700;">${step.action === 'locked_confirmed' ? this._formatBRL(curAbs) : this._formatBRL(newAbs)}</td>
          <td style="text-align: right;">${actionBadge}</td>
        </tr>
      `;
    }).join('');

    const html = `
      <div style="display: flex; flex-direction: column; gap: 12px;">
        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 10px 14px; border-radius: 8px; background: var(--bg-sidebar); border: 1px solid var(--border-color); font-size: 12px;">
          <span>
            Destino: <strong>${escapeHtml(previewData.targetMeta.description)}</strong> (${escapeHtml(previewData.targetMeta.member)})
          </span>
          <span>
            <strong>${previewData.sumCount}</strong> fatura(s) somada(s) • <strong>${previewData.createCount}</strong> nova(s) criada(s)
            ${previewData.lockedCount > 0 ? `• <strong style="color: var(--color-expense);">${previewData.lockedCount} travada(s)</strong>` : ''}
          </span>
          <span>Total adicionado: <strong style="color: var(--accent-secondary);">${this._formatBRL(previewData.totalAdded)}</strong></span>
        </div>

        ${confirmedStepsCount > 0 ? `
          <div style="padding: 10px 14px; border-radius: 8px; background: hsla(38, 100%, 50%, 0.1); border: 1px solid hsla(38, 100%, 50%, 0.3); color: #f59e0b; font-size: 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
            <span>⚠️ ${confirmedStepsCount} parcela(s) caem em mês já <strong>Realizado</strong>. Ajuste o mês inicial ou destrave abaixo.</span>
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-weight: 600;">
              <input type="checkbox" id="inst-allow-confirmed" ${form.allowConfirmed ? 'checked' : ''}>
              Destravar e somar mesmo em meses realizados
            </label>
          </div>
        ` : ''}

        <div class="data-table-wrapper" style="max-height: 360px; overflow-y: auto;">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width: 80px;">Parcela</th>
                <th style="width: 110px;">Mês</th>
                <th style="width: 110px;">Vencimento</th>
                <th style="width: 130px;">Fatura Atual</th>
                <th style="width: 120px;">+ Parcela</th>
                <th style="width: 130px;">Nova Fatura</th>
                <th style="text-align: right;">Ação</th>
              </tr>
            </thead>
            <tbody>
              ${stepsRows}
            </tbody>
          </table>
        </div>
      </div>
    `;

    return {
      canSubmit: previewData.lockedCount === 0 || Boolean(form.allowConfirmed),
      html
    };
  }

  static renderInstallmentMode(app, rs, seriesList, canEdit) {
    const form = rs.installmentForm;
    const activeAccounts = (app.accounts || []).filter(a => a.is_active);
    const activeCategories = (app.categories || []).filter(c => c.is_active && c.type === form.type);

    if (!form.account_id && activeAccounts.length > 0) {
      form.account_id = activeAccounts[0].id;
    }
    if ((!form.category_id || !activeCategories.some(c => c.id === form.category_id)) && activeCategories.length > 0) {
      const cardCat = activeCategories.find(c => normalizeName(c.name).includes('cartao'));
      form.category_id = cardCat ? cardCat.id : activeCategories[0].id;
    }

    const isExisting = form.targetMode === 'existing' && seriesList.length > 0;
    const preview = this._buildInstallmentPreviewMarkup(app, form, seriesList);
    const canSubmitInstallment = canEdit && preview.canSubmit;
    const memberOptions = app.getMemberOptions();
    const missingSetupBanner = (!isExisting && (activeAccounts.length === 0 || activeCategories.length === 0))
      ? `<div style="padding: 10px 14px; border-radius: 8px; background: var(--color-warning-bg); border: 1px solid var(--color-warning); color: var(--color-warning); font-size: 12px;">
           ⚠️ Antes de criar uma nova série parcelada, cadastre ao menos uma conta e uma categoria em <a href="#accounts" style="color: var(--accent-secondary); text-decoration: underline; font-weight: 600;">Contas & Categorias</a>.
         </div>`
      : '';

    return `
      <div class="section-card" style="display: flex; flex-direction: column; gap: 18px;">
        <form id="installment-plan-form" style="display: flex; flex-direction: column; gap: 16px;">
          <!-- Target mode toggle -->
          <div style="display: flex; gap: 12px; flex-wrap: wrap; align-items: center;">
            <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
              <input type="radio" name="inst-target-mode" value="existing" ${isExisting ? 'checked' : ''} ${seriesList.length === 0 ? 'disabled' : ''}>
              Somar em um cartão / série existente
            </label>
            <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer;">
              <input type="radio" name="inst-target-mode" value="new" ${!isExisting ? 'checked' : ''}>
              Criar nova série / lançamento parcelado
            </label>
          </div>

          ${isExisting ? `
            <div class="form-row" style="margin: 0;">
              <label for="inst-series-select">Cartão / Série de Destino*</label>
              <select id="inst-series-select" style="padding: 10px; font-size: 13px; font-weight: 600;">
                ${this._renderSeriesOptions(seriesList, form.seriesKey)}
              </select>
            </div>
          ` : `
            ${missingSetupBanner}
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px;">
              <div class="form-row" style="margin: 0;">
                <label for="inst-new-desc">Descrição (ex: Nubank, Seguro)*</label>
                <input type="text" id="inst-new-desc" value="${escapeHtml(form.description)}" placeholder="Nome da fatura ou despesa" required autocomplete="off">
              </div>
              <div class="form-row" style="margin: 0;">
                <label for="inst-new-type">Tipo*</label>
                <select id="inst-new-type">
                  <option value="expense" ${form.type === 'expense' ? 'selected' : ''}>Despesa (Saída)</option>
                  <option value="income" ${form.type === 'income' ? 'selected' : ''}>Receita (Entrada)</option>
                </select>
              </div>
              <div class="form-row" style="margin: 0;">
                <label for="inst-new-account">Conta*</label>
                <select id="inst-new-account" required>
                  ${activeAccounts.length === 0
                    ? `<option value="">-- Nenhuma conta cadastrada --</option>`
                    : activeAccounts.map(a => `<option value="${escapeHtml(a.id)}" ${a.id === form.account_id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-row" style="margin: 0;">
                <label for="inst-new-category">Categoria*</label>
                <select id="inst-new-category" required>
                  ${activeCategories.length === 0
                    ? `<option value="">-- Nenhuma categoria cadastrada --</option>`
                    : activeCategories.map(c => `<option value="${escapeHtml(c.id)}" ${c.id === form.category_id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-row" style="margin: 0;">
                <label for="inst-new-member">Responsável*</label>
                <select id="inst-new-member">
                  ${memberOptions.map(m => `<option value="${escapeHtml(m)}" ${form.member === m ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
                </select>
              </div>
            </div>
          `}

          <!-- Installment parameters -->
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px;">
            <div class="form-row" style="margin: 0;">
              <label for="inst-input-mode">Informar Valor por*</label>
              <select id="inst-input-mode">
                <option value="installment" ${form.inputMode === 'installment' ? 'selected' : ''}>Valor de cada parcela</option>
                <option value="total" ${form.inputMode === 'total' ? 'selected' : ''}>Valor total da compra</option>
              </select>
            </div>
            <div class="form-row" style="margin: 0;">
              <label id="inst-amount-label" for="inst-amount">${form.inputMode === 'total' ? 'Valor Total (R$)*' : 'Valor da Parcela (R$)*'}</label>
              <input type="number" id="inst-amount" min="0.01" step="0.01" value="${escapeHtml(form.amount)}" placeholder="0,00" required autocomplete="off">
            </div>
            <div class="form-row" style="margin: 0;">
              <label for="inst-count">Parcelas (1x a 60x)*</label>
              <input type="number" id="inst-count" min="1" max="60" step="1" value="${escapeHtml(form.installments)}" required>
            </div>
            <div class="form-row" style="margin: 0;">
              <label for="inst-start-month">Mês da 1ª Parcela*</label>
              <input type="month" id="inst-start-month" value="${escapeHtml(form.startMonth)}" required>
            </div>
            <div class="form-row" style="margin: 0;">
              <label for="inst-due-day">Dia de Vencimento (se criar mês)*</label>
              <input type="number" id="inst-due-day" min="1" max="31" step="1" value="${escapeHtml(form.dueDay)}" required>
            </div>
          </div>

          <!-- Live Preview (updated in-place on input without tearing down form) -->
          <div>
            <h4 style="font-size: 12px; text-transform: uppercase; color: var(--text-secondary); margin-bottom: 10px;">
              Pré-visualização Mês a Mês
            </h4>
            <div id="inst-preview-container">
              ${preview.html}
            </div>
          </div>

          ${canEdit ? `
            <div style="display: flex; justify-content: flex-end; gap: 10px; padding-top: 8px; border-top: 1px solid var(--border-color);">
              <button type="submit" id="inst-submit-btn" class="btn btn-primary" ${!canSubmitInstallment ? 'disabled' : ''} style="padding: 10px 22px; font-size: 13px; font-weight: 600;">
                Aplicar Parcelamento (${escapeHtml(form.installments)}x)
              </button>
            </div>
          ` : ''}
        </form>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const seriesList = app.getRecurringSeries();
    const rs = this._ensureState(state, seriesList);

    document.querySelectorAll('.recurring-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        rs.activeMode = btn.getAttribute('data-mode');
        appInstance.renderActivePage();
      });
    });

    if (rs.activeMode === 'grid') {
      this._initGridEvents(app, state, rs, seriesList, appInstance);
    } else {
      this._initInstallmentEvents(app, state, rs, seriesList, appInstance);
    }
  }

  static _initGridEvents(app, state, rs, seriesList, appInstance) {
    const filteredSeries = this._filterSeries(seriesList, rs.searchSeries);
    const activeSeries =
      filteredSeries.find(s => s.key === rs.selectedSeriesKey) ||
      seriesList.find(s => s.key === rs.selectedSeriesKey) ||
      seriesList[0];

    const searchInput = document.getElementById('recurring-series-search');
    if (searchInput) {
      if (state._recSearchFocus) {
        searchInput.focus();
        try {
          searchInput.setSelectionRange(state._recSearchFocus.start, state._recSearchFocus.end);
        } catch (_) {}
        state._recSearchFocus = null;
      }
      searchInput.addEventListener('input', () => {
        rs.searchSeries = searchInput.value;
        state._recSearchFocus = {
          start: searchInput.selectionStart,
          end: searchInput.selectionEnd
        };
        appInstance.renderActivePage();
      });
    }

    const seriesSelect = document.getElementById('recurring-series-select');
    if (seriesSelect) {
      seriesSelect.addEventListener('change', () => {
        const hasPending = Object.keys(rs.pendingEdits || {}).length > 0 || (rs.pendingNewMonths || []).length > 0;
        if (hasPending && !confirm('Existem alterações não salvas nesta série. Deseja descartá-las e trocar de série?')) {
          seriesSelect.value = rs.selectedSeriesKey;
          return;
        }
        rs.selectedSeriesKey = seriesSelect.value;
        rs.pendingEdits = {};
        rs.pendingNewMonths = [];
        rs.unlockedTxIds = [];
        appInstance.renderActivePage();
      });
    }

    const showConfirmedToggle = document.getElementById('recurring-show-confirmed');
    if (showConfirmedToggle) {
      showConfirmedToggle.addEventListener('change', () => {
        rs.showConfirmed = showConfirmedToggle.checked;
        appInstance.renderActivePage();
      });
    }

    const jumpInstBtn = document.getElementById('recurring-jump-installment-btn');
    if (jumpInstBtn && activeSeries) {
      jumpInstBtn.addEventListener('click', () => {
        rs.activeMode = 'installment';
        rs.installmentForm.targetMode = 'existing';
        rs.installmentForm.seriesKey = activeSeries.key;
        rs.installmentForm.dueDay = activeSeries.typicalDay;
        rs.installmentForm.allowConfirmed = false;
        appInstance.renderActivePage();
      });
    }

    // Lightweight in-place DOM sync helper (avoids replacing innerHTML while typing/clicking Save)
    const updateGridSummaryDOM = () => {
      if (!activeSeries) return;
      const { modifiedCount, deltaVal } = this._computeGridSummary(activeSeries, rs);
      const summaryEl = document.getElementById('grid-summary-text');
      const saveBtn = document.getElementById('grid-save-batch-btn');
      const discardBtn = document.getElementById('grid-discard-edits-btn');

      if (summaryEl) {
        if (modifiedCount > 0) {
          const deltaSign = deltaVal > 0 ? '+' : '';
          const deltaColor = deltaVal >= 0 ? 'var(--color-income)' : 'var(--color-expense)';
          summaryEl.innerHTML = `<strong>${modifiedCount}</strong> mês(es) pendente(s) • Impacto no caixa: <strong style="color: ${deltaColor};">${deltaSign}${this._formatBRL(deltaVal)}</strong>`;
        } else {
          summaryEl.textContent = 'Nenhuma alteração pendente';
        }
      }
      if (saveBtn) {
        saveBtn.disabled = modifiedCount === 0;
        saveBtn.textContent = `Salvar Todas as Alterações ${modifiedCount > 0 ? `(${modifiedCount})` : ''}`;
      }
      if (discardBtn) {
        discardBtn.style.display = modifiedCount > 0 ? '' : 'none';
      }
    };

    const syncRowEditState = (txId, amountInputEl, dateInputEl) => {
      if (!activeSeries) return;
      const origTx = activeSeries.transactions.find(t => t.id === txId);
      if (!origTx) return;

      const origAbs = Math.abs(origTx.amount);
      const amountStr = amountInputEl ? amountInputEl.value : origAbs.toFixed(2);
      const dateVal = dateInputEl ? dateInputEl.value : origTx.date;

      const parsedNew = Number(amountStr);
      const valChanged = Number.isFinite(parsedNew) && FinancialEngine.toCents(parsedNew) !== FinancialEngine.toCents(origAbs);
      const dateChanged = dateVal !== origTx.date;

      // Cleanly remove pendingEdits entry if reverted back to original values
      if (valChanged || dateChanged) {
        rs.pendingEdits[txId] = { amountStr, date: dateVal };
      } else {
        delete rs.pendingEdits[txId];
      }

      const rowEl = amountInputEl ? amountInputEl.closest('tr') : (dateInputEl ? dateInputEl.closest('tr') : null);
      if (rowEl) {
        rowEl.style.background = (valChanged || dateChanged) ? 'rgba(110, 68, 255, 0.08)' : '';
        const monthCell = rowEl.querySelector('.grid-month-label');
        if (monthCell && dateVal) monthCell.textContent = this._formatMonthLabel(dateVal);
        const diffBadge = rowEl.querySelector('.grid-diff-badge');
        if (diffBadge) diffBadge.style.display = valChanged ? '' : 'none';
      }
      if (amountInputEl) {
        amountInputEl.style.borderColor = valChanged ? 'var(--accent-primary)' : 'var(--border-color)';
      }
      if (dateInputEl) {
        dateInputEl.style.borderColor = dateChanged ? 'var(--accent-primary)' : 'var(--border-color)';
      }

      updateGridSummaryDOM();
    };

    document.querySelectorAll('.grid-amount-input').forEach(inp => {
      const txId = inp.getAttribute('data-tx-id');
      const row = inp.closest('tr');
      const dateInp = row ? row.querySelector('.grid-date-input') : null;
      inp.addEventListener('input', () => syncRowEditState(txId, inp, dateInp));
    });

    document.querySelectorAll('.grid-date-input').forEach(inp => {
      const txId = inp.getAttribute('data-tx-id');
      const row = inp.closest('tr');
      const amtInp = row ? row.querySelector('.grid-amount-input') : null;
      inp.addEventListener('change', () => syncRowEditState(txId, amtInp, inp));
    });

    document.querySelectorAll('.grid-unlock-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const txId = btn.getAttribute('data-tx-id');
        if (confirm('Esta fatura já está marcada como Realizada. Deseja destravá-la para edição?')) {
          if (!rs.unlockedTxIds.includes(txId)) {
            rs.unlockedTxIds.push(txId);
          }
          appInstance.renderActivePage();
        }
      });
    });

    document.querySelectorAll('.grid-replicate-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!activeSeries) return;
        const sourceId = btn.getAttribute('data-tx-id');
        const sourceInput = Array.from(document.querySelectorAll('.grid-amount-input'))
          .find(el => el.getAttribute('data-tx-id') === sourceId);
        const valStr = sourceInput ? sourceInput.value : '';
        const parsed = Number(valStr);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          alert('Informe um valor positivo antes de replicar.');
          return;
        }

        const sourceIdx = activeSeries.transactions.findIndex(t => t.id === sourceId);
        if (sourceIdx === -1) return;

        for (let i = sourceIdx; i < activeSeries.transactions.length; i++) {
          const t = activeSeries.transactions[i];
          if (t.status === 'planned' || rs.unlockedTxIds.includes(t.id)) {
            const origAbs = Math.abs(t.amount);
            const nextStr = parsed.toFixed(2);
            const existingDate = rs.pendingEdits[t.id] ? rs.pendingEdits[t.id].date : t.date;
            if (FinancialEngine.toCents(parsed) !== FinancialEngine.toCents(origAbs) || existingDate !== t.date) {
              rs.pendingEdits[t.id] = { amountStr: nextStr, date: existingDate };
            } else {
              delete rs.pendingEdits[t.id];
            }
          }
        }
        rs.pendingNewMonths.forEach(nm => {
          nm.amountStr = parsed.toFixed(2);
        });
        appInstance.renderActivePage();
      });
    });

    const addNextMonthBtn = document.getElementById('grid-add-next-month-btn');
    if (addNextMonthBtn && activeSeries) {
      addNextMonthBtn.addEventListener('click', () => {
        const allDates = [
          ...activeSeries.transactions.map(t => t.date),
          ...rs.pendingNewMonths.map(nm => nm.date)
        ].filter(Boolean).sort();
        const lastDate = allDates[allDates.length - 1] || FinancialEngine.formatDate(new Date());
        const nextMonthObj = LumenApp.addMonthsToKey(lastDate.substring(0, 7), 1);
        const nextDate = LumenApp.buildClampedDate(nextMonthObj.year, nextMonthObj.month, activeSeries.typicalDay);

        const lastKnownAmount = rs.pendingNewMonths.length > 0
          ? rs.pendingNewMonths[rs.pendingNewMonths.length - 1].amountStr
          : activeSeries.lastAmount.toFixed(2);

        rs.pendingNewMonths.push({
          tempId: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: nextDate,
          amountStr: lastKnownAmount
        });
        appInstance.renderActivePage();
      });
    }

    document.querySelectorAll('.grid-new-amount-input').forEach(inp => {
      inp.addEventListener('input', () => {
        const id = inp.getAttribute('data-new-id');
        const target = rs.pendingNewMonths.find(nm => nm.tempId === id);
        if (target) {
          target.amountStr = inp.value;
          updateGridSummaryDOM();
        }
      });
    });

    document.querySelectorAll('.grid-new-date-input').forEach(inp => {
      inp.addEventListener('change', () => {
        const id = inp.getAttribute('data-new-id');
        const target = rs.pendingNewMonths.find(nm => nm.tempId === id);
        if (target) {
          target.date = inp.value;
          const row = inp.closest('tr');
          const labelCell = row ? row.querySelector('.grid-new-month-label') : null;
          if (labelCell && inp.value) {
            labelCell.innerHTML = `${escapeHtml(this._formatMonthLabel(inp.value))} <span class="badge badge-confirmed" style="margin-left: 6px; font-size: 9px;">Novo</span>`;
          }
          updateGridSummaryDOM();
        }
      });
    });

    document.querySelectorAll('.grid-remove-new-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-new-id');
        rs.pendingNewMonths = rs.pendingNewMonths.filter(nm => nm.tempId !== id);
        appInstance.renderActivePage();
      });
    });

    const discardBtn = document.getElementById('grid-discard-edits-btn');
    if (discardBtn) {
      discardBtn.addEventListener('click', () => {
        rs.pendingEdits = {};
        rs.pendingNewMonths = [];
        rs.unlockedTxIds = [];
        appInstance.renderActivePage();
      });
    }

    const saveBatchBtn = document.getElementById('grid-save-batch-btn');
    if (saveBatchBtn && activeSeries) {
      let savingBatch = false;
      saveBatchBtn.addEventListener('click', async () => {
        if (savingBatch || saveBatchBtn.disabled) return;

        // Flush every DOM input into state before persisting
        document.querySelectorAll('tr[data-tx-id]').forEach(row => {
          const txId = row.getAttribute('data-tx-id');
          const amtInp = row.querySelector('.grid-amount-input');
          const dateInp = row.querySelector('.grid-date-input');
          if (amtInp && !amtInp.disabled) {
            syncRowEditState(txId, amtInp, dateInp);
          }
        });
        document.querySelectorAll('tr[data-new-id]').forEach(row => {
          const id = row.getAttribute('data-new-id');
          const target = rs.pendingNewMonths.find(nm => nm.tempId === id);
          if (target) {
            const amtInp = row.querySelector('.grid-new-amount-input');
            const dateInp = row.querySelector('.grid-new-date-input');
            if (amtInp) target.amountStr = amtInp.value;
            if (dateInp) target.date = dateInp.value;
          }
        });

        const sign = activeSeries.type === 'income' ? 1 : -1;
        const unlockedSet = new Set(rs.unlockedTxIds || []);
        const updates = [];

        for (const [txId, edit] of Object.entries(rs.pendingEdits || {})) {
          const origTx = activeSeries.transactions.find(t => t.id === txId);
          if (!origTx) continue;
          const origAbs = Math.abs(origTx.amount);
          const nextAbs = edit.amountStr !== undefined ? Number(edit.amountStr) : origAbs;
          const nextDate = edit.date !== undefined ? edit.date : origTx.date;

          if (!Number.isFinite(nextAbs) || nextAbs <= 0) {
            alert(`Valor inválido para ${origTx.date}. Informe um número positivo.`);
            return;
          }

          const valChanged = FinancialEngine.toCents(nextAbs) !== FinancialEngine.toCents(origAbs);
          const dateChanged = nextDate !== origTx.date;
          if (valChanged || dateChanged) {
            updates.push({
              txId,
              amount: sign * Math.round(Math.abs(nextAbs) * 100) / 100,
              date: nextDate,
              allowConfirmed: unlockedSet.has(txId)
            });
          }
        }

        const todayStr = FinancialEngine.formatDate(new Date());
        const creations = [];
        for (const nm of (rs.pendingNewMonths || [])) {
          const val = Number(nm.amountStr);
          if (!Number.isFinite(val) || val <= 0) {
            alert(`Valor inválido para o novo mês ${nm.date}.`);
            return;
          }
          creations.push({
            account_id: activeSeries.account_id,
            category_id: activeSeries.category_id,
            description: activeSeries.description,
            amount: sign * Math.round(Math.abs(val) * 100) / 100,
            date: nm.date,
            status: nm.date <= todayStr ? 'confirmed' : 'planned',
            member: activeSeries.member
          });
        }

        if (updates.length === 0 && creations.length === 0) return;

        savingBatch = true;
        const origText = saveBatchBtn.textContent;
        saveBatchBtn.disabled = true;
        saveBatchBtn.textContent = 'Salvando lote...';

        try {
          const res = await app.applyRecurringBatchUpdates(updates, creations);
          rs.pendingEdits = {};
          rs.pendingNewMonths = [];
          rs.unlockedTxIds = [];
          alert(`Lote salvo com sucesso! ${res.updatedCount} fatura(s) atualizada(s) e ${res.createdCount} novo(s) mês(es) criado(s).`);
          appInstance.updateTasksBadge();
          appInstance.renderActivePage();
        } catch (err) {
          alert('Erro ao salvar lote: ' + err.message);
          savingBatch = false;
          saveBatchBtn.disabled = false;
          saveBatchBtn.textContent = origText;
        }
      });
    }
  }

  static _initInstallmentEvents(app, state, rs, seriesList, appInstance) {
    const form = rs.installmentForm;
    const planFormEl = document.getElementById('installment-plan-form');

    // In-place live preview refresher (never destroys inputs or submit button while typing!)
    const refreshInstallmentPreview = () => {
      const previewContainer = document.getElementById('inst-preview-container');
      const submitBtn = document.getElementById('inst-submit-btn');
      const amountLabel = document.getElementById('inst-amount-label');

      if (amountLabel) {
        amountLabel.textContent = form.inputMode === 'total' ? 'Valor Total (R$)*' : 'Valor da Parcela (R$)*';
      }

      const preview = this._buildInstallmentPreviewMarkup(app, form, seriesList);
      if (previewContainer) {
        previewContainer.innerHTML = preview.html;
        const allowCb = previewContainer.querySelector('#inst-allow-confirmed');
        if (allowCb) {
          allowCb.addEventListener('change', () => {
            form.allowConfirmed = allowCb.checked;
            refreshInstallmentPreview();
          });
        }
      }
      if (submitBtn) {
        submitBtn.disabled = !(app.canEdit() && preview.canSubmit);
        submitBtn.textContent = `Aplicar Parcelamento (${form.installments}x)`;
      }
    };

    // Structural toggles that change form inputs still re-render the form
    document.querySelectorAll('input[name="inst-target-mode"]').forEach(radio => {
      radio.addEventListener('change', () => {
        form.targetMode = radio.value;
        appInstance.renderActivePage();
      });
    });

    const newTypeEl = document.getElementById('inst-new-type');
    if (newTypeEl) {
      newTypeEl.addEventListener('change', () => {
        form.type = newTypeEl.value;
        appInstance.renderActivePage();
      });
    }

    const seriesSelect = document.getElementById('inst-series-select');
    if (seriesSelect) {
      seriesSelect.addEventListener('change', () => {
        form.seriesKey = seriesSelect.value;
        const selected = seriesList.find(s => s.key === form.seriesKey);
        if (selected) {
          form.dueDay = selected.typicalDay;
          const dueDayInput = document.getElementById('inst-due-day');
          if (dueDayInput) dueDayInput.value = selected.typicalDay;
        }
        form.allowConfirmed = false;
        refreshInstallmentPreview();
      });
    }

    const bindLiveField = (id, key, eventName = 'input', transform = v => v) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(eventName, () => {
        form[key] = transform(el.value);
        refreshInstallmentPreview();
      });
    };

    bindLiveField('inst-new-desc', 'description', 'input');
    bindLiveField('inst-new-account', 'account_id', 'change');
    bindLiveField('inst-new-category', 'category_id', 'change');
    bindLiveField('inst-new-member', 'member', 'change');
    bindLiveField('inst-input-mode', 'inputMode', 'change');
    bindLiveField('inst-amount', 'amount', 'input');
    bindLiveField('inst-count', 'installments', 'input', v => parseInt(v, 10) || 1);
    bindLiveField('inst-start-month', 'startMonth', 'change');
    bindLiveField('inst-due-day', 'dueDay', 'input', v => parseInt(v, 10) || 1);

    // Bind initial #inst-allow-confirmed if rendered on first load
    const initialAllowCb = document.getElementById('inst-allow-confirmed');
    if (initialAllowCb) {
      initialAllowCb.addEventListener('change', () => {
        form.allowConfirmed = initialAllowCb.checked;
        refreshInstallmentPreview();
      });
    }

    if (planFormEl) {
      let submitting = false;
      planFormEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;

        const amountEl = document.getElementById('inst-amount');
        const countEl = document.getElementById('inst-count');
        const startEl = document.getElementById('inst-start-month');
        const dueEl = document.getElementById('inst-due-day');
        const descEl = document.getElementById('inst-new-desc');
        if (amountEl) form.amount = amountEl.value;
        if (countEl) form.installments = parseInt(countEl.value, 10) || 1;
        if (startEl) form.startMonth = startEl.value;
        if (dueEl) form.dueDay = parseInt(dueEl.value, 10) || 1;
        if (descEl) form.description = descEl.value;

        const isExisting = form.targetMode === 'existing' && seriesList.length > 0;
        const submitBtn = document.getElementById('inst-submit-btn');

        submitting = true;
        const origText = submitBtn ? submitBtn.textContent : '';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Aplicando parcelamento...';
        }

        try {
          const res = await app.applyInstallmentPlan({
            seriesKey: isExisting ? form.seriesKey : null,
            description: form.description,
            account_id: form.account_id,
            category_id: form.category_id,
            member: form.member,
            type: form.type,
            inputMode: form.inputMode,
            amount: Number(form.amount),
            installments: form.installments,
            startMonth: form.startMonth,
            dueDay: form.dueDay,
            allowConfirmed: form.allowConfirmed
          });

          // Reset all grid drafts & installment amount cleanly before jumping to Grid
          form.amount = '';
          form.allowConfirmed = false;
          rs.pendingEdits = {};
          rs.pendingNewMonths = [];
          rs.unlockedTxIds = [];
          rs.searchSeries = '';

          if (!isExisting) {
            const newSeriesKey = app.getRecurringSeriesKey({
              description: form.description,
              member: form.member,
              category_id: form.category_id,
              account_id: form.account_id,
              amount: form.type === 'income' ? 1 : -1
            });
            rs.selectedSeriesKey = newSeriesKey;
            form.targetMode = 'existing';
            form.seriesKey = newSeriesKey;
            form.description = '';
          } else {
            rs.selectedSeriesKey = form.seriesKey;
          }

          rs.activeMode = 'grid';
          alert(
            `Parcelamento aplicado com sucesso!\n` +
            `• ${res.updatedCount} fatura(s) existente(s) atualizada(s)\n` +
            `• ${res.createdCount} novo(s) mês(es) criado(s)\n` +
            `• Total somado: ${this._formatBRL(res.totalAdded)}`
          );
          appInstance.updateTasksBadge();
          appInstance.renderActivePage();
        } catch (err) {
          alert('Erro ao aplicar parcelamento: ' + err.message);
          submitting = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = origText;
          }
        }
      });
    }
  }
}
