/**
 * The console of the page, as logs in Sentry (ticket #204, extension). The
 * integration of the SDK for it (`consoleLoggingIntegration`) writes every
 * argument into the message, objects and errors included (as JSON, with the
 * properties of an error): what the household wrote could leave in it. This
 * one says an argument by its kind instead (`consoleLogMessage`), so that
 * only the sentence the code wrote, cleaned like the message of an error,
 * leaves. Sentry never gets in the way: whatever fails here is swallowed.
 */
import * as Sentry from "@sentry/nextjs";

import { consoleLogMessage } from "./scrub-telemetry";

const LEVELS = {
  log: "info",
  info: "info",
  warn: "warn",
  error: "error",
} as const;

type Method = keyof typeof LEVELS;

let installed = false;
let reporting = false;

function report(method: Method, args: unknown[]): void {
  if (reporting) return;
  reporting = true;
  try {
    Sentry.logger[LEVELS[method]](consoleLogMessage(args));
  } catch {
    // A log lost is not worth a failure of the page.
  } finally {
    reporting = false;
  }
}

/**
 * Wraps the four methods of the console once: the call goes to the console
 * as it did, then is reported. The name is the one of the SDK's integration,
 * which it replaces.
 */
export function consoleLogsIntegration(): {
  name: string;
  setupOnce: () => void;
} {
  return {
    name: "ConsoleLogs",
    setupOnce() {
      if (installed) return;
      installed = true;
      for (const method of Object.keys(LEVELS) as Method[]) {
        const original = console[method];
        if (typeof original !== "function") continue;
        console[method] = function (this: unknown, ...args: unknown[]) {
          try {
            original.apply(console, args);
          } finally {
            report(method, args);
          }
        };
      }
    },
  };
}
