import { cn } from "cn";
import { ExternalLink } from "lucide-react";

import { isRecipeUrl } from "@/lib/model/recipe-url";

type RecipeLinkProps = {
  /** The link of the dish; nothing is shown without one. */
  url: string | null;
  children: string;
  className?: string;
};

/**
 * Opens the recipe of a dish in a new tab; out of the installed application
 * on an iPhone. Only an http or https address ever reaches the `href`, even
 * if one of another scheme were stored. Nothing is fetched from the address.
 */
export function RecipeLink({ url, children, className }: RecipeLinkProps) {
  if (url === null || !isRecipeUrl(url)) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      // The name says where it opens; it starts with the visible text.
      aria-label={`${children}, dans un nouvel onglet`}
      className={cn("inline-flex items-center gap-2", className)}
    >
      <ExternalLink aria-hidden="true" className="size-4" />
      {children}
    </a>
  );
}
