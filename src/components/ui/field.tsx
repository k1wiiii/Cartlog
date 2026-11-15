import { useId, type ComponentProps } from "react";

// Labelled text input with a large tap target, optional hint and error.
export function Field({
  label,
  hint,
  error,
  className = "",
  ...input
}: { label: string; hint?: string; error?: string } & ComponentProps<"input">) {
  const id = useId();
  const messageId = `${id}-msg`;
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-base font-medium text-stone-800">{label}</span>
      <input
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? messageId : undefined}
        className={`block min-h-12 w-full rounded-xl border bg-white px-4 text-base text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 ${
          error
            ? "border-red-500 focus:border-red-600 focus:ring-red-600/30"
            : "border-stone-300 focus:border-emerald-600 focus:ring-emerald-600/30"
        }`}
      />
      {error ? (
        <span id={messageId} className="mt-1 block text-sm font-medium text-red-700">
          {error}
        </span>
      ) : hint ? (
        <span id={messageId} className="mt-1 block text-sm text-stone-500">
          {hint}
        </span>
      ) : null}
    </label>
  );
}
