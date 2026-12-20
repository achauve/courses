import { describe, expect, it } from "vitest";

import { pickCategoryColor } from "./categories";
import { INITIAL_CATEGORIES } from "./initial-data";

describe("pickCategoryColor", () => {
  it("takes the first hue of the palette when none is used", () => {
    expect(pickCategoryColor([])).toBe("sage");
  });

  it("takes a hue the initial categories leave free", () => {
    const initial = INITIAL_CATEGORIES.map((category) => category.color);
    expect(pickCategoryColor(initial)).toBe("sage");
    expect(pickCategoryColor([...initial, "sage"])).toBe("plum");
  });

  it("then the least used one, the first of the palette among equals", () => {
    expect(
      pickCategoryColor([
        "sage",
        "sand",
        "clay",
        "sky",
        "plum",
        "honey",
        "sage",
      ]),
    ).toBe("sand");
  });
});
