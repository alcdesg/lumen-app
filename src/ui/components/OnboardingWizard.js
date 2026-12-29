/**
 * OnboardingWizard.js
 *
 * Guided 3-step Assisted Onboarding modal ("Sair do Zero"):
 *   Step 1: Accounts & Initial Balances
 *   Step 2: Suggested Couple Categories (editable chips + custom add)
 *   Step 3: Optional Initial Recurring Bills / Credit Cards -> Finish or Go to Import (CSV/OFX)
 *
 * Idempotent: skips already-existing accounts/categories by normalized name.
 * Auto-opens once per session when 0 active accounts exist, and can be launched anytime on demand.
 */
class OnboardingWizard {
  static _ensureOverlay() {
    let overlay = document.getElementById('lumen-onboarding-modal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'lumen-onboarding-modal';
      overlay.className = 'modal-overlay';
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  static open(app, appInstance) {
    if (!app.canEdit()) return;
    const overlay = this._ensureOverlay();

    const existingAccNorms = new Set(
      app.accounts.filter(a => a.is_active).map(a => normalizeName(a.name))
    );
    const existingCatKeys = new Set(
      app.categories.filter(c => c.is_active).map(c => `${c.type}::${normalizeName(c.name)}`)
    );

    const defaultAccSuggestions = [
      { name: 'Conta Corrente', initial_balance: '' },
      { name: 'Reserva / Poupança', initial_balance: '' }
    ].filter(a => !existingAccNorms.has(normalizeName(a.name)));

    const wizState = {
      step: 1,
      accounts: defaultAccSuggestions.length > 0
        ? defaultAccSuggestions
        : [{ name: '', initial_balance: '' }],
      selectedCategories: LumenApp.DEFAULT_ONBOARDING_CATEGORIES.map(c => ({
        name: c.name,
        type: c.type,
        alreadyExists: existingCatKeys.has(`${c.type}::${normalizeName(c.name)}`),
        checked: !existingCatKeys.has(`${c.type}::${normalizeName(c.name)}`)
      })),
      recurringItems: [
        { description: 'Salário', type: 'income', amount: '', due_day: 5, months: 3, category_name: 'Salário', member: 'Casal' },
        { description: 'Cartão de Crédito', type: 'expense', amount: '', due_day: 10, months: 3, category_name: 'Cartão de Crédito', member: 'Casal' }
      ],
      submitting: false
    };

    const closeModal = (markDismissed = true) => {
      if (markDismissed) {
        try { sessionStorage.setItem('lumen_onboarding_dismissed', '1'); } catch (_) {}
      }
      overlay.classList.remove('active');
      overlay.innerHTML = '';
      if (appInstance && typeof appInstance.flushPendingSyncIfIdle === 'function') {
        appInstance.flushPendingSyncIfIdle();
      }
    };

    const captureCurrentStepInputs = () => {
      if (wizState.step === 1) {
        const rows = overlay.querySelectorAll('.ob-acc-row');
        if (rows.length > 0) {
          wizState.accounts = Array.from(rows).map(r => ({
            name: (r.querySelector('.ob-acc-name')?.value || '').trim(),
            initial_balance: r.querySelector('.ob-acc-bal')?.value || ''
          }));
        }
      } else if (wizState.step === 2) {
        overlay.querySelectorAll('.ob-cat-cb').forEach(cb => {
          const idx = Number(cb.getAttribute('data-idx'));
          if (wizState.selectedCategories[idx] && !wizState.selectedCategories[idx].alreadyExists) {
            wizState.selectedCategories[idx].checked = cb.checked;
          }
        });
      } else if (wizState.step === 3) {
        const rows = overlay.querySelectorAll('.ob-rec-row');
        if (rows.length > 0) {
          wizState.recurringItems = Array.from(rows).map(r => ({
            description: (r.querySelector('.ob-rec-desc')?.value || '').trim(),
            type: r.querySelector('.ob-rec-type')?.value || 'expense',
            amount: r.querySelector('.ob-rec-amt')?.value || '',
            due_day: Number(r.querySelector('.ob-rec-day')?.value || 5),
            months: Number(r.querySelector('.ob-rec-months')?.value || 3),
            category_name: r.querySelector('.ob-rec-cat')?.value || '',
            member: r.querySelector('.ob-rec-member')?.value || 'Casal'
          }));
        }
      }
    };

    const getAvailableCategoryNames = (type) => {
      const names = new Set();
      app.categories.filter(c => c.is_active && c.type === type).forEach(c => names.add(c.name));
      wizState.selectedCategories
        .filter(c => (c.checked || c.alreadyExists) && c.type === type)
        .forEach(c => names.add(c.name));
      if (names.size === 0) names.add(type === 'income' ? 'Salário' : 'Contas Fixas');
      return Array.from(names).sort();
    };

    const renderStep = () => {
      const stepLabels = ['1. Contas', '2. Categorias', '3. Recorrentes / Extrato'];
      const stepperHtml = stepLabels.map((lbl, idx) => {
        const num = idx + 1;
        const active = wizState.step === num;
        const done = wizState.step > num;
        const bg = active ? 'var(--accent-primary)' : (done ? 'var(--color-income-bg)' : 'var(--bg-sidebar)');
        const color = active ? '#fff' : (done ? 'var(--color-income)' : 'var(--text-muted)');
        return `<div style="flex:1; text-align:center; padding:8px 10px; border-radius:6px; font-size:11px; font-weight:700; background:${bg}; color:${color}; border:1px solid var(--border-color);">${done ? '✓ ' : ''}${lbl}</div>`;
      }).join('');

      let bodyHtml = '';
      if (wizState.step === 1) {
        const existingCount = existingAccNorms.size;
        bodyHtml = `
          <p style="font-size: 13px; color: var(--text-secondary); margin: 0 0 12px 0; line-height: 1.5;">
            Cadastre suas contas bancárias ou reservas com o saldo inicial de hoje.${existingCount > 0 ? ` <strong>Você já possui ${existingCount} conta(s) ativa(s)</strong> — adicione novas abaixo ou avance direto.` : ''}
          </p>
          <div style="display:flex; flex-direction:column; gap:10px;" id="ob-accounts-list">
            ${wizState.accounts.map((acc, idx) => `
              <div class="ob-acc-row" style="display:grid; grid-template-columns: 1.5fr 1fr auto; gap:8px; align-items:center;">
                <input type="text" class="ob-acc-name" value="${escapeHtml(acc.name)}" placeholder="Ex: Conta Corrente, Nubank, Reserva" style="padding:8px 10px; border-radius:6px; background:var(--bg-sidebar); border:1px solid var(--border-color); color:var(--text-main); font-size:13px;">
                <input type="number" step="0.01" class="ob-acc-bal" value="${escapeHtml(String(acc.initial_balance))}" placeholder="Saldo inicial (R$)" style="padding:8px 10px; border-radius:6px; background:var(--bg-sidebar); border:1px solid var(--border-color); color:var(--text-main); font-size:13px;">
                <button type="button" class="btn btn-secondary ob-remove-acc" data-idx="${idx}" title="Remover linha" style="padding:6px 10px; font-size:12px;">×</button>
              </div>
            `).join('')}
          </div>
          <button type="button" class="btn btn-secondary" id="ob-add-acc-row" style="margin-top:10px; font-size:12px; padding:6px 12px;">+ Adicionar outra conta</button>
        `;
      } else if (wizState.step === 2) {
        const renderCatGroup = (type, title, color) => {
          const items = wizState.selectedCategories
            .map((c, idx) => ({ ...c, idx }))
            .filter(c => c.type === type);
          return `
            <div style="margin-bottom: 14px;">
              <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:${color}; margin-bottom:8px;">${title}</div>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                ${items.map(c => `
                  <label style="display:inline-flex; align-items:center; gap:6px; padding:6px 10px; border-radius:20px; border:1px solid var(--border-color); background:${c.alreadyExists ? 'rgba(255,255,255,0.03)' : 'var(--bg-sidebar)'}; font-size:12px; cursor:${c.alreadyExists ? 'default' : 'pointer'}; opacity:${c.alreadyExists ? '0.65' : '1'};">
                    <input type="checkbox" class="ob-cat-cb" data-idx="${c.idx}" ${(c.checked || c.alreadyExists) ? 'checked' : ''} ${c.alreadyExists ? 'disabled' : ''} style="width:14px; height:14px; accent-color:var(--accent-primary);">
                    <span>${escapeHtml(c.name)}</span>
                    ${c.alreadyExists ? '<span style="font-size:10px; color:var(--color-income);">(já existe)</span>' : ''}
                  </label>
                `).join('')}
              </div>
            </div>
          `;
        };
        bodyHtml = `
          <p style="font-size: 13px; color: var(--text-secondary); margin: 0 0 12px 0; line-height: 1.5;">
            Selecione o pacote de categorias sugeridas para começar organizado (você pode renomear ou criar novas quando quiser).
          </p>
          ${renderCatGroup('income', 'Receitas', 'var(--color-income)')}
          ${renderCatGroup('expense', 'Despesas', 'var(--color-expense)')}
          <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; border-top:1px solid var(--border-color); padding-top:12px;">
            <input type="text" id="ob-custom-cat-name" placeholder="Adicionar categoria personalizada..." style="flex:1; min-width:160px; padding:7px 10px; border-radius:6px; background:var(--bg-sidebar); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
            <select id="ob-custom-cat-type" style="padding:7px 10px; border-radius:6px; background:var(--bg-sidebar); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
              <option value="expense">Despesa</option>
              <option value="income">Receita</option>
            </select>
            <button type="button" class="btn btn-secondary" id="ob-add-custom-cat" style="padding:7px 12px; font-size:12px;">+ Incluir</button>
          </div>
        `;
      } else {
        const members = app.getMemberOptions();
        bodyHtml = `
          <p style="font-size: 13px; color: var(--text-secondary); margin: 0 0 12px 0; line-height: 1.5;">
            <strong>Opcional:</strong> lance suas contas fixas ou salário para ativar imediatamente a projeção de 30 dias (deixe o valor em branco para pular uma linha).
          </p>
          <div style="display:flex; flex-direction:column; gap:10px;" id="ob-rec-list">
            ${wizState.recurringItems.map((rec, idx) => {
              const catOpts = getAvailableCategoryNames(rec.type);
              return `
                <div class="ob-rec-row" style="display:grid; grid-template-columns: 1.3fr 0.8fr 0.9fr 0.6fr 0.6fr auto; gap:6px; align-items:center; background:var(--bg-sidebar); padding:8px; border-radius:8px; border:1px solid var(--border-color);">
                  <input type="text" class="ob-rec-desc" value="${escapeHtml(rec.description)}" placeholder="Descrição (ex: Aluguel)" style="padding:6px 8px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
                  <select class="ob-rec-type" data-idx="${idx}" style="padding:6px 6px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
                    <option value="expense" ${rec.type === 'expense' ? 'selected' : ''}>Despesa</option>
                    <option value="income" ${rec.type === 'income' ? 'selected' : ''}>Receita</option>
                  </select>
                  <input type="number" step="0.01" min="0" class="ob-rec-amt" value="${escapeHtml(String(rec.amount))}" placeholder="Valor R$" style="padding:6px 8px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
                  <input type="number" min="1" max="31" class="ob-rec-day" value="${rec.due_day}" title="Dia do mês" placeholder="Dia" style="padding:6px 6px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
                  <input type="number" min="1" max="12" class="ob-rec-months" value="${rec.months}" title="Quantos meses criar" placeholder="Meses" style="padding:6px 6px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-main); font-size:12px;">
                  <button type="button" class="btn btn-secondary ob-remove-rec" data-idx="${idx}" title="Remover" style="padding:4px 8px; font-size:12px;">×</button>
                  <select class="ob-rec-cat" style="grid-column: span 3; padding:5px 8px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-secondary); font-size:11px;">
                    ${catOpts.map(cn => `<option value="${escapeHtml(cn)}" ${normalizeName(cn) === normalizeName(rec.category_name) ? 'selected' : ''}>Categoria: ${escapeHtml(cn)}</option>`).join('')}
                  </select>
                  <select class="ob-rec-member" style="grid-column: span 3; padding:5px 8px; border-radius:4px; background:var(--bg-card); border:1px solid var(--border-color); color:var(--text-secondary); font-size:11px;">
                    ${members.map(m => `<option value="${escapeHtml(m)}" ${m === rec.member ? 'selected' : ''}>Responsável: ${escapeHtml(m)}</option>`).join('')}
                  </select>
                </div>
              `;
            }).join('')}
          </div>
          <button type="button" class="btn btn-secondary" id="ob-add-rec-row" style="margin-top:10px; font-size:12px; padding:6px 12px;">+ Adicionar outra recorrente</button>
        `;
      }

      overlay.innerHTML = `
        <div class="modal-card" style="max-width: 680px; width: 95%;">
          <div class="modal-header">
            <h3 style="margin:0;">✨ Assistente de Configuração Inicial</h3>
            <button type="button" class="close-modal-btn" id="ob-close-btn" title="Fechar">
              <svg viewBox="0 0 24 24" width="22" height="22"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" fill="currentColor"/></svg>
            </button>
          </div>
          <div style="display:flex; gap:8px; margin-bottom:18px;">
            ${stepperHtml}
          </div>
          <div>${bodyHtml}</div>
          <div class="form-actions" style="margin-top:20px; justify-content: space-between; flex-wrap: wrap; gap: 8px;">
            <div>
              ${wizState.step > 1
                ? `<button type="button" class="btn btn-secondary" id="ob-prev-btn">← Voltar</button>`
                : `<button type="button" class="btn btn-secondary" id="ob-skip-btn" style="font-size:12px;">Pular por enquanto</button>`}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              ${wizState.step < 3
                ? `<button type="button" class="btn btn-primary" id="ob-next-btn">Avançar →</button>`
                : `
                  <button type="button" class="btn btn-secondary" id="ob-finish-import-btn" ${wizState.submitting ? 'disabled' : ''}>Concluir e Importar Extrato</button>
                  <button type="button" class="btn btn-primary" id="ob-finish-btn" ${wizState.submitting ? 'disabled' : ''}>${wizState.submitting ? 'Salvando...' : 'Concluir Configuração'}</button>
                `}
            </div>
          </div>
        </div>
      `;

      // Bind step events
      overlay.querySelector('#ob-close-btn')?.addEventListener('click', () => closeModal(true));
      overlay.querySelector('#ob-skip-btn')?.addEventListener('click', () => closeModal(true));

      overlay.querySelector('#ob-prev-btn')?.addEventListener('click', () => {
        captureCurrentStepInputs();
        wizState.step = Math.max(1, wizState.step - 1);
        renderStep();
      });

      overlay.querySelector('#ob-next-btn')?.addEventListener('click', () => {
        captureCurrentStepInputs();
        wizState.step = Math.min(3, wizState.step + 1);
        renderStep();
      });

      // Step 1 events
      overlay.querySelector('#ob-add-acc-row')?.addEventListener('click', () => {
        captureCurrentStepInputs();
        wizState.accounts.push({ name: '', initial_balance: '' });
        renderStep();
      });
      overlay.querySelectorAll('.ob-remove-acc').forEach(btn => {
        btn.addEventListener('click', () => {
          captureCurrentStepInputs();
          const idx = Number(btn.getAttribute('data-idx'));
          wizState.accounts.splice(idx, 1);
          if (wizState.accounts.length === 0) wizState.accounts.push({ name: '', initial_balance: '' });
          renderStep();
        });
      });

      // Step 2 events
      overlay.querySelector('#ob-add-custom-cat')?.addEventListener('click', () => {
        captureCurrentStepInputs();
        const nameEl = overlay.querySelector('#ob-custom-cat-name');
        const typeEl = overlay.querySelector('#ob-custom-cat-type');
        const clean = (nameEl?.value || '').trim();
        const type = typeEl?.value === 'income' ? 'income' : 'expense';
        if (!clean) return;
        const alreadyListed = wizState.selectedCategories.some(
          c => c.type === type && normalizeName(c.name) === normalizeName(clean)
        );
        if (!alreadyListed) {
          wizState.selectedCategories.push({
            name: clean,
            type,
            alreadyExists: existingCatKeys.has(`${type}::${normalizeName(clean)}`),
            checked: true
          });
        }
        renderStep();
      });

      // Step 3 events
      overlay.querySelector('#ob-add-rec-row')?.addEventListener('click', () => {
        captureCurrentStepInputs();
        wizState.recurringItems.push({
          description: '',
          type: 'expense',
          amount: '',
          due_day: 10,
          months: 3,
          category_name: 'Contas Fixas',
          member: 'Casal'
        });
        renderStep();
      });
      overlay.querySelectorAll('.ob-remove-rec').forEach(btn => {
        btn.addEventListener('click', () => {
          captureCurrentStepInputs();
          const idx = Number(btn.getAttribute('data-idx'));
          wizState.recurringItems.splice(idx, 1);
          renderStep();
        });
      });
      overlay.querySelectorAll('.ob-rec-type').forEach(sel => {
        sel.addEventListener('change', () => {
          captureCurrentStepInputs();
          renderStep();
        });
      });

      const handleFinish = async (goToImport = false) => {
        if (wizState.submitting) return;
        captureCurrentStepInputs();

        const accountsToCreate = wizState.accounts
          .filter(a => a.name && a.name.trim())
          .map(a => ({ name: a.name.trim(), initial_balance: Number(a.initial_balance || 0) }));

        const categoriesToCreate = wizState.selectedCategories
          .filter(c => c.checked && !c.alreadyExists)
          .map(c => ({ name: c.name, type: c.type }));

        const recurringToCreate = wizState.recurringItems
          .filter(r => r.description && Number(r.amount) > 0)
          .map(r => ({
            description: r.description,
            type: r.type,
            amount: Number(r.amount),
            due_day: r.due_day,
            months: r.months,
            category_name: r.category_name,
            member: r.member
          }));

        if (accountsToCreate.length === 0 && categoriesToCreate.length === 0 && recurringToCreate.length === 0) {
          closeModal(true);
          if (goToImport) window.location.hash = '#import';
          return;
        }

        wizState.submitting = true;
        renderStep();
        try {
          const res = await app.applyOnboardingSetup({
            accounts: accountsToCreate,
            categories: categoriesToCreate,
            recurringItems: recurringToCreate
          });
          closeModal(true);
          if (appInstance && typeof appInstance.updateTasksBadge === 'function') {
            appInstance.updateTasksBadge();
          }
          alert(
            `Configuração inicial concluída!\n\n` +
            `• Contas criadas: ${res.createdAccounts.length}\n` +
            `• Categorias criadas: ${res.createdCategories.length}\n` +
            `• Lançamentos recorrentes criados: ${res.createdTransactions.length}`
          );
          if (goToImport) {
            window.location.hash = '#import';
          } else if (appInstance) {
            appInstance.renderActivePage();
          }
        } catch (err) {
          wizState.submitting = false;
          alert('Erro ao salvar configuração inicial: ' + err.message);
          renderStep();
        }
      };

      overlay.querySelector('#ob-finish-btn')?.addEventListener('click', () => handleFinish(false));
      overlay.querySelector('#ob-finish-import-btn')?.addEventListener('click', () => handleFinish(true));
    };

    renderStep();
    overlay.classList.add('active');
  }
}
