/**
 * The sign-in routes, as the browser calls them. Each call says what
 * happened in terms the screen can show; none throws.
 */
import { displayHeader } from "@/lib/pwa/platform";

import {
  AUTH_ERRORS,
  AUTH_PATHS,
  authErrorSchema,
  signInRequestedSchema,
  signedInSchema,
  type SignInRequested,
  type SignedIn,
  type VerifyRequest,
} from "./protocol";

export type RequestResult =
  | ({ ok: true } & SignInRequested)
  | { ok: false; reason: "invalidEmail" | "unavailable" }
  | { ok: false; reason: "tooManyRequests"; retryAfter: number };

export type VerifyResult =
  | ({ ok: true } & SignedIn)
  | { ok: false; reason: "invalidCode"; attemptsLeft: number }
  | { ok: false; reason: "expired" | "otherAccount" | "unavailable" };

async function post(
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<{ status: number; json: unknown } | null> {
  try {
    const response = await fetchImpl(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...displayHeader() },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    return { status: response.status, json: await response.json() };
  } catch {
    // Offline, or an answer that is not JSON.
    return null;
  }
}

const errorOf = (json: unknown) => authErrorSchema.safeParse(json).data;

export async function requestSignIn(
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RequestResult> {
  const response = await post(AUTH_PATHS.request, { email }, fetchImpl);
  if (response === null) return { ok: false, reason: "unavailable" };
  if (response.status === 200) {
    const parsed = signInRequestedSchema.safeParse(response.json);
    return parsed.success
      ? { ok: true, ...parsed.data }
      : { ok: false, reason: "unavailable" };
  }
  const error = errorOf(response.json);
  switch (error?.error) {
    case AUTH_ERRORS.invalidEmail:
      return { ok: false, reason: "invalidEmail" };
    case AUTH_ERRORS.tooManyRequests:
      return {
        ok: false,
        reason: "tooManyRequests",
        retryAfter: error.retryAfter ?? 60,
      };
    default:
      return { ok: false, reason: "unavailable" };
  }
}

export async function verifySignIn(
  request: VerifyRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<VerifyResult> {
  const response = await post(AUTH_PATHS.verify, request, fetchImpl);
  if (response === null) return { ok: false, reason: "unavailable" };
  if (response.status === 200) {
    const parsed = signedInSchema.safeParse(response.json);
    return parsed.success
      ? { ok: true, ...parsed.data }
      : { ok: false, reason: "unavailable" };
  }
  const error = errorOf(response.json);
  switch (error?.error) {
    case AUTH_ERRORS.invalidCode:
      return {
        ok: false,
        reason: "invalidCode",
        attemptsLeft: error.attemptsLeft ?? 0,
      };
    // A server of the previous version: a member taken out since the email.
    case AUTH_ERRORS.expired:
    case AUTH_ERRORS.notAllowed:
      return { ok: false, reason: "expired" };
    case AUTH_ERRORS.otherAccount:
      return { ok: false, reason: "otherAccount" };
    default:
      return { ok: false, reason: "unavailable" };
  }
}

/** Ends the session on the server. False when the server cannot be reached. */
export async function signOut(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const response = await post(AUTH_PATHS.signOut, {}, fetchImpl);
  return response?.status === 200;
}
