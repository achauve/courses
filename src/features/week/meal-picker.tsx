"use client";

import { cn } from "cn";
import { Check, Plus, Search, StickyNote } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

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
import { BUTTON_PRIMARY } from "@/components/ui/styles";
import { ConflictFlag } from "@/features/dishes/dish-badges";
import {
  CategoryFilter,
  CourseFilter,
  DishSearchField,
} from "@/features/dishes/dish-filters";
import { DishFormPanel } from "@/features/dishes/dish-form-panel";
import { DishTags, hasDishTags } from "@/features/dishes/dish-tags";
import { capitalize, noDishTitle } from "@/features/dishes/dish-text";
import {
  useCategories,
  useDishes,
  useLastMealDates,
  useLocalStore,
  useMeals,
  useNoteUses,
  type DishView,
  type MealRef,
} from "@/lib/local-db/hooks";
import type { Course } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { normalizeLabel } from "@/lib/model/labels";

import {
  addButtonLabel,
  alreadyInMealLabel,
  CREATE_DISH_HINT,
  createDishLabel,
  creationSubtitle,
  firstDishText,
  lastTimeLabel,
  matchingNotes,
  NO_DISH_TEXT,
  noDishContains,
  NOTE_HINT,
  noteAsIsLabel,
  noteUseLabel,
  pickerSubtitle,
  pickerTitle,
  withQueryTitle,
} from "./meal-picker-text";

const ADD_FAILED = "L’ajout n’a pas abouti. Réessayez.";

/** A row the size of a dish, checked or not, in the panel. */
const ROW =
  "flex min-h-14 w-full items-center gap-3 rounded-md p-2 text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

type MealPickerProps = {
  meal: MealRef;
  today: CivilDate;
  onClose: () => void;
};

/**
 * Chooses what goes in a meal: search, one category, several dishes checked
 * then added at once. What was typed can also become a dish, created here
 * with the dish form and added right away, or be noted as is: a free text,
 * checked like a dish. Free texts already written come back while typing.
 */
