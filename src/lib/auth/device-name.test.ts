import { describe, expect, it } from "vitest";

import { deviceName } from "./device-name";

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
