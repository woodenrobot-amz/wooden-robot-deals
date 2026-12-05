import { reminderNotification, type ReminderGroup } from "@/lib/posting-reminder";
import { timingSafeEqual } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { isPushEndpoint, pushConfig } from "@/lib/posting-push";
import { createAdminClient } from "@/lib/supabase/admin";

type ClaimedReminder = {
  followup?: boolean;
  endpoint: string;
  p256dh: string;
  auth: string;
  woodworking_at: string | null;
  dads_at: string | null;
  groups: ReminderGroup[];
  sound_enabled: boolean;
  vibration_enabled: boolean;
  expires_at: string;
};

export async function POST(request: Request) {
  const secret = process.env.POSTING_REMINDER_AUTOMATION_SECRET ?? process.env.AUTOMATION_SECRET;
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  if (!secret || expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const vapidDetails = pushConfig();
  if (!vapidDetails) return Response.json({ error: "Push reminders are unavailable." }, { status: 503 });

  const admin = createAdminClient();
  const claims = await Promise.all([
    admin.rpc("claim_category_posting_reminders"),
    admin.rpc("claim_missed_post_followups"),
  ]);
  // Deliver successful claims even if the other stream fails, so a partial outage
  // does not strand already-claimed scheduled alerts.
  const reminders = claims.flatMap(({ data, error }, index) => error ? [] :
    (data as ClaimedReminder[] ?? []).map((reminder) => ({ ...reminder, followup: index === 1 })));
  const results = await Promise.all(reminders.map(async (reminder) => {
    const { endpoint, expires_at: expiresAt } = reminder;
    const ttl = Math.floor((Date.parse(expiresAt) - Date.now()) / 1000);
    if (ttl < 0 || !isPushEndpoint(endpoint)) return false;

    try {
      const message = generateRequestDetails(
        { endpoint, keys: { p256dh: reminder.p256dh, auth: reminder.auth } },
        JSON.stringify({ expiresAt, ...reminderNotification(reminder.groups, reminder.followup),
          soundEnabled: reminder.sound_enabled, vibrationEnabled: reminder.vibration_enabled }),
        { vapidDetails, TTL: ttl, urgency: "high", topic: "posting-desk" },
      );
      const response = await fetch(endpoint, {
        method: "POST",
        headers: message.headers as Record<string, string>,
        body: message.body ? new Uint8Array(message.body) : null,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });

      if (response.ok) return true;
      if ([404, 410].includes(response.status)) {
        await admin.from("posting_push_subscriptions").delete()
          .eq("endpoint", endpoint);
        return false;
      }
      console.warn("Posting reminder rejected", response.status);
    } catch {
      console.warn("Posting reminder could not be sent");
    }

    // Release only the occurrences owned by this attempt; do not erase a newer claim.
    for (const [column, claimedAt] of [
      [reminder.followup ? "notified_woodworking_followup_at" : "notified_woodworking_at", reminder.woodworking_at],
      [reminder.followup ? "notified_dads_followup_at" : "notified_dads_at", reminder.dads_at],
    ] as const) {
      if (claimedAt) await admin.from("posting_push_subscriptions").update({ [column]: null })
        .eq("endpoint", endpoint).eq(column, claimedAt);
    }
    return false;
  }));

  const failed = claims.some(({ error }) => error);
  return Response.json({ sent: results.filter(Boolean).length,
    ...(failed ? { error: "Could not claim all reminder streams." } : {}),
  }, { status: failed ? 500 : 200 });
}
