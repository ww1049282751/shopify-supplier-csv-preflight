# shopify-supplier-csv-preflight

[![Free Browser Checker](https://img.shields.io/badge/Free_Browser_Tool-Check_.xlsx_%2F_.csv_in_3s-111111?style=flat-square)](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_badge)
[![Zero Dependencies](https://img.shields.io/badge/Node.js-Zero_Dependencies-2e7d32?style=flat-square)](#quick-start)
[![License: MIT](https://img.shields.io/badge/License-MIT-555555?style=flat-square)](#license)

Stop `$0.00` promo bleeds, `8.91E+11` scientific-notation barcodes, duplicate SKUs, shifted cover rows, and blank-cell wipes **before** a messy supplier spreadsheet hits your live Shopify store.

### Try It Instantly in Your Browser (No Install · Zero File Upload)

Dealing with multi-sheet `.xlsx` / `.xls` vendor price lists or want a visual red/yellow diagnostic table right now?

- **[Run the Free 3-Second Shopify Supplier CSV & Excel Safety Checker →](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_hero)**  
  Runs 100% inside your browser (up to 10 MB / 20,000 rows). Unannounced promo pricing, wholesale cost sheets, and warehouse barcodes never leave your device.
- **[Claim Free 1-on-1 Setup for Your Messiest Supplier Sheet + Priority Shopify Launch Link →](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_concierge#concierge-setup)**  
  First 10 multi-brand Shopify stores get a reusable vendor mapping template built 1-on-1 for free (plus priority access to the official RowLatch Shopify App Store install link on launch day, with a free forever tier for 15 live SKUs/mo).

---

## What It Catches (5 Classic Shopify Supplier CSV Disasters)

| Severity | Check | Why It Breaks Live Shopify Stores |
| :--- | :--- | :--- |
| `[BLOCK]` | **Scientific-notation barcodes** (`8.91E+11`, `8.90123E+12`) | Excel's General format permanently corrupts 12–14 digit UPC/EAN/GTIN codes, breaking Shopify POS scans and Google Shopping feeds. |
| `[WARN]` | **Leading-zero & 10–11 digit UPC traps** (`007482910411` → `7482910411`) | Double-clicking a CSV in Excel strips leading zeros from North American UPC-A barcodes. |
| `[BLOCK]` | **Duplicate & missing SKUs** | Duplicate SKU rows silently overwrite earlier variants; blank SKUs break variant matching. |
| `[BLOCK]` | **`$0`, negative, or below-cost prices** (`Price <= Cost`) | Missing MSRP or swapped wholesale/retail columns publish free or loss-making items live. |
| `[WARN]` | **Cover/banner row header drift** | Wholesale sheets often put supplier logos and date notes on Rows 1–3, shifting headers off Row 1. |
| `[WARN]` | **Blank-cell overwrite wipe risk** | Including `Description` / `Body (HTML)` / `Tags` / `SEO` columns with blank cells clears live store copy during Shopify overwrites. |

---

## Quick Start (Zero-Dependency CLI)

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

## Shopify Supplier CSV Troubleshooting Guides (6 Free Guides)

- **Free Browser Checker (`.xlsx`, `.xls`, `.csv`, `.tsv` · zero upload):** [rowlatch.crisplo.com/free-csv-check](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_guides)
- **Fix Excel Scientific Notation Barcodes (`8.91E+11`) & Missing Leading Zeros:** [Guide](https://rowlatch.crisplo.com/guides/fix-shopify-csv-barcode-scientific-notation)
- **Stop Supplier CSV Header Drift & Blank Cells from Wiping Live Shopify Stock & Copy:** [Guide](https://rowlatch.crisplo.com/guides/shopify-supplier-csv-header-drift-safe-sync)
- **Prevent `$0.00` Price Overwrites & Below-Cost Supplier Imports:** [Guide](https://rowlatch.crisplo.com/guides/shopify-csv-price-zero-overwrite-prevention)
- **Fix Duplicate SKU & Missing Variant Errors in Multi-Size Shopify CSVs:** [Guide](https://rowlatch.crisplo.com/guides/shopify-duplicate-sku-variant-import-fix)
- **Convert Supplier `.xlsx` Price Lists to Shopify CSV Without Breaking Barcodes:** [Guide](https://rowlatch.crisplo.com/guides/convert-supplier-xlsx-to-shopify-csv-without-breaking-barcodes)
- **Stop Partial Supplier Restock CSVs & Blank Cells from Wiping Live Inventory:** [Guide](https://rowlatch.crisplo.com/guides/shopify-inventory-csv-blank-cell-wipe-fix)

---

## License

MIT
