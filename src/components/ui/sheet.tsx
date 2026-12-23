"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "cn";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/**
 * A panel opened over the current screen (design: `.sheet`). On mobile it
 * comes from the bottom, or takes the whole screen with `variant="full"`;
 * from 1024 px it is a centered dialog. Head and foot stay in place, the body
 * scrolls. Built on the Base UI dialog: focus is trapped, Escape closes.
 */
function Sheet(props: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root {...props} />;
}

type SheetContentProps = DialogPrimitive.Popup.Props & {
  variant?: "bottom" | "full";
  /**
   * From 1024 px, on the right on the whole height (`.sheet--side`), so that
   * what it was opened from stays in sight: the table of dishes.
   */
  side?: boolean;
};

function SheetContent({
  className,
  variant = "bottom",
  side = false,
  ...props
}: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="sheet-overlay"
        // A panel opened from another panel dims it as well.
        forceRender
        className="fixed inset-0 z-40 bg-overlay duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
      />
      <DialogPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 flex flex-col bg-popover pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-md outline-none",
          "duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
          variant === "full"
            ? "top-0 pt-[env(safe-area-inset-top)]"
            : "max-h-[calc(100dvh-2.5rem)] rounded-t-[1.25rem] data-open:slide-in-from-bottom-4",
          side
            ? "lg:inset-y-0 lg:right-0 lg:left-auto lg:w-[min(34rem,calc(100vw-4rem))] lg:rounded-l-xl lg:p-0 lg:data-open:slide-in-from-right-4"
            : "lg:inset-auto lg:top-1/2 lg:left-1/2 lg:max-h-[min(46rem,calc(100dvh-4rem))] lg:w-[min(36rem,calc(100vw-4rem))] lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-xl lg:p-0",
          className,
        )}
        {...props}
      />
    </DialogPrimitive.Portal>
  );
}

/**
 * Title block and close button. `closeLabel` names the button; `action` comes
 * before it.
 */
function SheetHeader({
  className,
  children,
  closeLabel,
  action,
  ...props
}: ComponentProps<"header"> & { closeLabel: string; action?: ReactNode }) {
  return (
    <header
      className={cn(
        "flex flex-none items-start gap-2 py-2 pr-1.5 pl-4 lg:pt-4 lg:pr-3 lg:pl-6",
        className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1 pt-1.5">{children}</div>
      {action}
      <DialogPrimitive.Close
        aria-label={closeLabel}
        className="relative grid size-11 flex-none place-items-center rounded-full text-muted-foreground before:absolute before:inset-1.5 before:rounded-full before:transition-colors hover:before:bg-accent"
      >
        <X aria-hidden="true" className="relative size-5" />
      </DialogPrimitive.Close>
    </header>
  );
}

function SheetTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      className={cn(
        "font-display text-[1.375rem]/7 font-semibold tracking-[-0.01em]",
        className,
      )}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

function SheetBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-5 lg:px-6 lg:pb-6",
        className,
      )}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: ComponentProps<"footer">) {
  return (
    <footer
      className={cn(
        "flex flex-none gap-2 border-t border-border px-4 py-3 lg:justify-end lg:px-6 lg:py-4",
        className,
      )}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
};
