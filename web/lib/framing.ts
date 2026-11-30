import type { ClipLayout, TrackPoint } from "@/lib/api";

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
