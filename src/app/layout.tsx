import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Abril_Fatface, Forum } from "next/font/google";
import "./globals.css";

// Forum is used for every word in the app (it has one weight, 400).
const forum = Forum({
  variable: "--font-forum",
  weight: "400",
  subsets: ["latin"],
});

// The "Cartlog" title is in Elephant. Elephant is a commercial font that
// can't be bundled with the app, so it's used when the device has it (e.g.
// Windows with Office); everywhere else (phones) Abril Fatface, a free
// lookalike in the same fat-face style, is served from this site.
const brand = Abril_Fatface({
  variable: "--font-brand-fallback",
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Cartlog", template: "%s · Cartlog" },
  description: "Track what groceries you have, what to buy, and what you spend.",
  applicationName: "Cartlog",
  // Installed to an iPhone home screen: full-screen, named "Cartlog". The
  // icon is app/apple-icon.png; the manifest (app/manifest.ts) covers Android.
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Cartlog" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#047857",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Render every page per request, so Next.js can put this request's CSP
  // nonce on its scripts (see src/proxy.ts). A page built ahead of time
  // would have no nonce and its scripts would be blocked.
  await connection();
  return (
    <html lang="en" className={`${forum.variable} ${brand.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
