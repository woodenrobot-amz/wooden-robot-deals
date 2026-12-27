"use client";

import { useEffect, useState, type FormEvent } from "react";
import { SEARCH_CATEGORIES, type SearchInput, type SearchResult } from "@/lib/amazon-deal-search";

const presets = ["DEWALT", "Milwaukee", "Makita", "Bosch", "RYOBI"];
const control = "min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-base text-white focus:border-amber-400 focus:outline-none";
const secondary = "min-h-11 rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-zinc-700 disabled:opacity-40";
const initial: SearchInput = { mode: "brand", brand: "DEWALT", keywords: "", category: "ToolsAndHomeImprovement", minDiscount: 25, minHours: 4, page: 1 };

function timeLeft(end: string, now: number) {
  const minutes = Math.floor((Date.parse(end) - now) / 60000);
  if (minutes <= 0) return "Ended";
  return minutes < 60 ? `${minutes}m left` : `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
}

export function DealsFinder() {
  const [input, setInput] = useState<SearchInput>(initial);
  const [submitted, setSubmitted] = useState<SearchInput | null>(null);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [now, setNow] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  function update(patch: Partial<SearchInput>) { setInput(current => ({ ...current, ...patch })); }
  function selectMode(mode: SearchInput["mode"]) {
    setInput(current => mode === current.mode ? current : {
      ...current, mode, brand: mode === "brand" ? "DEWALT" : "",
      keywords: mode === "lightning" ? "cordless drill" : "",
      minDiscount: mode === "lightning" ? 0 : 25,
    });
  }
  async function search(query: SearchInput) {
    if (loading) return;
    setLoading(true);
    setError("");
    setResult(null);
    setCopied("");
    setSubmitted(query);
    try {
      const response = await fetch("/api/amazon/search-deals", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(query),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Search failed.");
      setResult(data as SearchResult);
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setLoading(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search({ ...input, brand: input.brand.trim(), keywords: input.keywords.trim(), page: 1 });
  }
  async function copyAsin(asin: string) {
    try { await navigator.clipboard.writeText(asin); setCopied(asin); }
    catch { setError("Clipboard unavailable. Select the ASIN to copy it manually."); }
  }

  const stale = result && now - Date.parse(result.checkedAt) >= 30 * 60000;
  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 sm:p-6">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-950 p-1" aria-label="Search mode">
          {(["brand", "lightning"] as const).map(mode => (
            <button type="button" key={mode} disabled={loading} onClick={() => selectMode(mode)} aria-pressed={input.mode === mode}
              className={`min-h-11 rounded-lg px-3 text-sm font-bold ${input.mode === mode ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-white"}`}>
              {mode === "brand" ? "Brand deals" : "Lightning Deals"}
            </button>
          ))}
        </div>
        <fieldset disabled={loading} className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="finder-brand" className="text-sm font-semibold text-zinc-300">Brand{input.mode === "lightning" ? " (optional)" : ""}</label>
            <input id="finder-brand" className={control} value={input.brand} maxLength={80} required={input.mode === "brand"} placeholder="e.g. DEWALT"
              onChange={event => update({ brand: event.target.value })}/>
            {input.mode === "brand" && <div className="flex flex-wrap gap-2">{presets.map(brand => <button type="button" key={brand} onClick={() => update({ brand })} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${input.brand === brand ? "border-amber-500/60 bg-amber-400/10 text-amber-300" : "border-zinc-700 text-zinc-400"}`}>{brand}</button>)}</div>}
          </div>
          <div className="space-y-2">
            <label htmlFor="finder-keywords" className="text-sm font-semibold text-zinc-300">Keywords{input.mode === "brand" ? " (optional)" : ""}</label>
            <input id="finder-keywords" className={control} value={input.keywords} maxLength={100} required={input.mode === "lightning" && !input.brand.trim()}
              placeholder="e.g. cordless drill" onChange={event => update({ keywords: event.target.value })}/>
          </div>
          <div className="space-y-2">
            <label htmlFor="finder-category" className="text-sm font-semibold text-zinc-300">Category</label>
            <select id="finder-category" className={control} value={input.category} onChange={event => update({ category: event.target.value })}>
              {SEARCH_CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="finder-discount" className="text-sm font-semibold text-zinc-300">Minimum advertised discount</label>
            <select id="finder-discount" className={control} value={input.minDiscount} onChange={event => update({ minDiscount: Number(event.target.value) })}>
              {[0, 10, 20, 25, 30, 40, 50, 60, 75].map(n => <option value={n} key={n}>{n ? `${n}%+` : "Any"}</option>)}
            </select>
          </div>
          {input.mode === "lightning" && (
            <div className="space-y-2">
              <label htmlFor="finder-hours" className="text-sm font-semibold text-zinc-300">Time remaining</label>
              <select id="finder-hours" className={control} value={input.minHours} onChange={event => update({ minHours: Number(event.target.value) })}>
                {[0, 1, 2, 4, 6].map(n => <option value={n} key={n}>{n ? `${n} hour${n === 1 ? "" : "s"}+` : "Any active deal"}</option>)}
              </select>
            </div>
          )}
        </fieldset>
        {input.mode === "lightning" && <p className="mt-3 text-xs leading-5 text-zinc-400">Amazon does not provide an all-Lightning-Deals feed. Only offers explicitly marked as Lightning Deals in the search results are shown. Unknown end times are excluded when a minimum is selected.</p>}
        <button type="submit" disabled={loading} className="mt-5 min-h-12 w-full rounded-xl bg-amber-400 px-5 text-sm font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-50 sm:w-auto">
          {loading ? "Searching Amazon…" : "Find deals"}
        </button>
      </form>

      {error && <div role="alert" className="rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-200">{error}</div>}
      {loading && <p role="status" className="text-sm text-zinc-400">Checking current Amazon offers.</p>}
      {result && submitted && (
        <section aria-live="polite" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{submitted.brand || submitted.keywords} {submitted.mode === "lightning" ? "Lightning Deals" : "deals"}</h2>
              <p className="mt-1 text-xs text-zinc-400">Page {result.page} · {result.deals.length} matching products from {result.rawCount} returned · Checked {new Date(result.checkedAt).toLocaleString("en-US", { timeZone: "America/New_York", timeZoneName: "short" })}</p>
            </div>
            <button type="button" className={secondary} onClick={() => void search(submitted)}>Refresh</button>
          </div>
          {stale ? <p className="rounded-xl border border-zinc-800 p-4 text-sm text-zinc-400">Results are stale. Refresh to see live prices.</p> :
            result.deals.length === 0 ? <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 text-sm text-zinc-400">No matching offers on this page. Try another page, keyword, category, or lower discount.</p> :
            <div className="grid gap-3 sm:grid-cols-2">{result.deals.map(deal => {
              const expired = Boolean(deal.endTime && Date.parse(deal.endTime) <= now);
              return (
                <article key={deal.asin} className="flex gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-3 sm:p-4">
                  <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-lg bg-white sm:h-28 sm:w-28">
                    {deal.imageUrl ? (
                      // Amazon image URLs must be displayed directly, never stored or proxied.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={deal.imageUrl} alt={deal.title} className="h-full w-full object-contain" loading="lazy" referrerPolicy="no-referrer" />
                    ) : <span className="text-xs text-zinc-600">No image</span>}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap gap-1 text-xs font-semibold">
                      {deal.isLightning && <span className="rounded bg-amber-400/15 px-2 py-1 text-amber-300">Lightning</span>}
                      {deal.discount !== null && <span className="rounded bg-emerald-400/10 px-2 py-1 text-emerald-300">{deal.discount}% off</span>}
                      {deal.accessType?.startsWith("PRIME") && <span className="rounded bg-sky-400/10 px-2 py-1 text-sky-300">{deal.accessType.replaceAll("_", " ")}</span>}
                    </div>
                    <h3 className="mt-2 text-sm font-semibold leading-5 text-zinc-100">{deal.title}</h3>
                    {expired ? <p className="mt-2 text-sm font-bold text-zinc-400">Deal ended</p> : (
                      <div className="mt-2 flex flex-wrap items-baseline gap-2"><strong className="text-xl text-white">{deal.price}</strong>{deal.basisPrice && <span className="text-xs text-zinc-400 line-through">{deal.basisPrice}</span>}</div>
                    )}
                    {deal.endTime && <p className="mt-1 text-xs text-amber-300">{timeLeft(deal.endTime, now)} · Ends {new Date(deal.endTime).toLocaleString("en-US", { timeZone: "America/New_York", timeZoneName: "short" })}</p>}
                    {deal.isLightning && !deal.endTime && <p className="mt-1 text-xs text-zinc-400">End time not supplied</p>}
                    <p className="mt-2 select-all text-xs text-zinc-500">{deal.asin}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <a href={deal.affiliateUrl} target="_blank" rel="noreferrer sponsored" className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-zinc-950">View on Amazon</a>
                      <button type="button" onClick={() => void copyAsin(deal.asin)} className="rounded-lg border border-zinc-700 px-3 py-2 text-xs font-bold text-zinc-300">{copied === deal.asin ? "Copied" : "Copy ASIN"}</button>
                    </div>
                  </div>
                </article>
              );
            })}</div>}
          <div className="flex justify-between gap-2">
            <button type="button" className={secondary} disabled={loading || result.page <= 1} onClick={() => void search({ ...submitted, page: result.page - 1 })}>Previous page</button>
            <button type="button" className={secondary} disabled={loading || !result.hasMore} onClick={() => void search({ ...submitted, page: result.page + 1 })}>Next page</button>
          </div>
          <p className="text-xs leading-5 text-zinc-500">Amazon displayed savings are not historical price comparisons. Prices and availability are subject to change; the price and availability shown on Amazon at the time of purchase apply. As an Amazon Associate, Wooden Robot earns from qualifying purchases. Certain content that appears on this site comes from Amazon and is provided “as is” and subject to change or removal at any time.</p>
        </section>
      )}
    </div>
  );
}
