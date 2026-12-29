class HistoryPage {
  static render(app, state) {
    if (!state.historyLimit) state.historyLimit = 50;

    // Sort by updated_at DESC, breaking ties deterministically by version DESC
    const allVersions = [...app.transactions].sort((a, b) => {
      const timeCmp = (b.updated_at || '').localeCompare(a.updated_at || '');
      if (timeCmp !== 0) return timeCmp;
      return (b.version || 0) - (a.version || 0);
    });

    // Build fast lookup map for predecessor versions
    const versionMap = new Map();
    app.transactions.forEach(t => versionMap.set(`${t.id}-${t.version}`, t));

    const visibleVersions = allVersions.slice(0, state.historyLimit);
    const hasMore = allVersions.length > visibleVersions.length;

    let timelineHtml = '';

    if (allVersions.length === 0) {
      timelineHtml = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24"><path d="M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 0 9-4.03 9-9s-4.03-9-9-9z"/></svg>
          <h4>Sem histórico de auditoria</h4>
          <p>Nenhuma transação foi criada ou editada ainda.</p>
        </div>
      `;
    } else {
      timelineHtml = `<div class="history-flow">`;

      visibleVersions.forEach(txVer => {
        const importDate = new Date(txVer.updated_at);
        const formattedTime = isNaN(importDate.getTime())
          ? ''
          : `${String(importDate.getDate()).padStart(2, '0')}/${String(importDate.getMonth() + 1).padStart(2, '0')}/${importDate.getFullYear()} às ${String(importDate.getHours()).padStart(2, '0')}:${String(importDate.getMinutes()).padStart(2, '0')}`;

        let typeBadge = '';
        let markerClass = '';
        let detailText = '';
        const fmtAmount = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(txVer.amount));
        const sign = txVer.amount > 0 ? '+' : '-';
        const acc = app.accounts.find(a => a.id === txVer.account_id) || { name: 'Sem Conta' };
        const cat = app.categories.find(c => c.id === txVer.category_id) || { name: 'Sem Categoria' };
        const safeDesc = escapeHtml(txVer.description);
        const safeAcc = escapeHtml(acc.name);
        const safeCat = escapeHtml(cat.name);
        const prevVer = versionMap.get(`${txVer.id}-${txVer.version - 1}`);

        if (txVer.is_deleted) {
          typeBadge = `<span class="badge badge-planned" style="background-color: var(--color-expense-bg); color: var(--color-expense);">Exclusão</span>`;
          markerClass = 'marker-delete';
          detailText = `A movimentação "${safeDesc}" de valor ${sign}${fmtAmount} na conta "${safeAcc}" foi marcada como excluída (Versão ${txVer.version}).`;
        } else if (txVer.version === 1) {
          typeBadge = `<span class="badge badge-confirmed">Criação</span>`;
          markerClass = 'marker-create';
          const batchInfo = txVer.import_batch_id ? ` (Importada via planilha)` : '';
          detailText = `Nova movimentação "${safeDesc}" criada com valor ${sign}${fmtAmount} na conta "${safeAcc}" (${safeCat}) para o dia ${escapeHtml((txVer.date || '').split('-').reverse().join('/'))}${batchInfo}.`;
        } else if (prevVer && prevVer.is_deleted && !txVer.is_deleted) {
          typeBadge = `<span class="badge badge-confirmed" style="background-color: hsla(142, 69%, 58%, 0.15); color: var(--color-income);">Restauração</span>`;
          markerClass = 'marker-create';
          detailText = `A movimentação "${safeDesc}" (${sign}${fmtAmount} em "${safeAcc}") foi restaurada da lixeira na Versão ${txVer.version}.`;
        } else {
          typeBadge = `<span class="badge badge-planned">Edição</span>`;
          markerClass = 'marker-update';

          const changes = [];
          if (prevVer) {
            if (prevVer.description !== txVer.description) {
              changes.push(`Descrição: de "${escapeHtml(prevVer.description)}" para "${safeDesc}"`);
            }
            if (prevVer.amount !== txVer.amount) {
              const prevAmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Math.abs(prevVer.amount));
              changes.push(`Valor: de ${prevVer.amount > 0 ? '+' : '-'}${prevAmt} para ${sign}${fmtAmount}`);
            }
            if (prevVer.date !== txVer.date) {
              changes.push(`Data: de ${escapeHtml((prevVer.date || '').split('-').reverse().join('/'))} para ${escapeHtml((txVer.date || '').split('-').reverse().join('/'))}`);
            }
            if (prevVer.account_id !== txVer.account_id) {
              const prevAcc = app.accounts.find(a => a.id === prevVer.account_id) || { name: 'Sem Conta' };
              changes.push(`Conta: de "${escapeHtml(prevAcc.name)}" para "${safeAcc}"`);
            }
            if (prevVer.category_id !== txVer.category_id) {
              const prevCat = app.categories.find(c => c.id === prevVer.category_id) || { name: 'Sem Categoria' };
              changes.push(`Categoria: de "${escapeHtml(prevCat.name)}" para "${safeCat}"`);
            }
            if (prevVer.member !== txVer.member) {
              changes.push(`Responsável: de "${escapeHtml(prevVer.member || 'Casal')}" para "${escapeHtml(txVer.member || 'Casal')}"`);
            }
            if (prevVer.status !== txVer.status) {
              changes.push(`Status: de "${prevVer.status === 'confirmed' ? 'Realizado' : 'Previsto'}" para "${txVer.status === 'confirmed' ? 'Realizado' : 'Previsto'}"`);
            }
          }

          detailText = `A movimentação "${safeDesc}" foi editada para a Versão ${txVer.version}.<br>` +
                       `<div class="log-detail">${changes.length > 0 ? changes.join('<br>') : 'Nenhuma alteração nos dados principais.'}</div>`;
        }

        const authorRaw = txVer.created_by_user ? String(txVer.created_by_user).trim() : '';
        const isViaMuse = authorRaw.toLowerCase().includes('(via muse)');
        const authorBadge = authorRaw
          ? (isViaMuse
            ? `<span class="badge" style="background: rgba(110, 68, 255, 0.16); color: var(--accent-secondary); border: 1px solid rgba(110, 68, 255, 0.35); font-size: 10px;">✨ ${escapeHtml(authorRaw)}</span>`
            : `<span style="font-size: 11px; color: var(--text-muted); font-family: monospace;">por ${escapeHtml(authorRaw)}</span>`)
          : '';

        timelineHtml += `
          <div class="log-item">
            <div class="log-marker ${markerClass}"></div>
            <div class="log-content">
              <div class="log-title">
                <span>Versão ${txVer.version} - ID Lógico: ${escapeHtml(txVer.id)}</span>
                <span class="log-time">${formattedTime}</span>
              </div>
              <div class="log-desc">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom: 6px; flex-wrap: wrap;">
                  ${typeBadge}
                  <strong style="color:var(--text-main); font-size:13px;">${safeDesc}</strong>
                  ${authorBadge}
                </div>
                <p style="line-height:1.4;">${detailText}</p>
              </div>
            </div>
          </div>
        `;
      });

      timelineHtml += `</div>`;

      if (hasMore) {
        timelineHtml += `
          <div style="text-align: center; margin-top: 20px;">
            <button type="button" id="history-load-more-btn" class="btn btn-secondary" style="font-size: 12px;">
              Carregar mais (${visibleVersions.length} de ${allVersions.length} registros exibidos)
            </button>
          </div>
        `;
      }
    }

    return `
      <div class="section-card animate-fade-in" style="max-width: 900px; margin: 0 auto;">
        <h3 style="border-bottom: 1px solid var(--border-color); padding-bottom: 12px; margin-bottom: 24px;">
          Histórico de Auditoria & Versionamento ${HelpHint.render('Registra todas as edições e exclusões de transações. Garante rastreabilidade total das movimentações financeiras do casal.', 'top')}
        </h3>
        <p style="color: var(--text-muted); font-size: 13px; margin-top: -16px; margin-bottom: 24px;">
          Toda alteração de lançamentos gera uma nova versão para manter a integridade histórica dos saldos projetados. 
          Exibindo ${visibleVersions.length} de ${allVersions.length} registros.
        </p>
        
        ${timelineHtml}
      </div>
    `;
  }

  static initEvents(app, state, appInstance) {
    const loadMoreBtn = document.getElementById("history-load-more-btn");
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener("click", () => {
        state.historyLimit = (state.historyLimit || 50) + 50;
        appInstance.renderActivePage();
      });
    }
  }
}
