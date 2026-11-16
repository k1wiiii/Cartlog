import "server-only"; // build fails if this file is ever imported into browser code

import { parseExtraction, type Extraction } from "./extraction-schema";
import { extractWithAzure, isAzureConfigured } from "./extract-azure";
import { applyTidyNames, flagUntidiedNames, linesToTidy, NAME_RULES, parseTidyReply, TIDY_PROMPT } from "./tidy-names";
import { dictionaryPrompt, type DictionaryEntry } from "./name-memory";

// -----------------------------------------------------------------------------
// Which reader is used (RECEIPT_READER in .env.local):
//   azure  Azure Document Intelligence receipt model (see extract-azure.ts)
//   ai     a general vision AI model (below)
// When unset: Azure if it's configured, otherwise the AI model.
// If Azure fails and the AI model is configured, the AI model is tried next.
// With Azure, the AI model (if configured) also tidies the item names.
//
// Receipt extraction with a vision AI model, called ONLY from the server.
//
// Any OpenAI-compatible chat API works (e.g. NUS SoCLaaS with Qwen3-VL,
// OpenAI GPT-4o, or another gateway). Configure it in .env.local:
//
//   RECEIPT_AI_BASE_URL=https://soclaas-api.comp.nus.edu.sg/v1
//   RECEIPT_AI_API_KEY=...            <- the secret key goes HERE, nowhere else
//   RECEIPT_AI_MODEL=<vision model id>
//
// These names deliberately have NO "NEXT_PUBLIC_" prefix: Next.js only sends
// NEXT_PUBLIC_* variables to the browser, so this key stays on the server.
// -----------------------------------------------------------------------------

export type ExtractResult =
  | { ok: true; extraction: Extraction; model: string }
  | { ok: false; reason: "not_configured" | "timeout" | "provider_error" | "unreadable"; message: string };

const TIMEOUT_MS = 60_000;

export type ExtractOptions = {
  // The household dictionary (most recent first): put into the AI model's
  // instructions so it names items the way this household does.
  dictionary?: DictionaryEntry[];
};

// Reads a receipt photo with the configured reader.
export async function extractReceipt(image: Uint8Array, mime: string, options: ExtractOptions = {}): Promise<ExtractResult> {
  const reader = process.env.RECEIPT_READER?.trim().toLowerCase() || (isAzureConfigured() ? "azure" : "ai");
  if (reader !== "azure") return extractWithAi(image, mime, options);

  const result = await extractWithAzure(image);
  if (result.ok) {
    // Azure reads the amounts; the AI model (if set up) tidies the names.
    // Any name still just the printed text is flagged for checking.
    return { ...result, extraction: flagUntidiedNames(await tidyNames(result.extraction, options)) };
  }
  // RECEIPT_NO_FALLBACK=1 is used by the test kit, to measure each reader alone.
  if (result.reason === "unreadable" || !isExtractionConfigured() || process.env.RECEIPT_NO_FALLBACK === "1") {
    return result;
  }
  console.error("[receipts] azure failed, trying the AI model instead");
  return extractWithAi(image, mime, options);
}

// The reply repeats each line's original_text (so names can't land on the
// wrong line), which roughly doubles its length: a 30-line receipt took up
// to ~20 s with the current model. 45 s leaves room; the page waits anyway.
const TIDY_TIMEOUT_MS = 45_000;

// Turns Azure's printed names ("A BUTTER UNSALTD227G") into everyday ones
// ("Unsalted Butter") with the text AI model. Sends only the item lines.
// Optional: if the model isn't set up, is slow or replies oddly, Azure's
// names are kept and the scan carries on. RECEIPT_TIDY_NAMES=0 turns it off.
export async function tidyNames(x: Extraction, options: ExtractOptions = {}): Promise<Extraction> {
  const config = getConfig();
  const lines = linesToTidy(x);
  if (!config || lines.length === 0 || process.env.RECEIPT_TIDY_NAMES === "0") return x;
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: 8000, // up to 200 lines, each with both names
        messages: [
          { role: "system", content: TIDY_PROMPT + dictionaryPrompt(options.dictionary ?? []) },
          { role: "user", content: JSON.stringify(lines.map((l) => l.text)) },
        ],
      }),
      signal: AbortSignal.timeout(TIDY_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error("[receipts] name tidy-up: provider returned", response.status);
      return x;
    }
    const body = (await response.json().catch(() => null)) as { choices?: Array<{ message?: { content?: unknown } }> } | null;
    const content = body?.choices?.[0]?.message?.content;
    const names = typeof content === "string" ? parseTidyReply(content, lines.map((l) => l.text)) : null;
    if (!names) {
      console.error("[receipts] name tidy-up: unusable reply, keeping the printed names");
      return x;
    }
    return applyTidyNames(x, lines, names);
  } catch (error) {
    console.error("[receipts] name tidy-up failed:", (error as Error)?.name ?? "error");
    return x;
  }
}

