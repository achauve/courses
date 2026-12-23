"use client";

import { cn } from "cn";
import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  BUTTON_DANGER,
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  FIELD,
} from "@/components/ui/styles";
import type { MealRef } from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { useKeyboardInset } from "@/lib/use-keyboard-inset";

import {
  dayDate,
  dayName,
  oneLine,
  REMARK_HINT,
  remainingLabel,
  remarkChangedHint,
  remarkSheetTitle,
} from "./week-text";

type RemarkSheetProps = {
  meal: MealRef;
  /** The text of the note when the panel was opened; null to write one. */
  opened: string | null;
  /** Its text now: another device may have changed it, or taken it out. */
  current: string | null;
  onClose: () => void;
  /** Writes the note; the panel stays open, with its text, if it fails. */
  onSave: (label: string) => Promise<void>;
  onRemove: () => Promise<void>;
  /** Where the focus goes once the panel is closed. */
  finalFocus: () => HTMLElement | null;
};

/**
 * Writes, changes or takes out the note of a meal (design:
 * `semaine.html?vue=note`): at the bottom of the screen on a phone, above the
 * keyboard; a dialog on a computer. Saving an emptied field takes the note
 * out, without asking: « Annuler » follows.
 */
export function RemarkSheet({
  meal,
  opened,
  current,
  onClose,
  onSave,
  onRemove,
  finalFocus,
}: RemarkSheetProps) {
  const [value, setValue] = useState(opened ?? "");
  const [failed, setFailed] = useState<string | null>(null);
  const busy = useRef(false);
  const popup = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useKeyboardInset(popup);

  const run = async (write: () => Promise<void>, message: string) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(null);
    try {
      await write();
    } catch (error) {
      console.error(error);
      busy.current = false;
      setFailed(message);
    }
  };
  const remove = () =>
    run(onRemove, "La note n’a pas pu être retirée. Réessayez.");
  const save = (event: FormEvent) => {
    event.preventDefault();
    const text = value.trim();
    if (text !== "") {
      void run(
        () => onSave(text),
        "La note n’a pas pu être enregistrée. Réessayez.",
      );
    } else if (opened !== null) {
      void remove();
    } else {
      onClose();
    }
  };

  const remaining = remainingLabel(LABEL_MAX_LENGTH - value.length);
  const changed = remarkChangedHint(opened, current);

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        ref={popup}
        initialFocus={field}
        finalFocus={finalFocus}
        className="bottom-(--keyboard-inset,0px) max-h-[calc(100dvh-2.5rem-var(--keyboard-inset,0px))] pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--keyboard-inset,0px)))]"
      >
        <SheetHeader closeLabel="Fermer sans enregistrer">
          <SheetTitle>{remarkSheetTitle(meal.slot)}</SheetTitle>
          <SheetDescription>
            {dayName(meal.date)} {dayDate(meal.date)}
          </SheetDescription>
        </SheetHeader>
        <form
          noValidate
          onSubmit={save}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SheetBody className="pb-4">
            <textarea
              ref={field}
              // The panel opens to type: on an iPhone, the keyboard only
              // comes with a focus taken during the tap.
              autoFocus
              onFocus={(event) => {
                const { length } = event.currentTarget.value;
                event.currentTarget.setSelectionRange(length, length);
              }}
              rows={3}
              value={value}
              maxLength={LABEL_MAX_LENGTH}
              enterKeyHint="done"
              aria-label={remarkSheetTitle(meal.slot)}
              aria-describedby="note-aide"
              className={cn(
                FIELD,
                "block h-auto w-full resize-none border py-2.5 leading-6 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
              )}
              onChange={(event) => {
                setValue(oneLine(event.target.value));
                setFailed(null);
              }}
              onKeyDown={(event) => {
                // Enter ends the composition of a word first, if there is one.
                if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                  return;
                }
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
            />
            <p id="note-aide" className="mt-2 text-sm text-muted-foreground">
              {REMARK_HINT}
            </p>
            <div role="status" className="text-sm">
              {remaining ? <p className="mt-1">{remaining}</p> : null}
              {changed ? <p className="mt-1">{changed}</p> : null}
            </div>
            {failed ? (
              <p role="alert" className="mt-1 text-sm text-destructive">
                {failed}
              </p>
            ) : null}
          </SheetBody>
          <SheetFooter>
            {opened === null ? (
              <Button
                variant="outline"
                className={cn(
                  BUTTON_OUTLINE,
                  "flex-1 lg:min-w-32 lg:flex-none",
                )}
                onClick={onClose}
              >
                Annuler
              </Button>
            ) : (
              <Button
                variant="outline"
                className={cn(
                  BUTTON_DANGER,
                  "flex-1 lg:mr-auto lg:min-w-32 lg:flex-none",
                )}
                onClick={remove}
              >
                Retirer la note
              </Button>
            )}
            <Button
              type="submit"
              className={cn(BUTTON_PRIMARY, "flex-2 lg:min-w-32 lg:flex-none")}
            >
              Enregistrer
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
