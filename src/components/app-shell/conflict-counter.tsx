import { Copy } from "lucide-react";

type ConflictCounterProps = {
  /** Conflicts left to sort by the household, all screens together. */
  count: number;
  /** `compact`: icon and number (mobile header). `row`: icon and label (sidebar). */
  variant: "compact" | "row";
};

/**
 * Global count of the conflicts to sort, next to the sync status: a copy can
 * appear in a screen nobody is looking at. Nothing is shown without
 * conflict.
 *
 * It will lead to the "conflicts to sort" screen once that screen exists.
 */
export function ConflictCounter({ count, variant }: ConflictCounterProps) {
  if (count <= 0) return null;
  const label = count === 1 ? "1 conflit à trier" : `${count} conflits à trier`;

  if (variant === "compact") {
    return (
      <div
        data-conflict-count={count}
        className="relative grid size-11 flex-none place-items-center text-warning before:absolute before:inset-1.5 before:rounded-full before:bg-warning-soft"
      >
        <Copy aria-hidden="true" className="relative size-5" />
        <span
          aria-hidden="true"
          className="absolute top-0.5 right-0.5 grid min-w-4.5 place-items-center rounded-full bg-warning px-1 text-[0.6875rem]/4.5 font-bold text-background"
        >
          {count}
        </span>
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div
      data-conflict-count={count}
      className="flex min-h-11 items-center gap-3 rounded-lg px-3 py-1 text-[0.8125rem]/4.5 font-semibold text-warning"
    >
      <Copy aria-hidden="true" className="size-5 flex-none" />
      <span>{label}</span>
    </div>
  );
}
