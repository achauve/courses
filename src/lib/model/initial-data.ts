import { initialCategoryId } from "./ids";

/**
 * Categories every household starts with. Their identifiers are deterministic
 * so that the server migration and any device agree on them; the household
 * can rename or delete them afterwards.
 */
export const INITIAL_CATEGORIES = [
  { key: "rapide", label: "Rapide" },
  { key: "normal", label: "Normal" },
  { key: "long", label: "Long" },
  { key: "froid", label: "Froid" },
].map(({ key, label }) => ({ id: initialCategoryId(key), key, label }));
