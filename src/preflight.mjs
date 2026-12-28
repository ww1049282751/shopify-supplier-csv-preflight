/**
 * Zero-dependency Shopify supplier CSV pre-flight analyzer & repair previewer (v0.2.0).
 * Detects & previews lossless repairs for:
 *   1. Corrupted scientific-notation barcodes (e.g. 8.91E+11) & leading-zero risks
 *   2. European comma decimals (1.249,99 € -> 1249.99, 19,99 -> 19.99 avoiding $1,999.00 bug)
 *      and international currency symbols (€, £, CA$, US$, EUR, GBP, CAD)
 *   3. Duplicate or missing SKUs
 *   4. $0, negative, or below-cost retail prices
 *   5. Cover/banner rows shifting headers away from Row 1
 *   6. High-risk blank cells in Shopify copy/metadata columns (overwrite wipe risk)
 *   7. OWASP spreadsheet formula injection cells (=, +, -, @)
 */

const SCIENTIFIC_RE = /^\d+(?:\.\d+)?[eE][+-]?\d+$/;
const DIGITS_ONLY_RE = /^\d+$/;
const FORMULA_ERROR_RE = /^#(?:REF!|VALUE!|NAME\?|DIV\/0!|N\/A|NUM!|NULL!)$/i;
const FORMULA_INJECTION_RE = /^[=+\-@\t\r]/;
const PURE_SIGNED_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;
const EU_DECIMAL_NUMERIC_RE = /^(?:\d{1,3}(?:[.\s\u00A0\u202F]\d{3})+|\d+),\d{1,2}$/;
const UTF8_BOM = "\uFEFF";

const HEADER_ALIASES = {
  handle: ["handle", "style code", "style_code", "product handle", "parent sku"],
  title: ["title", "product title", "product_title", "item name", "name"],
  sku: ["variant sku", "sku", "sku_code", "sku code", "vendor sku", "item sku", "item code", "part number", "style sku"],
  barcode: ["variant barcode", "barcode", "upc", "upc_barcode", "upc barcode", "ean", "gtin", "isbn", "upc/ean"],
  price: ["variant price", "price", "msrp", "retail msrp", "retail_msrp", "retail price", "rrp", "map price", "selling price"],
  compareAt: ["variant compare at price", "compare at price", "compare_at_price", "list price"],
  cost: ["cost per item", "cost", "wholesale cost", "wholesale_cost", "unit cost", "unit net", "dealer cost", "wholesale"],
  qty: ["variant inventory qty", "qty", "avail qty", "avail_qty", "quantity", "stock", "available", "on hand", "inventory"],
};

const CANONICAL_SHOPIFY_HEADER = {
  handle: "Handle",
  title: "Title",
  sku: "Variant SKU",
  barcode: "Variant Barcode",
  price: "Variant Price",
  compareAt: "Variant Compare At Price",
  cost: "Cost per item",
  qty: "Variant Inventory Qty",
};

const COPY_OVERWRITE_COLUMNS = [
  "body (html)",
  "description",
  "tags",
  "seo title",
  "seo description",
  "image src",
];

const CURRENCY_PATTERNS = [
  { regex: /\bCA\$\s*/i, code: "CAD", symbol: "CA$" },
  { regex: /\bC\$\s*/i, code: "CAD", symbol: "C$" },
  { regex: /\bUS\$\s*/i, code: "USD", symbol: "US$" },
  { regex: /\bAU\$\s*/i, code: "AUD", symbol: "AU$" },
  { regex: /\bNZ\$\s*/i, code: "NZD", symbol: "NZ$" },
  { regex: /\bEUR\b/i, code: "EUR", symbol: "€" },
  { regex: /\bGBP\b/i, code: "GBP", symbol: "£" },
  { regex: /\bCAD\b/i, code: "CAD", symbol: "CA$" },
  { regex: /\bUSD\b/i, code: "USD", symbol: "$" },
  { regex: /\bAUD\b/i, code: "AUD", symbol: "AU$" },
  { regex: /\bCHF\b/i, code: "CHF", symbol: "CHF" },
  { regex: /€/, code: "EUR", symbol: "€" },
  { regex: /£/, code: "GBP", symbol: "£" },
  { regex: /\$/, code: "USD", symbol: "$" },
  { regex: /¥/, code: "JPY", symbol: "¥" },
  { regex: /₹/, code: "INR", symbol: "₹" },
];

