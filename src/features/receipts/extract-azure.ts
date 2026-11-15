import "server-only"; // build fails if this file is ever imported into browser code

import { mapAzureReceipt, type AzureAnalyzeResult } from "./azure-map";
import type { ExtractResult } from "./extract-receipt";

// -----------------------------------------------------------------------------
// Receipt reading with Azure Document Intelligence (prebuilt receipt model),
// called ONLY from the server. Configure it in .env.local:
//
//   AZURE_DOCINT_ENDPOINT=https://<your-resource>.cognitiveservices.azure.com
//   AZURE_DOCINT_KEY=...              <- the secret key goes HERE, nowhere else
//
// No NEXT_PUBLIC_ prefix, so neither value is ever sent to the browser.
// -----------------------------------------------------------------------------

const API_VERSION = "2024-11-30";
const TIMEOUT_MS = 45_000;

function getConfig() {
  const endpoint = process.env.AZURE_DOCINT_ENDPOINT?.trim().replace(/\/+$/, "");
  const key = process.env.AZURE_DOCINT_KEY?.trim();
  if (!endpoint || !key || !/^https:\/\//.test(endpoint)) return null;
  return { endpoint, key };
}

export function isAzureConfigured() {
  return getConfig() !== null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function extractWithAzure(image: Uint8Array): Promise<ExtractResult> {
  const config = getConfig();
  if (!config) {
    return { ok: false, reason: "not_configured", message: "Receipt scanning isn't set up yet. Please enter this purchase manually." };
  }
  const deadline = Date.now() + TIMEOUT_MS;
  const headers = { "Ocp-Apim-Subscription-Key": config.key, "Content-Type": "application/json" };
  const failed = (reason: "timeout" | "provider_error", log: string): ExtractResult => {
    console.error("[receipts] azure:", log); // never log the key or the image
    return {
      ok: false,
      reason,
      message:
        reason === "timeout"
          ? "Reading the receipt took too long. Try again, or enter it manually."
          : "The receipt reader had a problem. Try again, or enter it manually.",
    };
  };

  try {
    // 1. Send the photo. Azure answers 202 with a URL to collect the result.
    const start = await fetch(
      `${config.endpoint}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=${API_VERSION}`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ base64Source: Buffer.from(image).toString("base64") }),
        signal: AbortSignal.timeout(20_000),
        cache: "no-store",
      },
    );
    if (start.status !== 202) return failed("provider_error", `analyze returned ${start.status}`);

    // Only ever send the key back to our own Azure resource.
    const resultUrl = start.headers.get("operation-location");
    if (!resultUrl || new URL(resultUrl).origin !== new URL(config.endpoint).origin) {
      return failed("provider_error", "missing or unexpected Operation-Location");
    }

    // 2. Poll until it's done (usually a few seconds).
    let wait = Math.min(Number(start.headers.get("retry-after")) || 1, 5) * 1000;
    while (Date.now() + wait < deadline) {
      await sleep(wait);
      const poll = await fetch(resultUrl, {
        headers: { "Ocp-Apim-Subscription-Key": config.key },
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      });
      if (!poll.ok) return failed("provider_error", `poll returned ${poll.status}`);
      const body = (await poll.json().catch(() => null)) as { status?: string; analyzeResult?: AzureAnalyzeResult } | null;
      if (body?.status === "succeeded") {
        const extraction = mapAzureReceipt(body.analyzeResult ?? {});
        if (!extraction) {
          return { ok: false, reason: "unreadable", message: "We couldn't read this receipt. Try a clearer photo, or enter it manually." };
        }
        return { ok: true, extraction, model: "azure-prebuilt-receipt" };
      }
      if (body?.status !== "notStarted" && body?.status !== "running") {
        return failed("provider_error", `analysis ${body?.status ?? "unknown"}`);
      }
      wait = 1000;
    }
    return failed("timeout", "timed out");
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return failed(timedOut ? "timeout" : "provider_error", timedOut ? "timeout" : (error as Error)?.message ?? "error");
  }
}
