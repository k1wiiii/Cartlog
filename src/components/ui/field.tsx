import type { ComponentProps } from "react";

// Labelled text input with a large tap target and optional hint text.
export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-base font-medium text-stone-800">{label}</span>
      <input
        {...input}
        className="block min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
      />
      {hint ? <span className="mt-1 block text-sm text-stone-500">{hint}</span> : null}
    </label>
  );
}
