/**
 * What the screen « Conflits à trier » says of each conflict
 * (design/mockups/conflits.html): what kind of element, what happened, the
 * two versions and the choices. Kept apart from the components.
 */
import {
  dishCountLabel,
  ingredientCountLabel,
} from "@/features/dishes/dish-text";
import {
  dayAnchor,
  dayNoun,
  mealTitle,
  SLOT_NOUN,
} from "@/features/week/week-text";
import type {
  Category,
  Conflict,
  ConflictSnapshot,
  ResolutionChoice,
} from "@/lib/local-db/hooks";
import { conflictKey, resolutionChoices } from "@/lib/local-db/hooks";
import { COURSE_LABELS } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { householdSettingsId } from "@/lib/model/ids";
import {
  replacementOf,
  shownDishOf,
  shownMealDishes,
  type ShownDish,
} from "@/lib/model/merged-dishes";
import { dishLineStore } from "@/lib/model/shopping-list";
import type { Rows } from "@/lib/model/schema";
import type { TableName } from "@/lib/model/tables";
import { quoted } from "@/lib/quote";

type AnyRow = Rows[TableName];

export interface VersionView {
  /** « Version en place », « Version d’Alex, mise de côté »… */
  label: string;
  value: string;
  /**
   * How the value shows: a free text in italics, the note of a meal upright
   * behind its icon, a category as a tag.
   */
  look: "plain" | "note" | "remark" | "category";
  category?: Category;
  meta: string | null;
  /** The choice this version offers; none when it cannot be kept. */
  action: { choice: ResolutionChoice; label: string } | null;
}

export interface ConflictView {
  /** Stable key of the conflict: its table and the row with the mention. */
  key: string;
  table: TableName;
  rowId: string;
  /** « Plat », « Liste de courses »… */
  kindLabel: string;
  /** The row whose mention the flag shows. */
  flagged: AnyRow;
  title: string;
  text: string;
  versions: [VersionView, VersionView];
  /** « Garder les deux plats », when both can be kept. */
  keepBoth: string | null;
  /** The dish whose card « Ouvrir la fiche » opens. */
  dishId: string | null;
  /** Where else the element can be seen, for the others. */
  link: { href: string; label: string } | null;
  /** The message once a choice is made. */
  done: Partial<Record<ResolutionChoice, string>>;
}

interface Words {
  kind: string;
  /** « ce plat » */
  this: string;
  /** « le plat » */
  the: string;
  plural: string | null;
  keep: string;
  remove: string;
  removed: string;
}

