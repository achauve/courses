import type { ReactNode } from "react";

import { Sidebar } from "./sidebar";
import { TabBar } from "./tab-bar";

/**
 * Static shell shared by every screen: sidebar from `lg` (1024 px) up, tab bar
 * at the bottom below. Only one of the two navigations is displayed at a time.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row lg:items-start">
      <Sidebar />
      <main className="mx-auto w-full max-w-160 min-w-0 flex-1 pt-[calc(1rem+env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(6rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-6xl lg:px-8 lg:pt-7 lg:pb-12">
        {children}
      </main>
      <TabBar />
    </div>
  );
}
