import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import {
  analyzeSupplierCsv,
  buildCleanRepairCsv,
  parseLocalizedMoney,
} from "../src/preflight.mjs";

test("catches scientific notation barcodes, duplicate/missing SKUs, $0/below-cost prices, header drift, and blank copy overwrites", () => {
  const samplePath = resolve(import.meta.dirname, "../samples/dirty-supplier-sample.csv");
  const report = analyzeSupplierCsv(readFileSync(samplePath, "utf8"));

  assert.equal(report.ok, true);
  assert.equal(report.status, "FAIL");
  assert.equal(report.headerRowNumber, 3);
  assert.equal(report.dataRowCount, 6);

  const categories = new Set(report.findings.map((f) => f.category));
  assert.ok(categories.has("header_drift"));
  assert.ok(categories.has("barcode_scientific"));
  assert.ok(categories.has("barcode_leading_zero"));
  assert.ok(categories.has("barcode_short_upc"));
  assert.ok(categories.has("duplicate_sku"));
  assert.ok(categories.has("missing_sku"));
  assert.ok(categories.has("price_zero_or_invalid"));
  assert.ok(categories.has("price_below_cost"));
  assert.ok(categories.has("blank_overwrite"));
});

test("returns PASS on a clean Shopify supplier CSV", () => {
  const clean = [
    "Variant SKU,Title,Variant Barcode,Cost per item,Variant Price,Variant Inventory Qty",
    "CLN-001,Canvas Tote,841234567890,10.00,28.00,25",
    "CLN-002,Leather Belt,841234567891,14.50,42.00,12",
  ].join("\n");
  const report = analyzeSupplierCsv(clean);

  assert.equal(report.ok, true);
  assert.equal(report.status, "PASS");
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.findings.length, 0);
  assert.equal(report.repairPreview.cleanRowCount, 2);
  assert.equal(report.repairPreview.quarantinedRowCount, 0);
});

test("v0.2.0 detects and normalizes European comma decimals (1.249,99 € / 19,99) and £/CA$ symbols with repair preview", () => {
  const eurHigh = parseLocalizedMoney("1.249,99 €");
  assert.equal(eurHigh.ok, true);
  assert.equal(eurHigh.value, 1249.99);
  assert.equal(eurHigh.normalized, "1249.99");
  assert.equal(eurHigh.isEuCommaDecimal, true);
  assert.equal(eurHigh.currencyCode, "EUR");

  const eurTrap = parseLocalizedMoney("19,99");
  assert.equal(eurTrap.value, 19.99);
  assert.equal(eurTrap.shopifyNaivePrice, "$1,999.00");

  const gbp = parseLocalizedMoney("£620.00");
  assert.equal(gbp.value, 620);
  assert.equal(gbp.currencyCode, "GBP");

  const cad = parseLocalizedMoney("CA$ 1,499.00");
  assert.equal(cad.value, 1499);
  assert.equal(cad.currencyCode, "CAD");

  const euSamplePath = resolve(import.meta.dirname, "../samples/eu-wholesale-dirty-sample.csv");
  const raw = readFileSync(euSamplePath, "utf8");
  const report = analyzeSupplierCsv(raw);

  assert.equal(report.ok, true);
  assert.equal(report.status, "FAIL");
  assert.equal(report.headerRowNumber, 3);
  assert.ok(report.repairPreview.euDecimalFixes >= 6);
  assert.ok(report.repairPreview.currencySymbolFixes >= 5);
  assert.equal(report.repairPreview.scientificBarcodesCleared, 1);
  assert.equal(report.repairPreview.formulaCellsNeutralized, 1);
  assert.equal(report.repairPreview.cleanRowCount, 3);
  assert.equal(report.repairPreview.quarantinedRowCount, 3);
  assert.ok(report.repairPreview.blankRiskColumnsOmitted.includes("Description"));

  const repaired = buildCleanRepairCsv(raw);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.cleanRowCount, 3);
  assert.equal(repaired.quarantinedCount, 3);
  assert.ok(repaired.csvText.startsWith("\uFEFF"));
  assert.ok(repaired.csvText.includes("1249.99"));
  assert.ok(repaired.csvText.includes("19.99"));
  assert.ok(repaired.csvText.includes("1499.00"));
  assert.ok(repaired.csvText.includes('"004012345678"'));
  assert.ok(repaired.csvText.includes("'+Nordic Solid Oak Table"));
  assert.ok(!repaired.csvText.includes("8.91234E+11"));
  assert.ok(!repaired.csvText.includes("€"));
  assert.ok(!repaired.csvText.includes("£"));
  assert.ok(!repaired.csvText.includes("CA$"));
});

test("CLI --version, --json, and --repair-out return structured v0.2.0 output", () => {
  const cliPath = resolve(import.meta.dirname, "../bin/cli.mjs");
  const euSamplePath = resolve(import.meta.dirname, "../samples/eu-wholesale-dirty-sample.csv");
  const ver = execFileSync(process.execPath, [cliPath, "--version"], { encoding: "utf8" }).trim();
  assert.equal(ver, "shopify-supplier-csv-preflight v0.2.0");

  let jsonStdout = "";
  try {
    execFileSync(process.execPath, [cliPath, euSamplePath, "--json"], { encoding: "utf8" });
    assert.fail("Expected exit code 1 when blocking errors exist");
  } catch (err) {
    assert.equal(err.status, 1);
    jsonStdout = String(err.stdout ?? "");
  }
  const parsed = JSON.parse(jsonStdout);
  assert.equal(parsed.version, "0.2.0");
  assert.equal(parsed.status, "FAIL");
  assert.equal(parsed.repairPreview.cleanRowCount, 3);
  assert.equal(parsed.repairPreview.quarantinedRowCount, 3);
});
