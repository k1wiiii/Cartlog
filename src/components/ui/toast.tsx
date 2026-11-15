"use client";

import { useEffect } from "react";

// A short message at the bottom of the screen that goes away by itself.
// Screen readers announce it (role="alert").
export function Toast({
  message,
  onClose,
  tone = "error",
  durationMs = 5000,
}: {
  message: string;
  onClose: () => void;
  tone?: "error" | "info";
  durationMs?: number;
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, durationMs);
    return () => clearTimeout(timer);
  }, [message, onClose, durationMs]);

  const colours = tone === "error" ? "bg-red-700 text-white" : "bg-stone-800 text-white";
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        role="alert"
        className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl px-4 py-3 shadow-lg ${colours}`}
      >
        <p className="flex-1 text-base font-medium">{message}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl hover:bg-white/15"
        >
          ×
        </button>
      </div>
    </div>
  );
}
