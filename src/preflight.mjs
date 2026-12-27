/**
 * Zero-dependency Shopify supplier CSV pre-flight analyzer.
 * Detects:
 *   1. Corrupted scientific-notation barcodes (e.g. 8.91E+11) & leading-zero risks
 *   2. Duplicate or missing SKUs
 *   3. $0, negative, or below-cost retail prices
 *   4. Cover/banner rows shifting headers away from Row 1
 *   5. High-risk blank cells in Shopify copy/metadata columns (overwrite wipe risk)
 */

const SCIENTIFIC_RE = /^\d+(?:\.\d+)?[eE][+-]?\d+$/;
const DIGITS_ONLY_RE = /^\d+$/;

const HEADER_ALIASES = {
  sku: ["variant sku", "sku", "vendor sku", "item sku", "item code", "part number", "style sku"],
  barcode: ["variant barcode", "barcode", "upc", "ean", "gtin", "isbn", "upc/ean"],
  price: ["variant price", "price", "msrp", "retail price", "rrp", "map price", "selling price"],
  cost: ["cost per item", "cost", "wholesale cost", "unit cost", "unit net", "dealer cost", "wholesale"],
  qty: ["variant inventory qty", "qty", "quantity", "stock", "available", "on hand", "inventory"],
};

const COPY_OVERWRITE_COLUMNS = [
  "body (html)",
  "description",
  "tags",
  "seo title",
  "seo description",
  "image src",
  "title",
];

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

function parseMoney(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^[$£€¥]/, "")
    .replace(/,/g, "");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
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

  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    const rowNumber = headerRowIndex + 2 + i;
    const sku = columns.sku ? String(row[columns.sku.index] ?? "").trim() : "";
    const skuLabel = sku || `(row ${rowNumber})`;

    // 1. Missing or duplicate SKU
    if (columns.sku) {
      if (!sku) {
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

    // 3. $0, negative, or below-cost prices
    if (columns.price) {
      const rawPrice = String(row[columns.price.index] ?? "").trim();
      const price = parseMoney(rawPrice);
      if (rawPrice === "" || price === null || price <= 0) {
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
        const rawCost = String(row[columns.cost.index] ?? "").trim();
        const cost = parseMoney(rawCost);
        if (cost !== null && cost > 0 && price <= cost) {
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

    // 4. Track blank copy/description cells that can wipe live Shopify fields
    for (const col of copyColIndices) {
      const val = String(row[col.idx] ?? "").trim();
      if (val === "") {
        blankCountsByCopyCol.set(col.header, (blankCountsByCopyCol.get(col.header) ?? 0) + 1);
      }
    }
  }

  for (const [colHeader, count] of blankCountsByCopyCol.entries()) {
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
  };
}
