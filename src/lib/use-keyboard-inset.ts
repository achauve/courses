"use client";

import { useEffect, type RefObject } from "react";

/**
 * Keeps `--keyboard-inset` on the element: the height at the bottom of the
 * page that the on-screen keyboard covers, for a panel fixed there. The iPhone
 * lays the page out as if the keyboard were not there: a panel at the bottom
 * stays behind it, buttons included. Zero without a keyboard.
 *
 * Written on the element rather than kept in a state: it follows the keyboard
 * and the scroll of the page under it, frame by frame.
 */
export function useKeyboardInset(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      // Zoomed in with two fingers, the page is covered by nothing.
      const covered =
        viewport.scale > 1.01
          ? 0
          : document.documentElement.clientHeight -
            viewport.height -
            viewport.offsetTop;
      ref.current?.style.setProperty(
        "--keyboard-inset",
        `${Math.max(0, Math.round(covered))}px`,
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [ref]);
}
