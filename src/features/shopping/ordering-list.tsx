"use client";

import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  GripVertical,
  RotateCcw,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ICON_BUTTON } from "@/components/ui/styles";
import type { ShoppingLineView } from "@/lib/local-db/hooks";

import {
  arrangementOf,
  moveTo,
  placeIn,
  step,
  type Arrangement,
  type Step,
} from "./order-moves";
import {
  announce,
  BACK_TO_BUY_ACTION,
  DROPZONE_TEXT,
  dropzoneOverText,
  gripLabel,
  laterLabel,
  MOVE_DOWN,
  MOVE_UP,
  NOT_URGENT_ACTION,
  ORDER_HINT,
  RESET_ACTION,
  takenHiddenNote,
} from "./order-text";
import { lineMeta } from "./shopping-text";

/** The boundary between the articles to buy and « Pas urgent ». */
const LATER_ZONE = "pas-urgent";

const KEYS: Record<string, Step> = {
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "first",
  End: "last",
};

type OrderingListProps = {
  /** Every line of the store, in its order. */
  lines: ShoppingLineView[];
  /** The name of the store, for the texts. */
  name: string;
  /** A move made: the new arrangement, to write. */
  onArrange: (after: Arrangement) => void;
  /** « Revenir à l'ordre d'ajout ». */
  onReset: () => void;
};

/**
 * The lines of a store in the mode « Ordonner » (ticket #138): they do not
 * check; a grip of 44 px takes them, by a drag, by its menu (Monter,
 * Descendre, the other section) or by the keyboard (Space, the arrows, Home
 * and End, Space again; Escape cancels). The taken ones are hidden and keep
 * their place.
 */
