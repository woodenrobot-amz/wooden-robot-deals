import { generateRequestDetails } from "web-push";
import { isPushEndpoint, pushConfig } from "@/lib/posting-push";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same cross-project owner mapping used by the HQ posting relay.
const HQ_AUTH = "https://xyafiajhxyfpopwwfybq.supabase.co/auth/v1/user";
const HQ_OWNER = "6ccdcfd4-a85e-44c8-a97a-a2bd9f876905";
const DEAL_OWNER = "4f6c44fc-7f80-4ee4-8dd0-ed9e26f36cc4";
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

async function authorized(request: Request) {
  const authorization = request.headers.get("authorization");
  const apikey = request.headers.get("x-hq-publishable-key");
  if (!authorization?.match(/^Bearer [A-Za-z0-9._-]+$/) || !apikey || !(apikey.startsWith("sb_publishable_") || apikey.startsWith("eyJ"))) return false;
  try {
    const response = await fetch(HQ_AUTH, { headers: { authorization, apikey }, redirect: "error", signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!response.ok) return false;
    const user = await response.json();
    return user.id === HQ_OWNER && !!user.email_confirmed_at && user.is_anonymous !== true;
  } catch { return false; }
}

type Admin = ReturnType<typeof createAdminClient>;
async function state(admin: Admin, endpoint?: string) {
  const [settings, devices] = await Promise.all([
    admin.from("posting_reminder_settings").select("legacy_push_paused").eq("user_id", DEAL_OWNER).maybeSingle(),
    admin.from("posting_push_subscriptions").select("endpoint,app_source").eq("user_id", DEAL_OWNER),
  ]);
  if (settings.error || devices.error) throw new Error("Push settings unavailable");
  const rows = devices.data || [];
  return { publicKey: pushConfig()?.publicKey ?? null, legacyPaused: settings.data?.legacy_push_paused === true,
    hqDevices: rows.filter(row => row.app_source === "hq").length,
    legacyDevices: rows.filter(row => row.app_source === "legacy").length,
    enabled: !!endpoint && rows.some(row => row.endpoint === endpoint && row.app_source === "hq") };
}

function subscription(input: Record<string, unknown>) {
  const { endpoint, keys, timeZone } = input;
  const k = keys as Record<string, unknown> | undefined;
  if (!isPushEndpoint(endpoint) || typeof k?.p256dh !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(k.p256dh) ||
     typeof k?.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(k.auth) ||
     typeof timeZone !== "string" || !/^[A-Za-z0-9_+/-]{1,80}$/.test(timeZone)) return null;
  try {
    return { endpoint, keys: { p256dh: k.p256dh, auth: k.auth },
      timeZone: new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone };
  } catch { return null; }
}

export async function GET(request: Request) {
  if (!await authorized(request)) return json({ error: "Unauthorized" }, 401);
  try { return json(await state(createAdminClient())); }
  catch { return json({ error: "Push settings unavailable." }, 503); }
}

export async function POST(request: Request) {
  if (!await authorized(request)) return json({ error: "Unauthorized" }, 401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "JSON required" }, 415);
  const raw = await request.text();
  if (raw.length > 8192) return json({ error: "Request too large" }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); }
  catch { return json({ error: "Invalid request" }, 400); }
  const action = body.action;
  const endpoint = isPushEndpoint(body.endpoint) ? body.endpoint : undefined;
  try {
    const admin = createAdminClient();
    if (action === "status") return json(await state(admin, endpoint));
    if (action === "restoreLegacy" || action === "pauseLegacy") {
      if (action === "pauseLegacy" && (!endpoint || !(await state(admin, endpoint)).enabled)) return json({ error: "Enable HQ scheduled alerts on this device first." }, 409);
      const { error } = await admin.from("posting_reminder_settings").upsert({ user_id: DEAL_OWNER, legacy_push_paused: action === "pauseLegacy" }, { onConflict: "user_id" });
      if (error) throw error;
      return json(await state(admin, endpoint));
    }
    if (action === "disable") {
      if (!endpoint) return json({ error: "Invalid subscription" }, 400);
      const { error } = await admin.from("posting_push_subscriptions").delete().eq("user_id", DEAL_OWNER).eq("app_source","hq").eq("endpoint", endpoint);
      if (error) throw error;
      return json(await state(admin, endpoint));
    }
    if (action !== "enable" && action !== "test") return json({ error: "Unsupported action" }, 400);
    const sub = subscription(body);
    if (!sub) return json({ error: "Invalid browser subscription." }, 400);
    const vapidDetails = pushConfig();
    if (!vapidDetails) return json({ error: "Push credentials unavailable." }, 503);
    if (action === "test") {
      // A real encrypted remote web-push, not a local browser notification.
      const message = generateRequestDetails({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify({
        title: "Wooden Robots HQ · Test", body: "HQ push is working. Open Posting Desk to continue the migration.",
        url: "/app/posting/", expiresAt: new Date(Date.now() + 120000).toISOString(), test: true,
      }), { vapidDetails, TTL: 120, urgency: "high" });
      const response = await fetch(sub.endpoint, { method: "POST", headers: message.headers as Record<string,string>,
        body: message.body ? new Uint8Array(message.body) : null, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) return json({ error: "Push service rejected the test. Try resetting this device's subscription." }, 502);
      return json({ accepted: true });
    }
    // Never transfer ownership or turn a legacy endpoint into an HQ endpoint on conflict.
    const inserted = await admin.from("posting_push_subscriptions").upsert({
      endpoint:sub.endpoint,user_id:DEAL_OWNER,p256dh:sub.keys.p256dh,auth:sub.keys.auth,time_zone:sub.timeZone,app_source:"hq",
    }, { onConflict: "endpoint", ignoreDuplicates: true });
    if (inserted.error) throw inserted.error;
    const updated = await admin.from("posting_push_subscriptions").update({
      p256dh:sub.keys.p256dh,auth:sub.keys.auth,time_zone:sub.timeZone,
    }).eq("endpoint",sub.endpoint).eq("user_id",DEAL_OWNER).eq("app_source","hq").select("endpoint").maybeSingle();
    if (updated.error || !updated.data) return json({ error: "Could not register this HQ device." }, 409);
    return json(await state(admin, sub.endpoint));
  } catch { return json({ error: "Push operation failed. Existing posting reminders were not changed unless the switch succeeded." }, 503); }
}
