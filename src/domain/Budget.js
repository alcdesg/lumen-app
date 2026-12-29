/**
 * Budget.js
 *
 * Represents a monthly spending budget (cap) for an expense category.
 * Supports:
 * - Default recurring monthly cap (month_key = '') applying to every month
 * - Specific-month override (month_key = 'YYYY-MM') taking precedence only in that month
 * - Scope by member ('all' = all members combined, or specific member like 'Casal', 'Paula', 'Alcides')
 */
class Budget {
  constructor({
    id,
    category_id,
    member = 'all',
    month_key = '',
    limit_amount,
    alert_threshold = 80,
    is_active = true,
    created_at,
    updated_at,
    created_by_user,
    user_id
  }) {
    this.id = id || `bdg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    this.category_id = category_id;
    this.member = Budget.normalizeScopeMember(member);
    this.month_key = Budget.normalizeMonthKey(month_key);
    this.limit_amount = Number(limit_amount);
    this.alert_threshold = Math.trunc(Number(alert_threshold ?? 80));
    this.is_active = is_active !== undefined ? Boolean(is_active) : true;
    this.created_at = created_at || new Date().toISOString();
    this.updated_at = updated_at || this.created_at;
    this.created_by_user = created_by_user || null;
    if (user_id) this.user_id = user_id;
  }

  static normalizeScopeMember(val) {
    const clean = String(val === null || val === undefined ? '' : val).replace(/\s+/g, ' ').trim();
    if (!clean) return 'all';
    const norm = clean
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (norm === 'all' || norm === 'todos' || norm === 'todas' || norm === 'geral') {
      return 'all';
    }
    if (typeof Transaction !== 'undefined' && typeof Transaction.normalizeMember === 'function') {
      return Transaction.normalizeMember(clean);
    }
    return clean.slice(0, 40);
  }

  static normalizeMonthKey(val) {
    if (val === null || val === undefined) return '';
    return String(val).trim();
  }

  static isValidMonthKey(monthKey) {
    if (monthKey === '') return true;
    if (typeof monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(monthKey)) return false;
    const [y, m] = monthKey.split('-').map(Number);
    return y >= 1970 && y <= 2150 && m >= 1 && m <= 12;
  }

  validate() {
    if (!this.category_id || typeof this.category_id !== 'string') {
      throw new Error('Selecione uma categoria de despesa válida para o orçamento.');
    }
    if (!this.member || this.member.length > 40) {
      throw new Error('Responsável do orçamento inválido (máximo 40 caracteres).');
    }
    if (!Budget.isValidMonthKey(this.month_key)) {
      throw new Error(`Mês de vigência inválido "${this.month_key}". Use "AAAA-MM" ou deixe vazio para padrão mensal.`);
    }
    if (!Number.isFinite(this.limit_amount)) {
      throw new Error('O limite mensal do orçamento deve ser um valor positivo (> 0).');
    }
    if (typeof FinancialEngine !== 'undefined') {
      this.limit_amount = FinancialEngine.fromCents(FinancialEngine.toCents(this.limit_amount));
    }
    if (this.limit_amount <= 0) {
      throw new Error('O limite mensal do orçamento deve ser um valor positivo (> 0).');
    }
    if (!Number.isInteger(this.alert_threshold) || this.alert_threshold < 1 || this.alert_threshold > 100) {
      throw new Error('O percentual de alerta deve ser um número inteiro entre 1 e 100.');
    }
    return true;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Budget;
}
