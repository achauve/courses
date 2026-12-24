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
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ban,
  Check,
  CircleAlert,
  GripVertical,
  Pencil,
  Plus,
  Store as StoreIcon,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  FIELD,
  ICON_BUTTON,
} from "@/components/ui/styles";
import {
  useDefaultStoreId,
  useLocalStore,
  useStores,
  useStoreUses,
  type Shown,
  type Store,
  type StoreUses,
} from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { useKeptRows } from "@/lib/use-kept-rows";

import { ConflictFlag } from "@/features/dishes/dish-badges";
import { quoted } from "@/lib/quote";

import {
  deletionText,
  deletionTitle,
  ingredientCountLabel,
  positionLabel,
  storeLabelError,
} from "./store-text";

const NO_STORES: Shown<Store>[] = [];
const idOf = (store: Store) => store.id;

const LIST_LABEL = "Magasins, dans l’ordre de la liste de courses";
const KEYBOARD_INSTRUCTIONS =
  "Pour déplacer un magasin, appuyez sur Espace, utilisez les flèches haut et bas, puis appuyez de nouveau sur Espace pour le déposer, ou sur Échap pour annuler.";
const CREATE_FAILED = "Le magasin n’a pas pu être créé. Réessayez.";
const SAVE_FAILED =
  "L’enregistrement a échoué : rien n’a été modifié. Réessayez.";
const MOVE_FAILED =
  "Le déplacement a échoué : l’ordre n’a pas changé. Réessayez.";
const DELETE_FAILED =
  "La suppression a échoué : le magasin est toujours là. Réessayez.";
const DEFAULT_FAILED =
  "Le choix n’a pas pu être enregistré : le magasin par défaut n’a pas changé. Réessayez.";

/**
 * The stores of the household, opened from the shopping list, in the order
 * of its sections: created at the bottom, renamed in place, moved by their
 * handle (drag, or « Monter / Descendre »), deleted after a confirmation
 * that says how many ingredients go « Sans magasin ». Nothing is prefilled.
 */
