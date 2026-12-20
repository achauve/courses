import { initialCategoryId } from "./ids";
import type { CategoryColor, CategoryIcon } from "./schema";

/**
 * Categories every household starts with, with the hue and pictogram of the
 * mockups. Their identifiers are deterministic so that the server migration
 * and any device agree on them; the household can change or delete them
 * afterwards.
 */
export const INITIAL_CATEGORIES = (
  [
    { key: "rapide", label: "Rapide", color: "honey", icon: "zap" },
    { key: "normal", label: "Normal", color: "sand", icon: "clock" },
    { key: "long", label: "Long", color: "clay", icon: "hourglass" },
    { key: "froid", label: "Froid", color: "sky", icon: "snowflake" },
  ] satisfies {
    key: string;
    label: string;
    color: CategoryColor;
    icon: CategoryIcon | null;
  }[]
).map((category) => ({ id: initialCategoryId(category.key), ...category }));
