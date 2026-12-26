import type { Metadata } from "next";

import { DevicesScreen } from "@/features/devices/devices-screen";

export const metadata: Metadata = { title: "Appareils connectés" };

export default function DevicesPage() {
  return <DevicesScreen />;
}
