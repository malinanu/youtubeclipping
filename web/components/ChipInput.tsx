"use client";

import { useId, useState } from "react";
import { X } from "lucide-react";

/**
 * Chip/tag input: Enter, comma or Tab adds a chip; Backspace on an empty field removes the last one;
 * pasting "a, b, c" adds several. `clean` normalises each value (return "" to reject).
 */
export function ChipInput({
  label,
  values,
  onChange,
  prefix = "",
  placeholder,
  clean = (s) => s.trim(),
  aside,
  hint,
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  prefix?: string;
  placeholder?: string;
  clean?: (s: string) => string;
  aside?: React.ReactNode;
  hint?: React.ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState("");

  const add = (raw: string) => {
    const next = [...values];
    for (const part of raw.split(",")) {
      const v = clean(part);
      if (v && !next.some((x) => x.toLowerCase() === v.toLowerCase())) next.push(v);
    }
    if (next.length !== values.length) onChange(next);
    setText("");
  };

  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <label htmlFor={id} className="label mb-0">
          {label}
        </label>
        {aside}
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-line bg-bg px-2 py-1.5 focus-within:border-accent">
        {values.map((v, i) => (
          <span key={v} className="flex items-center gap-1 rounded-full bg-panel2 py-0.5 pl-2.5 pr-1 text-sm">
            {prefix}
            {v}
            <button
              type="button"
              className="rounded-full p-0.5 text-muted hover:bg-line hover:text-white"
              aria-label={`Remove ${prefix}${v}`}
              onClick={() => onChange(values.filter((_, j) => j !== i))}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          className="min-w-32 flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-muted/60"
          value={text}
          placeholder={values.length ? "" : placeholder}
          onChange={(e) => {
            const v = e.target.value;
            if (v.includes(",")) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === "Tab") && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => text.trim() && add(text)}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            if (t.includes(",") || t.includes("\n")) {
              e.preventDefault();
              add(t.replace(/\n/g, ","));
            }
          }}
        />
      </div>
      {hint && <div className="mt-1 text-[11px] text-muted">{hint}</div>}
    </div>
  );
}
