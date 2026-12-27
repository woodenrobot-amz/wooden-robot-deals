export const SEARCH_CATEGORIES = [
  ["All", "All categories"],
  ["ToolsAndHomeImprovement", "Tools & Home Improvement"],
  ["Industrial", "Industrial & Scientific"],
  ["GardenAndOutdoor", "Patio, Lawn & Garden"],
  ["Electronics", "Electronics"],
  ["SportsAndOutdoors", "Sports & Outdoors"],
  ["Automotive", "Automotive"],
  ["ArtsAndCrafts", "Arts, Crafts & Sewing"],
] as const;

export type SearchInput = {
  mode: "brand" | "lightning";
  brand: string;
  keywords: string;
  category: string;
  minDiscount: number;
  minHours: number;
  page: number;
};
export type SearchDeal = {
  asin: string; title: string; brand: string; imageUrl: string | null;
  affiliateUrl: string; price: string; basisPrice: string | null;
  discount: number | null; startTime: string | null; endTime: string | null;
  badge: string | null; accessType: string | null; isLightning: boolean;
};
export type SearchResult = {
  deals: SearchDeal[]; rawCount: number; page: number; hasMore: boolean; checkedAt: string;
};

export function parseSearchInput(value: unknown): SearchInput | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.mode !== "brand" && v.mode !== "lightning") return null;
  const brand = typeof v.brand === "string" ? v.brand.trim() : "";
  const keywords = typeof v.keywords === "string" ? v.keywords.trim() : "";
  if (brand.length > 80 || keywords.length > 100 ||
      (v.mode === "brand" ? !brand : !keywords && !brand)) return null;
  if (typeof v.category !== "string" || !SEARCH_CATEGORIES.some(([id]) => id === v.category)) return null;
  if (typeof v.minDiscount !== "number" || !Number.isInteger(v.minDiscount) || v.minDiscount < 0 || v.minDiscount > 99) return null;
  if (typeof v.minHours !== "number" || ![0, 1, 2, 4, 6].includes(v.minHours)) return null;
  if (typeof v.page !== "number" || !Number.isInteger(v.page) || v.page < 1 || v.page > 10) return null;
  return { mode: v.mode, brand, keywords, category: v.category, minDiscount: v.minDiscount, minHours: v.minHours, page: v.page };
}

type Money = { amount?: number; displayAmount?: string; currency?: string };
type Listing = {
  type?: string; isBuyBoxWinner?: boolean;
  availability?: { type?: string };
  price?: { money?: Money; savingBasis?: { money?: Money }; savings?: { percentage?: number } };
  dealDetails?: { startTime?: string; endTime?: string; badge?: string; accessType?: string };
};
export type SearchApiItem = {
  asin?: string; ASIN?: string; detailPageURL?: string;
  itemInfo?: { title?: { displayValue?: string }; byLineInfo?: { brand?: { displayValue?: string } } };
  images?: { primary?: { medium?: { url?: string }; large?: { url?: string } } };
  offersV2?: { listings?: Listing[] };
};

function timestamp(value?: string) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function safeUrl(value: string | undefined, image = false) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const allowed = image
      ? host === "m.media-amazon.com" || host.endsWith(".media-amazon.com") || host.endsWith(".ssl-images-amazon.com") || host.endsWith(".images-amazon.com")
      : host === "www.amazon.com" || host === "amazon.com";
    return allowed && url.protocol === "https:" && !url.username && !url.password ? value : null;
  } catch { return null; }
}
function isLightning(listing: Listing) {
  return listing.type?.toUpperCase().replace(/[^A-Z]/g, "") === "LIGHTNINGDEAL";
}
function discountOf(listing: Listing) {
  const n = listing.price?.savings?.percentage;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}
function validListing(listing: Listing, input: SearchInput, now: number) {
  if (!listing.price?.money?.displayAmount || listing.availability?.type === "OUT_OF_STOCK") return false;
  const discount = discountOf(listing);
  if (input.minDiscount > 0 && (discount === null || discount < input.minDiscount)) return false;
  const start = timestamp(listing.dealDetails?.startTime);
  const end = timestamp(listing.dealDetails?.endTime);
  if (start && Date.parse(start) > now) return false;
  if (end && Date.parse(end) <= now) return false;
  if (input.mode === "lightning") {
    if (!isLightning(listing)) return false;
    if (input.minHours > 0 && (!end || Date.parse(end) - now < input.minHours * 3600000)) return false;
  }
  return true;
}

export function normalizeSearchItems(items: SearchApiItem[], input: SearchInput, now: number): SearchDeal[] {
  const seen = new Set<string>();
  const deals: SearchDeal[] = [];
  for (const item of items) {
    const asin = item.asin ?? item.ASIN ?? "";
    const title = item.itemInfo?.title?.displayValue;
    const brand = item.itemInfo?.byLineInfo?.brand?.displayValue ?? "";
    const affiliateUrl = safeUrl(item.detailPageURL);
    if (!/^[A-Z0-9]{10}$/.test(asin) || !title || !affiliateUrl || seen.has(asin)) continue;
    // Brand searches must not accidentally display third-party accessories.
    if (input.brand && brand.toLowerCase().trim() !== input.brand.toLowerCase().trim()) continue;
    const eligible = (item.offersV2?.listings ?? []).filter(l => validListing(l, input, now));
    const listing = eligible.find(l => l.isBuyBoxWinner) ?? eligible[0];
    if (!listing) continue;
    seen.add(asin);
    deals.push({
      asin, title, brand, affiliateUrl,
      imageUrl: safeUrl(item.images?.primary?.medium?.url ?? item.images?.primary?.large?.url, true),
      price: listing.price!.money!.displayAmount!,
      basisPrice: listing.price?.savingBasis?.money?.displayAmount ?? null,
      discount: discountOf(listing),
      badge: listing.dealDetails?.badge ?? null,
      accessType: listing.dealDetails?.accessType ?? null,
      startTime: timestamp(listing.dealDetails?.startTime),
      endTime: timestamp(listing.dealDetails?.endTime),
      isLightning: isLightning(listing),
    });
  }
  return deals;
}
