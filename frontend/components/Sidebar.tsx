"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const nav = [
  { href: "/", label: "Dashboard" },
  { href: "/monitoring", label: "Monitoring" },
  { href: "/settings", label: "Settings" },
];

export default function Sidebar() {
  const path = usePathname();
  if (path === "/login") return null;

  return (
    <aside className="flex w-full shrink-0 flex-col bg-ink text-white md:min-h-screen md:w-56">
      <div className="flex items-center gap-2 px-5 py-5">
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden />
        <span className="font-semibold tracking-tight">SMS Gateway</span>
      </div>
      <nav className="flex gap-1 px-3 pb-3 md:flex-col" aria-label="Main">
        {nav.map(({ href, label }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={`rounded-md px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${
                active ? "bg-white/15 font-medium text-white" : "text-white/65 hover:bg-white/10 hover:text-white"}`}>
              {label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
