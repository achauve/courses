/**
 * Single guard of everything the server does on behalf of a member of the
 * household. Every route that reads or writes data goes through
 * `requireSession` first.
 *
 * Authentication is ticket #10. Until then nobody can be identified, so:
 *   - in production the guard refuses every request;
 *   - in development and in tests it answers with one fixed identity.
 * Ticket #10 replaces the body of `requireSession` and nothing else.
 */

export interface Session {
  /** Identifier of the account: author of the writes and of the conflicts. */
  userId: string;
  /** First name shown in a conflict mention. */
  displayName: string;
}

export class UnauthenticatedError extends Error {
  constructor() {
    super("No valid session");
    this.name = "UnauthenticatedError";
  }
}

/** The only identity that exists before ticket #10: never in production. */
export const DEV_SESSION: Session = {
  userId: "0d9f1c1e-7c1b-4f0e-9a3d-5b2f6c8e4a10",
  displayName: "Développement",
};

/** Environments where the development identity is accepted. */
const DEV_ENVIRONMENTS: readonly (string | undefined)[] = [
  "development",
  "test",
];

/**
 * Returns the session of the request, or throws `UnauthenticatedError`.
 * An allow-list, not a deny-list: an unknown or missing environment is
 * treated like production.
 */
export async function requireSession(request: Request): Promise<Session> {
  // The request carries nothing to check yet: #10 reads its session cookie.
  void request;
  if (DEV_ENVIRONMENTS.includes(process.env.NODE_ENV)) return DEV_SESSION;
  throw new UnauthenticatedError();
}
