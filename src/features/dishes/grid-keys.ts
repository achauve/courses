/**
 * Moves of the active cell of a grid with the keyboard (ARIA APG, « Data
 * Grid »): arrows, Home and End, with Ctrl or ⌘ for the whole grid, Page Up
 * and Page Down. Pure functions; the grid itself is in ./dish-table.
 */

/** A cell: row 0 is the header row, column 0 the first column. */
export interface GridCell {
  row: number;
  column: number;
}

export interface GridSize {
  /** Header row included. */
  rows: number;
  columns: number;
}

/** Rows moved by Page Up and Page Down. */
export const PAGE_ROWS = 10;

export interface GridKey {
  key: string;
  /** Ctrl, or ⌘ on a Mac. */
  command: boolean;
}

/**
 * Where a key takes the active cell, kept inside the grid; null for a key
 * that moves nothing, which is left to the browser.
 */
export function moveInGrid(
  from: GridCell,
  { key, command }: GridKey,
  { rows, columns }: GridSize,
): GridCell | null {
  const at = (row: number, column: number): GridCell => ({
    row: Math.min(Math.max(row, 0), rows - 1),
    column: Math.min(Math.max(column, 0), columns - 1),
  });
  switch (key) {
    case "ArrowUp":
      return at(from.row - 1, from.column);
    case "ArrowDown":
      return at(from.row + 1, from.column);
    case "ArrowLeft":
      return at(from.row, from.column - 1);
    case "ArrowRight":
      return at(from.row, from.column + 1);
    case "Home":
      return command ? at(0, 0) : at(from.row, 0);
    case "End":
      return command ? at(rows - 1, columns - 1) : at(from.row, columns - 1);
    case "PageUp":
      return at(from.row - PAGE_ROWS, from.column);
    case "PageDown":
      return at(from.row + PAGE_ROWS, from.column);
    default:
      return null;
  }
}
