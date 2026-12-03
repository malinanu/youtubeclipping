"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Loader2, Plus, RotateCcw, Send, Sparkles, Trash2, X } from "lucide-react";
import { PublishAllDialog } from "@/components/PublishAllDialog";
import { Shell, ProgressBar, StatusBadge } from "@/components/Shell";
import { Player, type PlayerHandle } from "@/components/editor/Player";
import { Timeline, Trimmer } from "@/components/editor/Timeline";
import { TranscriptPanel } from "@/components/editor/TranscriptPanel";
import { ClipPanel, isDirty, mergeOverrides } from "@/components/editor/ClipPanel";
import { detailsReady } from "@/components/editor/ClipDetailsTab";
import { api, type CaptionStyle, type Clip, type PublishState, type TrackState, type Transcript, type Video } from "@/lib/api";
import { usePoll, useServerEvents } from "@/lib/events";
import { cn, fmtTime, needsCookies } from "@/lib/util";

const SUGGEST_PRESETS = [
  { label: "Funny moments", prompt: "Find funny, entertaining, or laugh-out-loud moments" },
  { label: "Strongest hooks", prompt: "Find clips with strong opening hooks that grab attention in the first 3 seconds" },
  { label: "Key insights", prompt: "Find the most insightful, informative, or actionable takeaways" },
  { label: "Hot takes", prompt: "Find bold opinions, debates, or surprising hot takes" },
  { label: "High energy", prompt: "Find high-energy, exciting, or intense reaction moments" },
  { label: "Storytelling", prompt: "Find self-contained stories or memorable anecdotes" },
] as const;

