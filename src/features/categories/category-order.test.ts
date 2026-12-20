import { describe, expect, it } from "vitest";

import type { Category } from "@/lib/local-db/hooks";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";

import { orderCategories } from "./category-order";

const row = (
  id: string,
  label: string,
  conflictOf: string | null = null,
): Category => ({
  id,
  label,
  color: "sage",
  icon: null,
  createdAt: null,
  updatedAt: null,
  serverVersion: null,
  deletedAt: null,
  conflictOf,
  conflictKind: conflictOf ? "edit" : null,
  conflictBy: null,
  conflictAt: conflictOf ? "2026-12-18T18:42:00.000Z" : null,
});
const initial = (key: string) => {
  const { id, label } = INITIAL_CATEGORIES.find((c) => c.key === key)!;
  return row(id, label);
};
const labels = (categories: Category[]) =>
  orderCategories(categories).map((category) => category.label);

describe("orderCategories", () => {
  it("puts the initial ones first, in their order, then the others by name", () => {
    expect(
      labels([
        row("a", "Végé"),
        initial("froid"),
        row("b", "apéro"),
        initial("long"),
        initial("rapide"),
        initial("normal"),
      ]),
    ).toEqual(["Rapide", "Normal", "Long", "Froid", "apéro", "Végé"]);
  });

  it("keeps the place of an initial category once renamed", () => {
    expect(
      labels([{ ...initial("rapide"), label: "Vite fait" }, initial("long")]),
    ).toEqual(["Vite fait", "Long"]);
  });

  it("puts a conflict copy right after its original", () => {
    const rapide = initial("rapide");
    expect(
      labels([
        row("c", "Zeste", rapide.id),
        initial("normal"),
        rapide,
        row("a", "Apéro"),
        row("d", "Apéritif", "a"),
      ]),
    ).toEqual(["Rapide", "Zeste", "Normal", "Apéro", "Apéritif"]);
  });

  it("leaves the list it is given unchanged", () => {
    const list = [row("a", "Végé"), initial("rapide")];
    orderCategories(list);
    expect(list.map((category) => category.label)).toEqual(["Végé", "Rapide"]);
  });
});
