/**
 * How a category looks: its hue (one of the six `--tag-*` tokens) and its
 * pictogram (a Lucide icon), with the names the choices are read by.
 */
import {
  Carrot,
  Clock,
  Flame,
  Hourglass,
  Leaf,
  Snowflake,
  Soup,
  Star,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import type { CategoryColor, CategoryIcon } from "@/lib/local-db/hooks";

export const CATEGORY_ICON_COMPONENTS: Record<CategoryIcon, LucideIcon> = {
  zap: Zap,
  clock: Clock,
  hourglass: Hourglass,
  snowflake: Snowflake,
  leaf: Leaf,
  flame: Flame,
  star: Star,
  users: Users,
  soup: Soup,
  carrot: Carrot,
};

/** Names of the hues, for the screen reader and the choice of a hue. */
export const COLOR_NAMES: Record<CategoryColor, string> = {
  sage: "Sauge",
  sand: "Sable",
  clay: "Argile",
  sky: "Ciel",
  plum: "Prune",
  honey: "Miel",
};

export const ICON_NAMES: Record<CategoryIcon, string> = {
  zap: "Éclair",
  clock: "Horloge",
  hourglass: "Sablier",
  snowflake: "Flocon",
  leaf: "Feuille",
  flame: "Flamme",
  star: "Étoile",
  users: "Invités",
  soup: "Bol",
  carrot: "Carotte",
};

// Whole class names, so that Tailwind finds them in the sources.

/** `.tag--<hue>`: background and text of a tag. */
export const TAG_COLOR: Record<CategoryColor, string> = {
  sage: "bg-tag-sage text-tag-sage-foreground",
  sand: "bg-tag-sand text-tag-sand-foreground",
  clay: "bg-tag-clay text-tag-clay-foreground",
  sky: "bg-tag-sky text-tag-sky-foreground",
  plum: "bg-tag-plum text-tag-plum-foreground",
  honey: "bg-tag-honey text-tag-honey-foreground",
};

/** Text in the hue, for a dot or a pictogram on a neutral background. */
export const HUE_TEXT: Record<CategoryColor, string> = {
  sage: "text-tag-sage-foreground",
  sand: "text-tag-sand-foreground",
  clay: "text-tag-clay-foreground",
  sky: "text-tag-sky-foreground",
  plum: "text-tag-plum-foreground",
  honey: "text-tag-honey-foreground",
};

/**
 * `.opt--<hue>`: the disc of a hue to choose, to compose with `cn` over the
 * neutral option (it replaces its colors).
 */
export const HUE_OPTION: Record<CategoryColor, string> = {
  sage: "text-tag-sage-foreground aria-checked:text-tag-sage-foreground before:border-tag-sage-foreground before:bg-tag-sage",
  sand: "text-tag-sand-foreground aria-checked:text-tag-sand-foreground before:border-tag-sand-foreground before:bg-tag-sand",
  clay: "text-tag-clay-foreground aria-checked:text-tag-clay-foreground before:border-tag-clay-foreground before:bg-tag-clay",
  sky: "text-tag-sky-foreground aria-checked:text-tag-sky-foreground before:border-tag-sky-foreground before:bg-tag-sky",
  plum: "text-tag-plum-foreground aria-checked:text-tag-plum-foreground before:border-tag-plum-foreground before:bg-tag-plum",
  honey:
    "text-tag-honey-foreground aria-checked:text-tag-honey-foreground before:border-tag-honey-foreground before:bg-tag-honey",
};
