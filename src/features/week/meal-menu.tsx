"use client";

import { cn } from "cn";
import { Ellipsis, MessageSquareText } from "lucide-react";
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
import { mealMenuId, mealMenuLabel, mealTitle } from "./week-text";

/** The « … » of a meal: what acts on the meal rather than on a dish. */
export function MealMenu({
  meal: { date, slot },
  hasRemark,
  isToday,
  onOpenRemark,
}: {
  meal: MealRef;
  hasRemark: boolean;
  isToday: boolean;
  onOpenRemark: () => void;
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
        aria-label={mealMenuLabel(date, slot)}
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
