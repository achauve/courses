"use client";

import { cn } from "cn";
import { Check, Pencil, StickyNote, X } from "lucide-react";
import { useRef, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import { PendingMark } from "@/features/dishes/dish-badges";
import type { MealNote } from "@/lib/local-db/hooks";
import type { MealSlot } from "@/lib/model/ids";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import {
  editNoteLabel,
  FREE_TEXT_MENTION,
  removeFromMealLabel,
} from "./week-text";

type NoteRowProps = {
  note: MealNote;
  /** Its text is being changed in place. */
  editing: boolean;
  onEdit: () => void;
  /** The text to keep, or null: nothing typed, or cancelled. */
  onEditDone: (label: string | null) => void;
  slot: MealSlot;
  pending: boolean;
  isToday: boolean;
  onRemove: () => void;
};

export const MENU_ITEM =
  "min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground";

export const MENU_CONTENT =
  "w-auto min-w-44 rounded-lg border border-border p-1 shadow-md ring-0";

/**
 * A free text of a meal, in italics behind a note icon, with no categories
 * and no leaders. A tap opens a menu, not a sheet: change the text in place,
 * or take it out of the meal.
 */
export function NoteRow({
  note,
  slot,
  pending,
  isToday,
  editing,
  onEdit,
  onEditDone,
  onRemove,
}: NoteRowProps) {
  // Once the text is changed, the row takes the focus back from the field.
  const refocus = useRef(false);
  const trigger = (button: HTMLButtonElement | null) => {
    if (button === null || !refocus.current) return;
    refocus.current = false;
    button.focus();
  };

  if (editing) {
    return (
      <NoteField
        label={note.label}
        onDone={(label) => {
          refocus.current = true;
          onEditDone(label);
        }}
      />
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={trigger}
        className={cn(
          "-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-baseline rounded-md px-2 py-2.5 text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none data-popup-open:bg-accent",
          isToday &&
            "hover:bg-today-border/35 data-popup-open:bg-today-border/35",
        )}
      >
        <span className="inline-flex items-baseline gap-1.5 leading-6 italic">
          <StickyNote
            aria-hidden="true"
            className="size-4 flex-none self-center text-muted-foreground"
          />
          <span className="wrap-anywhere">
            {note.label} <span className="sr-only">{FREE_TEXT_MENTION}</span>
            {pending ? (
              <span className="ml-1 inline-flex align-[-0.1875rem] not-italic">
                <PendingMark />
              </span>
            ) : null}
          </span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        aria-label={note.label}
        className={MENU_CONTENT}
      >
        <DropdownMenuItem className={MENU_ITEM} onClick={onEdit}>
          <Pencil aria-hidden="true" />
          Modifier le texte
        </DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} onClick={onRemove}>
          <X aria-hidden="true" />
          {removeFromMealLabel(slot)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The text changed in place: Enter or ✓ keeps it, Escape or ✕ leaves it as
 * it was. `onDone(null)` when nothing is to be written: the text it opened
 * with too, whatever the other phone made of it since (ticket #190).
 */
function NoteField({
  label,
  onDone,
}: {
  label: string;
  onDone: (label: string | null) => void;
}) {
  const [opened] = useState(label);
  const [value, setValue] = useState(opened);
  const text = value.trim();

  return (
    <form
      className="-mx-2 flex min-h-11 items-center gap-1 py-1 pl-2"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(text === "" || text === opened ? null : text);
      }}
    >
      {/* The field replaces the row the person just chose to change. */}
      <Input
        autoFocus
        aria-label={editNoteLabel(label)}
        className={cn(FIELD, "h-10 min-w-0 flex-1 italic")}
        value={value}
        maxLength={LABEL_MAX_LENGTH}
        enterKeyHint="done"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onDone(null);
          }
        }}
      />
      <button
        type="submit"
        aria-label="Enregistrer le texte"
        aria-disabled={text === "" || undefined}
        className={cn(
          ICON_BUTTON,
          "text-primary aria-disabled:text-muted-foreground",
        )}
      >
        <Check aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Annuler la modification"
        className={ICON_BUTTON}
        onClick={() => onDone(null)}
      >
        <X aria-hidden="true" />
      </button>
    </form>
  );
}
