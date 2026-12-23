import { MessageSquareText } from "lucide-react";

import type { MealRemarkEntry } from "@/lib/local-db/hooks";

/** The note of a past meal, read only: its icon, then its text in full. */
export function RemarkText({ remark }: { remark: MealRemarkEntry["remark"] }) {
  return (
    <>
      <MessageSquareText
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground"
      />
      <span className="min-w-0 wrap-anywhere">
        <span className="sr-only">Note :</span> {remark.label}
      </span>
    </>
  );
}
