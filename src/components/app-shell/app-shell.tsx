import type { ReactNode } from "react";

import { PwaProvider } from "@/components/pwa/pwa-provider";
import { SyncStarter } from "@/lib/sync/hooks";

import { Sidebar } from "./sidebar";
import { SignInGate } from "./sign-in-gate";
import { TabBar } from "./tab-bar";

/**
 * Static shell shared by every screen: sidebar from `lg` (1024 px) up, tab bar
 * at the bottom below. Only one of the two navigations is displayed at a time.
 *
 * It also starts what makes the app installable and usable offline: the
 * service worker (production builds only, so that development never runs on
 * cached files) and the persistent storage request. And it starts the sync
 * engine, which runs for as long as the application is open. Nothing of the
 * shell shows, and the engine does not start, until the device is open (see
 * `SignInGate`).
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <PwaProvider serviceWorker={process.env.NODE_ENV === "production"}>
      <SignInGate>
        <SyncStarter />
        <div className="flex min-h-dvh flex-col lg:flex-row lg:items-start">
          <Sidebar />
          <main className="mx-auto w-full max-w-160 min-w-0 flex-1 pt-[calc(1rem+env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(6rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] lg:max-w-6xl lg:px-8 lg:pt-7 lg:pb-12 lg:has-data-wide:max-w-none lg:has-data-wide:px-6 xl:has-data-wide:px-8">
            {children}
          </main>
          <TabBar />
        </div>
      </SignInGate>
    </PwaProvider>
  );
}
