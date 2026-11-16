import { useId, type ComponentProps, type ReactNode } from "react";

// Labelled text input with a large tap target, plus an optional hint, error,
// or "please check" warning (amber) with a "Looks right" button.
export function Field({
  label,
  hint,
  error,
  warning,
  onConfirm,
  after,
  inputClassName = "",
  className = "",
  id: idProp,
  ...input
}: {
  label: string;
  hint?: string;
  error?: string;
  warning?: string; // e.g. a value the receipt scan couldn't read
  onConfirm?: () => void; // shows a "Looks right" button next to the warning
  after?: ReactNode; // shown over/under the input, e.g. a button and a suggestion list
  inputClassName?: string;
} & ComponentProps<"input">) {
  const autoId = useId();
  const id = idProp ?? `${autoId}-input`;
  const messageId = `${id}-msg`;
  const tone = error ? "error" : warning ? "warning" : "normal";
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-base font-medium text-stone-800">
        {label}
        {tone === "warning" ? <span className="sr-only"> (please check)</span> : null}
      </label>
      <div className="relative">
      <input
        {...input}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || warning || hint ? messageId : undefined}
        className={`block min-h-12 w-full rounded-xl border px-4 text-base text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 ${
          tone === "error"
            ? "border-red-500 bg-white focus:border-red-600 focus:ring-red-600/30"
            : tone === "warning"
              ? "border-amber-500 bg-amber-50 ring-1 ring-amber-400 focus:border-amber-600 focus:ring-amber-500/40"
              : "border-stone-300 bg-white focus:border-emerald-600 focus:ring-emerald-600/30"
        } ${inputClassName}`}
      />
      {after}
      </div>
      {tone === "error" ? (
        <span id={messageId} className="mt-1 block text-sm font-medium text-red-700">
          {error}
        </span>
      ) : tone === "warning" ? (
        <span className="mt-1 flex flex-wrap items-center gap-x-2">
          <span id={messageId} className="text-sm font-medium text-amber-800">
            ⚠️ {warning}
          </span>
          {onConfirm ? (
            <button
              type="button"
              onClick={onConfirm}
              className="min-h-11 rounded-lg px-2 text-sm font-semibold text-amber-900 underline"
            >
              Looks right
            </button>
          ) : null}
        </span>
      ) : hint ? (
        <span id={messageId} className="mt-1 block text-sm text-stone-500">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
