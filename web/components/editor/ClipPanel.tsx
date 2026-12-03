"use client";

import { useEffect, useState } from "react";
import {
  Captions,
  ChevronDown,
  Clock,
  Copy,
  Crop,
  Crosshair,
  Download,
  FileText,
  Film,
  Loader2,
  Pin,
  Play,
  Save,
  ScanFace,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { Section } from "@/components/editor/Section";
import { StackPreview } from "@/components/editor/StackPreview";
import { bandAspects, clampRect, defaultGameRect, fitRect, fitStackLayout, newStackLayout } from "@/lib/framing";
import { ClipDetailsTab, detailsReady, hashtagLine } from "@/components/editor/ClipDetailsTab";
import {
  api,
  type Aspect,
  type CaptionStyle,
  type Clip,
  type ClipLayout,
  type Integration,
  type Publication,
  type StyleConfig,
  type TrackState,
  type Word,
} from "@/lib/api";
import { ProgressBar, StatusBadge } from "@/components/Shell";
import { cn, fileBase, fmtTime, parseTime } from "@/lib/util";

function TimeInput({ label, ms, onChange, onFromPlayhead }: { label: string; ms: number; onChange: (ms: number) => void; onFromPlayhead: () => void }) {
  const [text, setText] = useState(fmtTime(ms, true));
  useEffect(() => setText(fmtTime(ms, true)), [ms]);
  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex gap-1">
        <button className="btn-ghost px-2" onClick={() => onChange(Math.max(0, ms - 500))} title="-0.5s">
          −
        </button>
        <input
          className="input text-center font-mono"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const v = parseTime(text);
            if (Number.isFinite(v)) onChange(v);
            else setText(fmtTime(ms, true));
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <button className="btn-ghost px-2" onClick={() => onChange(ms + 500)} title="+0.5s">
          +
        </button>
        <button className="btn-ghost px-2 text-xs" onClick={onFromPlayhead} title="Set from playhead">
          ⌖
        </button>
      </div>
    </div>
  );
}

