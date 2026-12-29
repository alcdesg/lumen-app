class SettingsPage {
  static render(app, state) {
    try {
      const isSbConnected = app.storage.isSupabaseConnected();
      const sbUrl = app.storage._clientUrl || localStorage.getItem("lumen_supabase_url") || (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_URL) || "";
      const sbKey = app.storage._clientKey || localStorage.getItem("lumen_supabase_key") || (window.LUMEN_CONFIG && window.LUMEN_CONFIG.SUPABASE_KEY) || "";
      const sbEmail = app.storage.currentUserEmail || "";
      const displayName = isSbConnected
        ? app.getDisplayNameForEmail(sbEmail)
        : (app.storage.isOneDriveConnected() ? "Modo Local" : "Visitante Demo");
      const currentTheme = document.body.classList.contains("light-theme") ? "light" : "dark";
      const isAdmin = app.isAdmin();
      const mcpEndpointUrl = isSbConnected ? app.storage.getMcpEndpointUrl() : "";
      const roleLabelUser = app.userRole === 'admin'
        ? 'Administrador (acesso completo)'
        : (app.userRole === 'editor' ? 'Editor (leitura e edição)' : 'Leitor (somente consulta)');
      const roleBadgeStyle = app.userRole === 'admin'
        ? 'background: var(--color-income-bg); color: var(--color-income);'
        : (app.userRole === 'editor'
          ? 'background: var(--color-warning-bg); color: var(--color-warning);'
          : 'background: rgba(255,255,255,0.06); color: var(--text-secondary);');

      const allMcpTokens = Array.isArray(state.mcpTokens) ? state.mcpTokens : [];
      const currentAuthUserId = state.mcpCurrentUserId || null;
      const ownMcpTokens = currentAuthUserId
        ? allMcpTokens.filter(t => t.user_id === currentAuthUserId)
        : allMcpTokens.filter(t => (t.user_email || '').toLowerCase() === sbEmail.toLowerCase());
      const otherMcpTokens = isAdmin
        ? allMcpTokens.filter(t => currentAuthUserId
          ? t.user_id !== currentAuthUserId
          : (t.user_email || '').toLowerCase() !== sbEmail.toLowerCase())
        : [];
      const revealedToken = state.mcpNewTokenReveal || null;

      return `
        <div class="settings-container animate-fade-in" style="display:flex; flex-direction:column; gap:24px; max-width: 820px; margin: 0 auto; padding: 20px 0;">

        <!-- Sua Conta & Preferências Card (Identidade Única) -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap;">
            <div>
              <h3 style="margin: 0; border: none; padding: 0;">Configurações & Conta</h3>
              <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin-top: 6px;">
                Sua identidade, permissões e integrações (incluindo Meta Muse IA) seguem automaticamente o seu login autenticado.
              </p>
            </div>
            <span class="badge" style="padding: 4px 10px; font-size: 11px; font-weight: 700; ${roleBadgeStyle}">
              ${escapeHtml(roleLabelUser)}
            </span>
          </div>

          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px; background: var(--bg-sidebar); border: 1px solid var(--border-color); border-radius: 8px; padding: 14px 16px;">
            <div style="display: flex; align-items: center; gap: 12px;">
              <div style="width: 42px; height: 42px; border-radius: 50%; background: var(--accent-primary); color: white; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; flex-shrink: 0;">
                ${escapeHtml(displayName.charAt(0).toUpperCase())}
              </div>
              <div>
                <div style="font-weight: 700; font-size: 15px; color: var(--text-main);">${escapeHtml(displayName)}</div>
                <div style="font-size: 12px; color: var(--text-secondary); font-family: monospace;">
                  ${isSbConnected ? escapeHtml(sbEmail) : 'Sessão local / demonstração'}
                </div>
              </div>
            </div>

            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 12px; color: var(--text-secondary); font-weight: 600;">Tema Visual:</span>
              <button type="button" class="btn theme-pref-btn ${currentTheme === 'light' ? 'btn-primary' : 'btn-secondary'}" data-theme="light" style="padding: 6px 12px; font-size: 12px;">Claro</button>
              <button type="button" class="btn theme-pref-btn ${currentTheme === 'dark' ? 'btn-primary' : 'btn-secondary'}" data-theme="dark" style="padding: 6px 12px; font-size: 12px;">Escuro</button>
            </div>
          </div>
        </div>

        <!-- Supabase Cloud Card -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <span>Sincronização Supabase Cloud</span>
            <span style="font-size: 11px; padding: 4px 8px; border-radius: 4px; font-weight: bold; background: ${isSbConnected ? 'var(--color-income-bg)' : 'var(--color-expense-bg)'}; color: ${isSbConnected ? 'var(--color-income)' : 'var(--color-expense)'};">
              ${isSbConnected ? 'Conectado (Nuvem Ativa)' : 'Desconectado (Modo Local/Demo)'}
            </span>
          </h4>

          ${isSbConnected ? `
            <div style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); border-radius: 6px; padding: 12px; display: flex; flex-direction: column; gap: 8px;">
              <div><strong>URL do Projeto:</strong> <span style="font-family: monospace; color: var(--text-main); word-break: break-all;">${escapeHtml(sbUrl)}</span></div>
              <div><strong>Conta Autenticada:</strong> <span style="font-family: monospace; color: var(--text-main);">${escapeHtml(sbEmail)}</span></div>
            </div>
            <div style="display: flex; gap: 12px; justify-content: flex-end;">
              <button type="button" class="btn btn-secondary" id="btn-supabase-disconnect" style="padding: 9px 16px; font-size: 12px; border-color: var(--color-expense); color: var(--color-expense);">
                Sair da Conta (Desconectar)
              </button>
            </div>
          ` : `
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
              Entre com sua conta do Supabase para sincronizar seus dados financeiros reais em tempo real entre todos os dispositivos.
            </p>
            <form id="supabase-settings-form" style="display: flex; flex-direction: column; gap: 12px;">
              <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px;">
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <label for="sb-settings-url" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Supabase URL</label>
                  <input type="url" id="sb-settings-url" value="${escapeHtml(sbUrl)}" placeholder="https://seu-projeto.supabase.co" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                </div>
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <label for="sb-settings-key" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Supabase Anon Key</label>
                  <input type="password" id="sb-settings-key" value="${escapeHtml(sbKey)}" placeholder="eyJhbGciOi..." required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                </div>
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <label for="sb-settings-email" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">E-mail</label>
                  <input type="email" id="sb-settings-email" value="${escapeHtml(localStorage.getItem("lumen_supabase_email") || "")}" placeholder="nome@exemplo.com" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                </div>
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <label for="sb-settings-pass" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Senha</label>
                  <input type="password" id="sb-settings-pass" placeholder="******" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                </div>
              </div>
              <button type="submit" class="btn btn-primary" style="width: 100%; padding: 10px; font-size: 13px; font-weight: 600; margin-top: 4px;">
                Conectar e Carregar Dados do Banco
              </button>
            </form>
          `}
        </div>

        ${isSbConnected ? `
        <!-- Integração Meta Muse IA (Remote MCP Server — Self-Service por Login) -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <span>Integração Meta Muse IA (MCP)</span>
            <span style="font-size: 11px; padding: 4px 8px; border-radius: 4px; font-weight: bold; background: var(--color-income-bg); color: var(--color-income);">
              Autônomo por Usuário
            </span>
          </h4>

          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
            Conecte seu próprio <strong>Meta Muse IA</strong> (App, Web ou WhatsApp) ou qualquer cliente MCP ao Lumen.
            Cada chave pertence exclusivamente ao seu login (<strong>${escapeHtml(sbEmail)}</strong>) e herda automaticamente seu perfil: <strong>${escapeHtml(roleLabelUser)}</strong>.
            A conexão fica salva na nuvem da Meta e funciona em qualquer dispositivo onde você usar o Muse.
          </p>

          <!-- Endpoint URL -->
          <div style="display: flex; flex-direction: column; gap: 6px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
            <span style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">URL do Servidor MCP (Streamable HTTP)</span>
            <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
              <code id="mcp-endpoint-url-text" style="flex: 1; font-size: 11px; color: var(--text-main); word-break: break-all; background: var(--bg-sidebar); padding: 6px 8px; border-radius: 4px; border: 1px solid var(--border-color);">${escapeHtml(mcpEndpointUrl)}</code>
              <button type="button" id="btn-copy-mcp-url" class="btn btn-secondary" style="padding: 6px 10px; font-size: 11px; white-space: nowrap;">Copiar URL</button>
            </div>
          </div>

          ${revealedToken ? `
            <!-- One-Time Plaintext Token Reveal Banner (RAM-only, cleared on dismiss or navigation) -->
            <div style="border: 1px solid var(--color-income); background: hsla(145, 65%, 45%, 0.08); border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
              <div style="font-size: 12px; font-weight: 700; color: var(--color-income);">
                Chave "${escapeHtml(revealedToken.label)}" gerada com sucesso — copie agora!
              </div>
              <p style="font-size: 11px; color: var(--text-secondary); margin: 0; line-height: 1.45;">
                Por segurança, apenas o hash SHA-256 foi salvo no banco. Esta chave <strong>não será exibida novamente</strong> depois que você sair desta tela. Cole-a apenas no cofre seguro (<em>Secure Credentials Store</em>) do Meta Muse.
              </p>
              <code style="font-size: 11px; color: var(--text-main); background: var(--bg-base); padding: 8px 10px; border-radius: 4px; border: 1px solid var(--border-color); word-break: break-all; user-select: all;">${escapeHtml(revealedToken.token)}</code>
              <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                <button type="button" id="btn-copy-mcp-secret" class="btn btn-primary" style="padding: 7px 12px; font-size: 12px;">Copiar Chave</button>
                <button type="button" id="btn-copy-mcp-prompt" class="btn btn-secondary" style="padding: 7px 12px; font-size: 12px;">Copiar Prompt para o Muse</button>
                <button type="button" id="btn-dismiss-mcp-reveal" class="btn btn-secondary" style="padding: 7px 12px; font-size: 12px; margin-left: auto;">Já copiei — Ocultar</button>
              </div>
            </div>
          ` : ''}

          <!-- Generate New Key Form -->
          <form id="mcp-create-token-form" style="display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-end;">
            <div style="flex: 1; min-width: 220px; display: flex; flex-direction: column; gap: 4px;">
              <label for="mcp-token-label" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Apelido da nova chave</label>
              <input type="text" id="mcp-token-label" maxlength="80" placeholder="Ex.: WhatsApp ${escapeHtml(displayName)}, Muse Celular" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
            </div>
            <button type="submit" id="btn-mcp-generate-token" class="btn btn-primary" style="padding: 8px 14px; font-size: 12px; font-weight: 600; white-space: nowrap;">
              Gerar Chave
            </button>
          </form>

          <!-- Active Own Keys Table -->
          <div style="display: flex; flex-direction: column; gap: 8px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary);">Suas Chaves Ativas (${ownMcpTokens.length})</span>
              <button type="button" id="btn-copy-mcp-prompt-quick" class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px; height: auto;">Copiar Prompt do Muse</button>
            </div>

            ${!state.mcpTokensLoaded ? `
              <div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 10px 0;">
                Carregando chaves de integração...
              </div>
            ` : (state.mcpTokensError ? `
              <div style="font-size: 12px; color: var(--color-expense); padding: 8px; border: 1px solid var(--color-expense-bg); border-radius: 6px; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <span>${escapeHtml(state.mcpTokensError)}</span>
                <button type="button" id="btn-retry-mcp-tokens" class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px; white-space: nowrap;">Tentar novamente</button>
              </div>
            ` : (ownMcpTokens.length === 0 ? `
              <div style="font-size: 12px; color: var(--text-muted); padding: 10px; background: rgba(255,255,255,0.02); border: 1px dashed var(--border-color); border-radius: 6px;">
                Nenhuma chave ativa ainda. Crie sua primeira chave acima para conectar o Meta Muse ao Lumen.
              </div>
            ` : `
              <div style="overflow-x: auto; width: 100%;">
                <table style="width: 100%; border-collapse: collapse; font-size: 12px; text-align: left;">
                  <thead>
                    <tr style="border-bottom: 1px solid var(--border-color); color: var(--text-muted); font-weight: 600;">
                      <th style="padding: 6px 4px;">Apelido</th>
                      <th style="padding: 6px 4px;">Prefixo</th>
                      <th style="padding: 6px 4px;">Último Uso</th>
                      <th style="padding: 6px 4px; text-align: right;">Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${ownMcpTokens.map(tk => {
                      const lastUsed = tk.last_used_at ? new Date(tk.last_used_at).toLocaleString('pt-BR') : 'Nunca usada';
                      return `
                        <tr style="border-bottom: 1px solid var(--border-color);">
                          <td style="padding: 8px 4px; font-weight: 600;">${escapeHtml(tk.label)}</td>
                          <td style="padding: 8px 4px; font-family: monospace; color: var(--text-secondary);">${escapeHtml(tk.token_prefix)}...</td>
                          <td style="padding: 8px 4px; color: var(--text-secondary); font-size: 11px;">${escapeHtml(lastUsed)}</td>
                          <td style="padding: 8px 4px; text-align: right;">
                            <button type="button" class="btn btn-delete revoke-mcp-token-btn" data-token-id="${escapeHtml(tk.id)}" data-token-label="${escapeHtml(tk.label)}" style="padding: 4px 8px; font-size: 10px; border-color: var(--color-expense); color: var(--color-expense); height: auto; cursor: pointer;">Revogar</button>
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            `))}
          </div>

          ${isAdmin && state.mcpTokensLoaded && otherMcpTokens.length > 0 ? `
            <!-- Admin Emergency Revocation List for Other Family Users -->
            <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 4px; padding-top: 12px; border-top: 1px solid var(--border-color);">
              <span style="font-size: 12px; font-weight: 600; color: var(--color-warning);">Chaves de Outros Usuários (Revogação de Emergência — Admin)</span>
              <div style="overflow-x: auto; width: 100%;">
                <table style="width: 100%; border-collapse: collapse; font-size: 12px; text-align: left;">
                  <thead>
                    <tr style="border-bottom: 1px solid var(--border-color); color: var(--text-muted); font-weight: 600;">
                      <th style="padding: 6px 4px;">Usuário</th>
                      <th style="padding: 6px 4px;">Apelido</th>
                      <th style="padding: 6px 4px;">Último Uso</th>
                      <th style="padding: 6px 4px; text-align: right;">Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${otherMcpTokens.map(tk => {
                      const lastUsed = tk.last_used_at ? new Date(tk.last_used_at).toLocaleString('pt-BR') : 'Nunca usada';
                      return `
                        <tr style="border-bottom: 1px solid var(--border-color);">
                          <td style="padding: 8px 4px; font-family: monospace; font-size: 11px;">${escapeHtml(tk.user_email)}</td>
                          <td style="padding: 8px 4px;">${escapeHtml(tk.label)} <span style="font-family: monospace; color: var(--text-muted); font-size: 10px;">(${escapeHtml(tk.token_prefix)}...)</span></td>
                          <td style="padding: 8px 4px; color: var(--text-secondary); font-size: 11px;">${escapeHtml(lastUsed)}</td>
                          <td style="padding: 8px 4px; text-align: right;">
                            <button type="button" class="btn btn-delete revoke-mcp-token-btn" data-token-id="${escapeHtml(tk.id)}" data-token-label="${escapeHtml(tk.label + ' (' + tk.user_email + ')')}" style="padding: 4px 8px; font-size: 10px; border-color: var(--color-expense); color: var(--color-expense); height: auto; cursor: pointer;">Revogar</button>
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        </div>
        ` : ''}

        ${isAdmin && isSbConnected ? `
        <!-- Perfis de Acesso & Usuários (Admin Only — Sem UAC local, protegido por Supabase Auth + RLS) -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
            <span>Perfis de Acesso (RBAC)</span>
            <span style="font-size: 11px; padding: 4px 8px; border-radius: 4px; font-weight: bold; background: var(--accent-primary-glow); color: var(--accent-primary);">
              Protegido por RLS
            </span>
          </h4>
          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
            Defina o nível de permissão de cada e-mail no banco de dados. As regras valem simultaneamente para o aplicativo Web e para o Meta Muse IA.
          </p>

          <div id="rbac-roles-list" style="display: flex; flex-direction: column; gap: 8px; background: var(--bg-sidebar); border: 1px solid var(--border-color); padding: 12px; border-radius: 6px;">
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; border-bottom: 1px solid var(--border-color); padding-bottom: 6px;">
              <span style="font-family: monospace; color: var(--text-muted);">alcides@lumen.com.br</span>
              <span class="badge" style="background: var(--color-income-bg); color: var(--color-income);">Administrador Master</span>
            </div>
            ${Object.entries((app.settings && app.settings.user_roles) || {}).map(([email, role]) => `
              <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; border-bottom: 1px solid var(--border-color); padding: 6px 0;">
                <span style="font-family: monospace; word-break: break-all;">${escapeHtml(email)}</span>
                <div style="display: flex; align-items: center; gap: 8px;">
                  <span class="badge" style="background: ${role === 'admin' ? 'var(--color-income-bg)' : (role === 'editor' ? 'var(--color-warning-bg)' : 'rgba(255,255,255,0.06)')}; color: ${role === 'admin' ? 'var(--color-income)' : (role === 'editor' ? 'var(--color-warning)' : 'var(--text-muted)')};">
                    ${role === 'admin' ? 'Administrador' : (role === 'editor' ? 'Editor' : 'Leitor')}
                  </span>
                  <button type="button" class="remove-role-btn btn" data-email="${escapeHtml(email)}" style="padding: 2px 6px; font-size: 10px; border-color: var(--color-expense); color: var(--color-expense); height: auto; cursor: pointer;">Remover</button>
                </div>
              </div>
            `).join("")}

            <div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap;">
              <input type="email" id="new-role-email" placeholder="email@exemplo.com" style="flex: 1; min-width: 180px; padding: 7px 10px; font-size: 12px; background: var(--bg-base); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
              <select id="new-role-select" style="padding: 7px 10px; font-size: 12px; background: var(--bg-base); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                <option value="editor">Editor</option>
                <option value="viewer">Leitor</option>
                <option value="admin">Administrador</option>
              </select>
              <button type="button" id="add-role-mapping-btn" class="btn btn-primary" style="padding: 7px 14px; font-size: 12px; height: auto; cursor: pointer;">Salvar Papel</button>
            </div>
          </div>
        </div>

        <!-- Cadastro de Novos Usuários Card (Admin Only — via Edge Function admin-create-user) -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary);">
            Cadastrar Novo Usuário na Nuvem
          </h4>
          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
            Cria a conta já confirmada no Supabase Auth e atribui o papel escolhido sem encerrar sua sessão atual.
          </p>
          <form id="settings-signup-form" style="display: flex; flex-direction: column; gap: 12px;">
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px;">
              <div style="display: flex; flex-direction: column; gap: 4px;">
                <label for="signup-email" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">E-mail do Usuário</label>
                <input type="email" id="signup-email" placeholder="usuario@lumen.com.br" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
              </div>
              <div style="display: flex; flex-direction: column; gap: 4px;">
                <label for="signup-password" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Senha Provisória</label>
                <input type="password" id="signup-password" placeholder="Mínimo 6 caracteres" minlength="6" required style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
              </div>
              <div style="display: flex; flex-direction: column; gap: 4px;">
                <label for="signup-role" style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">Perfil de Acesso</label>
                <select id="signup-role" style="padding: 8px; font-size: 12px; background: var(--bg-sidebar); border: 1px solid var(--border-color); color: var(--text-main); border-radius: 4px; font-family: inherit;">
                  <option value="editor">Editor (Pode inserir e editar)</option>
                  <option value="viewer">Leitor (Apenas visualização)</option>
                  <option value="admin">Administrador (Acesso completo)</option>
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary" style="width: 100%; padding: 10px; font-size: 13px; font-weight: 600; margin-top: 4px; cursor: pointer;">
              Criar Usuário na Nuvem
            </button>
          </form>
        </div>

        <!-- Usuários Cadastrados na Nuvem Card (Admin Only) -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary);">
            Usuários Cadastrados na Nuvem
          </h4>

          ${!state.usersListLoaded ? `
            <div style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 12px 0;">
              Carregando usuários da nuvem...
            </div>
          ` : (state.usersListError ? `
            <div style="font-size: 12px; color: var(--color-expense); padding: 8px; border: 1px solid var(--color-expense-bg); border-radius: 6px; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <span>${escapeHtml(state.usersListError)}</span>
              <button type="button" id="btn-retry-users-list" class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px; white-space: nowrap;">Tentar novamente</button>
            </div>
          ` : `
            <div style="overflow-x: auto; width: 100%;">
              <table style="width: 100%; border-collapse: collapse; font-size: 12px; text-align: left;">
                <thead>
                  <tr style="border-bottom: 1px solid var(--border-color); color: var(--text-muted); font-weight: 600;">
                    <th style="padding: 8px 4px;">E-mail</th>
                    <th style="padding: 8px 4px;">Perfil</th>
                    <th style="padding: 8px 4px;">Último Acesso</th>
                    <th style="padding: 8px 4px; text-align: right;">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  ${(state.usersList || []).map(u => {
                    const emailTrim = u.email ? u.email.toLowerCase().trim() : '';
                    const role = app.getUserRole(emailTrim);
                    const roleLabel = role === 'admin' ? 'Administrador' : (role === 'editor' ? 'Editor' : 'Leitor');
                    const roleColor = role === 'admin' ? 'var(--color-income)' : (role === 'editor' ? 'var(--color-warning)' : 'var(--text-muted)');
                    const lastLogin = u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleString('pt-BR') : 'Nunca acessou';
                    const isMaster = emailTrim === 'alcides@lumen.com.br' || emailTrim === 'neto_gurgel@hotmail.com';
                    const isSelf = emailTrim === sbEmail.toLowerCase().trim();

                    return `
                      <tr style="border-bottom: 1px solid var(--border-color);">
                        <td style="padding: 10px 4px; font-family: monospace; word-break: break-all;">${escapeHtml(u.email)}</td>
                        <td style="padding: 10px 4px; font-weight: 600; color: ${roleColor};">${roleLabel}</td>
                        <td style="padding: 10px 4px; color: var(--text-secondary);">${lastLogin}</td>
                        <td style="padding: 10px 4px; text-align: right;">
                          ${(isMaster || isSelf) ? `
                            <span style="font-size: 10px; color: var(--text-muted); font-style: italic;">${isMaster ? 'Master' : 'Você'}</span>
                          ` : `
                            <button type="button" class="btn btn-delete delete-cloud-user-btn" data-user-id="${escapeHtml(u.id)}" data-user-email="${escapeHtml(u.email)}" style="padding: 4px 8px; font-size: 10px; border-color: var(--color-expense); color: var(--color-expense); height: auto; cursor: pointer;">Excluir</button>
                          `}
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `)}
        </div>
        ` : ''}

        <!-- Exportação & Backup Completo Card -->
        <div class="section-card" style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <div>
            <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--text-secondary);">
              Exportação & Backup Completo
            </h4>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin-top: 6px; margin-bottom: 0;">
              Seus dados pertencem a você. Baixe uma cópia completa (JSON restaurável com 1 clique) ou uma planilha das movimentações ativas pronta para o Excel.
            </p>
          </div>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px;">
            <button type="button" class="btn btn-primary" id="btn-export-full-json" style="padding: 10px 14px; font-size: 12px; font-weight: 600;">
              📦 Exportar Backup Completo (.json)
            </button>
            <button type="button" class="btn btn-secondary" id="btn-export-full-csv" style="padding: 10px 14px; font-size: 12px; font-weight: 600;">
              📊 Exportar Movimentações (.csv Excel)
            </button>
          </div>

          ${isAdmin ? `
            <div style="border-top: 1px solid var(--border-color); padding-top: 16px; display: flex; flex-direction: column; gap: 12px;">
              <h5 style="margin: 0; font-size: 12px; text-transform: uppercase; color: var(--text-secondary);">
                Restaurar Backup (Administrador)
              </h5>
              <p style="font-size: 12px; color: var(--text-muted); margin: 0; line-height: 1.4;">
                Selecione um arquivo único <code>backup-lumen-AAAA-MM-DD.json</code> exportado pelo Lumen para restaurar contas, categorias, movimentações (com histórico), lotes e cenários.
              </p>
              <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                <input type="file" id="json-restore-unified-file" accept=".json" style="flex: 1; min-width: 200px; font-size: 12px;">
                <button type="button" class="btn btn-primary" id="btn-json-restore-unified" style="padding: 9px 16px; font-size: 12px; font-weight: 600;">
                  Restaurar Backup (.json)
                </button>
              </div>

              <details style="margin-top: 4px; background: var(--bg-sidebar); border: 1px solid var(--border-color); border-radius: 6px; padding: 10px 12px;">
                <summary style="font-size: 11px; color: var(--text-secondary); cursor: pointer; font-weight: 600;">
                  Restaurar formato legado (4 arquivos separados: accounts.json, categories.json...)
                </summary>
                <div style="display: flex; flex-direction: column; gap: 10px; font-size: 12px; margin-top: 12px;">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; border-bottom: 1px solid var(--border-color); padding-bottom: 6px; flex-wrap: wrap;">
                    <span><strong>Contas (accounts.json):</strong></span>
                    <input type="file" id="json-import-accounts" accept=".json" style="max-width: 240px; font-size: 11px;">
                  </div>
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; border-bottom: 1px solid var(--border-color); padding-bottom: 6px; flex-wrap: wrap;">
                    <span><strong>Categorias (categories.json):</strong></span>
                    <input type="file" id="json-import-categories" accept=".json" style="max-width: 240px; font-size: 11px;">
                  </div>
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; border-bottom: 1px solid var(--border-color); padding-bottom: 6px; flex-wrap: wrap;">
                    <span><strong>Transações (transactions.json):</strong></span>
                    <input type="file" id="json-import-transactions" accept=".json" style="max-width: 240px; font-size: 11px;">
                  </div>
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
                    <span><strong>Lotes (batches.json):</strong></span>
                    <input type="file" id="json-import-batches" accept=".json" style="max-width: 240px; font-size: 11px;">
                  </div>
                  <button type="button" class="btn btn-secondary" id="btn-json-import-submit" style="width: 100%; padding: 8px; font-size: 12px; font-weight: 600; margin-top: 4px;">
                    Importar Arquivos Legados
                  </button>
                </div>
              </details>
            </div>
          ` : ''}
        </div>

        ${isAdmin ? `
        <!-- Zona de Perigo Card (Admin Only) -->
        <div class="section-card" style="padding: 24px; border: 1px solid var(--color-expense-bg); background-color: hsla(0, 85%, 60%, 0.03); display: flex; flex-direction: column; gap: 14px;">
          <h4 style="margin: 0; font-size: 14px; text-transform: uppercase; color: var(--color-expense);">
            Zona de Perigo
          </h4>
          <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.5; margin: 0;">
            Apaga permanentemente todas as contas, categorias, transações, lotes e cenários para começar do zero. Os usuários cadastrados e seus perfis de acesso (<code>user_roles</code>) são preservados.
          </p>
          ${isSbConnected ? `
            <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); cursor: pointer;">
              <input type="checkbox" id="reset-revoke-mcp-checkbox" style="accent-color: var(--color-expense); width: 14px; height: 14px;">
              Revogar também todas as chaves de integração do Meta Muse IA (MCP)
            </label>
          ` : ''}
          <button type="button" id="reset-database-btn" class="btn btn-danger" style="font-weight: 600; width: 100%; padding: 10px; font-size: 13px;">
            Resetar Dados Financeiros
          </button>
        </div>
        ` : ''}

      </div>
    `;
    } catch (e) {
      console.error("Erro ao renderizar SettingsPage:", e);
      return `
        <div class="settings-container animate-fade-in" style="padding: 20px 0; max-width: 820px; margin: 0 auto;">
          <div class="section-card" style="border: 1px solid var(--color-expense-bg); background: hsla(0, 85%, 60%, 0.05);">
            <h3 style="color: var(--color-expense);">⚠️ Falha ao Carregar Configurações</h3>
            <p style="font-size: 13px; line-height: 1.5; color: var(--text-secondary); margin-top: 8px;">
              Ocorreu um erro ao renderizar as configurações: <code>${escapeHtml(e.message)}</code>
            </p>
            <button class="btn btn-secondary" onclick="window.location.reload()" style="margin-top: 12px; font-size: 12px;">Recarregar Aplicativo</button>
          </div>
        </div>
      `;
    }
  }

  static initEvents(app, state, appInstance) {
    // 1. Handle Device Theme Preference (Single Identity)
    document.querySelectorAll(".theme-pref-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const theme = e.currentTarget.getAttribute("data-theme");
        appInstance.setTheme(theme);
        appInstance.renderActivePage();
      });
    });

    // 2. Handle Supabase Connection Form Submit (Works directly from Demo/Offline mode without UAC)
    const sbForm = document.getElementById("supabase-settings-form");
    if (sbForm) {
      sbForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const url = document.getElementById("sb-settings-url").value.trim();
        const key = document.getElementById("sb-settings-key").value.trim();
        const email = document.getElementById("sb-settings-email").value.trim();
        const pass = document.getElementById("sb-settings-pass").value;

        const btn = sbForm.querySelector("button[type='submit']");
        const originalText = btn.textContent;
        btn.textContent = "Conectando...";
        btn.setAttribute("disabled", "true");

        try {
          await appInstance.storage.loginSupabase(url, key, email, pass, true);
          appInstance.storage.clearLocalFinancialCache();
          appInstance.resetSessionScopedState();

          await app.init();
          appInstance.initializeRealtime();

          const warningBar = document.getElementById("demo-warning-bar");
          if (warningBar) warningBar.style.display = "none";

          appInstance.applySavedTheme();
          appInstance.updateWelcomeText();
          appInstance.updateSyncUI();
          appInstance.updateTasksBadge();

          alert("Conectado ao Supabase Cloud com sucesso! Seus dados estão sincronizados.");
          appInstance.renderActivePage();
        } catch (err) {
          alert("Erro de conexão com o Supabase: " + err.message);
        } finally {
          btn.textContent = originalText;
          btn.removeAttribute("disabled");
        }
      });
    }

    // 3. Handle Supabase Disconnect / Logout (Available to ANY authenticated role without UAC)
    const btnDisconnect = document.getElementById("btn-supabase-disconnect");
    if (btnDisconnect) {
      btnDisconnect.addEventListener("click", async () => {
        if (!confirm("Deseja sair da sua conta e voltar para a tela de login?")) return;
        try {
          appInstance.resetSessionScopedState();
          await appInstance.storage.logoutSupabase();
          window.location.reload();
        } catch (err) {
          alert("Erro ao desconectar: " + err.message);
        }
      });
    }

    // 4. Handle JSON Backup Import (Admin Only)
    const btnJsonImport = document.getElementById("btn-json-import-submit");
    if (btnJsonImport) {
      btnJsonImport.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const fileAcc = document.getElementById("json-import-accounts").files[0];
        const fileCat = document.getElementById("json-import-categories").files[0];
        const fileTx = document.getElementById("json-import-transactions").files[0];
        const fileBat = document.getElementById("json-import-batches").files[0];

        if (!fileAcc && !fileCat && !fileTx && !fileBat) {
          alert("Selecione pelo menos um arquivo de backup (.json) para importar.");
          return;
        }
        if (!confirm("Deseja importar os arquivos JSON selecionados e sincronizar com o banco atual?")) {
          return;
        }

        const originalText = btnJsonImport.textContent;
        btnJsonImport.textContent = "Processando...";
        btnJsonImport.setAttribute("disabled", "true");

        try {
          const readJsonFile = (file) => new Promise((resolve, reject) => {
            if (!file) { resolve(null); return; }
            const reader = new FileReader();
            reader.onload = (e) => {
              try { resolve(JSON.parse(e.target.result)); }
              catch (err) { reject(new Error(`Erro ao ler ${file.name}: ${err.message}`)); }
            };
            reader.onerror = () => reject(new Error(`Falha ao ler ${file.name}`));
            reader.readAsText(file);
          });

          const [accounts, categories, transactions, batches] = await Promise.all([
            readJsonFile(fileAcc),
            readJsonFile(fileCat),
            readJsonFile(fileTx),
            readJsonFile(fileBat)
          ]);

          if (accounts !== null && !Array.isArray(accounts)) throw new Error("accounts.json deve conter um array JSON válido.");
          if (categories !== null && !Array.isArray(categories)) throw new Error("categories.json deve conter um array JSON válido.");
          if (transactions !== null && !Array.isArray(transactions)) throw new Error("transactions.json deve conter um array JSON válido.");
          if (batches !== null && !Array.isArray(batches)) throw new Error("batches.json deve conter um array JSON válido.");

          const dataToSave = {
            accounts: accounts !== null ? accounts : app.allAccounts,
            categories: categories !== null ? categories : app.categories,
            transactions: transactions !== null ? transactions : app.allTransactions,
            batches: batches !== null ? batches : app.batches,
            scenarios: app.scenarios,
            scenario_items: app.scenarioItems,
            budgets: app.budgets,
            settings: app.settings,
            syncSettings: true,
            isAdmin: app.isAdmin()
          };

          await appInstance.storage.saveData(dataToSave);
          await app.init();

          alert("Backup importado e sincronizado com sucesso!");
          appInstance.renderActivePage();
        } catch (err) {
          alert("Falha na importação: " + err.message);
        } finally {
          btnJsonImport.textContent = originalText;
          btnJsonImport.removeAttribute("disabled");
        }
      });
    }

    // 4A. Export Full Backup (.json) and Full Transactions (.csv)
    const triggerDownload = (content, filename, mimeType) => {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const btnExportJson = document.getElementById("btn-export-full-json");
    if (btnExportJson) {
      btnExportJson.addEventListener("click", () => {
        try {
          const todayStr = new Date().toLocaleDateString("en-CA");
          const backupObj = app.buildBackupExport();
          const jsonText = JSON.stringify(backupObj, null, 2);
          triggerDownload(jsonText, `backup-lumen-${todayStr}.json`, "application/json;charset=utf-8");
        } catch (err) {
          alert("Erro ao gerar backup JSON: " + err.message);
        }
      });
    }

    const btnExportCsv = document.getElementById("btn-export-full-csv");
    if (btnExportCsv) {
      btnExportCsv.addEventListener("click", () => {
        try {
          const todayStr = new Date().toLocaleDateString("en-CA");
          const csvText = app.buildTransactionsCsvExport({ includeTransfers: true });
          triggerDownload(csvText, `lumen-movimentacoes-${todayStr}.csv`, "text/csv;charset=utf-8;");
        } catch (err) {
          alert("Erro ao exportar CSV: " + err.message);
        }
      });
    }

    // 4B. Unified 1-click JSON Backup Restore (Admin Only)
    const btnUnifiedRestore = document.getElementById("btn-json-restore-unified");
    if (btnUnifiedRestore) {
      btnUnifiedRestore.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const fileInput = document.getElementById("json-restore-unified-file");
        const file = fileInput && fileInput.files && fileInput.files[0];
        if (!file) {
          alert("Selecione um arquivo backup-lumen-AAAA-MM-DD.json para restaurar.");
          return;
        }

        const originalText = btnUnifiedRestore.textContent;
        btnUnifiedRestore.textContent = "Lendo arquivo...";
        btnUnifiedRestore.setAttribute("disabled", "true");

        try {
          const rawText = await file.text();
          const parsed = JSON.parse(rawText);
          const dataBlock = (parsed && parsed.format === "lumen-backup" && parsed.data) ? parsed.data : parsed;
          if (!dataBlock || typeof dataBlock !== "object") {
            throw new Error("Estrutura do arquivo JSON não reconhecida como backup do Lumen.");
          }
          const cAcc = Array.isArray(dataBlock.accounts) ? dataBlock.accounts.length : 0;
          const cCat = Array.isArray(dataBlock.categories) ? dataBlock.categories.length : 0;
          const cTx = Array.isArray(dataBlock.transactions) ? dataBlock.transactions.length : 0;
          const cBatch = Array.isArray(dataBlock.batches) ? dataBlock.batches.length : 0;
          const cScen = Array.isArray(dataBlock.scenarios) ? dataBlock.scenarios.length : 0;
          const cItems = Array.isArray(dataBlock.scenario_items) ? dataBlock.scenario_items.length : 0;
          const cBudgets = Array.isArray(dataBlock.budgets) ? dataBlock.budgets.length : 0;

          const confirmMsg =
            `Confirmar restauração do backup "${file.name}"?\n\n` +
            `• Contas: ${cAcc}\n` +
            `• Categorias: ${cCat}\n` +
            `• Versões de movimentações: ${cTx}\n` +
            `• Lotes CSV: ${cBatch}\n` +
            `• Cenários / Itens: ${cScen} / ${cItems}\n` +
            `• Orçamentos: ${cBudgets}\n\n` +
            `Os dados serão gravados e sincronizados no banco atual.`;

          if (!confirm(confirmMsg)) return;

          btnUnifiedRestore.textContent = "Restaurando...";
          await app.restoreBackupPayload(parsed);
          appInstance.updateTasksBadge();
          alert("Backup restaurado e sincronizado com sucesso!");
          appInstance.renderActivePage();
        } catch (err) {
          alert("Falha na restauração do backup: " + err.message);
        } finally {
          btnUnifiedRestore.textContent = originalText;
          btnUnifiedRestore.removeAttribute("disabled");
        }
      });
    }

    // 5. Handle Add / Update RBAC Role Mapping (Admin Only)
    const addRoleBtn = document.getElementById("add-role-mapping-btn");
    if (addRoleBtn) {
      addRoleBtn.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const emailInput = document.getElementById("new-role-email");
        const selectRole = document.getElementById("new-role-select");
        const email = emailInput.value.trim().toLowerCase();

        if (!email || !email.includes("@")) {
          alert("Por favor, digite um e-mail válido.");
          return;
        }

        addRoleBtn.disabled = true;
        try {
          if (!app.settings.user_roles) app.settings.user_roles = {};
          app.settings.user_roles[email] = selectRole.value;
          await app.save({ syncSettings: true, settingsKeys: ["user_roles"] });
          alert(`Perfil de acesso para ${email} salvo com sucesso!`);
          appInstance.renderActivePage();
        } catch (err) {
          alert("Erro ao salvar perfil: " + err.message);
        } finally {
          addRoleBtn.disabled = false;
        }
      });
    }

    // 6. Handle Remove RBAC Role Mapping (Admin Only)
    document.querySelectorAll(".remove-role-btn").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        if (!app.isAdmin()) return;
        const email = e.currentTarget.getAttribute("data-email");
        if (!confirm(`Remover o mapeamento de papel para ${email}? (O usuário voltará ao papel padrão.)`)) return;
        try {
          if (app.settings.user_roles && app.settings.user_roles[email]) {
            delete app.settings.user_roles[email];
            await app.save({ syncSettings: true, settingsKeys: ["user_roles"] });
            alert(`Perfil de acesso para ${email} removido.`);
            appInstance.renderActivePage();
          }
        } catch (err) {
          alert("Erro ao remover perfil: " + err.message);
        }
      });
    });

    // 7. Handle Reset Database (Admin Only, typed confirmation, preserves user_roles)
    const resetBtn = document.getElementById("reset-database-btn");
    if (resetBtn) {
      resetBtn.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const revokeCb = document.getElementById("reset-revoke-mcp-checkbox");
        const revokeMcpTokens = Boolean(revokeCb && revokeCb.checked);

        const warningExtra = revokeMcpTokens
          ? "\n• Todas as chaves MCP do Meta Muse também serão REVOGADAS."
          : "\n• Suas chaves MCP do Meta Muse e usuários/perfis serão mantidos.";

        const typed = prompt(
          `ATENÇÃO: Esta ação apagará permanentemente todas as contas, categorias, transações, lotes e cenários.${warningExtra}\n\nDigite RESETAR para confirmar:`
        );
        if (typed !== "RESETAR") {
          if (typed !== null) alert("Reset cancelado: o texto digitado não corresponde a RESETAR.");
          return;
        }

        resetBtn.disabled = true;
        try {
          await app.storage.clearDatabase({ revokeMcpTokens });
          if (revokeMcpTokens) {
            state.mcpTokensLoaded = false;
            state.mcpTokensLoading = false;
            state.mcpNewTokenReveal = null;
          }
          await app.init();
          appInstance.updateWelcomeText();
          appInstance.updateTasksBadge();
          alert("Dados financeiros zerados com sucesso! O aplicativo está pronto para uso.");
          window.location.hash = "#help";
        } catch (err) {
          alert(err.message);
        } finally {
          resetBtn.disabled = false;
        }
      });
    }

    // 8. Cloud Users List Lazy Loader (Admin Only, race-safe with error/retry)
    if (app.isAdmin() && app.storage.isSupabaseConnected() && !state.usersListLoaded && !state.usersListLoading) {
      const reqSeq = (state.usersListReqSeq || 0) + 1;
      state.usersListReqSeq = reqSeq;
      state.usersListLoading = true;
      state.usersListError = null;
      app.storage.getUsersList().then(users => {
        if (state.usersListReqSeq !== reqSeq || !app.storage.isSupabaseConnected()) return;
        state.usersList = users;
        state.usersListLoaded = true;
        state.usersListLoading = false;
        if (state.currentTab === 'settings') appInstance.renderActivePage();
      }).catch(err => {
        if (state.usersListReqSeq !== reqSeq || !app.storage.isSupabaseConnected()) return;
        console.error("Falha ao ler lista de usuários do Supabase:", err);
        state.usersListError = err.message || "Falha ao carregar usuários cadastrados.";
        state.usersListLoaded = true;
        state.usersListLoading = false;
        if (state.currentTab === 'settings') appInstance.renderActivePage();
      });
    }

    const btnRetryUsersList = document.getElementById("btn-retry-users-list");
    if (btnRetryUsersList) {
      btnRetryUsersList.addEventListener("click", () => {
        state.usersListLoaded = false;
        state.usersListLoading = false;
        state.usersListError = null;
        appInstance.renderActivePage();
      });
    }

    // 9. Self-Service Meta Muse IA (MCP) Keys Management
    const copyToClipboard = async (text, successMsg) => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          try {
            ta.focus();
            ta.select();
            document.execCommand("copy");
          } finally {
            ta.value = "";
            if (ta.parentNode) ta.parentNode.removeChild(ta);
          }
        }
        alert(successMsg);
      } catch (err) {
        alert("Não foi possível copiar automaticamente. Selecione o texto e copie manualmente (Ctrl+C).");
      }
    };

    const buildMusePrompt = () => {
      const endpoint = app.storage.getMcpEndpointUrl();
      return (
        `Conecte-se ao servidor MCP remoto do meu controlador financeiro Lumen na URL ${endpoint} ` +
        `usando transporte Streamable HTTP e autenticação Bearer Token. ` +
        `Peça minha chave pessoal no cofre seguro (Secure Credentials Store) e, assim que conectar, ` +
        `chame a ferramenta whoami para confirmar minha identidade e nível de acesso.`
      );
    };

    if (app.storage.isSupabaseConnected() && !state.mcpTokensLoaded && !state.mcpTokensLoading) {
      const reqSeq = (state.mcpTokensReqSeq || 0) + 1;
      state.mcpTokensReqSeq = reqSeq;
      state.mcpTokensLoading = true;
      state.mcpTokensError = null;
      app.storage.listMcpTokens().then(({ currentUserId, tokens }) => {
        if (state.mcpTokensReqSeq !== reqSeq || !app.storage.isSupabaseConnected()) return;
        state.mcpCurrentUserId = currentUserId;
        state.mcpTokens = tokens;
        state.mcpTokensLoaded = true;
        state.mcpTokensLoading = false;
        if (state.currentTab === 'settings') {
          appInstance.renderActivePage();
        }
      }).catch(err => {
        if (state.mcpTokensReqSeq !== reqSeq || !app.storage.isSupabaseConnected()) return;
        console.error("Falha ao carregar chaves MCP:", err);
        state.mcpTokensError = err.message || "Falha ao carregar chaves de integração.";
        state.mcpTokensLoaded = true;
        state.mcpTokensLoading = false;
        if (state.currentTab === 'settings') {
          appInstance.renderActivePage();
        }
      });
    }

    const btnRetryMcpTokens = document.getElementById("btn-retry-mcp-tokens");
    if (btnRetryMcpTokens) {
      btnRetryMcpTokens.addEventListener("click", () => {
        state.mcpTokensLoaded = false;
        state.mcpTokensLoading = false;
        state.mcpTokensError = null;
        appInstance.renderActivePage();
      });
    }

    const btnCopyMcpUrl = document.getElementById("btn-copy-mcp-url");
    if (btnCopyMcpUrl) {
      btnCopyMcpUrl.addEventListener("click", () => {
        copyToClipboard(app.storage.getMcpEndpointUrl(), "URL do servidor MCP copiada!");
      });
    }

    const btnCopyMcpSecret = document.getElementById("btn-copy-mcp-secret");
    if (btnCopyMcpSecret) {
      btnCopyMcpSecret.addEventListener("click", () => {
        if (state.mcpNewTokenReveal && state.mcpNewTokenReveal.token) {
          copyToClipboard(
            state.mcpNewTokenReveal.token,
            "Chave copiada! Cole-a apenas no cofre seguro (Secure Credentials Store) do Meta Muse."
          );
        }
      });
    }

    const handleCopyMusePrompt = () => {
      copyToClipboard(
        buildMusePrompt(),
        "Prompt pronto copiado! Cole no chat do Meta Muse (sem colar a chave no texto do chat)."
      );
    };
    const btnCopyMcpPrompt = document.getElementById("btn-copy-mcp-prompt");
    if (btnCopyMcpPrompt) btnCopyMcpPrompt.addEventListener("click", handleCopyMusePrompt);
    const btnCopyMcpPromptQuick = document.getElementById("btn-copy-mcp-prompt-quick");
    if (btnCopyMcpPromptQuick) btnCopyMcpPromptQuick.addEventListener("click", handleCopyMusePrompt);

    const btnDismissMcpReveal = document.getElementById("btn-dismiss-mcp-reveal");
    if (btnDismissMcpReveal) {
      btnDismissMcpReveal.addEventListener("click", () => {
        state.mcpNewTokenReveal = null;
        appInstance.renderActivePage();
        appInstance.flushPendingSyncIfIdle();
      });
    }

    const mcpCreateForm = document.getElementById("mcp-create-token-form");
    if (mcpCreateForm) {
      mcpCreateForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const labelInput = document.getElementById("mcp-token-label");
        const submitBtn = document.getElementById("btn-mcp-generate-token");
        const label = labelInput ? labelInput.value.trim() : "";
        if (!label) {
          alert("Informe um apelido para identificar esta chave.");
          return;
        }

        const originalText = submitBtn ? submitBtn.textContent : "Gerar Chave";
        if (submitBtn) {
          submitBtn.textContent = "Gerando...";
          submitBtn.setAttribute("disabled", "true");
        }

        try {
          const { token, record } = await app.storage.createMcpToken(label);
          if (state.currentTab === 'settings' && app.storage.isSupabaseConnected()) {
            state.mcpNewTokenReveal = { id: record.id, token, label: record.label };
            if (state.mcpTokensLoaded && Array.isArray(state.mcpTokens)) {
              state.mcpTokens = [record, ...state.mcpTokens];
              if (!state.mcpCurrentUserId) state.mcpCurrentUserId = record.user_id;
            } else {
              state.mcpTokensLoaded = false;
              state.mcpTokensLoading = false;
            }
            appInstance.renderActivePage();
          }
        } catch (err) {
          alert("Não foi possível gerar a chave: " + err.message);
        } finally {
          if (submitBtn) {
            submitBtn.textContent = originalText;
            submitBtn.removeAttribute("disabled");
          }
        }
      });
    }

    document.querySelectorAll(".revoke-mcp-token-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        const tokenId = btn.getAttribute("data-token-id");
        const tokenLabel = btn.getAttribute("data-token-label") || "esta chave";
        if (!confirm(`Revogar a chave "${tokenLabel}"?\n\nO Meta Muse conectado com essa chave perderá acesso ao Lumen imediatamente.`)) {
          return;
        }
        try {
          await app.storage.revokeMcpToken(tokenId);
          if (state.mcpNewTokenReveal && state.mcpNewTokenReveal.id === tokenId) {
            state.mcpNewTokenReveal = null;
          }
          if (Array.isArray(state.mcpTokens)) {
            state.mcpTokens = state.mcpTokens.filter(t => t.id !== tokenId);
          }
          alert(`Chave "${tokenLabel}" revogada com sucesso.`);
          appInstance.renderActivePage();
          appInstance.flushPendingSyncIfIdle();
        } catch (err) {
          alert("Erro ao revogar chave: " + err.message);
        }
      });
    });

    // 10. Handle Signup Form Submit (Admin Only — Edge Function admin-create-user)
    const signupForm = document.getElementById("settings-signup-form");
    if (signupForm) {
      signupForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!app.isAdmin()) return;
        const email = document.getElementById("signup-email").value.trim().toLowerCase();
        const password = document.getElementById("signup-password").value;
        const role = document.getElementById("signup-role").value;

        if (!email || password.length < 6) {
          alert("Por favor, digite um e-mail válido e uma senha com no mínimo 6 caracteres.");
          return;
        }

        const submitBtn = signupForm.querySelector("button[type='submit']");
        const originalText = submitBtn.textContent;
        submitBtn.textContent = "Criando usuário...";
        submitBtn.setAttribute("disabled", "true");

        try {
          await app.storage.signUpUser(email, password, role);
          await app.init();
          alert(`Usuário ${email} criado com sucesso com perfil de ${role === 'admin' ? 'Administrador' : (role === 'editor' ? 'Editor' : 'Leitor')}!`);
          signupForm.reset();
          state.usersListLoaded = false;
          state.usersListLoading = false;
          appInstance.renderActivePage();
        } catch (err) {
          alert("Falha ao cadastrar usuário na nuvem: " + err.message);
        } finally {
          submitBtn.textContent = originalText;
          submitBtn.removeAttribute("disabled");
        }
      });
    }

    // 11. Handle Delete User Click (Admin Only, typed confirmation, no UAC)
    document.querySelectorAll(".delete-cloud-user-btn").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!app.isAdmin()) return;
        const userId = btn.getAttribute("data-user-id");
        const userEmail = btn.getAttribute("data-user-email");

        if (!confirm(`Tem certeza que deseja excluir permanentemente o usuário ${userEmail}?\nEle perderá acesso imediato (inclusive no Meta Muse). Os lançamentos financeiros compartilhados serão preservados.`)) {
          return;
        }

        btn.disabled = true;
        try {
          await app.storage.deleteUser(userId);
          if (app.settings.user_roles && app.settings.user_roles[userEmail.toLowerCase().trim()]) {
            delete app.settings.user_roles[userEmail.toLowerCase().trim()];
            await app.save({ syncSettings: true, settingsKeys: ["user_roles"] });
          } else {
            await app.init();
          }

          alert(`Usuário ${userEmail} excluído com sucesso!`);
          state.usersListLoaded = false;
          state.usersListLoading = false;
          state.mcpTokensLoaded = false;
          state.mcpTokensLoading = false;
          appInstance.renderActivePage();
        } catch (err) {
          alert("Erro ao excluir usuário: " + err.message);
          btn.disabled = false;
        }
      });
    });
  }
}
