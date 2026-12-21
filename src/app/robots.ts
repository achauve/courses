import type { MetadataRoute } from "next";

/**
 * A private application: crawlers are asked to stay away from every page.
 * The `X-Robots-Tag` header of next.config.ts covers the pages a crawler
 * would reach anyway.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", disallow: "/" },
  };
}
