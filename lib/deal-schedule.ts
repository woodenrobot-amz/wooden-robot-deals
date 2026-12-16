export const SCHEDULE_START_HOUR = 7;
export const SCHEDULE_END_HOUR = 19;
export const SCHEDULE_HOURS = Array.from(
  { length: SCHEDULE_END_HOUR - SCHEDULE_START_HOUR + 1 },
  (_, index) => SCHEDULE_START_HOUR + index,
);

export const RECURRING_DAILY_SLOTS = {
  woodworkingLightningDeal: {
    groupSlug: "woodworking",
    hour: 15,
    label: "Lightning deal",
    postBody: "",
    commentText: "Here's the list!\n#ad https://amzlink.to/az0PcMReHRer7",
  },
} as const;

export type PostingGroup = {
  id: string;
  name: string;
  slug: string;
  accent: "amber" | "blue" | "emerald" | "violet" | "rose";
  sort_order: number;
  schedule_type: "hourly" | "sequential";
  tracks_post_events: boolean;
  numbered_queue?: boolean;
  schedule_date?: string;
};

export type ScheduleStatus = "planned" | "posted";

export type ScheduleComment = {
  id?: string;
  position: number;
  comment_text: string;
  asin: string | null;
};

export type ScheduleItem = {
  id: string;
  posting_group_id: string;
  schedule_date: string;
  schedule_hour: number | null;
  schedule_position: number;
  post_body: string;
  comment_text: string;
  asin: string | null;
  status: ScheduleStatus;
  posted_at: string | null;
  updated_at: string;
  deal_schedule_comments?: ScheduleComment[];
};

export type ScheduleDay = {
  groups: PostingGroup[];
  items: ScheduleItem[];
};

export function isScheduleDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function dateInEasternTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatScheduleHour(hour: number) {
  if (hour === 12) return "12 PM";
  return hour > 12 ? `${hour - 12} PM` : `${hour} AM`;
}

// Keep persisted slot keys stable so preplanned deals and historical schedules survive.
export const NUMBERED_QUEUES_START_DATE = "2026-11-14";

export function groupsForScheduleDate(groups: PostingGroup[], date: string): PostingGroup[] {
  return groups.map((group) => ({
    ...group,
    schedule_date: date,
    numbered_queue: date >= NUMBERED_QUEUES_START_DATE && group.schedule_type === "hourly",
  }));
}

export function scheduleSlotLabel(group: PostingGroup, position: number) {
  if (group.numbered_queue) return `Deal #${position - SCHEDULE_START_HOUR + 1}`;
  return group.schedule_type === "hourly" ? formatScheduleHour(position) : `Deal #${position}`;
}

type RecurringDailySlot = {
  label: string;
  postBody: string;
  commentText: string;
  commentTexts?: readonly string[];
};

const ROUNDUP_COMMENTS = [
  "Home Depot - https://mavely.app.link/7bAdD2w887b",
  "Amazon List - https://link.amazon/B07GYEJne",
  "Lowes' Daily Deals - https://shoplowes.me/45yEA4t",
  "Walmart Flash Deals - https://walmrt.us/4A2wKwM",
] as const;

export function recurringDailySlot(groupSlug: string, hour: number, numberedQueue = false, scheduleDate = ""): RecurringDailySlot | null {
  if (numberedQueue && groupSlug === "woodworking" && hour === SCHEDULE_START_HOUR + 7 && scheduleDate >= "2026-12-02") {
    let commentTexts: string[] = [...ROUNDUP_COMMENTS];
    if (scheduleDate >= "2026-12-17") {
      commentTexts = [
        "Amazon Curated List\n#ad https://link.amazon/B06kX5uun",
        "Lowes\n#ad #lowespartner\nhttps://shoplowes.me/45yEA4t",
        "Home Depot\n#ad https://mavely.app.link/7bAdD2w887b",
      ];
    } else {
      if (scheduleDate >= "2026-12-03") {
        commentTexts[3] = "Walmart Flash Deals - https://walmrt.us/4kPLdIj";
      }
      if (scheduleDate >= "2026-12-09") {
        commentTexts[1] = "Amazon List - https://link.amazon/B06kX5uun";
      }
    }
    return {
      label: "Daily deal roundup",
      postBody: "Here is your Daily Deal Roundup! Most of these deals last for 24hrs or less. More in the comments!",
      commentText: commentTexts[0],
      commentTexts,
    };
  }
  if (numberedQueue) {
    return groupSlug === "woodworking" && hour === SCHEDULE_START_HOUR + 7
      ? {
          label: "Daily deal roundup",
          postBody: "",
          commentText: scheduleDate >= "2026-11-30"
            ? "Your Daily Deal Roundup!\nHome Depot - https://mavely.app.link/7bAdD2w887b\nAmazon List - https://link.amazon/B07GYEJne\nLowes' Daily Deals - https://shoplowes.me/45yEA4t\nWalmart Flash Deals - https://walmrt.us/4A2wKwM"
            : "Your Daily Deal Roundup!\nAmazon List - https://amzlink.to/az0PcMReHRer7\nLowes' Daily Deals - https://shoplowes.me/45yEA4t",
        }
      : null;
  }
  const slot = RECURRING_DAILY_SLOTS.woodworkingLightningDeal;
  return groupSlug === slot.groupSlug && hour === slot.hour ? slot : null;
}
