"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";

// Swipe a row left to act on it (Home: "mark finished"). Plain pointer
// events, no library.
//
// Vertical scrolling is never blocked: the row has `touch-action: pan-y`, so
// the browser keeps every up/down pan for itself (and cancels our pointer
// when it scrolls), and we only follow sideways moves. A move counts as a
// swipe only once it's clearly more sideways than up/down.

export const SLOP_PX = 8; // movement before deciding which way the finger is going
export const SLIDE_MS = 220;

// Which way a gesture is going, once it has moved far enough to tell.
export function lockAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

// How far left a row must be pulled before letting go finishes it: 40% of
// the row, but never more than 120px (wide screens).
export function swipeThreshold(width: number): number {
  return Math.min(120, Math.max(0, width) * 0.4);
}

// Leftward pulls only, never past the row's own width.
export function clampOffset(dx: number, width: number): number {
  return Math.max(-width, Math.min(0, dx));
}

type Phase = "idle" | "dragging" | "settling" | "leaving";

export function useSwipeLeft({ enabled, onCommit }: { enabled: boolean; onCommit: () => void }) {
  const [offset, setOffset] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [width, setWidth] = useState(0); // the row being swiped
  const start = useRef<{ x: number; y: number; id: number; width: number; axis: "x" | "y" | null } | null>(null);
  const swiped = useRef(false); // swallow the click that follows a swipe
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const settle = useCallback(() => {
    setPhase("settling");
    setOffset(0);
    timer.current = setTimeout(() => setPhase("idle"), SLIDE_MS);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    // Phones and pens only: on a computer, the status buttons do the job and
    // a mouse drag should still select text.
    if (!enabled || e.pointerType === "mouse" || phase !== "idle") return;
    if ((e.target as HTMLElement).closest("[data-no-swipe]")) return; // e.g. the drag handle
    swiped.current = false;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, width: e.currentTarget.getBoundingClientRect().width, axis: null };
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const s = start.current;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    if (s.axis === null) {
      s.axis = lockAxis(dx, e.clientY - s.y);
      if (s.axis === "y") {
        start.current = null; // a scroll: leave it to the browser
        return;
      }
      if (s.axis === null) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId); // keep following it off the row
      } catch {
        // The pointer is already gone; pointerup/cancel will end the swipe.
      }
      setWidth(s.width);
      setPhase("dragging");
    }
    setOffset(clampOffset(dx, s.width));
  };

  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    const s = start.current;
    start.current = null;
    if (!s || e.pointerId !== s.id || s.axis !== "x") return;
    swiped.current = true;
    const dx = clampOffset(e.clientX - s.x, s.width);
    if (dx > -swipeThreshold(s.width)) return settle(); // not far enough: spring back
    // Far enough: slide all the way out, then act, then slide back in
    // showing the new state.
    setPhase("leaving");
    setOffset(-s.width);
    timer.current = setTimeout(() => {
      onCommit();
      settle();
    }, SLIDE_MS);
  };

  const onPointerCancel = () => {
    const s = start.current;
    start.current = null;
    if (s?.axis === "x") settle();
  };

  // A swipe that ends on a button mustn't also press it.
  const onClickCapture = (e: MouseEvent) => {
    if (!swiped.current) return;
    swiped.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const moving = phase !== "idle";
  const style: CSSProperties | undefined = moving
    ? {
        transform: `translateX(${offset}px)`,
        transition: phase === "dragging" ? "none" : `transform ${SLIDE_MS}ms ease-out`,
      }
    : undefined;

  return {
    offset,
    phase,
    // Spread onto the row.
    rowProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture },
    style,
    // Pulled far enough that letting go will act.
    armed: phase !== "idle" && width > 0 && offset <= -swipeThreshold(width),
  };
}
