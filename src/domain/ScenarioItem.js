/**
 * ScenarioItem.js
 *
 * Domain entity representing an isolated item inside a simulation Scenario.
 */
class ScenarioItem {
  static normalizeMember(member) {
    const clean = String(member || '').replace(/\s+/g, ' ').trim();
    if (!clean) return 'Casal';
    const norm = clean
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (norm === 'paula') return 'Paula';
    if (norm === 'alcides') return 'Alcides';
    if (norm === 'casal' || norm === 'compartilhado') return 'Casal';
    return clean;
  }

  static isValidCalendarDate(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return false;
    }
    const [y, m, d] = dateStr.split('-').map(Number);
    if (y < 1970 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) {
      return false;
    }
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  constructor({
    id,
    scenario_id,
    type = 'expense', // 'expense' | 'income'
    amount,
    description,
    date, // 'YYYY-MM-DD' - MANDATORY
    category_id = null,
    account_id = null,
    member = 'Casal',
    status = 'draft', // 'draft' | 'materialized'
    materialized_transaction_id = null,
    valor_orcado = null,
    data_orcada = null,
    created_at,
    updated_at,
    created_by_user = null,
    user_id = null
  }) {
    this.id = id || (
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `scen-item-${crypto.randomUUID()}`
        : `scen-item-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
    );
    this.scenario_id = scenario_id;
    this.type = type;
    const parsedAmount = amount === '' || amount === null || amount === undefined ? NaN : Number(amount);
    this.amount = Number.isFinite(parsedAmount) ? Math.round(parsedAmount * 100) / 100 : parsedAmount;
    this.description = typeof description === 'string' ? description.trim() : '';
    this.date = typeof date === 'string' ? date.trim() : '';
    this.category_id = category_id || null;
    this.account_id = account_id || null;
    this.member = ScenarioItem.normalizeMember(member);
    this.status = status;
    this.materialized_transaction_id = materialized_transaction_id || null;

    if (valor_orcado === '' || valor_orcado === null || valor_orcado === undefined) {
      this.valor_orcado = null;
    } else {
      const parsedOrcado = Number(valor_orcado);
      this.valor_orcado = Number.isFinite(parsedOrcado) ? Math.round(parsedOrcado * 100) / 100 : parsedOrcado;
    }

    this.data_orcada = data_orcada || null;
    this.created_at = created_at || new Date().toISOString();
    this.updated_at = updated_at || new Date().toISOString();
    this.created_by_user = created_by_user || null;
    this.user_id = user_id || null;
  }

  validate() {
    if (!this.scenario_id) {
      throw new Error('O item precisa estar associado a um cenário.');
    }
    if (!this.description) {
      throw new Error('A descrição do item é obrigatória.');
    }
    if (!Number.isFinite(this.amount) || this.amount <= 0) {
      throw new Error('O valor do item deve ser um número válido maior que zero.');
    }
    if (!ScenarioItem.isValidCalendarDate(this.date)) {
      throw new Error('A data do item é obrigatória e deve ser válida no formato AAAA-MM-DD.');
    }
    if (this.type !== 'expense' && this.type !== 'income') {
      throw new Error('O tipo deve ser "expense" (despesa) ou "income" (receita).');
    }
    if (this.status !== 'draft' && this.status !== 'materialized') {
      throw new Error('O status do item deve ser "draft" ou "materialized".');
    }
    if (!this.member || typeof this.member !== 'string' || this.member.trim().length < 1 || this.member.trim().length > 40) {
      throw new Error('O responsável deve ter entre 1 e 40 caracteres.');
    }
    if (this.status === 'materialized') {
      if (!this.materialized_transaction_id) {
        throw new Error('Item materializado deve referenciar a transação operacional criada.');
      }
      if (!Number.isFinite(this.valor_orcado) || this.valor_orcado <= 0) {
        throw new Error('Item materializado deve conter valor_orcado válido.');
      }
      if (!ScenarioItem.isValidCalendarDate(this.data_orcada)) {
        throw new Error('Item materializado deve conter data_orcada válida.');
      }
    }
    return true;
  }

  isMaterialized() {
    return this.status === 'materialized';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ScenarioItem;
}
