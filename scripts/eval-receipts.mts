// Receipt test kit: runs the receipt reader on real photos and scores it
// against hand-checked answers. See receipt-eval/README.md.
//
//   npm run eval:receipts                                  current model (.env.local)
//   npm run eval:receipts -- --models qwen3-vl:32b,qwen3.6:27b
//   npm run eval:receipts -- --models azure,qwen3.6:35b     "azure" = Azure Document Intelligence
//   npm run eval:receipts -- --draft                       write answer drafts for new photos
//   npm run eval:receipts -- --only fairprice --verbose    one receipt, show every line
//   npm run eval:receipts -- --no-scanner                  skip the scanner clean-up (resize only)
//   npm run eval:receipts -- --original                    send photos as-is
//   npm run eval:receipts -- --save                        save the images sent, in receipt-eval/results/sent/

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { extractReceipt } from "../src/features/receipts/extract-receipt";
import { detectImageType } from "../src/features/receipts/validate-image";
import { scoreReceipt, type ExpectedReceipt, type ReceiptScore } from "../src/features/receipts/eval-score";
import type { Extraction } from "../src/features/receipts/extraction-schema";
import { scanReceipt as cleanUpReceipt, toGray } from "../src/features/receipts/scanner/process";

const ROOT = "receipt-eval";
const CASES = join(ROOT, "cases");
const RESULTS = join(ROOT, "results");

// ---- options ----------------------------------------------------------------
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined;
};
const models = (option("models") ?? process.env.RECEIPT_AI_MODEL ?? "").split(",").map((m) => m.trim()).filter(Boolean);
const only = option("only")?.toLowerCase();
const verbose = flag("verbose");
const draft = flag("draft");
const original = flag("original");
const noScanner = flag("no-scanner");
const save = flag("save");

if (models.length === 0) {
  console.error("Pass --models, or set RECEIPT_AI_MODEL in .env.local.");
  process.exit(1);
}
if (models.includes("azure") && !(process.env.AZURE_DOCINT_ENDPOINT && process.env.AZURE_DOCINT_KEY)) {
  console.error("Set AZURE_DOCINT_ENDPOINT and AZURE_DOCINT_KEY in .env.local to test azure.");
  process.exit(1);
}
if (models.some((m) => m !== "azure") && !process.env.RECEIPT_AI_API_KEY) {
  console.error("Set RECEIPT_AI_BASE_URL and RECEIPT_AI_API_KEY in .env.local to test AI models.");
  process.exit(1);
}
process.env.RECEIPT_NO_FALLBACK = "1"; // measure each reader on its own

// "azure" selects Azure Document Intelligence; anything else is an AI model id.
function selectReader(model: string) {
  process.env.RECEIPT_READER = model === "azure" ? "azure" : "ai";
  if (model !== "azure") process.env.RECEIPT_AI_MODEL = model;
}

// ---- photos -----------------------------------------------------------------
const PHOTO_EXT = [".jpg", ".jpeg", ".png", ".webp"];
const photos = existsSync(CASES)
  ? readdirSync(CASES)
      .filter((f) => PHOTO_EXT.includes(extname(f).toLowerCase()))
      .filter((f) => !only || f.toLowerCase().includes(only))
      .sort()
  : [];
if (photos.length === 0) {
  console.error(`No receipt photos found in ${CASES}/ (JPEG, PNG or WEBP).`);
  process.exit(1);
}

