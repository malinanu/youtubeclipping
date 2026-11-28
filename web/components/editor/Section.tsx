import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/util";

/** A titled card that groups related controls in the clip editor. */
export function Section({
  title,
  icon: Icon,
  aside,
  tone = "default",
  children,
}: {
  title: string;
  icon?: LucideIcon;
  aside?: React.ReactNode;
  tone?: "default" | "danger";
  children: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-lg border p-3", tone === "danger" ? "border-red-900/50 bg-red-950/10" : "border-line bg-panel2/40")}>
      <header className="mb-3 flex items-center gap-2">
        {Icon && <Icon size={14} className={tone === "danger" ? "text-red-400" : "text-accent2"} aria-hidden />}
        <h3 className={cn("text-xs font-semibold uppercase tracking-wide", tone === "danger" ? "text-red-300" : "text-white/90")}>{title}</h3>
        {aside && <div className="ml-auto">{aside}</div>}
      </header>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
