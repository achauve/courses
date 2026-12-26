import type { Metadata, Viewport } from "next";
import { Fraunces } from "next/font/google";

import { SharedReadsKeeper } from "@/components/app-shell/shared-reads-keeper";
import { MonitoringIdentity } from "@/features/auth/monitoring-identity";
import {
  APP_DESCRIPTION,
  APP_NAME,
  APP_SHORT_NAME,
  THEME_COLORS,
} from "@/lib/app";

import "./globals.css";

// Display typeface of the design system. The body text uses the system font.
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description: APP_DESCRIPTION,
  applicationName: APP_NAME,
  // iOS: open from the home screen without the Safari interface.
  appleWebApp: {
    capable: true,
    title: APP_SHORT_NAME,
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  // Lets the layout extend under the iPhone notch and home indicator; the
  // shell pads itself with env(safe-area-inset-*).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

// The theme follows the system preference. This runs before the first paint,
// so a dark system never flashes the light theme, and keeps following the
// system if it changes while the app is open.
const themeScript = `(function(){try{var m=window.matchMedia("(prefers-color-scheme: dark)"),c=document.documentElement.classList;function a(){c.toggle("dark",m.matches)}a();m.addEventListener("change",a)}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the theme script changes the class of <html>
    // before React hydrates.
    <html
      lang="fr"
      className={`${fraunces.variable} antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <MonitoringIdentity />
        <SharedReadsKeeper />
      </body>
    </html>
  );
}
