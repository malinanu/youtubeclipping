import { cn } from "@/lib/util";

/** Character counter that turns amber near the soft limit and red over the hard limit. Fixed width: no layout shift. */
export function Counter({ n, max, warn }: { n: number; max: number; warn?: number }) {
  const tone = n > max ? "text-red-400" : warn !== undefined && n > warn ? "text-amber-300" : "text-muted";
  return (
    <span className={cn("ml-auto inline-block min-w-[4.5rem] text-right font-mono text-[11px] tabular-nums", tone)} aria-live="polite">
      {n}/{max}
    </span>
  );
}

/** Counts characters the way YouTube does (code points, not UTF-16 units). */
export const charCount = (s: string) => Array.from(s).length;
