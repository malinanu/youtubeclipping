"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Aspect, ClipLayout, Rect, StyleConfig, TrackBox, TrackPoint, Word } from "@/lib/api";
import { CaptionPreview, canvasSize } from "@/components/CaptionPreview";
import { bandAspects, clampRect, cropXForU, uAt } from "@/lib/framing";

export type PlayerHandle = {
  seek: (ms: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /** Plays [startMs, endMs) once and pauses at the end. */
  playRange: (startMs: number, endMs: number) => void;
  time: () => number;
  /** The underlying <video>, for canvas previews. */
  element: () => HTMLVideoElement | null;
};

type Props = {
  src: string;
  onTime: (ms: number) => void;
  overlay?: {
    aspect: Aspect;
    cropX: number;
    onCropX: (x: number) => void;
    captions: { words: Word[]; style: StyleConfig } | null;
    active: boolean; // playhead inside the clip
    /** When set, the frame follows this subject path instead of cropX. */
    track?: TrackPoint[];
    /** Stack layout: show the facecam and gameplay boxes for editing instead of the crop frame. */
    layout?: ClipLayout;
    onLayout?: (l: ClipLayout) => void;
  } | null;
  /** Pick mode: the user drags a box around the subject on the current frame. */
  pick?: { onBox: (box: TrackBox, atMs: number) => void; onCancel: () => void } | null;
};

export const Player = forwardRef<PlayerHandle, Props>(function Player({ src, onTime, overlay, pick }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stopAt = useRef<number | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0, vw: 16, vh: 9 });
  const [t, setT] = useState(0);

  useImperativeHandle(ref, () => ({
    seek: (ms) => {
      if (video.current) video.current.currentTime = Math.max(0, ms / 1000);
    },
    play: () => void video.current?.play(),
    pause: () => video.current?.pause(),
    toggle: () => {
      const v = video.current;
      if (!v) return;
      if (v.paused) void v.play();
      else v.pause();
    },
    playRange: (s, e) => {
      const v = video.current;
      if (!v) return;
      stopAt.current = e;
      v.currentTime = s / 1000;
      void v.play();
    },
    time: () => (video.current?.currentTime || 0) * 1000,
    element: () => video.current,
  }));

  // Smooth time updates via rAF while playing (timeupdate is only ~4Hz).
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      const v = video.current;
      if (v) {
        const ms = v.currentTime * 1000;
        if (Math.abs(ms - last) > 30) {
          last = ms;
          setT(ms);
          onTime(ms);
        }
        if (stopAt.current !== null && ms >= stopAt.current) {
          v.pause();
          stopAt.current = null;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [onTime]);

  const measure = useCallback(() => {
    const b = box.current;
    const v = video.current;
    if (!b) return;
    setSize({ w: b.clientWidth, h: b.clientHeight, vw: v?.videoWidth || 16, vh: v?.videoHeight || 9 });
  }, []);
  useEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [measure]);

  // Displayed video rect inside the box (object-contain).
  const scale = Math.min(size.w / size.vw, size.h / size.vh) || 0;
  const dispW = size.vw * scale;
  const dispH = size.vh * scale;
  const offX = (size.w - dispW) / 2;
  const offY = (size.h - dispH) / 2;

  const tracked = !!overlay?.track?.length;
  const stackLayout = overlay?.layout?.mode === "stack" && overlay.aspect !== "16:9" ? overlay.layout : null;
  let crop: { x: number; y: number; w: number; h: number } | null = null;
  if (overlay && scale > 0 && !stackLayout) {
    const [cw, ch] = canvasSize(overlay.aspect);
    const target = cw / ch;
    const src = size.vw / size.vh;
    if (src > target) {
      const h = dispH;
      const w = h * target;
      const cx = tracked ? cropXForU(uAt(overlay.track!, t), w / dispW) : overlay.cropX;
      crop = { x: offX + (dispW - w) * cx, y: offY, w, h };
    } else {
      const w = dispW;
      const h = w / target;
      crop = { x: offX, y: offY + (dispH - h) / 2, w, h };
    }
  }

  const drag = useRef<{ startX: number; startCrop: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!overlay || !crop || tracked || dispW - crop.w < 1) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { startX: e.clientX, startCrop: overlay.cropX };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !overlay || !crop) return;
    const range = dispW - crop.w;
    const nx = drag.current.startCrop + (e.clientX - drag.current.startX) / range;
    overlay.onCropX(Math.round(Math.min(1, Math.max(0, nx)) * 1000) / 1000);
  };

  // Pick mode: drag a rectangle (or click) on the displayed video.
  const [sel, setSel] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  useEffect(() => {
    if (!pick) {
      setSel(null);
      return;
    }
    video.current?.pause();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && pick.onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pick]);
  const local = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const x = Math.min(offX + dispW, Math.max(offX, e.clientX - r.left));
    const y = Math.min(offY + dispH, Math.max(offY, e.clientY - r.top));
    return { x, y };
  };
  const finishPick = () => {
    if (!pick || !sel || dispW <= 0) return;
    let { x0, y0, x1, y1 } = sel;
    if (Math.abs(x1 - x0) < 8 || Math.abs(y1 - y0) < 8) {
      // A click: use a default box around the point.
      const half = dispH * 0.08;
      x0 = Math.max(offX, x1 - half);
      x1 = Math.min(offX + dispW, x1 + half);
      y0 = Math.max(offY, y1 - half);
      y1 = Math.min(offY + dispH, y1 + half);
    }
    const bx = (Math.min(x0, x1) - offX) / dispW;
    const by = (Math.min(y0, y1) - offY) / dispH;
    const bw = Math.abs(x1 - x0) / dispW;
    const bh = Math.abs(y1 - y0) / dispH;
    setSel(null);
    pick.onBox({ x: bx, y: by, w: bw, h: bh }, (video.current?.currentTime || 0) * 1000);
  };

  return (
    <div ref={box} className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
      <video
        ref={video}
        src={src}
        className="absolute inset-0 h-full w-full object-contain"
        controls
        preload="metadata"
        playsInline
        onLoadedMetadata={measure}
      />
      {crop && overlay && (
        <div
          className="absolute cursor-ew-resize border-2 border-accent2/80"
          style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)}
          title={tracked ? "Following the tracked subject" : "Drag to reframe"}
        >
          {overlay.active && overlay.captions && (
            <CaptionPreview words={overlay.captions.words} t={t} style={overlay.captions.style} aspect={overlay.aspect} frameH={crop.h} />
          )}
        </div>
      )}
      {stackLayout && scale > 0 && overlay?.onLayout && (
        <StackBoxes layout={stackLayout} aspect={overlay.aspect} area={{ x: offX, y: offY, w: dispW, h: dispH }} onChange={overlay.onLayout} />
      )}
      {pick && (
        <div
          className="absolute inset-0 z-10 cursor-crosshair"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            const p = local(e);
            setSel({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
          }}
          onPointerMove={(e) => {
            if (!sel) return;
            const p = local(e);
            setSel({ ...sel, x1: p.x, y1: p.y });
          }}
          onPointerUp={finishPick}
        >
          <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-md bg-black/80 px-3 py-1.5 text-xs text-white">
            Drag a box around the subject · Esc to cancel
          </div>
          {sel && (
            <div
              className="pointer-events-none absolute border-2 border-accent bg-accent/15"
              style={{
                left: Math.min(sel.x0, sel.x1),
                top: Math.min(sel.y0, sel.y1),
                width: Math.abs(sel.x1 - sel.x0),
                height: Math.abs(sel.y1 - sel.y0),
              }}
            />
          )}
        </div>
      )}
    </div>
  );
});

