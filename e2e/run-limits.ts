/**
 * What ends an end-to-end run on the CI before the job is cut by its limit
 * (ticket #242). A job cut by its limit (`timeout-minutes` in
 * .github/workflows/ci.yml) is killed where it stands: the reporters write no
 * file and the steps that follow never run, so a run that fails in bulk left
 * nothing to read. Playwright must end by itself, and write its report.
 */

/**
 * Tests that failed on every attempt (retries included) after which the run
 * stops. A test saved by a retry never counts. 10 is about 6 % of the suite
 * (180 tests when this was written): a change that breaks one screen fails the few tests that
 * visit it, in each of the two browsers, and a run with a handful of broken
 * tests goes to its end. A run where the whole application is broken reaches
 * 10 within a few minutes, instead of replaying hundreds of identical
 * failures.
 */
export const E2E_MAX_FAILURES = 10;

/**
 * The longest a run may last, in milliseconds. The longest green run when
 * this was set lasted 6.7 minutes (the tests, with the start of the server;
 * 180 tests): 11 minutes is about 1.6 times that, and leaves room before the 20
 * minutes of the job for the steps that come before the tests (up to about 8
 * minutes when no cache is warm) and for those that publish the report.
 *
 * To review as the suite grows, which it does with every ticket: a green run
 * that comes close to 8 minutes means raising this and the limit of the step
 * "E2E tests" in .github/workflows/ci.yml together (the step stays below what
 * the 20 minutes of the job allow after the steps before it). Otherwise a
 * green run will one day be cut, and nobody will know why.
 */
export const E2E_GLOBAL_TIMEOUT = 11 * 60_000;
