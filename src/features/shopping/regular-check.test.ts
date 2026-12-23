import { describe, expect, it } from "vitest";

import { checkRegularItems, pickedItems, regularNote } from "./regular-check";

const MARKET = { id: "market", label: "Marché" };
const BAKERY = { id: "bakery", label: "Boulangerie" };
const STORES = [MARKET, BAKERY];

const line = (
  labelKey: string,
  storeId: string | null,
  state: "toBuy" | "notUrgent" | "taken",
) => ({
  labelKey,
  storeId,
  checked: state === "taken",
  notUrgent: state === "notUrgent",
});
const mustard = { id: "r1", label: "Moutarde", store: MARKET };
const check = (...lines: ReturnType<typeof line>[]) =>
  checkRegularItems([mustard], lines, STORES)[0]!;

describe("the state of a regular item in the list", () => {
  it("is known by its name, in whatever store, accents counted", () => {
    expect(check()).toMatchObject({ state: "absent", store: MARKET });
    expect(check(line("riz", "market", "toBuy")).state).toBe("absent");
    expect(check(line("moutardé", "market", "toBuy")).state).toBe("absent");
    expect(check(line("moutarde", "bakery", "toBuy"))).toMatchObject({
      state: "toBuy",
      store: BAKERY,
    });
    expect(check(line("moutarde", null, "toBuy"))).toMatchObject({
      state: "toBuy",
      store: null,
    });
  });

  it("follows its line « pas urgent », and keeps its own store when taken", () => {
    expect(check(line("moutarde", "bakery", "notUrgent"))).toMatchObject({
      state: "notUrgent",
      store: BAKERY,
    });
    expect(check(line("moutarde", "bakery", "taken"))).toMatchObject({
      state: "taken",
      store: MARKET,
    });
  });

  it("takes the most pressing of several lines", () => {
    const taken = line("moutarde", "market", "taken");
    const waiting = line("moutarde", "bakery", "notUrgent");
    const toBuy = line("moutarde", null, "toBuy");
    expect(check(taken, waiting, toBuy).state).toBe("toBuy");
    expect(check(taken, waiting).state).toBe("notUrgent");
  });

  it("says it under the name", () => {
    const note = (state: "toBuy" | "notUrgent" | "taken", ticked = false) =>
      regularNote(check(line("moutarde", "market", state)), ticked).join(" · ");
    expect(regularNote(check(), true)).toEqual(["Marché"]);
    expect(note("toBuy")).toBe("Déjà à acheter · Marché");
    expect(note("taken")).toBe("Marché · déjà pris");
    expect(note("notUrgent")).toBe("Marché · pas urgent dans la liste");
    expect(note("taken", true)).toBe("Marché · reviendra à acheter");
    expect(note("notUrgent", true)).toBe("Marché · reviendra à acheter");
  });
});

describe("what « Ajouter » adds", () => {
  it("leaves out those to buy meanwhile, and the second of one name", () => {
    const items = checkRegularItems(
      [
        mustard,
        { id: "r2", label: "Riz", store: null },
        { id: "r3", label: " moutarde ", store: BAKERY },
        { id: "r4", label: "Sel", store: null },
      ],
      [line("riz", "market", "toBuy")],
      STORES,
    );
    const ticked = new Set(["r1", "r2", "r3", "gone"]);
    expect(pickedItems(items, ticked).map(({ id }) => id)).toEqual(["r1"]);
  });
});
