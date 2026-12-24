"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import { ArrowDown, ArrowUp, GripVertical, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ICON_BUTTON } from "@/components/ui/styles";
import { ConflictFlag } from "@/features/dishes/dish-badges";
import { positionLabel } from "@/features/stores/store-text";
import {
  useLocalStore,
  type RegularItemView,
  type Store,
} from "@/lib/local-db/hooks";

import { RegularItemEditor } from "./regular-item-editor";

const LIST_LABEL = "Articles réguliers, dans l’ordre du foyer";
const KEYBOARD_INSTRUCTIONS =
  "Pour déplacer un article, appuyez sur Espace, utilisez les flèches haut et bas, puis appuyez de nouveau sur Espace pour le déposer, ou sur Échap pour annuler.";
const MOVE_FAILED =
  "Le déplacement n’a pas pu être enregistré : l’ordre n’a pas changé. Réessayez.";
const MENU_ITEM =
  "min-h-11 gap-2.5 px-3 font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground";

/** The button of a row that takes the focus as soon as the row shows it. */
export type FocusTarget = { id: string; target: "edit" | "grip" };

type RegularItemListProps = {
  items: RegularItemView[];
  stores: Store[];
  /** The article just added, highlighted. */
  addedId: string | null;
  /** The article opened in place, if any. */
  editing: string | null;
  onEditingChange: (id: string | null) => void;
  pendingFocusRef: RefObject<FocusTarget | null>;
  /** Something was typed in the article being changed. */
  onTouched: () => void;
  onDelete: (item: RegularItemView) => void;
  onFailure: (message: string | null) => void;
};

/**
 * The sortable list, as that of the stores. Each move is written at once;
 * until the database says so, the list keeps the order the person made.
 */
