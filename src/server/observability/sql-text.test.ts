// @vitest-environment node
/**
 * Audit of the text of the queries of the server (ticket #200): the traces
 * show the text of each query, so no text may be built with a value that comes
 * from a request or from the database. The values go through the parameters
 * (`$1`, `$2`), and the only things written into a text are names taken from
 * the catalogue of tables (`src/lib/model/tables.ts`) or constants of the code.
 *
 * Constants such as `limit 1` or an interval are fine and are not looked at:
 * only what is interpolated in a text, or added to it, is.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..");
const FOLDERS = ["src/server", "src/db"];

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** What a text may hold in a `${…}`: a name from the catalogue, or a constant. */
const ALLOWED = new Set(
  [
    // Names of tables and columns, from the catalogue.
    "toSqlName(column)",
    "selectList(table)",
    'columns.map(toSqlName).join(", ")',
    // The placeholders of the parameters: `$1`, `$2`, … a position, no value.
    'columns.map((_, index) => `$${index + 1}`).join(", ")',
    'columns.map((column, index) => `${toSqlName(column)} = $${index + 2}`).join(", ")',
    "columns.length + 1",
    // Fragments of the code, defined in the same files.
    "ENTRY_COLUMNS",
    // One of two literals, "id" or "link_hash" (auth/store.ts).
    "column",
  ].map(normalise),
);

/** The name of a table of the catalogue: `TABLES.dishes.sqlName`. */
const CATALOGUE_NAME = /^TABLES(\.\w+|\[\w+\])\.sqlName$/;

const SQL =
  /\bselect\b[\s\S]*\bfrom\b|\binsert\s+into\b|\bupdate\s+\w+\s+set\b|\bdelete\s+from\b/i;

function sourcesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((entry) => {
    const path = join(folder, entry);
    if (statSync(path).isDirectory()) return sourcesIn(path);
    // The helpers of the tests (`testing.ts`) are not code of the server.
    return /\.tsx?$/.test(entry) &&
      !/\.(test|pgtest)\.tsx?$/.test(entry) &&
      entry !== "testing.ts"
      ? [path]
      : [];
  });
}

interface Finding {
  file: string;
  line: number;
  expression: string;
}

/** What the text interpolates, or is added to, in a source that holds SQL. */
function findings(
  name: string,
  text: string,
  allowed: Set<string> = ALLOWED,
): Finding[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const found: Finding[] = [];
  const lineOf = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart()).line + 1;

  const visit = (node: ts.Node) => {
    if (ts.isTemplateExpression(node)) {
      const fixed = [
        node.head.text,
        ...node.templateSpans.map((span) => span.literal.text),
      ].join("\0");
      if (SQL.test(fixed)) {
        for (const span of node.templateSpans) {
          const expression = normalise(span.expression.getText(source));
          if (!allowed.has(expression) && !CATALOGUE_NAME.test(expression)) {
            found.push({ file: name, line: lineOf(span), expression });
          }
        }
      }
    }
    // "select … " + value
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      for (const side of [node.left, node.right]) {
        if (
          (ts.isStringLiteral(side) ||
            ts.isNoSubstitutionTemplateLiteral(side)) &&
          SQL.test(side.text)
        ) {
          found.push({
            file: name,
            line: lineOf(node),
            expression: "a text added to a value",
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("the text of the queries", () => {
  const files = FOLDERS.flatMap((folder) => sourcesIn(join(ROOT, folder)));

  it("looks at the code that holds queries", () => {
    const names = files.map((file) => relative(ROOT, file));
    expect(names).toContain("src/server/sync/rows.ts");
    expect(names).toContain("src/server/auth/store.ts");
    expect(names).toContain("src/server/sync/journal.ts");
    expect(names).toContain("src/db/import-menus.ts");
  });

  it("is never built with a value: only names of the catalogue are written into it", () => {
    const all = files.flatMap((file) =>
      findings(relative(ROOT, file), readFileSync(file, "utf8")),
    );
    expect(all).toEqual([]);
  });

  it("notices a value written into a text, and a text added to a value", () => {
    expect(
      findings(
        "sample.ts",
        "const a = `select id from dishes where name = '${name}'`;\n" +
          "const b = 'select id from dishes where id = ' + id;",
      ),
    ).toEqual([
      { file: "sample.ts", line: 1, expression: "name" },
      { file: "sample.ts", line: 2, expression: "a text added to a value" },
    ]);
  });

  it("lets a constant and a name of the catalogue through", () => {
    expect(
      findings(
        "sample.ts",
        "const a = `select id from ${TABLES[table].sqlName} where id = $1 limit 1`;",
      ),
    ).toEqual([]);
  });
});
