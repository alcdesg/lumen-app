/**
 * CsvParser.js
 *
 * Handles RFC-4180 CSV file parsing, normalization, and strict validation.
 */
class CsvParser {
  /**
   * Auto-detects delimiter (, or ;) and parses CSV text respecting quoted fields.
   * Expected columns: Data, Descricao, Valor, Categoria, Conta (optional: Responsavel)
   *
   * @param {string} csvText The raw CSV file contents
   * @returns {Object} { transactions: Array, errors: Array }
   */
  static parse(csvText) {
    const errors = [];
    const normalizedTransactions = [];

    if (!csvText || typeof csvText !== 'string') {
      errors.push("O arquivo CSV está vazio.");
      return { transactions: [], errors };
    }

    // Strip UTF-8 BOM if present
    const cleanedText = csvText.replace(/^\uFEFF/, '');
    if (!cleanedText.trim()) {
      errors.push("O arquivo CSV está vazio.");
      return { transactions: [], errors };
    }

    // Detect delimiter from first non-empty line (ignoring content inside double quotes)
    const firstLine = cleanedText.split(/\r?\n/).find(l => l.trim().length > 0) || '';
    const delimiter = this.detectDelimiter(firstLine);

    // Parse all rows using RFC-4180 state machine
    const rows = this.parseRows(cleanedText, delimiter);
    if (rows.length < 2) {
      errors.push("O arquivo deve conter pelo menos o cabeçalho e uma linha de dados.");
      return { transactions: [], errors };
    }

    const columns = rows[0].map(c =>
      c.replace(/^\uFEFF/, '').trim().toLowerCase()
    );

    const colMap = {
      date: columns.findIndex(c => c === 'data' || c === 'date'),
      description: columns.findIndex(c => c === 'descricao' || c === 'descrição' || c === 'description'),
      amount: columns.findIndex(c => c === 'valor' || c === 'amount' || c === 'value'),
      category: columns.findIndex(c => c === 'categoria' || c === 'category'),
      account: columns.findIndex(c => c === 'conta' || c === 'account'),
      member: columns.findIndex(c => c === 'responsavel' || c === 'responsável' || c === 'membro' || c === 'member')
    };

    const missingHeaders = [];
    if (colMap.date === -1) missingHeaders.push("Data");
    if (colMap.description === -1) missingHeaders.push("Descricao");
    if (colMap.amount === -1) missingHeaders.push("Valor");
    if (colMap.category === -1) missingHeaders.push("Categoria");
    if (colMap.account === -1) missingHeaders.push("Conta");

    if (missingHeaders.length > 0) {
      errors.push(`Cabeçalhos obrigatórios ausentes: ${missingHeaders.join(', ')}. Cabeçalhos encontrados: ${columns.join(', ')}`);
      return { transactions: [], errors };
    }

    for (let i = 1; i < rows.length; i++) {
      const values = rows[i];
      const rowNum = i + 1;

      const rawDate = values[colMap.date] !== undefined ? values[colMap.date] : '';
      const rawDesc = values[colMap.description] !== undefined ? values[colMap.description] : '';
      const rawAmount = values[colMap.amount] !== undefined ? values[colMap.amount] : '';
      const rawCat = values[colMap.category] !== undefined ? values[colMap.category] : '';
      const rawAcc = values[colMap.account] !== undefined ? values[colMap.account] : '';
      const rawMember = colMap.member !== -1 && values[colMap.member] !== undefined ? values[colMap.member] : 'Casal';

      if (!rawDate.trim() || !rawDesc.trim() || !rawAmount.trim() || !rawCat.trim() || !rawAcc.trim()) {
        errors.push(`Linha ${rowNum}: Campos vazios ou incompletos.`);
        continue;
      }

      // 1. Normalize & strictly validate calendar date (D/M/YYYY, DD/MM/YYYY, or YYYY-MM-DD)
      const finalDate = this.parseDate(rawDate);
      if (!finalDate) {
        errors.push(`Linha ${rowNum}: Data inválida ou inexistente "${rawDate}". Formatos aceitos: DD/MM/AAAA ou AAAA-MM-DD.`);
        continue;
      }

      // 2. Normalize & strictly validate currency amount
      const finalAmount = this.parseAmount(rawAmount);
      if (finalAmount === null || finalAmount === 0) {
        errors.push(`Linha ${rowNum}: Valor inválido "${rawAmount}". O valor deve ser numérico e diferente de zero.`);
        continue;
      }

      // 3. Trim & collapse internal whitespace
      const description = rawDesc.trim().replace(/\s+/g, ' ');
      const category = rawCat.trim().replace(/\s+/g, ' ');
      const account = rawAcc.trim().replace(/\s+/g, ' ');

      // 4. Normalize Member (accent-insensitive, supports any family member 1..40 chars)
      let finalMember = 'Casal';
      if (rawMember && rawMember.trim()) {
        const trimmedMember = rawMember.trim().replace(/\s+/g, ' ');
        const cleanMember = trimmedMember
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        if (cleanMember === 'paula') {
          finalMember = 'Paula';
        } else if (cleanMember === 'alcides') {
          finalMember = 'Alcides';
        } else if (cleanMember === 'casal' || cleanMember === 'compartilhado') {
          finalMember = 'Casal';
        } else if (trimmedMember.length <= 40) {
          finalMember = trimmedMember;
        } else {
          errors.push(`Linha ${rowNum}: Responsável "${rawMember}" excede o limite de 40 caracteres.`);
          continue;
        }
      }

      normalizedTransactions.push({
        row: rowNum,
        date: finalDate,
        description,
        amount: finalAmount,
        categoryName: category,
        accountName: account,
        member: finalMember
      });
    }

    return {
      transactions: normalizedTransactions,
      errors
    };
  }

