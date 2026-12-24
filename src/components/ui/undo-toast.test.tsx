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
const DURATION = 5000;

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

  it("goes after 5 seconds without any gesture", () => {
    appear();
    pass(DURATION - BEFORE - AFTER - 1);
    expect(onDismiss).not.toHaveBeenCalled();
    pass(1);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe("what holds the message", () => {
  /** The gesture that shows the message, before it appears. */
  function appearAfter(gesture: () => void, children: ReactNode = null) {
    const screenWith = (notice: UndoNotice | null) => (
      <>
        {children}
        <UndoToast notice={notice} onDismiss={onDismiss} />
      </>
    );
    const { rerender } = render(screenWith(null));
    gesture();
    rerender(screenWith(NOTICE));
    pass(BEFORE + AFTER);
    expect(undo()).toHaveFocus();
  }

  const press = (key: string) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key });

  it("nothing when the focus was taken after a press on the screen", () => {
    appearAfter(() => {
      press("Enter");
      fireEvent.pointerDown(document.body);
    });
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("nothing after a field of the phone was typed in, then closed", () => {
    appearAfter(
      () => {
        const field = screen.getByTestId("field");
        fireEvent.pointerDown(field);
        act(() => field.focus());
        press("a");
        press("Enter");
        act(() => field.blur());
      },
      <input data-testid="field" />,
    );
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("the focus, for who uses the keyboard, until it leaves", () => {
    appearAfter(
      () => press("Enter"),
      <button type="button" data-testid="next" />,
    );
    pass(DURATION * 3);
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => screen.getByTestId("next").focus());
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("a key pressed on « Annuler », even if the message took the focus", () => {
    appearAfter(() => fireEvent.pointerDown(document.body));
    press("Shift");
    pass(DURATION * 3);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("the focus the person brings to it, whatever their gesture", () => {
    show(<button type="button" data-testid="target" />, { keepFocus: true });
    act(() => undo().focus());
    pass(DURATION * 3);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("nothing more when the window is left, then reached again", () => {
    appearAfter(() => fireEvent.pointerDown(document.body));
    // The browser says so on the button, which stays the active element.
    fireEvent.blur(undo());
    fireEvent.focus(undo());
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  const message = () => screen.getByRole("status");
  const over = (pointerType: string) =>
    fireEvent(
      message(),
      Object.assign(new MouseEvent("pointerover", { bubbles: true }), {
        pointerType,
      }),
    );

  it("the mouse over it, for as long as it is", () => {
    show(null, { keepFocus: true });
    over("mouse");
    pass(DURATION * 3);
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerLeave(message());
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("not a finger", () => {
    show(null, { keepFocus: true });
    over("touch");
    pass(DURATION);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe("a press on the message", () => {
  const onUndo = vi.fn();

  beforeEach(() => {
    onUndo.mockClear();
    render(<UndoToast notice={{ ...NOTICE, onUndo }} onDismiss={onDismiss} />);
  });

  it("closes it without undoing", () => {
    fireEvent.click(screen.getByText("« Piles » supprimé de la liste."));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("undoes on « Annuler », and closes it once", () => {
    fireEvent.click(undo());
    expect(onUndo).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("is no control of its own: « Annuler » is the only one", () => {
    expect(screen.getAllByRole("button")).toEqual([undo()]);
    expect(screen.getByRole("status")).not.toHaveAttribute("tabindex");
  });

  it("closes on Escape too", () => {
    fireEvent.keyDown(undo(), { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onUndo).not.toHaveBeenCalled();
  });
});

it("a second message replaces the first, for 5 seconds of its own", () => {
  const { rerender } = render(
    <UndoToast notice={NOTICE} onDismiss={onDismiss} />,
  );
  pass(DURATION - 1);
  rerender(<UndoToast notice={{ ...NOTICE, id: 2 }} onDismiss={onDismiss} />);
  pass(DURATION - 1);
  expect(onDismiss).not.toHaveBeenCalled();
  pass(1);
  expect(onDismiss).toHaveBeenCalledOnce();
});
