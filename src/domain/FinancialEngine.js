/**
 * FinancialEngine.js
 *
 * Central domain engine for calculations. Does not interact with UI or DB.
 * Pure mathematical functions using integer centavos and UTC calendar arithmetic
 * to eliminate IEEE-754 drift and timezone/DST off-by-one bugs.
 */

class FinancialEngine {
  static toCents(value) {
    const num = Number(value || 0);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 100);
  }

  static fromCents(cents) {
    const val = Math.round(cents) / 100;
    return Object.is(val, -0) ? 0 : val;
  }

  /**
   * Strict ISO calendar date validator (YYYY-MM-DD, rejects impossible dates like 2026-02-29).
   */
  static isValidISODate(dateStr) {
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

  /**
   * Parses a valid YYYY-MM-DD string to UTC midnight timestamp (ms).
   */
  static parseISODateUTC(dateStr) {
    if (!this.isValidISODate(dateStr)) return NaN;
    const [y, m, d] = dateStr.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }

  /**
   * Formats a Date object or YYYY-MM-DD string as YYYY-MM-DD without UTC-to-local shift.
   */
  static formatDate(date) {
    if (typeof date === 'string') {
      const trimmed = date.trim();
      if (this.isValidISODate(trimmed)) {
        return trimmed;
      }
      const parsed = new Date(trimmed);
      if (isNaN(parsed.getTime())) {
        throw new Error(`Data inválida para formatação: "${date}"`);
      }
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }

    if (date instanceof Date) {
      if (isNaN(date.getTime())) {
        throw new Error('Objeto Date inválido para formatação.');
      }
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }

    const d = new Date(date);
    if (isNaN(d.getTime())) {
      throw new Error(`Data inválida para formatação: "${date}"`);
    }
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Exact calendar day difference between two YYYY-MM-DD strings (DST-safe via UTC).
   */
  static daysBetween(startDateStr, endDateStr) {
    const startMs = this.parseISODateUTC(startDateStr);
    const endMs = this.parseISODateUTC(endDateStr);
    if (isNaN(startMs) || isNaN(endMs)) return 0;
    return Math.round((endMs - startMs) / 86400000);
  }

  /**
   * Generates a list of date strings YYYY-MM-DD between two dates inclusive (UTC-safe, bounded).
   */
  static getDaysRange(startDateStr, endDateStr) {
    const startMs = this.parseISODateUTC(startDateStr);
    const endMs = this.parseISODateUTC(endDateStr);
    if (isNaN(startMs) || isNaN(endMs) || startMs > endMs) {
      return [];
    }

    const totalDays = Math.round((endMs - startMs) / 86400000) + 1;
    const MAX_DAYS = 55000; // ~150 years safety cap against malformed dates
    if (totalDays > MAX_DAYS) {
      throw new Error(`Intervalo de datas excessivo (${totalDays} dias). Verifique as datas cadastradas.`);
    }

    const days = [];
    for (let i = 0; i < totalDays; i++) {
      const dt = new Date(startMs + i * 86400000);
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      days.push(`${y}-${m}-${d}`);
    }
    return days;
  }

  /**
   * Helper to add N calendar days to a YYYY-MM-DD string (DST-safe via UTC).
   */
  static addDays(dateStr, days) {
    const baseMs = this.parseISODateUTC(dateStr);
    if (isNaN(baseMs)) {
      throw new Error(`Data inválida em addDays: "${dateStr}"`);
    }
    const dt = new Date(baseMs + Number(days) * 86400000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Defensively filters transactions to active, non-deleted rows belonging to active accounts.
   */
  static filterEffectiveTransactions(accounts, transactions) {
    const hasAccountsFilter = Array.isArray(accounts);
    const activeAccounts = hasAccountsFilter ? accounts.filter(acc => acc && acc.is_active !== false) : [];
    const activeAccountIds = new Set(activeAccounts.map(acc => acc.id));

    return (transactions || []).filter(t => {
      if (!t || t.is_active === false || t.is_deleted === true) return false;
      if (hasAccountsFilter && !activeAccountIds.has(t.account_id)) return false;
      return true;
    });
  }

  /**
   * Projects daily balances and totals for a range of dates using integer centavos arithmetic.
   *
   * @param {Array} accounts Accounts list
   * @param {Array} transactions Transactions list (defensively filtered)
   * @param {string} startDateStr YYYY-MM-DD
   * @param {string} endDateStr YYYY-MM-DD
   * @returns {Object} Mapping from 'YYYY-MM-DD' to { date, income, expense, balance, transactions }
   */
  static calculateDailyBalances(accounts, transactions, startDateStr, endDateStr) {
    const activeAccounts = (accounts || []).filter(acc => acc && acc.is_active !== false);
    const effectiveTxs = this.filterEffectiveTransactions(accounts, transactions);

    // 1. Base balance of all active accounts in centavos
    const initialCents = activeAccounts.reduce((sum, acc) => sum + this.toCents(acc.initial_balance), 0);

    // 2. Sum all effective transactions strictly prior to startDateStr
    const priorCents = effectiveTxs
      .filter(t => t.date < startDateStr)
      .reduce((sum, t) => sum + this.toCents(t.amount), 0);

    let runningCents = initialCents + priorCents;

    // 3. Group in-range transactions by date
    const days = this.getDaysRange(startDateStr, endDateStr);
    const dailyBalances = {};
    const txByDate = {};

    effectiveTxs.forEach(t => {
      if (t.date >= startDateStr && t.date <= endDateStr) {
        if (!txByDate[t.date]) txByDate[t.date] = [];
        txByDate[t.date].push(t);
      }
    });

    // 4. Calculate day by day in integer centavos
    days.forEach(day => {
      const dayTxs = txByDate[day] || [];
      let incomeCents = 0;
      let expenseCents = 0;
      let netChangeCents = 0;

      dayTxs.forEach(t => {
        const c = this.toCents(t.amount);
        netChangeCents += c;
        // Internal transfers affect account balance (and net to 0 across all accounts)
        // but must never inflate operational income/expense totals.
        if (!t.transfer_group_id) {
          if (c > 0) incomeCents += c;
          else if (c < 0) expenseCents += Math.abs(c);
        }
      });

      runningCents += netChangeCents;

      dailyBalances[day] = {
        date: day,
        income: this.fromCents(incomeCents),
        expense: this.fromCents(expenseCents),
        balance: this.fromCents(runningCents),
        transactions: dayTxs
      };
    });

    return dailyBalances;
  }

  /**
   * Calculates primary KPIs for the decision panel based on a 30-day projection from today.
   */
  static calculateKPIs(dailyBalances, transactions, todayStr, accounts = null) {
    const todayData = dailyBalances[todayStr] || { balance: 0 };
    const cashToday = this.fromCents(this.toCents(todayData.balance));

    const futureDays = this.getDaysRange(todayStr, this.addDays(todayStr, 30));

    let cashFuture = cashToday;
    let lowestBalance = cashToday;
    let lowestBalanceDate = todayStr;

    futureDays.forEach(day => {
      const dayData = dailyBalances[day];
      if (dayData) {
        const bal = this.fromCents(this.toCents(dayData.balance));
        if (bal < lowestBalance) {
          lowestBalance = bal;
          lowestBalanceDate = day;
        }
        cashFuture = bal;
      }
    });

    const decisionMargin = lowestBalance;

    const effectivePool = Array.isArray(accounts)
      ? this.filterEffectiveTransactions(accounts, transactions)
      : (transactions || []).filter(t => t && t.is_active !== false && !t.is_deleted);

    let daysToNextIncome = null;
    const futureIncomes = effectivePool
      .filter(t => t.date > todayStr && t.amount > 0 && !t.transfer_group_id)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (futureIncomes.length > 0) {
      daysToNextIncome = this.daysBetween(todayStr, futureIncomes[0].date);
    }

    return {
      cashToday,
      cashFuture,
      lowestBalance,
      lowestBalanceDate,
      decisionMargin,
      daysToNextIncome
    };
  }

  /**
   * Calculates visual intensity classification for a day (centavo-normalized).
   */
  static getIntensity(balance) {
    const normalized = this.fromCents(this.toCents(balance));
    if (normalized < 0) {
      return 'negative';
    } else if (normalized <= 1500) {
      return 'critical';
    } else if (normalized <= 4000) {
      return 'warning';
    } else if (normalized <= 10000) {
      return 'comfortable';
    } else {
      return 'very_comfortable';
    }
  }

  /**
   * Calculates cash flow grouped by fortnights (1st-15th and 16th-end of month) for any year.
   */
  static calculateFortnightlyBalances(accounts, transactions, year) {
    const monthNames = [
      "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
      "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    const startCalcDate = `${year}-01-01`;
    const endCalcDate = `${year}-12-31`;
    const effectiveTxs = this.filterEffectiveTransactions(accounts, transactions);
    const dailyBalances = this.calculateDailyBalances(accounts, effectiveTxs, startCalcDate, endCalcDate);

    const fortnights = [];

    for (let m = 0; m < 12; m++) {
      const monthStr = String(m + 1).padStart(2, '0');
      const lastDay = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      const lastDayStr = String(lastDay).padStart(2, '0');

      const q1Start = `${year}-${monthStr}-01`;
      const q1End = `${year}-${monthStr}-15`;

      const q2Start = `${year}-${monthStr}-16`;
      const q2End = `${year}-${monthStr}-${lastDayStr}`;

      [
        { qNum: 1, startDate: q1Start, endDate: q1End, label: `1ª Quinzena (01/15)` },
        { qNum: 2, startDate: q2Start, endDate: q2End, label: `2ª Quinzena (16/${lastDayStr})` }
      ].forEach(q => {
        const qTxs = effectiveTxs.filter(t => t.date >= q.startDate && t.date <= q.endDate);

        let incomeCents = 0;
        let expenseCents = 0;
        qTxs.forEach(t => {
          if (t.transfer_group_id) return;
          const c = this.toCents(t.amount);
          if (c > 0) incomeCents += c;
          else if (c < 0) expenseCents += Math.abs(c);
        });

        const income = this.fromCents(incomeCents);
        const expense = this.fromCents(expenseCents);
        const net = this.fromCents(incomeCents - expenseCents);
        const endBalance = dailyBalances[q.endDate] ? dailyBalances[q.endDate].balance : 0;

        const topIncomes = qTxs
          .filter(t => t.amount > 0 && !t.transfer_group_id)
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 3);

        const topExpenses = qTxs
          .filter(t => t.amount < 0 && !t.transfer_group_id)
          .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
          .slice(0, 3);

        fortnights.push({
          year,
          monthIndex: m,
          monthName: monthNames[m],
          qNum: q.qNum,
          periodKey: `${year}-${monthStr}-Q${q.qNum}`,
          label: q.label,
          startDate: q.startDate,
          endDate: q.endDate,
          income,
          expense,
          net,
          endBalance,
          transactions: qTxs,
          topIncomes,
          topExpenses
        });
      });
    }

    return fortnights;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FinancialEngine;
}
