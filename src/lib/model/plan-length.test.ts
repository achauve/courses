import { describe, expect, it } from "vitest";

import {
  DEFAULT_PLAN_LENGTH,
  isPlanLength,
  PLAN_LENGTHS,
  planLengthOf,
} from "./plan-length";
import { householdSettingsSchema, newRowDefaults } from "./schema";
import { householdSettingsId } from "./ids";

describe("the length of the planned period (ticket #127)", () => {
  it("offers 7, 10 and 14 days, 7 without a choice", () => {
    expect(PLAN_LENGTHS).toEqual([7, 10, 14]);
    expect(DEFAULT_PLAN_LENGTH).toBe(7);
    expect(isPlanLength(14)).toBe(true);
    expect(isPlanLength(8)).toBe(false);
    expect(isPlanLength(15)).toBe(false);
  });

  it("reads 7 without settings, without a choice, or for a length the screen does not offer", () => {
    expect(planLengthOf(undefined)).toBe(7);
    expect(planLengthOf({ planLength: null })).toBe(7);
    expect(planLengthOf({ planLength: 21 })).toBe(7);
    expect(planLengthOf({ planLength: 14 })).toBe(14);
  });

  it("reads 14 for the 15 days offered before (ticket #152)", () => {
    expect(planLengthOf({ planLength: 15 })).toBe(14);
  });

  it("accepts on a row any whole number of days of a month, so a length added later is not refused", () => {
    const row = {
      ...newRowDefaults(),
      id: householdSettingsId(),
      defaultStoreId: null,
      defaultStoreChosenAt: null,
      planLength: 21,
      planLengthChosenAt: "2026-12-22T09:00:00.000Z",
    };
    expect(householdSettingsSchema.safeParse(row).success).toBe(true);
    for (const planLength of [0, 32, 7.5, "7"]) {
      expect(
        householdSettingsSchema.safeParse({ ...row, planLength }).success,
        String(planLength),
      ).toBe(false);
    }
    expect(
      householdSettingsSchema.safeParse({ ...row, planLength: null }).success,
    ).toBe(true);
  });
});
