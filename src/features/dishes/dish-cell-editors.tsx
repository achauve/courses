"use client";

import { cn } from "cn";
import { Check, ChevronDown, CircleAlert, RefreshCw } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { Chip } from "@/components/ui/chip";
import type { CategoryView, DishView } from "@/lib/local-db/hooks";
import type { DishChanges } from "@/lib/local-db/store";
import { COURSE_LABELS, COURSES, type Course } from "@/lib/model/courses";

import { CategoryMark } from "@/features/categories/category-tag";
import { quoted } from "@/lib/quote";

import { nameError, readRecipeUrl } from "./dish-form-state";

/** Where the focus goes once a cell is no longer edited. */
export type EditEnd =
  /** Back to the cell: Enter, Escape, a choice. */
  | "stay"
  /** To the next, or the previous, cell of the row that edits: Tab. */
  | "next"
  | "previous"
  /** Nowhere: it already went elsewhere (a click out of the cell). */
  | "away";

/** What edits a cell in place. */
export type DishCellEditorKind = "name" | "recipe" | "course" | "categories";

export const SAVE_FAILED =
  "L’enregistrement a échoué : rien n’a été modifié. Réessayez.";

export interface DishCellEditorProps {
  kind: DishCellEditorKind;
  /** The dish as it is now: a sync received meanwhile shows here. */
  dish: DishView;
  /** Every category of the household, in their order. */
  categories: readonly CategoryView[];
  /** A letter typed on the cell at rest: it replaces the content. */
  typed?: string;
  /**
   * Writes the fields changed alone, from the dish as it was shown when they
   * were (ticket #190); fails when nothing could be written.
   */
  onCommit: (changes: DishChanges, shown: DishView) => Promise<void>;
  onEnd: (end: EditEnd) => void;
  /** What the cell shows under the list of a choice (course, categories). */
  children: ReactNode;
}

/** The editor of a cell, by the field it changes. */
export function DishCellEditor(props: DishCellEditorProps) {
  switch (props.kind) {
    case "name":
      return (
        <TextCellEditor
          {...props}
          label="Nom"
          type="text"
          placeholder="Nom du plat"
          stored={props.dish.name}
          read={(text) => {
            if (text.trim() === props.dish.name) return { changes: null };
            const error = nameError(text);
            return error ? { error } : { changes: { name: text } };
          }}
        />
      );
    case "recipe":
      return (
        <TextCellEditor
          {...props}
          label="Lien de la recette"
          type="url"
          placeholder="https://…"
          stored={props.dish.recipeUrl ?? ""}
          alignEnd
          read={(text) => {
            const stored = props.dish.recipeUrl;
            // As stored, even an address of before the rules: no write.
            if (text.trim() === (stored ?? "")) return { changes: null };
            const parsed = readRecipeUrl(text);
            if (!parsed.ok) return { error: parsed.error };
            return parsed.value === stored
              ? { changes: null }
              : { changes: { recipeUrl: parsed.value } };
          }}
        />
      );
    case "course":
      return <CourseCellEditor {...props} />;
    case "categories":
      return <CategoriesCellEditor {...props} />;
  }
}

/**
 * The outline of a cell being edited, drawn over its content: terracotta,
 * red for a refused value.
 */
function EditOutline({ error }: { error: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ring)]",
        error && "shadow-[inset_0_0_0_2px_var(--destructive)]",
      )}
    />
  );
}

/** Keys named in a text, as in the mockups. */
const KBD =
  "[&_kbd]:rounded-[0.3125rem] [&_kbd]:border [&_kbd]:border-input [&_kbd]:bg-card [&_kbd]:px-1.25 [&_kbd]:py-px [&_kbd]:text-[0.6875rem]/none [&_kbd]:font-semibold [&_kbd]:text-foreground";

const BUBBLE =
  "absolute top-[calc(100%+0.25rem)] z-20 flex w-max max-w-88 gap-1.5 rounded-md border bg-popover px-3 py-2 text-left text-[0.8125rem]/4.5 font-medium whitespace-normal shadow-md [&>svg]:mt-px [&>svg]:size-4 [&>svg]:flex-none";

/** Keeps the focus in the editor when a part that does not take it is hit. */
const keepFocus = (event: { preventDefault: () => void; target: unknown }) => {
  if (!(event.target as Element).closest("button, input")) {
    event.preventDefault();
  }
};

