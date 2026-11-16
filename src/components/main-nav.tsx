"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home" }, // the inventory: what's at home
  { href: "/purchases/new", label: "Add purchase" }, // scan or type in, one page
  { href: "/list", label: "List" },
  { href: "/reports", label: "Spending" },
  // Household settings are in the household-name menu (household-menu.tsx).
] as const;

// Home is only active on "/" itself; other tabs also cover their sub-pages.
// "Add purchase" covers everything under /purchases (e.g. the old /scan).
function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  if (href === "/purchases/new") return pathname.startsWith("/purchases");
  return pathname === href || pathname.startsWith(`${href}/`);
}

// The main tabs. The page you're on is underlined in green (and announced to
// screen readers with aria-current="page").
export function MainNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="mx-auto flex max-w-3xl justify-between gap-1 overflow-x-auto whitespace-nowrap px-2 [scrollbar-width:none]">
      {LINKS.map(({ href, label }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center border-b-2 px-3 text-base transition-colors ${
              active
                ? "border-emerald-600 font-semibold text-emerald-800"
                : "border-transparent font-medium text-stone-600 hover:border-stone-300 hover:text-stone-900"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
