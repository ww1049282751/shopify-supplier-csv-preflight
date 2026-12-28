# shopify-supplier-csv-preflight (v0.2.0)

[![Release v0.2.0](https://img.shields.io/badge/Release-v0.2.0-18181b?style=flat-square)](https://github.com/ww1049282751/shopify-supplier-csv-preflight/releases/tag/v0.2.0)
[![Free Browser Tool](https://img.shields.io/badge/Browser_Diff_Surgery-Check_.xlsx_%2F_.csv_Free-166534?style=flat-square)](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_badge)
[![12 Free CSV Templates](https://img.shields.io/badge/12_Free_CSV_Templates-Download_UTF8_BOM-2b4c7e?style=flat-square)](https://rowlatch.crisplo.com/templates?utm_source=github_preflight_badge)
[![Zero Dependencies](https://img.shields.io/badge/Node.js-Zero_Dependencies-2e7d32?style=flat-square)](#quick-start)
[![License: MIT](https://img.shields.io/badge/License-MIT-555555?style=flat-square)](#license)

Zero-dependency Shopify supplier CSV pre-flight checker and repair previewer. Catch `$0.00` promo bleeds, `8.91E+11` scientific-notation barcodes, **European comma decimals (`1.249,99 €` → `1249.99`, `19,99` → `19.99` avoiding Shopify's `$1,999.00` misimport)**, duplicate SKUs, shifted cover rows, OWASP formula injection, and blank-cell wipes **before** a messy wholesale spreadsheet hits your live store.

### Instant Zero-Upload Web Tools & Free Templates (RowLatch by Crisplo Studio)

- **[12 Free Vertical Industry Shopify CSV Templates (`/templates`) →](https://rowlatch.crisplo.com/templates?utm_source=github_preflight_hero)**  
  Download zero-PII, UTF-8 BOM, formula-safe Shopify CSV templates for **Apparel Size Matrix, Footwear, Beauty & Skincare, Jewelry, Home & Furniture, Supplements, Wholesale B2B, Multi-Location Inventory, Gift Cards & Bundles, Digital Downloads, WooCommerce → Shopify, and Amazon → Shopify** — each with an online field spec and a 1-click dirty vendor sample test.
- **[Free Browser-Local Diff Surgery & EU Decimal Auto-Repair (`/free-csv-check`) →](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_hero)**  
  Drop multi-sheet `.xlsx` / `.xls` / `.csv` files (up to 10 MB / 20,000 rows) directly in your browser with zero server upload. Visual Before → After cell diff table, 2D apparel size-matrix unpivot (`XS–XL`), and printable HTML/PDF Client Audit Briefs.
- **[RowLatch for WooCommerce Plugin (`/woocommerce`) →](https://rowlatch.crisplo.com/woocommerce?utm_source=github_preflight_hero)**  
  Running WooCommerce on shared hosting? Parse 20,000-row supplier `.xlsx`/`.csv` feeds locally in your browser with zero 504 timeouts, WC 9.2+ `global_unique_id` & COGS support, and 3-lock oversell-safe rollback.

---

## What `v0.2.0` Catches & Previews

| Severity | Check | Why It Breaks Live Shopify Stores |
| :--- | :--- | :--- |
| `[BLOCK]` | **Scientific-notation barcodes** (`8.91E+11`, `8.90123E+12`) | Excel's General format permanently corrupts 12–14 digit UPC/EAN/GTIN codes, breaking Shopify POS scans and Google Shopping feeds. |
| `[WARN]` | **European comma decimals & currency symbols** (`1.249,99 €`, `19,99`, `£620.00`, `CA$ 1,499.00`) | Shopify native CSV strips commas and misimports `19,99` as **`$1,999.00`** (100× price disaster) or rejects `€`/`£`/`CA$` values. |
| `[WARN]` | **Leading-zero & 10–11 digit UPC traps** (`007482910411` → `7482910411`) | Double-clicking a CSV in Excel strips leading zeros from North American UPC-A barcodes. |
| `[BLOCK]` | **Duplicate & missing SKUs** | Duplicate SKU rows silently overwrite earlier variants; blank SKUs break variant matching. |
| `[BLOCK]` | **`$0`, negative, or below-cost prices** (`Price <= Cost`) | Missing MSRP or swapped wholesale/retail columns publish free or loss-making items live. |
| `[WARN]` | **Cover/banner row header drift** | Wholesale sheets often put supplier logos and date notes on Rows 1–3, shifting headers off Row 1. |
| `[WARN]` | **Blank-cell overwrite wipe risk** | Including `Description` / `Body (HTML)` / `Tags` / `SEO` columns with blank cells clears live store copy during Shopify overwrites. |
| `[WARN]` | **OWASP CSV formula injection** (`=HYPERLINK(...)`, `+Title`, `@Vendor`) | Unescaped leading formula characters execute spreadsheet macros when staff open exported CSVs in Excel. |

---

## Quick Start (Zero-Dependency CLI)

Requires **Node.js 18+** (zero `npm install` dependencies).

```bash
git clone https://github.com/ww1049282751/shopify-supplier-csv-preflight.git
cd shopify-supplier-csv-preflight

# Check the classic multi-hazard wholesale sample:
node bin/cli.mjs samples/dirty-supplier-sample.csv

# Check the v0.2.0 European & multi-currency sample (1.249,99 € / 19,99 / £ / CA$):
node bin/cli.mjs samples/eu-wholesale-dirty-sample.csv

# Export a UTF-8 BOM, formula-safe, localized clean Shopify CSV locally:
node bin/cli.mjs samples/eu-wholesale-dirty-sample.csv --repair-out clean-shopify.csv

# Machine-readable JSON output (includes repairPreview summary) for CI / agency pipelines:
node bin/cli.mjs /path/to/vendor-price-list.csv --json
```

Exit code is `0` when zero blocking `[BLOCK]` issues are found, and `1` if blocking issues exist.

---

## Example `v0.2.0` Output (European Decimal + Repair Preview Summary)

```text
Shopify Supplier CSV Pre-Flight Report (v0.2.0) — FAIL
File:   samples/eu-wholesale-dirty-sample.csv
Header: Row 3 | Rows scanned: 6
Result: 4 blocking error(s), 19 warning(s)

[WARN ] Row   3 | - | Header Row = Row 3
        Detected 2 leading cover/banner row(s) above the real headers. Naive CSV imports will misalign columns.
[WARN ] Row   4 | EU-401 | Retail_MSRP = 19,99 -> 19.99
        European comma decimal detected (prevents Shopify misimporting 19,99 as $1,999.00).
[WARN ] Row   5 | EU-402 | Retail_MSRP = 1.249,99 € -> 1249.99
        European comma decimal detected. Normalize to plain dot decimal before Shopify import.
[BLOCK] Row   6 | EU-403 | UPC_Barcode = 8.91234E+11
        Corrupted scientific-notation barcode (Excel General format). Breaks Shopify POS scans and Google GTINs.

--- Repair Preview Summary (Before -> After) ---
Clean rows ready: 3 | Quarantined unsafe rows: 3 | Cover rows stripped: 2
EU decimals fixed: 10 | Currency symbols cleaned: 10 | Bad E+11 cleared: 1 | Leading-0 locked: 5 | Formulas neutralized: 1
Protected blank-risk columns omitted: Description

Sample cell repairs:
  Row   4 | EU-401 | UPC_Barcode: 004012345678  ->  "004012345678"
  Row   4 | EU-401 | Retail_MSRP: 19,99  ->  19.99
  Row   4 | EU-401 | Compare_At_Price: £24.95  ->  24.95
  Row   5 | EU-402 | Retail_MSRP: 1.249,99 €  ->  1249.99
  Row   5 | EU-402 | Compare_At_Price: CA$ 1,499.00  ->  1499.00
```

---

## Programmatic Usage (ESM)

```js
import { readFileSync } from "node:fs";
import { analyzeSupplierCsv, buildCleanRepairCsv } from "./src/preflight.mjs";

const raw = readFileSync("./vendor.csv", "utf8");
const report = analyzeSupplierCsv(raw);
console.log(report.status, report.repairPreview);

const repaired = buildCleanRepairCsv(raw);
if (repaired.ok) {
  console.log(`Ready: ${repaired.cleanRowCount} clean rows (UTF-8 BOM)`);
}
```

---

## Free Templates, Troubleshooting Guides & WooCommerce Resources

- **[12 Free Vertical Shopify CSV Templates](https://rowlatch.crisplo.com/templates?utm_source=github_preflight_footer)** — Apparel, Footwear, Beauty, Jewelry, Furniture, Supplements, Wholesale B2B, Multi-Location Inventory, Gift Cards, Digital Downloads, WooCommerce & Amazon migrations.
- **[Free Browser-Local Checker & Diff Surgery](https://rowlatch.crisplo.com/free-csv-check?utm_source=github_preflight_footer)** — `.xlsx`, `.xls`, `.csv`, `.tsv` up to 20,000 rows locally.
- **[RowLatch for WooCommerce Plugin](https://rowlatch.crisplo.com/woocommerce?utm_source=github_preflight_footer)** — Shared-host safe WooCommerce supplier `.xlsx`/`.csv` import with zero 504 timeouts.
- **[All 50 Shopify Supplier CSV, ERP & Error Guides](https://rowlatch.crisplo.com/guides?utm_source=github_preflight_footer)** — Faire, Cin7, Katana, NetSuite, Lightspeed, SAP/Odoo, Amazon flat files, EU `19,99` comma decimals, and 2 AM Shopify error codes.

---

## License

MIT
