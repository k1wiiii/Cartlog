import type { ComponentProps } from "react";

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
