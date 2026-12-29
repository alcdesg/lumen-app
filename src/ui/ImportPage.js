class ImportPage {
  static _buildDefaultState() {
    return {
      status: 'idle',
      sourceType: 'csv', // 'csv' | 'ofx'
      errors: [],
      transactions: [],
      filename: '',
      fileText: '',
      ofxMeta: {},
      ofxAccountName: '',
      ofxMember: 'Casal',
      ofxCategoryOverrides: {} // rowNum -> categoryName
    };
  }

  static render(app, state) {
    const today = new Date().toLocaleDateString('en-CA');
    const canEdit = app.canEdit();
    const importState = { ...this._buildDefaultState(), ...(state.importState || {}) };
    state.importState = importState;

    let mainViewHtml = '';

    if (!canEdit) {
      mainViewHtml = `
        <div class="section-card" style="margin-bottom: 24px;">
          <h3>Importação de Extrato (CSV / OFX)</h3>
          <p style="font-size: 13px; color: var(--text-muted); margin-top: 8px;">
            Modo somente leitura: seu perfil (Leitor) não possui permissão para importar extratos ou reverter lotes.
          </p>
        </div>
      `;
    } else if (importState.status === 'idle') {
      mainViewHtml = `
        <div class="dropzone-card" id="csv-dropzone" style="margin-bottom: 24px;">
          <svg class="dropzone-icon" viewBox="0 0 24 24"><path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z"/></svg>
          <h3>Importar Extrato Bancário (OFX) ou Planilha (CSV)</h3>
          <p>Arraste e solte um arquivo <strong>.ofx</strong> (Itaú, Nubank, Bradesco, BB, Santander, Inter...) ou <strong>.csv</strong> aqui, ou clique para selecionar</p>
          <input type="file" id="csv-file-input" class="file-input" accept=".csv,.ofx,.qfx">
        </div>

        <!-- Quick Actions & Format Guide -->
        <div class="section-card" style="margin-bottom: 24px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
            <h4 style="font-size:13px; text-transform:uppercase; color:var(--text-secondary); margin:0;">
              Formatos Suportados (OFX Bancário & Modelo CSV)
            </h4>
            <button type="button" id="btn-download-csv-template" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;">
              📥 Baixar Modelo CSV (Excel)
            </button>
          </div>

          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap:12px; margin-bottom:16px;">
            <div style="background:var(--bg-sidebar); border:1px solid var(--border-color); border-radius:8px; padding:12px; font-size:12px; color:var(--text-secondary); line-height:1.5;">
              <strong style="color:var(--accent-secondary);">🏦 Extrato OFX (.ofx / .qfx)</strong>
              <p style="margin:6px 0 0 0;">Baixe o extrato OFX no internet banking e solte acima. Na prévia você escolhe a conta, revisa as <strong>categorias sugeridas automaticamente</strong> (editáveis por linha), concilia previstos e evita duplicados.</p>
            </div>
            <div style="background:var(--bg-sidebar); border:1px solid var(--border-color); border-radius:8px; padding:12px; font-size:12px; color:var(--text-secondary); line-height:1.5;">
              <strong style="color:var(--color-income);">📊 Planilha CSV (.csv)</strong>
              <p style="margin:6px 0 0 0;">Separador <strong>ponto-e-vírgula (;)</strong> com decimais por <strong>vírgula (,)</strong> no padrão do Excel em português. Contas ou categorias novas são criadas automaticamente.</p>
            </div>
          </div>

          <div class="data-table-wrapper" style="margin-bottom:14px;">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:120px;">Coluna CSV</th>
                  <th style="width:110px;">Tipo</th>
                  <th>Descrição</th>
                  <th style="width:180px;">Exemplo</th>
                </tr>
              </thead>
              <tbody>
                <tr><td><strong>Data</strong></td><td>Data</td><td>Formato brasileiro ou ISO.</td><td><code>13/07/2026</code> ou <code>2026-07-13</code></td></tr>
                <tr><td><strong>Descricao</strong></td><td>Texto</td><td>Nome ou descrição da movimentação.</td><td><code>Supermercado Semanal</code></td></tr>
                <tr><td><strong>Valor</strong></td><td>Numérico</td><td>Negativo <strong>(-)</strong> para despesas, positivo para receitas.</td><td><code>-180,50</code> ou <code>4500,00</code></td></tr>
                <tr><td><strong>Categoria</strong></td><td>Texto</td><td>Classificação da movimentação.</td><td><code>Supermercado</code>, <code>Salário</code></td></tr>
                <tr><td><strong>Conta</strong></td><td>Texto</td><td>Nome da conta bancária no Lumen.</td><td><code>Conta Corrente</code></td></tr>
                <tr><td><strong>Responsável</strong></td><td>Opcional</td><td>Responsável pela movimentação (padrão: Casal).</td><td><code>Paula</code>, <code>Alcides</code>, <code>Casal</code></td></tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (importState.status === 'validating') {
      const isOfx = importState.sourceType === 'ofx';
      const activeAccounts = app.accounts.filter(a => a.is_active).sort((a, b) => a.name.localeCompare(b.name));
      const members = app.getMemberOptions();

      if (isOfx && (!importState.ofxAccountName || !activeAccounts.some(a => normalizeName(a.name) === normalizeName(importState.ofxAccountName)))) {
        importState.ofxAccountName = activeAccounts.length > 0 ? activeAccounts[0].name : '';
      }

      const hasBlockingErrors = isOfx
        ? (importState.errors.length > 0 && importState.transactions.length === 0)
        : (importState.errors.length > 0);
      const hasPartialErrors = isOfx && importState.errors.length > 0 && importState.transactions.length > 0;
      const missingOfxAccount = isOfx && !importState.ofxAccountName;

      let alertBanner = '';
      if (hasBlockingErrors) {
        alertBanner = `
          <div class="errors-box">
            <h4>Inconsistências Encontradas (${importState.errors.length})</h4>
            <ul class="errors-list">
              ${importState.errors.map(err => `<li>• ${escapeHtml(err)}</li>`).join('')}
            </ul>
          </div>
        `;
      } else if (hasPartialErrors) {
        alertBanner = `
          <div class="errors-box" style="border-color: var(--color-warning); background: var(--color-warning-bg);">
            <h4 style="color: var(--color-warning);">Aviso: ${importState.errors.length} item(ns) ignorado(s) na leitura; ${importState.transactions.length} pronto(s) para revisão</h4>
            <ul class="errors-list">
              ${importState.errors.slice(0, 10).map(err => `<li>• ${escapeHtml(err)}</li>`).join('')}
            </ul>
          </div>
        `;
      } else {
        alertBanner = `
          <div style="background-color: var(--color-income-bg); border: 1px solid hsla(142, 69%, 58%, 0.15); border-radius: var(--border-radius-md); padding: 14px 16px; color: var(--color-income); font-weight: 500; font-size: 13px;">
            ✓ ${isOfx ? 'Extrato OFX lido com sucesso! Revise a conta e as categorias sugeridas antes de confirmar.' : 'Planilha validada com sucesso! Nenhuma inconsistência encontrada.'}
          </div>
        `;
      }

      // OFX Context Bar (Account picker, Default member, Statement Ledger Balance)
      let ofxControlsHtml = '';
      if (isOfx && !hasBlockingErrors) {
        const meta = importState.ofxMeta || {};
        const ledgerBadge = (meta.ledgerBalance !== null && meta.ledgerBalance !== undefined)
          ? `<div style="font-size:12px; color:var(--text-secondary); background:var(--bg-card); padding:6px 10px; border-radius:6px; border:1px solid var(--border-color);">
               Saldo final no extrato: <strong style="color:var(--text-main);">${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(meta.ledgerBalance)}</strong>${meta.ledgerDate ? ` em ${meta.ledgerDate.split('-').reverse().join('/')}` : ''}
             </div>`
          : '';

        ofxControlsHtml = `
          <div style="display:flex; flex-wrap:wrap; gap:12px; align-items:flex-end; background:var(--bg-sidebar); border:1px solid var(--border-color); border-radius:8px; padding:12px 14px;">
            <div style="display:flex; flex-direction:column; gap:4px; min-width:200px; flex:1;">
              <label for="ofx-target-account" style="font-size:11px; font-weight:700; color:var(--text-secondary); text-transform:uppercase;">Conta de Destino (OFX)*</label>
              <select id="ofx-target-account" style="padding:8px; border-radius:6px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:13px;">
                ${activeAccounts.length === 0
                  ? `<option value="">-- Cadastre uma conta primeiro --</option>`
                  : activeAccounts.map(a => `<option value="${escapeHtml(a.name)}" ${normalizeName(a.name) === normalizeName(importState.ofxAccountName) ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('')}
              </select>
            </div>
            <div style="display:flex; flex-direction:column; gap:4px; min-width:170px;">
              <label for="ofx-default-member" style="font-size:11px; font-weight:700; color:var(--text-secondary); text-transform:uppercase;">Responsável Padrão</label>
              <select id="ofx-default-member" style="padding:8px; border-radius:6px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:13px;">
                ${members.map(m => `<option value="${escapeHtml(m)}" ${m === importState.ofxMember ? 'selected' : ''}>${escapeHtml(m === 'Casal' ? 'Casal (Compartilhado)' : m)}</option>`).join('')}
              </select>
            </div>
            ${ledgerBadge}
          </div>
          ${missingOfxAccount ? `<div style="font-size:12px; color:var(--color-expense); font-weight:600;">⚠️ Cadastre ao menos uma conta em <a href="#accounts" style="color:var(--accent-secondary);">Contas & Categorias</a> para importar este extrato OFX.</div>` : ''}
        `;
      }

      let previewTableRows = '';
      if (!hasBlockingErrors) {
        const alreadyMatched = [];
        const alreadyMatchedDuplicate = [];
        const activeExpCats = app.categories.filter(c => c.is_active && c.type === 'expense').sort((a, b) => a.name.localeCompare(b.name));
        const activeIncCats = app.categories.filter(c => c.is_active && c.type === 'income').sort((a, b) => a.name.localeCompare(b.name));

        importState.transactions.forEach(rawRow => {
          const row = isOfx
            ? { ...rawRow, accountName: importState.ofxAccountName, member: importState.ofxMember || 'Casal' }
            : rawRow;

          const expectedType = row.amount > 0 ? 'income' : 'expense';
          const formattedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(row.amount));
          const amountClass = row.amount > 0 ? 'amount-in' : 'amount-out';
          const sign = row.amount > 0 ? '+' : '-';
          const formattedDate = row.date.split('-').reverse().join('/');
          const rowMember = row.member || 'Casal';

          let memberBadge = '';
          if (rowMember === 'Paula') {
            memberBadge = `<span class="badge" style="background-color:hsla(320, 80%, 60%, 0.15); color:hsl(320, 80%, 75%); border:1px solid hsla(320, 80%, 60%, 0.25);">Paula</span>`;
          } else if (rowMember === 'Alcides') {
            memberBadge = `<span class="badge" style="background-color:hsla(200, 85%, 55%, 0.15); color:hsl(200, 85%, 70%); border:1px solid hsla(200, 85%, 55%, 0.25);">Alcides</span>`;
          } else if (rowMember === 'Casal') {
            memberBadge = `<span class="badge" style="background-color:var(--bg-base); color:var(--text-secondary); border:1px solid var(--border-color);">Casal</span>`;
          } else {
            memberBadge = `<span class="badge" style="background-color:rgba(110, 68, 255, 0.14); color:var(--accent-secondary); border:1px solid rgba(110, 68, 255, 0.28);">${escapeHtml(rowMember)}</span>`;
          }

          const rowMonth = row.date.substring(0, 7);
          const rowAcc = app.accounts.find(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
          const monthPlannedTxs = app.getActiveTransactions().filter(t => {
            if (t.status !== 'planned' || t.transfer_group_id) return false;
            if (!rowAcc || t.account_id !== rowAcc.id) return false;
            if (Math.sign(Number(t.amount)) !== Math.sign(Number(row.amount))) return false;
            return t.date.substring(0, 7) === rowMonth;
          });

          const matchOpts = { ignoreCategory: isOfx };
          const matchedPlanned = app.findMatchingPlannedTransaction(row, alreadyMatched, matchOpts);
          const matchedDuplicate = row.isIntraFileDuplicate
            ? { description: row.description, id: `intra-${row.row}` }
            : app.findMatchingDuplicateTransaction(row, today, alreadyMatchedDuplicate, matchOpts);

          let actionCell = '';
          let descSubtitle = '';

          if (matchedPlanned) {
            alreadyMatched.push(matchedPlanned.id);
            const rowAmount = Number(row.amount);
            const tAmount = Number(matchedPlanned.amount || 0);
            const tolerance = Math.abs(rowAmount) * 0.20;
            const isDiscrepant = Math.abs(tAmount - rowAmount) > tolerance;
            const formattedPlannedAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(tAmount));
            const safeMatchedDesc = escapeHtml(matchedPlanned.description);

            descSubtitle = isDiscrepant
              ? `<div style="font-size:10px; color:hsl(35, 90%, 60%); margin-top:2px; font-weight:700;">⚠️ Substitui (Valor divergente): ${safeMatchedDesc} (${formattedPlannedAmount})</div>`
              : `<div style="font-size:10px; color:var(--accent-secondary); margin-top:2px;">🔗 Substitui: ${safeMatchedDesc} (Previsto) — desmarque para importar como novo</div>`;

            actionCell = `
              <div style="display:flex; flex-direction:column; gap:4px; align-items:center;">
                <input type="checkbox" class="reconcile-checkbox" data-row-num="${row.row}" data-planned-id="${escapeHtml(matchedPlanned.id)}" checked style="cursor:pointer; width:16px; height:16px; accent-color:var(--accent-secondary);">
                <span style="font-size:9px; color:var(--accent-secondary); font-weight:600;">Substituir</span>
              </div>
            `;
          } else if (matchedDuplicate) {
            if (!row.isIntraFileDuplicate) alreadyMatchedDuplicate.push(matchedDuplicate.id);
            descSubtitle = `<div style="font-size:10px; color:var(--color-expense); margin-top:2px; font-weight:700;">⚠️ ${row.isIntraFileDuplicate ? 'Duplicado no mesmo arquivo (FITID)' : 'Já Importado (Duplicado?)'}: ${escapeHtml(matchedDuplicate.description)} (${formattedAmount})</div>`;
            actionCell = `
              <div style="display:flex; flex-direction:column; gap:4px; align-items:center;">
                <input type="checkbox" class="import-row-checkbox" data-row-num="${row.row}" style="cursor:pointer; width:16px; height:16px; accent-color:var(--color-expense);">
                <span style="font-size:9px; color:var(--color-expense); font-weight:600;">Pular</span>
              </div>
            `;
          } else if (monthPlannedTxs.length > 0) {
            const availableCandidates = monthPlannedTxs.filter(c => !alreadyMatched.includes(c.id));
            if (availableCandidates.length > 0) {
              actionCell = `
                <div style="display:flex; align-items:center; gap:6px;">
                  <input type="checkbox" class="import-row-checkbox" data-row-num="${row.row}" checked style="cursor:pointer; width:14px; height:14px; accent-color:var(--color-income);">
                  <select class="reconcile-select" data-row-num="${row.row}" style="font-size: 11px; padding: 4px; border: 1px solid var(--border-color); background-color: var(--bg-sidebar); color: var(--text-secondary); border-radius: 4px; width: 140px; cursor: pointer;">
                    <option value="">-- Novo (Vincular?) --</option>
                    ${availableCandidates.map(c => {
                      const fmtCVal = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(Math.abs(c.amount));
                      const cDate = c.date.split('-').reverse().slice(0, 2).join('/');
                      return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.description)} (${cDate} - ${fmtCVal})</option>`;
                    }).join('')}
                  </select>
                </div>
              `;
            } else {
              actionCell = `
                <div style="display:flex; flex-direction:column; gap:4px; align-items:center;">
                  <input type="checkbox" class="import-row-checkbox" data-row-num="${row.row}" checked style="cursor:pointer; width:16px; height:16px; accent-color:var(--color-income);">
                  <span style="font-size:9px; color:var(--color-income); font-weight:600;">Novo</span>
                </div>
              `;
            }
          } else {
            actionCell = `
              <div style="display:flex; flex-direction:column; gap:4px; align-items:center;">
                <input type="checkbox" class="import-row-checkbox" data-row-num="${row.row}" checked style="cursor:pointer; width:16px; height:16px; accent-color:var(--color-income);">
                <span style="font-size:9px; color:var(--color-income); font-weight:600;">Novo</span>
              </div>
            `;
          }

          // Category cell: static tag for CSV, smart editable dropdown for OFX
          let categoryCellHtml = '';
          if (isOfx) {
            const suggestion = app.suggestCategoryForStatementRow(row, { matchedPlanned });
            const chosenCatName = importState.ofxCategoryOverrides[row.row] || suggestion.categoryName;
            const catPool = expectedType === 'income' ? activeIncCats : activeExpCats;
            const optionNames = catPool.map(c => c.name);
            if (!optionNames.some(n => normalizeName(n) === normalizeName(chosenCatName))) {
              optionNames.push(chosenCatName);
            }
            const reasonTag = importState.ofxCategoryOverrides[row.row]
              ? 'Manual'
              : (suggestion.reason === 'planned' ? 'Planejado' : (suggestion.reason === 'history' ? 'Histórico' : (suggestion.reason === 'keyword' ? 'Sugerida' : 'Padrão')));

            categoryCellHtml = `
              <div style="display:flex; flex-direction:column; gap:2px;">
                <select class="ofx-row-category-select" data-row-num="${row.row}" style="font-size:11px; padding:4px 6px; border-radius:4px; background:var(--bg-sidebar); border:1px solid var(--border-color); color:var(--text-main); max-width:160px;">
                  ${optionNames.map(n => `<option value="${escapeHtml(n)}" ${normalizeName(n) === normalizeName(chosenCatName) ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
                </select>
                <span style="font-size:9px; color:var(--text-muted);">${reasonTag}</span>
              </div>
            `;
          } else {
            const catExists = app.categories.some(c => normalizeName(c.name) === normalizeName(row.categoryName) && c.type === expectedType && c.is_active);
            categoryCellHtml = `
              <span class="account-tag" style="background-color: var(--bg-base); border: 1px solid var(--border-color);">
                ${escapeHtml(row.categoryName)} ${!catExists ? '<span style="color:var(--accent-primary); font-size:9px; font-weight:700;">(Nova)</span>' : ''}
              </span>
            `;
          }

          const accExists = app.accounts.some(a => normalizeName(a.name) === normalizeName(row.accountName) && a.is_active);
          previewTableRows += `
            <tr>
              <td style="text-align: center; vertical-align: middle;">${actionCell}</td>
              <td>L${row.row}</td>
              <td>${formattedDate}</td>
              <td>
                <div style="font-weight:600;">${escapeHtml(row.description)}</div>
                ${descSubtitle}
              </td>
              <td>
                <span class="account-tag" style="background-color: var(--bg-base); border: 1px solid var(--border-color);">
                  ${escapeHtml(row.accountName || '—')} ${(!isOfx && !accExists) ? '<span style="color:var(--accent-secondary); font-size:9px; font-weight:700;">(Nova)</span>' : ''}
                </span>
              </td>
              <td>${categoryCellHtml}</td>
              <td>${memberBadge}</td>
              <td class="${amountClass}" style="font-weight: 700; font-family: 'Inter', sans-serif;">
                ${sign}${formattedAmount}
              </td>
            </tr>
          `;
        });
      }

      mainViewHtml = `
        <div class="validation-card section-card">
          <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:12px; flex-wrap:wrap; gap:8px;">
            <h3>Visualização de Lote (${isOfx ? 'OFX' : 'CSV'}): ${escapeHtml(importState.filename)}</h3>
            <span class="badge ${hasBlockingErrors ? 'badge-planned' : 'badge-confirmed'}">${importState.transactions.length} movimentações</span>
          </div>

          ${alertBanner}
          ${ofxControlsHtml}

          ${!hasBlockingErrors ? `
            <h4 style="font-size: 12px; text-transform: uppercase; color: var(--text-secondary);">Pré-visualização dos lançamentos</h4>
            <div class="preview-table-box">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width: 70px; text-align: center;">Conciliar ${HelpHint.render('Marque para associar este lançamento a um planejado ou desmarque para pular registros duplicados.', 'top')}</th>
                    <th style="width: 50px;">Linha</th>
                    <th style="width: 100px;">Data</th>
                    <th>Descrição</th>
                    <th style="width: 145px;">Conta</th>
                    <th style="width: 170px;">Categoria</th>
                    <th style="width: 105px;">Responsável</th>
                    <th style="width: 125px;">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  ${previewTableRows}
                </tbody>
              </table>
            </div>
          ` : ''}

          <div class="validation-actions">
            <button class="btn btn-secondary" id="import-cancel-btn">Descartar Lote</button>
            ${(!hasBlockingErrors && !missingOfxAccount) ? `<button class="btn btn-primary" id="import-confirm-btn">Confirmar Importação</button>` : ''}
          </div>
        </div>
      `;
    }

    // 2. Render Import Batches History list
    let historyRows = '';
    const batches = app.batches || [];
    const sortedBatches = [...batches].sort((a, b) => b.imported_at.localeCompare(a.imported_at));

    if (sortedBatches.length === 0) {
      historyRows = `
        <tr>
          <td colspan="5" class="empty-state" style="padding: 24px;">
            Nenhum lote importado anteriormente.
          </td>
        </tr>
      `;
    } else {
      sortedBatches.forEach(b => {
        const importDate = new Date(b.imported_at);
        const formattedDate = `${String(importDate.getDate()).padStart(2, '0')}/${String(importDate.getMonth() + 1).padStart(2, '0')}/${importDate.getFullYear()} às ${String(importDate.getHours()).padStart(2, '0')}:${String(importDate.getMinutes()).padStart(2, '0')}`;
        let statusBadge = '';
        let actionBtn = '';
        if (b.status === 'active') {
          statusBadge = `<span class="badge badge-confirmed">Importado</span>`;
          actionBtn = canEdit
            ? `<button class="btn btn-danger rollback-batch-btn" data-batch-id="${escapeHtml(b.id)}" style="padding: 4px 8px; font-size:11px;">Reverter</button>`
            : `<span style="font-size:11px; color:var(--text-muted);">Leitura</span>`;
        } else {
          statusBadge = `<span class="badge badge-planned" style="background-color:rgba(180,50,50,0.15); color:hsl(350, 40%, 65%);">Revertido</span>`;
          actionBtn = `<span style="font-size:11px; color:var(--text-muted);">Já Revertido</span>`;
        }

        historyRows += `
          <tr>
            <td style="font-weight:600;">${formattedDate}</td>
            <td>${escapeHtml(b.filename)}</td>
            <td>${(b.transaction_ids || []).length}</td>
            <td>${statusBadge}</td>
            <td style="text-align: right;">${actionBtn}</td>
          </tr>
        `;
      });
    }

    return `
      <div class="import-grid animate-fade-in">
        ${mainViewHtml}
        <div class="section-card">
          <h3 style="border-bottom: 1px solid var(--border-color); padding-bottom: 12px; margin-bottom: 16px;">Lotes de Importação ${HelpHint.render('Histórico de extratos CSV e OFX importados. Você pode reverter qualquer lote em 1 clique para excluir suas transações e restaurar os previstos originais.', 'top')}</h3>
          <div class="data-table-wrapper">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width: 200px;">Data da Importação</th>
                  <th>Arquivo</th>
                  <th style="width: 100px;">Transações</th>
                  <th style="width: 120px;">Status</th>
                  <th style="width: 120px; text-align: right;">Ações</th>
                </tr>
              </thead>
              <tbody>
                ${historyRows}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const dropzone = document.getElementById("csv-dropzone");
    const fileInput = document.getElementById("csv-file-input");
    const cancelBtn = document.getElementById("import-cancel-btn");
    const confirmBtn = document.getElementById("import-confirm-btn");
    const btnTemplate = document.getElementById("btn-download-csv-template");
    const todayStr = new Date().toLocaleDateString('en-CA');

    if (btnTemplate) {
      btnTemplate.addEventListener("click", () => {
        const rawAcc = (app.accounts.find(a => a.is_active) || { name: 'Conta Corrente' }).name;
        const defaultAcc = /[;"\r\n]/.test(rawAcc) ? `"${rawAcc.replace(/"/g, '""')}"` : rawAcc;
        const template = [
          'Data;Descricao;Valor;Categoria;Conta;Responsável',
          `05/01/2027;Salário Mensal;5000,00;Salário;${defaultAcc};Casal`,
          `10/01/2027;Aluguel Mensal;-2200,00;Moradia;${defaultAcc};Casal`,
          `12/01/2027;Supermercado Semanal;-345,90;Supermercado;${defaultAcc};Casal`
        ].join('\r\n');
        const blob = new Blob(['\uFEFF' + template], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'modelo-importacao-lumen.csv';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }

    const processCsvText = (text, filename) => {
      const parsed = CsvParser.parse(text);
      state.importState = {
        ...this._buildDefaultState(),
        status: 'validating',
        sourceType: 'csv',
        filename,
        fileText: text,
        errors: parsed.errors,
        transactions: parsed.transactions
      };
      appInstance.renderActivePage();
    };

    const processOfxBuffer = (arrayBuffer, filename) => {
      const text = OfxParser.decodeBuffer(arrayBuffer);
      const defaultAcc = (app.accounts.find(a => a.is_active) || { name: '' }).name;
      const parsed = OfxParser.parse(text, { accountName: defaultAcc, member: 'Casal' });
      state.importState = {
        ...this._buildDefaultState(),
        status: 'validating',
        sourceType: 'ofx',
        filename,
        fileText: text,
        errors: parsed.errors,
        transactions: parsed.transactions,
        ofxMeta: parsed.meta || {},
        ofxAccountName: defaultAcc,
        ofxMember: 'Casal',
        ofxCategoryOverrides: {}
      };
      appInstance.renderActivePage();
    };

    const handleFile = (file) => {
      const lowerName = (file.name || '').toLowerCase();
      if (lowerName.endsWith('.ofx') || lowerName.endsWith('.qfx')) {
        const reader = new FileReader();
        reader.onload = (e) => processOfxBuffer(e.target.result, file.name);
        reader.readAsArrayBuffer(file);
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target.result;
        if (text.includes('\ufffd')) {
          const retryReader = new FileReader();
          retryReader.onload = (evt) => processCsvText(evt.target.result, file.name);
          retryReader.readAsText(file, "ISO-8859-1");
        } else {
          processCsvText(text, file.name);
        }
      };
      reader.readAsText(file, "UTF-8");
    };

    if (dropzone) {
      dropzone.addEventListener("click", () => fileInput.click());
      dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("dragover"); });
      dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
      dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
        const file = e.dataTransfer.files[0];
        if (file) handleFile(file);
      });
      fileInput.addEventListener("change", () => {
        const file = fileInput.files[0];
        if (file) handleFile(file);
      });
    }

    // OFX context controls
    const ofxAccSelect = document.getElementById("ofx-target-account");
    if (ofxAccSelect) {
      ofxAccSelect.addEventListener("change", () => {
        state.importState.ofxAccountName = ofxAccSelect.value;
        appInstance.renderActivePage();
      });
    }
    const ofxMemSelect = document.getElementById("ofx-default-member");
    if (ofxMemSelect) {
      ofxMemSelect.addEventListener("change", () => {
        state.importState.ofxMember = ofxMemSelect.value;
        appInstance.renderActivePage();
      });
    }
    document.querySelectorAll(".ofx-row-category-select").forEach(sel => {
      sel.addEventListener("change", () => {
        const rowNum = Number(sel.getAttribute("data-row-num"));
        state.importState.ofxCategoryOverrides[rowNum] = sel.value;
        if (sel.nextElementSibling) {
          sel.nextElementSibling.textContent = 'Manual';
        }
      });
    });

    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        state.importState = this._buildDefaultState();
        appInstance.renderActivePage();
      });
    }

    if (confirmBtn) {
      let submittingImport = false;
      confirmBtn.addEventListener("click", async () => {
        if (submittingImport) return;
        const importState = state.importState;
        const filename = importState.filename;
        const isOfx = importState.sourceType === 'ofx';

        const reconciliations = {};
        const ignoredRowNums = [];

        document.querySelectorAll(".reconcile-checkbox").forEach(cb => {
          const rowNum = Number(cb.getAttribute("data-row-num"));
          if (cb.checked) reconciliations[rowNum] = cb.getAttribute("data-planned-id");
        });

        document.querySelectorAll(".import-row-checkbox").forEach(cb => {
          const rowNum = Number(cb.getAttribute("data-row-num"));
          if (!cb.checked) ignoredRowNums.push(rowNum);
        });

        document.querySelectorAll(".reconcile-select").forEach(sel => {
          const rowNum = Number(sel.getAttribute("data-row-num"));
          if (sel.value) {
            reconciliations[rowNum] = sel.value;
            const idx = ignoredRowNums.indexOf(rowNum);
            if (idx > -1) ignoredRowNums.splice(idx, 1);
          }
        });

        submittingImport = true;
        const originalText = confirmBtn.textContent;
        confirmBtn.disabled = true;
        confirmBtn.textContent = "Importando...";

        try {
          let res;
          if (isOfx) {
            if (!importState.ofxAccountName) {
              throw new Error("Selecione uma conta de destino para o extrato OFX.");
            }
            const catByRow = new Map();
            document.querySelectorAll(".ofx-row-category-select").forEach(sel => {
              catByRow.set(Number(sel.getAttribute("data-row-num")), sel.value);
            });
            const finalRows = importState.transactions.map(r => ({
              ...r,
              accountName: importState.ofxAccountName,
              member: importState.ofxMember || 'Casal',
              categoryName: catByRow.get(r.row) || importState.ofxCategoryOverrides[r.row] || (r.amount > 0 ? 'Receitas Diversas' : 'Outros')
            }));
            res = await app.importStructuredRows(finalRows, filename, todayStr, reconciliations, ignoredRowNums);
          } else {
            res = await app.importTransactions(importState.fileText, filename, todayStr, reconciliations, ignoredRowNums);
          }

          if (res.success) {
            alert(`Lote "${filename}" importado com sucesso! ${res.count} transações cadastradas.`);
            state.importState = this._buildDefaultState();
            if (typeof appInstance.updateTasksBadge === 'function') appInstance.updateTasksBadge();
            appInstance.renderActivePage();
          } else {
            alert("Erro durante importação: " + res.errors.join("\n"));
          }
        } catch (err) {
          alert(err.message);
        } finally {
          submittingImport = false;
          confirmBtn.disabled = false;
          confirmBtn.textContent = originalText;
        }
      });
    }

    document.querySelectorAll(".rollback-batch-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        const batchId = btn.getAttribute("data-batch-id");
        const batch = app.batches.find(b => b.id === batchId);
        if (!batch) return;

        if (confirm(`Atenção! Você deseja reverter a importação do lote "${batch.filename}"?\nIsso irá desativar todas as ${(batch.transaction_ids || []).length} transações importadas por este arquivo e restaurar eventuais previstos conciliados.`)) {
          btn.disabled = true;
          const origText = btn.textContent;
          btn.textContent = "Revertendo...";
          try {
            await app.rollbackImportBatch(batchId);
            alert("Lote revertido e saldos recalculados com sucesso!");
            if (typeof appInstance.updateTasksBadge === 'function') appInstance.updateTasksBadge();
            appInstance.renderActivePage();
          } catch (err) {
            alert(err.message);
            btn.disabled = false;
            btn.textContent = origText;
          }
        }
      });
    });
  }
}
