import type { Metadata } from "next";

import { ConflictsScreen } from "@/features/conflicts/conflicts-screen";

export const metadata: Metadata = { title: "Conflits à trier" };

export default function ConflictsPage() {
  return <ConflictsScreen />;
}
