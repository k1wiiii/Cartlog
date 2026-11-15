import type { ComponentProps, ReactNode } from "react";

// Small shared building blocks: large tap targets and readable text.

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl bg-white p-6 shadow-sm ring-1 ring-black/5 ${className}`}>{children}</div>
  );
}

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

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: { variant?: "primary" | "secondary" } & ComponentProps<"button">) {
  const styles =
    variant === "primary"
      ? "bg-emerald-700 text-white hover:bg-emerald-800 disabled:bg-emerald-700/60"
      : "bg-white text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50 disabled:opacity-60";
  return (
    <button
      {...props}
      className={`inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function Alert({ tone, children }: { tone: "error" | "success"; children: ReactNode }) {
  const styles =
    tone === "error"
      ? "bg-red-50 text-red-800 ring-red-200"
      : "bg-emerald-50 text-emerald-900 ring-emerald-200";
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-base ring-1 ${styles}`}>
      {children}
    </p>
  );
}
