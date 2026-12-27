// @vitest-environment node
/**
 * Audit of the reads of the dishes of the meals (ticket #275). A row of
 * `mealDishes` may be that of a dish merged into another: what it shows is
 * told by `merged-dishes.ts` alone. So the code names the table nowhere but
 * in the functions listed here, each with how it deals with a merged dish.
 * A new read fails this test until it goes through `shownMealDishes` or
 * `shownDishOf`, and is listed.
 *
 * Code that goes through every table without naming one (sync, conflicts,
 * snapshot) is out of reach of this test: it carries rows, and shows none.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..");

/** Says which dish a meal shows: goes through `merged-dishes.ts`. */
const SHOWN = "shown" as const;
/** Handles rows by their identifier, or as they are stored; shows none. */
const STORED = "stored" as const;

type Way = typeof SHOWN | typeof STORED;

const PLACES: Record<string, Record<string, Way>> = {
  "src/db/import-menus.ts": {
    "(file)": STORED,
    readExisting: STORED,
    plan: SHOWN,
    insert: STORED,
  },
  "src/features/conflicts/conflict-text.ts": {
    "(file)": STORED,
    mealDishes: SHOWN,
    dishOfMeal: SHOWN,
    upcomingMeals: SHOWN,
    valueOf: SHOWN,
    metaOf: SHOWN,
    dishOf: SHOWN,
    linkOf: STORED,
  },
  "src/lib/local-db/bulk.ts": {
    "(file)": STORED,
    upcomingMealsOf: SHOWN,
    removeDish: SHOWN,
    // The rows the action changed.
    undoBulk: STORED,
  },
  "src/lib/local-db/db.ts": { "(file)": STORED },
  "src/lib/local-db/meals.ts": {
    rowsShowing: SHOWN,
    removeDishFromMeal: SHOWN,
    contentOf: SHOWN,
    placeDish: STORED,
    // A dish moves as it is stored: the merge can still be undone.
    moveDish: STORED,
    undoMealMove: STORED,
  },
  "src/lib/local-db/queries.ts": { selectShoppingList: SHOWN },
  "src/lib/local-db/resolve.ts": { hasDerivedId: STORED, removeRow: SHOWN },
  // The meal an article was listed for.
  "src/lib/local-db/write.ts": { knownVersion: STORED },
  "src/lib/model/demo-data.ts": { buildDemoData: STORED },
  "src/lib/model/merged-dishes.ts": { shownMealDishes: SHOWN },
  "src/lib/model/schema.ts": { "(file)": STORED },
  // Given the dishes shown by `selectShoppingList`.
  "src/lib/model/shopping-list.ts": {
    "(file)": STORED,
    buildShoppingList: STORED,
  },
  "src/lib/model/tables.ts": { "(file)": STORED },
  // The server keeps the rows, and shows none.
  "src/server/sync/moves.ts": { journeyOf: STORED },
  "src/server/sync/push.ts": { buyAgain: STORED, checkedMove: STORED },
};

/** What a function that says which dish is shown calls. */
const GOES_THROUGH =
  /\b(shownMealDishes|shownDish|shownDishOf|dishOfMeal|upcomingMealsOf|rowsShowing)\b|\.mealDishes\(\)/;

function sourcesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((entry) => {
    const path = join(folder, entry);
    if (statSync(path).isDirectory()) {
      return entry === "test" ? [] : sourcesIn(path);
    }
    return /\.tsx?$/.test(entry) &&
      !/\.(test|pgtest)\.tsx?$/.test(entry) &&
      entry !== "testing.ts"
      ? [path]
      : [];
  });
}

/** The named function around a node, and its text; « (file) » outside of any. */
function functionAround(node: ts.Node): { name: string; text: string } {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (
      (ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at)) &&
      at.name !== undefined
    ) {
      return { name: at.name.getText(), text: at.getText() };
    }
    if (
      (ts.isVariableDeclaration(at) || ts.isPropertyAssignment(at)) &&
      at.initializer !== undefined &&
      ts.isArrowFunction(at.initializer)
    ) {
      return { name: at.name.getText(), text: at.getText() };
    }
  }
  return { name: "(file)", text: "" };
}

/**
 * The functions of a source that name the table, in SQL or in the code, and
 * whether each goes through `merged-dishes.ts`.
 */
function placesIn(source: string): Record<string, Way> {
  const file = ts.createSourceFile(
    "source.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const places: Record<string, Way> = {};
  const visit = (node: ts.Node): void => {
    const names =
      (ts.isIdentifier(node) && node.text === "mealDishes") ||
      (ts.isLiteralExpression(node) &&
        (node.text === "mealDishes" || node.text.includes("meal_dishes"))) ||
      ((ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) &&
        node.text.includes("meal_dishes"));
    if (names) {
      const { name, text } = functionAround(node);
      places[name] = GOES_THROUGH.test(text) ? SHOWN : STORED;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return places;
}

describe("the reads of the dishes of the meals", () => {
  it("are all known, and go through one function to say which dish is shown", () => {
    const found = Object.fromEntries(
      sourcesIn(join(ROOT, "src"))
        .map((path) => [
          relative(ROOT, path),
          placesIn(readFileSync(path, "utf8")),
        ])
        .filter(([, places]) => Object.keys(places).length > 0),
    );
    expect(found).toEqual(PLACES);
  });

  it("are found in the code and in SQL, not in the comments", () => {
    expect(
      placesIn(`
        // mealDishes in a comment
        const first = () => snapshot.mealDishes.length;
        function second() { return shownMealDishes({ mealDishes: rows }); }
        const third = async () => db.query(\`select 1 from meal_dishes\`);
        const fourth = { run: () => tx.get("mealDishes", id) };
      `),
    ).toEqual({ first: STORED, second: SHOWN, third: STORED, run: STORED });
  });
});
