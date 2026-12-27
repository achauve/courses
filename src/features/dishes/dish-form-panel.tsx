"use client";

import { useEffect, useState } from "react";

import { useDish } from "@/lib/local-db/hooks";
import type { DishView } from "@/lib/local-db/hooks";

import { DishForm } from "./dish-form";

export type DishFormPanelProps = {
  dishId: string | null;
  initialName?: string;
  onClose: () => void;
  onOpenDish: (dishId: string) => void;
  /** After a save, with the id of the dish; `onClose` by default. */
  onSaved?: (dishId: string) => void;
  /** Merges the dish with another one; not offered without it. */
  onMerge?: (dish: DishView) => void;
  subtitle?: string;
  submitLabel?: string;
  /** From 1024 px, on the right of the screen: from the table of dishes. */
  side?: boolean;
};

/** Opens the form once the dish to change has been read. */
export function DishFormPanel({
  dishId,
  initialName,
  onClose,
  onOpenDish,
  onSaved = onClose,
  onMerge,
  subtitle,
  submitLabel,
  side,
}: DishFormPanelProps) {
  const dish = useDish(dishId);
  // The form reads the dish once: later changes of the database (the save
  // itself, a deletion) must not reach it.
  const [opened, setOpened] = useState<DishView | null>(null);
  if (dish && opened === null) setOpened(dish);

  // The dish was deleted before the form could open: nothing to change.
  const missing = dishId !== null && dish === null && opened === null;
  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);

  if (dishId !== null && opened === null) return null;

  return (
    <DishForm
      dish={opened}
      initialName={initialName}
      onClose={onClose}
      onSaved={onSaved}
      onDeleted={onClose}
      onMerge={onMerge}
      onOpenDish={onOpenDish}
      subtitle={subtitle}
      submitLabel={submitLabel}
      side={side}
    />
  );
}
