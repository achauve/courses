import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MESSAGE_MS, watchFrozenNavigations } from "./frozen-navigation";

/** Delivers at once, until the network process of iOS is ended. */
class Channel {
  static alive = true;
  port1: { onmessage: ((event: { data: unknown }) => void) | null } = {
    onmessage: null,
  };
  port2 = {
    postMessage: (data: unknown) => {
      if (Channel.alive) this.port1.onmessage?.({ data });
    },
  };
}

const load = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  Channel.alive = true;
  vi.stubGlobal("MessageChannel", Channel);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  load.mockReset();
});

describe("watchFrozenNavigations", () => {
  it("leaves the router alone while messages get through", async () => {
    const onNavigation = watchFrozenNavigations(load);

    onNavigation("/courses", "push");
    onNavigation("/plats", "push");
    await vi.runAllTimersAsync();

    expect(load).not.toHaveBeenCalled();
  });

  it("loads the document of the screen once the channels are dead", async () => {
    const onNavigation = watchFrozenNavigations(load);
    onNavigation("/courses", "push");
    await vi.runAllTimersAsync();

    Channel.alive = false;
    onNavigation("/plats", "push");
    await vi.advanceTimersByTimeAsync(MESSAGE_MS - 1);
    expect(load).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();

    expect(load.mock.calls).toEqual([["/plats", "push"]]);
  });

  it("loads only the last screen asked for", async () => {
    const onNavigation = watchFrozenNavigations(load);
    Channel.alive = false;

    onNavigation("/courses", "push");
    onNavigation("/historique", "traverse");
    await vi.runAllTimersAsync();

    expect(load.mock.calls).toEqual([["/historique", "traverse"]]);
  });
});
