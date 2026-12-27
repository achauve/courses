/**
 * Texts of the screen « Appareils connectés » (design/mockups/appareils.html):
 * what a device is called, when it was used, and what disconnecting it does.
 */
import { UNKNOWN_DEVICE, deviceName } from "@/lib/auth/device-name";
import type { Device } from "@/lib/auth/protocol";
import { quoted } from "@/lib/quote";

/**
 * The device as the subject of a sentence that agrees in the masculine
 * (« est déconnecté », « il sera vidé »): « Application sur iPhone » alone
 * would not.
 */
export function deviceSubject(
  device: Pick<Device, "browser" | "system" | "isInstalled">,
): string {
  const name = deviceName(device);
  if (name === UNKNOWN_DEVICE) return "L'appareil inconnu";
  return device.isInstalled ? `L'appareil ${quoted(name)}` : name;
}

type Length = "short" | "long";

const MONTHS: Record<Length, Intl.DateTimeFormat> = {
  short: new Intl.DateTimeFormat("fr-FR", { month: "short" }),
  long: new Intl.DateTimeFormat("fr-FR", { month: "long" }),
};

/** « 3 août », « 1er nov. », in the time zone of the device. */
function dayText(date: Date, length: Length): string {
  const day = date.getDate();
  return `${day === 1 ? "1er" : day} ${MONTHS[length].format(date)}`;
}

/** « le 14 nov. » */
export function connectedText(
  { connectedAt }: Pick<Device, "connectedAt">,
  length: Length,
): string {
  return `connecté le ${dayText(new Date(connectedAt), length)}`;
}

/** « actif aujourd'hui à 8:12 », « actif hier à 21:40 », « actif le 16 nov. » */
export function activeText(
  { lastSeenAt }: Pick<Device, "lastSeenAt">,
  now: Date,
  length: Length,
): string {
  const at = new Date(lastSeenAt);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (at.toDateString() === now.toDateString()) {
    return `actif aujourd'hui à ${time}`;
  }
  if (at.toDateString() === yesterday.toDateString()) {
    return `actif hier à ${time}`;
  }
  return `actif le ${dayText(at, length)}`;
}

export const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);
