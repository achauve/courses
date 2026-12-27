/**
 * What a signed-in device is called: on the screen « Appareils connectés » and
 * in the email of a new sign-in, in the same words so that a person finds in
 * one what the other says.
 */
import type { Device, DeviceBrowser, DeviceSystem } from "./protocol";

export const UNKNOWN_DEVICE = "Appareil inconnu";

const BROWSERS: Record<Exclude<DeviceBrowser, "unknown">, string> = {
  safari: "Safari",
  chrome: "Chrome",
  firefox: "Firefox",
  edge: "Edge",
  opera: "Opera",
  samsung: "Samsung Internet",
};

const SYSTEMS: Record<Exclude<DeviceSystem, "unknown">, string> = {
  iphone: "iPhone",
  ipad: "iPad",
  mac: "Mac",
  windows: "Windows",
  android: "Android",
  linux: "Linux",
};

/**
 * « Safari sur iPhone », « Application sur iPhone » once installed: on an
 * iPhone, both have their own session. « Appareil inconnu » when either half
 * is not recognised.
 */
export function deviceName({
  browser,
  system,
  isInstalled,
}: Pick<Device, "browser" | "system" | "isInstalled">): string {
  if (system === "unknown") return UNKNOWN_DEVICE;
  if (isInstalled) return `Application sur ${SYSTEMS[system]}`;
  if (browser === "unknown") return UNKNOWN_DEVICE;
  return `${BROWSERS[browser]} sur ${SYSTEMS[system]}`;
}
