import { parseMoneyToCents } from "../../lib/money";
import type { Extraction } from "./extraction-schema";

// Scores one AI reading of a receipt against the correct answer, for the
// receipt test kit (scripts/eval-receipts.mts). Used only in development.

// The correct answer for a receipt, written by hand (amounts as text).
export type ExpectedReceipt = {
  store: string;
  date: string; // YYYY-MM-DD
  total: string; // "24.35"
  items: Array<{ name: string; total: string; discount?: boolean }>;
};

export type ItemResult = {
  expected: string;
  got: string | null; // the matched item's name, or null if missing
  nameOk: boolean;
  priceOk: boolean;
  expectedCents: number;
  gotCents: number | null;
};

export type ReceiptScore = {
  storeOk: boolean;
  dateOk: boolean;
  totalOk: boolean;
  items: ItemResult[];
  extraItems: string[]; // read by the AI but not on the answer sheet
  itemsFound: number; // expected items matched at all
  itemsCorrect: number; // matched with the right price AND a close-enough name
  score: number; // 0–100
};

// Lowercase letters and digits only, single spaces.
export function normalise(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Similarity of two names from 0 to 1 (Dice coefficient on letter pairs).
// Forgiving of abbreviations and word order: "Magnolia Fresh Milk 1L" vs
// "MAGNOLIA FR MILK 1L" scores about 0.8.
export function nameSimilarity(a: string, b: string) {
  const pairs = (s: string) => {
    const out: string[] = [];
    for (const word of normalise(s).split(" ")) {
      if (word.length === 1) out.push(word);
      for (let i = 0; i < word.length - 1; i++) out.push(word.slice(i, i + 2));
    }
    return out;
  };
  const x = pairs(a);
  const y = pairs(b);
  if (x.length === 0 || y.length === 0) return x.length === y.length ? 1 : 0;
  const counts = new Map<string, number>();
  for (const p of x) counts.set(p, (counts.get(p) ?? 0) + 1);
  let shared = 0;
  for (const p of y) {
    const c = counts.get(p) ?? 0;
    if (c > 0) {
      shared++;
      counts.set(p, c - 1);
    }
  }
  return (2 * shared) / (x.length + y.length);
}

export const NAME_OK = 0.6; // similarity needed to count a name as right

export function scoreReceipt(expected: ExpectedReceipt, got: Extraction | null): ReceiptScore {
  const want = expected.items.map((i) => ({
    name: i.name,
    cents: parseMoneyToCents(i.total) ?? -1,
    discount: Boolean(i.discount),
  }));

  if (!got) {
    return {
      storeOk: false,
      dateOk: false,
      totalOk: false,
      items: want.map((w) => ({ expected: w.name, got: null, nameOk: false, priceOk: false, expectedCents: w.cents, gotCents: null })),
      extraItems: [],
      itemsFound: 0,
      itemsCorrect: 0,
      score: 0,
    };
  }

  // A store name that also includes the branch ("FairPrice Finest Bukit
  // Timah Plaza") still counts as right.
  const storeOk =
    got.storeName !== null &&
    (nameSimilarity(expected.store, got.storeName) >= 0.7 ||
      ` ${normalise(got.storeName)} `.includes(` ${normalise(expected.store)} `));
  const dateOk = got.purchaseDate === expected.date;
  const totalOk = got.totalCents !== null && got.totalCents === parseMoneyToCents(expected.total);

  // Match each expected line to the best unused line the AI read: the same
  // price counts most, then how similar the name is.
  const pool = got.items.map((i) => ({
    name: i.name ?? i.rawText ?? "",
    cents: i.lineTotalCents,
    discount: i.kind === "discount",
    used: false,
  }));
  const items: ItemResult[] = want.map((w) => {
    let best: (typeof pool)[number] | null = null;
    let bestScore = 0;
    for (const p of pool) {
      if (p.used || p.discount !== w.discount) continue;
      const sim = nameSimilarity(w.name, p.name);
      const samePrice = p.cents === w.cents;
      if (sim < 0.3 && !(samePrice && sim > 0.15)) continue; // too different to be the same line
      const s = sim + (samePrice ? 1 : 0);
      if (s > bestScore) {
        best = p;
        bestScore = s;
      }
    }
    if (best) best.used = true;
    return {
      expected: w.name,
      got: best ? best.name : null,
      nameOk: best ? nameSimilarity(w.name, best.name) >= NAME_OK : false,
      priceOk: best ? best.cents === w.cents : false,
      expectedCents: w.cents,
      gotCents: best ? best.cents : null,
    };
  });

  const itemsFound = items.filter((i) => i.got !== null).length;
  const itemsCorrect = items.filter((i) => i.nameOk && i.priceOk).length;
  const extraItems = pool.filter((p) => !p.used).map((p) => p.name);

  // Items are half the score: each line is worth 1 if fully right, 0.5 if
  // only the price or only the name is right. Lines the AI invented reduce it.
  const itemPoints = items.reduce((s, i) => s + (i.nameOk && i.priceOk ? 1 : i.nameOk || i.priceOk ? 0.5 : 0), 0);
  const itemScore = want.length === 0 ? 1 : Math.max(0, itemPoints - extraItems.length * 0.5) / want.length;
  const headerScore = [storeOk, dateOk, totalOk].filter(Boolean).length / 3;
  const score = Math.round((headerScore * 0.5 + itemScore * 0.5) * 1000) / 10;

  return { storeOk, dateOk, totalOk, items, extraItems, itemsFound, itemsCorrect, score };
}
