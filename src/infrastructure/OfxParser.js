/**
 * OfxParser.js
 *
 * Zero-dependency parser for Brazilian & international bank statements in OFX 1.x (SGML)
 * and OFX 2.x (XML) formats (.ofx / .qfx).
 * Handles UTF-8 and Windows-1252 / ISO-8859-1 encodings cleanly.
 */
class OfxParser {
  /**
   * Decodes an ArrayBuffer preferring strict UTF-8, falling back to Windows-1252
   * (very common in Brazilian banks' OFX 1.x files such as Itaú, BB, Bradesco, Santander).
   */
  static decodeBuffer(arrayBuffer) {
    if (!arrayBuffer) return '';
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
    } catch (_) {
      try {
        return new TextDecoder('windows-1252').decode(arrayBuffer);
      } catch (__) {
        return new TextDecoder('iso-8859-1').decode(arrayBuffer);
      }
    }
  }

  static decodeEntities(str) {
    if (!str) return '';
    return String(str)
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => {
        const n = parseInt(hex, 16);
        return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      })
      .replace(/&#(\d+);/g, (_, code) => {
        const n = Number(code);
        return Number.isFinite(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      })
      .replace(/&amp;/gi, '&');
  }

  /**
   * Extracts the text value of an OFX tag from a block (works for both SGML unclosed tags and XML closed tags).
   */
  static extractTag(block, tagName) {
    if (!block) return '';
    // XML closed tag: <TAG>value</TAG>
    const xmlRe = new RegExp(`<${tagName}\\s*>([\\s\\S]*?)<\\/${tagName}\\s*>`, 'i');
    const xmlMatch = block.match(xmlRe);
    if (xmlMatch) {
      return this.decodeEntities(xmlMatch[1]).replace(/\s+/g, ' ').trim();
    }
    // SGML unclosed tag: <TAG>value\n<NEXTTAG>
    const sgmlRe = new RegExp(`<${tagName}\\s*>([^<\\r\\n]+)`, 'i');
    const sgmlMatch = block.match(sgmlRe);
    if (sgmlMatch) {
      return this.decodeEntities(sgmlMatch[1]).replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  /**
   * Parses OFX dates like 20261215, 20261215120000[-3:BRT], 20261215000000.000[-03:EST]
   * into strict validated YYYY-MM-DD.
   */
  static parseOfxDate(raw) {
    if (!raw) return null;
    const match = String(raw).trim().match(/^(\d{4})(\d{2})(\d{2})/);
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (y < 1970 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return null;
    }
    return `${match[1]}-${match[2]}-${match[3]}`;
  }

  /**
   * Parses OFX numeric amounts (handles '.' or ',' decimals and optional leading '+').
   */
  static parseOfxAmount(raw) {
    if (raw === null || raw === undefined) return null;
    let clean = String(raw).trim().replace(/\s+/g, '');
    if (!clean) return null;
    if (clean.includes(',') && !clean.includes('.')) {
      clean = clean.replace(',', '.');
    } else if (clean.includes(',') && clean.includes('.')) {
      if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
        clean = clean.replace(/\./g, '').replace(',', '.');
      } else {
        clean = clean.replace(/,/g, '');
      }
    }
    const num = Number(clean);
    if (!Number.isFinite(num)) return null;
    const rounded = Math.round(num * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  /**
   * Parses raw OFX/QFX text into normalized Lumen import rows + statement metadata.
   */
  static parse(ofxText, { accountName = '', member = 'Casal' } = {}) {
    const errors = [];
    const transactions = [];

    if (!ofxText || typeof ofxText !== 'string' || !ofxText.trim()) {
      errors.push('O arquivo OFX está vazio.');
      return { transactions: [], errors, meta: {} };
    }

    const cleaned = ofxText.replace(/^\uFEFF/, '');
    if (!/<OFX[\s>]/i.test(cleaned) && !/<STMTTRN[\s>]/i.test(cleaned)) {
      errors.push('Arquivo não reconhecido como extrato OFX válido (tags <OFX> / <STMTTRN> ausentes).');
      return { transactions: [], errors, meta: {} };
    }

    // Extract statement metadata (helpful for visual balance conference in preview)
    const ledgerBlockMatch = cleaned.match(/<LEDGERBAL\s*>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>|$)/i);
    const ledgerBlock = ledgerBlockMatch ? ledgerBlockMatch[1] : '';
    const rawLedgerBal = this.extractTag(ledgerBlock, 'BALAMT');
    const rawLedgerDate = this.extractTag(ledgerBlock, 'DTASOF');

    const meta = {
      bankId: this.extractTag(cleaned, 'BANKID') || null,
      accountId: this.extractTag(cleaned, 'ACCTID') || null,
      accountType: this.extractTag(cleaned, 'ACCTTYPE') || null,
      currency: this.extractTag(cleaned, 'CURDEF') || 'BRL',
      ledgerBalance: rawLedgerBal ? this.parseOfxAmount(rawLedgerBal) : null,
      ledgerDate: rawLedgerDate ? this.parseOfxDate(rawLedgerDate) : null
    };

    // Extract <STMTTRN> blocks (supports both closed </STMTTRN> and unclosed SGML blocks)
    const blocks = [];
    const closedRe = /<STMTTRN\s*>([\s\S]*?)<\/STMTTRN\s*>/gi;
    let m;
    while ((m = closedRe.exec(cleaned)) !== null) {
      blocks.push(m[1]);
    }
    if (blocks.length === 0) {
      // Fallback for SGML OFX files omitting </STMTTRN>
      const parts = cleaned.split(/<STMTTRN\s*>/i);
      for (let i = 1; i < parts.length; i++) {
        const stopIdx = parts[i].search(/<\/BANKTRANLIST>|<\/STMTRS>|<\/CCSTMTRS>|<LEDGERBAL>/i);
        blocks.push(stopIdx === -1 ? parts[i] : parts[i].slice(0, stopIdx));
      }
    }

    if (blocks.length === 0) {
      errors.push('Nenhuma movimentação (<STMTTRN>) encontrada neste arquivo OFX.');
      return { transactions: [], errors, meta };
    }

    const seenFitIds = new Set();

    blocks.forEach((block, idx) => {
      const rowNum = idx + 1;
      const rawDate = this.extractTag(block, 'DTPOSTED');
      const rawAmt = this.extractTag(block, 'TRNAMT');
      const rawName = this.extractTag(block, 'NAME');
      const rawMemo = this.extractTag(block, 'MEMO');
      const rawType = this.extractTag(block, 'TRNTYPE');
      const fitId = this.extractTag(block, 'FITID') || null;

      const date = this.parseOfxDate(rawDate);
      if (!date) {
        errors.push(`Item ${rowNum}: Data OFX inválida "${rawDate || 'vazia'}".`);
        return;
      }

      const amount = this.parseOfxAmount(rawAmt);
      if (amount === null || amount === 0) {
        errors.push(`Item ${rowNum}: Valor OFX inválido ou zero "${rawAmt || 'vazio'}".`);
        return;
      }

      // Combine NAME and MEMO without duplicating identical substrings
      let description = '';
      if (rawName && rawMemo) {
        const nLow = rawName.toLowerCase();
        const mLow = rawMemo.toLowerCase();
        if (mLow.includes(nLow)) description = rawMemo;
        else if (nLow.includes(mLow)) description = rawName;
        else description = `${rawName} — ${rawMemo}`;
      } else {
        description = rawMemo || rawName || rawType || 'Movimentação Bancária';
      }
      description = description.trim().replace(/\s+/g, ' ').slice(0, 200);

      // Flag duplicate FITID inside the exact same OFX file
      const isIntraFileDuplicate = Boolean(fitId && seenFitIds.has(fitId));
      if (fitId) seenFitIds.add(fitId);

      transactions.push({
        row: rowNum,
        date,
        description,
        amount,
        categoryName: '',
        accountName: accountName || '',
        member: member || 'Casal',
        fitId,
        trnType: rawType || null,
        isIntraFileDuplicate
      });
    });

    return {
      transactions,
      errors,
      meta
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = OfxParser;
}
