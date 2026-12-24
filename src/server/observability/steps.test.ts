// @vitest-environment node
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { traceStep } from "./steps";

const exporter = new InMemorySpanExporter();
const provider = new BasicTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});

beforeAll(() => {
  trace.setGlobalTracerProvider(provider);
});

afterAll(async () => {
  trace.disable();
  await provider.shutdown();
});

afterEach(() => {
  exporter.reset();
});

const said = () =>
  JSON.stringify(
    exporter.getFinishedSpans().map(({ name, attributes, status, events }) => ({
      name,
      attributes,
      status,
      events,
    })),
  );

describe("traceStep", () => {
  it("gives back what the step gives, and describes it with numbers", async () => {
    const result = await traceStep("sync pull", async () => ({ rows: 3 }), {
      describe: (done) => ({ "app.rows": done.rows }),
    });

    expect(result).toEqual({ rows: 3 });
    const [span] = exporter.getFinishedSpans();
    expect(span!.name).toBe("sync pull");
    expect(span!.attributes).toEqual({ "app.rows": 3 });
  });

  it("throws the error of the step as it was, and keeps its message off the span", async () => {
    const failure = Object.assign(
      new Error("Key (email)=(camille@example.test)"),
      {
        name: "error",
      },
    );

    await expect(
      traceStep("auth connect", async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    const [span] = exporter.getFinishedSpans();
    expect(span!.attributes).toEqual({ "error.type": "error" });
    expect(span!.status.code).toBe(2);
    expect(said()).not.toContain("camille");
  });

  it("does not mark an expected error as a failure", async () => {
    class Refused extends Error {}
    await expect(
      traceStep(
        "sync session",
        async () => {
          throw new Refused("no");
        },
        { isExpected: (error) => error instanceof Refused },
      ),
    ).rejects.toBeInstanceOf(Refused);

    expect(exporter.getFinishedSpans()[0]!.status.code).toBe(0);
  });

  it("runs the step once, and gives back its result, when the tracing fails", async () => {
    let runs = 0;
    const getTracer = trace.getTracer;
    trace.getTracer = () => {
      throw new Error("tracing is down");
    };
    try {
      const result = await traceStep("sync connect", async () => {
        runs += 1;
        return "connection";
      });
      expect(result).toBe("connection");
    } finally {
      trace.getTracer = getTracer;
    }

    expect(runs).toBe(1);
  });

  it("does not fail the step when the description fails", async () => {
    const result = await traceStep("sync push", async () => 1, {
      describe: () => {
        throw new Error("no");
      },
    });

    expect(result).toBe(1);
    expect(exporter.getFinishedSpans()).toHaveLength(1);
  });
});
