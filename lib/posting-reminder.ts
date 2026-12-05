export const REMINDER_TIME_ZONE = "America/New_York";
export const DEFAULT_REMINDER_TIMES = [
  "07:30", "08:30", "09:30", "10:30", "11:30", "12:45", "14:15",
  "15:45", "17:15", "19:20", "20:00", "20:40", "21:30",
];

export function normalizeReminderTimes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 48 ||
      value.some((time) => typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  return [...new Set(value as string[])].sort();
}

export function nextReminderLabel(times: string[], now: number) {
  if (!times.length) return "No reminders scheduled";
  const current = new Intl.DateTimeFormat("en-GB", {
    timeZone: REMINDER_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  const next = times.find((time) => time > current);
  const [hour, minute] = (next ?? times[0]).split(":").map(Number);
  return `Next reminder ${next ? "today" : "tomorrow"} at ${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"} ET`;
}

export const DEFAULT_DAD_REMINDER_TIMES = [
  "08:30", "10:30", "11:30", "12:45", "14:15", "15:45", "17:15", "19:20", "20:40",
];
export type ReminderPreferences = {
  times: string[];
  dadTimes: string[];
  soundEnabled: boolean;
  vibrationEnabled: boolean;
};
export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  times: DEFAULT_REMINDER_TIMES, dadTimes: DEFAULT_DAD_REMINDER_TIMES,
  soundEnabled: true, vibrationEnabled: true,
};
export function normalizeReminderPreferences(value: unknown): ReminderPreferences | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const times = normalizeReminderTimes(input.times);
  const dadTimes = normalizeReminderTimes(input.dadTimes);
  if (!times || times.length !== 13 || !dadTimes || dadTimes.length < 8 || dadTimes.length > 10 ||
      typeof input.soundEnabled !== "boolean" || typeof input.vibrationEnabled !== "boolean") return null;
  return { times, dadTimes, soundEnabled: input.soundEnabled, vibrationEnabled: input.vibrationEnabled };
}
export type ReminderGroup = { slug: string; name: string; posted: number; total: number; dealNumber?: number; scheduleDate?: string };
export function reminderNotification(groups: ReminderGroup[], followup = false) {
  const url = (slug: string) => `/admin/deal-schedule?group=${encodeURIComponent(slug)}`;
  return {
    title: `${[...new Set(groups.map((group) => group.name))].join(" + ")}: ${followup ? "posting follow-up" : "time to post"}`,
    body: groups.map((group) => followup
      ? `${group.name} Deal #${group.dealNumber} is not marked Posted · ${group.posted} of ${group.total} posted`
      : `${group.name}: ${group.posted} of ${group.total} posted today`).join(" · "),
    url: url(groups[0]?.slug ?? "woodworking") + (followup && groups[0]?.scheduleDate ? `&date=${groups[0].scheduleDate}` : ""),
    actions: groups.length > 1 ? [...new Map(groups.map((group) => [group.slug, { action: group.slug, title: group.name }])).values()] : [],
  };
}
