import { isAdminSurface } from "./app-surface";
import { normalizeSearchItems, type SearchApiItem, type SearchInput, type SearchResult } from "./amazon-deal-search";

type CachedAmazonToken = {
  accessToken: string;
  expiresAt: number;
};

let cachedToken: CachedAmazonToken | null = null;

const AMAZON_MAX_ATTEMPTS = 4;
const AMAZON_RETRY_BASE_MS = 1_000;
// Amazon caps a single getItems call at 10 item IDs. Callers in
// lib/pipeline already batch to 10; chunking here too keeps the public
// /api/amazon/get-items endpoint (and the admin proxy) within the limit
// for arbitrarily long ASIN lists.
const AMAZON_GET_ITEMS_BATCH_LIMIT = 10;

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function getRetryDelay(response: Response, attempt: number) {
  const retryAfter = response.headers.get("retry-after");
  const retryAfterSeconds = retryAfter ? Number(retryAfter) : Number.NaN;

  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.max(AMAZON_RETRY_BASE_MS, retryAfterSeconds * 1_000);
  }

  return AMAZON_RETRY_BASE_MS * 2 ** attempt;
}

function requireEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }

  return value;
}

async function getAmazonAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.accessToken;
  }

  const res = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: requireEnv("AMAZON_CREDENTIAL_ID"),
      client_secret: requireEnv("AMAZON_SECRET"),
      scope: "creatorsapi::default",
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Amazon token failed: ${res.status} ${text}`);
  }

  const data = await res.json();

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };

  return cachedToken.accessToken;
}

type AmazonApiItem = {
  asin?: string;
  ASIN?: string;
  parentASIN?: string;
  detailPageURL?: string;
  itemInfo?: {
    title?: { displayValue?: string };
    byLineInfo?: { brand?: { displayValue?: string } };
  };
  images?: {
    primary?: {
      large?: { url?: string };
      medium?: { url?: string };
    };
  };
  offersV2?: {
    listings?: Array<{
      price?: { money?: { amount?: number; displayAmount?: string } };
      availability?: { message?: string; displayValue?: string };
    }>;
  };
};

export type AmazonPublicItem = {
  asin: string;
  parentAsin: string | null;
  title: string | null;
  brand: string | null;
  imageUrl: string | null;
  currentPrice: number | null;
  displayPrice: string | null;
  availability: string | null;
  affiliateUrl: string;
};

async function fetchAmazonItemsBatch(
  batch: string[],
  accessToken: string,
  partnerTag: string,
): Promise<AmazonPublicItem[]> {
  const requestBody = JSON.stringify({
    itemIds: batch,
    itemIdType: "ASIN",
    marketplace: "www.amazon.com",
    partnerTag,
    resources: [
      "images.primary.large",
      "images.primary.medium",
      "itemInfo.title",
      "itemInfo.byLineInfo",
      "offersV2.listings.price",
      "offersV2.listings.availability",
      "parentASIN",
    ],
  });

  let res: Response | null = null;

  for (let attempt = 0; attempt < AMAZON_MAX_ATTEMPTS; attempt += 1) {
    res = await fetch("https://creatorsapi.amazon/catalog/v1/getItems", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "x-marketplace": "www.amazon.com",
      },
      body: requestBody,
    });

    if (res.ok || res.status !== 429 || attempt === AMAZON_MAX_ATTEMPTS - 1) {
      break;
    }

    await wait(getRetryDelay(res, attempt));
  }

  if (!res?.ok) {
    const text = res ? await res.text() : "No response";
    throw new Error(`Amazon getItems failed: ${res?.status ?? "unknown"} ${text}`);
  }

  const data = await res.json();

  const items = data?.itemsResult?.items ?? data?.items ?? data?.Items ?? [];

  return (items as AmazonApiItem[]).map((item): AmazonPublicItem => {
    const asin = item?.asin ?? item?.ASIN ?? "";
    const priceMoney = item?.offersV2?.listings?.[0]?.price?.money;

    return {
      asin,
      parentAsin: item?.parentASIN ?? null,
      title: item?.itemInfo?.title?.displayValue ?? null,
      brand: item?.itemInfo?.byLineInfo?.brand?.displayValue ?? null,
      imageUrl:
        item?.images?.primary?.large?.url ??
        item?.images?.primary?.medium?.url ??
        null,
      currentPrice:
        typeof priceMoney?.amount === "number" ? priceMoney.amount : null,
      displayPrice: priceMoney?.displayAmount ?? null,
      availability:
        item?.offersV2?.listings?.[0]?.availability?.message ??
        item?.offersV2?.listings?.[0]?.availability?.displayValue ??
        null,
      affiliateUrl:
        item?.detailPageURL ??
        `https://www.amazon.com/dp/${asin}?tag=${partnerTag}`,
    };
  });
}

