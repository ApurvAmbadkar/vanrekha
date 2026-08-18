"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BrandMark } from "@/components/ui/BrandMark";
import type { DataSourceBadge } from "@/components/layout/TopBar";

const NAV_KEY = "vanrekha:nav-collapsed";
const NAV_EVENT = "vanrekha:nav-collapse";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(NAV_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeNav(onStoreChange: () => void): () => void {
  window.addEventListener(NAV_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(NAV_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const ICONS = {
  overview: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  process: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" />
      <path d="m4 12 8 4.5 8-4.5" />
      <path d="m4 16.5 8 4.5 8-4.5" />
    </svg>
  ),
  tigers: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M12 3c1.5 2 4 3.2 5.6 4.4 1 .8 1.4 2 1.1 3.2-.4 1.6-1.8 2.6-3.4 2.4-1-.1-1.9-.8-2.3-1.7V9" />
      <path d="M12 3c-1.5 2-4 3.2-5.6 4.4-1 .8-1.4 2-1.1 3.2.4 1.6 1.8 2.6 3.4 2.4 1-.1 1.9-.8 2.3-1.7V9" />
      <path d="M9 16.5c.8 2.6 2.6 4 3 4 0-1.6.8-2.8 2.2-3.6 1.2-.7 2.6-.9 4-.6" />
      <path d="M4 21c3 0 5-1 5-4" />
      <circle cx="18.5" cy="6.5" r="1" />
    </svg>
  ),
  map: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z" />
      <path d="M9 4v14M15 6v14" />
    </svg>
  ),
  alerts: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M12 3 2.8 20h18.4L12 3Z" />
      <path d="M12 9v5" />
      <path d="M12 17.2v.3" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M4 5h16M4 12h10M4 19h7" />
      <path d="m16 15 2 2 4-4" />
    </svg>
  ),
  runs: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M3 12a9 9 0 1 0 2.8-6.5" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  ),
  reports: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M7 3h7l4 4v14H7V3Z" />
      <path d="M14 3v4h4" />
      <path d="M10 12h6M10 16h6" />
    </svg>
  ),
  analyze: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m5 18 5-5 3.5 3.5 3-3 2.5 2.5" />
    </svg>
  ),
  stations: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
    </svg>
  ),
  quality: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M12 3 4.5 6v5.2c0 4.4 3 8 7.5 9.8 4.5-1.8 7.5-5.4 7.5-9.8V6L12 3Z" />
      <path d="M12 8.5v4" />
      <path d="M12 15.7v.3" />
    </svg>
  ),
  privacy: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <path d="m4 4 16 16" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  ),
  status: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <path d="M12 21a9 9 0 1 0-9-9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" {...stroke}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
    </svg>
  ),
};

/** Main work nav — the eight screens field staff actually use. */
const MAIN_NAV: NavItem[] = [
  { href: "/overview", label: "Overview", icon: ICONS.overview },
  { href: "/batch", label: "Process", icon: ICONS.process },
  { href: "/tigers", label: "Tigers", icon: ICONS.tigers },
  { href: "/analytics", label: "Map", icon: ICONS.map },
  { href: "/alerts", label: "Alerts", icon: ICONS.alerts },
  { href: "/review", label: "Review", icon: ICONS.review },
  { href: "/runs", label: "Runs", icon: ICONS.runs },
  { href: "/reports", label: "Reports", icon: ICONS.reports },
];

/** Quiet system group — kept out of the main flow. */
const SYSTEM_NAV: NavItem[] = [
  { href: "/analyze", label: "Analyze", icon: ICONS.analyze },
  { href: "/stations", label: "Stations", icon: ICONS.stations },
  { href: "/quality", label: "Data Quality", icon: ICONS.quality },
  { href: "/privacy", label: "Privacy", icon: ICONS.privacy },
  { href: "/status", label: "Status", icon: ICONS.status },
];

const EXPANDED_W = "15rem"; // w-60
const COLLAPSED_W = "3.75rem"; // w-15 (icon rail)

