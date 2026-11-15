import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { Forum } from "next/font/google";
import "./globals.css";

// Forum is used for every word in the app (it has one weight, 400).
const forum = Forum({
  variable: "--font-forum",
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Family Groceries", template: "%s · Family Groceries" },
  description: "Track what groceries you have, what to buy, and what you spend.",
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
    <html lang="en" className={`${forum.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
