"use client";

import { useEffect, useRef, useState } from "react";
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
}: {
  getVideo: () => HTMLVideoElement | null;
  layout: ClipLayout;
  aspect: Aspect;
  headline: string;
  captions: { words: Word[]; style: StyleConfig } | null;
  t: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [cw, ch] = canvasSize(aspect);
  const [topH, botH] = stackHeights(ch, layout.split);
  const [box, setBox] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);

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
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getVideo, layout, headline, cw, ch, topH, botH]);

  // Captions sit in the gameplay band (same rule as the Go renderer).
  const capStyle = captions ? stackCaptionStyle(captions.style, ch, topH, botH) : null;

  return (
    <div ref={wrap} className="relative mx-auto overflow-hidden rounded-lg border border-line bg-black" style={{ aspectRatio: `${cw} / ${ch}`, height: 360 }}>
      <canvas ref={ref} width={cw} height={ch} className="absolute inset-0 h-full w-full" aria-label="Preview of the stacked clip" />
      {captions && capStyle && box > 0 && <CaptionPreview words={captions.words} t={t} style={capStyle} aspect={aspect} frameH={box} />}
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
