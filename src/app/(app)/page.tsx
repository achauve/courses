import type { Metadata } from "next";

import { WeekScreen } from "@/features/week/week-screen";

export const metadata: Metadata = { title: "Cette semaine" };

export default function WeekPage() {
  return <WeekScreen />;
}
