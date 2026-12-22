/**
 * French guillemets around a text the interface quotes (ticket #156).
 */

/** U+00A0, the no-break space. Written escaped: the character is invisible. */
export const NO_BREAK_SPACE = "\u00a0";

/**
 * « text », each guillemet held to the text by a no-break space: a line may
 * break between the words of the text, never between a guillemet and the
 * word it surrounds. The text is quoted as is.
 */
export function quoted(text: string): string {
  return `«${NO_BREAK_SPACE}${text}${NO_BREAK_SPACE}»`;
}
