import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminSurface } from "@/lib/app-surface";
import { AmazonSearchError, searchAmazonDeals } from "@/lib/amazon-creators";
import { parseSearchInput } from "@/lib/amazon-deal-search";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store, max-age=0" };
const recent = new Map<string, number>();

function response(body: object, status = 200) {
  return NextResponse.json(body, { status, headers });
}
function validProxy(request: Request) {
  const secret = process.env.AUTOMATION_SECRET;
  const authorization = request.headers.get("authorization");
  if (isAdminSurface || !secret || !authorization?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return expected.length === provided.length && timingSafeEqual(provided, expected);
}

export async function POST(request: Request) {
  let actor = "trusted-proxy";
  if (!validProxy(request)) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return response({ error: "Sign in to use the Deals Finder." }, 401);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return response({ error: "Invalid origin." }, 403);
    actor = user.id;
  }
  const input = parseSearchInput(await request.json().catch(() => null));
  if (!input) return response({ error: "Check the search filters and try again." }, 400);

  // Small per-instance throttle; authentication and one page per click also cap usage.
  const now = Date.now();
  for (const [key, time] of recent) if (now - time > 60000) recent.delete(key);
  if (now - (recent.get(actor) ?? 0) < 1500) return response({ error: "Please wait a moment before searching again." }, 429);
  recent.set(actor, now);
  try {
    return response(await searchAmazonDeals(input));
  } catch (error) {
    if (error instanceof AmazonSearchError && error.status === 429) return response({ error: "Amazon is rate limiting requests. Try again shortly." }, 429);
    // Do not print upstream response bodies or credential details.
    console.warn("Amazon Deals Finder request failed", error instanceof AmazonSearchError ? error.status : "upstream");
    return response({ error: "Amazon search is temporarily unavailable. Try again shortly." }, 502);
  }
}
