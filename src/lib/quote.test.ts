import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { NO_BREAK_SPACE, quoted } from "./quote";

describe("quoted (ticket #156)", () => {
  it("holds each guillemet to the text with a no-break space", () => {
    expect(NO_BREAK_SPACE).toBe("\u00a0");
    expect(quoted("Mijoté")).toBe("«\u00a0Mijoté\u00a0»");
  });

  it("leaves the spaces inside the text breakable", () => {
    expect(quoted("Gratin de pommes de terre")).toBe(
      "«\u00a0Gratin de pommes de terre\u00a0»",
    );
  });

  it("quotes an empty text, and a text with guillemets, as they are", () => {
    expect(quoted("")).toBe("«\u00a0\u00a0»");
    expect(quoted("Le « vrai » gratin")).toBe(
      "«\u00a0Le « vrai » gratin\u00a0»",
    );
  });
});

const SRC = join(process.cwd(), "src");
const isTest = (path: string) => /\.(test|pgtest)\.tsx?$/.test(path);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !isTest(path) ? [path] : [];
  });
}

/** The texts of a file: strings, templates and JSX text, comments left out. */
function texts(
  path: string,
  content: string,
): { line: number; text: string }[] {
  const source = ts.createSourceFile(
    path,
    content,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      // Escapes read as the characters they stand for.
      found.push({ line: line + 1, text: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

// An ordinary space or a line break: a line break in JSX text shows as a
// space.
const BREAKABLE = /«[ \t\r\n]|[ \t\r\n]»/;

/** The lines of a file whose texts part a guillemet from its text. */
const offendingLines = (path: string, content: string) => [
  ...new Set(
    texts(path, content)
      .filter(({ text }) => BREAKABLE.test(text))
      .map(({ line }) => line),
  ),
];

describe("the guillemets of the interface (ticket #156)", () => {
  it("are never parted from their text by a space a line may break at", () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(100);
    const offending = files.flatMap((path) =>
      offendingLines(path, readFileSync(path, "utf8")).map(
        (line) => `${relative(SRC, path)}:${line}`,
      ),
    );
    expect(offending).toEqual([]);
  });

  it("finds them in strings, templates and JSX text, not in comments", () => {
    const sample = [
      "// « A comment » may keep its spaces.",
      'const a = "Supprimer « Gratin » ?";',
      "const b = `${count} en « ${course} ».`;",
      "const c = `Lâchez : « ${label}`;",
      "const d = <p>dans « Sans magasin ».</p>;",
      "const e = <p>dans «",
      "  Sans magasin\u00a0».</p>;",
      "/* « Another comment » */",
      'const f = "Supprimer «\\u00a0Gratin\\u00a0» ?";',
      "const g = `${count} en «\\u00a0${course}\\u00a0».`;",
      'const h = <p>dans {quoted("Sans magasin")}.</p>;',
    ].join("\n");
    expect(offendingLines("sample.tsx", sample)).toEqual([2, 3, 4, 5, 6]);
  });
});
