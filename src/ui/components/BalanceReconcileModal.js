/**
 * BalanceReconcileModal.js
 *
 * Manual on-demand Bank Balance Reconciliation modal (daily grain).
 * Compares real bank balance against Lumen's confirmed balance up to the chosen date,
 * alerts on unconfirmed overdue planned transactions, and posts an isolated
 * 'Ajuste de Conciliação' transaction only when explicitly confirmed by the user.
 */
class BalanceReconcileModal {
  static open(app, appInstance, initialAccountId = null) {
    if (!app.canEdit()) {
      alert('Acesso restrito: seu perfil possui apenas permissão de leitura.');
      return;
    }

    const activeAccounts = (app.accounts || []).filter(a => a.is_active);
    if (activeAccounts.length === 0) {
      alert('Cadastre ao menos uma conta ativa antes de conciliar o saldo.');
      return;
    }

    const existing = document.getElementById('balance-reconcile-modal');
    if (existing) existing.remove();

    const selectedAccountId = initialAccountId && activeAccounts.some(a => a.id === initialAccountId)
      ? initialAccountId
      : activeAccounts[0].id;
    const todayStr = new Date().toLocaleDateString('en-CA');

    const modal = document.createElement('div');
    modal.id = 'balance-reconcile-modal';
    modal.className = 'modal-overlay active';

    const accountOptions = activeAccounts
      .map(a => `<option value="${escapeHtml(a.id)}" ${a.id === selectedAccountId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
      .join('');

    modal.innerHTML = `
      <div class="modal-card" style="max-width: 520px;">
        <div class="modal-header">
          <h3 style="display:flex; align-items:center; gap:8px;">
            <span>⚖️ Conciliar Saldo Bancário</span>
          </h3>
          <button type="button" class="close-modal-btn" id="close-balance-reconcile-btn">
            <svg viewBox="0 0 24 24" width="24" height="24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
          </button>
        </div>

        <form id="balance-reconcile-form" class="modal-form">
          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
            Informe o saldo real exibido no app do banco na data escolhida. O Lumen compara apenas com lançamentos <strong>Confirmados</strong> até essa data e cria um lançamento isolado de <strong>Ajuste de Conciliação</strong> (sem distorcer seus gráficos de gastos).
          </p>

          <div class="form-grid">
            <div class="form-row">
              <label for="reconcile-acc-select">Conta*</label>
              <select id="reconcile-acc-select" required>${accountOptions}</select>
            </div>
            <div class="form-row">
              <label for="reconcile-date-input">Data de Referência*</label>
              <input type="date" id="reconcile-date-input" value="${todayStr}" required>
            </div>
          </div>

          <div id="reconcile-snapshot-box" style="background: var(--bg-sidebar); border: 1px solid var(--border-color); border-radius: 8px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; font-size: 12px;">
            <!-- Dynamically updated -->
          </div>

          <div class="form-row">
            <label for="reconcile-real-balance">Saldo Real no Banco na Data (R$)*</label>
            <input type="number" id="reconcile-real-balance" step="0.01" placeholder="Ex: 4320.15 ou -150.00" required autocomplete="off">
          </div>

          <div class="form-row">
            <label for="reconcile-note">Observação (Opcional)</label>
            <input type="text" id="reconcile-note" placeholder="Ex: Conferência extrato Itaú" autocomplete="off">
          </div>

          <div id="reconcile-diff-preview" style="border-radius: 8px; padding: 12px 14px; font-size: 12px; display: none;">
            <!-- Live difference preview -->
          </div>

          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="cancel-balance-reconcile-btn">Cancelar</button>
            <button type="submit" class="btn btn-primary" id="submit-balance-reconcile-btn" disabled>Lançar Ajuste de Conciliação</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(modal);

    const accSelect = modal.querySelector('#reconcile-acc-select');
    const dateInput = modal.querySelector('#reconcile-date-input');
    const realInput = modal.querySelector('#reconcile-real-balance');
    const noteInput = modal.querySelector('#reconcile-note');
    const snapshotBox = modal.querySelector('#reconcile-snapshot-box');
    const diffPreview = modal.querySelector('#reconcile-diff-preview');
    const submitBtn = modal.querySelector('#submit-balance-reconcile-btn');
    const form = modal.querySelector('#balance-reconcile-form');

    const fmtBRL = (val) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

    let currentSnapshot = null;

    const refreshPreview = () => {
      const accId = accSelect.value;
      const targetDate = dateInput.value;

      try {
        currentSnapshot = app.getAccountReconciliationSnapshot(accId, targetDate);
      } catch (err) {
        snapshotBox.innerHTML = `<span style="color: var(--color-expense);">${escapeHtml(err.message)}</span>`;
        diffPreview.style.display = 'none';
        submitBtn.disabled = true;
        return;
      }

      const confirmedColor = currentSnapshot.confirmedBalance >= 0 ? 'var(--color-income)' : 'var(--color-expense)';
      let overdueWarningHtml = '';
      if (currentSnapshot.overduePlannedCount > 0) {
        const overdueFmt = fmtBRL(currentSnapshot.overduePlannedTotal);
        overdueWarningHtml = `
          <div style="margin-top: 4px; padding: 8px 10px; border-radius: 6px; background: hsla(38, 100%, 50%, 0.1); border: 1px solid hsla(38, 100%, 50%, 0.25); color: #f59e0b; font-size: 11px; line-height: 1.4;">
            ⚠️ Existem <strong>${currentSnapshot.overduePlannedCount}</strong> lançamento(s) <strong>Planejado(s)</strong> até esta data somando <strong>${overdueFmt}</strong>.
            <a href="#tasks" id="reconcile-goto-tasks-link" style="color: var(--accent-secondary); text-decoration: underline; margin-left: 4px;">Conferir em Tarefas</a>
          </div>
        `;
      }

      const displayDate = currentSnapshot.targetDate.split('-').reverse().join('/');
      snapshotBox.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span style="color: var(--text-secondary);">Saldo Confirmado no Lumen até ${escapeHtml(displayDate)}:</span>
          <strong style="font-size: 14px; color: ${confirmedColor};">${fmtBRL(currentSnapshot.confirmedBalance)}</strong>
        </div>
        ${overdueWarningHtml}
      `;

      const tasksLink = snapshotBox.querySelector('#reconcile-goto-tasks-link');
      if (tasksLink) {
        tasksLink.addEventListener('click', () => closeModal());
      }

      const rawVal = realInput.value.trim();
      if (rawVal === '') {
        diffPreview.style.display = 'none';
        submitBtn.disabled = true;
        return;
      }

      const realVal = Number(rawVal);
      if (!Number.isFinite(realVal)) {
        diffPreview.style.display = 'none';
        submitBtn.disabled = true;
        return;
      }

      const diffCents = FinancialEngine.toCents(realVal) - FinancialEngine.toCents(currentSnapshot.confirmedBalance);
      const diff = FinancialEngine.fromCents(diffCents);

      diffPreview.style.display = 'block';
      if (diffCents === 0) {
        diffPreview.style.background = 'var(--color-income-bg)';
        diffPreview.style.border = '1px solid hsla(142, 69%, 58%, 0.25)';
        diffPreview.style.color = 'var(--color-income)';
        diffPreview.innerHTML = `<strong>✅ Saldo 100% conciliado!</strong> Nenhuma diferença encontrada para esta data.`;
        submitBtn.disabled = true;
      } else {
        const isPositive = diff > 0;
        const sign = isPositive ? '+' : '-';
        diffPreview.style.background = isPositive ? 'var(--color-income-bg)' : 'var(--color-expense-bg)';
        diffPreview.style.border = `1px solid ${isPositive ? 'hsla(142, 69%, 58%, 0.25)' : 'hsla(350, 89%, 60%, 0.25)'}`;
        diffPreview.style.color = 'var(--text-main)';
        diffPreview.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
            <span>Diferença a ajustar:</span>
            <strong style="font-size: 15px; color: ${isPositive ? 'var(--color-income)' : 'var(--color-expense)'};">${sign}${fmtBRL(Math.abs(diff))}</strong>
          </div>
          <div style="font-size: 11px; color: var(--text-secondary);">
            Será criado 1 lançamento <strong>Confirmado</strong> em <strong>${escapeHtml(displayDate)}</strong> na categoria isolada <em>Ajuste de Conciliação</em> (${isPositive ? 'Receita' : 'Despesa'}).
          </div>
        `;
        submitBtn.disabled = false;
      }
    };

    const closeModal = () => {
      modal.classList.remove('active');
      setTimeout(() => modal.remove(), 150);
      if (appInstance && typeof appInstance.flushPendingSyncIfIdle === 'function') {
        appInstance.flushPendingSyncIfIdle();
      }
    };

    modal.querySelector('#close-balance-reconcile-btn').addEventListener('click', closeModal);
    modal.querySelector('#cancel-balance-reconcile-btn').addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    accSelect.addEventListener('change', refreshPreview);
    dateInput.addEventListener('change', refreshPreview);
    realInput.addEventListener('input', refreshPreview);

    let submitting = false;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (submitting || submitBtn.disabled) return;

      const accId = accSelect.value;
      const targetDate = dateInput.value;
      const realBalance = Number(realInput.value);
      const note = noteInput.value;

      submitting = true;
      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Conciliando...';

      try {
        const res = await app.reconcileAccountBalance({
          accountId: accId,
          targetDate,
          realBalance,
          note
        });
        closeModal();
        if (res.adjusted) {
          const sign = res.diff > 0 ? '+' : '-';
          alert(`Saldo conciliado! Lançamento "Ajuste de Conciliação" de ${sign}${fmtBRL(Math.abs(res.diff))} registrado com sucesso.`);
        } else {
          alert('Saldo já estava conciliado.');
        }
        if (appInstance) {
          appInstance.updateTasksBadge();
          appInstance.renderActivePage();
        }
      } catch (err) {
        alert('Erro ao conciliar saldo: ' + err.message);
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
      }
    });

    refreshPreview();
    setTimeout(() => realInput.focus(), 100);
  }
}
