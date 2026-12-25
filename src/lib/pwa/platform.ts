import { DISPLAY_HEADER, DISPLAY_MODES } from "@/lib/auth/protocol";

export type InstallPlatform =
  /** Running from the home screen or as an installed app. */
  | "installed"
  /** iPhone or iPad: installation goes through the Share menu. */
  | "ios"
  /** Any other browser. */
  | "other";

const STANDALONE_QUERY = "(display-mode: standalone)";

function standaloneQuery(): MediaQueryList | undefined {
  return typeof window.matchMedia === "function"
    ? window.matchMedia(STANDALONE_QUERY)
    : undefined;
}

export function isStandalone(): boolean {
  // `navigator.standalone` is the older, Safari-only signal.
  const legacyStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return legacyStandalone || standaloneQuery()?.matches === true;
}

export function isIos(): boolean {
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) {
    return true;
  }
  // iPadOS presents itself as a Mac; only an iPad has a touch screen.
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

export function getInstallPlatform(): InstallPlatform {
  if (isStandalone()) {
    return "installed";
  }
  return isIos() ? "ios" : "other";
}

/** Tells our routes whether the application is installed on this device. */
export function displayHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  return {
    [DISPLAY_HEADER]: isStandalone()
      ? DISPLAY_MODES.installed
      : DISPLAY_MODES.browser,
  };
}

/** Calls `onChange` when the app starts or stops running as installed. */
export function subscribeToInstallPlatform(onChange: () => void): () => void {
  const query = standaloneQuery();
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}
