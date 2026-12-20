import { describe, expect, it } from "vitest";

import { addDays, isInWindow, toCivilDate, windowDates } from "./dates";

describe("civil dates", () => {
  it("formats the calendar date of the device", () => {
    expect(toCivilDate(new Date(2026, 11, 19, 23, 30))).toBe("2026-12-19");
    expect(toCivilDate(new Date(2027, 0, 5, 0, 10))).toBe("2027-01-05");
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-29", 5)).toBe("2027-01-03");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2026-12-19", 0)).toBe("2026-12-19");
  });

  it("lists the seven days of the rolling window", () => {
    expect(windowDates("2026-12-28")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("tells whether a date is in the window", () => {
    expect(isInWindow("2026-12-19", "2026-12-19")).toBe(true);
    expect(isInWindow("2026-12-25", "2026-12-19")).toBe(true);
    expect(isInWindow("2026-12-26", "2026-12-19")).toBe(false);
    expect(isInWindow("2026-12-18", "2026-12-19")).toBe(false);
  });
});
