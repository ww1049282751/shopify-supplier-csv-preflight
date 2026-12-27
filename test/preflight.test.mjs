import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeSupplierCsv } from "../src/preflight.mjs";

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
});