const WORDS: Record<TableName, Words> = {
  categories: {
    kind: "Catégorie",
    this: "cette catégorie",
    the: "la catégorie",
    plural: "catégories",
    keep: "Garder la catégorie",
    remove: "Supprimer la catégorie",
    removed: "supprimée",
  },
  dishes: {
    kind: "Plat",
    this: "ce plat",
    the: "le plat",
    plural: "plats",
    keep: "Garder le plat",
    remove: "Supprimer le plat",
    removed: "supprimé",
  },
  stores: {
    kind: "Magasin",
    this: "ce magasin",
    the: "le magasin",
    plural: "magasins",
    keep: "Garder le magasin",
    remove: "Supprimer le magasin",
    removed: "supprimé",
  },
  regularItems: {
    kind: "Article régulier",
    this: "cet article régulier",
    the: "l’article régulier",
    plural: "articles réguliers",
    keep: "Garder l’article",
    remove: "Supprimer l’article",
    removed: "supprimé des articles réguliers",
  },
  dishCategories: {
    kind: "Catégorie d’un plat",
    this: "cette catégorie du plat",
    the: "la catégorie du plat",
    plural: null,
    keep: "Garder la catégorie",
    remove: "Retirer la catégorie",
    removed: "retirée du plat",
  },
  dishIngredients: {
    kind: "Ingrédient",
    this: "cet ingrédient",
    the: "l’ingrédient",
    plural: "ingrédients",
    keep: "Garder l’ingrédient",
    remove: "Supprimer l’ingrédient",
    removed: "supprimé",
  },
  mealDishes: {
    kind: "Plat d’un repas",
    this: "ce plat du repas",
    the: "le plat du repas",
    plural: null,
    keep: "Garder au repas",
    remove: "Retirer du repas",
    removed: "retiré du repas",
  },
  mealNotes: {
    kind: "Texte libre d’un repas",
    this: "ce texte libre",
    the: "le texte libre",
    plural: "textes libres",
    keep: "Garder le texte",
    remove: "Supprimer le texte",
    removed: "supprimé",
  },
  mealRemarks: {
    kind: "Note d’un repas",
    this: "la note de ce repas",
    the: "la note du repas",
    // A meal has one note: both are never kept (ticket #179).
    plural: null,
    keep: "Garder la note",
    remove: "Retirer la note",
    removed: "retirée",
  },
  shoppingItems: {
    kind: "Liste de courses",
    this: "cet article",
    the: "l’article",
    plural: "articles",
    keep: "Garder l’article",
    remove: "Supprimer l’article",
    removed: "supprimé",
  },
  shoppingDishes: {
    kind: "Liste de courses",
    this: "ce plat à prévoir",
    the: "le plat à prévoir",
    plural: "plats à prévoir",
    keep: "Garder dans la liste",
    remove: "Retirer de la liste",
    removed: "retiré de la liste",
  },
  // Never in conflict: its columns follow the last gesture, and it is never
  // deleted (ticket #101).
  householdSettings: {
    kind: "Magasins",
    this: "ce réglage",
    the: "le réglage",
    plural: "réglages",
    keep: "Garder le réglage",
    remove: "Retirer le réglage",
    removed: "retiré",
  },
  // Never in conflict either: their columns follow the last gesture, and
  // they are never deleted (ticket #138).
  shoppingPlaces: {
    kind: "Courses",
    this: "cette place",
    the: "la place",
    plural: "places",
    keep: "Garder la place",
    remove: "Retirer la place",
    removed: "retirée",
  },
  shoppingOrders: {
    kind: "Courses",
    this: "cet ordre",
    the: "l’ordre",
    plural: "ordres",
    keep: "Garder l’ordre",
    remove: "Retirer l’ordre",
    removed: "retiré",
  },
};

/** « Dans « Gratin » » … the rows a conflict needs to be described. */
class Lookup {
  private readonly byTable = new Map<TableName, Map<string, AnyRow>>();
  private shown: Rows["mealDishes"][] | undefined;
  private shownDish: ShownDish | undefined;

  constructor(
    private readonly snapshot: ConflictSnapshot,
    readonly today: CivilDate,
  ) {}

  get<Table extends TableName>(
    table: Table,
    id: string | null,
  ): Rows[Table] | undefined {
    if (id === null) return undefined;
    let rows = this.byTable.get(table);
    if (rows === undefined) {
      rows = new Map(
        (this.snapshot[table] as AnyRow[]).map((row) => [row.id, row]),
      );
      this.byTable.set(table, rows);
    }
    return rows.get(id) as Rows[Table] | undefined;
  }

  /** The dishes of the meals, as the meals show them (ticket #275). */
  mealDishes(): Rows["mealDishes"][] {
    return (this.shown ??= shownMealDishes(this.snapshot));
  }

  /** The dish a row of a meal shows, a row taken out included. */
  dishOfMeal(mealDish: Rows["mealDishes"] | undefined) {
    if (mealDish === undefined) return undefined;
    this.shownDish ??= shownDishOf(this.snapshot.dishes);
    return this.get("dishes", this.shownDish(mealDish.dishId));
  }

  /** The dish that would take the meals of a dish if it was deleted. */
  replacementOf(dish: Rows["dishes"]) {
    return this.get("dishes", replacementOf(this.snapshot.dishes, dish));
  }

  live<Table extends TableName>(table: Table): Rows[Table][] {
    return (this.snapshot[table] as Rows[Table][]).filter(
      (row) => row.deletedAt === null,
    );
  }
}

type Meal = { date: CivilDate; slot: "lunch" | "dinner" };

/** « dîner de lundi » */
const mealNoun = ({ date, slot }: Meal) =>
  `${SLOT_NOUN[slot]} de ${dayNoun(date)}`;

