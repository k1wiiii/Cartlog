import { parseMoneyToCents } from "../../lib/money";
import { finishExtraction, type ExtractedItem, type Extraction } from "./extraction-schema";

// Converts an Azure Document Intelligence "prebuilt-receipt" result
// (REST API 2024-11-30) into the app's Extraction format. Pure function,
// no network: the call itself is in extract-azure.ts.
//
// Azure returns every field with a confidence score (0–1). Fields below
// CONFIDENT are listed in `uncertain` so the review screen highlights them.

export const CONFIDENT = 0.8;

// The parts of Azure's response we use. Everything is optional: the reply is
// untrusted input and is checked as it's read.
export type AzureField = {
  type?: string;
  content?: string;
  confidence?: number;
  valueString?: string;
  valueDate?: string;
  valueNumber?: number;
  valueCurrency?: { amount?: number; currencyCode?: string };
  valueArray?: AzureField[];
  valueObject?: Record<string, AzureField | undefined>;
};

export type AzureAnalyzeResult = {
  documents?: Array<{ fields?: Record<string, AzureField | undefined>; confidence?: number }>;
};

const text = (f: AzureField | undefined, max: number) => {
  const t = (f?.valueString ?? f?.content ?? "").replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim();
  return t === "" ? null : t.slice(0, max);
};

// Money as integer cents (sign separately). Uses the parsed amount, or falls
// back to the printed text ("$6.90", "-1.00").
function money(f: AzureField | undefined): { cents: number; negative: boolean } | null {
  if (!f) return null;
  const amount = f.valueCurrency?.amount ?? f.valueNumber;
  if (typeof amount === "number" && Number.isFinite(amount)) {
    const cents = parseMoneyToCents(Math.abs(amount).toFixed(2));
    return cents === null ? null : { cents, negative: amount < 0 };
  }
  const printed = (f.content ?? "").replace(/[^\d.,-]/g, "");
  const negative = printed.includes("-");
  const cents = parseMoneyToCents(printed.replace(/-/g, ""));
  return cents === null ? null : { cents, negative };
}

function quantity(f: AzureField | undefined): string | null {
  const n = f?.valueNumber;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0 || n >= 100000) return null;
  return String(Number(n.toFixed(3)));
}

// Singapore receipts print dates day first (12/11/2026 = 12 November). If the
// printed text is a numeric date, read it day-first ourselves rather than
// trusting how Azure interpreted it.
export function receiptDate(f: AzureField | undefined): string | null {
  if (!f) return null;
  const m = (f.content ?? "").trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  let iso: string | null = null;
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  } else if (f.valueDate && /^\d{4}-\d{2}-\d{2}$/.test(f.valueDate)) {
    iso = f.valueDate;
  }
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
}

const unsure = (f: AzureField | undefined) => f !== undefined && (f.confidence ?? 1) < CONFIDENT;

export function mapAzureReceipt(result: AzureAnalyzeResult): Extraction | null {
  const fields = result.documents?.[0]?.fields;
  if (!fields) return null;

  const uncertain: string[] = [];
  const storeName = text(fields.MerchantName, 120);
  if (storeName && unsure(fields.MerchantName)) uncertain.push("store");

  const purchaseDate = receiptDate(fields.TransactionDate);
  if (purchaseDate && unsure(fields.TransactionDate)) uncertain.push("date");

  const total = money(fields.Total);
  if (total && unsure(fields.Total)) uncertain.push("total");

  const items: ExtractedItem[] = [];
  for (const entry of (fields.Items?.valueArray ?? []).slice(0, 200)) {
    const o = entry.valueObject ?? {};
    const name = text(o.Description, 200);
    const line = money(o.TotalPrice);
    const unit = money(o.Price);
    const i = items.length;

    // Negative lines are discounts/vouchers: stored positive with kind "discount".
    const negative = Boolean(line?.negative ?? unit?.negative);
    items.push({
      rawText: o.Description?.content?.trim() || name,
      name,
      quantity: quantity(o.Quantity),
      unitPriceCents: unit?.cents ?? null,
      lineTotalCents: line?.cents ?? (unit && !o.Quantity ? unit.cents : null),
      kind: negative ? "discount" : "item",
    });

    if (name && (unsure(o.Description) || unsure(entry))) uncertain.push(`items.${i}.name`);
    if (o.Quantity && unsure(o.Quantity)) uncertain.push(`items.${i}.quantity`);
    if ((o.TotalPrice && unsure(o.TotalPrice)) || (o.Price && unsure(o.Price))) uncertain.push(`items.${i}.price`);
  }

  const currency = fields.Total?.valueCurrency?.currencyCode;
  return finishExtraction({
    storeName,
    purchaseDate,
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    totalCents: total ? total.cents : null,
    items,
    uncertain,
  });
}