interface SidebarProps {
  pendingReviews?: number;
  /** Data-source badge for the mobile top bar (◆ DEMO / ● LOCAL / ● SUPABASE). */
  dataSource?: DataSourceBadge;
}

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar({ pendingReviews = 0, dataSource }: SidebarProps) {
  const pathname = usePathname();
  const collapsed = useSyncExternalStore(subscribeNav, readCollapsed, () => false);
  const rail = collapsed;

  useEffect(() => {
    document.documentElement.style.setProperty(
      "--nav-w",
      collapsed ? COLLAPSED_W : EXPANDED_W,
    );
  }, [collapsed]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    try {
      window.localStorage.setItem(NAV_KEY, next ? "1" : "0");
    } catch {
      // best-effort
    }
    window.dispatchEvent(new Event(NAV_EVENT));
  };

  const navLink = (item: NavItem, active: boolean) => (
    <Link
      key={item.href}
      href={item.href}
      className={`relative flex items-center gap-3 rounded-lg px-2.5 py-2 text-[13px] transition-all duration-200 active:scale-[0.98] ${
        rail ? "justify-center px-0" : ""
      } ${active ? "bg-accent/10 font-medium text-accent" : "text-ink-muted hover:bg-surface-2 hover:text-ink"}`}
      aria-current={active ? "page" : undefined}
      title={rail ? item.label : undefined}
    >
      {active && !rail ? (
        <span
          className="nav-bar-active absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-accent"
          aria-hidden
        />
      ) : null}
      <span className={active ? "text-accent" : "text-ink-faint"}>{item.icon}</span>
      {!rail ? <span className="flex-1">{item.label}</span> : null}
      {!rail && item.href === "/review" && pendingReviews > 0 ? (
        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
          {pendingReviews}
        </span>
      ) : null}
      {rail && item.href === "/review" && pendingReviews > 0 ? (
        <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger" aria-hidden />
      ) : null}
    </Link>
  );

  return (
    <>
      {/* Mobile top bar — compact, two quiet rows */}
      <header className="sticky top-0 z-[2000] border-b border-edge bg-forest/95 backdrop-blur md:hidden">
        <div className="flex items-center gap-2 px-4 pt-2.5">
          <BrandMark className="h-5 w-5 shrink-0" />
          <div className="leading-tight">
            <div className="text-[11px] font-semibold tracking-[0.18em] text-accent">
              VANREKHA
            </div>
            <div className="text-[10px] text-ink-muted">pench tiger intelligence</div>
          </div>
          <span
            className={`ml-auto rounded-full border px-2 py-0.5 text-[9px] font-semibold tracking-wide ${
              dataSource?.demo
                ? "border-warn/40 bg-warn/10 text-warn"
                : "border-accent/30 bg-accent/10 text-accent"
            }`}
          >
            {dataSource?.demo ? "◆ DEMO" : `● ${dataSource?.label ?? "LOCAL"}`}
          </span>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 py-1.5 text-sm">
          {MAIN_NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 transition-all duration-200 active:scale-95 ${
                  active
                    ? "bg-accent/15 font-medium text-accent"
                    : "text-ink-muted hover:bg-surface-2 hover:text-ink"
                }`}
              >
                {item.label}
                {item.href === "/review" && pendingReviews > 0 ? (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
                    {pendingReviews}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2 text-xs text-ink-faint">
          {SYSTEM_NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`shrink-0 rounded px-2 py-0.5 ${
                  active ? "font-medium text-accent" : "hover:text-ink-muted"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Desktop rail */}
      <aside
        className={`fixed inset-y-0 left-0 z-[2000] hidden flex-col border-r border-edge bg-forest transition-[width] duration-200 md:flex ${
          rail ? "w-[3.75rem]" : "w-60"
        }`}
      >
        {/* Brand */}
        <div className={`flex items-center gap-2.5 px-4 pb-4 pt-5 ${rail ? "justify-center px-0" : ""}`}>
          <BrandMark className="h-8 w-8 shrink-0" />
          {!rail ? (
            <div className="leading-tight">
              <div className="text-[13px] font-semibold tracking-[0.14em] text-accent">
                VANREKHA
              </div>
              <div className="mt-0.5 text-[10px] leading-snug text-ink-faint">
                pench tiger intelligence
              </div>
            </div>
          ) : null}
        </div>

        {/* Main nav */}
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 py-2">
          <p
            className={`px-2 pb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-ink-faint ${
              rail ? "sr-only" : ""
            }`}
          >
            Operations
          </p>
          {MAIN_NAV.map((item) => navLink(item, isActive(pathname, item.href)))}
          <p
            className={`px-2 pb-1 pt-4 text-[9px] font-semibold uppercase tracking-[0.16em] text-ink-faint ${
              rail ? "sr-only" : ""
            }`}
          >
            System
          </p>
          {SYSTEM_NAV.map((item) => navLink(item, isActive(pathname, item.href)))}
        </nav>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-edge px-3 py-3">
          {!rail ? (
            <div className="flex items-center gap-2 px-2">
              <span className="anim-pulse h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
              <span className="text-[10px] font-semibold tracking-[0.16em] text-ink-muted">
                READY
              </span>
            </div>
          ) : null}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
            title={rail ? "Expand sidebar" : "Collapse sidebar"}
            className={`flex items-center justify-center rounded-md border border-edge p-1.5 text-ink-faint transition hover:bg-surface-2 hover:text-ink ${
              rail ? "mx-auto" : ""
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className={`h-3.5 w-3.5 transition-transform duration-200 ${rail ? "rotate-180" : ""}`}
              {...stroke}
            >
              <path d="m15 5-7 7 7 7" />
            </svg>
          </button>
        </div>
      </aside>
    </>
  );
}
