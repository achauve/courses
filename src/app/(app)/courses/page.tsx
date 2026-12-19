import type { Metadata } from "next";

import { ShoppingScreen } from "@/features/shopping/shopping-screen";

export const metadata: Metadata = { title: "Liste de courses" };

export default function ShoppingPage() {
  return <ShoppingScreen />;
}