export function ClipPanel({
  draft,
  saved,
  styles,
  transcriptWords,
  playhead,
  onDraft,
  onSaved,
  onDeleted,
  onPlay,
  track,
  picking,
  onTrackPick,
  onTrackClear,
  stack,
}: {
  draft: Clip;
  saved: Clip;
  styles: CaptionStyle[];
  transcriptWords: Word[];
  playhead: () => number;
  onDraft: (c: Clip | ((prev: Clip | null) => Clip | null)) => void;
  onSaved: (c: Clip) => void;
  onDeleted: (id: string) => void;
  onPlay: (s: number, e: number) => void;
  track: TrackState;
  picking: boolean;
  onTrackPick: () => void;
  onTrackClear: () => void;
  /** Stack layout support: preview source and the video's default layout. */
  stack: {
    videoId: string;
    defaultLayout?: ClipLayout;
    getVideo: () => HTMLVideoElement | null;
    t: number;
    captions: { words: Word[]; style: StyleConfig } | null;
    onDefaultSaved: (l: ClipLayout, appliedToAll: boolean) => void;
  };
}) {
  const [busy, setBusy] = useState<"" | "save" | "render">("");
  const [error, setError] = useState("");
  const [editWords, setEditWords] = useState(false);
  const [videoErr, setVideoErr] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>("edit");
  useEffect(() => setTabState(loadTab()), []);
  const setTab = (t: Tab) => {
    setTabState(t);
    try {
      sessionStorage.setItem(TAB_KEY, t);
    } catch {
      /* storage unavailable */
    }
  };
  const dirty = isDirty(draft, saved);
  const [whyOpen, setWhyOpen] = useState(false);
  const set = (patch: Partial<Clip> | ((prev: Clip) => Partial<Clip>)) =>
    onDraft((prev) => (prev ? { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) } : prev));
  const rendering = saved.status === "queued" || saved.status === "rendering";
  const tracked = (saved.cropTrack?.length ?? 0) > 0;
  const trackBusy = track.status === "queued" || track.status === "running";
  const outsideTrack = tracked && (draft.startMs < saved.cropTrack[0].t - 500 || draft.endMs > saved.cropTrack[saved.cropTrack.length - 1].t + 500);

  const wordsInClip = mergeOverrides(transcriptWords, draft.wordOverrides).filter((w) => w.e > draft.startMs && w.s < draft.endMs);

  async function save(): Promise<Clip | null> {
    setBusy("save");
    setError("");
    try {
      const c = await api.updateClip(draft.id, stripState(draft));
      onSaved(c);
      return c;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy("");
    }
  }

  // Ctrl/Cmd+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !busy) void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function render() {
    if (dirty && !(await save())) return;
    setBusy("render");
    setError("");
    try {
      await api.renderClip(draft.id);
      onSaved({
        ...saved,
        ...stripState(draft),
        status: "queued",
        progress: 0,
        error: "",
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const dur = (draft.endMs - draft.startMs) / 1000;
  const version = saved.renderedAt || "";

  const ready = detailsReady(draft);
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-panel px-3 pb-3 pt-2">
        <div className="flex items-center gap-2">
          <StatusBadge status={saved.status} />
          {saved.source === "ai" && (
            <span className="flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-semibold text-violet-300" title={saved.aiReason}>
              <Sparkles size={11} /> AI {Math.round(saved.aiScore)}
            </span>
          )}
          {dirty && <span className="text-[11px] text-amber-300">● Unsaved</span>}
          {saved.aiReason && (
            <button className="flex items-center gap-0.5 text-[11px] text-muted hover:text-white" onClick={() => setWhyOpen((v) => !v)} aria-expanded={whyOpen}>
              Why AI picked this <ChevronDown size={12} className={cn("transition-transform", whyOpen && "rotate-180")} />
            </button>
          )}
          <span className="ml-auto font-mono text-xs text-muted">{dur.toFixed(1)}s</span>
        </div>
        {whyOpen && saved.aiReason && <p className="rounded-md bg-panel2 p-2 text-xs text-muted">{saved.aiReason}</p>}

        <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-bg p-1" role="tablist" aria-label="Clip sections">
          {(
            [
              ["edit", "Edit", Scissors, null],
              ["details", "Details", FileText, ready ? "bg-emerald-400" : "bg-amber-300"],
              ["export", "Export", Download, saved.hasOutput ? "bg-emerald-400" : null],
            ] as [Tab, string, typeof Scissors, string | null][]
          ).map(([t, label, Icon, dot]) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md py-2 text-sm transition-colors",
                tab === t ? "bg-accent font-semibold text-white" : "text-muted hover:bg-panel2 hover:text-white",
              )}
              onClick={() => setTab(t)}
            >
              <Icon size={14} aria-hidden />
              {label}
              {dot && <span className={cn("h-1.5 w-1.5 rounded-full", dot)} aria-label={t === "details" ? (ready ? "ready" : "incomplete") : "rendered"} />}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4 p-3">
        {tab === "details" && <ClipDetailsTab draft={draft} set={set} />}

        {tab === "edit" && (
          <>
            <Section title="Timing" icon={Clock}>
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                <TimeInput
                  label="Start"
                  ms={draft.startMs}
                  onChange={(v) => set({ startMs: Math.min(v, draft.endMs - 500) })}
                  onFromPlayhead={() => set({ startMs: Math.round(playhead()) })}
                />
                <TimeInput
                  label="End"
                  ms={draft.endMs}
                  onChange={(v) => set({ endMs: Math.max(v, draft.startMs + 500) })}
                  onFromPlayhead={() => set({ endMs: Math.round(playhead()) })}
                />
              </div>
              <button className="btn-ghost w-full justify-center" onClick={() => onPlay(draft.startMs, draft.endMs)}>
                <Play size={14} /> Preview clip
              </button>
            </Section>

            <Section title="Frame" icon={Crop}>
              <div>
                <label className="label">Format</label>
                <div className="grid grid-cols-3 gap-1">
                  {(["9:16", "1:1", "16:9"] as Aspect[]).map((a) => (
                    <button
                      key={a}
                      className={cn("btn justify-center border", draft.aspect === a ? "border-accent bg-accent/20" : "border-line bg-panel2")}
                      onClick={() => set({ aspect: a })}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
              {draft.aspect !== "16:9" && (
                <div>
                  <span className="label">Layout</span>
                  <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Layout">
                    {(
                      [
                        ["single", "Single frame"],
                        ["stack", "Facecam + gameplay"],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        role="radio"
                        aria-checked={draft.layout.mode === m}
                        className={cn("btn justify-center border", draft.layout.mode === m ? "border-accent bg-accent/20" : "border-line bg-panel2")}
                        onClick={() =>
                          set({
                            layout:
                              m === "single"
                                ? { ...draft.layout, mode: "single" }
                                : draft.layout.mode === "stack"
                                  ? draft.layout
                                  : startStack(stack.defaultLayout, draft.aspect, srcAspect(stack.getVideo)),
                          })
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {draft.aspect !== "16:9" && draft.layout.mode === "stack" && <StackControls draft={draft} set={set} stack={stack} />}
              {draft.aspect !== "16:9" && draft.layout.mode !== "stack" && (
                <div className="space-y-2">
                  <div>
                    <label className="label">Horizontal framing {tracked ? "(following subject)" : `(${Math.round(draft.cropX * 100)}%)`}</label>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.005}
                      value={draft.cropX}
                      disabled={tracked}
                      onChange={(e) => set({ cropX: Number(e.target.value) })}
                      className="w-full accent-[#7c5cff] disabled:opacity-40"
                    />
                    <p className="text-[11px] text-muted">{tracked ? "The frame follows the tracked subject." : "Or drag the frame on the video."}</p>
                  </div>
                  {trackBusy ? (
                    <div className="space-y-1">
                      <p className="flex items-center gap-2 text-xs text-muted">
                        <Loader2 size={12} className="animate-spin" /> Tracking subject…
                      </p>
                      <ProgressBar value={track.progress ?? 0} />
                    </div>
                  ) : picking ? (
                    <p className="text-xs text-accent2">Drag a box around the subject on the video (Esc to cancel).</p>
                  ) : tracked ? (
                    <div className="flex gap-2">
                      <button className="btn-ghost flex-1 justify-center" onClick={onTrackPick} title="Pick the subject again">
                        <Crosshair size={14} /> Re-track
                      </button>
                      <button className="btn-ghost flex-1 justify-center" onClick={onTrackClear}>
                        <X size={14} /> Clear tracking
                      </button>
                    </div>
                  ) : (
                    <button className="btn-ghost w-full justify-center" onClick={onTrackPick} title="Pick a character or object; the frame will follow it">
                      <Crosshair size={14} /> Track subject
                    </button>
                  )}
                  {track.status === "failed" && track.error && <p className="text-xs text-red-400">{track.error}</p>}
                  {tracked && outsideTrack && (
                    <p className="text-[11px] text-amber-300">The clip now runs past the tracked part. Re-track to cover the new range.</p>
                  )}
                </div>
              )}
            </Section>

            <Section title="Captions" icon={Captions}>
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={draft.captionsEnabled} onChange={(e) => set({ captionsEnabled: e.target.checked })} /> Burn in captions
                </label>
                {draft.captionsEnabled && (
                  <>
                    <select className="input" value={draft.captionStyleId || ""} onChange={(e) => set({ captionStyleId: e.target.value || null })}>
                      {styles.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                          {s.isDefault ? " (default)" : ""}
                        </option>
                      ))}
                    </select>
                    <button className="btn-ghost w-full justify-center" onClick={() => setEditWords((v) => !v)}>
                      <Type size={14} /> {editWords ? "Hide" : "Fix"} caption text ({wordsInClip.length} words)
                    </button>
                    {editWords && (
                      <WordEditor
                        words={wordsInClip}
                        overridden={draft.wordOverrides.length > 0}
                        onChange={(ws) => set({ wordOverrides: ws })}
                        onReset={() => set({ wordOverrides: [] })}
                      />
                    )}
                  </>
                )}
              </div>
            </Section>
          </>
        )}

        {tab === "export" && (
          <>
            <Section title="Video" icon={Film}>
              {!saved.hasOutput && !rendering && <p className="text-sm text-muted">Render the clip to preview, download and publish it.</p>}
              {rendering && (
                <div className="space-y-1">
                  <p className="flex items-center gap-2 text-xs text-muted">
                    <Loader2 size={12} className="animate-spin" /> Rendering…
                  </p>
                  <ProgressBar value={saved.progress} />
                </div>
              )}
              {saved.hasOutput && !rendering && (
                <div className="space-y-2">
                  <video
                    key={version}
                    src={api.clipFile(saved.id, "mp4", false, version)}
                    poster={api.clipFile(saved.id, "thumb", false, version)}
                    onError={() => setVideoErr(version)}
                    onLoadedData={() => setVideoErr(null)}
                    controls
                    className={cn("mx-auto max-h-[420px] rounded bg-black", saved.aspect === "16:9" ? "w-full" : "h-[420px]")}
                  />
                  <div className="flex gap-2">
                    <a
                      className="btn-ghost flex-1 justify-center"
                      href={api.clipFile(saved.id, "mp4", true, version)}
                      download={`${fileBase(saved.title)}.mp4`}
                    >
                      <Download size={14} /> MP4
                    </a>
                    <a
                      className="btn-ghost flex-1 justify-center"
                      href={api.clipFile(saved.id, "srt", true, version)}
                      download={`${fileBase(saved.title)}.srt`}
                    >
                      <Download size={14} /> SRT
                    </a>
                  </div>
                  {videoErr === version && <p className="text-[11px] text-red-400">Couldn&apos;t load the rendered file. Re-render the clip.</p>}
                  {dirty && <p className="text-[11px] text-amber-300">Unsaved changes are not in this render.</p>}
                </div>
              )}
            </Section>

            <Section title="Shorts details" icon={FileText}>
              <a
                className="btn-ghost w-full justify-center"
                href={api.clipFile(saved.id, "meta", true, saved.updatedAt)}
                download={`${fileBase(saved.title)} - details.txt`}
              >
                <FileText size={14} /> Download Shorts details (.txt)
              </a>
              {!detailsReady(saved) && (
                <p className="text-[11px] text-amber-300">
                  Details are incomplete.{" "}
                  <button className="text-accent2 hover:underline" onClick={() => setTab("details")}>
                    Add title, description and hashtags
                  </button>
                </p>
              )}
            </Section>

            {saved.hasOutput && <PublishBox clip={saved} dirty={dirty} />}

            <Section title="Danger zone" icon={Trash2} tone="danger">
              <button
                className="btn-danger w-full justify-center"
                onClick={async () => {
                  if (!confirm("Delete this clip?")) return;
                  await api.deleteClip(saved.id);
                  onDeleted(saved.id);
                }}
              >
                <Trash2 size={14} /> Delete clip
              </button>
            </Section>
          </>
        )}

        {error && <p className="text-sm text-red-400">{error}</p>}
        {saved.status === "failed" && saved.error && <p className="whitespace-pre-wrap rounded bg-red-950/40 p-2 text-xs text-red-300">{saved.error}</p>}
      </div>

      <div className="sticky bottom-0 z-10 space-y-2 border-t border-line bg-panel/95 p-3 backdrop-blur">
        <div className="flex gap-2">
          <button className="btn-ghost flex-1 justify-center" disabled={!dirty || !!busy} onClick={save} title="Save (Ctrl+S)">
            {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
          </button>
          <button className="btn-primary flex-1 justify-center" disabled={rendering || !!busy} onClick={render}>
            {busy === "render" || rendering ? <Loader2 size={14} className="animate-spin" /> : <Film size={14} />}
            {saved.hasOutput ? "Re-render" : "Render"}
          </button>
        </div>
        {rendering && tab !== "export" && <ProgressBar value={saved.progress} />}
      </div>
    </div>
  );
}

/** Overrides replace transcript words inside their own time span; transcript fills the rest. Mirrors media.MergeOverrides. */
export function mergeOverrides(words: Word[], overrides: Word[]): Word[] {
  if (!overrides.length) return words;
  const a = overrides[0].s;
  const b = overrides[overrides.length - 1].e;
  return [...words.filter((w) => w.e <= a), ...overrides, ...words.filter((w) => w.s >= b)];
}

/** True when the draft has edits that are not saved yet. */
export function isDirty(draft: Clip, saved: Clip): boolean {
  return JSON.stringify(stripState(draft)) !== JSON.stringify(stripState(saved));
}

function stripState(c: Clip) {
  return {
    startMs: c.startMs,
    endMs: c.endMs,
    title: c.title,
    description: c.description,
    aspect: c.aspect,
    cropX: c.cropX,
    captionsEnabled: c.captionsEnabled,
    captionStyleId: c.captionStyleId,
    wordOverrides: c.wordOverrides,
    meta: c.meta,
    layout: c.layout,
  };
}

function srcAspect(getVideo: () => HTMLVideoElement | null): number {
  const v = getVideo();
  return v && v.videoWidth > 0 ? v.videoWidth / v.videoHeight : 16 / 9;
}

/** First stack layout for a clip: the video's saved default, or a fresh corner-facecam layout. */
function startStack(def: ClipLayout | undefined, aspect: Aspect, src: number): ClipLayout {
  if (def?.mode !== "stack") return newStackLayout(aspect, src);
  const l = fitStackLayout(def, aspect, src);
  // Layouts saved before boxes kept their band shape used the whole frame as gameplay.
  if (def.game.w >= 0.99 && def.game.h >= 0.99) l.game = defaultGameRect(l.cam, bandAspects(aspect, l.split)[1], src);
  return { ...l, headline: { ...l.headline, text: "" } };
}

const CORNERS = [
  ["tl", "Top left"],
  ["tr", "Top right"],
  ["bl", "Bottom left"],
  ["br", "Bottom right"],
] as const;

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/25 text-[11px] font-semibold text-accent">{n}</span>
        <span className="text-sm font-medium">{title}</span>
      </div>
      {hint && <p className="pl-7 text-[11px] text-muted">{hint}</p>}
      <div className="pl-7">{children}</div>
    </div>
  );
}

/** Facecam + gameplay controls: facecam, gameplay, sizes, headline, preview, video default. */
function StackControls({ draft, set, stack }: { draft: Clip; set: (p: Partial<Clip>) => void; stack: Parameters<typeof ClipPanel>[0]["stack"] }) {
  const l = draft.layout;
  const src = srcAspect(stack.getVideo);
  const setL = (p: Partial<ClipLayout>) => set({ layout: { ...l, ...p } });
  const [detect, setDetect] = useState<{ busy: boolean; msg: string; err: boolean }>({ busy: false, msg: "", err: false });
  const [saving, setSaving] = useState("");
  const [savedMsg, setSavedMsg] = useState("");
  const headline = (l.headline.text || draft.title).trim();
  const [topA, botA] = bandAspects(draft.aspect, l.split);

  const camTo = (c: (typeof CORNERS)[number][0]) => {
    const r = l.cam;
    setL({ cam: clampRect({ ...r, x: c[1] === "l" ? 0 : 1 - r.w, y: c[0] === "t" ? 0 : 1 - r.h }) });
  };
  const camSize = (f: number) => {
    const r = l.cam;
    const g = fitRect({ ...r, w: r.w * f, h: r.h * f }, topA, src);
    // Grow/shrink from the corner the facecam sits in.
    const right = r.x + r.w / 2 > 0.5;
    const bottom = r.y + r.h / 2 > 0.5;
    setL({ cam: clampRect({ ...g, x: right ? r.x + r.w - g.w : r.x, y: bottom ? r.y + r.h - g.h : r.y }) });
  };
  const gameTo = (where: "left" | "center" | "right" | "auto") => {
    if (where === "auto") return setL({ game: defaultGameRect(l.cam, botA, src) });
    const g = l.game;
    setL({ game: clampRect({ ...g, x: where === "left" ? 0 : where === "right" ? 1 - g.w : 0.5 - g.w / 2 }) });
  };
  const saveDefault = async (all: boolean) => {
    if (all && !confirm("Use this facecam/gameplay layout on every clip of this video? Each clip keeps its own headline.")) return;
    setSaving(all ? "all" : "default");
    setSavedMsg("");
    try {
      const r = await api.setVideoLayout(stack.videoId, l, all);
      stack.onDefaultSaved(r.layout, all);
      setSavedMsg(all ? `Applied to ${r.updatedClips} clip${r.updatedClips === 1 ? "" : "s"}.` : "Saved. New clips of this video start with this layout.");
    } catch (e) {
      setSavedMsg((e as Error).message);
    } finally {
      setSaving("");
    }
  };

  return (
    <div className="space-y-4">
      <Step n={1} title="Facecam" hint="Pick the corner, or drag the cyan box on the video. Drag its corner dot to resize.">
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid grid-cols-2 gap-1" role="group" aria-label="Facecam corner">
            {CORNERS.map(([c, label]) => {
              const on = Math.abs(l.cam.x - (c[1] === "l" ? 0 : 1 - l.cam.w)) < 0.01 && Math.abs(l.cam.y - (c[0] === "t" ? 0 : 1 - l.cam.h)) < 0.01;
              return (
                <button
                  key={c}
                  title={label}
                  aria-label={`Facecam ${label.toLowerCase()}`}
                  aria-pressed={on}
                  onClick={() => camTo(c)}
                  className={cn("relative h-7 w-11 rounded border", on ? "border-cyan-400 bg-cyan-400/15" : "border-line bg-panel2 hover:border-muted")}
                >
                  <span
                    className={cn("absolute h-2.5 w-3.5 rounded-sm", on ? "bg-cyan-400" : "bg-muted")}
                    style={{ [c[0] === "t" ? "top" : "bottom"]: 3, [c[1] === "l" ? "left" : "right"]: 3 }}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex gap-1">
            <button className="btn-ghost h-7 px-2 text-xs" onClick={() => camSize(0.9)} aria-label="Smaller facecam box">
              −
            </button>
            <button className="btn-ghost h-7 px-2 text-xs" onClick={() => camSize(1.1)} aria-label="Bigger facecam box">
              +
            </button>
          </div>
          <button
            className="btn-ghost h-7 text-xs"
            disabled={detect.busy}
            onClick={async () => {
              setDetect({ busy: true, msg: "", err: false });
              try {
                const r = await api.detectFacecam(stack.videoId, draft.startMs, draft.endMs);
                setL({ cam: fitRect(r.cam, topA, src) });
                setDetect({ busy: false, msg: "Found the face. Adjust the box if needed.", err: false });
              } catch (e) {
                setDetect({ busy: false, msg: (e as Error).message, err: true });
              }
            }}
          >
            {detect.busy ? <Loader2 size={13} className="animate-spin" /> : <ScanFace size={13} />} Find face
          </button>
        </div>
        {detect.msg && <p className={cn("mt-1 text-[11px]", detect.err ? "text-amber-300" : "text-emerald-400")}>{detect.msg}</p>}
      </Step>

      <Step n={2} title="Gameplay" hint="The violet box. Keep the facecam out of it, or it shows twice.">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Gameplay position">
          {(
            [
              ["auto", "Beside facecam"],
              ["left", "Left"],
              ["center", "Centre"],
              ["right", "Right"],
            ] as const
          ).map(([w, label]) => (
            <button key={w} className="btn-ghost h-7 px-2.5 text-xs" onClick={() => gameTo(w)}>
              {label}
            </button>
          ))}
        </div>
      </Step>

      <Step n={3} title={`Split · facecam ${Math.round(l.split * 100)}% of the height`}>
        <input
          type="range"
          aria-label="Facecam share of the height"
          min={0.2}
          max={0.65}
          step={0.01}
          value={l.split}
          onChange={(e) => set({ layout: fitStackLayout({ ...l, split: Number(e.target.value) }, draft.aspect, src) })}
          className="w-full accent-[#7c5cff]"
        />
      </Step>

      <Step n={4} title="Headline">
        <label className="mb-1.5 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={l.headline.enabled} onChange={(e) => setL({ headline: { ...l.headline, enabled: e.target.checked } })} /> Show text
          between facecam and gameplay
        </label>
        {l.headline.enabled && (
          <>
            <input
              className="input"
              aria-label="Headline text"
              value={l.headline.text}
              maxLength={120}
              placeholder={draft.title || "e.g. Never Help NPCs"}
              onChange={(e) => setL({ headline: { ...l.headline, text: e.target.value } })}
            />
            <p className={cn("mt-1 text-[11px]", headline.length > 35 ? "text-amber-300" : "text-muted")}>
              {l.headline.text ? `${headline.length}/35 characters fit on 1–2 lines` : "Empty uses the clip title"}
            </p>
          </>
        )}
      </Step>

      <div className="rounded-lg border border-line bg-bg/40 p-3">
        <p className="mb-2 text-center text-[11px] uppercase tracking-wide text-muted">Preview</p>
        <StackPreview
          getVideo={stack.getVideo}
          layout={l}
          aspect={draft.aspect}
          headline={headline}
          captions={stack.captions}
          t={stack.t}
          startMs={draft.startMs}
          endMs={draft.endMs}
        />
      </div>

      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-2">
          <button
            className="btn-ghost justify-center"
            disabled={!!saving}
            title="New clips of this video start with this layout"
            onClick={() => saveDefault(false)}
          >
            {saving === "default" ? <Loader2 size={14} className="animate-spin" /> : <Pin size={14} />} Use for new clips
          </button>
          <button
            className="btn-ghost justify-center"
            disabled={!!saving}
            title="Set this layout on every clip of this video"
            onClick={() => saveDefault(true)}
          >
            {saving === "all" ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />} Apply to all clips
          </button>
        </div>
        {savedMsg && <p className="text-center text-[11px] text-emerald-400">{savedMsg}</p>}
      </div>
    </div>
  );
}

type Tab = "edit" | "details" | "export";
const TAB_KEY = "clipforge:clipTab";
function loadTab(): Tab {
  try {
    const t = sessionStorage.getItem(TAB_KEY);
    if (t === "edit" || t === "details" || t === "export") return t;
  } catch {
    /* storage unavailable */
  }
  return "edit";
}

function WordEditor({ words, overridden, onChange, onReset }: { words: Word[]; overridden: boolean; onChange: (w: Word[]) => void; onReset: () => void }) {
  return (
    <div className="space-y-2 rounded-md border border-line p-2">
      <div className="flex max-h-56 flex-wrap gap-1 overflow-y-auto">
        {words.map((w, i) => (
          <input
            key={`${w.s}-${i}`}
            className="rounded border border-line bg-bg px-1 py-0.5 text-sm outline-none focus:border-accent"
            style={{ width: `${Math.max(3, w.t.length + 1)}ch` }}
            value={w.t}
            title={fmtTime(w.s, true)}
            onChange={(e) => {
              onChange(words.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)));
            }}
          />
        ))}
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>Edits apply to this clip only. Clear a word to remove it.</span>
        {overridden && (
          <button className="text-accent2 hover:underline" onClick={onReset}>
            Reset to transcript
          </button>
        )}
      </div>
    </div>
  );
}

function PublishBox({ clip, dirty }: { clip: Clip; dirty: boolean }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{
    configured: boolean;
    integrations: Integration[];
  } | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [content, setContent] = useState([clip.description.trim(), hashtagLine(clip.meta)].filter(Boolean).join("\n\n"));
  const [when, setWhen] = useState("");
  const [draft, setDraft] = useState(false);
  const [pubs, setPubs] = useState<Publication[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    api
      .integrations()
      .then(setData)
      .catch((e) => setError(e.message));
    api
      .publications(clip.id)
      .then(setPubs)
      .catch(() => {});
    const iv = setInterval(
      () =>
        api
          .publications(clip.id)
          .then(setPubs)
          .catch(() => {}),
      5000,
    );
    return () => clearInterval(iv);
  }, [open, clip.id]);

  if (!open)
    return (
      <button className="btn-ghost w-full justify-center" onClick={() => setOpen(true)}>
        <Send size={14} /> Publish via Postiz
      </button>
    );

  return (
    <div className="space-y-3 rounded-lg border border-line bg-panel2/40 p-3">
      <div className="text-sm font-semibold">Publish via Postiz</div>
      {!data ? (
        <p className="text-sm text-muted">Loading channels…</p>
      ) : !data.configured ? (
        <p className="text-sm text-muted">
          Postiz is not configured. Add the API URL and key in{" "}
          <a className="text-accent2 underline" href="/settings">
            Settings
          </a>
          .
        </p>
      ) : (
        <>
          <div className="space-y-1">
            {data.integrations
              .filter((i) => !i.disabled)
              .map((i) => (
                <label key={i.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!picked[i.id]} onChange={(e) => setPicked({ ...picked, [i.id]: e.target.checked })} />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {i.picture && <img src={i.picture} alt="" className="h-5 w-5 rounded-full" />}
                  {i.name} <span className="text-xs text-muted">{i.identifier}</span>
                </label>
              ))}
            {data.integrations.length === 0 && <p className="text-sm text-muted">No channels connected in Postiz yet.</p>}
          </div>
          <div>
            <label htmlFor="post-text" className="label">
              Post text
            </label>
            <textarea
              id="post-text"
              className="input min-h-24"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Description and hashtags"
            />
            <p className="mt-1 text-[11px] text-muted">
              YouTube gets the title “{clip.title || "untitled"}”, {clip.meta.visibility} visibility, {clip.meta.tags.length} tags
              {clip.meta.madeForKids ? ", made for kids" : ""} from Details.
            </p>
            {dirty && <p className="text-[11px] text-amber-300">Save first: unsaved details aren’t sent.</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="post-when" className="label">
                Schedule (empty = now)
              </label>
              <input id="post-when" className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </div>
            <label className="mt-5 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Save as draft
            </label>
          </div>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <button
            className="btn-primary w-full justify-center"
            disabled={sending || !Object.values(picked).some(Boolean)}
            onClick={async () => {
              setSending(true);
              setError("");
              try {
                const targets = data.integrations
                  .filter((i) => picked[i.id])
                  .map((i) => ({
                    integrationId: i.id,
                    identifier: i.identifier,
                  }));
                const p = await api.publish(clip.id, {
                  targets,
                  content,
                  scheduledAt: when ? new Date(when).toISOString() : null,
                  draft,
                });
                setPubs((ps) => [p, ...ps]);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setSending(false);
              }
            }}
          >
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send to Postiz
          </button>
        </>
      )}
      {pubs.length > 0 && (
        <div className="space-y-1 border-t border-line pt-2">
          {pubs.map((p) => (
            <div key={p.id} className="flex items-center gap-2 text-xs">
              <StatusBadge status={p.status} />
              <span className="text-muted">{new Date(p.createdAt).toLocaleString()}</span>
              {p.scheduledAt && <span className="text-muted">→ {new Date(p.scheduledAt).toLocaleString()}</span>}
              {p.error && (
                <span className="truncate text-red-400" title={p.error}>
                  {p.error}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
