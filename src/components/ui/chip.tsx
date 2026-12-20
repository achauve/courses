import { cn } from "cn";
import type { ComponentProps } from "react";

type ChipProps = Omit<ComponentProps<"button">, "type" | "aria-pressed"> & {
  /** On or off; leave it out for a chip that is an action, not a toggle. */
  pressed?: boolean;
};

/**
 * A pill that is on or off (design: `.chip`): filter of a list, choice among
 * a few options; without `pressed`, an action drawn the same way. The pill
 * is 32 px high inside a 44 px target.
 */
export function Chip({ pressed, className, ...props }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "relative isolate inline-flex min-h-11 flex-none items-center gap-1.5 px-3 text-sm font-medium whitespace-nowrap",
        "before:absolute before:inset-x-0 before:inset-y-1.5 before:-z-10 before:rounded-full before:border before:border-input before:bg-card before:transition-colors hover:before:bg-accent",
        "aria-pressed:text-primary-foreground aria-pressed:before:border-primary aria-pressed:before:bg-primary aria-pressed:hover:before:bg-primary",
        "[&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}
