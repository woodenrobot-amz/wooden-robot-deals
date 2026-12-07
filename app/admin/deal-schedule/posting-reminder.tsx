"use client";

import { useEffect, useState } from "react";
import { DEFAULT_REMINDER_PREFERENCES, normalizeReminderPreferences, nextReminderLabel, lastScheduledPostLabel, type ReminderPreferences } from "@/lib/posting-reminder";

const endpoint = "/api/admin/posting-reminders";

async function saveSubscription(subscription: PushSubscription) {
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...subscription.toJSON(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  if (!response.ok) throw new Error("Could not register this device for reminders.");
}

export function PostingReminder({ revision, showSettings }: { revision: number; showSettings: boolean }) {
  const [now, setNow] = useState(0);
  const [preferences, setPreferences] = useState<ReminderPreferences>(DEFAULT_REMINDER_PREFERENCES);
  const [draft, setDraft] = useState<ReminderPreferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      setNow(Date.now());
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Could not load the reminder schedule.");
        const result = await response.json();
        if (controller.signal.aborted) return;
        setPreferences(result);
        setLoaded(true);
        setPublicKey(result.publicKey);
      } catch {
        if (!controller.signal.aborted) setMessage("Could not load the reminder schedule. Retrying…");
      }
    }
    void refresh();
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(clock);
      window.clearInterval(poll);
      window.removeEventListener("focus", refresh);
    };
  }, [revision]);

  useEffect(() => {
    if (!publicKey || !("serviceWorker" in navigator) || !("PushManager" in window) ||
        !("Notification" in window)) return;
    let cancelled = false;
    void navigator.serviceWorker.ready.then(async (registration) => {
      if (cancelled) return;
      setSupported(true);
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription || cancelled || Notification.permission !== "granted") return;
      await saveSubscription(subscription);
      if (!cancelled) setEnabled(true);
    }).catch(() => {
      if (!cancelled) setMessage("Could not sync push settings on this device.");
    });
    return () => { cancelled = true; };
  }, [publicKey]);

  async function toggleReminders() {
    if (!publicKey) return;
    setBusy(true);
    setMessage("");
    try {
      if (!enabled && await Notification.requestPermission() !== "granted") {
        throw new Error("Allow notifications in your browser settings to enable reminders.");
      }

      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (enabled) {
        if (existing) {
          const response = await fetch(endpoint, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: existing.endpoint }),
          });
          if (!response.ok) throw new Error("Could not disable reminders.");
          await existing.unsubscribe();
        }
        setEnabled(false);
      } else {
        const subscription = existing || await registration.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: publicKey,
        });
        await saveSubscription(subscription);
        setEnabled(true);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update push settings.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSchedule() {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft ?? preferences),
      });
      if (!response.ok) throw new Error("Could not save the reminder schedule.");
      const result = await response.json();
      setPreferences(result);
      setDraft(null);
      setMessage("Daily schedules saved for all your devices.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save schedule.");
    } finally { setSaving(false); }
  }

  const editing = draft ?? preferences;
  const valid = normalizeReminderPreferences(editing);
  function changeTimes(key: "times" | "dadTimes", times: string[]) {
    setDraft({ ...editing, [key]: times });
  }
  async function testNotification() {
    setMessage("");
    try {
      if (await Notification.requestPermission() !== "granted") throw new Error("Allow notifications first.");
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification("Posting Desk · test", {
        body: "Test reminder. Sound and vibration follow your phone settings.",
        icon: "/icons/admin-icon-192.png", tag: "posting-desk-reminder", renotify: true,
        silent: !editing.soundEnabled,
        ...(editing.soundEnabled && editing.vibrationEnabled ? { vibrate: [200, 100, 200] } : {}),
        data: { url: "/admin/deal-schedule?group=woodworking" },
      } as NotificationOptions);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not show test notification.");
    }
  }

  if (!showSettings) {
    return (
      <div className="mt-3 space-y-1 px-1 text-sm text-zinc-400">
        <p>Woodworking · {loaded && now ? `${lastScheduledPostLabel(preferences.times, now)} · ${nextReminderLabel(preferences.times, now)}` : "Loading…"}</p>
        <p>Dads · {loaded && now ? `${lastScheduledPostLabel(preferences.dadTimes, now)} · ${nextReminderLabel(preferences.dadTimes, now)}` : "Loading…"}</p>
      </div>
    );
  }

  return (
    <section className="mt-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4 text-sm text-zinc-400">
      <h2 className="text-base font-bold text-white">Push reminders</h2>
      <p className="mt-1">Daily reminders at your chosen times, regardless of when you last posted. All times are Eastern (EST/EDT), including daylight saving changes.</p>
      <p className="mt-2">One follow-up arrives 10 minutes later unless the matching deal is marked Posted. Times map to Deal #1, #2, and so on within each category; posting early counts too.</p>
      <fieldset disabled={!loaded || saving} className="mt-4 space-y-5">
        <legend className="font-semibold text-zinc-200">Daily schedules · Eastern time</legend>
        {([{ key: "times", name: "Woodworking", target: "13 reminders daily" },
           { key: "dadTimes", name: "Dads", target: "8–10 reminders daily" }] as const).map(({ key, name, target }) => (
          <div key={key}>
            <h3 className="font-semibold text-white">{name} · {editing[key].length} reminders</h3>
            <p className="mt-1">{target}. Shared times produce one combined alert.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {editing[key].map((time, index) => (
                <div key={index} className="flex gap-2">
                  <input type="time" aria-label={`${name} reminder ${index + 1}`} value={time}
                    onChange={(event) => changeTimes(key, editing[key].map((item, i) => i === index ? event.target.value : item))}
                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-white [color-scheme:dark]" />
                  {key === "dadTimes" && <button type="button" disabled={editing[key].length <= 8}
                    aria-label={`Remove ${name} reminder ${index + 1}`}
                    onClick={() => changeTimes(key, editing[key].filter((_, i) => i !== index))}
                    className="min-h-11 rounded-lg bg-zinc-800 px-3 text-zinc-200 disabled:opacity-50">Remove</button>}
                </div>
              ))}
            </div>
            {key === "dadTimes" && <button type="button" disabled={editing[key].length >= 10}
              onClick={() => changeTimes(key, [...editing[key], "12:00"])}
              className="mt-2 min-h-11 rounded-lg bg-zinc-800 px-3 text-zinc-200 disabled:opacity-50">Add Dads time</button>}
          </div>
        ))}
        <label className="flex min-h-11 items-center gap-3 text-zinc-200">
          <input type="checkbox" checked={editing.soundEnabled}
            onChange={(event) => setDraft({ ...editing, soundEnabled: event.target.checked, vibrationEnabled: event.target.checked })} />
          Sound and vibration
        </label>
        <p>Applies across your devices. Your phone/browser controls the sound, volume and vibration. On Android, long-press a reminder and open notification settings to enable sound and vibration. Silent mode and Do Not Disturb still apply.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!draft || !valid} onClick={saveSchedule}
            className="min-h-11 rounded-lg bg-emerald-700 px-3 font-semibold text-white disabled:opacity-50">
            {saving ? "Saving…" : "Save schedules"}</button>
          {draft && <button type="button" onClick={() => setDraft(null)} className="min-h-11 px-3">Cancel</button>}
          {supported && <button type="button" onClick={testNotification}
            className="min-h-11 rounded-lg bg-zinc-800 px-3 text-zinc-200">Test notification on this device</button>}
        </div>
        {!valid && <p className="text-amber-300">Choose 13 unique Woodworking times and 8–10 unique Dads times.</p>}
      </fieldset>
      {supported && (
        <button type="button" disabled={busy} onClick={toggleReminders}
          className="mt-3 min-h-11 rounded-lg bg-zinc-800 px-3 font-semibold text-zinc-200 disabled:opacity-50">
          {enabled ? "Disable push on this device" : "Enable push on this device"}
        </button>
      )}
      {!publicKey && <p className="mt-2">Push setup is pending.</p>}
      {message && <p className="mt-2 text-amber-300" role="status">{message}</p>}
    </section>
  );
}
