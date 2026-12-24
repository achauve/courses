"use client";

import { cn } from "cn";
import { Ban, Check, CircleAlert } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, FIELD } from "@/components/ui/styles";
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  useLocalStore,
  type CategoryChanges,
  type CategoryColor,
  type CategoryIcon,
  type CategoryView,
} from "@/lib/local-db/hooks";
import { isCategoryIcon, LABEL_MAX_LENGTH } from "@/lib/model/schema";

import {
  CATEGORY_ICON_COMPONENTS,
  COLOR_NAMES,
  HUE_OPTION,
  ICON_NAMES,
} from "./category-style";
import { CategoryTag } from "./category-tag";
import { categoryLabelError } from "./category-text";
import { OptionGroup, type Option } from "./option-group";

const SAVE_FAILED =
  "L’enregistrement a échoué : rien n’a été modifié. Réessayez.";

const NO_ICON = "none";
type IconChoice = CategoryIcon | typeof NO_ICON;

const COLOR_OPTIONS: Option<CategoryColor>[] = CATEGORY_COLORS.map((color) => ({
  value: color,
  label: COLOR_NAMES[color],
  content: (
    <Check aria-hidden="true" className="hidden in-aria-checked:block" />
  ),
  className: HUE_OPTION[color],
}));

const ICON_OPTIONS: Option<IconChoice>[] = [
  {
    value: NO_ICON,
    label: "Aucun pictogramme",
    content: <Ban aria-hidden="true" />,
  },
  ...CATEGORY_ICONS.map((icon) => {
    const Icon = CATEGORY_ICON_COMPONENTS[icon];
    return {
      value: icon,
      label: ICON_NAMES[icon],
      content: <Icon aria-hidden="true" />,
    };
  }),
];

type CategoryEditorProps = {
  category: CategoryView;
  /** Every category, for a name that must stay unique. */
  categories: CategoryView[];
  /** Saved or cancelled. */
  onDone: () => void;
};

/**
 * A category opened in place (`.cateditor`): its name, its hue, its
 * pictogram, and a preview of its tag. Nothing is written before
 * « Enregistrer », then only what differs from what it opened with (ticket
 * #190); Escape cancels.
 */
export function CategoryEditor({
  category,
  categories,
  onDone,
}: CategoryEditorProps) {
  const localStore = useLocalStore();
  const [opened] = useState(category);
  const [label, setLabel] = useState(opened.label);
  const [color, setColor] = useState(opened.color);
  // A pictogram only a later version knows stays chosen, though not drawn:
  // saving writes it over only if another one is picked.
  const [icon, setIcon] = useState<string>(opened.icon ?? NO_ICON);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const errorId = useId();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const changes: CategoryChanges = {};
    if (label.trim() !== opened.label) {
      const nameError = categoryLabelError(label, categories, opened.id);
      if (nameError) {
        setError(nameError);
        return;
      }
      changes.label = label.trim();
    }
    if (color !== opened.color) changes.color = color;
    const nextIcon = icon === NO_ICON ? null : icon;
    // An unknown pictogram can only be the one the category already has.
    if (
      nextIcon !== opened.icon &&
      (nextIcon === null || isCategoryIcon(nextIcon))
    ) {
      changes.icon = nextIcon;
    }
    if (Object.keys(changes).length === 0) {
      onDone();
      return;
    }
    setSaving(true);
    try {
      await localStore.categories.update(opened.id, changes, opened);
    } catch (failure) {
      console.error(failure);
      setSaving(false);
      setError(SAVE_FAILED);
      return;
    }
    onDone();
  }

  const preview = {
    label: label.trim() || opened.label,
    color,
    icon: icon === NO_ICON ? null : icon,
  };

  return (
    <form
      aria-label={`Modifier la catégorie ${category.label}`}
      onSubmit={save}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDone();
        }
      }}
      className="flex flex-col gap-4 bg-muted p-4"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-sm font-semibold">
          Nom
        </label>
        <Input
          id={nameId}
          autoFocus
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
            setError(null);
          }}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          aria-invalid={error !== null || undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            FIELD,
            error && "border-destructive dark:border-destructive",
          )}
        />
        {error ? (
          <p
            id={errorId}
            role="alert"
            className="flex items-center gap-1.5 text-sm text-destructive"
          >
            <CircleAlert aria-hidden="true" className="size-4" />
            {error}
          </p>
        ) : null}
      </div>

      <OptionGroup
        label="Couleur"
        options={COLOR_OPTIONS}
        value={color}
        onChange={setColor}
      />
      <OptionGroup
        label="Pictogramme"
        options={ICON_OPTIONS}
        value={icon}
        onChange={setIcon}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          Aperçu <CategoryTag category={preview} />
        </span>
        <span className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="outline"
            className={BUTTON_OUTLINE}
            onClick={onDone}
          >
            Annuler
          </Button>
          <Button type="submit" className={BUTTON_PRIMARY} disabled={saving}>
            Enregistrer
          </Button>
        </span>
      </div>
    </form>
  );
}