  /**
   * Detects CSV delimiter outside double quotes (; vs ,).
   */
  static detectDelimiter(headerLine) {
    let semicolons = 0;
    let commas = 0;
    let inQuotes = false;
    for (let i = 0; i < headerLine.length; i++) {
      const ch = headerLine[i];
      if (ch === '"') {
        if (inQuotes && headerLine[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes) {
        if (ch === ';') semicolons++;
        else if (ch === ',') commas++;
      }
    }
    return semicolons > 0 && semicolons >= commas ? ';' : ',';
  }

  /**
   * Strict calendar date parser: accepts D/M/YYYY, DD/MM/YYYY, or YYYY-MM-DD.
   * Rejects non-existent calendar dates like 31/02/2026 or 2026-02-29.
   */
  static parseDate(rawDate) {
    const clean = rawDate.trim();
    let y, m, d;

    const brMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(clean);
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);

    if (brMatch) {
      d = Number(brMatch[1]);
      m = Number(brMatch[2]);
      y = Number(brMatch[3]);
    } else if (isoMatch) {
      y = Number(isoMatch[1]);
      m = Number(isoMatch[2]);
      d = Number(isoMatch[3]);
    } else {
      return null;
    }

    if (y < 1970 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) {
      return null;
    }

    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return null;
    }

    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  /**
   * Robust currency/number parser supporting PT-BR and US formats:
   * - "R$ -1.500,20" -> -1500.2
   * - "1,500.20" -> 1500.2
   * - "-1.500" (PT-BR thousands) -> -1500
   * - "(150,00)" / "150,00-" / "−150,00" -> -150
   * Rejects NaN, Infinity, malformed strings.
   */
  static parseAmount(rawAmount) {
    let str = String(rawAmount).trim();
    if (!str) return null;

    // Detect accounting parentheses negative: (150,00)
    let isNegative = false;
    if (/^\(.*\)$/.test(str)) {
      isNegative = true;
      str = str.slice(1, -1).trim();
    }

    // Remove currency symbols (R$, r$, $) and all whitespace/NBSP
    str = str
      .replace(/r\$/gi, '')
      .replace(/\$/g, '')
      .replace(/[\s\u00A0]/g, '')
      .replace(/\u2212/g, '-'); // Unicode minus

    // Handle trailing minus (e.g. "150,00-")
    if (str.endsWith('-') && !str.startsWith('-')) {
      isNegative = true;
      str = str.slice(0, -1);
    }

    // Handle leading sign
    if (str.startsWith('-')) {
      isNegative = !isNegative;
      str = str.slice(1);
    } else if (str.startsWith('+')) {
      str = str.slice(1);
    }

    if (!str || !/^[\d.,]+$/.test(str)) {
      return null;
    }

    const hasComma = str.includes(',');
    const hasDot = str.includes('.');

    if (hasComma && hasDot) {
      // Whichever separator appears last is the decimal separator
      if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
        // PT-BR: 1.234,56
        str = str.replace(/\./g, '').replace(',', '.');
      } else {
        // US: 1,234.56
        str = str.replace(/,/g, '');
      }
    } else if (hasComma) {
      // Multiple commas like 1,234,567 -> thousands separator; single comma -> PT-BR decimal
      const commaCount = (str.match(/,/g) || []).length;
      if (commaCount > 1 && /^\d{1,3}(,\d{3})+$/.test(str)) {
        str = str.replace(/,/g, '');
      } else {
        str = str.replace(',', '.');
      }
    } else if (hasDot) {
      // PT-BR integer thousands (e.g. 1.500 or 1.250.000)
      if (/^\d{1,3}(\.\d{3})+$/.test(str)) {
        str = str.replace(/\./g, '');
      }
    }

    const parsed = Number(str);
    if (!Number.isFinite(parsed)) {
      return null;
    }

    const signed = isNegative ? -parsed : parsed;
    const rounded = Math.round(signed * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  /**
   * RFC-4180 CSV tokenizer: supports double quotes only (apostrophes do not toggle quotes),
   * escaped quotes (""), and multiline quoted fields.
   */
  static parseRows(text, delimiter) {
    const rows = [];
    let currentRow = [];
    let currentField = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            currentField += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          currentField += ch;
        }
      } else {
        if (ch === '"' && currentField.trim() === '') {
          inQuotes = true;
          currentField = '';
        } else if (ch === delimiter) {
          currentRow.push(currentField.trim());
          currentField = '';
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          currentRow.push(currentField.trim());
          if (currentRow.some(cell => cell.length > 0)) {
            rows.push(currentRow);
          }
          currentRow = [];
          currentField = '';
        } else if (ch === '\n') {
          currentRow.push(currentField.trim());
          if (currentRow.some(cell => cell.length > 0)) {
            rows.push(currentRow);
          }
          currentRow = [];
          currentField = '';
        } else {
          currentField += ch;
        }
      }
    }

    currentRow.push(currentField.trim());
    if (currentRow.some(cell => cell.length > 0)) {
      rows.push(currentRow);
    }

    return rows;
  }

  /**
   * Legacy single-line helper preserved for backwards compatibility with any caller/tests.
   */
  static splitCsvLine(line, delimiter) {
    const parsed = this.parseRows(line, delimiter);
    return parsed.length > 0 ? parsed[0] : [];
  }
}
