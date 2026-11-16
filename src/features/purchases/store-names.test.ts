import { test } from "node:test";
import assert from "node:assert/strict";
import { filterStoreNames, rankStoreNames } from "./store-names";

test("each store once, most visited first, ties A to Z; blanks skipped", () => {
  const newestFirst = ["Sheng Siong", "FairPrice", null, "  ", "Cold Storage", "fairprice", "Sheng Siong", "FAIRPRICE", "Ang Mo Supermarket"];
  assert.deepEqual(rankStoreNames(newestFirst), ["FairPrice", "Sheng Siong", "Ang Mo Supermarket", "Cold Storage"]);
});

test("the spelling used most is shown; on a tie, the most recent", () => {
  assert.deepEqual(rankStoreNames(["NTUC FairPrice", "ntuc fairprice", "ntuc fairprice"]), ["ntuc fairprice"]);
  assert.deepEqual(rankStoreNames(["Giant  Tampines", "GIANT Tampines"]), ["Giant Tampines"]);
});

test("at most `limit` stores", () => {
  const many = Array.from({ length: 80 }, (_, i) => `Store ${i}`);
  assert.equal(rankStoreNames(many).length, 50);
  assert.equal(rankStoreNames(many, 5).length, 5);
});

test("suggestions match anywhere in the name, ignoring case and spacing", () => {
  const stores = ["FairPrice", "Sheng Siong", "Cold Storage"];
  assert.deepEqual(filterStoreNames(stores, ""), stores);
  assert.deepEqual(filterStoreNames(stores, "  "), stores);
  assert.deepEqual(filterStoreNames(stores, "price"), ["FairPrice"]);
  assert.deepEqual(filterStoreNames(stores, "SHENG  si"), ["Sheng Siong"]);
  assert.deepEqual(filterStoreNames(stores, "o"), ["Sheng Siong", "Cold Storage"]);
  assert.deepEqual(filterStoreNames(stores, "Giant"), []);
});
