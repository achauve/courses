/**
 * The Content-Security-Policy of the application (ticket #218, second part),
 * built when the application is built. It is sent as
 * `Content-Security-Policy-Report-Only` for now: the browser applies nothing
 * and reports what the policy would have refused. Passing it to
 * `Content-Security-Policy` is the next step, once a few days of use show no
 * report that is not explained. See `docs/deployment.md`, « En-têtes de
 * sécurité ».
 *
 * No nonce and no hash: the screens are static documents, served offline by
 * the service worker, and their inline scripts (the payload of the router, the
 * script of the theme) change with every page and every build. Scripts and
 * styles in the page itself are therefore allowed (`'unsafe-inline'`); what the
 * policy closes is everything that comes from, or goes to, another origin
 * than ours and Sentry's.
 *
 * The one origin outside ours is the one where the browser sends its errors,
 * traces and logs to Sentry, read from the project address (the DSN) that the
 * environment gives to the build. The address where the browser reports a
 * violation comes from the same DSN. Nothing of it is written in the
 * repository.
 */

/** Where the browser talks to Sentry, read from a project address. */
export interface SentryEndpoints {
  /** The origin of the ingestion host: `connect-src`. */
  origin: string;
  /** Where the browser sends a violation report (`report-uri`). */
  reportUri: string;
}

/** A key and a project number that cannot break out of a header value. */
const KEY = /^[A-Za-z0-9]+$/;
const PROJECT = /^[0-9]+$/;
/**
 * The environment and the release that a report names: letters, digits and
 * `. _ -`, which a commit hash and a name like `production` are made of.
 * Anything else is left out of the address.
 */
const LABEL = /^[A-Za-z0-9._-]{1,64}$/;

/** What tells a report which version of the application sent the policy. */
export interface ReportLabels {
  /** The name Sentry gives to the environment (`sentry_environment`). */
  environment?: string;
  /** The release, the commit of the build (`sentry_release`). */
  release?: string;
}

/**
 * The origin and the report address of a project address
 * (`https://<key>@<host>/<project>`), or `undefined` when it is not one: not
 * an `https` address, no key, no project number, or a key that is not made of
 * letters and digits. An address that cannot be read gives a policy without
 * Sentry and without a report address, never a broken header.
 */
export function sentryEndpoints(
  dsn: string | undefined,
  labels: ReportLabels = {},
): SentryEndpoints | undefined {
  if (!dsn) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(dsn);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  const key = parsed.username;
  const segments = parsed.pathname.split("/").filter(Boolean);
  const project = segments.pop();
  if (!KEY.test(key) || !project || !PROJECT.test(project)) return undefined;
  if (segments.some((segment) => !/^[A-Za-z0-9._~-]+$/.test(segment))) {
    return undefined;
  }
  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  // Each label goes through a strict expression before it enters the header;
  // one that is missing or refused leaves its parameter out.
  const query = [
    `sentry_key=${key}`,
    ...(labels.environment && LABEL.test(labels.environment)
      ? [`sentry_environment=${labels.environment}`]
      : []),
    ...(labels.release && LABEL.test(labels.release)
      ? [`sentry_release=${labels.release}`]
      : []),
  ].join("&");
  return {
    origin: parsed.origin,
    reportUri: `${parsed.origin}${prefix}/api/${project}/security/?${query}`,
  };
}

/**
 * The policy as a header value. Without a (readable) project address: no
 * Sentry origin in `connect-src` and no `report-uri`; a violation is still
 * shown in the console of the browser. With `labels`, the report address
 * carries the environment and the release of the build, so that a report says
 * which version sent it (a document kept by the service worker carries the
 * policy of the version that served it).
 *
 * Not in the policy, on purpose: `report-sample` (so that a report never
 * carries the beginning of a script or a style), `frame-ancestors` (ignored in
 * report-only mode; it is sent apart, and enforced, in next.config.ts) and
 * `upgrade-insecure-requests` (it does nothing in report-only mode).
 * `worker-src blob:` is what a replay of the screen by Sentry would need; the
 * application has no replay.
 */
export function contentSecurityPolicy(
  dsn: string | undefined,
  labels: ReportLabels = {},
): string {
  const sentry = sentryEndpoints(dsn, labels);
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${sentry ? ` ${sentry.origin}` : ""}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (sentry) directives.push(`report-uri ${sentry.reportUri}`);
  return directives.join("; ");
}
