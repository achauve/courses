import { initialCategoryId } from "./ids";
import type { CategoryColor, CategoryIcon } from "./schema";

/** A category of the starting set, with the hue and pictogram of the mockups. */
export interface InitialCategory {
  id: string;
  key: string;
  label: string;
  color: CategoryColor;
  icon: CategoryIcon | null;
}

const category = (
  key: string,
  label: string,
  color: CategoryColor,
  icon: CategoryIcon | null,
): InitialCategory => ({ id: initialCategoryId(key), key, label, color, icon });

const RAPIDE = category("rapide", "Rapide", "honey", "zap");
const NORMAL = category("normal", "Normal", "sand", "clock");
const LONG = category("long", "Long", "clay", "hourglass");
const FROID = category("froid", "Froid", "sky", "snowflake");

/**
 * Categories every household starts with: a new or signed-out device, and a
 * new server database, have these and only these. Their identifiers are
 * deterministic so that the server migrations and any device agree on them;
 * the household can change or delete them afterwards.
 */
export const INITIAL_CATEGORIES: readonly InitialCategory[] = [RAPIDE, FROID];

/**
 * Categories that left the starting set (ticket #81). Migrations 0002 and
 * 0004 inserted them; migration 0007 deletes them from the databases that
 * had them, unless the household made them its own.
 */
export const RETIRED_INITIAL_CATEGORIES: readonly InitialCategory[] = [
  NORMAL,
  LONG,
];

/**
 * Every category the starting set has had, in their order of display: for
 * the migrations that inserted them, the upgrade of an old local database,
 * and the order of a household that kept Normal or Long.
 */
export const EVERY_INITIAL_CATEGORY: readonly InitialCategory[] = [
  RAPIDE,
  NORMAL,
  LONG,
  FROID,
];
