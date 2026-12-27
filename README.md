# shopify-supplier-csv-preflight

A lightweight, **zero-dependency** Node.js CLI pre-flight checker for Shopify supplier CSV files. Catch the 5 classic wholesale spreadsheet disasters **before** you hit Import in Shopify Admin.

> **Don't want to install Node.js or dealing with multi-sheet `.xlsx` / `.xls` vendor price lists?**
> Use the free 100% browser-local version (zero file upload, supports `.xlsx`, `.xls`, `.csv`, `.tsv` up to 20,000 rows):
> **[RowLatch Free Supplier CSV & Excel Pre-Flight Check →](https://rowlatch.crisplo.com/free-csv-check)**

---

## What It Catches

| Severity | Check | Why It Breaks Live Shopify Stores |
| :--- | :--- | :--- |
| `[BLOCK]` | **Scientific-notation barcodes** (`8.91E+11`, `8.90123E+12`) | Excel's General format permanently corrupts 12–14 digit UPC/EAN/GTIN codes, breaking Shopify POS scans and Google Shopping feeds. |
| `[WARN]` | **Leading-zero & 10–11 digit UPC traps** (`007482910411` → `7482910411`) | Double-clicking a CSV in Excel strips leading zeros from North American UPC-A barcodes. |
| `[BLOCK]` | **Duplicate & missing SKUs** | Duplicate SKU rows silently overwrite earlier variants; blank SKUs break variant matching. |
| `[BLOCK]` | **`$0`, negative, or below-cost prices** (`Price <= Cost`) | Missing MSRP or swapped wholesale/retail columns publish free or loss-making items live. |
| `[WARN]` | **Cover/banner row header drift** | Wholesale sheets often put supplier logos and date notes on Rows 1–3, shifting headers off Row 1. |
| `[WARN]` | **Blank-cell overwrite wipe risk** | Including `Description` / `Body (HTML)` / `Tags` / `SEO` columns with blank cells clears live store copy during Shopify overwrites. |

---

## Quick Start

Requires **Node.js 18+** (zero `npm install` dependencies).

```bash
git clone https://github.com/ww1049282751/shopify-supplier-csv-preflight.git
cd shopify-supplier-csv-preflight

# Try the included dirty wholesale sample:
node bin/cli.mjs samples/dirty-supplier-sample.csv

# Check your own supplier CSV:
node bin/cli.mjs /path/to/vendor-price-list.csv

# Machine-readable JSON output for CI / agency pipelines:
node bin/cli.mjs /path/to/vendor-price-list.csv --json
```

Exit code is `0` when zero blocking `[BLOCK]` issues are found, and `1` if blocking issues exist.

---

## Example Output

```text
Shopify Supplier CSV Pre-Flight Report — FAIL
File:   samples/dirty-supplier-sample.csv
Header: Row 3 | Rows scanned: 6
Result: 5 blocking error(s), 4 warning(s)

[WARN ] Row   3 | - | Header Row = Row 3
        Detected 2 leading cover/banner row(s) above the real headers. Naive CSV imports will misalign columns.
[BLOCK] Row   4 | HT-PACK-BLK-M | Barcode = 8.90123E+12
        Corrupted scientific-notation barcode (Excel General format). Breaks Shopify POS scans and Google GTINs.
[BLOCK] Row   5 | HT-PACK-BLK-M | SKU = HT-PACK-BLK-M
        Duplicate SKU also seen on row 4. Later rows silently overwrite earlier variants.
[WARN ] Row   6 | HT-BOOT-BRN-10 | Barcode = 007482910411
        Leading-zero barcode: never double-click this CSV in Excel or the leading zero will be stripped.
[BLOCK] Row   7 | HT-SPORK-TI | Price = 0.00
        Missing, $0, or negative retail price risks publishing free/mispriced products live.
[BLOCK] Row   8 | HT-MUG-SLV-OS | Price = 14.50 (cost 18.00)
        Retail price is less than or equal to wholesale cost (negative/zero margin).
```

---

## Programmatic Usage (ESM)

```js
import { readFileSync } from "node:fs";
import { analyzeSupplierCsv } from "./src/preflight.mjs";

const report = analyzeSupplierCsv(readFileSync("./vendor.csv", "utf8"));
console.log(report.status, report.errorCount, report.warningCount);
```

---

## Related Guides & Browser Tool

- **No-install browser tool (`.xlsx`, `.xls`, `.csv`, `.tsv`, 100% local Web Worker):** [https://rowlatch.crisplo.com/free-csv-check](https://rowlatch.crisplo.com/free-csv-check)
- **Guide — Fix Excel Scientific Notation Barcodes (`8.91E+11`) & Missing Leading Zeros:** [https://rowlatch.crisplo.com/guides/fix-shopify-csv-barcode-scientific-notation](https://rowlatch.crisplo.com/guides/fix-shopify-csv-barcode-scientific-notation)
- **Guide — Stop Supplier CSV Header Drift & Blank Cells from Wiping Shopify Stock and Copy:** [https://rowlatch.crisplo.com/guides/shopify-supplier-csv-header-drift-safe-sync](https://rowlatch.crisplo.com/guides/shopify-supplier-csv-header-drift-safe-sync)

---

## License

MIT
