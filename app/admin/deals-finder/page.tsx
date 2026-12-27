import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DealsFinder } from "./deals-finder";

export const dynamic = "force-dynamic";

export default async function DealsFinderPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/deals-finder");
  return (
    <main className="min-h-screen bg-zinc-950 px-4 pb-24 pt-6 text-white sm:pt-10">
      <div className="mx-auto max-w-5xl">
        <nav className="mb-5 flex flex-wrap gap-4 text-sm font-semibold text-zinc-400">
          <Link href="/admin/deal-schedule" className="hover:text-amber-300">← Posting Desk</Link>
          <Link href="/admin" className="hover:text-amber-300">Admin</Link>
        </nav>
        <header className="mb-6">
          <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Amazon Deals Finder</h1>
          <p className="mt-2 max-w-xl text-sm text-zinc-400">Find current Amazon offers by brand or look for Lightning Deals in a keyword search.</p>
        </header>
        <DealsFinder />
      </div>
    </main>
  );
}