/** Two draggable, resizable boxes (facecam, gameplay) over the displayed video. */
function StackBoxes({
  layout,
  aspect,
  area,
  onChange,
}: {
  layout: ClipLayout;
  aspect: Aspect;
  area: { x: number; y: number; w: number; h: number };
  onChange: (l: ClipLayout) => void;
}) {
  const drag = useRef<{ key: "cam" | "game"; mode: "move" | "resize"; x: number; y: number; r: Rect } | null>(null);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const start = (key: "cam" | "game", mode: "move" | "resize") => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { key, mode, x: e.clientX, y: e.clientY, r: layout[key] };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / area.w;
    const dy = (e.clientY - d.y) / area.h;
    let r: Rect;
    if (d.mode === "move") {
      r = { ...d.r, x: clamp(d.r.x + dx, 0, 1 - d.r.w), y: clamp(d.r.y + dy, 0, 1 - d.r.h) };
    } else {
      // Resize keeps the band's shape, so the box is exactly what the clip shows.
      const [top, bot] = bandAspects(aspect, layout.split);
      const k = area.w / area.h / (d.key === "cam" ? top : bot); // h = w * k (normalized)
      let w = Math.max((d.r.w + dx + (d.r.h + dy) / k) / 2, 0.05);
      w = Math.min(w, 1 - d.r.x, (1 - d.r.y) / k);
      r = { ...d.r, w, h: w * k };
    }
    onChange({ ...layout, [d.key]: clampRect(r) });
  };
  const end = () => (drag.current = null);
  const box = (key: "cam" | "game", label: string, color: string) => {
    const r = layout[key];
    return (
      <div
        key={key}
        className="absolute cursor-move"
        style={{
          left: area.x + r.x * area.w,
          top: area.y + r.y * area.h,
          width: r.w * area.w,
          height: r.h * area.h,
          border: `2px solid ${color}`,
          background: `${color}14`,
        }}
        onPointerDown={start(key, "move")}
        onPointerMove={move}
        onPointerUp={end}
        title={`Drag to move the ${label.toLowerCase()} area; drag the corner to resize`}
      >
        <span className="absolute left-0 top-0 rounded-br px-1.5 py-0.5 text-[11px] font-semibold text-black" style={{ background: color }}>
          {label}
        </span>
        <span
          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-black"
          style={{ background: color }}
          onPointerDown={start(key, "resize")}
          onPointerMove={move}
          onPointerUp={end}
          aria-label={`Resize ${label}`}
        />
      </div>
    );
  };
  return (
    <>
      {box("game", "Gameplay", "#a78bfa")}
      {box("cam", "Facecam", "#22d3ee")}
    </>
  );
}
