/**
 * What `pnpm db:import-menus` prints when it fails for a reason other than an
 * invalid file (those are described, line by line, by InvalidMenusFileError).
 * Never a piece of the file: the message of a JSON error quotes it.
 */
import { formatFailure } from "./failure";

/** "(line 3 column 5)" or "position 41", as Node words where a JSON error is. */
const LINE_AND_COLUMN = /\(line (\d+) column (\d+)\)/;
const POSITION = /\bposition (\d+)/;

/** The place of a JSON error, when the message of Node gives it. */
function placeOfJsonError(error: SyntaxError): string {
  const message = error.message;
  const lineAndColumn = LINE_AND_COLUMN.exec(message);
  if (lineAndColumn !== null) {
    return `line ${lineAndColumn[1]}, column ${lineAndColumn[2]}`;
  }
  const position = POSITION.exec(message);
  if (position !== null) return `position ${position[1]}`;
  return "position unknown";
}

/** The file cannot be read, or is not JSON. */
export function formatUnreadableFile(file: string, error: unknown): string {
  if (error instanceof SyntaxError) {
    return `Cannot read ${file} as JSON: SyntaxError, ${placeOfJsonError(error)}.`;
  }
  return formatFailure(`Cannot read ${file}.`, error);
}

/** Anything else that goes wrong: the connection, the database. */
export function formatImportFailure(error: unknown): string {
  return formatFailure("Importing the menus failed.", error);
}
