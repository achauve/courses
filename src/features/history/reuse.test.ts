import { describe, expect, it } from "vitest";

import type { MealItem } from "@/lib/local-db/hooks";

import { canReuse, planReuse } from "./reuse";

const dish = (id: string, deleted = false) =>
  ({
    kind: "dish",
    dish: { id, name: id, deletedAt: deleted ? "2026-12-01T00:00:00Z" : null },
  }) as MealItem;
const note = (label: string) =>
  ({ kind: "note", note: { id: label, label } }) as MealItem;

describe("planReuse", () => {
  it("adds what the meal does not have yet, and leaves out the deleted dishes", () => {
    expect(
      planReuse(
        [dish("gratin"), dish("salade"), dish("tajine", true), note("Restes ")],
        [dish("salade"), note(" restes")],
      ),
    ).toEqual({ dishIds: ["gratin"], labels: [], deleted: ["tajine"] });
    expect(planReuse([note("Restaurant"), dish("gratin")], [])).toEqual({
      dishIds: ["gratin"],
      labels: ["Restaurant"],
      deleted: [],
    });
  });

  it("knows when nothing can be taken up again", () => {
    expect(canReuse([dish("tajine", true)])).toBe(false);
    expect(canReuse([dish("tajine", true), note("Restes")])).toBe(true);
  });
});
