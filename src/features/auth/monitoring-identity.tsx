"use client";

import { useEffect } from "react";

import { useAccount, useDeviceId, useDeviceLock } from "@/lib/local-db/hooks";
import {
  forgetIdentity,
  identifyMonitoring,
  monitoringEnabled,
  shortDeviceId,
} from "@/lib/monitoring/identity";

/**
 * Tells Sentry who is signed in on this device (ticket #204): the first name
 * of the account and a short identifier of the device, once a person is
 * signed in. It renders nothing, and nothing happens without a project
 * address in the environment. Signing out is `purgeDevice`'s to forget, in the
 * tab where it happens; another tab of the same device, which has its own
 * copy of Sentry, sees the sign-out here and forgets the person too. A
 * refused session (the device only locks) forgets nothing.
 */
export function MonitoringIdentity() {
  const account = useAccount();
  const deviceId = useDeviceId();
  const lock = useDeviceLock();
  const member = account?.signedIn === true ? account.displayName : undefined;

  useEffect(() => {
    if (monitoringEnabled() && lock === "signedOut") forgetIdentity();
  }, [lock]);

  useEffect(() => {
    if (!monitoringEnabled() || member === undefined) return;
    if (typeof deviceId !== "string") return;
    let current = true;
    shortDeviceId(deviceId).then(
      (device) => {
        if (current) identifyMonitoring({ member, device });
      },
      () => {
        // No identity is better than a failure.
      },
    );
    return () => {
      current = false;
    };
  }, [member, deviceId]);

  return null;
}
