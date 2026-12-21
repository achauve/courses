import { describe, expect, it } from "vitest";

import { moveInGrid, PAGE_ROWS, type GridCell } from "./grid-keys";

// A header row and 30 dishes, over seven columns.
const size = { rows: 31, columns: 7 };
const press = (from: GridCell, key: string, command = false) =>
  moveInGrid(from, { key, command }, size);

describe("moves of the active cell", () => {
  it("follows the arrows, header row included, and stops at the edges", () => {
    const cell = { row: 1, column: 3 };
    expect(press(cell, "ArrowUp")).toEqual({ row: 0, column: 3 });
    expect(press(cell, "ArrowDown")).toEqual({ row: 2, column: 3 });
    expect(press(cell, "ArrowLeft")).toEqual({ row: 1, column: 2 });
    expect(press(cell, "ArrowRight")).toEqual({ row: 1, column: 4 });

    expect(press({ row: 0, column: 0 }, "ArrowUp")).toEqual({
      row: 0,
      column: 0,
    });
    expect(press({ row: 0, column: 0 }, "ArrowLeft")).toEqual({
      row: 0,
      column: 0,
    });
    expect(press({ row: 30, column: 6 }, "ArrowDown")).toEqual({
      row: 30,
      column: 6,
    });
    expect(press({ row: 30, column: 6 }, "ArrowRight")).toEqual({
      row: 30,
      column: 6,
    });
  });

  it("goes to the ends of the row, or of the grid with Ctrl or ⌘", () => {
    const cell = { row: 5, column: 3 };
    expect(press(cell, "Home")).toEqual({ row: 5, column: 0 });
    expect(press(cell, "End")).toEqual({ row: 5, column: 6 });
    expect(press(cell, "Home", true)).toEqual({ row: 0, column: 0 });
    expect(press(cell, "End", true)).toEqual({ row: 30, column: 6 });
  });

  it("moves ten rows with Page Up and Page Down, within the grid", () => {
    expect(PAGE_ROWS).toBe(10);
    expect(press({ row: 5, column: 2 }, "PageDown")).toEqual({
      row: 15,
      column: 2,
    });
    expect(press({ row: 25, column: 2 }, "PageDown")).toEqual({
      row: 30,
      column: 2,
    });
    expect(press({ row: 15, column: 2 }, "PageUp")).toEqual({
      row: 5,
      column: 2,
    });
    expect(press({ row: 5, column: 2 }, "PageUp")).toEqual({
      row: 0,
      column: 2,
    });
  });

  it("leaves the other keys to the browser", () => {
    expect(press({ row: 1, column: 1 }, "Tab")).toBeNull();
    expect(press({ row: 1, column: 1 }, "Enter")).toBeNull();
    expect(press({ row: 1, column: 1 }, "a")).toBeNull();
  });
});
