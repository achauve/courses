import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useKeyboardInset } from "./use-keyboard-inset";

/** What the iPhone tells of the part of the page in sight. */
class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
}

let viewport: FakeViewport;

beforeEach(() => {
  viewport = new FakeViewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(
    800,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Panel() {
  const ref = useRef<HTMLDivElement>(null);
  useKeyboardInset(ref);
  return <div ref={ref} data-testid="panel" />;
}

const inset = () =>
  screen.getByTestId("panel").style.getPropertyValue("--keyboard-inset");

function change(event: "resize" | "scroll", to: Partial<FakeViewport>) {
  act(() => {
    Object.assign(viewport, to);
    viewport.dispatchEvent(new Event(event));
  });
}

it("is the height the keyboard covers, and nothing once it is closed", () => {
  render(<Panel />);
  expect(inset()).toBe("0px");
  change("resize", { height: 460 });
  expect(inset()).toBe("340px");
  // The page slid up under the keyboard: less of it is covered.
  change("scroll", { offsetTop: 100 });
  expect(inset()).toBe("240px");
  change("resize", { height: 800, offsetTop: 0 });
  expect(inset()).toBe("0px");
});

it("takes neither a zoom nor a page that overshoots for a keyboard", () => {
  render(<Panel />);
  change("resize", { height: 400, scale: 2 });
  expect(inset()).toBe("0px");
  change("scroll", { height: 800, scale: 1, offsetTop: 30 });
  expect(inset()).toBe("0px");
});

it("follows nothing once the panel is gone, nor where it is not told", () => {
  const { unmount } = render(<Panel />);
  const panel = screen.getByTestId("panel");
  unmount();
  change("resize", { height: 460 });
  expect(panel.style.getPropertyValue("--keyboard-inset")).toBe("0px");

  vi.stubGlobal("visualViewport", null);
  render(<Panel />);
  expect(inset()).toBe("");
});
