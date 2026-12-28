/**
 * Category.js
 *
 * Category domain entity.
 */
class Category {
  constructor({ id, name, type, is_active = true, created_by_user = null, user_id = null }) {
    this.id = id || (
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `cat-${crypto.randomUUID()}`
        : `cat-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
    );
    this.name = typeof name === 'string' ? name.trim() : '';
    this.type = type; // 'income' | 'expense'
    this.is_active = is_active !== false;
    this.created_by_user = created_by_user || null;
    this.user_id = user_id || null;
  }

  validate() {
    if (!this.name) {
      throw new Error('O nome da categoria é obrigatório.');
    }
    if (this.type !== 'income' && this.type !== 'expense') {
      throw new Error('O tipo da categoria deve ser "income" (receita) ou "expense" (despesa).');
    }
    return true;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Category;
}
