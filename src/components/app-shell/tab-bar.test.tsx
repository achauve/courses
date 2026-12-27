import { act, fireEvent, render, screen } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { TabBar } from "./tab-bar";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

/** The clicks that reach the page and would change the screen. */
let navigations: string[];
const follow = (event: MouseEvent) => {
  if (event.defaultPrevented) return;
  navigations.push((event.target as Element).closest("a")!.pathname);
  event.preventDefault();
};

const tab = (name: string) => screen.getByRole("link", { name });
const touch = {
  pointerType: "touch",
  isPrimary: true,
  pointerId: 1,
  clientX: 100,
  clientY: 20,
};
const marked = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("data-marked"))
    .map((link) => link.textContent);

/** `rerender` with the path of the screen that shows from now on. */
function open(pathname: string) {
  vi.mocked(usePathname).mockReturnValue(pathname);
  const { rerender } = render(<TabBar />);
  return (next: string) => {
    vi.mocked(usePathname).mockReturnValue(next);
    rerender(<TabBar />);
  };
}

function land(name: string) {
  fireEvent.pointerDown(tab(name), touch);
}
function lift(name: string, at = {}) {
  fireEvent.pointerUp(tab(name), { ...touch, ...at });
}

beforeEach(() => {
  navigations = [];
  // After React, which listens on the container.
  window.addEventListener("click", follow);
  // jsdom lays nothing out: each tab is 200 px wide and 56 px high.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 56),
  );
});
afterEach(() => {
  window.removeEventListener("click", follow);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("marks the tab as the finger lands, and opens its screen as it lifts", () => {
  const show = open("/");

  land("Plats");
  expect(marked()).toEqual(["Plats"]);
  // A screen reader is told the screen that shows, not the one to come.
  expect(tab("Menus")).toHaveAttribute("aria-current", "page");
  expect(tab("Plats")).not.toHaveAttribute("aria-current");
  expect(navigations).toEqual([]);

  lift("Plats");
  expect(navigations).toEqual(["/plats"]);
  expect(marked()).toEqual(["Plats"]);

  show("/plats");
  expect(marked()).toEqual(["Plats"]);
  expect(tab("Plats")).toHaveAttribute("aria-current", "page");
});

test("ignores the click that follows a tap, before or after its screen shows", () => {
  const show = open("/");

  land("Plats");
  lift("Plats");
  fireEvent.click(tab("Plats"));
  expect(navigations).toEqual(["/plats"]);

  show("/plats");
  land("Courses");
  lift("Courses");
  show("/courses");
  fireEvent.click(tab("Courses"));
  expect(navigations).toEqual(["/plats", "/courses"]);
});

test("opens the screen however long the finger stayed", () => {
  vi.useFakeTimers();
  open("/");

  land("Plats");
  act(() => vi.advanceTimersByTime(5_000));
  expect(marked()).toEqual(["Plats"]);
  lift("Plats");

  expect(navigations).toEqual(["/plats"]);
});

test("allows the finger 10 px", () => {
  open("/");

  land("Plats");
  fireEvent.pointerMove(tab("Plats"), { ...touch, clientX: 106, clientY: 28 });
  lift("Plats", { clientX: 106, clientY: 28 });

  expect(navigations).toEqual(["/plats"]);
});

test.each([
  [
    "the browser took it for a scroll",
    () => fireEvent.pointerCancel(tab("Plats"), touch),
  ],
  [
    "the finger moved by more than 10 px",
    () => fireEvent.pointerMove(tab("Plats"), { ...touch, clientX: 111 }),
  ],
  [
    "the finger moved away and came back",
    () => {
      fireEvent.pointerMove(tab("Plats"), { ...touch, clientX: 150 });
      fireEvent.pointerMove(tab("Plats"), touch);
      lift("Plats");
    },
  ],
  ["the finger lifted elsewhere", () => lift("Plats", { clientY: -40 })],
])("gives the mark back and opens nothing when %s", (_, gesture) => {
  open("/");

  land("Plats");
  gesture();
  expect(marked()).toEqual(["Menus"]);
  expect(navigations).toEqual([]);

  // Nothing is blocked: the click, if there is one, decides.
  fireEvent.click(tab("Plats"));
  expect(navigations).toEqual(["/plats"]);
});

test("opens nothing when the finger lifts within 10 px but off the tab", () => {
  open("/");

  fireEvent.pointerDown(tab("Plats"), { ...touch, clientY: 2 });
  lift("Plats", { clientY: -3 });

  expect(navigations).toEqual([]);
  expect(marked()).toEqual(["Menus"]);
});

test("starts nothing on the tab of the screen that shows", () => {
  open("/plats");

  land("Plats");
  lift("Plats");

  expect(navigations).toEqual([]);
  expect(marked()).toEqual(["Plats"]);
});

test("goes back to the screen of the tab from one of its sub-pages", () => {
  open("/plats/categories");

  land("Plats");
  lift("Plats");
  fireEvent.click(tab("Plats"));

  expect(navigations).toEqual(["/plats"]);
});

test("opens the screen once for two quick taps on its tab", () => {
  open("/");

  for (let count = 0; count < 2; count += 1) {
    land("Plats");
    lift("Plats");
    fireEvent.click(tab("Plats"));
  }

  expect(navigations).toEqual(["/plats"]);
});

test("follows the last tab tapped", () => {
  open("/");

  for (const name of ["Plats", "Historique"]) {
    land(name);
    expect(marked()).toEqual([name]);
    lift(name);
    fireEvent.click(tab(name));
  }

  expect(navigations).toEqual(["/plats", "/historique"]);
});

test("keeps the last tab marked when the screen of an earlier tap shows", () => {
  const show = open("/");

  land("Plats");
  lift("Plats");
  land("Courses");
  show("/plats");
  lift("Courses");

  expect(navigations).toEqual(["/plats", "/courses"]);
  expect(marked()).toEqual(["Courses"]);
});

test("opens the screen at the next tap when a finger was never seen to lift", () => {
  open("/");

  land("Plats");
  fireEvent.pointerDown(tab("Plats"), { ...touch, pointerId: 2 });
  fireEvent.pointerUp(tab("Plats"), { ...touch, pointerId: 2 });
  fireEvent.click(tab("Plats"));

  expect(navigations).toEqual(["/plats"]);
});

test("does not wait forever for the click of a tap", () => {
  vi.useFakeTimers();
  open("/");
  land("Plats");
  lift("Plats");

  act(() => vi.advanceTimersByTime(1_000));
  expect(marked()).toEqual(["Menus"]);
  fireEvent.click(tab("Plats"));

  expect(navigations).toEqual(["/plats", "/plats"]);
});

test("leaves the mouse and the keyboard to the click", () => {
  open("/");

  fireEvent.pointerDown(tab("Plats"), { ...touch, pointerType: "mouse" });
  lift("Plats", { pointerType: "mouse" });
  expect(navigations).toEqual([]);
  expect(marked()).toEqual(["Menus"]);
  fireEvent.click(tab("Plats"));

  expect(navigations).toEqual(["/plats"]);
});

test("follows the first finger only", () => {
  open("/");
  const second = { ...touch, isPrimary: false, pointerId: 2 };

  land("Plats");
  fireEvent.pointerDown(tab("Courses"), second);
  fireEvent.pointerUp(tab("Courses"), second);
  expect(navigations).toEqual([]);
  expect(marked()).toEqual(["Plats"]);

  lift("Plats");
  expect(navigations).toEqual(["/plats"]);
});
