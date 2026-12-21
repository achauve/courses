/**
 * The link of a dish to its recipe (ticket #92): an http or https address,
 * nothing else. Shared by the form, the screens that open the link, and the
 * validation of rows on the device and on the server.
 */

/** Longest address accepted, in characters. */
export const RECIPE_URL_MAX_LENGTH = 2048;

const SCHEMES = new Set(["http:", "https:"]);

/**
 * Written as `parseRecipeUrlInput` writes it: the scheme, `//`, then the
 * host. The check of migration 0008 says the same in Postgres.
 */
const WRITTEN = /^https?:\/\/[^/?#\\]/i;
/** Spaces and control characters, which `URL` would drop or encode. */
const UNWRITTEN = /[\s\p{Cc}]/u;

/**
 * True for an absolute http or https address with a host. Every other scheme
 * (`javascript:`, `data:`, `file:`…) is refused: the value ends up in an
 * `href`.
 */
export function isRecipeUrl(value: string): boolean {
  if (
    value.length > RECIPE_URL_MAX_LENGTH ||
    !WRITTEN.test(value) ||
    UNWRITTEN.test(value)
  ) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return SCHEMES.has(url.protocol) && url.hostname !== "";
}

export type RecipeUrlInput =
  | { ok: true; value: string | null }
  | { ok: false; error: "scheme" | "invalid" | "tooLong" };

/**
 * Starts with a scheme, as `https:` or `javascript:`; not a host and its
 * port, as `example.test:8080`. Whatever this says, only an http or https
 * address comes out of `parseRecipeUrlInput`.
 */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

/**
 * What the household typed in the field, as it is stored. Empty means no
 * link. An address without a scheme (`www.example.test/tajine`) is taken as
 * https; one with another scheme is refused. The host must have a dot, so
 * that a word typed by mistake is not taken for an address.
 */
export function parseRecipeUrlInput(text: string): RecipeUrlInput {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  const candidate = HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: "invalid" };
  }
  if (!SCHEMES.has(url.protocol)) return { ok: false, error: "scheme" };
  if (!url.hostname.includes(".") || url.hostname.endsWith(".")) {
    return { ok: false, error: "invalid" };
  }
  if (url.href.length > RECIPE_URL_MAX_LENGTH) {
    return { ok: false, error: "tooLong" };
  }
  return { ok: true, value: url.href };
}
