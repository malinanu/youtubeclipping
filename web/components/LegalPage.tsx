import Link from "next/link";
import type { ReactNode } from "react";

export const LEGAL_CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_CONTACT_EMAIL || "mjjayaweera@gmail.com";

export const LEGAL_UPDATED_DATE = "December 3, 2026";

const NAV_ITEMS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/data-deletion", label: "Data Deletion" },
] as const;

/** Shared layout shell for public legal & compliance pages. */
export function LegalPage({
  title,
  currentPath,
  children,
}: {
  title: string;
  currentPath: (typeof NAV_ITEMS)[number]["href"];
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <Link href="/login" className="flex items-center gap-2 text-lg font-bold">
            <span className="grid h-8 w-8 place-items-center rounded-md bg-accent text-white">
              ✂
            </span>
            ClipForge
          </Link>
          <nav aria-label="Legal navigation" className="flex flex-wrap items-center gap-4 text-sm">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={
                  item.href === currentPath
                    ? "font-medium text-accent"
                    : "text-muted hover:text-[#e7e9ef]"
                }
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </header>

        <main className="card space-y-6 p-6 sm:p-8">
          <div className="space-y-1 border-b border-line pb-4">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="text-xs text-muted">Last updated: {LEGAL_UPDATED_DATE}</p>
          </div>
          <div className="space-y-5 text-sm leading-relaxed text-[#cfd4e2] [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-[#e7e9ef] [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
            {children}
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>ClipForge</span>
          <span>
            Questions? Contact{" "}
            <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="underline hover:text-[#e7e9ef]">
              {LEGAL_CONTACT_EMAIL}
            </a>
          </span>
        </footer>
      </div>
    </div>
  );
}
