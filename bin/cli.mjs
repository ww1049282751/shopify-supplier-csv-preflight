#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeSupplierCsv, buildCleanRepairCsv } from "../src/preflight.mjs";

const CLI_VERSION = "0.2.0";
const args = process.argv.slice(2);

if (args.includes("-v") || args.includes("--version")) {
  console.log(`shopify-supplier-csv-preflight v${CLI_VERSION}`);
  process.exit(0);
}

const jsonMode = args.includes("--json");
const repairOutIdx = args.indexOf("--repair-out");
const repairOutPath = repairOutIdx >= 0 ? args[repairOutIdx + 1] : null;
const repairOutValueIdx = repairOutIdx >= 0 ? repairOutIdx + 1 : -1;
const fileArg = args.find((a, idx) => !a.startsWith("-") && idx !== repairOutValueIdx);

if (!fileArg || args.includes("-h") || args.includes("--help")) {
  console.log(`shopify-csv-preflight v${CLI_VERSION} — Zero-dependency Shopify supplier CSV pre-flight & repair CLI

Usage:
  npx shopify-supplier-csv-preflight <supplier-file.csv> [--json] [--repair-out clean.csv]
  node bin/cli.mjs samples/dirty-supplier-sample.csv
  node bin/cli.mjs samples/eu-wholesale-dirty-sample.csv --repair-out repaired.csv

Checks & Automated Repair Previews:
  - Scientific-notation barcodes (8.91E+11) & stripped leading-zero UPCs
  - European comma decimals (1.249,99 € -> 1249.99, 19,99 -> 19.99 avoiding $1,999.00 bug)
  - International currency symbols (€, £, CA$, US$, EUR, GBP, CAD)
  - Duplicate or missing SKUs, $0 / below-cost prices
  - Cover/banner row header drift, blank copy overwrites & OWASP formula injection

Free Browser Tools & Resources (RowLatch by Crisplo Studio):
  - 12 Free Industry Shopify CSV Templates:   https://rowlatch.crisplo.com/templates
  - Browser Diff Surgery & .xlsx Auto-Repair: https://rowlatch.crisplo.com/free-csv-check
  - RowLatch for WooCommerce Plugin:          https://rowlatch.crisplo.com/woocommerce`);
  process.exit(fileArg ? 0 : 1);
}

const fullPath = resolve(process.cwd(), fileArg);
const raw = readFileSync(fullPath, "utf8");
const report = analyzeSupplierCsv(raw);

let writtenRepairFile = null;
if (report.ok && repairOutPath) {
  const repaired = buildCleanRepairCsv(raw);
  if (repaired.ok) {
    const outFull = resolve(process.cwd(), repairOutPath);
    writeFileSync(outFull, repaired.csvText, "utf8");
    writtenRepairFile = {
      path: repairOutPath,
      cleanRowCount: repaired.cleanRowCount,
      quarantinedCount: repaired.quarantinedCount,
    };
  }
}

if (jsonMode) {
  console.log(JSON.stringify({ version: CLI_VERSION, ...report, writtenRepairFile }, null, 2));
  process.exit(report.ok && report.errorCount === 0 ? 0 : 1);
}

if (!report.ok) {
  console.error(`[ERROR] ${report.error}`);
  process.exit(1);
}

console.log(`\nShopify Supplier CSV Pre-Flight Report (v${CLI_VERSION}) — ${report.status}`);
console.log(`File:   ${fileArg}`);
console.log(`Header: Row ${report.headerRowNumber} | Rows scanned: ${report.dataRowCount}`);
console.log(`Result: ${report.errorCount} blocking error(s), ${report.warningCount} warning(s)\n`);

if (report.findings.length === 0) {
  console.log("All checks passed. Ready for safe Shopify import.");
} else {
  for (const item of report.findings) {
    const tag = item.severity === "error" ? "[BLOCK]" : "[WARN ]";
    console.log(`${tag} Row ${String(item.row).padStart(3, " ")} | ${item.sku} | ${item.column} = ${item.value}`);
    console.log(`        ${item.detail}`);
  }
}

const rp = report.repairPreview;
if (rp) {
  console.log("\n--- Repair Preview Summary (Before -> After) ---");
  console.log(
    `Clean rows ready: ${rp.cleanRowCount} | Quarantined unsafe rows: ${rp.quarantinedRowCount} | Cover rows stripped: ${rp.strippedCoverRows}`,
  );
  console.log(
    `EU decimals fixed: ${rp.euDecimalFixes} | Currency symbols cleaned: ${rp.currencySymbolFixes} | Bad E+11 cleared: ${rp.scientificBarcodesCleared} | Leading-0 locked: ${rp.leadingZeroBarcodesLocked} | Formulas neutralized: ${rp.formulaCellsNeutralized}`,
  );
  if (rp.blankRiskColumnsOmitted.length > 0) {
    console.log(`Protected blank-risk columns omitted: ${rp.blankRiskColumnsOmitted.join(", ")}`);
  }
  if (rp.sampleCellFixes.length > 0) {
    console.log("\nSample cell repairs:");
    for (const fix of rp.sampleCellFixes.slice(0, 8)) {
      console.log(`  Row ${String(fix.row).padStart(3, " ")} | ${fix.sku} | ${fix.column}: ${fix.before}  ->  ${fix.after}`);
    }
  }
}

if (writtenRepairFile) {
  console.log(
    `\n[OK] Wrote UTF-8 BOM clean Shopify CSV to ${writtenRepairFile.path} (${writtenRepairFile.cleanRowCount} clean rows, ${writtenRepairFile.quarantinedCount} unsafe rows quarantined).`,
  );
}

console.log("\nMore zero-upload tools by RowLatch:");
console.log("  - 12 Free Vertical Shopify CSV Templates: https://rowlatch.crisplo.com/templates");
console.log("  - Interactive Diff Surgery (.xlsx/.csv):  https://rowlatch.crisplo.com/free-csv-check");
console.log("  - RowLatch for WooCommerce Plugin:        https://rowlatch.crisplo.com/woocommerce\n");

process.exit(report.errorCount > 0 ? 1 : 0);
