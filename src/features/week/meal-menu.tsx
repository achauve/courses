"use client";

import { cn } from "cn";
import { ArrowRightLeft, Ellipsis, MessageSquareText } from "lucide-react";
import { useRef } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ICON_BUTTON } from "@/components/ui/styles";
import type { MealRef } from "@/lib/local-db/hooks";

import { MENU_CONTENT, MENU_ITEM } from "./note-row";
import {
  mealMenuId,
  mealMenuLabel,
  mealTitle,
  MOVE_ACTION,
  type Movable,
} from "./week-text";

/** The « … » of a meal: what acts on the meal rather than on a dish. */
export function MealMenu({
  meal: { date, slot },
  hasRemark,
  movable,
  isToday,
  onOpenRemark,
  onMove,
}: {
  meal: MealRef;
  hasRemark: boolean;
  /** What there is to move, if anything. */
  movable: Movable;
  isToday: boolean;
  onOpenRemark: () => void;
  /** Opens the choice of where it goes. */
  onMove: () => void;
}) {
  // The panel takes the focus as it opens: the menu, which closes after,
  // would take it back, and the keyboard of a phone would go with it.
  const panelOpened = useRef(false);

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) panelOpened.current = false;
      }}
    >
      <DropdownMenuTrigger
        id={mealMenuId(date, slot)}
        aria-label={mealMenuLabel(date, slot, movable !== null)}
        className={cn(
          ICON_BUTTON,
          "data-popup-open:before:bg-accent",
          isToday &&
            "hover:before:bg-today-border/35 data-popup-open:before:bg-today-border/35",
        )}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label={mealTitle(date, slot)}
        className={MENU_CONTENT}
        finalFocus={() => !panelOpened.current}
      >
        <DropdownMenuItem
          className={MENU_ITEM}
          onClick={() => {
            panelOpened.current = true;
            onOpenRemark();
          }}
        >
          <MessageSquareText aria-hidden="true" />
          {hasRemark ? "Modifier la note" : "Ajouter une note"}
        </DropdownMenuItem>
        {movable === null ? null : (
          <DropdownMenuItem
            className={MENU_ITEM}
            onClick={() => {
              panelOpened.current = true;
              onMove();
            }}
          >
            <ArrowRightLeft aria-hidden="true" />
            {MOVE_ACTION[movable]}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
