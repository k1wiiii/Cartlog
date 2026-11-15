import { test } from "node:test";
import assert from "node:assert/strict";
import { mapAzureReceipt, receiptDate, type AzureAnalyzeResult, type AzureField } from "./azure-map";

const cur = (amount: number, confidence = 0.98, content = amount.toFixed(2)) => ({
  type: "currency", content, confidence, valueCurrency: { amount, currencyCode: "SGD" },
});
const str = (value: string, confidence = 0.98) => ({ type: "string", content: value, valueString: value, confidence });
const item = (fields: Record<string, AzureField>, confidence = 0.97) => ({ type: "object", confidence, valueObject: fields });

const sample: AzureAnalyzeResult = {
  documents: [{
    fields: {
      MerchantName: str("FAIRPRICE FINEST"),
      TransactionDate: { type: "date", content: "12/11/2026", valueDate: "2026-12-11", confidence: 0.95 },
      Total: cur(24.35),
      Items: {
        type: "array",
        valueArray: [
          item({ Description: str("MAGNOLIA FR MILK 1L"), Quantity: { type: "number", valueNumber: 2, confidence: 0.96 }, Price: cur(3.45), TotalPrice: cur(6.9) }),
          item({ Description: str("SONGHE RICE 5KG"), TotalPrice: cur(11.5) }),
          item({ Description: str("PASAR EGGS 10S", 0.4), TotalPrice: cur(3.95, 0.5) }),
          item({ Description: str("BANANA CAVENDISH"), Quantity: { type: "number", valueNumber: 1.2, confidence: 0.9 }, Price: cur(2.5), TotalPrice: cur(3) }),
          item({ Description: str("MEMBER DISC"), TotalPrice: cur(-1, 0.95, "-1.00") }),
        ],
      },
    },
  }],
};

test("maps a receipt into cents, quantities and discount lines", () => {
  const x = mapAzureReceipt(sample);
  assert.ok(x);
  assert.equal(x.storeName, "FAIRPRICE FINEST");
  assert.equal(x.currency, "SGD");
  assert.equal(x.totalCents, 2435);
  assert.deepEqual(x.items[0], {
    rawText: "MAGNOLIA FR MILK 1L", name: "MAGNOLIA FR MILK 1L", quantity: "2", unitPriceCents: 345, lineTotalCents: 690, kind: "item",
  });
  assert.equal(x.items[3].quantity, "1.2");
  assert.deepEqual([x.items[4].kind, x.items[4].lineTotalCents], ["discount", 100]);
  assert.deepEqual(x.warnings, []); // 6.90+11.50+3.95+3.00-1.00 = 24.35
});

test("reads printed dates day-first, as on Singapore receipts", () => {
  assert.equal(mapAzureReceipt(sample)?.purchaseDate, "2026-11-12"); // not 11 December
  assert.equal(receiptDate({ content: "05.01.26" }), "2026-01-05");
  assert.equal(receiptDate({ content: "12 Nov 2026", valueDate: "2026-11-12" }), "2026-11-12");
  assert.equal(receiptDate({ content: "31/02/2026" }), null);
});

test("low-confidence values are listed as uncertain", () => {
  assert.deepEqual(mapAzureReceipt(sample)?.uncertain, ["items.2.name", "items.2.price"]);
});

test("missing or odd values become empty, never guessed", () => {
  const x = mapAzureReceipt({
    documents: [{ fields: { Items: { valueArray: [item({ Description: str("BREAD"), Quantity: { valueNumber: -2 } })] } } }],
  });
  assert.equal(x?.storeName, null);
  assert.equal(x?.purchaseDate, null);
  assert.equal(x?.totalCents, null);
  assert.deepEqual([x?.items[0].quantity, x?.items[0].lineTotalCents], [null, null]);
  assert.ok(x?.warnings.some((w) => w.includes("Store")));
});

test("no document at all is unreadable", () => {
  assert.equal(mapAzureReceipt({}), null);
  assert.equal(mapAzureReceipt({ documents: [] }), null);
});
