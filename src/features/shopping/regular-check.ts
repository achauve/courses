/**
 * The regular items against the shopping list (ticket #164): what each one
 * is there now, by its name, in whatever store. Pure functions.
 */
import type { ShoppingLineView } from "@/lib/local-db/hooks";
import { normalizeLabel } from "@/lib/model/labels";

import { storeName } from "./shopping-text";

type StoreRef = { id: string; label: string } | null;

export interface RegularCheck {
  id: string;
  label: string;
  /**
   * In the list: still to buy (it cannot be ticked), « pas urgent », taken,
   * or not there.
   */
  state: "toBuy" | "notUrgent" | "taken" | "absent";
  /**
   * The store shown, and where it goes once added: that of its line while it
   * waits there (else it would be to buy in one store and « pas urgent » in
   * another), otherwise its own.
   */
  store: StoreRef;
}

/**
 * The state of each regular item. With several lines of its name, the first
 * that applies: one to buy (or checked in part), one « pas urgent », one
 * taken.
 */
export function checkRegularItems(
  items: readonly { id: string; label: string; store: StoreRef }[],
  lines: readonly Pick<
    ShoppingLineView,
    "labelKey" | "storeId" | "checked" | "notUrgent"
  >[],
  stores: readonly { id: string; label: string }[],
): RegularCheck[] {
  const storeOf = (id: string | null): StoreRef =>
    stores.find((store) => store.id === id) ?? null;
  return items.map(({ id, label, store }) => {
    const labelKey = normalizeLabel(label);
    const own = lines.filter((line) => line.labelKey === labelKey);
    const toBuy = own.find((line) => !line.checked && !line.notUrgent);
    if (toBuy) {
      return { id, label, state: "toBuy", store: storeOf(toBuy.storeId) };
    }
    const waiting = own.find((line) => line.notUrgent);
    if (waiting) {
      return { id, label, state: "notUrgent", store: storeOf(waiting.storeId) };
    }
    return { id, label, state: own.length > 0 ? "taken" : "absent", store };
  });
}

/**
 * Those that « Ajouter » adds: ticked, not to buy meanwhile (the other
 * device), and one per name.
 */
export function pickedItems(
  items: readonly RegularCheck[],
  ticked: ReadonlySet<string>,
): RegularCheck[] {
  const names = new Set<string>();
  return items.filter((item) => {
    if (item.state === "toBuy" || !ticked.has(item.id)) return false;
    const labelKey = normalizeLabel(item.label);
    if (names.has(labelKey)) return false;
    names.add(labelKey);
    return true;
  });
}

/** What is said under the name, in one or two parts. */
export function regularNote(item: RegularCheck, ticked: boolean): string[] {
  const store = storeName(item.store);
  switch (item.state) {
    case "toBuy":
      return ["Déjà à acheter", store];
    case "absent":
      return [store];
    default:
      if (ticked) return [store, "reviendra à acheter"];
      return [
        store,
        item.state === "taken" ? "déjà pris" : "pas urgent dans la liste",
      ];
  }
}
