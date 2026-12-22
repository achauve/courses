import type { Metadata } from "next";

import { WeekScreen } from "@/features/week/week-screen";

export const metadata: Metadata = { title: "Menus" };

export default function WeekPage() {
  return <WeekScreen />;
}
