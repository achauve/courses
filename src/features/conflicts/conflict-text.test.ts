import { describe, expect, it } from "vitest";

import type { Conflict, ConflictSnapshot } from "@/lib/local-db/hooks";
import { mealDishId, newId } from "@/lib/model/ids";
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
  it("says which meals to come lose a dish deleted on the other side", () => {
    const dish: Rows["dishes"] = {
      ...newRowDefaults(),
      id: newId(),
      name: "Tajine",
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
});