// Prepares a photo the way the app does before uploading: the scanner finds
// the receipt's edges, flattens, crops and cleans it up (scanner/process.ts),
// then encodes a JPEG under 3.8 MB. Corners are the automatic ones (in the
// app, people can adjust them).
// --no-scanner: the old way (longest side 2000px, JPEG 85). --original: unchanged.
async function preparePhoto(file: string): Promise<{ bytes: Uint8Array; mime: string; note: string }> {
  const raw = new Uint8Array(readFileSync(file));
  const type = detectImageType(raw);
  if (!type) throw new Error("not a JPEG, PNG or WEBP file");
  if (original) return { bytes: raw, mime: type.mime, note: "original" };
  const sharp = (await import("sharp")).default;
  if (!noScanner) {
    const { data, info } = await sharp(raw).rotate().resize({ width: 4000, height: 4000, fit: "inside", withoutEnlargement: true })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const cleaned = cleanUpReceipt(toGray(new Uint8Array(data), info.width, info.height));
    let width = cleaned.width;
    for (let attempt = 0; attempt < 6; attempt++) {
      const out = await sharp(Buffer.from(cleaned.data), { raw: { width: cleaned.width, height: cleaned.height, channels: 1 } })
        .resize({ width })
        .jpeg({ quality: 90 })
        .toBuffer();
      if (out.length <= 3.8 * 1024 * 1024) {
        return { bytes: new Uint8Array(out), mime: "image/jpeg", note: `scanned ${cleaned.width}x${cleaned.height}` };
      }
      width = Math.round(width * 0.8);
    }
  }
  try {
    const image = sharp(raw).rotate(); // honour the phone's rotation
    const meta = await image.metadata();
    const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (longest <= 2000 && raw.length <= 1.5 * 1024 * 1024) return { bytes: raw, mime: type.mime, note: "unchanged" };
    const out = await image.resize({ width: 2000, height: 2000, fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
    return { bytes: new Uint8Array(out), mime: "image/jpeg", note: `resized from ${longest}px` };
  } catch {
    return { bytes: raw, mime: type.mime, note: "original (resize unavailable)" };
  }
}

const answerPath = (photo: string) => join(CASES, `${basename(photo, extname(photo))}.json`);
const draftPath = (photo: string) => join(CASES, `${basename(photo, extname(photo))}.draft.json`);
const cents = (c: number | null) => (c === null ? "?" : (c / 100).toFixed(2));

// Turns a reading into an answer sheet for the person to correct.
function toAnswerSheet(x: Extraction): ExpectedReceipt & { _check: string } {
  return {
    _check: "Correct every value against the receipt, delete this line, then rename the file to <name>.json",
    store: x.storeName ?? "",
    date: x.purchaseDate ?? "",
    total: x.totalCents === null ? "" : cents(x.totalCents),
    items: x.items.map((i) => ({
      name: i.name ?? i.rawText ?? "",
      total: i.lineTotalCents === null ? "" : cents(i.lineTotalCents),
      ...(i.kind === "discount" ? { discount: true } : {}),
    })),
  };
}

// ---- draft mode ---------------------------------------------------------------
if (draft) {
  const todo = photos.filter((p) => !existsSync(answerPath(p)) && !existsSync(draftPath(p)));
  if (todo.length === 0) console.log("Every photo already has an answer sheet or a draft.");
  for (const photo of todo) {
    process.stdout.write(`Drafting ${photo} with ${models[0]} … `);
    selectReader(models[0]);
    const { bytes, mime } = await preparePhoto(join(CASES, photo));
    const r = await extractReceipt(bytes, mime);
    if (!r.ok) {
      console.log(`failed (${r.reason}). Write ${basename(answerPath(photo))} by hand.`);
      continue;
    }
    writeFileSync(draftPath(photo), JSON.stringify(toAnswerSheet(r.extraction), null, 2) + "\n");
    console.log(`wrote ${draftPath(photo)}`);
  }
  console.log("\nCheck each draft against its receipt, fix it, delete the _check line and rename it to .json.");
  process.exit(0);
}

// ---- evaluation ---------------------------------------------------------------
type Row = { model: string; photo: string; seconds: number; failure?: string; score: ReceiptScore; extraction: Extraction | null };
const rows: Row[] = [];
const cases = photos.filter((p) => existsSync(answerPath(p)));
const missing = photos.filter((p) => !existsSync(answerPath(p)));
if (missing.length) console.log(`Skipping ${missing.length} photo(s) with no answer sheet: ${missing.join(", ")} (try --draft)\n`);
if (cases.length === 0) process.exit(1);

for (const model of models) {
  console.log(`\n=== ${model} ===`);
  selectReader(model); // extractReceipt reads these settings on every call
  for (const photo of cases) {
    const expected = JSON.parse(readFileSync(answerPath(photo), "utf8")) as ExpectedReceipt;
    const { bytes, mime, note } = await preparePhoto(join(CASES, photo));
    if (save) {
      mkdirSync(join(RESULTS, "sent"), { recursive: true });
      writeFileSync(join(RESULTS, "sent", `${basename(photo, extname(photo))}${noScanner ? "-noscan" : ""}.jpg`), bytes);
    }
    const started = Date.now();
    const r = await extractReceipt(bytes, mime);
    const seconds = (Date.now() - started) / 1000;
    const extraction = r.ok ? r.extraction : null;
    const score = scoreReceipt(expected, extraction);
    rows.push({ model, photo, seconds, failure: r.ok ? undefined : r.reason, score, extraction });

    const mark = (ok: boolean) => (ok ? "✓" : "✗");
    console.log(
      `${photo.padEnd(28)} ${String(score.score).padStart(5)}  ` +
        `store ${mark(score.storeOk)} date ${mark(score.dateOk)} total ${mark(score.totalOk)}  ` +
        `items ${score.itemsCorrect}/${expected.items.length}` +
        (score.extraItems.length ? ` (+${score.extraItems.length} extra)` : "") +
        `  ${seconds.toFixed(1)}s` +
        (r.ok ? "" : `  FAILED: ${r.reason}`) +
        (verbose ? `  [${note}]` : ""),
    );
    if (verbose && extraction) {
      if (!score.storeOk) console.log(`    store: expected "${expected.store}", got "${extraction.storeName ?? ""}"`);
      if (!score.dateOk) console.log(`    date:  expected ${expected.date}, got ${extraction.purchaseDate ?? "?"}`);
      if (!score.totalOk) console.log(`    total: expected ${expected.total}, got ${cents(extraction.totalCents)}`);
      for (const i of score.items.filter((i) => !(i.nameOk && i.priceOk))) {
        console.log(
          `    ✗ ${i.expected} ${cents(i.expectedCents)}  →  ` +
            (i.got === null ? "missing" : `"${i.got}" ${cents(i.gotCents)}${i.nameOk ? "" : " (name)"}${i.priceOk ? "" : " (price)"}`),
        );
      }
      for (const extra of score.extraItems) console.log(`    + extra line: "${extra}"`);
    }
  }
}

// ---- summary ------------------------------------------------------------------
console.log("\n=== Summary (higher is better) ===");
console.log("model".padEnd(20), "score".padStart(6), "store".padStart(7), "date".padStart(6), "total".padStart(7), "items".padStart(9), "avg time".padStart(9));
for (const model of models) {
  const mine = rows.filter((r) => r.model === model);
  const pct = (n: number) => `${Math.round((n / mine.length) * 100)}%`;
  const avg = mine.reduce((s, r) => s + r.score.score, 0) / mine.length;
  const items = mine.reduce((s, r) => s + r.score.itemsCorrect, 0);
  const itemsTotal = mine.reduce((s, r) => s + r.score.items.length, 0);
  console.log(
    model.padEnd(20),
    avg.toFixed(1).padStart(6),
    pct(mine.filter((r) => r.score.storeOk).length).padStart(7),
    pct(mine.filter((r) => r.score.dateOk).length).padStart(6),
    pct(mine.filter((r) => r.score.totalOk).length).padStart(7),
    `${items}/${itemsTotal}`.padStart(9),
    `${(mine.reduce((s, r) => s + r.seconds, 0) / mine.length).toFixed(1)}s`.padStart(9),
    mine.some((r) => r.failure) ? `  ${mine.filter((r) => r.failure).length} failed` : "",
  );
}

mkdirSync(RESULTS, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const out = join(RESULTS, `${stamp}.json`);
writeFileSync(out, JSON.stringify({ models, original, rows }, null, 2));
console.log(`\nFull results (every line the AI read): ${out}`);
