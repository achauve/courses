"use client";

import { useSyncExternalStore } from "react";

import { toCivilDate, type CivilDate } from "@/lib/model/dates";

/** Milliseconds from `now` to the next midnight of the device. */
export function msUntilMidnight(now: Date): number {
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  return midnight.getTime() - now.getTime();
}

function subscribe(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wakeAtMidnight = () => {
    // A little after midnight, so that the new day has surely begun.
    timer = setTimeout(
      () => {
        onChange();
        wakeAtMidnight();
      },
      msUntilMidnight(new Date()) + 1000,
    );
  };
  wakeAtMidnight();

  // Timers sleep with a hidden page (an iPhone locked overnight): check the
  // date again when the app comes back.
  const onWake = () => {
    clearTimeout(timer);
    onChange();
    wakeAtMidnight();
  };
  document.addEventListener("visibilitychange", onWake);
  window.addEventListener("focus", onWake);
  window.addEventListener("pageshow", onWake);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onWake);
    window.removeEventListener("focus", onWake);
    window.removeEventListener("pageshow", onWake);
  };
}

const getToday = () => toCivilDate(new Date());

/**
 * The date of today on this device, kept up to date past midnight. `null`
 * while the page is rendered on the server: the screen is a static document,
 * the date is only known on the device.
 */
export function useToday(): CivilDate | null {
  return useSyncExternalStore(subscribe, getToday, () => null);
}
