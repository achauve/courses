import { describe, expect, it } from "vitest";

import {
  activeText,
  connectedText,
  deviceName,
  deviceSubject,
} from "./devices-text";

const iso = (...at: [number, number, number, number, number]) =>
  new Date(...at).toISOString();

describe("deviceName", () => {
  it.each([
    ["safari", "iphone", false, "Safari sur iPhone"],
    ["safari", "iphone", true, "Application sur iPhone"],
    ["chrome", "windows", false, "Chrome sur Windows"],
    ["samsung", "android", false, "Samsung Internet sur Android"],
    ["unknown", "ipad", true, "Application sur iPad"],
    ["unknown", "linux", false, "Appareil inconnu"],
    ["firefox", "unknown", false, "Appareil inconnu"],
    ["safari", "unknown", true, "Appareil inconnu"],
  ] as const)("%s, %s, installed: %s", (browser, system, isInstalled, name) => {
    expect(deviceName({ browser, system, isInstalled })).toBe(name);
  });
});

describe("deviceSubject", () => {
  it.each([
    [
      "safari",
      "iphone",
      true,
      "L'appareil «\u00a0Application sur iPhone\u00a0»",
    ],
    ["safari", "iphone", false, "Safari sur iPhone"],
    ["unknown", "unknown", true, "L'appareil inconnu"],
  ] as const)("%s, %s, installed: %s", (browser, system, isInstalled, text) => {
    expect(deviceSubject({ browser, system, isInstalled })).toBe(text);
  });
});

describe("the dates of a device", () => {
  const now = new Date(2026, 0, 1, 12, 0);

  it.each([
    [iso(2026, 0, 1, 8, 5), "actif aujourd'hui à 8:05"],
    [iso(2025, 11, 31, 21, 40), "actif hier à 21:40"],
    [iso(2025, 11, 30, 23, 59), "actif le 30 déc."],
    [iso(2025, 10, 1, 9, 0), "actif le 1er nov."],
  ])("active: %s", (lastSeenAt, text) => {
    expect(activeText({ lastSeenAt }, now, "short")).toBe(text);
  });

  it("writes the month in full in a sentence", () => {
    const at = iso(2025, 10, 14, 9, 0);
    expect(connectedText({ connectedAt: at }, "long")).toBe(
      "connecté le 14 novembre",
    );
    expect(activeText({ lastSeenAt: at }, now, "long")).toBe(
      "actif le 14 novembre",
    );
    expect(connectedText({ connectedAt: at }, "short")).toBe(
      "connecté le 14 nov.",
    );
  });
});
