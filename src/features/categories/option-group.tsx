"use client";

import { cn } from "cn";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

/** `.opt`: a 32 px disc inside a 44 px target, ringed when chosen. */
const OPTION =
  "relative isolate grid size-11 place-items-center text-muted-foreground before:absolute before:inset-1.5 before:-z-10 before:rounded-full before:border before:border-input before:bg-card aria-checked:text-primary aria-checked:before:border-primary aria-checked:before:shadow-[0_0_0_2px_var(--primary)] [&_svg]:size-4.5";

export type Option<T extends string> = {
  value: T;
  /** What the option is read as. */
  label: string;
  /** Drawn in the disc. */
  content: ReactNode;
  /** Classes composed over the neutral disc. */
  className?: string;
};

type OptionGroupProps<T extends string> = {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
};

/**
 * One choice among a few, drawn as discs (`.optgroup`): a radio group, which
 * the keyboard enters once with Tab and walks with the arrows.
 */
export function OptionGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: OptionGroupProps<T>) {
  const labelId = useId();
  const group = useRef<HTMLDivElement>(null);
  // Tab enters the group on the chosen option, or on the first one when
  // none is (a pictogram only a later version knows).
  const entry = options.some((option) => option.value === value)
    ? value
    : options[0]?.value;

  function move(event: KeyboardEvent<HTMLDivElement>) {
    // From the option that has the focus: with none chosen, the arrows start
    // from the one Tab entered on.
    const radios = [
      ...(group.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []),
    ];
    const focused = radios.findIndex(
      (radio) => radio === document.activeElement,
    );
    const index =
      focused >= 0
        ? focused
        : options.findIndex((option) => option.value === value);
    const last = options.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = index === last ? 0 : index + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = index <= 0 ? last : index - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    onChange(options[next].value);
    group.current
      ?.querySelectorAll<HTMLElement>('[role="radio"]')
      [next]?.focus();
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="text-sm font-semibold">
        {label}
      </span>
      <div
        ref={group}
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={move}
        className="-ml-1.5 flex flex-wrap gap-1"
      >
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={option.label}
              tabIndex={option.value === entry ? 0 : -1}
              onClick={() => onChange(option.value)}
              className={cn(OPTION, option.className)}
            >
              {option.content}
            </button>
          );
        })}
      </div>
    </div>
  );
}
