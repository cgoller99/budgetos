"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cn } from "@/components/ui/cn";
import { scheduleAdminHashScroll } from "@/components/admin/adminHashScroll";

const NAV_ITEMS = [
  { href: "/admin", label: "Overview" },
  { href: "/jarvis?return=/admin", label: "JARVIS" },
  { href: "/admin#revenue", label: "Revenue" },
  { href: "/admin#users", label: "Users" },
  { href: "/admin#feedback", label: "Feedback" },
  { href: "/admin#analytics", label: "Analytics" },
  { href: "/admin#health", label: "System" },
  { href: "/admin#logs", label: "Logs" },
  { href: "/admin#beta", label: "Beta" },
  { href: "/admin#releases", label: "Releases" },
] as const;

function getAdminNavHash(): string {
  if (typeof window === "undefined") {
    return "";
  }

  return window.location.hash.replace(/^#/, "");
}

function isAdminNavItemActive(href: string, pathname: string, hash: string): boolean {
  const path = href.split(/[?#]/)[0] ?? href;

  if (path === "/jarvis") {
    return pathname === "/jarvis" || pathname.startsWith("/jarvis/");
  }

  if (path !== "/admin") {
    return pathname === path || pathname.startsWith(`${path}/`);
  }

  if (pathname !== "/admin") {
    return false;
  }

  const itemHash = href.includes("#") ? href.split("#")[1] ?? "" : "";

  if (itemHash) {
    return hash === itemHash;
  }

  return hash === "";
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [navHash, setNavHash] = useState(getAdminNavHash);

  useEffect(() => {
    scheduleAdminHashScroll();
    setNavHash(getAdminNavHash());

    const onHashChange = () => {
      scheduleAdminHashScroll();
      setNavHash(getAdminNavHash());
    };

    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [pathname]);

  return (
    <div className="app-shell min-h-screen bg-[var(--background)] text-[var(--foreground)] md:grid md:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="border-b border-[var(--surface-border)] bg-[var(--surface-soft)]/80 backdrop-blur-xl md:sticky md:top-0 md:min-h-screen md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent)]/25 bg-[var(--accent)]/10 text-sm">
              ⚙️
            </span>
            <div>
              <p className="text-sm font-semibold text-[var(--foreground)]">Buxme Admin</p>
              <p className="text-xs text-[var(--text-muted)]">Platform operations dashboard</p>
            </div>
          </div>
          <Link
            href="/dashboard"
            className="text-sm text-[var(--text-muted)] transition-colors hover:text-[var(--foreground)] md:hidden"
          >
            Back to app
          </Link>
        </div>
        <nav aria-label="Admin" className="flex flex-wrap gap-1 px-3 pb-3 md:flex-col md:flex-nowrap md:px-3 md:pb-6">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className={cn(
                "inline-flex min-h-[44px] items-center rounded-xl px-3 py-2 text-sm whitespace-nowrap transition-colors md:w-full",
                isAdminNavItemActive(item.href, pathname, navHash)
                  ? "bg-[var(--accent)]/10 text-[var(--accent-light)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]",
              )}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="hidden px-4 pb-6 md:block">
          <Link
            href="/dashboard"
            className="text-sm text-[var(--text-muted)] transition-colors hover:text-[var(--foreground)]"
          >
            Back to app
          </Link>
        </div>
      </aside>
      <main className="mx-auto min-w-0 max-w-7xl px-6 py-8">{children}</main>
    </div>
  );
}
