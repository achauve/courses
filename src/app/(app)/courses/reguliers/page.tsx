import type { Metadata } from "next";

import { RegularItemsScreen } from "@/features/regular-items/regular-items-screen";

export const metadata: Metadata = { title: "Articles réguliers" };

export default function RegularItemsPage() {
  return <RegularItemsScreen />;
}
