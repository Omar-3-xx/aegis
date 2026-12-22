import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource/source-serif-4/latin-400.css";
import "@fontsource/source-serif-4/latin-400-italic.css";
import "@fontsource/source-serif-4/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-300.css";
import "@fontsource/barlow-semi-condensed/latin-400.css";
import "@fontsource/barlow-semi-condensed/latin-600.css";
import "@fontsource/noto-serif/math-400.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AEGIS · Sato Pharma", template: "%s · AEGIS" },
  description: "AEGIS, the Sato Pharma Quality Management System.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