function roundMoney(num) {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

/**
 * RFC-4180-compatible lightweight CSV parser (supports quoted fields, escaped quotes, CRLF/LF).
 */
export function parseCsv(text) {
  const input = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

/**
 * Parse US & European localized currency/price cells losslessly.
 * Examples:
 *   "1.249,99 €"   -> value: 1249.99, normalized: "1249.99", isEuCommaDecimal: true, currencyCode: "EUR"
 *   "19,99"        -> value: 19.99,   normalized: "19.99",   isEuCommaDecimal: true, shopifyNaivePrice: "$1,999.00"
 *   "£49.95"       -> value: 49.95,   normalized: "49.95",   currencyCode: "GBP"
 *   "CA$ 1,499.00" -> value: 1499,    normalized: "1499.00", currencyCode: "CAD"
 */
export function parseLocalizedMoney(raw) {
  const str = String(raw ?? "").trim();
  if (!str) {
    return {
      ok: true,
      empty: true,
      value: null,
      normalized: null,
      isEuCommaDecimal: false,
      currencyCode: null,
      currencySymbol: null,
      hasCurrencyMarker: false,
      shopifyNaivePrice: null,
      formulaError: false,
    };
  }
  if (FORMULA_ERROR_RE.test(str)) {
    return {
      ok: false,
      empty: false,
      value: null,
      normalized: null,
      isEuCommaDecimal: false,
      currencyCode: null,
      currencySymbol: null,
      hasCurrencyMarker: false,
      shopifyNaivePrice: null,
      formulaError: true,
    };
  }

  let currencyCode = null;
  let currencySymbol = null;
  let working = str;
  for (const pat of CURRENCY_PATTERNS) {
    if (pat.regex.test(working)) {
      if (!currencyCode) {
        currencyCode = pat.code;
        currencySymbol = pat.symbol;
      }
      working = working.replace(new RegExp(pat.regex.source, `${pat.regex.flags.replace(/g/g, "")}g`), " ");
    }
  }
  working = working.replace(/[\u00A0\u202F']/g, "").replace(/\s+/g, " ").trim();

  let negative = false;
  if (/^\(.+\)$/.test(working)) {
    negative = true;
    working = working.slice(1, -1).trim();
  }
  if (working.startsWith("-")) {
    negative = !negative;
    working = working.slice(1).trim();
  } else if (working.startsWith("+")) {
    working = working.slice(1).trim();
  }

  // Strip spaces inside European thousands (e.g. "1 250,50")
  const compact = working.replace(/(?<=\d)\s+(?=\d)/g, "");
  if (!/^[\d.,]+$/.test(compact)) {
    return {
      ok: false,
      empty: false,
      value: null,
      normalized: null,
      isEuCommaDecimal: false,
      currencyCode,
      currencySymbol,
      hasCurrencyMarker: Boolean(currencyCode),
      shopifyNaivePrice: null,
      formulaError: false,
    };
  }

  const lastDot = compact.lastIndexOf(".");
  const lastComma = compact.lastIndexOf(",");
  let normalizedBody = compact;
  let detectedFormat = "us";

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // European: 1.249,99
      const intPart = compact.slice(0, lastComma);
      if (!/^\d{1,3}(?:\.\d{3})+$/.test(intPart) || (compact.match(/,/g) || []).length > 1) {
        return { ok: false, empty: false, value: null, normalized: null, isEuCommaDecimal: false, currencyCode, currencySymbol, hasCurrencyMarker: Boolean(currencyCode), shopifyNaivePrice: null, formulaError: false };
      }
      detectedFormat = "eu";
      normalizedBody = compact.replace(/\./g, "").replace(",", ".");
    } else {
      // US/UK: 1,249.99
      const intPart = compact.slice(0, lastDot);
      if (!/^\d{1,3}(?:,\d{3})+$/.test(intPart) || (compact.match(/\./g) || []).length > 1) {
        return { ok: false, empty: false, value: null, normalized: null, isEuCommaDecimal: false, currencyCode, currencySymbol, hasCurrencyMarker: Boolean(currencyCode), shopifyNaivePrice: null, formulaError: false };
      }
      detectedFormat = "us";
      normalizedBody = compact.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    const commaCount = (compact.match(/,/g) || []).length;
    if (commaCount === 1 && /^\d+,\d{1,2}$/.test(compact)) {
      detectedFormat = "eu";
      normalizedBody = compact.replace(",", ".");
    } else if (/^\d{1,3}(?:,\d{3})+$/.test(compact)) {
      detectedFormat = "us";
      normalizedBody = compact.replace(/,/g, "");
    } else {
      return { ok: false, empty: false, value: null, normalized: null, isEuCommaDecimal: false, currencyCode, currencySymbol, hasCurrencyMarker: Boolean(currencyCode), shopifyNaivePrice: null, formulaError: false };
    }
  } else if (lastDot !== -1 && (compact.match(/\./g) || []).length > 1) {
    if (/^\d{1,3}(?:\.\d{3})+$/.test(compact)) {
      detectedFormat = "eu";
      normalizedBody = compact.replace(/\./g, "");
    } else {
      return { ok: false, empty: false, value: null, normalized: null, isEuCommaDecimal: false, currencyCode, currencySymbol, hasCurrencyMarker: Boolean(currencyCode), shopifyNaivePrice: null, formulaError: false };
    }
  }

  const num = Number(normalizedBody);
  if (!Number.isFinite(num)) {
    return { ok: false, empty: false, value: null, normalized: null, isEuCommaDecimal: false, currencyCode, currencySymbol, hasCurrencyMarker: Boolean(currencyCode), shopifyNaivePrice: null, formulaError: false };
  }

  const signedValue = roundMoney(negative ? -num : num);
  const isEuCommaDecimal = detectedFormat === "eu" && compact.includes(",") && EU_DECIMAL_NUMERIC_RE.test(compact);
  let shopifyNaivePrice = null;
  if (isEuCommaDecimal && /^\d+,\d{2}$/.test(compact)) {
    const inflated = Number(compact.replace(",", ""));
    if (Number.isFinite(inflated) && inflated > 0) {
      shopifyNaivePrice = `$${inflated.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  }

  return {
    ok: true,
    empty: false,
    value: signedValue,
    normalized: signedValue.toFixed(2),
    isEuCommaDecimal,
    currencyCode,
    currencySymbol,
    hasCurrencyMarker: Boolean(currencyCode),
    shopifyNaivePrice,
    formulaError: false,
  };
}

export function detectHeaderRowIndex(rows) {
  const scanLimit = Math.min(rows.length, 15);
  let bestIndex = 0;
  let bestScore = -1;
  const allAliases = new Set(Object.values(HEADER_ALIASES).flat());

  for (let r = 0; r < scanLimit; r += 1) {
    const cells = rows[r];
    let score = 0;
    let nonEmpty = 0;
    for (const cell of cells) {
      const norm = normalizeHeader(cell);
      if (!norm) continue;
      nonEmpty += 1;
      if (allAliases.has(norm)) score += 3;
    }
    if (nonEmpty >= 3) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = r;
    }
  }
  return bestIndex;
}

function matchColumns(headerRow) {
  const mapping = {};
  headerRow.forEach((rawName, idx) => {
    const norm = normalizeHeader(rawName);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (mapping[field] === undefined && aliases.includes(norm)) {
        mapping[field] = { index: idx, header: rawName.trim() };
      }
    }
  });
  return mapping;
}

function sanitizeFormulaCell(rawValue, allowNumericSign = false) {
  const text = String(rawValue ?? "");
  if (!text) return { value: "", neutralized: false };
  if (FORMULA_INJECTION_RE.test(text)) {
    if (allowNumericSign && PURE_SIGNED_NUMBER_RE.test(text.trim())) {
      return { value: text.trim(), neutralized: false };
    }
    return { value: `'${text}`, neutralized: true };
  }
  return { value: text, neutralized: false };
}

function encodeSafeCsvField(rawValue, { forceQuote = false, allowNumericSign = false } = {}) {
  const { value } = sanitizeFormulaCell(rawValue, allowNumericSign);
  const needsQuotes =
    forceQuote ||
    value.includes(",") ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r");
  if (!needsQuotes) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export function analyzeSupplierCsv(csvText, options = {}) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return {
      ok: false,
      error: "CSV must contain at least a header row and one product row.",
      findings: [],
    };
  }

  const headerRowIndex =
    typeof options.headerRowIndex === "number" ? options.headerRowIndex : detectHeaderRowIndex(rows);
  const headers = rows[headerRowIndex] ?? [];
  const dataRows = rows.slice(headerRowIndex + 1);
  const columns = matchColumns(headers);
  const findings = [];

  if (headerRowIndex > 0) {
    findings.push({
      severity: "warning",
      category: "header_drift",
      row: headerRowIndex + 1,
      sku: "-",
      column: "Header Row",
      value: `Row ${headerRowIndex + 1}`,
      detail: `Detected ${headerRowIndex} leading cover/banner row(s) above the real headers. Naive CSV imports will misalign columns.`,
    });
  }

  if (!columns.sku) {
    findings.push({
      severity: "error",
      category: "missing_header",
      row: headerRowIndex + 1,
      sku: "-",
      column: "SKU",
      value: "(not found)",
      detail: "No recognizable SKU column found (expected Variant SKU, SKU, Vendor SKU, or Item Code).",
    });
  }

  const seenSkus = new Map();
  const copyColIndices = headers
    .map((h, idx) => ({ idx, header: h.trim(), norm: normalizeHeader(h) }))
    .filter((c) => COPY_OVERWRITE_COLUMNS.includes(c.norm));
  const blankCountsByCopyCol = new Map();

  let cleanRowCount = 0;
  let quarantinedRowCount = 0;
  let euDecimalFixes = 0;
  let currencySymbolFixes = 0;
  let scientificBarcodesCleared = 0;
  let leadingZeroBarcodesLocked = 0;
  let formulaCellsNeutralized = 0;
  const sampleCellFixes = [];
  const quarantinedRows = [];

  const pushSampleFix = (fix) => {
    if (sampleCellFixes.length < 15) {
      sampleCellFixes.push(fix);
    }
  };

  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    const rowNumber = headerRowIndex + 2 + i;
    const sku = columns.sku ? String(row[columns.sku.index] ?? "").trim() : "";
    const skuLabel = sku || `(row ${rowNumber})`;
    let rowBlockedReason = null;
    let rowBlockedObserved = "";

    // 1. Missing or duplicate SKU
    if (columns.sku) {
      if (!sku) {
        rowBlockedReason = "missing_sku";
        rowBlockedObserved = "(empty)";
        findings.push({
          severity: "error",
          category: "missing_sku",
          row: rowNumber,
          sku: skuLabel,
          column: columns.sku.header,
          value: "(empty)",
          detail: "Missing SKU breaks variant matching and can create duplicate products.",
        });
      } else {
        const key = sku.toLowerCase();
        if (seenSkus.has(key)) {
          rowBlockedReason = "duplicate_sku";
          rowBlockedObserved = `duplicate of row ${seenSkus.get(key)}`;
          findings.push({
            severity: "error",
            category: "duplicate_sku",
            row: rowNumber,
            sku,
            column: columns.sku.header,
            value: sku,
            detail: `Duplicate SKU also seen on row ${seenSkus.get(key)}. Later rows silently overwrite earlier variants.`,
          });
        } else {
          seenSkus.set(key, rowNumber);
        }
      }
    }

    // 2. Scientific-notation & leading-zero barcode checks
    if (columns.barcode) {
      const barcode = String(row[columns.barcode.index] ?? "").trim();
      if (barcode) {
        if (SCIENTIFIC_RE.test(barcode)) {
          scientificBarcodesCleared += 1;
          pushSampleFix({
            row: rowNumber,
            sku: skuLabel,
            column: columns.barcode.header,
            before: barcode,
            after: "(cleared — bad E+11)",
            reason: "scientific_barcode_cleared",
          });
          findings.push({
            severity: "error",
            category: "barcode_scientific",
            row: rowNumber,
            sku: skuLabel,
            column: columns.barcode.header,
            value: barcode,
            detail: "Corrupted scientific-notation barcode (Excel General format). Breaks Shopify POS scans and Google GTINs.",
          });
        } else if (DIGITS_ONLY_RE.test(barcode) && barcode.startsWith("0")) {
          leadingZeroBarcodesLocked += 1;
          pushSampleFix({
            row: rowNumber,
            sku: skuLabel,
            column: columns.barcode.header,
            before: barcode,
            after: `"${barcode}"`,
            reason: "leading_zero_locked",
          });
          findings.push({
            severity: "warning",
            category: "barcode_leading_zero",
            row: rowNumber,
            sku: skuLabel,
            column: columns.barcode.header,
            value: barcode,
            detail: "Leading-zero barcode: never double-click this CSV in Excel or the leading zero will be stripped.",
          });
        } else if (DIGITS_ONLY_RE.test(barcode) && (barcode.length === 10 || barcode.length === 11)) {
          findings.push({
            severity: "warning",
            category: "barcode_short_upc",
            row: rowNumber,
            sku: skuLabel,
            column: columns.barcode.header,
            value: barcode,
            detail: `${barcode.length}-digit numeric barcode looks like a 12-digit UPC-A whose leading zero(s) were stripped.`,
          });
        }
      }
    }

    // 3. European comma decimals, currency symbols, $0 & below-cost prices
    const moneyCols = [
      { key: "price", col: columns.price },
      { key: "cost", col: columns.cost },
      { key: "compareAt", col: columns.compareAt },
    ];
    const parsedMoney = {};
    for (const item of moneyCols) {
      if (!item.col) continue;
      const rawVal = String(row[item.col.index] ?? "").trim();
      const parsed = parseLocalizedMoney(rawVal);
      parsedMoney[item.key] = { raw: rawVal, parsed };

      if (parsed.ok && !parsed.empty) {
        if (parsed.isEuCommaDecimal) {
          euDecimalFixes += 1;
          if (parsed.hasCurrencyMarker) currencySymbolFixes += 1;
          const naiveNote = parsed.shopifyNaivePrice
            ? ` (prevents Shopify misimporting ${rawVal} as ${parsed.shopifyNaivePrice})`
            : "";
          pushSampleFix({
            row: rowNumber,
            sku: skuLabel,
            column: item.col.header,
            before: rawVal,
            after: parsed.normalized,
            reason: "eu_comma_decimal",
          });
          findings.push({
            severity: "warning",
            category: "eu_comma_decimal",
            row: rowNumber,
            sku: skuLabel,
            column: item.col.header,
            value: `${rawVal} -> ${parsed.normalized}`,
            detail: `European comma decimal detected${naiveNote}. Normalize to plain dot decimal before Shopify import.`,
          });
        } else if (parsed.hasCurrencyMarker && parsed.currencyCode !== "USD") {
          currencySymbolFixes += 1;
          pushSampleFix({
            row: rowNumber,
            sku: skuLabel,
            column: item.col.header,
            before: rawVal,
            after: parsed.normalized,
            reason: "currency_symbol",
          });
          findings.push({
            severity: "warning",
            category: "currency_symbol",
            row: rowNumber,
            sku: skuLabel,
            column: item.col.header,
            value: `${rawVal} -> ${parsed.normalized}`,
            detail: `Currency marker (${parsed.currencyCode} ${parsed.currencySymbol ?? ""}) in numeric column — strip before Shopify CSV import.`,
          });
        }
      }
    }

    if (columns.price) {
      const { raw: rawPrice, parsed: priceParsed } = parsedMoney.price;
      const price = priceParsed.ok && !priceParsed.empty ? priceParsed.value : null;
      if (rawPrice === "" || price === null || price <= 0) {
        if (!rowBlockedReason) {
          rowBlockedReason = "price_zero_or_invalid";
          rowBlockedObserved = rawPrice || "(empty)";
        }
        findings.push({
          severity: "error",
          category: "price_zero_or_invalid",
          row: rowNumber,
          sku: skuLabel,
          column: columns.price.header,
          value: rawPrice || "(empty)",
          detail: "Missing, $0, or negative retail price risks publishing free/mispriced products live.",
        });
      } else if (columns.cost) {
        const { raw: rawCost, parsed: costParsed } = parsedMoney.cost;
        const cost = costParsed.ok && !costParsed.empty ? costParsed.value : null;
        if (cost !== null && cost > 0 && price <= cost) {
          if (!rowBlockedReason) {
            rowBlockedReason = "price_below_cost";
            rowBlockedObserved = `${rawPrice} <= cost ${rawCost}`;
          }
          findings.push({
            severity: "error",
            category: "price_below_cost",
            row: rowNumber,
            sku: skuLabel,
            column: columns.price.header,
            value: `${rawPrice} (cost ${rawCost})`,
            detail: "Retail price is less than or equal to wholesale cost (negative/zero margin).",
          });
        }
      }
    }

    // 4. OWASP formula-injection check on non-numeric cells
    for (let c = 0; c < headers.length; c += 1) {
      if (columns.price?.index === c || columns.cost?.index === c || columns.compareAt?.index === c || columns.qty?.index === c) {
        continue;
      }
      const val = String(row[c] ?? "").trim();
      if (!val) continue;
      const sanitized = sanitizeFormulaCell(val, false);
      if (sanitized.neutralized) {
        formulaCellsNeutralized += 1;
        pushSampleFix({
          row: rowNumber,
          sku: skuLabel,
          column: headers[c]?.trim() || `Col_${c + 1}`,
          before: val,
          after: sanitized.value,
          reason: "formula_injection",
        });
        findings.push({
          severity: "warning",
          category: "formula_injection",
          row: rowNumber,
          sku: skuLabel,
          column: headers[c]?.trim() || `Col_${c + 1}`,
          value: val,
          detail: "Cell starts with =, +, -, or @ (spreadsheet formula injection trigger). Prefix with apostrophe on export.",
        });
      }
    }

    // 5. Track blank copy/description cells that can wipe live Shopify fields
    for (const col of copyColIndices) {
      const val = String(row[col.idx] ?? "").trim();
      if (val === "") {
        blankCountsByCopyCol.set(col.header, (blankCountsByCopyCol.get(col.header) ?? 0) + 1);
      }
    }

    if (rowBlockedReason) {
      quarantinedRowCount += 1;
      quarantinedRows.push({
        row: rowNumber,
        sku: skuLabel,
        reason: rowBlockedReason,
        observed: rowBlockedObserved,
      });
    } else {
      cleanRowCount += 1;
    }
  }

  const blankRiskColumnsOmitted = [];
  for (const [colHeader, count] of blankCountsByCopyCol.entries()) {
    blankRiskColumnsOmitted.push(colHeader);
    findings.push({
      severity: "warning",
      category: "blank_overwrite",
      row: headerRowIndex + 1,
      sku: `${count} row(s)`,
      column: colHeader,
      value: `${count} blank cell(s)`,
      detail: `Included column "${colHeader}" has ${count} blank cell(s). In Shopify CSV overwrites, blank cells clear live store copy — delete untouched columns instead.`,
    });
  }

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;

  return {
    ok: true,
    headerRowNumber: headerRowIndex + 1,
    dataRowCount: dataRows.length,
    detectedColumns: Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, v.header])),
    errorCount,
    warningCount,
    status: errorCount > 0 ? "FAIL" : warningCount > 0 ? "WARN" : "PASS",
    findings,
    repairPreview: {
      strippedCoverRows: headerRowIndex,
      cleanRowCount,
      quarantinedRowCount,
      euDecimalFixes,
      currencySymbolFixes,
      scientificBarcodesCleared,
      leadingZeroBarcodesLocked,
      formulaCellsNeutralized,
      blankRiskColumnsOmitted,
      sampleCellFixes,
      quarantinedRows,
    },
  };
}

