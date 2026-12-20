"use client";

import { cn } from "cn";
import { Check, Plus, Search } from "lucide-react";
import { useRef, useState } from "react";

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
import { CategoryTag, ConflictFlag } from "@/features/dishes/dish-badges";
import {
  CategoryFilter,
  DishSearchField,
} from "@/features/dishes/dish-filters";
import { DishFormPanel } from "@/features/dishes/dish-form-panel";
import { capitalize } from "@/features/dishes/dish-text";
import {
  useCategories,
  useDishes,
  useLocalStore,
  useMeals,
} from "@/lib/local-db/hooks";
import type { DishView } from "@/lib/local-db/queries";
import type { MealRef } from "@/lib/local-db/store";
import { addDays, type CivilDate } from "@/lib/model/dates";

import {
  addButtonLabel,
  alreadyInMealLabel,
  creationSubtitle,
  LAST_TIME_LOOKBACK_DAYS,
  lastMealDates,
  lastTimeLabel,
  noResultText,
  pickerSubtitle,
  pickerTitle,
} from "./meal-picker-text";

const ADD_FAILED = "Les plats n’ont pas pu être ajoutés. Réessayez.";

type MealPickerProps = {
  meal: MealRef;
  today: CivilDate;
  onClose: () => void;
};

/**
 * Chooses the dishes of a meal: search, one category, several dishes checked
 * then added at once. A dish that does not exist yet is created from here,
 * with the dish form, and joins the meal right away.
 */
export function MealPicker({ meal, today, onClose }: MealPickerProps) {
  const store = useLocalStore();
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const adding = useRef(false);

  const categories = useCategories();
  const category = categories?.find((item) => item.id === categoryId) ?? null;
  const list = useDishes({ search, categoryId: category?.id });
  const [day] = useMeals(meal.date, 1) ?? [];
  const past = useMeals(
    addDays(today, -LAST_TIME_LOOKBACK_DAYS),
    LAST_TIME_LOOKBACK_DAYS,
  );

  const inMeal = new Set(day?.[meal.slot].map((entry) => entry.dish.id));
  const lastDates = past
    ? lastMealDates(past, today)
    : new Map<string, CivilDate>();
  const query = search.trim();
  const loaded = list !== undefined && categories !== undefined;

  const toggle = (dishId: string) => {
    setError(null);
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(dishId)) next.add(dishId);
      return next;
    });
  };

  // A dish added meanwhile (here or on another device) is no longer to add.
  const toAdd = [...selected].filter((dishId) => !inMeal.has(dishId));

  const add = async () => {
    if (toAdd.length === 0 || adding.current) return;
    adding.current = true;
    try {
      await store.meals.addDishes(meal, toAdd);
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
              value={category?.id ?? null}
              onChange={setCategoryId}
              className="lg:-mx-6 lg:px-6"
            />
          ) : null}
        </div>

        <SheetBody className="pt-1">
          {loaded && list.dishes.length > 0 ? (
            <ul aria-label="Plats" className="-mx-2">
              {list.dishes.map((dish) => (
                <li key={dish.id}>
                  <PickRow
                    dish={dish}
                    inMeal={inMeal.has(dish.id)}
                    checked={selected.has(dish.id)}
                    note={
                      inMeal.has(dish.id)
                        ? alreadyInMealLabel(meal.slot)
                        : lastDates.has(dish.id)
                          ? lastTimeLabel(lastDates.get(dish.id)!)
                          : null
                    }
                    onToggle={() => toggle(dish.id)}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {loaded && list.dishes.length > 0 && query !== "" ? (
            <button
              type="button"
              className="-mx-2 mt-1 flex min-h-14 w-[calc(100%+1rem)] items-center gap-3 rounded-md p-2 text-left font-semibold text-primary hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              onClick={() => setCreating(capitalize(query))}
            >
              <Plus aria-hidden="true" className="size-5 w-6" />
              Créer « {capitalize(query)} »
            </button>
          ) : null}

          {loaded && list.dishes.length === 0 ? (
            <Empty
              query={query}
              category={category?.label ?? null}
              bookEmpty={list.total === 0}
              meal={meal}
              onCreate={(name) => setCreating(name)}
            />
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
            aria-disabled={toAdd.length === 0}
            onClick={add}
          >
            {addButtonLabel(toAdd.length)}
          </Button>
        </SheetFooter>

        {creating !== null ? (
          <DishFormPanel
            dishId={null}
            initialName={creating}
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

type PickRowProps = {
  dish: DishView;
  /** Already in the meal: shown checked, cannot be unchecked. */
  inMeal: boolean;
  checked: boolean;
  /** « Dernière fois : … » or « Déjà au dîner ». */
  note: string | null;
  onToggle: () => void;
};

function PickRow({ dish, inMeal, checked, note, onToggle }: PickRowProps) {
  const on = inMeal || checked;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-disabled={inMeal || undefined}
      className={cn(
        "flex min-h-14 w-full items-center gap-3 rounded-md p-2 text-left transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        on && "bg-accent",
        inMeal && "cursor-default",
      )}
      onClick={inMeal ? undefined : onToggle}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-6 flex-none place-items-center rounded-lg border-[1.5px] border-input bg-card text-transparent",
          on && "border-primary bg-primary text-primary-foreground",
          inMeal && "opacity-60",
        )}
      >
        <Check className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{dish.name}</span>
        <ConflictFlag dish={dish} />
        {dish.categories.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {dish.categories.map((category) => (
              <CategoryTag key={category.id} category={category} />
            ))}
          </span>
        ) : null}
        {note ? (
          <span className="basis-full text-[0.8125rem]/[1.125rem] text-muted-foreground">
            {note}
          </span>
        ) : null}
      </span>
    </button>
  );
}

type EmptyProps = {
  query: string;
  category: string | null;
  /** No dish at all in the book. */
  bookEmpty: boolean;
  meal: MealRef;
  onCreate: (name: string) => void;
};

function Empty({ query, category, bookEmpty, meal, onCreate }: EmptyProps) {
  let title: string;
  let text: string;
  if (query !== "") {
    title = `Aucun plat nommé « ${query} »`;
    text = noResultText(meal.date, meal.slot);
  } else if (bookEmpty) {
    title = "Votre carnet de plats est vide";
    text = noResultText(meal.date, meal.slot, true);
  } else {
    title = `Aucun plat dans « ${category} »`;
    text = "Choisissez une autre catégorie, ou créez un plat.";
  }
  const name = capitalize(query);

  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary">
        <Search aria-hidden="true" className="size-6" />
      </span>
      <h3 className="font-display text-xl/7 font-semibold">{title}</h3>
      <p className="max-w-80 text-sm text-muted-foreground">{text}</p>
      <Button
        className={cn(BUTTON_PRIMARY, "mt-3")}
        onClick={() => onCreate(name)}
      >
        <Plus aria-hidden="true" />
        {name !== "" ? `Créer « ${name} »` : "Créer un plat"}
      </Button>
    </div>
  );
}
