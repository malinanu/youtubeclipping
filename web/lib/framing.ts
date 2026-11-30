import type { ClipLayout, Rect, TrackPoint } from "@/lib/api";

// Mirrors api/internal/media (CropWidthFraction, CropXForU, TrackU).

/** Share of the source width the output crop covers (1 = no horizontal crop). */
export function cropWidthFraction(outW: number, outH: number, srcW: number, srcH: number): number {
  if (outH <= 0 || srcH <= 0 || srcW <= 0) return 1;
  return Math.min(1, outW / outH / (srcW / srcH));
}

/** Crop focus (0..1) that centres a subject at u (0..1 of source width). */
export function cropXForU(u: number, r: number): number {
  if (r >= 1) return 0.5;
  return Math.min(1, Math.max(0, (u - r / 2) / (1 - r)));
}

/** Subject centre at absolute time ms; holds the ends. */
export function uAt(pts: TrackPoint[], ms: number): number {
  if (!pts.length) return 0.5;
  if (ms <= pts[0].t) return pts[0].u;
  for (let i = 1; i < pts.length; i++) {
    if (ms <= pts[i].t) {
      const a = pts[i - 1];
      const b = pts[i];
      return b.t === a.t ? b.u : a.u + ((b.u - a.u) * (ms - a.t)) / (b.t - a.t);
    }
  }
  return pts[pts.length - 1].u;
}

// Mirrors media.StackHeights / DefaultClipLayout.

/** Top (cam) and bottom (game) band heights of a stack layout; top is even. */
export function stackHeights(outH: number, split: number): [number, number] {
  const top = Math.round((outH * split) / 2) * 2;
  return [top, outH - top];
}

export function defaultStackLayout(): ClipLayout {
  return { mode: "stack", cam: { x: 0, y: 0, w: 0.28, h: 0.36 }, game: { x: 0, y: 0, w: 1, h: 1 }, split: 0.38, headline: { enabled: true, text: "" } };
}

export const isStack = (l?: ClipLayout | null) => l?.mode === "stack";

const OUT: Record<string, [number, number]> = { "9:16": [1080, 1920], "1:1": [1080, 1080], "16:9": [1920, 1080] };

/** Pixel width/height ratios of the top (cam) and bottom (game) bands. */
export function bandAspects(aspect: string, split: number): [number, number] {
  const [w, h] = OUT[aspect] ?? OUT["9:16"];
  const [top, bot] = stackHeights(h, split);
  return [w / top, w / bot];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Keep a normalized rect inside the frame (size first, then position). */
export function clampRect(r: Rect): Rect {
  const w = Math.min(1, Math.max(0.05, r.w));
  const h = Math.min(1, Math.max(0.05, r.h));
  return { x: r3(Math.min(1 - w, Math.max(0, r.x))), y: r3(Math.min(1 - h, Math.max(0, r.y))), w: r3(w), h: r3(h) };
}

/**
 * Size a box to the exact shape of its band (target = band w/h in pixels;
 * src = source video w/h), keeping its centre and area. With the exact shape,
 * the boxes on the source show exactly what ends up in the clip.
 */
export function fitRect(r: Rect, target: number, src: number): Rect {
  // In normalized units a box with pixel ratio `target` has h = w * src / target.
  const k = src / target;
  let w = Math.sqrt(Math.max(r.w * r.h, 0.0025) / k);
  let h = w * k;
  if (h > 1) [h, w] = [1, 1 / k];
  if (w > 1) [w, h] = [1, k];
  return clampRect({ x: r.x + r.w / 2 - w / 2, y: r.y + r.h / 2 - h / 2, w, h });
}

/** The largest band-shaped gameplay box, centred, nudged sideways off the facecam when it fits. */
export function defaultGameRect(cam: Rect, target: number, src: number): Rect {
  const k = src / target;
  let w = 1 / k;
  let h = 1;
  if (w > 1) [w, h] = [1, k];
  let x = 0.5 - w / 2;
  const camLeft = cam.x + cam.w / 2 < 0.5;
  if (camLeft && cam.x + cam.w > x && cam.x + cam.w + w <= 1) x = cam.x + cam.w;
  if (!camLeft && cam.x < x + w && cam.x - w >= 0) x = cam.x - w;
  return clampRect({ x, y: 0.5 - h / 2, w, h });
}

/** Fit both boxes of a stack layout to their band shapes. */
export function fitStackLayout(l: ClipLayout, aspect: string, src: number): ClipLayout {
  const [top, bot] = bandAspects(aspect, l.split);
  return { ...l, cam: fitRect(l.cam, top, src), game: fitRect(l.game, bot, src) };
}

/** A fresh stack layout for a source of ratio `src`: corner facecam, gameplay beside it. */
export function newStackLayout(aspect: string, src: number): ClipLayout {
  const base = defaultStackLayout();
  const [top, bot] = bandAspects(aspect, base.split);
  const cam = fitRect(base.cam, top, src);
  return { ...base, cam: { ...cam, x: 0, y: 0 }, game: defaultGameRect({ ...cam, x: 0, y: 0 }, bot, src) };
}
