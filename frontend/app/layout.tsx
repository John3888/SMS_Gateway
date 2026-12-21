import type { Metadata } from "next";
import Sidebar from "@/components/Sidebar";
import "./globals.css";

export const metadata: Metadata = { title: "SMS Gateway Admin" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans md:flex">
        <Sidebar />
        <main className="min-w-0 flex-1 p-5 md:p-8">{children}</main>
      </body>
    </html>
  );
}
