import { describe, expect, it } from "vitest";

import { assignPositions, type PositionedItem } from "./positions";

function positions(items: PositionedItem[]): number[] {
  const assigned = assignPositions(items);
  return items.map((item) => assigned.get(item.id)!);
}

function changed(items: PositionedItem[]): string[] {
  const assigned = assignPositions(items);
  return items
    .filter((item) => assigned.get(item.id) !== item.position)
    .map((item) => item.id);
}

describe("assignPositions", () => {
  it("numbers new rows from 1", () => {
    expect(
      positions([
        { id: "a", position: null },
        { id: "b", position: null },
      ]),
    ).toEqual([1, 2]);
  });

  it("keeps rows that are already in order", () => {
    const items = [
      { id: "a", position: 1 },
      { id: "b", position: 2 },
      { id: "c", position: 3 },
    ];
    expect(changed(items)).toEqual([]);
  });

  it("appends after the last row", () => {
    expect(
      positions([
        { id: "a", position: 1 },
        { id: "b", position: 2.5 },
        { id: "c", position: null },
        { id: "d", position: null },
      ]),
    ).toEqual([1, 2.5, 3.5, 4.5]);
  });

  it("inserts before the first row", () => {
    expect(
      positions([
        { id: "x", position: null },
        { id: "y", position: null },
        { id: "a", position: 1 },
      ]),
    ).toEqual([-1, 0, 1]);
  });

  it("spreads inserted rows evenly between their neighbours", () => {
    expect(
      positions([
        { id: "a", position: 1 },
        { id: "x", position: null },
        { id: "y", position: null },
        { id: "z", position: null },
        { id: "b", position: 2 },
      ]),
    ).toEqual([1, 1.25, 1.5, 1.75, 2]);
  });

  it("only rewrites the row that moved", () => {
    // "d" dragged from the end to the second place.
    const items = [
      { id: "a", position: 1 },
      { id: "d", position: 4 },
      { id: "b", position: 2 },
      { id: "c", position: 3 },
    ];
    expect(changed(items)).toEqual(["d"]);
    expect(positions(items)).toEqual([1, 1.5, 2, 3]);
  });

  it("gives strictly increasing positions whatever the input", () => {
    const items = [
      { id: "a", position: 5 },
      { id: "b", position: 5 },
      { id: "c", position: 1 },
      { id: "d", position: null },
      { id: "e", position: 3 },
      { id: "f", position: 2 },
    ];
    const result = positions(items);
    expect([...result].sort((x, y) => x - y)).toEqual(result);
    expect(new Set(result).size).toBe(items.length);
  });

  it("returns nothing for an empty list", () => {
    expect(assignPositions([]).size).toBe(0);
  });
});
