"use client";

import { CookingPot, Plus, Search, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  FIELD,
  ICON_BUTTON,
} from "@/components/ui/styles";
import { useCategories, useDish, useDishes } from "@/lib/local-db/hooks";
import type { DishView } from "@/lib/local-db/queries";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { useSyncStatus } from "@/lib/sync-status";

import { DishDetail } from "./dish-detail";
import { DishForm } from "./dish-form";
import { DishList } from "./dish-list";
import {
  capitalize,
  categoryCountLabel,
  dishCountLabel,
  resultCountLabel,
} from "./dish-text";

/** The panel opened over the list. */
type Panel =
  | { kind: "detail"; dishId: string }
  /** `dishId: null` creates a dish, named `name` when it comes from a search. */
  | { kind: "form"; dishId: string | null; name?: string };

/**
 * The dishes of the household: the list with its search and its category
 * filter, and over it the panel of a dish, in reading then in a form.
 */
export function DishesScreen() {
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);

  const categories = useCategories();
  // A category deleted meanwhile (here or on another device) filters nothing.
  const category = categories?.find((item) => item.id === categoryId) ?? null;
  const list = useDishes({ search, categoryId: category?.id });
  const syncStatus = useSyncStatus();

  const loaded = list !== undefined && categories !== undefined;
  const isEmpty = loaded && list.total === 0;
  const query = search.trim();
  const narrowed = query !== "" || category !== null;

  const showAll = () => {
    setSearch("");
    setCategoryId(null);
  };
  const newDish = (name?: string) =>
    setPanel({ kind: "form", dishId: null, name });
  const closePanel = () => setPanel(null);

  let description: ReactNode;
  if (loaded) {
    description = isEmpty ? (
      "Aucun plat pour l’instant"
    ) : (
      <p className="flex flex-wrap gap-x-2 lg:gap-x-1.5">
        <span>{dishCountLabel(list.total)}</span>
        <span aria-hidden="true" className="hidden lg:inline">
          ·
        </span>
        <span>{categoryCountLabel(categories.length)}</span>
      </p>
    );
  }

  return (
    <>
      <PageHeader
        title="Plats"
        description={description}
        actions={
          <Button className={BUTTON_PRIMARY} onClick={() => newDish()}>
            <Plus aria-hidden="true" />
            Nouveau plat
          </Button>
        }
      />

      {loaded && !isEmpty ? (
        <>
          <div className="mt-3 flex flex-col gap-1 lg:mt-5 lg:flex-row lg:items-start lg:gap-4">
            <div className="relative lg:flex-[0_0_20rem]">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Rechercher un plat"
                aria-label="Rechercher un plat"
                autoComplete="off"
                enterKeyHint="search"
                maxLength={LABEL_MAX_LENGTH}
                className={`${FIELD} pr-11 pl-10.5 [&::-webkit-search-cancel-button]:hidden`}
              />
              {search !== "" ? (
                <button
                  type="button"
                  aria-label="Effacer la recherche"
                  onClick={() => setSearch("")}
                  className={`${ICON_BUTTON} absolute top-0 right-0`}
                >
                  <X aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div
              role="group"
              aria-label="Filtrer par catégorie"
              className="-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:gap-y-0 lg:overflow-visible lg:px-0"
            >
              <Chip
                pressed={category === null}
                onClick={() => setCategoryId(null)}
              >
                Tous
              </Chip>
              {categories.map((item) => (
                <Chip
                  key={item.id}
                  pressed={item.id === category?.id}
                  onClick={() => setCategoryId(item.id)}
                >
                  {item.label}
                </Chip>
              ))}
            </div>
          </div>

          {narrowed && list.dishes.length > 0 ? (
            <p
              role="status"
              className="mt-1 flex min-h-11 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
            >
              {resultCountLabel(list.dishes.length, list.total)}
              <button
                type="button"
                onClick={showAll}
                className="min-h-11 font-semibold text-primary underline underline-offset-4"
              >
                Tout afficher
              </button>
            </p>
          ) : null}

          {list.dishes.length > 0 ? (
            <DishList
              dishes={list.dishes}
              showPending={syncStatus !== "synced"}
              onOpen={(dish) => setPanel({ kind: "detail", dishId: dish.id })}
            />
          ) : query !== "" ? (
            <EmptyState
              icon={<Search aria-hidden="true" />}
              title={
                category
                  ? `Aucun plat nommé « ${query} » dans « ${category.label} »`
                  : `Aucun plat nommé « ${query} »`
              }
              text="Vérifiez l’orthographe, ou ajoutez-le à vos plats."
            >
              <Button
                className={BUTTON_PRIMARY}
                onClick={() => newDish(capitalize(query))}
              >
                <Plus aria-hidden="true" />
                Créer « {capitalize(query)} »
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Search aria-hidden="true" />}
              title={`Aucun plat dans « ${category?.label} »`}
              text="Les plats rangés dans cette catégorie s’afficheront ici."
            >
              <Button
                variant="outline"
                className={BUTTON_OUTLINE}
                onClick={showAll}
              >
                Tout afficher
              </Button>
            </EmptyState>
          )}
        </>
      ) : null}

      {isEmpty ? (
        <EmptyState
          icon={<CookingPot aria-hidden="true" />}
          title="Votre carnet de plats est vide"
          text="Ajoutez les plats que vous cuisinez souvent : vous les retrouverez ici pour composer vos menus et vos listes de courses."
        >
          <Button className={BUTTON_PRIMARY} onClick={() => newDish()}>
            <Plus aria-hidden="true" />
            Ajouter un premier plat
          </Button>
        </EmptyState>
      ) : null}

      {/* Mobile: the button floats above the tab bar. */}
      {loaded && !isEmpty ? (
        <>
          <div aria-hidden="true" className="h-16 lg:hidden" />
          <Button
            className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.5rem+env(safe-area-inset-bottom)+0.75rem)] z-20 h-13 gap-2 rounded-full pr-4.5 pl-3.5 text-sm font-semibold shadow-md hover:bg-primary/90 lg:hidden [&_svg:not([class*='size-'])]:size-5"
            onClick={() => newDish()}
          >
            <Plus aria-hidden="true" />
            Nouveau plat
          </Button>
        </>
      ) : null}

      {panel?.kind === "detail" ? (
        <DishDetail
          dishId={panel.dishId}
          onClose={closePanel}
          onEdit={(dishId) => setPanel({ kind: "form", dishId })}
          onOpenDish={(dishId) => setPanel({ kind: "detail", dishId })}
        />
      ) : null}
      {panel?.kind === "form" ? (
        <DishFormPanel
          key={panel.dishId ?? "new"}
          dishId={panel.dishId}
          initialName={panel.name}
          onClose={closePanel}
          onOpenDish={(dishId) => setPanel({ kind: "detail", dishId })}
        />
      ) : null}
    </>
  );
}

