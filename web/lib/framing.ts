import type { TrackPoint } from "@/lib/api";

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
