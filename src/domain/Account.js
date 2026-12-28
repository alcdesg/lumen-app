/**
 * Account.js
 *
 * Account domain entity.
 */
class Account {
  constructor({
    id,
    name,
    initial_balance = 0,
    is_active = true,
    created_at,
    updated_at,
    created_by_user = null,
    allowed_emails = [],
    user_id = null
  }) {
    this.id = id || (
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `acc-${crypto.randomUUID()}`
        : `acc-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
    );
    this.name = typeof name === 'string' ? name.trim() : '';

    if (initial_balance === '' || initial_balance === null || initial_balance === undefined) {
      this.initial_balance = initial_balance === '' ? NaN : 0;
    } else {
      const parsed = Number(initial_balance);
      this.initial_balance = Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : parsed;
    }

    this.is_active = is_active !== false;
    this.created_at = created_at || new Date().toISOString();
    this.updated_at = updated_at || new Date().toISOString();
    this.created_by_user = created_by_user || null;
    this.allowed_emails = Array.isArray(allowed_emails) ? allowed_emails : [];
    this.user_id = user_id || null;
  }

  validate() {
    if (!this.name) {
      throw new Error('O nome da conta é obrigatório.');
    }
    if (!Number.isFinite(this.initial_balance)) {
      throw new Error('O saldo inicial deve ser um valor numérico válido.');
    }
    if (!Array.isArray(this.allowed_emails)) {
      throw new Error('A lista de e-mails permitidos deve ser um array.');
    }
    return true;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Account;
}
