import { afterEach, expect, test } from "vitest";

import {
  IPHONE_USER_AGENT,
  MAC_SAFARI_USER_AGENT,
  restoreBrowser,
  stubBrowser,
} from "@/test/browser";

import { displayHeader, getInstallPlatform } from "./platform";

afterEach(restoreBrowser);

test("an iPhone in Safari installs through the Share menu", () => {
  stubBrowser({ userAgent: IPHONE_USER_AGENT, platform: "iPhone" });

  expect(getInstallPlatform()).toBe("ios");
});

test("an iPad presenting itself as a Mac is recognized by its touch screen", () => {
  stubBrowser({
    userAgent: MAC_SAFARI_USER_AGENT,
    platform: "MacIntel",
    maxTouchPoints: 5,
  });

  expect(getInstallPlatform()).toBe("ios");
});

test("a Mac is not an iOS device", () => {
  stubBrowser({ userAgent: MAC_SAFARI_USER_AGENT, platform: "MacIntel" });

  expect(getInstallPlatform()).toBe("other");
});

test("an app opened from the home screen is installed", () => {
  stubBrowser({
    userAgent: IPHONE_USER_AGENT,
    platform: "iPhone",
    standalone: true,
  });

  expect(getInstallPlatform()).toBe("installed");
});

test("Safari's own standalone flag also means installed", () => {
  stubBrowser({
    userAgent: IPHONE_USER_AGENT,
    platform: "iPhone",
    legacyStandalone: true,
  });

  expect(getInstallPlatform()).toBe("installed");
});

test("works without matchMedia", () => {
  expect(getInstallPlatform()).toBe("other");
});

test("tells our routes whether the application is installed", () => {
  stubBrowser({ userAgent: IPHONE_USER_AGENT, platform: "iPhone" });
  expect(displayHeader()).toEqual({ "X-Courses-Display": "browser" });

  stubBrowser({
    userAgent: IPHONE_USER_AGENT,
    platform: "iPhone",
    standalone: true,
  });
  expect(displayHeader()).toEqual({ "X-Courses-Display": "installed" });
});