type DishFormPanelProps = {
  dishId: string | null;
  initialName?: string;
  onClose: () => void;
  onOpenDish: (dishId: string) => void;
};

/** Opens the form once the dish to change has been read. */
function DishFormPanel({
  dishId,
  initialName,
  onClose,
  onOpenDish,
}: DishFormPanelProps) {
  const dish = useDish(dishId);
  // The form reads the dish once: later changes of the database (the save
  // itself, a deletion) must not reach it.
  const [opened, setOpened] = useState<DishView | null>(null);
  if (dish && opened === null) setOpened(dish);

  // The dish was deleted before the form could open: nothing to change.
  const missing = dishId !== null && dish === null && opened === null;
  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);

  if (dishId !== null && opened === null) return null;

  return (
    <DishForm
      dish={opened}
      initialName={initialName}
      onClose={onClose}
      onSaved={onClose}
      onDeleted={onClose}
      onOpenDish={onOpenDish}
    />
  );
}

type EmptyStateProps = {
  icon: ReactNode;
  title: string;
  text: string;
  children: ReactNode;
};

function EmptyState({ icon, title, text, children }: EmptyStateProps) {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-dashed border-input px-6 py-10 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary [&_svg]:size-6">
        {icon}
      </span>
      <h2 className="font-display text-xl/7 font-semibold">{title}</h2>
      <p className="max-w-88 text-sm text-muted-foreground">{text}</p>
      <div className="mt-3">{children}</div>
    </div>
  );
}
