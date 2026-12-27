import { describe, expect, it } from "vitest";

import type { Conflict, ConflictSnapshot } from "@/lib/local-db/hooks";
import { mealDishId, mealRemarkId, newId } from "@/lib/model/ids";
import { quoted } from "@/lib/quote";
import { newRowDefaults, type Rows } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import { describeConflict, ofName } from "./conflict-text";

const TODAY = "2026-12-19";
const BY = "b0b00000-0000-4000-8000-000000000002";
const AT = "2026-12-18T18:42:00.000Z";

function snapshotOf(rows: Partial<ConflictSnapshot>): ConflictSnapshot {
  const empty = Object.fromEntries(TABLE_NAMES.map((name) => [name, []]));
  return { ...empty, ...rows } as ConflictSnapshot;
}

describe("ofName", () => {
  it("elides before a vowel or a mute h", () => {
    expect(ofName("Alex")).toBe("d’Alex");
    expect(ofName("Hugo")).toBe("d’Hugo");
    expect(ofName("Camille")).toBe("de Camille");
  });
});

describe("describeConflict", () => {
  it("says that the meals of a merged dish go to the dish kept (ticket #275)", () => {
    const dishOf = (name: string): Rows["dishes"] => ({
      ...newRowDefaults(),
      id: newId(),
      name,
      recipeUrl: null,
      course: "main",
      defaultStoreId: null,
      mergedInto: null,
    });
    const kept = dishOf("Gratin");
    const back: Rows["dishes"] = {
      ...dishOf("Gratin savoyard"),
      mergedInto: kept.id,
      conflictKind: "delete",
      conflictBy: BY,
      conflictAt: AT,
    };
    const mealDish = {
      ...newRowDefaults(),
      id: mealDishId("2026-12-21", "lunch", back.id),
      date: "2026-12-21",
      slot: "lunch" as const,
      dishId: back.id,
    };
    const describe = (table: "dishes" | "mealDishes", dish: Rows["dishes"]) =>
      describeConflict(
        {
          table,
          kind: "delete",
          row:
            table === "dishes"
              ? dish
              : {
                  ...mealDish,
                  conflictKind: "delete",
                  conflictBy: BY,
                  conflictAt: AT,
                },
          original: null,
          by: BY,
          byName: "Alex",
          at: AT,
        } as Conflict,
        snapshotOf({ dishes: [dish, kept], mealDishes: [mealDish] }),
        "2026-12-20",
      );

    expect(describe("dishes", back).versions[1].meta).toBe(
      `Ses repas passeront à ${quoted("Gratin")}`,
    );
    // A meal of a dish that is merged is named after the dish it shows.
    const meal = describe("mealDishes", { ...back, deletedAt: AT });
    expect(meal.title).toBe("Gratin");
    expect(meal.dishId).toBe(kept.id);
  });

  it("says which meals to come lose a dish deleted on the other side", () => {
    const dish: Rows["dishes"] = {
      ...newRowDefaults(),
      id: newId(),
      name: "Tajine",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
      conflictKind: "delete",
      conflictBy: BY,
      conflictAt: AT,
    };
    const meal = (date: string, slot: "lunch" | "dinner") => ({
      ...newRowDefaults(),
      id: mealDishId(date, slot, dish.id),
      date,
      slot,
      dishId: dish.id,
    });
    const conflict = {
      table: "dishes",
      kind: "delete",
      row: dish,
      original: null,
      by: BY,
      byName: "Alex",
      at: AT,
    } as Conflict;

    const one = describeConflict(
      conflict,
      snapshotOf({ dishes: [dish], mealDishes: [meal("2026-12-21", "lunch")] }),
      TODAY,
    );
    expect(one.text).toBe(
      "Alex a supprimé ce plat pendant qu’une autre modification y était faite : rien n’a été supprimé.",
    );
    expect(one.versions[0]).toMatchObject({
      label: "Version conservée",
      meta: "Aucun ingrédient · prévu au déjeuner de lundi",
      action: { choice: "keep", label: "Garder le plat" },
    });
    expect(one.versions[1]).toMatchObject({
      label: "Choix d’Alex",
      meta: "Il sera retiré du déjeuner de lundi",
      action: { choice: "remove", label: "Supprimer le plat" },
    });

    const several = describeConflict(
      conflict,
      snapshotOf({
        dishes: [dish],
        mealDishes: [
          meal("2026-12-14", "dinner"),
          meal("2026-12-22", "dinner"),
          meal("2026-12-21", "dinner"),
        ],
      }),
      TODAY,
    );
    expect(several.versions[0].meta).toBe(
      "Aucun ingrédient · prévu au dîner de lundi et 1 autre repas",
    );
    expect(several.versions[1].meta).toBe(
      "Il sera retiré des 2 repas à venir où il est prévu",
    );
  });

  it("leads to the stores screen from a store in conflict", () => {
    const original: Rows["stores"] = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 1,
    };
    const copy: Rows["stores"] = {
      ...original,
      id: newId(),
      label: "Halles",
      conflictOf: original.id,
      conflictKind: "edit",
      conflictBy: BY,
      conflictAt: AT,
    };
    const view = describeConflict(
      {
        table: "stores",
        kind: "edit",
        row: copy,
        original,
        by: BY,
        byName: "Alex",
        at: AT,
      } as Conflict,
      snapshotOf({ stores: [original, copy] }),
      TODAY,
    );

    expect(view.link).toEqual({
      href: "/courses/magasins",
      label: "Voir les magasins",
    });
  });

  it("tells two versions of a dish apart by their store (ticket #124)", () => {
    const market: Rows["stores"] = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 1,
    };
    const original: Rows["dishes"] = {
      ...newRowDefaults(),
      id: newId(),
      name: "Pizza",
      recipeUrl: null,
      course: "main",
      defaultStoreId: market.id,
      mergedInto: null,
    };
    const copy: Rows["dishes"] = {
      ...original,
      id: newId(),
      defaultStoreId: null,
      conflictOf: original.id,
      conflictKind: "edit",
      conflictBy: BY,
      conflictAt: AT,
    };
    const view = describeConflict(
      {
        table: "dishes",
        kind: "edit",
        row: copy,
        original,
        by: BY,
        byName: "Alex",
        at: AT,
      } as Conflict,
      snapshotOf({ dishes: [original, copy], stores: [market] }),
      TODAY,
    );

    expect(view.versions[0].meta).toBe(
      "Magasin du plat : Marché · Aucun ingrédient · aucun repas à venir",
    );
    expect(view.versions[1].meta).toBe(
      "Sans magasin du plat · Le nom, le type, le lien et le magasin seuls : ingrédients et repas restent sur l’autre version",
    );
  });

  it("tells two versions of a dish apart by the site of their recipe", () => {
    const original: Rows["dishes"] = {
      ...newRowDefaults(),
      id: newId(),
      name: "Tajine",
      recipeUrl: "https://recettes.example.test/tajine",
      course: "main",
      defaultStoreId: null,
      mergedInto: null,
    };
    const copy: Rows["dishes"] = {
      ...original,
      id: newId(),
      recipeUrl: "https://autres.example.test/tajine?page=2",
      conflictOf: original.id,
      conflictKind: "edit",
      conflictBy: BY,
      conflictAt: AT,
    };
    const viewOf = (row: Rows["dishes"]) =>
      describeConflict(
        {
          table: "dishes",
          kind: "edit",
          row,
          original,
          by: BY,
          byName: "Alex",
          at: AT,
        } as Conflict,
        snapshotOf({ dishes: [original, row] }),
        TODAY,
      );

    const view = viewOf(copy);
    expect(view.versions[0].meta).toBe(
      "Recette sur recettes.example.test · Aucun ingrédient · aucun repas à venir",
    );
    expect(view.versions[1].meta).toBe(
      "Recette sur autres.example.test · Le nom, le type, le lien et le magasin seuls : ingrédients et repas restent sur l’autre version",
    );
    expect(view.versions[1].action?.label).toBe("Garder cette version");
    expect(
      viewOf({ ...copy, recipeUrl: null, course: "main" as const }).versions[1]
        .meta,
    ).toMatch(/^Sans lien de recette · /);

    // The same link: nothing about it, as before.
    const renamed = viewOf({
      ...copy,
      name: "Tajine aux olives",
      recipeUrl: original.recipeUrl,
    });
    expect(renamed.versions[1].meta).toBe(
      "Le nom seul : ingrédients et repas restent sur l’autre version",
    );
    expect(renamed.versions[1].action?.label).toBe("Garder ce nom");

    // The course, alone or with the link.
    expect(
      viewOf({
        ...copy,
        recipeUrl: original.recipeUrl,
        course: "dessert",
      }).versions.map((version) => version.meta?.split(" · ")[0]),
    ).toEqual(["Plat", "Dessert"]);
    expect(viewOf({ ...copy, course: "starter" }).versions[1].meta).toMatch(
      /^Entrée · Recette sur autres\.example\.test · Le nom, le type/,
    );
  });
});

