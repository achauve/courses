"use client";

import { MessageSquareText, StickyNote } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { BUTTON_OUTLINE } from "@/components/ui/styles";
import { CategoryTag } from "@/features/categories/category-tag";
import { ConflictFlag } from "@/features/dishes/dish-badges";
import type { ResolutionChoice } from "@/lib/local-db/hooks";

import type { ConflictView, VersionView } from "./conflict-text";

/** Identifier of the title of a card, which gets the focus back on undo. */
export const conflictTitleId = (key: string) =>
  `conflit-${key.replace(/[^\w-]/g, "-")}`;

const LINK =
  "inline-flex min-h-11 items-center px-1 text-sm font-semibold text-primary underline underline-offset-3";

type ConflictCardProps = {
  view: ConflictView;
  onChoose: (choice: ResolutionChoice) => void;
  onOpenDish: (dishId: string) => void;
};

/** One conflict: what happened, the two versions, the choices. */
export function ConflictCard({
  view,
  onChoose,
  onOpenDish,
}: ConflictCardProps) {
  const titleId = conflictTitleId(view.key);
  const { dishId, link, keepBoth } = view;
  return (
    <li
      aria-labelledby={titleId}
      className="rounded-[calc(var(--radius)+4px)] border border-border bg-card p-4 wrap-anywhere"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          {view.kindLabel}
        </span>
        <ConflictFlag row={view.flagged} />
      </div>
      <h2
        id={titleId}
        tabIndex={-1}
        className="mt-2 font-display text-[1.1875rem]/6 font-semibold outline-none"
      >
        {view.title}
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{view.text}</p>

      <div className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2">
        {view.versions.map((version, index) => (
          <Version
            // The first is always the version in place.
            key={index}
            version={version}
            onChoose={onChoose}
          />
        ))}
      </div>

      {keepBoth || dishId || link ? (
        <div className="mt-1 flex flex-wrap gap-x-5">
          {keepBoth ? (
            <button
              type="button"
              className={LINK}
              onClick={() => onChoose("keepBoth")}
            >
              {keepBoth}
            </button>
          ) : null}
          {dishId ? (
            <button
              type="button"
              aria-haspopup="dialog"
              className={LINK}
              onClick={() => onOpenDish(dishId)}
            >
              Ouvrir la fiche
            </button>
          ) : link ? (
            <Link href={link.href} className={LINK}>
              {link.label}
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Version({
  version,
  onChoose,
}: {
  version: VersionView;
  onChoose: (choice: ResolutionChoice) => void;
}) {
  const labelId = useId();
  const { action } = version;
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-col gap-0.5 rounded-lg border border-border bg-background p-3"
    >
      <span
        id={labelId}
        className="text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase"
      >
        {version.label}
      </span>
      <Value version={version} />
      {version.meta ? (
        <span className="flex-1 text-sm text-muted-foreground">
          {version.meta}
        </span>
      ) : (
        <span className="flex-1" />
      )}
      {action ? (
        <Button
          variant="outline"
          className={`${BUTTON_OUTLINE} mt-2 self-start`}
          onClick={() => onChoose(action.choice)}
        >
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}

function Value({ version }: { version: VersionView }) {
  if (version.look === "category" && version.category) {
    return (
      <span className="mt-0.5 flex">
        <CategoryTag category={version.category} />
      </span>
    );
  }
  if (version.look === "note") {
    return (
      <span className="flex items-center gap-1.5 font-semibold">
        <StickyNote
          aria-hidden="true"
          className="size-4 flex-none text-muted-foreground"
        />
        <em>{version.value}</em>
        <span className="sr-only"> (texte libre)</span>
      </span>
    );
  }
  if (version.look === "remark") {
    return (
      <span className="flex items-start gap-2 font-semibold">
        <MessageSquareText
          aria-hidden="true"
          className="mt-1 size-4 flex-none text-muted-foreground"
        />
        {version.value}
      </span>
    );
  }
  return <span className="font-semibold">{version.value}</span>;
}