/** « prévu au dîner de lundi », « prévu au dîner de lundi et 2 autres repas » */
function plannedPhrase(meals: Meal[]): string {
  const phrase = `prévu au ${mealNoun(meals[0])}`;
  const others = meals.length - 1;
  if (others === 0) return phrase;
  return `${phrase} et ${others === 1 ? "1 autre repas" : `${others} autres repas`}`;
}

/** « Il sera retiré du dîner de lundi », « Il sera retiré des 3 repas à venir où il est prévu » */
function removalPhrase(meals: Meal[]): string {
  return meals.length === 1
    ? `Il sera retiré du ${mealNoun(meals[0])}`
    : `Il sera retiré des ${meals.length} repas à venir où il est prévu`;
}

/** « de Camille », « d’Alex » */
export function ofName(name: string): string {
  return /^[aeiouyhàâäéèêëîïôöùûüœæ]/i.test(name) ? `d’${name}` : `de ${name}`;
}

function upcomingMeals(lookup: Lookup, dishId: string) {
  const seen = new Set<string>();
  return lookup
    .mealDishes()
    .filter(
      (mealDish) => mealDish.dishId === dishId && mealDish.date >= lookup.today,
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(a.slot === "dinner") - Number(b.slot === "dinner"),
    )
    .filter(({ date, slot }) => {
      const key = `${date} ${slot}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function ingredientLabel(lookup: Lookup, id: string | null): string {
  return lookup.get("dishIngredients", id)?.label ?? "Article";
}

/** What a version shows of a row. */
function valueOf(lookup: Lookup, table: TableName, row: AnyRow) {
  switch (table) {
    case "categories":
      return {
        value: (row as Rows["categories"]).label,
        look: "category" as const,
        category: row as Rows["categories"],
      };
    case "dishes":
      return { value: (row as Rows["dishes"]).name, look: "plain" as const };
    case "stores":
      return { value: (row as Rows["stores"]).label, look: "plain" as const };
    case "regularItems":
      return {
        value: (row as Rows["regularItems"]).label,
        look: "plain" as const,
      };
    case "dishCategories": {
      const category = lookup.get(
        "categories",
        (row as Rows["dishCategories"]).categoryId,
      );
      return category
        ? { value: category.label, look: "category" as const, category }
        : { value: "Catégorie supprimée", look: "plain" as const };
    }
    case "dishIngredients":
      return {
        value: (row as Rows["dishIngredients"]).label,
        look: "plain" as const,
      };
    case "mealDishes":
      return {
        value:
          lookup.dishOfMeal(row as Rows["mealDishes"])?.name ?? "Plat supprimé",
        look: "plain" as const,
      };
    case "mealNotes":
      return { value: (row as Rows["mealNotes"]).label, look: "note" as const };
    case "mealRemarks":
      return {
        value: (row as Rows["mealRemarks"]).label,
        look: "remark" as const,
      };
    case "shoppingItems": {
      const item = row as Rows["shoppingItems"];
      return {
        value: item.label ?? ingredientLabel(lookup, item.dishIngredientId),
        look: "plain" as const,
      };
    }
    case "shoppingDishes": {
      const mealDish = lookup.get(
        "mealDishes",
        (row as Rows["shoppingDishes"]).mealDishId,
      );
      return {
        value: lookup.dishOfMeal(mealDish)?.name ?? "Plat",
        look: "plain" as const,
      };
    }
    case "householdSettings":
      return { value: "Magasin par défaut", look: "plain" as const };
    case "shoppingPlaces":
    case "shoppingOrders":
      return { value: "Ordre des articles", look: "plain" as const };
  }
}

/** What else a version says of a row in place. */
function metaOf(lookup: Lookup, table: TableName, row: AnyRow): string | null {
  switch (table) {
    case "categories": {
      const dishes = new Set(
        lookup
          .live("dishCategories")
          .filter((link) => link.categoryId === row.id)
          .map((link) => link.dishId)
          .filter((id) => lookup.get("dishes", id)?.deletedAt === null),
      );
      return dishes.size === 0 ? "Aucun plat" : dishCountLabel(dishes.size);
    }
    case "dishes": {
      const ingredients = lookup
        .live("dishIngredients")
        .filter((line) => line.dishId === row.id && line.conflictOf === null);
      const meals = upcomingMeals(lookup, row.id);
      return `${ingredientCountLabel(ingredients.length)} · ${
        meals.length === 0 ? "aucun repas à venir" : plannedPhrase(meals)
      }`;
    }
    case "stores": {
      const count = lookup
        .live("dishIngredients")
        .filter((line) => line.defaultStoreId === row.id).length;
      return count === 0
        ? "Magasin habituel d’aucun ingrédient"
        : `Magasin habituel de ${ingredientCountLabel(count).toLowerCase()}`;
    }
    case "regularItems": {
      const { storeId } = row as Rows["regularItems"];
      const store = lookup.get("stores", storeId);
      return store?.deletedAt === null ? store.label : "Sans magasin";
    }
    case "dishCategories":
      return null;
    case "dishIngredients": {
      const line = row as Rows["dishIngredients"];
      const store = lookup.get("stores", line.defaultStoreId);
      return store?.deletedAt === null ? store.label : "Sans magasin";
    }
    case "mealDishes":
    case "mealNotes": {
      const { date, slot } = row as Rows["mealNotes"];
      return mealTitle(date, slot);
    }
    // The meal is the title of the card.
    case "mealRemarks":
      return (row as Rows["mealRemarks"]).date >= lookup.today
        ? "Affichée dans Menus"
        : "Affichée dans l’historique";
    case "shoppingItems": {
      const item = row as Rows["shoppingItems"];
      const storeId =
        item.kind === "manual" || item.storeOverridden
          ? item.storeId
          : (lookup.get("dishIngredients", item.dishIngredientId)
              ?.defaultStoreId ?? null);
      const store = lookup.get("stores", storeId);
      return `${store?.deletedAt === null ? store.label : "Sans magasin"} · ${
        item.checked ? "pris" : "à acheter"
      }`;
    }
    case "shoppingDishes": {
      const item = row as Rows["shoppingDishes"];
      const liveStore = (id: string | null | undefined) =>
        id != null && lookup.get("stores", id)?.deletedAt === null ? id : null;
      const dish = lookup.dishOfMeal(lookup.get("mealDishes", item.mealDishId));
      const store = lookup.get(
        "stores",
        dishLineStore(
          item,
          liveStore(dish?.defaultStoreId),
          liveStore(
            lookup.get("householdSettings", householdSettingsId())
              ?.defaultStoreId,
          ),
        ),
      );
      return `${store?.deletedAt === null ? store.label : "Sans magasin"} · ${
        item.checked ? "pris" : "à acheter"
      }`;
    }
    case "householdSettings":
    case "shoppingPlaces":
    case "shoppingOrders":
      return null;
  }
}

/** What a copy holds: only the row, never what hangs from it. */
const COPY_META: Partial<Record<TableName, string>> = {
  dishes: "Le nom seul : ingrédients et repas restent sur l’autre version",
  categories:
    "Le libellé, la teinte et le pictogramme seuls : les plats restent sur l’autre version",
  stores: "Le nom seul : les ingrédients restent sur l’autre version",
  mealRemarks: "Elle remplacera l’autre note",
};

/**
 * The link of a dish version, when the two versions differ on it: without
 * it, two versions that differ only by their link would read the same.
 * Only the site is shown; the address itself is not opened from here.
 */
function recipeNote(dish: Rows["dishes"]): string {
  if (dish.recipeUrl === null) return "Sans lien de recette";
  try {
    return `Recette sur ${new URL(dish.recipeUrl).hostname}`;
  } catch {
    return "Lien de recette illisible";
  }
}

/**
 * What tells two versions of a dish apart besides their name: their course
 * and their link, when they differ on it. Null when they differ on neither.
 */
function dishNotes(
  lookup: Lookup,
  original: Rows["dishes"],
  copy: Rows["dishes"],
): { inPlace: string; aside: string } | null {
  const notes = (dish: Rows["dishes"]) => [
    ...(original.course === copy.course ? [] : [COURSE_LABELS[dish.course]]),
    ...(original.recipeUrl === copy.recipeUrl ? [] : [recipeNote(dish)]),
    ...(original.defaultStoreId === copy.defaultStoreId
      ? []
      : [storeNote(lookup, dish)]),
  ];
  const inPlace = notes(original);
  if (inPlace.length === 0) return null;
  return { inPlace: inPlace.join(" · "), aside: notes(copy).join(" · ") };
}

/**
 * The store of a dish version (ticket #124), when the two versions differ
 * on it: the store of the dish while it has no ingredient.
 */
function storeNote(lookup: Lookup, dish: Rows["dishes"]): string {
  const store = lookup.get("stores", dish.defaultStoreId);
  return store?.deletedAt === null
    ? `Magasin du plat : ${store.label}`
    : "Sans magasin du plat";
}

function withNote(meta: string | null, note: string): string {
  return meta === null ? note : `${note} · ${meta}`;
}

/** What deleting the row takes with it. */
function removalMeta(lookup: Lookup, table: TableName, row: AnyRow) {
  if (table === "dishes") {
    const replacement = lookup.replacementOf(row as Rows["dishes"]);
    if (replacement !== undefined) {
      return `Ses repas passeront à ${quoted(replacement.name)}`;
    }
    const meals = upcomingMeals(lookup, row.id);
    return meals.length === 0
      ? "Il n’est prévu dans aucun repas à venir"
      : removalPhrase(meals);
  }
  if (table === "categories") {
    const meta = metaOf(lookup, table, row);
    return meta === "Aucun plat"
      ? "Aucun plat ne la porte"
      : `Elle disparaîtra de ${meta}`;
  }
  if (table === "mealRemarks") return "Les plats du repas ne changent pas";
  return null;
}

/** The dish whose card shows the element. */
function dishOf(
  lookup: Lookup,
  table: TableName,
  row: AnyRow,
  inPlace: AnyRow,
): string | null {
  if (table === "dishes") return inPlace.id;
  if (table === "dishIngredients" || table === "dishCategories") {
    return (row as Rows["dishIngredients"]).dishId;
  }
  if (table === "mealDishes") {
    return lookup.dishOfMeal(row as Rows["mealDishes"])?.id ?? null;
  }
  return null;
}

function linkOf(table: TableName, row: AnyRow) {
  if (table === "categories") {
    return { href: "/plats/categories", label: "Voir les catégories" };
  }
  if (table === "stores") {
    return { href: "/courses/magasins", label: "Voir les magasins" };
  }
  if (table === "regularItems") {
    return { href: "/courses/reguliers", label: "Voir les articles réguliers" };
  }
  if (table === "shoppingItems" || table === "shoppingDishes") {
    return { href: "/courses", label: "Voir la liste de courses" };
  }
  if (
    table === "mealNotes" ||
    table === "mealRemarks" ||
    table === "mealDishes"
  ) {
    const { date } = row as Rows["mealNotes"];
    return { href: `/#${dayAnchor(date)}`, label: "Voir le repas" };
  }
  return null;
}

export const keyOf = (conflict: Pick<Conflict, "table" | "row">) =>
  conflictKey(conflict.table, conflict.row.id);

/** Everything the card of one conflict shows. */
export function describeConflict(
  conflict: Conflict,
  snapshot: ConflictSnapshot,
  today: CivilDate,
): ConflictView {
  const lookup = new Lookup(snapshot, today);
  const { table, row, original, byName } = conflict;
  const words = WORDS[table];
  const choices = resolutionChoices({ table, row, original });
  const offer = (choice: ResolutionChoice, label: string) =>
    choices.includes(choice) ? { choice, label } : null;

  const asideLabel = byName
    ? `Version ${ofName(byName)}, mise de côté`
    : "Version mise de côté";
  const flagged = valueOf(lookup, table, row);
  const base = {
    key: keyOf(conflict),
    table,
    rowId: row.id,
    kindLabel: words.kind,
    flagged: row,
    link: linkOf(table, row),
  };

  /** The note of a meal is named after its meal, anything else by itself. */
  const titleOf = (value: string) => {
    if (table !== "mealRemarks") return value;
    const { date, slot } = row as Rows["mealRemarks"];
    return mealTitle(date, slot);
  };

  if (conflict.kind === "delete") {
    const removal = removalMeta(lookup, table, row);
    return {
      ...base,
      title:
        table === "dishCategories"
          ? (lookup.get("dishes", (row as Rows["dishCategories"]).dishId)
              ?.name ?? flagged.value)
          : titleOf(flagged.value),
      text: byName
        ? `${byName} a supprimé ${words.this} pendant qu’une autre modification y était faite : rien n’a été supprimé.`
        : `La suppression de ${words.this} a croisé une autre modification : rien n’a été supprimé.`,
      versions: [
        {
          label: "Version conservée",
          ...flagged,
          meta: metaOf(lookup, table, row),
          action: offer("keep", words.keep),
        },
        {
          label: byName ? `Choix ${ofName(byName)}` : "Suppression demandée",
          value: words.remove,
          look: "plain",
          meta: removal,
          action: offer("remove", words.remove),
        },
      ],
      keepBoth: null,
      dishId: dishOf(lookup, table, row, row),
      done: {
        keep: `${quoted(flagged.value)} gardé.`,
        remove: `${quoted(flagged.value)} ${words.removed}.`,
      },
    };
  }

  const aside = {
    label: asideLabel,
    ...flagged,
    meta: COPY_META[table] ?? metaOf(lookup, table, row),
  };

  if (original === null || original.deletedAt !== null) {
    return {
      ...base,
      title: titleOf(flagged.value),
      text: byName
        ? `La version en place a été supprimée depuis : il ne reste que celle ${ofName(byName)}, mise de côté.`
        : "La version en place a été supprimée depuis : il ne reste que celle mise de côté.",
      versions: [
        {
          label: "Version en place",
          value: "Supprimée depuis",
          look: "plain",
          meta: null,
          action: offer("remove", "Ne rien garder"),
        },
        {
          ...aside,
          // No other note is left to replace.
          meta: table === "mealRemarks" ? null : aside.meta,
          action: offer("keep", "Garder cette version"),
        },
      ],
      keepBoth: null,
      dishId: table === "dishes" ? null : dishOf(lookup, table, row, row),
      done: {
        keep: `${quoted(flagged.value)} gardé.`,
        remove: "Le doublon est supprimé.",
      },
    };
  }

  const inPlace = valueOf(lookup, table, original);
  let inPlaceMeta = metaOf(lookup, table, original);
  let asideMeta = aside.meta;
  if (table === "dishes") {
    const notes = dishNotes(
      lookup,
      original as Rows["dishes"],
      row as Rows["dishes"],
    );
    if (notes !== null) {
      inPlaceMeta = withNote(inPlaceMeta, notes.inPlace);
      asideMeta = withNote(
        "Le nom, le type, le lien et le magasin seuls : ingrédients et repas restent sur l’autre version",
        notes.aside,
      );
    }
  }
  return {
    ...base,
    title: titleOf(inPlace.value),
    text: byName
      ? `Deux modifications de ${words.this} se sont croisées. Celle ${ofName(byName)} a été mise de côté : rien n’a été écrasé.`
      : `Deux modifications de ${words.this} se sont croisées. L’une a été mise de côté : rien n’a été écrasé.`,
    versions: [
      {
        label: "Version en place",
        ...inPlace,
        meta: inPlaceMeta,
        action: offer("keepCurrent", "Garder cette version"),
      },
      {
        ...aside,
        meta: asideMeta,
        action: offer(
          "keepOther",
          table === "dishes" && asideMeta === aside.meta
            ? "Garder ce nom"
            : "Garder cette version",
        ),
      },
    ],
    keepBoth:
      choices.includes("keepBoth") && words.plural
        ? `Garder les deux ${words.plural}`
        : null,
    dishId: dishOf(lookup, table, row, original),
    done: {
      keepCurrent: `${quoted(inPlace.value)} gardé, le doublon est supprimé.`,
      keepOther: `${quoted(flagged.value)} gardé, le doublon est supprimé.`,
      keepBoth: "Les deux versions sont gardées.",
    },
  };
}
