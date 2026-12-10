import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "C-Claim | Component Claim Management", description: "Monthly component claims, contract allocations and quota monitoring" };
export default function RootLayout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