/** Why a value is refused, under the cell, with the texts of the form. */
function ErrorBubble({
  id,
  alignEnd,
  children,
}: {
  id?: string;
  alignEnd?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      role="alert"
      onMouseDown={keepFocus}
      className={cn(
        BUBBLE,
        "border-destructive text-destructive",
        alignEnd ? "right-0" : "left-0",
      )}
    >
      <CircleAlert aria-hidden="true" />
      {children}
    </p>
  );
}

type TextCellEditorProps = DishCellEditorProps & {
  label: string;
  type: "text" | "url";
  placeholder: string;
  /** The value of the dish as text, as stored now. */
  stored: string;
  /** What the text means: the changes to write (null: none), or a refusal. */
  read: (text: string) => { changes: DishChanges | null } | { error: string };
  /** The bubbles open towards the left: the column is on the right. */
  alignEnd?: boolean;
};

/**
 * A text field over the whole cell (name, link of the recipe). Enter or Tab
 * save, Escape gives back the value of before; a click out of the cell saves
 * a value accepted and drops a refused one. A value refused stays in the
 * field, with its reason under the cell, and nothing is written.
 *
 * What is typed is kept when a sync changes the dish meanwhile: a bubble then
 * shows the new value; Enter keeps what was typed, Escape takes the new one.
 * Left another way, the bubble is not answered: both values are to be sorted.
 * Until something is typed, the field shows the value of the dish, and
 * nothing is written (ticket #190).
 */
