"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  Plus,
  Store as StoreIcon,
  X,
} from "lucide-react";
import {
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import type { Store } from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import type { IngredientLine } from "./dish-form-state";

/** What the form can ask of the lines. */
export interface IngredientLinesHandle {
  /** Closes the "Monter / Descendre" menu; `false` when it was not open. */
  closeMenu: () => boolean;
}

/** The line whose store is being chosen: one of the lines, or the adding one. */
export type StoreTarget = { key: string } | "draft";

const ROW =
  "relative grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center rounded-lg lg:grid-cols-[2.75rem_minmax(0,1fr)_11rem_2.75rem]";

const KEYBOARD_INSTRUCTIONS =
  "Pour déplacer un ingrédient, appuyez sur Espace, utilisez les flèches haut et bas, puis appuyez de nouveau sur Espace pour le déposer, ou sur Échap pour annuler.";

/** Remembers the element of a line, or forgets it once unmounted. */
function keep<Element>(
  elements: RefObject<Map<string, Element>>,
  key: string,
  element: Element | null,
) {
  if (element) elements.current.set(key, element);
  else elements.current.delete(key);
}

function isEnter(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.key === "Enter" && !event.nativeEvent.isComposing;
}

function StoreButton({
  store,
  label,
  onClick,
}: {
  store: Store | null;
  label: string;
  onClick: (anchor: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${label} : ${store?.label ?? "aucun"}`}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "col-start-2 row-start-2 inline-flex min-h-11 max-w-full items-start gap-1.5 justify-self-start rounded-lg pt-[0.3125rem] pr-2 pl-1 text-left text-sm/5 font-medium",
        "lg:col-start-3 lg:row-start-1 lg:ml-2 lg:items-center lg:justify-self-stretch lg:border lg:border-input lg:bg-card lg:py-0 lg:pr-2.5 lg:pl-3",
        store === null && "font-normal text-muted-foreground",
      )}
    >
      <StoreIcon
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground lg:mt-0"
      />
      <span className="truncate">{store?.label ?? "Sans magasin"}</span>
      <ChevronDown
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground lg:mt-0 lg:ml-auto"
      />
    </button>
  );
}

type RowProps = {
  line: IngredientLine;
  index: number;
  name: string;
  store: Store | null;
  registerInput: (element: HTMLInputElement | null) => void;
  registerGrip: (element: HTMLButtonElement | null) => void;
  onLabelChange: (label: string) => void;
  onEnter: () => void;
  onRemove: () => void;
  onOpenMenu: (anchor: HTMLElement) => void;
  onPickStore: (anchor: HTMLElement) => void;
};

function IngredientRow({
  line,
  index,
  name,
  store,
  registerInput,
  registerGrip,
  onLabelChange,
  onEnter,
  onRemove,
  onOpenMenu,
  onPickStore,
}: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: line.key,
    attributes: { roleDescription: "élément déplaçable" },
  });
  // Space takes and drops the line: the click the browser sends when the key
  // is released must not open the menu as well.
  const spaceReleased = useRef(false);

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: transform
          ? `translate3d(0, ${Math.round(transform.y)}px, 0)`
          : undefined,
        transition,
      }}
      className={cn(ROW, isDragging && "z-10 bg-accent shadow-md")}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        ref={(element) => {
          setActivatorNodeRef(element);
          registerGrip(element);
        }}
        aria-label={`Déplacer ${name}`}
        aria-haspopup="menu"
        onKeyUp={(event) => {
          if (event.code !== "Space") return;
          // The click of this key comes right after this event, and no other.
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
          isDragging && "cursor-grabbing text-primary",
        )}
      >
        <GripVertical aria-hidden="true" />
      </button>
      <Input
        ref={registerInput}
        value={line.label}
        onChange={(event) => onLabelChange(event.target.value)}
        onKeyDown={(event) => {
          if (!isEnter(event)) return;
          event.preventDefault();
          onEnter();
        }}
        aria-label={`Ingrédient ${index + 1}`}
        autoComplete="off"
        enterKeyHint="next"
        maxLength={LABEL_MAX_LENGTH}
        className={FIELD}
      />
      <StoreButton
        store={store}
        label={`Magasin de ${name}`}
        onClick={onPickStore}
      />
      <button
        type="button"
        aria-label={`Supprimer ${name}`}
        onClick={onRemove}
        className={cn(ICON_BUTTON, "col-start-3 row-start-1 lg:col-start-4")}
      >
        <X aria-hidden="true" />
      </button>
    </li>
  );
}

type IngredientLinesProps = {
  lines: IngredientLine[];
  draftLabel: string;
  /** Store the next ingredient will get. */
  draftStoreId: string | null;
  stores: Store[];
  ref?: Ref<IngredientLinesHandle>;
  draftInputRef: RefObject<HTMLInputElement | null>;
  onLabelChange: (key: string, label: string) => void;
  onRemove: (key: string) => void;
  onMove: (from: number, to: number) => void;
  onDraftChange: (label: string) => void;
  onCommitDraft: () => void;
  onPickStore: (target: StoreTarget, anchor: HTMLElement) => void;
  /** A line starts or stops being dragged, by pointer or keyboard. */
  onMovingChange?: (moving: boolean) => void;
};

/**
 * The ingredients of the dish form: one editable line each, the last line
 * adds one. A line is moved by dragging its handle, with the keyboard, or
 * with the "Monter / Descendre" menu that a press on the handle opens.
 */
export function IngredientLines({
  ref,
  lines,
  draftLabel,
  draftStoreId,
  stores,
  draftInputRef,
  onLabelChange,
  onRemove,
  onMove,
  onDraftChange,
  onCommitDraft,
  onPickStore,
  onMovingChange,
}: IngredientLinesProps) {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const grips = useRef(new Map<string, HTMLButtonElement>());
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement } | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState("");

  useImperativeHandle(
    ref,
    () => ({
      closeMenu: () => {
        if (menu === null) return false;
        setMenu(null);
        return true;
      },
    }),
    [menu],
  );

  const sensors = useSensors(
    // A press without movement is a click: it opens the menu.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: {
        start: ["Space"],
        cancel: ["Escape"],
        end: ["Space", "Enter"],
      },
    }),
  );

  const storeById = new Map(stores.map((store) => [store.id, store]));
  const storeOf = (id: string | null) =>
    (id ? storeById.get(id) : null) ?? null;
  const indexOf = (key: UniqueIdentifier) =>
    lines.findIndex((line) => line.key === key);
  const nameAt = (index: number) =>
    lines[index]?.label.trim() || `l’ingrédient ${index + 1}`;
  const position = (key: UniqueIdentifier, index: number) =>
    `${nameAt(indexOf(key))}, position ${index + 1} sur ${lines.length}`;

  const announcements: Announcements = {
    onDragStart: ({ active }) => `${nameAt(indexOf(active.id))} saisi.`,
    onDragOver: ({ active, over }) =>
      over ? position(active.id, indexOf(over.id)) : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${position(active.id, indexOf(over.id))}. Déposé.`
        : `${nameAt(indexOf(active.id))} déposé.`,
    onDragCancel: ({ active }) =>
      `Déplacement de ${nameAt(indexOf(active.id))} annulé.`,
  };

  function onDragEnd({ active, over }: DragEndEvent) {
    onMovingChange?.(false);
    if (!over || active.id === over.id) return;
    onMove(indexOf(active.id), indexOf(over.id));
  }

  /** "Monter" / "Descendre": moves the line of the open menu by one. */
  function moveFromMenu(offset: -1 | 1) {
    if (!menu) return;
    const from = indexOf(menu.key);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= lines.length) return;
    onMove(from, to);
    setAnnouncement(`${nameAt(from)}, position ${to + 1} sur ${lines.length}`);
    // The handle keeps the focus, to move the line again.
    const { key } = menu;
    window.setTimeout(() => grips.current.get(key)?.focus(), 0);
  }

  function focusAfter(index: number) {
    const next = lines[index + 1];
    const target = next ? inputs.current.get(next.key) : draftInputRef.current;
    target?.focus();
  }

  const menuIndex = menu ? indexOf(menu.key) : -1;

  return (
    <>
      <DndContext
        id="dish-ingredients"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={() => onMovingChange?.(true)}
        onDragEnd={onDragEnd}
        onDragCancel={() => onMovingChange?.(false)}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: KEYBOARD_INSTRUCTIONS },
        }}
      >
        <ul className="-mx-1.5 flex flex-col gap-1">
          <SortableContext
            items={lines.map((line) => line.key)}
            strategy={verticalListSortingStrategy}
          >
            {lines.map((line, index) => (
              <IngredientRow
                key={line.key}
                line={line}
                index={index}
                name={nameAt(index)}
                store={storeOf(line.storeId)}
                registerInput={(element) => keep(inputs, line.key, element)}
                registerGrip={(element) => keep(grips, line.key, element)}
                onLabelChange={(label) => onLabelChange(line.key, label)}
                onEnter={() => focusAfter(index)}
                onRemove={() => onRemove(line.key)}
                onOpenMenu={(anchor) => setMenu({ key: line.key, anchor })}
                onPickStore={(anchor) => onPickStore({ key: line.key }, anchor)}
              />
            ))}
          </SortableContext>
          <li className={ROW}>
            <span className="grid size-11 place-items-center text-muted-foreground">
              <Plus aria-hidden="true" className="size-5" />
            </span>
            <Input
              ref={draftInputRef}
              value={draftLabel}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                if (!isEnter(event)) return;
                event.preventDefault();
                onCommitDraft();
              }}
              placeholder="Ajouter un ingrédient"
              aria-label="Nouvel ingrédient"
              autoComplete="off"
              enterKeyHint="next"
              maxLength={LABEL_MAX_LENGTH}
              className={cn(FIELD, "border-dashed")}
            />
            <StoreButton
              store={storeOf(draftStoreId)}
              label="Magasin du nouvel ingrédient"
              onClick={(anchor) => onPickStore("draft", anchor)}
            />
          </li>
        </ul>
      </DndContext>

      <DropdownMenu
        open={menu !== null}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
        }}
      >
        <DropdownMenuContent
          anchor={menu?.anchor}
          align="start"
          aria-label={menu ? `Déplacer ${nameAt(menuIndex)}` : undefined}
          className="w-auto min-w-44 rounded-lg border border-border p-1 shadow-md ring-0"
        >
          <DropdownMenuItem
            disabled={menuIndex <= 0}
            onClick={() => moveFromMenu(-1)}
            className="min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground"
          >
            <ArrowUp aria-hidden="true" />
            Monter
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={menuIndex < 0 || menuIndex >= lines.length - 1}
            onClick={() => moveFromMenu(1)}
            className="min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground"
          >
            <ArrowDown aria-hidden="true" />
            Descendre
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
