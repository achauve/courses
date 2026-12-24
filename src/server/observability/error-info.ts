/**
 * What may be said of an error in a log or a trace: where it comes from, never
 * what it holds. The message of an error is not safe: a database error carries
 * the offending value in `message` and `detail` ("Key (email)=(...) already
 * exists"), and `hint` and `where` can repeat it. So the message is never read.
 */

export interface ErrorInfo {
  /** Name of the class of the error ("Error", "DatabaseError", "TypeError"). */
  error: string;
  /** Code of the error: the SQLSTATE of the database ("40001"), or "ECONNRESET". */
  code?: string;
  /** Names of objects of the schema, given by the database. */
  table?: string;
  column?: string;
  constraint?: string;
  /** Function of the database server that raised the error. */
  routine?: string;
  /** The stack of calls, files, lines and columns only: "src/server/sync/push.ts:812:9". */
  at?: string[];
}

const MAX_FRAMES = 8;
const MAX_STACK_LINES = 30;
const IDENTIFIER = /^[A-Za-z0-9_$.-]{1,64}$/;
const CODE = /^[A-Za-z0-9_]{1,40}$/;
/** A frame of a stack: "    at name (file:line:column)" or "    at file:line:column". */
const FRAME = /^\s+at (?:.*? )?\(?([^\s()]+):(\d+):(\d+)\)?$/;

function readText(source: object, key: string): string | undefined {
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/** The text of a name, when it has the shape of an identifier; else nothing. */
function identifier(value: string | undefined): string | undefined {
  return value !== undefined && IDENTIFIER.test(value) ? value : undefined;
}

/** The last four segments of a path: the file in its folders, not the machine. */
function shortFile(file: string): string {
  const clean = file.replace(/^file:\/\//, "").replace(/[?#].*$/, "");
  return clean.split(/[\\/]/).filter(Boolean).slice(-4).join("/");
}

/**
 * The lines of the stack that have the shape of a frame, without the lines
 * that come before them: the first lines of a stack are the message, which
 * may hold anything. The message is cut out by its text, and a line is kept
 * only if it has the shape of a frame.
 */
function frameMatches(error: Error, limit: number): RegExpExecArray[] {
  const stack = typeof error.stack === "string" ? error.stack : "";
  let body = stack;
  if (typeof error.message === "string" && error.message !== "") {
    const start = stack.indexOf(error.message);
    if (start !== -1) body = stack.slice(start + error.message.length);
  }
  const matches: RegExpExecArray[] = [];
  for (const line of body.split("\n")) {
    const match = FRAME.exec(line);
    if (match === null) continue;
    matches.push(match);
    if (matches.length === limit) break;
  }
  return matches;
}

/**
 * The frames of the stack, as lines of a stack, whole: the files with their
 * full paths. Sentry finds the map of the sources of a frame by the file it
 * names, so a path cut short would find none. Only a line of the shape of a
 * frame is returned, never the message.
 */
export function stackFrameLines(error: Error): string[] {
  return frameMatches(error, MAX_STACK_LINES).map((match) => match[0]);
}

function framesOf(error: Error): string[] {
  const frames: string[] = [];
  for (const match of frameMatches(error, MAX_FRAMES)) {
    const file = shortFile(match[1] ?? "");
    // The column too: a built file holds long lines, and the line alone then
    // places nothing.
    if (file !== "") frames.push(`${file}:${match[2]}:${match[3]}`);
  }
  return frames;
}

export function describeError(error: unknown): ErrorInfo {
  if (typeof error !== "object" || error === null) {
    return { error: typeof error };
  }
  const info: ErrorInfo = {
    error: identifier(readText(error, "name")) ?? "Error",
  };
  const code = readText(error, "code");
  if (code !== undefined && CODE.test(code)) info.code = code;
  const table = identifier(readText(error, "table"));
  if (table !== undefined) info.table = table;
  const column = identifier(readText(error, "column"));
  if (column !== undefined) info.column = column;
  const constraint = identifier(readText(error, "constraint"));
  if (constraint !== undefined) info.constraint = constraint;
  const routine = identifier(readText(error, "routine"));
  if (routine !== undefined) info.routine = routine;
  if (error instanceof Error) {
    const frames = framesOf(error);
    if (frames.length > 0) info.at = frames;
  }
  return info;
}
