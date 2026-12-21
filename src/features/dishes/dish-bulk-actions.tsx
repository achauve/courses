"use client";

import { useCallback, useMemo, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import {
  useLocalStore,
  useUpcomingMealsOf,
  type BulkResult,
  type Category,
  type DishView,
} from "@/lib/local-db/hooks";
import type { Course } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";

import { BulkBar } from "./bulk-bar";
import {
  BULK_FAILED,
  bulkDeletionText,
  categoryAddedMessage,
  categoryRemovedMessage,
  courseSetMessage,
  deletionConfirmLabel,
  deletionTitle,
  dishesRemovedMessage,
  NOTHING_CHANGED,
} from "./bulk-text";

type DishBulkActionsProps = {
  /** The checked dishes, all shown in the table, in its order. */
  dishes: readonly DishView[];
  categories: readonly Category[];
  today: CivilDate;
  onClear: () => void;
};

/**
 * The bulk actions of the table (ticket #107): the bar while dishes are
 * checked, the confirmation of a deletion, and the message that offers to
 * undo what was done. Each action is one gesture of the local store; the
 * selection stays.
 */
export function DishBulkActions({
  dishes,
  categories,
  today,
  onClear,
}: DishBulkActionsProps) {
  const store = useLocalStore();
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeCount = useRef(0);
  const show = useCallback((message: string, onUndo?: () => void) => {
    noticeCount.current += 1;
    setNotice({ id: noticeCount.current, message, onUndo });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  // The dishes asked about, as they were when « Supprimer » was pressed:
  // kept while the dialog closes, so that its text stays.
  const [deleting, setDeleting] = useState<readonly DishView[]>([]);
  const [asking, setAsking] = useState(false);
  const deletingIds = useMemo(
    () => deleting.map((dish) => dish.id),
    [deleting],
  );
  const deletingNames = deleting.map((dish) => dish.name);
  const upcoming = useUpcomingMealsOf(deletingIds, today);

  const run = (
    action: (ids: string[]) => Promise<BulkResult>,
    message: (count: number) => string,
    ids = dishes.map((dish) => dish.id),
  ) => {
    action(ids).then(
      ({ count, changes }) => {
        if (count === 0) {
          show(NOTHING_CHANGED);
          return;
        }
        show(message(count), () => {
          store.dishes.undo(changes).catch((error: unknown) => {
            console.error(error);
            show(BULK_FAILED);
          });
        });
      },
      (error: unknown) => {
        console.error(error);
        show(BULK_FAILED);
      },
    );
  };

  const confirmDeletion = () => {
    setAsking(false);
    run(
      (ids) => store.dishes.removeMany(ids, { today }),
      dishesRemovedMessage,
      deletingIds,
    );
  };

  return (
    <>
      {dishes.length > 0 ? (
        <BulkBar
          dishes={dishes}
          categories={categories}
          onClear={onClear}
          onAddCategory={(category) =>
            run(
              (ids) => store.dishes.addCategory(ids, category.id),
              (count) => categoryAddedMessage(category.label, count),
            )
          }
          onRemoveCategory={(category) =>
            run(
              (ids) => store.dishes.removeCategory(ids, category.id),
              (count) => categoryRemovedMessage(category.label, count),
            )
          }
          onSetCourse={(course: Course) =>
            run(
              (ids) => store.dishes.setCourse(ids, course),
              (count) => courseSetMessage(course, count),
            )
          }
          onDelete={() => {
            setDeleting(dishes);
            setAsking(true);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={asking && upcoming !== undefined}
        onCancel={() => setAsking(false)}
        onConfirm={confirmDeletion}
        title={deletionTitle(deletingNames)}
        description={bulkDeletionText(deletingNames, upcoming ?? [])}
        confirmLabel={deletionConfirmLabel(deleting.length)}
        destructive
      />

      <UndoToast
        notice={notice}
        onDismiss={dismissNotice}
        // Above the bar while it is there: two lines, then one from 1280 px.
        className={dishes.length > 0 ? "lg:bottom-36 xl:bottom-24" : undefined}
      />
    </>
  );
}
