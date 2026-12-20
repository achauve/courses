"use client";

import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";

import { CODE_LENGTH } from "@/lib/auth/protocol";
import { cn } from "@/lib/utils";

type CodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** Called with the six digits as soon as the last one is typed. */
  onComplete: (code: string) => void;
  state?: "default" | "error" | "off";
  labelledBy: string;
  describedBy?: string;
};

const digitsOf = (text: string) =>
  text.replace(/\D/g, "").slice(0, CODE_LENGTH);

/**
 * Six boxes of one digit. The first one declares `one-time-code`, so that
 * iOS offers the code it received; a code pasted or filled in any box spreads
 * over the six.
 */
export function CodeInput({
  value,
  onChange,
  onComplete,
  state = "default",
  labelledBy,
  describedBy,
}: CodeInputProps) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (index: number) =>
    boxes.current[Math.min(Math.max(index, 0), CODE_LENGTH - 1)]?.focus();

  function update(next: string, focusAt: number) {
    const digits = digitsOf(next);
    onChange(digits);
    focus(focusAt);
    if (digits.length === CODE_LENGTH) onComplete(digits);
  }

  function typed(index: number, text: string) {
    const digits = text.replace(/\D/g, "");
    if (digits === "") return;
    // Several digits at once: a code filled by the system or pasted.
    if (digits.length > 1) {
      update(digits, digits.length);
      return;
    }
    const chars = value.padEnd(index, " ").split("");
    chars[index] = digits;
    update(chars.join("").replace(/ /g, ""), index + 1);
  }

  function keyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace") {
      event.preventDefault();
      if (value[index] !== undefined) {
        update(value.slice(0, index) + value.slice(index + 1), index);
      } else {
        update(value.slice(0, index - 1), index - 1);
      }
    } else if (event.key === "ArrowLeft") {
      focus(index - 1);
    } else if (event.key === "ArrowRight") {
      focus(index + 1);
    }
  }

  function pasted(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const digits = digitsOf(event.clipboardData.getData("text"));
    if (digits !== "") update(digits, digits.length);
  }

  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="grid grid-cols-6 gap-2"
    >
      {Array.from({ length: CODE_LENGTH }, (_, index) => (
        <input
          key={index}
          ref={(element) => {
            boxes.current[index] = element;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={index === 0 ? CODE_LENGTH : 1}
          aria-label={`Chiffre ${index + 1} sur ${CODE_LENGTH}`}
          aria-invalid={state === "error" || undefined}
          disabled={state === "off"}
          value={value[index] ?? ""}
          onChange={(event) => typed(index, event.target.value)}
          onKeyDown={(event) => keyDown(index, event)}
          onPaste={pasted}
          onFocus={(event) => event.target.select()}
          className={cn(
            "h-14 w-full min-w-0 rounded-lg border border-input bg-card p-0 text-center text-2xl font-semibold text-foreground tabular-nums outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring",
            state === "error" &&
              "border-destructive ring-1 ring-destructive focus-visible:border-destructive",
            state === "off" && "border-border bg-muted text-muted-foreground",
          )}
        />
      ))}
    </div>
  );
}