export async function getAmazonItems(
  asins: string[],
): Promise<AmazonPublicItem[]> {
  const cleanAsins = [
    ...new Set(asins.map((a) => a.trim().toUpperCase()).filter(Boolean)),
  ];

  if (cleanAsins.length === 0) {
    return [];
  }

  // The public Deals project owns the Amazon credentials for the split deployment.
  // The proxy URL and the Bearer secret it requires are configured per
  // deployment; see the "Public and admin PWA projects" section in README.md.
  // AMAZON_GET_ITEMS_PROXY_URL must be the full get-items endpoint URL on the
  // public project, and AUTOMATION_SECRET must match the value set there.
  if (isAdminSurface && (!process.env.AMAZON_CREDENTIAL_ID || !process.env.AMAZON_SECRET)) {
    const proxyUrl = requireEnv("AMAZON_GET_ITEMS_PROXY_URL");
    const automationSecret = requireEnv("AUTOMATION_SECRET");
    const items: AmazonPublicItem[] = [];

    for (let index = 0; index < cleanAsins.length; index += AMAZON_GET_ITEMS_BATCH_LIMIT) {
      const batch = cleanAsins.slice(index, index + AMAZON_GET_ITEMS_BATCH_LIMIT);
      const response = await fetch(proxyUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${automationSecret}`,
        },
        body: JSON.stringify({ asins: batch }),
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });

      if (!response.ok) {
        throw new Error(`Deals app Amazon lookup failed: ${response.status}`);
      }

      const { items: batchItems } = await response.json();
      if (!Array.isArray(batchItems)) {
        throw new Error("Deals app Amazon lookup returned an invalid response");
      }
      items.push(...batchItems);
    }

    return items;
  }

  const accessToken = await getAmazonAccessToken();
  const partnerTag = requireEnv("AMAZON_PARTNER_TAG");

  const items: AmazonPublicItem[] = [];

  for (let index = 0; index < cleanAsins.length; index += AMAZON_GET_ITEMS_BATCH_LIMIT) {
    const batch = cleanAsins.slice(index, index + AMAZON_GET_ITEMS_BATCH_LIMIT);
    items.push(...(await fetchAmazonItemsBatch(batch, accessToken, partnerTag)));
  }

  return items;
}

export class AmazonSearchError extends Error {
  constructor(public status: number) {
    super("Amazon deal search failed");
  }
}

// One explicitly requested search page; never writes product data to storage.
export async function searchAmazonDeals(input: SearchInput): Promise<SearchResult> {
  if (isAdminSurface && (!process.env.AMAZON_CREDENTIAL_ID || !process.env.AMAZON_SECRET || !process.env.AMAZON_PARTNER_TAG)) {
    const proxy = new URL(requireEnv("AMAZON_GET_ITEMS_PROXY_URL"));
    if (proxy.protocol !== "https:" || proxy.pathname !== "/api/amazon/get-items") throw new AmazonSearchError(503);
    proxy.pathname = "/api/amazon/search-deals";
    proxy.search = "";
    proxy.hash = "";
    const response = await fetch(proxy.toString(), {
      method: "POST", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${requireEnv("AUTOMATION_SECRET")}` },
      body: JSON.stringify(input), signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new AmazonSearchError(response.status);
    return await response.json() as SearchResult;
  }

  const token = await getAmazonAccessToken();
  const response = await fetch("https://creatorsapi.amazon/catalog/v1/searchItems", {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "x-marketplace": "www.amazon.com" },
    body: JSON.stringify({
      marketplace: "www.amazon.com", partnerTag: requireEnv("AMAZON_PARTNER_TAG"),
      searchIndex: input.category, itemCount: 10, itemPage: input.page, condition: "New",
      ...(input.brand ? { brand: input.brand } : {}),
      ...(input.keywords ? { keywords: input.keywords } : {}),
      ...(input.minDiscount > 0 ? { minSavingPercent: input.minDiscount } : {}),
      resources: ["images.primary.medium", "itemInfo.title", "itemInfo.byLineInfo",
        "offersV2.listings.price", "offersV2.listings.availability", "offersV2.listings.type",
        "offersV2.listings.dealDetails", "offersV2.listings.isBuyBoxWinner"],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new AmazonSearchError(response.status);
  const data = await response.json();
  const items: SearchApiItem[] = Array.isArray(data?.searchResult?.items) ? data.searchResult.items : [];
  const now = Date.now();
  const total = data?.searchResult?.totalResultCount;
  return {
    deals: normalizeSearchItems(items, input, now),
    rawCount: items.length, page: input.page,
    hasMore: input.page < 10 && items.length === 10 && (typeof total !== "number" || total > input.page * 10),
    checkedAt: new Date(now).toISOString(),
  };
}