function TextCellEditor({
  dish,
  label,
  type,
  placeholder,
  stored,
  typed,
  read,
  alignEnd,
  onCommit,
  onEnd,
}: TextCellEditorProps) {
  // What is typed here, and the dish as it was shown then.
  const [draft, setDraft] = useState<{
    text: string;
    from: DishView;
    stored: string;
  } | null>(() =>
    typed === undefined ? null : { text: typed, from: dish, stored },
  );
  const text = draft?.text ?? stored;
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const ended = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();

  useEffect(() => {
    // The caret at the end, as in a spreadsheet: a correction is the most
    // common change.
    const input = inputRef.current!;
    input.focus();
    input.setSelectionRange?.(input.value.length, input.value.length);
  }, []);

  const end = (how: EditEnd) => {
    ended.current = true;
    onEnd(how);
  };

  // Said under the cell: Enter answers it.
  const changedElsewhere =
    draft !== null && stored !== draft.stored && error === null;

  const submit = async (how: EditEnd) => {
    if (saving.current) return;
    if (draft === null) return end(how);
    const answered = changedElsewhere && how === "stay";
    // Typed, then put back as it was.
    if (!answered && text.trim() === draft.stored) return end(how);
    const result = read(text);
    if ("error" in result) {
      setError(result.error);
      // Back from a click elsewhere: the field shows the refusal again.
      if (how === "away") return;
      inputRef.current?.focus();
      return;
    }
    if (result.changes === null) return end(how);
    saving.current = true;
    try {
      await onCommit(result.changes, answered ? dish : draft.from);
      end(how);
    } catch (failure) {
      console.error(failure);
      setError(SAVE_FAILED);
    } finally {
      saving.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submit("stay");
    } else if (event.key === "Tab") {
      event.preventDefault();
      void submit(event.shiftKey ? "previous" : "next");
    } else if (event.key === "Escape") {
      event.preventDefault();
      end("stay");
    }
  };

  const onBlur = () => {
    // Another window, or the cell itself taking the focus back: not a click
    // elsewhere in the page.
    if (ended.current || !document.hasFocus()) return;
    const result = read(text);
    if ("error" in result) end("away");
    else void submit("away");
  };

  return (
    <>
      <input
        ref={inputRef}
        type={type}
        inputMode={type === "url" ? "url" : undefined}
        value={text}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={type === "text"}
        aria-invalid={error !== null ? true : undefined}
        aria-describedby={error !== null ? errorId : undefined}
        onChange={(event) => {
          const { value } = event.target;
          setDraft((current) => ({
            ...(current ?? { from: dish, stored }),
            text: value,
          }));
          setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        className="absolute inset-0 size-full bg-transparent px-2 font-medium text-foreground outline-none placeholder:text-muted-foreground"
      />
      <EditOutline error={error !== null} />
      {error !== null ? (
        <ErrorBubble id={errorId} alignEnd={alignEnd}>
          {error}
        </ErrorBubble>
      ) : null}
      {changedElsewhere ? (
        <p
          role="status"
          onMouseDown={keepFocus}
          className={cn(
            BUBBLE,
            KBD,
            "border-border text-popover-foreground",
            alignEnd ? "right-0" : "left-0",
          )}
        >
          <RefreshCw aria-hidden="true" className="text-muted-foreground" />
          <span>
            Modifié sur un autre appareil pendant votre saisie :{" "}
            {stored === "" ? "vide" : quoted(stored)}. <kbd>Entrée</kbd> garde
            votre saisie, <kbd>Échap</kbd> reprend cette valeur.
          </span>
        </p>
      ) : null}
    </>
  );
}

const POPOVER =
  "absolute top-[calc(100%+0.25rem)] z-20 rounded-md border border-border bg-popover text-left font-normal whitespace-normal text-popover-foreground shadow-md";

const KBD_HINT = cn(
  "border-t border-border pt-1 text-xs/6 text-muted-foreground",
  KBD,
);

/** Brings what opened under a cell into view, when the row is low. */
function useRevealed<Element extends HTMLElement>() {
  const ref = useRef<Element>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return ref;
}

/**
 * The three courses in a list under the cell, the current one checked. The
 * arrows move, Enter or a click choose, save and close; Escape closes.
 */
function CourseCellEditor({
  dish,
  onCommit,
  onEnd,
  children,
}: DishCellEditorProps) {
  // The option moved to; until then, the course of the dish as it is now.
  const [moved, setMoved] = useState<number | null>(null);
  const stored = COURSES.indexOf(dish.course);
  const focused = moved ?? stored;
  // Back on the course of the dish: nothing is chosen.
  const moveTo = (index: number) => setMoved(index === stored ? null : index);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const ended = useRef(false);
  const listRef = useRevealed<HTMLDivElement>();
  const id = useId();
  const optionId = (course: Course) => `${id}-${course}`;

  const end = (how: EditEnd) => {
    ended.current = true;
    onEnd(how);
  };

  const choose = async (course: Course) => {
    if (saving.current) return;
    if (course === dish.course) return end("stay");
    saving.current = true;
    try {
      await onCommit({ course }, dish);
      end("stay");
    } catch (failure) {
      console.error(failure);
      setError(SAVE_FAILED);
    } finally {
      saving.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = COURSES.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(focused + 1, last),
      ArrowUp: Math.max(focused - 1, 0),
      Home: 0,
      End: last,
    };
    if (event.key in moves) {
      event.preventDefault();
      moveTo(moves[event.key]!);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void choose(COURSES[focused]!);
    } else if (event.key === "Escape") {
      event.preventDefault();
      end("stay");
    } else if (event.key === "Tab") {
      event.preventDefault();
      end(event.shiftKey ? "previous" : "next");
    }
  };

  return (
    <>
      {children}
      <ChevronDown
        aria-hidden="true"
        className="absolute top-1/2 right-1.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <EditOutline error={error !== null} />
      <div
        ref={listRef}
        role="listbox"
        tabIndex={-1}
        aria-label={`Type de ${dish.name}`}
        aria-activedescendant={optionId(COURSES[focused]!)}
        onKeyDown={onKeyDown}
        // The list keeps the focus: a click on an option is not a click out.
        onMouseDown={keepFocus}
        onBlur={() => {
          if (!ended.current && document.hasFocus()) end("away");
        }}
        className={cn(POPOVER, "left-0 min-w-44 p-1 outline-none")}
      >
        {COURSES.map((course, index) => {
          const selected = course === dish.course;
          return (
            <div
              key={course}
              id={optionId(course)}
              role="option"
              aria-selected={selected}
              onPointerEnter={() => moveTo(index)}
              onClick={() => void choose(course)}
              className={cn(
                "flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-sm px-3 text-sm",
                index === focused && "bg-accent text-accent-foreground",
              )}
            >
              {COURSE_LABELS[course]}
              {selected ? (
                <Check aria-hidden="true" className="size-4 text-primary" />
              ) : null}
            </div>
          );
        })}
        {error !== null ? (
          <p
            role="alert"
            className="px-3 py-2 text-[0.8125rem]/4.5 text-destructive"
          >
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}

/**
 * The chips of every category under the cell, as in the form. Space checks
 * or unchecks; Enter, or a click out of the list, saves; Escape drops what
 * was changed. Only the categories touched are written: one put on the dish
 * meanwhile by the other device stays.
 */
function CategoriesCellEditor({
  dish,
  categories,
  onCommit,
  onEnd,
  children,
}: DishCellEditorProps) {
  // The categories touched here, and what the household wants for each.
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const ended = useRef(false);
  const groupRef = useRef<HTMLDivElement>(null);
  const firstRef = useRevealed<HTMLButtonElement>();
  // Without a category to check, the group holds the focus, for Escape.
  useEffect(() => {
    if (categories.length === 0) groupRef.current?.focus();
    // On opening only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hintId = useId();

  const current = new Set(dish.categories.map((category) => category.id));
  const pressed = (id: string) => wanted.get(id) ?? current.has(id);

  const end = (how: EditEnd) => {
    ended.current = true;
    onEnd(how);
  };

  const save = async (how: EditEnd) => {
    if (saving.current) return;
    const addCategoryIds: string[] = [];
    const removeCategoryIds: string[] = [];
    for (const [id, on] of wanted) {
      if (on && !current.has(id)) addCategoryIds.push(id);
      if (!on && current.has(id)) removeCategoryIds.push(id);
    }
    if (addCategoryIds.length + removeCategoryIds.length === 0) {
      return end(how);
    }
    saving.current = true;
    try {
      await onCommit({ addCategoryIds, removeCategoryIds }, dish);
      end(how);
    } catch (failure) {
      console.error(failure);
      setError(SAVE_FAILED);
    } finally {
      saving.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const chips = [
      ...groupRef.current!.querySelectorAll<HTMLButtonElement>("button"),
    ];
    const index = chips.indexOf(event.target as HTMLButtonElement);
    if (event.key === "Enter") {
      // Not a click on the chip: Space does that.
      event.preventDefault();
      void save("stay");
    } else if (event.key === "Escape") {
      event.preventDefault();
      end("stay");
    } else if (
      (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
      index !== -1
    ) {
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      chips[(index + step + chips.length) % chips.length]?.focus();
    }
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (ended.current || !document.hasFocus()) return;
    if (event.currentTarget.contains(event.relatedTarget)) return;
    void save("away");
  };

  return (
    <>
      {children}
      <EditOutline error={error !== null} />
      <div
        ref={groupRef}
        role="group"
        tabIndex={-1}
        aria-label={`Catégories de ${dish.name}`}
        aria-describedby={hintId}
        onKeyDown={onKeyDown}
        onMouseDown={keepFocus}
        onBlur={onBlur}
        className={cn(
          POPOVER,
          "right-0 w-96 px-3 pt-1 pb-2 outline-none xl:w-124",
        )}
      >
        {categories.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            Aucune catégorie : créez-les dans l’écran Catégories.
          </p>
        ) : (
          <div className="flex flex-wrap gap-x-1">
            {categories.map((category, index) => {
              const on = pressed(category.id);
              return (
                <Chip
                  key={category.id}
                  ref={index === 0 ? firstRef : undefined}
                  pressed={on}
                  onClick={() =>
                    setWanted((touched) => {
                      const next = new Map(touched);
                      // A second touch takes the first back: nothing is
                      // wanted any more, whatever the dish has now.
                      if (!next.delete(category.id)) {
                        next.set(category.id, !on);
                      }
                      return next;
                    })
                  }
                >
                  {on ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <CategoryMark category={category} />
                  )}
                  {category.label}
                </Chip>
              );
            })}
          </div>
        )}
        {error !== null ? (
          <p
            role="alert"
            className="pb-1 text-[0.8125rem]/4.5 text-destructive"
          >
            {error}
          </p>
        ) : null}
        <p id={hintId} className={KBD_HINT}>
          <kbd>Espace</kbd> coche ou décoche · <kbd>Entrée</kbd> enregistre ·{" "}
          <kbd>Échap</kbd> annule
        </p>
      </div>
    </>
  );
}
