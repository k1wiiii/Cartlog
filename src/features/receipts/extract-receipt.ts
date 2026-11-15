import "server-only"; // build fails if this file is ever imported into browser code

import { parseExtraction, type Extraction } from "./extraction-schema";
import { extractWithAzure, isAzureConfigured } from "./extract-azure";

// -----------------------------------------------------------------------------
// Which reader is used (RECEIPT_READER in .env.local):
//   azure  Azure Document Intelligence receipt model (see extract-azure.ts)
//   ai     a general vision AI model (below)
// When unset: Azure if it's configured, otherwise the AI model.
// If Azure fails and the AI model is configured, the AI model is tried next.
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

// Reads a receipt photo with the configured reader.
export async function extractReceipt(image: Uint8Array, mime: string): Promise<ExtractResult> {
  const reader = process.env.RECEIPT_READER?.trim().toLowerCase() || (isAzureConfigured() ? "azure" : "ai");
  if (reader !== "azure") return extractWithAi(image, mime);

  const result = await extractWithAzure(image);
  // RECEIPT_NO_FALLBACK=1 is used by the test kit, to measure each reader alone.
  if (result.ok || result.reason === "unreadable" || !isExtractionConfigured() || process.env.RECEIPT_NO_FALLBACK === "1") {
    return result;
  }
  console.error("[receipts] azure failed, trying the AI model instead");
  return extractWithAi(image, mime);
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

const PROMPT = `You read photos of grocery receipts. Reply with ONLY a JSON object, no other text:
{
  "store_name": string | null,
  "purchase_date": "YYYY-MM-DD" | null,
  "currency": "SGD" | other 3-letter code | null,
  "total": number | null,            // the final amount paid, after discounts
  "items": [
    {
      "raw_text": string,            // the line exactly as printed
      "name": string | null,         // a readable name, e.g. "MAGNOLIA FR MLK 1L" -> "Magnolia Fresh Milk 1L"
      "quantity": number | null,
      "unit_price": number | null,
      "line_total": number | null,   // as printed for that line
      "kind": "item" | "discount" | "tax" | "other"
    }
  ]
}
Rules:
- If you cannot read a value clearly, use null. Never guess or invent values.
- Amounts are plain numbers like 12.35 (no currency symbols).
- List lines in the order printed. Discounts, promotions and vouchers are "discount"
  lines with a positive line_total, placed right after the item they are printed under.
- Only add a "tax" line if tax is printed as a separate amount that is added to the total.
  If the receipt says GST is included in prices, do NOT add a tax line.
- Do not include subtotal, total, payment, change or loyalty-points lines as items.`;

// Sends the photo to the AI and returns validated data, or a reason it failed.
export async function extractWithAi(image: Uint8Array, mime: string): Promise<ExtractResult> {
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
          { role: "system", content: PROMPT },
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
