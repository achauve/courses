"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import { DishDetail } from "@/features/dishes/dish-detail";
import { DishFormPanel } from "@/features/dishes/dish-form-panel";
import { useToday } from "@/features/week/use-today";
import {
  useConflictBoard,
  useConflictResolver,
  type ResolutionChoice,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";
import {
  holdResolution,
  releaseResolution,
  usePendingResolutions,
} from "@/lib/pending-resolutions";

import { ConflictCard, conflictTitleId } from "./conflict-card";
import { describeConflict, type ConflictView } from "./conflict-text";

const TITLE = "Conflits à trier";

/** A choice made, written once its « Annuler » has gone. */
interface Held {
  view: ConflictView;
  choice: ResolutionChoice;
}

type Panel =
  { kind: "dish"; dishId: string } | { kind: "form"; dishId: string };

/**
 * Every conflict left to sort, wherever it was born, with its two versions
 * and the choices (design: `conflits.html`). A choice is an ordinary write,
 * synced like any other.
 */
export function ConflictsScreen() {
  const today = useToday();
  if (today === null) return <PageHeader title={TITLE} />;
  return <ConflictsOf today={today} />;
}

function ConflictsOf({ today }: { today: CivilDate }) {
  const board = useConflictBoard();
  const resolve = useConflictResolver();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeCount = useRef(0);

  // The choice waiting for its « Annuler » to go. A mention once removed
  // cannot be put back (only the server flags a row): the write waits.
  const held = useRef<Held | null>(null);
  // Made, written or not yet: the cards these choices sorted out.
  const pending = usePendingResolutions();

  const commit = useCallback(async () => {
    const current = held.current;
    if (current === null) return;
    held.current = null;
    // The card stays hidden until the database no longer has the conflict
    // (see pending-resolutions): showing it again as the write starts would
    // bring it back for an instant.
    try {
      const written = await resolve(
        { table: current.view.table, rowId: current.view.rowId },
        current.choice,
        { today },
      );
      // Sorted meanwhile (the card is gone), or the choice no longer
      // applies (the card comes back with the choices left).
      if (!written) releaseResolution(current.view.key);
    } catch (error) {
      console.error("Could not sort the conflict out", error);
      releaseResolution(current.view.key);
      noticeCount.current += 1;
      setNotice({
        id: noticeCount.current,
        message: "Le choix n’a pas pu être enregistré. Réessayez.",
      });
    }
  }, [resolve, today]);

  // Leaving the screen, or the application, writes the choice at once.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") void commit();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onHidden);
      void commit();
    };
  }, [commit]);

  const choose = (view: ConflictView, choice: ResolutionChoice) => {
    // The previous choice no longer waits: its message is replaced.
    void commit();
    held.current = { view, choice };
    holdResolution(view.key);
    noticeCount.current += 1;
    setNotice({
      id: noticeCount.current,
      message: view.done[choice] ?? "Conflit trié.",
      onUndo: () => {
        held.current = null;
        releaseResolution(view.key);
        // Back to the card whose choice was undone.
        setTimeout(
          () => document.getElementById(conflictTitleId(view.key))?.focus(),
          0,
        );
      },
    });
  };

  const dismissNotice = useCallback(() => {
    setNotice(null);
    void commit();
  }, [commit]);

  const views = board?.conflicts
    .map((conflict) => describeConflict(conflict, board.snapshot, today))
    .filter((view) => !pending.has(view.key));

  const description =
    views === undefined
      ? undefined
      : views.length === 0
        ? "Rien à trier"
        : "Deux modifications faites en même temps : rien n’a été écrasé. Choisissez ce que vous gardez, quand vous voulez.";

  return (
    <>
      <PageHeader title={TITLE} description={description} />
      <div className="lg:max-w-160">
        {views && views.length === 0 ? <NoConflict /> : null}
        {views && views.length > 0 ? (
          <ul className="mt-4 flex flex-col gap-4">
            {views.map((view) => (
              <ConflictCard
                key={view.key}
                view={view}
                onChoose={(choice) => choose(view, choice)}
                onOpenDish={(dishId) => setPanel({ kind: "dish", dishId })}
              />
            ))}
          </ul>
        ) : null}
      </div>

      {panel?.kind === "dish" ? (
        <DishDetail
          key={panel.dishId}
          dishId={panel.dishId}
          onClose={() => setPanel(null)}
          onEdit={(dishId) => setPanel({ kind: "form", dishId })}
          onOpenDish={(dishId) => setPanel({ kind: "dish", dishId })}
        />
      ) : null}
      {panel?.kind === "form" ? (
        <DishFormPanel
          key={panel.dishId}
          dishId={panel.dishId}
          onClose={() => setPanel({ kind: "dish", dishId: panel.dishId })}
          onOpenDish={(dishId) => setPanel({ kind: "dish", dishId })}
        />
      ) : null}

      <UndoToast notice={notice} onDismiss={dismissNotice} />
    </>
  );
}

function NoConflict() {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-[calc(var(--radius)+4px)] border border-dashed border-input px-6 py-10 text-center">
      <span className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-primary">
        <Check aria-hidden="true" className="size-6" />
      </span>
      <h2 className="font-display text-xl/7 font-semibold">
        Aucun conflit à trier
      </h2>
      <p className="max-w-88 text-sm text-muted-foreground">
        Quand deux modifications se croisent, aucune n’est perdue : les deux
        versions apparaissent ici, et vous choisissez.
      </p>
    </div>
  );
}