export function MealPicker({ meal, today, onClose }: MealPickerProps) {
  const store = useLocalStore();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [course, setCourse] = useState<Course | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Free texts checked, by comparison key, as they will be written. */
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map());
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const adding = useRef(false);

  const categories = useCategories();
  const category = categories?.find((item) => item.id === categoryId) ?? null;
  const chosen = useMemo(() => (category ? [category] : []), [category]);
  const categoryIds = useMemo(() => chosen.map((item) => item.id), [chosen]);
  const list = useDishes({ search, categoryIds, course });
  const [day] = useMeals(meal.date, 1) ?? [];
  const lastDates = useLastMealDates(today);
  const noteUses = useNoteUses(today);

  const items = day?.items[meal.slot] ?? [];
  const inMeal = new Set(
    items.flatMap((item) => (item.kind === "dish" ? [item.dish.id] : [])),
  );
  const notesInMeal = new Set(
    items.flatMap((item) =>
      item.kind === "note" ? [normalizeLabel(item.note.label)] : [],
    ),
  );
  const query = search.trim();
  const loaded = list !== undefined && categories !== undefined;
  const noted = matchingNotes(noteUses ?? [], query);

  const toggle = (dishId: string) => {
    setError(null);
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(dishId)) next.add(dishId);
      return next;
    });
  };
  const toggleNote = (label: string) => {
    setError(null);
    const key = normalizeLabel(label);
    setNotes((current) => {
      const next = new Map(current);
      if (!next.delete(key)) next.set(key, label);
      return next;
    });
  };

  // What was added meanwhile (here or on another device) is no longer to add.
  const toAdd = [...selected].filter((dishId) => !inMeal.has(dishId));
  const notesToAdd = [...notes]
    .filter(([key]) => !notesInMeal.has(key))
    .map(([, label]) => label);
  const nothingToAdd = toAdd.length === 0 && notesToAdd.length === 0;

  const add = async () => {
    if (nothingToAdd || adding.current) return;
    adding.current = true;
    try {
      if (toAdd.length > 0) await store.meals.addDishes(meal, toAdd);
      for (const label of notesToAdd) await store.meals.addNote(meal, label);
      onClose();
    } catch (failure) {
      console.error(failure);
      setError(ADD_FAILED);
    } finally {
      adding.current = false;
    }
  };

  const createdDish = async (dishId: string) => {
    setCreating(null);
    try {
      await store.meals.addDishes(meal, [dishId]);
    } catch (failure) {
      // The dish exists: it stays checked, to be added with the others.
      console.error(failure);
      setSelected((current) => new Set(current).add(dishId));
    }
  };

  const noteRow = (label: string, text: ReactNode, hint: string) => {
    const key = normalizeLabel(label);
    const there = notesInMeal.has(key);
    return (
      <CheckRow
        checked={notes.has(key)}
        inMeal={there}
        note={there ? alreadyInMealLabel(meal.slot) : hint}
        onToggle={() => toggleNote(label)}
      >
        <span className="inline-flex items-baseline gap-1.5 italic">
          <StickyNote
            aria-hidden="true"
            className="size-4 flex-none self-center text-muted-foreground"
          />
          {text}
        </span>
      </CheckRow>
    );
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="h-[calc(100dvh-2.5rem)] lg:h-[min(42rem,calc(100dvh-4rem))]">
        <SheetHeader closeLabel="Fermer">
          <SheetTitle>{pickerTitle(meal.slot)}</SheetTitle>
          <SheetDescription>{pickerSubtitle(meal.date)}</SheetDescription>
        </SheetHeader>

        <div className="flex flex-none flex-col gap-1 px-4 lg:px-6">
          <DishSearchField value={search} onChange={setSearch} />
          {categories ? (
            <CategoryFilter
              categories={categories}
              value={categoryIds}
              onChange={(ids) => setCategoryId(ids[0] ?? null)}
              className="lg:-mx-6 lg:px-6"
            />
          ) : null}
          <CourseFilter
            value={course}
            onChange={setCourse}
            className="lg:-mx-6 lg:px-6"
          />
        </div>

        <SheetBody className="pt-1">
          {loaded && list.dishes.length > 0 ? (
            <ul aria-label="Plats" className="-mx-2">
              {list.dishes.map((dish) => (
                <li key={dish.id}>
                  <DishRow
                    dish={dish}
                    inMeal={inMeal.has(dish.id)}
                    checked={selected.has(dish.id)}
                    note={
                      inMeal.has(dish.id)
                        ? alreadyInMealLabel(meal.slot)
                        : lastDates?.has(dish.id)
                          ? lastTimeLabel(lastDates.get(dish.id)!)
                          : null
                    }
                    onToggle={() => toggle(dish.id)}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {loaded && list.dishes.length === 0 && query !== "" ? (
            noted.length > 0 ? (
              <p className="pt-2 text-sm text-muted-foreground">
                {noDishContains(query)}
              </p>
            ) : (
              <Empty
                title={noDishTitle(query, chosen, course)}
                text={NO_DISH_TEXT}
              />
            )
          ) : null}

          {loaded && list.dishes.length === 0 && query === "" ? (
            <Empty
              title={
                list.total === 0
                  ? "Votre carnet de plats est vide"
                  : noDishTitle("", chosen, course)
              }
              text={
                list.total === 0
                  ? firstDishText(meal.date, meal.slot)
                  : "Changez de filtre, ou créez un plat."
              }
            >
              <Button
                className={cn(BUTTON_PRIMARY, "mt-3")}
                onClick={() => setCreating("")}
              >
                <Plus aria-hidden="true" />
                Créer un plat
              </Button>
            </Empty>
          ) : null}

          {loaded && noted.length > 0 ? (
            <>
              <SectionLabel>Déjà noté</SectionLabel>
              <ul aria-label="Textes libres déjà notés" className="-mx-2">
                {noted.map((use) => (
                  <li key={use.label}>
                    {noteRow(use.label, use.label, noteUseLabel(use))}
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {loaded && query !== "" ? (
            <>
              <SectionLabel>{withQueryTitle(query)}</SectionLabel>
              <ul aria-label={withQueryTitle(query)} className="-mx-2">
                <li>
                  <button
                    type="button"
                    className={cn(ROW, "mt-1 font-semibold text-primary")}
                    onClick={() => setCreating(capitalize(query))}
                  >
                    <Plus aria-hidden="true" className="size-5 w-6 flex-none" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {createDishLabel(capitalize(query))}
                      <span className="text-[0.8125rem]/[1.125rem] font-normal text-muted-foreground">
                        {CREATE_DISH_HINT}
                      </span>
                    </span>
                  </button>
                </li>
                <li>{noteRow(query, noteAsIsLabel(query), NOTE_HINT)}</li>
              </ul>
            </>
          ) : null}
        </SheetBody>

        {error ? (
          <p
            role="alert"
            className="flex-none px-4 pb-2 text-sm text-destructive lg:px-6"
          >
            {error}
          </p>
        ) : null}
        <SheetFooter>
          <Button
            className={cn(
              BUTTON_PRIMARY,
              "flex-1 aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:hover:bg-muted lg:min-w-32 lg:flex-none",
            )}
            aria-disabled={nothingToAdd}
            onClick={add}
          >
            {addButtonLabel(toAdd.length, notesToAdd.length)}
          </Button>
        </SheetFooter>

        {creating !== null ? (
          <DishFormPanel
            dishId={null}
            initialName={creating || undefined}
            subtitle={creationSubtitle(meal.date, meal.slot)}
            submitLabel="Créer et ajouter"
            onSaved={createdDish}
            onClose={() => setCreating(null)}
            onOpenDish={() => setCreating(null)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h3 className="mt-4 mb-1 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
      {children}
    </h3>
  );
}

type CheckRowProps = {
  /** Already in the meal: shown checked, cannot be unchecked. */
  inMeal: boolean;
  checked: boolean;
  /** The line under the name. */
  note: string | null;
  onToggle: () => void;
  children: ReactNode;
};

/** A dish or a free text to check (`.pickrow`), on the whole width. */
function CheckRow({
  inMeal,
  checked,
  note,
  onToggle,
  children,
}: CheckRowProps) {
  const on = inMeal || checked;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-disabled={inMeal || undefined}
      className={cn(ROW, on && "bg-accent", inMeal && "cursor-default")}
      onClick={inMeal ? undefined : onToggle}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-6 flex-none place-items-center rounded-[0.5rem] border-[1.5px] border-input bg-card text-transparent",
          on && "border-primary bg-primary text-primary-foreground",
          inMeal && "opacity-60",
        )}
      >
        <Check className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {children}
        {note ? (
          <span className="basis-full text-[0.8125rem]/[1.125rem] text-muted-foreground">
            {note}
          </span>
        ) : null}
      </span>
    </button>
  );
}

type DishRowProps = Omit<CheckRowProps, "children"> & { dish: DishView };

function DishRow({ dish, ...row }: DishRowProps) {
  return (
    <CheckRow {...row}>
      <span className="font-medium">{dish.name}</span>
      <ConflictFlag row={dish} />
      {hasDishTags(dish) ? (
        <span className="flex flex-wrap gap-1">
          <DishTags dish={dish} />
        </span>
      ) : null}
    </CheckRow>
  );
}

type EmptyProps = { title: string; text: string; children?: ReactNode };

function Empty({ title, text, children }: EmptyProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary">
        <Search aria-hidden="true" className="size-6" />
      </span>
      <h3 className="font-display text-xl/7 font-semibold">{title}</h3>
      <p className="max-w-80 text-sm text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}
