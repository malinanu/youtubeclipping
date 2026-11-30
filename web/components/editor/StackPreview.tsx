"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import type { Aspect, ClipLayout, Rect, StyleConfig, Word } from "@/lib/api";
import { CaptionPreview, canvasSize } from "@/components/CaptionPreview";
import { stackHeights } from "@/lib/framing";

/**
 * Live preview of a stack layout: draws the facecam and gameplay regions of the
 * editor video into a 9:16 (or 1:1) canvas, the way ffmpeg composes them
 * (cover-scale, centre crop), with the headline and caption preview on top.
 * Mirrors ffmpeg.StackFilter and captions.BuildASSWith.
 */
export function StackPreview({
  getVideo,
  layout,
  aspect,
  headline,
  captions,
  t,
  startMs,
  endMs,
}: {
  getVideo: () => HTMLVideoElement | null;
  layout: ClipLayout;
  aspect: Aspect;
  headline: string;
  captions: { words: Word[]; style: StyleConfig } | null;
  t: number;
  startMs: number;
  endMs: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [cw, ch] = canvasSize(aspect);
  const [topH, botH] = stackHeights(ch, layout.split);
  const [box, setBox] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const range = useRef({ startMs, endMs });
  range.current = { startMs, endMs };

  // Mirror the editor video's play state; the preview draws from that element.
  useEffect(() => {
    const v = getVideo();
    if (!v) return;
    const sync = () => setPlaying(!v.paused);
    sync();
    v.addEventListener("play", sync);
    v.addEventListener("pause", sync);
    return () => {
      v.removeEventListener("play", sync);
      v.removeEventListener("pause", sync);
    };
  }, [getVideo]);

  const toggle = () => {
    const v = getVideo();
    if (!v) return;
    if (!v.paused) return v.pause();
    const { startMs: s0, endMs: e0 } = range.current;
    const ms = v.currentTime * 1000;
    if (ms < s0 || ms >= e0 - 50) v.currentTime = s0 / 1000;
    void v.play();
  };
  const seek = (ms: number) => {
    const v = getVideo();
    if (v) v.currentTime = ms / 1000;
  };

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox(el.clientHeight));
    ro.observe(el);
    setBox(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const c = ref.current;
      const v = getVideo();
      const ctx = c?.getContext("2d");
      if (c && ctx) {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, cw, ch);
        if (v && v.videoWidth > 0) {
          band(ctx, v, layout.cam, 0, topH, cw);
          band(ctx, v, layout.game, topH, botH, cw);
        }
        if (layout.headline.enabled && headline.trim()) drawHeadline(ctx, headline.trim(), cw, topH);
        // Loop inside the clip while previewing.
        if (v && !v.paused && v.currentTime * 1000 >= range.current.endMs) v.currentTime = range.current.startMs / 1000;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getVideo, layout, headline, cw, ch, topH, botH]);

  // Captions sit in the gameplay band (same rule as the Go renderer).
  const capStyle = captions ? stackCaptionStyle(captions.style, ch, topH, botH) : null;

  const dur = Math.max(1, endMs - startMs);
  const pos = Math.min(dur, Math.max(0, t - startMs));
  const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, "0")}`;
  return (
    <div className="mx-auto w-fit space-y-2">
      <div
        ref={wrap}
        className="group relative cursor-pointer overflow-hidden rounded-lg border border-line bg-black"
        style={{ aspectRatio: `${cw} / ${ch}`, height: 400 }}
        onClick={toggle}
        title={playing ? "Pause" : "Play the clip"}
      >
        <canvas ref={ref} width={cw} height={ch} className="absolute inset-0 h-full w-full" aria-label="Preview of the stacked clip" />
        {captions && capStyle && box > 0 && <CaptionPreview words={captions.words} t={t} style={capStyle} aspect={aspect} frameH={box} />}
        <div
          className={`absolute inset-0 flex items-center justify-center transition-opacity ${playing ? "opacity-0 group-hover:opacity-100" : "opacity-100"}`}
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white">
            {playing ? <Pause size={22} /> : <Play size={22} className="ml-0.5" />}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button className="btn-ghost h-8 w-8 justify-center p-0" onClick={toggle} aria-label={playing ? "Pause preview" : "Play preview"}>
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <input
          type="range"
          aria-label="Preview position"
          min={0}
          max={dur}
          step={100}
          value={pos}
          onChange={(e) => seek(startMs + Number(e.target.value))}
          className="min-w-0 flex-1 accent-[#7c5cff]"
        />
        <span className="w-20 shrink-0 text-right font-mono text-[11px] text-muted">
          {fmt(pos)} / {fmt(dur)}
        </span>
      </div>
    </div>
  );
}

/** Cover-scale the source rect into a full-width band, centre-cropping like ffmpeg. */
function band(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, r: Rect, y: number, h: number, w: number) {
  let sx = r.x * v.videoWidth;
  let sy = r.y * v.videoHeight;
  let sw = r.w * v.videoWidth;
  let sh = r.h * v.videoHeight;
  const target = w / h;
  if (sw / sh > target) {
    const nw = sh * target;
    sx += (sw - nw) / 2;
    sw = nw;
  } else {
    const nh = sw / target;
    sy += (sh - nh) / 2;
    sh = nh;
  }
  ctx.drawImage(v, sx, sy, sw, sh, 0, y, w, h);
}

/** White heavy text with a thick black outline, centred on the band boundary, max 2 lines. */
function drawHeadline(ctx: CanvasRenderingContext2D, text: string, w: number, y: number) {
  const size = 78 * (w / 1080);
  ctx.font = `900 ${size}px Montserrat, "Arial Black", Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const maxW = w - 140 * (w / 1080);
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  const shown = lines.slice(0, 2);
  const lh = size * 1.1;
  shown.forEach((line, i) => {
    const ly = y + (i - (shown.length - 1) / 2) * lh;
    ctx.lineJoin = "round";
    ctx.lineWidth = 18 * (w / 1080);
    ctx.strokeStyle = "#000";
    ctx.strokeText(line, w / 2, ly);
    ctx.fillStyle = "#fff";
    ctx.fillText(line, w / 2, ly);
  });
}

/** Caption position inside the gameplay band, in 1920-canvas units. Mirrors captions.BuildASSWith. */
export function stackCaptionStyle(st: StyleConfig, ch: number, topH: number, botH: number): StyleConfig {
  const unit = 1920 / ch;
  if (st.position === "middle") return { ...st, position: "bottom", marginV: (botH / 2) * unit };
  if (st.position === "top") return { ...st, position: "top", marginV: (topH + (st.marginV * botH) / 1920 + 140) * unit };
  return { ...st, marginV: ((st.marginV * botH) / 1920) * 1.4 * unit };
}
