import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { dateInEasternTime, groupsForScheduleDate, type PostingGroup, type ScheduleItem } from "@/lib/deal-schedule";
import { DealScheduleBoard } from "./deal-schedule-board";

export const dynamic = "force-dynamic";

export default async function DealSchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; group?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login?next=/admin/deal-schedule");

  const params = await searchParams;
  const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(params.date || "")
    ? params.date!
    : dateInEasternTime();

  const [{ data: groups, error: groupsError }, { data: items, error: itemsError }] = await Promise.all([
    supabase
      .from("deal_posting_groups")
      .select("id, slug, name, schedule_type, accent, sort_order, is_active, tracks_post_events")
      .eq("is_active", true)
      .neq("slug", "woodworking-page")
      .order("sort_order").order("name"),
    supabase
      .from("deal_schedule_items")
      .select("*, deal_schedule_comments(*)")
      .eq("schedule_date", selectedDate)
      .order("schedule_position", { ascending: true }),
  ]);

  if (groupsError || itemsError) {
    return (
      <main className="min-h-screen w-full bg-[#090b10] px-4 py-8 text-zinc-100 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="rounded-2xl border border-red-900/50 bg-red-950/30 p-5 text-sm text-red-200">
            Could not load Posting Desk. {groupsError?.message || itemsError?.message}
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen w-full bg-[#090b10] px-3 pb-24 pt-4 text-zinc-100 sm:px-6 sm:pt-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-3 flex justify-end">
          <Link href="/admin/deals-finder" className="rounded-lg border border-amber-500/40 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300 hover:bg-amber-400/20">Amazon Deals Finder →</Link>
        </div>
        <DealScheduleBoard
          initialDate={selectedDate}
          initialGroupSlug={params.group}
          initialGroups={groupsForScheduleDate((groups || []) as PostingGroup[], selectedDate)}
          initialItems={(items || []) as ScheduleItem[]}
        />
      </div>
    </main>
  );
}
