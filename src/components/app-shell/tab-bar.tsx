"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ToBuyBadge, ToBuySpoken } from "@/features/shopping/to-buy-badge";

import {
  isActivePath,
  NAVIGATION_LABEL,
  navigationItems,
  SHOPPING_PATH,
} from "./navigation";

/** Main navigation on mobile: four tabs fixed at the bottom of the screen. */
export function TabBar() {
  const pathname = usePathname();

  return (
    <nav
      aria-label={NAVIGATION_LABEL}
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-border bg-card pt-1 pr-[max(0.5rem,env(safe-area-inset-right))] pb-[calc(0.25rem+env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] lg:hidden"
    >
      {navigationItems.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={isActivePath(pathname, href) ? "page" : undefined}
          className="group flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-medium text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
        >
          <span className="relative grid h-7.5 w-14 place-items-center rounded-full transition-colors duration-200 ease-standard group-hover:bg-muted group-aria-[current=page]:bg-accent group-aria-[current=page]:text-primary">
            <Icon aria-hidden="true" className="size-5" />
            {href === SHOPPING_PATH ? (
              <ToBuyBadge
                spoken={false}
                className="absolute -top-1 left-8 shadow-[0_0_0_2px_var(--color-card)]"
              />
            ) : null}
          </span>
          {label}
          {href === SHOPPING_PATH ? <ToBuySpoken /> : null}
        </Link>
      ))}
    </nav>
  );
}
