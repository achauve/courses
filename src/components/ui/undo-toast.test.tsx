import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UndoToast, type UndoNotice } from "./undo-toast";

const NOTICE: UndoNotice = {
  id: 1,
  message: "« Piles » supprimé de la liste.",
  onUndo: () => {},
};
const DURATION = 8000;

const onDismiss = vi.fn();

/** The message appears on a screen that holds `children`. */
function show(children: ReactNode, props: { keepFocus?: boolean } = {}) {
  const screenWith = (notice: UndoNotice | null) => (
    <>
      {children}
      <UndoToast notice={notice} onDismiss={onDismiss} {...props} />
    </>
  );
  const { rerender } = render(screenWith(null));
  rerender(screenWith(NOTICE));
}

const undo = () => screen.getByRole("button", { name: "Annuler" });
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** Just before, then just after the message would take the focus. */
const BEFORE = 49;
const AFTER = 2;

beforeEach(() => {
  vi.useFakeTimers();
  onDismiss.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the focus when the message appears", () => {
  it("goes to « Annuler » when the element that had it is gone", () => {
    show(null);
    pass(BEFORE + AFTER);
    expect(undo()).toHaveFocus();
  });

  it.each([
    ["a button", <button key="target" type="button" data-testid="target" />],
    [
      "a box to check",
      <input key="target" type="checkbox" data-testid="target" />,
    ],
    [
      "a box drawn as a button",
      <button
        key="target"
        type="button"
        role="checkbox"
        aria-checked="true"
        data-testid="target"
      />,
    ],
  ])("goes to « Annuler » from %s", (_, target) => {
    show(target);
    act(() => screen.getByTestId("target").focus());
    pass(BEFORE + AFTER);
    expect(undo()).toHaveFocus();
  });

  it.each([
    ["a text input", <input key="target" data-testid="target" />],
    [
      "a search input",
      <input key="target" type="search" data-testid="target" />,
    ],
    ["a text area", <textarea key="target" data-testid="target" />],
    [
      "a combobox",
      <div
        key="target"
        role="combobox"
        aria-expanded="false"
        aria-controls="options"
        tabIndex={0}
        data-testid="target"
      />,
    ],
    [
      "editable text",
      <div key="target" contentEditable tabIndex={0} data-testid="target" />,
    ],
  ])("stays in %s reached before the delay ends", (_, target) => {
    show(target);
    // Where the focus is when the delay ends counts, not when it starts.
    pass(BEFORE);
    act(() => screen.getByTestId("target").focus());
    pass(AFTER);
    expect(screen.getByTestId("target")).toHaveFocus();
  });

  it("goes to « Annuler » when the field was left before the delay ends", () => {
    show(<input data-testid="target" />);
    act(() => screen.getByTestId("target").focus());
    pass(BEFORE);
    act(() => screen.getByTestId("target").blur());
    pass(AFTER);
    expect(undo()).toHaveFocus();
  });

  it("stays where it is with `keepFocus`", () => {
    show(<button type="button" data-testid="target" />, { keepFocus: true });
    act(() => screen.getByTestId("target").focus());
    pass(BEFORE + AFTER);
    expect(screen.getByTestId("target")).toHaveFocus();
  });
});

describe.each([
  { focus: "taken", typing: false },
  { focus: "left in a field", typing: true },
])("the message, the focus $focus", ({ typing }) => {
  function appear() {
    show(<input data-testid="field" />);
    if (typing) act(() => screen.getByTestId("field").focus());
    pass(BEFORE + AFTER);
  }

  it("is announced, and « Annuler » is reached with the keyboard", async () => {
    appear();
    const message = screen.getByText("« Piles » supprimé de la liste.");
    expect(message.closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    if (typing) {
      // The keyboard of the tests needs the real timers.
      vi.useRealTimers();
      await userEvent.tab();
    }
    expect(undo()).toHaveFocus();
  });

  it("stays while the focus is in it, and goes after its delay otherwise", () => {
    appear();
    pass(DURATION);
    if (typing) {
      expect(onDismiss).toHaveBeenCalledOnce();
      return;
    }
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.blur(undo());
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
