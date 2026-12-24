import { describe, expect, it, vi } from "vitest";

import {
  MAX_CALLS,
  awaitsIdentity,
  beginCall,
  endCall,
  identifyCall,
  identityOf,
  onCallChange,
} from "./call-registry";

describe("the registry of the calls", () => {
  it("awaits the person from the start of a call until the guard names them", () => {
    beginCall("trace-a");
    expect(awaitsIdentity("trace-a")).toBe(true);

    identifyCall("trace-a", { member: "Camille" });

    expect(awaitsIdentity("trace-a")).toBe(false);
    expect(identityOf("trace-a")).toEqual({ member: "Camille" });
    endCall("trace-a");
  });

  it("awaits nobody once the call has answered, named or not", () => {
    beginCall("trace-b");
    endCall("trace-b");

    expect(awaitsIdentity("trace-b")).toBe(false);
  });

  it("keeps the person after the call, for the batch that is being sent", () => {
    beginCall("trace-c");
    identifyCall("trace-c", { member: "Camille", device: "3fa9c1d2" });
    endCall("trace-c");

    expect(identityOf("trace-c")).toEqual({
      member: "Camille",
      device: "3fa9c1d2",
    });
  });

  it("ignores a call that was never registered", () => {
    identifyCall("trace-unknown", { member: "Camille" });

    expect(identityOf("trace-unknown")).toBeUndefined();
    expect(awaitsIdentity("trace-unknown")).toBe(false);
  });

  it("tells those who listen when a call is named or over, and survives one that throws", () => {
    const heard: string[] = [];
    const stopThrowing = onCallChange(() => {
      throw new Error("boom");
    });
    const stop = onCallChange((traceId) => heard.push(traceId));
    beginCall("trace-d");

    identifyCall("trace-d", { device: "3fa9c1d2" });
    endCall("trace-d");

    expect(heard).toEqual(["trace-d", "trace-d"]);
    stop();
    stopThrowing();
    identifyCall("trace-d", { member: "Camille" });
    expect(heard).toHaveLength(2);
  });

  it("counts the calls that share a trace: one that ends does not release the others, one that starts does not forget the person", () => {
    beginCall("trace-shared");
    identifyCall("trace-shared", { member: "Camille", device: "3fa9c1d2" });
    // A second call of the same page view, while the first is going.
    beginCall("trace-shared");

    expect(identityOf("trace-shared")).toEqual({
      member: "Camille",
      device: "3fa9c1d2",
    });
    endCall("trace-shared");
    expect(awaitsIdentity("trace-shared")).toBe(false);
    endCall("trace-shared");

    // Another call, once the trace is quiet, starts from nobody.
    beginCall("trace-shared");
    expect(identityOf("trace-shared")).toEqual({});
    expect(awaitsIdentity("trace-shared")).toBe(true);
    endCall("trace-shared");
  });

  it("keeps a bounded number of calls", () => {
    for (let index = 0; index < MAX_CALLS + 10; index++) {
      beginCall(`bounded-${index}`);
      endCall(`bounded-${index}`);
    }

    expect(identityOf("bounded-0")).toBeUndefined();
    expect(identityOf(`bounded-${MAX_CALLS + 9}`)).toEqual({});
    vi.resetModules();
  });
});
