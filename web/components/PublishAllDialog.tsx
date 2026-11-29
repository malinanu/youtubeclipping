"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { api, type Clip, type Integration, type PublishResult, type PublishState } from "@/lib/api";
import { detailsReady } from "@/components/editor/ClipDetailsTab";
import { cn, fmtTime } from "@/lib/util";

type Channel = { integrationId: string; identifier: string; name: string; picture?: string };

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">, rounded up to the next hour. */
function nextHourLocal(): string {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const fmtWhen = (d: Date) => d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });

export function PublishAllDialog({
  open,
  onClose,
  videoId,
  clips,
  states,
  onPublished,
}: {
  open: boolean;
  onClose: () => void;
  videoId: string;
  clips: Clip[];
  states: Record<string, PublishState>;
  onPublished: (r: PublishResult[]) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [pickedCh, setPickedCh] = useState<Record<string, boolean>>({});
  const [pickedClips, setPickedClips] = useState<Record<string, boolean>>({});
  const [startMode, setStartMode] = useState<"now" | "at">("now");
  const [startAt, setStartAt] = useState(nextHourLocal());
  const [spacing, setSpacing] = useState(0);
  const [draft, setDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<PublishResult[] | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Load channels and defaults each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setResults(null);
    setError("");
    setLoading(true);
    setPickedClips(Object.fromEntries(clips.map((c) => [c.id, !states[c.id]?.sent && detailsReady(c)])));
    Promise.all([api.settings(), api.integrations().catch(() => ({ configured: false, integrations: [] as Integration[] }))])
      .then(([s, ints]) => {
        setConfigured(ints.configured);
        const live: Channel[] = ints.integrations
          .filter((i) => !i.disabled)
          .map((i) => ({ integrationId: i.id, identifier: i.identifier, name: i.name, picture: i.picture }));
        setChannels(live);
        const defaults = new Set((s.publishTargets || []).map((t) => t.integrationId));
        setPickedCh(Object.fromEntries(live.map((c) => [c.integrationId, defaults.has(c.integrationId)])));
        setSpacing(s.publishSpacingMin || 0);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosenClips = clips.filter((c) => pickedClips[c.id]);
  const chosenCh = channels.filter((c) => pickedCh[c.integrationId]);
  const needRender = chosenClips.filter((c) => !c.hasOutput).length;
  const noDetails = chosenClips.filter((c) => !detailsReady(c)).length;

  const timeline = useMemo(() => {
    if (!chosenClips.length) return "";
    const first = startMode === "at" ? new Date(startAt) : null;
    const last = new Date((first ? first.getTime() : Date.now()) + (chosenClips.length - 1) * spacing * 60000);
    if (chosenClips.length === 1 || spacing === 0) return first ? `all at ${fmtWhen(first)}` : "all now";
    return `${first ? `first ${fmtWhen(first)}` : "first now"}, then every ${spacing >= 60 && spacing % 60 === 0 ? `${spacing / 60} h` : `${spacing} min`} · last ${fmtWhen(last)}`;
  }, [chosenClips.length, startMode, startAt, spacing]);

  async function publish() {
    setSending(true);
    setError("");
    try {
      const r = await api.publishAll(videoId, {
        clipIds: chosenClips.map((c) => c.id),
        targets: chosenCh.map((c) => ({ integrationId: c.integrationId, identifier: c.identifier })),
        startAt: startMode === "at" ? new Date(startAt).toISOString() : null,
        spacingMin: spacing,
        draft,
      });
      setResults(r.results);
      onPublished(r.results);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const allOn = clips.length > 0 && clips.every((c) => pickedClips[c.id]);
  const title = (id: string) => clips.find((c) => c.id === id)?.title || "Untitled clip";

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="publish-all-title"
      className="m-auto w-[min(680px,calc(100vw-32px))] rounded-xl border border-line bg-panel p-0 text-white shadow-2xl backdrop:bg-black/70"
    >
      <div className="flex max-h-[85vh] flex-col">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Send size={16} className="text-accent2" />
          <h2 id="publish-all-title" className="text-base font-semibold">
            Publish clips
          </h2>
          <button className="btn-ghost ml-auto px-2" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </header>

        {loading ? (
          <p className="flex items-center gap-2 p-6 text-sm text-muted">
            <Loader2 size={14} className="animate-spin" /> Loading channels…
          </p>
        ) : !configured ? (
          <p className="p-6 text-sm text-muted">
            Postiz isn&apos;t connected yet. Add its URL and API key in{" "}
            <a className="text-accent2 underline" href="/settings">
              Settings → Postiz
            </a>
            . The setup guide is docs/DEPLOY-POSTIZ.md.
          </p>
        ) : results ? (
          <div className="space-y-3 overflow-y-auto p-4">
            <p className="text-sm">
              Sent {results.filter((r) => r.status !== "failed").length} of {results.length} clips to Postiz.
              {results.some((r) => r.status === "waiting") && " Clips that needed rendering will post automatically when their render finishes."}
            </p>
            <ul className="space-y-1 text-sm">
              {results.map((r) => (
                <li key={r.clipId} className="flex items-center gap-2">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px]",
                      r.status === "failed"
                        ? "bg-red-500/15 text-red-300"
                        : r.status === "waiting"
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-emerald-500/15 text-emerald-300",
                    )}
                  >
                    {r.status === "failed" ? "Failed" : r.status === "waiting" ? "Rendering first" : "Queued"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{title(r.clipId)}</span>
                  <span className="shrink-0 text-xs text-muted">{r.error || (r.scheduledAt ? fmtWhen(new Date(r.scheduledAt)) : "now")}</span>
                </li>
              ))}
            </ul>
            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-5 overflow-y-auto p-4">
              <section>
                <h3 className="label">Post to</h3>
                {channels.length === 0 ? (
                  <p className="text-sm text-muted">No channels connected in Postiz yet. Add YouTube and your Facebook Page in Postiz first.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {channels.map((c) => (
                      <label
                        key={c.integrationId}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                          pickedCh[c.integrationId] ? "border-accent bg-accent/15" : "border-line bg-panel2",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={!!pickedCh[c.integrationId]}
                          onChange={(e) => setPickedCh({ ...pickedCh, [c.integrationId]: e.target.checked })}
                        />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {c.picture && <img src={c.picture} alt="" className="h-5 w-5 rounded-full" />}
                        {c.name}
                        <span className="text-xs text-muted">{c.identifier}</span>
                      </label>
                    ))}
                  </div>
                )}
              </section>

              <section>
                <div className="mb-1 flex items-center">
                  <h3 className="label mb-0">Clips</h3>
                  <button
                    className="ml-auto text-xs text-accent2 hover:underline"
                    onClick={() => setPickedClips(Object.fromEntries(clips.map((c) => [c.id, !allOn])))}
                  >
                    {allOn ? "Select none" : "Select all"}
                  </button>
                </div>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {clips.map((c) => {
                    const st = states[c.id];
                    return (
                      <li key={c.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-panel2">
                          <input type="checkbox" checked={!!pickedClips[c.id]} onChange={(e) => setPickedClips({ ...pickedClips, [c.id]: e.target.checked })} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm">{c.title || "Untitled clip"}</span>
                            <span className="font-mono text-[11px] text-muted">
                              {fmtTime(c.startMs)}–{fmtTime(c.endMs)} · {((c.endMs - c.startMs) / 1000).toFixed(0)}s
                            </span>
                          </span>
                          {st?.sent && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">Posted before</span>}
                          {!c.hasOutput && <span className="rounded-full bg-line/60 px-2 py-0.5 text-[11px] text-muted">Renders first</span>}
                          {!detailsReady(c) && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">No details</span>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="label">When</h3>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="start" checked={startMode === "now"} onChange={() => setStartMode("now")} /> Start now
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="start" checked={startMode === "at"} onChange={() => setStartMode("at")} /> Start at
                  </label>
                  <input
                    type="datetime-local"
                    className="input w-auto"
                    value={startAt}
                    disabled={startMode !== "at"}
                    onChange={(e) => setStartAt(e.target.value)}
                    aria-label="First post time"
                  />
                </div>
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  Then one every
                  <input
                    type="number"
                    min={0}
                    step={15}
                    className="input w-24"
                    value={spacing}
                    onChange={(e) => setSpacing(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Minutes between posts"
                  />
                  minutes <span className="text-xs text-muted">(0 = all together)</span>
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Save as drafts in Postiz (review there before posting)
                </label>
              </section>
            </div>

            <footer className="space-y-2 border-t border-line px-4 py-3">
              {chosenClips.length > 0 && chosenCh.length > 0 && (
                <p className="text-xs text-muted">
                  {chosenClips.length} clip{chosenClips.length === 1 ? "" : "s"} → {chosenCh.map((c) => c.name).join(", ")} · {timeline}
                  {needRender > 0 && ` · ${needRender} render first`}
                </p>
              )}
              {noDetails > 0 && (
                <p className="text-xs text-amber-300">{noDetails} selected clip(s) have no description or hashtags yet; they will post with just the title.</p>
              )}
              {chosenClips.length > 6 && chosenCh.some((c) => c.identifier === "youtube") && spacing < 240 && (
                <p className="text-xs text-amber-300">
                  YouTube allows about 6 uploads a day per Google project. Space posts out (e.g. 240 min) or some may fail.
                </p>
              )}
              {error && <p className="text-xs text-red-400">{error}</p>}
              <div className="flex justify-end gap-2">
                <button className="btn-ghost" onClick={onClose}>
                  Cancel
                </button>
                <button className="btn-primary" disabled={sending || chosenClips.length === 0 || chosenCh.length === 0} onClick={publish}>
                  {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  {draft ? "Save" : "Publish"} {chosenClips.length} clip{chosenClips.length === 1 ? "" : "s"}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </dialog>
  );
}
