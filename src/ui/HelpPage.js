class HelpPage {
  static render(app, state) {
    return `
      <div class="help-container animate-fade-in" style="display: flex; flex-direction: column; gap: 24px; max-width: 960px; margin: 0 auto; padding-bottom: 40px;">

        <!-- Header -->
        <div class="section-card" style="background: linear-gradient(135deg, var(--bg-card) 0%, rgba(110, 68, 255, 0.08) 100%); border-color: var(--accent-primary-glow);">
          <h2 style="font-size: 24px; color: var(--text-main); margin-bottom: 8px;">Guia do Usuário — Lumen</h2>
          <p style="font-size: 13px; color: var(--text-secondary); line-height: 1.6;">
            O <strong>Lumen</strong> é um controlador financeiro pessoal com projeção diária de fluxo de caixa em horizonte de 30 dias,
            integrado em tempo real ao <strong>Supabase Cloud</strong> e ao <strong>Meta Muse IA (MCP)</strong>.
          </p>
        </div>

        <!-- Primeiros Passos (Primeiro Uso / Banco Zerado) -->
        <div class="section-card" style="border-left: 4px solid var(--accent-primary);">
          <h3 style="margin-bottom: 12px;">🚀 Primeiros Passos (Começando do Zero)</h3>
          <ol style="padding-left: 20px; font-size: 13px; color: var(--text-secondary); line-height: 1.75; display: flex; flex-direction: column; gap: 6px;">
            <li><strong>Use o Assistente de Configuração (ou cadastre manualmente):</strong> ao começar sem contas, o <strong>Assistente de 3 passos</strong> abre automaticamente (ou clique em <strong>✨ Assistente de Configuração</strong> em <a href="#accounts" style="color: var(--accent-secondary); font-weight: 600;">Contas & Categorias</a>) para criar contas, categorias do casal e recorrentes iniciais sem duplicar nada.</li>
            <li><strong>Lance suas receitas e despesas previstas:</strong> clique em <strong>Nova Movimentação</strong> (topo direito) ou use <a href="#recurring" style="color: var(--accent-secondary); font-weight: 600;">Faturas & Recorrentes</a> para montar seus meses futuros rapidamente.</li>
            <li><strong>Acompanhe sua Margem de Decisão:</strong> volte ao <a href="#panel" style="color: var(--accent-secondary); font-weight: 600;">Painel Lumen</a> para ver o menor saldo projetado nos próximos 30 dias — sua folga real para gastar ou investir hoje sem comprometer contas futuras.</li>
            <li><strong>Conecte o Meta Muse IA (Opcional):</strong> gere sua chave pessoal em <a href="#settings" style="color: var(--accent-secondary); font-weight: 600;">Configurações → Integração Meta Muse IA</a> para lançar gastos, parcelar compras e conciliar saldos direto pelo WhatsApp ou app do Muse.</li>
          </ol>
        </div>

        <!-- 2-column Grid: Core Workflows -->
        <div class="help-grid-2">
          <!-- Margem de Decisão & Painel -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">📊 Painel & Margem de Decisão</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              A <strong>Margem de Decisão</strong> calcula dia a dia o menor saldo consolidado nos próximos 30 dias:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li><strong>Positiva (verde):</strong> valor seguro disponível hoje sem ficar no vermelho no mês.</li>
              <li><strong>Negativa (vermelho):</strong> alerta antecipado da data e valor de um futuro estouro de caixa.</li>
              <li><strong>Realizado vs Previsto:</strong> lançamentos até hoje nascem como <em>Confirmados</em>; datas futuras nascem como <em>Planejados</em>.</li>
              <li><strong>Transferências entre contas (⇄):</strong> no botão <em>Nova Movimentação</em>, use <strong>⇄ Transferência</strong> para mover saldo entre contas próprias sem distorcer receitas, despesas ou gráficos.</li>
            </ul>
          </div>

          <!-- Faturas & Parcelamentos Nx -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">💳 Faturas, Recorrentes & Parcelamentos (Nx)</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              Em <a href="#recurring" style="color: var(--accent-secondary); font-weight: 600;">Faturas & Recorrentes</a>, você atualiza cartões e contas fixas sem abrir mês por mês:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li><strong>Grade Mensal:</strong> edite vários meses numa tela única, replique valores adiante ou adicione o próximo mês com 1 clique.</li>
              <li><strong>Parcelamento Nx:</strong> informe o valor da parcela ou o total (dividido em centavos exatos) e o sistema soma nas faturas existentes e cria os meses futuros faltantes atomicamente.</li>
              <li><strong>Proteção de histórico:</strong> meses já <em>Realizados</em> ficam travados por padrão contra edições acidentais.</li>
            </ul>
          </div>

          <!-- Conciliação Bancária -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">⚖️ Conciliação Bancária (Grão Diário)</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              Quando o saldo do Lumen divergir do aplicativo do banco, clique em <strong>Conciliar</strong> no Painel ou em Contas:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li>O Lumen compara o saldo real apenas com lançamentos <strong>Confirmados</strong> até a data escolhida.</li>
              <li>Se houver contas vencidas ainda <em>Planejadas</em>, o modal avisa antes para que você possa confirmá-las em <a href="#tasks" style="color: var(--accent-secondary); font-weight: 600;">Tarefas</a>.</li>
              <li>Confirmando, grava um único <strong>Ajuste de Conciliação</strong> isolado dos gráficos de distribuição de gastos.</li>
            </ul>
          </div>

          <!-- Integração Meta Muse IA (MCP) -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">✨ Integração Meta Muse IA (MCP)</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              Cada usuário autenticado pode conectar seu próprio <strong>Meta Muse IA</strong> com autonomia em <a href="#settings" style="color: var(--accent-secondary); font-weight: 600;">Configurações</a>:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li>Gere uma chave pessoal (armazenada apenas como hash SHA-256), copie a URL MCP e o prompt pronto.</li>
              <li>Cole a chave somente no <em>Secure Credentials Store</em> do Muse — a conexão fica salva na nuvem da Meta para todos os seus dispositivos.</li>
              <li>Envie fotos de recibos/extratos, arquivos <strong>CSV/OFX</strong> ou áudios com vários gastos: o Muse valida em lote com prévia, sugestão de categorias e rollback de lote antes de gravar — e também monta o ambiente do zero via <code>setup_initial_workspace</code>.</li>
              <li>Peça relatórios históricos comparativos (3/6/12 meses), transferências entre contas, acompanhamento de orçamentos (<code>list_budgets</code> / <code>manage_budget</code>) e exportação em CSV/JSON direto na conversa — sempre respeitando seu perfil e privacidade, com selo <strong>✨ via Muse</strong> na Auditoria.</li>
            </ul>
          </div>

          <!-- Orçamentos Mensais por Categoria -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">🎯 Orçamentos Mensais por Categoria</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              Em <a href="#budgets" style="color: var(--accent-secondary); font-weight: 600;">Orçamentos</a> (e no card resumo do <strong>Painel Lumen</strong>), acompanhe em tempo real quanto ainda pode gastar em cada categoria de despesa:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li><strong>Padrão mensal + exceção pontual:</strong> defina um teto que vale todo mês e ajuste apenas meses sazonais (ex.: Dezembro) sem alterar os demais; excluir o ajuste restaura o teto padrão.</li>
              <li><strong>Realizado + Previsto:</strong> a barra soma despesas confirmadas e planejadas em centavos exatos (ignorando transferências e ajustes de conciliação) com alertas automáticos em <strong>80%</strong> e <strong>100%</strong>.</li>
              <li><strong>No Meta Muse IA:</strong> pergunte <em>"quanto ainda posso gastar em Supermercado este mês?"</em> ou peça para ajustar tetos usando <code>list_budgets</code> e <code>manage_budget</code>.</li>
            </ul>
          </div>

          <!-- Cenários & Projetos -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">🔭 Cenários & Projetos</h3>
            <p style="font-size: 12px; color: var(--text-secondary); line-height: 1.6; margin-bottom: 10px;">
              Em <a href="#scenarios" style="color: var(--accent-secondary); font-weight: 600;">Cenários & Projetos</a>, simule viagens, reformas ou grandes compras em um espaço isolado:
            </p>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li><strong>Justaposição sem contaminar o caixa:</strong> veja o impacto data a data sobre seu saldo real projetado.</li>
              <li><strong>Promoção seletiva ou em lote:</strong> quando decidir executar, promova itens rascunho para o fluxo real congelando o valor orçado original.</li>
            </ul>
          </div>

          <!-- Tarefas, Extratos CSV/OFX & Auditoria -->
          <div class="section-card">
            <h3 style="margin-bottom: 10px;">🛡️ Tarefas, Extratos (CSV/OFX) & Auditoria</h3>
            <ul style="padding-left: 18px; font-size: 12px; color: var(--text-secondary); line-height: 1.65;">
              <li><strong>Tarefas:</strong> confirme lançamentos vencidos ajustando o valor final, ou adie em 7 dias a partir de hoje.</li>
              <li><strong>Importar Extrato (CSV/OFX) & Backup:</strong> suba extratos bancários <strong>.ofx / .qfx</strong> (Itaú, Nubank, Bradesco, BB, Inter, Santander) ou planilhas <strong>.csv</strong> (com modelo pronto para Excel), revise categorias sugeridas automaticamente, concilie planejados e use <strong>Reverter Lote (Rollback)</strong> em 1 clique. Baixe seu <strong>Backup Completo (.json)</strong> em <a href="#settings" style="color: var(--accent-secondary); font-weight: 600;">Configurações</a>.</li>
              <li><strong>Auditoria & Lixeira:</strong> nenhuma edição ou exclusão apaga histórico — tudo gera versão <code>v1 → v2</code> auditável e restaurável na Lixeira de Transações.</li>
            </ul>
          </div>
        </div>

        <!-- Perfis de Acesso & Segurança -->
        <div class="section-card">
          <h3 style="margin-bottom: 10px;">🔐 Perfis de Acesso (RBAC) & Privacidade</h3>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; font-size: 12px; color: var(--text-secondary); line-height: 1.55;">
            <div style="background: var(--bg-sidebar); padding: 12px; border-radius: 8px; border: 1px solid var(--border-color);">
              <strong style="color: var(--color-income);">Administrador</strong>
              <p style="margin-top: 4px;">Acesso completo: gerencia usuários, papéis (RBAC), privacidade de contas restritas, revogação de emergência de chaves MCP e reset de dados.</p>
            </div>
            <div style="background: var(--bg-sidebar); padding: 12px; border-radius: 8px; border: 1px solid var(--border-color);">
              <strong style="color: var(--color-warning);">Editor</strong>
              <p style="margin-top: 4px;">Pode criar, editar, confirmar, conciliar, parcelar, importar extratos (CSV/OFX) e gerenciar suas próprias chaves do Meta Muse nas contas autorizadas.</p>
            </div>
            <div style="background: var(--bg-sidebar); padding: 12px; border-radius: 8px; border: 1px solid var(--border-color);">
              <strong style="color: var(--text-main);">Leitor (Viewer)</strong>
              <p style="margin-top: 4px;">Acesso somente leitura (tanto no Web quanto no Meta Muse). Ideal para consulta sem risco de alterar o orçamento.</p>
            </div>
          </div>
        </div>

      </div>
    `;
  }
}
