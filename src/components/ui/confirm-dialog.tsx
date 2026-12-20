"use client";

import type { ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { BUTTON, BUTTON_OUTLINE, BUTTON_PRIMARY } from "@/components/ui/styles";

type ConfirmDialogProps = {
  open: boolean;
  /** Called when the dialog is dismissed without confirming. */
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description: ReactNode;
  cancelLabel?: string;
  confirmLabel: string;
  /** The confirmed action destroys something: red button. */
  destructive?: boolean;
};

/** A question asked before an action that cannot be taken back (`.dialog`). */
export function ConfirmDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  cancelLabel = "Annuler",
  confirmLabel,
  destructive = false,
}: ConfirmDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
    >
      <AlertDialogContent className="w-[min(24rem,calc(100vw-2rem))] max-w-none gap-0 rounded-xl p-5 shadow-md ring-0 data-[size=default]:max-w-none data-[size=default]:sm:max-w-none">
        <AlertDialogTitle className="font-display text-xl/7 font-semibold text-balance">
          {title}
        </AlertDialogTitle>
        <AlertDialogDescription className="mt-2 text-sm/[1.375rem] text-pretty">
          {description}
        </AlertDialogDescription>
        <div className="mt-5 flex gap-2">
          <AlertDialogCancel className={`${BUTTON_OUTLINE} flex-1`}>
            {cancelLabel}
          </AlertDialogCancel>
          <Button
            className={
              destructive
                ? `${BUTTON} flex-1 bg-destructive text-destructive-foreground hover:bg-destructive/90`
                : `${BUTTON_PRIMARY} flex-1`
            }
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
