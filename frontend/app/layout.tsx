import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import Sidebar from "@/components/Sidebar";
import "./globals.css";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex" });
export const metadata: Metadata = { title: "SMS Gateway Admin" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={plex.variable}>
      <body className="font-sans md:flex">
        <Sidebar />
        <main className="min-w-0 flex-1 p-5 md:p-8">{children}</main>
      </body>
    </html>
  );
}
