// @vitest-environment node
import { describe, expect, it } from "vitest";

import { describeDevice } from "./device";

const read = (userAgent?: string, display?: string) =>
  describeDevice(
    new Request("https://courses.example/", {
      headers: {
        ...(userAgent === undefined ? {} : { "user-agent": userAgent }),
        ...(display === undefined ? {} : { "x-courses-display": display }),
      },
    }),
  );

const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0";

describe("describeDevice", () => {
  it.each([
    [
      "Safari on an iPhone",
      `${IPHONE} ${WEBKIT} Version/26.1 Mobile/15E148 Safari/604.1`,
      ["safari", "iphone"],
    ],
    [
      "the application on an iPhone, which does not name Safari",
      `${IPHONE} ${WEBKIT} Mobile/15E148`,
      ["safari", "iphone"],
    ],
    [
      "Chrome on an iPhone",
      `${IPHONE} ${WEBKIT} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`,
      ["chrome", "iphone"],
    ],
    [
      "Safari on an iPad that says so",
      `Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) ${WEBKIT} Version/26.1 Mobile/15E148 Safari/604.1`,
      ["safari", "ipad"],
    ],
    [
      "Safari on a Mac",
      `${MAC} ${WEBKIT} Version/26.1 Safari/605.1.15`,
      ["safari", "mac"],
    ],
    ["Chrome on a Mac", `${MAC} ${CHROME} Safari/537.36`, ["chrome", "mac"]],
    [
      "Firefox on a Mac",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0",
      ["firefox", "mac"],
    ],
    [
      "Edge on Windows",
      `${WINDOWS} ${CHROME} Safari/537.36 Edg/143.0.0.0`,
      ["edge", "windows"],
    ],
    [
      "Opera on Windows",
      `${WINDOWS} ${CHROME} Safari/537.36 OPR/124.0.0.0`,
      ["opera", "windows"],
    ],
    [
      "Chrome on Android",
      `Mozilla/5.0 (Linux; Android 10; K) ${CHROME} Mobile Safari/537.36`,
      ["chrome", "android"],
    ],
    [
      "Samsung Internet",
      `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`,
      ["samsung", "android"],
    ],
    [
      "Firefox on Linux",
      "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
      ["firefox", "linux"],
    ],
  ])("knows %s", (_name, userAgent, [browser, system]) => {
    expect(read(userAgent)).toEqual({ browser, system, installed: null });
  });

  it.each([
    undefined,
    "",
    "curl/8.7.1",
    "camille@example.test",
    "x".repeat(300_000),
  ])("says unknown for anything else, and repeats none of it", (userAgent) => {
    expect(read(userAgent)).toEqual({
      browser: "unknown",
      system: "unknown",
      installed: null,
    });
  });

  it.each([
    ["installed", true],
    ["browser", false],
    ["true", null],
    ["", null],
    [undefined, null],
  ])("reads « %s » as installed: %s", (display, installed) => {
    expect(read(undefined, display).installed).toBe(installed);
  });
});
