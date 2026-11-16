"use client";

import { useId } from "react";
import { ArrowUpDown } from "lucide-react";

// A compact "Sort" control: one line, the phone's own picker when tapped
// (a native <select>, so it's touch-friendly and accessible as is).
export function SortSelect<T extends string>({
  value,
  options,
  onChange,
  label = "Sort",
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label?: string;
}) {
  const id = useId();
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <label htmlFor={id} className="flex items-center gap-1 text-sm text-stone-500">
        <ArrowUpDown aria-hidden className="size-4" />
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="min-h-9 rounded-lg bg-white py-1 pl-2 pr-7 text-sm font-medium text-stone-800 ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
