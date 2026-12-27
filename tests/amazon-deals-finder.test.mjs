import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../lib/amazon-deal-search.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { parseSearchInput, normalizeSearchItems } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
const now = Date.parse("2026-12-27T12:00:00Z");
const query = { mode: "brand", brand: "DEWALT", keywords: "", category: "ToolsAndHomeImprovement", minDiscount: 25, minHours: 4, page: 1 };
const offer = { price: { money: { displayAmount: "$75.00" }, savingBasis: { money: { displayAmount: "$100.00" } }, savings: { percentage: 25 } }, availability: { type: "IN_STOCK" }, isBuyBoxWinner: true };
const item = (listing = offer, brand = "DEWALT") => ({
  asin: "B012345678", detailPageURL: "https://www.amazon.com/dp/B012345678?tag=example-20",
  itemInfo: { title: { displayValue: "Drill" }, byLineInfo: { brand: { displayValue: brand } } },
  images: { primary: { medium: { url: "https://m.media-amazon.com/images/example.jpg" } } },
  offersV2: { listings: Array.isArray(listing) ? listing : [listing] },
});
test("input validation rejects arbitrary categories, unbounded pages, invalid discounts and missing query", () => {
  assert.deepEqual(parseSearchInput(query), query);
  for (const patch of [{ category: "unknown" }, { page: 11 }, { minDiscount: -1 }, { brand: "" }, { mode: "lightning", brand: "", keywords: "" }]) assert.equal(parseSearchInput({ ...query, ...patch }), null);
});
test("brand filtering is exact, discounts match chosen offer, and links remain intact", () => {
  const deals = normalizeSearchItems([item(), item(), item(offer, "Accessory Co")], query, now);
  assert.equal(deals.length, 1);
  assert.equal(deals[0].discount, 25);
  assert.equal(deals[0].affiliateUrl, item().detailPageURL);
  assert.equal(normalizeSearchItems([item({ ...offer, price: { ...offer.price, savings: { percentage: 10 } } })], query, now).length, 0);
});
test("Lightning Deal filter accepts both explicit Amazon type spellings, rejects generic deal and expiry failures", () => {
  const lightning = { ...query, mode: "lightning", brand: "", keywords: "drill", minDiscount: 0 };
  const details = { startTime: "2026-12-27T10:00:00Z", endTime: "2026-12-27T17:00:00Z", badge: "Ends soon" };
  for (const type of ["LIGHTNINGDEAL", "LIGHTNING_DEAL"]) {
    assert.equal(normalizeSearchItems([item({ ...offer, type, dealDetails: details })], lightning, now).length, 1);
  }
  for (const listing of [
    { ...offer, dealDetails: details },
    { ...offer, type: "LIGHTNINGDEAL", dealDetails: { ...details, endTime: "2026-12-27T12:30:00Z" } },
    { ...offer, type: "LIGHTNINGDEAL", dealDetails: { ...details, startTime: "2026-12-27T13:00:00Z" } },
    { ...offer, type: "LIGHTNINGDEAL", dealDetails: {} },
  ]) assert.equal(normalizeSearchItems([item(listing)], lightning, now).length, 0);
  assert.equal(normalizeSearchItems([item({ ...offer, type: "LIGHTNINGDEAL" })], { ...lightning, minHours: 0 }, now).length, 1);
});
test("same ASIN cannot get unrelated price and discount from another listing", () => {
  const listing = { ...offer, isBuyBoxWinner: false, price: { money: { displayAmount: "$50" }, savings: { percentage: 50 } } };
  const winner = { ...offer, price: { money: { displayAmount: "$90" }, savings: { percentage: 10 } } };
  const deals = normalizeSearchItems([item([winner, listing])], query, now);
  assert.equal(deals[0].price, "$50");
  assert.equal(deals[0].discount, 50);
});
test("affiliate URLs must be Amazon HTTPS destinations", () => {
  assert.equal(normalizeSearchItems([{ ...item(), detailPageURL: "https://evil.example/dp/B012345678" }], query, now).length, 0);
});
