class PanelPage {
  static render(app) {
    const today = new Date().toLocaleDateString('en-CA'); // Dynamic local date
    const activeTxs = app.getActiveTransactions();
    
    // 1. Calculate daily balances for 30-day projection
    const endDate = FinancialEngine.addDays(today, 30);
    const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, today, endDate);
    
    // 2. Compute KPIs (filtering inactive accounts)
    const kpis = FinancialEngine.calculateKPIs(dailyBalances, activeTxs, today, app.accounts);
    const activeAccounts = (app.accounts || []).filter(a => a.is_active);
    
    const formattedMargin = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(kpis.decisionMargin));
    const formattedToday = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(kpis.cashToday);
    const formattedFuture = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(kpis.cashFuture);
    const formattedLowest = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(kpis.lowestBalance);
    
    // 3. Render Decision Banner (First-use empty state aware)
    let decisionHtml = '';
    if (activeAccounts.length === 0 && activeTxs.length === 0) {
      decisionHtml = `
        <div class="decision-statement">
          <h3>Margem de Decisão ${HelpHint.render('O menor saldo projetado nos próximos 30 dias. Mostra quanto vocês podem gastar hoje sem estourar as contas futuras.')}</h3>
          <h2 style="color: var(--text-main);">Bem-vindo ao Lumen!</h2>
          <p>Comece cadastrando sua primeira conta bancária e categorias para acompanhar o saldo diário e a margem de decisão de 30 dias.</p>
          ${app.canEdit() ? `
            <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top: 12px;">
              <button type="button" id="panel-launch-onboarding-btn" class="btn btn-primary" style="padding: 8px 16px; font-size: 12px;">✨ Assistente de Configuração (3 passos)</button>
              <a href="#accounts" class="btn btn-secondary" style="display:inline-flex; padding: 8px 14px; font-size: 12px; text-decoration: none;">Ir para Contas →</a>
            </div>
          ` : ''}
        </div>
        <div class="decision-margin-bubble">
          <div class="decision-margin-title">Disponível Hoje</div>
          <div class="decision-margin-value" style="color: var(--text-muted);">R$ 0,00</div>
        </div>
      `;
    } else if (activeTxs.length === 0) {
      decisionHtml = `
        <div class="decision-statement">
          <h3>Margem de Decisão ${HelpHint.render('O menor saldo projetado nos próximos 30 dias. Mostra quanto vocês podem gastar hoje sem estourar as contas futuras.')}</h3>
          <h2 style="color: var(--text-secondary);">Aguardando Lançamentos</h2>
          <p>Suas contas já somam <strong>${formattedToday}</strong>. Registre receitas e despesas futuras (ou envie pelo Meta Muse IA) para ativar a projeção de 30 dias.</p>
        </div>
        <div class="decision-margin-bubble">
          <div class="decision-margin-title">Saldo Inicial</div>
          <div class="decision-margin-value ${kpis.cashToday >= 0 ? 'margin-positive' : 'margin-negative'}">${formattedToday}</div>
        </div>
      `;
    } else if (kpis.decisionMargin > 0) {
      decisionHtml = `
        <div class="decision-statement">
          <h3>Margem de Decisão ${HelpHint.render('O menor saldo projetado para o casal nos próximos 30 dias. Mostra quanto vocês podem gastar hoje sem estourar as contas futuras.')}</h3>
          <h2 class="margin-positive">Sim, vocês podem gastar!</h2>
          <p>Vocês podem gastar até <strong>${formattedMargin}</strong> hoje sem que o saldo consolidado fique negativo nos próximos 30 dias.</p>
        </div>
        <div class="decision-margin-bubble">
          <div class="decision-margin-title">Disponível Hoje</div>
          <div class="decision-margin-value margin-positive">${formattedMargin}</div>
        </div>
      `;
    } else if (kpis.decisionMargin === 0) {
      decisionHtml = `
        <div class="decision-statement">
          <h3>Margem de Decisão ${HelpHint.render('O menor saldo projetado para o casal nos próximos 30 dias. Mostra quanto vocês podem gastar hoje sem estourar as contas futuras.')}</h3>
          <h2 style="color: var(--color-warning);">Caixa no limite!</h2>
          <p>Vocês não possuem margem de gastos hoje. Qualquer compra adicional pode comprometer os pagamentos futuros.</p>
        </div>
        <div class="decision-margin-bubble">
          <div class="decision-margin-title">Disponível Hoje</div>
          <div class="decision-margin-value" style="color: var(--color-warning);">R$ 0,00</div>
        </div>
      `;
    } else {
      decisionHtml = `
        <div class="decision-statement">
          <h3>Margem de Decisão ${HelpHint.render('O menor saldo projetado para o casal nos próximos 30 dias. Mostra quanto vocês podem gastar hoje sem estourar as contas futuras.')}</h3>
          <h2 class="margin-negative">Atenção! Caixa negativo projetado</h2>
          <p>Evitem gastos não essenciais. O saldo do casal ficará negativo em <strong>${formattedMargin}</strong> no dia ${kpis.lowestBalanceDate.split('-').reverse().join('/')}.</p>
        </div>
        <div class="decision-margin-bubble">
          <div class="decision-margin-title">Ajuste Necessário</div>
          <div class="decision-margin-value margin-negative">-${formattedMargin}</div>
        </div>
      `;
    }

    // 4. Render Recent Transactions List (only up to today, grouping paired transfers into 1 clean row)
    const rawRecent = [...activeTxs]
      .filter(t => t.date <= today)
      .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
    const seenRecentTransfers = new Set();
    const sortedTxs = [];
    for (const t of rawRecent) {
      if (t.transfer_group_id) {
        if (seenRecentTransfers.has(t.transfer_group_id)) continue;
        seenRecentTransfers.add(t.transfer_group_id);
      }
      sortedTxs.push(t);
      if (sortedTxs.length >= 5) break;
    }

    let txsHtml = '';
    if (sortedTxs.length === 0) {
      txsHtml = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10H7v-2h10v2z"/></svg>
          <h4>Nenhuma transação registrada</h4>
          <p>Clique em "Nova Movimentação" para começar.</p>
        </div>
      `;
    } else {
      txsHtml = `<div class="tx-list">`;
      sortedTxs.forEach(t => {
        const formattedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(t.amount));
        const formattedDate = t.date.split('-').reverse().slice(0, 2).join('/'); // dd/mm

        if (t.transfer_group_id) {
          const pair = app.getTransferPair(t.transfer_group_id);
          const srcAcc = pair && pair.outgoing ? (app.accounts.find(a => a.id === pair.outgoing.account_id) || { name: 'Origem' }) : null;
          const dstAcc = pair && pair.incoming ? (app.accounts.find(a => a.id === pair.incoming.account_id) || { name: 'Destino' }) : null;
          const routeLabel = (srcAcc && dstAcc)
            ? `${srcAcc.name} → ${dstAcc.name}`
            : ((app.accounts.find(a => a.id === t.account_id) || { name: 'Conta' }).name);
          txsHtml += `
            <div class="tx-row-item">
              <div class="tx-item-info">
                <div class="tx-item-desc">${escapeHtml(t.description)}</div>
                <div class="tx-item-meta">
                  <span>${formattedDate}</span>
                  <span class="account-tag">${escapeHtml(routeLabel)}</span>
                  <span class="badge badge-transfer">⇄ Transferência</span>
                  <span class="badge badge-${t.status}">${t.status === 'confirmed' ? 'Realizado' : 'Previsto'}</span>
                </div>
              </div>
              <div class="tx-item-amount" style="color: var(--accent-secondary);">
                ⇄ ${formattedAmount}
              </div>
            </div>
          `;
          return;
        }

        const cat = app.categories.find(c => c.id === t.category_id) || { name: 'Sem Categoria' };
        const acc = app.accounts.find(a => a.id === t.account_id) || { name: 'Sem Conta' };
        const amountClass = t.amount > 0 ? 'amount-in' : 'amount-out';
        const sign = t.amount > 0 ? '+' : '-';
        
        txsHtml += `
          <div class="tx-row-item">
            <div class="tx-item-info">
              <div class="tx-item-desc">${escapeHtml(t.description)}</div>
              <div class="tx-item-meta">
                <span>${formattedDate}</span>
                <span class="account-tag">${escapeHtml(acc.name)}</span>
                <span>•</span>
                <span>${escapeHtml(cat.name)}</span>
                <span class="badge badge-${t.status}">${t.status === 'confirmed' ? 'Realizado' : 'Previsto'}</span>
              </div>
            </div>
            <div class="tx-item-amount ${amountClass}">
              ${sign}${formattedAmount}
            </div>
          </div>
        `;
      });
      txsHtml += `</div>`;
    }

    // 5. Render Accounts Summary (with empty-state CTA & clear Confirmed vs Consolidated balance)
    const canEdit = app.canEdit();
    let accountsHtml = '';
    if (activeAccounts.length === 0) {
      accountsHtml = `
        <div class="empty-state" style="padding: 24px 12px;">
          <h4>Nenhuma conta cadastrada</h4>
          <p style="margin-bottom: 12px;">Cadastre sua conta corrente ou reserva para controlar os saldos.</p>
          ${canEdit ? `<a href="#accounts" class="btn btn-secondary" style="font-size: 12px; text-decoration: none;">+ Ir para Contas & Categorias</a>` : ''}
        </div>
      `;
    } else {
      accountsHtml = `<div class="acc-list">`;
      activeAccounts.forEach(acc => {
        const accTxs = activeTxs.filter(t => t.account_id === acc.id && t.date <= today);
        const confirmedCents = FinancialEngine.toCents(acc.initial_balance) +
          accTxs.filter(t => t.status === 'confirmed').reduce((sum, t) => sum + FinancialEngine.toCents(t.amount), 0);
        const plannedOverdueCents = accTxs
          .filter(t => t.status === 'planned')
          .reduce((sum, t) => sum + FinancialEngine.toCents(t.amount), 0);
        const confirmedBalance = FinancialEngine.fromCents(confirmedCents);
        const consolidatedBalance = FinancialEngine.fromCents(confirmedCents + plannedOverdueCents);
        const formattedConfirmed = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(confirmedBalance);
        const formattedConsolidated = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(consolidatedBalance);

        accountsHtml += `
          <div class="acc-row-item" style="gap: 8px; align-items: center;">
            <div>
              <span class="acc-name">${escapeHtml(acc.name)}</span>
              ${plannedOverdueCents !== 0 ? `<div style="font-size: 10px; color: var(--text-muted);">Consolidado c/ pendentes: ${formattedConsolidated}</div>` : ''}
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="acc-val ${confirmedBalance >= 0 ? '' : 'amount-out'}" title="Saldo confirmado hoje (base para conciliação bancária)">${formattedConfirmed}</span>
              ${canEdit ? `
                <button type="button" class="btn btn-secondary panel-reconcile-acc-btn" data-acc-id="${escapeHtml(acc.id)}" title="Conciliar saldo real do banco nesta conta" style="padding: 3px 8px; font-size: 10px; height: auto;">
                  Conciliar
                </button>
              ` : ''}
            </div>
          </div>
        `;
      });
      accountsHtml += `</div>`;
    }

    // 6. Calculate future flows (date > today and <= endDate) per member (excluding internal transfers)
    const futureTxs = activeTxs.filter(t => t.date > today && t.date <= endDate && !t.transfer_group_id);
    const memberFlows = new Map([
      ['Paula', { income: 0, expense: 0, color: 'hsl(320, 80%, 60%)', label: 'Paula' }],
      ['Alcides', { income: 0, expense: 0, color: 'hsl(200, 85%, 55%)', label: 'Alcides' }],
      ['Casal', { income: 0, expense: 0, color: 'var(--text-muted)', label: 'Casal (Compartilhado)' }]
    ]);

    futureTxs.forEach(t => {
      const mem = t.member || 'Casal';
      if (!memberFlows.has(mem)) {
        memberFlows.set(mem, { income: 0, expense: 0, color: 'var(--accent-primary)', label: mem });
      }
      const entry = memberFlows.get(mem);
      if (t.amount > 0) entry.income += t.amount;
      else entry.expense += Math.abs(t.amount);
    });

    const memberFlowCardsHtml = Array.from(memberFlows.values()).map(m => {
      const fmtInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(m.income);
      const fmtExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(m.expense);
      return `
        <div style="border-left: 3px solid ${m.color}; padding-left: 10px;">
          <div style="font-weight: 600; font-size: 13px; color: var(--text-main); margin-bottom: 4px;">${escapeHtml(m.label)}</div>
          <div style="display: flex; flex-direction: column; gap: 2px; font-size: 11px; color: var(--text-secondary);">
            <span>Receitas: <strong style="color: var(--color-income);">${fmtInc}</strong></span>
            <span>Despesas: <strong style="color: var(--color-expense);">${fmtExp}</strong></span>
          </div>
        </div>
      `;
    }).join('');

    // Calculate overdue tasks (deduplicating linked transfers) to show disclaimer
    const pendingTxsCount = typeof app.getPendingTasksDisplayCount === 'function'
      ? app.getPendingTasksDisplayCount(today)
      : app.getPendingPlannedTransactions(today).length;
    let pendingAlertHtml = '';
    if (pendingTxsCount > 0) {
      pendingAlertHtml = `
        <div class="pending-tasks-alert animate-fade-in" style="background-color: hsla(38, 100%, 50%, 0.08); border: 1px solid hsla(38, 100%, 50%, 0.2); border-radius: var(--border-radius-md); padding: 12px 16px; color: #f59e0b; font-size: 13px; font-weight: 500; display: flex; justify-content: space-between; align-items: center; grid-column: 1 / -1; margin-bottom: 8px;">
          <span>⚠️ Existem <strong>${pendingTxsCount}</strong> lançamentos previstos vencidos que podem comprometer a precisão da sua projeção de caixa.</span>
          <a href="#tasks" style="color: var(--accent-secondary); font-weight: 600; text-decoration: none; border-bottom: 1px dashed var(--accent-secondary); margin-left: 12px; font-size: 12px;">Visualizar Pendências</a>
        </div>
      `;
    }

    // Dynamic 5-month rolling Monthly Closing Chart centered on current month (month - 2 .. month + 2)
    const monthAbbr = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const [curYear, curMonth] = today.split('-').map(Number);
    const chartMonths = [];
    for (let offset = -2; offset <= 2; offset++) {
      const d = new Date(Date.UTC(curYear, (curMonth - 1) + offset, 1));
      const y = d.getUTCFullYear();
      const mIdx = d.getUTCMonth();
      const key = `${y}-${String(mIdx + 1).padStart(2, '0')}`;
      const label = `${monthAbbr[mIdx]}/${String(y).slice(-2)}`;
      chartMonths.push({ key, label });
    }

    const monthlyData = chartMonths.map(m => {
      let income = 0;
      let expense = 0;
      activeTxs.forEach(t => {
        if (t.transfer_group_id) return;
        if (t.date.startsWith(m.key)) {
          if (t.amount > 0) {
            income += t.amount;
          } else {
            expense += Math.abs(t.amount);
          }
        }
      });
      return {
        ...m,
        income,
        expense
      };
    });

    const maxVal = Math.max(...monthlyData.map(d => Math.max(d.income, d.expense)), 1000);

    let chartHtml = `
      <div class="section-card" style="grid-column: 1 / -1; margin-bottom: 8px;">
        <h3>Fechamento Mensal (Entradas vs Saídas)</h3>
        <div class="chart-container" style="display: flex; justify-content: space-around; align-items: flex-end; height: 180px; padding: 20px 10px 10px 10px; border-bottom: 1px solid var(--border-color); margin-top: 16px; position: relative;">
    `;

    monthlyData.forEach(d => {
      const incHeight = Math.max(3, Math.round((d.income / maxVal) * 100));
      const expHeight = Math.max(3, Math.round((d.expense / maxVal) * 100));

      const fmtInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(d.income);
      const fmtExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(d.expense);

      const netVal = d.income - d.expense;
      const fmtNet = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(netVal);
      const netClass = netVal >= 0 ? 'margin-positive' : 'margin-negative';
      const netSign = netVal > 0 ? '+' : '';

      chartHtml += `
        <div class="chart-month-group" style="display: flex; flex-direction: column; align-items: center; gap: 8px; flex: 1;">
          <!-- Saldo Mensal Líquido -->
          <div class="${netClass}" style="font-size: 11px; font-weight: 700; text-align: center; height: 16px; min-width: 60px; font-family: 'Inter', sans-serif;">
            ${netSign}${fmtNet}
          </div>

          <div style="display: flex; gap: 12px; align-items: flex-end; height: 115px; width: 100%; justify-content: center; position: relative;">
            
            <!-- Income bar -->
            <div class="chart-bar income-bar" style="height: ${incHeight}%; width: 24px; background: linear-gradient(180deg, var(--color-income) 0%, hsla(142, 69%, 58%, 0.3) 100%); border-radius: 4px 4px 0 0; position: relative; transition: var(--transition-smooth); cursor: pointer;" title="Entradas: ${fmtInc}">
            </div>
            
            <!-- Expense bar -->
            <div class="chart-bar expense-bar" style="height: ${expHeight}%; width: 24px; background: linear-gradient(180deg, var(--color-expense) 0%, hsla(350, 89%, 60%, 0.3) 100%); border-radius: 4px 4px 0 0; position: relative; transition: var(--transition-smooth); cursor: pointer;" title="Saídas: ${fmtExp}">
            </div>
            
          </div>
          <span style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">${d.label}</span>
        </div>
      `;
    });

    chartHtml += `
        </div>
        <div style="display: flex; justify-content: center; gap: 24px; margin-top: 12px; font-size: 11px; font-weight: 600;">
          <div style="display: flex; align-items: center; gap: 6px;">
            <div style="width: 10px; height: 10px; background-color: var(--color-income); border-radius: 2px;"></div>
            <span style="color: var(--text-secondary);">Entradas (Receitas)</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <div style="width: 10px; height: 10px; background-color: var(--color-expense); border-radius: 2px;"></div>
            <span style="color: var(--text-secondary);">Saídas (Despesas)</span>
          </div>
        </div>
      </div>
    `;

    // 5.9 Calculate Category Distribution (Current Month, isolating 'Ajuste de Conciliação' from spending charts)
    const currentMonthKey = today.substring(0, 7);
    const categorySums = {};
    let totalMonthExpense = 0;
    let monthReconcileAdjustCents = 0;

    activeTxs.forEach(t => {
      if (t.transfer_group_id) return;
      if (t.date.startsWith(currentMonthKey)) {
        const cat = app.categories.find(c => c.id === t.category_id);
        const catName = cat ? cat.name : 'Sem Categoria';
        if (normalizeName(catName) === 'ajuste de conciliacao') {
          monthReconcileAdjustCents += FinancialEngine.toCents(t.amount);
          return;
        }
        if (t.amount < 0) {
          categorySums[catName] = (categorySums[catName] || 0) + Math.abs(t.amount);
          totalMonthExpense += Math.abs(t.amount);
        }
      }
    });

    // Sort categories descending
    const sortedCategories = Object.entries(categorySums)
      .map(([name, val]) => ({ name, val }))
      .sort((a, b) => b.val - a.val);

    let categoryBreakdownHtml = `
      <style>
        .category-distribution-item {
          position: relative;
          padding: 6px 0;
          transition: background-color 0.2s;
          border-radius: 4px;
        }
        .category-distribution-item:hover {
          background-color: rgba(255, 255, 255, 0.02);
        }
        .category-tooltip {
          position: absolute;
          bottom: 115%;
          left: 50%;
          transform: translateX(-50%) translateY(6px);
          width: 280px;
          max-height: 220px;
          overflow-y: auto;
          background: var(--bg-sidebar);
          border: 1px solid var(--border-color);
          border-radius: 8px;
          padding: 12px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.5);
          z-index: 1000;
          pointer-events: none;
          opacity: 0;
          transition: opacity 0.2s, transform 0.2s;
          box-sizing: border-box;
        }
        .category-distribution-item:hover .category-tooltip {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
          pointer-events: auto;
        }
      </style>
      <div style="display:flex; flex-direction:column; gap:12px; margin-top:12px;">
    `;

    if (sortedCategories.length === 0) {
      categoryBreakdownHtml += `
        <div style="font-size:12px; color:var(--text-muted); text-align:center; padding: 20px;">
          Nenhuma despesa registrada neste mês.
        </div>
      `;
    } else {
      sortedCategories.forEach(c => {
        const percent = totalMonthExpense > 0 ? Math.round((c.val / totalMonthExpense) * 100) : 0;
        const fmtVal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c.val);

        // Fetch transactions for tooltip detail (handles 'Sem Categoria' properly and excludes transfers)
        const catTxs = activeTxs.filter(t => {
          if (t.transfer_group_id) return false;
          if (!t.date.startsWith(currentMonthKey)) return false;
          if (t.amount >= 0) return false;
          const cat = app.categories.find(c_ => c_.id === t.category_id);
          const resolvedName = cat ? cat.name : 'Sem Categoria';
          return resolvedName === c.name;
        });
        catTxs.sort((a, b) => b.date.localeCompare(a.date));

        const tooltipTableHtml = `
          <table style="width:100%; border-collapse:collapse; font-size:10px; color:var(--text-main);">
            <thead>
              <tr style="border-bottom:1px solid var(--border-color); text-align:left;">
                <th style="padding:4px 2px; font-weight:700;">Data</th>
                <th style="padding:4px 2px; font-weight:700;">Descrição</th>
                <th style="padding:4px 2px; font-weight:700; text-align:right;">Valor</th>
              </tr>
            </thead>
            <tbody>
              ${catTxs.map(tx => {
                const fmtTxVal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(tx.amount));
                const fmtTxDate = tx.date.split('-').reverse().slice(0, 2).join('/');
                const safeDesc = escapeHtml(tx.description);
                return `
                  <tr style="border-bottom:1px dashed rgba(255,255,255,0.05);">
                    <td style="padding:4px 2px; white-space:nowrap; color:var(--text-muted);">${fmtTxDate}</td>
                    <td style="padding:4px 2px; max-width:130px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${safeDesc}">${safeDesc}</td>
                    <td style="padding:4px 2px; text-align:right; font-family:'Inter'; font-weight:600;">${fmtTxVal}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        `;

        const safeCatName = escapeHtml(c.name);
        categoryBreakdownHtml += `
          <div class="category-distribution-item">
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:4px; font-weight:500; padding: 0 4px;">
              <span style="color:var(--text-main); font-weight:600;">${safeCatName}</span>
              <span style="color:var(--text-secondary);">${fmtVal} <span style="color:var(--text-muted); font-size:10px;">(${percent}%)</span></span>
            </div>
            <div style="width:calc(100% - 8px); margin: 0 4px; height:6px; background-color:var(--border-color); border-radius:3px; overflow:hidden;">
              <div style="width:${percent}%; height:100%; background:linear-gradient(90deg, var(--accent-primary) 0%, var(--accent-secondary) 100%); border-radius:3px;"></div>
            </div>

            <!-- Tooltip table -->
            <div class="category-tooltip">
              <div style="font-weight:700; font-size:11px; color:var(--accent-secondary); margin-bottom:6px; text-transform:uppercase;">${safeCatName} - Detalhamento</div>
              ${tooltipTableHtml}
            </div>
          </div>
        `;
      });
    }
    if (monthReconcileAdjustCents !== 0) {
      const adjVal = FinancialEngine.fromCents(monthReconcileAdjustCents);
      const adjFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(adjVal));
      const adjSign = adjVal > 0 ? '+' : '-';
      categoryBreakdownHtml += `
        <div style="margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border-color); font-size: 11px; color: var(--text-muted); display: flex; justify-content: space-between;">
          <span>⚖️ Ajuste de Conciliação no mês (isolado dos gastos)</span>
          <strong style="color: ${adjVal >= 0 ? 'var(--color-income)' : 'var(--color-expense)'};">${adjSign}${adjFmt}</strong>
        </div>
      `;
    }
    categoryBreakdownHtml += '</div>';

    // 6.5 Compute Monthly Budgets Snapshot for Panel Card
    let panelBudgetsCardHtml = '';
    if (typeof app.computeMonthlyBudgets === 'function' && activeAccounts.length > 0) {
      const bReport = app.computeMonthlyBudgets(currentMonthKey);
      const fmtCur = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));

      if (bReport.items.length > 0) {
        const highlightItems = bReport.items_at_risk.length > 0
          ? bReport.items_at_risk.slice(0, 4)
          : bReport.items.slice(0, 3);

        const headerBadge = bReport.summary.exceeded_count > 0
          ? `<span class="budget-status-pill budget-status-exceeded">${bReport.summary.exceeded_count} estourado(s)</span>`
          : (bReport.summary.warning_count > 0
            ? `<span class="budget-status-pill budget-status-warning">${bReport.summary.warning_count} em atenção</span>`
            : `<span class="budget-status-pill budget-status-ok">Todos dentro do teto</span>`);

        const rowsHtml = highlightItems.map(it => {
          const lim = Math.max(0.01, it.limit_amount);
          const confW = Math.min(100, Math.max(0, (it.confirmed_spent / lim) * 100));
          const planW = Math.min(100 - confW, Math.max(0, (it.planned_spent / lim) * 100));
          const tickPos = Math.min(98, Math.max(2, it.alert_threshold));
          const rightText = it.remaining > 0
            ? `<span style="color: var(--text-secondary);">Restam <strong style="color: var(--color-income);">${fmtCur(it.remaining)}</strong></span>`
            : (it.remaining === 0
              ? `<span style="color: var(--color-warning); font-weight: 700;">No limite (${fmtCur(0)})</span>`
              : `<span style="color: var(--color-expense); font-weight: 700;">+${fmtCur(Math.abs(it.remaining))} acima</span>`);
          return `
            <div style="display: flex; flex-direction: column; gap: 4px;">
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; gap: 8px; flex-wrap: wrap;">
                <span style="font-weight: 600; color: var(--text-main);">
                  ${escapeHtml(it.category_name)}${!it.is_all_members ? ` <span style="color: var(--text-muted); font-weight: 400;">(${escapeHtml(it.member)})</span>` : ''}
                </span>
                <span style="font-size: 11px;">
                  <strong>${fmtCur(it.total_spent)}</strong> / ${fmtCur(it.limit_amount)} (${it.percent_used.toFixed(0)}%) • ${rightText}
                </span>
              </div>
              <div class="budget-bar-track" style="height: 7px;">
                <div class="budget-bar-confirmed budget-fill-${it.status}" style="width: ${confW}%;"></div>
                <div class="budget-bar-planned budget-fill-${it.status}" style="left: ${confW}%; width: ${planW}%;"></div>
                <div class="budget-threshold-tick" style="left: ${tickPos}%;"></div>
              </div>
            </div>
          `;
        }).join('');

        panelBudgetsCardHtml = `
          <div class="section-card" style="display: flex; flex-direction: column; gap: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
              <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                <h3 style="margin: 0;">Orçamentos do Mês</h3>
                ${headerBadge}
                <span style="font-size: 12px; color: var(--text-muted);">
                  Comprometido: <strong style="color: var(--text-main);">${fmtCur(bReport.summary.total_committed)}</strong> de ${fmtCur(bReport.summary.total_budgeted)} (${bReport.summary.percent_used.toFixed(0)}%)
                </span>
              </div>
              <a href="#budgets" class="btn btn-secondary" style="padding: 5px 12px; font-size: 11px; text-decoration: none;">${canEdit ? 'Gerenciar Orçamentos →' : 'Ver Orçamentos →'}</a>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px;">
              ${rowsHtml}
            </div>
          </div>
        `;
      } else if (canEdit) {
        panelBudgetsCardHtml = `
          <div class="section-card" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; padding: 14px 18px;">
            <div style="font-size: 13px; color: var(--text-secondary);">
              🎯 <strong>Orçamentos Mensais:</strong> defina tetos por categoria (ex.: Supermercado, Lazer) para acompanhar o consumo e receber alertas em 80% e 100%.
            </div>
            <a href="#budgets" class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px; text-decoration: none;">Configurar Orçamentos →</a>
          </div>
        `;
      }
    }

    // 7. Return Page HTML
    return `
      <div class="panel-grid animate-fade-in">
        
        <!-- Pending Tasks Alert -->
        ${pendingAlertHtml}

        <!-- Decision Banner -->
        <div class="decision-card">
          ${decisionHtml}
        </div>

        <!-- KPIs row -->
        <div class="kpis-row">
          <div class="kpi-card">
            <div class="kpi-label">Caixa Hoje ${HelpHint.render('A soma total do dinheiro disponível hoje em todas as suas contas ativas.', 'right')}</div>
            <div class="kpi-value ${kpis.cashToday >= 0 ? '' : 'amount-out'}">${formattedToday}</div>
            <div class="kpi-subtext">Saldo consolidado atual</div>
          </div>
          
          <div class="kpi-card">
            <div class="kpi-label">Caixa Futuro ${HelpHint.render('O saldo planejado final para os próximos 30 dias, considerando as receitas e despesas planejadas no período.', 'right')}</div>
            <div class="kpi-value ${kpis.cashFuture >= 0 ? '' : 'amount-out'}">${formattedFuture}</div>
            <div class="kpi-subtext">Saldo projetado em 30 dias</div>
          </div>

          <div class="kpi-card">
            <div class="kpi-label">Menor Saldo ${HelpHint.render('O menor valor projetado para o caixa nos próximos 30 dias.', 'left')}</div>
            <div class="kpi-value ${kpis.lowestBalance >= 0 ? '' : 'amount-out'}">${formattedLowest}</div>
            <div class="kpi-subtext">No dia ${kpis.lowestBalanceDate.split('-').reverse().join('/')}</div>
          </div>

          <div class="kpi-card">
            <div class="kpi-label">Próxima Receita</div>
            <div class="kpi-value" style="color: var(--accent-secondary);">
              ${kpis.daysToNextIncome === null ? 'Nenhuma' : kpis.daysToNextIncome === 0 ? 'Hoje' : `${kpis.daysToNextIncome} dias`}
            </div>
            <div class="kpi-subtext">Tempo até a próxima entrada</div>
          </div>
        </div>

        <!-- Monthly Closing Chart -->
        ${chartHtml}

        <!-- Monthly Budgets Snapshot Card -->
        ${panelBudgetsCardHtml}

        <!-- Row 1: Recent Activities & Accounts Balances -->
        <div class="recent-split" style="display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 20px; margin-bottom: 8px;">
          <div class="section-card">
            <h3>Movimentações Recentes</h3>
            ${txsHtml}
          </div>
          
          <div class="section-card">
            <h3>Saldos Confirmados por Conta</h3>
            ${accountsHtml}
          </div>
        </div>

        <!-- Row 2: Category Breakdown & Flow by Member -->
        <div class="analysis-split" style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px;">
          <div class="section-card">
            <h3>Distribuição de Despesas (Mês Atual)</h3>
            ${categoryBreakdownHtml}
          </div>

          <div class="section-card">
            <h3>Fluxo Futuro por Responsável (30d)</h3>
            <div style="display: flex; flex-direction: column; gap: 14px; margin-top: 12px;">
              ${memberFlowCardsHtml}
            </div>
          </div>
        </div>

      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    document.querySelectorAll('.panel-reconcile-acc-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const accId = btn.getAttribute('data-acc-id');
        if (appInstance && typeof appInstance.openBalanceReconcileModal === 'function') {
          appInstance.openBalanceReconcileModal(accId);
        }
      });
    });

    const launchOnboardingBtn = document.getElementById('panel-launch-onboarding-btn');
    if (launchOnboardingBtn && typeof OnboardingWizard !== 'undefined') {
      launchOnboardingBtn.addEventListener('click', () => {
        OnboardingWizard.open(app, appInstance);
      });
    }

    // Auto-launch Assisted Onboarding once per session when authenticated user has 0 active accounts
    const activeAccountsCount = (app.accounts || []).filter(a => a.is_active).length;
    const isRealWorkspace = app.storage && (app.storage.isSupabaseConnected() || app.storage.isOneDriveConnected());
    let dismissed = false;
    try { dismissed = sessionStorage.getItem('lumen_onboarding_dismissed') === '1'; } catch (_) {}
    if (activeAccountsCount === 0 && app.canEdit() && isRealWorkspace && !dismissed && typeof OnboardingWizard !== 'undefined') {
      try { sessionStorage.setItem('lumen_onboarding_dismissed', '1'); } catch (_) {}
      setTimeout(() => OnboardingWizard.open(app, appInstance), 120);
    }
  }
}