/**
 * Produce a UTF-8 BOM, formula-safe, European-decimal-normalized Shopify CSV from raw supplier input.
 * Unsafe rows ($0/below-cost/duplicate/missing SKU) are isolated rather than silently published.
 */
export function buildCleanRepairCsv(csvText, options = {}) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return { ok: false, error: "CSV must contain at least a header row and one product row.", csvText: "" };
  }

  const headerRowIndex =
    typeof options.headerRowIndex === "number" ? options.headerRowIndex : detectHeaderRowIndex(rows);
  const headers = rows[headerRowIndex] ?? [];
  const dataRows = rows.slice(headerRowIndex + 1);
  const columns = matchColumns(headers);

  // Determine blank-risk copy columns to omit
  const omittedColIndices = new Set();
  for (let c = 0; c < headers.length; c += 1) {
    const norm = normalizeHeader(headers[c]);
    if (!COPY_OVERWRITE_COLUMNS.includes(norm)) continue;
    const hasBlank = dataRows.some((r) => String(r[c] ?? "").trim() === "");
    if (hasBlank) omittedColIndices.add(c);
  }

  const keptColumns = [];
  for (let c = 0; c < headers.length; c += 1) {
    if (omittedColIndices.has(c)) continue;
    let mappedKey = null;
    for (const [k, meta] of Object.entries(columns)) {
      if (meta.index === c) {
        mappedKey = k;
        break;
      }
    }
    keptColumns.push({
      sourceIdx: c,
      mappedKey,
      shopifyHeader: mappedKey ? CANONICAL_SHOPIFY_HEADER[mappedKey] : headers[c].trim(),
    });
  }

  const seenSkus = new Set();
  const cleanRows = [];
  let quarantinedCount = 0;

  for (const row of dataRows) {
    const sku = columns.sku ? String(row[columns.sku.index] ?? "").trim() : "";
    if (columns.sku) {
      if (!sku) {
        quarantinedCount += 1;
        continue;
      }
      const normSku = sku.toLowerCase();
      if (seenSkus.has(normSku)) {
        quarantinedCount += 1;
        continue;
      }
      seenSkus.add(normSku);
    }

    if (columns.price) {
      const priceParsed = parseLocalizedMoney(row[columns.price.index]);
      if (!priceParsed.ok || priceParsed.empty || priceParsed.value <= 0) {
        quarantinedCount += 1;
        continue;
      }
      if (columns.cost) {
        const costParsed = parseLocalizedMoney(row[columns.cost.index]);
        if (costParsed.ok && !costParsed.empty && costParsed.value > 0 && priceParsed.value <= costParsed.value) {
          quarantinedCount += 1;
          continue;
        }
      }
    }

    const outRow = keptColumns.map((col) => {
      const rawVal = String(row[col.sourceIdx] ?? "").trim();
      if (col.mappedKey === "barcode") {
        if (SCIENTIFIC_RE.test(rawVal)) return "";
        return rawVal;
      }
      if (col.mappedKey === "price" || col.mappedKey === "cost" || col.mappedKey === "compareAt") {
        const parsed = parseLocalizedMoney(rawVal);
        return parsed.ok && !parsed.empty ? parsed.normalized : rawVal;
      }
      return rawVal;
    });
    cleanRows.push(outRow);
  }

  const headerLine = keptColumns.map((c) => encodeSafeCsvField(c.shopifyHeader)).join(",");
  const bodyLines = cleanRows.map((outRow) =>
    outRow
      .map((cell, idx) => {
        const col = keptColumns[idx];
        const isLeadingZeroBarcode = col.mappedKey === "barcode" && /^0\d{5,}$/.test(cell);
        return encodeSafeCsvField(cell, {
          forceQuote: isLeadingZeroBarcode,
          allowNumericSign: col.mappedKey === "qty",
        });
      })
      .join(","),
  );

  return {
    ok: true,
    cleanRowCount: cleanRows.length,
    quarantinedCount,
    headers: keptColumns.map((c) => c.shopifyHeader),
    csvText: `${UTF8_BOM}${[headerLine, ...bodyLines].join("\r\n")}\r\n`,
  };
}
