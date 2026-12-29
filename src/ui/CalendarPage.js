class CalendarPage {
  static renderModeToggleHtml(currentMode) {
    const modes = [
      { key: 'days', label: 'Dias' },
      { key: 'fortnights', label: 'Quinzenas' },
      { key: 'months', label: 'Meses' },
      { key: 'years', label: 'Anos' }
    ];

    let html = `<div class="calendar-mode-toggle">`;
    modes.forEach(m => {
      const activeClass = currentMode === m.key ? 'active' : '';
      html += `<button class="mode-btn ${activeClass}" data-mode="${m.key}">${m.label}</button>`;
    });
    html += `</div>`;
    return html;
  }

  static render(app, state) {
    if (!state.calendarState) {
      const now = new Date();
      state.calendarState = {
        year: now.getFullYear(),
        month: now.getMonth(),
        viewMode: 'days' // 'days' | 'fortnights' | 'months' | 'years'
      };
    }
    if (!state.calendarState.viewMode) {
      state.calendarState.viewMode = 'days';
    }

    const { viewMode } = state.calendarState;

    if (viewMode === 'years') {
      return this.renderYearsView(app, state);
    } else if (viewMode === 'months') {
      return this.renderMonthsView(app, state);
    } else if (viewMode === 'fortnights') {
      return this.renderFortnightsView(app, state);
    } else {
      return this.renderDaysView(app, state);
    }
  }

  // Visualização de Dias (Visão Mensal Clássica)
  static renderDaysView(app, state) {
    const { year, month } = state.calendarState;
    const todayStr = new Date().toLocaleDateString('en-CA');

    const monthNames = [
      "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
      "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    // Start calculation at the first day of the viewed month (FinancialEngine folds all prior txs automatically)
    const startCalcDate = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
    const endCalcDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;
    
    const activeTxs = app.getActiveTransactions();
    const isDbEmpty = (app.accounts || []).filter(a => a.is_active).length === 0 && activeTxs.length === 0;
    const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, startCalcDate, endCalcDate);

    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 = Sunday, 1 = Monday, etc.
    const totalDays = new Date(year, month + 1, 0).getDate();

    let gridHtml = '';
    
    // Weekday headers
    const weekdays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
    weekdays.forEach(w => {
      gridHtml += `<div class="weekday-header">${w}</div>`;
    });

    // Padding cells before first day of month
    for (let i = 0; i < firstDayIndex; i++) {
      gridHtml += `<div class="calendar-day empty-day"></div>`;
    }

    // Render each day box
    for (let day = 1; day <= totalDays; day++) {
      const dayDateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dayData = dailyBalances[dayDateStr] || { income: 0, expense: 0, balance: 0, transactions: [] };
      
      const intensityClass = isDbEmpty ? 'neutral' : FinancialEngine.getIntensity(dayData.balance);
      const isToday = dayDateStr === todayStr;

      // Adaptable popover positioning classes based on cell coordinates
      const cellIndex = firstDayIndex + day - 1;
      const isTopRow = Math.floor(cellIndex / 7) < 2; // Rows 0 and 1 position downwards
      const isSunday = cellIndex % 7 === 0;         // Sunday aligns left
      const isSaturday = cellIndex % 7 === 6;       // Saturday aligns right

      let popoverClasses = ['day-popover'];
      if (isTopRow) popoverClasses.push('popover-bottom');
      if (isSunday) popoverClasses.push('popover-left-align');
      if (isSaturday) popoverClasses.push('popover-right-align');
      const popoverClassStr = popoverClasses.join(' ');

      const fmtBalance = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(dayData.balance);
      const fmtIncome = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(dayData.income);
      const fmtExpense = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(dayData.expense);

      // Popover details list
      let popoverItemsHtml = '';
      if (dayData.transactions.length > 0) {
        dayData.transactions.forEach(t => {
          const amt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(t.amount));
          const typeSign = t.amount > 0 ? '+' : '-';
          const typeClass = t.amount > 0 ? 'flow-in' : 'flow-out';
          popoverItemsHtml += `
            <div class="popover-item">
               <span class="popover-item-desc">${escapeHtml(t.description)}</span>
               <span class="popover-item-val ${typeClass}">${typeSign}${amt}</span>
            </div>
          `;
        });
      } else {
        popoverItemsHtml = `<div style="text-align:center;font-size:11px;color:var(--text-muted);">Nenhuma movimentação</div>`;
      }

      const popoverHtml = `
        <div class="${popoverClassStr}">
          <div class="popover-header">${day} de ${monthNames[month]}</div>
          ${popoverItemsHtml}
          <div class="popover-divider"></div>
          <div class="popover-item">
            <span style="font-weight:700;">Saldo Final</span>
            <span class="popover-item-val" style="color:var(--text-main);">${fmtBalance}</span>
          </div>
        </div>
      `;

      gridHtml += `
        <div class="calendar-day intensity-${intensityClass} ${isToday ? 'today-day' : ''}" data-date="${dayDateStr}">
          <div class="day-number">${day}</div>
          
          <div class="day-flows">
            ${dayData.income > 0 ? `<div class="flow-indicator flow-in">+${fmtIncome}</div>` : ''}
            ${dayData.expense > 0 ? `<div class="flow-indicator flow-out">-${fmtExpense}</div>` : ''}
          </div>

          <div class="day-balance">${fmtBalance}</div>
          ${popoverHtml}
        </div>
      `;
    }

    return `
      <div class="calendar-view-card animate-fade-in">
        <div class="calendar-header">
          <div style="display:flex; align-items:center; gap: 16px; flex-wrap: wrap;">
            <h2>Calendário Financeiro</h2>
            ${this.renderModeToggleHtml('days')}
          </div>
          <div class="calendar-nav">
            <button class="btn btn-secondary" id="cal-prev-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
            </button>
            <span class="calendar-month-title" id="cal-header-title" style="cursor: pointer; user-select: none;" title="Subir para visualização de meses">${monthNames[month]} de ${year}</span>
            <button class="btn btn-secondary" id="cal-next-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
            </button>
          </div>
          <div class="kpi-subtext" style="text-align:right;">${app.canEdit() ? 'Passe o mouse para ver detalhes. Clique para registrar.' : 'Passe o mouse ou clique em um dia para ver detalhes.'}</div>
        </div>

        <div class="calendar-grid">
          ${gridHtml}
        </div>
      </div>
    `;
  }

  // Visualização de Meses (Visão Anual com resumos e saldos de fechamento de caixa)
  static renderMonthsView(app, state) {
    const { year } = state.calendarState;
    const activeTxs = app.getActiveTransactions();
    const monthNames = [
      "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
      "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    let gridHtml = '';
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();

    // Calculate daily balances for the entire year to get the ending balance of each month
    const startCalcDate = `${year}-01-01`;
    const endCalcDate = `${year}-12-31`;
    const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, startCalcDate, endCalcDate);

    for (let m = 0; m < 12; m++) {
      const monthKey = `${year}-${String(m + 1).padStart(2, '0')}`;
      let income = 0;
      let expense = 0;
      activeTxs.forEach(t => {
        if (t.transfer_group_id) return;
        if (t.date.startsWith(monthKey)) {
          if (t.amount > 0) income += t.amount;
          else expense += Math.abs(t.amount);
        }
      });
      const net = income - expense;

      // Running balance at the end of this month
      const lastDay = new Date(year, m + 1, 0).getDate();
      const monthEndKey = `${year}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      const endBalance = dailyBalances[monthEndKey]?.balance || 0;

      const fmtInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(income);
      const fmtExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(expense);
      const fmtNet = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(net));
      const fmtEndBalance = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(endBalance);
      
      const netClass = net >= 0 ? 'margin-positive' : 'margin-negative';
      const netSign = net >= 0 ? '+' : '-';
      const endBalanceClass = endBalance >= 0 ? 'margin-positive' : 'margin-negative';
      const isCurrentMonth = year === currentYear && m === currentMonth;

      gridHtml += `
        <div class="calendar-month-card ${isCurrentMonth ? 'active-month' : ''}" data-month="${m}">
          <div class="calendar-card-title">${monthNames[m]}</div>
          <div class="calendar-card-summary">
            <div class="calendar-summary-row">
              <span>Receitas:</span>
              <span class="margin-positive" style="font-weight: 500;">+${fmtInc}</span>
            </div>
            <div class="calendar-summary-row">
              <span>Despesas:</span>
              <span class="margin-negative" style="font-weight: 500;">-${fmtExp}</span>
            </div>
            <div class="calendar-summary-row calendar-summary-net">
              <span>Balanço:</span>
              <span class="${netClass}">${netSign}${fmtNet}</span>
            </div>
            <div class="calendar-summary-row" style="margin-top: 4px; border-top: 1px dashed var(--border-color); padding-top: 4px;">
              <span>Caixa Final:</span>
              <span class="${endBalanceClass}" style="font-weight: 700;">${fmtEndBalance}</span>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="calendar-view-card animate-fade-in">
        <div class="calendar-header">
          <div style="display:flex; align-items:center; gap: 16px; flex-wrap: wrap;">
            <h2>Calendário: Meses de ${year}</h2>
            ${this.renderModeToggleHtml('months')}
          </div>
          <div class="calendar-nav">
            <button class="btn btn-secondary" id="cal-prev-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
            </button>
            <span class="calendar-month-title" id="cal-header-title" style="cursor: pointer; user-select: none;" title="Subir para visualização de anos">${year}</span>
            <button class="btn btn-secondary" id="cal-next-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
            </button>
          </div>
          <div class="kpi-subtext" style="text-align:right;">Selecione um mês para ver opções e detalhes.</div>
        </div>

        <div class="calendar-months-grid">
          ${gridHtml}
        </div>
      </div>
    `;
  }

  // Visualização de Anos (Visão Década com resumos e saldos de fechamento de caixa)
  static renderYearsView(app, state) {
    const { year } = state.calendarState;
    const activeTxs = app.getActiveTransactions();
    
    // Decade calculations (range of 12 years e.g., 2020 to 2031)
    const startYear = Math.floor(year / 10) * 10 - 1;
    const endYear = startYear + 11;

    let gridHtml = '';
    const now = new Date();
    const currentYear = now.getFullYear();

    const yearData = {};
    for (let y = startYear; y <= endYear; y++) {
      yearData[y] = { income: 0, expense: 0 };
    }

    activeTxs.forEach(t => {
      if (t.transfer_group_id) return;
      const y = parseInt(t.date.substring(0, 4));
      if (y >= startYear && y <= endYear) {
        if (t.amount > 0) yearData[y].income += t.amount;
        else yearData[y].expense += Math.abs(t.amount);
      }
    });

    // Calculate daily balances across the viewed decade to extract ending balances of each year
    const startDecadeDate = `${startYear}-01-01`;
    const endDecadeDate = `${endYear}-12-31`;
    const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, startDecadeDate, endDecadeDate);

    for (let y = startYear; y <= endYear; y++) {
      const { income, expense } = yearData[y];
      const net = income - expense;
      
      // Running balance at the end of December 31st of this year
      const yearEndKey = `${y}-12-31`;
      const endBalance = dailyBalances[yearEndKey]?.balance || 0;

      const fmtInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(income);
      const fmtExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(expense);
      const fmtNet = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(net));
      const fmtEndBalance = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(endBalance);
      
      const netClass = net >= 0 ? 'margin-positive' : 'margin-negative';
      const netSign = net >= 0 ? '+' : '-';
      const endBalanceClass = endBalance >= 0 ? 'margin-positive' : 'margin-negative';
      const isCurrentYear = y === currentYear;

      gridHtml += `
        <div class="calendar-year-card ${isCurrentYear ? 'active-year' : ''}" data-year="${y}">
          <div class="calendar-card-title">${y}</div>
          <div class="calendar-card-summary">
            <div class="calendar-summary-row">
              <span>Receitas:</span>
              <span class="margin-positive" style="font-weight: 500;">+${fmtInc}</span>
            </div>
            <div class="calendar-summary-row">
              <span>Despesas:</span>
              <span class="margin-negative" style="font-weight: 500;">-${fmtExp}</span>
            </div>
            <div class="calendar-summary-row calendar-summary-net">
              <span>Balanço:</span>
              <span class="${netClass}">${netSign}${fmtNet}</span>
            </div>
            <div class="calendar-summary-row" style="margin-top: 4px; border-top: 1px dashed var(--border-color); padding-top: 4px;">
              <span>Caixa Final:</span>
              <span class="${endBalanceClass}" style="font-weight: 700;">${fmtEndBalance}</span>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="calendar-view-card animate-fade-in">
        <div class="calendar-header">
          <div style="display:flex; align-items:center; gap: 16px; flex-wrap: wrap;">
            <h2>Calendário: Anos (${startYear} - ${endYear})</h2>
            ${this.renderModeToggleHtml('years')}
          </div>
          <div class="calendar-nav">
            <button class="btn btn-secondary" id="cal-prev-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
            </button>
            <span class="calendar-month-title" id="cal-header-title" style="user-select: none;">${startYear} - ${endYear}</span>
            <button class="btn btn-secondary" id="cal-next-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
            </button>
          </div>
          <div class="kpi-subtext" style="text-align:right;">Selecione um ano para ver opções e detalhes.</div>
        </div>

        <div class="calendar-years-grid">
          ${gridHtml}
        </div>
      </div>
    `;
  }

  // Visualização de Quinzenas (Linha do Tempo de Fluxo de Caixa)
  static renderFortnightsView(app, state) {
    const { year } = state.calendarState;
    const activeTxs = app.getActiveTransactions();
    const isDbEmpty = (app.accounts || []).filter(a => a.is_active).length === 0 && activeTxs.length === 0;
    const fortnights = FinancialEngine.calculateFortnightlyBalances(app.accounts, activeTxs, year);

    let yearIncome = 0;
    let yearExpense = 0;
    let maxExpenseFortnight = null;
    let maxExpenseVal = 0;

    fortnights.forEach(f => {
      yearIncome += f.income;
      yearExpense += f.expense;
      if (f.expense > maxExpenseVal) {
        maxExpenseVal = f.expense;
        maxExpenseFortnight = f;
      }
    });

    const yearNet = yearIncome - yearExpense;
    const yearEndBalance = fortnights[fortnights.length - 1]?.endBalance || 0;

    const fmtYearInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(yearIncome);
    const fmtYearExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(yearExpense);
    const fmtYearNet = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(yearNet));
    const fmtYearEndBal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(yearEndBalance);

    const yearNetSign = yearNet >= 0 ? '+' : '-';
    const yearNetClass = yearNet >= 0 ? 'margin-positive' : 'margin-negative';
    const yearEndBalClass = yearEndBalance >= 0 ? 'margin-positive' : 'margin-negative';

    const maxExpLabel = maxExpenseFortnight 
      ? `${maxExpenseFortnight.monthName.substring(0,3)}/Q${maxExpenseFortnight.qNum} (${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(maxExpenseVal)})` 
      : 'N/A';

    // Timeline HTML grouped by Month
    let timelineHtml = '';

    // Group 24 fortnights into 12 months
    for (let m = 0; m < 12; m++) {
      const monthFortnights = fortnights.filter(f => f.monthIndex === m);
      const monthName = monthFortnights[0]?.monthName || '';

      let monthCardsHtml = '';

      monthFortnights.forEach(f => {
        const fmtInc = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(f.income);
        const fmtExp = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(f.expense);
        const fmtNet = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(f.net));
        const fmtEndBal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(f.endBalance);

        const netSign = f.net >= 0 ? '+' : '-';
        const netClass = f.net >= 0 ? 'margin-positive' : 'margin-negative';
        const endBalClass = f.endBalance >= 0 ? 'margin-positive' : 'margin-negative';
        const intensityClass = isDbEmpty ? 'neutral' : FinancialEngine.getIntensity(f.endBalance);

        // Visual Proportion Bar
        const maxVal = Math.max(f.income, f.expense, 1);
        const incWidth = Math.min(100, Math.round((f.income / maxVal) * 100));
        const expWidth = Math.min(100, Math.round((f.expense / maxVal) * 100));

        // Top Resources Badges HTML
        let topResourcesHtml = '';
        if (f.topExpenses.length > 0 || f.topIncomes.length > 0) {
          topResourcesHtml = `<div class="fortnight-resources-list">`;
          
          if (f.topIncomes.length > 0) {
            f.topIncomes.slice(0, 2).forEach(t => {
              const val = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(t.amount);
              const safeDesc = escapeHtml(t.description);
              topResourcesHtml += `
                <div class="fortnight-resource-item flow-in" title="${safeDesc}: +${val}">
                  <span class="resource-name">${safeDesc}</span>
                  <span class="resource-val">+${val}</span>
                </div>
              `;
            });
          }

          if (f.topExpenses.length > 0) {
            f.topExpenses.slice(0, 2).forEach(t => {
              const val = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(t.amount));
              const safeDesc = escapeHtml(t.description);
              topResourcesHtml += `
                <div class="fortnight-resource-item flow-out" title="${safeDesc}: -${val}">
                  <span class="resource-name">${safeDesc}</span>
                  <span class="resource-val">-${val}</span>
                </div>
              `;
            });
          }

          topResourcesHtml += `</div>`;
        } else {
          topResourcesHtml = `<div class="fortnight-resources-empty">Sem movimentações</div>`;
        }

        monthCardsHtml += `
          <div class="calendar-fortnight-card intensity-${intensityClass}" 
               data-start="${f.startDate}" 
               data-end="${f.endDate}" 
               data-label="${monthName} - ${f.label}">
            <div class="fortnight-card-header">
              <span class="fortnight-badge">Q${f.qNum}</span>
              <span class="fortnight-dates">${f.label}</span>
            </div>

            <div class="fortnight-metrics">
              <div class="fortnight-metric-row">
                <span class="metric-label">Receitas:</span>
                <span class="metric-value flow-in">+${fmtInc}</span>
              </div>
              <div class="fortnight-metric-row">
                <span class="metric-label">Despesas:</span>
                <span class="metric-value flow-out">-${fmtExp}</span>
              </div>
              <div class="fortnight-metric-row fortnight-net-row">
                <span class="metric-label">Resultado:</span>
                <span class="metric-value ${netClass}">${netSign}${fmtNet}</span>
              </div>
            </div>

            <div class="fortnight-progress-bars">
              <div class="progress-bar-track" title="Entradas: ${fmtInc}">
                <div class="progress-bar-fill fill-in" style="width: ${incWidth}%;"></div>
              </div>
              <div class="progress-bar-track" title="Saídas: ${fmtExp}">
                <div class="progress-bar-fill fill-out" style="width: ${expWidth}%;"></div>
              </div>
            </div>

            ${topResourcesHtml}

            <div class="fortnight-end-balance">
              <span class="end-balance-label">Caixa Projetado:</span>
              <span class="end-balance-val ${endBalClass}">${fmtEndBal}</span>
            </div>
          </div>
        `;
      });

      timelineHtml += `
        <div class="calendar-fortnight-month-group">
          <div class="month-group-title">${monthName} ${year}</div>
          <div class="fortnight-cards-container">
            ${monthCardsHtml}
          </div>
        </div>
      `;
    }

    return `
      <div class="calendar-view-card animate-fade-in">
        <div class="calendar-header">
          <div style="display:flex; align-items:center; gap: 16px; flex-wrap: wrap;">
            <h2>Linha do Tempo: Quinzenas</h2>
            ${this.renderModeToggleHtml('fortnights')}
          </div>
          <div class="calendar-nav">
            <button class="btn btn-secondary" id="cal-prev-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
            </button>
            <span class="calendar-month-title" id="cal-header-title" style="cursor: pointer; user-select: none;" title="Subir para visualização de anos">${year}</span>
            <button class="btn btn-secondary" id="cal-next-btn" style="padding: 6px 12px;">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
            </button>
          </div>
          <div class="kpi-subtext" style="text-align:right;">Clique em qualquer quinzena para opções, lançamentos e detalhes.</div>
        </div>

        <div class="fortnight-summary-kpis">
          <div class="fortnight-kpi-card">
            <span class="kpi-title">Total Receitas (${year})</span>
            <span class="kpi-num flow-in">+${fmtYearInc}</span>
          </div>
          <div class="fortnight-kpi-card">
            <span class="kpi-title">Total Despesas (${year})</span>
            <span class="kpi-num flow-out">-${fmtYearExp}</span>
          </div>
          <div class="fortnight-kpi-card">
            <span class="kpi-title">Resultado Acumulado</span>
            <span class="kpi-num ${yearNetClass}">${yearNetSign}${fmtYearNet}</span>
          </div>
          <div class="fortnight-kpi-card">
            <span class="kpi-title">Maior Quinzena de Saída</span>
            <span class="kpi-num flow-out" style="font-size:13px;">${maxExpLabel}</span>
          </div>
          <div class="fortnight-kpi-card">
            <span class="kpi-title">Caixa Fim de ${year}</span>
            <span class="kpi-num ${yearEndBalClass}">${fmtYearEndBal}</span>
          </div>
        </div>

        <div class="fortnights-timeline-grid">
          ${timelineHtml}
        </div>
      </div>
    `;
  }

  // Floating Context Menu Modal for calendar element interactions
  static showChoiceModal(titleText, appInstance, dateStr, onFilter, onDrillDown = null, drillLabel = "", summaryData = null) {
    const existing = document.getElementById('calendar-choice-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'calendar-choice-modal';
    modal.className = 'modal-overlay active';
    
    let drillBtnHtml = '';
    if (onDrillDown && drillLabel) {
      drillBtnHtml = `
        <button class="btn btn-primary" id="btn-choice-drill" style="width:100%; justify-content:center; background-color: var(--accent-primary);">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:8px;"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          ${drillLabel}
        </button>
      `;
    }

    // Generate daily summary HTML for context visibility (especially on mobile devices where hover is disabled)
    let summaryHtml = '';
    if (summaryData) {
      const { income, expense, balance, transactions } = summaryData;
      const fmtBalance = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(balance);
      const fmtIncome = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(income);
      const fmtExpense = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(expense);
      const balanceClass = balance >= 0 ? 'margin-positive' : 'margin-negative';

      let txListHtml = '';
      if (transactions && transactions.length > 0) {
        txListHtml = `
          <div style="max-height: 110px; overflow-y: auto; margin-top: 10px; padding: 8px; border: 1px solid var(--border-color); border-radius: var(--border-radius-sm); background: var(--bg-sidebar); text-align: left;">
            <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; border-bottom: 1px solid var(--border-color); padding-bottom: 4px;">Movimentações do Dia</div>
        `;
        transactions.forEach(t => {
          const amt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(t.amount));
          const typeClass = t.amount > 0 ? 'flow-in' : 'flow-out';
          const typeSign = t.amount > 0 ? '+' : '-';
          const safeDesc = escapeHtml(t.description);
          txListHtml += `
            <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:4px; color: var(--text-main);">
              <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 140px;" title="${safeDesc}">${safeDesc}</span>
              <span class="${typeClass}" style="font-weight:600;">${typeSign}${amt}</span>
            </div>
          `;
        });
        txListHtml += `</div>`;
      } else {
        txListHtml = `
          <div style="font-size: 11px; color: var(--text-muted); text-align: center; padding: 8px; border: 1px solid var(--border-color); border-radius: var(--border-radius-sm); background: var(--bg-sidebar); margin-top: 10px;">
            Nenhum lançamento registrado neste dia
          </div>
        `;
      }

      summaryHtml = `
        <div style="margin: 4px 0 10px 0; padding: 12px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-color); background: rgba(255,255,255,0.01); display: flex; flex-direction: column; gap: 4px;">
          <div style="display:flex; justify-content:space-between; font-size:11px; color: var(--text-secondary);">
            <span>Receitas:</span>
            <span class="margin-positive" style="font-weight:600;">+${fmtIncome}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:11px; color: var(--text-secondary);">
            <span>Despesas:</span>
            <span class="margin-negative" style="font-weight:600;">-${fmtExpense}</span>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:12px; color: var(--text-main); font-weight: 700; margin-top: 4px; border-top: 1px dashed var(--border-color); padding-top: 4px;">
            <span>Caixa Projetado:</span>
            <span class="${balanceClass}">${fmtBalance}</span>
          </div>
          ${txListHtml}
        </div>
      `;
    }

    const canEdit = appInstance && appInstance.app ? appInstance.app.canEdit() : false;

    modal.innerHTML = `
      <div class="modal-card" style="max-width: 320px; padding: 22px; text-align: center; display: flex; flex-direction: column; gap: 14px; border-radius: var(--border-radius-md); box-shadow: 0 10px 30px rgba(0,0,0,0.6); border: 1px solid var(--border-color); background: var(--bg-card);">
        <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: var(--text-main);">${escapeHtml(titleText)}</h3>
        
        ${summaryHtml}

        <p style="font-size: 11px; color: var(--text-secondary); margin: 0 0 2px 0;">O que você deseja fazer neste período?</p>
        <div style="display: flex; flex-direction: column; gap: 10px; width: 100%;">
          ${drillBtnHtml}
          ${canEdit ? `
            <button class="btn btn-secondary" id="btn-choice-add" style="width:100%; justify-content:center; border: 1px solid var(--border-color); background: var(--bg-sidebar); color: var(--text-main); font-weight: 600;">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:8px;"><path d="M12 5v14M5 12h14"/></svg>
              Registrar Lançamento
            </button>
          ` : ''}
          <button class="btn btn-secondary" id="btn-choice-view" style="width:100%; justify-content:center; border: 1px solid var(--border-color); background: var(--bg-sidebar); color: var(--text-main); font-weight: 600;">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:8px;"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
            Ver Transações
          </button>
          <button class="btn btn-secondary" id="btn-choice-cancel" style="width:100%; justify-content:center; border:none; background:transparent; color:var(--text-muted); cursor:pointer; font-size:12px; margin-top: 4px;">
            Cancelar
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => {
      modal.classList.remove('active');
      setTimeout(() => modal.remove(), 200);
    };

    if (onDrillDown) {
      modal.querySelector('#btn-choice-drill').onclick = () => {
        close();
        onDrillDown();
      };
    }

    const addBtn = modal.querySelector('#btn-choice-add');
    if (addBtn) {
      addBtn.onclick = () => {
        close();
        appInstance.openQuickAddModal(dateStr);
      };
    }

    modal.querySelector('#btn-choice-view').onclick = () => {
      close();
      onFilter();
    };

    modal.querySelector('#btn-choice-cancel').onclick = close;
    modal.onclick = (e) => {
      if (e.target === modal) close();
    };
  }

  static initEvents(app, state, appInstance) {
    const prevBtn = document.getElementById("cal-prev-btn");
    const nextBtn = document.getElementById("cal-next-btn");
    const headerTitle = document.getElementById("cal-header-title");

    // Mode Toggle Buttons (Dias | Quinzenas | Meses | Anos)
    const modeBtns = document.querySelectorAll(".calendar-mode-toggle .mode-btn");
    modeBtns.forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const mode = btn.getAttribute("data-mode");
        state.calendarState.viewMode = mode;
        appInstance.renderActivePage();
      });
    });

    const monthNames = [
      "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
      "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    if (prevBtn && nextBtn) {
      prevBtn.addEventListener("click", () => {
        const { viewMode } = state.calendarState;
        if (viewMode === 'years') {
          state.calendarState.year -= 12;
        } else if (viewMode === 'months' || viewMode === 'fortnights') {
          state.calendarState.year -= 1;
        } else {
          let { month, year } = state.calendarState;
          if (month === 0) {
            month = 11;
            year -= 1;
          } else {
            month -= 1;
          }
          state.calendarState.month = month;
          state.calendarState.year = year;
        }
        appInstance.renderActivePage();
      });

      nextBtn.addEventListener("click", () => {
        const { viewMode } = state.calendarState;
        if (viewMode === 'years') {
          state.calendarState.year += 12;
        } else if (viewMode === 'months' || viewMode === 'fortnights') {
          state.calendarState.year += 1;
        } else {
          let { month, year } = state.calendarState;
          if (month === 11) {
            month = 0;
            year += 1;
          } else {
            month += 1;
          }
          state.calendarState.month = month;
          state.calendarState.year = year;
        }
        appInstance.renderActivePage();
      });
    }

    if (headerTitle) {
      headerTitle.addEventListener("click", () => {
        const { viewMode } = state.calendarState;
        if (viewMode === 'days') {
          state.calendarState.viewMode = 'fortnights';
        } else if (viewMode === 'fortnights') {
          state.calendarState.viewMode = 'months';
        } else if (viewMode === 'months') {
          state.calendarState.viewMode = 'years';
        }
        appInstance.renderActivePage();
      });
    }

    // Set view specific click triggers and modal actions
    const { viewMode } = state.calendarState;
    if (viewMode === 'years') {
      const cards = document.querySelectorAll(".calendar-year-card");
      cards.forEach(card => {
        card.addEventListener("click", () => {
          const y = parseInt(card.getAttribute("data-year"));
          const firstDayStr = `${y}-01-01`;
          const lastDayStr = `${y}-12-31`;
          
          CalendarPage.showChoiceModal(
            `Ano ${y}`,
            appInstance,
            firstDayStr,
            () => {
              state.txFilters = {
                search: '',
                type: 'all',
                account: 'all',
                status: 'all',
                member: 'all',
                showTrash: false,
                startDate: firstDayStr,
                endDate: lastDayStr
              };
              window.location.hash = '#transactions';
            },
            () => {
              state.calendarState.year = y;
              state.calendarState.viewMode = 'months';
              appInstance.renderActivePage();
            },
            "Ver Meses do Ano"
          );
        });
      });
    } else if (viewMode === 'months') {
      const cards = document.querySelectorAll(".calendar-month-card");
      cards.forEach(card => {
        card.addEventListener("click", () => {
          const m = parseInt(card.getAttribute("data-month"));
          const year = state.calendarState.year;
          const firstDayStr = `${year}-${String(m + 1).padStart(2, '0')}-01`;
          const lastDay = new Date(year, m + 1, 0).getDate();
          const lastDayStr = `${year}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
          
          CalendarPage.showChoiceModal(
            `${monthNames[m]} de ${year}`,
            appInstance,
            firstDayStr,
            () => {
              state.txFilters = {
                search: '',
                type: 'all',
                account: 'all',
                status: 'all',
                member: 'all',
                showTrash: false,
                startDate: firstDayStr,
                endDate: lastDayStr
              };
              window.location.hash = '#transactions';
            },
            () => {
              state.calendarState.month = m;
              state.calendarState.viewMode = 'fortnights';
              appInstance.renderActivePage();
            },
            "Ver Quinzenas do Mês"
          );
        });
      });
    } else if (viewMode === 'fortnights') {
      const activeTxs = app.getActiveTransactions();
      const fCards = document.querySelectorAll(".calendar-fortnight-card");
      fCards.forEach(card => {
        card.addEventListener("click", () => {
          const startDateStr = card.getAttribute("data-start");
          const endDateStr = card.getAttribute("data-end");
          const label = card.getAttribute("data-label");
          
          const qTxs = activeTxs.filter(t => t.date >= startDateStr && t.date <= endDateStr);
          let income = 0;
          let expense = 0;
          qTxs.forEach(t => {
            if (t.amount > 0) income += t.amount;
            else expense += Math.abs(t.amount);
          });
          
          const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, startDateStr, endDateStr);
          const balance = dailyBalances[endDateStr]?.balance || 0;

          const dayDataSummary = {
            income,
            expense,
            balance,
            transactions: qTxs
          };

          CalendarPage.showChoiceModal(
            label,
            appInstance,
            startDateStr,
            () => {
              state.txFilters = {
                search: '',
                type: 'all',
                account: 'all',
                status: 'all',
                member: 'all',
                showTrash: false,
                startDate: startDateStr,
                endDate: endDateStr
              };
              window.location.hash = '#transactions';
            },
            () => {
              const m = parseInt(startDateStr.split('-')[1], 10) - 1;
              state.calendarState.month = m;
              state.calendarState.viewMode = 'days';
              appInstance.renderActivePage();
            },
            "Ver Dias do Mês",
            dayDataSummary
          );
        });
      });
    } else {
      const days = document.querySelectorAll(".calendar-day[data-date]");
      days.forEach(dayCell => {
        dayCell.addEventListener("click", (e) => {
          if (e.target.closest(".day-popover")) return;
          const dateStr = dayCell.getAttribute("data-date");
          const parts = dateStr.split('-');
          const formattedTitle = `${parts[2]}/${parts[1]}/${parts[0]}`;
          
          const activeTxs = app.getActiveTransactions();
          const dayTxs = activeTxs.filter(t => t.date === dateStr);
          let income = 0;
          let expense = 0;
          dayTxs.forEach(t => {
            if (t.amount > 0) income += t.amount;
            else expense += Math.abs(t.amount);
          });
          
          const dailyBalances = FinancialEngine.calculateDailyBalances(app.accounts, activeTxs, dateStr, dateStr);
          const balance = dailyBalances[dateStr]?.balance || 0;

          const dayDataSummary = {
            income,
            expense,
            balance,
            transactions: dayTxs
          };

          CalendarPage.showChoiceModal(
            formattedTitle,
            appInstance,
            dateStr,
            () => {
              state.txFilters = {
                search: '',
                type: 'all',
                account: 'all',
                status: 'all',
                member: 'all',
                showTrash: false,
                startDate: dateStr,
                endDate: dateStr
              };
              window.location.hash = '#transactions';
            },
            null,
            "",
            dayDataSummary
          );
        });
      });
    }
  }
}
