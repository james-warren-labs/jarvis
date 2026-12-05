import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "J.A.R.V.I.S — Your all-in-one voice AI assistant",
  description:
    "Talk to JARVIS, powered by Google Gemini. It listens, speaks back, searches the web, manages tasks, notes and timers, and remembers you.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "J.A.R.V.I.S",
  },
  icons: {
    icon: "/icon-192.png",
    apple: "/icon-192.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#02060d",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
