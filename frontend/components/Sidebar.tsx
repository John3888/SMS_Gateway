"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings2, Gauge, MessagesSquare, CardSim } from "lucide-react";

const nav = [
  { href: "/", label: "Dashboard", icon: Gauge },
  { href: "/subscriptions", label: "SIM subscription", icon: CardSim },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

export default function Sidebar() {
  const path = usePathname();
  if (path === "/login") return null;

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-white/10 bg-[#173b33] text-white md:sticky md:top-0 md:h-screen md:min-h-screen md:w-[248px] md:border-b-0 md:border-r md:border-[#dce5dd] md:bg-[#173b33]">
      <div className="flex items-center gap-3 px-5 py-5 md:px-6 md:py-7">
        <span className="flex h-10 w-10 items-center justify-center rounded-[13px] border border-white/10 bg-white/[0.08] text-[#8dd8bc] shadow-inner"><MessagesSquare className="h-[19px] w-[19px]" strokeWidth={1.8} /></span>
        <span><span className="block text-[14px] font-semibold tracking-[-0.02em]">SMS Gateway</span><span className="mt-0.5 block text-[10px] font-medium uppercase tracking-[0.16em] text-white/45">Operations</span></span>
      </div>
      <div className="hidden px-6 pb-2 pt-6 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/35 md:block">Workspace</div>
      <nav className="flex gap-1.5 overflow-x-auto px-3 pb-3 md:flex-col md:px-3.5" aria-label="Main">
        {nav.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={`group flex shrink-0 items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-emerald-300 ${active ? "bg-white/[0.12] font-medium text-white shadow-[inset_2px_0_0_#8dd8bc]" : "text-white/60 hover:bg-white/[0.07] hover:text-white"}`}>
              <Icon className={`h-[17px] w-[17px] ${active ? "text-[#8dd8bc]" : "text-white/45 group-hover:text-white/80"}`} strokeWidth={1.8} />{label}
            </Link>
          );
        })}
      </nav>
      {/* <div className="mt-auto hidden p-4 md:block">
        <div className="rounded-[14px] border border-white/[0.08] bg-white/[0.045] p-3.5">
          <div className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-[#8dd8bc]" /><span className="text-[11px] font-medium text-white/75">Admin console</span></div>
          <p className="mt-2 text-[10px] leading-relaxed text-white/40">Manage gateway activity, delivery health, and configuration.</p>
        </div>
        <p className="px-1 pt-4 text-[10px] text-white/30">SMS Gateway Admin</p>
      </div> */}
    </aside>
  );
}
