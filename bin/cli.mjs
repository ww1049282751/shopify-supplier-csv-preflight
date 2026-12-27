#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeSupplierCsv } from "../src/preflight.mjs";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const fileArg = args.find((a) => !a.startsWith("-"));

if (!fileArg || args.includes("-h") || args.includes("--help")) {
  console.log(`shopify-csv-preflight — Zero-dependency Shopify supplier CSV safety checker

Usage:
  npx shopify-supplier-csv-preflight <supplier-file.csv> [--json]
  node bin/cli.mjs samples/dirty-supplier-sample.csv

Checks:
  - Scientific notation barcodes (e.g. 8.91E+11) & stripped leading zeros
  - Duplicate or missing SKUs
  - $0, negative, or below-cost retail prices
  - Leading cover/banner rows causing header drift
  - Blank cells in Description / Tags / SEO columns that wipe live Shopify copy

Need drag-and-drop .xlsx/.xls/.csv checking in your browser (zero upload)?
  https://rowlatch.crisplo.com/free-csv-check`);
  process.exit(fileArg ? 0 : 1);
}

const fullPath = resolve(process.cwd(), fileArg);
const raw = readFileSync(fullPath, "utf8");
const report = analyzeSupplierCsv(raw);

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok && report.errorCount === 0 ? 0 : 1);
}

if (!report.ok) {
  console.error(`[ERROR] ${report.error}`);
  process.exit(1);
}

console.log(`\nShopify Supplier CSV Pre-Flight Report — ${report.status}`);
console.log(`File:   ${fileArg}`);
console.log(`Header: Row ${report.headerRowNumber} | Rows scanned: ${report.dataRowCount}`);
console.log(`Result: ${report.errorCount} blocking error(s), ${report.warningCount} warning(s)\n`);

if (report.findings.length === 0) {
  console.log("All checks passed. Ready for safe Shopify import.");
  process.exit(0);
}

for (const item of report.findings) {
  const tag = item.severity === "error" ? "[BLOCK]" : "[WARN ]";
  console.log(`${tag} Row ${String(item.row).padStart(3, " ")} | ${item.sku} | ${item.column} = ${item.value}`);
  console.log(`        ${item.detail}`);
}

console.log("\nTip: For .xlsx/.xls multi-sheet workbooks without installing Node, try the 100% browser-local checker:");
console.log("     https://rowlatch.crisplo.com/free-csv-check\n");

process.exit(report.errorCount > 0 ? 1 : 0);
