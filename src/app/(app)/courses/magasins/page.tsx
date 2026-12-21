import type { Metadata } from "next";

import { StoresScreen } from "@/features/stores/stores-screen";

export const metadata: Metadata = { title: "Magasins" };

export default function StoresPage() {
  return <StoresScreen />;
}
