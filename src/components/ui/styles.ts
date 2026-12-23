/**
 * Class names of the design system (design/mockups/mockup.css) that the
 * shadcn/ui variants do not cover: 44 px buttons, icon buttons, fields.
 */

/** `.btn`: 44 px high. Add to a `Button` of any variant. */
export const BUTTON =
  "h-11 gap-2 rounded-lg px-4 text-sm font-semibold [&_svg:not([class*='size-'])]:size-5";

/** `.btn--outline` */
export const BUTTON_OUTLINE = `${BUTTON} border-input bg-card hover:bg-accent dark:border-input dark:bg-card dark:hover:bg-accent`;

/** `.btn--danger`: takes something out, on an outline button. */
export const BUTTON_DANGER = `${BUTTON_OUTLINE} border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive dark:hover:bg-destructive/10`;

/** `.btn--primary` */
export const BUTTON_PRIMARY = `${BUTTON} hover:bg-primary/90`;

/** `.iconbtn`: a 44 px target around a 32 px drawing. */
export const ICON_BUTTON =
  "relative grid size-11 flex-none place-items-center rounded-full text-muted-foreground before:absolute before:inset-1.5 before:rounded-full before:transition-colors hover:before:bg-accent [&_svg]:relative [&_svg]:size-5";

/** `.input`: 44 px high, 16 px text (no zoom on iPhone). */
export const FIELD =
  "h-11 rounded-lg border-input bg-card px-3 text-base md:text-base dark:bg-card";