export function RegularItemList({
  items,
  stores,
  addedId,
  editing,
  onEditingChange,
  pendingFocusRef,
  onTouched,
  onDelete,
  onFailure,
}: RegularItemListProps) {
  const localStore = useLocalStore();
  const [order, setOrder] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{
    id: string;
    anchor: HTMLElement;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const ids = items.map((item) => item.id);
  const byId = new Map(items.map((item) => [item.id, item]));
  // The order made here is dropped once the database has it, or once an
  // article came or went meanwhile.
  const stillMine =
    order !== null &&
    order.length === ids.length &&
    order.every((id) => byId.has(id));
  if (
    order !== null &&
    (!stillMine || order.every((id, index) => id === ids[index]))
  ) {
    setOrder(null);
  }
  const shown = stillMine ? order.map((id) => byId.get(id)!) : items;
  const shownIds = shown.map((item) => item.id);

  // After every render: the row may show up only once the database answers.
  useEffect(() => {
    const wanted = pendingFocusRef.current;
    if (wanted === null) return;
    const button = buttons.current.get(`${wanted.target} ${wanted.id}`);
    if (button === undefined) return;
    pendingFocusRef.current = null;
    button.focus();
  });

  const register =
    (id: string, target: FocusTarget["target"]) =>
    (element: HTMLButtonElement | null) => {
      if (element) buttons.current.set(`${target} ${id}`, element);
      else buttons.current.delete(`${target} ${id}`);
    };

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

  const indexOf = (id: UniqueIdentifier) => shownIds.indexOf(String(id));
  const nameOf = (id: UniqueIdentifier) => byId.get(String(id))?.label ?? "";
  const position = (id: UniqueIdentifier, index: number) =>
    positionLabel(nameOf(id), index, shown.length);

  const announcements: Announcements = {
    onDragStart: ({ active }) => `${nameOf(active.id)} saisi.`,
    onDragOver: ({ active, over }) =>
      over ? position(active.id, indexOf(over.id)) : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${position(active.id, indexOf(over.id))}. Déposé.`
        : `${nameOf(active.id)} déposé.`,
    onDragCancel: ({ active }) => `Déplacement de ${nameOf(active.id)} annulé.`,
  };

  function move(id: string, to: number) {
    const from = shownIds.indexOf(id);
    if (from < 0 || to < 0 || to >= shownIds.length || from === to) return;
    setOrder(arrayMove(shownIds, from, to));
    onFailure(null);
    localStore.regularItems.move(id, to).catch((error: unknown) => {
      console.error(error);
      setOrder(null);
      onFailure(MOVE_FAILED);
    });
  }

  /** « Monter » / « Descendre »: moves the article of the open menu by one. */
  function moveFromMenu(offset: -1 | 1) {
    if (!menu) return;
    const to = indexOf(menu.id) + offset;
    move(menu.id, to);
    setAnnouncement(position(menu.id, to));
    // The handle keeps the focus, to move the article again.
    pendingFocusRef.current = { id: menu.id, target: "grip" };
  }

  function closeEditor(id: string) {
    pendingFocusRef.current = { id, target: "edit" };
    onEditingChange(null);
  }

  const menuIndex = menu ? indexOf(menu.id) : -1;

  return (
    <>
      <DndContext
        id="regular-items"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id) {
            move(String(active.id), indexOf(over.id));
          }
        }}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: KEYBOARD_INSTRUCTIONS },
        }}
      >
        <ul
          aria-label={LIST_LABEL}
          className="mt-4 rounded-xl border border-border bg-card"
        >
          <SortableContext
            items={shownIds}
            strategy={verticalListSortingStrategy}
          >
            {shown.map((item) => (
              <RegularItemRow
                key={item.id}
                item={item}
                items={items}
                stores={stores}
                isNew={item.id === addedId}
                editing={editing === item.id}
                registerGrip={register(item.id, "grip")}
                registerEdit={register(item.id, "edit")}
                onOpenMenu={(anchor) => setMenu({ id: item.id, anchor })}
                onEdit={() => onEditingChange(item.id)}
                onTouched={onTouched}
                onEditDone={() => closeEditor(item.id)}
                onDelete={() => onDelete(item)}
              />
            ))}
          </SortableContext>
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
          aria-label={menu ? `Déplacer ${nameOf(menu.id)}` : undefined}
          className="w-auto min-w-44 rounded-lg border border-border p-1 shadow-md ring-0"
        >
          <DropdownMenuItem
            disabled={menuIndex <= 0}
            onClick={() => moveFromMenu(-1)}
            className={MENU_ITEM}
          >
            <ArrowUp aria-hidden="true" />
            Monter
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={menuIndex < 0 || menuIndex >= shown.length - 1}
            onClick={() => moveFromMenu(1)}
            className={MENU_ITEM}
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

type RegularItemRowProps = {
  item: RegularItemView;
  /** Every article, for a name that must stay unique. */
  items: RegularItemView[];
  stores: Store[];
  isNew: boolean;
  editing: boolean;
  registerGrip: (element: HTMLButtonElement | null) => void;
  registerEdit: (element: HTMLButtonElement | null) => void;
  onOpenMenu: (anchor: HTMLElement) => void;
  onEdit: () => void;
  onTouched: () => void;
  onEditDone: () => void;
  onDelete: () => void;
};

function RegularItemRow({
  item,
  items,
  stores,
  isNew,
  editing,
  registerGrip,
  registerEdit,
  onOpenMenu,
  onEdit,
  onTouched,
  onEditDone,
  onDelete,
}: RegularItemRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: item.id,
    disabled: editing,
    attributes: { roleDescription: "élément déplaçable" },
  });
  // Space takes and drops the article: the click the browser sends when the
  // key is released must not open the menu as well.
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
      className={cn(
        "relative border-t border-border first:rounded-t-xl first:border-t-0 last:rounded-b-xl",
        isDragging ? "z-10" : "overflow-hidden",
      )}
    >
      {editing ? (
        <RegularItemEditor
          item={item}
          items={items}
          stores={stores}
          onTouched={onTouched}
          onDone={onEditDone}
        />
      ) : (
        <div
          className={cn(
            "flex min-h-14 items-center py-1 pr-1 pl-1",
            isNew && "bg-today",
            item.conflictKind !== null &&
              "shadow-[inset_3px_0_0_var(--warning)]",
            isDragging && "rounded-lg bg-accent shadow-md",
          )}
        >
          <button
            type="button"
            {...attributes}
            {...listeners}
            ref={(element) => {
              setActivatorNodeRef(element);
              registerGrip(element);
            }}
            aria-label={`Déplacer ${item.label}`}
            aria-haspopup="menu"
            onKeyUp={(event) => {
              if (event.code !== "Space") return;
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
              isDragging && "cursor-grabbing text-primary",
            )}
          >
            <GripVertical aria-hidden="true" />
          </button>
          <NameAndStore item={item} />
          <button
            type="button"
            ref={registerEdit}
            aria-label={`Modifier ${item.label}`}
            onClick={onEdit}
            className={ICON_BUTTON}
          >
            <Pencil aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Supprimer ${item.label}`}
            onClick={onDelete}
            className={ICON_BUTTON}
          >
            <Trash2 aria-hidden="true" />
          </button>
        </div>
      )}
      {/* The versions set aside follow their original, without a place of
          their own: they are sorted in « Conflits à trier ». */}
      {item.copies.map((copy) => (
        <div
          key={copy.id}
          className="flex min-h-14 items-center border-t border-border py-1 pr-4 pl-12 shadow-[inset_3px_0_0_var(--warning)]"
        >
          <NameAndStore item={copy} />
        </div>
      ))}
    </li>
  );
}

function NameAndStore({ item }: { item: RegularItemView }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col items-start">
      <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 font-medium break-words">{item.label}</span>
        <ConflictFlag row={item} />
      </span>
      <span className="text-sm text-muted-foreground">
        {item.store?.label ?? "Sans magasin"}
      </span>
    </span>
  );
}
