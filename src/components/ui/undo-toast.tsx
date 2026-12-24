"use client";

import { cn } from "cn";
import { useEffect, useRef, useState, type RefObject } from "react";

/** A message to show; a new `id` shows it again, even with the same text. */
export type UndoNotice = {
  id: number;
  message: string;
  /** Undoes what the message announces; no « Annuler » button without it. */
  onUndo?: () => void;
  /** Names the button of `onUndo` when it does something else: « Voir ». */
  actionLabel?: string;
};

type UndoToastProps = {
  notice: UndoNotice | null;
  onDismiss: () => void;
  /** How long the message stays, while nothing holds it. */
  duration?: number;
  /**
   * Leaves the focus where it is, for a gesture that keeps its element (a
   * cell of a table): the message is still announced.
   */
  keepFocus?: boolean;
  /** Where it sits instead, above a bar at the bottom (`.toast--bulk`). */
  className?: string;
};

/**
 * Temporary message at the bottom of the screen (design: `.toast`), above the
 * tab bar on mobile, at the bottom right on desktop. It announces itself to
 * screen readers, and goes after 5 seconds, or at once when it is pressed
 * outside of its button.
 *
 * It takes the focus when it appears: the element that had it is usually gone
 * (the dish just taken out of a meal). It never takes it from a text entry
 * (`isTextEntry`): the person is typing there already (ticket #174).
 *
 * It stays while the mouse is over it, or while the person has the focus in
 * it. The focus it took itself holds it only for who uses the keyboard: on a
 * phone, nothing would ever take that focus away (ticket #187).
 */
export function UndoToast({
  notice,
  onDismiss,
  duration = 5000,
  keepFocus = false,
  className,
}: UndoToastProps) {
  const byKeyboard = useKeyboardInUse();
  return (
    // The live region stays in the page, so that a new message is announced.
    <div
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-35 lg:right-6 lg:bottom-6 lg:left-auto lg:w-96",
        className,
      )}
    >
      {notice ? (
        <Toast
          key={notice.id}
          notice={notice}
          onDismiss={onDismiss}
          duration={duration}
          keepFocus={keepFocus}
          byKeyboard={byKeyboard}
        />
      ) : null}
    </div>
  );
}

/** Inputs that hold no text: a box just checked is not a text being typed. */
const NOT_TEXT = [
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
];

/** Where a person types: a text input, a text area, a combobox, editable text. */
function isTextEntry(element: Element | null): boolean {
  if (element === null) return false;
  if (element instanceof HTMLInputElement) {
    return !NOT_TEXT.includes(element.type);
  }
  return element.matches(
    'textarea, [role="combobox"], [contenteditable]:not([contenteditable="false"])',
  );
}

/**
 * Whether the person moves around with the keyboard, from their last gesture.
 * Typing in a field says nothing of it: the keyboard of a phone does it too.
 */
function useKeyboardInUse(): RefObject<boolean> {
  const inUse = useRef(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab" || !isTextEntry(document.activeElement)) {
        inUse.current = true;
      }
    };
    const onPointerDown = () => {
      inUse.current = false;
    };
    // While capturing: before the gesture that shows a message is handled.
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);
  return inUse;
}

/** One message: its own state starts again with each notice. */
function Toast({
  notice,
  onDismiss,
  duration,
  keepFocus,
  byKeyboard,
}: UndoToastProps & {
  notice: UndoNotice;
  duration: number;
  byKeyboard: RefObject<boolean>;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  /** The focus is in the message because the message took it. */
  const tookFocus = useRef(false);
  const held = hovered || focused;

  useEffect(() => {
    if (held) return;
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [held, duration, onDismiss]);

  useEffect(() => {
    if (keepFocus) return;
    // After the panel that was open has given the focus back.
    const timer = setTimeout(() => {
      // Read now, not when the message appeared: the person may have gone to
      // a field in between.
      if (isTextEntry(document.activeElement)) return;
      tookFocus.current = true;
      undoRef.current?.focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [keepFocus]);

  return (
    <div
      role="status"
      className="pointer-events-auto flex min-h-13 animate-in items-center gap-2 rounded-lg bg-foreground py-1 pr-1 pl-4 text-sm/5 text-background shadow-md duration-150 fade-in-0 slide-in-from-bottom-2"
      onClick={(event) => {
        // A shortcut, not one more control: Escape and the delay do the same.
        if (!undoRef.current?.contains(event.target as Node)) onDismiss();
      }}
      onPointerEnter={(event) => {
        // A finger does not hover: it presses, and the message goes.
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(!tookFocus.current || byKeyboard.current)}
      onBlur={(event) => {
        // The window was left, not the button: the focus comes back with it.
        if (document.activeElement === event.target) return;
        tookFocus.current = false;
        setFocused(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onDismiss();
        else setFocused(true);
      }}
    >
      <span className="flex-1 py-2">{notice.message}</span>
      {notice.onUndo ? (
        <button
          ref={undoRef}
          type="button"
          className="min-h-11 min-w-11 flex-none rounded-md px-3 font-semibold underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-background"
          onClick={() => {
            notice.onUndo?.();
            onDismiss();
          }}
        >
          {notice.actionLabel ?? "Annuler"}
        </button>
      ) : null}
    </div>
  );
}