describe("a regular item in conflict (ticket #164)", () => {
  const market: Rows["stores"] = {
    ...newRowDefaults(),
    id: newId(),
    label: "Marché",
    position: 1,
  };
  const original: Rows["regularItems"] = {
    ...newRowDefaults(),
    id: newId(),
    label: "Lait",
    storeId: null,
    position: 1,
    positionChosenAt: AT,
  };
  const copy: Rows["regularItems"] = {
    ...original,
    id: newId(),
    storeId: market.id,
    conflictOf: original.id,
    conflictKind: "edit",
    conflictBy: BY,
    conflictAt: AT,
  };
  const describeCopy = (row: Rows["regularItems"]) =>
    describeConflict(
      {
        table: "regularItems",
        kind: "edit",
        row,
        original,
        by: BY,
        byName: "Alex",
        at: AT,
      } as Conflict,
      snapshotOf({ stores: [market], regularItems: [original, row] }),
      TODAY,
    );

  it("tells the versions apart by their store, and does not offer to keep two of one name", () => {
    const view = describeCopy(copy);
    expect(view.kindLabel).toBe("Article régulier");
    expect(view.versions.map((version) => version.meta)).toEqual([
      "Sans magasin",
      "Marché",
    ]);
    expect(view.keepBoth).toBeNull();
    expect(view.link).toEqual({
      href: "/courses/reguliers",
      label: "Voir les articles réguliers",
    });
  });

  it("offers to keep both when their names differ", () => {
    expect(describeCopy({ ...copy, label: "Lait entier" }).keepBoth).toBe(
      "Garder les deux articles réguliers",
    );
  });
});

