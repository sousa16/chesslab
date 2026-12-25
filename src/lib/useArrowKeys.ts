"use client";

import { useEffect, useRef } from "react";

/**
 * Left/Right arrow keys → back/forward. Ignored while typing in a field and
 * with modifier keys held. Callbacks are read from a ref, so passing fresh
 * closures each render is fine.
 */
export function useArrowKeys(
  onLeft: (() => void) | undefined,
  onRight: (() => void) | undefined,
  enabled = true,
) {
  const handlers = useRef({ onLeft, onRight });
  useEffect(() => {
    handlers.current = { onLeft, onRight };
  });

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      ) {
        return;
      }
      const fn =
        e.key === "ArrowLeft" ? handlers.current.onLeft : handlers.current.onRight;
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}
