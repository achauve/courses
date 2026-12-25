/**
 * What the server keeps of a signed-in device, so that its owner knows it
 * again: the browser and the system, each from a closed list, and whether the
 * application is installed. The text of the `User-Agent` is read here and goes
 * no further: neither the database nor a log ever holds it.
 */
import { DISPLAY_HEADER, DISPLAY_MODES } from "@/lib/auth/protocol";

export type DeviceBrowser =
  "safari" | "chrome" | "firefox" | "edge" | "opera" | "samsung" | "unknown";

export type DeviceSystem =
  "iphone" | "ipad" | "mac" | "windows" | "android" | "linux" | "unknown";

export interface DeviceDescription {
  browser: DeviceBrowser;
  system: DeviceSystem;
  /** Null when the device does not say (an older version of the page). */
  installed: boolean | null;
}

/** The first that matches: Chrome also says « Safari », Edge says both. */
const BROWSERS: [RegExp, DeviceBrowser][] = [
  [/\bEdg(?:e|A|iOS)?\//, "edge"],
  [/\b(?:OPR|OPT)\//, "opera"],
  [/\bSamsungBrowser\//, "samsung"],
  [/\b(?:Firefox|FxiOS)\//, "firefox"],
  [/(?:Chrome|\bCriOS)\//, "chrome"],
];

/** Android says « Linux » too. */
const SYSTEMS: [RegExp, DeviceSystem][] = [
  [/\biPhone\b/, "iphone"],
  [/\biPad\b/, "ipad"],
  [/\bAndroid\b/, "android"],
  [/\bWindows\b/, "windows"],
  [/\bMacintosh\b/, "mac"],
  [/\bLinux\b/, "linux"],
];

const APPLE: DeviceSystem[] = ["iphone", "ipad", "mac"];
/** What a browser says of itself is far shorter. */
const MAX_USER_AGENT_LENGTH = 512;

const firstMatch = <Code>(list: [RegExp, Code][], text: string) =>
  list.find(([pattern]) => pattern.test(text))?.[1];

export function describeDevice(request: Request): DeviceDescription {
  const text = (request.headers.get("user-agent") ?? "").slice(
    0,
    MAX_USER_AGENT_LENGTH,
  );
  const system = firstMatch(SYSTEMS, text) ?? "unknown";
  // Safari comes last, by its engine: the application installed on an iPhone
  // does not name Safari at all.
  const browser =
    firstMatch(BROWSERS, text) ??
    (APPLE.includes(system) && /\bAppleWebKit\//.test(text)
      ? "safari"
      : "unknown");
  const display = request.headers.get(DISPLAY_HEADER);
  return {
    browser,
    system,
    installed:
      display === DISPLAY_MODES.installed
        ? true
        : display === DISPLAY_MODES.browser
          ? false
          : null,
  };
}
