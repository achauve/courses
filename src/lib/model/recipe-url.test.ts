import { describe, expect, it } from "vitest";

import {
  isRecipeUrl,
  parseRecipeUrlInput,
  RECIPE_URL_MAX_LENGTH,
} from "./recipe-url";

describe("isRecipeUrl", () => {
  it.each([
    "https://recettes.example.test/tajine",
    "http://www.example.test/recette?id=4#etapes",
    "https://example.test",
  ])("accepts %s", (url) => {
    expect(isRecipeUrl(url)).toBe(true);
  });

  it.each([
    ["a script", "javascript:alert(1)"],
    ["a script, in capitals", "JavaScript:alert(1)"],
    ["data", "data:text/html,x"],
    ["a file", "file:///etc/passwd"],
    ["a blob", "blob:https://example.test/1"],
    ["another scheme", "ftp://example.test/recette"],
    ["a mail address", "mailto:alice@example.test"],
    ["no scheme", "www.example.test/recette"],
    ["a relative path", "/plats"],
    ["no host", "https://"],
    ["spaces around", " https://example.test "],
    ["no slashes", "https:example.test"],
    ["one slash", "https:/example.test"],
    ["backslashes", "http:\\\\example.test"],
    ["a line break inside", "https://exa\nmple.test"],
    ["a tab inside", "https://example.test/\tx"],
    ["a space inside", "https://example.test/a b"],
    ["no text", ""],
  ])("refuses %s", (_case, url) => {
    expect(isRecipeUrl(url)).toBe(false);
  });

  it("refuses an address longer than the limit", () => {
    const base = "https://example.test/";
    expect(
      isRecipeUrl(base + "a".repeat(RECIPE_URL_MAX_LENGTH - base.length)),
    ).toBe(true);
    expect(
      isRecipeUrl(base + "a".repeat(RECIPE_URL_MAX_LENGTH - base.length + 1)),
    ).toBe(false);
  });
});

describe("parseRecipeUrlInput", () => {
  it("reads an empty field as no link", () => {
    expect(parseRecipeUrlInput("   ")).toEqual({ ok: true, value: null });
  });

  it("keeps an http or https address, trimmed and written as browsers write it", () => {
    expect(
      parseRecipeUrlInput("  https://Recettes.Example.test/tajine "),
    ).toEqual({ ok: true, value: "https://recettes.example.test/tajine" });
    expect(parseRecipeUrlInput("HTTP://example.test")).toEqual({
      ok: true,
      value: "http://example.test/",
    });
  });

  it("completes an address without scheme with https", () => {
    expect(parseRecipeUrlInput("www.example.test/recette")).toEqual({
      ok: true,
      value: "https://www.example.test/recette",
    });
    expect(parseRecipeUrlInput("recettes.example.test")).toEqual({
      ok: true,
      value: "https://recettes.example.test/",
    });
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://example.test/recette",
    "mailto:alice@example.test",
  ])("refuses the scheme of %s", (text) => {
    expect(parseRecipeUrlInput(text)).toEqual({ ok: false, error: "scheme" });
  });

  it.each([
    "gratin",
    "https://localhost/recette",
    "https://example.",
    "http://",
  ])("refuses %s, which is not the address of a page", (text) => {
    expect(parseRecipeUrlInput(text)).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("refuses a script even written like a host and its port", () => {
    expect(parseRecipeUrlInput("javascript:1").ok).toBe(false);
    expect(parseRecipeUrlInput("javascript:1//example.test").ok).toBe(false);
  });

  it("refuses an address too long once written in full", () => {
    expect(
      parseRecipeUrlInput(`example.test/${"a".repeat(RECIPE_URL_MAX_LENGTH)}`),
    ).toEqual({ ok: false, error: "tooLong" });
  });

  it("gives only what isRecipeUrl accepts", () => {
    for (const text of [
      "www.example.test/a b",
      "https://example.test/é",
      "example.test:8080/recette",
    ]) {
      const parsed = parseRecipeUrlInput(text);
      expect(
        parsed.ok && parsed.value !== null && isRecipeUrl(parsed.value),
      ).toBe(true);
    }
  });
});
