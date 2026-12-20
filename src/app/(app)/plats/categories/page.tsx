import type { Metadata } from "next";

import { CategoriesScreen } from "@/features/categories/categories-screen";

export const metadata: Metadata = { title: "Catégories" };

export default function CategoriesPage() {
  return <CategoriesScreen />;
}
