import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UndoToast, type UndoNotice } from "./undo-toast";

const NOTICE: UndoNotice = {
  id: 1,
  message: "« Piles » supprimé de la liste.",
  onUndo: () => {},
};

/** A screen with a field and a button, and the message or not. */
function Screen({ notice }: { notice: UndoNotice | null }) {
  return (
    <>
      <input aria-label="Nouvel article" />
      <button type="button">Options</button>
      <UndoToast notice={notice} onDismiss={() => {}} />
    </>
  );
}

const undo = () => screen.getByRole("button", { name: "Annuler" });
/** Past the moment the message takes the focus. */
const settle = () => act(() => vi.advanceTimersByTime(200));

describe("UndoToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the focus when it appears, the element that had it being gone", () => {
    render(<Screen notice={NOTICE} />);
    settle();
    expect(undo()).toHaveFocus();
  });

  it("takes the focus a closing panel gave back to a button", () => {
    render(<Screen notice={NOTICE} />);
    screen.getByRole("button", { name: "Options" }).focus();
    settle();
    expect(undo()).toHaveFocus();
  });

  it("leaves the focus in a field where the person started typing meanwhile (ticket #174)", () => {
    const { rerender } = render(<Screen notice={null} />);
    rerender(<Screen notice={NOTICE} />);
    const field = screen.getByRole("textbox", { name: "Nouvel article" });
    act(() => field.focus());
    settle();
    expect(field).toHaveFocus();
    // Still announced, and still there to be pressed.
    expect(screen.getByRole("status")).toHaveTextContent(
      "« Piles » supprimé de la liste.",
    );
    expect(undo()).toBeInTheDocument();
  });
});
