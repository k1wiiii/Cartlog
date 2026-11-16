"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, LogOut, MessageSquare, RotateCcw, UserPlus, Users } from "lucide-react";
import { Toast } from "@/components/ui";
import { FeedbackDialog } from "@/features/feedback/feedback-dialog";
import { switchHousehold } from "@/features/household/active-household";
import { JoinHouseholdDialog } from "@/features/household/join-household-dialog";

// The household's name in the header, opening a small menu: switch between
// the person's households, manage this one, join another, give feedback, or
// sign out. signOut is the existing Server Action, passed in from the
// (server) layout. Switching only asks the server; it checks the person is a
// member before remembering the choice.
export function HouseholdMenu({
  householdName,
  role,
  activeId,
  households,
  signOut,
}: {
  householdName: string;
  role: "admin" | "member";
  activeId: string;
  households: Array<{ id: string; name: string }>;
  signOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [switching, startSwitch] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const switchTo = (householdId: string) => {
    setOpen(false);
    if (householdId === activeId) return;
    setError(null);
    startSwitch(async () => {
      const result = await switchHousehold({ householdId });
      if (!result.ok) setError(result.error);
    });
  };
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close on a click outside, or on Escape (focus goes back to the button).
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item =
    "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-base text-stone-800 hover:bg-stone-100 focus-visible:bg-stone-100";

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 max-w-full items-center gap-1.5 rounded-xl px-3 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
      >
        <span className={`truncate ${switching ? "opacity-50" : ""}`}>{householdName}</span>
        <ChevronDown aria-hidden className={`size-4 shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={householdName}
          className="absolute right-0 z-20 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl bg-white p-2 shadow-lg ring-1 ring-black/10"
        >
          <p className="truncate px-3 pt-1 pb-2 text-sm text-stone-500">
            {householdName} · {role === "admin" ? "Admin" : "Member"}
          </p>
          {households.length > 1 && (
            <div role="group" aria-label="Your households" className="mb-1 border-b border-stone-200 pb-1">
              {households.map((h) => {
                const active = h.id === activeId;
                return (
                  <button
                    key={h.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`${item} ${active ? "font-semibold" : ""}`}
                    onClick={() => switchTo(h.id)}
                  >
                    <Check aria-hidden className={`size-5 shrink-0 text-emerald-700 ${active ? "" : "invisible"}`} />
                    <span className="truncate">{h.name}</span>
                  </button>
                );
              })}
            </div>
          )}
          <Link href="/household" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <Users aria-hidden className="size-5 text-stone-500" />
            Manage household
          </Link>
          <Link href="/trash" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <RotateCcw aria-hidden className="size-5 text-stone-500" />
            Recently deleted
          </Link>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setFeedbackOpen(true);
            }}
          >
            <MessageSquare aria-hidden className="size-5 text-stone-500" />
            Give feedback
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setJoinOpen(true);
            }}
          >
            <UserPlus aria-hidden className="size-5 text-stone-500" />
            Join another household
          </button>
          <form action={signOut}>
            <button type="submit" role="menuitem" className={item}>
              <LogOut aria-hidden className="size-5 text-stone-500" />
              Sign out
            </button>
          </form>
        </div>
      )}

      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <JoinHouseholdDialog open={joinOpen} onClose={() => setJoinOpen(false)} />
      {error && <Toast message={error} tone="error" onClose={() => setError(null)} />}
    </div>
  );
}
