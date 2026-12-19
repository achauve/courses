import type { Metadata } from "next";

import { DishesScreen } from "@/features/dishes/dishes-screen";

export const metadata: Metadata = { title: "Plats" };

export default function DishesPage() {
  return <DishesScreen />;
}