export function StoresScreen() {
  const stores = useStores();
  const uses = useStoreUses();
  const defaultStoreId = useDefaultStoreId();
  const localStore = useLocalStore();
  const [deleting, setDeleting] = useState<Shown<Store> | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const shown = useKeptRows(
    stores ?? NO_STORES,
    editing === null ? [] : [editing],
    idOf,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const removing = useRef(false);

  async function remove(store: Shown<Store>) {
    if (removing.current) return;
    removing.current = true;
    try {
      await localStore.stores.remove(store.id, store);
      setFailure(null);
    } catch (error) {
      console.error(error);
      setFailure(DELETE_FAILED);
    } finally {
      removing.current = false;
      setDeleting(null);
    }
  }

  return (
    <>
      <Link
        href="/courses"
        className="-mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground [&_svg]:size-4.5"
      >
        <ArrowLeft aria-hidden="true" />
        Liste de courses
      </Link>
      <PageHeader
        title="Magasins"
        description="La liste de courses suit cet ordre : rangez vos magasins dans celui de votre tournée."
      />

      {stores && uses && defaultStoreId !== undefined ? (
        <div className="max-w-160">
          {failure ? (
            <p
              role="alert"
              className="mt-4 flex items-center gap-1.5 text-sm text-destructive"
            >
              <CircleAlert aria-hidden="true" className="size-4" />
              {failure}
            </p>
          ) : null}

          {shown.length > 0 ? (
            <StoreList
              stores={shown}
              editing={editing}
              onEditingChange={setEditing}
              uses={uses}
              defaultStoreId={defaultStoreId}
              onDelete={setDeleting}
              onFailure={setFailure}
            />
          ) : (
            <Empty
              icon={<StoreIcon aria-hidden="true" className="size-6" />}
              title="Pas encore de magasin"
              text="Créez les magasins où vous faites vos courses : la liste sera rangée par magasin. Sans magasin, tous les articles restent dans une seule liste."
            />
          )}

          <AddStore stores={stores} />

          {stores.length > 0 ? (
            <DefaultStoreChoice
              stores={stores}
              defaultStoreId={defaultStoreId}
              onFailure={setFailure}
            />
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void remove(deleting);
        }}
        title={deleting ? deletionTitle(deleting.label) : ""}
        description={
          deleting
            ? deletionText(
                uses?.byStore[deleting.id] ?? 0,
                uses?.dishesByStore[deleting.id] ?? 0,
                // Where its dishes without ingredient go then.
                stores?.find(
                  (store) =>
                    store.id === defaultStoreId && store.id !== deleting.id,
                )?.label ?? null,
                uses?.regularItemsByStore[deleting.id] ?? 0,
              )
            : ""
        }
        confirmLabel="Supprimer"
        destructive
      />
    </>
  );
}

type StoreListProps = {
  stores: Shown<Store>[];
  /** The store open for its name, if any. */
  editing: string | null;
  onEditingChange: (id: string | null) => void;
  uses: StoreUses;
  defaultStoreId: string | null;
  onDelete: (store: Shown<Store>) => void;
  onFailure: (message: string | null) => void;
};

/**
 * The sortable list (`.catlist--sortable`), « Sans magasin » fixed at the
 * bottom. Each move is written at once; until the database says so, the list
 * keeps the order the person made.
 */
function StoreList({
  stores,
  editing,
  onEditingChange,
  uses,
  defaultStoreId,
  onDelete,
  onFailure,
}: StoreListProps) {
  const localStore = useLocalStore();
  const [order, setOrder] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{
    id: string;
    anchor: HTMLElement;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // The button of a store closed in place, or moved by the menu, takes the
  // focus back.
  const [refocus, setRefocus] = useState<{
    id: string;
    target: "edit" | "grip";
  } | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const grips = useRef(new Map<string, HTMLButtonElement>());

  const ids = stores.map((store) => store.id);
  // The order made here is dropped once the database has it, or once a store
  // came or went meanwhile.
  if (order !== null && (sameOrder(order, ids) || !sameSet(order, ids))) {
    setOrder(null);
  }
  const byId = new Map(stores.map((store) => [store.id, store]));
  const shown =
    order !== null && sameSet(order, ids)
      ? order.map((id) => byId.get(id)!)
      : stores;
  const shownIds = shown.map((store) => store.id);

  useEffect(() => {
    if (refocus === null) return;
    const elements = refocus.target === "edit" ? editButtons : grips;
    elements.current.get(refocus.id)?.focus();
  }, [refocus]);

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
    localStore.stores.move(id, to).catch((error: unknown) => {
      console.error(error);
      setOrder(null);
      onFailure(MOVE_FAILED);
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    move(String(active.id), indexOf(over.id));
  }

  /** « Monter » / « Descendre »: moves the store of the open menu by one. */
  function moveFromMenu(offset: -1 | 1) {
    if (!menu) return;
    const from = indexOf(menu.id);
    move(menu.id, from + offset);
    setAnnouncement(position(menu.id, from + offset));
    // The handle keeps the focus, to move the store again.
    setRefocus({ id: menu.id, target: "grip" });
  }

  const menuIndex = menu ? indexOf(menu.id) : -1;

  return (
    <>
      <DndContext
        id="stores"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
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
            {shown.map((store) => (
              <StoreRow
                key={store.id}
                store={store}
                isDefault={store.id === defaultStoreId}
                count={uses.byStore[store.id] ?? 0}
                editing={editing === store.id}
                registerGrip={(element) => keep(grips, store.id, element)}
                registerEdit={(element) => keep(editButtons, store.id, element)}
                stores={stores}
                onOpenMenu={(anchor) => setMenu({ id: store.id, anchor })}
                onEdit={() => {
                  setRefocus(null);
                  onEditingChange(store.id);
                }}
                onEditDone={() => {
                  onEditingChange(null);
                  setRefocus({ id: store.id, target: "edit" });
                }}
                onDelete={() => onDelete(store)}
              />
            ))}
          </SortableContext>
          <li className="flex min-h-14 items-center gap-3 border-t border-border py-1 pr-4 pl-4 text-muted-foreground">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">Sans magasin</span>
              <span className="text-sm">{ingredientCountLabel(uses.none)}</span>
            </span>
            <span className="flex-none text-sm">Toujours en dernier</span>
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
          aria-label={menu ? `Déplacer ${nameOf(menu.id)}` : undefined}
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
            disabled={menuIndex < 0 || menuIndex >= shown.length - 1}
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

type StoreRowProps = {
  store: Shown<Store>;
  /** Where the dishes without ingredient go (ticket #101). */
  isDefault: boolean;
  count: number;
  editing: boolean;
  /** Every store, for a name that must stay unique. */
  stores: Store[];
  registerGrip: (element: HTMLButtonElement | null) => void;
  registerEdit: (element: HTMLButtonElement | null) => void;
  onOpenMenu: (anchor: HTMLElement) => void;
  onEdit: () => void;
  onEditDone: () => void;
  onDelete: () => void;
};

function StoreRow({
  store,
  isDefault,
  count,
  editing,
  stores,
  registerGrip,
  registerEdit,
  onOpenMenu,
  onEdit,
  onEditDone,
  onDelete,
}: StoreRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: store.id,
    disabled: editing,
    attributes: { roleDescription: "élément déplaçable" },
  });
  // Space takes and drops the store: the click the browser sends when the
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
        "relative border-t border-border first:border-t-0",
        isDragging && "z-10",
      )}
    >
      {editing ? (
        <StoreEditor store={store} stores={stores} onDone={onEditDone} />
      ) : (
        <div
          className={cn(
            "flex min-h-14 items-center py-1 pr-1 pl-1 first:rounded-t-xl",
            store.conflictKind !== null &&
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
            aria-label={`Déplacer ${store.label}`}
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
          <span className="flex min-w-0 flex-1 flex-col items-start">
            <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium wrap-anywhere">{store.label}</span>
              {isDefault ? (
                <span className="inline-flex h-6 items-center rounded-full border border-border bg-muted px-2 text-xs/none font-semibold whitespace-nowrap text-muted-foreground">
                  Par défaut
                </span>
              ) : null}
              <ConflictFlag row={store} />
            </span>
            <span className="text-sm text-muted-foreground">
              {ingredientCountLabel(count)}
            </span>
          </span>
          <button
            type="button"
            ref={registerEdit}
            aria-label={`Renommer ${store.label}`}
            onClick={onEdit}
            className={ICON_BUTTON}
          >
            <Pencil aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Supprimer ${store.label}`}
            onClick={onDelete}
            className={ICON_BUTTON}
          >
            <Trash2 aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

type StoreEditorProps = {
  store: Shown<Store>;
  stores: Store[];
  /** Saved or cancelled. */
  onDone: () => void;
};

/**
 * A store opened in place (`.cateditor`): its name. Nothing is written
 * before « Enregistrer », nor if it is the name it opened with (ticket
 * #190); Escape cancels.
 */
function StoreEditor({ store, stores, onDone }: StoreEditorProps) {
  const localStore = useLocalStore();
  const [opened] = useState(store);
  const [label, setLabel] = useState(opened.label);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const errorId = useId();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (label.trim() === opened.label) {
      onDone();
      return;
    }
    const nameError = storeLabelError(label, stores, opened.id);
    if (nameError) {
      setError(nameError);
      return;
    }
    setSaving(true);
    try {
      await localStore.stores.rename(opened.id, label.trim(), opened);
    } catch (failure) {
      console.error(failure);
      setSaving(false);
      setError(SAVE_FAILED);
      return;
    }
    onDone();
  }

  return (
    <form
      aria-label={`Renommer le magasin ${store.label}`}
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDone();
        }
      }}
      className="flex flex-col gap-4 bg-muted p-4"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-sm font-semibold">
          Nom
        </label>
        <Input
          id={nameId}
          autoFocus
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
            setError(null);
          }}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          aria-invalid={error !== null || undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            FIELD,
            error && "border-destructive dark:border-destructive",
          )}
        />
        {error ? (
          <p
            id={errorId}
            role="alert"
            className="flex items-center gap-1.5 text-sm text-destructive"
          >
            <CircleAlert aria-hidden="true" className="size-4" />
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onDone}
          className={BUTTON_OUTLINE}
        >
          Annuler
        </Button>
        <Button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

type DefaultStoreChoiceProps = {
  stores: Store[];
  defaultStoreId: string | null;
  onFailure: (message: string | null) => void;
};

/**
 * Where the planned dishes without ingredient go in the shopping list, for
 * the whole household (ticket #101): one store, or none. Written at once;
 * the lines follow, those moved by hand excepted.
 */
function DefaultStoreChoice({
  stores,
  defaultStoreId,
  onFailure,
}: DefaultStoreChoiceProps) {
  const localStore = useLocalStore();
  const titleId = useId();
  const textId = useId();
  const choosing = useRef(false);

  async function choose(storeId: string | null) {
    if (choosing.current || storeId === defaultStoreId) return;
    choosing.current = true;
    try {
      await localStore.stores.setDefault(storeId);
      onFailure(null);
    } catch (error) {
      console.error(error);
      onFailure(DEFAULT_FAILED);
    } finally {
      choosing.current = false;
    }
  }

  const option = (storeId: string | null, icon: ReactNode, label: string) => {
    const checked = storeId === defaultStoreId;
    return (
      <button
        key={storeId ?? "none"}
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={() => void choose(storeId)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm font-medium hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:font-semibold [&_svg]:size-5 [&_svg]:flex-none [&_svg]:text-muted-foreground"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {checked ? (
          <Check aria-hidden="true" className="text-primary!" />
        ) : null}
      </button>
    );
  };

  return (
    <section aria-labelledby={titleId} className="mt-8">
      <h2 id={titleId} className="text-base font-semibold">
        Magasin par défaut
      </h2>
      <p id={textId} className="mt-1 text-sm text-muted-foreground">
        Les plats sans ingrédient se rangent dans ce magasin, sur tous les
        appareils du foyer. Les articles et les ingrédients sans magasin restent
        dans {quoted("Sans magasin")}.
      </p>
      <div
        role="radiogroup"
        aria-labelledby={titleId}
        aria-describedby={textId}
        className="mt-2 rounded-xl border border-border bg-card p-1"
      >
        {stores
          .filter((store) => store.conflictOf === null)
          .map((store) =>
            option(store.id, <StoreIcon aria-hidden="true" />, store.label),
          )}
        {option(
          null,
          <Ban aria-hidden="true" />,
          `Aucun : ${quoted("Sans magasin")}`,
        )}
      </div>
    </section>
  );
}

/**
 * Creates a store (`.catadd`), after the last one. The field stays ready for
 * the next one.
 */
function AddStore({ stores }: { stores: Store[] }) {
  const localStore = useLocalStore();
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const creating = useRef(false);
  const fieldId = useId();
  const errorId = useId();
  const hintId = useId();

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating.current) return;
    const nameError = storeLabelError(label, stores);
    if (nameError) {
      setError(nameError);
      return;
    }
    creating.current = true;
    try {
      await localStore.stores.create({ label: label.trim() });
      setLabel("");
    } catch (failure) {
      console.error(failure);
      setError(CREATE_FAILED);
    } finally {
      creating.current = false;
    }
  }

  const hint = stores.length > 0;
  const describedBy = [error ? errorId : null, hint ? hintId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="mt-6">
      <form onSubmit={add} className="flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-sm font-semibold">
            Nouveau magasin
          </label>
          <Input
            id={fieldId}
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
              setError(null);
            }}
            placeholder="Ex. Fromager"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={LABEL_MAX_LENGTH}
            aria-invalid={error !== null || undefined}
            aria-describedby={describedBy || undefined}
            className={cn(
              FIELD,
              error && "border-destructive dark:border-destructive",
            )}
          />
        </div>
        <Button type="submit" className={BUTTON_PRIMARY}>
          <Plus aria-hidden="true" />
          Ajouter
        </Button>
      </form>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 flex items-center gap-1.5 text-sm text-destructive"
        >
          <CircleAlert aria-hidden="true" className="size-4" />
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-2 text-sm text-muted-foreground">
          Il s’ajoute en fin de liste, avant {quoted("Sans magasin")}. Glissez
          la poignée pour le déplacer, ou touchez-la pour{" "}
          {quoted("Monter / Descendre")}.
        </p>
      ) : null}
    </div>
  );
}

type EmptyProps = { icon: ReactNode; title: string; text: string };

function Empty({ icon, title, text }: EmptyProps) {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-input px-6 py-10 text-center">
      <span className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-primary">
        {icon}
      </span>
      <h2 className="font-display text-xl/7 font-semibold">{title}</h2>
      <p className="max-w-88 text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

/** Remembers the element of a store, or forgets it once unmounted. */
function keep<Element>(
  elements: { current: Map<string, Element> },
  id: string,
  element: Element | null,
) {
  if (element) elements.current.set(id, element);
  else elements.current.delete(id);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}