export function OrderingList({
  lines,
  name,
  onArrange,
  onReset,
}: OrderingListProps) {
  const hintId = useId();
  const fromProps = arrangementOf(lines);
  // The arrangement made here is shown until the database answers anything
  // new: the move itself, or another gesture (a return to the order of addition, the other
  // phone) that came first.
  // Each answer of the database is a new list of lines.
  const [draft, setDraftState] = useState<{
    shown: Arrangement;
    answer: readonly ShoppingLineView[];
  } | null>(null);
  if (draft !== null && draft.answer !== lines) setDraftState(null);
  const setDraft = (next: Arrangement | null) =>
    setDraftState(
      next === null || same(next, fromProps)
        ? null
        : { shown: next, answer: lines },
    );
  const shown = draft?.shown ?? fromProps;
  const [grabbed, setGrabbed] = useState<{
    key: string;
    start: Arrangement;
  } | null>(null);
  const [dragging, setDragging] = useState<{
    key: string;
    over: Arrangement;
  } | null>(null);
  const [menu, setMenu] = useState<{
    key: string;
    anchor: HTMLElement;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const [refocus, setRefocus] = useState<{ key: string } | null>(null);

  useEffect(() => {
    if (refocus) grips.current.get(refocus.key)?.focus();
  }, [refocus, shown]);

  const byKey = new Map(lines.map((line) => [line.key, line]));
  const labelOf = (key: string) => byKey.get(key)?.label ?? "";
  const taken = lines.filter((line) => line.checked).length;
  const ids = [...shown.toBuy, LATER_ZONE, ...shown.later];

  const commit = (after: Arrangement) => {
    setDraft(after);
    if (!same(after, fromProps)) onArrange(after);
  };

  /** What a step of the keyboard or of the menu says. */
  const said = (before: Arrangement, after: Arrangement, key: string) => {
    const was = placeIn(before, key)!;
    const now = placeIn(after, key)!;
    if (was.zone !== now.zone) {
      return now.zone === "later"
        ? announce.notUrgent(labelOf(key))
        : announce.backToBuy(labelOf(key));
    }
    return announce.moved(labelOf(key), now.index + 1, after[now.zone].length);
  };

  const onGripKey = (key: string, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.code === "Space" || event.key === " ") {
      event.preventDefault();
      if (grabbed === null) {
        const place = placeIn(shown, key)!;
        setGrabbed({ key, start: shown });
        setAnnouncement(
          announce.grabbed(
            labelOf(key),
            place.index + 1,
            shown[place.zone].length,
          ),
        );
      } else {
        const place = placeIn(shown, grabbed.key)!;
        setAnnouncement(
          announce.dropped(
            labelOf(grabbed.key),
            place.index + 1,
            shown[place.zone].length,
          ),
        );
        setGrabbed(null);
        commit(shown);
      }
      return;
    }
    if (grabbed === null) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setDraft(grabbed.start);
      setAnnouncement(announce.cancelled(labelOf(grabbed.key)));
      setGrabbed(null);
      return;
    }
    const move = KEYS[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const after = step(shown, grabbed.key, move);
    if (after === null) return;
    setAnnouncement(said(shown, after, grabbed.key));
    setDraft(after);
    setRefocus({ key: grabbed.key });
  };

  /** « Monter », « Descendre », and the other section, from the menu. */
  const fromMenu = (move: "up" | "down" | "zone") => {
    if (!menu) return;
    const place = placeIn(shown, menu.key);
    if (!place) return;
    const after =
      move === "zone"
        ? place.zone === "toBuy"
          ? moveTo(shown, menu.key, "later", 0)
          : moveTo(shown, menu.key, "toBuy", shown.toBuy.length)
        : step(shown, menu.key, move);
    if (after === null) return;
    setAnnouncement(said(shown, after, menu.key));
    commit(after);
    // The grip keeps the focus, to move the line again.
    setRefocus({ key: menu.key });
  };

  const sensors = useSensors(
    // A press without movement is a click: it opens the menu.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const split = (order: string[]): Arrangement => {
    const at = order.indexOf(LATER_ZONE);
    return { toBuy: order.slice(0, at), later: order.slice(at + 1) };
  };
  const projected = (active: string, over: string | null) => {
    if (over === null) return shown;
    return split(arrayMove(ids, ids.indexOf(active), ids.indexOf(over)));
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    setGrabbed(null);
    setDragging({ key: String(active.id), over: shown });
  };
  const onDragOver = ({ active, over }: DragOverEvent) => {
    setDragging({
      key: String(active.id),
      over: projected(String(active.id), over ? String(over.id) : null),
    });
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || active.id === over.id) return;
    commit(projected(String(active.id), String(over.id)));
  };

  const goingLater =
    dragging !== null &&
    shown.toBuy.includes(dragging.key) &&
    dragging.over.later.includes(dragging.key);
  const menuPlace = menu ? placeIn(shown, menu.key) : null;
  const menuUp = menu && step(shown, menu.key, "up") !== null;
  const menuDown = menu && step(shown, menu.key, "down") !== null;

  return (
    <>
      <p id={hintId} className="mt-2 mb-1 text-sm/5 text-muted-foreground">
        {ORDER_HINT}
      </p>
      <p
        role="status"
        className={cn(
          "text-sm/5 font-medium",
          announcement === "" && "sr-only",
        )}
      >
        {announcement}
      </p>
      <DndContext
        id={`ordre-${name}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
        accessibility={{
          // The keyboard is our own: dnd-kit only follows the pointer.
          announcements: {
            onDragStart: () => undefined,
            onDragOver: () => undefined,
            onDragEnd: () => undefined,
            onDragCancel: () => undefined,
          },
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul aria-label={`Ordre · ${name}`}>
            {ids.map((key) =>
              key === LATER_ZONE ? (
                <LaterZone
                  key={key}
                  count={shown.later.length}
                  over={goingLater ? labelOf(dragging!.key) : null}
                />
              ) : (
                <OrderingRow
                  key={key}
                  line={byKey.get(key)!}
                  hintId={hintId}
                  keyGrabbed={grabbed?.key === key}
                  registerGrip={(element) => {
                    if (element) grips.current.set(key, element);
                    else grips.current.delete(key);
                  }}
                  onKeyDown={(event) => onGripKey(key, event)}
                  onOpenMenu={(anchor) => {
                    if (grabbed === null) setMenu({ key, anchor });
                  }}
                />
              ),
            )}
          </ul>
        </SortableContext>
      </DndContext>

      {taken > 0 ? (
        <p className="mt-3 text-sm/5 text-muted-foreground">
          {takenHiddenNote(taken)}
        </p>
      ) : null}
      <button
        type="button"
        onClick={onReset}
        className="mt-1 -ml-1 inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <RotateCcw aria-hidden="true" className="size-4" />
        {RESET_ACTION}
      </button>

      <DropdownMenu
        open={menu !== null}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
        }}
      >
        <DropdownMenuContent
          anchor={menu?.anchor}
          align="end"
          aria-label={menu ? gripLabel(labelOf(menu.key)) : undefined}
          className="w-auto min-w-52 rounded-lg border border-border p-1 shadow-md ring-0"
        >
          <DropdownMenuItem
            disabled={!menuUp}
            onClick={() => fromMenu("up")}
            className={MENU_ITEM}
          >
            <ArrowUp aria-hidden="true" />
            {MOVE_UP}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!menuDown}
            onClick={() => fromMenu("down")}
            className={MENU_ITEM}
          >
            <ArrowDown aria-hidden="true" />
            {MOVE_DOWN}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => fromMenu("zone")}
            className={MENU_ITEM}
          >
            {menuPlace?.zone === "later" ? (
              <ArrowUpToLine aria-hidden="true" />
            ) : (
              <ArrowDownToLine aria-hidden="true" />
            )}
            {menuPlace?.zone === "later"
              ? BACK_TO_BUY_ACTION
              : NOT_URGENT_ACTION}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const MENU_ITEM =
  "min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground";

/**
 * The boundary: « Pas urgent · N » under a dotted line, or, while it is
 * empty, the zone « Glissez ici ce qui peut attendre ». It lights up when a
 * line dragged over it would go « Pas urgent ».
 */
function LaterZone({ count, over }: { count: number; over: string | null }) {
  const { setNodeRef, transform, transition } = useSortable({
    id: LATER_ZONE,
    disabled: true,
  });
  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform
          ? `translate3d(0, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      aria-hidden={count > 0 && over === null ? undefined : true}
    >
      {over !== null ? (
        <p className="mt-2 flex min-h-14 items-center justify-center rounded-lg border-[1.5px] border-dashed border-primary bg-today px-3 text-center text-sm font-medium text-foreground">
          {dropzoneOverText(over)}
        </p>
      ) : count === 0 ? (
        <p className="mt-2 flex min-h-14 items-center justify-center gap-2 rounded-lg border-[1.5px] border-dashed border-input px-3 text-center text-sm text-muted-foreground">
          <ArrowDownToLine aria-hidden="true" className="size-4" />
          {DROPZONE_TEXT}
        </p>
      ) : (
        <p className="mt-3 flex items-center gap-1.5 border-t border-dashed border-input pt-3 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          <ArrowDownToLine aria-hidden="true" className="size-4" />
          {laterLabel(count)}
        </p>
      )}
    </li>
  );
}

type OrderingRowProps = {
  line: ShoppingLineView;
  hintId: string;
  /** Taken by the keyboard: it moves with the arrows. */
  keyGrabbed: boolean;
  registerGrip: (element: HTMLButtonElement | null) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onOpenMenu: (anchor: HTMLElement) => void;
};

function OrderingRow({
  line,
  hintId,
  keyGrabbed,
  registerGrip,
  onKeyDown,
  onOpenMenu,
}: OrderingRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: line.key });
  // Space takes and drops the line: the click the browser sends when the
  // key is released must not open the menu as well.
  const spaceReleased = useRef(false);
  // dnd-kit's own keyboard is not used: our handler comes first.
  const { onKeyDown: ignored, ...pointer } = listeners ?? {};
  void ignored;

  return (
    <li
      ref={setNodeRef}
      data-line={line.key}
      style={{
        transform: transform
          ? `translate3d(0, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      className={cn(
        "relative -mr-1.5 flex min-h-14 items-center gap-3 border-t border-border first:border-t-0 lg:hover:bg-accent",
        isDragging &&
          "z-10 -mr-3.5 -ml-2 rotate-[-1deg] rounded-lg bg-card pl-2 shadow-md",
        keyGrabbed &&
          "-mr-3.5 -ml-2 rounded-lg bg-accent pl-2 outline-2 -outline-offset-2 outline-ring",
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col py-2">
        <span className="font-medium wrap-anywhere">{line.label}</span>
        {lineMeta(line).map((text) => (
          <span key={text} className="truncate text-sm/5 text-muted-foreground">
            {text}
          </span>
        ))}
      </span>
      <button
        type="button"
        {...attributes}
        {...pointer}
        ref={(element) => {
          setActivatorNodeRef(element);
          registerGrip(element);
        }}
        aria-roledescription={undefined}
        aria-label={gripLabel(line.label)}
        aria-describedby={hintId}
        aria-haspopup="menu"
        aria-pressed={keyGrabbed || undefined}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => {
          if (event.code !== "Space" && event.key !== " ") return;
          // The click of this key comes right after this event, and no
          // other.
          spaceReleased.current = true;
          window.setTimeout(() => (spaceReleased.current = false), 0);
        }}
        onClick={(event) => {
          if (spaceReleased.current) return;
          onOpenMenu(event.currentTarget);
        }}
        className={cn(
          ICON_BUTTON,
          "cursor-grab touch-none",
          (isDragging || keyGrabbed) && "text-primary",
          isDragging && "cursor-grabbing",
        )}
      >
        <GripVertical aria-hidden="true" />
      </button>
    </li>
  );
}

function same(a: Arrangement, b: Arrangement): boolean {
  return sameOrder(a.toBuy, b.toBuy) && sameOrder(a.later, b.later);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}