function getConfig() {
  const baseUrl = process.env.RECEIPT_AI_BASE_URL?.replace(/\/+$/, "");
  const apiKey = process.env.RECEIPT_AI_API_KEY;
  const model = process.env.RECEIPT_AI_MODEL;
  if (!baseUrl || !apiKey || !model) return null;
  return { baseUrl, apiKey, model };
}

export function isExtractionConfigured() {
  return getConfig() !== null;
}

// The reply is untrusted: extraction-schema.ts validates every field, and the
// money maths (sharing a receipt-wide discount across items) is done in code
// with exact integer cents (prefill.ts), not left to the model's arithmetic.
const PROMPT = `You read photos of grocery receipts.
${NAME_RULES}

Reply with ONLY a JSON object, no other text:
{
  "store_name": string | null,
  "purchase_date": "YYYY-MM-DD" | null,
  "currency": "SGD" | other 3-letter code | null,
  "total": number | null,              // the final amount paid, after ALL discounts
  "receipt_discount": number | null,   // discounts for the WHOLE bill, as a positive number (see rules)
  "items": [
    {
      "original_text": string,         // REQUIRED: the item line EXACTLY as printed, abbreviations and all
      "normalized_name": string,       // REQUIRED: the clean, generic grocery name (see the naming rules above)
      "quantity": number | null,       // how many were bought (see rules)
      "unit_price": number | null,     // price for ONE unit
      "line_total": number | null,     // the amount printed for this line, BEFORE its discounts
      "discount": number | null,       // this item's own discount(s), as a positive number
      "kind": "item" | "tax" | "other"
    }
  ]
}
Rules:
1. Names: every item has BOTH "original_text" and "normalized_name", following the naming rules above.
2. Quantity: never just assume 1.
   - Look for multiplier text such as "3 @ 2.00", "3 x 2.00", "2 PCS @ 1.50" or "QTY 3":
     quantity = 3, unit_price = 2.00.
   - If a unit price and the line total are printed but no count, quantity = line_total / unit_price
     when that is a whole number (6.00 / 2.00 = 3).
   - Weighed items ("0.456 kg @ 12.90/kg") use the weight as quantity and the per-kg price.
   - Use 1 only when the line clearly shows a single item; use null if you can't tell.
3. Item discounts: discounts, promotions or negative amounts printed directly under an item
   (e.g. "-1.00", "PROMO -0.50", "MEMBER DISC -0.20") belong to THAT item. Add them up into its
   "discount" field as a positive number, and do NOT list them as separate lines. Keep that item's
   "line_total" as printed before the discount.
4. Receipt-wide discounts: a discount on the whole bill (e.g. "$5 OFF TOTAL", a voucher or coupon,
   a bill-wide member discount, rounding down) goes in "receipt_discount" as one positive number
   (add several together), not on any item. The app shares it across the items by price, so that
   the item totals after all discounts add up exactly to "total".
5. Check your work: the sum of (line_total - discount) for all items, plus tax lines, minus
   receipt_discount, should equal "total". If it doesn't, re-read the receipt; never change a
   printed amount just to make it add up.
6. If you cannot read a value clearly, use null. Never guess or invent values.
7. Amounts are plain numbers like 12.35 (no currency symbols).
8. List items in the order printed. Only add a "tax" line if tax is printed as a separate amount
   added to the total; if the receipt says GST is included in prices, do NOT add a tax line.
9. Do not include subtotal, total, payment, cash, change, card or loyalty-points lines as items.`;

// Sends the photo to the AI and returns validated data, or a reason it failed.
export async function extractWithAi(image: Uint8Array, mime: string, options: ExtractOptions = {}): Promise<ExtractResult> {
  const config = getConfig();
  if (!config) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Receipt scanning isn't set up yet. Please enter this purchase manually.",
    };
  }

  const dataUrl = `data:${mime};base64,${Buffer.from(image).toString("base64")}`;

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        max_tokens: 4000,
        messages: [
          { role: "system", content: PROMPT + dictionaryPrompt(options.dictionary ?? []) },
          {
            role: "user",
            content: [
              { type: "text", text: "Extract this receipt." },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    console.error("[receipts] extraction request failed:", timedOut ? "timeout" : (error as Error)?.message);
    return {
      ok: false,
      reason: timedOut ? "timeout" : "provider_error",
      message: timedOut
        ? "Reading the receipt took too long. Try again, or enter it manually."
        : "We couldn't reach the receipt reader. Try again, or enter it manually.",
    };
  }

  if (!response.ok) {
    // Log the status only: never log the key, the image, or full responses.
    console.error("[receipts] extraction provider returned", response.status);
    return {
      ok: false,
      reason: "provider_error",
      message: "The receipt reader had a problem. Try again, or enter it manually.",
    };
  }

  const body = (await response.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  } | null;
  const content = body?.choices?.[0]?.message?.content;
  const extraction = typeof content === "string" ? parseExtraction(content) : null;

  if (!extraction) {
    return {
      ok: false,
      reason: "unreadable",
      message: "We couldn't read this receipt. Try a clearer photo, or enter it manually.",
    };
  }

  return { ok: true, extraction, model: config.model };
}
