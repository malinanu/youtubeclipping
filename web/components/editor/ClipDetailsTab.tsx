"use client";

import { useState } from "react";
import { Check, Copy, Eye, Globe, Hash, Loader2, Sparkles, Type } from "lucide-react";
import { Section } from "@/components/editor/Section";
import { api, YT_CATEGORIES, type Clip, type ClipMeta, type Visibility } from "@/lib/api";
import { ChipInput } from "@/components/ChipInput";
import { Counter, charCount } from "@/components/Counter";
import { cn } from "@/lib/util";

const TITLE_MAX = 100;
const TITLE_WARN = 70;
const DESC_MAX = 5000;
const TAGS_MAX = 500;

export const cleanHashtag = (s: string) => s.replace(/[#＃\s,]/g, "");
const cleanTag = (s: string) => s.replace(/\s+/g, " ").trim();

/** Same counting as store.ClipMeta.Normalize: quotes around multi-word tags plus separators. */
export function tagsLength(tags: string[]): number {
  return tags.reduce((n, t) => n + charCount(t) + (t.includes(" ") ? 2 : 0), 0) + Math.max(0, tags.length - 1);
}

export const hashtagLine = (m: ClipMeta) => m.hashtags.map((h) => `#${h}`).join(" ");

/** True when a clip has what YouTube needs for a good Short. */
export function detailsReady(c: Pick<Clip, "title" | "description" | "meta">): boolean {
  return c.title.trim().length > 0 && c.description.trim().length > 0 && c.meta.hashtags.length > 0;
}

export function ClipDetailsTab({
  draft,
  set,
}: {
  draft: Clip;
  set: (p: Partial<Clip> | ((prev: Clip) => Partial<Clip>)) => void;
}) {
  const [ai, setAi] = useState<{ busy: boolean; error: string; confirm: boolean }>({ busy: false, error: "", confirm: false });
  const meta = draft.meta;
  const setMeta = (p: Partial<ClipMeta>) => set((prev) => ({ meta: { ...prev.meta, ...p } }));
  const titleLen = charCount(draft.title);
  const tagLen = tagsLength(meta.tags);
  const hasText = draft.title.trim() || draft.description.trim() || meta.tags.length > 0;
  const missingShorts = !meta.hashtags.some((h) => h.toLowerCase() === "shorts");

  async function writeWithAI() {
    setAi({ busy: true, error: "", confirm: false });
    try {
      const m = await api.generateMeta(draft.id, { startMs: draft.startMs, endMs: draft.endMs, title: draft.title });
      if (!m?.title?.trim() && !m?.description?.trim()) {
        setAi({
          busy: false,
          error: "AI returned empty details. Check your AI provider/model in Settings or try again.",
          confirm: false,
        });
        return;
      }
      set((prev) => ({
        title: m.title?.trim() ? m.title : prev.title,
        description: m.description?.trim() ? m.description : prev.description,
        meta: {
          ...prev.meta,
          hashtags: Array.isArray(m.hashtags) ? m.hashtags : prev.meta.hashtags,
          tags: Array.isArray(m.tags) ? m.tags : prev.meta.tags,
        },
      }));
      setAi({ busy: false, error: "", confirm: false });
    } catch (e) {
      setAi({ busy: false, error: (e as Error).message, confirm: false });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-lg border border-accent/30 bg-accent/10 p-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Shorts details</p>
          <p className="text-xs text-muted">Let AI draft the title, description, hashtags and tags from what is said in this clip. Review, then save.</p>
        </div>
        {ai.confirm ? (
          <div className="flex shrink-0 gap-1">
            <button className="btn-primary" onClick={writeWithAI}>
              Replace
            </button>
            <button className="btn-ghost" onClick={() => setAi({ ...ai, confirm: false })}>
              Keep mine
            </button>
          </div>
        ) : (
          <button className="btn-primary shrink-0" disabled={ai.busy} onClick={() => (hasText ? setAi({ ...ai, confirm: true }) : writeWithAI())}>
            {ai.busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {ai.busy ? "Writing…" : "Write with AI"}
          </button>
        )}
      </div>
      {ai.confirm && <p className="-mt-2 text-xs text-amber-300">This replaces your current title, description, hashtags and tags.</p>}
      {ai.error && <p className="-mt-2 text-xs text-red-400">{ai.error}</p>}

      <Section title="Text" icon={Type}>
        <div>
          <div className="mb-1 flex items-center">
            <label htmlFor="clip-title" className="label mb-0">
              Title
            </label>
            <Counter n={titleLen} max={TITLE_MAX} warn={TITLE_WARN} />
          </div>
          <input
            id="clip-title"
            className={cn("input", titleLen > TITLE_MAX && "border-red-500")}
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="e.g. Last squad alive… then this happened"
          />
          {titleLen > TITLE_MAX ? (
            <p className="mt-1 text-[11px] text-red-400">YouTube allows {TITLE_MAX} characters. Shorten the title to save.</p>
          ) : titleLen > TITLE_WARN ? (
            <p className="mt-1 text-[11px] text-amber-300">Long titles get cut off on phones. Put the hook in the first 40 characters.</p>
          ) : null}
        </div>

        <div>
          <div className="mb-1 flex items-center">
            <label htmlFor="clip-desc" className="label mb-0">
              Description
            </label>
            <Counter n={charCount(draft.description)} max={DESC_MAX} />
          </div>
          <textarea
            id="clip-desc"
            className="input min-h-24 field-sizing-content"
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="What happens in this clip, then a call to action (e.g. Follow for more DMZ)."
          />
        </div>
      </Section>

      <Section title="Discovery" icon={Hash}>
        <ChipInput
          label="Hashtags"
          prefix="#"
          values={meta.hashtags}
          onChange={(hashtags) => setMeta({ hashtags })}
          clean={cleanHashtag}
          placeholder="Shorts, DMZ, Warzone…"
          aside={<Counter n={meta.hashtags.length} max={15} warn={5} />}
          hint={
            <span className="flex flex-wrap items-center gap-x-2">
              The first 3 show above your title.
              {missingShorts && (
                <button type="button" className="text-accent2 hover:underline" onClick={() => setMeta({ hashtags: ["Shorts", ...meta.hashtags] })}>
                  Add #Shorts
                </button>
              )}
            </span>
          }
        />

        <ChipInput
          label="Tags"
          values={meta.tags}
          onChange={(tags) => setMeta({ tags })}
          clean={cleanTag}
          placeholder="dmz, call of duty, warzone clutch…"
          aside={<Counter n={tagLen} max={TAGS_MAX} warn={450} />}
          hint={
            tagLen > TAGS_MAX ? (
              <span className="text-red-400">YouTube allows {TAGS_MAX} characters of tags in total. Remove a few.</span>
            ) : (
              "Search words people type. Press Enter or comma to add; paste a comma list."
            )
          }
        />
      </Section>

      <Section title="Publishing" icon={Globe}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <span className="label">Visibility</span>
            <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Visibility">
              {(["public", "unlisted", "private"] as Visibility[]).map((v) => (
                <button
                  key={v}
                  role="radio"
                  aria-checked={meta.visibility === v}
                  className={cn("btn justify-center border capitalize", meta.visibility === v ? "border-accent bg-accent/20" : "border-line bg-panel2")}
                  onClick={() => setMeta({ visibility: v })}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="clip-cat" className="label">
              Category
            </label>
            <select id="clip-cat" className="input" value={meta.category} onChange={(e) => setMeta({ category: e.target.value })}>
              {YT_CATEGORIES.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className="label">Audience</span>
            <label className="flex h-10 items-center gap-2 text-sm">
              <input type="checkbox" checked={meta.madeForKids} onChange={(e) => setMeta({ madeForKids: e.target.checked })} />
              Made for kids
            </label>
          </div>
        </div>
      </Section>

      <Section title="Preview & copy" icon={Eye}>
        <ShortsPreview draft={draft} />

        <div className="grid grid-cols-3 gap-2">
          <CopyButton label="Title" text={draft.title} />
          <CopyButton label="Description" text={[draft.description.trim(), hashtagLine(meta)].filter(Boolean).join("\n\n")} />
          <CopyButton label="Tags" text={meta.tags.join(", ")} />
        </div>
      </Section>
    </div>
  );
}

/** A phone-style mock of the caption area of a Short. */
function ShortsPreview({ draft }: { draft: Clip }) {
  const tags = draft.meta.hashtags.slice(0, 3).map((h) => `#${h}`);
  return (
    <div>
      <div className="mx-auto w-full max-w-[260px] overflow-hidden rounded-2xl border border-line bg-black">
        <div className="relative aspect-[9/10] bg-gradient-to-b from-panel2 to-black">
          <div className="absolute inset-x-0 bottom-0 space-y-1 p-3">
            {tags.length > 0 && <p className="truncate text-[11px] font-medium text-sky-300">{tags.join(" ")}</p>}
            <p className="line-clamp-2 text-sm font-semibold leading-snug text-white">{draft.title || <span className="text-muted">Your title</span>}</p>
            {draft.description && <p className="line-clamp-1 text-[11px] text-white/70">{draft.description}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn-ghost justify-center"
      disabled={!text.trim()}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: nothing to do */
        }
      }}
      title={`Copy ${label.toLowerCase()}`}
    >
      {done ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />} {done ? "Copied" : label}
    </button>
  );
}
