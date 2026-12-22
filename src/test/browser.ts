import { vi } from "vitest";

export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

export const MAC_SAFARI_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

type BrowserStub = {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  /** Whether the app runs as installed (`display-mode: standalone`). */
  standalone?: boolean;
  /** Safari's own `navigator.standalone` flag. */
  legacyStandalone?: boolean;
};

/**
 * Makes jsdom look like a given browser. Undo with `vi.restoreAllMocks()` and
 * `vi.unstubAllGlobals()`.
 */
export function stubBrowser({
  userAgent = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36",
  platform = "Linux x86_64",
  maxTouchPoints = 0,
  standalone = false,
  legacyStandalone,
}: BrowserStub = {}) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  // jsdom has no `maxTouchPoints`.
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: maxTouchPoints,
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      media: query,
      matches: query === "(display-mode: standalone)" && standalone,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  if (legacyStandalone !== undefined) {
    Object.defineProperty(navigator, "standalone", {
      configurable: true,
      value: legacyStandalone,
    });
  }
}

export function restoreBrowser() {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "maxTouchPoints");
  Reflect.deleteProperty(navigator, "standalone");
}

/**
 * Makes jsdom as wide as `width` for the media queries in `min-width` of the
 * screens (`useIsDesktop`). jsdom alone is 1024 px wide: a computer screen.
 * The function returned resizes the window, as a drag of its edge or a
 * rotation would, and tells the queries listened to. Undo with
 * `vi.unstubAllGlobals()`.
 */
export function stubScreenWidth(width: number): (next: number) => void {
  let current = width;
  const listeners = new Set<() => void>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => {
      const min = /^\(min-width: (\d+)px\)$/.exec(query);
      return {
        media: query,
        matches: min !== null && current >= Number(min[1]),
        addEventListener: (_type: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) =>
          listeners.delete(listener),
      };
    }),
  );
  return (next) => {
    current = next;
    for (const listener of [...listeners]) listener();
  };
}
