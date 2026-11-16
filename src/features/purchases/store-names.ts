// The household's stores, for the "Store name" suggestions: each store once,
// most visited first (ties A to Z). "FairPrice", "fairprice" and
// " FairPrice  " count as one store, shown with the spelling used most often
// (the most recent one if tied). Blank names are skipped.
// `names` are store_name values, newest purchase first.
export function rankStoreNames(names: Array<string | null | undefined>, limit = 50): string[] {
  const stores = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const raw of names) {
    const name = (raw ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    const store = stores.get(key) ?? { count: 0, spellings: new Map<string, number>() };
    store.count += 1;
    store.spellings.set(name, (store.spellings.get(name) ?? 0) + 1); // first seen = most recent
    stores.set(key, store);
  }
  return [...stores.values()]
    .map(({ count, spellings }) => ({
      count,
      // Map keeps insertion order, so on a tie the most recent spelling wins.
      name: [...spellings.entries()].reduce((best, s) => (s[1] > best[1] ? s : best))[0],
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .slice(0, limit)
    .map((s) => s.name);
}

// Suggestions matching what's typed (anywhere in the name, ignoring case and
// spacing). Nothing typed: all of them.
export function filterStoreNames(stores: string[], typed: string): string[] {
  const q = typed.replace(/\s+/g, " ").trim().toLocaleLowerCase();
  if (!q) return stores;
  return stores.filter((s) => s.toLocaleLowerCase().includes(q));
}
