import {
  CalendarDays,
  CookingPot,
  History,
  ShoppingBasket,
  type LucideIcon,
} from "lucide-react";

export type NavigationItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export const NAVIGATION_LABEL = "Navigation principale";

/** The Courses screen: its entry carries the number of articles to buy. */
export const SHOPPING_PATH = "/courses";

/** Reached from the account, whose entry it marks in the sidebar. */
export const DEVICES_PATH = "/appareils";

export const navigationItems: readonly NavigationItem[] = [
  { href: "/", label: "Menus", icon: CalendarDays },
  { href: "/plats", label: "Plats", icon: CookingPot },
  { href: SHOPPING_PATH, label: "Courses", icon: ShoppingBasket },
  { href: "/historique", label: "Historique", icon: History },
];

/** Whether `pathname` is the screen behind `href` or one of its sub-pages. */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
