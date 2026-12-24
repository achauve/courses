/**
 * A span around one step of a call (ticket #200): the check of the session,
 * the opening of a connection, the work itself, the sending of an email. It
 * explains where the time of a call went, or where a call failed.
 *
 * The step runs exactly as it would without the span: same arguments, same
 * order, same result, same error, thrown as it was. If the tracing fails, the
 * step runs all the same, once. A span carries numbers and technical names,
 * never a message of an error (it may hold a value).
 */
import {
  SpanStatusCode,
  context,
  trace,
  type Span,
  type Attributes,
} from "@opentelemetry/api";

export type StepAttributes = Record<string, string | number | boolean>;

export interface StepOptions<T> {
  /** Numbers and technical names to put on the span, from the result. */
  describe?: (result: T) => StepAttributes;
  /** An error that is an answer, not a failure (a refused session). */
  isExpected?: (error: unknown) => boolean;
}

const NAME = /^[\w$.-]{1,64}$/;

function open(name: string): Span | undefined {
  try {
    return trace.getTracer("courses").startSpan(name);
  } catch {
    return undefined;
  }
}

function close(span: Span, error: unknown, options: StepOptions<never>) {
  try {
    const named = error as { name?: unknown } | null;
    if (typeof named?.name === "string" && NAME.test(named.name)) {
      span.setAttribute("error.type", named.name);
    }
    if (options.isExpected?.(error) !== true) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    span.end();
  } catch {
    // A span that cannot be closed is not worth a failed step.
  }
}

export async function traceStep<T>(
  name: string,
  step: () => Promise<T>,
  options: StepOptions<T> = {},
): Promise<T> {
  const span = open(name);
  if (span === undefined) return step();
  let result: T;
  try {
    result = await context.with(trace.setSpan(context.active(), span), step);
  } catch (error) {
    close(span, error, options as StepOptions<never>);
    throw error;
  }
  try {
    const attributes = options.describe?.(result);
    if (attributes !== undefined) span.setAttributes(attributes as Attributes);
  } catch {
    // The numbers of a span are not worth a failed step.
  }
  try {
    span.end();
  } catch {
    // A span that cannot be closed is not worth a failed step.
  }
  return result;
}