describe("the note of a meal in conflict (ticket #179)", () => {
  const original: Rows["mealRemarks"] = {
    ...newRowDefaults(),
    id: mealRemarkId("2026-12-24", "dinner"),
    date: "2026-12-24",
    slot: "dinner",
    label: "6 personnes, invités",
  };
  const copy: Rows["mealRemarks"] = {
    ...original,
    id: newId(),
    label: "8 personnes, dont deux enfants",
    conflictOf: original.id,
    conflictKind: "edit",
    conflictBy: BY,
    conflictAt: AT,
  };
  const describeRemark = (
    row: Rows["mealRemarks"],
    inPlace: Rows["mealRemarks"] | null,
    today = TODAY,
  ) =>
    describeConflict(
      {
        table: "mealRemarks",
        kind: row.conflictKind,
        row,
        original: inPlace,
        by: BY,
        byName: "Alex",
        at: AT,
      } as Conflict,
      snapshotOf({ mealRemarks: inPlace ? [inPlace, row] : [row] }),
      today,
    );

  it("names the meal, and offers one version or the other, never both", () => {
    const view = describeRemark(copy, original);
    expect(view.kindLabel).toBe("Note d’un repas");
    expect(view.title).toBe("Dîner de jeudi 24 décembre");
    expect(view.text).toBe(
      "Deux modifications de la note de ce repas se sont croisées. Celle d’Alex a été mise de côté : rien n’a été écrasé.",
    );
    expect(view.versions).toEqual([
      {
        label: "Version en place",
        value: "6 personnes, invités",
        look: "remark",
        meta: "Affichée dans Menus",
        action: { choice: "keepCurrent", label: "Garder cette version" },
      },
      {
        label: "Version d’Alex, mise de côté",
        value: "8 personnes, dont deux enfants",
        look: "remark",
        meta: "Elle remplacera l’autre note",
        action: { choice: "keepOther", label: "Garder cette version" },
      },
    ]);
    expect(view.keepBoth).toBeNull();
    expect(view.dishId).toBeNull();
    expect(view.link).toEqual({
      href: "/#jour-2026-12-24",
      label: "Voir le repas",
    });
  });

  it("says a note taken out while it was changed is kept, to keep or take out", () => {
    const view = describeRemark(
      {
        ...original,
        conflictKind: "delete",
        conflictBy: BY,
        conflictAt: AT,
      },
      null,
    );
    expect(view.title).toBe("Dîner de jeudi 24 décembre");
    expect(view.text).toBe(
      "Alex a supprimé la note de ce repas pendant qu’une autre modification y était faite : rien n’a été supprimé.",
    );
    expect(
      view.versions.map(({ label, value, meta, action }) => [
        label,
        value,
        meta,
        action?.label,
      ]),
    ).toEqual([
      [
        "Version conservée",
        "6 personnes, invités",
        "Affichée dans Menus",
        "Garder la note",
      ],
      [
        "Choix d’Alex",
        "Retirer la note",
        "Les plats du repas ne changent pas",
        "Retirer la note",
      ],
    ]);
  });

  it("no longer speaks of another note once the one in place is taken out", () => {
    const view = describeRemark(copy, { ...original, deletedAt: AT });
    expect(view.title).toBe("Dîner de jeudi 24 décembre");
    expect(
      view.versions.map(({ meta, action }) => [meta, action?.label]),
    ).toEqual([
      [null, "Ne rien garder"],
      [null, "Garder cette version"],
    ]);
  });

  it("is in the history once its day is past", () => {
    const [inPlace] = describeRemark(copy, original, "2026-12-25").versions;
    expect(inPlace.meta).toBe("Affichée dans l’historique");
  });
});
