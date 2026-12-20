// Generates the application icons from the provisional brand mark of the
// design system: the Lucide "Soup" icon on the terracotta brand color.
//
//   node scripts/generate-icons.mjs
//
// Outputs are committed; run this again only when the brand mark changes.
// Rendering uses the Chromium that Playwright installs for the e2e tests.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// --primary and --primary-foreground of the light theme (src/app/globals.css).
const BACKGROUND = "#a64b25";
const FOREGROUND = "#fff9f2";

// Lucide "Soup" (ISC license), drawn on a 24 x 24 grid.
const SOUP_PATHS = [
  "M11.248 3c.273.1.808.53.747 1.36-.05.83-.938 1.2-.989 2.02-.06.78.333 1.24.727 1.62",
  "M16.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.725 1.62",
  "M19.5 12 22 6",
  "M4 12a1 1 0 0 0-.99 1.133A9 9 0 0 0 12 21a9 9 0 0 0 8.99-7.867A1 1 0 0 0 20 12z",
  "M6.252 3c.268.1.794.53.745 1.36-.06.83-.923 1.2-.993 2.02-.05.78.338 1.24.735 1.62",
  "M7 21h10",
];

/**
 * @param {object} options
 * @param {number} options.glyphRatio Share of the icon width taken by the glyph.
 * @param {number} options.cornerRatio Corner radius as a share of the width
 *   (0 for a full-bleed square, which the platform masks itself).
 */
function iconSvg({ glyphRatio, cornerRatio }) {
  const size = 512;
  const scale = (size * glyphRatio) / 24;
  const offset = (size - 24 * scale) / 2;
  const paths = SOUP_PATHS.map((d) => `<path d="${d}"/>`).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * cornerRatio}" fill="${BACKGROUND}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="${FOREGROUND}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
</svg>
`;
}

const rounded = iconSvg({ glyphRatio: 0.6, cornerRatio: 0.22 });
// Maskable icons keep the glyph inside the central safe zone (80 %).
const maskable = iconSvg({ glyphRatio: 0.5, cornerRatio: 0 });
// iOS rounds the corners itself and needs an opaque square.
const apple = iconSvg({ glyphRatio: 0.58, cornerRatio: 0 });

const pngTargets = [
  { file: "public/icons/icon-192.png", size: 192, svg: rounded },
  { file: "public/icons/icon-512.png", size: 512, svg: rounded },
  { file: "public/icons/icon-maskable-512.png", size: 512, svg: maskable },
  { file: "src/app/apple-icon.png", size: 180, svg: apple },
];

await mkdir(path.join(root, "public/icons"), { recursive: true });
await writeFile(path.join(root, "src/app/icon.svg"), rounded);

const browser = await chromium.launch();
try {
  for (const { file, size, svg } of pngTargets) {
    const page = await browser.newPage({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    await page.screenshot({
      path: path.join(root, file),
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    await page.close();
    console.log(`wrote ${file}`);
  }
} finally {
  await browser.close();
}