export default function VideoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [video, setVideo] = useState<Video | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [styles, setStyles] = useState<CaptionStyle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Clip | null>(null);
  const [t, setT] = useState(0);
  const [tab, setTab] = useState<"transcript" | "clips">("transcript");
  const [markIn, setMarkIn] = useState<number | null>(null);
  const [markOut, setMarkOut] = useState<number | null>(null);
  const [suggest, setSuggest] = useState<{ status: string; stage?: string; error?: string; count?: number }>({ status: "idle" });
  const [suggestOpts, setSuggestOpts] = useState({ open: false, instructions: "", replace: true });
  const [error, setError] = useState("");
  const [tracks, setTracks] = useState<Record<string, TrackState>>({});
  const [picking, setPicking] = useState<string | null>(null);
  const [pubStates, setPubStates] = useState<Record<string, PublishState>>({});
  const [publishOpen, setPublishOpen] = useState(false);
  const loadPubs = useCallback(
    () =>
      api
        .videoPublications(id)
        .then((list) => setPubStates(Object.fromEntries(list.map((p) => [p.clipId, p]))))
        .catch(() => {}),
    [id],
  );
  const player = useRef<PlayerHandle>(null);
  const getVideoEl = useCallback(() => player.current?.element() ?? null, []);

  // Take a fresh server copy of a clip's tracking path without touching unsaved edits.
  const applyTrack = useCallback((c: Clip) => {
    setClips((cs) => cs.map((x) => (x.id === c.id ? { ...x, cropTrack: c.cropTrack } : x)));
    setDraft((d) => (d && d.id === c.id ? { ...d, cropTrack: c.cropTrack } : d));
  }, []);

  const loadClips = useCallback(() => api.clips(id).then(setClips), [id]);
  useEffect(() => {
    api
      .video(id)
      .then(setVideo)
      .catch((e) => setError(e.message));
    api
      .transcript(id)
      .then(setTranscript)
      .catch(() => {});
    api
      .styles()
      .then(setStyles)
      .catch(() => {});
    api
      .suggestStatus(id)
      .then(setSuggest)
      .catch(() => {});
    loadClips();
    loadPubs();
  }, [id, loadClips, loadPubs]);

  const live = useServerEvents((e) => {
    if (e.videoId !== id && e.id !== id) return;
    if (e.kind === "video") {
      setVideo((v) => (v ? { ...v, status: e.status as Video["status"], stage: e.stage ?? "", progress: e.progress, error: e.error ?? "" } : v));
      if (e.status === "ready") {
        api.video(id).then(setVideo);
        api
          .transcript(id)
          .then(setTranscript)
          .catch(() => {});
      }
      if (e.stage === "proxy" && e.progress === 0) api.video(id).then(setVideo);
    } else if (e.kind === "clip") {
      setClips((cs) => cs.map((c) => (c.id === e.id ? { ...c, status: e.status as Clip["status"], progress: e.progress, error: e.error ?? "" } : c)));
      if (e.status === "done" || e.status === "failed") {
        api.clip(e.id).then((c) => setClips((cs) => cs.map((x) => (x.id === c.id ? c : x))));
        loadPubs();
      }
    } else if (e.kind === "publication") {
      loadPubs();
    } else if (e.kind === "track") {
      setTracks((ts) => ({ ...ts, [e.id]: { status: e.status as TrackState["status"], progress: e.progress, error: e.error } }));
      if (e.status === "done") api.clip(e.id).then(applyTrack);
    } else if (e.kind === "suggest") {
      setSuggest({ status: e.status, stage: e.stage, error: e.error });
      if (e.status === "done") {
        loadClips();
        setTab("clips");
      }
    }
  });

  // Fallback when live events don't arrive (e.g. a buffering proxy): poll while anything is in progress.
  const videoBusy = !!video && video.status !== "ready" && video.status !== "failed";
  const clipsBusy = clips.some((c) => c.status === "queued" || c.status === "rendering");
  const suggestBusy = suggest.status === "queued" || suggest.status === "running";
  const trackBusyIds = Object.entries(tracks)
    .filter(([, st]) => st.status === "queued" || st.status === "running")
    .map(([cid]) => cid);
  const pubsBusy = Object.values(pubStates).some(
    (p) => p.status === "waiting" || (p.status === "queued" && (!p.scheduledAt || new Date(p.scheduledAt).getTime() < Date.now() + 60_000)),
  );
  usePoll(videoBusy || clipsBusy || suggestBusy || trackBusyIds.length > 0 || pubsBusy, live ? 15_000 : 3_000, async () => {
    if (pubsBusy) loadPubs();
    for (const cid of trackBusyIds) {
      const st = await api.trackStatus(cid).catch(() => null);
      if (!st) continue;
      setTracks((ts) => ({ ...ts, [cid]: st }));
      if (st.status === "done") api.clip(cid).then(applyTrack);
    }
    if (videoBusy) {
      const v = await api.video(id).catch(() => null);
      if (v) {
        setVideo(v);
        if (v.status === "ready")
          api
            .transcript(id)
            .then(setTranscript)
            .catch(() => {});
      }
    }
    if (clipsBusy) {
      const fresh = await api.clips(id).catch(() => null);
      // Keep local edits: only take server status/progress/output fields.
      if (fresh)
        setClips((cs) =>
          cs.map((c) => {
            const f = fresh.find((x) => x.id === c.id);
            return f ? { ...c, status: f.status, progress: f.progress, error: f.error, hasOutput: f.hasOutput, renderedAt: f.renderedAt } : c;
          }),
        );
    }
    if (suggestBusy) {
      const st = await api.suggestStatus(id).catch(() => null);
      if (st) {
        setSuggest(st);
        if (st.status === "done") {
          loadClips();
          setTab("clips");
        }
      }
    }
  });

  const saved = clips.find((c) => c.id === selectedId) || null;
  const selectedClip = saved;
  const selectedIdx = saved ? clips.findIndex((c) => c.id === saved.id) : -1;
  // Keep the draft in sync when another clip is selected or the server version changes.
  useEffect(() => {
    if (!saved) {
      setDraft(null);
      return;
    }
    setDraft((d) => (d && d.id === saved.id && d.updatedAt === saved.updatedAt ? d : saved));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved?.id, saved?.updatedAt]);

  const styleFor = useCallback((c: Clip) => (styles.find((s) => s.id === c.captionStyleId) || styles.find((s) => s.isDefault) || styles[0])?.config, [styles]);

  const captionWords = useMemo(() => {
    if (!draft || !transcript) return [];
    return mergeOverrides(transcript.words, draft.wordOverrides).filter((w) => w.t.trim() !== "" && w.e > draft.startMs && w.s < draft.endMs);
  }, [draft, transcript]);

  const onTime = useCallback((ms: number) => setT(ms), []);
  const seek = useCallback((ms: number) => player.current?.seek(ms), []);

  // Leaving a clip with unsaved edits asks first.
  const canLeave = () =>
    !(draft && saved && draft.id === saved.id && isDirty(draft, saved)) || confirm(`Discard unsaved changes to “${saved?.title || "this clip"}”?`);
  const closeClip = () => {
    if (!canLeave()) return;
    setSelectedId(null);
    setPicking(null);
  };
  const selectClip = (cid: string) => {
    if (cid !== selectedId && !canLeave()) return;
    setSelectedId(cid);
    setPicking(null);
    api
      .trackStatus(cid)
      .then((st) => setTracks((ts) => ({ ...ts, [cid]: st })))
      .catch(() => {});
    setTab("clips");
    const c = clips.find((x) => x.id === cid);
    if (c) seek(c.startMs);
  };

  useEffect(() => {
    if (!selectedId || picking) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== "Escape" || el.closest("input, textarea, select, [contenteditable]")) return;
      closeClip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function createClip(s: number, e: number, title = "") {
    try {
      const c = await api.createClip(id, {
        startMs: Math.max(0, Math.round(s)),
        endMs: Math.round(e),
        title,
        aspect: "9:16",
        cropX: 0.5,
        captionsEnabled: true,
      });
      setClips((cs) => [...cs, c].sort((a, b) => a.startMs - b.startMs));
      setSelectedId(c.id);
      setTab("clips");
      setMarkIn(null);
      setMarkOut(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Keyboard: space play/pause, I/O mark in/out, [/] trim active clip to playhead, ←/→ seek.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement).isContentEditable) return;
      const now = Math.round(player.current?.time() ?? 0);
      if (e.key === " ") {
        e.preventDefault();
        player.current?.toggle();
      } else if (e.key === "i" || e.key === "I") setMarkIn(now);
      else if (e.key === "o" || e.key === "O") setMarkOut(now);
      else if (e.key === "[" && draft) setDraft((d) => (d ? { ...d, startMs: Math.min(now, d.endMs - 500) } : d));
      else if (e.key === "]" && draft) setDraft((d) => (d ? { ...d, endMs: Math.max(now, d.startMs + 500) } : d));
      else if (e.key === "ArrowLeft") seek(now - (e.shiftKey ? 100 : 2000));
      else if (e.key === "ArrowRight") seek(now + (e.shiftKey ? 100 : 2000));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [seek, draft]);

  if (error && !video) return <Shell>{error}</Shell>;
  if (!video) return <Shell>Loading…</Shell>;

  const processing = video.status !== "ready" && video.status !== "failed";
  const marks = markIn !== null && markOut !== null && markOut > markIn ? { s: markIn, e: markOut } : null;
  const activeStyle = draft ? styleFor(draft) : undefined;

  return (
    <Shell wide>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold">{video.title || video.sourceUrl}</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-muted">
            <StatusBadge status={video.status} />
            <span>{video.channel}</span>·<span>{fmtTime(video.durationMs)}</span>
            {video.platform === "upload" ? (
              <span>uploaded file{video.meta?.upload ? ` · ${video.meta.upload.filename}` : ""}</span>
            ) : (
              <a href={video.meta?.webpageUrl || video.sourceUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-white">
                source <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
        {clips.length > 0 && (
          <button className="btn-ghost" onClick={() => setPublishOpen(true)} title="Post clips to YouTube, Facebook and other Postiz channels">
            <Send size={14} /> Publish all
          </button>
        )}
        {video.status === "ready" && (
          <div className="flex flex-col items-end gap-1">
            <button
              className="btn-primary"
              disabled={!transcript || suggestBusy}
              onClick={() => {
                setTab("clips");
                setSuggestOpts((o) => ({ ...o, open: true }));
              }}
            >
              {suggestBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {suggestBusy ? "Finding highlights…" : "AI clips"}
            </button>
            {suggestBusy && suggest.stage && (
              <p className="max-w-xs truncate text-xs text-muted" title={suggest.stage}>
                {suggest.stage}
              </p>
            )}
            {(suggest.status === "failed" || suggest.status === "done") && suggest.error && (
              <p className={cn("max-w-xs truncate text-xs", suggest.status === "failed" ? "text-red-400" : "text-amber-400")} title={suggest.error}>
                AI: {suggest.error}
              </p>
            )}
          </div>
        )}
        {video.status === "ready" && (
          <button
            className="btn-ghost"
            onClick={() => confirm("Re-run transcription? Existing clips are kept.") && api.retranscribe(id).then(() => api.video(id).then(setVideo))}
          >
            <RotateCcw size={14} /> Re-transcribe
          </button>
        )}
        {video.status === "failed" && (
          <button className="btn-ghost" onClick={() => api.retryVideo(id).then(() => api.video(id).then(setVideo))}>
            <RotateCcw size={14} /> Retry
          </button>
        )}
      </div>

      {processing && (
        <div className="card mb-4 space-y-2 p-4">
          <div className="text-sm">
            {video.status === "uploading"
              ? "Uploading"
              : video.status === "downloading"
                ? video.platform === "upload"
                  ? "Preparing"
                  : "Downloading"
                : video.status === "transcribing"
                  ? "Transcribing"
                  : "Queued"}
            {video.stage ? ` · ${video.stage}` : ""} — {Math.round(video.progress * 100)}%
          </div>
          <ProgressBar value={video.progress} />
          <p className="text-xs text-muted">
            {video.status === "uploading"
              ? "Keep the upload tab open until it reaches 100%. If it's interrupted, choose the same file again on the home page to resume."
              : "You can start scrubbing as soon as the preview is ready. Long videos take a while to transcribe on CPU."}
          </p>
        </div>
      )}
      {video.status === "failed" && (
        <div className="card mb-4 space-y-2 p-4 text-sm text-red-300">
          <p className="whitespace-pre-wrap">{video.error}</p>
          {needsCookies(video.error) && (
            <a href="/settings#youtube" className="btn-ghost inline-flex text-amber-300">
              Open Settings → YouTube access
            </a>
          )}
        </div>
      )}
      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_440px] xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="min-w-0 space-y-3">
          {video.hasProxy ? (
            <Player
              ref={player}
              src={api.proxyUrl(id)}
              onTime={onTime}
              overlay={
                draft
                  ? {
                      aspect: draft.aspect,
                      cropX: draft.cropX,
                      onCropX: (x) => setDraft({ ...draft, cropX: x }),
                      captions: draft.captionsEnabled && activeStyle ? { words: captionWords, style: activeStyle } : null,
                      active: t >= draft.startMs && t <= draft.endMs,
                      track: draft.cropTrack,
                      layout: draft.layout,
                      onLayout: (l) => setDraft((d) => (d ? { ...d, layout: l } : d)),
                    }
                  : null
              }
              pick={
                picking && saved && saved.id === picking
                  ? {
                      onCancel: () => setPicking(null),
                      onBox: async (box, atMs) => {
                        setPicking(null);
                        const at = Math.min(saved.endMs, Math.max(saved.startMs, Math.round(atMs)));
                        setTracks((ts) => ({ ...ts, [saved.id]: { status: "queued", progress: 0 } }));
                        try {
                          await api.trackSubject(saved.id, at, box);
                        } catch (e) {
                          setTracks((ts) => ({ ...ts, [saved.id]: { status: "failed", error: (e as Error).message } }));
                        }
                      },
                    }
                  : null
              }
            />
          ) : (
            <div className="grid aspect-video place-items-center rounded-lg bg-panel2 text-muted">
              <Loader2 className="animate-spin" />
            </div>
          )}

          {video.durationMs > 0 && (
            <Timeline
              durationMs={video.durationMs}
              t={t}
              clips={clips}
              selectedId={selectedId}
              selection={marks}
              chapters={video.meta?.chapters}
              onSeek={seek}
              onSelectClip={selectClip}
            />
          )}

          {draft && (
            <div className="card space-y-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>Trim “{draft.title || "Untitled"}” — drag the handles</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, startMs: Math.max(0, draft.startMs - 500) })}
                    title="Move start -0.5s"
                  >
                    In -0.5s
                  </button>
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, startMs: Math.min(draft.endMs - 500, draft.startMs + 500) })}
                    title="Move start +0.5s"
                  >
                    +0.5s
                  </button>
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, startMs: Math.min(Math.round(t), draft.endMs - 500) })}
                    title="Set Start to current playhead ["
                  >
                    In = Playhead [
                  </button>
                  <span className="px-1 font-mono text-[#e7e9ef]">
                    {fmtTime(draft.startMs, true)} → {fmtTime(draft.endMs, true)}
                  </span>
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, endMs: Math.max(Math.round(t), draft.startMs + 500) })}
                    title="Set End to current playhead ]"
                  >
                    Out = Playhead ]
                  </button>
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, endMs: Math.max(draft.startMs + 500, draft.endMs - 500) })}
                    title="Move end -0.5s"
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    className="rounded border border-line bg-panel2 px-1.5 py-0.5 hover:text-white"
                    onClick={() => setDraft({ ...draft, endMs: Math.min(video.durationMs || draft.endMs + 500, draft.endMs + 500) })}
                    title="Move end +0.5s"
                  >
                    Out +0.5s
                  </button>
                </div>
              </div>
              <Trimmer
                startMs={draft.startMs}
                endMs={draft.endMs}
                durationMs={video.durationMs}
                t={t}
                words={transcript?.words || []}
                onChange={(s, e) => setDraft({ ...draft, startMs: s, endMs: e })}
                onSeek={seek}
              />
            </div>
          )}

          <div className="card flex flex-wrap items-center gap-2 p-3 text-sm">
            <span className="text-muted">Mark:</span>
            <button className="btn-ghost" onClick={() => setMarkIn(Math.round(player.current?.time() ?? 0))}>
              In [I]{" "}
              {markIn !== null && (
                <span
                  className="font-mono text-xs text-accent underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    seek(markIn);
                  }}
                  title="Jump to In mark"
                >
                  {fmtTime(markIn, true)}
                </span>
              )}
            </button>
            <button className="btn-ghost" onClick={() => setMarkOut(Math.round(player.current?.time() ?? 0))}>
              Out [O]{" "}
              {markOut !== null && (
                <span
                  className="font-mono text-xs text-accent underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    seek(markOut);
                  }}
                  title="Jump to Out mark"
                >
                  {fmtTime(markOut, true)}
                </span>
              )}
            </button>
            {(markIn !== null || markOut !== null) && (
              <button
                type="button"
                className="btn-ghost px-2 text-xs text-muted hover:text-white"
                onClick={() => {
                  setMarkIn(null);
                  setMarkOut(null);
                }}
                title="Clear In/Out marks"
              >
                <X size={13} />
              </button>
            )}
            <button className="btn-primary" disabled={!marks} onClick={() => marks && createClip(marks.s, marks.e)}>
              <Plus size={14} /> Create clip
            </button>
            <div className="flex items-center gap-1 border-l border-line pl-2">
              <span className="text-xs text-muted">Quick:</span>
              {[15_000, 30_000].map((len) => (
                <button
                  key={len}
                  type="button"
                  className="btn-ghost px-2 py-1 text-xs"
                  onClick={() => {
                    const start = Math.round(player.current?.time() ?? 0);
                    const end = video.durationMs > 0 ? Math.min(video.durationMs, start + len) : start + len;
                    if (end - start >= 500) void createClip(start, end);
                  }}
                  title={`Create a ${len / 1000}s clip starting at the current playhead`}
                >
                  +{len / 1000}s
                </button>
              ))}
            </div>
            <span className="ml-auto hidden text-xs text-muted xl:inline">Space play/pause · ←/→ 2s · Shift+←/→ 0.1s</span>
          </div>
        </div>

        <div className="card flex h-[calc(100vh-150px)] min-h-[520px] flex-col overflow-hidden lg:sticky lg:top-20">
          <div className="flex border-b border-line">
            {(["transcript", "clips"] as const).map((k) => (
              <button
                key={k}
                className={cn(
                  "flex-1 py-2.5 text-sm font-medium capitalize",
                  tab === k ? "border-b-2 border-accent text-white" : "text-muted hover:text-white",
                )}
                onClick={() => setTab(k)}
              >
                {k}
                {k === "clips" ? ` (${clips.length})` : ""}
              </button>
            ))}
          </div>

          {tab === "transcript" ? (
            transcript ? (
              <TranscriptPanel
                transcript={transcript}
                t={t}
                clips={clips}
                onSeek={seek}
                onCreateClip={(s, e, title) => createClip(s, e, title)}
                onPlayRange={(s, e) => player.current?.playRange(s, e)}
              />
            ) : (
              <div className="p-6 text-center text-sm text-muted">{processing ? "Transcript will appear when transcription finishes." : "No transcript."}</div>
            )
          ) : selectedClip && draft && draft.id === selectedClip.id ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center gap-1 border-b border-line bg-panel2 px-2 py-2">
                <button className="btn-ghost shrink-0 px-2" onClick={closeClip} title="Back to all clips (Esc)">
                  <ArrowLeft size={14} /> All clips
                </button>
                <div className="min-w-0 flex-1 truncate px-1 text-sm font-semibold" title={draft.title}>
                  {draft.title || "Untitled clip"}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-muted">
                  {selectedIdx + 1}/{clips.length}
                </span>
                <button
                  className="btn-ghost shrink-0 px-1.5"
                  disabled={selectedIdx <= 0}
                  onClick={() => selectClip(clips[selectedIdx - 1].id)}
                  aria-label="Previous clip"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  className="btn-ghost shrink-0 px-1.5"
                  disabled={selectedIdx >= clips.length - 1}
                  onClick={() => selectClip(clips[selectedIdx + 1].id)}
                  aria-label="Next clip"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <ClipPanel
                  draft={draft}
                  saved={selectedClip}
                  styles={styles}
                  transcriptWords={transcript?.words || []}
                  playhead={() => player.current?.time() ?? 0}
                  onDraft={setDraft}
                  onSaved={(n) => {
                    setClips((cs) => cs.map((x) => (x.id === n.id ? n : x)).sort((a, b) => a.startMs - b.startMs));
                    setDraft(n);
                  }}
                  onDeleted={(cid) => {
                    setClips((cs) => cs.filter((x) => x.id !== cid));
                    setSelectedId(null);
                  }}
                  onPlay={(s, e) => player.current?.playRange(s, e)}
                  track={tracks[selectedClip.id] ?? { status: "idle" }}
                  picking={picking === selectedClip.id}
                  onTrackPick={() => {
                    const now = player.current?.time() ?? 0;
                    if (now < selectedClip.startMs || now > selectedClip.endMs)
                      seek(selectedClip.startMs + Math.min(1000, (selectedClip.endMs - selectedClip.startMs) / 2));
                    setTracks((ts) => ({ ...ts, [selectedClip.id]: { status: "idle" } }));
                    setPicking(selectedClip.id);
                  }}
                  onTrackClear={() => {
                    api
                      .clearTrack(selectedClip.id)
                      .then((n) => {
                        applyTrack(n);
                        setTracks((ts) => ({ ...ts, [selectedClip.id]: { status: "idle" } }));
                      })
                      .catch((e) => setError((e as Error).message));
                  }}
                  stack={{
                    videoId: id,
                    defaultLayout: video.meta?.layout,
                    getVideo: getVideoEl,
                    t,
                    captions: draft.captionsEnabled && activeStyle ? { words: captionWords, style: activeStyle } : null,
                    onDefaultSaved: (l, all) => {
                      setVideo((v) => (v ? { ...v, meta: { ...v.meta, layout: l } } : v));
                      if (all) {
                        loadClips();
                        setDraft((d) => (d ? { ...d, layout: { ...l, headline: { ...l.headline, text: d.layout.headline.text } } } : d));
                      }
                    },
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="space-y-2 border-b border-line p-3">
                <button
                  className="btn-primary w-full justify-center"
                  disabled={!transcript || suggest.status === "running" || suggest.status === "queued"}
                  onClick={() => setSuggestOpts((o) => ({ ...o, open: !o.open }))}
                >
                  {suggest.status === "running" || suggest.status === "queued" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  {suggest.status === "running" || suggest.status === "queued" ? "Finding highlights…" : "Suggest clips with AI"}
                </button>
                {suggestOpts.open && suggest.status !== "running" && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {SUGGEST_PRESETS.map((p) => {
                        const active = suggestOpts.instructions.includes(p.prompt);
                        return (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => {
                              const cur = suggestOpts.instructions.trim();
                              if (active) {
                                const next = cur
                                  .split(/\n+/)
                                  .filter((line) => line.trim() !== p.prompt)
                                  .join("\n");
                                setSuggestOpts({ ...suggestOpts, instructions: next });
                              } else {
                                setSuggestOpts({
                                  ...suggestOpts,
                                  instructions: cur ? `${cur}\n${p.prompt}` : p.prompt,
                                });
                              }
                            }}
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                              active
                                ? "border-accent bg-accent/20 text-white"
                                : "border-line bg-panel2 text-muted hover:border-accent/60 hover:text-white",
                            )}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      className="input min-h-16"
                      placeholder="Optional: what to look for (e.g. funny moments, key insights about pricing)"
                      value={suggestOpts.instructions}
                      onChange={(e) => setSuggestOpts({ ...suggestOpts, instructions: e.target.value })}
                    />
                    <label className="flex items-center gap-2 text-xs text-muted">
                      <input type="checkbox" checked={suggestOpts.replace} onChange={(e) => setSuggestOpts({ ...suggestOpts, replace: e.target.checked })} />
                      Replace previous un-rendered AI suggestions
                    </label>
                    <button
                      className="btn-ghost w-full justify-center"
                      onClick={async () => {
                        try {
                          await api.suggest(id, suggestOpts.replace, suggestOpts.instructions);
                          setSuggest({ status: "queued" });
                          setSuggestOpts({ ...suggestOpts, open: false });
                        } catch (e) {
                          setSuggest({ status: "failed", error: (e as Error).message });
                        }
                      }}
                    >
                      Run
                    </button>
                  </div>
                )}
                {suggestBusy && suggest.stage && <p className="text-xs text-muted">{suggest.stage}</p>}
                {suggest.status === "failed" && <p className="text-xs text-red-400">{suggest.error}</p>}
                {suggest.status === "done" && suggest.error && <p className="text-xs text-amber-400">{suggest.error}</p>}
              </div>

              {clips.length === 0 && <p className="p-6 text-center text-sm text-muted">No clips yet. Select text in the transcript, mark In/Out, or ask AI.</p>}
              <ul className="space-y-2 p-3">
                {clips.map((c) => {
                  const ready = detailsReady(c);
                  return (
                    <li key={c.id}>
                      <div className="group relative w-full rounded-lg border border-line bg-panel2/50 p-3 text-left transition-colors hover:border-accent/60 hover:bg-panel2">
                        <button
                          type="button"
                          className="w-full text-left"
                          onClick={() => selectClip(c.id)}
                        >
                          <div className="flex items-start gap-2 pr-6">
                            <div className="min-w-0 flex-1 text-sm font-semibold leading-snug">{c.title || "Untitled clip"}</div>
                            <StatusBadge status={c.status} />
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                            <span className="font-mono">
                              {fmtTime(c.startMs)}–{fmtTime(c.endMs)} · {((c.endMs - c.startMs) / 1000).toFixed(0)}s · {c.aspect}
                            </span>
                            {c.source === "ai" && <span className="text-violet-300">★ {Math.round(c.aiScore)}</span>}
                            <span
                              className={cn("ml-auto rounded-full px-2 py-0.5", ready ? "bg-emerald-500/15 text-emerald-300" : "bg-line/60 text-muted")}
                              title={ready ? "Title, description and hashtags are filled in" : "Add title, description and hashtags in Details"}
                            >
                              Details {ready ? "ready" : "missing"}
                            </span>
                            <PublishPill st={pubStates[c.id]} />
                          </div>
                          {(c.status === "rendering" || c.status === "queued") && <ProgressBar value={c.progress} className="mt-2" />}
                        </button>
                        <button
                          type="button"
                          className="absolute right-2 top-2.5 rounded p-1 text-muted opacity-0 transition hover:bg-red-950/60 hover:text-red-300 group-hover:opacity-100"
                          title="Delete / dismiss clip"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await api.deleteClip(c.id);
                              setClips((cs) => cs.filter((x) => x.id !== c.id));
                              if (selectedId === c.id) setSelectedId(null);
                            } catch (err) {
                              setError((err as Error).message);
                            }
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
      <PublishAllDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        videoId={id}
        clips={clips}
        states={pubStates}
        onPublished={() => {
          loadPubs();
          loadClips();
        }}
      />
    </Shell>
  );
}

/** Where a clip stands with Postiz. */
function PublishPill({ st }: { st?: PublishState }) {
  if (!st) return null;
  const at = st.scheduledAt ? new Date(st.scheduledAt) : null;
  const future = at && at.getTime() > Date.now();
  const when = at?.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const [label, tone] =
    st.status === "failed"
      ? ["Post failed", "bg-red-500/15 text-red-300"]
      : st.status === "waiting"
        ? ["Rendering, then posting", "bg-amber-500/15 text-amber-300"]
        : st.status === "queued"
          ? [future ? `Scheduled ${when}` : "Posting…", "bg-sky-500/15 text-sky-300"]
          : future
            ? [`Scheduled ${when}`, "bg-sky-500/15 text-sky-300"]
            : ["Posted", "bg-emerald-500/15 text-emerald-300"];
  return (
    <span className={cn("rounded-full px-2 py-0.5", tone)} title={st.error || undefined}>
      {label}
    </span>
  );
}
