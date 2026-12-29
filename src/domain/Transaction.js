/**
 * Transaction.js
 *
 * Immutable append-only versioned transaction domain entity.
 */
class Transaction {
  static generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `tx-${crypto.randomUUID()}`;
    }
    return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }

  static generateTransferGroupId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `trf-${crypto.randomUUID()}`;
    }
    return `trf-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }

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
    version = 1,
    account_id,
    category_id,
    description,
    amount,
    date,
    status = 'planned', // 'planned' | 'confirmed'
    is_active = true,
    created_at,
    updated_at,
    replaced_by_version = null,
    import_batch_id = null,
    parent_id = null,
    is_deleted = false,
    member = 'Casal',
    transfer_group_id = null,
    created_by_user = null,
    user_id = null
  }) {
    this.id = id || Transaction.generateId();
    this.version = Number(version);
    this.account_id = account_id;
    this.category_id = category_id;
    this.description = typeof description === 'string' ? description.trim() : '';

    const rawAmount = Number(amount);
    this.amount = Number.isFinite(rawAmount) ? Math.round(rawAmount * 100) / 100 : rawAmount;
    if (Object.is(this.amount, -0)) this.amount = 0;

    this.date = typeof date === 'string' ? date.trim() : date;
    this.status = status;
    this.is_deleted = is_deleted === true;
    this.is_active = this.is_deleted ? false : (is_active !== false);
    this.created_at = created_at || new Date().toISOString();
    this.updated_at = updated_at || new Date().toISOString();
    this.replaced_by_version = replaced_by_version !== undefined ? replaced_by_version : null;
    this.import_batch_id = import_batch_id !== undefined ? import_batch_id : null;
    this.parent_id = parent_id !== undefined ? parent_id : null;
    this.member = Transaction.normalizeMember(member);
    this.transfer_group_id = transfer_group_id !== undefined && transfer_group_id !== '' ? transfer_group_id : null;
    this.created_by_user = created_by_user || null;
    this.user_id = user_id || null;
  }

  isTransfer() {
    return Boolean(this.transfer_group_id);
  }

  validate() {
    if (!Number.isInteger(this.version) || this.version < 1) {
      throw new Error('A versão da transação deve ser um inteiro maior ou igual a 1.');
    }
    if (!this.account_id) {
      throw new Error('A conta é obrigatória.');
    }
    if (!this.category_id) {
      throw new Error('A categoria é obrigatória.');
    }
    if (!this.description) {
      throw new Error('A descrição é obrigatória.');
    }
    if (!Number.isFinite(this.amount) || this.amount === 0) {
      throw new Error('O valor deve ser um número válido e diferente de zero.');
    }
    if (!Transaction.isValidCalendarDate(this.date)) {
      throw new Error('A data deve ser uma data válida no formato AAAA-MM-DD.');
    }
    if (this.status !== 'planned' && this.status !== 'confirmed') {
      throw new Error('O status deve ser "planned" (planejado) ou "confirmed" (confirmado).');
    }
    if (!this.member || typeof this.member !== 'string' || this.member.trim().length < 1 || this.member.trim().length > 40) {
      throw new Error('O responsável deve ter entre 1 e 40 caracteres.');
    }
    return true;
  }

  /**
   * Creates a new version instance of this transaction with updated fields.
   * Preserves import_batch_id overrides, prevents branching superseded versions,
   * and enforces is_active = false when is_deleted = true.
   */
  createNewVersion(updatedFields = {}) {
    if (this.replaced_by_version !== null && this.replaced_by_version !== undefined) {
      throw new Error(`Não é possível criar nova versão a partir de uma versão já substituída (v${this.version}).`);
    }

    const nextDeleted = updatedFields.is_deleted !== undefined
      ? Boolean(updatedFields.is_deleted)
      : this.is_deleted;

    const nextActive = nextDeleted
      ? false
      : (updatedFields.is_active !== undefined ? Boolean(updatedFields.is_active) : true);

    return new Transaction({
      id: this.id,
      version: this.version + 1,
      account_id: updatedFields.account_id !== undefined ? updatedFields.account_id : this.account_id,
      category_id: updatedFields.category_id !== undefined ? updatedFields.category_id : this.category_id,
      description: updatedFields.description !== undefined ? updatedFields.description : this.description,
      amount: updatedFields.amount !== undefined ? Number(updatedFields.amount) : this.amount,
      date: updatedFields.date !== undefined ? updatedFields.date : this.date,
      status: updatedFields.status !== undefined ? updatedFields.status : this.status,
      is_active: nextActive,
      created_at: this.created_at,
      updated_at: updatedFields.updated_at || new Date().toISOString(),
      replaced_by_version: null,
      import_batch_id: updatedFields.import_batch_id !== undefined ? updatedFields.import_batch_id : this.import_batch_id,
      parent_id: updatedFields.parent_id !== undefined ? updatedFields.parent_id : this.parent_id,
      is_deleted: nextDeleted,
      member: updatedFields.member !== undefined ? updatedFields.member : this.member,
      transfer_group_id: updatedFields.transfer_group_id !== undefined ? updatedFields.transfer_group_id : this.transfer_group_id,
      created_by_user: updatedFields.created_by_user !== undefined ? updatedFields.created_by_user : this.created_by_user,
      user_id: this.user_id
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Transaction;
}
